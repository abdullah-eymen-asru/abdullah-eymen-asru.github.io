/*
 * assets/js/donusturucu/pdfe-cevir.js — HERHANGİ bir dosyayı PDF bayt dizisine çevirir (PDF Düzenleyici, PDF Böl, Tarayıcı & Birleştirici ortak girişi).
 * Sıra: (1) gerçekten PDF mi? (başında çöp/BOM varsa ya da uzantı yanlışsa "%PDF-" başlığı aranıp kırpılır)
 *       (2) tarayıcıda çevrilebilen biçimler (Word .docx, PowerPoint .pptx/.ppt, HTML, Markdown, metin/kod, EPUB, tüm görseller)
 *       (3) yalnızca sunucuda okunanlar (doc, odt, rtf, xls, xlsx, ods, odp) → izin varsa sunucu otomatik uyanır ve LibreOffice ile çevirir
 *       (4) tanınmayan dosya: görsel mi / düz metin mi diye içeriğe bakılır; olmazsa AÇIK bir Türkçe hata verilir (genel "işlem tamamlanamadı" yok).
 * Hiçbir şey sessizce yutulmaz; her hata dosya adını ve ne yapılabileceğini söyler.
 */
import { turBul, FORMATLAR } from "./tur-matrisi.js";
import { baytlariOku, adsizAl } from "./ortak.js";

/** hata-metni.js uzun/özel Türkçe metni "İşlem tamamlanamadı"ya çevirmesin diye kullaniciMesaji ile işaretlenir. */
export function kmHata(m) { const e = new Error(m); e.kullaniciMesaji = m; return e; }
const PDF_IMZA = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
function imzaBul(u8) {
  const son = Math.min(u8.length - 5, 2048);
  for (let i = 0; i <= son; i++) { let ok = true; for (let j = 0; j < 5; j++) if (u8[i + j] !== PDF_IMZA[j]) { ok = false; break; } if (ok) return i; }
  return -1;
}
function metinMi(u8) {
  const n = Math.min(u8.length, 4096); if (!n) return false;
  let kontrol = 0;
  for (let i = 0; i < n; i++) { const b = u8[i]; if (b === 0) return false; if (b < 9 || (b > 13 && b < 32)) kontrol++; }
  return kontrol / n < 0.02;
}
export const DESTEKLENEN_METIN = "PDF, Word (docx/doc/odt/rtf), PowerPoint (pptx/ppt/odp), Excel (xlsx/xls/ods/csv), görsel (jpg/png/webp/gif/bmp/avif/svg/heic), HTML, Markdown, metin/kod, EPUB";

/**
 * @param {File|Blob} dosya
 * @param {{sunucuIzinli?:boolean, sunucuHazirla?:()=>Promise<boolean>, ilerle?:(o:number,m?:string)=>void}} [o]
 * @returns {Promise<{u8:Uint8Array, ad:string, kaynakTur:string, not:string}>}  ad = ".pdf" uzantılı, özgün gövde adı korunur
 */
export async function evrenselPdfeCevir(dosya, o = {}) {
  const ad0 = dosya.name || "belge";
  // Sunucu izni/uyandırma: belirtilmediyse Yetki Ayarları'ndaki "sunucu uyandırma" iznine bakılır (diğer araçlarla aynı mantık).
  const sunucuLazim = async () => {
    if (o.sunucuIzinli === undefined) { try { o.sunucuIzinli = await (await import("../core/sunucu-uyandir.js")).uyandirmaYetkisi(); } catch { o.sunucuIzinli = false; } }
    return o.sunucuIzinli;
  };
  const gov = adsizAl(ad0) || "belge";
  const u8 = new Uint8Array(await baytlariOku(dosya));
  if (!u8.length) throw kmHata(`${ad0}: dosya boş (0 bayt).`);

  // (1) PDF
  const i = imzaBul(u8);
  if (i === 0) return { u8, ad: `${gov}.pdf`, kaynakTur: "pdf", not: "" };
  if (i > 0) return { u8: u8.subarray(i), ad: `${gov}.pdf`, kaynakTur: "pdf", not: "Dosyanın başındaki fazlalık atıldı (PDF başlığı bulundu)." };

  const { tur } = turBul(dosya);
  const f = tur ? FORMATLAR[tur] : null;
  const pdfBlob = async (blob) => new Uint8Array(await blob.arrayBuffer());

  // (2) tarayıcıda çevrilebilenler
  if (tur && f && !f.sunucuOnly && f.aile !== "veri") {
    o.ilerle?.(0.1, `${ad0} PDF'e çevriliyor…`);
    const { donustur } = await import("./donustur.js");
    const uyar = [];
    try {
      const s = await donustur(dosya, tur, "pdf", { ilerle: o.ilerle, uyarilar: uyar });
      return { u8: await pdfBlob(s[0].blob), ad: `${gov}.pdf`, kaynakTur: tur, not: uyar[0] || `${f.ad} dosyası PDF'e çevrilerek açıldı.` };
    } catch (h) {
      if (!(await sunucuLazim())) throw kmHata(`${ad0}: ${f.ad} PDF'e çevrilemedi (${(h && h.message) || "bilinmeyen hata"}).`);
    }
  }
  // CSV/TSV → düz metin gibi (tablo biçimi korunmaz; sunucu varsa orada)
  // (3) sunucu (LibreOffice)
  const sunucudaMi = tur && (f?.sunucuOnly || f?.aile === "veri");
  if (sunucudaMi || (tur && f && !f.sunucuOnly)) {
    const { sunucuDestekler } = await import("./sunucu-matris.js");
    if (sunucuDestekler(tur, "pdf")) {
      if (!(await sunucuLazim())) throw kmHata(`${ad0}: ${f?.ad || tur} dosyası yalnızca sunucuda (LibreOffice) PDF'e çevrilebilir. Bunun için sunucu yetkin olmalı (Yetki Ayarları › sunucu uyandırma) ya da dosyayı Word/PDF olarak kaydedip ekle.`);
      o.ilerle?.(0.1, "Sunucu hazırlanıyor…");
      if (o.sunucuHazirla) await o.sunucuHazirla();
      else { try { const r = await (await import("../core/sunucu-uyandir.js")).sunucuyuUyandir("belge"); if (r && r.ok === false && r.hazir === false) throw kmHata(r.mesaj || "Sunucu uyandırılamadı."); } catch (h) { throw kmHata(`${ad0}: ${(h && h.message) || "Sunucu uyandırılamadı; biraz sonra tekrar dene."}`); } }
      const { sunucudaDonustur } = await import("./sunucu-donustur.js");
      const b = await sunucudaDonustur(dosya, "pdf", { ilerle: o.ilerle });
      return { u8: await pdfBlob(b), ad: `${gov}.pdf`, kaynakTur: tur, not: "Sunucuda (LibreOffice) PDF'e çevrildi." };
    }
  }
  if (tur === "csv" || tur === "json" || tur === "xml") {
    const { donustur } = await import("./donustur.js");
    const metin = new File([u8], `${gov}.txt`, { type: "text/plain" });
    const s = await donustur(metin, "txt", "pdf", {});
    return { u8: await pdfBlob(s[0].blob), ad: `${gov}.pdf`, kaynakTur: tur, not: "Veri dosyası düz metin olarak PDF'e yazıldı." };
  }

  // (4) tanınmayan: önce görsel dene, sonra metin
  try {
    const bmp = await createImageBitmap(dosya); bmp.close?.();
    const { gorsellerdenPdf } = await import("./motor-gorsel.js");
    return { u8: await pdfBlob(await gorsellerdenPdf([{ blob: dosya, ad: ad0 }], { sayfaBoyutu: "gorsel" })), ad: `${gov}.pdf`, kaynakTur: "gorsel", not: "Görsel olarak okunup PDF'e çevrildi." };
  } catch { /* görsel değil */ }
  if (metinMi(u8)) {
    const { donustur } = await import("./donustur.js");
    const metin = new File([u8], `${gov}.txt`, { type: "text/plain" });
    const s = await donustur(metin, "txt", "pdf", {});
    return { u8: await pdfBlob(s[0].blob), ad: `${gov}.pdf`, kaynakTur: "txt", not: "Düz metin olarak PDF'e yazıldı." };
  }
  throw kmHata(`${ad0}: bu dosya türü tanınmadı ve PDF'e çevrilemedi. Desteklenenler: ${DESTEKLENEN_METIN}.`);
}
