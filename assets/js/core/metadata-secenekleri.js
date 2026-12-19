/*
 * assets/js/core/metadata-secenekleri.js — Metadata (üst veri) temizliği için ORTAK, açıklayıcı seçenek paneli + PDF uygulayıcı.
 * Kullanan araçlar: PDF Böl & Ayıkla · Dosya Sıkıştır & Birleştir · Tarayıcı & Birleştirici (Metadata Temizleyici kendi motorunu kullanır).
 * Amaç: "metadata nedir, neyi silerim, neyden vazgeçerim?" sorusunu düz Türkçeyle yanıtlamak; kullanıcı hangi grubu sileceğini seçer.
 * Sayfa içeriği (yazılar, resimler, görünüm) HİÇBİR seçenekte değişmez. CSP: innerHTML/inline stil yok.
 */
export const META_GRUPLARI = [
  { id: "temel", ad: "Başlık, yazar, konu, anahtar kelimeler",
    siler: "Belgenin 'Özellikler' penceresinde görünen başlık, yazar adı, konu ve etiketler.",
    feragat: "Belgeyi arama motorları/dosya yöneticileri artık başlığıyla ya da yazarıyla bulamaz; kimin hazırladığı dosyadan anlaşılmaz." },
  { id: "yazilim", ad: "Üretici program ve sürüm",
    siler: "Dosyayı hangi programın (Word, LibreOffice, tarayıcı uygulaması…) ve hangi sürümün oluşturduğu bilgisi.",
    feragat: "Sorun çıkarsa 'hangi programla yapıldı' ipucu kaybolur; başka bir etkisi yoktur." },
  { id: "tarih", ad: "Oluşturma ve değiştirme tarihleri",
    siler: "Dosyanın ne zaman yapıldığı ve en son ne zaman değiştirildiği bilgisi.",
    feragat: "Dosyaları 'en yeni' sırasına göre dizmek zorlaşır; belgenin ne kadar eski olduğunu ispatlamak istiyorsan bunu SİLME." },
  { id: "gizli", ad: "Gizli ek bilgiler (XMP, düzenleme geçmişi, özel alanlar)",
    siler: "Standart pencerede görünmeyen gizli XML etiketleri (XMP), önceki düzenleme izleri, programların eklediği özel alanlar, sayfa/nesne üst verisi, sayfa küçük resimleri ve PDF içine gömülü JPEG görsellerin kendi EXIF/GPS/XMP bilgisi.",
    feragat: "Bazı programlarda 'etiket/telif/sürüm' bilgisi kaybolur; belge normal açılır ve yazdırılır." },
];

export const META_ACIKLAMA = "Metadata (üst veri), belgenin İÇERİĞİ DEĞİL, hakkındaki gizli bilgilerdir: kim hazırladı, hangi programla, ne zaman. Belgeyi paylaşmadan önce bunları silmek gizliliği artırır; sayfaların görünümü ve yazıları aynen kalır.";

function e(t, o = {}, ...c) {
  const x = document.createElement(t);
  for (const [k, v] of Object.entries(o)) { if (v == null || v === false) continue; if (k === "class") x.className = v; else if (k === "text") x.textContent = String(v); else x.setAttribute(k, v === true ? "" : String(v)); }
  for (const k of c) if (k != null) x.append(k);
  return x;
}
let sayac = 0;

/** @returns {{kok:HTMLElement, deger:()=>{aktif:boolean,temel:boolean,yazilim:boolean,tarih:boolean,gizli:boolean}, ayarla:(d:object)=>void}} */
export function metaPaneli({ aktif = false, onDegis } = {}) {
  const k = ++sayac;
  const ana = e("input", { type: "checkbox", id: `mp-ana-${k}`, class: "ui-surgu", "data-ui-sessiz": "" });
  ana.checked = aktif;
  const girdiler = {};
  const liste = e("div", { class: "mp-liste" });
  for (const g of META_GRUPLARI) {
    const c = e("input", { type: "checkbox", id: `mp-${g.id}-${k}` }); c.checked = true; girdiler[g.id] = c;
    c.addEventListener("change", () => onDegis?.());
    liste.append(e("label", { class: "mp-satir", for: c.id }, c,
      e("span", { class: "mp-metin" }, e("strong", { text: g.ad }), e("small", { text: `Silinir: ${g.siler}` }), e("small", { class: "mp-feragat", text: `Vazgeçtiğin şey: ${g.feragat}` }))));
  }
  const hizli = e("div", { class: "mp-hizli" });
  for (const [metin, deger] of [["✓ Hepsini seç", true], ["✕ Hiçbirini seçme", false]]) {
    const b = e("button", { type: "button", class: "mp-hizli-btn", text: metin });
    b.addEventListener("click", () => { for (const g of META_GRUPLARI) girdiler[g.id].checked = deger; onDegis?.(); });
    hizli.append(b);
  }
  // Sade ana görünüm: yalnızca tek anahtar. Grup seçimi, açıklamalar ve "hepsini seç" → kapalı duran "Gelişmiş seçenekler".
  const gelismis = e("details", { class: "mp-gelismis" }, e("summary", { text: "Gelişmiş seçenekler" }), e("p", { class: "mp-not", text: META_ACIKLAMA }), hizli, liste,
    e("p", { class: "mp-not", text: "Sayfa içeriği (yazı, resim, görünüm) değişmez. İstemediğin grubun işaretini kaldırırsan o bilgi belgede KALIR. Önce/sonra karşılaştırmalı ayrıntılı rapor (silinen/kalan alanlar, doğrulama, yüzde, PDF/CSV) için çıktıyı Araçlar › Metadata Temizleyici'ye ekleyebilirsin." }));
  const detay = e("div", { class: "mp-detay" }, gelismis);
  const ust = e("label", { class: "mp-ust", for: ana.id }, ana, e("span", { class: "mp-metin" }, e("strong", { text: "Üst veriyi (metadata) temizle" }), e("small", { text: "Yazar, konum, cihaz, tarih gibi gizli bilgileri siler; sayfa içeriği değişmez." })));
  const kok = e("div", { class: "mp-kutu" }, ust, detay);
  const guncelle = (ilk) => { detay.hidden = !ana.checked; if (ilk !== true) onDegis?.(); };   // kurulurken onDegis ÇAĞRILMAZ (çağıran değişkenler henüz hazır olmayabilir)
  ana.addEventListener("change", () => guncelle()); guncelle(true);
  const deger = () => ({ aktif: ana.checked, temel: !!girdiler.temel.checked, yazilim: !!girdiler.yazilim.checked, tarih: !!girdiler.tarih.checked, gizli: !!girdiler.gizli.checked });
  const ayarla = (d) => { if (!d) return; ana.checked = !!d.aktif; for (const g of META_GRUPLARI) if (g.id in d) girdiler[g.id].checked = !!d[g.id]; guncelle(); };
  return { kok, deger, ayarla };
}

/** Mevcut bir PDF belgesinde (pdf-lib) yalnızca SEÇİLEN grupları siler. `doc` updateMetadata:false ile yüklenmiş olmalı. */
export function pdfMetaUygula(doc, lib, s) {
  if (!s || !s.aktif) return;
  const { PDFName } = lib;
  const info = doc.context.trailerInfo?.Info ? doc.context.lookup(doc.context.trailerInfo.Info) : null;
  const sil = (...adlar) => { if (info && typeof info.delete === "function") for (const a of adlar) { try { info.delete(PDFName.of(a)); } catch { /* yok say */ } } };
  if (s.temel) sil("Title", "Author", "Subject", "Keywords");
  if (s.yazilim) sil("Producer", "Creator");
  if (s.tarih) sil("CreationDate", "ModDate");
  if (s.gizli) {
    sil("Trapped");
    try { if (info && typeof info.keys === "function") for (const key of info.keys()) { const ad = String(key.decodeText ? key.decodeText() : key).replace(/^\//, ""); if (!["Title", "Author", "Subject", "Keywords", "Producer", "Creator", "CreationDate", "ModDate"].includes(ad)) info.delete(key); } } catch { /* yok say */ }
    for (const a of ["Metadata", "PieceInfo"]) { try { if (doc.catalog.has(PDFName.of(a))) doc.catalog.delete(PDFName.of(a)); } catch { /* yok say */ } }
    derinTemizle(doc, lib);
  } else if (s.temel || s.yazilim || s.tarih) { /* XMP kalır */ }
}

/** SIFIRDAN oluşturulan PDF için: seçilmeyen gruplar varsayılan (güvenli) değerlerle yazılır; seçilenler hiç yazılmaz. Belge updateMetadata:false ile yaratılmış olmalı. */
export function yeniPdfMeta(doc, s, urun = "Asru PDF Araçları") {
  if (!s || !s.aktif) { doc.setProducer(urun); doc.setCreator(urun); return; }
  if (!s.yazilim) { doc.setProducer(urun); doc.setCreator(urun); }
  if (!s.tarih) { const t = new Date(); doc.setCreationDate(t); doc.setModificationDate(t); }
}
export const yeniBelgeSecenegi = (s) => (s && s.aktif ? { updateMetadata: false } : undefined);

/** Gömülü JPEG baytlarından EXIF/XMP/IPTC/yorum bölümlerini (APP1–APP15 hariç APP0/ICC/Adobe, COM) çıkarır; piksel verisine dokunmaz. Eşzamanlı. */
export function jpegBaytTemizle(u) {
  if (u[0] !== 0xff || u[1] !== 0xd8) return u;
  const cik = [u.subarray(0, 2)]; let o = 2;
  while (o + 4 <= u.length && u[o] === 0xff) {
    const m = u[o + 1]; if (m === 0xff) { o++; continue; }
    if (m === 0xda) break;
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { cik.push(u.subarray(o, o + 2)); o += 2; continue; }
    const uz = (u[o + 2] << 8) | u[o + 3]; if (uz < 2 || o + 2 + uz > u.length) return u;
    const icc = m === 0xe2 && String.fromCharCode(...u.subarray(o + 4, o + 15)) === "ICC_PROFILE";
    if (m === 0xe0 || m === 0xee || icc || !((m >= 0xe1 && m <= 0xef) || m === 0xfe)) cik.push(u.subarray(o, o + 2 + uz));
    o += 2 + uz;
  }
  cik.push(u.subarray(o));
  const n = cik.reduce((a, b) => a + b.length, 0), r = new Uint8Array(n); let k = 0; for (const b of cik) { r.set(b, k); k += b.length; }
  return r;
}
/** PDF: nesne XMP akışları, /PieceInfo, /Thumb, /LastModified ve gömülü JPEG görsellerin EXIF/GPS/XMP bilgisi (metadata-temizleyici/motor.js ile aynı kurallar). */
function derinTemizle(doc, lib) {
  try {
    const { PDFName, PDFRawStream, PDFDict } = lib; const ctx = doc.context;
    for (const [ref, nesne] of ctx.enumerateIndirectObjects()) {
      const d = nesne instanceof PDFRawStream ? nesne.dict : nesne instanceof PDFDict ? nesne : null; if (!d) continue;
      for (const a of ["Metadata", "PieceInfo", "Thumb", "LastModified"]) if (d.has(PDFName.of(a))) d.delete(PDFName.of(a));
      if (nesne instanceof PDFRawStream && String(d.get(PDFName.of("Subtype"))) === "/Image" && /DCTDecode/.test(String(d.get(PDFName.of("Filter")) || "")) && nesne.contents.length < 40 * 1024 * 1024) {
        const yeni = jpegBaytTemizle(nesne.contents); if (yeni.length < nesne.contents.length) ctx.assign(ref, PDFRawStream.of(d, yeni));
      }
    }
  } catch { /* yok say */ }
}
