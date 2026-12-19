/*
 * assets/js/core/gezinme-kilidi.js — Panel sekmesinden AYRILMA KALKANI.
 * Bir modül (ör. Dönüştürücü) açık/kaydedilmemiş bir belge tuttuğunda, kullanıcı başka sekmeye geçmeden önce
 * `izinVarMi()` çağrılır; modül modal ile sorar. dashboard.js showView() bunu kullanır.
 * Aynı modül örneği (aynı URL) hem dashboard.js'te hem modüllerde olduğu için ortak durum güvenlidir.
 */
import { aracKorunuyor, herhangiKorunan, bitmisIsleriTemizle, calisanSayisi } from "./arka-plan-is.js";

const kancalar = new Map(); // viewId -> async (hedefViewId) => boolean

export function ayrilmaKancasiKaydet(viewId, fn) {
  kancalar.set(viewId, fn);
  return () => { if (kancalar.get(viewId) === fn) kancalar.delete(viewId); };
}

/** true → geçişe izin; false → kullanıcı vazgeçti (geçiş iptal). Kanca hata verirse geçişi ENGELLEMEZ. */
export async function ayrilmayaIzinVarMi(nereden, nereye) {
  const f = kancalar.get(nereden);
  if (!f) return true;
  try { return (await f(nereye)) !== false; } catch (h) { console.warn("gezinme-kilidi:", h); return true; }
}

/* ------------------------------------------------------------------------------------------------
 * SEKME SIFIRLAMA KAYDI — bir araç sekmesinden (veya Çalışma Alanı alt sekmesinden) ayrılınca o aracın
 * seçili dosya/öğe durumunu (state), dosya girdilerini ve nesne URL'lerini otomatik temizler.
 * Neden: araçlar modül kapsamında durum tutar; sekme değişince eski seçim (dosya listesi, sayfa seçimi,
 * düzenleyici) kalıyor ve başka araçla birlikte bozulmaya yol açıyordu.
 *   sekmeSifirlamaKaydet("tool-pdfbol", () => { ... })   ← araç modülü, kendi temizliğini kaydeder
 *   sekmeSifirla("tool-pdfbol")                          ← dashboard.js, sekmeden çıkarken çağırır
 * Kayıtlı kanca yoksa da (veya hata verirse) genel yedek çalışır: sekmedeki tüm <input type="file">
 * değerleri boşaltılır ve "dash:sekme-sifirla" olayı yayınlanır.
 * ---------------------------------------------------------------------------------------------- */
const sifirlamaKancalari = new Map(); // viewId -> () => void

export function sekmeSifirlamaKaydet(viewId, fn) {
  sifirlamaKancalari.set(viewId, fn);
  return () => { if (sifirlamaKancalari.get(viewId) === fn) sifirlamaKancalari.delete(viewId); };
}

export function sekmeSifirla(viewId, kok = null) {
  // ARKA PLAN KORUMASI: o araçta çalışan ya da bitmiş-ama-indirilmemiş bir iş varsa sekme değişimi HİÇBİR ŞEYİ silmez/durdurmaz
  // (iş sürer, sonuç bellekte kalır; kullanıcı döndüğünde kaldığı yerden devam eder). Temizlik: araçtaki "Belleği güvenle sıfırla" ya da Ana Ekran'daki toplu sıfırlama.
  if (aracKorunuyor(viewId)) { window.dispatchEvent(new CustomEvent("dash:sekme-sifirla", { detail: { viewId, korundu: true } })); return; }
  try { sifirlamaKancalari.get(viewId)?.(); } catch (h) { console.warn("sekme-sifirla:", viewId, h); }
  try {
    const alan = kok || document.getElementById(`view-${viewId}`);
    alan?.querySelectorAll('input[type="file"]').forEach((i) => { try { i.value = ""; } catch { /* yok say */ } });
    // Genel yedek: kayıtlı kanca olsun olmasın, ortak bellek kayıt defteri (nesne URL'leri, tuvaller, tutulan referanslar) bırakılır.
    // Yalnızca ARAÇ sekmelerinden ayrılırken çalışır (diğer sekmelerde araç belleği zaten yoktur).
    if (/^tool-/.test(String(viewId)) && !herhangiKorunan()) import("../donusturucu/bellek.js").then((m) => m.sifirla()).catch(() => {});
    window.dispatchEvent(new CustomEvent("dash:sekme-sifirla", { detail: { viewId } }));
  } catch { /* yok say */ }
}

/**
 * TAM SIFIRLAMA ("Belleği güvenle sıfırla"): her aracın sıfırlama kancasını çalıştırır, tüm dosya girdilerini boşaltır, ortak bellek kayıt defterini
 * (nesne URL'leri, tuvaller, tutulan referanslar) bırakır, bitmiş iş bildirimlerini siler ve geçici oturum verilerini atar. Çalışan işleri DURDURMAZ
 * (onları iptal etmek tarayıcıyı yenilemeyi gerektirir: tamSayfaSifirla). Yerel kayıtlı geçmiş (IndexedDB) ve ayarlar silinmez.
 */
export async function tumunuSifirla() {
  for (const [id, fn] of sifirlamaKancalari) { try { fn(); } catch (h) { console.warn("tum-sifirla:", id, h); } }
  document.querySelectorAll('input[type="file"]').forEach((i) => { try { i.value = ""; } catch { /* yok say */ } });
  try { (await import("../donusturucu/bellek.js")).sifirla(); } catch { /* yok say */ }
  try { sessionStorage.removeItem("gy_onbilgi"); } catch { /* yok say */ }
  bitmisIsleriTemizle();
  window.dispatchEvent(new CustomEvent("dash:tum-sifirlandi"));
}

/**
 * Sayfayı SIFIRDAN kurar: sanki hiç dosya eklenmemiş, hiçbir işlem yapılmamış gibi (ekrandaki eski sonuçlar, mesajlar, seçimler, bellekteki her şey gider).
 * Aynı sekmeyle yeniden yüklenir; oturum ve ayarlar korunur. Çalışan iş varsa (kaydedilmemiş sonuç dâhil) önce onay istenmelidir (çağıran: calisanSayisi()).
 */
export async function tamSayfaSifirla() {
  await tumunuSifirla();
  try { sessionStorage.setItem("aea:bellek-sifirlandi", String(Date.now())); } catch { /* yok say */ }
  const hash = location.hash || "";
  location.replace(location.pathname + location.search + hash);
  setTimeout(() => location.reload(), 60);
}
export { calisanSayisi };
