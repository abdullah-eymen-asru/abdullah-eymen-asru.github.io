/*
 * assets/js/hesap-silme/veri-silme-sayfa.js — herkese açık /hesap/veri-silme.html (Google Play "Hesap Silme URL'si").
 *
 * Durumlar:
 *   1) ?sonuc=1 + oturumda sonuç → silme makbuzu indirme kartı (hesap silindi, oturum yok).
 *   2) Oturum açık → silmeFormuKur() (sağlayıcıya duyarlı: Google / e-posta).
 *   3) Oturum yok → ÇİFT SEÇENEK:
 *        A) "Google ile Doğrula ve Sil"  → signInWithOAuth (redirectTo = bu sayfa) → döndüğünde doğrudan silme ekranı.
 *        B) E-posta adresi → Supabase tek kullanımlık doğrulama KODU/BAĞLANTISI (signInWithOtp, kullanıcı oluşturmaz) → doğrulanınca silme ekranı.
 * OAuth/bağlantı dönüşünde Supabase istemcisi oturumu URL'den alır (detectSessionInUrl).
 * Supabase › Authentication › URL Configuration › Redirect URLs listesinde bu sayfanın (github.io + pages.dev) adresleri OLMALI (rehber/02).
 * CSP: innerHTML yok, inline betik/stil yok.
 */
import { supabase } from "../core/supabase-client.js";
import { hata as trHata } from "../core/hata-metni.js";
import { el, silmeFormuKur, makbuzKartiCiz, sonucOku, sonucYaz, bekleyenYaz, veriSilmeUrl } from "./hesap-silme.js";

const kok = document.getElementById("veri-silme-icerik");

function mesajKutusu() {
  const m = el("div", { class: "auth-message", hidden: true, role: "alert" });
  m.goster = (t, tip = "error") => { m.textContent = t; m.className = `auth-message auth-message--${tip}`; m.hidden = false; };
  return m;
}

function oturumsuzAkis() {
  kok.replaceChildren();
  const mesaj = mesajKutusu();

  // Seçenek A — Google
  const bG = el("button", { type: "button", class: "btn-primary hs-google", text: "Google ile Doğrula ve Sil" });
  bG.addEventListener("click", async () => {
    bG.disabled = true;
    bekleyenYaz({ mod: "tam", kapsam: {}, yontem: "google_oauth", kaynak: "google_oauth", kullanici: null, t: Date.now() });
    const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: veriSilmeUrl(), queryParams: { prompt: "select_account" } } });
    if (error) { bekleyenYaz(null); bG.disabled = false; mesaj.goster("Google yönlendirmesi başlatılamadı: " + trHata(error)); }
  });

  // Seçenek B — e-posta kodu / bağlantısı
  const eposta = el("input", { type: "email", id: "vs-eposta", autocomplete: "email", inputmode: "email", placeholder: "kayıtlı@eposta.com" });
  const bGonder = el("button", { type: "button", class: "btn-secondary", text: "Doğrulama kodu / bağlantısı gönder" });
  const kod = el("input", { type: "text", id: "vs-kod", inputmode: "numeric", autocomplete: "one-time-code", placeholder: "E-postana gelen kod", hidden: true });
  const bKod = el("button", { type: "button", class: "btn-primary", text: "Kodu Doğrula", hidden: true });
  bGonder.addEventListener("click", async () => {
    const adres = eposta.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adres)) return mesaj.goster("Geçerli bir e-posta adresi yaz.");
    bGonder.disabled = true; mesaj.hidden = true;
    bekleyenYaz({ mod: "tam", kapsam: {}, yontem: "eposta_otp", kaynak: "google_play_web", kullanici: null, t: Date.now() });
    const { error } = await supabase.auth.signInWithOtp({ email: adres, options: { shouldCreateUser: false, emailRedirectTo: veriSilmeUrl() } });
    bGonder.disabled = false;
    // Hesap var/yok bilgisini sızdırmamak için aynı mesaj; yalnızca teknik/captcha hatalarında hata göster.
    if (error && !/signups? not allowed|user not found|not found/i.test(error.message || "")) { bekleyenYaz(null); return mesaj.goster("Kod gönderilemedi: " + trHata(error)); }
    kod.hidden = false; bKod.hidden = false; kod.focus();
    mesaj.goster("Bu adres kayıtlıysa doğrulama kodu / bağlantısı gönderildi (spam klasörünü de kontrol et). Kodu aşağıya yaz ya da e-postadaki bağlantıya bu cihazda tıkla.", "success");
  });
  bKod.addEventListener("click", async () => {
    const adres = eposta.value.trim();
    if (!adres || !kod.value.trim()) return mesaj.goster("E-posta adresini ve kodu yaz.");
    bKod.disabled = true; mesaj.hidden = true;
    const { error } = await supabase.auth.verifyOtp({ email: adres, token: kod.value.replace(/\s+/g, ""), type: "email" });
    bKod.disabled = false;
    if (error) return mesaj.goster("Kod doğrulanamadı: " + trHata(error));
    await ciz(); // oturum açıldı → silme ekranı
  });

  kok.appendChild(el("div", { class: "hs-grup" }, [
    el("h2", { text: "1) Kimliğini doğrula" }),
    el("p", { class: "hs-ipucu", text: "Hesabına giriş yapmış değilsin ya da uygulamayı kaldırdın. Aşağıdaki iki yoldan biriyle kimliğini doğrula; ardından silme ekranı açılır." }),
    el("h3", { text: "Seçenek A — Google ile kayıt olduysan" }), bG,
    el("h3", { text: "Seçenek B — E-posta ile (e-posta ya da Gmail hesapları için)" }),
    el("label", { for: "vs-eposta", text: "Kayıtlı e-posta adresin" }), eposta, bGonder,
    el("label", { for: "vs-kod", hidden: true, text: "Doğrulama kodu" }), kod, bKod,
  ]));
  kok.appendChild(mesaj);
}

async function ciz() {
  const sonuc = new URLSearchParams(window.location.search).get("sonuc") === "1" ? sonucOku() : null;
  if (sonuc) { sonucYaz(sonuc); makbuzKartiCiz(kok, sonuc); return; }
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) return oturumsuzAkis();
  const ust = el("p", { class: "hs-oturum", text: `Giriş yapılmış hesap: ${session.user.email || "(e-posta yok)"}` });
  const form = el("div", { id: "vs-form" });
  kok.replaceChildren(ust, form);
  const ok = await silmeFormuKur(form, { kaynak: "google_play_web" });
  if (!ok) oturumsuzAkis();
}

(async () => {
  try {
    // OAuth / e-posta bağlantısı dönüşünde oturumun URL'den yerleşmesi için kısa bekleme (detectSessionInUrl).
    if (/[#?&](access_token|code|error_description)=/.test(window.location.href)) await new Promise((r) => setTimeout(r, 600));
    await ciz();
  } catch (e) {
    kok.replaceChildren(el("p", { class: "auth-message auth-message--error", text: "Sayfa yüklenemedi: " + trHata(e) }));
  }
})();
