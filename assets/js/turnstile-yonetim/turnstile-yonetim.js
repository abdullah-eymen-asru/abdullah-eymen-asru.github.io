/*
 * assets/js/turnstile-yonetim/turnstile-yonetim.js — Kontrol Merkezi › "Turnstile Güvenliği" (yalnızca Site Sahibi + Admin görür).
 * Veri: public.turnstile_ayarlari (0157) + public.turnstile_olay_gecmisi (0159). Okuma/yazma YALNIZCA RPC'lerle yapılır;
 * yetki veritabanında doğrulanır (ayar: owner/admin · geçmişi SİLME: yalnızca owner). Bu dosya yalnızca arayüzdür.
 * Zamanlama UTC'dir; yanında yerel karşılığı gösterilir. innerHTML YOK, satır içi stil YOK (CSP).
 */
import { supabase } from "../core/supabase-client.js";
import { hata as trHata } from "../core/hata-metni.js";
import { sayiKisa, sayiTam } from "../core/sayi-bicim.js";

const KOK_ID = "ts-yonetim-kok";
const MODULLER = [
  ["mod_giris", "Giriş yap"],
  ["mod_kayit", "Kayıt ol"],
  ["mod_sifre_sifirlama", "Şifre sıfırlama"],
  ["mod_dogrulama", "Doğrulama kodu / maili"],
  ["mod_diger", "Diğer (Notlarım parola sınaması — görünmez; kapatırsan Notlarım kilidi açılamaz)"],
];
const ALAN_ADI = { kalkan: "Bot Kalkanı", giris: "Giriş", kayit: "Kayıt", sifre_sifirlama: "Şifre sıfırlama", dogrulama: "Doğrulama", diger: "Diğer", hesap_sorgu: "Hesabım var mı? (Veri sorgu)" };
const SONUC_ADI = { gecti: "geçti", engellendi: "engellendi", hata: "hata" };
/** Olay nedenleri (migration 0160): kısa kod → okunur Türkçe. */
const NEDEN_METNI = {
  worker_url_yok: "Worker adresi tanımlı değil (turnstile_worker_url)", dogrulanamadi: "Token doğrulanamadı", sure_doldu: "Doğrulama süresi doldu",
  ulasilamadi: "Doğrulama servisine ulaşılamadı", host: "İzinli olmayan alan adı", yapilandirma: "Worker'da TURNSTILE_SECRET eksik", cok_istek: "Çok fazla deneme",
  betik_yuklenemedi: "Turnstile betiği yüklenemedi (engelleyici / CSP)", kutu_hatasi: "Doğrulama kutusu hata verdi", supabase_reddetti: "Supabase captcha'yı reddetti",
  token_yok: "Doğrulama kodu alınamadı", diger: "Başka bir neden",
};
const SURE_SECENEKLERI = [["60", "1 saat"], ["360", "6 saat"], ["720", "12 saat"], ["1440", "24 saat"]];
/** Worker (Management API eşitleme) hata kodları → Türkçe. */
const WORKER_HATA = {
  oturum_yok: "Oturum bulunamadı. Yeniden giriş yap.", oturum_gecersiz: "Oturumun geçersiz. Yeniden giriş yap.", yetkisiz: "Bu işlem için Site Sahibi veya Admin olmalısın.",
  yonetim_yapilandirma: "Worker'da SUPABASE_MANAGEMENT_TOKEN, SUPABASE_PROJECT_REF, SUPABASE_URL veya SUPABASE_ANON_KEY secret'ı eksik (rehber/04 › turnstile-dogrulama-worker).",
  yonetim_yetki: "Supabase Management token'ı geçersiz ya da yetkisiz.", proje_yok: "SUPABASE_PROJECT_REF ile proje bulunamadı.",
  captcha_ayari_eksik: "Supabase captcha ayarını kabul etmedi (sağlayıcı/secret eksik olabilir).", alan_yok: "Supabase yanıtında captcha alanı bulunamadı.",
  cok_istek: "Çok fazla istek. Biraz bekle.", zaman_asimi: "Supabase geç yanıt verdi.", origin: "Bu alan adından yönetim isteği yapılamaz.", ulasilamadi: "Worker'a ulaşılamadı.",
  yonetim_hatasi: "Supabase Management API hata verdi.", yapilandirma: "Worker yapılandırması eksik.",
};
const pad = (n) => String(n).padStart(2, "0");

function el(t, o = {}, ...cocuklar) {
  const e = document.createElement(t);
  for (const [k, v] of Object.entries(o)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v; else if (k === "text") e.textContent = (v === "null" || v === "undefined" || v === "NaN" ? "—" : v); else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of cocuklar) if (c != null) e.append(c);
  return e;
}
/** Sürgülü anahtar satırı: solda ad (+ kısa not), sağda sürgü. */
function surgu(id, etiket, aciklama) {
  const girdi = el("input", { type: "checkbox", id, class: "ui-surgu", "data-ui-sessiz": true, role: "switch" });
  const satir = el("label", { class: "ts-surgu-satir", for: id }, el("span", { class: "ts-surgu-metin" }, el("strong", { text: etiket }), aciklama ? el("small", { class: "muted", text: aciklama }) : null), girdi);
  return { girdi, satir };
}
/** Hap (pill) seçici: gerçek radyo düğmeleri (klavye/ekran okuyucu uyumlu), görünüm kart/hap. */
function hapSecici(ad, secenekler, deger, degisti) {
  const kap = el("div", { class: "ts-hap-grup", role: "radiogroup" });
  const girdiler = {};
  for (const [v, metin, not] of secenekler) {
    const g = el("input", { type: "radio", name: ad, id: `${ad}-${v}`, value: v, class: "ts-hap-girdi" });
    g.checked = v === deger;
    g.addEventListener("change", () => degisti && degisti(v));
    girdiler[v] = g;
    kap.append(el("label", { class: "ts-hap", for: `${ad}-${v}` }, g, el("span", { class: "ts-hap-metin" }, el("strong", { text: metin }), not ? el("small", { text: not }) : null)));
  }
  return { kap, deger: () => Object.keys(girdiler).find((k) => girdiler[k].checked), ayarla: (v) => { if (girdiler[v]) girdiler[v].checked = true; }, kilitle: (k) => { for (const g of Object.values(girdiler)) g.disabled = k; kap.classList.toggle("ts-kilitli", k); } };
}
/** ISO (UTC) → <input type=datetime-local> değeri (UTC bileşenleriyle; tarayıcı saat dilimi UYGULANMAZ). */
function utcYerel(iso) { if (!iso) return ""; const d = new Date(iso); if (Number.isNaN(d.getTime())) return ""; return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; }
function utcIso(v) { return v ? `${v}:00Z` : null; }
/** Geçersiz/boş tarihte hata fırlatmaz. */
function utcMetin(iso) { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "—" : d.toISOString().slice(0, 16).replace("T", " "); }
function saniyeli(ms) { const d = new Date(ms); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`; }
function yerelKarsilik(iso) { try { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short" }); } catch { return ""; } }
function yerelSaniyeli(ms) { try { return new Date(ms).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }); } catch { return ""; } }
/** "HH:MM" (UTC) → bugünün yerel saat karşılığı. */
function saatYerel(hhmm) { if (!/^\d{2}:\d{2}/.test(hhmm || "")) return ""; const [h, m] = hhmm.split(":").map(Number); const d = new Date(); d.setUTCHours(h, m, 0, 0); return d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }); }

/** "2 dk önce · 28 Kas 21:17" */
function goreliZaman(iso) {
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return "—";
  const sn = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  const g = sn < 45 ? "az önce" : sn < 3600 ? `${Math.round(sn / 60)} dk önce` : sn < 86400 ? `${Math.round(sn / 3600)} sa önce` : `${Math.round(sn / 86400)} gün önce`;
  let tam = ""; try { tam = d.toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); } catch { tam = d.toISOString().slice(0, 16); }
  return `${g} · ${tam}`;
}
/** Silme/kaydetme hatasının GERÇEK nedenini net Türkçe göster (ham ayrıntı konsola da yazılır). */
function silmeHatasi(h) {
  try { console.error("Turnstile geçmiş işlemi hatası:", h); } catch { /* yok say */ }
  const m = String(h?.message || ""), k = String(h?.code || ""), hepsi = `${k} ${m}`;
  if (/\b42501\b|yalnızca site sahibi/i.test(hepsi)) return "Geçmişi yalnızca Site Sahibi silebilir.";
  if (/requires a where clause/i.test(hepsi)) return "Veritabanı WHERE'siz toplu silmeyi reddetti (pg_safeupdate). Supabase SQL Editor'de 0160 dosyasını çalıştırıp tekrar dene.";
  if (/PGRST202|\b42883\b|could not find the function|schema cache/i.test(hepsi)) return "Silme fonksiyonu veritabanında yok ya da imzası uyuşmuyor. 0159 ve 0160 SQL dosyalarını sırayla çalıştır.";
  if (/jwt|not authenticated|invalid refresh/i.test(hepsi)) return "Oturumun süresi dolmuş. Yeniden giriş yap.";
  if (/failed to fetch|networkerror|load failed/i.test(hepsi)) return "Bağlantı kurulamadı. İnternetini kontrol edip tekrar dene.";
  const kisa = (m || k || "bilinmeyen hata").slice(0, 160);
  return `Geçmiş silinemedi. Neden: ${kisa}`;
}
function workerUrl() { try { return document.querySelector('meta[name="turnstile-worker"]')?.content?.trim().replace(/\/+$/, "") || ""; } catch { return ""; } }
/** Worker yönetim uç noktası (Supabase captcha eşitleme). JWT gönderilir; yetkiyi Worker veritabanında doğrular. */
async function workerYonetim(yontem, govde) {
  const taban = workerUrl();
  if (!taban) return { ok: false, hata: "worker_url_yok" };
  const jeton = (await supabase.auth.getSession()).data?.session?.access_token;
  if (!jeton) return { ok: false, hata: "oturum_yok" };
  const kd = new AbortController(); const z = setTimeout(() => kd.abort(), 15000);
  try {
    const r = await fetch(`${taban}/supabase-captcha`, { method: yontem, headers: { Authorization: `Bearer ${jeton}`, ...(govde ? { "Content-Type": "application/json" } : {}) }, body: govde ? JSON.stringify(govde) : undefined, signal: kd.signal, cache: "no-store" });
    return await r.json().catch(() => ({ ok: false, hata: "ulasilamadi" }));
  } catch { return { ok: false, hata: "ulasilamadi" }; } finally { clearTimeout(z); }
}
const workerHataMetni = (k) => (k === "worker_url_yok" ? "_config.yml içinde turnstile_worker_url tanımlı değil." : WORKER_HATA[k] || "Eşitleme yapılamadı.");

async function benimRolum() {
  try {
    const uid = (await supabase.auth.getSession()).data?.session?.user?.id;
    if (!uid) return null;
    return (await supabase.from("profiles").select("role").eq("id", uid).maybeSingle()).data?.role || null;
  } catch { return null; }
}

async function kur() {
  const kok = document.getElementById(KOK_ID);
  if (!kok || kok.dataset.kuruldu) return;
  kok.dataset.kuruldu = "1";
  kok.replaceChildren(el("p", { class: "muted", text: "Yükleniyor…" }));

  let a;
  try {
    const { data, error } = await supabase.rpc("turnstile_ayar_getir");
    if (error) throw error;
    if (!data) throw new Error("Ayar okunamadı.");
    a = data;
  } catch (h) {
    const yok = /does not exist|42883|PGRST202|schema cache/i.test(String(h?.message || "") + String(h?.code || ""));
    const yetkisiz = h?.code === "42501" || /yetkin yok/i.test(String(h?.message || ""));
    kok.replaceChildren(el("p", { class: "auth-message error", text: yok ? "Bu özellik henüz kurulmamış. Veritabanı güncellemesini (0157) çalıştır." : yetkisiz ? "Bu sekmeye erişimin Site Sahibi tarafından kapatılmış (Yetki Ayarları › Turnstile Güvenliği Sekmesi)." : trHata(h, "Ayarlar okunamadı.") }));
    return;
  }
  const sahipMi = (await benimRolum()) === "owner";   // yalnızca arayüz; silme yetkisini asıl veritabanı denetler

  const durum = el("div", { class: "auth-message", role: "status", hidden: true });
  const bildir = (m, hataMi = false) => { durum.textContent = m; durum.hidden = !m; durum.className = `auth-message${hataMi ? " error" : ""}`; };

  // --- Üst özet
  const ozetKutu = el("p", { class: "ts-ozet-satir", role: "status" });
  const ozetGuncelle = (x) => { ozetKutu.textContent = `Koruma şu an ${x.etkin_simdi ? "AKTİF" : "PASİF"} · Bot Kalkanı ${x.kalkan_acik ? "AÇIK" : "kapalı"}`; };
  ozetGuncelle(a);

  // --- Genel
  const ana = surgu("ts-acik", "Turnstile koruması", "Kapalıysa hiçbir yerde doğrulama istenmez.");
  ana.girdi.checked = !!a.acik;
  const modulSurgu = {};
  const modulKutu = el("div", { class: "ts-moduller" });
  for (const [k, ad] of MODULLER) { const s = surgu(`ts-${k}`, ad); s.girdi.checked = !!a[k]; modulSurgu[k] = s.girdi; modulKutu.append(s.satir); }
  // "Hesabım Var mı? / Veri Sorgu" modülü (migration 0186): kendi RPC'siyle anında kaydedilir; ayrıca hem sayfa (widget) hem Edge Function (hesap-var-mi) bu ayara uyar.
  const hsSurgu = surgu("ts-hesap-sorgu", "Hesabım Var mı? / Veri Sorgu (/hesap/hesabim-var-mi.html)", "Kapalıyken sorgu sayfasında Turnstile gösterilmez ve sunucu belirteç istemez; açıkken zorunlu doğrular (TURNSTILE_SECRET gerekir).");
  const hsDurum = el("p", { class: "muted", role: "status" });
  try { const { data } = await supabase.rpc("turnstile_durum_getir"); hsSurgu.girdi.checked = data?.hesap_sorgu_ham !== false; } catch { hsSurgu.girdi.checked = true; }
  hsSurgu.girdi.addEventListener("change", async () => {
    hsSurgu.girdi.disabled = true; hsDurum.textContent = "";
    try {
      const { error } = await supabase.rpc("hesap_sorgu_turnstile_ayarla", { p_acik: hsSurgu.girdi.checked });
      if (error) throw error;
      try { localStorage.removeItem("aea_ts_durum_v1"); } catch { /* yok say */ }
      hsDurum.textContent = "Kaydedildi ✓";
    } catch (h) { hsSurgu.girdi.checked = !hsSurgu.girdi.checked; hsDurum.textContent = /does not exist|PGRST202|schema cache|42883/i.test(String(h?.message || "")) ? "Önce 0186_hesap_sorgu_makbuzlari_ac_kapa_turnstile_modulu.sql dosyasını Supabase'de çalıştır." : trHata(h, "Kaydedilemedi."); }
    finally { hsSurgu.girdi.disabled = false; }
  });
  modulKutu.append(hsSurgu.satir, hsDurum);
  const modulGuncelle = () => { for (const g of Object.values(modulSurgu)) g.disabled = !ana.girdi.checked; modulKutu.classList.toggle("ts-kilitli", !ana.girdi.checked); };
  ana.girdi.addEventListener("change", modulGuncelle); modulGuncelle();

  // --- Zamanlama: sunucu UTC saati + yenile
  let fark = new Date(a.sunucu_utc).getTime() - Date.now();
  if (Number.isNaN(fark)) fark = 0;
  const saatDeger = el("strong", { class: "ts-saat-deger", id: "ts-sunucu-saat", text: "—" });
  const saatYerelEl = el("span", { class: "ts-saat-yerel muted", id: "ts-yerel-saat" });
  const saatDurum = el("span", { class: "ts-saat-durum muted", role: "status" });
  const saatCiz = () => { const t = Date.now() + fark; saatDeger.textContent = `${saniyeli(t)} UTC`; saatYerelEl.textContent = `Senin saatin: ${yerelSaniyeli(t)}`; };
  saatCiz();
  const zamanlayici = setInterval(() => { if (!kok.isConnected) { clearInterval(zamanlayici); return; } saatCiz(); }, 1000);
  const saatYenile = el("button", { type: "button", id: "ts-saat-yenile", class: "ts-ikincil-btn", text: "Saati Yenile" });
  saatYenile.addEventListener("click", async () => {
    saatYenile.disabled = true; saatYenile.classList.add("ui-yukleniyor"); saatDurum.textContent = "";
    try {
      const { data, error } = await supabase.rpc("turnstile_durum_getir");   // herkese açık hafif RPC; sunucu saatini döndürür
      if (error) throw error;
      const t = new Date(data?.sunucu_utc).getTime();
      if (Number.isNaN(t)) throw new Error("Sunucu saati okunamadı.");
      fark = t - Date.now(); saatCiz(); saatDurum.textContent = "Güncellendi ✓";
    } catch (h) { saatDurum.textContent = trHata(h, "Saat yenilenemedi."); }
    finally { saatYenile.disabled = false; saatYenile.classList.remove("ui-yukleniyor"); }
  });
  const saatKutu = el("div", { class: "ts-saat" },
    el("div", { class: "ts-saat-ust" }, el("span", { class: "ts-saat-etiket", text: "Sunucu saati" }), saatDeger, saatYerelEl),
    el("div", { class: "ts-saat-alt" }, saatYenile, saatDurum));
  const utcAciklama = el("p", { class: "ts-yardim", text: "UTC, dünya standart saatidir. Türkiye saati (UTC+3) bundan 3 saat ileridedir; örneğin UTC 12:00 = TR 15:00." });

  // --- Zamanlama: plan
  const bas = el("input", { type: "datetime-local", id: "ts-plan-bas", class: "ts-girdi", value: utcYerel(a.plan_baslangic) });
  const bit = el("input", { type: "datetime-local", id: "ts-plan-bit", class: "ts-girdi", value: utcYerel(a.plan_bitis) });
  const gBas = el("input", { type: "time", id: "ts-gun-bas", class: "ts-girdi", value: (a.gunluk_baslangic || "").slice(0, 5) });
  const gBit = el("input", { type: "time", id: "ts-gun-bit", class: "ts-girdi", value: (a.gunluk_bitis || "").slice(0, 5) });
  const basYerel = el("small", { class: "muted" }), bitYerel = el("small", { class: "muted" }), gBasYerel = el("small", { class: "muted" }), gBitYerel = el("small", { class: "muted" });
  const alan = (etiket, girdi, yerel) => el("div", { class: "ts-alan" }, el("label", { for: girdi.id, text: etiket }), girdi, yerel);
  const aralikKutu = el("div", { class: "ts-plan-alan" }, alan("Başlangıç (UTC)", bas, basYerel), alan("Bitiş (UTC)", bit, bitYerel));
  const gunlukKutu = el("div", { class: "ts-plan-alan" }, alan("Başlangıç saati (UTC)", gBas, gBasYerel), alan("Bitiş saati (UTC)", gBit, gBitYerel));
  const etkiBaslik = el("p", { class: "ts-alt-baslik", text: "Bu zaman diliminde koruma:" });
  const planGuncelle = () => {
    const t = plan.deger();
    aralikKutu.hidden = t !== "aralik"; gunlukKutu.hidden = t !== "gunluk"; etki.kap.hidden = etkiBaslik.hidden = t === "surekli";
    basYerel.textContent = bas.value ? `= Senin saatin: ${yerelKarsilik(utcIso(bas.value))}` : "";
    bitYerel.textContent = bit.value ? `= Senin saatin: ${yerelKarsilik(utcIso(bit.value))}` : "";
    gBasYerel.textContent = gBas.value ? `= Senin saatin: ${saatYerel(gBas.value)}` : "";
    gBitYerel.textContent = gBit.value ? `= Senin saatin: ${saatYerel(gBit.value)}` : "";
  };
  const plan = hapSecici("ts-plan-tur", [["surekli", "Süresiz", "Hep böyle kalsın"], ["aralik", "Tarih aralığı", "Belirli iki tarih arası"], ["gunluk", "Her gün", "Belirli saatler arası"]], a.plan_tur, planGuncelle);
  const etki = hapSecici("ts-plan-etki", [["aktif", "Açık olsun", "Dışında kapalı"], ["pasif", "Kapalı olsun", "Dışında açık"]], a.plan_etki, planGuncelle);
  for (const g of [bas, bit, gBas, gBit]) g.addEventListener("input", planGuncelle);
  planGuncelle();

  // --- Ek güvenlik
  const hata = hapSecici("ts-hata-modu", [["acik", "Siteye izin ver", "Cloudflare'e ulaşılamazsa"], ["kapali", "Engelle", "Cloudflare'e ulaşılamazsa"]], a.hata_modu);

  // --- KVKK: geçmiş saklama süresi (ham IP saklanmaz; maskeli IP + tuzlanmış hash)
  const kvkkSecici = hapSecici("ts-kvkk-gun", [["30", "30 gün", "En kısa"], ["90", "90 gün", "Önerilen"], ["180", "180 gün", "En uzun"]], String(a.kvkk_saklama_gun || 90));
  const kvkkNot = el("p", { class: "ts-yardim", text: "KVKK: ham IP adresi hiçbir yerde saklanmaz; yalnızca maskeli IP (192.168.1.***) ve tuzlanmış SHA-256 özeti tutulur. Süresi dolan kayıtlar otomatik silinir." });

  // --- Bot Kalkanı (iki kademeli)
  const kalkan = surgu("ts-kalkan", "Bot Kalkanı", "Herkese önce doğrulama ekranı gösterir. Normalde kapalı kalsın.");
  kalkan.girdi.checked = !!a.kalkan_acik;
  const dkSecenek = SURE_SECENEKLERI.some(([v]) => Number(v) === Number(a.dogrulama_dk)) ? SURE_SECENEKLERI : [...SURE_SECENEKLERI, [String(a.dogrulama_dk), `${a.dogrulama_dk} dk`]];
  const sureSecici = hapSecici("ts-kalkan-sure", dkSecenek, String(a.dogrulama_dk));
  const sureBaslik = el("p", { class: "ts-alt-baslik", text: "Doğrulanan kişiye ne kadar süre tekrar sorulmasın?" });
  const modSecici = hapSecici("ts-kalkan-modu", [
    ["akilli", "Akıllı hatırlama", "Önerilen · bir kez doğrula, seçilen süre boyunca hatırla"],
    ["sert", "Çok sert koruma", "Acil durum · her sayfada yeniden doğrula, hiçbir şey hatırlanmaz"]], a.kalkan_modu || "akilli", () => kalkanGuncelle());
  const modBaslik = el("p", { class: "ts-alt-baslik", text: "Koruma seviyesi" });
  // Alan bazlı kalkan: seçili olmayan alanda kalkan hiç tetiklenmez (istemci karar verir → Worker kotası harcanmaz)
  const alanSecici = hapSecici("ts-kalkan-alan", [
    ["tumu", "Her iki site", "github.io + pages.dev"], ["sadece_github", "Yalnızca github.io", "pages.dev'de kalkan çalışmaz"], ["sadece_pages", "Yalnızca pages.dev", "github.io'da kalkan çalışmaz"]], a.kalkan_hedef_alan || "tumu");
  const alanBaslik = el("p", { class: "ts-alt-baslik", text: "Kalkan hangi alan adında çalışsın?" });
  const alanNot = el("p", { class: "ts-yardim", text: "Seçili olmayan alan adında ziyaretçiye doğrulama ekranı gösterilmez ve Worker'a istek gitmez (kota harcanmaz)." });
  const sertNot = el("p", { class: "ts-yardim ts-uyari", text: "Çok sert modda her sayfa görüntülemesi Worker'a bir istek gönderir (ücretsiz plan: günde 100.000). Yalnızca saldırı sırasında aç." });
  const kalkanGuncelle = () => {
    const acik = kalkan.girdi.checked, sert = modSecici.deger() === "sert";
    modBaslik.hidden = modSecici.kap.hidden = !acik;
    sureBaslik.hidden = sureSecici.kap.hidden = !acik || sert;
    alanBaslik.hidden = alanSecici.kap.hidden = alanNot.hidden = !acik;
    sertNot.hidden = !acik || !sert;
  };
  kalkan.girdi.addEventListener("change", kalkanGuncelle); kalkanGuncelle();

  // --- Supabase captcha eşitleme (Worker → Supabase Management API)
  const esitDurum = el("p", { class: "ts-yardim", role: "status", id: "ts-esit-durum", text: "Bu bölüm açılınca Supabase captcha durumu okunur." });
  const esitBtn = el("button", { type: "button", id: "ts-esit-btn", class: "ts-ikincil-btn", text: "Şimdi Eşitle" });
  const esitYaz = (o) => {
    if (!o?.ok) { esitDurum.textContent = `Eşitleme durumu okunamadı: ${workerHataMetni(o?.hata)}`; esitDurum.classList.add("ts-uyari"); return; }
    esitDurum.classList.remove("ts-uyari");
    esitDurum.textContent = `Supabase captcha şu an ${o.supabase_acik ? "AÇIK" : "KAPALI"} · Kontrol Merkezi'ne göre ${o.istenen ? "AÇIK" : "KAPALI"} olmalı · ${o.eslesiyor ? "✓ eşleşiyor" : "⚠ eşleşmiyor (Şimdi Eşitle'ye bas)"}`;
  };
  const esitOku = async () => { esitDurum.textContent = "Okunuyor…"; esitYaz(await workerYonetim("GET")); };
  esitBtn.addEventListener("click", async () => {
    esitBtn.disabled = true; esitBtn.classList.add("ui-yukleniyor");
    try { esitYaz(await workerYonetim("POST", { islem: "esitle" })); } finally { esitBtn.disabled = false; esitBtn.classList.remove("ui-yukleniyor"); }
  });

  // --- Kaydet (büyük birincil buton)
  const kaydet = el("button", { type: "button", id: "ts-kaydet", class: "ts-kaydet", text: "Kaydet" });
  kaydet.addEventListener("click", async () => {
    if (kalkan.girdi.checked && !a.kalkan_acik && !window.confirm("Bot Kalkanı açılınca tüm ziyaretçiler önce doğrulama ekranını görür. Açılsın mı?")) return;
    if (kalkan.girdi.checked && modSecici.deger() === "sert" && !(a.kalkan_acik && a.kalkan_modu === "sert") && !window.confirm("Çok sert modda her sayfada yeniden doğrulama istenir ve her sayfa görüntülemesi Worker kotasından düşer. Açılsın mı?")) return;
    const dk = Number(sureSecici.deger());
    if (!Number.isInteger(dk) || dk < 1 || dk > 1440) { bildir("Süre 1 ile 1440 dakika arasında olmalı.", true); return; }
    const t = plan.deger();
    if (t === "aralik" && (!bas.value || !bit.value)) { bildir("Başlangıç ve bitiş tarihini seç.", true); return; }
    if (t === "aralik" && bit.value <= bas.value) { bildir("Bitiş, başlangıçtan sonra olmalı.", true); return; }
    if (t === "gunluk" && (!gBas.value || !gBit.value || gBas.value === gBit.value)) { bildir("Farklı bir başlangıç ve bitiş saati seç.", true); return; }
    const p = {
      acik: ana.girdi.checked, plan_tur: t, plan_etki: etki.deger(),
      plan_baslangic: utcIso(bas.value), plan_bitis: utcIso(bit.value), gunluk_baslangic: gBas.value || null, gunluk_bitis: gBit.value || null,
      hata_modu: hata.deger(), dogrulama_dk: dk, kalkan_acik: kalkan.girdi.checked, kalkan_modu: modSecici.deger(), kalkan_hedef_alan: alanSecici.deger(), kvkk_saklama_gun: Number(kvkkSecici.deger()),
    };
    for (const [k, g] of Object.entries(modulSurgu)) p[k] = g.checked;
    kaydet.disabled = true; kaydet.classList.add("ui-yukleniyor"); bildir("");
    try {
      const { data, error } = await supabase.rpc("turnstile_ayar_kaydet", { p });
      if (error) throw error;
      a = data; ozetGuncelle(a);
      try { localStorage.removeItem("aea_ts_durum_v1"); } catch { /* yok say */ }   // bu tarayıcının önbelleğini hemen tazele
      bildir("Kaydedildi. Ziyaretçilere en geç 5 dakikada yansır.");
      if (workerUrl()) {   // Supabase captcha'sını yeni duruma eşitle (başarısızlık kaydı bozmaz)
        const e = await workerYonetim("POST", { islem: "esitle" }); esitYaz(e);
        bildir(e?.ok ? `Kaydedildi. Supabase captcha ${e.supabase_acik ? "AÇIK" : "KAPALI" }${e.degisti ? " (şimdi güncellendi)" : ""}. Ziyaretçilere en geç 5 dakikada yansır.` : `Kaydedildi, ancak Supabase captcha eşitlenemedi: ${workerHataMetni(e?.hata)}`, !e?.ok);
      }
    } catch (h) { bildir(trHata(h, "Kaydedilemedi."), true); }
    finally { kaydet.disabled = false; kaydet.classList.remove("ui-yukleniyor"); }
  });

  // --- Son durum / olay geçmişi (özet kutuları + filtre çubuğu + kendi içinde kaydırmalı zaman çizelgesi)
  const ozetListe = el("div", { class: "ts-ozet" });
  const gecmisKutu = el("div", { class: "ts-gecmis" });
  const gecmisDurum = el("p", { class: "muted", role: "status" });
  let tumSatirlar = [], toplamKayit = 0;
  let satirlar = [];                       // filtrelenmiş
  const secimler = new Map();              // id → checkbox
  const tumunuSec = el("input", { type: "checkbox", id: "ts-gecmis-tumu", class: "ts-kutu" });
  const silSecili = el("button", { type: "button", id: "ts-gecmis-sil", class: "ts-tehlike-btn", text: "Seçilenleri Sil" });
  const silHepsi = el("button", { type: "button", id: "ts-gecmis-temizle", class: "ts-tehlike-btn ts-tehlike-dolu", text: "Tüm Geçmişi Temizle" });
  const secilenIdler = () => [...secimler.entries()].filter(([, k]) => k.checked).map(([id]) => id);
  const secimGuncelle = () => { const n = secilenIdler().length; silSecili.disabled = n === 0; silSecili.textContent = n ? `Seçilenleri Sil (${n})` : "Seçilenleri Sil"; tumunuSec.checked = satirlar.length > 0 && n === satirlar.length; tumunuSec.indeterminate = n > 0 && n < satirlar.length; };
  tumunuSec.addEventListener("change", () => { for (const k of secimler.values()) k.checked = tumunuSec.checked; secimGuncelle(); });

  // Filtreler
  const fTarih = hapSecici("ts-f-tarih", [["bugun", "Bugün"], ["7", "Son 7 gün"], ["30", "Son 30 gün"], ["tumu", "Tümü"]], "tumu", () => { fBas.value = fBit.value = ""; filtreUygula(); });
  const fTur = hapSecici("ts-f-tur", [["tumu", "Tümü"], ["giris", "Giriş"], ["kalkan", "Bot Kalkanı"], ["hata", "Sadece hatalar"]], "tumu", () => filtreUygula());
  fTarih.kap.classList.add("ts-hap-kucuk"); fTur.kap.classList.add("ts-hap-kucuk");
  const fBas = el("input", { type: "date", id: "ts-f-bas", class: "ts-girdi", "aria-label": "Başlangıç tarihi" });
  const fBit = el("input", { type: "date", id: "ts-f-bit", class: "ts-girdi", "aria-label": "Bitiş tarihi" });
  const ozelTarih = () => { if (fBas.value || fBit.value) { fTarih.ayarla("__yok__"); for (const g of fTarih.kap.querySelectorAll("input")) g.checked = false; } filtreUygula(); };
  fBas.addEventListener("change", ozelTarih); fBit.addEventListener("change", ozelTarih);
  const filtreCubugu = el("div", { class: "ts-filtre" },
    el("div", { class: "ts-filtre-satir" }, el("span", { class: "ts-filtre-etiket", text: "Tarih" }), fTarih.kap),
    el("div", { class: "ts-filtre-satir ts-filtre-ozel" }, el("span", { class: "ts-filtre-etiket", text: "Aralık" }), fBas, el("span", { class: "muted", text: "–" }), fBit),
    el("div", { class: "ts-filtre-satir" }, el("span", { class: "ts-filtre-etiket", text: "Tür" }), fTur.kap));
  const sayiEtiket = el("p", { class: "muted ts-sayi-etiket", role: "status" });

  function filtreUygula() {
    const t = fTarih.deger(), tur = fTur.deger();
    const simdi = new Date(); const gunBasi = new Date(simdi.getFullYear(), simdi.getMonth(), simdi.getDate()).getTime();
    let alt = -Infinity, ust = Infinity;
    if (fBas.value || fBit.value) { if (fBas.value) alt = new Date(`${fBas.value}T00:00:00`).getTime(); if (fBit.value) ust = new Date(`${fBit.value}T23:59:59.999`).getTime(); }
    else if (t === "bugun") alt = gunBasi; else if (t === "7") alt = gunBasi - 6 * 86400000; else if (t === "30") alt = gunBasi - 29 * 86400000;
    satirlar = tumSatirlar.filter((s) => {
      const z = new Date(s.zaman).getTime();
      if (z < alt || z > ust) return false;
      if (tur === "giris") return s.tur !== "kalkan";
      if (tur === "kalkan") return s.tur === "kalkan";
      if (tur === "hata") return s.sonuc !== "gecti";
      return true;
    });
    gecmisCiz();
  }

  function gecmisCiz() {
    secimler.clear();
    sayiEtiket.textContent = tumSatirlar.length ? `${satirlar.length} kayıt gösteriliyor${toplamKayit > tumSatirlar.length ? ` (son ${tumSatirlar.length} / toplam ${toplamKayit})` : ""}` : "";
    if (!satirlar.length) {
      gecmisKutu.replaceChildren(el("p", { class: "muted ts-bos", text: tumSatirlar.length ? "Bu filtreyle eşleşen kayıt yok." : "Kayıtlı olay yok." }));
      silSecili.hidden = !sahipMi; silHepsi.hidden = !sahipMi || !tumSatirlar.length; secimGuncelle(); return;
    }
    const liste = el("ul", { class: "ts-gecmis-liste ts-zaman-cizelgesi" });
    for (const s of satirlar) {
      const k = el("input", { type: "checkbox", class: "ts-kutu", "aria-label": "Bu kaydı seç", "data-id": s.id });
      k.addEventListener("change", secimGuncelle); secimler.set(s.id, k);
      const neden = s.sonuc === "gecti" ? "Doğrulama başarılı" : s.neden ? (NEDEN_METNI[s.neden] || s.neden) : "Neden kaydedilmemiş (eski kayıt)";
      const baslik = el("div", { class: "ts-olay-ust" }, el("strong", { text: ALAN_ADI[s.tur] || s.tur }), el("span", { class: `ts-rozet ts-rozet-${s.sonuc}`, text: SONUC_ADI[s.sonuc] || s.sonuc }),
        s.site ? el("span", { class: "ts-site-rozet", text: s.site }) : null);
      const satirD = (e, d) => (d == null || d === "" ? null : el("div", { class: "ts-detay-satir" }, el("dt", { text: e }), el("dd", { text: String(d) })));
      const konum = [s.ulke, s.sehir, s.bolge].filter(Boolean).join(" / ");
      const detay = el("details", { class: "ts-detay" }, el("summary", { text: "Detayları Gör" }),
        el("dl", { class: "ts-detay-liste" },
          satirD("Kullanıcı", s.anonim ? "Anonim (giriş yapmamış)" : (s.kullanici_ad || (s.kullanici ? `Kimlik ${s.kullanici}…` : "—"))),
          satirD("IP (maskeli)", s.ip_maske), satirD("IP özeti (SHA-256, tuzlu)", s.ip_hash ? `${s.ip_hash.slice(0, 16)}…` : null),
          satirD("Ülke / Şehir / Bölge", konum), satirD("Servis sağlayıcı (ISP)", s.isp), satirD("ASN", s.asn ? `AS${s.asn}` : null),
          satirD("Turnstile action", s.action), satirD("Doğrulama zamanı (challenge_ts)", s.challenge_ts ? utcMetin(s.challenge_ts) + " UTC" : null),
          satirD("Cloudflare Ray ID", s.cf_ray), satirD("Tarayıcı / İşletim sistemi", [s.tarayici, s.os].filter(Boolean).join(" · ")), satirD("Kaynak site", s.site),
          el("p", { class: "ts-yardim", text: "Bu kayıt KVKK uyarınca yalnızca maskeli IP ve özet içerir; kayıtlar ayarlanan saklama süresi sonunda otomatik silinir." })));
      liste.append(el("li", { class: `ts-gecmis-satir ts-olay ts-olay-${s.sonuc}` }, sahipMi ? k : null, el("span", { class: "ts-nokta", "aria-hidden": "true" }),
        el("div", { class: "ts-olay-govde" }, baslik, el("div", { class: "ts-olay-neden", text: neden }), el("small", { class: "muted", text: goreliZaman(s.zaman) }), detay)));
    }
    const ust = sahipMi ? el("label", { class: "ts-tumu", for: "ts-gecmis-tumu" }, tumunuSec, el("span", { text: "Tümünü Seç" })) : null;
    gecmisKutu.replaceChildren(...[ust, liste].filter(Boolean));
    silSecili.hidden = silHepsi.hidden = !sahipMi; secimGuncelle();
  }

  const kutucuk = (etiket, deger, ton) => el("div", { class: `ts-istatistik ts-istatistik-${ton}` }, el("span", { class: "ts-istatistik-sayi", title: /^\d+$/.test(String(deger)) ? sayiTam(deger) : null, text: /^\d+$/.test(String(deger)) ? sayiKisa(deger) : deger }), el("span", { class: "ts-istatistik-etiket", text: etiket }));
  async function ozetYukle() {
    try {
      const [oz, gc] = await Promise.all([supabase.rpc("turnstile_ozet"), supabase.rpc("turnstile_gecmis_listele", { p_limit: 500 })]);
      if (oz.error) throw oz.error;
      const data = oz.data || {};
      const hafta = data.son7gun || [];
      const topla = (f) => hafta.filter(f).reduce((n, x) => n + Number(x.adet || 0), 0);
      const son = data.son_olay_zamani ? goreliZaman(data.son_olay_zamani) : "Henüz yok";
      const sonTur = ALAN_ADI[String(data.son_olay_turu || "").split(":")[0]];
      ozetListe.replaceChildren(el("div", { class: "ts-istatistikler" },
        kutucuk("Başarılı doğrulama (7 gün)", String(topla((x) => x.sonuc === "gecti")), "iyi"),
        kutucuk("Engellenen / hatalı (7 gün)", String(topla((x) => x.sonuc !== "gecti")), "kotu"),
        kutucuk(sonTur ? `Son olay · ${sonTur}` : "Son olay", son, "notr")));
      if (gc.error) {
        const yok = /does not exist|42883|PGRST202|schema cache/i.test(String(gc.error.message || "") + String(gc.error.code || ""));
        gecmisKutu.replaceChildren(el("p", { class: "muted", text: yok ? "Olay geçmişi için veritabanı güncellemesini (0159 ve 0160) çalıştır." : trHata(gc.error, "Geçmiş okunamadı.") }));
        silSecili.hidden = silHepsi.hidden = true;
      } else { tumSatirlar = gc.data?.satirlar || []; toplamKayit = Number(gc.data?.toplam) || tumSatirlar.length; filtreUygula(); }
    } catch (h) { ozetListe.replaceChildren(el("p", { class: "muted", text: trHata(h, "Özet okunamadı.") })); }
  }
  async function sil(rpc, arg, onay) {
    if (!sahipMi) return;
    if (!window.confirm(onay)) return;
    silSecili.disabled = silHepsi.disabled = true; gecmisDurum.textContent = ""; gecmisDurum.classList.remove("ts-uyari");
    try {
      const { data, error } = await supabase.rpc(rpc, arg || {});
      if (error) throw error;
      gecmisDurum.textContent = `${Number(data) || 0} kayıt silindi.`;
      await ozetYukle();
    } catch (h) { gecmisDurum.textContent = silmeHatasi(h); gecmisDurum.classList.add("ts-uyari"); }
    finally { silHepsi.disabled = false; secimGuncelle(); }
  }
  silSecili.addEventListener("click", () => { const idler = secilenIdler(); if (idler.length) sil("turnstile_gecmis_sil", { p_idler: idler }, `${idler.length} kayıt silinsin mi? Geri alınamaz.`); });
  silHepsi.addEventListener("click", () => sil("turnstile_gecmis_temizle", {}, "Tüm geçmiş ve sayaçlar silinsin mi? Geri alınamaz."));
  const yenile = el("button", { type: "button", class: "ts-ikincil-btn", text: "Yenile" });
  yenile.addEventListener("click", ozetYukle);
  silSecili.hidden = silHepsi.hidden = true;

  // --- Alan adı bazlı açma/kapama (migration 0182): github.io ve pages.dev için AYRI
  let alanAyar = {};
  try { const { data } = await supabase.rpc("turnstile_durum_getir"); alanAyar = data?.alan_ayar || {}; } catch { /* 0182 yoksa boş kalır */ }
  const ALAN_MODUL = [["giris", "Giriş yap"], ["kayit", "Kayıt ol"], ["sifre_sifirlama", "Şifre sıfırlama"], ["dogrulama", "Doğrulama kodu / maili"], ["diger", "Diğer (ör. Notlar parolası)"], ["hesap_sorgu", "Hesabım Var mı? / Veri Sorgu (/hesap/hesabim-var-mi.html)"]];
  const alanBloklari = {};
  const alanKutular = [["github", "github.io", "Siteyi github.io adresinden açanlar"], ["pages", "pages.dev", "Siteyi Cloudflare Pages (pages.dev) adresinden açanlar"]].map(([anahtar, ad, aciklama]) => {
    const e = alanAyar[anahtar] || {};
    const ustSurgu = surgu(`ts-alan-${anahtar}`, `${ad}: Turnstile açık`, aciklama);
    ustSurgu.girdi.checked = e.acik !== false;
    const alt = {};
    const altKutu = el("div", { class: "ts-moduller" });
    for (const [k, etiket] of ALAN_MODUL) { const g = surgu(`ts-alan-${anahtar}-${k}`, etiket); g.girdi.checked = e.moduller?.[k] !== false; alt[k] = g.girdi; altKutu.append(g.satir); }
    const kilit = () => { for (const g of Object.values(alt)) g.disabled = !ustSurgu.girdi.checked; altKutu.classList.toggle("ts-kilitli", !ustSurgu.girdi.checked); };
    ustSurgu.girdi.addEventListener("change", kilit); kilit();
    alanBloklari[anahtar] = { ust: ustSurgu.girdi, alt };
    return el("div", { class: "ts-alan-blok" }, el("h4", { class: "ts-alan-baslik", text: ad }), ustSurgu.satir, altKutu);
  });
  const alanKaydet = el("button", { type: "button", class: "ts-birincil-btn", text: "💾 Alan adı ayarlarını kaydet" });
  const alanDurum = el("p", { class: "muted", role: "status" });
  alanKaydet.addEventListener("click", async () => {
    alanKaydet.disabled = true; alanDurum.textContent = "";
    try {
      const p = {};
      for (const [k, b] of Object.entries(alanBloklari)) { p[k] = { acik: b.ust.checked, moduller: Object.fromEntries(Object.entries(b.alt).map(([m, g]) => [m, g.checked])) }; }
      const { error } = await supabase.rpc("turnstile_alan_ayar_kaydet", { p });
      if (error) throw error;
      try { localStorage.removeItem("aea_ts_durum_v1"); } catch { /* yok say */ }
      alanDurum.textContent = "Kaydedildi ✓ Ziyaretçilere en geç 5 dakikada yansır.";
    } catch (h) { alanDurum.textContent = /does not exist|PGRST202|schema cache|42883/i.test(String(h?.message || "")) ? "Önce 0182_turnstile_alan_adi_ayarlari.sql dosyasını Supabase'de çalıştır." : trHata(h, "Kaydedilemedi."); }
    finally { alanKaydet.disabled = false; }
  });
  const alanBolumu = [
    el("p", { class: "ts-yardim", text: "Her alan adı için Turnstile'ı ayrı ayrı aç/kapat. Örnek: github.io'da giriş ve kayıt açık kalsın, pages.dev'de tamamen kapalı olsun. Burada KAPALI olan yerde o alan adındaki ziyaretçiye hiç doğrulama sorulmaz. Üstteki genel ayar kapalıysa burası açık olsa da doğrulama istenmez (bu bölüm yalnızca kısıtlar)." }),
    el("div", { class: "ts-alan-kolonlar" }, ...alanKutular), el("div", { class: "ts-alan-eylem" }, alanKaydet, alanDurum),
    el("p", { class: "ts-yardim", text: "Önemli: Supabase captcha ayarı tüm siteler için TEK anahtardır (alan adına göre ayrılamaz). Supabase'te Captcha AÇIK iken Turnstile'ı kapattığın alan adında girişler 'captcha gerekli' diye reddedilir. Bir alan adında girişi doğrulamasız bırakacaksan Supabase › Authentication › Attack Protection'da Captcha'yı da kapatman gerekir (bu kararı sen vermelisin; sistem bunu senin yerine otomatik kapatmaz)." }),
  ];

  const bolum = (baslik, ...icerik) => el("details", { class: "ui-cekmece", open: baslik === "Genel" || baslik === "Zamanlama" }, el("summary", { text: baslik }), el("div", { class: "ui-cekmece-icerik" }, ...icerik));
  kok.replaceChildren(
    ozetKutu,
    el("p", { class: "ts-yardim", text: "Not: Giriş ve kayıt doğrulamasını Supabase yapar. Tam kapatmak için Supabase › Authentication › Attack Protection'da Captcha'yı da kapat." }),
    bolum("Genel", ana.satir, modulKutu),
    bolum("Zamanlama", saatKutu, utcAciklama, el("p", { class: "ts-alt-baslik", text: "Koruma ne zaman çalışsın?" }), plan.kap, etkiBaslik, etki.kap, aralikKutu, gunlukKutu),
    bolum("Ek güvenlik", el("p", { class: "ts-alt-baslik", text: "Cloudflare'e ulaşılamazsa ne olsun?" }), hata.kap, el("p", { class: "ts-alt-baslik", text: "Geçmiş kayıtları ne kadar saklansın? (KVKK)" }), kvkkSecici.kap, kvkkNot),
    bolum("Alan adı ayarları (github.io / pages.dev)", ...alanBolumu),
    bolum("Bot Kalkanı", kalkan.satir, modBaslik, modSecici.kap, sureBaslik, sureSecici.kap, sertNot, alanBaslik, alanSecici.kap, alanNot, el("p", { class: "ts-yardim", text: "Çalışması için _config.yml içinde turnstile_worker_url dolu olmalı." })),
    bolum("Supabase eşitleme", el("p", { class: "ts-yardim", text: "Giriş/kayıt doğrulamasını Supabase yapar (Worker'a istek gitmez). Bu ayar açılıp kapanınca ya da zamanlanmış saat gelince Worker, Supabase'in captcha ayarını otomatik eşitler." }), esitDurum, el("div", { class: "ts-gecmis-aksiyon" }, esitBtn)),
    bolum("Son durum ve geçmiş", ozetListe, filtreCubugu, sayiEtiket, gecmisKutu, el("div", { class: "ts-gecmis-aksiyon" }, silSecili, silHepsi, yenile),
      gecmisDurum, sahipMi ? null : el("p", { class: "ts-yardim", text: "Geçmişi yalnızca Site Sahibi silebilir." })),
    el("div", { class: "ts-aksiyon" }, kaydet), durum);
  ozetYukle();
  const esitBolum = [...kok.querySelectorAll("details")].find((d) => d.querySelector("summary")?.textContent === "Supabase eşitleme");
  if (esitBolum) esitBolum.addEventListener("toggle", () => { if (esitBolum.open && !esitBolum.dataset.okundu) { esitBolum.dataset.okundu = "1"; esitOku(); } });
}

kur().catch((h) => console.error("Turnstile paneli kurulamadı:", h));
