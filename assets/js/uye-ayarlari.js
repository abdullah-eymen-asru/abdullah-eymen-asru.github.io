/*
 * assets/js/uye-ayarlari.js — /panel/uye-ayarlari.html
 *
 * "Kullanıcılar & Roller" bölümü admin.md'den BURAYA taşındı (bkz. panel/
 * uye-ayarlari.md başındaki not). Taşınma sebebi: üye sayısı 100+'a
 * çıkınca tek sayfalık dev bir tablo hem admin panelinin diğer bölümlerini
 * (içerik yönetimi, dosya paylaşımı) aşağı itiyor hem de kendi başına
 * yönetilemez hale geliyordu. Bu sayfa SADECE admin'e açık
 * (requireAuth({role:'admin'})) — manager (İçerik Sorumlusu) buraya
 * giremez, tıpkı önceki "Kullanıcılar & Roller" sekmesinde olduğu gibi.
 *
 * Tasarım admin.md'nin sekmeli/tek-tablo görünümünden BİLİNÇLİ olarak
 * farklı: üstte özet istatistik kartları, altında arama + rol filtresi +
 * sayfa başına gösterim seçili bir araç çubuğu, sonra üye başına bir KART
 * (dev bir <table> değil) — büyük listelerde yatay kaydırma yerine dikey
 * akan, sayfalanmış (pagination) bir liste. Aynı veri (profiles), aynı
 * RPC'ler (admin_set_user_role) ve aynı Edge Function'lar
 * (admin-change-email, delete-account) — sadece görünüm/gezinme farklı.
 */
import { uyeKodu, uyeEtiketi, maskele } from "./core/uye-kimlik.js";
import { supabase, showMessage, escapeHtml, kucukHarfeCevirTr, kullaniciAramayaUyuyorMu } from "./core/supabase-client.js";
import { sayiKisa, sayiTam } from "./core/sayi-bicim.js";
import { tekKanal } from "./core/realtime.js";
import { requireAuthOrShowError } from "./auth/auth-guard.js";
import { hata as trHata } from "./core/hata-metni.js";

const DELETE_ACCOUNT_FUNCTION_URL =
  "https://eahvcirspmvntffzphye.supabase.co/functions/v1/delete-account";
const ADMIN_INVITE_FUNCTION_URL =
  "https://eahvcirspmvntffzphye.supabase.co/functions/v1/admin-invite-user";
const ADMIN_CHANGE_EMAIL_FUNCTION_URL =
  "https://eahvcirspmvntffzphye.supabase.co/functions/v1/admin-change-email";

const ROL_ETIKETLERI = {
  user: "Üye",
  special_user: "Özel Üye",
  editor: "Yazar",
  manager: "İçerik Sorumlusu",
  admin: "Yönetici",
  // BUG FİX: 'owner' (Site Sahibi, migration 0021) bu haritada yoktu —
  // üye listesinde owner'ın rolü ham "owner" metniyle görünüyordu.
  owner: "Site Sahibi",
  // Migration 0083: salt-okunur vitrin hesabı (yalnızca Site Sahibi atar; hiçbir veriyi okuyamaz/yazamaz).
  demo: "Demo (vitrin)",
};

let TUM_KULLANICILAR = [];
let ARAMA_METNI = "";
let ROL_FILTRESI = "";
let SAYFA = 1;
let SAYFA_BOYUTU = 20;
// Giriş yapan kişinin kendi profili — "Site Sahibi Yap" ve "Kendi Yetkimi
// Düşür" butonlarının SADECE owner'a ve SADECE ilgili karta (kendi kartı /
// kendisi olmayan kartlar) görünmesi için gerekiyor. requireAuth zaten bunu
// dönüyordu, önceden burada sonuç kullanılmadan atılıyordu.
let GIRIS_YAPAN_PROFIL = null;

import { silmeBeklemeKur } from "./uye-silme-bekleme.js";
import { d1AdEsitle } from "./core/d1-veri.js";

async function init() {
  const { profile } = await requireAuthOrShowError({ role: "admin" });
  GIRIS_YAPAN_PROFIL = profile;
  document.getElementById("loading")?.setAttribute("hidden", "");
  document.getElementById("app").hidden = false;

  wireArama();
  wireRolFiltre();
  wireSayfaBoyutu();
  wireAdminEmailChange();
  wireDisaAktar();
  wireDavet();
  wireUyeSiniri().catch((h) => console.warn("üye sınırı:", h));
  // Bekleyen üye silmeleri paneli (migration 0183): site sahibi + yönetici görür; 0183 uygulanmamışsa kendini gizler.
  try {
    const stats = document.getElementById("uya-stats");
    if (stats?.parentNode) { const kok = document.createElement("div"); kok.id = "uye-silme-bekleme-kok"; stats.parentNode.insertBefore(kok, stats); silmeBeklemeKur(kok, { owner: profile?.role === "owner", yenile: () => loadUsers().catch(() => {}) }); }
  } catch (h) { console.warn("silme-bekleme paneli:", h); }

  // KARARLILIK: loadUsers() önceden try/catch'siz çağrılıyordu — beklenmedik
  // bir hata (ör. bir Supabase çağrısı istisna fırlatırsa) fırlarsa,
  // #uya-liste'deki statik "Yükleniyor..." metni SONSUZA DEK öyle kalırdı
  // (panel.js/admin.js'teki "her bölüm bağımsız" prensibiyle tutarlı hale
  // getirildi).
  try {
    await loadUsers();
  } catch (err) {
    console.error("uye-ayarlari.js: loadUsers() başarısız:", err);
    const liste = document.getElementById("uya-liste");
    if (liste) liste.innerHTML = '<p class="muted">Liste yüklenemedi. Sayfayı yenilemeyi dene.</p>';
  }
  wireRealtime();
}

/* ---------------------------------------------------------------------- */
/* ÜYE BİLGİLERİNİ DIŞA AKTAR (CSV / Excel / TXT / PDF)                    */
/* ---------------------------------------------------------------------- */
// Buton yalnızca sunucu "yetkilisin" derse görünür (Site Sahibi her zaman; yönetici ise Site Sahibi'nin Yetki
// Ayarları'ndan verdiği kapsam kadar). Gerçek sınır veritabanındadır: uye_verisi_disa_aktar() yetkisiz çağrıyı reddeder
// ve yetkili olsa bile yalnızca kapsamındaki üyeleri döndürür (migration 0069).
async function wireDisaAktar() {
  const btn = document.getElementById("uya-disa-aktar-btn");
  if (!btn || btn.dataset.hazir) return;
  btn.dataset.hazir = "1";
  let yetkili = false;
  try {
    const { data, error } = await supabase.rpc("uye_aktarim_yetkisi_var_mi");
    yetkili = !error && data === true;
  } catch {
    yetkili = false;
  }
  if (!yetkili) return;
  btn.hidden = false;
  btn.addEventListener("click", async () => {
    try {
      const modul = await import("./uye-disa-aktar/uye-disa-aktar.js");
      modul.uyeDisaAktarAc({ yazar: GIRIS_YAPAN_PROFIL?.full_name || "" });
    } catch (hata) {
      console.error("uye-ayarlari.js: dışa aktarma açılamadı:", hata);
      window.alert("Dışa aktarma açılamadı: " + (trHata(hata)));
    }
  });
}

/* ---------------------------------------------------------------------- */
/* VERİ ÇEKME                                                              */
/* ---------------------------------------------------------------------- */
async function loadUsers() {
  const liste = document.getElementById("uya-liste");
  const { data, error } = await supabase
    .from("profiles")
    .select(
      "id, email, first_name, last_name, full_name, role, created_at, kvkk_onay_verildi, kvkk_onay_tarihi, yurtdisi_onay_verildi, yurtdisi_onay_tarihi"
    )
    .order("created_at", { ascending: false });

  if (error) {
    liste.innerHTML = `<p class="muted">Üyeler yüklenemedi: ${escapeHtml(trHata(error))}</p>`;
    return;
  }

  TUM_KULLANICILAR = data || [];
  // Teşhis: Site Sahibi yalnızca kendini görüyorsa hesabı "askıda" işaretli olabilir (0132 bunu düzeltir).
  if (GIRIS_YAPAN_PROFIL?.role === "owner" && TUM_KULLANICILAR.length <= 1) {
    liste.insertAdjacentHTML("beforebegin", '<p class="auth-message error" role="alert">Yalnızca kendi kaydını görüyorsun. Veritabanında 0132 numaralı güncellemeyi çalıştır (Site Sahibi hesabının “askıda” bayrağı sorunu) ya da SQL Editor\'de <code>select email, role, is_suspended from profiles;</code> ile kontrol et.</p>');
  }
  renderStats(TUM_KULLANICILAR);
  renderListe();
}

// Başka bir sekmede/panelde bir üyenin rolü/adı/e-postası değişirse bu sayfa
// otomatik tazelenir. admin.js'deki aynı desenle (kısa debounce, tekrar
// tekrar abone olunmasın diye bayrak) birebir aynı mantık.
let REALTIME_KURULDU = false;
let REALTIME_TIMER = null;
function wireRealtime() {
  if (REALTIME_KURULDU) return;
  REALTIME_KURULDU = true;
  tekKanal("uye-ayarlari-profiles-degisiklik")
    .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, () => {
      clearTimeout(REALTIME_TIMER);
      REALTIME_TIMER = setTimeout(() => loadUsers(), 600);
    })
    .subscribe();
}

/* ---------------------------------------------------------------------- */
/* İSTATİSTİK ŞERİDİ                                                       */
/* ---------------------------------------------------------------------- */
function renderStats(kullanicilar) {
  const stats = document.getElementById("uya-stats");
  if (!stats) return;

  const sayilar = { user: 0, special_user: 0, editor: 0, manager: 0, admin: 0 };
  kullanicilar.forEach((u) => {
    if (sayilar[u.role] !== undefined) sayilar[u.role]++;
  });

  const kartlar = [
    `<div class="uya-stat-kart uya-stat-kart--toplam">
       <span class="uya-stat-sayi" title="${sayiTam(kullanicilar.length)}">${sayiKisa(kullanicilar.length)}</span>
       <span class="uya-stat-etiket">Toplam Üye</span>
     </div>`,
    ...Object.entries(sayilar)
      .filter(([, sayi]) => sayi > 0)
      .map(
        ([rol, sayi]) => `
       <div class="uya-stat-kart">
         <span class="uya-stat-sayi" title="${sayiTam(sayi)}">${sayiKisa(sayi)}</span>
         <span class="uya-stat-etiket">${ROL_ETIKETLERI[rol] || rol}</span>
       </div>`
      ),
  ];

  stats.innerHTML = kartlar.join("");
}

/* ---------------------------------------------------------------------- */
/* ARAMA + ROL FİLTRESİ + SAYFA BOYUTU                                     */
/* ---------------------------------------------------------------------- */
function wireArama() {
  const input = document.getElementById("uya-arama");
  if (!input) return;
  input.addEventListener("input", () => {
    ARAMA_METNI = kucukHarfeCevirTr(input.value.trim());
    SAYFA = 1;
    renderListe();
  });
}

function wireRolFiltre() {
  const select = document.getElementById("uya-rol-filtre");
  if (!select) return;
  select.addEventListener("change", () => {
    ROL_FILTRESI = select.value;
    SAYFA = 1;
    renderListe();
  });
}

function wireSayfaBoyutu() {
  const select = document.getElementById("uya-sayfa-boyutu");
  if (!select) return;
  select.addEventListener("change", () => {
    SAYFA_BOYUTU = parseInt(select.value, 10) || 20;
    SAYFA = 1;
    renderListe();
  });
}

function filtrelenmisListe() {
  let sonuc = TUM_KULLANICILAR;
  if (ROL_FILTRESI) sonuc = sonuc.filter((u) => u.role === ROL_FILTRESI);
  if (ARAMA_METNI) sonuc = sonuc.filter((u) => kullaniciAramayaUyuyorMu(u, ARAMA_METNI));
  return sonuc;
}

/* ---------------------------------------------------------------------- */
/* LİSTE + SAYFALAMA ÇİZİMİ                                                */
/* ---------------------------------------------------------------------- */
function renderListe() {
  const liste = document.getElementById("uya-liste");
  const sonucSayisiEl = document.getElementById("uya-sonuc-sayisi");
  const filtrelenmis = filtrelenmisListe();

  if (sonucSayisiEl) {
    sonucSayisiEl.textContent =
      filtrelenmis.length === TUM_KULLANICILAR.length
        ? `${filtrelenmis.length} üye`
        : `${filtrelenmis.length} üye (toplam ${TUM_KULLANICILAR.length} içinden)`;
  }

  if (filtrelenmis.length === 0) {
    liste.innerHTML = `<p class="muted uya-bos">Eşleşen üye yok.</p>`;
    renderSayfalama(0, 0);
    return;
  }

  const toplamSayfa = Math.max(1, Math.ceil(filtrelenmis.length / SAYFA_BOYUTU));
  if (SAYFA > toplamSayfa) SAYFA = toplamSayfa;
  const baslangic = (SAYFA - 1) * SAYFA_BOYUTU;
  const sayfaVerisi = filtrelenmis.slice(baslangic, baslangic + SAYFA_BOYUTU);

  liste.innerHTML = sayfaVerisi.map(uyeKartHtml).join("");
  wireKartOlaylari(liste);
  import("./uye-gizleme/uye-gizleme.js").then((m) => m.anahtarlariEkle(liste, GIRIS_YAPAN_PROFIL)).catch(() => {});   // yalnızca Site Sahibi (0136)
  renderSayfalama(toplamSayfa, filtrelenmis.length);
}

function renderSayfalama(toplamSayfa, toplamSonuc) {
  const alan = document.getElementById("uya-sayfalama-ust");
  if (!alan) return;

  if (toplamSonuc === 0 || toplamSayfa <= 1) {
    alan.innerHTML = "";
    return;
  }

  alan.innerHTML = `
    <button type="button" class="uya-sayfa-btn" id="uya-sayfa-onceki" ${SAYFA <= 1 ? "disabled" : ""}>‹ Önceki</button>
    <span class="uya-sayfa-gosterge">Sayfa ${SAYFA} / ${toplamSayfa}</span>
    <button type="button" class="uya-sayfa-btn" id="uya-sayfa-sonraki" ${SAYFA >= toplamSayfa ? "disabled" : ""}>Sonraki ›</button>
  `;

  document.getElementById("uya-sayfa-onceki")?.addEventListener("click", () => {
    if (SAYFA <= 1) return;
    SAYFA--;
    renderListe();
    document.getElementById("uya-liste")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  document.getElementById("uya-sayfa-sonraki")?.addEventListener("click", () => {
    SAYFA++;
    renderListe();
    document.getElementById("uya-liste")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

/** Bir üyenin ad soyad'ından (yoksa e-postasından) baş harfleri çıkarır —
 * kart üzerindeki küçük "avatar" rozeti için. */
function baslarHarfler(u) {
  const isim = (u.full_name || "?").trim();
  const parcalar = isim.split(/\s+/).filter(Boolean);
  if (parcalar.length === 0) return "?";
  if (parcalar.length === 1) return parcalar[0][0].toUpperCase();
  return (parcalar[0][0] + parcalar[parcalar.length - 1][0]).toUpperCase();
}

function uyeKartHtml(u) {
  // MİGRATION 0028 § A (genişletilmiş — eskiden migration 0027 § A SADECE
  // Site Sahibi'nin (owner) satırını koruyordu): sıradan bir admin (owner
  // DEĞİL) artık HİÇBİR üyenin (owner, başka bir admin, manager, editor,
  // special_user, user — fark etmez) Ad/Soyad kutularını doğrudan
  // düzenleyemez; SADECE kendi satırındaki Ad/Soyad kendisine açık kalır.
  // Veritabanı tetikleyicisi (prevent_isim_degisikligi_baskasi_tarafindan,
  // migration 0028) zaten bunu reddeder — burada da isim kutularını
  // salt-okunur göstererek kullanıcıyı reddedilecek bir işlemi denemekten
  // önceden caydırıyoruz (gerçek sınır veritabanındadır).
  const benOwnerMi = GIRIS_YAPAN_PROFIL?.role === "owner";
  const kendiSatiriMi = !!GIRIS_YAPAN_PROFIL?.id && GIRIS_YAPAN_PROFIL.id === u.id;
  const isimSalcOkunurMu = !benOwnerMi && !kendiSatiriMi;
  return `
    <div class="uya-kart" data-id="${u.id}">
      <div class="uya-kart-ust">
        <div class="uya-avatar" aria-hidden="true">${escapeHtml(baslarHarfler(u))}</div>
        <div class="uya-kart-kimlik">
          <div class="uya-isim-alani">
            <input class="uya-isim-input" data-alan="first_name" data-id="${u.id}" type="text" value="${escapeHtml(u.first_name || "")}" placeholder="Ad" ${isimSalcOkunurMu ? `readonly title="Bu üyenin adını sadece kendisi ya da Site Sahibi değiştirebilir."` : ""}>
            <input class="uya-isim-input" data-alan="last_name" data-id="${u.id}" type="text" value="${escapeHtml(u.last_name || "")}" placeholder="Soyad" ${isimSalcOkunurMu ? `readonly title="Bu üyenin soyadını sadece kendisi ya da Site Sahibi değiştirebilir."` : ""}>
          </div>
          <span class="uya-email muted">Üye kodu ${uyeKodu(u.id)}</span>
        </div>
        <span class="uya-rol-etiket uya-rol-etiket--${u.role}">${ROL_ETIKETLERI[u.role] || u.role}</span>
      </div>

      <div class="uya-kart-meta">
        <span>Kayıt: ${new Date(u.created_at).toLocaleDateString("tr-TR")}</span>
        <span>${
          u.kvkk_onay_verildi
            ? `Aydınlatma: ✓ ${new Date(u.kvkk_onay_tarihi).toLocaleDateString("tr-TR")}`
            : `Aydınlatma: <span class="muted">Yok</span>`
        }</span>
        <span>${
          u.yurtdisi_onay_verildi
            ? `Yurt Dışı Rızası: ✓ ${new Date(u.yurtdisi_onay_tarihi).toLocaleDateString("tr-TR")}`
            : `Yurt Dışı Rızası: <span class="muted">Yok</span>`
        }</span>
      </div>

      <div class="uya-kart-alt">
        <div class="form-field uya-rol-secim">
          <label>Rol</label>
          ${rolSecimHtml(u)}
          ${rolSecimNotuHtml(u)}
        </div>
        <div class="uya-kart-aksiyonlar">
          <span class="rol-durum" data-id="${u.id}"></span>
          ${sahipYapButonuHtml(u)}
          ${kendiYetkimiDusurButonuHtml(u)}
          ${epostaDegistirButonuHtml(u)}
          ${silButonuHtml(u)}
        </div>
      </div>
    </div>`;
}

/**
 * "Sil" butonu — MİGRATION 0027 § B ile başka birini silme yetkisi
 * SADECE owner'a daraltıldı (eskiden herhangi bir admin herhangi bir
 * üyeyi, hatta owner'ı bile silebiliyordu). Bu yüzden bu buton artık
 * SADECE giriş yapan owner ise gösterilir — sıradan bir admin bu butonu
 * hiç görmez (Edge Function tarafı zaten aynı kısıtlamayı zorunlu kılıyor,
 * bkz. supabase/functions/delete-account/index.ts). Herkesin KENDİ
 * hesabını silme hakkı bu butondan BAĞIMSIZ, ayrı bir akıştır (Panelim /
 * "Hesabım" sayfasındaki kendi hesabını silme özelliği) ve DOKUNULMADI.
 */
function silButonuHtml(u) {
  const rol = GIRIS_YAPAN_PROFIL?.role;
  if (rol === "owner") return `<button class="btn-danger tablo-aksiyon-btn uye-sil-btn" data-id="${u.id}" data-email="${escapeHtml(u.email)}">Sil</button>`;
  // Yönetici: üyeyi HEMEN silemez; site sahibinin onayına giden bir "silme talebi" açar (migration 0183).
  if (rol === "admin" && u.role !== "owner" && u.role !== "admin" && u.id !== GIRIS_YAPAN_PROFIL?.id) return `<button class="btn-danger tablo-aksiyon-btn uye-sil-btn" data-id="${u.id}" data-email="${escapeHtml(u.email)}">Silme talebi</button>`;
  return "";
}

/**
 * "E-posta Değiştir" butonu — GÜVENLİK AÇIĞI DÜZELTMESİ (kritik): bu buton
 * ÖNCEDEN owner'ın VE diğer admin'lerin kartında da HİÇBİR kısıtlama
 * olmadan görünüyordu, yani sıradan bir admin (owner DEĞİL) hem owner'ın
 * hem de BAŞKA bir admin'in e-postasını değiştirip (Edge Function
 * admin-change-email, email_confirm:true ile ANINDA uygular, hiçbir onay
 * beklemez) ardından gönderilen şifre sıfırlama mailini kendi eline
 * geçirerek o hesabı TAMAMEN ele geçirebilirdi. Kural artık
 * admin_set_user_role()'daki emsalle (migration 0024, "bir admin başka bir
 * admin'in rolünü doğrudan değiştiremez") AYNI: hedef admin VEYA owner ise
 * VE kendi satırın DEĞİLSE, SADECE owner değiştirebilir. Gerçek/bağlayıcı
 * kısıt artık supabase/functions/admin-change-email/index.ts içinde
 * (service_role ile çalıştığı, yani RLS'i tamamen atladığı için asıl
 * güvence orada olmak ZORUNDA) — bu sadece kullanıcı deneyimi katmanıdır.
 */
function epostaDegistirButonuHtml(u) {
  const hedefUstDuzeyMi = u.role === "admin" || u.role === "owner";
  const kendiSatiriMi = !!GIRIS_YAPAN_PROFIL?.id && GIRIS_YAPAN_PROFIL.id === u.id;
  if (hedefUstDuzeyMi && !kendiSatiriMi && GIRIS_YAPAN_PROFIL?.role !== "owner") return "";
  return `<button class="btn-secondary tablo-aksiyon-btn eposta-degistir-btn" data-id="${u.id}" data-email="${escapeHtml(u.email)}" data-isim="${escapeHtml(uyeEtiketi(u.full_name, u.id))}">E-posta Değiştir</button>`;
}

/**
 * Rol <select>'ini çizer. İki sunucu tarafı kısıtı (bkz. migration 0024
 * admin_set_user_role) burada ayrıca istemci tarafında da uygulanıyor —
 * sadece hata mesajı almak yerine, izin verilmeyen seçenekler baştan
 * tıklanamaz/görünmez olsun diye:
 *   1) Giriş yapan owner DEĞİLSE "Yönetici" seçeneği listede YOK — sıradan
 *      bir admin kimseyi admin yapamaz.
 *   2) Giriş yapan owner DEĞİLSE VE hedef zaten 'admin' ise, seçim kutusu
 *      TAMAMEN devre dışı — bir admin başka bir admin'in rolünü buradan
 *      değiştiremez, Admin Güvenliği sayfasındaki askıya alma/oylama
 *      sürecini kullanması gerekir (bkz. rolSecimNotuHtml).
 */
function rolSecimHtml(u) {
  const benOwnerMi = GIRIS_YAPAN_PROFIL?.role === "owner";
  const hedefZatenAdminMi = u.role === "admin";
  const hedefDemoMu = u.role === "demo";
  const kendiSatiriMi = !!GIRIS_YAPAN_PROFIL?.id && GIRIS_YAPAN_PROFIL.id === u.id;
  // Kimse kendi rolünü bu listeden değiştiremez; owner satırı hiç değişmez; admin başka admin'e dokunamaz (yalnızca owner).
  const devreDisi = kendiSatiriMi || u.role === "owner" || (hedefZatenAdminMi && !benOwnerMi);

  const secenekler = [
    { rol: "user", etiket: "Üye" },
    { rol: "special_user", etiket: "Özel Üye" },
    { rol: "editor", etiket: "Yazar" },
    { rol: "manager", etiket: "İçerik Sorumlusu" },
    // "Yönetici" seçeneği sadece owner'a (ya da hedef zaten admin ise —
    // değeri korumak için) gösterilir.
    ...(benOwnerMi || hedefZatenAdminMi ? [{ rol: "admin", etiket: "Yönetici" }] : []),
    // "Demo" (en alt rol): Site Sahibi de Yönetici de atayabilir (admin_set_user_role, migration 0165).
    { rol: "demo", etiket: "Demo (vitrin, salt-okunur)" },
  ];

  return `
    <select class="rol-select" data-id="${u.id}" ${devreDisi ? "disabled" : ""}>
      ${secenekler
        .map(({ rol, etiket }) => `<option value="${rol}" ${u.role === rol ? "selected" : ""}>${etiket}</option>`)
        .join("")}
      ${
        u.role === "owner"
          ? `<option value="owner" selected disabled>Site Sahibi (buradan değiştirilemez)</option>`
          : ""
      }
    </select>`;
}

/** rolSecimHtml() ile devre dışı bırakılan seçim kutusunun altına, NEDEN
 * devre dışı olduğunu açıklayan küçük bir not ekler. */
function rolSecimNotuHtml(u) {
  const benOwnerMi = GIRIS_YAPAN_PROFIL?.role === "owner";
  if (u.role !== "admin" || benOwnerMi) return "";
  return `<p class="muted uya-rol-notu">Bir admin'in rolü buradan değiştirilemez — <a href="#sys-guvenlik" data-dash-git="sys-guvenlik">Admin Güvenliği</a> sayfasından askıya alma/oylama süreci başlatılmalı.</p>`;
}

/**
 * "Site Sahibi Yap" butonu — SADECE giriş yapan kişi owner ise VE hedef
 * kart owner OLMAYAN bir üyeye aitse görünür (bkz. migration 0021
 * owner_rolu_ver() RPC'si — daha önce bu RPC'yi çağıran hiçbir arayüz
 * yoktu, "Başka birisini de site sahibi yapabilme yetkisi olsun" isteği
 * bu butonla karşılanıyor).
 */
function sahipYapButonuHtml(u) {
  if (GIRIS_YAPAN_PROFIL?.role !== "owner" || u.role === "owner") return "";
  return `<button class="btn-secondary tablo-aksiyon-btn sahip-yap-btn" data-id="${u.id}" data-isim="${escapeHtml(uyeEtiketi(u.full_name, u.id))}">👑 Site Sahibi Yap</button>`;
}

/**
 * "Kendi Yetkimi Düşür" butonu — SADECE owner'ın KENDİ kartında görünür.
 * admin_set_user_role() bilhassa role='owner' olan satırları reddettiği
 * için (bkz. migration 0021) owner'ın kendi rolünü düşürebilmesi ayrı bir
 * RPC (owner_kendi_rolunu_dusur) + ayrı bir arayüz gerektiriyor. "Site
 * sahibi kendi yetkisini düşürürken uyarı mesajı alsın" isteği,
 * kendiYetkimiDusur() içindeki confirm() penceresiyle karşılanıyor.
 */
function kendiYetkimiDusurButonuHtml(u) {
  return ""; // Site Sahibi kendi yetkisini düşüremez (migration 0165; sunucu da reddeder) — buton kaldırıldı.
  // eslint-disable-next-line no-unreachable
  return `<button class="btn-danger tablo-aksiyon-btn kendi-yetkimi-dusur-btn" data-id="${u.id}">⚠️ Kendi Yetkimi Düşür</button>`;
}

function wireKartOlaylari(liste) {
  liste.querySelectorAll(".rol-select").forEach((select) => {
    select.addEventListener("change", async () => {
      const userId = select.dataset.id;
      const yeniRol = select.value;
      const durum = liste.querySelector(`.rol-durum[data-id="${userId}"]`);

      // 7 rolün hepsi (demo dahil) admin_set_user_role ile atanır; hiyerarşiyi sunucu (0165) denetler.
      const eskiRol = TUM_KULLANICILAR.find((u) => u.id === userId)?.role;
      let error = null;
      {
        if (eskiRol === "demo") {
          // demo → normal rol: Site Sahibi de, Yönetici de yapabilir (tek RPC, rol doğrudan atanır)
          ({ error } = await supabase.rpc("admin_demo_cikar", { p_user_id: userId, p_yeni_rol: yeniRol }));
        } else {
          ({ error } = await supabase.rpc("admin_set_user_role", { p_user_id: userId, p_new_role: yeniRol }));
        }
      }

      if (durum) {
        durum.textContent = error ? "Hata!" : "Kaydedildi ✓";
        durum.className = error ? "rol-durum rol-durum--hata" : "rol-durum rol-durum--ok";
        setTimeout(() => (durum.textContent = ""), 2500);
      }
      if (error) {
        console.error(error);
        // YENİ: migration 0024 kısıtları (admin'i sadece owner yapabilir/
        // düşürebilir) burada bir RPC hatası olarak dönebilir — kullanıcıya
        // sadece "Hata!" değil, asıl sebebi de göster ve seçim kutusunu
        // eski değerine geri al (aksi halde arayüz, RPC'nin reddettiği
        // değeri seçili gösterip yanıltıcı olurdu).
        alert("Rol değiştirilemedi: " + trHata(error));
        const kullaniciEski = TUM_KULLANICILAR.find((u) => u.id === userId);
        if (kullaniciEski) select.value = kullaniciEski.role;
        return;
      }
      const kullanici = TUM_KULLANICILAR.find((u) => u.id === userId);
      if (kullanici) kullanici.role = yeniRol;
      renderStats(TUM_KULLANICILAR);
      const kart = liste.querySelector(`.uya-kart[data-id="${userId}"] .uya-rol-etiket`);
      if (kart) {
        kart.className = `uya-rol-etiket uya-rol-etiket--${yeniRol}`;
        kart.textContent = ROL_ETIKETLERI[yeniRol] || yeniRol;
      }
    });
  });

  // Admin, bir üyenin Ad/Soyadını doğrudan karttan (ayrı ayrı) düzenleyip
  // kaydedebilir. change/blur'da kaydediyoruz (her tuş vuruşunda değil).
  // full_name kolonu first_name+last_name'den otomatik (generated) türetilir.
  // MİGRATION 0027 § A: input zaten Site Sahibi'nin kartında owner-dışı
  // biri için "readonly" render ediliyor (bkz. uyeKartHtml) — burada da
  // aynı durumu ikinci bir güvence olarak kontrol ediyoruz (readonly
  // özniteliği DOM'dan elle kaldırılsa bile veritabanı RLS'i zaten
  // reddeder, ama gereksiz bir istek atmayalım).
  liste.querySelectorAll(".uya-isim-input").forEach((input) => {
    input.addEventListener("change", async () => {
      if (input.readOnly) return;
      const userId = input.dataset.id;
      const alan = input.dataset.alan; // "first_name" | "last_name"
      const deger = input.value.trim();
      const durum = liste.querySelector(`.rol-durum[data-id="${userId}"]`);

      const { error } = await supabase
        .from("profiles")
        .update({ [alan]: deger || null })
        .eq("id", userId);

      if (durum) {
        durum.textContent = error ? "Hata!" : "Kaydedildi ✓";
        durum.className = error ? "rol-durum rol-durum--hata" : "rol-durum rol-durum--ok";
        setTimeout(() => (durum.textContent = ""), 2500);
      }
      if (error) {
        console.error("İsim güncellenemedi:", error);
        return;
      }
      d1AdEsitle(userId);
      const kullanici = TUM_KULLANICILAR.find((u) => u.id === userId);
      if (kullanici) {
        kullanici[alan] = deger || null;
        kullanici.full_name = [kullanici.first_name, kullanici.last_name].filter(Boolean).join(" ");
      }
    });
  });

  liste.querySelectorAll(".uye-sil-btn").forEach((btn) => {
    btn.addEventListener("click", () => uyeyiSil(btn.dataset.id, btn.dataset.email));
  });

  liste.querySelectorAll(".eposta-degistir-btn").forEach((btn) => {
    btn.addEventListener("click", () =>
      adminEpostaKutusunuAc({ id: btn.dataset.id, email: btn.dataset.email, isim: btn.dataset.isim })
    );
  });

  liste.querySelectorAll(".sahip-yap-btn").forEach((btn) => {
    btn.addEventListener("click", () => sahipYap(btn.dataset.id, btn.dataset.isim, btn));
  });

}

/* ---------------------------------------------------------------------- */
/* SİTE SAHİBİ ATAMA / KENDİ YETKİSİNİ DÜŞÜRME                            */
/* ---------------------------------------------------------------------- */
async function sahipYap(userId, isim, btn) {
  if (
    !confirm(
      `${isim} adlı üyeyi Site Sahibi (owner) yapmak üzeresin. Owner, admin'in TÜM yetkilerine ek olarak askıya alınamaz ve başka owner atayabilir — bu geri alınabilir bir işlem değildir (bir owner ancak kendi isteğiyle ya da başka bir owner tarafından değil, sadece kendi "Kendi Yetkimi Düşür" butonuyla düşürülebilir). Devam edilsin mi?`
    )
  ) {
    return;
  }

  btn.disabled = true;
  const { error } = await supabase.rpc("owner_rolu_ver", { p_user_id: userId });
  btn.disabled = false;

  if (error) {
    alert("Site Sahibi yapılamadı: " + trHata(error));
    return;
  }
  const kullanici = TUM_KULLANICILAR.find((u) => u.id === userId);
  if (kullanici) kullanici.role = "owner";
  renderStats(TUM_KULLANICILAR);
  renderListe();
}

async function kendiYetkimiDusur(btn) {
  const yeniRol = prompt(
    "Kendi yetkini düşürmek üzeresin — bu işlemden sonra owner (Site Sahibi) yetkilerinin HİÇBİRİNE (adminleri askıya alma, denetim vakalarını tek başına karara bağlama, başka owner atama vb.) erişemeyeceksin. Hangi role düşmek istiyorsun? (admin / manager / editor / special_user / user)",
    "admin"
  );
  if (!yeniRol) return;
  const gecerliRoller = ["admin", "manager", "editor", "special_user", "user"];
  if (!gecerliRoller.includes(yeniRol.trim())) {
    alert("Geçersiz rol. Şunlardan biri olmalı: " + gecerliRoller.join(", "));
    return;
  }
  if (
    !confirm(
      `SON UYARI: kendi Site Sahibi yetkini "${yeniRol}" rolüne düşürmek üzeresin. Bu işlem GERİ ALINAMAZ — yeniden owner olman için sistemde başka bir owner'ın seni tekrar atamsı gerekir. Emin misin?`
    )
  ) {
    return;
  }

  btn.disabled = true;
  const { error } = await supabase.rpc("owner_kendi_rolunu_dusur", { p_yeni_rol: yeniRol.trim() });
  btn.disabled = false;

  if (error) {
    alert("Yetki düşürülemedi: " + trHata(error));
    return;
  }
  // Kendi rolü artık owner değil — panel bu sayfayı kullanmaya devam
  // edemez (requireAuth({role:'admin'}) yeni rol admin/owner değilse
  // reddeder), o yüzden panelim sayfasına yönlendiriyoruz.
  alert("Yetkin düşürüldü. Panelim sayfasına yönlendiriliyorsun.");
  window.location.href = "/panel/dashboard.html#me-panel";
}

/* ---------------------------------------------------------------------- */
/* ÜYE SİLME                                                               */
/* ---------------------------------------------------------------------- */
async function uyeyiSil(userId, email) {
  const owner = GIRIS_YAPAN_PROFIL?.role === "owner";
  const soru = owner
    ? `${email} adlı üye silinecek.\n\nHesap ve TÜM veriler "geri alma süresi" boyunca aynen kalır; süre içinde Bekleyen üye silmeleri bölümünden geri alabilirsin. Süre dolunca hesap kalıcı silinir, otomatik silme makbuzu oluşur ve bu e-postayla yeni hesap açılamaz.\n\nDevam edilsin mi?`
    : `${email} için SİLME TALEBİ gönderilecek.\n\nÜye hemen silinmez; talep site sahibinin onayına düşer. Site sahibi onaylarsa ya da belirlenen süre içinde işlem yapmazsa hesap kalıcı silinir (makbuz otomatik oluşur). Talebi süre dolmadan geri çekebilirsin.\n\nGönderilsin mi?`;
  if (!confirm(soru)) return;
  try {
    const { data, error } = await supabase.rpc("bekleyen_silme_baslat", { p_hedef: userId });
    if (error) throw error;
    if (data?.aninda) {
      // Geri alma süresi 0: bekleme yok → hemen kalıcı sildir.
      const { data: { session } } = await supabase.auth.getSession();
      await fetch(DELETE_ACCOUNT_FUNCTION_URL, { method: "POST", headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ mod: "bekleyen_uygula" }) });
      TUM_KULLANICILAR = TUM_KULLANICILAR.filter((u) => u.id !== userId);
      renderStats(TUM_KULLANICILAR); renderListe();
      alert("Üye kalıcı silindi; silme makbuzu otomatik oluşturuldu.");
      return;
    }
    alert(owner ? "Silme başlatıldı. Geri alma süresi dolana kadar üye aynen devam eder; bu sürede 'Bekleyen üye silmeleri' bölümünden geri alabilirsin." : "Silme talebi site sahibine gönderildi.");
    document.getElementById("uye-silme-bekleme-kok")?.scrollIntoView({ behavior: "smooth", block: "start" });
    // Panel kendi kendini 20 sn'de bir tazeler; hemen göstermek için küçük bir olay:
    document.getElementById("uye-silme-bekleme-kok")?.dispatchEvent(new CustomEvent("sb:tazele"));
  } catch (err) {
    alert("Silme başlatılamadı: " + trHata(err));
  }
}

/* ---------------------------------------------------------------------- */
/* ADMİN'İN BİR ÜYENİN E-POSTASINI DEĞİŞTİRMESİ (ANINDA — MAİL BEKLEMEDEN) */
/* Kullanıcının kendi panelindeki "E-posta Değiştir" ÇİFT onay ister (bkz. */
/* panel.js); eski mailine erişimi kalmamış kullanıcılar için bu, admin    */
/* panelinden açılan yedek yoldur — Edge Function admin-change-email,      */
/* service_role ile email_confirm:true göndererek e-postayı HİÇBİR mail    */
/* göndermeden anında değiştirir.                                          */
/* ---------------------------------------------------------------------- */
function adminEpostaKutusunuAc({ id, email, isim }) {
  const kutu = document.getElementById("admin-eposta-degistir-kutu");
  const msg = document.getElementById("admin-eposta-message");
  if (!kutu) return;

  document.getElementById("admin-eposta-hedef-isim").textContent = `${isim} (${email})`;
  document.getElementById("admin-eposta-hedef-id").value = id;
  document.getElementById("admin-eposta-yeni").value = "";
  if (msg) msg.hidden = true;
  kutu.hidden = false;
  kutu.scrollIntoView({ behavior: "smooth", block: "center" });
  document.getElementById("admin-eposta-yeni")?.focus();
}

/* ---------------------------------------------------------------------- */
/* KULLANICI DAVET ET (Edge Function admin-invite-user · migration 0152)      */
/* ---------------------------------------------------------------------- */
let DAVETLER = [];

function davetListesiniCiz() {
  const kutu = document.getElementById("davet-liste");
  if (!kutu) return;
  const q = kucukHarfeCevirTr(document.getElementById("davet-arama")?.value || "").trim();
  const liste = q ? DAVETLER.filter((d) => kucukHarfeCevirTr(`${d.eposta} ${d.ad || ""}`).includes(q)) : DAVETLER;
  kutu.textContent = "";
  if (!liste.length) {
    kutu.textContent = DAVETLER.length ? "Aramaya uyan davet yok." : "Henüz davet yok.";
    return;
  }
  const ul = document.createElement("ul");
  for (const d of liste) {
    const li = document.createElement("li");
    const durum = d.kullanildi ? "kabul edildi" : new Date(d.son_kullanma) < new Date() ? "süresi doldu" : "bekliyor";
    const strong = document.createElement("strong");
    strong.textContent = d.ad ? `${d.ad} · ${maskele(d.eposta)}` : maskele(d.eposta);
    const rozet = document.createElement("span");
    rozet.className = "davet-durum-rozet";
    rozet.textContent = `${durum} · ${ROL_ETIKETLERI[d.rol] || ROL_ETIKETLERI.user}`;
    const tarih = document.createElement("div");
    tarih.className = "muted";
    tarih.textContent = new Date(d.olusturma).toLocaleString("tr-TR");
    li.append(strong, rozet, tarih);
    ul.appendChild(li);
  }
  kutu.appendChild(ul);
}

async function davetListesiniYukle() {
  const kutu = document.getElementById("davet-liste");
  if (!kutu) return;
  try {
    const { data, error } = await supabase.rpc("admin_davetleri_listele");
    if (error) throw error;
    DAVETLER = data || [];
    davetListesiniCiz();
  } catch (e) {
    kutu.textContent = (console.warn("Liste alınamadı (migration 0152 ve 0153 çalıştı mı?)."), "Bu özellik şu an kullanılamıyor. Lütfen daha sonra tekrar dene.");
  }
}

const tarihYerele = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  const z = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
};

async function davetAyarlariniYukle() {
  const ozet = document.getElementById("davet-durum");
  try {
    const { data, error } = await supabase.rpc("davet_ayarlari_getir");
    if (error) throw error;
    const a = Array.isArray(data) ? data[0] : data;
    if (!a) return;
    const parca = [a.davetler_acik ? "🟢 Davetler açık" : "🔴 Davetler kapalı"];
    parca.push(a.baslangic || a.bitis
      ? `Dönem: ${a.baslangic ? new Date(a.baslangic).toLocaleString("tr-TR") : "başlangıç yok"} → ${a.bitis ? new Date(a.bitis).toLocaleString("tr-TR") : "bitiş yok"}`
      : "Süre sınırı yok");
    parca.push(a.toplam_limit ? `Toplam: ${a.toplam_gonderilen}/${a.toplam_limit}` : `Toplam: sınırsız (${a.toplam_gonderilen} gönderildi)`);
    parca.push(a.gunluk_limit ? `Günlük: ${a.gunluk_limit}` : "Günlük: sınırsız");
    if (ozet) ozet.textContent = parca.join(" · ");
    document.getElementById("davet-acik-kutu").checked = a.davetler_acik !== false;
    document.getElementById("davet-baslangic").value = tarihYerele(a.baslangic);
    document.getElementById("davet-bitis").value = tarihYerele(a.bitis);
    document.getElementById("davet-toplam").value = a.toplam_limit ?? "";
    document.getElementById("davet-gunluk").value = a.gunluk_limit ?? "";
  } catch {
    if (ozet) ozet.textContent = (console.warn("Davet ayarları alınamadı (migration 0153 çalıştı mı?)."), "Bu özellik şu an kullanılamıyor. Lütfen daha sonra tekrar dene.");
  }
}

function wireDavetAyarlari() {
  const kutu = document.getElementById("davet-ayar-kutu");
  if (!kutu || GIRIS_YAPAN_PROFIL?.role !== "owner") return; // yalnızca Site Sahibi görür (gerçek yetki: RPC)
  kutu.hidden = false;
  const msg = document.getElementById("davet-ayar-message");
  document.getElementById("davet-sure-uygula")?.addEventListener("click", () => {
    const n = parseInt(document.getElementById("davet-sure-sayi").value, 10);
    if (!n || n < 1) return showMessage(msg, "Geçerli bir süre gir.");
    const birim = document.getElementById("davet-sure-birim").value;
    const bit = new Date();
    if (birim === "ay") bit.setMonth(bit.getMonth() + n);
    else bit.setDate(bit.getDate() + n * (birim === "hafta" ? 7 : 1));
    document.getElementById("davet-bitis").value = tarihYerele(bit.toISOString());
    if (!document.getElementById("davet-baslangic").value) document.getElementById("davet-baslangic").value = tarihYerele(new Date().toISOString());
  });
  document.getElementById("davet-ayar-kaydet")?.addEventListener("click", async () => {
    const tarih = (id) => { const v = document.getElementById(id).value; return v ? new Date(v).toISOString() : null; };
    const sayi = (id) => { const v = document.getElementById(id).value.trim(); return v === "" ? null : parseInt(v, 10); };
    const { error } = await supabase.rpc("owner_davet_ayarlari_kaydet", {
      p_acik: document.getElementById("davet-acik-kutu").checked,
      p_baslangic: tarih("davet-baslangic"),
      p_bitis: tarih("davet-bitis"),
      p_toplam: sayi("davet-toplam"),
      p_gunluk: sayi("davet-gunluk"),
    });
    if (error) return showMessage(msg, trHata(error));
    showMessage(msg, "Davet ayarları kaydedildi.", "success");
    davetAyarlariniYukle();
  });
}

function wireDavet() {
  const form = document.getElementById("davet-form");
  const msg = document.getElementById("davet-message");
  if (!form || form.dataset.hazir) return;
  form.dataset.hazir = "1";
  document.getElementById("davet-kutu")?.addEventListener("toggle", (e) => {
    if (e.target.open) {
      davetListesiniYukle();
      davetAyarlariniYukle();
      wireDavetAyarlari();
    }
  }, { once: true });
  document.getElementById("davet-arama")?.addEventListener("input", davetListesiniCiz);
  // "Yönetici" seçeneği yalnızca Site Sahibi'ne açılır (gerçek denetim Edge Function + handle_new_user'dadır).
  if (GIRIS_YAPAN_PROFIL?.role === "owner") {
    const opt = document.querySelector('#davet-rol option[value="admin"]');
    if (opt) { opt.hidden = false; opt.disabled = false; opt.textContent = "Yönetici"; }
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const eposta = document.getElementById("davet-eposta").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(eposta)) return showMessage(msg, "Geçerli bir e-posta gir.");
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(ADMIN_INVITE_FUNCTION_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          eposta,
          ad: document.getElementById("davet-ad").value.trim(),
          soyad: document.getElementById("davet-soyad").value.trim(),
          rol: document.getElementById("davet-rol")?.value || "user",
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || `Sunucu hatası (${res.status})`);
      showMessage(msg, `Davet gönderildi: ${eposta}`, "success");
      form.reset();
      davetListesiniYukle();
    } catch (err) {
      const ag = err instanceof TypeError;
      showMessage(msg, ag
        ? "Sunucuya ulaşılamadı: Edge Function 'admin-invite-user' deploy edilmemiş ya da bu adres fonksiyonun CORS listesinde olmayabilir."
        : trHata(err));
    } finally {
      btn.disabled = false;
    }
  });
}


// Günlük yeni üye sınırı (migration 0213). Sayaç, bölüm görünürken 15 sn'de bir tazelenir.
async function wireUyeSiniri() {
  const kutu = document.getElementById("uye-sinir-kutu");
  if (!kutu || kutu.dataset.hazir) return;
  kutu.dataset.hazir = "1";
  const sinirsiz = document.getElementById("uye-sinir-sinirsiz");
  const sayi = document.getElementById("uye-sinir-sayi");
  const btn = document.getElementById("uye-sinir-kaydet");
  const msg = document.getElementById("uye-sinir-mesaj");
  let degisti = false; // kaydedilmemiş düzenleme varken tazeleme formu ezmesin

  const ciz = (d) => {
    document.getElementById("uye-sinir-bugun").textContent = String(d.bugun);
    document.getElementById("uye-sinir-durum").textContent = d.sinirsiz
      ? "kişi · sınır yok"
      : d.sinir === 0
        ? "kişi · üye alımı durduruldu (sınır 0)"
        : `/ ${d.sinir} kişi · ${d.bugun >= d.sinir ? "bugünkü kontenjan doldu" : `kalan ${d.sinir - d.bugun}`}`;
    document.getElementById("uye-sinir-kapali").hidden = d.kayitlar_acik !== false;
    if (!degisti) {
      sinirsiz.checked = d.sinirsiz;
      sayi.value = String(d.sinir);
      sayi.disabled = d.sinirsiz;
    }
  };

  const yukle = async () => {
    const { data, error } = await supabase.rpc("uye_alim_yonetim");
    if (error) return error;
    if (data) ciz(data);
    return null;
  };

  const ilkHata = await yukle();
  // 0213 henüz çalıştırılmadıysa kart gizli kalır.
  if (ilkHata && (ilkHata.code === "PGRST202" || ilkHata.code === "42883")) return;
  kutu.hidden = false;
  if (ilkHata) showMessage(msg, trHata(ilkHata));

  sinirsiz.addEventListener("change", () => { degisti = true; sayi.disabled = sinirsiz.checked; });
  sayi.addEventListener("input", () => { degisti = true; });

  btn.addEventListener("click", async () => {
    const metin = sayi.value.trim();
    const n = Number(metin);
    const gecerli = metin !== "" && Number.isInteger(n) && n >= 0 && n <= 100000;
    if (!sinirsiz.checked && !gecerli) return showMessage(msg, "0 ile 100000 arasında bir tam sayı yaz (0 = kimse üye olamaz).");
    btn.disabled = true;
    const { data, error } = await supabase.rpc("uye_alim_kaydet", { p_sinirsiz: sinirsiz.checked, p_sinir: gecerli ? n : 0 });
    btn.disabled = false;
    if (error) return showMessage(msg, trHata(error));
    degisti = false;
    if (data) ciz(data);
    showMessage(msg, "Kaydedildi.", "success");
  });

  const gorunur = () => !document.hidden && kutu.offsetParent !== null;
  setInterval(() => { if (gorunur()) yukle(); }, 15000);
  document.addEventListener("visibilitychange", () => { if (gorunur()) yukle(); });
}

function wireAdminEmailChange() {
  const form = document.getElementById("admin-eposta-degistir-form");
  const iptalBtn = document.getElementById("admin-eposta-degistir-iptal-btn");
  const kutu = document.getElementById("admin-eposta-degistir-kutu");
  const msg = document.getElementById("admin-eposta-message");
  if (!form) return;

  iptalBtn?.addEventListener("click", () => {
    kutu.hidden = true;
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const submitBtn = form.querySelector('button[type="submit"]');
    const hedefId = document.getElementById("admin-eposta-hedef-id").value;
    const yeniEposta = document.getElementById("admin-eposta-yeni").value.trim();

    if (!yeniEposta) {
      showMessage(msg, "Yeni e-posta adresini gir.");
      return;
    }

    submitBtn.disabled = true;
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const res = await fetch(ADMIN_CHANGE_EMAIL_FUNCTION_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ hedef_kullanici_id: hedefId, yeni_eposta: yeniEposta }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Bilinmeyen hata");

      const oturumNotu = body.eski_oturumlar_sonlandirildi
        ? "Kullanıcının eski oturumları sonlandırıldı, yeniden giriş yapması gerekecek."
        : (console.warn("Not: eski oturumlar sonlandırılamadı (bkz. konsol) — migration 0009'un çalıştırıldığından emin ol."), "Bu özellik şu an kullanılamıyor. Lütfen daha sonra tekrar dene.");
      const mailNotu = body.bildirim_maili_gonderildi
        ? "Yeni adresine bilgilendirme e-postası gönderildi."
        : "Not: bilgilendirme e-postası gönderilemedi (kullanıcıyı ayrıca haberdar etmek isteyebilirsin).";

      showMessage(
        msg,
        `E-postası güncellendi: ${yeniEposta}. Hiçbir mail beklenmedi — değişiklik anında uygulandı. ${oturumNotu} ${mailNotu}`,
        "success"
      );

      const kullanici = TUM_KULLANICILAR.find((u) => u.id === hedefId);
      if (kullanici) kullanici.email = yeniEposta; // arayüzde de yansıt — değişiklik zaten kesinleşti (mail beklemiyor)
      renderListe();
    } catch (err) {
      // fetch() Safari'de ağ/CORS hatalarında "Load failed", Chrome'da
      // "Failed to fetch" mesajıyla TypeError fırlatır — bu durumda istek
      // Edge Function'a HİÇ ULAŞMAMIŞ demektir. En sık nedenler: (1)
      // fonksiyon henüz deploy edilmemiş, (2) ADMIN_CHANGE_EMAIL_FUNCTION_URL
      // yanlış/eski proje referansını gösteriyor, (3) sitenin şu anki adresi
      // Edge Function'daki ALLOWED_ORIGINS listesinde yok.
      const agHatasiMi = err instanceof TypeError;
      showMessage(
        msg,
        agHatasiMi
          ? `E-posta değiştirilemedi: sunucuya ulaşılamadı (${trHata(err)}). Olası nedenler: Edge Function henüz deploy edilmemiş olabilir, ya da bu sitenin adresi fonksiyonun izin verilen listesinde olmayabilir (CORS). Bkz. README → "admin-change-email 'Load failed' Hatası Alıyorum".`
          : "E-posta değiştirilemedi: " + trHata(err)
      );
    } finally {
      submitBtn.disabled = false;
    }
  });
}

init();
