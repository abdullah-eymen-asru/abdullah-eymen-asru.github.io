/**
 * assets/js/gundem/getir.js — Gündem 360 · ÇEKİM (tek Worker isteği)
 * ---------------------------------------------------------------------------------------------------------------------
 * Seçili kaynaklar gundem-360-worker'dan POST /batch ile istenir. BİR ÇEKİM = KOTADAN 1 (aynı çekim oturumu kimliği, 0181). Ücretsiz planda
 * çağrı başına ~40 kaynak sığdığı için kaynaklar parçalanıp en çok 4 çağrı PARALEL gönderilir; yetmeyen (yedek zinciri gereken) kaynaklar
 * sonraki turda yalnızca denenmemiş adaylarla istenir. Tarayıcıda önbellek/depolama YOKTUR (önbellek Worker'ın Cloudflare edge önbelleğidir; TTL yönetici ayarındadır).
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
const PARALEL_PARCA = 4;                  // aynı anda en çok bu kadar Worker çağrısı (aynı çekim oturumu: kotadan yalnızca 1 düşer)
const VARSAYILAN_PARCA = 40;              // ücretsiz plan: çağrı başına 44 alt-istek → ~40 kaynak
const VARSAYILAN_TUR_MS = 20000;          // ölçüm yokken bir turun tahmini süresi
const ESKI_AKIS_MS = 45 * 86400000;       // orijinal RSS'in en yeni yazısı bundan eskiyse akış "ölü" sayılır → yedek yollar denenir
const GECMIS = [];                        // bu sayfa oturumundaki çekim süreleri (bellekte; tarayıcıda saklanmaz)

/** Son çekimlerin süre özeti (tahmin ve görüntü için). */
export function cekimIstatistik() {
  const n = GECMIS.length, toplam = GECMIS.reduce((t, g) => t + g.sureMs, 0);
  return { adet: n, son: n ? GECMIS[n - 1] : null, ortalamaMs: n ? Math.round(toplam / n) : 0 };
}

/** Worker'ın bildirdiği alt-istek bütçesine göre parça büyüklüğü (ücretli planda çok daha büyük → tek çağrı). */
async function parcaBoyutu() {
  try {
    const s = await Promise.race([workerSaglik(), new Promise((c) => setTimeout(() => c(null), 3000))]);
    const u = Number(s?.sinirlar?.alt_istek_butcesi);
    return Number.isFinite(u) && u >= 20 ? Math.min(Math.max(u - 4, 10), 150) : VARSAYILAN_PARCA;
  } catch { return VARSAYILAN_PARCA; }
}
const bol = (liste, boy) => {                                    // eşit boylu parçalar (40+1 yerine 21+20)
  const n = Math.max(1, Math.ceil(liste.length / boy)), b = Math.ceil(liste.length / n), cikti = [];
  for (let i = 0; i < liste.length; i += b) cikti.push(liste.slice(i, i + b));
  return cikti;
};
const yeniOturum = () => { try { return crypto.randomUUID(); } catch { return `o${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`; } };

/**
 * Çok geçişli, KALDIĞI YERDEN DEVAM EDEN, PARALEL çekim — BİR ÇEKİM = BİR KOTA.
 * Ücretsiz planda bir Worker çağrısı ~40 kaynağa yeter; bu yüzden kaynaklar eşit parçalara bölünüp en çok 4 çağrı AYNI ANDA gönderilir
 * (sıralı olsaydı toplam süre parça sayısı kadar uzardı). Tüm çağrılar aynı rastgele "oturum" kimliğini taşır: sunucu (0181) oturumun yalnızca
 * İLK çağrısını günlük kotadan düşer. Çözülemeyenler (yedek zinciri) yalnızca denenmemiş adaylarla sonraki turda yeniden istenir;
 * bir turda hiç ilerleme yoksa döngü durur. Ücretli planda Worker ALT_ISTEK_LIMITI ile büyütülürse tek çağrı yeter.
 * @param {Array} kaynaklar  {id,rss,site,dil,...}
 * @param {object} secenek   { pencere, jeton, sinyal, ilerleme(kaynakId, kayit), asama(durum) }
 *   asama: { tur, turAzami, parcaToplam, parcaBiten, toplamKaynak, bekleyen, bitenKaynak, kalanMs, t } — tahmini kalan süre dahil.
 * @returns {Promise<{sonuc: Map<string, object>, istek: number, sureMs: number, tur: number}>}  kayıt: { ok, kaynak, edge, ogeler, t, pencereGun, neden }
 */
export async function kaynaklariYukle(kaynaklar, { pencere = "7d", jeton, sinyal, ilerleme = () => {}, asama = () => {} } = {}) {
  const sonuc = new Map(), gun = pencereGunu(pencere), oturum = yeniOturum(), basla = Date.now();
  let istek = 0, tur = 0, olumcul = null;
  const bitir = (k, kayit) => { sonuc.set(k.id, kayit); try { ilerleme(k.id, kayit); } catch { /* arayüz hatası çekimi durdurmaz */ } };
  const hataNedeni = (h) => (h instanceof WorkerKapaliHatasi ? "worker_kapali" : h instanceof YetkiHatasi ? "yetki" : h instanceof GunlukSinirHatasi ? "gunluk_sinir" : h instanceof HizSiniriHatasi ? "hiz" : "worker_hata");
  const hepsiHata = (liste, h) => { const neden = hataNedeni(h); for (const k of liste) bitir(k, { ok: false, neden, t: Date.now() }); };

  const turSureleri = [];
  let turBasla = basla, bekleyenSonra = 0, biten = 0, parcaToplam = 0, parcaBiten = 0;
  const tahminiKalan = () => {
    const ort = turSureleri.length ? turSureleri.reduce((t, x) => t + x, 0) / turSureleri.length : (cekimIstatistik().son?.turOrtMs || VARSAYILAN_TUR_MS);
    const buTur = Math.max(2000, ort - (Date.now() - turBasla));
    const ekTur = tur < GECIS_AZAMI && (turSureleri.length ? bekleyenSonra > 0 : true) ? Math.min(ort, 6000 + bekleyenSonra * 400) : 0;   // yedek turu için kaba tahmin
    return Math.round(buTur + (tur < GECIS_AZAMI ? ekTur * (turSureleri.length ? 1 : 0.6) : 0));
  };
  const bildir = (bekleyen) => { try { asama({ tur, turAzami: GECIS_AZAMI, parcaToplam, parcaBiten, toplamKaynak: kaynaklar.length, bekleyen, bitenKaynak: biten, kalanMs: tahminiKalan(), t: Date.now() }); } catch { /* yok say */ } };

  const boy = await parcaBoyutu();
  const denendi = new Map();                         // kaynakId → Worker'da denenmiş adaylar
  const eskiOrijinal = new Map();                    // ölü/boş orijinal akış → yedekler de sonuçsuz kalırsa bu kayıt korunur
  const enYeniTarih = (ogeler) => ogeler.reduce((m, o) => Math.max(m, o.tarih || 0), 0);
  const eskiyiKullan = (k) => { const o = eskiOrijinal.get(k.id); return o ? { ...o, eskiAkis: true } : null; };
  let kuyruk = kaynaklar.slice();
  for (tur = 1; tur <= GECIS_AZAMI && kuyruk.length && !sinyal?.aborted && !olumcul; tur += 1) {
    turBasla = Date.now();
    const parcalar = bol(kuyruk, boy), ertele = [];
    let ilerlediMi = 0;
    parcaToplam = parcalar.length; parcaBiten = 0; bekleyenSonra = bekleyenSonra || 0;
    bildir(kuyruk.length);

    const isle = async (liste) => {
      if (olumcul) { hepsiHata(liste, olumcul); parcaBiten += 1; return; }
      let yanit;
      try {
        istek += 1;
        const r = await workerYolu("/batch", { oturum, pencere, kaynaklar: liste.map((k) => ({ id: k.id, rss: k.rss || null, site: k.site || "", dil: k.dil || "en", denendi: denendi.get(k.id) || [] })) }, jeton, sinyal);
        yanit = cerceveleriOku(await r.arrayBuffer());
      } catch (h) {
        parcaBiten += 1;
        if (sinyal?.aborted) return;
        if (h instanceof WorkerKapaliHatasi || h instanceof YetkiHatasi || h instanceof GunlukSinirHatasi) olumcul = h;   // hepsi için geçerli: diğer parçalar boşuna denenmez
        hepsiHata(liste, h);
        bildir(kuyruk.length - biten);
        return;
      }
      const harita = new Map(liste.map((k) => [k.id, k])), gelen = new Set();
      for (const c of yanit) {
        const k = harita.get(c.id);
        if (!k) continue;
        gelen.add(c.id);
        if (c.ok) {
          try {
            const { ogeler } = akisAyristir(metneCevir(c.bayt, c.charset));
            const kayit = { ok: true, t: Date.now(), kaynak: c.kaynak, edge: c.edge, pencereGun: gun, ogeler };
            const yeni = enYeniTarih(ogeler), onceki = eskiOrijinal.get(k.id);
            if (onceki) {                                                              // yedek yoldan geldi: orijinalden gerçekten daha yeniyse onu al
              const kullan = yeni > enYeniTarih(onceki.ogeler) ? kayit : { ...onceki, eskiAkis: true };
              bitir(k, kullan); ilerlediMi += 1; biten += 1;
            } else if (c.kaynak === "orijinal" && k.rss && (!ogeler.length || (yeni && yeni < Date.now() - ESKI_AKIS_MS))) {
              eskiOrijinal.set(k.id, kayit); denendi.set(k.id, ["orijinal", "vekil"]); ertele.push(k); ilerlediMi += 1;   // ölü akış: Google/Bing yedeğini dene
            } else { bitir(k, kayit); ilerlediMi += 1; biten += 1; }
          } catch { bitir(k, { ok: false, neden: "ayristirilamadi", t: Date.now() }); ilerlediMi += 1; biten += 1; }
        } else if (ERTELENEN.has(c.neden)) {
          const onceki = (denendi.get(k.id) || []).length, yeni = Array.isArray(c.denendi) ? c.denendi : [];
          if (yeni.length > onceki) ilerlediMi += 1;
          denendi.set(k.id, yeni);
          ertele.push(k);
        } else { bitir(k, eskiyiKullan(k) || { ok: false, neden: c.neden || "bilinmiyor", t: Date.now() }); ilerlediMi += 1; biten += 1; }
      }
      for (const k of liste) if (!gelen.has(k.id)) ertele.push(k);                  // çerçeve kesilmişse bu kaynaklar da ertelenir
      parcaBiten += 1;
      bildir(ertele.length);
    };
    // en çok PARALEL_PARCA çağrı aynı anda
    const sira = parcalar.slice();
    await Promise.all(Array.from({ length: Math.min(PARALEL_PARCA, sira.length) }, async () => { for (let l = sira.shift(); l; l = sira.shift()) await isle(l); }));
    turSureleri.push(Date.now() - turBasla);
    bekleyenSonra = ertele.length;
    kuyruk = ertele;
    if (!ilerlediMi) break;                                                        // ilerleme yok: boşa istek atma
  }
  if (!olumcul) for (const k of kuyruk) if (!sonuc.has(k.id) && !sinyal?.aborted) bitir(k, eskiyiKullan(k) || { ok: false, neden: "tamamlanamadi", t: Date.now() });
  const sureMs = Date.now() - basla;
  if (!sinyal?.aborted && !olumcul && [...sonuc.values()].some((r) => r.ok)) {
    GECMIS.push({ sureMs, kaynak: kaynaklar.length, tur: turSureleri.length, turOrtMs: turSureleri.length ? Math.round(turSureleri.reduce((t, x) => t + x, 0) / turSureleri.length) : 0, t: Date.now() });
    if (GECMIS.length > 10) GECMIS.shift();
  }
  return { sonuc, istek, sureMs, tur: turSureleri.length };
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
