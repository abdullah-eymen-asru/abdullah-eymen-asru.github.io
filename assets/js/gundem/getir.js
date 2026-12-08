/**
 * assets/js/gundem/getir.js — Gündem 360 · ÇEKİM DÜZENLEYİCİSİ (çok katmanlı kota koruması)
 *
 *   Katman 1  Tarayıcı önbelleği (IndexedDB, TTL): taze kayıt varsa AĞA HİÇ çıkılmaz.
 *   Katman 3  CORS izinli kaynaklar doğrudan tarayıcıdan çekilir (Worker'a uğramaz). İlk denemede CORS engeli görülen kaynak
 *             "blok" diye işaretlenip 7 gün hatırlanır; bir daha doğrudan denenmez, doğrudan Worker'a gider.
 *   Katman 2  Geri kalanlar TEK bir POST /batch ile (gundem-360-worker; Edge Cache arkasında) toplu çekilir.
 * Orijinal RSS her zaman önce denenir; yalnızca olmazsa (ya da kaynağın RSS'i yoksa) Worker Google News yedeğine geçer ve
 * sonuç "google_yedek" olarak işaretlenir → arayüzde şeffaf rozet.
 */
import { WORKERLAR, workerUrl } from "../core/worker-envanteri.js";
import { akisAyristir } from "./ayristir.js";

const WORKER_ADRESI = workerUrl(WORKERLAR.find((w) => w.ad === "gundem-360-worker"));
export const TARAYICI_TTL_MS = 30 * 60 * 1000;          // Katman 1 TTL (Worker edge TTL'inden kısa/eşit tutulur)
const DOGRUDAN_ZAMAN_ASIMI_MS = 7000;
const WORKER_ZAMAN_ASIMI_MS = 40000;
const DOGRUDAN_EZAMANLILIK = 5;
const CORS_BLOK_OMRU_MS = 7 * 24 * 3600 * 1000;
const CORS_OK_OMRU_MS = 30 * 24 * 3600 * 1000;
const PENCERE_GUN = { "1d": 1, "3d": 3, "7d": 7, "30d": 30 };
export const pencereGunu = (p) => PENCERE_GUN[p] || 7;

/** Bayt dizisini charset'e göre metne çevirir (bilinmeyen charset → utf-8). */
function metneCevir(bayt, charset) {
  try { return new TextDecoder(charset || "utf-8").decode(bayt); } catch { return new TextDecoder("utf-8").decode(bayt); }
}
function charsetBul(icerikTuru, bayt) {
  const m = /charset=([\w-]+)/i.exec(icerikTuru || "");
  if (m) return m[1].toLowerCase();
  const x = /<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(new TextDecoder("latin1").decode(bayt.subarray(0, 200)));
  return x ? x[1].toLowerCase() : "utf-8";
}
const akisGibiMi = (metin) => /<(rss|feed|rdf:rdf)[\s>]/i.test(metin.slice(0, 6144));

/** Katman 3: doğrudan tarayıcıdan. CORS/ağ hatası → { ok:false, neden }. */
async function dogrudanCek(url, sinyal) {
  const k = new AbortController();
  const z = setTimeout(() => k.abort(), DOGRUDAN_ZAMAN_ASIMI_MS);
  const iptal = () => k.abort();
  sinyal?.addEventListener("abort", iptal, { once: true });
  try {
    const r = await fetch(url, { signal: k.signal, credentials: "omit", referrerPolicy: "no-referrer", redirect: "follow", headers: { Accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5" } });
    if (!r.ok) return { ok: false, neden: `http_${r.status}` };
    const bayt = new Uint8Array(await r.arrayBuffer());
    if (bayt.length > 2.5 * 1024 * 1024) return { ok: false, neden: "buyuk" };
    const metin = metneCevir(bayt, charsetBul(r.headers.get("Content-Type"), bayt));
    if (!akisGibiMi(metin)) return { ok: false, neden: "akis_degil" };
    return { ok: true, metin };
  } catch (h) { return { ok: false, neden: h?.name === "AbortError" ? "zaman_asimi" : "cors_veya_ag" }; }
  finally { clearTimeout(z); sinyal?.removeEventListener("abort", iptal); }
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
    const len = Number(baslik.len) || 0;
    const bas = nl + 1;
    if (bas + len > bayt.length) break;
    cikti.push({ ...baslik, bayt: bayt.subarray(bas, bas + len) });
    i = bas + len + 1;   // sondaki "\n"
  }
  return cikti;
}

export class YetkiHatasi extends Error {}
export class WorkerKapaliHatasi extends Error {}
export class HizSiniriHatasi extends Error {}

async function workerYolu(yol, govde, jeton, sinyal) {
  const k = new AbortController();
  const z = setTimeout(() => k.abort(), WORKER_ZAMAN_ASIMI_MS);
  const iptal = () => k.abort();
  sinyal?.addEventListener("abort", iptal, { once: true });
  try {
    const r = await fetch(`${WORKER_ADRESI}${yol}`, { method: "POST", signal: k.signal, headers: { "Content-Type": "application/json", Authorization: `Bearer ${jeton}` }, body: JSON.stringify(govde), credentials: "omit", referrerPolicy: "no-referrer" });
    if (r.status === 401 || r.status === 403) throw new YetkiHatasi((await r.json().catch(() => ({}))).error || "Yetki yok");
    if (r.status === 503) throw new WorkerKapaliHatasi("Gündem 360 Worker'ı kapalı");
    if (r.status === 429) throw new HizSiniriHatasi("Çok fazla istek");
    if (!r.ok) throw new Error(`Worker HTTP ${r.status}`);
    return r;
  } finally { clearTimeout(z); sinyal?.removeEventListener("abort", iptal); }
}

/** Worker sağlık/ayar özeti (herkese açık uç; Worker'ı uyandırmaz sayılabilir: edge'de 30 sn önbellekli). */
export async function workerSaglik() {
  try {
    const r = await fetch(`${WORKER_ADRESI}/saglik`, { credentials: "omit", referrerPolicy: "no-referrer" });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/**
 * Özel site/RSS keşfi. Önce tarayıcıdan (ücretsiz), olmazsa Worker /kesif. Dönüş:
 *   { tur:"feed", feed } | { tur:"site", google:{site} } — hata durumunda Error fırlatır.
 */
export async function kesifEt(girdi, { jeton, sinyal } = {}) {
  let ham = String(girdi || "").trim();
  if (!ham) throw new Error("Adres boş.");
  if (!/^https?:\/\//i.test(ham)) ham = `https://${ham}`;
  let u;
  try { u = new URL(ham); } catch { throw new Error("Geçerli bir adres gir."); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Yalnızca http/https adresleri kabul edilir.");
  const https = new URL(u.toString().replace(/^http:/i, "https:")).toString();
  // 1) doğrudan akış mı?
  const d = await dogrudanCek(https, sinyal);
  if (d.ok) return { tur: "feed", feed: https };
  // 2) doğrudan HTML okunabiliyorsa <link rel="alternate"> ara (CORS izinli siteler)
  try {
    const r = await fetch(https, { credentials: "omit", referrerPolicy: "no-referrer", signal: sinyal });
    if (r.ok && /html/i.test(r.headers.get("Content-Type") || "")) {
      const belge = new DOMParser().parseFromString((await r.text()).slice(0, 200000), "text/html");
      for (const l of belge.querySelectorAll('link[rel~="alternate"]')) {
        if (!/application\/(rss|atom)\+xml/i.test(l.getAttribute("type") || "")) continue;
        try {
          const aday = new URL(l.getAttribute("href") || "", r.url || https);
          if (aday.protocol === "https:") { const t = await dogrudanCek(aday.toString(), sinyal); if (t.ok) return { tur: "feed", feed: aday.toString() }; }
        } catch { /* bozuk href */ }
      }
    }
  } catch { /* CORS engeli: Worker'a geç */ }
  // 3) Worker keşfi (CORS engelli siteler için; yaygın yollar + Google News yedeği önerisi)
  if (!jeton) throw new Error("Oturum bulunamadı.");
  const r = await workerYolu("/kesif", { url: https }, jeton, sinyal);
  const g = await r.json();
  if (g?.tur === "feed" && typeof g.feed === "string") return { tur: "feed", feed: g.feed };
  if (g?.tur === "site" && g.google?.site) return { tur: "site", google: g.google };
  throw new Error("Bu adres için akış bulunamadı.");
}

/**
 * Kaynakları yükler.
 * @param {Array} kaynaklar   katalog/özel kaynak nesneleri {id,rss,site,dil,kat,...}
 * @param {object} secenek    { depo, pencere, zorla, jeton, sinyal, ilerleme(kaynakId, sonuc), batchBoyutu }
 * @returns {Promise<Map<string, object>>} id → { ok, kaynak, yol, edge, ogeler, t, pencereGun, neden }
 */
export async function kaynaklariYukle(kaynaklar, { depo, pencere = "7d", zorla = false, jeton, sinyal, ilerleme = () => {}, batchBoyutu = 8 } = {}) {
  const sonuc = new Map();
  const gun = pencereGunu(pencere);
  const bitir = (k, kayit) => { sonuc.set(k.id, kayit); try { ilerleme(k.id, kayit); } catch { /* arayüz hatası çekimi durdurmaz */ } };

  /* ---- Katman 1: tarayıcı önbelleği ---- */
  const bekleyen = [];
  const simdi = Date.now();
  await Promise.all(kaynaklar.map(async (k) => {
    const o = zorla ? null : await depo.akisOku(k.id);
    const yeterli = o && o.ok && simdi - o.t < TARAYICI_TTL_MS && (o.kaynak !== "google_yedek" || (o.pencereGun || 0) >= gun);
    if (yeterli) bitir(k, { ...o, onbellek: true }); else bekleyen.push(k);
  }));
  if (!bekleyen.length || sinyal?.aborted) return sonuc;

  /* ---- Katman 3: doğrudan (yalnızca orijinal RSS'i olan ve CORS'u engelli olmadığı bilinen kaynaklar) ---- */
  const cors = depo.corsOku();
  const corsDurumu = (id) => { const c = cors[id]; if (!c) return "bilinmiyor"; const omur = c.d === "ok" ? CORS_OK_OMRU_MS : CORS_BLOK_OMRU_MS; return simdi - c.t < omur ? c.d : "bilinmiyor"; };
  const dogrudanAdaylar = bekleyen.filter((k) => k.rss && corsDurumu(k.id) !== "blok");
  const workerIcin = bekleyen.filter((k) => !dogrudanAdaylar.includes(k));
  let corsDegisti = false;
  let imlec = 0;
  const iscil = async () => {
    while (imlec < dogrudanAdaylar.length && !sinyal?.aborted) {
      const k = dogrudanAdaylar[imlec++];
      const r = await dogrudanCek(k.rss, sinyal);
      if (r.ok) {
        try {
          const { ogeler } = akisAyristir(r.metin);
          if (!ogeler.length) throw new Error("boş");
          cors[k.id] = { d: "ok", t: Date.now() }; corsDegisti = true;
          const kayit = { k: k.id, t: Date.now(), ok: true, kaynak: "orijinal", yol: "dogrudan", edge: null, pencereGun: gun, ogeler };
          await depo.akisYaz(kayit); bitir(k, kayit); continue;
        } catch { /* geçersiz içerik → Worker'a (Google yedeği dahil) bırak */ }
      } else if (r.neden === "cors_veya_ag") { cors[k.id] = { d: "blok", t: Date.now() }; corsDegisti = true; }
      workerIcin.push(k);   // HTTP hatası/akış değil/zaman aşımı/CORS → Worker (orijinal → Google yedeği)
    }
  };
  await Promise.all(Array.from({ length: Math.min(DOGRUDAN_EZAMANLILIK, dogrudanAdaylar.length) }, iscil));
  if (corsDegisti) depo.corsYaz(cors);

  /* ---- Katman 2: Worker toplu geçidi (ardışık partiler; kaynak başına İSTEK DEĞİL, parti başına bir istek) ---- */
  let kuyruk = workerIcin.filter((k) => !sonuc.has(k.id));
  let tur = 0, parti = Math.max(1, batchBoyutu);
  let workerHatasi = null;
  while (kuyruk.length && !sinyal?.aborted && tur < 6 && !workerHatasi) {
    tur += 1;
    const dilim = kuyruk.slice(0, parti);
    const kalan = kuyruk.slice(parti);
    let yanit;
    try {
      const r = await workerYolu("/batch", { pencere, kaynaklar: dilim.map((k) => ({ id: k.id, rss: k.rss || null, site: k.site || "", dil: k.dil || "en" })) }, jeton, sinyal);
      yanit = cerceveleriOku(await r.arrayBuffer());
    } catch (h) {
      if (h?.name === "AbortError" && sinyal?.aborted) break;
      workerHatasi = h;
      for (const k of dilim.concat(kalan)) bitir(k, { ok: false, neden: h instanceof WorkerKapaliHatasi ? "worker_kapali" : h instanceof YetkiHatasi ? "yetki" : h instanceof HizSiniriHatasi ? "hiz" : "worker_hata", t: Date.now() });
      break;
    }
    const tekrar = [];
    const gelen = new Set();
    for (const c of yanit) {
      const k = dilim.find((x) => x.id === c.id);
      if (!k) continue;
      gelen.add(c.id);
      if (c.ok) {
        try {
          const metin = metneCevir(c.bayt, c.charset);
          const { ogeler } = akisAyristir(metin);
          const kayit = { k: k.id, t: Date.now(), ok: true, kaynak: c.kaynak, yol: "worker", edge: c.edge, pencereGun: gun, ogeler };
          await depo.akisYaz(kayit); bitir(k, kayit);
        } catch { bitir(k, { ok: false, neden: "ayristirilamadi", t: Date.now() }); }
      } else if (c.neden === "batch_siniri" || c.neden === "butce") tekrar.push(k);
      else bitir(k, { ok: false, neden: c.neden || "bilinmiyor", t: Date.now() });
    }
    for (const k of dilim) if (!gelen.has(k.id)) tekrar.push(k);   // çerçeve kesilmişse yeniden iste
    if (tekrar.length && tekrar.length === dilim.length) { for (const k of tekrar) bitir(k, { ok: false, neden: "worker_dilim", t: Date.now() }); kuyruk = kalan; continue; }   // ilerleme yok: sonsuz döngüyü önle
    if (tekrar.length) parti = Math.max(1, dilim.length - tekrar.length);   // Worker'ın gerçek sınırına uyum
    kuyruk = [...tekrar, ...kalan];
  }
  for (const k of kuyruk) if (!sonuc.has(k.id) && !sinyal?.aborted) bitir(k, { ok: false, neden: "tamamlanamadi", t: Date.now() });
  return sonuc;
}

/** Hata kodunu kullanıcıya Türkçe açıklar. */
export function nedenMetni(neden) {
  const t = {
    worker_kapali: "Worker kapalı (yönetici kapattı)", yetki: "Bu hesapta Gündem 360 kapalı", hiz: "Hız sınırı: biraz bekleyin",
    worker_hata: "Worker'a ulaşılamadı", ayristirilamadi: "Akış ayrıştırılamadı", akis_degil: "Geçerli bir akış değil", zaman_asimi: "Zaman aşımı",
    ag: "Ağ hatası", buyuk: "Akış çok büyük", yedek_kapali: "RSS yok ve Google yedeği kapalı", site_yok: "Kaynak adresi yok", adres_gecersiz: "Adres geçersiz",
    batch_siniri: "Parti sınırı", butce: "Parti bütçesi doldu", tamamlanamadi: "Tamamlanamadı", worker_dilim: "Worker yanıtı eksik",
  };
  if (/^http_\d+$/.test(neden || "")) return `Kaynak HTTP ${neden.slice(5)} döndürdü`;
  return t[neden] || "Çekilemedi";
}
