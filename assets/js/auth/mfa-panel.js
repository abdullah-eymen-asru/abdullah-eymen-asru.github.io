/**
 * assets/js/auth/mfa-panel.js — Panelim › İki Faktörlü Doğrulama (TOTP + yedek kodlar), modern ve kompakt.
 *
 *  • Authenticator'da yayıncı/hesap adı: enroll({ issuer: "Abdullah Eymen Asru" }) → otpauth://totp/Abdullah%20Eymen%20Asru:e-posta?issuer=…
 *    (sunucunun döndürdüğü URI'de issuer yoksa istemci URI'yi düzeltip elle ekleme için gösterir).
 *  • Faktör: ekle / sil; yarım kalan (doğrulanmamış) kayıtlar otomatik temizlenir; çift doğrulanmış faktör listelenir.
 *  • AAL2: faktörü silmek ve kod yenilemek için oturum AAL2 değilse önce 6 haneli kod istenir.
 *  • Yedek kodlar: 8 adet, tek kullanımlık; "Yeni kodlar üret" eski TÜM kodları anında geçersiz kılar (sunucu RPC'si siler);
 *    kodlar yalnızca bir kez gösterilir → .txt indir / kopyala / yazdır.
 *  • Güvenlik: ham innerHTML yok, satır içi stil/işleyici yok (stiller assets/css/panel-onay.css › .mfa-*).
 */
import { onayIste } from "../github-yonetim/onay-penceresi.js";

const YAYINCI = "Abdullah Eymen Asru";
const e = (etiket, sinif, metin) => { const x = document.createElement(etiket); if (sinif) x.className = sinif; if (metin != null) x.textContent = metin; return x; };

export function mfaHataMetni(h) {
  const m = String(h?.message || h || "");
  if (/invalid totp|invalid.*code|code.*invalid|otp/i.test(m)) return "Kod hatalı ya da süresi doldu. Telefonunun saati otomatik ayarlı değilse kodlar kayar: Ayarlar › Tarih ve Saat › Otomatik’i aç, sonra yeni kodla tekrar dene.";
  if (/rate|too many|over_request/i.test(m)) return "Çok fazla deneme yapıldı; birkaç dakika bekleyip tekrar dene.";
  if (/aal2|assurance/i.test(m)) return "Bu işlem için önce 2FA kodunla kimliğini doğrulamalısın.";
  if (/already exists/i.test(m)) return "Yarım kalmış bir kurulum vardı; temizlendi, lütfen tekrar dene.";
  if (/network|fetch/i.test(m)) return "Bağlantı sorunu: internetini kontrol edip tekrar dene.";
  return m || "Bilinmeyen hata";
}

export function mfaPaneliKur(kok, { supabase, showMessage }) {
  if (!kok) return;
  let msg;
  const rapor = (m, tur = "error") => { if (msg) showMessage(msg, m, tur); };

  async function faktorler() {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) throw error;
    const hepsi = data?.all || [...(data?.totp || [])];
    return { dogrulanmis: hepsi.filter((f) => f.factor_type === "totp" && f.status === "verified"), yarim: hepsi.filter((f) => f.factor_type === "totp" && f.status !== "verified") };
  }
  async function yarimlariTemizle() {
    try { const { yarim } = await faktorler(); for (const f of yarim) { try { await supabase.auth.mfa.unenroll({ factorId: f.id }); } catch { /* yok say */ } } } catch { /* yok say */ }
  }

  /** İşlemden önce oturum AAL2 değilse 6 haneli kod ister (faktör silme / kod yenileme). */
  async function aal2Sagla(dogrulanmis) {
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (!dogrulanmis.length || data?.currentLevel === "aal2") return true;
    return new Promise((coz) => {
      const f = e("form", "mfa-aal"); const l = e("label", null, "Devam etmek için authenticator uygulamandaki 6 haneli kodu gir");
      const g = document.createElement("input"); g.type = "text"; g.inputMode = "numeric"; g.autocomplete = "one-time-code"; g.maxLength = 6; g.placeholder = "123456"; g.className = "mfa-kod-girdi";
      const t = e("button", "btn-primary csp-w-auto", "Doğrula"); t.type = "submit"; const v = e("button", "btn-secondary csp-w-auto", "Vazgeç"); v.type = "button";
      f.append(l, g, t, v); kok.prepend(f); g.focus();
      v.addEventListener("click", () => { f.remove(); coz(false); });
      f.addEventListener("submit", async (ev) => {
        ev.preventDefault(); if (!/^\d{6}$/.test(g.value.trim())) return rapor("6 haneli kodu eksiksiz gir.");
        t.disabled = true;
        const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: dogrulanmis[0].id, code: g.value.trim() });
        t.disabled = false;
        if (error) return rapor(mfaHataMetni(error));
        f.remove(); coz(true);
      });
    });
  }

  function kodlariGoster(alan, kodlar, bitti, eposta = "") {
    alan.replaceChildren();
    const dosya = `${YAYINCI} — 2FA Yedek Kodları\nHesap: ${eposta}\nOluşturulma: ${new Date().toLocaleString("tr-TR")}\n\nHer kod YALNIZCA BİR KEZ kullanılabilir. Güvenli bir yerde sakla (şifre yöneticisi, kasa).\nYeni kod üretirsen bu kodların HEPSİ anında geçersiz olur.\n\n${kodlar.join("\n")}\n`;
    const url = URL.createObjectURL(new Blob([dosya], { type: "text/plain;charset=utf-8" }));
    const liste = e("div", "mfa-kodlar"); for (const k of kodlar) liste.append(e("code", null, k));
    const a = e("a", "btn-secondary csp-w-auto", "İndir (.txt)"); a.href = url; a.download = `2fa-yedek-kodlar-${new Date().toISOString().slice(0, 10)}.txt`;
    const kop = e("button", "btn-secondary csp-w-auto", "Kopyala"); kop.type = "button";
    const yaz = e("button", "btn-secondary csp-w-auto", "Yazdır"); yaz.type = "button";
    const son = e("button", "btn-primary csp-w-auto", "Kaydettim, devam"); son.type = "button"; son.disabled = true;
    const not = e("p", "muted mfa-not", "Kodlar yalnızca şimdi gösterilir. Önce indir ya da kopyala; sonra “Kaydettim” açılır.");
    let kaydedildi = () => { son.disabled = false; };
    a.addEventListener("click", kaydedildi);
    kop.addEventListener("click", async () => { try { await navigator.clipboard.writeText(kodlar.join("\n")); not.textContent = "Panoya kopyalandı."; kaydedildi(); } catch { not.textContent = "Kopyalanamadı; kodları elle seçip kopyala ya da indir."; } });
    yaz.addEventListener("click", () => { window.print(); kaydedildi(); });
    son.addEventListener("click", () => { URL.revokeObjectURL(url); bitti(); });
    alan.append(e("p", "auth-message auth-message--success", "Yeni yedek kodların hazır."), liste, e("div", "mfa-eylem", null), not);
    alan.lastElementChild.previousElementSibling; // (düzen için) 
    const eylem = alan.querySelector(".mfa-eylem"); eylem.append(a, kop, yaz, son);
  }

  async function ciz() {
    kok.replaceChildren(e("p", "muted", "Yükleniyor…"));
    let d;
    try { await yarimlariTemizle(); d = await faktorler(); }
    catch (h) { kok.replaceChildren(e("p", "muted", `2FA durumu okunamadı: ${mfaHataMetni(h)}`)); return; }
    const { data: kul } = await supabase.auth.getUser(); const eposta = kul?.user?.email || "";
    msg = e("div", "auth-message"); msg.hidden = true;
    if (d.dogrulanmis.length) return aktifGorunum(d.dogrulanmis, eposta);
    return kapaliGorunum(eposta);
  }

  function kapaliGorunum(eposta) {
    const kart = e("div", "mfa-kart");
    kart.append(e("p", "muted", "2FA kapalı. Google Authenticator, Microsoft Authenticator, Authy, 1Password vb. bir uygulamayla hesabını ikinci bir kodla koru."));
    const bas = e("button", "btn-primary csp-w-auto", "2FA’yı etkinleştir"); bas.type = "button";
    const kur = e("div", "mfa-kurulum"); kur.hidden = true;
    kart.append(bas, kur, msg); kok.replaceChildren(kart);
    bas.addEventListener("click", async () => {
      bas.disabled = true;
      try {
        await yarimlariTemizle();
        const adi = `${YAYINCI} · ${new Date().toISOString().slice(0, 16).replace("T", " ")} · ${Math.random().toString(36).slice(2, 6)}`;
        const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", issuer: YAYINCI, friendlyName: adi });
        if (error) throw error;
        bas.hidden = true; kur.hidden = false;
        const img = document.createElement("img"); img.src = data.totp.qr_code; img.alt = "2FA QR kodu"; img.className = "mfa-qr";
        const sirrin = data.totp.secret.replace(/(.{4})/g, "$1 ").trim();
        const uriKutu = e("code", "mfa-sir", sirrin);
        const kopya = e("button", "btn-secondary csp-w-auto", "Anahtarı kopyala"); kopya.type = "button";
        kopya.addEventListener("click", async () => { try { await navigator.clipboard.writeText(data.totp.secret); rapor("Anahtar kopyalandı.", "success"); } catch { rapor("Kopyalanamadı."); } });
        const form = e("form", "mfa-aal"); const kod = document.createElement("input"); kod.type = "text"; kod.inputMode = "numeric"; kod.autocomplete = "one-time-code"; kod.maxLength = 6; kod.placeholder = "6 haneli kod"; kod.className = "mfa-kod-girdi"; kod.setAttribute("aria-label", "Uygulamadaki 6 haneli kod");
        const ok = e("button", "btn-primary csp-w-auto", "Doğrula ve etkinleştir"); ok.type = "submit";
        const vaz = e("button", "btn-secondary csp-w-auto", "Vazgeç"); vaz.type = "button";
        form.append(kod, ok, vaz);
        const yan = e("div", "mfa-yan"); const sol = e("div", "mfa-yan-sol"); sol.append(img);
        const sag = e("div", "mfa-yan-sag"); sag.append(
          e("p", null, `1) Uygulamada “+” ile QR’ı okut. Hesap “${YAYINCI}” altında ${eposta || "e-postan"} olarak görünür.`),
          e("p", "muted mfa-not", "QR’ı okutamıyorsan anahtarı elle gir (tür: zamana dayalı):"), uriKutu, kopya, e("p", null, "2) Uygulamada görünen 6 haneli kodu yaz:"), form);
        yan.append(sol, sag); kur.replaceChildren(yan);
        vaz.addEventListener("click", async () => { try { await supabase.auth.mfa.unenroll({ factorId: data.id }); } catch { /* yok say */ } ciz(); });
        form.addEventListener("submit", async (ev) => {
          ev.preventDefault();
          if (!/^\d{6}$/.test(kod.value.trim())) return rapor("6 haneli kodu eksiksiz gir.");
          ok.disabled = true;
          try {
            const { error: v } = await supabase.auth.mfa.challengeAndVerify({ factorId: data.id, code: kod.value.trim() });
            if (v) throw v;
            const { data: kodlar, error: ke } = await supabase.rpc("yedek_kodlar_olustur");
            if (ke || !Array.isArray(kodlar) || !kodlar.length) { rapor("2FA etkinleşti ama yedek kodlar üretilemedi; aşağıdan üret."); return ciz(); }
            const alan = e("div", "mfa-kart"); kok.replaceChildren(e("p", "auth-message auth-message--success", "✓ 2FA etkinleştirildi."), alan);
            kodlariGoster(alan, kodlar, ciz, eposta);
          } catch (h) { rapor(mfaHataMetni(h)); ok.disabled = false; }
        });
      } catch (h) { rapor(mfaHataMetni(h)); bas.disabled = false; }
    });
  }

  async function aktifGorunum(dogrulanmis, eposta) {
    const kart = e("div", "mfa-kart");
    kart.append(e("p", "auth-message auth-message--success", "✓ İki faktörlü doğrulama aktif."));
    const liste = e("ul", "mfa-faktorler");
    for (const f of dogrulanmis) {
      const li = e("li"); li.append(e("span", null, `${f.friendly_name || "Authenticator"} — ${new Date(f.created_at).toLocaleDateString("tr-TR")}`));
      const sil = e("button", "btn-danger csp-w-auto", "Kaldır"); sil.type = "button";
      sil.addEventListener("click", async () => {
        if (!(await onayIste({ baslik: "2FA kaldırılsın mı?", tehlikeli: true, ozet: ["− Bu authenticator faktörü silinir", dogrulanmis.length === 1 ? "− Tüm yedek kodların silinir; hesap yalnızca şifreyle korunur" : "~ Diğer faktörlerin çalışmaya devam eder"], onayMetin: "Evet, kaldır" }))) return;
        if (!(await aal2Sagla(dogrulanmis))) return;
        const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id });
        if (error) return rapor(mfaHataMetni(error));
        if (dogrulanmis.length === 1) { try { await supabase.rpc("yedek_kodlar_temizle"); } catch { /* yok say */ } }
        ciz();
      });
      li.append(sil); liste.append(li);
    }
    kart.append(liste);
    const yk = e("div", "mfa-yedek"); yk.append(e("h3", null, "Yedek kodlar"));
    const durum = e("p", "muted", "Yükleniyor…"); yk.append(durum);
    const { data } = await supabase.rpc("yedek_kod_durumu"); const dr = Array.isArray(data) ? data[0] : data;
    const kalan = dr?.kalan ?? 0, toplam = dr?.toplam ?? 0;
    durum.textContent = toplam ? `${kalan} / ${toplam} kod kullanılabilir. Kodlarını kaybettiysen yeni set üret: eskiler anında geçersiz olur.` : "Henüz yedek kod yok. Authenticator’a erişemezsen girişte bu kodlar tek çaredir.";
    const alan = e("div", "mfa-yedek-alan");
    const yeni = e("button", "btn-secondary csp-w-auto", toplam ? "Yeni kodlar üret (eskiler geçersiz)" : "Yedek kodları üret"); yeni.type = "button";
    yeni.addEventListener("click", async () => {
      if (!(await onayIste({ baslik: "Yeni yedek kodlar üretilsin mi?", tehlikeli: !!toplam, ozet: toplam ? ["− Mevcut tüm yedek kodların ANINDA geçersiz olur", "+ 8 yeni tek kullanımlık kod üretilir (yalnızca bir kez gösterilir)", "+ Hatalı deneme sayacı sıfırlanır"] : ["+ 8 tek kullanımlık kod üretilir"], onayMetin: "Evet, üret" }))) return;
      if (!(await aal2Sagla(dogrulanmis))) return;
      yeni.disabled = true;
      const { data: kodlar, error } = await supabase.rpc("yedek_kodlar_olustur");
      yeni.disabled = false;
      if (error || !Array.isArray(kodlar) || !kodlar.length) return rapor(`Kodlar üretilemedi: ${mfaHataMetni(error)}`);
      yeni.hidden = true; durum.hidden = true; kodlariGoster(alan, kodlar, ciz, eposta);
    });
    yk.append(yeni, alan); kart.append(yk, msg); kok.replaceChildren(kart);
  }

  return ciz();
}
