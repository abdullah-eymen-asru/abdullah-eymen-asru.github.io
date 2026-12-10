/**
 * assets/js/gundem/getir.js — Gündem 360 · ÇEKİM (tek Worker isteği)
 * ---------------------------------------------------------------------------------------------------------------------
 * Seçili TÜM kaynaklar tek POST /batch ile gundem-360-worker'dan istenir (Worker kotasından 1 istek). Ücretsiz planın istek başına
 * alt-istek sınırı yüzünden Worker bütçesi yetmeyen kaynakları "butce"/"sure" diye bildirir; yalnızca bunlar için EN FAZLA bir ek istek
 * yapılır. Tarayıcıda önbellek/depolama YOKTUR (önbellek Worker'ın Cloudflare edge önbelleğidir; TTL yönetici ayarındadır).
 * Orijinal RSS her zaman önce denenir; olmazsa Worker Google News yedeğine geçer ve sonuç "google_yedek" olarak işaretlenir.
 */
import { WORKERLAR, workerUrl } from "../core/worker-envanteri.js";
import { akisAyristir } from "./ayristir.js";

const WORKER_ADRESI = workerUrl(WORKERLAR.find((w) => w.ad === "gundem-360-worker"));
const ZAMAN_ASIMI_MS = 50000;                     // Worker toplam süresi en çok 38 sn + pay (worker-kapi.js bu Worker için 120 sn)
const PENCERE_GUN = { "1d": 1, "3d": 3, "7d": 7, "30d": 30 };
export const pencereGunu = (p) => PENCERE_GUN[p] || 7;

export class YetkiHatasi extends Error {}
export class WorkerKapaliHatasi extends Error {}
export class HizSiniriHatasi extends Error {}
export class GunlukSinirHatasi extends Error {}

function metneCevir(bayt, charset) {
  try { return new TextDecoder(charset || "utf-8").decode(bayt); } catch { return new TextDecoder("utf-8").decode(bayt); }
}

/** Worker'ın çerçeveli yanıtını ayrıştırır: <başlık JSON>\n<len bayt>\n ... */
function cerceveleriOku(arabellek) {
  const bayt = new Uint8Array(arabellek), cikti = [], dec = new TextDecoder("utf-8");
  let i = 0;
  while (i < bayt.length) {
    const nl = bayt.indexOf(10, i);
    if (nl < 0) break;
    let baslik;
    try { baslik = JSON.parse(dec.decode(bayt.subarray(i, nl))); } catch { break; }
    const len = Number(baslik.len) || 0, bas = nl + 1;
    if (bas + len > bayt.length) break;
    cikti.push({ ...baslik, bayt: bayt.subarray(bas, bas + len) });
    i = bas + len + 1;
  }
  return cikti;
}

async function workerYolu(yol, govde, jeton, sinyal) {
  const k = new AbortController();
  const z = setTimeout(() => k.abort(), ZAMAN_ASIMI_MS);
  const iptal = () => k.abort();
  sinyal?.addEventListener("abort", iptal, { once: true });
  try {
    const r = await fetch(`${WORKER_ADRESI}${yol}`, { method: "POST", signal: k.signal, credentials: "omit", referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${jeton}` }, body: JSON.stringify(govde) });
    if (r.status === 401 || r.status === 403) throw new YetkiHatasi((await r.json().catch(() => ({}))).error || "Yetki yok");
    if (r.status === 503) throw new WorkerKapaliHatasi("Gündem 360 Worker'ı kapalı");
    if (r.status === 429) { if ((await r.clone().json().catch(() => ({}))).gunluk) throw new GunlukSinirHatasi("Günlük sınır"); throw new HizSiniriHatasi("Çok fazla istek"); }
    if (!r.ok) throw new Error(`Worker HTTP ${r.status}`);
    return r;
  } finally { clearTimeout(z); sinyal?.removeEventListener("abort", iptal); }
}

/** Worker sağlık/ayar özeti (herkese açık uç). */
export async function workerSaglik() {
  try {
    const r = await fetch(`${WORKER_ADRESI}/saglik`, { credentials: "omit", referrerPolicy: "no-referrer" });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/** Özel site/RSS keşfi (Worker /kesif). Dönüş: { tur:"feed", feed } | { tur:"site", google:{site} } — hatada Error. */
export async function kesifEt(girdi, { jeton, sinyal } = {}) {
  let ham = String(girdi || "").trim();
  if (!ham) throw new Error("Adres boş.");
  if (!/^https?:\/\//i.test(ham)) ham = `https://${ham}`;
  let u;
  try { u = new URL(ham); } catch { throw new Error("Geçerli bir adres gir."); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Yalnızca http/https adresleri kabul edilir.");
  if (!jeton) throw new Error("Oturum bulunamadı.");
  const r = await workerYolu("/kesif", { url: new URL(u.toString().replace(/^http:/i, "https:")).toString() }, jeton, sinyal);
  const g = await r.json();
  if (g?.tur === "feed" && typeof g.feed === "string") return { tur: "feed", feed: g.feed };
  if (g?.tur === "site" && g.google?.site) return { tur: "site", google: g.google };
  throw new Error("Bu adres için akış bulunamadı.");
}

const ERTELENEN = new Set(["butce", "sure", "batch_siniri", "yedek_bekliyor"]);
const GECIS_AZAMI = 4;

/**
 * Çok geçişli, KALDIĞI YERDEN DEVAM EDEN çekim. Ücretsiz planda bir Worker çağrısı ~42 kaynağa yeter; kalanlar için yeni bir çağrı
 * yapılır, ama yalnızca denenmemiş kaynaklar ve (yedek aşamasına geçmiş olanlar için) denenmemiş adaylarla — aynı iş tekrarlanmaz.
 * Bir geçişte hiç ilerleme yoksa döngü durur (boşa kota harcanmaz).
 * @param {Array} kaynaklar  {id,rss,site,dil,...}
 * @param {object} secenek   { pencere, jeton, sinyal, ilerleme(kaynakId, kayit) }
 * @returns {Promise<{sonuc: Map<string, object>, istek: number}>}  kayıt: { ok, kaynak, edge, ogeler, t, pencereGun, neden }
 */
export async function kaynaklariYukle(kaynaklar, { pencere = "7d", jeton, sinyal, ilerleme = () => {} } = {}) {
  const sonuc = new Map(), gun = pencereGunu(pencere);
  let istek = 0;
  const bitir = (k, kayit) => { sonuc.set(k.id, kayit); try { ilerleme(k.id, kayit); } catch { /* arayüz hatası çekimi durdurmaz */ } };
  const hepsiHata = (liste, h) => {
    const neden = h instanceof WorkerKapaliHatasi ? "worker_kapali" : h instanceof YetkiHatasi ? "yetki" : h instanceof GunlukSinirHatasi ? "gunluk_sinir" : h instanceof HizSiniriHatasi ? "hiz" : "worker_hata";
    for (const k of liste) bitir(k, { ok: false, neden, t: Date.now() });
  };

  const denendi = new Map();                         // kaynakId → Worker'da denenmiş adaylar
  let kuyruk = kaynaklar.slice();
  for (let tur = 0; tur < GECIS_AZAMI && kuyruk.length && !sinyal?.aborted; tur += 1) {
    let yanit;
    try {
      istek += 1;
      const r = await workerYolu("/batch", { pencere, kaynaklar: kuyruk.map((k) => ({ id: k.id, rss: k.rss || null, site: k.site || "", dil: k.dil || "en", denendi: denendi.get(k.id) || [] })) }, jeton, sinyal);
      yanit = cerceveleriOku(await r.arrayBuffer());
    } catch (h) {
      if (sinyal?.aborted) return { sonuc, istek };
      hepsiHata(kuyruk, h);
      return { sonuc, istek };
    }
    const harita = new Map(kuyruk.map((k) => [k.id, k]));
    const ertele = [], gelen = new Set();
    let ilerleme_ = 0;
    for (const c of yanit) {
      const k = harita.get(c.id);
      if (!k) continue;
      gelen.add(c.id);
      if (c.ok) {
        try {
          const { ogeler } = akisAyristir(metneCevir(c.bayt, c.charset));
          bitir(k, { ok: true, t: Date.now(), kaynak: c.kaynak, edge: c.edge, pencereGun: gun, ogeler }); ilerleme_ += 1;
        } catch { bitir(k, { ok: false, neden: "ayristirilamadi", t: Date.now() }); ilerleme_ += 1; }
      } else if (ERTELENEN.has(c.neden)) {
        const onceki = (denendi.get(k.id) || []).length, yeni = Array.isArray(c.denendi) ? c.denendi : [];
        if (yeni.length > onceki) ilerleme_ += 1;
        denendi.set(k.id, yeni);
        ertele.push(k);
      } else { bitir(k, { ok: false, neden: c.neden || "bilinmiyor", t: Date.now() }); ilerleme_ += 1; }
    }
    for (const k of kuyruk) if (!gelen.has(k.id)) ertele.push(k);                    // çerçeve kesilmişse bu kaynaklar da ertelenir
    kuyruk = ertele;
    if (!ilerleme_) break;                                                           // ilerleme yok: boşa istek atma
  }
  for (const k of kuyruk) if (!sonuc.has(k.id) && !sinyal?.aborted) bitir(k, { ok: false, neden: "tamamlanamadi", t: Date.now() });
  return { sonuc, istek };
}

/** Hata kodunu kullanıcıya Türkçe açıklar. */
export function nedenMetni(neden) {
  const t = {
    worker_kapali: "Worker kapalı (yönetici kapattı)", yetki: "Bu hesapta Gündem 360 kapalı", hiz: "Hız sınırı: biraz bekleyin", gunluk_sinir: "Günlük Worker istek sınırına ulaştın (00:00 UTC / TR 03:00'te sıfırlanır)",
    worker_hata: "Worker'a ulaşılamadı", ayristirilamadi: "Akış ayrıştırılamadı", akis_degil: "Geçerli bir akış değil", zaman_asimi: "Zaman aşımı",
    ag: "Ağ hatası", buyuk: "Akış çok büyük", yedek_kapali: "RSS yok ve Google yedeği kapalı", site_yok: "Kaynak adresi yok", adres_gecersiz: "Adres geçersiz",
    butce: "Bu turda sıra gelmedi", sure: "Süre doldu", batch_siniri: "Parti sınırı", tamamlanamadi: "Worker bütçesi bu turda yetmedi; birazdan “Yeni haberleri getir” ile yalnızca bunlar yeniden denenir", yedek_bekliyor: "Yedek kaynaklar denenemedi", uygun_degil: "Yedek yok",
  };
  if (/^http_\d+$/.test(neden || "")) return `Kaynak HTTP ${neden.slice(5)} döndürdü`;
  return t[neden] || "Çekilemedi";
}
