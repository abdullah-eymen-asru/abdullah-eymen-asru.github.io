/*
 * assets/js/profil/ortak.js — Profil sekmesi (belgeler · etkinlikler · bağlantılar) ORTAK yardımcıları.
 * Hem herkese açık sayfa (sayfa.js) hem yönetim paneli (yonetim.js) bunu kullanır: aynı arama, sıralama, tarih ve dosya adresi mantığı tek yerde.
 * CSP: innerHTML YOK (yalnızca güvenli metin → DOM), satır içi stil/olay YOK.
 */

export const R2_WORKER = "https://r2-arsiv-worker.aeymena.workers.dev";

/** Belge türleri. Hepsi isteğe bağlı: tür seçilmezse "diger". */
export const BELGE_TURLERI = {
  lisans: { ad: "Lisans / Ruhsat", ikon: "🪪" },
  sertifika: { ad: "Sertifika", ikon: "🎓" },
  katilim: { ad: "Katılım Belgesi", ikon: "📜" },
  etkinlik: { ad: "Etkinlik / Fuar / Program", ikon: "🎟️" },
  diger: { ad: "Diğer", ikon: "📎" },
};
/** Panelde yeniden adlandırılan/eklenen türleri (profil_ayar.belge_turleri) AYNI nesneye işler. Yerleşik türler silinmez; yalnızca ad/ikon değişir. */
export function belgeTurleriUygula(ozel) {
  if (!ozel || typeof ozel !== "object") return;
  for (const [k, v] of Object.entries(ozel)) {
    if (!/^[a-z0-9_]{1,24}$/.test(k) || !v || typeof v.ad !== "string") continue;
    BELGE_TURLERI[k] = { ad: v.ad.slice(0, 40) || BELGE_TURLERI[k]?.ad || k, ikon: String(v.ikon || BELGE_TURLERI[k]?.ikon || "📎").slice(0, 4) };
  }
}
export const BOLUMLER = {
  belgeler: { ad: "Belgeler & Etkinlikler", kisa: "Belgeler", dosya: "_data/profil/belgeler.json", ikon: "🎓" },
  baglantilar: { ad: "Bağlantılar", kisa: "Bağlantılar", dosya: "_data/profil/baglantilar.json", ikon: "🔗" },
};
export const AYAR_DOSYASI = "_data/profil/ayar.json";
export const VARSAYILAN_AYAR = {
  sayfa_acik: true, belgeler_acik: true, baglantilar_acik: true,
  baslik: "Profil", aciklama: "", belgeler_siralama: "tarih", baglantilar_siralama: "manuel", cv_goster: true,
};

/* ------------------------------ küçük yardımcılar ------------------------------ */
export function el(etiket, ozellikler, ...cocuklar) {
  const n = document.createElement(etiket);
  if (ozellikler && typeof ozellikler === "object" && !(ozellikler instanceof Node)) {
    for (const [k, v] of Object.entries(ozellikler)) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : String(v));
    }
  } else if (ozellikler != null) cocuklar.unshift(ozellikler);
  for (const c of cocuklar.flat()) if (c != null && c !== false) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return n;
}

const ASCII = { "ı": "i", "İ": "i", "ş": "s", "Ş": "s", "ğ": "g", "Ğ": "g", "ç": "c", "Ç": "c", "ö": "o", "Ö": "o", "ü": "u", "Ü": "u" };
export const asciiYap = (s) => String(s || "").replace(/[ıİşŞğĞçÇöÖüÜ]/g, (c) => ASCII[c]).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
/** Arama için: Türkçe/aksan duyarsız, küçük harf, fazla boşluk yok. "Sertifika" ile "sertifıka" ve "SERTİFİKA" aynı bulunur. */
export const normalize = (s) => asciiYap(String(s || "").toLocaleLowerCase("tr")).toLowerCase().replace(/\s+/g, " ").trim();
export const slugYap = (s) => asciiYap(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

/** Kayıt kimliği: yalnızca küçük harf+rakam (GitHub JSON, Supabase text pk ve R2 adres anahtarında aynen kullanılır). */
export function yeniId(onek = "p") {
  const rastgele = crypto.getRandomValues(new Uint32Array(2));
  return (onek + Date.now().toString(36) + rastgele[0].toString(36) + rastgele[1].toString(36)).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 28);
}
export const idGecerli = (id) => /^[a-z0-9]{6,40}$/.test(String(id || ""));
export const yaziAnahtari = (id) => `profil-${id}`;

const AYLAR = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
/** "2024-05-12" → "12 Mayıs 2024"; "2024-05" → "Mayıs 2024"; "2024" → "2024". Bozuk girdi olduğu gibi döner. */
export function tarihYaz(t) {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(String(t || ""));
  if (!m) return String(t || "");
  const ay = m[2] ? AYLAR[Number(m[2]) - 1] : "";
  return [m[3] ? String(Number(m[3])) : "", ay, m[1]].filter(Boolean).join(" ");
}
export function boyutYaz(b) {
  const n = Number(b) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}
/** Adres güvenli mi: yalnızca http(s) ve mailto/tel. javascript:, data: vb. asla. */
export function guvenliUrl(u) {
  const s = String(u || "").trim();
  return /^(https?:\/\/|mailto:|tel:)/i.test(s) ? s : "";
}
export function alanAdi(u) {
  try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; }
}
export function dosyaTuru(d) {
  const ad = String(d?.ad || d?.orijinal || ""), mime = String(d?.mime || "");
  if (/^image\/(png|jpeg|gif|webp|avif)$/.test(mime) || /\.(png|jpe?g|gif|webp|avif)$/i.test(ad)) return "gorsel";
  if (mime === "application/pdf" || /\.pdf$/i.test(ad)) return "pdf";
  if (/^video\/(mp4|webm|ogg|quicktime)$/.test(mime) || /\.(mp4|webm|ogv|mov|m4v)$/i.test(ad)) return "video";
  if (/^audio\//.test(mime) || /\.(mp3|wav|m4a|ogg|oga|flac|aac)$/i.test(ad)) return "ses";
  if (/^text\/(plain|markdown|csv)$/.test(mime) || mime === "application/json" || /\.(txt|md|csv|json|log)$/i.test(ad)) return "metin";
  return "dosya";
}
export const dosyaIkon = (d) => ({ gorsel: "🖼️", pdf: "📕", video: "🎬", ses: "🎧", metin: "📝", dosya: "📄" })[dosyaTuru(d)];

/** R2 adres adı: boşluk/Türkçe harf temizlenir, çakışma -2 ile çözülür (/m/<anahtar>/<ad> kuralı: ^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$). */
export function dosyaAdiYap(ad, kullanilan = new Set()) {
  const m = /(\.[A-Za-z0-9]{1,10})$/.exec(String(ad)); const uz = m ? m[1].toLowerCase() : "";
  const g = asciiYap(String(ad).slice(0, uz ? -uz.length : undefined)).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^[-._]+|[-._]+$/g, "").slice(0, 120) || "dosya";
  let aday = `${g}${uz}`, n = 2;
  while (kullanilan.has(aday.toLowerCase())) aday = `${g}-${n++}${uz}`;
  return aday;
}

/* ------------------------------ güvenli mini Markdown ------------------------------ */
const kac = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function satirIci(metin) {
  let t = kac(metin);
  t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, ad, url) => {
    const g = guvenliUrl(url.replace(/&amp;/g, "&"));
    return g ? `<a href="${kac(g)}" target="_blank" rel="noopener noreferrer nofollow">${ad}</a>` : ad;
  });
  return t;
}
/** Başlık (#, ##), liste (-, 1.), alıntı (>), kod ve paragraf destekler. HTML girdisi KAÇIRILIR (script/etiket çalışmaz). Çıktı güvenli HTML metnidir. */
export function mdHtml(kaynak) {
  const satirlar = String(kaynak || "").replace(/\r\n?/g, "\n").split("\n");
  const cikti = []; let liste = null, para = [];
  const paraBitir = () => { if (para.length) { cikti.push(`<p>${satirIci(para.join(" "))}</p>`); para = []; } };
  const listeBitir = () => { if (liste) { cikti.push(`</${liste}>`); liste = null; } };
  for (const s of satirlar) {
    let m;
    if (!s.trim()) { paraBitir(); listeBitir(); continue; }
    if ((m = /^(#{1,4})\s+(.*)$/.exec(s))) { paraBitir(); listeBitir(); const d = Math.min(m[1].length + 2, 6); cikti.push(`<h${d}>${satirIci(m[2])}</h${d}>`); continue; }
    if ((m = /^\s*[-*]\s+(.*)$/.exec(s))) { paraBitir(); if (liste !== "ul") { listeBitir(); cikti.push("<ul>"); liste = "ul"; } cikti.push(`<li>${satirIci(m[1])}</li>`); continue; }
    if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(s))) { paraBitir(); if (liste !== "ol") { listeBitir(); cikti.push("<ol>"); liste = "ol"; } cikti.push(`<li>${satirIci(m[1])}</li>`); continue; }
    if ((m = /^>\s?(.*)$/.exec(s))) { paraBitir(); listeBitir(); cikti.push(`<blockquote>${satirIci(m[1])}</blockquote>`); continue; }
    listeBitir(); para.push(s.trim());
  }
  paraBitir(); listeBitir();
  return cikti.join("");
}
/** mdHtml çıktısını DOM'a güvenle yerleştirir (DOMParser ile; script/olay yok çünkü mdHtml zaten kaçırıyor). */
export function mdYerlestir(kap, kaynak) {
  const doc = new DOMParser().parseFromString(`<body>${mdHtml(kaynak)}</body>`, "text/html");
  kap.replaceChildren(...doc.body.childNodes);
}

/* ------------------------------ arama · sıralama ------------------------------ */
/** Bir kaydın aranabilir TÜM metni (başlık, kurum, açıklamalar, kimlik numaraları, etiketler, tür, tarih, dosya adları, bağlantı alan adı). */
export function aramaMetni(o, klasorAdi = "") {
  const tur = BELGE_TURLERI[o.tur]?.ad || "";
  const parcalar = [o.baslik, o.kurum, o.kisa, o.detay, o.yer, o.rol, tur, klasorAdi, tarihYaz(o.tarih), o.tarih, tarihYaz(o.bitis), o.url, alanAdi(o.url), o.baglanti,
    ...(o.etiketler || []), ...(o.kimlikler || []).flatMap((k) => [k.ad, k.deger]), ...(o.dosyalar || []).flatMap((d) => [d.ad, d.orijinal])];
  return normalize(parcalar.filter(Boolean).join(" "));
}
/** Boşlukla ayrılmış HER kelime geçmeli (VE mantığı). Boş arama her şeyi eşler. */
export function aramaEslesir(metin, sorgu) {
  const k = normalize(sorgu).split(" ").filter(Boolean);
  return k.every((x) => metin.includes(x));
}
const tarihAnahtari = (o) => String(o.tarih || "");
/** mod: "tarih" (yeniden eskiye — varsayılan: en eski en altta) | "tarih-eski" | "manuel" (sira alanı) | "ad". Tarihi olmayanlar hep sonda. */
export function sirala(liste, mod = "tarih") {
  const a = [...liste];
  const sonda = (x, y, f) => (!x && !y ? 0 : !x ? 1 : !y ? -1 : f);
  const ad = (x, y) => normalize(x.baslik).localeCompare(normalize(y.baslik), "tr");
  if (mod === "manuel") return a.sort((x, y) => (Number(x.sira ?? 1e9) - Number(y.sira ?? 1e9)) || ad(x, y));
  if (mod === "ad") return a.sort(ad);
  if (mod === "tarih-eski") return a.sort((x, y) => sonda(tarihAnahtari(x), tarihAnahtari(y), tarihAnahtari(x).localeCompare(tarihAnahtari(y))) || ad(x, y));
  return a.sort((x, y) => sonda(tarihAnahtari(x), tarihAnahtari(y), tarihAnahtari(y).localeCompare(tarihAnahtari(x))) || ad(x, y));
}

/* ------------------------------ dosya adresleri ------------------------------ */
/** Herkese açık kaydın dosyası: Worker /p/<kayit>/<ad> (her istekte DB doğrular: sayfa/bölüm/klasör açık + kayıt herkese açık; aksi hâlde 404). */
export function acikDosyaUrl(oge, dosya, { indir = false } = {}) {
  const yol = `${R2_WORKER}/p/${oge.id}/${encodeURIComponent(dosya.ad)}`;
  return indir ? `${yol}?indir=1` : yol;
}
/** Gizli kayıt (ya da yönetici önizlemesi): yalnızca oturumlu yetkili; kısa ömürlü imzalı adres (Worker yetkiyi doğrular). */
export async function gizliDosyaUrl(oge, dosya, { indir = false } = {}) {
  const { worker } = await import("../r2-arsiv/ortak.js");
  const r = await worker("/profil/indir", { alan: "profil", kayit: oge.id, ad: dosya.ad, satir_ici: !indir });
  return r.url;
}
// Yönetim paneli: herkese açık adres yalnızca sayfa + bölüm + klasör yayındayken çalışır (aksi halde 404).
// Bu yüzden panelde ve profil sayfasını yetkili olarak açınca her dosya, oturum yetkisiyle alınan imzalı adresten okunur.
let yonetimOnizlemesi = false;
export function yonetimOnizlemesiniAc() { yonetimOnizlemesi = true; }
export const imzaliGerekli = (oge) => yonetimOnizlemesi || !!oge.gizli;
/** Tek kapı: doğru adres. indir=true → orijinal dosya olarak indirir. */
export async function dosyaUrlCoz(oge, dosya, secenek = {}) {
  return imzaliGerekli(oge) ? gizliDosyaUrl(oge, dosya, secenek) : acikDosyaUrl(oge, dosya, secenek);
}

/** R2 medya durumu (site sahibi medyayı kapatmış olabilir): 5 dk oturum önbelleği, hata olursa "açık" varsayılır. */
export function medyaDurumu() {
  try { const k = JSON.parse(sessionStorage.getItem("r2_medya_durum") || "null"); if (k && Date.now() - k.t < 300000) return Promise.resolve(k.v); } catch { /* yoksay */ }
  return fetch(`${R2_WORKER}/medya-durum`, { credentials: "omit", referrerPolicy: "no-referrer" })
    .then((r) => (r.ok ? r.json() : { acik: true, gorsel_otomatik: true }))
    .then((v) => { try { sessionStorage.setItem("r2_medya_durum", JSON.stringify({ t: Date.now(), v })); } catch { /* yoksay */ } return v; })
    .catch(() => ({ acik: true, gorsel_otomatik: true }));
}
