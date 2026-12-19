/**
 * assets/js/gundem/ayristir.js — Gündem 360: RSS 2.0 / Atom / RDF (RSS 1.0) ayrıştırıcı. SAF işlevler; ağa dokunmaz.
 * GÜVENLİK: Dışarıdan gelen XML/HTML ASLA DOM'a ham basılmaz. XML, DOMParser ile (betik çalıştırmaz) ayrıştırılır; açıklama metni
 * ikinci bir DOMParser("text/html") ile (pasif belge: betik/görsel yüklenmez) yalnızca textContent'e indirgenir. Çıktı: düz metin.
 * Bağlantılar yalnızca http/https kabul edilir. Görseller bilinçli olarak ALINMAZ (üçüncü taraf istek/izleme yok).
 */

const BOSLUK = /\s+/g;

/** FNV-1a 32-bit → kısa, kararlı kimlik (okundu/yer imi anahtarları için). */
export function kisaHash(metin) {
  let h = 0x811c9dc5;
  const s = String(metin);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

/** Yalnızca http(s) bağlantıyı döndürür (aksi hâlde null). */
export function guvenliBaglanti(ham) {
  try {
    const u = new URL(String(ham || "").trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch { return null; }
}

/** HTML/XML parçasını DÜZ metne çevirir (pasif belge; textContent). */
export function duzMetin(ham, sinir = 600) {
  let s = String(ham ?? "");
  if (!s) return "";
  if (s.length > 40000) s = s.slice(0, 40000);
  if (/[<&]/.test(s)) {
    try {
      const belge = new DOMParser().parseFromString(s, "text/html");
      belge.querySelectorAll("script,style,noscript,iframe,object,embed").forEach((n) => n.remove());
      s = belge.body ? belge.body.textContent || "" : s;
    } catch { s = s.replace(/<[^>]*>/g, " "); }
  }
  s = s.replace(BOSLUK, " ").trim();
  return s.length > sinir ? `${s.slice(0, sinir - 1).trimEnd()}…` : s;
}

const kelimeSay = (metin) => (metin ? metin.split(BOSLUK).filter(Boolean).length : 0);

const ilk = (kok, ...adlar) => {
  for (const ad of adlar) {
    const dugumler = kok.getElementsByTagName(ad);
    for (const d of dugumler) if (d.parentNode === kok) return d;
  }
  return null;
};
const metni = (kok, ...adlar) => { const d = ilk(kok, ...adlar); return d ? (d.textContent || "").trim() : ""; };

function tarihCoz(ham) {
  if (!ham) return null;
  const duz = ham.trim().replace(/([+-]\d\d)(\d\d)$/, "$1:$2");           // Al-Monitor: 2026-12-10T23:46:29-0500 (iki noktasız dilim) her tarayıcıda çözülsün
  const t = Date.parse(duz) || Date.parse(ham.trim());
  if (!Number.isFinite(t)) return null;
  const simdi = Date.now();
  return t > simdi + 36 * 3600 * 1000 ? simdi : t;   // saat dilimi hatasıyla "gelecek" tarihli öğeleri şimdiye çek
}

function baglantiBul(oge) {
  const l = ilk(oge, "link");
  if (l) {
    const href = l.getAttribute("href");
    if (href) {   // Atom: tercihen rel=alternate (ya da rel'siz)
      const hepsi = [...oge.getElementsByTagName("link")].filter((x) => x.parentNode === oge);
      const alt = hepsi.find((x) => (x.getAttribute("rel") || "alternate") === "alternate" && x.getAttribute("href")) || l;
      return guvenliBaglanti(alt.getAttribute("href"));
    }
    const t = (l.textContent || "").trim();
    if (t) return guvenliBaglanti(t);
  }
  const g = ilk(oge, "guid", "id");
  if (g) { const t = (g.textContent || "").trim(); if (/^https?:\/\//i.test(t)) return guvenliBaglanti(t); }
  return null;
}

/**
 * @param {string} xmlMetni
 * @returns {{ baslik: string, ogeler: Array<{baslik:string, link:string, ozet:string, tarih:number|null, yazar:string, yayinci:string, kelime:number}> }}
 */
export function akisAyristir(xmlMetni, { azami = 120 } = {}) {
  const belge = new DOMParser().parseFromString(String(xmlMetni || "").replace(/^﻿/, ""), "application/xml");
  if (belge.getElementsByTagName("parsererror").length || !belge.documentElement) throw new Error("XML ayrıştırılamadı");
  const kok = belge.documentElement;
  const dugumler = [...kok.getElementsByTagName("item")];
  const liste = dugumler.length ? dugumler : [...kok.getElementsByTagName("entry")];
  if (!liste.length && !/^(rss|feed|rdf:rdf)$/i.test(kok.nodeName)) throw new Error("Akış değil");
  const kanalBasligi = duzMetin(metni(kok.getElementsByTagName("channel")[0] || kok, "title"), 120);
  const ogeler = [];
  for (const o of liste.slice(0, azami * 2)) {
    const baslik = duzMetin(metni(o, "title"), 300);
    const link = baglantiBul(o);
    if (!baslik || !link) continue;
    const tamHam = metni(o, "content:encoded", "content");
    const ozetHam = metni(o, "description", "summary") || tamHam;
    const tam = duzMetin(tamHam, 20000);
    let ozet = duzMetin(ozetHam, 420);
    if (ozet && (ozet === baslik || baslik.startsWith(ozet) || ozet.startsWith(baslik) && ozet.length < baslik.length + 40)) ozet = "";   // Google News: açıklama başlığı tekrarlar
    const yayinciDugumu = o.getElementsByTagName("source")[0];
    ogeler.push({
      baslik, link, ozet,
      tarih: tarihCoz(metni(o, "pubDate", "dc:date", "published", "updated", "date")),
      yazar: duzMetin(metni(o, "dc:creator", "author", "creator") || (o.getElementsByTagName("name")[0]?.textContent || ""), 80),
      yayinci: yayinciDugumu ? duzMetin(yayinciDugumu.textContent || "", 80) : "",
      kelime: kelimeSay(tam),
    });
    if (ogeler.length >= azami) break;
  }
  return { baslik: kanalBasligi, ogeler };
}

/** Kategoriye göre makul okuma süresi (RSS çoğu zaman yalnızca özet verir; tam metin yoksa tahmin). */
const VARSAYILAN_DK = { genel: 2, ekonomi: 3, teknoloji: 4, siyaset: 8, thinktank: 9, ozel: 4 };
export function okumaSuresiDk(oge, kategori) {
  if (oge.kelime >= 180) return { dk: Math.max(1, Math.round(oge.kelime / 210)), kesin: true };
  return { dk: VARSAYILAN_DK[kategori] || 3, kesin: false };
}

/** Türkçe duyarlı arama normalleştirme (büyük/küçük harf + aksan). */
export function normalizeEt(s) {
  return String(s || "").toLocaleLowerCase("tr").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ı/g, "i");
}
