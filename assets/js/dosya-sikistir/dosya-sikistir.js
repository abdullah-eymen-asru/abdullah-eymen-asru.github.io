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
import { sunucuUyandirKutusu } from "../core/sunucu-uyandir.js";
import { ZipYazici } from "../notlar/disa-aktar/zip.js";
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
    hafif: "Yalnızca belge yapısını yeniden düzenler (nesne akışları). Yazı ve görsel kalitesi AYNEN korunur; kazanç genelde küçüktür.",
    dengeli: "Belgedeki JPEG görselleri daha düşük kalite/çözünürlükle yeniden kodlar. Yazılar seçilebilir kalır; görseller hafif sıkışır. Çoğu belge için önerilen.",
    guclu: "Her sayfayı 110 dpi resme çevirir. EN KÜÇÜK dosya; ama yazı artık seçilip aranamaz, bağlantı/form alanları kaybolur. Taranmış belgeler için uygundur.",
  },
  gorsel: {
    hafif: "Kalite %85, boyut aynı. Gözle fark edilmez; küçük-orta kazanç.",
    dengeli: "Kalite %72, en uzun kenar en çok 2560 px. Ekranda ve yazıcıda iyi görünür.",
    guclu: "Kalite %55, en uzun kenar en çok 1600 px; PNG ise WebP'ye çevrilir. En küçük dosya; yakından bakınca kalite düşüşü görülebilir.",
  },
  office: {
    hafif: "İçerik ve resimler aynı kalır; dosya yalnızca en yüksek kayıpsız sıkıştırma ile yeniden paketlenir.",
    dengeli: "Belge içindeki resimleri kalite %75, en çok 1920 px olacak şekilde küçültür (yazı/tablo/şekil değişmez).",
    guclu: "Resimleri kalite %55, en çok 1280 px olacak şekilde küçültür. En küçük dosya; resimler yakında bulanık görünebilir.",
  },
  zip: {
    hafif: "Arşivdeki dosyalar en yüksek kayıpsız sıkıştırma ile yeniden paketlenir (içerik aynı).",
    dengeli: "Hafif ile aynıdır (arşivin içindeki dosyaların içeriğine dokunmak güvenli değildir).",
    guclu: "Hafif ile aynıdır. Daha fazla küçülme için içindeki dosyaları ayrı ayrı sıkıştırıp yeniden arşivle.",
  },
  metin: {
    hafif: "Satır sonu boşluklarını ve fazla boş satırları temizler. İçerik aynıdır.",
    dengeli: "Hafife ek olarak JSON/SVG/XML/HTML dosyalarında gereksiz boşluk ve yorumları siler (anlam değişmez; okunabilirlik azalır).",
    guclu: "Dengeli + sonucu .gz (gzip) olarak paketler. Çok küçülür; açmak için gzip destekli bir araç gerekir.",
  },
  eski: {
    hafif: "Eski ikili biçimi SUNUCUDA yeni biçime (.docx/.pptx/.xlsx) çevirir; yeni biçim kendiliğinden daha küçüktür.",
    dengeli: "Sunucuda yeni biçime çevirir + içindeki resimleri kalite %75 / 1920 px'e küçültür.",
    guclu: "Sunucuda yeni biçime çevirir + resimleri kalite %55 / 1280 px'e küçültür. Sunucu kullanımı onayı gerekir.",
  },
  diger: {
    hafif: "Bu türde tarayıcıda anlamlı bir küçültme yoktur (ses/video/zaten sıkışık biçimler). Dosya kayıpsız ZIP'e konur; kazanç çoğu zaman çok azdır.",
    dengeli: "Hafif ile aynıdır.",
    guclu: "Hafif ile aynıdır. Video/ses için Ses & Video Dönüştürücü aracını kullan.",
  },
};
const DUZEYLER = [["hafif", "Hafif", "kalite kaybı yok"], ["dengeli", "Dengeli", "önerilen"], ["guclu", "Güçlü", "en küçük"]];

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
const GORSEL_AYAR = {
  hafif: { kalite: 0.85, enBuyuk: 100000 }, dengeli: { kalite: 0.72, enBuyuk: 2560 }, guclu: { kalite: 0.55, enBuyuk: 1600 },
};
const OFFICE_RESIM_AYAR = { hafif: null, dengeli: { kalite: 0.75, enBuyuk: 1920 }, guclu: { kalite: 0.55, enBuyuk: 1280 } };

/* ------------------------------ sıkıştırıcılar ------------------------------ */
async function pdfSikistir(u8, duzey, ilerle) {
  const lib = await pdfLibAl();
  if (duzey === "guclu") {
    const pdfjs = await pdfjsAl();
    const gorev = pdfjs.getDocument(await pdfAcSecenekleri({ data: u8.slice(0) }));
    const js = await gorev.promise;
    try {
      const yeni = await lib.PDFDocument.create();
      for (let i = 1; i <= js.numPages; i++) {
        ilerle(`Sayfa ${i}/${js.numPages} resme çevriliyor…`);
        const sayfa = await js.getPage(i);
        const v1 = sayfa.getViewport({ scale: 1 });
        let olcek = 110 / 72;
        if (v1.width * olcek * v1.height * olcek > 30e6) olcek = Math.sqrt(30e6 / (v1.width * v1.height));
        const v = sayfa.getViewport({ scale: olcek });
        const c = document.createElement("canvas"); c.width = Math.ceil(v.width); c.height = Math.ceil(v.height);
        const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
        await sayfa.render({ canvasContext: x, viewport: v, canvas: c }).promise;
        const b = await blobAl(c, "image/jpeg", 0.55);
        const img = await yeni.embedJpg(new Uint8Array(await b.arrayBuffer()));
        const p = yeni.addPage([v1.width, v1.height]);
        p.drawImage(img, { x: 0, y: 0, width: v1.width, height: v1.height });
        c.width = c.height = 0; sayfa.cleanup?.();
        await nefes();
      }
      return await yeni.save({ useObjectStreams: true });
    } finally { try { await gorev.destroy(); } catch { /* yok say */ } }
  }
  const doc = await lib.PDFDocument.load(u8, { updateMetadata: false });
  let degisen = 0;
  if (duzey === "dengeli") {
    const { PDFName, PDFRawStream } = lib;
    const adlar = (k) => PDFName.of(k);
    const liste = [...doc.context.enumerateIndirectObjects()];
    let n = 0;
    for (const [ref, obj] of liste) {
      n++;
      if (!(obj instanceof PDFRawStream)) continue;
      const d = obj.dict;
      if (String(d.get(adlar("Subtype"))) !== "/Image" || String(d.get(adlar("Filter"))) !== "/DCTDecode") continue;
      const cs = String(d.get(adlar("ColorSpace")));
      if (cs !== "/DeviceRGB" && cs !== "/DeviceGray") continue;
      if (d.has(adlar("Mask")) || d.has(adlar("Decode")) || d.has(adlar("ImageMask"))) continue;
      if (obj.contents.length < 20 * 1024) continue;
      ilerle(`Görseller küçültülüyor… (${n}/${liste.length})`);
      const s = await gorselKodla(obj.contents, "image/jpeg", { kalite: 0.65, enBuyuk: 1600, hedefMime: "image/jpeg" });
      if (!s || s.u8.length >= obj.contents.length * 0.9) continue;
      const sd = { Type: "XObject", Subtype: "Image", Width: s.w, Height: s.h, ColorSpace: "DeviceRGB", BitsPerComponent: 8, Filter: "DCTDecode", Length: s.u8.length };
      const yeniDict = doc.context.obj(sd);
      if (d.has(adlar("SMask"))) yeniDict.set(adlar("SMask"), d.get(adlar("SMask")));
      doc.context.assign(ref, PDFRawStream.of(yeniDict, s.u8));
      degisen++;
      await nefes();
    }
  }
  const cikti = await doc.save({ useObjectStreams: true });
  return { u8: cikti, degisen };
}

async function officeSikistir(u8, ad, duzey, ilerle) {
  const JSZip = await kutuphaneYukle("jszip");
  const zip = await JSZip.loadAsync(u8);
  const ayar = OFFICE_RESIM_AYAR[duzey];
  let degisen = 0;
  if (ayar) {
    const yollar = Object.keys(zip.files).filter((p) => !zip.files[p].dir && /(^|\/)(media|Pictures|images)\//i.test(p) && /\.(jpe?g|png)$/i.test(p));
    let i = 0;
    for (const p of yollar) {
      i++; ilerle(`Resimler küçültülüyor… (${i}/${yollar.length})`);
      const eski = await zip.file(p).async("uint8array");
      if (eski.length < 30 * 1024) continue;
      const jpeg = /\.jpe?g$/i.test(p);
      const s = await gorselKodla(eski, jpeg ? "image/jpeg" : "image/png", { ...ayar, hedefMime: jpeg ? "image/jpeg" : "image/png" });
      if (s && s.u8.length < eski.length * 0.9) { zip.file(p, s.u8); degisen++; }
      await nefes();
    }
  }
  if (zip.file("mimetype")) zip.file("mimetype", await zip.file("mimetype").async("uint8array"), { compression: "STORE" });
  ilerle("Yeniden paketleniyor…");
  const cikti = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 } });
  return { u8: cikti, degisen };
}

async function arsivSikistir(u8, ilerle) {
  const JSZip = await kutuphaneYukle("jszip");
  const zip = await JSZip.loadAsync(u8);
  if (zip.file("mimetype")) zip.file("mimetype", await zip.file("mimetype").async("uint8array"), { compression: "STORE" });
  ilerle("Yeniden paketleniyor…");
  return { u8: await zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 } }) };
}

async function gzipla(u8) {
  const akis = new Blob([u8]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(akis).arrayBuffer());
}
async function metinSikistir(u8, ad, duzey) {
  let m = new TextDecoder("utf-8").decode(u8);
  const u = uz(ad);
  m = m.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
  if (duzey !== "hafif") {
    if (u === "json") { try { m = JSON.stringify(JSON.parse(m)); } catch { /* geçersiz JSON: dokunma */ } }
    else if (u === "svg" || u === "xml" || u === "html" || u === "htm") {
      m = m.replace(/<!--[\s\S]*?-->/g, "").replace(/>\s+</g, "><").replace(/\n\s*/g, u === "html" || u === "htm" ? " " : "");
    }
  }
  const cikti = new TextEncoder().encode(m);
  if (duzey === "guclu") return { u8: await gzipla(cikti), ekUzanti: ".gz" };
  return { u8: cikti };
}

async function zipeKoy(u8, ad) {
  const z = new ZipYazici(); await z.dosyaEkle(ad, u8);
  const b = z.bitir();
  return new Uint8Array(await b.arrayBuffer());
}

/** Tek dosyayı sıkıştırır → { u8, ad, not, kazanc } */
async function dosyaSikistir(dosya, duzey, { sunucuIzni }, ilerle) {
  const t = tur(dosya.name), u = uz(dosya.name);
  let u8 = new Uint8Array(await dosya.arrayBuffer());
  let ad = dosya.name, not = "", sonuc = null;
  const govde = adsizAl(dosya.name);
  if (t === "pdf") {
    try { const r = await pdfSikistir(u8, duzey, ilerle); sonuc = { u8: r.u8 || r, ad: `${govde}-kucuk.pdf` }; if (r.degisen) not = `${r.degisen} görsel küçültüldü.`; }
    catch (h) { if (/encrypt/i.test(h.message)) throw new Error("Bu PDF şifreli; önce şifresini kaldır."); throw h; }
  } else if (t === "gorsel") {
    const a = GORSEL_AYAR[duzey];
    const kaynak = MIME[u];
    let hedef = kaynak === "image/png" ? (duzey === "guclu" ? "image/webp" : "image/png") : kaynak === "image/webp" ? "image/webp" : "image/jpeg";
    const s = await gorselKodla(u8, kaynak, { ...a, hedefMime: hedef });
    if (!s) throw new Error("Görsel çözülemedi.");
    const yeniUz = s.mime === "image/webp" ? "webp" : s.mime === "image/png" ? "png" : "jpg";
    sonuc = { u8: s.u8, ad: `${govde}-kucuk.${yeniUz}` };
    if (u === "gif") not = "Animasyonlu GIF ise yalnızca ilk kare alınır.";
  } else if (t === "office") {
    const r = await officeSikistir(u8, ad, duzey, ilerle); sonuc = { u8: r.u8, ad: `${govde}-kucuk.${u}` };
    if (r.degisen) not = `${r.degisen} resim küçültüldü.`;
  } else if (t === "zip") {
    const r = await arsivSikistir(u8, ilerle); sonuc = { u8: r.u8, ad: `${govde}-kucuk.${u}` };
  } else if (t === "metin") {
    const r = await metinSikistir(u8, ad, duzey); sonuc = { u8: r.u8, ad: `${govde}-kucuk.${u}${r.ekUzanti || ""}` };
  } else if (t === "eski") {
    if (!sunucuIzni) throw new Error("Eski .doc/.ppt/.xls için sunucu kullanımı onayı gerekir (yukarıdaki kutuyu işaretle).");
    if (dosya.size > SUNUCU_SINIR) throw new Error("Dosya sunucu sınırını (55 MB) aşıyor.");
    const hedef = ESKI[u];
    if (!sunucuDestekler(u, hedef)) throw new Error("Bu biçim sunucuda dönüştürülemiyor.");
    const blob = await sunucudaDonustur(dosya, hedef, { ilerle: (o, m) => ilerle(m) });
    const yeni = new Uint8Array(await blob.arrayBuffer());
    const r = duzey === "hafif" ? { u8: yeni } : await officeSikistir(yeni, `${govde}.${hedef}`, duzey, ilerle);
    sonuc = { u8: r.u8, ad: `${govde}.${hedef}` };
    not = `Sunucuda .${hedef} biçimine çevrildi.`;
  } else {
    sonuc = { u8: await zipeKoy(u8, dosya.name), ad: `${dosya.name}.zip` };
    not = "Kayıpsız ZIP; bu türde büyük kazanç beklenmez.";
  }
  if (sonuc.u8.length >= dosya.size && t !== "eski" && t !== "diger") {
    return { u8, ad: dosya.name, not: "Bu dosya zaten çok sıkışık: daha küçük sonuç elde edilemedi, özgün dosya korundu.", degismedi: true, onceki: dosya.size, sonraki: dosya.size };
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
  const durum = { mod: "sikistir", duzey: "dengeli", sikDosyalar: [], sikSonuc: [], birDosyalar: [], birCikti: "pdf", birA4: true, birSunucu: false, sikSunucu: false, mesgul: false };

  const mesaj = el("p", { class: "ds-mesaj", role: "status", "aria-live": "polite" });
  const bildir = (m, hata = false) => { mesaj.textContent = m || ""; mesaj.classList.toggle("ds-hata", !!hata); };

  /* Sunucu kutusu: dosya seçilmeden önce, EN ÜSTTE */
  const sunucuKutu = sunucuUyandirKutusu({ hedef: "belge" });
  const sunucuNot = el("p", { class: "ds-soluk", text: `Sıkıştırma ve PDF/görsel birleştirme cihazında yapılır. Sunucu yalnızca Word/PowerPoint/Excel gibi dosyaları PDF'e çevirmek ya da eski .doc/.ppt/.xls'yi yenilemek için gerekir. ${SUNUCU_UYKU_NOTU}` });
  const ustKart = el("div", { class: "ds-kart ds-sunucu" }, el("h3", { text: "⚡ Sunucu (isteğe bağlı)" }), sunucuNot, sunucuKutu);

  const modBar = el("div", { class: "ds-modlar", role: "tablist", "aria-label": "İşlem" });
  const govde = el("div", { class: "ds-govde" });
  const MODLAR = [["sikistir", "🗜️ Sıkıştır"], ["birlestir", "🧩 Birleştir"]];
  function cizMod() {
    modBar.replaceChildren(...MODLAR.map(([id, ad]) => {
      const b = el("button", { type: "button", class: "ds-mod", role: "tab", "aria-selected": String(durum.mod === id), text: ad });
      b.addEventListener("click", () => { if (durum.mesgul || durum.mod === id) return; durum.mod = id; bildir(""); cizMod(); cizGovde(); });
      return b;
    }));
  }

  const dosyaGirdi = (kabul, coklu, olay) => {
    const g = el("input", { type: "file", multiple: coklu ? "" : null, accept: kabul || null, hidden: true });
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

  /* ------------ SIKIŞTIR ------------ */
  function cizSikistir() {
    const ekle = (dosyalar) => {
      const asil = [];
      for (const f of dosyalar) {
        if (f.size > SINIR) { bildir(`“${f.name}” çok büyük (${bayt(f.size)}); üst sınır ${bayt(SINIR)}.`, true); continue; }
        asil.push(f);
      }
      durum.sikDosyalar.push(...asil); durum.sikSonuc = []; cizGovde();
    };
    const girdi = dosyaGirdi("", true, ekle);
    const alan = birakAlani(girdi, "Her türden dosya seçebilirsin (birden fazla olabilir). Her dosya AYRI sıkıştırılır; dosyaların cihazından çıkmaz.", ekle);

    const duzeyKutu = el("div", { class: "ds-duzeyler", role: "radiogroup", "aria-label": "Sıkıştırma düzeyi" });
    for (const [id, ad, alt] of DUZEYLER) {
      const b = el("button", { type: "button", class: "ds-duzey", role: "radio", "aria-checked": String(durum.duzey === id) }, el("strong", { text: ad }), el("small", { text: alt }));
      b.addEventListener("click", () => { durum.duzey = id; durum.sikSonuc = []; cizGovde(); });
      duzeyKutu.append(b);
    }
    // Seçili dosyalarda bulunan türlerin açıklaması (dosya yokken tüm türler özetlenir).
    const turler = [...new Set(durum.sikDosyalar.map((f) => tur(f.name)))];
    const gosterTur = turler.length ? turler : ["pdf", "gorsel", "office", "metin", "zip", "diger"];
    const aciklama = el("dl", { class: "ds-aciklama" });
    for (const t of gosterTur) aciklama.append(el("dt", { text: TUR_AD[t] }), el("dd", { text: ACIKLAMA[t][durum.duzey] }));

    const liste = el("ul", { class: "ds-dosyalar" });
    durum.sikDosyalar.forEach((f, i) => {
      const sil = el("button", { type: "button", class: "ds-btn ds-kucuk", "aria-label": `${f.name} dosyasını listeden çıkar`, text: "✕" });
      sil.addEventListener("click", () => { durum.sikDosyalar.splice(i, 1); durum.sikSonuc = []; cizGovde(); });
      const s = durum.sikSonuc[i];
      liste.append(el("li", { class: "ds-dosya" },
        el("div", { class: "ds-dosya-ust" }, el("span", { class: "ds-ad", text: f.name }), el("span", { class: "ds-rozet", text: TUR_AD[tur(f.name)] }), sil),
        el("small", { class: "ds-soluk", text: s ? "" : bayt(f.size) }),
        s ? sonucSatiri(s) : null));
    });

    const sunucuOnay = el("input", { type: "checkbox", class: "ui-surgu", "data-ui-sessiz": "", id: "ds-sik-sunucu" });
    sunucuOnay.checked = durum.sikSunucu;
    sunucuOnay.addEventListener("change", () => { durum.sikSunucu = sunucuOnay.checked; });
    const eskiVar = durum.sikDosyalar.some((f) => tur(f.name) === "eski");
    const onayEtiket = eskiVar ? el("label", { class: "ds-onay", for: "ds-sik-sunucu" }, sunucuOnay, el("span", { text: "Eski .doc/.ppt/.xls dosyalarının sunucuya gönderilip yeni biçime çevrilmesine izin veriyorum." })) : null;

    const basla = el("button", { type: "button", class: "ds-btn ds-birincil", text: "🗜️ Sıkıştır" });
    basla.disabled = !durum.sikDosyalar.length || durum.mesgul;
    basla.addEventListener("click", async () => {
      durum.mesgul = true; basla.disabled = true; durum.sikSonuc = [];
      try {
        for (let i = 0; i < durum.sikDosyalar.length; i++) {
          const f = durum.sikDosyalar[i];
          const on = `(${i + 1}/${durum.sikDosyalar.length}) ${f.name}: `;
          try { durum.sikSonuc[i] = await dosyaSikistir(f, durum.duzey, { sunucuIzni: durum.sikSunucu }, (m) => bildir(on + m)); }
          catch (h) { durum.sikSonuc[i] = { hata: trHata(h) }; }
          await nefes();
        }
        bildir("Bitti. Sonuçlar aşağıda; her dosyayı tek tek ya da hepsini ZIP olarak indirebilirsin.");
      } finally { durum.mesgul = false; cizGovde(); }
    });
    const temizle = el("button", { type: "button", class: "ds-btn", text: "Listeyi temizle" });
    temizle.disabled = !durum.sikDosyalar.length || durum.mesgul;
    temizle.addEventListener("click", () => { durum.sikDosyalar = []; durum.sikSonuc = []; bildir(""); cizGovde(); });
    const tumu = el("button", { type: "button", class: "ds-btn", text: "⬇️ Hepsini ZIP indir" });
    const hazirlar = durum.sikSonuc.filter((s) => s && s.u8);
    tumu.hidden = hazirlar.length < 2;
    tumu.addEventListener("click", async () => {
      const z = new ZipYazici(); for (const s of hazirlar) await z.dosyaEkle(s.ad, s.u8);
      indir(z.bitir(), "sikistirilmis-dosyalar.zip");
    });
    const toplam = hazirlar.length ? el("p", { class: "ds-ozet", text: `Toplam: ${bayt(hazirlar.reduce((a, s) => a + s.onceki, 0))} → ${bayt(hazirlar.reduce((a, s) => a + s.sonraki, 0))}` }) : null;

    return [
      el("div", { class: "ds-kart" }, el("h3", { text: "1 · Dosyalar" }), alan, liste),
      el("div", { class: "ds-kart" }, el("h3", { text: "2 · Sıkıştırma düzeyi" }), duzeyKutu, aciklama, onayEtiket),
      el("div", { class: "ds-kart" }, el("h3", { text: "3 · Sıkıştır ve indir" }), el("div", { class: "ds-satir" }, basla, tumu, temizle), toplam),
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
  function cizBirlestir() {
    const ekle = (dosyalar) => {
      for (const f of dosyalar) {
        const u = uz(f.name);
        if (u !== "pdf" && !GORSEL.has(u) && !OFFICE_BIRLES.has(u)) { bildir(`“${f.name}” birleştirilemez (desteklenen: PDF, görsel, Word, Excel, PowerPoint, OpenDocument, RTF, TXT, CSV, HTML).`, true); continue; }
        if (f.size > SINIR) { bildir(`“${f.name}” çok büyük (${bayt(f.size)}).`, true); continue; }
        durum.birDosyalar.push(f);
      }
      cizGovde();
    };
    const girdi = dosyaGirdi("", true, ekle);
    const alan = birakAlani(girdi, "PDF, görsel, Word, Excel, PowerPoint, OpenDocument, RTF, TXT, CSV, HTML — karışık seçebilirsin. Sıra aşağıda değiştirilebilir.", ekle);

    const liste = el("ol", { class: "ds-siralama" });
    const hareket = (i, d) => { const j = i + d; if (j < 0 || j >= durum.birDosyalar.length) return; [durum.birDosyalar[i], durum.birDosyalar[j]] = [durum.birDosyalar[j], durum.birDosyalar[i]]; cizGovde(); };
    durum.birDosyalar.forEach((f, i) => {
      const yukari = el("button", { type: "button", class: "ds-btn ds-kucuk", "aria-label": "Yukarı taşı", text: "↑" });
      const asagi = el("button", { type: "button", class: "ds-btn ds-kucuk", "aria-label": "Aşağı taşı", text: "↓" });
      const sil = el("button", { type: "button", class: "ds-btn ds-kucuk", "aria-label": "Listeden çıkar", text: "✕" });
      yukari.disabled = i === 0; asagi.disabled = i === durum.birDosyalar.length - 1;
      yukari.addEventListener("click", () => hareket(i, -1)); asagi.addEventListener("click", () => hareket(i, 1));
      sil.addEventListener("click", () => { durum.birDosyalar.splice(i, 1); cizGovde(); });
      const sunucuGerek = uz(f.name) !== "pdf" && !GORSEL.has(uz(f.name));
      liste.append(el("li", { class: "ds-sira" },
        el("span", { class: "ds-ad", text: f.name }), el("span", { class: "ds-rozet", text: sunucuGerek ? "sunucu" : "cihazda" }), el("small", { class: "ds-soluk", text: bayt(f.size) }),
        el("span", { class: "ds-sira-btn" }, yukari, asagi, sil)));
    });
    const adSirala = el("button", { type: "button", class: "ds-btn", text: "A→Z sırala" });
    adSirala.disabled = durum.birDosyalar.length < 2;
    adSirala.addEventListener("click", () => { durum.birDosyalar.sort((a, b) => a.name.localeCompare(b.name, "tr", { numeric: true })); cizGovde(); });

    const sunucuGerekli = durum.birDosyalar.some((f) => uz(f.name) !== "pdf" && !GORSEL.has(uz(f.name)));
    const sunucuOnay = el("input", { type: "checkbox", class: "ui-surgu", "data-ui-sessiz": "", id: "ds-bir-sunucu" });
    sunucuOnay.checked = durum.birSunucu; sunucuOnay.addEventListener("change", () => { durum.birSunucu = sunucuOnay.checked; });
    const sunucuOnayKutu = el("label", { class: "ds-onay", for: "ds-bir-sunucu" }, sunucuOnay, el("span", { text: "Word/Excel/PowerPoint gibi dosyaların PDF'e çevrilmek üzere sunucuya gönderilmesine izin veriyorum (dosyalar saklanmaz, işlem sonunda silinir)." }));
    sunucuOnayKutu.hidden = !sunucuGerekli;

    const a4 = el("input", { type: "checkbox", class: "ui-surgu", "data-ui-sessiz": "", id: "ds-a4" }); a4.checked = durum.birA4;
    a4.addEventListener("change", () => { durum.birA4 = a4.checked; });
    const gorselVar = durum.birDosyalar.some((f) => GORSEL.has(uz(f.name)));
    const a4Kutu = el("label", { class: "ds-onay", for: "ds-a4" }, a4, el("span", { text: "Görselleri A4 sayfaya sığdır (kapalıysa sayfa görselin boyutunda olur)." }));
    a4Kutu.hidden = !gorselVar;

    const cikti = el("select", { class: "ds-girdi", "aria-label": "Çıktı biçimi" },
      el("option", { value: "pdf", text: "PDF (önerilen — görünüm birebir korunur)" }),
      el("option", { value: "docx", text: "Word (.docx) — sunucuda çevrilir; düzen bozulabilir" }),
      el("option", { value: "pptx", text: "PowerPoint (.pptx) — sunucuda çevrilir; düzen bozulabilir" }));
    cikti.value = durum.birCikti; cikti.addEventListener("change", () => { durum.birCikti = cikti.value; cizGovde(); });
    const ciktiNot = durum.birCikti !== "pdf" ? el("p", { class: "ds-uyari", text: "⚠️ PDF'ten Word/PowerPoint'e çeviri sayfa düzenini birebir koruyamaz (metin kutuları ve satır sonları değişebilir). Sunucu kullanılır." }) : null;

    const basla = el("button", { type: "button", class: "ds-btn ds-birincil", text: "🧩 Birleştir ve indir" });
    basla.disabled = durum.birDosyalar.length < 2 || durum.mesgul;
    basla.addEventListener("click", async () => {
      durum.mesgul = true; basla.disabled = true;
      try {
        const lib = await pdfLibAl();
        const hedef = await lib.PDFDocument.create();
        for (let i = 0; i < durum.birDosyalar.length; i++) {
          const f = durum.birDosyalar[i], u = uz(f.name);
          const on = `(${i + 1}/${durum.birDosyalar.length}) ${f.name}: `;
          bildir(on + "işleniyor…");
          if (GORSEL.has(u)) { await gorselPdfSayfasi(lib, hedef, f, durum.birA4); continue; }
          let pdfU8;
          if (u === "pdf") pdfU8 = new Uint8Array(await f.arrayBuffer());
          else {
            if (!durum.birSunucu) throw new Error(`“${f.name}” için sunucu gerekir: yukarıdaki sunucu onay kutusunu işaretle.`);
            if (f.size > SUNUCU_SINIR) throw new Error(`“${f.name}” sunucu sınırını (55 MB) aşıyor.`);
            if (!sunucuDestekler(u, "pdf")) throw new Error(`“${f.name}” PDF'e çevrilemiyor.`);
            const b = await sunucudaDonustur(f, "pdf", { ilerle: (o, m) => bildir(on + m) });
            pdfU8 = new Uint8Array(await b.arrayBuffer());
          }
          let kaynak;
          try { kaynak = await lib.PDFDocument.load(pdfU8, { updateMetadata: false }); }
          catch (h) { throw new Error(/encrypt/i.test(h.message) ? `“${f.name}” şifreli bir PDF; önce şifresini kaldır.` : `“${f.name}” okunamadı.`); }
          const sayfalar = await hedef.copyPages(kaynak, kaynak.getPageIndices());
          for (const s of sayfalar) hedef.addPage(s);
          await nefes();
        }
        bildir("Birleşik PDF yazılıyor…");
        let cikis = new Blob([await hedef.save({ useObjectStreams: true })], { type: "application/pdf" });
        let ad = "birlestirilmis.pdf";
        if (durum.birCikti !== "pdf") {
          if (!durum.birSunucu) throw new Error("Word/PowerPoint çıktısı için sunucu gerekir: sunucu onay kutusunu işaretle.");
          const dosya = new File([cikis], "birlestirilmis.pdf", { type: "application/pdf" });
          if (dosya.size > SUNUCU_SINIR) throw new Error("Birleşik PDF sunucu sınırını (55 MB) aşıyor; PDF olarak indir.");
          cikis = await sunucudaDonustur(dosya, durum.birCikti, { ilerle: (o, m) => bildir(m) });
          ad = `birlestirilmis.${durum.birCikti}`;
        }
        indir(cikis, ad);
        bildir(`Tamamlandı: ${ad} (${bayt(cikis.size)}).`);
      } catch (h) { bildir(trHata(h), true); }
      finally { durum.mesgul = false; basla.disabled = durum.birDosyalar.length < 2; }
    });
    const temizle = el("button", { type: "button", class: "ds-btn", text: "Listeyi temizle" });
    temizle.disabled = !durum.birDosyalar.length || durum.mesgul;
    temizle.addEventListener("click", () => { durum.birDosyalar = []; bildir(""); cizGovde(); });

    return [
      el("div", { class: "ds-kart" }, el("h3", { text: "1 · Dosyalar" }), alan),
      el("div", { class: "ds-kart" }, el("h3", { text: `2 · Sıra (${durum.birDosyalar.length} dosya)` }),
        durum.birDosyalar.length ? [liste, el("div", { class: "ds-satir" }, adSirala)] : el("p", { class: "ds-soluk", text: "Henüz dosya eklenmedi. En az 2 dosya gerekir." })),
      el("div", { class: "ds-kart" }, el("h3", { text: "3 · Seçenekler" }), el("label", { class: "ds-alan" }, el("span", { text: "Çıktı biçimi" }), cikti), ciktiNot, a4Kutu, sunucuOnayKutu),
      el("div", { class: "ds-kart" }, el("h3", { text: "4 · Birleştir" }), el("div", { class: "ds-satir" }, basla, temizle)),
    ];
  }

  function cizGovde() { govde.replaceChildren(...(durum.mod === "sikistir" ? cizSikistir() : cizBirlestir()).flat().filter(Boolean)); }

  kok.replaceChildren(
    el("p", { class: "ds-gizlilik", text: "🔒 Sıkıştırma ve PDF/görsel birleştirme tarayıcında yapılır; dosyaların cihazından çıkmaz. Sunucu yalnızca senin onayladığın Office dönüştürmeleri içindir." }),
    ustKart, modBar, govde, mesaj);
  cizMod(); cizGovde();
  sekmeSifirlamaKaydet("tool-dosyasikistir", () => { durum.sikDosyalar = []; durum.sikSonuc = []; durum.birDosyalar = []; bildir(""); cizGovde(); });
}

kur().catch((h) => { if (kok) kok.replaceChildren(el("p", { class: "auth-message error", text: trHata(h) })); });
