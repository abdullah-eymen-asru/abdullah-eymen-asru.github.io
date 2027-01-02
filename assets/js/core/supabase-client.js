/*
 * assets/js/core/supabase-client.js
 *
 * Tüm auth/panel/admin sayfalarının import ettiği TEK Supabase istemcisi.
 * SUPABASE_URL ve SUPABASE_ANON_KEY tamamen PUBLIC değerlerdir — bunları
 * gizlemene gerek yok, Supabase'in tasarımı zaten bu ikisinin tarayıcıda
 * açıkta olmasına göre kuruludur. Gerçek güvenlik veritabanındaki RLS
 * politikalarından gelir (bkz. 0001_schema_rbac_rls.sql). service_role
 * anahtarını ise HİÇBİR ZAMAN buraya yazma.
 */

// ---- BURAYI DOLDUR (Supabase Dashboard > Project Settings > API) ----
export const SUPABASE_URL = "https://eahvcirspmvntffzphye.supabase.co";
// Anahtar TEK yerden değiştirilir: _config.yml › supabase_anon_key (sayfaya <meta name="aea-sb-key"> ile gelir).
// Yeni "publishable" (sb_publishable_…) ve eski "anon" (eyJ…) anahtarın ikisi de çalışır.
const metaAnahtar = typeof document !== "undefined" ? document.querySelector('meta[name="aea-sb-key"]')?.content : "";
export const SUPABASE_ANON_KEY = metaAnahtar || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhaHZjaXJzcG12bnRmZnpwaHllIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxOTgxODMsImV4cCI6MjEwMTc3NDE4M30._f-GKSsffxFo66w3g0NJfmOWEhlsjU4Y6mlcTlcPJ2E";
/** Oturumsuz isteklerde: yalnız eski (JWT) anahtar Authorization başlığına da yazılır. */
export const sbYetki = (k = SUPABASE_ANON_KEY) => (String(k).startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {});
// -----------------------------------------------------------------------

// DEMO / VİTRİN MODU: isDemoMode iken aşağıdaki `supabase` export'u GERÇEK istemci DEĞİL, sahte (mock) istemcidir
// (assets/js/demo/demo-supabase.js): hiçbir Supabase/Worker/R2 isteği atılmaz, sahte veriyle çalışır. Ağ kalkanı
// (demo-ag-kalkani.js) fetch/XHR'i de ayrıca engeller. Demo değilse bu import'lar hiçbir şeyi değiştirmez.
import { isDemoMode, configiBaslat, demoUyeMi, gercekAgFetch } from "../demo/demo-durum.js";
import { demoSupabase, demoUyeSupabaseKur } from "../demo/demo-supabase.js";
import { workerKapisiKur } from "./worker-kapi.js";
import { oturumKoruyucuKur } from "./oturum-koruyucu.js";
import { hareketsizlikKoruyucuKur } from "./hareketsizlik-koruyucu.js";
import { captchaKur, captchaSayfaHazirla } from "../auth/turnstile.js";
// KESİNTİ DAYANIKLILIĞI (bkz. kesinti.js): Supabase erişilemezse okuma önbelleği + yazma kuyruğu + anlık (Cloudflare kotasız) sağlık izleme.
import { kesintiFetchOlustur, kesintiKur } from "./kesinti.js";
import { jwtGelecekKorumali } from "./jwt-bekleme.js";

// Supabase JS SDK — artık CDN'den (esm.sh) ESM import DEĞİL, YEREL vendor
// dosyasından (assets/js/vendor/supabase.js, Supabase'in resmi UMD build'i)
// alınıyor. Bu build build sistemi gerektirmez, GitHub Pages / Cloudflare
// Pages gibi saf statik hosting ile hâlâ tam uyumludur.
//
// DEĞİŞİKLİK SEBEBİ (WebView uyumluluğu): önceki `import ... from
// "https://esm.sh/..."` STATİK bir modül import'uydu. Android WebView
// içinde bu istek zaman aşımına uğradığında/engellendiğinde modül HİÇ
// değerlendirilemiyor — bu da bu dosyayı import eden HER script'in
// (panel.js, auth-guard.js, akademik-projeler.md, blog.md, ...) tamamen
// çalışmadan iptal olmasına ve #loading ekranının sonsuza dek "Yükleniyor…"
// durumunda kalmasına yol açıyordu. UMD bundle harici bir import zincirine
// bağımlı olmadığı (tek dosya, self-contained) için bu riski ortadan
// kaldırıyor.
//
// Vendor dosyası _layouts/default.html <head>'inde
//   <script defer src="{{ '/assets/js/vendor/supabase.js' | relative_url }}"></script>
// ile, document sırasına göre TÜM type="module" scriptlerinden önce
// yükleniyor (defer'lı klasik scriptler ile modül scriptleri, spec gereği
// belge sırasına göre ve DOMContentLoaded'dan önce çalışır) — yani
// aşağıdaki window.supabase, bu satır çalıştığında HER ZAMAN hazırdır.
if (!isDemoMode && (!window.supabase || typeof window.supabase.createClient !== "function")) {
  throw new Error(
    "Supabase JS bulunamadı: assets/js/vendor/supabase.js eksik ya da " +
      "_layouts/default.html'deki <script defer> etiketinden sonra " +
      "çalıştırılmış olabilir."
  );
}
// Demo ÜYESİ (gerçek 'demo' rollü hesap) da gerçek bir istemci gerektirir (hesap ayarları için): bkz. demoUyeSupabaseKur.
const demoUyesi = isDemoMode && demoUyeMi();
const createClient = !isDemoMode || demoUyesi ? window.supabase?.createClient : null;

/*
 * "OTURUMUMU HATIRLA" (bkz. hesap/giris.md + assets/js/auth/auth-pages.js)
 * ---------------------------------------------------------------------
 * Supabase SDK, persistSession:true olduğunda oturumu varsayılan olarak
 * HER ZAMAN localStorage'a yazar — yani tarayıcı kapatılıp açılsa bile
 * kullanıcı oturumu açık kalır. Giriş sayfasına eklenen "Oturumumu
 * hatırla" checkbox'ı işaretini kaldırırsa bunun yerine sessionStorage
 * kullanılmasını (sekme/tarayıcı kapanınca oturumun sona ermesini)
 * istiyoruz. SDK'nın kendisi böyle bir "sadece bu oturumluk" seçeneği
 * sunmadığından, kendi "dinamik" storage adaptörümüzü veriyoruz: her
 * getItem/setItem/removeItem çağrısında O ANKİ tercihe (localStorage'da
 * saklanan aea_oturumu_hatirla bayrağı) bakıp doğru depoya yönlendiriyor.
 * Tercih localStorage'da saklanıyor (bilerek — bu bayrağın kendisi kalıcı
 * olmalı ki bir sonraki ziyarette de hatırlanabilsin), ama asıl oturum
 * TOKEN'ı tercihe göre localStorage YA DA sessionStorage'a gidiyor.
 */
const OTURUM_HATIRLA_ANAHTARI = "aea_oturumu_hatirla"; // "0" ise sessionStorage kullanılır.

// WEBVIEW UYUMLULUĞU: Android WebView'lerde DOM Storage (localStorage/
// sessionStorage) uygulama tarafından setDomStorageEnabled(true) ile
// AÇIKÇA etkinleştirilmediği sürece VARSAYILAN OLARAK KAPALIDIR. Kapalıyken
// localStorage/sessionStorage'a erişim SecurityError fırlatır. Bu dosya
// modül seviyesinde (top-level) createClient() çağrısı sırasında SDK
// storage.getItem()'ı hemen çağırdığı için, bu hata try/catch'siz
// yakalanmazsa TÜM modül değerlendirmesi başarısız olur — yani bu dosyayı
// import eden HER script (panel.js, auth-guard.js, vs.) hiç çalışmaz ve
// #loading ekranı sonsuza dek takılı kalır (esm.sh CDN import hatasıyla
// AYNI sonuç sınıfı, farklı bir kök neden). Bu yüzden depo erişimi burada
// try/catch ile sarmalanıp, storage kullanılamıyorsa sessizce "oturum
// hatırlanamıyor" moduna (bellekte kalan oturum) düşülüyor.
function aktifOturumDeposu() {
  try {
    return localStorage.getItem(OTURUM_HATIRLA_ANAHTARI) === "0" ? sessionStorage : localStorage;
  } catch {
    return null;
  }
}

const dinamikOturumDeposu = {
  getItem: (anahtar) => {
    try {
      return aktifOturumDeposu()?.getItem(anahtar) ?? null;
    } catch {
      return null;
    }
  },
  setItem: (anahtar, deger) => {
    try {
      aktifOturumDeposu()?.setItem(anahtar, deger);
    } catch {
      // Depo kullanılamıyor (WebView'de DOM Storage kapalı, gizli sekme,
      // kota dolu vb.) — oturum bu ziyaret boyunca bellekte kalır ama
      // sayfalar arası/kalıcı olarak saklanamaz. Kritik değil, sessizce geç.
    }
  },
  removeItem: (anahtar) => {
    try {
      aktifOturumDeposu()?.removeItem(anahtar);
    } catch {
      // yukarıdaki ile aynı sebep — sessizce geç.
    }
  },
};

// global.fetch: yalnızca /rest/v1/ isteklerini önbellek/kuyruk için sarar; auth/storage/functions aynen geçer. Demo'da kullanılmaz.
const kesintiFetchTaban = !isDemoMode ? kesintiFetchOlustur(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
// PGRST303 "JWT issued at future" yeniden denemesi TEK yerde: core/jwt-bekleme.js.
const kesintiFetch = kesintiFetchTaban ? jwtGelecekKorumali(kesintiFetchTaban) : null;
const gercekIstemciSecenekleri = {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true, // OAuth / e-posta linki dönüşünde token'ı otomatik yakalar
    storage: dinamikOturumDeposu,
  },
  ...(kesintiFetch ? { global: { fetch: kesintiFetch } } : {}),
};

export const supabase = !isDemoMode
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, gercekIstemciSecenekleri)
  : demoUyesi && typeof createClient === "function"
    // global.fetch: ağ kalkanından ÖNCE yakalanmış gerçek fetch — yalnızca Supabase'e (Auth/PostgREST) gider.
    ? demoUyeSupabaseKur(createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { ...gercekIstemciSecenekleri, global: { fetch: gercekAgFetch } }))
    : demoSupabase;

// BOT KORUMASI (Cloudflare Turnstile ↔ Supabase Auth Captcha; bkz. auth/turnstile.js): signInWithPassword / signUp /
// resetPasswordForEmail / resend / signInWithOtp çağrılarına `captchaToken` KENDİLİĞİNDEN eklenir; çağıran kodlar değişmez.
// _config.yml'de turnstile_sitekey boşsa hiçbir şey yapmaz. Demo'da (sahte istemci) çalışmaz.
if (!isDemoMode) { try { captchaKur(supabase); captchaSayfaHazirla(); } catch (h) { console.warn("turnstile kurulamadı:", h); } }

// KESİNTİ MODÜLÜ: auth yamaları + sağlık izleme + çubuk arayüzü. oturumKoruyucuKur'dan ÖNCE kurulur (signOut sarmalı sırası: koruyucu → kesinti).
if (!isDemoMode) { try { kesintiKur(supabase); } catch (h) { console.warn("kesinti kurulamadı:", h); } }

// KOTA KORUMASI: panelden kapatılan Worker'lara tarayıcıdan hiç istek gitmesin (bkz. worker-kapi.js). Demo'da kalkan zaten engelliyor.
if (!isDemoMode) workerKapisiKur(SUPABASE_URL, SUPABASE_ANON_KEY);

// OTURUM KORUYUCU (bkz. oturum-koruyucu.js): beklenmedik oturum düşüşlerini (sekme yarışı, depo kaybı) sessizce kurtarır; bilinçli çıkış ve
// sunucu kararları (zorla çıkış, askıya alma) AYNEN geçerlidir. Demo'da çalışmaz.
if (!isDemoMode) { try { oturumKoruyucuKur(supabase, SUPABASE_URL); } catch (h) { console.warn("oturum-koruyucu kurulamadı:", h); } }
// Hareketsizlik zaman aşımı + risk tabanlı çıkış: oturumKoruyucuKur'dan SONRA (signOut sarmalı koruyucunun bilinçli-çıkış işaretini kullanır)
if (!isDemoMode) { try { hareketsizlikKoruyucuKur(supabase, SUPABASE_URL); } catch (h) { console.warn("hareketsizlik-koruyucu kurulamadı:", h); } }

// Demo görünürlük yapılandırması (demo_config_getir RPC'si; demo modunda Supabase'e giden TEK istek). Demo değilse no-op.
if (isDemoMode) configiBaslat(SUPABASE_URL, SUPABASE_ANON_KEY);

/**
 * Giriş sayfasındaki "Oturumumu hatırla" checkbox'ının durumunu kaydeder.
 * ÖNEMLİ: signInWithPassword / signInWithOAuth çağrılmadan HEMEN ÖNCE
 * çağrılmalı — SDK oturumu kurduğu anda storage.setItem() çağırıyor ve
 * dinamikOturumDeposu o anki tercihe bakıyor, sonradan değiştirmenin bir
 * etkisi olmuyor.
 * Diğer depoda önceki bir girişten kalmış olabilecek eski bir oturum
 * token'ı da temizlenir — yoksa örn. kullanıcı bu sefer "hatırlama" dese
 * bile, tarayıcı kapatılıp tekrar açıldığında localStorage'daki ESKİ token
 * oturumu sessizce geri getirebilirdi.
 */
export function oturumHatirlamaTercihiniKaydet(hatirla) {
  try {
    localStorage.setItem(OTURUM_HATIRLA_ANAHTARI, hatirla ? "1" : "0");
    const projeRef = new URL(SUPABASE_URL).hostname.split(".")[0];
    const digerDepo = hatirla ? sessionStorage : localStorage;
    digerDepo.removeItem(`sb-${projeRef}-auth-token`);
  } catch {
    // localStorage/sessionStorage kullanılamıyor (WebView'de DOM Storage
    // kapalı vb.) YA DA SUPABASE_URL ayrıştırılamadı — sessizce geç,
    // kritik değil (oturum bellekte kalmaya devam eder).
  }
}

/** Basit HTML escape — kullanıcıdan/DB'den gelen metni innerHTML'e basmadan önce kullan. */
export function escapeHtml(str) {
  if (str == null) return "";
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * GÜVENLİK: veritabanından gelen bir "link" alanını <a href="..."> içine
 * basmadan önce şema kontrolü. escapeHtml TEK BAŞINA yeterli DEĞİL —
 * "javascript:..." gibi bir URI, tırnak/açı parantezi hiç kullanmadan
 * href özniteliğinin İÇİNDE geçerli kalıp tıklanınca çalışabilir. Bu
 * fonksiyon SADECE http:// ve https:// ile başlayan adreslere izin verir;
 * biri projelerine (ör. akademik proje linki) böyle bir alanı kötü amaçlı
 * doldurursa (ör. ele geçirilmiş bir editör/admin hesabı ile), o link
 * artık HİÇ render edilmez (bkz. onizleme.js / supabase-yazi.js —
 * "proje linki" render'ı burayı kullanır).
 */
export function guvenliDisUrlMi(url) {
  if (!url || typeof url !== "string") return false;
  return /^https?:\/\//i.test(url.trim());
}

/** Küçük bir toast/uyarı yardımcı fonksiyonu — auth.css ile stillenir. */
export function showMessage(el, text, type = "error") {
  if (!el) return;
  el.textContent = text;
  el.className = `auth-message auth-message--${type}`;
  el.hidden = false;
  // Hesap sayfalarında uyarı ekran dışında kalmasın.
  if (el.closest?.(".auth-kart")) requestAnimationFrame(() => el.scrollIntoView({ block: "nearest", behavior: "smooth" }));
}

/**
 * Standart "SPAM klasörünü kontrol et" uyarısı. Mail gönderilen HER ekranda
 * (kayıt, şifremi unuttum, hesap onayla, panelde e-posta değiştirme) aynı
 * metin/mantıkla kullanılır ki kullanıcı her yerde aynı şeyi görsün.
 * showMessage() ile karışmasın diye AYRI bir kutuda (auth-spam-notice)
 * gösterilir — başarı/hata mesajı her değiştiğinde bu uyarının kaybolmaması
 * için showMessage()'dan bağımsız çalışır.
 */
export function showSpamNotice(el) {
  if (!el) return;
  el.textContent =
    "Mail birkaç dakika içinde gelmezse SPAM (Gereksiz/Junk) klasörünü de kontrol et.";
  el.hidden = false;
}

export function hideSpamNotice(el) {
  if (!el) return;
  el.hidden = true;
}

/**
 * Supabase'in verifyOtp() / OTP doğrulama akışlarından dönen İngilizce hata
 * mesajlarını kullanıcı dostu Türkçeye çevirir. hesap/sifre-guncelle.html
 * (kod ile şifre sıfırlama) ve hesap/hesap-onayla.html (kod ile hesap
 * onaylama) tarafından ortak kullanılır.
 */
export function turkceOtpHatasi(message) {
  if (!message) return "Bilinmeyen bir hata oluştu.";
  if (message.includes("expired") || message.includes("invalid") || message.includes("Token")) {
    return "Kod hatalı veya süresi dolmuş. Yeni bir link/kod iste.";
  }
  if (message.includes("Auth session missing")) {
    return "Oturum bulunamadı, tekrar dene.";
  }
  return message;
}

/**
 * Şifre kuralı — Supabase "Minimum password length: 12" ve "Password requirements:
 * Lowercase, uppercase letters, digits and symbols" ayarıyla AYNI olmalı.
 * Sunucu yine de kontrol eder; bu, hatayı sunucuya gitmeden Türkçe göstermek içindir.
 * Sembol: Supabase'in kabul ettiği klavye özel karakterleri (. @ ! # $ % ^ & * ( ) _ + - = [ ] { } ; ' : " | \ < > ? , / ` ~).
 */
export const SIFRE_KURALLARI = [
  { id: "uzunluk", metin: "En az 12 karakter", sinama: (s) => s.length >= 12 },
  { id: "kucuk", metin: "En az bir küçük harf (a-z)", sinama: (s) => /[a-z]/.test(s) },
  { id: "buyuk", metin: "En az bir büyük harf (A-Z)", sinama: (s) => /[A-Z]/.test(s) },
  { id: "rakam", metin: "En az bir rakam (0-9)", sinama: (s) => /[0-9]/.test(s) },
  { id: "sembol", metin: "En az bir özel karakter (. @ ! # $ % & * _ - + = ? vb.)", sinama: (s) => /[!-\/:-@\[-`{-~]/.test(s) },
];

export const SIFRE_KURALI_OZET =
  "Şifre en az 12 karakter olmalı ve küçük harf, büyük harf, rakam ve özel karakter (. @ ! # $ % & * _ - + = ? vb.) içermeli.";

export const ZAYIF_SIFRE_BAYRAGI = "zayifSifreUyari";

const ZAYIF_SIFRE_KALICI = "zayifSifreKalici"; // localStorage: { uid, t } — sekme/tarayıcı kapansa da şerit kaybolmasın

/** Giriş başarılı olunca çağrılır: eski (yeni kurala uymayan) şifreyle girenlere panelde uyarı gösterilsin diye bayrak bırakır. Girişi ENGELLEMEZ.
 *  Bayrak 3 yerde tutulur: sessionStorage (hızlı), localStorage (sekme/tarayıcı yeniden açılınca) ve hesabın user_metadata.sifre_zayif alanı (başka cihazda da görünür). */
export function eskiSifreUyarisiniIsaretle(sifre) {
  const zayif = !!sifreKuraliHatasi(sifre);
  try {
    if (zayif) sessionStorage.setItem(ZAYIF_SIFRE_BAYRAGI, "1");
    else sessionStorage.removeItem(ZAYIF_SIFRE_BAYRAGI);
  } catch { /* depolama kapalıysa uyarı atlanır */ }
  supabase.auth.getUser().then(({ data }) => {
    const uid = data?.user?.id;
    try {
      if (zayif && uid) localStorage.setItem(ZAYIF_SIFRE_KALICI, JSON.stringify({ uid, t: Date.now() }));
      else localStorage.removeItem(ZAYIF_SIFRE_KALICI);
    } catch { /* yok say */ }
    // Yalnızca değer değiştiyse yaz (gereksiz auth güncellemesi yapma)
    if (uid && (data.user.user_metadata?.sifre_zayif === true) !== zayif) return supabase.auth.updateUser({ data: { sifre_zayif: zayif } });
  }).catch(() => { /* ağ/oturum hatası: sessionStorage bayrağı yine de çalışır */ });
}

/** Şerit gösterilmeli mi? (oturumdaki kullanıcı için; her sekmede/cihazda ve yenilemede aynı sonuç) */
export function zayifSifreBayragiVarMi(user) {
  try { if (sessionStorage.getItem(ZAYIF_SIFRE_BAYRAGI) === "1") return true; } catch { /* yok say */ }
  if (user?.user_metadata?.sifre_zayif === true) return true;
  try {
    const k = JSON.parse(localStorage.getItem(ZAYIF_SIFRE_KALICI) || "null");
    if (k && user && k.uid === user.id) return true;
  } catch { /* yok say */ }
  return false;
}

/** Şifre başarıyla değişince: her üç yerdeki bayrağı da sil. */
export async function zayifSifreBayragiTemizle() {
  try { sessionStorage.removeItem(ZAYIF_SIFRE_BAYRAGI); } catch { /* yok say */ }
  try { localStorage.removeItem(ZAYIF_SIFRE_KALICI); } catch { /* yok say */ }
  try { await supabase.auth.updateUser({ data: { sifre_zayif: false } }); } catch { /* yok say */ }
}

export function sifreKuraliHatasi(sifre) {
  const s = String(sifre ?? "");
  return SIFRE_KURALLARI.every((k) => k.sinama(s)) ? null : SIFRE_KURALI_OZET;
}

/**
 * Sayfadaki [data-sifre-kural="<input id>"] kutularını kurar: kural listesini yazar
 * ve kullanıcı yazdıkça her maddeyi ✓ / • olarak işaretler (CSP uyumlu, innerHTML yok).
 */
export function sifreKuraliKutusuBagla(kutu, girdi) {
  if (!kutu || kutu.dataset.kurulu) return kutu;
  kutu.dataset.kurulu = "1";
  kutu.classList.add("sifre-kural");
  const baslik = document.createElement("p");
  baslik.className = "sifre-kural-baslik";
  baslik.textContent = "Şifre şunları içermeli:";
  const liste = document.createElement("ul");
  liste.className = "sifre-kural-liste";
  const ogeler = SIFRE_KURALLARI.map((k) => {
    const li = document.createElement("li");
    li.textContent = k.metin;
    liste.append(li);
    return [k, li];
  });
  kutu.append(baslik, liste);
  const guncelle = () => {
    const deger = girdi ? girdi.value : "";
    for (const [k, li] of ogeler) li.classList.toggle("sifre-kural-tamam", !!deger && k.sinama(deger));
  };
  girdi?.addEventListener("input", guncelle);
  guncelle();
  return kutu;
}
/** Programla kurulan formlar için: girdinin hemen ALTINA canlı kural kutusu ekler (innerHTML yok). */
export function sifreKuraliKutusuEkle(girdi) {
  const kutu = document.createElement("div");
  (girdi.closest("label") || girdi).after(kutu);
  return sifreKuraliKutusuBagla(kutu, girdi);
}
function sifreKuraliKutulariniKur() {
  document.querySelectorAll("[data-sifre-kural]").forEach((kutu) => sifreKuraliKutusuBagla(kutu, document.getElementById(kutu.dataset.sifreKural)));
}
if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", sifreKuraliKutulariniKur);
  else sifreKuraliKutulariniKur();
}

/**
 * updateUser({password}) hatasını anlaşılır Türkçeye çevirir (ham İngilizce göstermez).
 */
export function turkceSifreHatasi(error) {
  const kod = error?.code || "";
  const m = error?.message || "";
  if (kod === "weak_password" || /weak|should contain|at least/i.test(m)) {
    return "Şifre yeterince güçlü değil. " + SIFRE_KURALI_OZET;
  }
  if (kod === "same_password" || /different from the old/i.test(m)) {
    return "Yeni şifre eski şifrenle aynı olamaz.";
  }
  if (kod === "reauthentication_needed" || /reauthentication/i.test(m)) {
    return "Güvenlik için yakın zamanda giriş yapman gerekiyor. Çıkış yapıp tekrar giriş yap, sonra şifreni değiştir.";
  }
  if (kod === "over_request_rate_limit" || /rate limit/i.test(m)) {
    return "Çok sık denedin. Biraz bekleyip tekrar dene.";
  }
  return m;
}

/**
 * Büyük/küçük harf duyarsız arama için Türkçe'ye uygun harf küçültme.
 * JS'in düz toLowerCase()'i "İ" (noktalı büyük İ) harfini Türkçe kuralına
 * göre değil, Unicode varsayılanına göre çevirir ("i̇" gibi iki karakterlik
 * garip bir sonuç verebilir) — bu da "İrem" yazınca "irem" ile eşleşmemesi
 * gibi görünüşte rastgele arama başarısızlıklarına yol açabiliyordu.
 * toLocaleLowerCase("tr") bunu Türkçe harf kurallarına göre doğru çevirir.
 * admin.js (üye tablosu araması, içerik atama araması) ve chat.js (admin
 * mesajlaşmasında üye arama) ORTAK olarak bu fonksiyonu kullanıyor —
 * ikisinde de aynı davranış garanti olsun diye tek bir yerde tanımlı.
 */
export function kucukHarfeCevirTr(metin) {
  return (metin || "").toLocaleLowerCase("tr");
}

/**
 * Bir kullanıcının ADI, SOYADI, tam adı ve e-postasından HERHANGİ BİRİ,
 * aranan metni büyük/küçük harften bağımsız olarak İÇERİYOR mu?
 * first_name ve last_name'e AYRI AYRI bakmak önemli: sadece full_name'e
 * (ad+soyad birleşimi) bakılsaydı, full_name boş/senkron dışı kalmış eski
 * bir kayıtta arama çalışmazdı. first_name/last_name'e ayrı ayrı bakmak,
 * sadece adı ya da sadece soyadı yazan aramaların da kesin çalışmasını
 * garanti ediyor.
 */
export function kullaniciAramayaUyuyorMu(kullanici, aramaKucuk) {
  if (!aramaKucuk) return true;
  const alanlar = [kullanici.first_name, kullanici.last_name, kullanici.full_name, kullanici.email,
    kullanici.id ? "#" + String(kullanici.id).replaceAll("-", "").slice(0, 8) : ""]; // üye kodu (core/uye-kimlik.js)
  return alanlar.some((alan) => kucukHarfeCevirTr(alan).includes(aramaKucuk));
}

/**
 * Bir profilin "role" alanını ekranda gösterilecek Türkçe etikete çevirir.
 * chat.js'teki dar kapsamlı hedefRolEtiketi()'nin (sadece owner/else ayırt
 * eden) GENEL hâli — admin.js'teki "Erişim Verilecek Özel Üyeler" atama
 * listesi (bkz. migration 0050) gibi TÜM rollerin görünebildiği yerlerde
 * kullanılır. Bilinmeyen/boş bir rol gelirse sessizce "Üye" gösterilir.
 */
export function rolEtiketi(rol) {
  const etiketler = {
    owner: "Site Sahibi",
    admin: "Yönetici",
    manager: "İçerik Sorumlusu",
    editor: "Yazar",
    special_user: "Özel Üye",
    user: "Üye",
  };
  return etiketler[rol] || "Üye";
}

/**
 * Yürürlükteki Gizlilik Politikası / Aydınlatma Metni sürüm etiketi.
 *
 * ARTIK KODDA DEĞİL: site_ayarlari.guncel_kvkk_surumu (migration 0064). Owner,
 * panelde Yetki Ayarları > "KVKK Sürümü" sekmesinden değiştirir — deploy gerekmez.
 * Metni (kurumsal/gizlilik-politikasi.md) yayınladıktan SONRA sürümü yükselt: o andan
 * itibaren yeni kayıt olanlar bu sürüme onay verir, eski üyeler giriş sonrası ekranı
 * kilitleyen "Rıza Yenileme" modalıyla karşılaşır (auth-guard.js ->
 * kvkkVersiyonKontroluVeModal()) ve panelde "güncellenmiş metni onaylaman gerekiyor"
 * uyarısı görür (panel.js).
 *
 * Sürüm biçimi "vX.Y" (DB check kısıtı zorlar). Kontrol düz metin EŞİTLİĞİDİR.
 *
 * GÜVENLİK: bu değer yalnızca ARAYÜZ içindir. Onay damgasını kvkk_onayini_ver() ve
 * handle_new_user() DB'den okuyarak yazar; istemci sahte sürüm yazamaz.
 *
 * Okunamazsa (ağ/RLS hatası) null döner. Çağıranlar null'ı "bilinmiyor" sayıp
 * kullanıcıyı KİLİTLEMEZ; sonraki sayfa yüklemesinde yeniden denenir.
 * Sayfa başına tek istek (promise önbelleği); yenile:true önbelleği atlar.
 */
let _kvkkSurumSozu = null;
export function guncelKvkkSurumu({ yenile = false } = {}) {
  if (yenile) _onaySurumleriSozu = null;
  if (!_kvkkSurumSozu || yenile) {
    const sozu = (async () => {
      const { data, error } = await supabase
        .from("site_ayarlari")
        .select("guncel_kvkk_surumu")
        .eq("id", 1)
        .maybeSingle();
      if (error || !data?.guncel_kvkk_surumu) {
        console.error("Güncel KVKK sürümü okunamadı:", error);
        if (_kvkkSurumSozu === sozu) _kvkkSurumSozu = null; // başarısızlık önbelleğe alınmasın
        return null;
      }
      return data.guncel_kvkk_surumu;
    })();
    _kvkkSurumSozu = sozu;
  }
  return _kvkkSurumSozu;
}

/**
 * Aydınlatma Metni (kvkk) VE yurt dışı açık rıza metni (riza) için yürürlükteki sürümler (migration 0064 + 0070).
 * İki metin AYRI sürüm taşır: biri yükselince yalnızca onun onayı eski sayılır.
 * 0070 henüz çalıştırılmadıysa riza, kvkk sürümüne düşer (eski davranış; kimse kilitlenmez/yanlış modal görmez).
 * Sonuç: {kvkk, riza} ya da okunamazsa {kvkk:null, riza:null}. Sayfa başına tek istek; yenile:true önbelleği atlar.
 */
let _onaySurumleriSozu = null;
export function guncelOnaySurumleri({ yenile = false } = {}) {
  if (!_onaySurumleriSozu || yenile) {
    const sozu = (async () => {
      let { data, error } = await supabase.from("site_ayarlari").select("guncel_kvkk_surumu, guncel_riza_surumu").eq("id", 1).maybeSingle();
      if (error && /guncel_riza_surumu|42703/i.test(error.message + (error.code || ""))) {
        ({ data, error } = await supabase.from("site_ayarlari").select("guncel_kvkk_surumu").eq("id", 1).maybeSingle());
      }
      if (error || !data?.guncel_kvkk_surumu) {
        // YEDEK YOL (migration 0089): tablo okunamıyorsa (ör. 'demo' rollü hesabın RLS'i, 0087 eksik, geçici hata) sürümleri dar
        // SECURITY DEFINER RPC'den al. Aksi halde "sürüm bilinmiyor" sayılıp yeni sürümü onaylamamış kişi kilitlenmiyordu.
        try {
          const { data: r, error: re } = await supabase.rpc("guncel_onay_surumleri");
          const satir = Array.isArray(r) ? r[0] : r;
          if (!re && satir?.kvkk) return { kvkk: satir.kvkk, riza: satir.riza || satir.kvkk };
        } catch { /* RPC yok (0089 uygulanmamış): aşağıdaki güvenli varsayılana düş */ }
        console.error("Güncel onay sürümleri okunamadı:", error);
        if (_onaySurumleriSozu === sozu) _onaySurumleriSozu = null;
        return { kvkk: null, riza: null };
      }
      return { kvkk: data.guncel_kvkk_surumu, riza: data.guncel_riza_surumu || data.guncel_kvkk_surumu };
    })();
    _onaySurumleriSozu = sozu;
  }
  return _onaySurumleriSozu;
}

/*
 * ÜYELİK KAYITLARI AÇIK/KAPALI (bkz. migration
 * 0031_uyelik_kayitlarini_ac_kapat.sql) — SADECE owner (Site Sahibi)
 * değiştirebilir (bkz. panel/admin-guvenlik.md, ".sadece-owner" bölümü).
 * Kapalıyken veritabanı katmanı (handle_new_user trigger'ı) yeni hesap
 * oluşumunu zaten KESİN olarak engeller; bu sabit + aşağıdaki yardımcı
 * fonksiyon SADECE kullanıcı deneyimi içindir (bkz. hesap/kayit.md +
 * auth-pages.js -> initKayitPage): formu göstermeden önce durumu kontrol
 * eder, ayrıca trigger'ın fırlattığı hatayı tanımak için de kullanılır.
 */
export const KAYITLAR_KAPALI_ISARETI = "KAYITLAR_KAPALI";

/**
 * site_settings.kayitlar_acik'i okur. Bu satır herkese açık (anonim
 * ziyaretçi dahil) okunabilir bir politikayla korunuyor (bkz. migration
 * 0001 "settings_select_anyone"), o yüzden oturum açılmadan da çağrılabilir.
 * Ağ hatası ya da satır hiç yoksa (olmamalı, tek satır garanti altında)
 * GÜVENLİ TARAFTA kalıp true (açık) döner — bu fonksiyon sadece deneyim
 * katmanı olduğu için, asıl bağlayıcı kural her zaman veritabanı
 * trigger'ındadır; burada yanlışlıkla "false" dönüp kayıt formunu
 * gereksiz yere gizlemekten kaçınıyoruz.
 */
export async function kayitlarAcikMi() {
  const { data, error } = await supabase
    .from("site_settings")
    .select("kayitlar_acik")
    .eq("id", 1)
    .single();
  if (error || !data) {
    console.error("Kayıt durumu okunamadı, güvenli tarafta (açık) kalınıyor:", error);
    return true;
  }
  return data.kayitlar_acik !== false;
}

/** Günlük üye kontenjanında yer var mı? (migration 0213). Okunamazsa true: bağlayıcı kural veritabanındadır. */
export async function uyeAlimAcikMi() {
  const { data, error } = await supabase.rpc("uye_alim_acik");
  return error ? true : data !== false;
}
