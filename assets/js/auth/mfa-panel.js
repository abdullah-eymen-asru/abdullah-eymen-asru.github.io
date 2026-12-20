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
      const f = e("form", "mfa-aal mfa-kodform"); const l = e("label", null, "Devam etmek için authenticator uygulamandaki 6 haneli kodu gir");
      const g = document.createElement("input"); g.type = "text"; g.inputMode = "numeric"; g.autocomplete = "one-time-code"; g.maxLength = 6; g.placeholder = "123456"; g.className = "mfa-kod-girdi";
      const t = e("button", "mfa-btn mfa-btn-birincil", "Doğrula"); t.type = "submit"; const v = e("button", "mfa-btn", "Vazgeç"); v.type = "button";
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
    const a = e("a", "mfa-btn", "İndir (.txt)"); a.href = url; a.download = `2fa-yedek-kodlar-${new Date().toISOString().slice(0, 10)}.txt`;
    const kop = e("button", "mfa-btn", "Kopyala"); kop.type = "button";
    const yaz = e("button", "mfa-btn", "Yazdır"); yaz.type = "button";
    const son = e("button", "mfa-btn mfa-btn-birincil", "Kaydettim, devam"); son.type = "button"; son.disabled = true;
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

  /** QR: yayıncı adına site adresi de eklenir ("Abdullah Eymen Asru (abdullah-eymen-asru.github.io)"); hesap adı e-postadır. Faktör gizli anahtarı aynıdır (doğrulama etkilenmez).
   *  CDN'den QR kütüphanesi yüklenemezse sunucunun ürettiği QR kullanılır. (otpauth protokolü yalnızca yayıncı + hesap adı taşır; başka alan yoktur.) */
  async function qrResmi(totp, eposta) {
    const img = document.createElement("img"); img.alt = "2FA QR kodu"; img.className = "mfa-qr";
    try {
      const yayinci = `${YAYINCI} (${location.hostname})`;
      const uri = `otpauth://totp/${encodeURIComponent(yayinci)}:${encodeURIComponent(eposta || "hesap")}?secret=${encodeURIComponent(totp.secret)}&issuer=${encodeURIComponent(yayinci)}&algorithm=SHA1&digits=6&period=30`;
      const m = await Promise.race([import("https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm"), new Promise((_, r) => setTimeout(() => r(new Error("qr zaman asimi")), 6000))]);
      const qrcode = m.default || m; const q = qrcode(0, "M"); q.addData(uri); q.make();
      img.src = q.createDataURL(6, 3);
    } catch { img.src = totp.qr_code; }
    return img;
  }
  const SITELER = [location.origin, "https://abdullah-eymen-asru.pages.dev"].filter((v, i, a) => a.indexOf(v) === i);

  /** Kurulum arayüzü (ilk kurulum + e-posta değişince etiket yenileme). eskiId verilirse doğrulama sonrası eski faktör silinir. */
  async function kurulumGoster(kur, eposta, { eskiId = null, vazgec, tamam }) {
    kur.hidden = false; kur.replaceChildren(e("p", "muted", "QR hazırlanıyor…"));
    await yarimlariTemizle();
    const adi = `${YAYINCI} · ${eposta || "hesap"} · ${new Date().toISOString().slice(0, 16).replace("T", " ")} · ${Math.random().toString(36).slice(2, 6)}`;
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", issuer: YAYINCI, friendlyName: adi });
    if (error) throw error;
    const img = await qrResmi(data.totp, eposta);
    const kopya = e("button", "mfa-btn", "Anahtarı kopyala"); kopya.type = "button";
    kopya.addEventListener("click", async () => { try { await navigator.clipboard.writeText(data.totp.secret); rapor("Anahtar kopyalandı.", "success"); } catch { rapor("Kopyalanamadı."); } });
    const form = e("form", "mfa-kodform");
    const kod = document.createElement("input"); kod.type = "text"; kod.inputMode = "numeric"; kod.autocomplete = "one-time-code"; kod.maxLength = 6; kod.pattern = "[0-9]{6}"; kod.placeholder = "••••••"; kod.className = "mfa-kod-girdi"; kod.setAttribute("aria-label", "6 haneli doğrulama kodu");
    kod.addEventListener("input", () => { kod.value = kod.value.replace(/\D/g, "").slice(0, 6); });
    const ok = e("button", "mfa-btn mfa-btn-birincil", "Doğrula ve etkinleştir"); ok.type = "submit";
    const vaz = e("button", "mfa-btn", "Vazgeç"); vaz.type = "button";
    form.append(e("label", "mfa-etiket", "Uygulamadaki 6 haneli kod"), kod, e("div", "mfa-eylem", null)); form.lastElementChild.append(ok, vaz);
    const yan = e("div", "mfa-yan"), sol = e("div", "mfa-yan-sol"), sag = e("div", "mfa-yan-sag");
    sol.append(img);
    sag.append(
      e("p", "mfa-adim", `1) Uygulamada “+” ile QR’ı okut. Hesap “${YAYINCI} (${location.hostname})” altında ${eposta || "e-postan"} olarak görünür.`),
      e("p", "mfa-not", `Siteler: ${SITELER.join(" · ")} — aynı hesap iki adreste de geçerli.`),
      e("p", "mfa-not", "QR’ı okutamıyorsan anahtarı elle gir (tür: zamana dayalı):"), e("code", "mfa-sir", data.totp.secret.replace(/(.{4})/g, "$1 ").trim()), kopya,
      e("p", "mfa-adim", "2) Uygulamada görünen kodu yaz:"), form);
    yan.append(sol, sag); kur.replaceChildren(yan); kod.focus();
    vaz.addEventListener("click", async () => { try { await supabase.auth.mfa.unenroll({ factorId: data.id }); } catch { /* yok say */ } vazgec(); });
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (!/^\d{6}$/.test(kod.value.trim())) return rapor("6 haneli kodu eksiksiz gir.");
      ok.disabled = true;
      try {
        const { error: v } = await supabase.auth.mfa.challengeAndVerify({ factorId: data.id, code: kod.value.trim() });
        if (v) throw v;
        if (eskiId) { try { await supabase.auth.mfa.unenroll({ factorId: eskiId }); } catch { /* yok say */ } }
        await tamam(eposta);
      } catch (h) { rapor(mfaHataMetni(h)); ok.disabled = false; }
    });
  }

  function kapaliGorunum(eposta) {
    const kart = e("div", "mfa-kart");
    kart.append(e("p", "mfa-not", "2FA kapalı. Google Authenticator, Microsoft Authenticator, Authy, 1Password vb. bir uygulamayla hesabını ikinci bir kodla koru."));
    const bas = e("button", "mfa-btn mfa-btn-birincil", "2FA’yı etkinleştir"); bas.type = "button";
    const kur = e("div", "mfa-kurulum"); kur.hidden = true;
    kart.append(bas, kur, msg); kok.replaceChildren(kart);
    bas.addEventListener("click", async () => {
      bas.disabled = true; bas.hidden = true;
      try {
        await kurulumGoster(kur, eposta, {
          vazgec: () => ciz(),
          tamam: async (ep) => {
            const { data: kodlar, error: ke } = await supabase.rpc("yedek_kodlar_olustur");
            if (ke || !Array.isArray(kodlar) || !kodlar.length) { rapor("2FA etkinleşti ama yedek kodlar üretilemedi; aşağıdan üret."); return ciz(); }
            const alan = e("div", "mfa-kart"); kok.replaceChildren(e("p", "auth-message auth-message--success", "✓ 2FA etkinleştirildi."), alan);
            kodlariGoster(alan, kodlar, ciz, ep);
          },
        });
      } catch (h) { rapor(mfaHataMetni(h)); bas.disabled = false; bas.hidden = false; kur.hidden = true; }
    });
  }

  async function aktifGorunum(dogrulanmis, eposta) {
    const kart = e("div", "mfa-kart");
    kart.append(e("p", "auth-message auth-message--success", "✓ İki faktörlü doğrulama aktif."));
    // E-POSTA DEĞİŞİNCE: authenticator uygulamasındaki hesap adı telefonda saklıdır (protokol gereği sunucu onu uzaktan değiştiremez). Faktör adı kurulumdaki
    // e-postayı içerir; güncel e-postayla uyuşmuyorsa tek tıkla yeni etiketli QR ile yenileme önerilir (eski faktör doğrulama sonrası otomatik silinir).
    const eskiFaktor = dogrulanmis.find((f) => eposta && !String(f.friendly_name || "").includes(` · ${eposta} · `) && String(f.friendly_name || "").startsWith(`${YAYINCI} · `));
    if (eskiFaktor) {
      const uyari = e("div", "mfa-uyari"); uyari.append(e("p", null, "E-posta adresin değişmiş görünüyor. Authenticator uygulamandaki hesap adı eski kalmış olabilir (uygulamalar etiketi telefonda saklar)."));
      const yen = e("button", "mfa-btn mfa-btn-birincil", "Etiketi güncelle (yeni QR)"); yen.type = "button"; const alanK = e("div", "mfa-kurulum"); alanK.hidden = true;
      yen.addEventListener("click", async () => {
        if (!(await aal2Sagla(dogrulanmis))) return;
        yen.hidden = true;
        try { await kurulumGoster(alanK, eposta, { eskiId: eskiFaktor.id, vazgec: () => ciz(), tamam: async () => { rapor("✔ Authenticator etiketi güncellendi (eski kayıt kaldırıldı). Eski girişi uygulamadan silebilirsin.", "success"); await ciz(); } }); }
        catch (h) { rapor(mfaHataMetni(h)); yen.hidden = false; }
      });
      uyari.append(yen, alanK); kart.append(uyari);
    }
    const liste = e("ul", "mfa-faktorler");
    for (const f of dogrulanmis) {
      const li = e("li"); li.append(e("span", null, `${f.friendly_name || "Authenticator"} — ${new Date(f.created_at).toLocaleDateString("tr-TR")}`));
      const sil = e("button", "mfa-btn mfa-btn-tehlike", "Kaldır"); sil.type = "button";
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
    const yeni = e("button", "mfa-btn mfa-btn-birincil", toplam ? "Yeni kodlar üret (eskiler geçersiz)" : "Yedek kodları üret"); yeni.type = "button";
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
