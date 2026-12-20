/*
 * assets/js/github-yonetim/cv-foto.js — Panel › Hakkımda & Sosyal Linkler › "Profil Fotoğrafı" ve "CV (Özgeçmiş)" sekmeleri.
 *
 * PROFİL FOTOĞRAFI (GitHub: favicon/og:image statik olmak zorunda): kırpma editörü + canlı önizleme; iki bağımsız yeşil sürgü:
 *   "EXIF ve konum bilgilerini temizle" (vars. açık) · "WebP biçimine dönüştür (%92)" (vars. açık). Orijinal tam çözünürlükte saklanır, sonra yeniden kırpılabilir.
 *   Kaydet/Sil önce ne olacağını anlatan onay penceresi açar.
 * CV [0194]: dosya Cloudflare R2 (public/cv · private/cv; r2-arsiv-worker), ayarlar Supabase cv_ayar, + dış bağlantı. GitHub'a ve Supabase Storage'a YAZILMAZ.
 *   Yeşil sürgüyle tek birincil seçilir; pasif R2 dosyası private/ önekinde kalır ya da silinir. Satır yoksa eski _config.yml › cv_url okunur (kesintisiz geçiş).
 * CSP: innerHTML yok, satır içi stil/olay yok.
 */
import { onayIste } from "./onay-penceresi.js";
import { sunucuUyandirKutusu } from "../core/sunucu-uyandir.js";

const e = (etiket, sinif, metin) => { const n = document.createElement(etiket); if (sinif) n.className = sinif; if (metin != null) n.textContent = metin; return n; };
const boyut = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const b64Baytlar = (b64) => Uint8Array.from(atob(String(b64).replace(/\s/g, "")), (c) => c.charCodeAt(0));
const baytlarB64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const blobB64 = async (blob) => baytlarB64(new Uint8Array(await blob.arrayBuffer()));

/* ============================== PROFİL FOTOĞRAFI ============================== */
const FOTO_ONEK = "assets/profile", FOTO_ORJ_ONEK = "assets/profile-original", CIKTI_BOYUT = 1200, GIRDI_MAX_BAYT = 40 * 1024 * 1024, WEBP_KALITE = 0.92;
const UZANTI_MIME = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
const MIME_UZANTI = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

async function gorselCoz(kaynak) {
  if (kaynak.size > GIRDI_MAX_BAYT) throw new Error("Dosya çok büyük (en fazla 40 MB).");
  try { return await createImageBitmap(kaynak); } catch { /* <img> ile dene (SVG vb.) */ }
  const url = URL.createObjectURL(kaynak);
  try {
    const img = await new Promise((coz, red) => { const i = new Image(); i.onload = () => coz(i); i.onerror = () => red(new Error("Bu dosya bir görsel olarak açılamadı. Tarayıcı bu biçimi (ör. HEIC/TIFF) çözemiyor olabilir; JPG/PNG/WebP'ye çevirip tekrar dene.")); i.src = url; });
    if (!img.naturalWidth || !img.naturalHeight) throw new Error("Görselin boyutu okunamadı (SVG'de width/height ya da viewBox gerekir).");
    return img;
  } finally { URL.revokeObjectURL(url); }
}
const kaynakBoyut = (g) => ({ w: g.width || g.naturalWidth, h: g.height || g.naturalHeight });
const canvasBlob = (canvas, mime, kalite) => new Promise((coz, red) => canvas.toBlob((b) => (b ? coz(b) : red(new Error("Görsel kodlanamadı."))), mime, kalite));
const birlestir = (parcalar) => { const t = parcalar.reduce((n, p) => n + p.length, 0), o = new Uint8Array(t); let k = 0; for (const p of parcalar) { o.set(p, k); k += p.length; } return o; };

/** JPEG: EXIF yönü (1 dışı mı?) — yön bilgisi kaybolursa görsel yan dönerdi; bu durumda bayt temizleme yerine canvas'a pişirilir. */
function jpegYonu(u8) {
  let i = 2;
  while (i + 4 < u8.length && u8[i] === 0xFF) {
    const m = u8[i + 1], len = (u8[i + 2] << 8) | u8[i + 3];
    if (m === 0xE1 && u8[i + 4] === 0x45 && u8[i + 5] === 0x78) {                       // "Ex"
      const t = i + 10, le = u8[t] === 0x49, o16 = (k) => (le ? u8[k] | (u8[k + 1] << 8) : (u8[k] << 8) | u8[k + 1]), o32 = (k) => (le ? (u8[k] | (u8[k + 1] << 8) | (u8[k + 2] << 16) | (u8[k + 3] << 24)) : ((u8[k] << 24) | (u8[k + 1] << 16) | (u8[k + 2] << 8) | u8[k + 3]));
      const ifd = t + o32(t + 4), n = o16(ifd);
      for (let e = 0; e < n; e++) { const k = ifd + 2 + e * 12; if (o16(k) === 0x0112) return o16(k + 8); }
      return 1;
    }
    if (m === 0xDA) break; i += 2 + len;
  }
  return 1;
}
/** KAYIPSIZ metadata temizleme: JPEG (APP1 EXIF/XMP, APP13, yorum) ve PNG (eXIf/tEXt/iTXt/zTXt/tIME) pikselleri yeniden kodlamadan sıyrılır. */
function metaSiyir(u8, mime) {
  if (mime === "image/jpeg" && u8[0] === 0xFF && u8[1] === 0xD8) {
    const cikti = [u8.subarray(0, 2)]; let i = 2;
    while (i + 4 <= u8.length) {
      if (u8[i] !== 0xFF) { cikti.push(u8.subarray(i)); break; }
      const m = u8[i + 1];
      if (m === 0xDA) { cikti.push(u8.subarray(i)); break; }
      const len = (u8[i + 2] << 8) | u8[i + 3], seg = u8.subarray(i, i + 2 + len);
      if (!(m === 0xE1 || m === 0xED || m === 0xFE)) cikti.push(seg);
      i += 2 + len;
    }
    return birlestir(cikti);
  }
  if (mime === "image/png" && u8[0] === 0x89 && u8[1] === 0x50) {
    const at = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME"]), cikti = [u8.subarray(0, 8)]; let i = 8;
    while (i + 12 <= u8.length) {
      const len = ((u8[i] << 24) | (u8[i + 1] << 16) | (u8[i + 2] << 8) | u8[i + 3]) >>> 0, tip = String.fromCharCode(u8[i + 4], u8[i + 5], u8[i + 6], u8[i + 7]);
      if (!at.has(tip)) cikti.push(u8.subarray(i, i + 12 + len));
      i += 12 + len;
    }
    return birlestir(cikti);
  }
  return null;
}

export function fotoPaneliKur(ctx) {
  const { ghGetContents, ghPutFile, ghDeleteFile, profilYapilandirmasiniOku, configProfilYoluGuncelle, configProfilYoluTemizle, showMessage, trHata, panelListeleriniTazele, profilFotoDurumYukle } = ctx;
  const dosyaGirdi = document.getElementById("pf-dosya"), alan = document.getElementById("pf-kirp-alani"), mesaj = document.getElementById("pf-message");
  const kaydetBtn = document.getElementById("pf-yukle-btn"), silBtn = document.getElementById("pf-sil-btn"), duzenleBtn = document.getElementById("pf-duzenle-btn");
  const exifSurgu = document.getElementById("pf-exif"), webpSurgu = document.getElementById("pf-webp"), surguNot = document.getElementById("pf-surgu-not");
  if (!dosyaGirdi || !alan) return;
  dosyaGirdi.accept = "image/*,.heic,.heif,.avif,.tif,.tiff,.bmp,.svg,.jfif,.ico,.webp,.gif,.psd,.dng,.cr2,.nef,.arw,.jp2";
  const sunucuSurgu = document.getElementById("pf-sunucu"), sunucuKutuAlani = document.getElementById("pf-sunucu-kutu");
  let uyandirKutusu = null;
  if (sunucuKutuAlani) { uyandirKutusu = sunucuUyandirKutusu({ hedef: "belge" }); sunucuKutuAlani.append(uyandirKutusu); }
  sunucuSurgu?.addEventListener("change", () => { if (sunucuSurgu.checked) uyandirKutusu?.uyandir?.(); });
  dosyaGirdi.addEventListener("click", () => { if (sunucuSurgu?.checked) uyandirKutusu?.uyandir?.(); });
  let durum = null; // { gorsel, olcek, x, y, orijinalDosya: File|null }
  const SAHNE = 360;

  const surguNotuYaz = () => {
    const e = exifSurgu.checked, w = webpSurgu.checked;
    surguNot.textContent = e && w ? "Kırpılmış görsel WebP (%92) olur; EXIF/konum/cihaz bilgisi tamamen temizlenir."
      : e && !w ? "Orijinal biçim korunur (JPG/PNG…); yalnızca EXIF/konum/cihaz bilgisi temizlenir. Kırpılmış görsel PNG/JPG olarak yüksek kalitede kaydedilir."
      : !e && w ? "Görsel WebP (%92) olur. Not: WebP dönüşümü pikselleri yeniden kodladığı için EXIF bilgisi zaten taşınmaz."
      : "UYARI: İki sürgü de kapalı — dosya HAM/orijinal hâliyle yüklenir (konum bilgisi dâhil), kırpma uygulanmaz.";
    surguNot.classList.toggle("pnl-uyari", !e && !w);
  };
  exifSurgu.addEventListener("change", surguNotuYaz); webpSurgu.addEventListener("change", surguNotuYaz); surguNotuYaz();

  function kaynakCiz(c2d, boyutPx, d) {
    const { w, h } = kaynakBoyut(d.gorsel), kapsa = Math.max(boyutPx / w, boyutPx / h), s = kapsa * d.olcek;
    c2d.clearRect(0, 0, boyutPx, boyutPx);
    c2d.drawImage(d.gorsel, boyutPx * d.x - (w * s) / 2, boyutPx * d.y - (h * s) / 2, w * s, h * s);
  }
  function editorAc(gorsel, orijinalDosya) {
    durum = { gorsel, olcek: 1, x: 0.5, y: 0.5, orijinalDosya };
    alan.replaceChildren(); alan.hidden = false;
    const sahne = e("div", "pnl-kirp-sahne"), tuval = document.createElement("canvas"); tuval.width = SAHNE; tuval.height = SAHNE;
    sahne.append(tuval, e("div", "pnl-kirp-halka"));
    const yakin = document.createElement("input"); yakin.type = "range"; yakin.min = "0.4"; yakin.max = "4"; yakin.step = "0.01"; yakin.value = "1"; yakin.setAttribute("aria-label", "Yakınlaştır / uzaklaştır");
    const sifirla = e("button", "btn-secondary csp-w-auto", "Sıfırla"); sifirla.type = "button";
    const onizler = e("div", "pnl-kirp-onizler");
    const yap = (sinif, px, ad) => { const f = e("figure"), c = document.createElement("canvas"); c.width = px; c.height = px; c.className = sinif; f.append(c, e("figcaption", null, ad)); onizler.append(f); return c; };
    const cAna = yap("pnl-kirp-yuvarlak", 96, "Anasayfa (yuvarlak)"), cFav = yap("pnl-kirp-fav", 40, "Sekme simgesi"), cKare = yap("", 96, "Paylaşım önizlemesi (kare)");
    const ciz = () => { kaynakCiz(tuval.getContext("2d"), SAHNE, durum); for (const c of [cAna, cFav, cKare]) kaynakCiz(c.getContext("2d"), c.width, durum); };
    ciz();
    yakin.addEventListener("input", () => { durum.olcek = Number(yakin.value); ciz(); });
    sifirla.addEventListener("click", () => { durum.olcek = 1; durum.x = durum.y = 0.5; yakin.value = "1"; ciz(); });
    let sur = null;
    sahne.addEventListener("pointerdown", (ev) => { sur = { px: ev.clientX, py: ev.clientY, x: durum.x, y: durum.y }; sahne.setPointerCapture(ev.pointerId); });
    sahne.addEventListener("pointermove", (ev) => { if (!sur) return; const r = sahne.getBoundingClientRect(); durum.x = sur.x + (ev.clientX - sur.px) / r.width; durum.y = sur.y + (ev.clientY - sur.py) / r.height; ciz(); });
    const birak = () => { sur = null; }; sahne.addEventListener("pointerup", birak); sahne.addEventListener("pointercancel", birak);
    sahne.addEventListener("wheel", (ev) => { ev.preventDefault(); durum.olcek = Math.min(4, Math.max(0.4, durum.olcek * (ev.deltaY < 0 ? 1.06 : 0.94))); yakin.value = String(durum.olcek); ciz(); }, { passive: false });
    alan.append(e("p", "gy-yardim-metni", "Fotoğrafı sürükleyerek konumlandır, çubukla yakınlaştır/uzaklaştır. Yuvarlak çerçevenin içi sitede görünür; dışarısı kırpılır. Uzaklaştırırsan kenarlar saydam kalır (JPG çıktıda beyaz)."), sahne, e("div", "pnl-kirp"), yakin, sifirla, e("p", "muted", "Sitede böyle görünecek:"), onizler);
    kaydetBtn.hidden = false; kaydetBtn.textContent = "Kaydet…";
  }

  /* [0194] HER BİÇİM: 1) tarayıcının kendi çözücüsü, 2) sitenin Dönüştürücü motoru (HEIC/HEIF → heic2any vb.), 3) sunucu (Pillow-HEIF/ImageMagick).
     Tarayıcıda çözülemeyen biçimler tam çözünürlükte JPEG (%97) "orijinal" dosyaya çevrilir; sonraki adımlar (EXIF/WebP sürgüleri, kırpma) onu esas alır. */
  const uzantiOku = (ad) => (String(ad).includes(".") ? String(ad).split(".").pop().toLowerCase() : "");
  const temelAd = (ad) => String(ad).replace(/\.[^.]+$/, "") || "gorsel";
  async function canvasDosya(cizilebilir, w, h, ad) {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const c2d = c.getContext("2d"); c2d.fillStyle = "#fff"; c2d.fillRect(0, 0, w, h); c2d.drawImage(cizilebilir, 0, 0, w, h);
    const blob = await canvasBlob(c, "image/jpeg", 0.97);
    return new File([blob], `${temelAd(ad)}.jpg`, { type: "image/jpeg" });
  }
  async function tarayicidaDonustur(dosya) {
    const m = await import("../donusturucu/motor-gorsel.js");
    const r = await m.gorselCoz(dosya, dosya.name);                    // HEIC/HEIF burada çözülür
    try { return await canvasDosya(r.cizilebilir, r.w, r.h, dosya.name); } finally { r.kapat?.(); }
  }
  async function sunucudaDonustur(dosya) {
    const sd = await import("../donusturucu/sunucu-donustur.js");
    const hedef = ["heic", "heif", "tif", "tiff", "psd", "dng", "cr2", "nef", "arw", "jp2", "jpg", "jpeg", "jfif"].includes(uzantiOku(dosya.name)) ? "jpg" : "png";
    try {
      const blob = await sd.sunucudaDonustur(dosya, hedef, { islem: "gorsel", ilerle: (o, t) => showMessage(mesaj, `Sunucuda dönüştürülüyor: %${Math.round(o * 100)} — ${t}`, "success") });
      return new File([blob], `${temelAd(dosya.name)}.${hedef}`, { type: hedef === "jpg" ? "image/jpeg" : "image/png" });
    } finally {
      // İşlem biter bitmez sunucudaki TÜM geçici veriler silinir (başarılı ya da hatalı).
      sd.sunucuyuTemizle().then((r) => { if (r.ok) showMessage(mesaj, r.mesaj, "success"); });
    }
  }
  async function dosyaSecildi() {
    const dosya = dosyaGirdi.files[0]; if (!dosya) return;
    try {
      let g, kullanilan = dosya;
      if (sunucuSurgu?.checked) {
        showMessage(mesaj, "Sunucuya gönderiliyor…", "success");
        kullanilan = await sunucudaDonustur(dosya);
        g = await gorselCoz(kullanilan);
      } else {
        try { g = await gorselCoz(dosya); }
        catch (yerelHata) {
          showMessage(mesaj, "Tarayıcının kendi çözücüsü açamadı; site dönüştürücüsüyle deneniyor…", "success");
          try { kullanilan = await tarayicidaDonustur(dosya); g = await gorselCoz(kullanilan); }
          catch (ikinci) { throw new Error(`Bu biçim tarayıcıda çözülemedi (${trHata(ikinci)}). “Dönüştürmeyi Sunucuda Yap” sürgüsünü aç, “Sunucuyu uyandır”a bas ve dosyayı yeniden seç.`); }
        }
      }
      editorAc(g, kullanilan); mesaj.hidden = true;
    } catch (h) { showMessage(mesaj, trHata(h), "error"); alan.hidden = true; durum = null; }
  }
  dosyaGirdi.addEventListener("change", dosyaSecildi);

  async function saklananOrijinal() {
    for (const uz of ["webp", "jpg", "png"]) { const d = await ghGetContents(`${FOTO_ORJ_ONEK}.${uz}`); if (d) return { ...d, uz }; }
    return null;
  }
  async function mevcutuDuzenle() {
    try {
      showMessage(mesaj, "Fotoğraf yükleniyor…", "success");
      let dosya = await saklananOrijinal(), ad = "orijinal", uz = dosya?.uz;
      if (!dosya) { const { yol } = await profilYapilandirmasiniOku(); if (!yol) throw new Error("Düzenlenecek bir profil fotoğrafı yok; önce bir görsel yükle."); dosya = await ghGetContents(yol); ad = "mevcut"; uz = (yol.split(".").pop() || "webp").toLowerCase(); }
      if (!dosya?.content) throw new Error("Fotoğraf okunamadı.");
      const blob = new Blob([b64Baytlar(dosya.content)], { type: UZANTI_MIME[uz === "jpeg" ? "jpg" : uz] || "image/webp" });
      editorAc(await gorselCoz(blob), null);
      showMessage(mesaj, ad === "orijinal" ? "Kırpılmamış orijinal yüklendi — dilediğin gibi yeniden kırpabilirsin." : "Orijinal saklı değil; mevcut (kırpılmış) fotoğraf açıldı. Tam genişletme için yeni dosya seç.", "success");
    } catch (h) { showMessage(mesaj, trHata(h), "error"); }
  }
  duzenleBtn?.addEventListener("click", mevcutuDuzenle);

  /** Seçeneklere göre kaydedilecek dosyaları üretir: { kirp:{blob,uz}, orj:{blob,uz}|null, ham:boolean } */
  async function ciktilariUret() {
    const exif = exifSurgu.checked, webp = webpSurgu.checked, f = durum.orijinalDosya;
    const ham = !exif && !webp && !!f;                                         // iki sürgü kapalı: ham yükleme (kırpma yok)
    const kaynakMime = f ? (f.type || "") : "image/webp";
    const korunur = !!MIME_UZANTI[kaynakMime];                                 // JPEG/PNG/WebP orijinal biçim olarak korunabilir
    const hedefMime = webp || !korunur ? "image/webp" : kaynakMime, hedefUz = MIME_UZANTI[hedefMime];
    if (ham) { if (!korunur) throw new Error("Ham yükleme yalnızca JPG/PNG/WebP için desteklenir; WebP sürgüsünü aç ya da farklı bir dosya seç."); return { ham: true, kirp: { blob: f, uz: MIME_UZANTI[kaynakMime] }, orj: { blob: f, uz: MIME_UZANTI[kaynakMime] } }; }
    const c = document.createElement("canvas"); c.width = c.height = CIKTI_BOYUT;
    const c2 = c.getContext("2d"); if (hedefMime === "image/jpeg") { c2.fillStyle = "#fff"; c2.fillRect(0, 0, CIKTI_BOYUT, CIKTI_BOYUT); }
    kaynakCiz(c2, CIKTI_BOYUT, durum);
    const kirp = { blob: await canvasBlob(c, hedefMime, hedefMime === "image/png" ? undefined : (webp ? WEBP_KALITE : 0.95)), uz: hedefUz };
    let orj = null;
    if (f) {                                                                   // yeni dosya: kırpılmamış orijinal, ÇÖZÜNÜRLÜK DÜŞÜRÜLMEDEN saklanır
      const u8 = new Uint8Array(await f.arrayBuffer());
      if (webp || !korunur) {
        const o = document.createElement("canvas"), { w, h } = kaynakBoyut(durum.gorsel); o.width = w; o.height = h; o.getContext("2d").drawImage(durum.gorsel, 0, 0);
        orj = { blob: await canvasBlob(o, "image/webp", WEBP_KALITE), uz: "webp" };
      } else if (exif) {
        const yonSorun = kaynakMime === "image/jpeg" && jpegYonu(u8) !== 1, siyrilmis = yonSorun ? null : metaSiyir(u8, kaynakMime);
        if (siyrilmis) orj = { blob: new Blob([siyrilmis], { type: kaynakMime }), uz: MIME_UZANTI[kaynakMime] };
        else { const o = document.createElement("canvas"), { w, h } = kaynakBoyut(durum.gorsel); o.width = w; o.height = h; o.getContext("2d").drawImage(durum.gorsel, 0, 0); orj = { blob: await canvasBlob(o, kaynakMime, 0.98), uz: MIME_UZANTI[kaynakMime] }; }
      } else orj = { blob: f, uz: MIME_UZANTI[kaynakMime] };
    }
    return { ham: false, kirp, orj };
  }

  async function kaydet() {
    if (!durum) { showMessage(mesaj, "Önce bir görsel seç ya da “Kırpmayı düzenle”ye bas.", "error"); return; }
    let onizlemeUrl = null;
    try {
      kaydetBtn.disabled = true; kaydetBtn.textContent = "Hazırlanıyor…";
      const cik = await ciktilariUret();
      const yolYeni = `${FOTO_ONEK}.${cik.kirp.uz}`;
      onizlemeUrl = URL.createObjectURL(cik.kirp.blob);
      const { yol: eskiYol } = await profilYapilandirmasiniOku();
      const kutu = e("div", "pnl-onizleme-foto"); const img = document.createElement("img"); img.src = onizlemeUrl; img.alt = "Yeni profil fotoğrafı önizlemesi"; kutu.append(img, e("span", "muted", `${cik.kirp.uz.toUpperCase()} · ${boyut(cik.kirp.blob.size)}`));
      const ozet = [`~ Yeni profil fotoğrafı: ${yolYeni}${cik.ham ? " (HAM dosya, kırpma yok)" : ""}`,
        exifSurgu.checked ? "~ EXIF / konum / cihaz bilgisi temizlenir" : "~ EXIF / konum bilgisi KORUNUR (temizleme kapalı)",
        webpSurgu.checked ? "~ WebP (%92) biçimine dönüştürülür" : "~ Orijinal biçim korunur"];
      if (cik.orj) ozet.push(`+ Kırpılmamış orijinal (tam çözünürlük) saklanır: ${FOTO_ORJ_ONEK}.${cik.orj.uz}`);
      if (eskiYol && eskiYol !== yolYeni) ozet.push(`− Eski dosya silinir: ${eskiYol}`);
      ozet.push("~ _config.yml › profile_image güncellenir (anasayfa, sekme simgesi ve paylaşım önizlemesi birlikte değişir)");
      if (!(await onayIste({ baslik: "Profil fotoğrafı kaydedilsin mi?", onizleme: kutu, ozet, onayMetin: "Evet, kaydet", not: "Bu işlem GitHub'a commit atar (favicon/og:image statik olmak zorunda). Sitede 1-2 dakika içinde güncellenir." }))) { showMessage(mesaj, "Vazgeçildi — hiçbir şey kaydedilmedi.", "success"); return; }

      kaydetBtn.textContent = "Kaydediliyor…";
      const mevcut = await ghGetContents(yolYeni);
      await ghPutFile(yolYeni, await blobB64(cik.kirp.blob), mevcut ? "Profil fotoğrafı güncellendi" : "Profil fotoğrafı eklendi", mevcut ? mevcut.sha : null);
      if (cik.orj) {
        const oYol = `${FOTO_ORJ_ONEK}.${cik.orj.uz}`, oM = await ghGetContents(oYol);
        await ghPutFile(oYol, await blobB64(cik.orj.blob), "Profil fotoğrafı orijinali saklandı", oM ? oM.sha : null);
        for (const uz of ["webp", "jpg", "png"]) if (uz !== cik.orj.uz) { try { const d = await ghGetContents(`${FOTO_ORJ_ONEK}.${uz}`); if (d) await ghDeleteFile(`${FOTO_ORJ_ONEK}.${uz}`, d.sha, "Eski orijinal kopya kaldırıldı"); } catch { /* kritik değil */ } }
      }
      if (eskiYol && eskiYol !== yolYeni) { try { const d = await ghGetContents(eskiYol); if (d) await ghDeleteFile(eskiYol, d.sha, `Eski profil fotoğrafı kaldırıldı (${eskiYol})`); } catch { /* kritik değil */ } }
      if (eskiYol !== yolYeni) await configProfilYoluGuncelle(yolYeni);
      const kontrol = await profilYapilandirmasiniOku(), dosyaVar = await ghGetContents(yolYeni);
      if (kontrol.yol !== yolYeni || !dosyaVar) throw new Error("Yazıldı ama doğrulanamadı; sayfayı yenileyip kontrol et.");
      showMessage(mesaj, "✔ Kaydedildi ve doğrulandı — 1-2 dakika içinde sitede güncellenecek. Kırpmayı istediğin zaman “Kırpmayı düzenle” ile değiştirebilirsin.", "success");
      alan.hidden = true; durum = null; dosyaGirdi.value = ""; kaydetBtn.hidden = true;
      await panelListeleriniTazele(); profilFotoDurumYukle();
    } catch (h) { showMessage(mesaj, `Kaydedilemedi: ${trHata(h)}`, "error"); }
    finally { if (onizlemeUrl) URL.revokeObjectURL(onizlemeUrl); kaydetBtn.disabled = false; if (durum) kaydetBtn.textContent = "Kaydet…"; }
  }
  kaydetBtn.hidden = true; kaydetBtn.addEventListener("click", kaydet);

  async function sil() {
    try {
      const { yol } = await profilYapilandirmasiniOku(); if (!yol) { showMessage(mesaj, "Silinecek bir profil fotoğrafı yok.", "error"); return; }
      const orj = await saklananOrijinal();
      const ozet = [`− Profil fotoğrafı silinir: ${yol}`, ...(orj ? [`− Saklı orijinal silinir: ${FOTO_ORJ_ONEK}.${orj.uz}`] : []), "~ _config.yml › profile_image boşaltılır"];
      if (!(await onayIste({ baslik: "Profil fotoğrafı silinsin mi?", tehlikeli: true, ozet, onayMetin: "Evet, sil", not: "Silinince anasayfada fotoğraf, sekme simgesi (favicon) ve paylaşım görseli kalmaz. Git geçmişinde eski sürüm durur; yeniden yükleyerek geri koyabilirsin." }))) { showMessage(mesaj, "Vazgeçildi — hiçbir şey silinmedi.", "success"); return; }
      silBtn.disabled = true;
      const d = await ghGetContents(yol); if (d) await ghDeleteFile(yol, d.sha, `Profil fotoğrafı silindi (${yol})`);
      if (orj) await ghDeleteFile(`${FOTO_ORJ_ONEK}.${orj.uz}`, orj.sha, "Saklı profil fotoğrafı orijinali silindi");
      try { await configProfilYoluTemizle(); } catch { /* dosya silindi; config sonra temizlenebilir */ }
      showMessage(mesaj, "✔ Silindi — 1-2 dakika içinde sitede güncellenecek.", "success");
      alan.hidden = true; durum = null;
      await panelListeleriniTazele(); profilFotoDurumYukle();
    } catch (h) { showMessage(mesaj, `Silinemedi: ${trHata(h)}`, "error"); } finally { silBtn.disabled = false; }
  }
  silBtn.addEventListener("click", sil);
}


/* ============================== CV (Cloudflare R2 + Supabase + dış bağlantı) ============================== */
const CV_AD = "ozgecmis.pdf", CV_MAX = 25 * 1024 * 1024, R2_URL = "https://r2-arsiv-worker.aeymena.workers.dev";

export function cvPaneliKur(ctx) {
  const { ghGetContents, ghPutFile, ghDeleteFile, b64Decode, CONFIG_YOLU, supabase, showMessage, trHata, panelListeleriniTazele } = ctx;
  const kok = document.getElementById("cv-kaynaklar"), ayarKok = document.getElementById("cv-ayarlar"), mesaj = document.getElementById("cv-message"), ozetEl = document.getElementById("cv-mevcut");
  if (!kok) return { yukle: async () => {} };
  const rapor = (m, tur = "success") => showMessage(mesaj, m, tur);
  const hataGoster = (h, on = "İşlem yapılamadı") => rapor(`${on}: ${trHata(h)}`, "error");
  const workerCagir = async (yol, govde) => {
    const { worker } = await import("../r2-arsiv/ortak.js");
    return worker(yol, { alan: "cv", ...govde });
  };

  async function durumOku() {
    const { data, error } = await supabase.from("cv_ayar").select("*").eq("id", 1).maybeSingle();
    if (error) throw new Error(/relation|does not exist|42P01/i.test(error.message || "") ? "cv_ayar tablosu yok: 0194 migration'ını Supabase SQL Editor'da çalıştır." : error.message);
    let eski = "";
    try { const c = await ghGetContents(CONFIG_YOLU); const m = c ? b64Decode(c.content.replace(/\n/g, "")).match(/^cv_url:[ \t]*("[^"]*"|'[^']*'|[^#\r\n]*?)?[ \t]*(#.*)?$/m) : null; eski = m ? (m[1] || "").trim().replace(/^["']|["']$/g, "").trim() : ""; } catch { eski = ""; }
    return { satir: data, eski, yeniSistem: !!data, ayar: data || { kaynak: "yok", dis_url: "", r2_ad: "", r2_boyut: 0, r2_durum: "yok", buton_gorunur: true, acilis: "sekme", sayfa_baslik: "", sayfa_aciklama: "" } };
  }
  async function ayarYaz(yama) {
    const { data: mevcut } = await supabase.from("cv_ayar").select("*").eq("id", 1).maybeSingle();
    const yeni = { kaynak: "yok", dis_url: "", r2_ad: "", r2_boyut: 0, r2_durum: "yok", buton_gorunur: true, acilis: "sekme", sayfa_baslik: "", sayfa_aciklama: "", ...(mevcut || {}), ...yama, id: 1 };
    delete yeni.updated_at;
    const { error } = await supabase.from("cv_ayar").upsert(yeni, { onConflict: "id" });
    if (error) throw new Error(error.message);
    const { data: k } = await supabase.from("cv_ayar").select("*").eq("id", 1).maybeSingle();
    for (const a of Object.keys(yama)) if (k?.[a] !== yeni[a]) throw new Error("Yazıldı ama doğrulanamadı; sayfayı yenileyip kontrol et.");
    try { sessionStorage.removeItem("aea_profil_menu"); } catch { /* yok say */ }
  }
  async function pdfDogrula(dosya) {
    if (dosya.size > CV_MAX) throw new Error(`Dosya çok büyük (en fazla ${boyut(CV_MAX)}).`);
    if (String.fromCharCode(...new Uint8Array(await dosya.slice(0, 5).arrayBuffer())) !== "%PDF-") throw new Error("Bu dosya geçerli bir PDF değil (içerik PDF imzası taşımıyor).");
  }
  async function r2Yukle(dosya, gor) {
    const r = await workerCagir("/profil/yukle-baslat", { ad: CV_AD, boyut: dosya.size, mime: "application/pdf", gorunurluk: gor });
    const resp = await fetch(r.url, { method: "PUT", headers: r.basliklar, body: dosya });
    if (!resp.ok) throw new Error(`R2 yükleme reddedildi (${resp.status}); R2 CORS ayarını kontrol et.`);
  }
  const yenile = async () => { await panelListeleriniTazele(); await yukle(); };

  /* ---- eylemler ---- */
  async function birincilYap(d, kaynak) {
    if (!d.yeniSistem && d.eski) { rapor("Önce üstteki “Yeni sisteme al…” ile mevcut CV’yi taşı; böylece sitedeki CV kaybolmaz.", "error"); return false; }
    const ad = kaynak === "r2" ? "Cloudflare R2 dosyası" : "Dış bağlantı";
    const ozet = [`~ Sitede görünecek CV: ${ad}`, ...(kaynak === "r2" ? ["~ Dosya private/ → public/ önekine taşınır (herkese açık olur)"] : []), ...(d.ayar.kaynak === "r2" && kaynak !== "r2" ? ["~ R2 dosyası pasif olur: public/ → private/ taşınır, eski herkese açık adres kapanır (dosya silinmez)"] : []), "+ GitHub'a hiçbir şey yazılmaz; değişiklik anında yansır"];
    if (!(await onayIste({ baslik: "Sitede hangi CV görünsün?", ozet, onayMetin: "Evet, bunu göster" }))) return false;
    try {
      if (kaynak === "r2") await workerCagir("/profil/tasi", { ad: CV_AD, hedef: "public" });
      else if (d.ayar.kaynak === "r2" && d.ayar.r2_durum === "public") await workerCagir("/profil/tasi", { ad: CV_AD, hedef: "private" });
      await ayarYaz(kaynak === "r2" ? { kaynak: "r2", r2_durum: "public" } : { kaynak: "dis", r2_durum: d.ayar.r2_durum === "public" ? "private" : d.ayar.r2_durum });
      rapor(`✔ Birincil CV: ${ad} (doğrulandı).`); await yenile(); return true;
    } catch (h) { hataGoster(h); return false; }
  }
  async function birincilKapat(d) {
    if (!d.yeniSistem && d.eski) { rapor("Önce üstteki “Yeni sisteme al…” ile mevcut CV’yi taşı; böylece sitedeki CV kaybolmaz.", "error"); return false; }
    if (!(await onayIste({ baslik: "CV sitede gizlensin mi?", tehlikeli: true, ozet: ["− Anasayfadaki “CV Görüntüle” düğmesi kaybolur", "~ /cv/ adresi “CV henüz eklenmedi” der", ...(d.ayar.r2_durum === "public" ? ["~ R2 dosyası private/ önekine alınır (eski herkese açık adres 404 verir), silinmez"] : []), "+ Hiçbir kaynak silinmez; sürgüyü tekrar açarak geri getirebilirsin"], onayMetin: "Evet, gizle" }))) return false;
    try { if (d.ayar.kaynak === "r2" && d.ayar.r2_durum === "public") await workerCagir("/profil/tasi", { ad: CV_AD, hedef: "private" }); await ayarYaz({ kaynak: "yok", r2_durum: d.ayar.r2_durum === "public" ? "private" : d.ayar.r2_durum }); rapor("✔ CV sitede gizlendi (kaynaklar duruyor)."); await yenile(); return true; } catch (h) { hataGoster(h); return false; }
  }
  async function yukleR2(d, dosya) {
    if (!d.yeniSistem && d.eski) { rapor("Önce üstteki “Yeni sisteme al…” ile mevcut CV’yi taşı; böylece sitedeki CV kaybolmaz.", "error"); return undefined; }
    try { await pdfDogrula(dosya); } catch (h) { return hataGoster(h, "Dosya reddedildi"); }
    const var_ = d.ayar.r2_durum !== "yok", ilkMi = d.ayar.kaynak === "yok", birincil = ilkMi || d.ayar.kaynak === "r2";
    const ozet = [`${var_ ? "~ Değiştirilir" : "+ Yüklenir"}: Cloudflare R2 (${dosya.name}, ${boyut(dosya.size)})`, ...(var_ ? ["− Önceki R2 dosyası üzerine yazılır"] : []), birincil ? "~ Bu kaynak sitede görünen CV olur (herkese açık)" : "+ Pasif (private/) olarak saklanır; sitede görünen CV değişmez", "+ GitHub'a ve Supabase Storage'a hiçbir şey yazılmaz"];
    if (!(await onayIste({ baslik: `R2: CV ${var_ ? "değiştirilsin" : "yüklensin"} mi?`, ozet, onayMetin: "Evet, yükle" }))) return;
    try {
      rapor("Yükleniyor…");
      const gor = birincil ? "public" : "private";
      if (var_ && d.ayar.r2_durum !== gor) await workerCagir("/profil/sil", { ad: CV_AD });
      await r2Yukle(dosya, gor);
      await ayarYaz({ r2_ad: CV_AD, r2_boyut: dosya.size, r2_durum: gor, ...(birincil ? { kaynak: "r2" } : {}) });
      rapor(`✔ R2'ye yüklendi${birincil ? " ve birincil yapıldı" : " (pasif)"}.`); await yenile();
    } catch (h) { hataGoster(h, "Yüklenemedi"); }
  }
  async function disKaydet(d, url) {
    if (!d.yeniSistem && d.eski) { rapor("Önce üstteki “Yeni sisteme al…” ile mevcut CV’yi taşı; böylece sitedeki CV kaybolmaz.", "error"); return undefined; }
    if (!/^https:\/\/[^\s]+$/i.test(url)) return rapor("Sadece https:// ile başlayan bir adres gir.", "error");
    const ilkMi = d.ayar.kaynak === "yok";
    if (!(await onayIste({ baslik: "Dış CV bağlantısı kaydedilsin mi?", ozet: [`+ Bağlantı: ${url}`, ...(ilkMi ? ["~ Hiç CV seçili olmadığından bu bağlantı birincil olur"] : d.ayar.kaynak === "dis" ? ["~ Bu kaynak zaten birincil: sitedeki CV bağlantısı değişir"] : ["+ Birincil CV değişmez"])], onayMetin: "Evet, kaydet" }))) return;
    try { await ayarYaz({ dis_url: url, ...(ilkMi ? { kaynak: "dis" } : {}) }); rapor("✔ Dış bağlantı kaydedildi ve doğrulandı."); await yenile(); } catch (h) { hataGoster(h, "Kaydedilemedi"); }
  }
  async function silKaynak(d, kaynak) {
    if (!d.yeniSistem && d.eski) { rapor("Önce üstteki “Yeni sisteme al…” ile mevcut CV’yi taşı; böylece sitedeki CV kaybolmaz.", "error"); return undefined; }
    const birincil = d.ayar.kaynak === kaynak, digeri = kaynak === "r2" ? (d.ayar.dis_url ? "dis" : "yok") : (d.ayar.r2_durum !== "yok" ? "r2" : "yok");
    const ozet = [`− Silinir: ${kaynak === "r2" ? "R2'deki CV dosyası (public/ ve private/ kopyaları, kalıcı)" : "dış bağlantı kaydı"}`, ...(birincil ? [digeri !== "yok" ? `~ Birincil olduğundan sitede görünen CV otomatik olarak ${digeri === "dis" ? "dış bağlantıya" : "R2 dosyasına"} geçer` : "− Başka CV kalmadığından anasayfadaki düğme kaybolur, /cv/ “henüz eklenmedi” der"] : ["+ Birincil CV değişmez"])];
    if (!(await onayIste({ baslik: `${kaynak === "r2" ? "R2 CV dosyası" : "Dış bağlantı"} silinsin mi?`, tehlikeli: true, ozet, onayMetin: "Evet, sil" }))) return;
    try {
      if (kaynak === "r2") await workerCagir("/profil/sil", { ad: CV_AD });
      const yama = kaynak === "r2" ? { r2_ad: "", r2_boyut: 0, r2_durum: "yok" } : { dis_url: "" };
      if (birincil) { yama.kaynak = digeri; if (digeri === "r2") { await workerCagir("/profil/tasi", { ad: CV_AD, hedef: "public" }); yama.r2_durum = "public"; } }
      await ayarYaz(yama); rapor("✔ Silindi ve ayarlar doğrulandı."); await yenile();
    } catch (h) { hataGoster(h, "Silinemedi"); }
  }
  /** Eski sistem (GitHub cv_url) → yeni sisteme al: dış adres ise bağlantı olarak, depo dosyası ise R2'ye kopyalanır. GitHub'a yazılmaz. */
  async function yeniSistemeAl(d) {
    const dis = /^https?:\/\//i.test(d.eski), ozet = [dis ? `+ Dış bağlantı olarak alınır: ${d.eski}` : `+ ${d.eski} dosyası Cloudflare R2'ye kopyalanır ve herkese açık yapılır`, "~ Sitede görünen CV aynı kalır (kesinti olmaz)", "+ GitHub'daki eski dosyaya dokunulmaz (istersen aşağıdaki ayrı düğmeyle silersin)"];
    if (!(await onayIste({ baslik: "Mevcut CV yeni sisteme alınsın mı?", ozet, onayMetin: "Evet, taşı" }))) return;
    try {
      if (dis) await ayarYaz({ kaynak: "dis", dis_url: d.eski });
      else {
        const r = await fetch(d.eski.startsWith("/") ? d.eski : new URL(d.eski, location.origin).href, { cache: "no-store" }); if (!r.ok) throw new Error(`Eski CV dosyası okunamadı (${r.status}).`);
        const blob = await r.blob(), f = new File([blob], CV_AD, { type: "application/pdf" }); await pdfDogrula(f);
        await r2Yukle(f, "public"); await ayarYaz({ kaynak: "r2", r2_ad: CV_AD, r2_boyut: f.size, r2_durum: "public" });
      }
      rapor("✔ Mevcut CV yeni sisteme alındı."); await yenile();
    } catch (h) { hataGoster(h, "Taşınamadı"); }
  }
  async function eskiGithubSil(d) {
    if (!d.eski.startsWith("/") || !(await onayIste({ baslik: "Eski GitHub CV dosyası silinsin mi?", tehlikeli: true, ozet: [`− GitHub'dan silinir: ${d.eski}`, "~ Bu işlem GitHub'a 1 commit atar", "+ Yeni sistemdeki CV etkilenmez"], onayMetin: "Evet, GitHub'dan sil" }))) return;
    try { const yol = d.eski.replace(/^\/+/, ""), f = await ghGetContents(yol); if (f) await ghDeleteFile(yol, f.sha, "Eski CV dosyası silindi (yeni sisteme taşındı)"); rapor("✔ Eski dosya GitHub'dan silindi. İstersen _config.yml › cv_url değerini boşalt (yalnızca yeni sistem satırı yokken kullanılır)."); await yenile(); } catch (h) { hataGoster(h, "Silinemedi"); }
  }

  /* ---- arayüz ---- */
  /** BÜYÜK ÖNİZLEME PENCERESİ: dosya istek üzerine (düğmeyle) açılır; sayfa açılırken hiçbir PDF indirilmez/çözülmez (eski sürümde 15 MB / 380 sayfalık PDF
   *  panel açılır açılmaz PDF.js ile çözülüp arayüzü donduruyordu). Gösterim tarayıcının yerleşik okuyucusuyla (blob:) yapılır: akıcı, kasmaz. */
  function onizlemePenceresi(baslik, adresGetir, indirAdres, dogrudan = false) {
    const onceki = document.activeElement;
    const kapat = () => { arka.remove(); document.body.classList.remove("pnl-cv-modal-acik"); document.removeEventListener("keydown", tus, true); if (blobUrl) URL.revokeObjectURL(blobUrl); onceki?.focus?.(); };
    const tus = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); kapat(); } };
    let blobUrl = null;
    const govde = e("div", "pnl-cv-modal-govde"), durum = e("p", "pnl-cv-modal-durum", "Yükleniyor…");
    govde.append(durum);
    const kapatD = e("button", "pnl-cv-modal-kapat", "✕ Kapat"); kapatD.type = "button"; kapatD.addEventListener("click", kapat);
    const ust = e("div", "pnl-cv-modal-ust", null); ust.append(e("strong", null, baslik));
    const sag = e("div", "pnl-cv-modal-sag");
    if (indirAdres) { const a = e("a", "pnl-btn", "⬇ İndir"); a.href = indirAdres; a.target = "_blank"; a.rel = "noopener noreferrer"; sag.append(a); }
    sag.append(kapatD); ust.append(sag);
    const kutu = e("div", "pnl-cv-modal"); kutu.setAttribute("role", "dialog"); kutu.setAttribute("aria-modal", "true"); kutu.setAttribute("aria-label", baslik);
    kutu.append(ust, govde);
    const arka = e("div", "pnl-cv-modal-arka"); arka.append(kutu);
    arka.addEventListener("mousedown", (ev) => { if (ev.target === arka) kapat(); });
    document.addEventListener("keydown", tus, true); document.body.classList.add("pnl-cv-modal-acik"); document.body.append(arka); kapatD.focus();
    (async () => {
      try {
        const adres = await adresGetir();
        if (dogrudan) { const f0 = e("iframe", "pnl-cv-modal-cerceve"); f0.title = baslik; f0.src = adres; f0.referrerPolicy = "no-referrer"; govde.replaceChildren(f0); return; }
        const r = await fetch(adres, { credentials: "omit", referrerPolicy: "no-referrer" });
        if (!r.ok) throw new Error(`Dosya alınamadı (HTTP ${r.status}).`);
        const blob = new Blob([await r.arrayBuffer()], { type: "application/pdf" });
        blobUrl = URL.createObjectURL(blob);
        const f = e("iframe", "pnl-cv-modal-cerceve"); f.title = baslik; f.src = blobUrl; f.referrerPolicy = "no-referrer";
        govde.replaceChildren(f);
      } catch (h) {
        govde.replaceChildren(e("p", "pnl-cv-modal-durum", `Önizleme açılamadı (${trHata(h)}). ${indirAdres ? "“İndir” ile dosyayı açabilirsin." : ""}`));
      }
    })();
  }
  function onizleDugmesi(kaynak, adres, d) {
    const b = e("button", "pnl-btn pnl-btn-birincil", "👁 Önizle (büyük pencere)"); b.type = "button";
    b.addEventListener("click", () => {
      if (kaynak === "dis") return onizlemePenceresi("Dış CV bağlantısı", async () => adres, adres, true);
      if (d.ayar.r2_durum === "public") return onizlemePenceresi("R2 CV", async () => adres, adres);
      onizlemePenceresi("R2 CV (pasif · yalnızca sen)", async () => (await workerCagir("/profil/indir", { ad: CV_AD, satir_ici: true })).url, null);
    });
    return b;
  }
  function kart(d, kaynak) {
    const r2 = kaynak === "r2", var_ = r2 ? d.ayar.r2_durum !== "yok" : !!d.ayar.dis_url, birincil = d.ayar.kaynak === kaynak;
    const k = e("div", `pnl-cv-kart${birincil ? " pnl-birincil" : ""}`), ust = e("div", "pnl-cv-ust");
    ust.append(e("strong", null, `${r2 ? "☁️ Cloudflare R2 dosyası" : "🔗 Dış bağlantı"}${birincil ? " — SİTEDE GÖRÜNEN" : r2 && var_ ? " — pasif (private/)" : ""}`));
    const sur = e("label", "pnl-cv-surgu"), kutu = document.createElement("input"); kutu.type = "checkbox"; kutu.className = "ui-surgu"; kutu.checked = birincil; kutu.disabled = !var_; kutu.setAttribute("aria-label", `${r2 ? "R2" : "Dış bağlantı"} birincil CV olsun`);
    sur.append(kutu, e("span", null, birincil ? "Birincil (açık)" : "Birincil yap"));
    kutu.addEventListener("change", async () => { const tamam = kutu.checked ? await birincilYap(d, kaynak) : await birincilKapat(d); if (!tamam) kutu.checked = !kutu.checked; });
    ust.append(sur); k.append(ust);
    const adres = r2 ? `${R2_URL}/cv` : d.ayar.dis_url;
    k.append(e("p", "pnl-cv-adres", var_ ? `${r2 ? `${CV_AD} · ${boyut(d.ayar.r2_boyut || 0)} · ${d.ayar.r2_durum === "public" ? "public/cv" : "private/cv"}` : adres}` : "Bu kaynakta CV yok."));
    if (r2) k.append(e("p", "pnl-cv-yol", `📂 R2 konumu: kova › ${d.ayar.r2_durum === "private" ? "private" : "public"}/cv/${CV_AD} — Yeni yüklemede dosya BU klasöre (cv/) kaydedilir; Profil belgeleri ise profil/belgeler/<belge-kimliği>/ altına gider. Klasörleri “Medya & Takip › R2 Arşiv”den de görebilirsin.`));
    const eylem = e("div", "pnl-cv-eylem");
    if (var_) { eylem.append(onizleDugmesi(kaynak, adres, d)); if (!r2 || d.ayar.r2_durum === "public") { const a = e("a", "btn-secondary csp-w-auto", "Aç ↗"); a.href = adres; a.target = "_blank"; a.rel = "noopener noreferrer"; eylem.append(a); } }
    if (r2) {
      const f = document.createElement("input"); f.type = "file"; f.accept = "application/pdf,.pdf"; f.setAttribute("aria-label", "R2 için PDF seç");
      const y = e("button", "btn-primary csp-w-auto", var_ ? "Değiştir…" : "Yükle…"); y.type = "button"; y.addEventListener("click", () => (f.files[0] ? yukleR2(d, f.files[0]) : rapor("Önce bir PDF seç.", "error")));
      eylem.append(f, y);
    } else {
      const g = document.createElement("input"); g.type = "url"; g.placeholder = "https://..."; g.value = d.ayar.dis_url || ""; g.setAttribute("aria-label", "Dış CV bağlantısı");
      const s = e("button", "btn-primary csp-w-auto", "Bağlantıyı Kaydet…"); s.type = "button"; s.addEventListener("click", () => disKaydet(d, g.value.trim()));
      eylem.append(g, s);
    }
    if (var_) { const sb = e("button", "btn-danger csp-w-auto", "Sil…"); sb.type = "button"; sb.addEventListener("click", () => silKaynak(d, kaynak)); eylem.append(sb); }
    k.append(eylem); return k;
  }
  /* ---- GitHub deposuna kopya (isteğe bağlı): seçilen klasöre commit ---- */
  const GH_KLASOR_ANAHTAR = "aea_cv_gh_klasor";
  const ghKlasor = () => { try { return localStorage.getItem(GH_KLASOR_ANAHTAR) || "assets/cv"; } catch { return "assets/cv"; } };
  const klasorGecerli = (k) => /^[A-Za-z0-9][A-Za-z0-9._\-\/]{0,100}$/.test(k) && !k.includes("..") && !k.endsWith("/");
  async function githubKart() {
    const k = e("div", "pnl-cv-kart"), ust = e("div", "pnl-cv-ust");
    ust.append(e("strong", null, "🐙 GitHub deposuna da ekle (isteğe bağlı kopya)"));
    k.append(ust, e("p", "pnl-cv-yol", "Seçtiğin repo klasörüne PDF’in bir kopyası commit edilir (ör. yedek ya da sabit adres için). Sitede görünen CV’yi etkilemez; birincil kaynak yukarıdaki R2/dış bağlantıdır. İşlem GitHub’a 1 commit atar."));
    const klasor = document.createElement("input"); klasor.type = "text"; klasor.className = "pnl-cv-girdi"; klasor.value = ghKlasor(); klasor.placeholder = "Repo klasörü (ör. assets/cv)"; klasor.setAttribute("aria-label", "GitHub klasörü"); klasor.spellcheck = false;
    const dosya = document.createElement("input"); dosya.type = "file"; dosya.accept = "application/pdf,.pdf"; dosya.className = "pnl-cv-dosya"; dosya.setAttribute("aria-label", "GitHub için PDF seç");
    const durum = e("p", "pnl-cv-adres", "Kontrol ediliyor…");
    const eylem = e("div", "pnl-cv-eylem"), ekle = e("button", "pnl-btn pnl-btn-birincil", "⬆ GitHub’a ekle…"); ekle.type = "button";
    const sil = e("button", "pnl-btn pnl-btn-tehlike", "Kopyayı sil…"); sil.type = "button"; sil.hidden = true;
    const yolu = () => `${klasor.value.trim().replace(/^\/+/, "")}/${CV_AD}`;
    let mevcutSha = null;
    const kontrol = async () => {
      if (!klasorGecerli(klasor.value.trim())) { durum.textContent = "Geçerli bir klasör yolu yaz (harf, rakam, . _ - /)."; sil.hidden = true; return; }
      try { const f = await ghGetContents(yolu()); mevcutSha = f?.sha || null; durum.textContent = f ? `Bu klasörde kopya var: ${yolu()} (${boyut(f.size || 0)})` : `Bu klasörde kopya yok → eklenecek yol: ${yolu()}`; sil.hidden = !f; }
      catch (h) { durum.textContent = `GitHub okunamadı: ${trHata(h)}`; sil.hidden = true; }
    };
    klasor.addEventListener("change", kontrol);
    ekle.addEventListener("click", async () => {
      const kl = klasor.value.trim().replace(/^\/+/, ""); const f = dosya.files[0];
      if (!klasorGecerli(kl)) return rapor("Klasör yolu geçersiz.", "error");
      if (!f) return rapor("Önce bir PDF seç.", "error");
      try { await pdfDogrula(f); } catch (h) { return hataGoster(h, "Dosya reddedildi"); }
      if (!(await onayIste({ baslik: "CV GitHub deposuna eklensin mi?", ozet: [`+ Dosya: ${kl}/${CV_AD} (${boyut(f.size)})`, mevcutSha ? "~ Aynı yoldaki kopyanın üzerine yazılır" : "+ Yeni dosya", "~ GitHub’a 1 commit atılır; site birkaç dakika içinde yeniden derlenir", "+ Sitede görünen CV değişmez"], onayMetin: "Evet, ekle" }))) return;
      try { rapor("GitHub’a yükleniyor…"); await ghPutFile(`${kl}/${CV_AD}`, await blobB64(f), "CV kopyası eklendi/güncellendi", mevcutSha); try { localStorage.setItem(GH_KLASOR_ANAHTAR, kl); } catch { /* yok say */ } rapor(`✔ GitHub’a eklendi: ${kl}/${CV_AD}`); dosya.value = ""; await kontrol(); } catch (h) { hataGoster(h, "GitHub’a eklenemedi"); }
    });
    sil.addEventListener("click", async () => {
      if (!mevcutSha || !(await onayIste({ baslik: "GitHub’daki CV kopyası silinsin mi?", tehlikeli: true, ozet: [`− Silinir: ${yolu()}`, "~ GitHub’a 1 commit atılır", "+ Sitede görünen CV etkilenmez"], onayMetin: "Evet, sil" }))) return;
      try { await ghDeleteFile(yolu(), mevcutSha, "CV kopyası silindi"); rapor("✔ GitHub kopyası silindi."); mevcutSha = null; await kontrol(); } catch (h) { hataGoster(h, "Silinemedi"); }
    });
    eylem.append(ekle, sil);
    k.append(e("label", "pnl-cv-alan", "Repo klasörü"), klasor, e("label", "pnl-cv-alan", "PDF dosyası"), dosya, durum, eylem);
    kontrol();
    return k;
  }
  function eskiKart(d) {
    const k = e("div", "pnl-cv-kart pnl-birincil"), ust = e("div", "pnl-cv-ust");
    ust.append(e("strong", null, "🐙 Mevcut (eski sistem) CV — SİTEDE GÖRÜNEN"));
    k.append(ust, e("p", "pnl-cv-adres", d.eski), e("p", "gy-yardim-metni", "Bu CV, henüz yeni sisteme alınmadığı için eski ayardan (_config.yml › cv_url) okunuyor ve sitede/“/cv/” sayfasında görünüyor. Aşağıdaki düğme onu kesintisiz olarak R2/dış bağlantı sistemine alır."));
    const eylem = e("div", "pnl-cv-eylem"), a = e("a", "btn-secondary csp-w-auto", "Aç ↗"); a.href = d.eski; a.target = "_blank"; a.rel = "noopener noreferrer";
    const t = e("button", "btn-primary csp-w-auto", "Yeni sisteme al…"); t.type = "button"; t.addEventListener("click", () => yeniSistemeAl(d));
    eylem.append(a, t);
    if (d.eski.startsWith("/")) { const s = e("button", "btn-danger csp-w-auto", "Eski GitHub dosyasını sil…"); s.type = "button"; s.addEventListener("click", () => eskiGithubSil(d)); eylem.append(s); }
    k.append(eylem); return k;
  }
  function ayarKarti(d) {
    if (!ayarKok) return;
    const a = d.ayar, kutu = (etiket, ipucu, deger) => { const c = document.createElement("input"); c.type = "checkbox"; c.className = "ui-surgu"; c.checked = deger; const l = e("label", "pnl-cv-surgu"); l.append(c, e("span", null, `${etiket} — ${ipucu}`)); return { c, l }; };
    const buton = kutu("Anasayfada “CV Görüntüle” düğmesi görünsün", "kapalıysa düğme gizlenir (/cv/ adresi yine çalışır)", a.buton_gorunur !== false);
    const acilis = document.createElement("select"); for (const [v, t] of [["sekme", "Yeni sekmede açılsın (PDF görüntülenir)"], ["indir", "Doğrudan indirilsin"]]) { const o = document.createElement("option"); o.value = v; o.textContent = t; acilis.append(o); } acilis.value = a.acilis || "sekme";
    const baslik = document.createElement("input"); baslik.type = "text"; baslik.maxLength = 120; baslik.value = a.sayfa_baslik || ""; baslik.placeholder = "/cv/ sayfa başlığı (boş = CV)";
    const aciklama = document.createElement("textarea"); aciklama.rows = 2; aciklama.maxLength = 400; aciklama.value = a.sayfa_aciklama || ""; aciklama.placeholder = "/cv/ sayfa açıklaması (isteğe bağlı)";
    const kaydet = e("button", "btn-primary csp-w-auto", "Ayarları Kaydet…"); kaydet.type = "button";
    kaydet.addEventListener("click", async () => {
      const yama = { buton_gorunur: buton.c.checked, acilis: acilis.value, sayfa_baslik: baslik.value.trim(), sayfa_aciklama: aciklama.value.trim() };
      const ozet = Object.entries(yama).filter(([k, v]) => String(a[k] ?? (k === "buton_gorunur" ? true : "")) !== String(v)).map(([k, v]) => `~ ${({ buton_gorunur: "CV düğmesi görünür", acilis: "Açılış biçimi", sayfa_baslik: "Sayfa başlığı", sayfa_aciklama: "Sayfa açıklaması" })[k]}: ${v === "" ? "(boş)" : v}`);
      if (!ozet.length) return rapor("Değişiklik yok.");
      if (!(await onayIste({ baslik: "CV ayarları kaydedilsin mi?", ozet, onayMetin: "Evet, kaydet" }))) return;
      try { await ayarYaz(yama); rapor("✔ CV ayarları kaydedildi ve doğrulandı."); await yenile(); } catch (h) { hataGoster(h, "Kaydedilemedi"); }
    });
    ayarKok.replaceChildren(e("h3", null, "CV görünüm ayarları"), buton.l, e("label", "pnl-cv-alan", "Açılış"), acilis, e("label", "pnl-cv-alan", "Sayfa başlığı"), baslik, e("label", "pnl-cv-alan", "Sayfa açıklaması"), aciklama, kaydet);
  }

  async function yukle() {
    kok.replaceChildren(e("p", "muted", "CV kaynakları okunuyor…"));
    try {
      const d = await durumOku();
      const kartlar = [];
      if (!d.yeniSistem && d.eski) kartlar.push(eskiKart(d));
      kartlar.push(kart(d, "r2"), kart(d, "dis"), await githubKart());
      kok.replaceChildren(...kartlar); ayarKarti(d);
      const goren = d.yeniSistem ? ({ r2: "Cloudflare R2 dosyası", dis: "Dış bağlantı", yok: null })[d.ayar.kaynak] : (d.eski ? "Eski sistem CV'si" : null);
      if (ozetEl) ozetEl.replaceChildren(e("p", null, goren ? `Sitede görünen CV: ${goren}` : "Sitede görünen CV yok: anasayfada düğme görünmez, /cv/ “henüz eklenmedi” der."));
    } catch (h) { kok.replaceChildren(e("p", "muted", `Okunamadı: ${trHata(h)}`)); }
  }
  return { yukle };
}
