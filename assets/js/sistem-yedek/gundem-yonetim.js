/**
 * assets/js/sistem-yedek/gundem-yonetim.js — "Gündem 360 kullanıcı verileri" yönetim kartı (YALNIZCA Site Sahibi; Sistem Yedeği › Depolama Durumu)
 * -----------------------------------------------------------------------------------------------------------------------
 *   • Genel kural: kaydetme açık/kapalı, okundu/okuma listesi/özel kaynak kotası (0 = sınırsız), okundu saklama günü, geri alma süresi.
 *   • Kullanıcı bazlı kural: o kullanıcı için kaydı kapat ya da kota koy (boş = genel ayar).
 *   • ERİŞİM (migration 0178): rol için Gündem 360 kapalı olsa da tek kullanıcıya ÖZEL İZİN; rol için açık olsa da tek kullanıcıyı KAPAT.
 *     Herhangi bir hesap "Kullanıcı bul" ile aranıp ayarlanabilir.
 *   • Silme: kullanıcının okundu / okuma listesi / özel kaynak / tercih / tüm verisini siler. Silmeler geri alma süresi (varsayılan 5 dk) içinde
 *     "Geri alınabilir silmeler" listesinden eski haline getirilebilir (hatalı silmeye karşı).
 * Kurallar veritabanında (tetikleyici) uygulanır — migration 0177. Liste kendi içinde kayar; arama vardır. innerHTML YOK, inline stil YOK.
 */
import { supabase } from "../core/supabase-client.js";
import { el, dugme, hataMetni } from "./ortak.js";

const KB = (n) => (Number(n) >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(Number(n || 0) / 1024))} KB`);
const sinir = (n) => (n > 0 ? String(n) : "sınırsız");
const sure = (sn) => `${Math.floor(sn / 60)}:${String(sn % 60).padStart(2, "0")}`;
const KAPSAMLAR = [["okunanlar", "Okundu işaretleri"], ["yer_imleri", "Okuma listesi"], ["ozel_kaynaklar", "Özel kaynaklar"], ["tercih", "Tercihler"], ["tumu", "Tüm Gündem 360 verisi"]];

export function gundemYonetimKarti() {
  const govde = el("div", {}, el("p", { class: "muted", text: "Okunuyor…" }));
  const rozet = el("span", { class: "muted sy-wk-sayac", text: "" });
  const kapsayici = el("details", { class: "sy-wk-kapsayici" }, el("summary", { class: "sy-wk-ozet" }, el("h3", { text: "👥 Gündem 360 kullanıcı verileri" }), rozet), govde);
  const kart = el("article", { class: "sy-kart sy-kota sy-wk-kart sy-gy-kart" }, kapsayici);
  let ozet = null, kotaListe = null, kotaHata = "", kotaAra = "", ara = "", mesaj = "", acikKural = null, silinenler = [], sayac = null, bulAra = "", bulSonuc = [], bulZaman = null;

  async function yukle() {
    try {
      const [o, s] = await Promise.all([supabase.rpc("gundem_yonetim_ozet"), supabase.rpc("gundem_silinenler")]);
      if (o.error) throw o.error;
      ozet = o.data; silinenler = Array.isArray(s.data) ? s.data : [];
      await kotaYukle();
      ciz();
    } catch (h) {
      govde.replaceChildren(el("p", { class: "auth-message error", text: `Okunamadı: ${hataMetni(h)}. Migration 0177'nin çalıştığından ve site sahibi olarak girdiğinden emin ol.` }));
      rozet.textContent = "okunamadı";
    }
  }
  /** Tüm hesapların günlük kotası (0180): veri olsun olmasın HERKES listelenir; kota, kullanıcı ilk kez kullanmadan önce de verilebilir. */
  async function kotaYukle() {
    try {
      const { data, error } = await supabase.rpc("gundem_gunluk_kota_listesi", { p_q: null });
      if (error) throw error;
      kotaListe = data && Array.isArray(data.kullanicilar) ? data : null; kotaHata = kotaListe ? "" : "Liste boş döndü.";
    } catch (h) { kotaListe = null; kotaHata = `Hesap listesi okunamadı: ${hataMetni(h)}. Migration 0180'in çalıştığından emin ol.`; }
  }
  function kotaBolumu() {
    const girdi = el("input", { type: "search", class: "sy-girdi", placeholder: "Listede ara (ad ya da e-posta)…", "aria-label": "Kota listesinde ara" }); girdi.value = kotaAra;
    const liste = el("ul", { class: "sy-gy-liste sy-gy-liste--kaydir" });
    const genel = Number(kotaListe?.genel ?? ozet?.kota?.gunluk_istek) || 0;
    const doldur = () => {
      const q = kotaAra.trim().toLowerCase();
      const gor = (kotaListe?.kullanicilar || []).filter((u) => !q || `${u.ad || ""} ${u.eposta || ""}`.toLowerCase().includes(q));
      liste.replaceChildren(...(gor.length ? gor.map((u) => {
        const sahip = u.sahip || u.rol === "owner", sinir = u.gunluk?.sinir, etkin = sahip ? 0 : (sinir ?? genel);
        return el("li", { class: "sy-gy-satir" },
          el("div", { class: "sy-gy-kimlik" }, el("strong", { text: u.ad || u.eposta }), el("small", { class: "muted", text: `${u.eposta || ""} · ${u.rol}` })),
          el("span", { class: `sy-rozet ${etkin > 0 && (u.gunluk?.bugun || 0) >= etkin ? "sy-rozet--uyari" : "sy-rozet--iyi"}`, text: sahip ? `bugün ${u.gunluk?.bugun || 0} · sınırsız (sahip)` : `bugün ${u.gunluk?.bugun || 0}${etkin > 0 ? ` / ${etkin} · kalan ${Math.max(etkin - (u.gunluk?.bugun || 0), 0)}` : " · sınırsız"} · ${sinir != null ? "kişiye özel" : "genel kural"}` }),
          sahip ? el("p", { class: "muted sy-not", text: "Site Sahibi: istekleri sayılır ama günlük sınıra takılmaz." }) : gunlukKontrolu(u));
      }) : [el("li", { class: "muted sy-not", text: kotaListe ? "Eşleşen hesap yok." : "—" })]));
    };
    girdi.addEventListener("input", () => { kotaAra = girdi.value; doldur(); });
    doldur();
    return el("section", { class: "sy-gy-bolum" },
      el("h4", { text: `Kullanıcı başına günlük Worker kotası (UTC günü)${kotaListe ? ` · ${kotaListe.kullanicilar.length}/${kotaListe.toplam} hesap` : ""}` }),
      el("p", { class: "muted sy-not", text: `Her hesabın bir günde Gündem 360 Worker'ına gönderebileceği istek sayısı. Gün UTC saatine göredir (sıfırlanma: 00:00 UTC = TR 03:00). Alan boşsa genel kota geçerlidir (şu an: ${genel > 0 ? genel : "sınırsız"}); 0 = o kullanıcı için sınırsız; sayı = o kullanıcıya özel günlük sınır. Site Sahibi sayılır ama hiçbir zaman engellenmez.` }),
      kotaHata ? el("p", { class: "auth-message error", text: kotaHata }) : null,
      kotaListe ? girdi : null, kotaListe ? liste : null);
  }
  const dene = async (is, tamam) => {
    try { await is(); mesaj = tamam; } catch (h) { mesaj = `Hata: ${hataMetni(h)}`; }
    await yukle();
  };
  const sayiGirdi = (deger, bos = false) => {
    const g = el("input", { type: "number", class: "sy-girdi sy-gy-sayi", min: "0", step: "1", inputmode: "numeric" });
    g.value = deger == null ? "" : String(deger); if (bos) g.placeholder = "genel";
    return g;
  };
  const sayiOku = (g, bos = false) => { const v = g.value.trim(); if (v === "" && bos) return null; const n = Math.trunc(Number(v)); return Number.isFinite(n) && n >= 0 ? n : NaN; };

  function genelKural() {
    const k = ozet.kota;
    const acik = el("input", { type: "checkbox", class: "ui-surgu", "aria-label": "Tüm kullanıcılar için kaydetme açık" }); acik.checked = k.kayit_acik !== false;
    const gunluk = sayiGirdi(k.gunluk_istek ?? 0), okunan = sayiGirdi(k.okunan_azami), yerimi = sayiGirdi(k.yerimi_azami), ozel = sayiGirdi(k.ozel_azami), gun = sayiGirdi(k.okunan_gun), geri = sayiGirdi(k.geri_al_dk);
    geri.min = "1"; geri.max = "120";
    const kaydet = dugme({ metin: "Genel kuralı kaydet", ikonAdi: "tik", tur: "birincil", kucuk: true });
    kaydet.addEventListener("click", () => {
      const v = [okunan, yerimi, ozel, gun, geri].map((g) => sayiOku(g));
      if (v.some((x) => Number.isNaN(x))) { mesaj = "Sayılar 0 ya da pozitif tam sayı olmalı."; ciz(); return; }
      kaydet.disabled = true;
      dene(async () => { const { error } = await supabase.rpc("gundem_kota_kaydet", { p_kayit_acik: acik.checked, p_okunan: v[0], p_yerimi: v[1], p_ozel: v[2], p_okunan_gun: v[3], p_geri_al_dk: v[4] }); if (error) throw error; }, "Genel kural kaydedildi ✓");
    });
    const gunlukKaydet = dugme({ metin: "Günlük sınırı kaydet", ikonAdi: "tik", tur: "birincil", kucuk: true });
    gunlukKaydet.addEventListener("click", () => {
      const v = sayiOku(gunluk);
      if (Number.isNaN(v)) { mesaj = "Günlük sınır 0 ya da pozitif tam sayı olmalı."; ciz(); return; }
      gunlukKaydet.disabled = true;
      dene(async () => { const { error } = await supabase.rpc("gundem_genel_gunluk_sinir_ayarla", { p_sinir: v }); if (error) throw error; }, v ? `Genel günlük sınır: kullanıcı başına ${v} Worker isteği (UTC günü) ✓` : "Genel günlük sınır kaldırıldı (sınırsız) ✓");
    });
    const alan = (ad, g, ipucu) => el("label", { class: "sy-wk-alan" }, el("strong", { text: ad }), g, el("small", { class: "muted", text: ipucu }));
    return el("section", { class: "sy-gy-bolum" },
      el("h4", { text: "Genel kural (herkes için varsayılan)" }),
      el("p", { class: "muted sy-not", text: "Varsayılan: sınırsız. Kota koymak yalnızca sizin kararınızdır; site sahibi hesabı hiçbir kurala takılmaz. Kural veritabanında uygulanır; kota dolunca kullanıcı yeni kayıt ekleyemez ama silebilir." }),
      el("label", { class: "sy-wk-alan sy-wk-alan--yatay" }, acik, el("span", {}, el("strong", { text: "Kaydetme açık" }), el("small", { class: "muted", text: " Kapatırsan hiçbir kullanıcı (siz hariç) yeni okundu/okuma listesi/tercih kaydedemez; silebilir." }))),
      el("div", { class: "sy-gy-izgara" },
        alan("Okundu kotası", okunan, "0 = sınırsız. Dolunca arayüz en eskileri düşürür."),
        alan("Okuma listesi kotası", yerimi, "0 = sınırsız"),
        alan("Özel kaynak kotası", ozel, "0 = sınırsız"),
        alan("Okundu saklama (gün)", gun, "0 = süresiz"),
        alan("Silmeyi geri alma süresi (dk)", geri, "1–120; varsayılan 5")),
      el("div", { class: "sy-eylemler" }, kaydet),
      el("h4", { text: "Günlük Worker istek sınırı" }),
      el("p", { class: "muted sy-not", text: `Her kullanıcının bir günde Gündem 360 Worker'ına gönderebileceği istek sayısı. Gün UTC saatine göredir (Türkiye saatine göre değil): sayaç her gün 00:00 UTC'de, yani Türkiye'de 03:00'te sıfırlanır. Şu anki UTC günü: ${ozet.utc_gun || "—"}. Bir “Yeni haberleri getir” 1–3 istek tutabilir. Site sahibi sınırdan muaftır. Her kullanıcıya özel sınırı, aşağıdaki kullanıcı satırının altındaki “Günlük Worker istek sınırı” alanından verebilirsin.` }),
      el("div", { class: "sy-gy-izgara" }, alan("Genel günlük sınır (istek / kullanıcı / UTC günü)", gunluk, "0 = sınırsız (varsayılan)")),
      el("div", { class: "sy-eylemler" }, gunlukKaydet));
  }

  function kullaniciSatiri(u) {
    const kural = u.kural, kapali = kural?.kayit_acik === false;
    const ust = el("div", { class: "sy-gy-ust" },
      el("div", { class: "sy-gy-kimlik" }, el("strong", { text: u.ad || u.eposta || u.id }), el("small", { class: "muted", text: `${u.eposta || ""} · ${u.rol}` })),
      el("div", { class: "sy-gy-sayilar muted", text: `${u.okunan} okundu · ${u.yerimi} liste · ${u.ozel} özel · ${KB(u.bayt)}` }),
      u.erisim === "ac" ? el("span", { class: "sy-rozet sy-rozet--iyi", text: "özel izinle AÇIK" }) : null,
      u.erisim === "kapat" ? el("span", { class: "sy-rozet sy-rozet--kritik", text: "erişim KAPALI" }) : null,
      u.gunluk ? el("span", { class: `sy-rozet ${u.gunluk.sinir != null || (ozet.kota?.gunluk_istek || 0) > 0 ? "sy-rozet--uyari" : "sy-rozet--iyi"}`, text: (u.sahip || u.rol === "owner") ? `bugün ${u.gunluk.bugun} istek (UTC) · sınırsız` : `bugün ${u.gunluk.bugun}${(u.gunluk.sinir ?? ozet.kota?.gunluk_istek ?? 0) > 0 ? `/${u.gunluk.sinir ?? ozet.kota.gunluk_istek}` : ""} istek (UTC)` }) : null,
      kural ? el("span", { class: `sy-rozet ${kapali ? "sy-rozet--kritik" : "sy-rozet--uyari"}`, text: kapali ? "kayıt kapalı" : "özel kural" }) : null);
    const eylem = el("div", { class: "sy-eylemler" });
    const kuralBtn = dugme({ metin: acikKural === u.id ? "Kuralı kapat" : "Kural", tur: "ikincil", kucuk: true });
    kuralBtn.addEventListener("click", () => { acikKural = acikKural === u.id ? null : u.id; ciz(); });
    const kapsam = el("select", { class: "sy-girdi", "aria-label": "Silinecek veri" }, ...KAPSAMLAR.map(([k, a]) => el("option", { value: k, text: a })));
    const sil = dugme({ metin: "Sil", ikonAdi: "cop", tur: "tehlike", kucuk: true });
    sil.addEventListener("click", () => {
      const ad = KAPSAMLAR.find(([k]) => k === kapsam.value)?.[1];
      if (!window.confirm(`${u.ad || u.eposta}: “${ad}” silinsin mi?\n(${ozet.kota.geri_al_dk} dakika içinde geri alabilirsin.)`)) return;
      sil.disabled = true;
      dene(async () => { const { error } = await supabase.rpc("gundem_sil", { p_kapsam: kapsam.value, p_hedef: u.id }); if (error) throw error; }, `${u.ad || u.eposta}: “${ad}” silindi — ${ozet.kota.geri_al_dk} dk içinde geri alınabilir.`);
    });
    eylem.append(kuralBtn, kapsam, sil);
    const sahip = u.sahip || u.rol === "owner";
    const satir = el("li", { class: "sy-gy-satir" }, ust, eylem, sahip ? el("p", { class: "muted sy-not", text: "Site Sahibi: istekleri sayılır ama günlük sınıra takılmaz." }) : gunlukKontrolu(u));
    if (acikKural === u.id) satir.append(kuralFormu(u));
    return satir;
  }

  /** Gündem 360 erişimi: rol ayarını izle / özel izinle aç / bu kullanıcı için kapat (RPC: gundem_erisim_ayarla). */
  function erisimKontrolu(u) {
    const sec = el("select", { class: "sy-girdi", "aria-label": "Gündem 360 erişimi" },
      el("option", { value: "rol", text: "Rol ayarını izle (Yetki Ayarları)" }), el("option", { value: "ac", text: "Özel izinle AÇ (rol kapalı olsa da)" }), el("option", { value: "kapat", text: "Bu kullanıcı için KAPAT (rol açık olsa da)" }));
    sec.value = u.erisim || "rol";
    const uygula = dugme({ metin: "Erişimi uygula", tur: "ikincil", kucuk: true });
    uygula.addEventListener("click", () => { uygula.disabled = true; dene(async () => { const { error } = await supabase.rpc("gundem_erisim_ayarla", { p_user: u.id, p_mod: sec.value }); if (error) throw error; if (bulAra) await kullaniciBul(); }, `${u.ad || u.eposta}: erişim güncellendi ✓ (kullanıcı sayfayı yenileyince menüde görür/kaybolur).`); });
    return el("div", { class: "sy-wk-alan" }, el("strong", { text: "Gündem 360 erişimi" }), el("div", { class: "sy-eylemler" }, sec, uygula));
  }
  async function kullaniciBul() {
    if (bulAra.trim().length < 2) { bulSonuc = []; return; }
    const { data, error } = await supabase.rpc("gundem_kullanici_ara", { p_q: bulAra });
    if (error) throw error;
    bulSonuc = Array.isArray(data) ? data : [];
  }
  function bulBolumu() {
    const girdi = el("input", { type: "search", class: "sy-girdi", placeholder: "Herhangi bir hesabı bul (en az 2 harf: ad ya da e-posta)…", "aria-label": "Kullanıcı bul" }); girdi.value = bulAra;
    girdi.addEventListener("input", () => {
      bulAra = girdi.value; clearTimeout(bulZaman);
      bulZaman = setTimeout(async () => { try { await kullaniciBul(); } catch (h) { mesaj = `Hata: ${hataMetni(h)}`; } const imlec = girdi.selectionStart; ciz(); const y = govde.querySelector('input[aria-label="Kullanıcı bul"]'); y?.focus(); y?.setSelectionRange(imlec, imlec); }, 350);
    });
    return el("section", { class: "sy-gy-bolum" },
      el("h4", { text: "Kullanıcı bul · erişim ver / kapat" }),
      el("p", { class: "muted sy-not", text: "Rol için Gündem 360 kapalıyken tek bir kullanıcıya özel izin verebilir, açıkken tek bir kullanıcıyı kapatabilirsin. Site Sahibi ayrıca Yetki Ayarları › Özellikler'den yönetilir." }),
      girdi,
      bulAra.trim().length >= 2 ? el("ul", { class: "sy-gy-liste sy-gy-liste--kisa" }, bulSonuc.length ? bulSonuc.map((u) => el("li", { class: "sy-gy-satir" },
        el("div", { class: "sy-gy-kimlik" }, el("strong", { text: u.ad || u.eposta }), el("small", { class: "muted", text: `${u.eposta || ""} · ${u.rol}` })),
        u.sahip ? el("small", { class: "muted", text: "Site Sahibi — Yetki Ayarları'ndan yönetilir; günlük sınıra takılmaz." }) : el("div", {}, erisimKontrolu(u), gunlukKontrolu(u)))) : [el("li", { class: "muted sy-not", text: "Eşleşen hesap yok." })]) : null);
  }

  function gunlukKontrolu(u) {
    const g = sayiGirdi(u.gunluk?.sinir, true); g.setAttribute("aria-label", "Günlük Worker istek sınırı");
    const uygula = dugme({ metin: "Günlük sınırı uygula", tur: "ikincil", kucuk: true });
    uygula.addEventListener("click", () => {
      const v = sayiOku(g, true);
      if (Number.isNaN(v)) { mesaj = "Günlük sınır boş (genel) ya da 0 / pozitif tam sayı olmalı."; ciz(); return; }
      uygula.disabled = true;
      dene(async () => { const { error } = await supabase.rpc("gundem_gunluk_sinir_ayarla", { p_user: u.id, p_sinir: v }); if (error) throw error; if (bulAra) await kullaniciBul(); },
        `${u.ad || u.eposta}: ${v === null ? "günlük sınır genele döndü" : v === 0 ? "günlük sınır kaldırıldı (sınırsız)" : `günlük sınır ${v} istek`} ✓`);
    });
    return el("div", { class: "sy-wk-alan" }, el("strong", { text: "Günlük Worker istek sınırı (UTC günü)" }),
      el("small", { class: "muted", text: `Boş = genel sınır (${(ozet.kota?.gunluk_istek || 0) > 0 ? ozet.kota.gunluk_istek : "sınırsız"}) · 0 = bu kullanıcı için sınırsız · sayı = günlük en çok istek. Bugün (UTC): ${u.gunluk?.bugun ?? 0} istek. 00:00 UTC'de sıfırlanır.` }),
      el("div", { class: "sy-eylemler" }, g, uygula));
  }
  function kuralFormu(u) {
    const k = u.kural || {};
    const durumSec = el("select", { class: "sy-girdi", "aria-label": "Kaydetme durumu" },
      el("option", { value: "", text: "Genel ayarı izle" }), el("option", { value: "ac", text: "Kaydetme AÇIK (genel kapalı olsa da)" }), el("option", { value: "kapat", text: "Kaydetme KAPALI" }));
    durumSec.value = k.kayit_acik === true ? "ac" : k.kayit_acik === false ? "kapat" : "";
    const okunan = sayiGirdi(k.okunan_azami, true), yerimi = sayiGirdi(k.yerimi_azami, true), ozel = sayiGirdi(k.ozel_azami, true);
    const not = el("input", { type: "text", class: "sy-girdi", maxlength: "300", placeholder: "Kullanıcıya gösterilecek not (isteğe bağlı)", "aria-label": "Not" }); not.value = k.aciklama || "";
    const kaydet = dugme({ metin: "Kuralı kaydet", tur: "birincil", kucuk: true }), sifirla = dugme({ metin: "Genel ayara dön", tur: "ikincil", kucuk: true });
    const gonder = (p) => dene(async () => { const { error } = await supabase.rpc("gundem_kullanici_kural_kaydet", { p_user: u.id, ...p }); if (error) throw error; }, "Kullanıcı kuralı kaydedildi ✓");
    kaydet.addEventListener("click", () => {
      const v = [okunan, yerimi, ozel].map((g) => sayiOku(g, true));
      if (v.some((x) => Number.isNaN(x))) { mesaj = "Kotalar boş (genel) ya da 0 / pozitif tam sayı olmalı."; ciz(); return; }
      gonder({ p_kayit_acik: durumSec.value === "" ? null : durumSec.value === "ac", p_okunan: v[0], p_yerimi: v[1], p_ozel: v[2], p_aciklama: not.value });
    });
    sifirla.addEventListener("click", () => gonder({ p_kayit_acik: null, p_okunan: null, p_yerimi: null, p_ozel: null, p_aciklama: "" }));
    const alan = (ad, g) => el("label", { class: "sy-wk-alan" }, el("strong", { text: ad }), g);
    return el("div", { class: "sy-gy-form" }, erisimKontrolu(u),
      el("div", { class: "sy-gy-izgara" }, alan("Kaydetme", durumSec), alan("Okundu kotası (boş = genel, 0 = sınırsız)", okunan), alan("Liste kotası", yerimi), alan("Özel kaynak kotası", ozel)),
      alan("Not", not), el("div", { class: "sy-eylemler" }, kaydet, sifirla));
  }

  function kullanicilar() {
    const q = ara.trim().toLocaleLowerCase("tr");
    const liste = ozet.kullanicilar.filter((u) => !q || `${u.ad || ""} ${u.eposta || ""} ${u.rol}`.toLocaleLowerCase("tr").includes(q));
    const arama = el("input", { type: "search", class: "sy-girdi", placeholder: "Kullanıcı ara (ad, e-posta, rol)…", "aria-label": "Kullanıcı ara" }); arama.value = ara;
    arama.addEventListener("input", () => { ara = arama.value; const imlec = arama.selectionStart; ciz(); const yeni = govde.querySelector('input[aria-label="Kullanıcı ara"]'); yeni?.focus(); yeni?.setSelectionRange(imlec, imlec); });
    return el("section", { class: "sy-gy-bolum" },
      el("h4", { text: `Kullanıcılar (${liste.length}/${ozet.kullanicilar.length})` }),
      el("p", { class: "muted sy-not", text: "Yalnızca Gündem 360 verisi olan ya da özel kuralı bulunan hesaplar listelenir (en çok yer kaplayandan başlar)." }),
      arama,
      el("ul", { class: "sy-gy-liste" }, liste.length ? liste.map(kullaniciSatiri) : [el("li", { class: "muted", text: "Eşleşen kullanıcı yok." })]));
  }

  function silinenBolumu() {
    clearInterval(sayac);
    if (!silinenler.length) return el("section", { class: "sy-gy-bolum" }, el("h4", { text: "Geri alınabilir silmeler" }), el("p", { class: "muted sy-not", text: "Şu an geri alınabilecek silme yok." }));
    const alt = silinenler.map((s) => ({ s, kalan: s.kalan_sn, zaman: el("strong", { text: sure(s.kalan_sn) }) }));
    sayac = setInterval(() => { if (!kart.isConnected) { clearInterval(sayac); return; } let bitti = false; for (const a of alt) { a.kalan -= 1; a.zaman.textContent = sure(Math.max(0, a.kalan)); if (a.kalan <= 0) bitti = true; } if (bitti) { clearInterval(sayac); yukle(); } }, 1000);
    return el("section", { class: "sy-gy-bolum" },
      el("h4", { text: `Geri alınabilir silmeler (${silinenler.length})` }),
      el("ul", { class: "sy-gy-liste sy-gy-liste--kisa" }, alt.map(({ s, zaman }) => {
        const geri = dugme({ metin: "↩ Geri al", tur: "birincil", kucuk: true });
        geri.addEventListener("click", () => { geri.disabled = true; dene(async () => { const { error } = await supabase.rpc("gundem_silmeyi_geri_al", { p_id: s.id }); if (error) throw error; }, "Silme geri alındı ✓"); });
        return el("li", { class: "sy-gy-satir" }, el("div", { class: "sy-gy-ust" },
          el("div", { class: "sy-gy-kimlik" }, el("strong", { text: `${s.ad || s.eposta || "kullanıcı"} — ${KAPSAMLAR.find(([k]) => k === s.kapsam)?.[1] || s.kapsam}` }), el("small", { class: "muted", text: `${s.okunan} okundu · ${s.yerimi} liste · ${s.ozel} özel kaynak` })),
          el("span", { class: "muted" }, "kalan ", zaman), geri));
      })));
  }

  function ciz() {
    rozet.textContent = `${ozet.toplam.kullanici} kullanıcı · ${KB(ozet.toplam.bayt)}${ozet.kota.kayit_acik === false ? " · kayıt KAPALI" : ""}`;
    const yenile = dugme({ metin: "Listeyi yenile", ikonAdi: "yenile", tur: "ikincil", kucuk: true });
    yenile.addEventListener("click", () => yukle());
    const parcalar = [
      el("p", { class: "muted sy-not", text: `Toplam: ${ozet.toplam.kullanici} kullanıcı verisi (${KB(ozet.toplam.bayt)}) · son çekim kopyaları ${KB(ozet.toplam.akis_bayt)}. Son çekim kopyaları (gundem_akis) yedeğe girmez; kullanıcı verisi ve bu kurallar yedeğe girer.` }),
      mesaj ? el("p", { class: mesaj.startsWith("Hata") ? "auth-message error" : "muted", role: "status", text: mesaj }) : null,
      genelKural(), kotaBolumu(), bulBolumu(), kullanicilar(), silinenBolumu(), el("div", { class: "sy-eylemler" }, yenile)];
    govde.replaceChildren(...parcalar.filter(Boolean));
  }

  kapsayici.addEventListener("toggle", () => { if (kapsayici.open && !ozet) yukle(); }, { once: true });
  return kart;
}
