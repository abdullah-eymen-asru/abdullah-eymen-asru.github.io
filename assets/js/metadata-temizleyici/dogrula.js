/*
 * assets/js/metadata-temizleyici/dogrula.js — TEMİZLE → BAĞIMSIZ YENİDEN TARA → KARŞILAŞTIR → BÜTÜNLÜK KONTROLÜ → DÜRÜST YÜZDE.
 * Yüzde formülü (şeffaf):  temizlik % = Silindi ÷ (Bulunan + Doğrulanamayan katman)  × 100
 *   • Bulunan = temizlemeden ÖNCE taramada görülen üst veri alanları (bilerek korunan renk profili hariç).
 *   • Silindi = temizlenmiş dosyanın BAĞIMSIZ yeniden taramasında artık görülmeyenler.
 *   • Doğrulanamayan = taranamayan katmanlar (şifreli, desteklenmeyen iç biçim, boyut sınırı…). ASLA "silindi" sayılmaz, paydaya eklenir.
 *   • Bulunan + Doğrulanamayan = 0 ise yüzde yoktur ("taranan katmanlarda üst veri bulunamadı"). %100 görünse bile GARANTİ DEĞİLDİR: yalnızca taranan katmanlar için geçerlidir.
 */
import { metadataTemizle } from "./motor.js";
import { metadataTara } from "./tarama.js";
import { zipMerkeziDizin } from "./motor.js";

export const DURUM = { SILINDI: "Silindi", KALDI: "Kaldı", BULUNAMADI: "Bulunamadı", DOGRULANAMADI: "Doğrulanamadı" };

function karsilastir(once, sonra) {
  const satirlar = [];
  const sonraMap = new Map();
  for (const a of sonra.alanlar) { const k = `${a.katman}|${a.ad}`; (sonraMap.get(k) || sonraMap.set(k, []).get(k)).push(a); }
  for (const a of once.alanlar) {
    const k = `${a.katman}|${a.ad}`; const liste = sonraMap.get(k) || [];
    const i = liste.findIndex((x) => x.deger === a.deger);
    const korunan = /KORUNUR/.test(a.deger);
    if (i >= 0) { const [x] = liste.splice(i, 1); satirlar.push({ katman: a.katman, ad: a.ad, eski: a.deger, yeni: x.deger, durum: DURUM.KALDI, korunan, neden: korunan ? "Bilerek korundu (renk doğruluğu)" : a.temizlenebilir === false ? "İçerik katmanı: bu araç değiştirmez" : "Temizleme sonrası taramada hâlâ görülüyor" }); }
    else if (liste.length) { const x = liste.shift(); satirlar.push({ katman: a.katman, ad: a.ad, eski: a.deger, yeni: x.deger, durum: DURUM.KALDI, korunan: false, neden: "Değeri değişti ama alan duruyor" }); }
    else satirlar.push({ katman: a.katman, ad: a.ad, eski: a.deger, yeni: "", durum: DURUM.SILINDI, korunan: false, neden: "Yeniden taramada bulunamadı" });
  }
  const sayli = new Set(once.alanlar.map((a) => a.katman));
  const katmanDurum = new Map();
  for (const k of [...once.kapsam, ...sonra.kapsam]) { const eski = katmanDurum.get(k.katman); if (!eski || k.durum === "taranamadi") katmanDurum.set(k.katman, k); }
  for (const k of katmanDurum.values()) {
    if (k.durum === "taranamadi") satirlar.push({ katman: k.katman, ad: "(katman taranamadı)", eski: "", yeni: "", durum: DURUM.DOGRULANAMADI, korunan: false, neden: k.neden });
    else if (!sayli.has(k.katman)) satirlar.push({ katman: k.katman, ad: "(alan yok)", eski: "", yeni: "", durum: DURUM.BULUNAMADI, korunan: false, neden: "Bu katman tarandı, üst veri çıkmadı" });
  }
  const gomulu = [];
  const sonG = new Map((sonra.gomulu || []).map((g) => [g.ad, g]));
  for (const g of once.gomulu || []) {
    const s = sonG.get(g.ad) || { alanlar: [], kapsam: g.kapsam, gomulu: [] };
    gomulu.push({ ad: g.ad, tur: g.tur, ...karsilastir({ alanlar: g.alanlar, kapsam: g.kapsam, gomulu: g.gomulu }, { alanlar: s.alanlar, kapsam: s.kapsam, gomulu: s.gomulu }) });
  }
  return { satirlar, gomulu };
}

function etiketle(k, ad) { for (const r of k.satirlar) if (r.durum === DURUM.SILINDI) r.etiket = ad; for (const g of k.gomulu) etiketle(g, ad); }
export const durumAdi = (r) => r.etiket || r.durum;

function say(k) {
  const s = { bulunan: 0, silinen: 0, kalan: 0, korunan: 0, bulunamadi: 0, dogrulanamayan: 0 };
  for (const r of k.satirlar) {
    if (r.durum === DURUM.SILINDI) { s.bulunan++; s.silinen++; }
    else if (r.durum === DURUM.KALDI) { if (r.korunan) s.korunan++; else { s.bulunan++; s.kalan++; } }
    else if (r.durum === DURUM.BULUNAMADI) s.bulunamadi++;
    else s.dogrulanamayan++;
  }
  for (const g of k.gomulu) { const a = say(g); for (const x of Object.keys(s)) s[x] += a[x]; }
  return s;
}
export function yuzdeHesapla(s) {
  const payda = s.bulunan + s.dogrulanamayan;
  return payda === 0 ? null : Math.round((s.silinen / payda) * 1000) / 10;
}

/* ------------------------------------------------------------------ bütünlük */
async function gorselOzet(blob) {
  if (typeof createImageBitmap !== "function") return null;
  const bm = await createImageBitmap(blob);
  const en = Math.min(bm.width, 64), boy = Math.min(bm.height, 64);
  const c = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(en, boy) : Object.assign(document.createElement("canvas"), { width: en, height: boy });
  const x = c.getContext("2d"); x.drawImage(bm, 0, 0, en, boy);
  const d = x.getImageData(0, 0, en, boy).data; let h = 2166136261;
  for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619) >>> 0;
  const r = { w: bm.width, h: bm.height, h32: h }; bm.close?.(); return r;
}
export async function butunlukKontrol(orijinal, temiz, ad, tur, PDFLib) {
  const kontroller = [];
  const ekle = (ad2, tamam, detay) => kontroller.push({ ad: ad2, durum: tamam === null ? DURUM.DOGRULANAMADI : tamam ? "Başarılı" : "Başarısız", detay });
  try {
    if (["jpeg", "png", "webp", "gif"].includes(tur)) {
      let a = null, b = null; try { a = await gorselOzet(orijinal); b = await gorselOzet(temiz); } catch { /* aşağıda */ }
      if (!a || !b) ekle("Görsel açılabiliyor mu", null, "Tarayıcı görseli çözemedi/denemedi; piksel karşılaştırması yapılamadı.");
      else { ekle("Görsel açılabiliyor mu", true, `${b.w}×${b.h}`); ekle("Görünen içerik değişmedi mi (64×64 örnek özet)", a.w === b.w && a.h === b.h && a.h32 === b.h32, a.h32 === b.h32 ? "Boyut ve örneklenmiş piksel özeti aynı" : "Boyut veya piksel özeti farklı (EXIF yönü etkilenmiş olabilir)"); }
    } else if (tur === "tiff") {
      const u = new Uint8Array(await temiz.slice(0, 8).arrayBuffer()); ekle("TIFF başlığı geçerli", (u[0] === 0x49 || u[0] === 0x4d) && temiz.size === orijinal.size, "Boyut aynı, IFD zinciri yeniden tarandı");
    } else if (tur === "heic") ekle("Dosya yapısı (boyut) korundu", temiz.size === orijinal.size, "Yalnızca EXIF/XMP öğe baytları sıfırlandı");
    else if (tur === "pdf" && PDFLib?.PDFDocument) {
      const a = await PDFLib.PDFDocument.load(await orijinal.arrayBuffer(), { updateMetadata: false }); const b = await PDFLib.PDFDocument.load(await temiz.arrayBuffer(), { updateMetadata: false });
      ekle("PDF açılabiliyor mu", true, `${b.getPageCount()} sayfa`); ekle("Sayfa sayısı aynı mı", a.getPageCount() === b.getPageCount(), `${a.getPageCount()} → ${b.getPageCount()}`);
    } else if (["ooxml", "odf", "zip"].includes(tur)) {
      const { girdiler } = await zipMerkeziDizin(temiz); let kotu = 0;
      for (const g of girdiler) { const b = new Uint8Array(await temiz.slice(g.ofs, g.ofs + 4).arrayBuffer()); if (b[0] !== 0x50 || b[1] !== 0x4b || b[2] !== 3 || b[3] !== 4) kotu++; }
      ekle("ZIP yapısı geçerli (tüm yerel başlıklar)", kotu === 0, `${girdiler.length} girdi`);
      const eski = (await zipMerkeziDizin(orijinal)).girdiler.length - girdiler.length; ekle("Girdi sayısı", true, eski ? `${eski} girdi (küçük resim) bilerek kaldırıldı` : "aynı");
      if (tur === "ooxml") ekle("[Content_Types].xml var", girdiler.some((g) => g.ad === "[Content_Types].xml"), "Office açılış şartı");
      if (tur === "odf") ekle("mimetype ilk girdi", girdiler.length > 0 && girdiler.slice().sort((x, y) => x.ofs - y.ofs)[0].ad === "mimetype", "ODF açılış şartı");
    } else if (tur === "mp3") ekle("Ses verisi korundu", temiz.size > 0 && temiz.size <= orijinal.size, `${orijinal.size} → ${temiz.size} bayt`);
    else if (tur === "flac") { const u = new Uint8Array(await temiz.slice(0, 4).arrayBuffer()); ekle("fLaC imzası", String.fromCharCode(...u) === "fLaC", "STREAMINFO korundu"); }
    else if (tur === "iso") ekle("MP4/MOV kutu yapısı (boyut) korundu", temiz.size === orijinal.size, "Kutular yerinde 'free'ye çevrilir");
    else ekle("Bütünlük", null, "Bu biçim için bütünlük denetimi yok");
  } catch (h) { ekle("Bütünlük kontrolü", false, String(h?.message || h).slice(0, 140)); }
  void ad;
  return kontroller;
}

/* ------------------------------------------------------------------ ana boru hattı */
export async function temizleVeDogrula(file, { PDFLib = null, mod = "standart", ekdosya = false, dpi = 150, ilerle } = {}) {
  const t0 = performance.now();
  const once = await metadataTara(file, file.name, { PDFLib });
  if (once.desteklenmiyor) {
    return { ad: file.name, boyut: file.size, tur: once.tur, desteklenmiyor: true, mesaj: "Bu biçim desteklenmiyor: dosya TEMİZLENMEDİ ve başarı iddia edilmiyor.", satirlar: [], gomulu: [], sayilar: say({ satirlar: [], gomulu: [] }), yuzde: null, islemler: [], kontroller: [] };
  }
  let sonuc;
  if (mod === "sunucu" || mod === "rasterize") {
    const d = await import("./derin.js");
    if (mod === "rasterize" && once.tur !== "pdf") throw new Error("Rasterize modu yalnızca PDF içindir.");
    const r = mod === "sunucu" ? await d.sunucuDerin(file, { ekdosya, ilerle }) : await d.rasterizePdf(file, { dpi, ilerle });
    const nokta = file.name.lastIndexOf(".");
    sonuc = { blob: r.blob, ad: nokta > 0 ? `${file.name.slice(0, nokta)}.temiz${file.name.slice(nokta)}` : `${file.name}.temiz`, tur: once.tur, yontem: mod, ozet: r.ozet, gomulu: [] };
  } else sonuc = await metadataTemizle(file, { PDFLib });
  const sonra = await metadataTara(sonuc.blob, sonuc.ad, { PDFLib });
  const k = karsilastir(once, sonra);
  if (mod !== "standart") etiketle(k, mod === "sunucu" ? "Silindi (Derin Temizlik)" : "Silindi (Rasterize)");
  const sayilar = say(k);
  const kontroller = await butunlukKontrol(file, sonuc.blob, file.name, sonuc.tur, PDFLib);
  const riskler = [];
  if (sayilar.kalan) riskler.push(`${sayilar.kalan} alan temizleme sonrası hâlâ görülüyor (çoğu belge içeriği/yorum/izleme gibi bu aracın değiştirmediği katmanlardır).`);
  if (sayilar.dogrulanamayan) riskler.push(`${sayilar.dogrulanamayan} katman taranamadı: orada üst veri olup olmadığı BİLİNMİYOR.`);
  riskler.push("Görselin/videonun/belgenin görünen içeriği (yüz, plaka, tabelalar, belge metni, QR) taranmaz ve değiştirilmez.");
  riskler.push("Yüzde yalnızca taranan alan ve katmanlar için geçerlidir; %100 gizlilik garantisi değildir.");
  if (mod === "rasterize") riskler.unshift("Rasterize modu: PDF yazıları artık seçilemez/aranamaz; dosya boyutu artmış olabilir.");
  if (mod === "sunucu") riskler.unshift("Sunucu modu: dosya işlem süresince sunucuya iletildi (sunucudan hemen silinir).");
  if (kontroller.some((c) => c.durum === "Başarısız")) riskler.unshift("Bütünlük kontrolünde BAŞARISIZ madde var: çıktıyı kullanmadan önce dosyayı açıp kontrol et.");
  return {
    ad: file.name, mod, cikanAd: sonuc.ad, blob: sonuc.blob, boyut: file.size, cikanBoyut: sonuc.blob.size, tur: sonuc.tur, yontem: sonuc.yontem,
    satirlar: k.satirlar, gomulu: k.gomulu, sayilar, yuzde: yuzdeHesapla(sayilar), islemler: sonuc.ozet, icIslemler: sonuc.gomulu || [], kontroller, riskler,
    once: { alan: once.alanlar.length }, sonra: { alan: sonra.alanlar.length }, sureMs: Math.round(performance.now() - t0),
  };
}

export function topluOrtalama(raporlar) {
  const gecerli = raporlar.filter((r) => r && r.yuzde !== null && r.yuzde !== undefined && !r.desteklenmiyor);
  const toplam = { bulunan: 0, silinen: 0, kalan: 0, dogrulanamayan: 0, bulunamadi: 0, korunan: 0 };
  for (const r of raporlar) if (r?.sayilar) for (const k of Object.keys(toplam)) toplam[k] += r.sayilar[k] || 0;
  return { ortalama: gecerli.length ? Math.round((gecerli.reduce((a, r) => a + r.yuzde, 0) / gecerli.length) * 10) / 10 : null, dosya: raporlar.length, yuzdeliDosya: gecerli.length, desteklenmeyen: raporlar.filter((r) => r?.desteklenmiyor).length, toplam };
}
