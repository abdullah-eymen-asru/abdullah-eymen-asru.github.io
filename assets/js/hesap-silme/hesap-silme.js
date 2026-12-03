/*
 * assets/js/hesap-silme/hesap-silme.js — ORTAK Hesap / Veri Silme formu (migration 0164).
 *
 * Kullanıldığı yerler (hepsi AYNI akışı paylaşır): panel/dashboard.html › Tehlikeli Bölge (panel.js), Yönetici "Hesabım" (admin.js),
 * herkese açık hesap/veri-silme.html (veri-silme-sayfa.js).
 *
 * KİMLİK SAĞLAYICIYA DUYARLI (oturum açıksa user.app_metadata.provider / identities okunur):
 *   • E-posta + parola hesabı → PAROLA (ya da e-postaya gelen TEK KULLANIMLIK KOD) ile yeniden doğrulama.
 *   • Google hesabı (parolasız)  → ASLA parola istemez: "Google ile Yeniden Doğrula ve Hesabımı Sil" (signInWithOAuth)
 *                                  ya da onay metni "HESABIMI SİL" ile TEK ADIMDA silme.
 * Yeniden doğrulama GEÇİCİ ikinci bir istemciyle yapılır (ana oturum bozulmaz); sunucu (delete-account) "son 10 dk içinde taze giriş"i
 * auth.users.last_sign_in_at üzerinden KENDİ doğrular — istemci beyanına güvenmez.
 * Silme ANINDA ve geri döndürülemezdir (kuyruk yok). Bitince anonim KVKK Silme Makbuzu döner ve indirilebilir.
 * CSP: innerHTML YOK, inline stil/olay YOK; tüm olaylar addEventListener.
 */
import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } from "../core/supabase-client.js";
import { captchaKur } from "../auth/turnstile.js";
import { hata as trHata } from "../core/hata-metni.js";
import { makbuzDisaAktar, belgeAlanlari } from "../silme-makbuzu/makbuz-belge.js";

export const DELETE_ACCOUNT_FUNCTION_URL = `${SUPABASE_URL}/functions/v1/delete-account`;
export const VERI_SILME_YOLU = "/hesap/veri-silme.html";
const BEKLEYEN_ANAHTAR = "hesapSilmeBekleyen";
const SONUC_ANAHTAR = "hesapSilmeSonuc";

/* ------------------------------ yardımcılar ------------------------------ */
export function el(etiket, ozellikler = {}, cocuklar = []) {
  const e = document.createElement(etiket);
  for (const [k, v] of Object.entries(ozellikler)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of [].concat(cocuklar)) if (c) e.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  return e;
}
const depoOku = (k) => { try { return JSON.parse(sessionStorage.getItem(k) || "null"); } catch { return null; } };
const depoYaz = (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* özel pencere */ } };
export const bekleyenOku = () => depoOku(BEKLEYEN_ANAHTAR);
export const bekleyenYaz = (v) => depoYaz(BEKLEYEN_ANAHTAR, v);
export const sonucOku = () => depoOku(SONUC_ANAHTAR);
export const sonucYaz = (v) => depoYaz(SONUC_ANAHTAR, v);
export const veriSilmeUrl = () => new URL(VERI_SILME_YOLU, window.location.origin).href;

/** Oturumdaki kullanıcının kimlik sağlayıcıları. */
export function saglayiciBilgisi(user) {
  const kimlikler = (user?.identities || []).map((i) => i.provider).filter(Boolean);
  const ana = user?.app_metadata?.provider || kimlikler[0] || "";
  const set = new Set([ana, ...kimlikler, ...(user?.app_metadata?.providers || [])].filter(Boolean));
  const google = set.has("google");
  const eposta = set.has("email") || (!google && set.size === 0);
  return { google, eposta, sadeceGoogle: google && !set.has("email"), saglayicilar: [...set] };
}

function geciciIstemci() {
  const g = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  captchaKur(g, "diger"); // Supabase captcha açıksa görünmez Turnstile token'ı eklenir
  return g;
}
/** Parolayı ana oturumu bozmadan sınar; sunucudaki last_sign_in_at güncellenir (taze giriş). */
export async function parolaDogrula(email, parola) {
  const g = geciciIstemci();
  const { error } = await g.auth.signInWithPassword({ email, password: parola });
  if (!error) await g.auth.signOut({ scope: "local" }).catch(() => {});
  return error ? String(error.message || "Doğrulanamadı") : null;
}
export async function kodGonder(email) {
  const g = geciciIstemci();
  const { error } = await g.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  return error ? String(error.message || "Kod gönderilemedi") : null;
}
export async function kodDogrula(email, kod) {
  const g = geciciIstemci();
  const { error } = await g.auth.verifyOtp({ email, token: String(kod).replace(/\s+/g, ""), type: "email" });
  if (!error) await g.auth.signOut({ scope: "local" }).catch(() => {});
  return error ? String(error.message || "Kod doğrulanamadı") : null;
}

/** Edge Function çağrısı. Başarısızlıkta Error (e.yeniden_dogrula bayrağıyla) fırlatır. */
export async function silIstegi(accessToken, govde) {
  const res = await fetch(DELETE_ACCOUNT_FUNCTION_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(govde),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(body.error || "Bilinmeyen hata"); e.yeniden_dogrula = !!body.yeniden_dogrula; throw e; }
  return body;
}

/* ------------------------------ makbuz kartı ------------------------------ */
/** Silme sonrası makbuz indirme kartı (PDF/Yazdır · TXT · JSON). */
export function makbuzKartiCiz(kok, sonuc) {
  kok.replaceChildren();
  const m = sonuc?.makbuz;
  const kart = el("section", { class: "silme-sonuc" });
  kart.appendChild(el("h3", { text: sonuc?.kismi ? "Seçtiğin veriler silindi" : "Hesabın ve verilerin silindi" }));
  kart.appendChild(el("p", { text: sonuc?.kismi ? "Seçtiğin veri grupları kalıcı olarak silindi; hesabın açık kalmaya devam ediyor." : "Tüm oturumların kapatıldı. İşlem geri alınamaz." }));
  if (m) {
    kart.appendChild(el("p", { class: "silme-sonuc-no", text: `Makbuz No: ${m.makbuz_no}` }));
    const tablo = el("dl", { class: "silme-sonuc-ozet" });
    for (const [e, d] of belgeAlanlari(m).filter(([e]) => /Tarihi|Saati|Dilimi|Kaynağı|Türü|Kategoriler|Mührü/.test(e))) { tablo.appendChild(el("dt", { text: e })); tablo.appendChild(el("dd", { text: String(d ?? "—") })); }
    kart.appendChild(tablo);
    kart.appendChild(el("p", { class: "silme-sonuc-not", text: "Bu KVKK Veri İmha & Silme Makbuzu kişisel veri içermez; verilerinin silindiğinin ispatıdır. Şimdi indirip saklamanı öneririz." }));
    const dugmeler = el("div", { class: "silme-sonuc-dugmeler" });
    for (const [bicim, ad] of [["pdf", "PDF / Yazdır"], ["txt", "TXT (Resmi Tutanak)"], ["json", "JSON"]]) {
      const b = el("button", { type: "button", class: "btn-primary", text: `Makbuzu indir — ${ad}` });
      b.addEventListener("click", () => makbuzDisaAktar([m], bicim).catch((e) => window.alert("İndirilemedi: " + trHata(e))));
      dugmeler.appendChild(b);
    }
    kart.appendChild(dugmeler);
  } else {
    kart.appendChild(el("p", { class: "auth-message auth-message--warning", text: "Silme tamamlandı ancak makbuz üretilemedi" + (sonuc?.makbuz_hatasi ? ` (${sonuc.makbuz_hatasi})` : "") + ". Gerekirse info@ bağlantısından yönetime başvurabilirsin." }));
  }
  kart.appendChild(el("p", {}, [el("a", { href: "/", text: "← Ana sayfaya dön" })]));
  kok.appendChild(kart);
}

/* ------------------------------ form ------------------------------ */
const GRUPLAR = [
  ["listeler", "Listelerim ve erişim/indirme kayıtlarım"],
  ["yorumlar_notlar", "Yorumlarım ve notlarım (not ekleri dahil)"],
  ["r2_dosyalari", "Yüklediğim dosyalar ve akademik PDF'lerim (R2)"],
];

/**
 * kok içine formu kurar. ayarlar: { kaynak: "kullanici_paneli"|"google_play_web", yonetici: bool (uyarı metni), onceden?: {mod,kapsam} }
 * Oturum yoksa false döner (çağıran oturumsuz akışı kendisi gösterir).
 */
export async function silmeFormuKur(kok, ayarlar = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) return false;
  const user = session.user;
  const sg = saglayiciBilgisi(user);
  const kaynakVarsayilan = ayarlar.kaynak || "kullanici_paneli";
  const bekleyen = bekleyenOku();
  const tazeGeri = !!bekleyen && Date.now() - (bekleyen.t || 0) < 15 * 60 * 1000 && (bekleyen.kullanici == null || bekleyen.kullanici === user.id);
  kok.replaceChildren();
  const id = "hs" + Math.random().toString(36).slice(2, 7);

  const mesaj = el("div", { class: "auth-message", hidden: true, role: "alert" });
  const goster = (t, tip = "error") => { mesaj.textContent = t; mesaj.className = `auth-message auth-message--${tip}`; mesaj.hidden = false; };

  // 1) Ne silinecek?
  const modTam = el("input", { type: "radio", name: id + "mod", id: id + "tam", value: "tam", checked: true });
  const modKismi = el("input", { type: "radio", name: id + "mod", id: id + "kismi", value: "kismi" });
  const kutular = GRUPLAR.map(([k, ad]) => { const c = el("input", { type: "checkbox", id: `${id}-${k}`, value: k }); return [k, c, el("label", { class: "hs-secenek", for: `${id}-${k}` }, [c, " " + ad])]; });
  const kismiAlan = el("div", { class: "hs-kismi", hidden: true }, kutular.map((x) => x[2]));
  const modDegisti = () => { kismiAlan.hidden = !modKismi.checked; };
  modTam.addEventListener("change", modDegisti); modKismi.addEventListener("change", modDegisti);
  if (bekleyen?.mod === "kismi") { modKismi.checked = true; modTam.checked = false; for (const [k, c] of kutular) c.checked = !!bekleyen.kapsam?.[k]; modDegisti(); }

  kok.appendChild(el("fieldset", { class: "hs-grup" }, [
    el("legend", { text: "Ne silmek istiyorsun?" }),
    el("label", { class: "hs-secenek", for: id + "tam" }, [modTam, " Tüm hesabımı ve verilerimi kalıcı olarak sil"]),
    el("label", { class: "hs-secenek", for: id + "kismi" }, [modKismi, " Hesabımı kapatmadan yalnızca seçtiğim verileri sil"]),
    kismiAlan,
  ]));

  const govdeOlustur = (dogrulama, kaynak) => {
    const kismi = modKismi.checked;
    const kapsam = Object.fromEntries(kutular.map(([k, c]) => [k, c.checked]));
    return { mod: kismi ? "kismi" : "tam", kapsam: kismi ? kapsam : undefined, dogrulama, kaynak: kaynak || kaynakVarsayilan };
  };
  const onayMetni = () => {
    if (modKismi.checked && !kutular.some(([, c]) => c.checked)) { goster("Silinecek en az bir veri grubu seç."); return null; }
    if (!modKismi.checked && ayarlar.yonetici) return window.confirm("DİKKAT: Bu bir YÖNETİCİ hesabı. Silersen ve başka yönetici yoksa siteyi yönetecek kimse kalmaz. Bu işlem GERİ ALINAMAZ. Devam edilsin mi?") ? true : null;
    return window.confirm(modKismi.checked ? "Seçtiğin veriler HEMEN ve geri döndürülemez biçimde silinecek. Emin misin?" : "Hesabın ve tüm verilerin HEMEN ve geri döndürülemez biçimde silinecek. Emin misin?") ? true : null;
  };

  const butonlar = [];
  const kilitle = (k, metin) => { for (const b of butonlar) b.disabled = k; if (metin) metin.dugme.textContent = k ? "Siliniyor…" : metin.eski; };

  const calistir = async (dogrulama, kaynak, dugme) => {
    if (!onayMetni()) return;
    const eski = dugme.textContent;
    kilitle(true, { dugme, eski });
    mesaj.hidden = true;
    try {
      const { data: { session: s } } = await supabase.auth.getSession();
      if (!s) throw new Error("Oturum bulunamadı. Lütfen yeniden giriş yap.");
      const govde = govdeOlustur(dogrulama, kaynak);
      const sonuc = await silIstegi(s.access_token, govde);
      bekleyenYaz(null);
      sonucYaz({ makbuz: sonuc.makbuz || null, makbuz_hatasi: sonuc.makbuz_hatasi || null, kismi: !!sonuc.kismi });
      if (!sonuc.kismi) {
        try { await supabase.auth.signOut({ scope: "local" }); } catch (e) { console.warn("Hesap silindi; signOut hatası önemsiz:", e); }
        window.location.assign(VERI_SILME_YOLU + "?sonuc=1");
        return;
      }
      makbuzKartiCiz(kok, sonucOku());
    } catch (err) {
      goster("Silinemedi: " + trHata(err) + (err.yeniden_dogrula ? " — aşağıdaki doğrulamayı yenileyip tekrar dene." : ""));
      kilitle(false, { dugme, eski });
    }
  };

  // 2) Sağlayıcıya göre doğrulama
  if (tazeGeri) {
    const b = el("button", { type: "button", class: "btn-danger", text: "Kimliğin doğrulandı — Silme İşlemini Tamamla" });
    b.addEventListener("click", () => calistir({ yontem: bekleyen.yontem || "google_oauth" }, bekleyen.kaynak || "google_oauth", b));
    butonlar.push(b);
    kok.appendChild(el("div", { class: "hs-grup hs-dogrulandi" }, [el("p", { class: "auth-message auth-message--success", text: "Google ile kimliğin az önce doğrulandı. Seçimini kontrol et ve işlemi tamamla." }), b]));
  }

  if (sg.eposta && user.email) {
    const parola = el("input", { type: "password", id: id + "parola", autocomplete: "current-password", placeholder: "Parolan" });
    const bP = el("button", { type: "button", class: "btn-danger", text: "Parolamı Doğrula ve Sil" });
    bP.addEventListener("click", async () => {
      if (!parola.value) return goster("Parolanı yaz.");
      if (!onayMetni()) return;
      bP.disabled = true; mesaj.hidden = true;
      const h = await parolaDogrula(user.email, parola.value);
      bP.disabled = false;
      if (h) return goster("Parola doğrulanamadı: " + trHata(new Error(h)));
      parola.value = "";
      await calistirOnaysiz({ yontem: "parola" }, bP);
    });
    butonlar.push(bP);

    const kod = el("input", { type: "text", id: id + "kod", inputmode: "numeric", autocomplete: "one-time-code", placeholder: "E-postana gelen kod", hidden: true });
    const bKodGonder = el("button", { type: "button", class: "btn-secondary", text: "Parolamı hatırlamıyorum — e-postama kod gönder" });
    const bKod = el("button", { type: "button", class: "btn-danger", text: "Kodu Doğrula ve Sil", hidden: true });
    bKodGonder.addEventListener("click", async () => {
      bKodGonder.disabled = true; mesaj.hidden = true;
      const h = await kodGonder(user.email);
      bKodGonder.disabled = false;
      if (h) return goster("Kod gönderilemedi: " + trHata(new Error(h)));
      kod.hidden = false; bKod.hidden = false; kod.focus();
      goster(`Doğrulama kodu ${user.email} adresine gönderildi (spam klasörünü de kontrol et).`, "success");
    });
    bKod.addEventListener("click", async () => {
      if (!kod.value.trim()) return goster("E-postana gelen kodu yaz.");
      if (!onayMetni()) return;
      bKod.disabled = true; mesaj.hidden = true;
      const h = await kodDogrula(user.email, kod.value);
      bKod.disabled = false;
      if (h) return goster("Kod doğrulanamadı: " + trHata(new Error(h)));
      await calistirOnaysiz({ yontem: "eposta_otp" }, bKod);
    });
    butonlar.push(bKodGonder, bKod);
    kok.appendChild(el("div", { class: "hs-grup" }, [
      el("h4", { text: "E-posta ile kayıtlı hesap — kimliğini doğrula" }),
      el("label", { for: id + "parola", text: "Parolan" }), parola, bP,
      el("div", { class: "hs-alt" }, [bKodGonder, kod, bKod]),
    ]));
  }

  if (sg.google) {
    const bG = el("button", { type: "button", class: "btn-danger", text: "Google ile Yeniden Doğrula ve Hesabımı Sil" });
    bG.addEventListener("click", async () => {
      if (modKismi.checked && !kutular.some(([, c]) => c.checked)) return goster("Silinecek en az bir veri grubu seç.");
      bekleyenYaz({ mod: modKismi.checked ? "kismi" : "tam", kapsam: Object.fromEntries(kutular.map(([k, c]) => [k, c.checked])), yontem: "google_oauth", kaynak: "google_oauth", kullanici: user.id, t: Date.now() });
      bG.disabled = true;
      const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: veriSilmeUrl(), queryParams: { prompt: "select_account" } } });
      if (error) { bekleyenYaz(null); bG.disabled = false; goster("Google yönlendirmesi başlatılamadı: " + trHata(error)); }
    });
    butonlar.push(bG);
    const metin = el("input", { type: "text", id: id + "onay", autocomplete: "off", placeholder: "HESABIMI SİL" });
    const bM = el("button", { type: "button", class: "btn-danger", text: "Onay Metniyle Tek Adımda Sil" });
    bM.addEventListener("click", () => {
      if (metin.value.trim().toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/\s+/g, " ") !== "HESABIMI SIL") return goster('Onaylamak için kutuya "HESABIMI SİL" yaz.');
      calistir({ yontem: "onay_metni", onay_metni: metin.value }, "kullanici_paneli", bM);
    });
    butonlar.push(bM);
    kok.appendChild(el("div", { class: "hs-grup" }, [
      el("h4", { text: "Google ile kayıtlı hesap — parola gerekmez" }),
      el("p", { class: "hs-ipucu", text: "Hesabın Google ile açıldığı için parolan yok. Google ile yeniden doğrula ya da onay metnini yazarak tek adımda sil." }),
      bG,
      el("label", { for: id + "onay" }, ["Ya da kutuya ", el("strong", { text: "HESABIMI SİL" }), " yaz"]), metin, bM,
    ]));
  }
  // parola/kod doğrulandıktan sonra ikinci kez confirm sorulmasın diye
  async function calistirOnaysiz(dogrulama, dugme) {
    const eski = dugme.textContent; kilitle(true, { dugme, eski });
    try {
      const { data: { session: s } } = await supabase.auth.getSession();
      const sonuc = await silIstegi(s.access_token, govdeOlustur(dogrulama, kaynakVarsayilan));
      sonucYaz({ makbuz: sonuc.makbuz || null, makbuz_hatasi: sonuc.makbuz_hatasi || null, kismi: !!sonuc.kismi });
      if (!sonuc.kismi) {
        try { await supabase.auth.signOut({ scope: "local" }); } catch (e) { console.warn(e); }
        window.location.assign(VERI_SILME_YOLU + "?sonuc=1");
        return;
      }
      makbuzKartiCiz(kok, sonucOku());
    } catch (err) { goster("Silinemedi: " + trHata(err)); kilitle(false, { dugme, eski }); }
  }

  if (!sg.google && !(sg.eposta && user.email)) kok.appendChild(el("p", { class: "auth-message auth-message--warning", text: "Hesap türün algılanamadı. Lütfen çıkış yapıp yeniden giriş yaptıktan sonra dene." }));
  kok.appendChild(mesaj);
  return true;
}
