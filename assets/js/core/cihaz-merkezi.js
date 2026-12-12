/**
 * assets/js/core/cihaz-merkezi.js — "Cihaz Depolaması ve Önbellek Merkezi" (TEK bileşen: Sistem Durumu sekmesi + Footer penceresi)
 * ---------------------------------------------------------------------------------------------------------------------
 * Eski ayrı kutuların (Çevrimdışı giriş "Kapat ve kasayı sil", Bekleyen işlemler, Önbellek sıfırlama) yerine geçer.
 * Altı satır (her biri: başlık + canlı durum, tek cümle açıklama [oturum kapanır mı?], "Detay göster", kendi "Temizle" düğmesi):
 *   1 Sayfa ve Görsel Önbelleği (SW)   2 Panel ve Arayüz Tercihleri   3 Bot Kalkanı Geçiş Bileti
 *   4 Çevrimdışı Acil Giriş Anahtarı   5 Bekleyen Çevrimdışı İşlemler Kuyruğu   6 Aktif Giriş Oturumu (Supabase Auth)
 * Herkese açık ziyaretçi yalnızca 1–3'ü görür; giriş yapmış kullanıcı 4–6'yı da yönetir.
 * Üç tam genişlik düğme: Hızlı Önbellek Yenile (oturum açık kalır) · Seçilen Öğeleri Temizle · Tüm Cihaz Verilerini ve Önbelleği Sıfırla (çıkış yapılır).
 * Footer penceresi: sabit koyu arka plan, arka plan kaydırması kilitli, üst başlık + "Kapat" sabit, yalnızca gövde kayar (CSS: assets/css/cihaz-merkezi.css).
 * CSP uyumlu: innerHTML yok, inline betik/stil/olay yok (tüm olaylar addEventListener).
 */
import { supabase } from "./supabase-client.js";
import { kodOnbelleginiSifirla, tarayiciKopyalariniYenile, siteyiTamYenile, yenilendiBilgisiAl } from "./taze-kod.js";
import { depoOzeti, onbellekTemizle, kuyrukTemizle, kasaVarMi, kasaSil, kasaOlustur } from "./kesinti.js";

const el = (t, oz = {}, ...c) => { const n = document.createElement(t); for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = (v === "null" || v === "undefined" || v === "NaN" ? "—" : v); else n.setAttribute(k, v === true ? "" : v); } for (const x of c.flat()) if (x != null && x !== false) n.append(x.nodeType ? x : document.createTextNode(String(x))); return n; };

const BOT_ANAHTARLARI = ["aea_bk_gecis_v1", "aea_ts_durum_v1", "aea_wk_v1"];
const PANEL_ONEKLERI = ["gy_", "mt:", "r2_medya_durum", "aea_ak_", "aea_panel_", "aea_tercih_", "aea_r2kota_", "aea_hareketsizlik_gun"];
const OTURUM_ANAHTARLARI = ["aea_auth_hint", "aea_oturumu_hatirla", "aea_bilincli_cikis_t", "aea_son_etkinlik", "aea_imza_v1"];
const oturumAnahtariMi = (k) => /^sb-.*-auth-token/.test(k) || OTURUM_ANAHTARLARI.includes(k);

const depoAnahtarlari = (sart) => { const s = []; try { for (const k of Object.keys(localStorage)) if (sart(k)) s.push(k); } catch { /* depo kapalı */ } return s; };
const anahtarSil = (sart) => { for (const depo of [localStorage, sessionStorage]) { try { for (const k of Object.keys(depo)) if (sart(k)) depo.removeItem(k); } catch { /* depo kapalı */ } } };
const idbSil = (ad) => new Promise((coz) => { try { const r = indexedDB.deleteDatabase(ad); r.onsuccess = r.onerror = r.onblocked = () => coz(); } catch { coz(); } });
const bayt = (n) => { const u = ["B", "KB", "MB", "GB"]; let i = 0, v = Number(n || 0); while (v >= 1024 && i < 3) { v /= 1024; i++; } return `${v.toLocaleString("tr-TR", { maximumFractionDigits: 1 })} ${u[i]}`; };
const gunMetni = (t) => { if (!t) return "bilinmiyor"; const g = Math.floor((Date.now() - t) / 86400000); return g <= 0 ? "bugün" : g === 1 ? "dün" : `${g} gün önce`; };

async function sayfaOnbellegi() {
  const adlar = []; let dosya = 0;
  try { for (const k of await caches.keys()) { const c = await caches.open(k); const n = (await c.keys()).length; dosya += n; adlar.push(`${k} (${n})`); } } catch { /* Cache API yok */ }
  let sw = 0; try { sw = (await navigator.serviceWorker.getRegistrations()).length; } catch { /* SW yok */ }
  let okuma = 0; try { okuma = (await depoOzeti()).onbellek; } catch { /* IndexedDB yok */ }
  return { dosya, adlar, sw, okuma };
}


/** Satır tanımları. durum(): canlı özet + detay satırları; temizle(): işlemi yapar (oturumu kapatıyorsa oturumKapatir: true). */
function satirlar(oturum) {
  const eposta = oturum?.user?.email || "", uid = oturum?.user?.id || "";
  const liste = [
    { kimlik: "sayfa", baslik: "Sayfa ve Görsel Önbelleği (SW)", oturumKapatir: false,
      aciklama: "Tarayıcının kayıtlı sayfa/görsel kopyalarını ve okuma önbelleğini siler; sayfa sunucudan taze çekilir. Oturumunuz KAPANMAZ.",
      async durum() { const o = await sayfaOnbellegi(); return { metin: o.dosya || o.okuma ? `${o.dosya} dosya önbellekte${o.okuma ? ` · ${o.okuma} okuma kaydı` : ""}` : "Önbellek boş", detay: [`Cache Storage: ${o.adlar.length ? o.adlar.join(", ") : "boş"}`, `Service Worker kaydı: ${o.sw}`, `IndexedDB "aea-kesinti" › okuma önbelleği: ${o.okuma} kayıt`] }; },
      async temizle(yazdir) {
        try { await onbellekTemizle(); } catch { /* IndexedDB yok */ }
        await kodOnbelleginiSifirla((b, t) => yazdir?.(`Site dosyaları sunucudan yeniden indiriliyor… ${b}/${t}`));
      } },
    { kimlik: "panel", baslik: "Panel ve Arayüz Tercihleri", oturumKapatir: false,
      aciklama: "Panelde yerel saklanan görünüm tercihleri ve medya/transkript önbellekleri silinir; sunucudaki verileriniz silinmez. Oturumunuz KAPANMAZ.",
      async durum() { const k = depoAnahtarlari((x) => PANEL_ONEKLERI.some((o) => x.startsWith(o))); return { metin: k.length ? `${k.length} tercih kaydı` : "Kayıtlı tercih yok", detay: [`localStorage anahtarları: ${k.length ? k.join(", ") : "yok"}`] }; },
      async temizle() { anahtarSil((k) => PANEL_ONEKLERI.some((o) => k.startsWith(o))); } },
    { kimlik: "bot", baslik: "Bot Kalkanı Geçiş Bileti", oturumKapatir: false,
      aciklama: "Bot Kalkanı geçiş bileti ve Worker/Turnstile durum önbelleği silinir; bir sonraki sayfada doğrulama yeniden yapılır. Oturumunuz KAPANMAZ.",
      async durum() { const k = depoAnahtarlari((x) => BOT_ANAHTARLARI.includes(x)); return { metin: k.length ? "Geçiş bileti kayıtlı" : "Bilet yok (sonraki girişte yeniden doğrulanır)", detay: [`localStorage anahtarları: ${k.length ? k.join(", ") : "yok"}`] }; },
      async temizle() { anahtarSil((k) => BOT_ANAHTARLARI.includes(k)); } },
  ];
  if (!oturum) return liste;
  liste.push(
    { kimlik: "kasa", baslik: "Çevrimdışı Acil Giriş Anahtarı (eski adıyla Kasa)", oturumKapatir: false, giris: true,
      aciklama: "Sunucu kesilirse bu cihazdan e-posta + parolanızla kısıtlı moda girebilmenizi sağlar. Silmek yalnızca bu cihazdaki anahtarı kaldırır; hesabınız ve oturumunuz KAPANMAZ.",
      async durum() { const acik = eposta ? await kasaVarMi(eposta) : false; return { metin: acik ? "Açık — bu cihazda hazır" : "Kapalı", acik, detay: [`IndexedDB "aea-kesinti" › kasa: ${acik ? "1 kayıt (parolanızla şifreli)" : "yok"}`] }; },
      async temizle() { if (eposta) await kasaSil(eposta); } },
    { kimlik: "kuyruk", baslik: "Bekleyen Çevrimdışı İşlemler Kuyruğu", oturumKapatir: false, onay: "Bekleyen işlemler kalıcı olarak silinsin mi? Sunucuya gönderilmemiş değişiklikler KAYBOLUR.",
      aciklama: "Sunucuya ulaşılamazken yaptığınız ve henüz gönderilmemiş değişiklikler. Silerseniz bu değişiklikler KAYBOLUR; oturumunuz kapanmaz.",
      async durum() { const n = (await depoOzeti()).kuyruk; return { metin: n ? `${n} işlem sunucuya gönderilmeyi bekliyor` : "Bekleyen işlem yok", detay: [`IndexedDB "aea-kesinti" › kuyruk: ${n} kayıt`] }; },
      async temizle() { await kuyrukTemizle(); } },
    { kimlik: "oturum", baslik: "Aktif Giriş Oturumu (Supabase Auth)", oturumKapatir: true, onay: "Bu cihazdaki oturumunuz kapanacak (diğer cihazlar etkilenmez). Devam edilsin mi?",
      aciklama: "Yalnızca BU cihazdaki oturum kapatılır (diğer cihazlar etkilenmez); yeniden giriş yapmanız gerekir.",
      async durum() { const sk = depoAnahtarlari((x) => /^sb-.*-auth-token/.test(x)); return { metin: `Açık — ${eposta || "oturum"}${uid ? "" : ""} · son güncelleme: ${gunMetni(Number(localStorage.getItem("aea_son_etkinlik")) || (oturum.expires_at ? (oturum.expires_at - 3600) * 1000 : 0))}`, detay: [`localStorage: ${sk.length ? sk.join(", ") : "oturum anahtarı yok"}`, `IndexedDB "aea-oturum": oturum yedeği olabilir`] }; },
      async temizle() {
        try { await supabase?.auth.signOut({ scope: "local" }); } catch { /* ağ hatası: yerel kayıt yine silinir */ }
        anahtarSil(oturumAnahtariMi); await idbSil("aea-oturum");
      } },
  );
  return liste;
}

/** Ortak gövde. @param {{ sonra?: () => void }} o */
export async function cihazMerkeziGovdesi({ sonra } = {}) {
  let oturum = null; try { oturum = (await supabase?.auth.getSession())?.data?.session || null; } catch { /* oturum okunamadı: ziyaretçi gibi göster */ }
  const tanimlar = satirlar(oturum);
  const kok = el("div", { class: "cm-govde" });
  const durum = el("p", { class: "cm-durum", role: "status", "aria-live": "polite" });
  const kaydirma = el("div", { class: "cm-liste" });
  const kutular = new Map();

  const yeniden = () => { kok.dispatchEvent(new CustomEvent("cm-yenile")); };
  const hepsiniDurdur = (v) => { for (const b of kok.querySelectorAll("button")) b.disabled = v; };
  async function calistir(liste, { onay } = {}) {
    if (!liste.length) { durum.textContent = "Önce en az bir öğe seçin."; return; }
    if (onay && !window.confirm(onay)) return;
    hepsiniDurdur(true); durum.textContent = "Temizleniyor…";
    let yenileSayfa = false;
    for (const t of liste) { try { await t.temizle((m) => { durum.textContent = m; }); if (t.oturumKapatir || t.kimlik === "sayfa") yenileSayfa = true; } catch (h) { console.warn(`Cihaz merkezi (${t.kimlik}):`, h); } }
    hepsiniDurdur(false);
    if (yenileSayfa) {
      // Hangi satır temizlenirse temizlensin sayfa yenilenecekse kod da taze olsun (sert yenileme / gizli sekme etkisi).
      if (!liste.some((t) => t.kimlik === "sayfa")) { durum.textContent = "Site dosyaları sunucudan yeniden indiriliyor…"; try { await tarayiciKopyalariniYenile(); } catch { /* yok say */ } }
      sonra?.(); location.reload(); return;
    }
    durum.textContent = "Temizlendi ✓"; yeniden();
  }

  for (const t of tanimlar) {
    const sec = el("input", { type: "checkbox", id: `cm-sec-${t.kimlik}`, "aria-label": `${t.baslik} seç` });
    const ad = el("strong", { text: t.baslik }), canli = el("span", { class: "cm-canli", text: "Okunuyor…" });
    const acik = el("p", { class: "cm-aciklama", text: t.aciklama });
    const detayDugme = el("button", { type: "button", class: "cm-link", text: "Detay göster", "aria-expanded": "false" });
    const detay = el("ul", { class: "cm-detay", hidden: true });
    const temizle = el("button", { type: "button", class: `cm-btn cm-btn-kucuk${t.oturumKapatir ? " cm-btn-tehlike" : ""}`, text: "Temizle" });
    const eylemler = el("div", { class: "cm-eylem" }, detayDugme, temizle);
    const ekAlan = el("div", { class: "cm-ek" });
    detayDugme.addEventListener("click", () => { detay.hidden = !detay.hidden; detayDugme.setAttribute("aria-expanded", String(!detay.hidden)); detayDugme.textContent = detay.hidden ? "Detay göster" : "Detayı gizle"; });
    temizle.addEventListener("click", () => calistir([t], { onay: t.onay }));
    const satir = el("div", { class: `cm-satir${t.oturumKapatir ? " cm-uyari" : ""}` }, el("label", { class: "cm-ust", for: sec.id }, sec, el("span", { class: "cm-baslik" }, ad, canli)), acik, ekAlan, detay, eylemler);
    kutular.set(t.kimlik, { t, sec, canli, detay, ekAlan, temizle });
    kaydirma.append(satir);
  }

  /** Çevrimdışı acil giriş anahtarı kapalıysa "Aç" (parola doğrulamalı) — eski kutudaki işlev aynen korunur. */
  function kasaAcmaAlani(k, eposta, uid) {
    const parola = el("input", { type: "password", class: "cm-girdi", placeholder: "Hesap parolanız", autocomplete: "current-password", "aria-label": "Parola" });
    const ac = el("button", { type: "button", class: "cm-btn cm-btn-kucuk", text: "Aç" });
    ac.addEventListener("click", async () => {
      if (!parola.value) { durum.textContent = "Parolanızı yazın."; return; }
      ac.disabled = true;
      try {
        const { error } = await supabase.auth.signInWithPassword({ email: eposta, password: parola.value });
        if (error) throw new Error("Parola doğrulanamadı.");
        const ok = await kasaOlustur({ eposta, parola: parola.value, uid });
        durum.textContent = ok ? "Çevrimdışı acil giriş anahtarı açıldı." : "Oluşturulamadı (tarayıcı şifrelemeyi desteklemiyor olabilir).";
      } catch (h) { durum.textContent = h.message; }
      parola.value = ""; ac.disabled = false; yeniden();
    });
    k.ekAlan.replaceChildren(el("div", { class: "cm-ac" }, parola, ac));
  }

  async function tazele() {
    for (const k of kutular.values()) {
      try {
        const d = await k.t.durum();
        k.canli.textContent = d.metin;
        k.detay.replaceChildren(...d.detay.map((x) => el("li", { text: x })));
        if (k.t.kimlik === "kasa") { k.temizle.hidden = !d.acik; if (d.acik) k.ekAlan.replaceChildren(); else if (oturum?.user?.email) kasaAcmaAlani(k, oturum.user.email, oturum.user.id); }
        if (k.t.kimlik === "kuyruk") k.temizle.hidden = !/\d+ işlem/.test(d.metin);
      } catch { k.canli.textContent = "Okunamadı"; }
    }
  }
  kok.addEventListener("cm-yenile", tazele);

  const hizli = el("button", { type: "button", class: "cm-btn cm-btn-tam", text: "Hızlı Önbellek Yenile (Oturum Açık Kalır)" });
  const secili = el("button", { type: "button", class: "cm-btn cm-btn-tam", text: "Seçilen Öğeleri Temizle" });
  const tumu = el("button", { type: "button", class: "cm-btn cm-btn-tam cm-btn-tehlike", text: "Tüm Cihaz Verilerini ve Önbelleği Sıfırla (Çıkış Yapılır)" });
  hizli.addEventListener("click", () => calistir(["sayfa", "bot"].map((i) => kutular.get(i)?.t).filter(Boolean)));
  secili.addEventListener("click", () => { const l = [...kutular.values()].filter((k) => k.sec.checked).map((k) => k.t); calistir(l, { onay: l.some((t) => t.oturumKapatir) ? "Seçimlerinizde oturum da var: bu cihazdaki oturumunuz kapanacak. Devam edilsin mi?" : l.some((t) => t.kimlik === "kuyruk") ? "Bekleyen işlemler de silinecek; gönderilmemiş değişiklikler KAYBOLUR. Devam edilsin mi?" : null }); });
  tumu.addEventListener("click", () => calistir([...kutular.values()].map((k) => k.t), { onay: oturum ? "Bu cihazdaki oturumunuz kapanacak; tüm önbellek, tercih, çevrimdışı anahtar ve bekleyen işlemler silinecek. Sunucudaki verileriniz silinmez. Devam edilsin mi?" : "Bu cihazdaki tüm önbellek ve tercihler silinecek. Devam edilsin mi?" }));

  kok.append(kaydirma, el("div", { class: "cm-dugmeler" }, hizli, secili, tumu), durum);
  await tazele();
  return kok;
}

/** Sistem Durumu sekmesi kartı. */
export async function cihazMerkeziKarti() {
  return el("section", { class: "sd-kart cm-kart", id: "sd-cihaz-merkezi" }, el("h3", { text: "🧹 Cihaz Depolaması ve Önbellek Merkezi" }),
    el("p", { class: "muted", text: "Bu cihazdaki (tarayıcıdaki) kayıtlar tek yerden: her satır neyi sakladığını, oturumu kapatıp kapatmadığını ve boyutunu gösterir." }), await cihazMerkeziGovdesi());
}

/** Footer düğmesi (#onbellek-sifirla-ac-btn): sabit koyu arka planlı, arka planı kilitleyen pencere. */
export function cihazMerkeziPenceresiKur() {
  const dugme = document.getElementById("onbellek-sifirla-ac-btn");
  if (!dugme || dugme.dataset.hazir) return;
  dugme.dataset.hazir = "1";
  let kaplama = null, onceki = null;
  const kapat = () => { if (!kaplama) return; kaplama.remove(); kaplama = null; document.documentElement.classList.remove("cm-kilit"); document.body.classList.remove("cm-kilit"); document.removeEventListener("keydown", tus); onceki?.focus?.(); };
  const tus = (e) => { if (e.key === "Escape") kapat(); };
  dugme.addEventListener("click", async (e) => {
    e.preventDefault(); if (kaplama) return;
    onceki = document.activeElement;
    const kapatBtn = el("button", { type: "button", class: "cm-btn cm-btn-kucuk", text: "Kapat" });
    const govdeYer = el("div", { class: "cm-modal-govde" }, el("p", { class: "muted", text: "Yükleniyor…" }));
    const modal = el("div", { class: "cm-modal", role: "dialog", "aria-modal": "true", "aria-labelledby": "cm-modal-baslik" },
      el("div", { class: "cm-modal-ust" }, el("h2", { id: "cm-modal-baslik", text: "🧹 Önbellek ve Cihaz Verileri" }), kapatBtn), govdeYer);
    kaplama = el("div", { class: "cm-kaplama" }, modal);
    kapatBtn.addEventListener("click", kapat);
    kaplama.addEventListener("click", (ev) => { if (ev.target === kaplama) kapat(); });
    document.addEventListener("keydown", tus);
    document.documentElement.classList.add("cm-kilit"); document.body.classList.add("cm-kilit");
    document.body.append(kaplama); kapatBtn.focus();
    try { govdeYer.replaceChildren(await cihazMerkeziGovdesi({ sonra: kapat })); } catch (h) { govdeYer.replaceChildren(el("p", { class: "muted", text: `Okunamadı: ${h?.message || h}` })); }
  });
}

/**
 * Uygulama gibi açılmış (PWA / ana ekrana eklenmiş) pencerede tarayıcı yenile düğmesi yoktur. Yalnızca o durumda, üst çubuğun
 * köşesine küçük, sönük bir ⟳ düğmesi eklenir; tarayıcı sekmesinde hiç görünmez. Basınca site bağlantı yeniden girilmiş gibi tamamen yenilenir.
 */
export function pwaYenileDugmesiKur() {
  const uygulamaPenceresi = !!(window.matchMedia?.("(display-mode: standalone)")?.matches || window.matchMedia?.("(display-mode: fullscreen)")?.matches
    || window.matchMedia?.("(display-mode: minimal-ui)")?.matches || window.navigator.standalone);
  if (yenilendiBilgisiAl()) bilgiBalonu("✓ Site yenilendi");
  if (!uygulamaPenceresi || document.querySelector(".pwa-yenile")) return;
  // Üst çubuk her sayfada aynı olmayabilir: sırayla site başlığı, panel üst çubuğu; hiçbiri yoksa köşede yüzen küçük düğme.
  const kap = document.querySelector(".site-header .wrap") || document.querySelector(".site-header");
  const d = el("button", { type: "button", class: `pwa-yenile${kap ? "" : " pwa-yenile--yuzen"}`, "aria-label": "Siteyi yenile", title: "Siteyi yenile (sayfayı baştan açar; oturumun açık kalır)", text: "⟳" });
  d.addEventListener("click", async () => {
    if (d.disabled) return;
    d.disabled = true; d.classList.add("pwa-yenile--donuyor"); d.setAttribute("aria-label", "Yenileniyor…");
    bilgiBalonu("Yenileniyor…", 6000);
    await siteyiTamYenile();
    setTimeout(() => { d.disabled = false; d.classList.remove("pwa-yenile--donuyor"); d.setAttribute("aria-label", "Siteyi yenile"); }, 9000);   // yenileme başlamazsa düğme kilitli kalmasın
  });
  (kap || document.body).append(d);
}

/** Alt ortada kısa süre görünen küçük bilgi balonu (satır içi stil yok: CSP). */
function bilgiBalonu(metin, ms = 2500) {
  let b = document.querySelector(".pwa-balon");
  if (!b) { b = el("div", { class: "pwa-balon", role: "status", "aria-live": "polite" }); document.body.append(b); }
  b.textContent = metin; b.classList.add("pwa-balon--acik");
  clearTimeout(bilgiBalonu.z); bilgiBalonu.z = setTimeout(() => b.classList.remove("pwa-balon--acik"), ms);
}

if (typeof document !== "undefined") {
  const pwaKur = () => { try { pwaYenileDugmesiKur(); } catch { /* düğme eklenemese de site çalışır */ } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", pwaKur); else pwaKur();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", cihazMerkeziPenceresiKur); else cihazMerkeziPenceresiKur();
}
