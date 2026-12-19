/*
 * assets/js/dosya-sikistir/dosya-sikistir.js — Araçlar › Dosya Sıkıştır & Birleştir
 *  • SIKIŞTIR: PDF · görsel (JPG/PNG/WebP) · Word/PowerPoint/Excel (docx/pptx/xlsx/odt/odp/ods) · ZIP/EPUB · metin tabanlı (txt/csv/json/svg/xml/html/md) · diğer her dosya (ZIP).
 *    Her tür için 3 düzey (Hafif / Dengeli / Güçlü) ve düzeyin NE yaptığı ekranda açıklanır. Eski .doc/.ppt/.xls isteğe bağlı olarak sunucuda
 *    yeni biçime çevrilir (onayınla). Her dosya AYRI sıkıştırılır; sonuç kazanç sağlamıyorsa özgün korunur.
 *  • BİRLEŞTİR: PDF + görsel + Word/Excel/PowerPoint/OpenDocument/RTF/TXT/CSV/HTML → tek PDF. Office dosyaları sunucuda (LibreOffice) PDF'e çevrilir;
 *    istenirse birleşik PDF sunucuda Word ya da PowerPoint'e dönüştürülür (düzen bozulabilir; uyarı gösterilir).
 *  • "Sunucuyu uyandır" kutusu dosya seçmeden, en üstte görünür.
 * GİZLİLİK: sıkıştırma ve PDF/görsel birleştirme %100 tarayıcıdadır. Yalnızca KULLANICININ onayladığı office dönüştürmeleri sunucuya gider.
 * CSP: inline stil/olay yok; DOM yalnızca el() ile.
 */
import { supabase } from "../core/supabase-client.js";
import { el, hataMetni, indir, bayt, adsizAl, nefes } from "../donusturucu/ortak.js";
import { pdfjsAl, pdfLibAl, pdfAcSecenekleri } from "../donusturucu/pdf-yukle.js";
import { kutuphaneYukle } from "../donusturucu/cdn.js";
import { sunucudaDonustur } from "../donusturucu/sunucu-donustur.js";
import { sunucuDestekler, SUNUCU_UYKU_NOTU } from "../donusturucu/sunucu-matris.js";
import { sunucuUyandirKutusu, uyandirmaYetkisi, sunucuyuUyandir } from "../core/sunucu-uyandir.js";
import { ilerlemeEta } from "../core/ilerleme-eta.js";
import { ciktiPaneli } from "../core/cikti-indirme.js";
import { ZipYazici } from "../notlar/disa-aktar/zip.js";
import { metaPaneli, pdfMetaUygula } from "../core/metadata-secenekleri.js";
import { sekmeSifirlamaKaydet } from "../core/gezinme-kilidi.js";
import { hata as trHata } from "../core/hata-metni.js";

const kok = document.getElementById("ds-kok");
const SINIR = 300 * 1024 * 1024;
const SUNUCU_SINIR = 55 * 1024 * 1024;

/* ------------------------------ tür tanıma ------------------------------ */
const uz = (ad) => (/\.([A-Za-z0-9]{1,8})$/.exec(String(ad || "")) || [, ""])[1].toLowerCase();
const GORSEL = new Set(["jpg", "jpeg", "png", "webp", "bmp", "gif"]);
const OFFICE_ZIP = new Set(["docx", "pptx", "xlsx", "docm", "pptm", "xlsm", "odt", "odp", "ods"]);
const ZIPLI = new Set(["zip", "epub"]);
const METIN = new Set(["txt", "csv", "tsv", "json", "svg", "xml", "html", "htm", "md", "css", "js", "log"]);
const ESKI = { doc: "docx", ppt: "pptx", xls: "xlsx" };
const OFFICE_BIRLES = new Set(["doc", "docx", "odt", "rtf", "txt", "html", "htm", "xls", "xlsx", "ods", "csv", "ppt", "pptx", "pps", "ppsx", "odp"]);

function tur(ad) {
  const u = uz(ad);
  if (u === "pdf") return "pdf";
  if (GORSEL.has(u)) return "gorsel";
  if (OFFICE_ZIP.has(u)) return "office";
  if (ZIPLI.has(u)) return "zip";
  if (METIN.has(u)) return "metin";
  if (ESKI[u]) return "eski";
  return "diger";
}
const TUR_AD = { pdf: "PDF", gorsel: "Görsel", office: "Word / PowerPoint / Excel", zip: "ZIP / EPUB", metin: "Metin tabanlı", eski: "Eski Office (.doc .ppt .xls)", diger: "Diğer dosya" };

/** Her tür ve düzey için ekranda gösterilen AÇIKLAMA (ne yapar, neyi kaybettirir). */
const ACIKLAMA = {
  pdf: {
    hafif: "Yapıyı düzenler + belgedeki JPEG görselleri %85 kaliteyle, BOYUTUNU KÜÇÜLTMEDEN yeniden kodlar. Görünüm gözle farksız; yazı seçilebilir kalır. Kazanç: görsel ağırlıklı belgede ~%10–30.",
    dengeli: "JPEG ve ham (Flate) görselleri %65 kalite ve en çok 1600 px'e indirir. Yazılar seçilebilir kalır; görseller hafif sıkışır. Çoğu belge için önerilen. Kazanç: görsel ağırlıklı belgede ~%30–65.",
    guclu: "Her sayfayı 110 dpi resme çevirir. EN KÜÇÜK dosya; ama yazı artık seçilip aranamaz, bağlantı/form alanları kaybolur. Taranmış belgeler için uygundur. Kazanç: ~%50–90.",
    ozel: "Yöntemi, kaliteyi, boyutu ve çözünürlüğü sen belirlersin (aşağıdaki ayrıntılı ayarlar).",
  },
  gorsel: {
    hafif: "Kalite %85, boyut aynı. Gözle fark edilmez; küçük-orta kazanç (~%10–40).",
    dengeli: "Kalite %72, en uzun kenar en çok 2560 px. Ekranda ve yazıcıda iyi görünür (~%40–75).",
    guclu: "Kalite %55, en uzun kenar en çok 1600 px; PNG ise WebP'ye çevrilir. En küçük dosya; yakından bakınca kalite düşüşü görülebilir (~%60–90).",
    ozel: "Kalite, en büyük kenar ve çıktı biçimini sen seçersin.",
  },
  office: {
    hafif: "İçerik ve resimler aynı kalır; dosya yalnızca en yüksek kayıpsız sıkıştırmayla yeniden paketlenir (kazanç genelde %0–10).",
    dengeli: "Belge içindeki resimleri kalite %75, en çok 1920 px olacak şekilde küçültür (yazı/tablo/şekil değişmez). Resimli belgede ~%30–70.",
    guclu: "Resimleri kalite %55, en çok 1280 px'e küçültür. En küçük dosya; resimler yakında bulanık görünebilir (~%50–85).",
    ozel: "Resim kalitesini, en büyük kenarı ve küçük resim (thumbnail) silmeyi sen seçersin.",
  },
  zip: {
    hafif: "ZIP düzeyi 3: hızlı, hafif küçülme. İçerik aynı.",
    dengeli: "ZIP düzeyi 6: standart (çoğu ZIP aracının varsayılanı). İçerik aynı.",
    guclu: "ZIP düzeyi 9: en küçük, en yavaş. İçerik aynı; her ZIP/EPUB okuyucuyla açılır.",
    ozel: "0–9 arası ZIP (DEFLATE) düzeyini sen seçersin (aşağıdaki sıralı liste).",
  },
  metin: {
    hafif: "Satır sonu boşluklarını ve fazla boş satırları temizler. İçerik aynıdır.",
    dengeli: "Hafife ek olarak JSON/SVG/XML/HTML'de gereksiz boşluk ve yorumları siler (anlam değişmez; okunabilirlik azalır).",
    guclu: "Dengeli + sonucu .gz (gzip) olarak paketler. Çok küçülür; açmak için gzip destekli bir araç gerekir.",
    ozel: "Temizleme, küçültme ve gzip adımlarını tek tek aç/kapat.",
  },
  eski: {
    hafif: "Eski ikili biçimi SUNUCUDA yeni biçime (.docx/.pptx/.xlsx) çevirir; yeni biçim kendiliğinden daha küçüktür.",
    dengeli: "Sunucuda yeni biçime çevirir + içindeki resimleri kalite %75 / 1920 px'e küçültür.",
    guclu: "Sunucuda yeni biçime çevirir + resimleri kalite %55 / 1280 px'e küçültür.",
    ozel: "Sunucuda yeni biçime çevirir; resim ayarları Office ayrıntılı ayarlarıyla aynıdır.",
  },
  diger: {
    hafif: "Bu türde tarayıcıda anlamlı bir küçültme yoktur (ses/video/zaten sıkışık biçimler). Dosya kayıpsız ZIP'e konur (düzey 3).",
    dengeli: "Kayıpsız ZIP, düzey 6.",
    guclu: "Kayıpsız ZIP, düzey 9. Video/ses için Ses & Video Dönüştürücü aracını kullan.",
    ozel: "ZIP düzeyi 0–9 seçilir.",
  },
};
const DUZEYLER = [["hafif", "Hafif", "en az kayıp"], ["dengeli", "Dengeli", "önerilen"], ["guclu", "Güçlü", "en küçük"], ["ozel", "Özel", "ayrıntılı ayar"]];
/** ZIP (DEFLATE) düzeyleri — küçükten büyüğe sıralı, ne kazandırdığı/ne kadar sürdüğü açık. ZIP biçimi her sürümle (Windows, macOS, 7-Zip…) açılır. */
const ZIP_DUZEYLERI = [
  [0, "0 · Depola — sıkıştırmaz, en hızlı (yalnızca paketler)"], [1, "1 · En hızlı — en az küçülme"], [2, "2 · Çok hızlı"], [3, "3 · Hızlı — düşük küçülme"],
  [4, "4 · Hızlı-dengeli"], [5, "5 · Dengeli-hızlı"], [6, "6 · Standart (varsayılan; çoğu araç bunu kullanır)"], [7, "7 · İyi — biraz yavaş"],
  [8, "8 · Çok iyi — yavaş"], [9, "9 · En küçük — en yavaş"],
];
const ZIP_KOLAY = { hafif: 3, dengeli: 6, guclu: 9 };
/** Sunucu (Ghostscript) PDF ön ayarları. */
const SUNUCU_PDF = { hafif: ["baski", "300 dpi (baskı kalitesi)"], dengeli: ["kitap", "150 dpi (e-kitap kalitesi)"], guclu: ["ekran", "72 dpi (ekran kalitesi)"] };

/* ------------------------------ görsel yardımcıları ------------------------------ */
const blobAl = (c, tip, k) => new Promise((coz) => c.toBlob(coz, tip, k));
const MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", bmp: "image/bmp", gif: "image/gif" };

/** Görseli (jpeg/png/webp…) yeniden kodlar. {u8, w, h, mime} ya da null (çözülemedi). */
async function gorselKodla(u8, kaynakMime, { kalite, enBuyuk, hedefMime }) {
  let bmp;
  try { bmp = await createImageBitmap(new Blob([u8], { type: kaynakMime })); } catch { return null; }
  try {
    const olcek = Math.min(1, enBuyuk / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * olcek)), h = Math.max(1, Math.round(bmp.height * olcek));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d");
    if (hedefMime === "image/jpeg") { x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); }
    x.drawImage(bmp, 0, 0, w, h);
    const b = await blobAl(c, hedefMime, kalite);
    if (!b) return null;
    return { u8: new Uint8Array(await b.arrayBuffer()), w, h, mime: b.type || hedefMime };
  } finally { try { bmp.close?.(); } catch { /* yok say */ } }
}
/** Düzey adı + (özel ise) kullanıcı değerleri → türe göre ETKİN parametreler. */
function ayarCoz(t, duzey, ozel) {
  const o = ozel || {};
  if (t === "pdf") {
    if (duzey === "hafif") return { mod: "gorsel", kalite: 0.85, enBuyuk: 1e5, minBayt: 50 * 1024, flate: false };
    if (duzey === "dengeli") return { mod: "gorsel", kalite: 0.65, enBuyuk: 1600, minBayt: 20 * 1024, flate: true };
    if (duzey === "guclu") return { mod: "raster", dpi: 110, rasterKalite: 0.55 };
    return { mod: o.pdfMod || "gorsel", kalite: (o.kalite || 70) / 100, enBuyuk: o.enBuyuk || 1600, minBayt: 20 * 1024, flate: true, dpi: o.dpi || 110, rasterKalite: (o.kalite || 70) / 100 };
  }
  if (t === "gorsel") {
    if (duzey === "hafif") return { kalite: 0.85, enBuyuk: 1e5, format: "ayni" };
    if (duzey === "dengeli") return { kalite: 0.72, enBuyuk: 2560, format: "ayni" };
    if (duzey === "guclu") return { kalite: 0.55, enBuyuk: 1600, format: "guclu" };
    return { kalite: (o.kalite || 75) / 100, enBuyuk: o.enBuyuk || 2560, format: o.format || "ayni" };
  }
  if (t === "office" || t === "eski") {
    if (duzey === "hafif") return { kalite: null, enBuyuk: 0, thumb: false };
    if (duzey === "dengeli") return { kalite: 0.75, enBuyuk: 1920, thumb: false };
    if (duzey === "guclu") return { kalite: 0.55, enBuyuk: 1280, thumb: true };
    return { kalite: o.resimsiz ? null : (o.kalite || 70) / 100, enBuyuk: o.enBuyuk || 1600, thumb: !!o.thumb };
  }
  if (t === "zip" || t === "diger") return { seviye: duzey === "ozel" ? Number.isInteger(o.zipSeviye) ? o.zipSeviye : 6 : ZIP_KOLAY[duzey] };
  if (t === "metin") {
    if (duzey === "hafif") return { temizle: true, minify: false, gzip: false };
    if (duzey === "dengeli") return { temizle: true, minify: true, gzip: false };
    if (duzey === "guclu") return { temizle: true, minify: true, gzip: true };
    return { temizle: o.temizle !== false, minify: !!o.minify, gzip: !!o.gzip };
  }
  return {};
}

const BOS_CORE = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"/>';
const BOS_APP = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"/>';
const BOS_OZEL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"/>';
const BOS_ODF = '<?xml version="1.0" encoding="UTF-8"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.3"><office:meta/></office:document-meta>';

/* ------------------------------ sıkıştırıcılar ------------------------------ */
/** PDF üst verisini (Info + XMP) kaldırır. */
function pdfMetaTemizle(doc, lib) {
  const t = doc.context.trailerInfo;
  if (t?.Info) { try { doc.context.delete(t.Info); } catch { /* yok say */ } t.Info = undefined; }
  if (doc.catalog.has(lib.PDFName.of("Metadata"))) doc.catalog.delete(lib.PDFName.of("Metadata"));
}

async function pdfSikistir(u8, p, meta, ilerle) {
  const lib = await pdfLibAl();
  if (p.mod === "raster") {
    const pdfjs = await pdfjsAl();
    const gorev = pdfjs.getDocument(await pdfAcSecenekleri({ data: u8.slice(0) }));
    const js = await gorev.promise;
    try {
      const yeni = await lib.PDFDocument.create({ updateMetadata: false });
      for (let i = 1; i <= js.numPages; i++) {
        ilerle((i - 1) / js.numPages, `Sayfa ${i}/${js.numPages} resme çevriliyor…`);
        const sayfa = await js.getPage(i);
        const v1 = sayfa.getViewport({ scale: 1 });
        let olcek = (p.dpi || 110) / 72;
        if (v1.width * olcek * v1.height * olcek > 30e6) olcek = Math.sqrt(30e6 / (v1.width * v1.height));
        const v = sayfa.getViewport({ scale: olcek });
        const c = document.createElement("canvas"); c.width = Math.ceil(v.width); c.height = Math.ceil(v.height);
        const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
        await sayfa.render({ canvasContext: x, viewport: v, canvas: c }).promise;
        const b = await blobAl(c, "image/jpeg", p.rasterKalite || 0.55);
        const img = await yeni.embedJpg(new Uint8Array(await b.arrayBuffer()));
        yeni.addPage([v1.width, v1.height]).drawImage(img, { x: 0, y: 0, width: v1.width, height: v1.height });
        c.width = c.height = 0; sayfa.cleanup?.();
        await nefes();
      }
      if (!meta) { yeni.setProducer("Asru Dosya Sıkıştır"); }
      return { u8: await yeni.save({ useObjectStreams: true }), degisen: js.numPages, not: `${js.numPages} sayfa resme çevrildi (yazı artık seçilemez).` };
    } finally { try { await gorev.destroy(); } catch { /* yok say */ } }
  }
  const doc = await lib.PDFDocument.load(u8, { updateMetadata: false });
  let degisen = 0, adayVar = false;
  if (p.mod === "gorsel") {
    const { PDFName, PDFRawStream } = lib;
    const ad = (k) => PDFName.of(k);
    const liste = [...doc.context.enumerateIndirectObjects()];
    let pako = null;
    for (let n = 0; n < liste.length; n++) {
      const [ref, obj] = liste[n];
      if (!(obj instanceof PDFRawStream)) continue;
      const d = obj.dict;
      if (String(d.get(ad("Subtype"))) !== "/Image") continue;
      const filtre = String(d.get(ad("Filter"))), cs = String(d.get(ad("ColorSpace")));
      if (cs !== "/DeviceRGB" && cs !== "/DeviceGray") continue;
      if (d.has(ad("Mask")) || d.has(ad("Decode")) || d.has(ad("ImageMask"))) continue;
      if (obj.contents.length < (p.minBayt || 20480)) continue;
      let kaynak = null, mime = "image/jpeg";
      if (filtre === "/DCTDecode") { kaynak = obj.contents; adayVar = true; }
      else if (filtre === "/FlateDecode" && p.flate && !d.has(ad("DecodeParms")) && Number(d.get(ad("BitsPerComponent"))?.asNumber?.()) === 8) {
        adayVar = true;
        const w = d.get(ad("Width"))?.asNumber?.(), h = d.get(ad("Height"))?.asNumber?.(), kn = cs === "/DeviceRGB" ? 3 : 1;
        if (!w || !h || w * h > 40e6) continue;
        pako = pako || await kutuphaneYukle("pako");
        let ham; try { ham = (pako.default || pako).inflate(obj.contents); } catch { continue; }
        if (ham.length < w * h * kn) continue;
        const c = document.createElement("canvas"); c.width = w; c.height = h;
        const img = new ImageData(w, h);
        for (let i = 0, j = 0; i < w * h; i++) { if (kn === 3) { img.data[j++] = ham[i * 3]; img.data[j++] = ham[i * 3 + 1]; img.data[j++] = ham[i * 3 + 2]; } else { const g = ham[i]; img.data[j++] = g; img.data[j++] = g; img.data[j++] = g; } img.data[j++] = 255; }
        c.getContext("2d").putImageData(img, 0, 0);
        const b = await blobAl(c, "image/jpeg", 0.95); c.width = c.height = 0;
        kaynak = new Uint8Array(await b.arrayBuffer());
      }
      if (!kaynak) continue;
      ilerle(n / liste.length, `Görseller küçültülüyor… (${n + 1}/${liste.length})`);
      const s = await gorselKodla(kaynak, mime, { kalite: p.kalite, enBuyuk: p.enBuyuk, hedefMime: "image/jpeg" });
      if (!s || s.u8.length >= obj.contents.length * 0.92) continue;
      const yeniDict = doc.context.obj({ Type: "XObject", Subtype: "Image", Width: s.w, Height: s.h, ColorSpace: "DeviceRGB", BitsPerComponent: 8, Filter: "DCTDecode", Length: s.u8.length });
      if (d.has(ad("SMask"))) yeniDict.set(ad("SMask"), d.get(ad("SMask")));
      doc.context.assign(ref, PDFRawStream.of(yeniDict, s.u8));
      degisen++;
      await nefes();
    }
  }
  if (meta) pdfMetaUygula(doc, lib, meta);
  const cikti = await doc.save({ useObjectStreams: true });
  const not = p.mod === "yapi" ? "Yalnızca yapı düzenlendi." : degisen ? `${degisen} görsel küçültüldü.` : adayVar ? "Görseller zaten küçük/sıkışık; değiştirilmedi. Daha fazlası için Güçlü düzey ya da sunucuda sıkıştırmayı dene." : "Bu PDF'te yeniden sıkıştırılabilir görsel yok (yazı/vektör ağırlıklı). Daha fazla küçülme için Güçlü düzey ya da sunucuda sıkıştırmayı dene.";
  return { u8: cikti, degisen, not };
}

async function officeSikistir(u8, ad, p, meta, ilerle) {
  const JSZip = await kutuphaneYukle("jszip");
  const zip = await JSZip.loadAsync(u8);
  let degisen = 0;
  if (p.kalite) {
    const yollar = Object.keys(zip.files).filter((x) => !zip.files[x].dir && /(^|\/)(media|Pictures|images)\//i.test(x) && /\.(jpe?g|png)$/i.test(x));
    for (let i = 0; i < yollar.length; i++) {
      const x = yollar[i];
      ilerle(i / Math.max(1, yollar.length), `Resimler küçültülüyor… (${i + 1}/${yollar.length})`);
      const eski = await zip.file(x).async("uint8array");
      if (eski.length < 30 * 1024) continue;
      const jpeg = /\.jpe?g$/i.test(x);
      const s = await gorselKodla(eski, jpeg ? "image/jpeg" : "image/png", { kalite: p.kalite, enBuyuk: p.enBuyuk || 1920, hedefMime: jpeg ? "image/jpeg" : "image/png" });
      if (s && s.u8.length < eski.length * 0.9) { zip.file(x, s.u8); degisen++; }
      await nefes();
    }
  }
  if (p.thumb) for (const x of Object.keys(zip.files)) if (/(^|\/)(docProps\/thumbnail\.[a-z]+|Thumbnails\/thumbnail\.[a-z]+)$/i.test(x)) { /* ilişki dosyasında kalır; içeriği boşalt */ zip.file(x, new Uint8Array(0)); }
  if (meta) {
    if (zip.file("docProps/core.xml")) zip.file("docProps/core.xml", BOS_CORE);
    if (zip.file("docProps/app.xml")) zip.file("docProps/app.xml", BOS_APP);
    if (zip.file("docProps/custom.xml")) zip.file("docProps/custom.xml", BOS_OZEL);
    if (zip.file("meta.xml")) zip.file("meta.xml", BOS_ODF);
  }
  if (zip.file("mimetype")) zip.file("mimetype", await zip.file("mimetype").async("uint8array"), { compression: "STORE" });
  ilerle(0.95, "Yeniden paketleniyor…");
  const cikti = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 } });
  return { u8: cikti, degisen, not: degisen ? `${degisen} resim küçültüldü.` : p.kalite ? "Belgede küçültülecek büyük resim bulunamadı." : "" };
}

async function arsivSikistir(u8, seviye, ilerle) {
  const JSZip = await kutuphaneYukle("jszip");
  const zip = await JSZip.loadAsync(u8);
  if (zip.file("mimetype")) zip.file("mimetype", await zip.file("mimetype").async("uint8array"), { compression: "STORE" });
  return { u8: await zip.generateAsync({ type: "uint8array", compression: seviye === 0 ? "STORE" : "DEFLATE", compressionOptions: { level: Math.max(1, seviye) } }, (m) => ilerle(m.percent / 100, "Yeniden paketleniyor…")) };
}

async function gzipla(u8) {
  const akis = new Blob([u8]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(akis).arrayBuffer());
}
async function metinSikistir(u8, ad, p) {
  let m = new TextDecoder("utf-8").decode(u8);
  const u = uz(ad);
  if (p.temizle) m = m.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
  if (p.minify) {
    if (u === "json") { try { m = JSON.stringify(JSON.parse(m)); } catch { /* geçersiz JSON: dokunma */ } }
    else if (["svg", "xml", "html", "htm"].includes(u)) m = m.replace(/<!--[\s\S]*?-->/g, "").replace(/>\s+</g, "><").replace(/\n\s*/g, u === "html" || u === "htm" ? " " : "");
  }
  const cikti = new TextEncoder().encode(m);
  return p.gzip ? { u8: await gzipla(cikti), ekUzanti: ".gz" } : { u8: cikti };
}

async function zipeKoy(u8, ad, seviye) {
  const JSZip = await kutuphaneYukle("jszip");
  const z = new JSZip(); z.file(ad, u8, { compression: seviye === 0 ? "STORE" : "DEFLATE", compressionOptions: { level: Math.max(1, seviye) } });
  return await z.generateAsync({ type: "uint8array" });
}

/** Tek dosyayı sıkıştırır → { u8, ad, not, onceki, sonraki }. Dosya KENDİ ADIYLA iner (uzantı yalnızca biçim değişirse değişir). */
async function dosyaSikistir(dosya, o, ilerle) {
  const t = tur(dosya.name), u = uz(dosya.name), duzey = o.duzey;
  const p = ayarCoz(t, duzey, o.ozel);
  let u8 = new Uint8Array(await dosya.arrayBuffer());
  let sonuc = null, not = "";
  const govde = adsizAl(dosya.name);
  if (t === "pdf" && o.sunucu) {
    if (dosya.size > SUNUCU_SINIR) throw new Error("Dosya sunucu sınırını (55 MB) aşıyor; tarayıcıda sıkıştırmayı dene.");
    const [ayarAd, aciklama] = SUNUCU_PDF[duzey === "ozel" ? (o.ozel?.sunucuAyar || "dengeli") : duzey] || SUNUCU_PDF.dengeli;
    const blob = await sunucudaDonustur(dosya, "pdf", { islem: "sikistir", duzey: ayarAd, ilerle: (k, m) => ilerle(k, m) });
    sonuc = { u8: new Uint8Array(await blob.arrayBuffer()), ad: dosya.name }; not = `Sunucuda Ghostscript ile sıkıştırıldı — ${aciklama}; yazı seçilebilir kalır.`;
    if (o.meta) { const lib = await pdfLibAl(); const d = await lib.PDFDocument.load(sonuc.u8, { updateMetadata: false }); pdfMetaUygula(d, lib, o.meta); sonuc.u8 = await d.save({ useObjectStreams: true }); }
  } else if (t === "pdf") {
    try { const r = await pdfSikistir(u8, p, o.meta, ilerle); sonuc = { u8: r.u8, ad: dosya.name }; not = r.not; }
    catch (h) { if (/encrypt/i.test(h.message)) throw new Error("Bu PDF şifreli; önce şifresini kaldır."); throw h; }
  } else if (t === "gorsel") {
    const kaynak = MIME[u];
    const hedef = p.format === "webp" || (p.format === "guclu" && kaynak === "image/png") ? "image/webp" : p.format === "jpeg" ? "image/jpeg"
      : kaynak === "image/png" ? "image/png" : kaynak === "image/webp" ? "image/webp" : "image/jpeg";
    ilerle(0.2, "Görsel yeniden kodlanıyor…");
    const s = await gorselKodla(u8, kaynak, { kalite: p.kalite, enBuyuk: p.enBuyuk, hedefMime: hedef });
    if (!s) throw new Error("Görsel çözülemedi.");
    const yeniUz = s.mime === "image/webp" ? "webp" : s.mime === "image/png" ? "png" : "jpg";
    sonuc = { u8: s.u8, ad: yeniUz === (u === "jpeg" ? "jpg" : u) ? dosya.name : `${govde}.${yeniUz}` };
    not = "Yeniden kodlandığı için konum/cihaz (EXIF) bilgisi kalmaz." + (u === "gif" ? " Animasyonlu GIF ise yalnızca ilk kare alınır." : "");
  } else if (t === "office") {
    const r = await officeSikistir(u8, dosya.name, p, o.meta, ilerle); sonuc = { u8: r.u8, ad: dosya.name }; not = r.not;
  } else if (t === "zip") {
    const r = await arsivSikistir(u8, p.seviye, ilerle); sonuc = { u8: r.u8, ad: dosya.name }; not = `ZIP düzeyi ${p.seviye}.`;
  } else if (t === "metin") {
    const r = await metinSikistir(u8, dosya.name, p); sonuc = { u8: r.u8, ad: `${dosya.name}${r.ekUzanti || ""}` };
  } else if (t === "eski") {
    if (!o.sunucuIzni) throw new Error("Eski .doc/.ppt/.xls için sunucu kullanımı gerekir; hesabında sunucu izni yok.");
    if (dosya.size > SUNUCU_SINIR) throw new Error("Dosya sunucu sınırını (55 MB) aşıyor.");
    const hedef = ESKI[u];
    if (!sunucuDestekler(u, hedef)) throw new Error("Bu biçim sunucuda dönüştürülemiyor.");
    const blob = await sunucudaDonustur(dosya, hedef, { ilerle: (k, m) => ilerle(k * 0.8, m) });
    const yeni = new Uint8Array(await blob.arrayBuffer());
    const r = duzey === "hafif" && !o.meta ? { u8: yeni } : await officeSikistir(yeni, `${govde}.${hedef}`, p, o.meta, (k, m) => ilerle(0.8 + k * 0.2, m));
    sonuc = { u8: r.u8, ad: `${govde}.${hedef}` };
    not = `Sunucuda .${hedef} biçimine çevrildi (eski biçimin adı yerine yeni uzantı).`;
  } else {
    sonuc = { u8: await zipeKoy(u8, dosya.name, p.seviye), ad: `${dosya.name}.zip` };
    not = `Kayıpsız ZIP (düzey ${p.seviye}); bu türde büyük kazanç beklenmez.`;
  }
  if (sonuc.u8.length >= dosya.size && t !== "eski" && t !== "diger" && !(t === "pdf" && o.meta) && !(t === "metin" && p.gzip)) {
    return { u8, ad: dosya.name, not: `${not ? not + " " : ""}Daha küçük sonuç elde edilemedi; özgün dosya korundu.`, degismedi: true, onceki: dosya.size, sonraki: dosya.size };
  }
  return { ...sonuc, not, onceki: dosya.size, sonraki: sonuc.u8.length };
}

/* ------------------------------ birleştirme ------------------------------ */
async function gorselPdfSayfasi(lib, doc, dosya, a4) {
  let u8 = new Uint8Array(await dosya.arrayBuffer());
  const u = uz(dosya.name);
  let img;
  if (u === "jpg" || u === "jpeg") img = await doc.embedJpg(u8);
  else if (u === "png") img = await doc.embedPng(u8);
  else {
    const s = await gorselKodla(u8, MIME[u] || dosya.type, { kalite: 0.92, enBuyuk: 100000, hedefMime: "image/jpeg" });
    if (!s) throw new Error(`“${dosya.name}” görseli çözülemedi.`);
    img = await doc.embedJpg(s.u8);
  }
  const iw = img.width, ih = img.height;
  if (a4) {
    const W = 595.28, H = 841.89, M = 28;
    const yatay = iw > ih;
    const pw = yatay ? H : W, ph = yatay ? W : H;
    const o = Math.min((pw - 2 * M) / iw, (ph - 2 * M) / ih, 1.0 * (pw / iw));
    const w = iw * o, h = ih * o;
    doc.addPage([pw, ph]).drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  } else {
    const o = Math.min(1, 1200 / Math.max(iw, ih)) * 0.75;
    doc.addPage([iw * o, ih * o]).drawImage(img, { x: 0, y: 0, width: iw * o, height: ih * o });
  }
}

/* ------------------------------ arayüz ------------------------------ */
async function kur() {
  if (!kok) return;
  const { data: yetkili, error } = await supabase.rpc("donusturucu_yetkisi_var_mi");
  if (error) { kok.replaceChildren(el("p", { class: "auth-message error", text: hataMetni(error) })); return; }
  if (yetkili !== true) {
    kok.replaceChildren(el("div", { class: "ds-kart", role: "alert" }, el("h2", { text: "🚫 Erişim yok" }), el("p", { class: "ds-soluk", text: "Bu araca erişim yetkin bulunmuyor. Gerekirse site sahibinden talep et." })));
    return;
  }
  // Sunucu özellikleri, DİĞER araçlardaki "Sunucuyu uyandır" ile AYNI izne bağlıdır (Yetki Ayarları › Araçlar › sunucu_uyandir).
  const sunucuIzni = await uyandirmaYetkisi();
  const durum = {
    mod: "sikistir", duzey: "dengeli", meta: false, sunucuPdf: false, ozel: { pdfMod: "gorsel", kalite: 70, enBuyuk: 1600, dpi: 110, format: "ayni", zipSeviye: 6, temizle: true, minify: false, gzip: false, thumb: false, sunucuAyar: "dengeli" },
    sikDosyalar: [], sikSonuc: [], birDosyalar: [], birCikti: "pdf", birA4: true, birMeta: false, birMod: "tek", birAd: "", birSonuc: [], mesgul: false,
  };
  const metaPS = metaPaneli({ onDegis: () => { durum.meta = metaPS.deger().aktif; } });
  const metaPB = metaPaneli({ onDegis: () => { durum.birMeta = metaPB.deger().aktif; } });
  const metaSecimiS = () => (metaPS.deger().aktif ? metaPS.deger() : false);
  const ip = ilerlemeEta();
  const mesaj = el("p", { class: "ds-mesaj", role: "status", "aria-live": "polite" });
  const bildir = (m, hata = false) => { mesaj.textContent = m || ""; mesaj.classList.toggle("ds-hata", !!hata); };

  /* Sunucu kutusu: dosya seçilmeden önce EN ÜSTTE; izin yoksa HİÇ görünmez (diğer araçlarla aynı mantık). */
  let ustKart = null;
  if (sunucuIzni) {
    ustKart = el("div", { class: "ds-kart ds-sunucu" }, el("h3", { text: "⚡ Sunucu" }),
      el("p", { class: "ds-soluk", text: `Sıkıştırma ve PDF/görsel birleştirme cihazında yapılır. Sunucu; Word/PowerPoint/Excel dosyalarını PDF'e çevirmek (Birleştir), eski .doc/.ppt/.xls'yi yenilemek ve isteğe bağlı olarak PDF'i Ghostscript ile daha güçlü sıkıştırmak içindir. Gerektiğinde işlem başlarken sunucu OTOMATİK uyandırılır. ${SUNUCU_UYKU_NOTU}` }),
      sunucuUyandirKutusu({ hedef: "belge" }));
  }
  let uyandi = false;
  async function sunucuHazirla(ipucu) {
    if (uyandi || !sunucuIzni) return;
    ip.guncelle(0.02, "Sunucu uyandırılıyor (uykudaysa 30–60 sn sürebilir)…"); bildir("Sunucu uyandırılıyor…");
    const r = await sunucuyuUyandir("belge");
    if (r.ok && r.hazir) uyandi = true;
    if (!r.ok) bildir(`Sunucu uyandırılamadı: ${r.mesaj} İşlem yine de denenecek.`, true);
  }

  const modBar = el("div", { class: "ds-modlar", role: "tablist", "aria-label": "İşlem" });
  const govde = el("div", { class: "ds-govde" });
  const MODLAR = [["sikistir", "🗜️ Sıkıştır"], ["birlestir", "🧩 Birleştir"]];
  function cizMod() {
    modBar.replaceChildren(...MODLAR.map(([id, ad]) => {
      const b = el("button", { type: "button", class: "ds-mod", role: "tab", "aria-selected": String(durum.mod === id), text: ad });
      b.addEventListener("click", () => { if (durum.mesgul || durum.mod === id) return; durum.mod = id; bildir(""); ip.gizle(); cizMod(); cizGovde(); });
      return b;
    }));
  }
  const dosyaGirdi = (olay) => {
    const g = el("input", { type: "file", multiple: "", hidden: true });
    g.addEventListener("change", () => { if (g.files?.length) olay([...g.files]); g.value = ""; });
    return g;
  };
  const birakAlani = (girdi, metin, olay) => {
    const dugme = el("button", { type: "button", class: "ds-btn ds-birincil", text: "📂 Dosya seç" });
    dugme.addEventListener("click", () => girdi.click());
    const alan = el("div", { class: "ds-birak", tabindex: "0" }, dugme, girdi, el("p", { class: "ds-soluk", text: metin }));
    for (const o of ["dragenter", "dragover"]) alan.addEventListener(o, (e) => { e.preventDefault(); alan.classList.add("surukle"); });
    for (const o of ["dragleave", "drop"]) alan.addEventListener(o, (e) => { e.preventDefault(); alan.classList.remove("surukle"); });
    alan.addEventListener("drop", (e) => { const f = [...(e.dataTransfer?.files || [])]; if (f.length) olay(f); });
    return alan;
  };
  const anahtar = (id, baslik, aciklama, deger, degis) => {
    const k = el("input", { type: "checkbox", id, class: "ui-surgu", "data-ui-sessiz": "" }); k.checked = !!deger;
    k.addEventListener("change", () => degis(k.checked));
    return el("label", { class: "ds-onay", for: id }, k, el("span", {}, el("strong", { text: baslik }), aciklama ? el("small", { class: "ds-soluk", text: ` — ${aciklama}` }) : null));
  };
  const kaydirgac = (etiket, min, max, adim, deger, birim, degis) => {
    const g = el("input", { type: "range", min: String(min), max: String(max), step: String(adim), value: String(deger), class: "ds-aralik", "aria-label": etiket });
    const yaz = el("strong", { text: `${deger}${birim}` });
    g.addEventListener("input", () => { degis(Number(g.value)); yaz.textContent = `${g.value}${birim}`; });
    return el("label", { class: "ds-alan" }, el("span", {}, `${etiket}: `, yaz), g);
  };
  const secim = (etiket, secenekler, deger, degis, ipucu) => {
    const g = el("select", { class: "ds-girdi", "aria-label": etiket }, secenekler.map(([v, ad]) => el("option", { value: String(v), text: ad })));
    g.value = String(deger); g.addEventListener("change", () => degis(g.value));
    return el("label", { class: "ds-alan" }, el("span", { text: etiket }), g, ipucu ? el("small", { class: "ds-soluk", text: ipucu }) : null);
  };

  /* ------------ SIKIŞTIR ------------ */
  function ozelAyarlar(turler) {
    const o = durum.ozel, k = [];
    if (turler.includes("pdf")) {
      k.push(el("h4", { text: "PDF" }),
        secim("Yöntem", [["yapi", "Yalnızca yapı (görsellere dokunma)"], ["gorsel", "Görselleri küçült (yazı seçilebilir kalır)"], ["raster", "Sayfaları resme çevir (en küçük; yazı seçilemez)"]], o.pdfMod, (v) => { o.pdfMod = v; }),
        kaydirgac("Görsel kalitesi", 20, 95, 5, o.kalite, "%", (v) => { o.kalite = v; }),
        kaydirgac("Görsel en büyük kenar (yalnızca 'Görselleri küçült')", 400, 4000, 100, o.enBuyuk, " px", (v) => { o.enBuyuk = v; }),
        kaydirgac("Sayfa çözünürlüğü (yalnızca 'Sayfaları resme çevir')", 50, 200, 10, o.dpi, " dpi", (v) => { o.dpi = v; }));
      if (sunucuIzni) k.push(secim("Sunucu (Ghostscript) ön ayarı", [["baski", "Baskı — 300 dpi (en iyi kalite)"], ["dengeli", "Kitap — 150 dpi (önerilen)"], ["guclu", "Ekran — 72 dpi (en küçük)"]], o.sunucuAyar === "hafif" ? "baski" : o.sunucuAyar, (v) => { o.sunucuAyar = v === "baski" ? "hafif" : v; }));
    }
    if (turler.includes("gorsel")) k.push(el("h4", { text: "Görsel" }), kaydirgac("Kalite", 20, 95, 5, o.kalite, "%", (v) => { o.kalite = v; }),
      kaydirgac("En büyük kenar", 400, 8000, 100, o.enBuyuk > 4000 ? 4000 : o.enBuyuk, " px", (v) => { o.enBuyuk = v; }),
      secim("Çıktı biçimi", [["ayni", "Aynı biçim"], ["webp", "WebP (genelde en küçük)"], ["jpeg", "JPEG (saydamlık kaybolur)"]], o.format, (v) => { o.format = v; }));
    if (turler.includes("office") || turler.includes("eski")) k.push(el("h4", { text: "Word / PowerPoint / Excel" }), kaydirgac("Resim kalitesi", 20, 95, 5, o.kalite, "%", (v) => { o.kalite = v; }),
      anahtar("ds-thumb", "Küçük resmi (thumbnail) sil", "dosya önizlemesi boşaltılır", o.thumb, (v) => { o.thumb = v; }));
    if (turler.includes("zip") || turler.includes("diger")) k.push(el("h4", { text: "ZIP / EPUB / diğer dosyalar" }), secim("ZIP düzeyi (sıralı)", ZIP_DUZEYLERI, o.zipSeviye, (v) => { o.zipSeviye = Number(v); }, "Büyük düzey = daha küçük ama daha yavaş. Sonuç her ZIP aracıyla açılır."));
    if (turler.includes("metin")) k.push(el("h4", { text: "Metin tabanlı" }), anahtar("ds-mt1", "Boşlukları temizle", "satır sonu boşlukları, fazla boş satırlar", o.temizle, (v) => { o.temizle = v; }),
      anahtar("ds-mt2", "Küçült (minify)", "JSON/SVG/XML/HTML boşluk ve yorum", o.minify, (v) => { o.minify = v; }), anahtar("ds-mt3", "gzip (.gz) olarak paketle", "", o.gzip, (v) => { o.gzip = v; }));
    return el("div", { class: "ds-ozel" }, k);
  }

  function cizSikistir() {
    const ekle = (dosyalar) => {
      for (const f of dosyalar) {
        if (f.size > SINIR) { bildir(`“${f.name}” çok büyük (${bayt(f.size)}); üst sınır ${bayt(SINIR)}.`, true); continue; }
        durum.sikDosyalar.push(f);
      }
      durum.sikSonuc = []; cizGovde();
    };
    const alan = birakAlani(dosyaGirdi(ekle), "Her türden dosya seçebilirsin (birden fazla olabilir). Her dosya AYRI sıkıştırılır ve KENDİ ADIYLA iner; dosyaların cihazından çıkmaz (sunucu seçeneği hariç).", ekle);

    const duzeyKutu = el("div", { class: "ds-duzeyler", role: "radiogroup", "aria-label": "Sıkıştırma düzeyi" });
    for (const [id, ad, alt] of DUZEYLER) {
      const b = el("button", { type: "button", class: "ds-duzey", role: "radio", "aria-checked": String(durum.duzey === id) }, el("strong", { text: ad }), el("small", { text: alt }));
      b.addEventListener("click", () => { durum.duzey = id; durum.sikSonuc = []; cizGovde(); });
      duzeyKutu.append(b);
    }
    const turler = [...new Set(durum.sikDosyalar.map((f) => tur(f.name)))];
    const gosterTur = turler.length ? turler : ["pdf", "gorsel", "office", "zip", "metin", "diger"];
    const aciklama = durum.duzey === "ozel" ? null : el("dl", { class: "ds-aciklama" });
    if (aciklama) for (const t of gosterTur) aciklama.append(el("dt", { text: TUR_AD[t] }), el("dd", { text: ACIKLAMA[t][durum.duzey] }));
    const ozel = durum.duzey === "ozel" ? ozelAyarlar(gosterTur) : null;
    const zipListe = durum.duzey !== "ozel" && (gosterTur.includes("zip") || gosterTur.includes("diger")) ? el("details", { class: "ds-detay" }, el("summary", { text: "ZIP düzeyleri 0–9 ne demek?" }),
      el("ol", { class: "ds-zip-liste", start: "0" }, ZIP_DUZEYLERI.map(([, ad]) => el("li", { text: ad })))) : null;

    const sunucuPdfVar = sunucuIzni && durum.sikDosyalar.some((f) => tur(f.name) === "pdf");
    const sunucuPdfKutu = sunucuPdfVar ? anahtar("ds-sunucu-pdf", "PDF'leri sunucuda sıkıştır (Ghostscript)", `Daha güçlü ve yazıyı koruyan sıkıştırma; dosya sunucuya gider, işlem sonunda silinir. Düzey: ${durum.duzey === "ozel" ? "özel ön ayar" : SUNUCU_PDF[durum.duzey]?.[1] || ""}.`, durum.sunucuPdf, (v) => { durum.sunucuPdf = v; }) : null;
    const eskiVar = durum.sikDosyalar.some((f) => tur(f.name) === "eski");
    const eskiNot = eskiVar ? el("p", { class: "ds-uyari", text: sunucuIzni ? "Eski .doc/.ppt/.xls dosyaları sunucuda yeni biçime çevrilir (sunucu otomatik uyandırılır)." : "Eski .doc/.ppt/.xls için sunucu gerekir; hesabında sunucu izni olmadığından bu dosyalar sıkıştırılamaz." }) : null;
    const metaKutu = metaPS.kok;   // PDF için grup grup seçilir; Office/ODF dosyalarında seçili ise tüm özellik/uygulama bilgisi boşaltılır; görsellerde EXIF zaten kalmaz

    const liste = el("ul", { class: "ds-dosyalar" });
    durum.sikDosyalar.forEach((f, i) => {
      const sil = el("button", { type: "button", class: "ds-btn ds-kucuk", "aria-label": `${f.name} dosyasını listeden çıkar`, text: "✕" });
      sil.addEventListener("click", () => { durum.sikDosyalar.splice(i, 1); durum.sikSonuc = []; cizGovde(); });
      const s = durum.sikSonuc[i];
      liste.append(el("li", { class: "ds-dosya" },
        el("div", { class: "ds-dosya-ust" }, el("span", { class: "ds-ad", text: f.name }), el("span", { class: "ds-rozet", text: TUR_AD[tur(f.name)] }), sil),
        s ? null : el("small", { class: "ds-soluk", text: bayt(f.size) }),
        s ? sonucSatiri(s) : null));
    });

    const basla = el("button", { type: "button", class: "ds-btn ds-birincil", text: "🗜️ Sıkıştır" });
    basla.disabled = !durum.sikDosyalar.length || durum.mesgul;
    basla.addEventListener("click", async () => {
      durum.mesgul = true; basla.disabled = true; durum.sikSonuc = []; ip.baslat("Başlıyor…");
      const N = durum.sikDosyalar.length;
      try {
        if (durum.sikDosyalar.some((f) => tur(f.name) === "eski" || (durum.sunucuPdf && tur(f.name) === "pdf"))) await sunucuHazirla();
        for (let i = 0; i < N; i++) {
          const f = durum.sikDosyalar[i];
          const on = `(${i + 1}/${N}) ${f.name}: `;
          ip.adim(i, N, 0, on + "başlıyor…");
          try {
            durum.sikSonuc[i] = await dosyaSikistir(f, { duzey: durum.duzey, ozel: durum.ozel, meta: metaSecimiS(), sunucu: durum.sunucuPdf && sunucuIzni, sunucuIzni }, (k, m) => ip.adim(i, N, Math.min(0.99, Math.max(0, k || 0)), on + (m || "")));
          } catch (h) { durum.sikSonuc[i] = { hata: trHata(h) }; }
          await nefes();
        }
        ip.bitir("Bitti — sonuçlar aşağıda");
        bildir("");
      } finally { durum.mesgul = false; cizGovde(); }
    });
    const temizle = el("button", { type: "button", class: "ds-btn", text: "Listeyi temizle" });
    temizle.disabled = !durum.sikDosyalar.length || durum.mesgul;
    temizle.addEventListener("click", () => { durum.sikDosyalar = []; durum.sikSonuc = []; bildir(""); ip.gizle(); cizGovde(); });
    const hazirlar = durum.sikSonuc.filter((s) => s && s.u8);
    const toplam = hazirlar.length ? el("p", { class: "ds-ozet", text: `Toplam: ${bayt(hazirlar.reduce((a, s) => a + s.onceki, 0))} → ${bayt(hazirlar.reduce((a, s) => a + s.sonraki, 0))}` }) : null;
    const panel = ciktiPaneli(() => durum.sikSonuc.filter((s) => s && s.u8).map((s) => ({ ad: s.ad, u8: s.u8 })), { baslik: "Sıkıştırılan dosyaları indir", zipAdi: "sikistirilmis-dosyalar.zip" });

    return [
      el("div", { class: "ds-kart" }, el("h3", { text: "1 · Dosyalar" }), alan, liste),
      el("div", { class: "ds-kart" }, el("h3", { text: "2 · Sıkıştırma düzeyi" }), duzeyKutu, aciklama, zipListe, ozel, sunucuPdfKutu, eskiNot, metaKutu),
      el("div", { class: "ds-kart" }, el("h3", { text: "3 · Sıkıştır" }), el("div", { class: "ds-satir" }, basla, temizle), ip.kok, toplam),
      panel.kok,
    ];
  }

  function sonucSatiri(s) {
    if (s.hata) return el("p", { class: "ds-hata ds-sonuc", text: `⚠️ ${s.hata}` });
    const yuzde = s.onceki ? Math.round((1 - s.sonraki / s.onceki) * 100) : 0;
    const ind = el("button", { type: "button", class: "ds-btn ds-kucuk", text: "⬇️ İndir" });
    ind.addEventListener("click", () => indir(new Blob([s.u8]), s.ad));
    return el("div", { class: "ds-sonuc" },
      el("div", { class: "ds-sonuc-ust" }, el("strong", { text: `${bayt(s.onceki)} → ${bayt(s.sonraki)}` }), el("span", { class: yuzde > 0 ? "ds-kazanc" : "ds-soluk", text: yuzde > 0 ? `%${yuzde} küçüldü` : "değişmedi" }), ind),
      s.not ? el("small", { class: "ds-soluk", text: s.not }) : null);
  }

  /* ------------ BİRLEŞTİR ------------ */
  const sunucuGerekir = (f) => uz(f.name) !== "pdf" && !GORSEL.has(uz(f.name));
  function cizBirlestir() {
    const ekle = (dosyalar) => {
      for (const f of dosyalar) {
        const u = uz(f.name);
        if (u !== "pdf" && !GORSEL.has(u) && !OFFICE_BIRLES.has(u)) { bildir(`“${f.name}” birleştirilemez (desteklenen: PDF, görsel, Word, Excel, PowerPoint, OpenDocument, RTF, TXT, CSV, HTML).`, true); continue; }
        if (sunucuGerekir(f) && !sunucuIzni) { bildir(`“${f.name}” için sunucu gerekir; hesabında sunucu izni yok. PDF ve görseller birleştirilebilir.`, true); continue; }
        if (f.size > SINIR) { bildir(`“${f.name}” çok büyük (${bayt(f.size)}).`, true); continue; }
        durum.birDosyalar.push(f);
      }
      durum.birSonuc = []; cizGovde();
    };
    const alan = birakAlani(dosyaGirdi(ekle), `PDF, görsel${sunucuIzni ? ", Word, Excel, PowerPoint, OpenDocument, RTF, TXT, CSV, HTML" : ""} — karışık seçebilirsin. Sıra aşağıda değiştirilebilir. Word/PowerPoint dosyaları varsa sunucu otomatik uyandırılıp PDF'e çevrilir.`, ekle);

    const liste = el("ol", { class: "ds-siralama" });
    const hareket = (i, d) => { const j = i + d; if (j < 0 || j >= durum.birDosyalar.length) return; [durum.birDosyalar[i], durum.birDosyalar[j]] = [durum.birDosyalar[j], durum.birDosyalar[i]]; cizGovde(); };
    durum.birDosyalar.forEach((f, i) => {
      const yukari = el("button", { type: "button", class: "ds-btn ds-kucuk", "aria-label": "Yukarı taşı", text: "↑" });
      const asagi = el("button", { type: "button", class: "ds-btn ds-kucuk", "aria-label": "Aşağı taşı", text: "↓" });
      const sil = el("button", { type: "button", class: "ds-btn ds-kucuk", "aria-label": "Listeden çıkar", text: "✕" });
      yukari.disabled = i === 0; asagi.disabled = i === durum.birDosyalar.length - 1;
      yukari.addEventListener("click", () => hareket(i, -1)); asagi.addEventListener("click", () => hareket(i, 1));
      sil.addEventListener("click", () => { durum.birDosyalar.splice(i, 1); durum.birSonuc = []; cizGovde(); });
      liste.append(el("li", { class: "ds-sira" },
        el("span", { class: "ds-ad", text: f.name }), el("span", { class: "ds-rozet", text: sunucuGerekir(f) ? "sunucu" : "cihazda" }), el("small", { class: "ds-soluk", text: bayt(f.size) }),
        el("span", { class: "ds-sira-btn" }, yukari, asagi, sil)));
    });
    const adSirala = el("button", { type: "button", class: "ds-btn", text: "A→Z sırala" });
    adSirala.disabled = durum.birDosyalar.length < 2;
    adSirala.addEventListener("click", () => { durum.birDosyalar.sort((a, b) => a.name.localeCompare(b.name, "tr", { numeric: true })); cizGovde(); });

    const sunucuVar = durum.birDosyalar.some(sunucuGerekir);
    const sunucuNotu = sunucuVar ? el("p", { class: "ds-uyari", text: "Word/Excel/PowerPoint dosyaları sunucuda PDF'e çevrilir; sunucu otomatik uyandırılır (uykudaysa ilk dosya 30–60 sn daha uzun sürebilir). Dosyalar işlem sonunda sunucudan silinir." }) : null;
    const a4Kutu = durum.birDosyalar.some((f) => GORSEL.has(uz(f.name))) ? anahtar("ds-a4", "Görselleri A4 sayfaya sığdır", "kapalıysa sayfa görselin boyutunda olur", durum.birA4, (v) => { durum.birA4 = v; }) : null;
    const metaKutu = metaPB.kok;
    const cikisSecim = secim("Çıktı", [["tek", "Tek birleşik dosya"], ["ayri", "Her dosya ayrı PDF (birleştirmeden)"], ["ikisi", "Hem birleşik hem ayrı PDF'ler"]], durum.birMod, (v) => { durum.birMod = v; });
    const biciSecim = secim("Birleşik dosya biçimi", [["pdf", "PDF (önerilen — görünüm birebir korunur)"], ...(sunucuIzni ? [["docx", "Word (.docx) — sunucuda çevrilir; düzen bozulabilir"], ["pptx", "PowerPoint (.pptx) — sunucuda çevrilir; düzen bozulabilir"]] : [])], durum.birCikti, (v) => { durum.birCikti = v; cizGovde(); });
    const ciktiNot = durum.birCikti !== "pdf" ? el("p", { class: "ds-uyari", text: "⚠️ PDF'ten Word/PowerPoint'e çeviri sayfa düzenini birebir koruyamaz (metin kutuları ve satır sonları değişebilir)." }) : null;
    const adGirdi = el("input", { type: "text", class: "ds-girdi", maxlength: "120", value: durum.birAd, placeholder: durum.birDosyalar[0] ? `Boşsa: ${adsizAl(durum.birDosyalar[0].name)}` : "Birleşik dosya adı", "aria-label": "Birleşik dosya adı" });
    adGirdi.addEventListener("input", () => { durum.birAd = adGirdi.value; });
    const adAlan = el("label", { class: "ds-alan" }, el("span", { text: "Birleşik dosya adı (uzantı otomatik)" }), adGirdi);

    const basla = el("button", { type: "button", class: "ds-btn ds-birincil", text: "🧩 Birleştir" });
    basla.disabled = durum.birDosyalar.length < (durum.birMod === "ayri" ? 1 : 2) || durum.mesgul;
    basla.addEventListener("click", async () => {
      durum.mesgul = true; basla.disabled = true; durum.birSonuc = []; ip.baslat("Başlıyor…");
      const N = durum.birDosyalar.length;
      try {
        const lib = await pdfLibAl();
        const hedef = await lib.PDFDocument.create({ updateMetadata: false });
        const ayrilar = [];
        if (durum.birDosyalar.some(sunucuGerekir) || durum.birCikti !== "pdf") await sunucuHazirla();
        for (let i = 0; i < N; i++) {
          const f = durum.birDosyalar[i], u = uz(f.name);
          const on = `(${i + 1}/${N}) ${f.name}: `;
          ip.adim(i, N, 0.05, on + "işleniyor…");
          let kaynakPdf;                    // bu dosyanın PDF baytları
          if (GORSEL.has(u)) {
            const tek = await lib.PDFDocument.create({ updateMetadata: false });
            await gorselPdfSayfasi(lib, tek, f, durum.birA4);
            kaynakPdf = await tek.save({ useObjectStreams: true });
          } else if (u === "pdf") kaynakPdf = new Uint8Array(await f.arrayBuffer());
          else {
            if (!sunucuIzni) throw new Error(`“${f.name}” için sunucu izni gerekir.`);
            if (f.size > SUNUCU_SINIR) throw new Error(`“${f.name}” sunucu sınırını (55 MB) aşıyor.`);
            if (!sunucuDestekler(u, "pdf")) throw new Error(`“${f.name}” PDF'e çevrilemiyor.`);
            const b = await sunucudaDonustur(f, "pdf", { ilerle: (k, m) => ip.adim(i, N, 0.05 + 0.9 * (k || 0), on + (m || "")) });
            kaynakPdf = new Uint8Array(await b.arrayBuffer());
          }
          if (durum.birMod !== "tek") {
            let cikanPdf = kaynakPdf;
            if (durum.birMeta) { const d = await lib.PDFDocument.load(kaynakPdf, { updateMetadata: false }); pdfMetaUygula(d, lib, metaPB.deger()); cikanPdf = await d.save({ useObjectStreams: true }); }
            ayrilar.push({ ad: `${adsizAl(f.name)}.pdf`, u8: cikanPdf });
          }
          if (durum.birMod !== "ayri") {
            let kaynak;
            try { kaynak = await lib.PDFDocument.load(kaynakPdf, { updateMetadata: false }); }
            catch (h) { throw new Error(/encrypt/i.test(h.message) ? `“${f.name}” şifreli bir PDF; önce şifresini kaldır.` : `“${f.name}” okunamadı.`); }
            for (const s of await hedef.copyPages(kaynak, kaynak.getPageIndices())) hedef.addPage(s);
          }
          ip.adim(i + 1, N, 0, on + "tamam");
          await nefes();
        }
        const sonuclar = [];
        if (durum.birMod !== "ayri") {
          ip.guncelle(0.97, "Birleşik dosya yazılıyor…");
          { const ms = metaPB.deger(); if (ms.aktif) { pdfMetaUygula(hedef, lib, ms); if (!ms.yazilim) hedef.setProducer("Asru Dosya Birleştirici"); } else hedef.setProducer("Asru Dosya Birleştirici"); }
          let u8 = await hedef.save({ useObjectStreams: true });
          const taban = (durum.birAd.trim().replace(/\.(pdf|docx|pptx)$/i, "").replace(/[\\/:*?"<>|]+/g, " ").trim()) || adsizAl(durum.birDosyalar[0].name);
          let ad = `${taban}.pdf`;
          if (durum.birCikti !== "pdf") {
            const dosya = new File([u8], ad, { type: "application/pdf" });
            if (dosya.size > SUNUCU_SINIR) throw new Error("Birleşik PDF sunucu sınırını (55 MB) aşıyor; PDF olarak indir.");
            const b = await sunucudaDonustur(dosya, durum.birCikti, { ilerle: (k, m) => ip.guncelle(0.97 + 0.03 * (k || 0), m) });
            u8 = new Uint8Array(await b.arrayBuffer()); ad = `${taban}.${durum.birCikti}`;
          }
          sonuclar.push({ ad, u8 });
        }
        sonuclar.push(...ayrilar);
        durum.birSonuc = sonuclar;
        ip.bitir(`Bitti — ${sonuclar.length} dosya hazır, aşağıdan indir`);
        bildir("");
      } catch (h) { ip.gizle(); bildir(trHata(h), true); }
      finally { durum.mesgul = false; cizGovde(); }
    });
    const temizle = el("button", { type: "button", class: "ds-btn", text: "Listeyi temizle" });
    temizle.disabled = !durum.birDosyalar.length || durum.mesgul;
    temizle.addEventListener("click", () => { durum.birDosyalar = []; durum.birSonuc = []; bildir(""); ip.gizle(); cizGovde(); });
    const panel = ciktiPaneli(() => durum.birSonuc, { baslik: "Sonuçları indir", zipAdi: "birlestirme-sonuclari.zip" });

    return [
      el("div", { class: "ds-kart" }, el("h3", { text: "1 · Dosyalar" }), alan),
      el("div", { class: "ds-kart" }, el("h3", { text: `2 · Sıra (${durum.birDosyalar.length} dosya)` }),
        durum.birDosyalar.length ? [liste, el("div", { class: "ds-satir" }, adSirala)] : el("p", { class: "ds-soluk", text: "Henüz dosya eklenmedi. Birleştirmek için en az 2 dosya gerekir." })),
      el("div", { class: "ds-kart" }, el("h3", { text: "3 · Seçenekler" }), cikisSecim, durum.birMod !== "ayri" ? biciSecim : null, ciktiNot, adAlan, a4Kutu, metaKutu, sunucuNotu),
      el("div", { class: "ds-kart" }, el("h3", { text: "4 · Birleştir" }), el("div", { class: "ds-satir" }, basla, temizle), ip.kok),
      panel.kok,
    ];
  }

  function cizGovde() { govde.replaceChildren(...(durum.mod === "sikistir" ? cizSikistir() : cizBirlestir()).flat().filter(Boolean)); }

  kok.replaceChildren(
    el("p", { class: "ds-gizlilik", text: "🔒 Sıkıştırma ve PDF/görsel birleştirme tarayıcında yapılır; dosyaların cihazından çıkmaz. Sunucu yalnızca (yetkin varsa) senin seçtiğin Office dönüştürme / sunucuda sıkıştırma işlemleri içindir." }),
    ustKart, modBar, govde, mesaj);
  function tamSifirla() {
    durum.sikDosyalar = []; durum.sikSonuc = []; durum.birDosyalar = []; durum.birSonuc = [];
    try { kok.querySelectorAll('input[type="file"]').forEach((i) => { i.value = ""; }); } catch { /* yok say */ }
    bildir(""); ip.gizle(); cizGovde();
    import("../donusturucu/bellek.js").then((m) => m.sifirla()).catch(() => {});
    import("../donusturucu/sunucu-donustur.js").then((m) => m.sunucuyuTemizle()).catch(() => {});   // sunucudaki geçici kopyalar (varsa) hemen silinir
  }
  const sifirlaDugme = el("button", { type: "button", class: "ds-btn", text: "🧹 Belleği güvenli sıfırla", title: "Seçili dosyalar, hazırlanan çıktılar, önizlemeler ve sunucudaki geçici kopyalar silinir. Sayfa yenilemeden RAM geri verilir." });
  sifirlaDugme.addEventListener("click", () => { tamSifirla(); bildir("Bellek temizlendi: dosyalar, çıktılar ve sunucudaki geçici kopyalar silindi."); });
  kok.append(el("div", { class: "ds-satir" }, sifirlaDugme, el("small", { class: "ds-soluk", text: "Bitirince bas: dosyaların cihazından ve (kullandıysan) sunucudan da silinir." })));
  cizMod(); cizGovde();
  sekmeSifirlamaKaydet("tool-dosyasikistir", tamSifirla);
}

kur().catch((h) => { if (kok) kok.replaceChildren(el("p", { class: "auth-message error", text: trHata(h) })); });
