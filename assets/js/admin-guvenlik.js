/*
 * assets/js/admin-guvenlik.js — /panel/admin-guvenlik.html
 *
 * "Adminlerin birbirinin yetkisini düşürmesi / hesabı askıya alması"
 * akışının frontend'i. Sadece admin VEYA owner (Site Sahibi) girebilir
 * (bkz. requireAuth({role:"admin"}) — auth-guard.js'te 'owner' de admin
 * gibi her zaman geçer). Askıdaki bir admin bu sayfaya GİREMEZ (auth-guard
 * askidaAdminEngeli), dolayısıyla bu dosyanın kendisi "askıdaki kullanıcı
 * ne görür" durumunu ele almaz.
 *
 * Tüm gerçek yetki kontrolü veritabanı tarafında (migration
 * 0021_admin_karsilikli_denetim_owner_rolu.sql) — bu dosya sadece o
 * RPC'leri çağıran bir arayüz katmanıdır:
 *   - guvenlik_admin_listesi_getir()  -> admin/owner listesi + askı durumu
 *   - denetim_vakalarini_listele()    -> açık + geçmiş vakalar + oy sayıları
 *     + hedef adminin e-postası (bkz. migration 0024 § C)
 *   - admin_askiya_al(hedef, sebep)   -> "Acil Fren"
 *   - admin_denetim_oy_kullan(id, oy) -> çoğunluk oylaması
 *   - owner_denetim_karar(id, karar)  -> sadece owner, tek başına kapatır
 *   - denetim_vakasi_sil(id)          -> SADECE owner, tek bir vakayı siler
 *     (bkz. migration 0024 § B) — liste sayfalanmış (bkz. VAKA_SAYFA*
 *     altındaki not) çünkü çok sayıda vaka birikince tek uzun liste sayfayı
 *     taşırıyordu.
 *   - owner_kayitlari_ac_kapat(acik)  -> SADECE owner, üyelik kayıtlarını
 *     (site_settings.kayitlar_acik) açar/kapatır (bkz. migration
 *     0031_uyelik_kayitlarini_ac_kapat.sql). Bu sayfadaki ".sadece-owner"
 *     bölümü ("Üyelik Kayıtları") admin'den de tamamen gizlenir.
 *   - owner_kilit_modu_ayarla(aktif) -> SADECE owner, kilit modunu
 *     (site_settings.kilit_modu) açar/kapatır — açıkken owner DIŞINDA
 *     kimse github-yonetim panelinden içerik yazamaz/silemez (bkz.
 *     migration 0052_denetim_kaydi_ve_kilit_modu.sql ve
 *     github_icerik_yonetim_worker/worker.js'teki kontrol).
 *   - denetim_kayitlari tablosu (doğrudan select, RPC değil) -> SADECE
 *     owner okuyabilir (RLS) — github-yonetim Worker'ının verdiği her
 *     yazma denemesinin izi (kim/ne zaman/hangi dosya/sonuç).
 *   - owner_denetim_kaydi_sil(id) / owner_denetim_kayitlarini_temizle(tarih)
 *     -> SADECE owner, tek bir denetim kaydını ya da (parametre boşsa
 *     tümünü, doluysa o tarihten eskisini) topluca siler.
 */
import { supabase, showMessage, escapeHtml } from "./core/supabase-client.js";
import { tekKanal } from "./core/realtime.js";
import { requireAuthOrShowError } from "./auth/auth-guard.js";
import { el, tarihMetni, uyeAdi, uyeBilgileri, bilgiSatiri, ROL_ETIKETI } from "./gatekeeper/degisiklik-kaydi.js";
import { hata as trHata } from "./core/hata-metni.js";
import { uyeKodu, uyeEtiketi } from "./core/uye-kimlik.js";
import { denetimAciklamasi } from "./yonetim/denetim-aciklama.js";

const DURUM_ETIKETLERI = {
  askida: "🔴 Askıda — karar bekleniyor",
  kalici_dusuruldu: "⛔ Kalıcı olarak düşürüldü",
  iptal_edildi: "✅ İptal edildi (yetki iade edildi)",
  suresi_doldu_geri_acildi: "⏱️ Süresi doldu, otomatik geri açıldı",
};

// v.ben_oyum ("dusur"/"geri_ac") değerini "Oyumu Geri Al" butonunda
// okunabilir Türkçe metne çevirir (bkz. migration 0037 — RPC artık çağıran
// kişinin kendi oyunu da döndürüyor).
const OY_ETIKETLERI = {
  dusur: "Kalıcı Düşür",
  geri_ac: "Geri Aç",
};

let BEN = null; // { session, profile }
let ADMIN_LISTESI = [];

// Denetim vakaları sayfalaması — bkz. dosya başındaki not: RPC zaten en
// fazla 100 vaka döndürüyordu ama hepsini tek seferde çizmek, çok vakalı
// kurulumlarda sayfayı aşırı uzatıp taşırıyordu. uye-ayarlari.js'teki
// SAYFA/SAYFA_BOYUTU deseniyle AYNI, sadece bu sayfaya özel (ag- önekli).
let TUM_VAKALAR = [];
let VAKA_SAYFA = 1;
const VAKA_SAYFA_BOYUTU = 10;

async function init() {
  BEN = await requireAuthOrShowError({ role: "admin" });
  document.getElementById("loading")?.setAttribute("hidden", "");
  document.getElementById("app").hidden = false;

  if (BEN.profile.role !== "owner") {
    document.querySelectorAll(".sadece-owner").forEach((el) => el.setAttribute("hidden", ""));
  }

  wireAskiyaAlForm();
  wireKayitlarToggle();
  wireKilitModuToggle();
  wireDenetimKaydiKontrolleri();
  // KARARLILIK: Promise.all([...]) önceden kullanılıyordu — bunlardan
  // BİRİ bile hata fırlatırsa (ör. beklenmeyen bir istisna) Promise.all
  // hemen reddolur, wireRealtime() HİÇ çalışmaz VE henüz başarıyla
  // tamamlanabilecek diğer bölümlerin varsa geç gelen DOM güncellemeleri
  // de "yarım" bir izlenim bırakabilir. Promise.allSettled ile her
  // bölüm birbirinden BAĞIMSIZ ele alınıyor — biri başarısız olsa bile
  // diğerleri ve wireRealtime() normal çalışmaya devam ediyor (panel.js/
  // admin.js'teki "her bölüm bağımsız" prensibiyle tutarlı).
  const sonuclar = await Promise.allSettled([
    loadAdminListesi(),
    loadVakalar(),
    loadKayitDurumu(),
    loadKilitDurumu(),
    loadDenetimKayitlari(),
  ]);
  sonuclar.forEach((sonuc, i) => {
    if (sonuc.status === "rejected") {
      console.error(`admin-guvenlik.js: init adım ${i} başarısız:`, sonuc.reason);
    }
  });
  wireRealtime();
}

/* ---------------------------------------------------------------------- */
/* ÜYELİK KAYITLARI AÇ/KAPAT — SADECE owner (bkz. panel/admin-guvenlik.md   */
/* ".sadece-owner" bölümü ve migration 0031_uyelik_kayitlarini_ac_kapat.sql) */
/* ---------------------------------------------------------------------- */
async function loadKayitDurumu() {
  const etiket = document.getElementById("ag-kayitlar-durum");
  if (!etiket) return;

  // site_settings herkese açık okunabilir (bkz. migration 0001
  // "settings_select_anyone") — admin/owner ayrımı yapmaya gerek yok,
  // düz select yeterli.
  const { data, error } = await supabase
    .from("site_settings")
    .select("kayitlar_acik")
    .eq("id", 1)
    .single();

  if (error || !data) {
    etiket.textContent = "Okunamadı";
    return;
  }

  etiket.textContent = data.kayitlar_acik !== false ? "🟢 Açık" : "🔴 Kapalı";
}

function wireKayitlarToggle() {
  const acBtn = document.getElementById("ag-kayitlari-ac-btn");
  const kapatBtn = document.getElementById("ag-kayitlari-kapat-btn");
  const msg = document.getElementById("ag-kayitlar-message");
  if (!acBtn || !kapatBtn) return;

  async function ayarla(p_acik, btn) {
    btn.disabled = true;
    // owner_kayitlari_ac_kapat: SADECE owner çağırabilir (bkz. migration
    // 0031) — admin bu RPC'yi çağırsa bile veritabanı reddeder, burada
    // sadece bu düğmeleri ".sadece-owner" ile admin'den zaten gizliyoruz.
    const { error } = await supabase.rpc("owner_kayitlari_ac_kapat", { p_acik });
    btn.disabled = false;

    if (error) {
      showMessage(msg, "Değiştirilemedi: " + trHata(error), "error");
      return;
    }

    showMessage(
      msg,
      p_acik ? "Üyelik kayıtları açıldı." : "Üyelik kayıtları kapatıldı — yeni hesap oluşturulamayacak.",
      "success"
    );
    await loadKayitDurumu();
  }

  acBtn.addEventListener("click", () => ayarla(true, acBtn));
  kapatBtn.addEventListener("click", () => {
    if (!confirm("Üyelik kayıtlarını kapatmak istediğine emin misin? Kapalıyken kimse (Google ile de) yeni hesap oluşturamayacak.")) {
      return;
    }
    ayarla(false, kapatBtn);
  });
}

/* ---------------------------------------------------------------------- */
/* KİLİT MODU (Panic Button) — SADECE owner (bkz. panel/admin-guvenlik.md   */
/* ".sadece-owner" bölümü ve migration 0052_denetim_kaydi_ve_kilit_modu.sql) */
/* ---------------------------------------------------------------------- */
const KILIT_ALANLARI = [
  ["yorum", "Yorumlar", "Yorum yazma ve silme"],
  ["mesajlasma", "Mesajlaşma", "Mesaj gönderme ve silme"],
  ["notlar", "Not kasası", "Notlar ve ekleri"],
  ["kutuphane", "Akademik kütüphane", "Not, koleksiyon ve PDF işlemleri"],
  ["hesap", "Profil ve tercihler", "Üyenin kendi adı, fotoğrafı ve ayarları"],
  ["dosyalar", "Dosyalar", "Arşiv ve profil belgesi yükleme/silme"],
];
let KILIT = { aktif: false, acik: [], hazir: false };

async function loadKilitDurumu() {
  const anahtar = document.getElementById("ag-kilit-anahtar");
  const etiket = document.getElementById("ag-kilit-durum");
  if (!anahtar || !etiket) return;

  // site_settings herkese açık okunabilir (bkz. migration 0001 "settings_select_anyone").
  const { data, error } = await supabase.from("site_settings").select("*").eq("id", 1).single();
  if (error || !data) {
    etiket.textContent = "Okunamadı";
    anahtar.disabled = true;
    return;
  }
  KILIT = { aktif: data.kilit_modu === true, acik: data.kilit_acik_alanlar || [], hazir: Array.isArray(data.kilit_acik_alanlar) };
  anahtar.disabled = false;
  kilitCiz(KILIT.aktif);
}

// acik: ayar paneli görünsün mü (kilit etkinse ya da 2. aşamadaysa).
function kilitCiz(acik) {
  const anahtar = document.getElementById("ag-kilit-anahtar");
  const ayar = document.getElementById("ag-kilit-ayar");
  anahtar.checked = acik;
  ayar.hidden = !acik;
  document.getElementById("ag-kilit-onay").hidden = KILIT.aktif;
  document.getElementById("ag-kilit-durum").textContent = KILIT.aktif
    ? "AÇIK: kilitli alanlara yalnızca Site Sahibi yazabilir."
    : acik ? "Henüz etkin değil: açık kalacakları seçip onayla." : "Kapalı: herkes kendi yetkisince kullanabilir.";
  if (!acik) return;
  const kutu = document.getElementById("ag-kilit-alanlar");
  if (!KILIT.hazir) {
    kutu.replaceChildren(el("p", { class: "muted", text: "Alan seçimi için 0203 numaralı veritabanı dosyasını çalıştırmalısın." }));
    return;
  }
  kutu.replaceChildren(
    ...KILIT_ALANLARI.map(([ad, baslik, aciklama]) =>
      el("label", { class: "gy-toggle-satir" },
        el("span", { class: "gy-toggle" },
          el("input", { type: "checkbox", role: "switch", "data-ui-sessiz": true, value: ad, checked: KILIT.acik.includes(ad), onchange: kilitAlaniDegisti }),
          el("span", { class: "gy-toggle-track" }, el("span", { class: "gy-toggle-thumb" }))),
        el("span", { class: "gy-toggle-metin" }, el("strong", { text: baslik }), el("span", { class: "muted", text: aciklama }))))
  );
}

const seciliAlanlar = () => [...document.querySelectorAll("#ag-kilit-alanlar input:checked")].map((i) => i.value);
const kilitMesaji = (metin, tur) => showMessage(document.getElementById("ag-kilit-message"), metin, tur);

async function alanlariKaydet(alanlar) {
  if (!KILIT.hazir) return true;
  const { error } = await supabase.rpc("owner_kilit_alanlari_ayarla", { p_alanlar: alanlar });
  if (error) kilitMesaji("Kaydedilemedi: " + trHata(error), "error");
  return !error;
}

// Kilit etkinken her anahtar anında kaydedilir; 2. aşamada yalnızca onayda.
async function kilitAlaniDegisti() {
  KILIT.acik = seciliAlanlar();
  if (!KILIT.aktif) return;
  if (await alanlariKaydet(KILIT.acik)) kilitMesaji("Kaydedildi.", "success");
  await Promise.all([loadKilitDurumu(), loadDenetimKayitlari()]);
}

async function kilitDurumuAyarla(aktif) {
  const { error } = await supabase.rpc("owner_kilit_modu_ayarla", { p_aktif: aktif });
  if (error) kilitMesaji("Değiştirilemedi: " + trHata(error), "error");
  else kilitMesaji(aktif ? "Kilit modu AÇILDI." : "Kilit modu kapatıldı.", "success");
  await Promise.all([loadKilitDurumu(), loadDenetimKayitlari()]);
}

function wireKilitModuToggle() {
  const anahtar = document.getElementById("ag-kilit-anahtar");
  if (!anahtar) return;
  anahtar.addEventListener("change", () => {
    if (anahtar.checked) return kilitCiz(true); // 1. aşama: yalnızca seçenekler açılır
    if (!KILIT.aktif) return kilitCiz(false);
    if (!confirm("Kilit modu kapatılsın mı? Herkes kendi yetkisince yeniden işlem yapabilecek.")) return kilitCiz(true);
    kilitDurumuAyarla(false);
  });
  document.getElementById("ag-kilit-vazgec-btn")?.addEventListener("click", () => loadKilitDurumu());
  document.getElementById("ag-kilit-hepsi-btn")?.addEventListener("click", () => {
    document.querySelectorAll("#ag-kilit-alanlar input").forEach((i) => (i.checked = false));
    kilitAlaniDegisti();
  });
  document.getElementById("ag-kilit-etkinlestir-btn")?.addEventListener("click", async (e) => {
    const dugme = e.currentTarget;
    if (!confirm("Kilit modu etkinleşecek: kırmızı alanlarda senden başka hiç kimse işlem yapamayacak. Emin misin?")) return;
    dugme.disabled = true;
    if (await alanlariKaydet(seciliAlanlar())) await kilitDurumuAyarla(true);
    dugme.disabled = false;
  });
}

/* ---------------------------------------------------------------------- */
/* DENETİM KAYDI (Audit Log) — SADECE owner (bkz. panel/admin-guvenlik.md   */
/* ".sadece-owner" bölümü ve migration 0052). github_icerik_yonetim_worker  */
/* tarafından service_role ile yazılan satırları listeler; owner tek tek   */
/* ya da toplu (owner_denetim_kaydi_sil / owner_denetim_kayitlarini_temizle) */
/* silebilir. Sayfalama ag-vaka-* ile AYNI istemci-taraflı desen.          */
/* ---------------------------------------------------------------------- */
let TUM_DENETIM_KAYITLARI = [];
let DENETIM_SAYFA = 1;
const DENETIM_SAYFA_BOYUTU = 20;

async function loadDenetimKayitlari() {
  const kutu = document.getElementById("ag-denetim-listesi");
  if (!kutu) return;

  // RLS (migration 0052 "denetim_kayitlari_select_owner") zaten sadece
  // owner'ın SELECT yapmasına izin veriyor — admin bu sorguyu atsa bile
  // boş sonuç alır, bu bölüm admin'den ".sadece-owner" ile zaten gizli.
  // ip / user_agent / aktor_bilgi migration 0068 ile geldi; henüz çalıştırılmadıysa
  // eski sütunlarla devam edilir (panel bozulmaz).
  const TEMEL = "id, olusturuldu, aktor_id, aktor_email, aktor_rol, yontem, hedef_yol, sonuc, ret_nedeni";
  let { data, error } = await supabase
    .from("denetim_kayitlari")
    .select(`${TEMEL}, ip, user_agent, aktor_bilgi`)
    .order("olusturuldu", { ascending: false })
    .limit(500);
  if (error && /ip|user_agent|aktor_bilgi|column/i.test(error.message || "")) {
    ({ data, error } = await supabase
      .from("denetim_kayitlari")
      .select(TEMEL)
      .order("olusturuldu", { ascending: false })
      .limit(500));
  }

  if (error) {
    kutu.replaceChildren(el("p", { class: "muted", text: `Denetim kaydı yüklenemedi: ${trHata(error)}` }));
    renderDenetimSayfalama(0, 0);
    return;
  }

  TUM_DENETIM_KAYITLARI = data || [];
  renderDenetimListesi();
}

function denetimFiltreDegeri() {
  return document.getElementById("ag-denetim-filtre")?.value || "hepsi";
}

function renderDenetimListesi() {
  const kutu = document.getElementById("ag-denetim-listesi");
  if (!kutu) return;

  const filtre = denetimFiltreDegeri();
  const ara = AG_KUCUK(document.getElementById("ag-denetim-ara")?.value.trim());
  const filtreliListe = TUM_DENETIM_KAYITLARI.filter((k) => {
    if (filtre !== "hepsi" && k.sonuc !== filtre) return false;
    if (!ara) return true;
    const a = denetimAciklamasi(k);
    return AG_KUCUK(`${aktorAdi(k)} ${a.baslik} ${a.tur} ${a.dosya} ${k.ret_nedeni || ""} ${tarihMetni(k.olusturuldu)}`).includes(ara);
  });

  if (filtreliListe.length === 0) {
    kutu.replaceChildren(el("p", { class: "muted", text: "Bu filtreyle eşleşen kayıt yok." }));
    renderDenetimSayfalama(0, 0);
    return;
  }

  const toplamSayfa = Math.max(1, Math.ceil(filtreliListe.length / DENETIM_SAYFA_BOYUTU));
  if (DENETIM_SAYFA > toplamSayfa) DENETIM_SAYFA = toplamSayfa;
  const baslangic = (DENETIM_SAYFA - 1) * DENETIM_SAYFA_BOYUTU;
  const sayfaVerisi = filtreliListe.slice(baslangic, baslangic + DENETIM_SAYFA_BOYUTU);

  kutu.replaceChildren(el("div", { class: "gk-log-liste" }, sayfaVerisi.map((k) => denetimKayitOgesi(k, { vurgulu: k === TUM_DENETIM_KAYITLARI[0] }))));
  kutu.scrollTop = 0;
  renderDenetimSayfalama(toplamSayfa, filtreliListe.length);
}

// Gösterilen ad: hiçbir yerde e-posta kullanılmaz.
function aktorAdi(k) {
  const bilgi = k.aktor_bilgi && Object.keys(k.aktor_bilgi).length ? { ...k.aktor_bilgi, email: null } : null;
  const ad = bilgi ? uyeAdi(bilgi) : "Bilinmeyen üye";
  if (ad !== "Bilinmeyen üye") return ad;
  return ADMIN_LISTESI.find((u) => u.id === k.aktor_id)?.full_name || (k.aktor_id ? "Adı kayıtlı olmayan üye" : "Sistem");
}

function cihazMetni(ua) {
  if (!ua) return "";
  const t = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Bilinmeyen tarayıcı";
  const s = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "bilinmeyen cihaz";
  return `${t} · ${s}`;
}

// Her kayıt: küçük özet satırı (tıklanabilir) -> genişleyince üye bilgileri, IP, tarayıcı, neden, silme.
function denetimKayitOgesi(k, { vurgulu = false } = {}) {
  const basarili = k.sonuc === "izin_verildi";
  const bilgi = k.aktor_bilgi && Object.keys(k.aktor_bilgi).length ? k.aktor_bilgi : null;
  const ad = aktorAdi(k);
  const aciklama = denetimAciklamasi(k);
  const rol = ROL_ETIKETI[k.aktor_rol] || k.aktor_rol || "";

  const silBtn = el("button", {
    type: "button",
    class: "btn-danger csp-w-auto gk-log-sil",
    text: "🗑️ Bu kaydı sil (sadece Site Sahibi)",
    onclick: async (olay) => {
      if (!confirm("Bu denetim kaydını kalıcı olarak silmek istediğine emin misin? Bu işlem GERİ ALINAMAZ.")) return;
      const d = olay.currentTarget;
      d.disabled = true;
      const { error } = await supabase.rpc("owner_denetim_kaydi_sil", { p_id: k.id });
      if (error) {
        d.disabled = false;
        alert("Kayıt silinemedi: " + trHata(error));
        return;
      }
      await loadDenetimKayitlari();
    },
  });

  const uyeAlani = el("div", { class: "gk-log-uye-alani" });
  const uyeCiz = (b, baslik) => uyeAlani.replaceChildren(uyeBilgileri(b, baslik, { epostaGizle: true }));
  if (bilgi) {
    uyeCiz(bilgi, "İşlemi yapan üye (işlem anındaki bilgiler)");
  } else {
    uyeCiz({ full_name: ad, role: k.aktor_rol, id: k.aktor_id }, "İşlemi yapan üye (kayıtta sadece bu kadarı var)");
  }

  const islem = el(
    "div",
    { class: "gk-log-blok" },
    el("h5", { text: "İşlem bilgisi" }),
    el(
      "dl",
      { class: "gk-log-dl" },
      bilgiSatiri("Zaman", tarihMetni(k.olusturuldu)),
      bilgiSatiri("Ne oldu", aciklama.baslik),
      bilgiSatiri("Bölüm", aciklama.tur),
      bilgiSatiri("Dosya", aciklama.dosya),
      bilgiSatiri("Teknik kayıt", `${k.yontem} ${k.hedef_yol}`),
      bilgiSatiri("Sonuç", basarili ? "İzin verildi" : "Reddedildi"),
      bilgiSatiri("Neden", k.ret_nedeni),
      bilgiSatiri("IP adresi", k.ip),
      bilgiSatiri("Tarayıcı / cihaz", k.user_agent),
      bilgiSatiri("Kayıt no", k.id)
    )
  );

  const ozet = el(
    "summary",
    { class: "gk-log-ozet" },
    el(
      "span",
      { class: "gk-log-baslik" },
      vurgulu ? el("span", { class: "gk-log-etiket", text: "Son kayıt" }) : null,
      el("strong", { text: ad }),
      rol ? el("span", { class: "muted", text: ` · ${rol}` }) : null,
      el("span", { class: basarili ? "gk-log-durum-ok" : "gk-log-durum-red", text: basarili ? "🟢 İzin verildi" : "🔴 Reddedildi" })
    ),
    el("span", { class: "gk-log-metin", text: aciklama.baslik }),
    !basarili && k.ret_nedeni ? el("span", { class: "gk-log-neden", text: `Neden: ${k.ret_nedeni}` }) : null,
    el("span", { class: "gk-log-zaman muted", text: [tarihMetni(k.olusturuldu), aciklama.tur, cihazMetni(k.user_agent)].filter(Boolean).join(" · ") }),
    el("span", { class: "gk-log-ipucu muted", text: "Ayrıntı için tıkla" })
  );

  const kok = el("details", { class: `gk-log${vurgulu ? " gk-log-vurgulu" : ""}` }, ozet, el("div", { class: "gk-log-ayrinti" }, islem, uyeAlani, el("div", { class: "csp-flex-gap10-wrap" }, silBtn)));

  // Eski kayıtlarda (migration 0068 öncesi) anlık görüntü yok: ilk açılışta üyenin GÜNCEL bilgisini getir.
  if (!bilgi && k.aktor_id) {
    kok.addEventListener(
      "toggle",
      async () => {
        if (!kok.open) return;
        const { data } = await supabase.rpc("owner_uye_goruntusu", { p_user_id: k.aktor_id });
        if (data && Object.keys(data).length) uyeCiz(data, "İşlemi yapan üye (GÜNCEL bilgiler — kayıt eski, anlık görüntüsü yok)");
      },
      { once: true }
    );
  }
  return kok;
}

function renderDenetimSayfalama(toplamSayfa, toplamSonuc) {
  const alan = document.getElementById("ag-denetim-sayfalama");
  if (!alan) return;

  if (toplamSonuc === 0 || toplamSayfa <= 1) {
    alan.innerHTML = "";
    return;
  }

  alan.innerHTML = `
    <button type="button" class="uya-sayfa-btn" id="ag-denetim-sayfa-onceki" ${DENETIM_SAYFA <= 1 ? "disabled" : ""}>‹ Önceki</button>
    <span class="uya-sayfa-gosterge">Sayfa ${DENETIM_SAYFA} / ${toplamSayfa} (${toplamSonuc} kayıt)</span>
    <button type="button" class="uya-sayfa-btn" id="ag-denetim-sayfa-sonraki" ${DENETIM_SAYFA >= toplamSayfa ? "disabled" : ""}>Sonraki ›</button>
  `;

  document.getElementById("ag-denetim-sayfa-onceki")?.addEventListener("click", () => {
    if (DENETIM_SAYFA <= 1) return;
    DENETIM_SAYFA--;
    renderDenetimListesi();
    document.getElementById("ag-denetim-listesi")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  document.getElementById("ag-denetim-sayfa-sonraki")?.addEventListener("click", () => {
    DENETIM_SAYFA++;
    renderDenetimListesi();
    document.getElementById("ag-denetim-listesi")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function wireDenetimKaydiKontrolleri() {
  const filtre = document.getElementById("ag-denetim-filtre");
  const yenileBtn = document.getElementById("ag-denetim-yenile-btn");
  const otuzGunBtn = document.getElementById("ag-denetim-30gun-temizle-btn");
  const hepsiBtn = document.getElementById("ag-denetim-hepsi-temizle-btn");
  const msg = document.getElementById("ag-denetim-message");
  if (!filtre) return;

  document.getElementById("ag-denetim-ara")?.addEventListener("input", () => {
    DENETIM_SAYFA = 1;
    renderDenetimListesi();
  });

  filtre.addEventListener("change", () => {
    DENETIM_SAYFA = 1;
    renderDenetimListesi();
  });

  yenileBtn?.addEventListener("click", () => loadDenetimKayitlari());

  // "Hepsini genişlet / daralt": o sayfadaki tüm küçük kartları tek tıkla geniş ayrıntıya çevirir.
  if (yenileBtn && !document.getElementById("ag-denetim-genislet-btn")) {
    const genisletBtn = el("button", { id: "ag-denetim-genislet-btn", type: "button", class: "btn-secondary csp-w-auto", text: "↕ Hepsini genişlet" });
    genisletBtn.addEventListener("click", () => {
      const kartlar = [...document.querySelectorAll("#ag-denetim-listesi details.gk-log")];
      const hepsiAcik = kartlar.length > 0 && kartlar.every((d) => d.open);
      kartlar.forEach((d) => (d.open = !hepsiAcik));
      genisletBtn.textContent = hepsiAcik ? "↕ Hepsini genişlet" : "↕ Hepsini daralt";
    });
    yenileBtn.after(genisletBtn);
  }

  otuzGunBtn?.addEventListener("click", async () => {
    if (
      !confirm(
        "30 günden eski TÜM denetim kayıtları kalıcı olarak silinecek. Bu işlem GERİ ALINAMAZ. Emin misin?"
      )
    ) {
      return;
    }

    otuzGunBtn.disabled = true;
    const otuzGunOnce = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabase.rpc("owner_denetim_kayitlarini_temizle", {
      p_su_tarihten_once: otuzGunOnce,
    });
    otuzGunBtn.disabled = false;

    if (error) {
      showMessage(msg, "Temizlenemedi: " + trHata(error), "error");
      return;
    }
    showMessage(msg, `${data ?? 0} kayıt silindi.`, "success");
    await loadDenetimKayitlari();
  });

  hepsiBtn?.addEventListener("click", async () => {
    if (
      !confirm(
        "TÜM denetim kayıtları (istisnasız hepsi) kalıcı olarak silinecek. Bu işlem GERİ ALINAMAZ. Emin misin?"
      )
    ) {
      return;
    }
    if (!confirm("Son bir kez soruyoruz: gerçekten TÜM denetim kaydını silmek istiyor musun?")) {
      return;
    }

    hepsiBtn.disabled = true;
    const { data, error } = await supabase.rpc("owner_denetim_kayitlarini_temizle", {
      p_su_tarihten_once: null,
    });
    hepsiBtn.disabled = false;

    if (error) {
      showMessage(msg, "Temizlenemedi: " + trHata(error), "error");
      return;
    }
    showMessage(msg, `${data ?? 0} kayıt silindi.`, "success");
    await loadDenetimKayitlari();
  });
}

/* Admin listesi: canlı arama (isim / e-posta) + rol filtresi.
   Türkçe büyük/küçük harf duyarlı karşılaştırma (İ/ı) için toLocaleLowerCase("tr"). */
const AG_KUCUK = (v) => String(v ?? "").toLocaleLowerCase("tr");
let agFiltreBagli = false;

function adminListesiniCiz() {
  const kutu = document.getElementById("ag-admin-listesi");
  const sayac = document.getElementById("ag-admin-sayac");
  if (!kutu) return;
  const q = AG_KUCUK(document.getElementById("ag-admin-ara")?.value.trim());
  const rol = document.getElementById("ag-admin-rol")?.value || "";

  const liste = ADMIN_LISTESI.filter((u) => {
    if (rol === "askida" && !u.is_suspended) return false;
    if (rol && rol !== "askida" && u.role !== rol) return false;
    if (!q) return true;
    const rolMetni = u.role === "owner" ? "site sahibi owner" : "yönetici admin";
    return AG_KUCUK(`${u.full_name || ""} ${uyeKodu(u.id)} ${rolMetni}`).includes(q) || EPOSTA_ESLESEN.has(u.id);
  });

  if (sayac) sayac.textContent = `${liste.length} / ${ADMIN_LISTESI.length} kişi gösteriliyor`;
  if (liste.length === 0) {
    kutu.innerHTML = `<p class="muted">Eşleşen yönetici bulunamadı.</p>`;
    return;
  }
  kutu.innerHTML = liste.map(
    (u) => `
    <div class="uya-kart" data-id="${escapeHtml(u.id)}">
      <div class="uya-kart-ust">
        <div class="uya-kart-kimlik">
          <strong>${escapeHtml(u.full_name || "Adsız yönetici")}</strong> <span class="muted">${uyeKodu(u.id)}</span>
        </div>
        <span class="uya-rol-etiket uya-rol-etiket--${u.role === "owner" ? "owner" : "admin"}">
          ${u.role === "owner" ? "Site Sahibi" : "Yönetici"}${u.is_suspended ? " · 🔴 Askıda" : ""}
        </span>
      </div>
    </div>`
  ).join("");
}

function adminListesiFiltreBagla() {
  if (agFiltreBagli) return;
  agFiltreBagli = true;
  document.getElementById("ag-admin-ara")?.addEventListener("input", async (e) => {
    await epostaIleBul(e.target.value);
    adminListesiniCiz();
  });
  document.getElementById("ag-admin-rol")?.addEventListener("change", adminListesiniCiz);
}

/* ---------------------------------------------------------------------- */
/* ADMİN LİSTESİ + "Askıya Al" formunun hedef dropdown'ı                   */
/* ---------------------------------------------------------------------- */
let EPOSTA_ESLESEN = new Set();
let epostaSira = 0;
// Tam e-posta yazıldığında sunucu yalnızca eşleşen kimliği döndürür; adres ekranda hiç listelenmez.
async function epostaIleBul(metin) {
  const sira = ++epostaSira;
  const q = String(metin || "").trim();
  let bulunan = [];
  if (/^\S+@\S+\.\S+$/.test(q)) {
    const { data } = await supabase.rpc("guvenlik_admin_eposta_ara", { p_eposta: q });
    bulunan = (data || []).map((x) => (typeof x === "string" ? x : Object.values(x)[0]));
  }
  if (sira === epostaSira) EPOSTA_ESLESEN = new Set(bulunan);
}

/* Askıya alınacak kişi: arama kutusu + sonuç listesi. */
function hedefAdaylari() {
  return ADMIN_LISTESI.filter((u) => u.role === "admin" && !u.is_suspended && u.id !== BEN.session.user.id);
}

function hedefSonuclariniCiz() {
  const kutu = document.getElementById("ag-hedef-sonuc");
  const gizli = document.getElementById("ag-hedef-admin");
  if (!kutu || !gizli) return;
  const q = AG_KUCUK(document.getElementById("ag-hedef-ara")?.value.trim());
  const adaylar = hedefAdaylari();
  const liste = adaylar.filter((u) => !q || AG_KUCUK(`${u.full_name} ${uyeKodu(u.id)}`).includes(q) || EPOSTA_ESLESEN.has(u.id));
  if (!liste.some((u) => u.id === gizli.value)) gizli.value = "";
  if (!liste.length) {
    kutu.replaceChildren(el("p", { class: "muted ag-hedef-bos", text: adaylar.length ? "Eşleşen admin yok. E-posta ile ararken adresi eksiksiz yaz." : "Askıya alınabilecek başka admin yok." }));
    return;
  }
  kutu.replaceChildren(
    ...liste.map((u) =>
      el("button", {
        type: "button",
        class: "ag-hedef-satir",
        "aria-pressed": gizli.value === u.id ? "true" : "false",
        text: uyeEtiketi(u.full_name, u.id),
        onclick: () => {
          gizli.value = u.id;
          hedefSonuclariniCiz();
        },
      }))
  );
}

async function loadAdminListesi() {
  const kutu = document.getElementById("ag-admin-listesi");
  if (!kutu) return;

  const { data, error } = await supabase.rpc("guvenlik_admin_listesi_getir");
  if (error) {
    kutu.innerHTML = `<p class="muted">Liste yüklenemedi: ${escapeHtml(trHata(error))}</p>`;
    return;
  }
  ADMIN_LISTESI = data || [];

  adminListesiniCiz();
  adminListesiFiltreBagla();
  hedefSonuclariniCiz();
}

/* ---------------------------------------------------------------------- */
/* ASKIYA ALMA ("Acil Fren")                                               */
/* ---------------------------------------------------------------------- */
function wireAskiyaAlForm() {
  const form = document.getElementById("ag-askiya-al-form");
  const msg = document.getElementById("ag-askiya-al-message");
  if (!form) return;

  const ara = document.getElementById("ag-hedef-ara");
  ara?.addEventListener("input", async () => {
    await epostaIleBul(ara.value);
    hedefSonuclariniCiz();
  });
  ara?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.preventDefault(); // aramada Enter formu göndermesin
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const hedefId = document.getElementById("ag-hedef-admin").value;
    const sebep = document.getElementById("ag-sebep").value.trim();

    if (!hedefId) {
      showMessage(msg, "Askıya alınacak bir admin seç.", "error");
      return;
    }
    if (sebep.length < 5) {
      showMessage(msg, "Sebep en az 5 karakter olmalı — bu, denetim kaydına (audit log) geçer.", "error");
      return;
    }
    if (
      !confirm(
        "Bu admin'in TÜM oturumları anında sonlandırılacak ve hesabı denetim vakası kapanana kadar askıya alınacak. Emin misin?"
      )
    ) {
      return;
    }

    const { error } = await supabase.rpc("admin_askiya_al", {
      p_hedef_admin_id: hedefId,
      p_sebep: sebep,
    });

    if (error) {
      showMessage(msg, "Askıya alma başarısız: " + trHata(error), "error");
      return;
    }

    showMessage(msg, "Admin askıya alındı, tüm oturumları sonlandırıldı. Karar için aşağıdaki vakayı takip et.", "success");
    form.reset();
    await Promise.all([loadAdminListesi(), loadVakalar()]);
  });
}

/* ---------------------------------------------------------------------- */
/* DENETİM VAKALARI LİSTESİ + OYLAMA + OWNER KARARI                        */
/* ---------------------------------------------------------------------- */
async function loadVakalar() {
  const kutu = document.getElementById("ag-vaka-listesi");
  if (!kutu) return;

  const { data, error } = await supabase.rpc("denetim_vakalarini_listele");
  if (error) {
    kutu.innerHTML = `<p class="muted">Vakalar yüklenemedi: ${escapeHtml(trHata(error))}</p>`;
    renderVakaSayfalama(0, 0);
    return;
  }
  TUM_VAKALAR = data || [];

  if (TUM_VAKALAR.length === 0) {
    kutu.innerHTML = `<p class="muted">Henüz hiç denetim vakası yok.</p>`;
    renderVakaSayfalama(0, 0);
    return;
  }

  renderVakaListesi();
}

function renderVakaListesi() {
  const kutu = document.getElementById("ag-vaka-listesi");
  if (!kutu) return;

  const toplamSayfa = Math.max(1, Math.ceil(TUM_VAKALAR.length / VAKA_SAYFA_BOYUTU));
  if (VAKA_SAYFA > toplamSayfa) VAKA_SAYFA = toplamSayfa;
  const baslangic = (VAKA_SAYFA - 1) * VAKA_SAYFA_BOYUTU;
  const sayfaVerisi = TUM_VAKALAR.slice(baslangic, baslangic + VAKA_SAYFA_BOYUTU);

  kutu.innerHTML = sayfaVerisi.map((v) => vakaKartHtml(v)).join("");
  wireVakaOlaylari(kutu);

  if (BEN.profile.role !== "owner") {
    kutu.querySelectorAll(".sadece-owner").forEach((el) => el.setAttribute("hidden", ""));
  }

  renderVakaSayfalama(toplamSayfa, TUM_VAKALAR.length);
}

function renderVakaSayfalama(toplamSayfa, toplamSonuc) {
  const alan = document.getElementById("ag-vaka-sayfalama");
  if (!alan) return;

  if (toplamSonuc === 0 || toplamSayfa <= 1) {
    alan.innerHTML = "";
    return;
  }

  alan.innerHTML = `
    <button type="button" class="uya-sayfa-btn" id="ag-vaka-sayfa-onceki" ${VAKA_SAYFA <= 1 ? "disabled" : ""}>‹ Önceki</button>
    <span class="uya-sayfa-gosterge">Sayfa ${VAKA_SAYFA} / ${toplamSayfa} (${toplamSonuc} vaka)</span>
    <button type="button" class="uya-sayfa-btn" id="ag-vaka-sayfa-sonraki" ${VAKA_SAYFA >= toplamSayfa ? "disabled" : ""}>Sonraki ›</button>
  `;

  document.getElementById("ag-vaka-sayfa-onceki")?.addEventListener("click", () => {
    if (VAKA_SAYFA <= 1) return;
    VAKA_SAYFA--;
    renderVakaListesi();
    document.getElementById("ag-vaka-listesi")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  document.getElementById("ag-vaka-sayfa-sonraki")?.addEventListener("click", () => {
    VAKA_SAYFA++;
    renderVakaListesi();
    document.getElementById("ag-vaka-listesi")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function vakaKartHtml(v) {
  const askida = v.durum === "askida";
  const benKendiVakamMi = v.hedef_admin_id === BEN.session.user.id;
  const gerekliOyMetni =
    v.gerekli_oy_sayisi === null
      ? "Oylamayla otomatik sonuçlanamaz — sadece Owner kararı veya süre dolumu (2 adminlik senaryo, bkz. yardım metni)"
      : `${v.gerekli_oy_sayisi} oy gerekiyor`;

  return `
    <div class="uya-kart ag-vaka-kart" data-id="${v.id}">
      <div class="uya-kart-ust">
        <div class="uya-kart-kimlik">
          <strong>${escapeHtml(v.hedef_ad || "—")}</strong>
          ${v.hedef_email ? `<span class="uya-email muted">${escapeHtml(v.hedef_email)}</span>` : ""}
          <span class="muted">Başlatan: ${escapeHtml(v.baslatan_ad || "—")}</span>
        </div>
        <span class="uya-rol-etiket">${DURUM_ETIKETLERI[v.durum] || v.durum}</span>
      </div>
      <p><strong>Sebep:</strong> ${escapeHtml(v.sebep)}</p>
      <div class="uya-kart-meta">
        <span>Açıldı: ${new Date(v.created_at).toLocaleString("tr-TR")}</span>
        <span>Karar süresi: ${new Date(v.karar_son_tarihi).toLocaleString("tr-TR")}</span>
        <span>Oylar — Düşür: ${v.dusur_oylari} · Geri Aç: ${v.geri_ac_oylari} (${escapeHtml(gerekliOyMetni)})</span>
      </div>
      ${
        askida && !benKendiVakamMi
          ? `
        <div class="uya-kart-aksiyonlar">
          <button class="btn-danger tablo-aksiyon-btn ag-oy-btn" data-id="${v.id}" data-oy="dusur">Kalıcı Düşür (oy ver)</button>
          <button class="btn-secondary tablo-aksiyon-btn ag-oy-btn" data-id="${v.id}" data-oy="geri_ac">Geri Aç (oy ver)</button>
          ${
            v.ben_oyum
              ? `<button class="btn-secondary tablo-aksiyon-btn ag-oy-geri-al-btn" data-id="${v.id}">↩️ Oyumu Geri Al (şu an: ${OY_ETIKETLERI[v.ben_oyum] || v.ben_oyum})</button>`
              : ""
          }
          <span class="sadece-owner">
            <button class="btn-danger tablo-aksiyon-btn ag-owner-karar-btn" data-id="${v.id}" data-karar="dusur">Owner: Kesin Düşür</button>
            <button class="btn-secondary tablo-aksiyon-btn ag-owner-karar-btn" data-id="${v.id}" data-karar="iptal">Owner: Kesin İptal</button>
          </span>
        </div>`
          : askida && benKendiVakamMi
          ? `<p class="muted">Bu senin kendi vakan — kendi lehine/aleyhine oy kullanamazsın.</p>`
          : ""
      }
      ${
        !askida
          ? `
        <div class="uya-kart-aksiyonlar sadece-owner">
          <button class="btn-danger tablo-aksiyon-btn ag-vaka-sil-btn" data-id="${v.id}">🗑️ Vakayı Sil</button>
        </div>`
          : ""
      }
    </div>`;
}

function wireVakaOlaylari(kutu) {
  kutu.querySelectorAll(".ag-oy-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const { error } = await supabase.rpc("admin_denetim_oy_kullan", {
        p_denetim_id: btn.dataset.id,
        p_oy: btn.dataset.oy,
      });
      if (error) {
        alert("Oy kaydedilemedi: " + trHata(error));
        return;
      }
      await Promise.all([loadAdminListesi(), loadVakalar()]);
    });
  });

  // Oy geri alma (bkz. migration 0037) — sadece daha önce oy kullanmış
  // kişide görünen buton (vakaKartHtml içinde v.ben_oyum kontrolü var).
  kutu.querySelectorAll(".ag-oy-geri-al-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Bu vakadaki oyunu geri almak istediğine emin misin?")) return;

      btn.disabled = true;
      const { error } = await supabase.rpc("admin_denetim_oy_geri_al", {
        p_denetim_id: btn.dataset.id,
      });
      btn.disabled = false;

      if (error) {
        alert("Oy geri alınamadı: " + trHata(error));
        return;
      }
      await Promise.all([loadAdminListesi(), loadVakalar()]);
    });
  });

  kutu.querySelectorAll(".ag-owner-karar-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const karar = btn.dataset.karar;
      const uyari =
        karar === "dusur"
          ? "Owner kararıyla bu admin KALICI olarak düşürülecek. Emin misin?"
          : "Owner kararıyla askı iptal edilip yetki iade edilecek. Emin misin?";
      if (!confirm(uyari)) return;

      const { error } = await supabase.rpc("owner_denetim_karar", {
        p_denetim_id: btn.dataset.id,
        p_karar: karar,
      });
      if (error) {
        alert("Owner kararı uygulanamadı: " + trHata(error));
        return;
      }
      await Promise.all([loadAdminListesi(), loadVakalar()]);
    });
  });

  // Vaka silme (bkz. dosya başındaki not, migration 0024 § B) — SADECE
  // owner'a görünür (sadece-owner sınıfı), tek seferde tek bir vaka siler.
  kutu.querySelectorAll(".ag-vaka-sil-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (
        !confirm(
          "Bu denetim vakasını kalıcı olarak silmek üzeresin. Bu işlem GERİ ALINAMAZ (audit izinin kendisi ayrıca loglanır, ama bu vaka kartı bir daha görünmez). Emin misin?"
        )
      ) {
        return;
      }

      btn.disabled = true;
      const { error } = await supabase.rpc("denetim_vakasi_sil", { p_denetim_id: btn.dataset.id });
      btn.disabled = false;

      if (error) {
        alert("Vaka silinemedi: " + trHata(error));
        return;
      }
      await loadVakalar();
    });
  });
}

/* ---------------------------------------------------------------------- */
/* GERÇEK ZAMANLI GÜNCELLEME                                               */
/* Başka bir admin bir vakayı değiştirdiğinde (oy verdi, owner karar       */
/* verdi, zaman aşımı işlendi) sayfa yenilemeden anında yansısın diye.     */
/* ---------------------------------------------------------------------- */
function wireRealtime() {
  tekKanal("admin-guvenlik-degisiklikler")
    .on("postgres_changes", { event: "*", schema: "public", table: "admin_denetim" }, () => {
      loadVakalar();
      loadAdminListesi();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "admin_denetim_oylari" }, () => {
      loadVakalar();
    })
    .subscribe();
}

init();
