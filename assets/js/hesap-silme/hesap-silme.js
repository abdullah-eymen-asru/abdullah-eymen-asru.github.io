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
 * Tam hesap silme isteği hesabı HEMEN askıya alır (oturumlar kapanır, içerik gizlenir) ve 30 gün içinde iptal edilmezse kalıcı silinir; yalnızca kısmi veri silme anındadır (boş hesap dahil tüm tam silme talepleri 30 gün askıya alınır). Bitince anonim KVKK Silme Makbuzu döner ve indirilebilir.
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
    else if (k === "text") e.textContent = (v === "null" || v === "undefined" || v === "NaN" ? "—" : v);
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
  const { error } = await g.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: veriSilmeUrl() } });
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
const tarihTr = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", dateStyle: "long" }).format(d); };

/** Adım başlığı (dinamik): aşamaya göre "1. Kimlik Doğrulama" · "2. Silinecek Verilerin Onayı" · "3. … Makbuzunuz". */
function adimBasligi(metin) { return el("h2", { class: "hs-adim", text: metin }); }

/** Silme sonrası makbuz indirme kartı (PDF/Yazdır · TXT · JSON). sonuc: { makbuz, makbuz_hatasi, kismi, askida, otomatik_silme_tarihi } */
export function makbuzKartiCiz(kok, sonuc) {
  kok.replaceChildren();
  const m = sonuc?.makbuz;
  const kart = el("section", { class: "silme-sonuc" });
  const baslik = sonuc?.askida ? "3. Hesap Askıya Alındı — Resmi Silme Makbuzunuz" : sonuc?.kismi ? "3. Seçilen Veriler Silindi — Resmi Silme Makbuzunuz" : "3. Hesap Silindi — Resmi Silme Makbuzunuz";
  kart.appendChild(adimBasligi(baslik));
  if (sonuc?.askida) {
    kart.appendChild(el("p", { text: `Hesabın askıya alındı: tüm oturumların kapatıldı ve içeriklerin siteden gizlendi. Hesabın ve verilerin ${tarihTr(sonuc.otomatik_silme_tarihi)} tarihinde (30 gün sonra) otomatik olarak kalıcı silinecek.` }));
    kart.appendChild(el("p", { class: "auth-message auth-message--info", text: "Vazgeçersen bu tarihten önce siteye giriş yapıp \"Silme Talebini İptal Et\" demen yeterli (hesap, e-posta kodu ya da Google ile bu sayfadan da açılır)." }));
  } else {
    kart.appendChild(el("p", { text: sonuc?.kismi ? "Seçtiğin veri grupları kalıcı olarak silindi; hesabın açık kalmaya devam ediyor." : "Tüm oturumların kapatıldı. İşlem geri alınamaz." }));
  }
  if (m) {
    kart.appendChild(el("p", { class: "silme-sonuc-no", text: `Makbuz No: ${m.makbuz_no}` }));
    const tablo = el("dl", { class: "silme-sonuc-ozet" });
    for (const [e, d] of belgeAlanlari(m).filter(([e]) => /Tarihi|Saati|Dilimi|Kaynağı|Türü|Kategoriler|Mührü/.test(e))) { tablo.appendChild(el("dt", { text: e })); tablo.appendChild(el("dd", { text: String(d ?? "—") })); }
    kart.appendChild(tablo);
    if (sonuc.makbuz_epostasi) kart.appendChild(el("p", { class: "silme-sonuc-not", text: "Makbuzun bir kopyası kayıtlı e-posta adresine de gönderildi." }));
    kart.appendChild(el("p", { class: "silme-sonuc-not", text: "Bu KVKK Veri İmha & Silme Makbuzu kişisel veri içermez; işlemin ispatıdır. Şimdi indirip saklamanı öneririz. İleride hak talebinde bulunurken makbuz numaranı, kayıtlı e-posta adresini ve kimlik özetini (kimlik_hash) bildirmen gerekir; belgenin içinde ayrıntılı talimat vardır." }));
    const dugmeler = el("div", { class: "silme-sonuc-dugmeler" });
    for (const [bicim, ad] of [["pdf", "PDF / Yazdır"], ["txt", "TXT (Resmi Tutanak)"], ["json", "JSON"]]) {
      const b = el("button", { type: "button", class: "btn-primary", text: `Makbuzu indir — ${ad}` });
      b.addEventListener("click", () => makbuzDisaAktar([m], bicim).catch((e) => window.alert("İndirilemedi: " + trHata(e))));
      dugmeler.appendChild(b);
    }
    kart.appendChild(dugmeler);
  } else {
    kart.appendChild(el("p", { class: "auth-message auth-message--warning", text: "İşlem tamamlandı ancak makbuz üretilemedi" + (sonuc?.makbuz_hatasi ? ` (${sonuc.makbuz_hatasi})` : "") + ". Gerekirse info@ adresine yazarak makbuz talep edebilirsin." }));
  }
  kart.appendChild(el("p", {}, [el("a", { href: "/", text: "← Ana sayfaya dön" })]));
  kok.appendChild(kart);
}

/** Hesap askıdayken (30 gün) gösterilen "Silme Talebini İptal Et" kartı. */
function askidaKartiCiz(kok, durum, user) {
  kok.replaceChildren();
  const kart = el("section", { class: "silme-sonuc" });
  kart.appendChild(adimBasligi("Hesabın silinmek üzere askıda"));
  if (!durum.kendi_talebi) {
    kart.appendChild(el("p", { class: "auth-message auth-message--warning", text: "Hesabın Site Sahibi tarafından silinmek üzere işaretlendi; bu talebi buradan iptal edemezsin. Bilgi için info@ adresine yazabilirsin." }));
    kok.appendChild(kart); return;
  }
  kart.appendChild(el("p", { text: `Hesabın ${durum.otomatik_silme_tarihi ? tarihTr(durum.otomatik_silme_tarihi) : "30 gün içinde"} tarihinde kalıcı silinecek${durum.kalan_gun != null ? ` (${durum.kalan_gun} gün kaldı)` : ""}. O zamana kadar içeriklerin siteden gizli kalır.` }));
  kart.appendChild(el("p", { class: "hs-ipucu", text: `Giriş yapılmış hesap: ${user.email || "(e-posta yok)"}. Vazgeçtiysen aşağıdaki düğmeyle talebi iptal edebilirsin; hesabın ve içeriklerin olduğu gibi geri gelir.` }));
  const iptal = el("button", { type: "button", class: "btn-primary", text: "Silme Talebini İptal Et" });
  const mesaj = el("div", { class: "auth-message", hidden: true, role: "alert" });
  iptal.addEventListener("click", async () => {
    iptal.disabled = true; mesaj.hidden = true;
    const { error } = await supabase.rpc("hesap_silme_talebimi_iptal_et");
    if (error) { iptal.disabled = false; mesaj.textContent = "İptal edilemedi: " + trHata(error); mesaj.className = "auth-message auth-message--error"; mesaj.hidden = false; return; }
    kart.replaceChildren(adimBasligi("Silme talebin iptal edildi"), el("p", { text: "Hesabın yeniden aktif; içeriklerin yeniden görünür." }), el("p", {}, [el("a", { href: "/panel/dashboard.html", text: "Panele git →" })]));
  });
  kart.appendChild(iptal); kart.appendChild(mesaj);
  kok.appendChild(kart);
}

/** Erişim belirtecinden kimlik doğrulama yöntemleri (amr): oauth | password | otp … */
function jwtAmr(token) {
  try {
    const yuk = JSON.parse(atob(String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return (yuk.amr || []).map((x) => String(x.method || x)).filter(Boolean);
  } catch { return []; }
}

/* ------------------------------ form ------------------------------ */
const GRUPLAR = [
  ["listeler", "Listelerim ve erişim/indirme kayıtlarım"],
  ["yorumlar_notlar", "Yorumlarım ve notlarım (not ekleri dahil)"],
  ["r2_dosyalari", "Yüklediğim dosyalar ve akademik PDF'lerim (R2)"],
];

const ROL_ADLARI = { owner: "Site Sahibi", admin: "Yönetici", manager: "İçerik Sorumlusu", editor: "Yazar", special_user: "Özel Üye", user: "Üye", demo: "Demo" };

/** Üye bazlı kapsam taraması (migration 0168). Başarısızsa (migration yok / ağ) null döner; form sayısız, sabit liste ile çalışır. */
async function kapsamTara() {
  try {
    const { data, error } = await supabase.rpc("hesap_silme_kapsam_taramasi");
    if (error || !data || !Array.isArray(data.gruplar)) return null;
    return data;
  } catch { return null; }
}

/** Tıklanabilir "ne silinir?" kutusu. g verilirse yalnızca o grubun öğeleri; gruplar verilirse hepsi (tam silme özeti). CSP: yalnızca DOM API. */
function detayKutusu(g, baslik, gruplar = null) {
  const liste = gruplar || (g ? [g] : []);
  const kutu = el("details", { class: "hs-detay" }, [el("summary", { text: baslik })]);
  if (!liste.length) {
    kutu.appendChild(el("p", { class: "hs-ipucu", text: "Bu hesap için ayrıntılı döküm alınamadı; seçtiğin kategorideki tüm kayıtların silinir." }));
    return kutu;
  }
  for (const grup of liste) {
    if (gruplar) kutu.appendChild(el("h4", { class: "hs-detay-baslik", text: grup.ad }));
    const ul = el("ul", { class: "hs-detay-liste" });
    for (const o of grup.ogeler || []) {
      const sayi = o.adet == null ? "" : o.adet === 0 ? "kayıt yok" : `${o.adet} kayıt`;
      ul.appendChild(el("li", {}, [
        el("span", { class: "hs-detay-ad" }, [el("strong", { text: o.ad }), sayi ? el("span", { class: "hs-adet" + (o.adet === 0 ? " hs-adet-bos" : ""), text: sayi }) : null]),
        o.aciklama ? el("span", { class: "hs-ipucu", text: o.aciklama }) : null,
        o.not ? el("span", { class: "hs-detay-not", text: o.not }) : null,
      ]));
    }
    if (!(grup.ogeler || []).length) ul.appendChild(el("li", { class: "hs-ipucu", text: "Bu rol ve hesap için bu kategoride silinecek kayıt bulunmuyor." }));
    kutu.appendChild(ul);
  }
  return kutu;
}

/**
 * kok içine TEK BİRLEŞİK silme akışını kurar (çift kutu yok):
 *   Adım 1 — Kimlik Doğrulama: birincil yöntem oturum türüne göre (Google ile girdiysen Google; e-posta ile girdiysen parola);
 *            başarısız/erişilemezse yedek: "Alternatif E-posta Doğrulama Kodu Gönder".
 *   Adım 2 — Silinecek Verilerin Onayı: tam hesap (30 gün askıya alma) ya da yalnız seçilen veriler (hemen).
 *   Adım 3 — Makbuz kartı (makbuzKartiCiz).
 * ayarlar: { kaynak: "kullanici_paneli"|"google_play_web", yonetici: bool }. Oturum yoksa false döner.
 */
export async function silmeFormuKur(kok, ayarlar = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) return false;
  const user = session.user;
  const sg = saglayiciBilgisi(user);

  // Hesap zaten askıdaysa (30 gün): iptal kartı
  try {
    const { data: d } = await supabase.rpc("hesap_silme_durumum");
    if (d?.bekliyor) { askidaKartiCiz(kok, d, user); return true; }
  } catch (e) { console.warn("Silme durumu okunamadı:", e); }

  const kaynakVarsayilan = ayarlar.kaynak || "kullanici_paneli";
  const bekleyen = bekleyenOku();
  const tazeGeri = !!bekleyen && Date.now() - (bekleyen.t || 0) < 15 * 60 * 1000 && (bekleyen.kullanici == null || bekleyen.kullanici === user.id);
  const id = "hs" + Math.random().toString(36).slice(2, 7);

  const mesaj = el("div", { class: "auth-message", hidden: true, role: "alert" });
  const goster = (t, tip = "error") => { mesaj.textContent = t; mesaj.className = `auth-message auth-message--${tip}`; mesaj.hidden = false; };

  // Birincil yöntem: bu oturumu açtığın yöntem (amr); belirsizse sağlayıcılara göre.
  const amr = jwtAmr(session.access_token);
  const epostaVar = sg.eposta && !!user.email;
  const birincil = sg.sadeceGoogle ? "google" : (amr.includes("oauth") && sg.google) ? "google" : epostaVar ? "eposta" : sg.google ? "google" : null;

  /* ---------------- ADIM 2: silinecek verilerin onayı ---------------- */
  const adim2 = async (dogrulama, kaynak) => {
    kok.replaceChildren(el("p", { class: "muted", text: "Hesabındaki veriler taranıyor…" }));
    mesaj.hidden = true;
    const tarama = await kapsamTara();
    // Üye bazlı kapsam: sunucu (hesap_silme_kapsam_taramasi) rolüne + Yetki Ayarları'na + hesabındaki gerçek kayıtlara bakarak hazırlar.
    const gruplarSunucu = new Map((tarama?.gruplar || []).map((g) => [g.anahtar, g]));
    const rolAd = tarama?.rol ? (ROL_ADLARI[tarama.rol] || tarama.rol) : null;
    // Tek anahtar: KAPALI = tüm hesap (30 gün askı), AÇIK = hesap kalsın, yalnızca seçilen veriler hemen silinsin
    const modKismi = el("input", { type: "checkbox", class: "ui-surgu", id: id + "kismi", role: "switch", "data-ui-sessiz": "1" });
    const kutular = GRUPLAR.map(([k, ad]) => {
      const g = gruplarSunucu.get(k);
      const c = el("input", { type: "checkbox", class: "ui-surgu", id: `${id}-${k}`, value: k, role: "switch", "data-ui-sessiz": "1" });
      const bos = !!g && g.toplam === 0;
      const rozet = g ? el("span", { class: "hs-adet" + (bos ? " hs-adet-bos" : ""), text: bos ? "kayıt yok" : `${g.toplam} kayıt` }) : null;
      const satir = el("div", { class: "hs-secenek-kutu" }, [
        el("label", { class: "hs-surgu-satir", for: c.id }, [c, el("span", { class: "hs-surgu-metin" }, [el("strong", { text: ad }), rozet])]),
        detayKutusu(g, "Neler silinir?"),
      ]);
      return [k, c, satir];
    });
    const kismiAlan = el("div", { class: "hs-kismi", hidden: true }, kutular.map((x) => x[2]));
    const tamDetay = detayKutusu(null, "Hesabımı tamamen silersem tam olarak neler silinir?", [...gruplarSunucu.values()]);
    const bilgi = el("p", { class: "auth-message auth-message--info" });
    const bOnay = el("button", { type: "button", class: "btn-danger", text: "Silme Talebini Onayla" });
    const guncelle = () => {
      kismiAlan.hidden = !modKismi.checked;
      tamDetay.hidden = modKismi.checked;
      bilgi.textContent = modKismi.checked
        ? "Seçtiğin veriler HEMEN ve geri döndürülemez biçimde silinir; hesabın açık kalır."
        : "Hesabın hemen askıya alınır: tüm oturumların kapanır ve içeriklerin siteden gizlenir. 30 gün içinde giriş yapıp \"Silme Talebini İptal Et\" diyebilirsin; süre dolunca hesabın ve tüm verilerin (R2 dosyaları dahil) otomatik olarak kalıcı silinir.";
      bOnay.textContent = modKismi.checked ? "Seçili Verileri Şimdi Sil" : "Hesabımı Askıya Al ve 30 Gün Sonra Sil";
    };
    modKismi.addEventListener("change", guncelle);
    if (bekleyen?.mod === "kismi") { modKismi.checked = true; for (const [k, c] of kutular) c.checked = !!bekleyen.kapsam?.[k]; }
    guncelle();

    bOnay.addEventListener("click", async () => {
      const kismi = modKismi.checked;
      if (kismi && !kutular.some(([, c]) => c.checked)) return goster("Silinecek en az bir veri grubu seç.");
      const soru = !kismi && ayarlar.yonetici
        ? "DİKKAT: Bu bir YÖNETİCİ hesabı. Silersen ve başka yönetici yoksa siteyi yönetecek kimse kalmaz. Devam edilsin mi?"
        : kismi ? "Seçtiğin veriler HEMEN ve geri döndürülemez biçimde silinecek. Emin misin?"
        : "Hesabın askıya alınacak ve 30 gün sonra kalıcı silinecek. Emin misin?";
      if (!window.confirm(soru)) return;
      const eski = bOnay.textContent; bOnay.disabled = true; bOnay.textContent = "İşleniyor…"; mesaj.hidden = true;
      try {
        const { data: { session: s } } = await supabase.auth.getSession();
        if (!s) throw new Error("Oturum bulunamadı. Lütfen yeniden giriş yap.");
        const kapsam = Object.fromEntries(kutular.map(([k, c]) => [k, c.checked]));
        const sonuc = await silIstegi(s.access_token, { mod: kismi ? "kismi" : "tam", kapsam: kismi ? kapsam : undefined, dogrulama, kaynak });
        bekleyenYaz(null);
        // Not metinleri ve kasa D1'de: "Yorumlarım ve notlarım" seçildiyse oradan da silinir (tam silmede günlük temizlik yapar).
        if (sonuc.kismi && kapsam.yorumlar_notlar) {
          const { d1 } = await import("../core/d1-veri.js");
          const d1Hata = (await d1.from("notlar").delete()).error || (await d1.from("not_ek_kayitlari").delete()).error;
          if (d1Hata) window.alert(`Diğer veriler silindi ancak not metinleri silinemedi: ${d1Hata.message}. Notlarım sayfasından silebilir ya da işlemi tekrarlayabilirsin.`);
        }
        sonucYaz({ makbuz: sonuc.makbuz || null, makbuz_hatasi: sonuc.makbuz_hatasi || null, kismi: !!sonuc.kismi, askida: !!sonuc.askida, makbuz_epostasi: !!sonuc.makbuz_epostasi, otomatik_silme_tarihi: sonuc.otomatik_silme_tarihi || null });
        if (!sonuc.kismi) {
          try { await supabase.auth.signOut({ scope: "local" }); } catch (e) { console.warn("Oturum zaten kapatıldı:", e); }
          window.location.assign(VERI_SILME_YOLU + "?sonuc=1");
          return;
        }
        makbuzKartiCiz(kok, sonucOku());
      } catch (err) {
        if (err.yeniden_dogrula) { adim1("Doğrulama süresi doldu, kimliğini yeniden doğrula."); return; }
        goster("İşlem yapılamadı: " + trHata(err));
        bOnay.disabled = false; bOnay.textContent = eski;
      }
    });

    kok.appendChild(adimBasligi("2. Silinecek Verilerin Onayı"));
    kok.appendChild(el("p", { class: "auth-message auth-message--success", text: "Kimliğin doğrulandı. Ne silmek istediğini seç ve onayla." }));
    kok.appendChild(el("fieldset", { class: "hs-grup" }, [
      el("legend", { text: "Ne silmek istiyorsun?" }),
      rolAd ? el("p", { class: "hs-rol-not" }, ["Rolün: ", el("strong", { text: rolAd }), ". Liste, rolüne ve Yetki Ayarları'ndaki özelliklere göre hazırlandı; sayılar hesabındaki gerçek kayıtlardır."]) : null,
      el("label", { class: "hs-surgu-satir hs-mod", for: id + "kismi" }, [modKismi, el("span", { class: "hs-surgu-metin" }, [el("strong", { text: "Hesabımı kapatmadan yalnızca seçtiğim verileri sil" }), el("span", { class: "hs-ipucu", text: "Kapalıyken: tüm hesabın ve verilerin silinir (30 gün askı, sonra kalıcı)." })])]),
      kismiAlan,
      tamDetay,
    ]));
    kok.appendChild(bilgi);
    kok.appendChild(bOnay);
    kok.appendChild(mesaj);
  };

  /* ---------------- ADIM 1: kimlik doğrulama (tek birleşik kart) ---------------- */
  const adim1 = (uyari) => {
    kok.replaceChildren();
    mesaj.hidden = true;
    const kart = el("section", { class: "hs-grup hs-kart" });
    kart.appendChild(adimBasligi("1. Kimlik Doğrulama"));
    const butonlar = [];
    const kilit = (k) => butonlar.forEach((b) => { b.disabled = k; });
    const devam = (dogrulama, kaynak) => adim2(dogrulama, kaynak || kaynakVarsayilan);

    // Birincil yöntem
    if (birincil === "google") {
      kart.appendChild(el("p", { class: "hs-ipucu", text: "Google ile giriş yaptığın için parola gerekmez. Kimliğini Google ile yeniden doğrula." }));
      const bG = el("button", { type: "button", class: "btn-danger", text: "Google ile Kimliğimi Doğrula" });
      bG.addEventListener("click", async () => {
        bekleyenYaz({ mod: "tam", kapsam: {}, yontem: "google_oauth", kaynak: "google_oauth", kullanici: user.id, t: Date.now() });
        kilit(true);
        const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: veriSilmeUrl(), queryParams: { prompt: "select_account" } } });
        if (error) { bekleyenYaz(null); kilit(false); goster("Google yönlendirmesi başlatılamadı: " + trHata(error)); }
      });
      butonlar.push(bG); kart.appendChild(bG);
      if (sg.sadeceGoogle) {
        const metin = el("input", { type: "text", class: "hs-girdi", id: id + "onay", autocomplete: "off", placeholder: "HESABIMI SİL" });
        const bM = el("button", { type: "button", class: "btn-secondary", text: "Onay Metniyle Devam Et" });
        bM.addEventListener("click", () => {
          if (onayMetniNormal(metin.value) !== "HESABIMI SIL") return goster('Devam etmek için kutuya "HESABIMI SİL" yaz.');
          devam({ yontem: "onay_metni", onay_metni: metin.value }, "kullanici_paneli");
        });
        butonlar.push(bM);
        kart.appendChild(el("div", { class: "hs-alt" }, [el("label", { for: id + "onay" }, ["Ya da kutuya ", el("strong", { text: "HESABIMI SİL" }), " yaz"]), metin, bM]));
      }
    } else if (birincil === "eposta") {
      const parola = el("input", { type: "password", class: "hs-girdi hs-parola-girdi", id: id + "parola", autocomplete: "current-password", placeholder: "Parolan" });
      // Göz (göster/gizle) düğmesini BİLİNÇLİ OLARAK burada eklemiyoruz: site genelindeki assets/js/auth/sifre-goster.js
      // her type="password" alanını zaten otomatik sarıp göz düğmesi ekler (giriş sayfasıyla aynı bileşen).
      // Burada ikinci bir düğme eklemek üst üste binen çift göze yol açıyordu.
      const bP = el("button", { type: "button", class: "btn-danger", text: "Parolamı Doğrula ve Devam Et" });
      bP.addEventListener("click", async () => {
        if (!parola.value) return goster("Parolanı yaz.");
        kilit(true); mesaj.hidden = true;
        const h = await parolaDogrula(user.email, parola.value);
        kilit(false);
        if (h) return goster("Parola doğrulanamadı: " + trHata(new Error(h)) + ' Parolanı hatırlamıyorsan aşağıdaki "Alternatif E-posta Doğrulama Kodu" yolunu kullan.');
        parola.value = "";
        devam({ yontem: "parola" });
      });
      butonlar.push(bP);
      kart.appendChild(el("label", { for: id + "parola", text: "Parolan" }));
      kart.appendChild(el("div", { class: "hs-parola-kutu" }, [parola]));
      kart.appendChild(bP);
    }

    // Yedek: alternatif e-posta doğrulama kodu
    if (user.email) {
      const kod = el("input", { type: "text", class: "hs-girdi", id: id + "kod", inputmode: "numeric", autocomplete: "one-time-code", placeholder: "E-postana gelen kod", hidden: true });
      const bKod = el("button", { type: "button", class: "btn-danger", text: "Kodu Doğrula ve Devam Et", hidden: true });
      const bGonder = el("button", { type: "button", class: "btn-secondary", text: "Alternatif E-posta Doğrulama Kodu Gönder" });
      bGonder.addEventListener("click", async () => {
        kilit(true); mesaj.hidden = true;
        const h = await kodGonder(user.email);
        kilit(false);
        if (h) return goster("Kod gönderilemedi: " + trHata(new Error(h)));
        kod.hidden = false; bKod.hidden = false; kod.focus();
        goster(`"Hesap ve Veri Silme Doğrulama Kodunuz" konulu e-posta ${user.email} adresine gönderildi (spam klasörünü de kontrol et).`, "success");
      });
      bKod.addEventListener("click", async () => {
        if (!kod.value.trim()) return goster("E-postana gelen kodu yaz.");
        kilit(true); mesaj.hidden = true;
        const h = await kodDogrula(user.email, kod.value);
        kilit(false);
        if (h) return goster("Kod doğrulanamadı: " + trHata(new Error(h)));
        devam({ yontem: "eposta_otp" });
      });
      butonlar.push(bGonder, bKod);
      kart.appendChild(el("div", { class: "hs-alt" }, [
        el("p", { class: "hs-ipucu", text: birincil === "google" ? "Google hesabına şu an erişemiyorsan:" : "Parolanı hatırlamıyorsan ya da başarısız olduysa:" }),
        bGonder, kod, bKod,
      ]));
    }

    if (!birincil && !user.email) kart.appendChild(el("p", { class: "auth-message auth-message--warning", text: "Hesap türün algılanamadı. Lütfen çıkış yapıp yeniden giriş yaptıktan sonra dene." }));
    kok.appendChild(kart);
    kok.appendChild(mesaj);
    if (uyari) goster(uyari, "warning");
  };

  if (tazeGeri) adim2({ yontem: bekleyen.yontem || "google_oauth" }, bekleyen.kaynak || "google_oauth");
  else adim1();
  return true;
}

/** "hesabımı sil" / "HESABIMI SİL" → "HESABIMI SIL" (Türkçe İ/I farkından bağımsız). */
function onayMetniNormal(s) { return String(s ?? "").trim().toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/\s+/g, " "); }
