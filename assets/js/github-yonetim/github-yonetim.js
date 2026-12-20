/*
 * assets/js/github-yonetim/github-yonetim.js — /panel/github-yonetim.html
 *
 * Jekyll/GitHub Pages için, 3. parti bir servise (Netlify vb.) ihtiyaç
 * duymadan çalışan tek sayfalık bir "mini CMS". GitHub REST API'sine
 * (repos/{owner}/{repo}/contents/{path}) istek atarak _posts/ ve
 * _projects/ klasörlerine commit atar, assets/profil.jpg dosyasını yönetir
 * — ama GitHub'a ARTIK DOĞRUDAN DEĞİL, bir Cloudflare Worker ÜZERİNDEN
 * (bkz. aşağıdaki "GÜVENLİK MİMARİSİ" notu).
 *
 * ÖNEMLİ — "YAYINDA DEĞİL" İÇERİK ARTIK GIT'E HİÇ COMMIT EDİLMİYOR:
 * Eskiden "Yayında" kapatılınca içerik yine GitHub'a, front-matter'da
 * `yayinda: false` + tahmin edilemez bir `permalink` ile commit ediliyordu
 * (dosya reponun İÇİNDE, herkese açık git geçmişinde duruyordu — sadece
 * adresi paylaşılmadığı için "gizli" sayılıyordu). Artık öyle DEĞİL:
 * "Yayında" kapalıyken içerik SADECE Supabase'teki `taslak_icerikler`
 * tablosunda duruyor (bkz. supabase/migrations/0013_...sql), GitHub'a hiç
 * dokunulmuyor. Ön izleme linki (`/onizleme/?tur=...&kod=...`) o tabloyu,
 * sadece tur+kod tam eşleşen TEK satırı döndüren bir RPC üzerinden okuyor.
 * "Yayınla" denince içerik Supabase'den GitHub'a commit edilip
 * Supabase'teki satır silinir; "Yayından Kaldır" denince tam tersi olur —
 * GitHub'daki dosya okunup Supabase'e yazılır ve GitHub'daki dosya silinir.
 * Yani bir içerik, HER ZAMAN ya GitHub'da (yayında) ya da Supabase'de
 * (gizli) durur — iki yerde birden asla durmaz.
 *
 * ÖNEMLİ — BU SAYFA SİTENİN SUPABASE TABANLI "ADMİN PANELİ"NDEN (panel/admin.md /
 * admin.js) TAMAMEN BAĞIMSIZDIR — ama artık taslak içerikler için AYNI
 * Supabase projesini (aynı `supabase` istemcisini) kullanıyor. O panel
 * Supabase'teki kullanıcı/rol/özel içerik sistemini yönetir; bu sayfa ise
 * GitHub Pages'in kendi statik Jekyll içeriğini (blog yazıları, akademik
 * projeler, profil fotoğrafı) yönetir. Erişim kontrolü: bu sayfaya
 * requireAuth({ role: ['editor','manager'] }) ile giriliyor (bkz.
 * auth-guard.js) — bu, editor, manager (panelde "İçerik Sorumlusu") HEM DE
 * admin olan kullanıcıların girebilmesi anlamına gelir (auth-guard.js'te
 * "admin her zaman geçer" kuralı zaten var). role='user'/'special_user'
 * olanlar hâlâ giremez. Taslak tablosunun RLS politikası da bunu veritabanı
 * seviyesinde ayrıca zorunlu kılıyor — ama editor VE manager sadece KENDİ
 * taslaklarını ekleyip/düzenleyip/silebilir, admin hepsini yönetebilir
 * (bkz. migration 0014, is_editor_or_admin() migration 0016'da 'manager'ı
 * da kapsayacak şekilde genişletildi). Kullanıcı/rol yönetimi
 * (panel/admin.md) HÂLÂ SADECE admin'e özel — admin.js kendi requireAuth
 * çağrısında role:['admin','manager'] ister ama manager girince
 * "Kullanıcılar & Roller" sekmesini görmez (bkz. admin.js).
 *
 * ÖNEMLİ — "ADMİN ADINA YAYINLA" ONAY SÜRECİ (manager VE editor rolüne
 * özel — editor için de manager ile BİREBİR aynı şekilde çalışır):
 *   manager (İçerik Sorumlusu) veya editor, bir içeriği Admin'in adıyla
 *   yayınlamak isterse "Admin adına yayınla (onay gerekir)" kutusunu
 *   işaretler (bkz. wireAdminAdinaTalep). Bu durumda:
 *     - "Yayında" anahtarı ve "GitHub'a gizli commit et (eski yöntem)"
 *       seçeneği bu panelde DEVRE DIŞI bırakılır — içerik SADECE gizli bir
 *       Supabase taslağı olarak kaydedilebilir (icerikSupabaseeYaz).
 *     - Veritabanı tetikleyicisi (migration 0016 §6), admin onaylamadan bu
 *       içeriğin GERÇEKTEN yayında bir duruma geçmesini zaten engeller —
 *       yani bu panel kısıtlaması bir güvenlik sınırı değil, kullanıcıyı
 *       veritabanının zaten reddedeceği bir işlemi denemekten önceden
 *       caydıran bir KOLAYLIK katmanıdır. Bu tetikleyici zaten hem
 *       manager hem editor için (admin olmayan herkes için) aynı şekilde
 *       işliyordu, bu commit'te DEĞİŞMEDİ.
 *     - ÖNEMLİ (migration 0026 ile DARALTILDI): "Mevcut İçerikler"
 *       listesindeki "✅ Onayla" / "❌ Reddet" butonları artık HERHANGİ bir
 *       admin'e değil, SADECE içeriğin adına yazıldığı o admin'in kendisine
 *       (yazar_id === giriş yapan kişi) YA DA Site Sahibi'ne (owner)
 *       gösterilir/çalışır — başka bir admin bu taslağı görebilir ama
 *       onaylayamaz/reddedemez (bkz. icerikKartiCiz + admin_taslak_onayla
 *       RPC'si + veritabanı tetikleyicisi, taslak_admin_onay_koru).
 *       Onaylanınca içerik normal "Yayınla" butonuyla (hedef admin, owner
 *       veya isteği yapan manager/editor tarafından) GitHub'a/Supabase'e
 *       yayınlanabilir.
 *     - ESKİDEN BURADA "DÜRÜSTLÜK PAYI" diye bir not vardı: editor/manager'a
 *       bu repo için yazma izinli bir GitHub PAT verirsen, panelin DIŞINDA
 *       da GitHub API'sine doğrudan commit atabilir, dolayısıyla panelin
 *       kendisi GERÇEK bir güvenlik sınırı değil sadece bir kolaylık
 *       katmanıydı. Bu ARTIK DOĞRU DEĞİL — bkz. hemen aşağıdaki "GÜVENLİK
 *       MİMARİSİ" notu: editor/manager'ın tarayıcısı PAT'a HİÇ erişemiyor,
 *       tüm GitHub yazma işlemleri sunucu tarafında (Worker'da) hem kimlik
 *       hem rol hem de YOL bazında zorunlu kılınıyor.
 *
 * GÜVENLİK MİMARİSİ — GitHub Personal Access Token (PAT) ARTIK TARAYICIYA HİÇ GİRMİYOR:
 *   Eskiden bu modül, kullanıcının panelde yapıştırdığı bir PAT'ı tarayıcı
 *   BELLEĞİNDE tutup GitHub API'sine doğrudan istek atıyordu (localStorage'a
 *   yazılmıyordu ama sekme açıkken bellekte duruyordu — bir XSS açığında ya
 *   da kötü niyetli bir tarayıcı uzantısında risk taşıyordu). Artık PAT
 *   SADECE `cloudflare worker/github_icerik_worker/worker.js`'in Cloudflare
 *   secret'ı olarak duruyor; bu dosyanın hiçbir satırında PAT YOK ve hiçbir
 *   zaman olmayacak. Bu modül GitHub'a değil, o Worker'a istek atıyor —
 *   kimlik kanıtı olarak kullanıcının zaten sahip olduğu Supabase oturum
 *   token'ını (`supabase.auth.getSession()`) gönderiyor (bkz. ghRequest).
 *   Worker bu token'ı doğrulayıp Supabase'teki ROLÜ okuyor ve HEM kimlik HEM
 *   rol HEM DE hangi DOSYA YOLUNA (path) yazılmak istendiğini kontrol ediyor
 *   (_posts//_projects/ → editor/manager/admin, assets//_config.yml →
 *   sadece admin, başka her şey → reddedilir) — detaylar için Worker
 *   dosyasının başındaki mimari notuna bak. Sonuç: panel artık gerçek bir
 *   yetki sınırı, PAT hiçbir zaman tarayıcı belleğine bile girmiyor.
 *
 *   Worker'ın URL'i aşağıda GITHUB_PROXY_WORKER_URL sabitinde — Worker'ı
 *   deploy ettikten sonra bu değeri kendi Worker adresinle değiştirmen
 *   gerekir (bkz. Worker dosyasının başındaki ortam değişkeni listesi).
 */
import { yetkiBilgiKur } from "./yetki-bilgi.js";
import { requireAuthOrShowError } from "../auth/auth-guard.js";
import { escapeHtml, showMessage, supabase, kucukHarfeCevirTr, kullaniciAramayaUyuyorMu } from "../core/supabase-client.js";
import { hata as trHata } from "../core/hata-metni.js";
import { workerUrl } from "../core/worker-envanteri.js";
import { onayIste, ikiAsamaliOnay } from "./onay-penceresi.js";
import { fotoPaneliKur, cvPaneliKur } from "./cv-foto.js";

// ---- BURAYI DOLDUR: Worker deploy edildikten sonra aldığın URL ----
// ör. "https://github-icerik-worker.KULLANICI-ADIN.workers.dev"
// veya kendi domainine bağladıysan (Custom Domain) o adres.
const GITHUB_PROXY_WORKER_URL = workerUrl("github-icerik-yonetim");   // adres MERKEZİ envanterden (core/worker-envanteri.js)
// ---------------------------------------------------------------------
// Profil fotoğrafının GERÇEK yolu artık sabit kodlanmıyor: her zaman
// _config.yml içindeki `profile_image` alanından okunur. Böylece dosya
// assets/profil.jpg, assets/profile.webp ya da başka bir isimle kayıtlı
// olsa da panel onu bulup gösterebilir/değiştirebilir/silebilir — çünkü
// sitenin favicon/profil resmi olarak GERÇEKTEN kullandığı dosya zaten
// bu alanla belirleniyor (bkz. _layouts/default.html). Bkz. aşağıdaki
// profilYapilandirmasiniOku().
const CONFIG_YOLU = "_config.yml";
// Sosyal/akademik bağlantılar (social + social_categories) artık _config.yml'de DEĞİL bu veri dosyasında (config şişmesin diye).
const SOSYAL_YOLU = "_data/sosyal.yml";
let PROFIL_YOLU = null;

// Artık bir TOKEN değil, sadece "Worker'a bağlanıp rol/erişim testi
// başarıyla geçti mi?" bilgisini tutan bir bayrak — bkz. dosya başındaki
// GÜVENLİK MİMARİSİ notu ve wireBaglantiDogrula.
let GH_BAGLI = false;

// TEK İSTEKLİ PANEL ÖNBELLEĞİ — bkz. panelVerisiniYukle. Worker'ın
// /panel-init uç noktasından dönen TÜM sayfa verisini (repo bilgisi,
// _posts//_projects klasörleri+dosyaları — ARTIK HAFİF, İÇERİKSİZ, bkz.
// worker.js panelBaslangicVerisiGetir başı —, profil fotoğrafı/config)
// tek seferde tutar. GitHub'a ayrı ayrı istek atmak yerine klasör/içerik/
// profil-foto listeleme fonksiyonları bu önbellekten okur.
let PANEL_VERI = null;

// SAYFALAR ARASI (sessionStorage) ÖNBELLEK — bkz. panelVerisiniOnbellekOku/
// panelVerisiniOnbellegeYaz. PANEL_VERI'nin (yukarıdaki) YALNIZCA sekme
// hayatı boyunca RAM'de tutulmasının aksine, bu önbellek panel kapatılıp
// TEKRAR AÇILDIĞINDA (ör. panele başka bir sayfadan dönüldüğünde) da
// hayatta kalır — böylece panel her açılışta Worker'a (ve onun üzerinden
// GitHub'a) YENİDEN istek atmaz. SADECE şu durumlarda temizlenip taze veri
// çekilir: (1) kullanıcı "Listeyi Yükle / Yenile" butonuna basarsa, (2) bir
// yazma işlemi (içerik kaydet/sil/taşı, klasör oluştur/sil, profil fotoğrafı
// değiştir vb.) TAMAMLANDIĞINDA (bkz. panelListeleriniTazele) — normal
// panel açılışlarında/DOM yeniden kurulduğunda GEREKSİZ Worker isteği
// atılmaz. Dal (branch) değişebileceği için anahtara dahil edilir.
const PANEL_ONBELLEK_ANAHTAR_ONEKI = "gy_panel_init_v1:";
// NOT (kullanıcı/rol izolasyonu): config/profilFoto SADECE admin için
// dolu gelir (bkz. worker.js panelBaslangicVerisiGetir GÜVENLİK notu) —
// aynı sekmede (sessionStorage sekme bazlıdır) farklı rollerde biri
// çıkış yapıp başka biri giriş yaparsa önbelleğin YANLIŞ kullanıcıya ait
// veriyle karışmaması için anahtara giriş yapan kullanıcının id'si de
// dahil edilir.
function panelOnbellekAnahtari(branch) {
  return `${PANEL_ONBELLEK_ANAHTAR_ONEKI}${GIRIS_YAPAN_PROFIL?.id || "__anon__"}:${branch || "__default__"}`;
}
function panelVerisiniOnbellekOku(branch) {
  try {
    const ham = sessionStorage.getItem(panelOnbellekAnahtari(branch));
    return ham ? JSON.parse(ham) : null;
  } catch (_err) {
    return null;
  }
}
function panelVerisiniOnbellegeYaz(branch, veri) {
  try {
    sessionStorage.setItem(panelOnbellekAnahtari(branch), JSON.stringify(veri));
  } catch (_err) {
    // sessionStorage dolu/kapalı olabilir (gizli sekme vb.) — sessizce
    // geçilir, panel yine de RAM önbelleğiyle (PANEL_VERI) çalışmaya devam eder.
  }
}
function panelOnbellekleriniTemizle() {
  try {
    Object.keys(sessionStorage)
      .filter((k) => k.startsWith(PANEL_ONBELLEK_ANAHTAR_ONEKI))
      .forEach((k) => sessionStorage.removeItem(k));
  } catch (_err) {
    /* yoksay */
  }
}

// TEK DOSYA İÇERİK ÖNBELLEĞİ — bkz. icerikIcerigiZenginlestir. Bir
// dosyanın `sha`'sı içeriğiyle BİREBİR eşleniktir (içerik değişirse sha da
// değişir) — bu yüzden içerik sha'ya göre anahtarlanıp süresiz (sekme
// ömrü boyunca) güvenle önbelleklenebilir; ayrıca invalide etmeye HİÇ
// gerek yok (bir dosya düzenlenip kaydedildiğinde yeni sha ile YENİ bir
// anahtara yazılır, eskisi kendiliğinden kullanılmaz kalır).
function icerikOnbellekAnahtari(sha) {
  return `gy_ic_v1:${sha}`;
}
function icerikIcerigiOnbellektenOku(sha) {
  if (!sha) return null;
  try {
    const ham = sessionStorage.getItem(icerikOnbellekAnahtari(sha));
    return ham ? JSON.parse(ham) : null;
  } catch (_err) {
    return null;
  }
}
function icerikIcerigiOnbellegeYaz(sha, data, body) {
  if (!sha) return;
  try {
    sessionStorage.setItem(icerikOnbellekAnahtari(sha), JSON.stringify({ data, body }));
  } catch (_err) {
    /* sessionStorage dolu/kapalı olabilir — sessizce geçilir. */
  }
}

// GitHub'da düzenlenen bir dosya varsa DUZENLENEN_YOL/DUZENLENEN_SHA dolu,
// Supabase'te düzenlenen bir taslak varsa DUZENLENEN_TASLAK_ID dolu olur —
// bir içerik ikisinde BİRDEN asla olamaz (bkz. dosya başındaki not).
let DUZENLENEN_YOL = null;
let DUZENLENEN_SHA = null;
let DUZENLENEN_TASLAK_ID = null;
// Düzenlenen içeriğin daha önce üretilmiş gizli ön izleme kodu (varsa).
// Formda "Yayında değil" seçiliyken tekrar kaydedilirse bu kod KORUNUR,
// böylece link değişmez. Yeni içerikte veya kod hiç üretilmemişse null.
let DUZENLENEN_GIZLI_KOD = null;
// Düzenlenen içeriğin GERÇEK oluşturanı (varsa) — bkz. icerikKendisineMiAit /
// dosyaIcerigiOlustur'daki olusturan_id. Bunu korumazsak, örn. bir admin
// editörün "admin adına" gönderdiği bir içeriği düzenleyip kaydettiğinde
// sahiplik sessizce admin'e geçerdi (editör kendi içeriği üzerindeki
// düzenleme/silme hakkını kaybederdi). Yeni içerikte null — bu durumda
// icerikKaydet, formu gönderen kişiyi (GIRIS_YAPAN_PROFIL) oluşturan sayar.
let DUZENLENEN_OLUSTURAN_ID = null;

let PROFIL_SHA = null;

// Girişi yapan kullanıcının profili (id, full_name, email, role). Yazar
// alanının otomatik doldurulması/açılır listesi bu bilgiye göre kurulur
// (bkz. wireYazarAlani).
let YETKI_AYARLARI_ERISIMI = false; // owner dışı: owner'ın açtığı "adminler Yetki Ayarları'na erişebilsin" anahtarı
let GIRIS_YAPAN_PROFIL = null;

/*
 * "Yetki Ayarları" (migration 0048) — owner'ın panelden kısıtladığı
 * (özellik, rol) çiftlerinin ÖNBELLEĞİ. Sayfa açılışında (init() içinde)
 * TEK seferde supabase.rpc("ozellik_erisimlerini_getir") ile doldurulur —
 * bu RPC sadece owner için satır döner (bkz. migration), admin/editor/
 * manager için HER ZAMAN boş dizi döner, yani onlar için bu önbellek boş
 * kalır ve aşağıdaki ozellikErisimVarMiClient() DAİMA true döner (çünkü
 * onlar zaten kısıtlamayı SORAMAZ, sadece worker.js'in reddiyle karşılaşır
 * — bu satır sadece "owner arayüzü matrisi doğru çizsin" içindir). Sıradan
 * bir admin için "ben kısıtlı mıyım" sorusu, tabloya YAZAMAYACAĞI için ayrı
 * bir yardımcı ile (bkz. ADMIN_OZELLIK_KISITLARI ve init() içindeki
 * dolduruluşu) HERKESE AÇIK bir RPC'den (ozellik_erisimi_var_mi) okunur.
 */
let OZELLIK_KISITLARI_ONBELLEK = null; // owner görünümü için: [{ozellik_anahtari, rol, izinli}, ...]
// Sıradan kullanıcının (ör. admin) KENDİ rolü için hangi özelliklere erişebildiği
// — herkese açık ozellik_erisimi_var_mi RPC'siyle, GIRIS_YAPAN_PROFIL.role için
// dolduruluyor (bkz. init()). Anahtar: ozellik_anahtari, değer: boolean.
const KENDI_OZELLIK_ERISIMI = {};

/*
 * Panelde kısıtlanabilir her özelliğin TEK kaynak listesi — worker.js'teki
 * "OZELLIK_KATALOGU" yorumuyla (ve migration 0048'in sonundaki listeyle)
 * SENKRON tutulmalı. "rolAdi" sadece bu üç rol için (admin/owner) anlamlı —
 * editor/manager/user/special_user zaten bu özelliklere sabit kodda hiç
 * erişemiyor, bu yüzden owner onlar için bir kısıtlama TANIMLAYAMAZ (matris
 * bu üç rolü göstermez, sadece admin'i — owner zaten hep izinli).
 */
const OZELLIK_KATALOGU = [
  {
    anahtar: "profil_fotografi",
    baslik: "Profil Fotoğrafı Yönetimi",
    aciklama: "Anasayfadaki profil fotoğrafını yükleme/silme.",
    rolSutunlari: ["admin"],
  },
  {
    anahtar: "hakkimda_duzenleme",
    baslik: "Hakkımda Düzenleme",
    aciklama: "Anasayfadaki EN/TR \"Hakkımda\" metni ve üst başlık.",
    rolSutunlari: ["admin"],
  },
  {
    anahtar: "baglanti_yonetimi",
    baslik: "Bağlantılar (Sosyal/Akademik) Yönetimi",
    aciklama: "Anasayfadaki sosyal/akademik bağlantı düğmelerini (GitHub, LinkedIn, Google Scholar, ORCID vb.) ekleme/düzenleme/silme.",
    rolSutunlari: ["admin"],
  },
  {
    anahtar: "cv_yonetimi",
    baslik: "CV Yönetimi",
    aciklama: "CV PDF yükleme, dış bağlantı kaydetme, kaldırma.",
    rolSutunlari: ["admin"],
  },
  {
    // BUG DÜZELTMESİ (bkz. migration 0050): CV/profil_fotografi kısıtlaması
    // eskiden SADECE gerçek dosya yoluna (assets/cv/*, assets/profil*)
    // uygulanıyordu — _config.yml'deki cv_url/profile_image alanı doğrudan
    // değiştirilerek atlatılabiliyordu. worker.js artık bunu da kontrol
    // ediyor (bkz. o dosyadaki "GÜVENLİK AÇIĞI DÜZELTMESİ" notu).
    anahtar: "ozel_icerik_yonetimi",
    baslik: "Özel İçerik Ekle/Düzenle/Sil",
    aciklama: "Admin panelindeki \"Özel İçerik Ekle/Düzenle\", \"Mevcut Özel İçerikler\" (silme dahil) ve üyelere erişim atama/kaldırma.",
    // manager (İçerik Sorumlusu) bu bölüme admin ile AYNI şekilde erişiyor
    // (admin.js'te TAM_YETKILI kontrolü bu bölümü hiç kapsamıyor) — bu
    // yüzden owner'ın ikisini de AYRI AYRI kısabilmesi gerekiyor (bkz.
    // migration 0051).
    // editor (Yazar) da artık bu bölüme erişebiliyor ve owner onu da AYRI
    // kısabiliyor (bkz. migration 0066, dashboard.js, admin.js).
    rolSutunlari: ["admin", "manager", "editor"],
  },
  {
    anahtar: "dosya_paylasimi_yonetimi",
    baslik: "R2 Dosya Paylaşımı",
    aciklama: "Admin panelindeki R2 dosya paylaşım linki oluşturma — content_access ataması aranmadan HERHANGİ bir dosyaya erişim.",
    rolSutunlari: ["admin", "manager", "editor"],
  },
  {
    // bkz. migration 0053 — bu üçü (yazi_ekleme/duzenleme/silme) editor/
    // manager/admin'in ÜÇÜNE de açık, çünkü _posts/_projects zaten bu üç
    // role de rol bazında açık (bkz. worker.js icerikYoneticisiMi). owner
    // bunları BİRBİRİNDEN BAĞIMSIZ kapatabilir — ör. editor'ın
    // yazi_duzenleme'si açık kalırken yazi_silme'si kapatılabilir.
    anahtar: "yazi_ekleme",
    baslik: "Yeni Yazı/Proje Ekleme",
    aciklama: "\"Yeni İçerik Ekle\" formuyla _posts veya _projects altına HENÜZ VAR OLMAYAN bir dosya oluşturma.",
    rolSutunlari: ["editor", "manager", "admin"],
  },
  {
    anahtar: "yazi_duzenleme",
    baslik: "Mevcut Yazı/Proje Düzenleme",
    aciklama: "_posts/_projects altında VAR OLAN bir yazı/projeyi düzenleme. Sahiplik kuralları (editor sadece kendi yazısı, manager tümü, admin kendi/olağan yazılar) bu anahtardan BAĞIMSIZ olarak hâlâ geçerlidir.",
    rolSutunlari: ["editor", "manager", "admin"],
  },
  {
    anahtar: "yazi_silme",
    baslik: "Yazı/Proje Silme",
    aciklama: "_posts/_projects altında bir yazı/projeyi silme — düzenleme yetkisinden BAĞIMSIZDIR (ör. bir rol düzenleyebilir ama silemez şeklinde ayarlanabilir). Sahiplik kuralları burada da geçerlidir.",
    rolSutunlari: ["editor", "manager", "admin"],
  },
  {
    // bkz. migration 0053 (EK bölümü) — yazi_* anahtarlarından TAMAMEN
    // BAĞIMSIZ: bir rolün yeni yazı EKLEYEBİLMESİ, yeni bir KLASÖR
    // açabileceği anlamına gelmez. "Yeniden Adlandır" da içeride .gitkeep
    // taşıdığı için bu anahtara tabidir (gerçek dosyalar hâlâ yazi_*'a tabi).
    anahtar: "klasor_yonetimi",
    baslik: "Klasör Oluşturma / Silme",
    aciklama: "_posts/_projects altında BOŞ bir alt klasör oluşturma, silme ya da yeniden adlandırma (site yapısını değiştirme). Editor kendi oluşturduğu boş klasörü hariç, bu kapalıyken hiçbir klasör işlemi yapamaz.",
    rolSutunlari: ["editor", "manager", "admin"],
  },
  {
    // bkz. migration 0059 — Notlarım (uçtan uca şifreli not sistemi).
    // Rol bazlı kapatma BU matristen; tek tek KİŞİYE kapatma bu matrisin altındaki
    // "kullanıcı bazlı erişim" bölümünden (assets/js/notlar/yetki-paneli.js).
    // Kapalıyken: modül menüden kalkar; RLS ve R2 worker'ı da reddeder. Notlar silinmez.
    anahtar: "notlar_modulu",
    baslik: "Notlarım (Kişisel Not Kasası)",
    aciklama: "Uçtan uca şifreli not modülü: not yazma/okuma ve ek yükleme/indirme. Kapatılan rolün notları SİLİNMEZ, yeniden açılınca aynen döner. Tek tek kişiye kapatmak için matrisin altındaki bölümü kullan.",
    rolSutunlari: ["editor", "manager", "admin"],
  },
  {
    // bkz. migration 0072 — Akademik Kütüphane (kaynak/PDF kütüphanesi + PDF açıklama motoru).
    // Rol bazlı kapatma BU matristen (yeni bir kalkan sistemi YOK). Kapalıyken: sekme menüden kalkar;
    // RLS (akademik_kutuphane_yetkili) ve akademik-kutuphane-worker da reddeder. Veri SİLİNMEZ,
    // yeniden açılınca aynen döner. owner her zaman erişir. Üye (user/special_user) rolleri de dahildir.
    anahtar: "akademik_kutuphane",
    baslik: "Akademik Kütüphane",
    aciklama: "Kaynak/PDF kütüphanesi, PDF vurgulama-açıklama okuyucusu, DOI/ISBN künyesi, atıf ve BibTeX/RIS aktarımı. Herkes yalnızca KENDİ kaynaklarını görür; site sahibi hepsini inceleyebilir. Kapatılan rolün verisi SİLİNMEZ.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    // tur 14 — Sistem Durumu sekmesi (anlık site/servis sağlığı). VARSAYILAN AÇIK; rol bazında kapatılır. Kapalıyken menüden kalkar. Veri silinmez.
    anahtar: "sistem_durumu",
    baslik: "Sistem Durumu Sekmesi",
    aciklama: "Sistem › Sistem Durumu: sitenin ve servislerin anlık sağlığını gösteren sekme. Rol bazında kapatılabilir; Site Sahibi her zaman görür.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    // tur 18 — Sistem Durumu: Worker sınaması. VARSAYILAN KAPALI (0132 satırları); admin/site sahibi her zaman kullanır. Her sınama her Worker için 1 istek harcar.
    anahtar: "sistem_durumu_worker",
    baslik: "Sistem Durumu: Worker sınaması",
    aciklama: "Sistem Durumu sekmesindeki “Worker'ları sına” düğmesi. Cloudflare Worker kotasından düşer (her sınama Worker başına 1 istek); bu yüzden varsayılan KAPALI. Admin ve Site Sahibi her zaman kullanır.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    // tur 19 — PDF Düzenleyici (Araçlar altında ayrı sekme). Dönüştürücü yetkisi OLAN roller için ayrıca kapatılabilir; %100 tarayıcıda, veri sunucuya gitmez.
    anahtar: "pdf_duzenle",
    baslik: "PDF Düzenleyici Aracı",
    aciklama: "Araçlar › PDF Düzenleyici (metin düzenleme, ekleme, çizim, vurgulama, sayfa işlemleri). Önce “Gelişmiş Belge ve Gizlilik Araçları” yetkisi gerekir; bu anahtar aracı ayrıca kapatır. Site Sahibi her zaman kullanır.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    // tur 21 — Yorum yönetimi. VARSAYILAN AÇIK; kapatılırsa o rol başkasının yorumunu gizleyemez/silemez, yönetim listesini göremez (kendi yorumları için normal üye gibi davranır).
    anahtar: "yorum_yonetimi",
    baslik: "Yorum Yönetimi (gizle / sil)",
    aciklama: "Hesabım › Yorumlarım › “Yorum yönetimi” sekmesi ve yazı altındaki Gizle/Sil düğmeleri. Kapatılırsa yalnızca kendi yorumlarını düzenleyip silebilirler. Site Sahibi her zaman yönetir.",
    rolSutunlari: ["manager", "admin"],
  },
  {
    // tur 14 — PDF Böl & Ayıkla aracı. Dönüştürücü yetkisi OLAN roller için ayrıca kapatılabilir (%100 istemci tarafı; veri sunucuya gitmez).
    anahtar: "pdf_bol",
    baslik: "PDF Böl & Ayıkla Aracı",
    aciklama: "Araçlar › PDF Böl & Ayıkla (aralıklara böl, sayfa seç/sil/döndür, boyuta göre böl). Önce “Gelişmiş Belge ve Gizlilik Araçları” yetkisi gerekir; bu anahtar aracı ayrıca kapatır. Site Sahibi her zaman kullanır.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    // bkz. migration 0116 — Akademik okuyucu eklentileri (çeviri, sözlük, Vikipedi, Crossref, arama bağlantıları). VARSAYILAN AÇIK; rol bazında kapatılır.
    // Kod çalıştırmaz, depolama kotası kullanmaz (kullanıcı başına küçük ayar satırı). Kapalıyken okuyucu balonunda eklenti düğmesi ve Kütüphane'de ayar paneli görünmez.
    anahtar: "akademik_eklentiler",
    baslik: "Akademik Okuyucu Eklentileri",
    aciklama: "PDF okuyucuda metin seçince çıkan eklentiler (çeviri, sözlük, Vikipedi özeti, künye bulma, arama bağlantıları) ve kullanıcının kendi eklenti ayarları. Kota kullanmaz; dış kod çalıştırmaz. Kapatılan rolde eklentiler gizlenir, kullanıcının ayarları silinmez.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    // bkz. migration 0077 — Dönüştürücü, Belge Tarayıcı & Sıkıştırma (aynı can_use_converter anahtarı). Önceki ayrı "Dönüştürücü" sekmesi buraya taşındı.
    // VARSAYILAN KAPALI (diğer satırların tersi): anahtar açılana kadar yalnızca owner kullanır. Kaynak: donusturucu_yetkileri.
    anahtar: "donusturucu",
    baslik: "Gelişmiş Belge ve Gizlilik Araçları (İstemci Taraflı)",
    aciklama: "Dört araç TEK satırda: PDF Böl & Ayıkla, Evrensel Metadata Temizleyici (görsel, Office, ODF, PDF, ZIP, MP4/MOV), Dönüştürücü & Belge Düzenleyici ve Belge Tarayıcı & Birleştirici (çoklu birleştirme + boyut küçültme). Hepsi buradan açılıp kapanır, araçların içinde ayrı bir yetki paneli yoktur. Varsayılan KAPALI; dosyalar tarayıcıdan çıkmaz. Kapalı rol menüde araçları görmez.",
    rolSutunlari: ["admin", "manager", "editor", "special_user", "user"],
    kaynak: "donusturucu",
  },
  {
    // bkz. migration 0074 — Sistem Yedekleme (can_export_system). Önceki ayrı "Sistem Yedekleme" sekmesi buraya taşındı.
    // VARSAYILAN KAPALI. Açık olsa bile yönetici yalnızca KENDİ verisini alabilir (RLS + Worker); başkalarının verisini ve
    // "Tüm sistem" yedeğini her koşulda yalnızca Site Sahibi alır.
    anahtar: "sistem_yedek",
    baslik: "Sistem Yedekleme (dışa aktarma)",
    aciklama: "Verilerini ve içerik/kod bileşenlerini yedek olarak indirme. Varsayılan KAPALI. Yetkili rol yalnızca KENDİ verisini alabilir; başkalarının verisi ve tüm sistem yedeği her zaman yalnızca Site Sahibi'nindir.",
    rolSutunlari: ["admin", "manager", "editor"],
    kaynak: "sistem_yedek",
  },
  {
    // bkz. migration 0078 — silinen hesapların artık verisini inceleme/önerme. VARSAYILAN KAPALI.
    // Kalıcı silme (son onay) bu anahtardan BAĞIMSIZ olarak yalnızca Site Sahibi'ndedir.
    anahtar: "hesap_silme_onayi",
    baslik: "Silinen Hesapların Artık Verisi (İnceleme)",
    aciklama: "Hesabını silen üyelerin geride kalan verisini görme ve silme ÖNERİSİ gönderme. Varsayılan KAPALI. Kalıcı silmenin son onayı her zaman Site Sahibi'ndedir.",
    rolSutunlari: ["admin"],
    kaynak: "kapali",
  },
  {
    // bkz. migration 0099 — HavaStil (hava durumuna göre giyim danışmanı + haber doğrulama). VARSAYILAN KAPALI: yalnızca owner;
    // "gerekli kişiler" için ilgili rol buradan açılır (yeni panel yok). Kaynak: ozellik_varsayilan_kapali (kaynak:"kapali").
    // Kapalıyken menü yok, RLS ve havastil-worker reddeder.
    anahtar: "havastil",
    baslik: "HavaStil (Giyim Danışmanı)",
    aciklama: "Hava durumuna göre katman/ayakkabı/renk önerisi, doğrulanmış haber taktiği ve isteğe bağlı konum senkronu. Varsayılan KAPALI; yalnızca Site Sahibi kullanır. Rol açıldığında o roldeki her üye kullanabilir; kayıtlı veri silinmez, kapatılınca erişim kesilir.",
    rolSutunlari: ["admin", "manager", "editor", "special_user", "user"],
    kaynak: "kapali",
  },
  {
    // bkz. migration 0175 — Gündem 360 & Küresel Strateji İstihbarat Paneli. VARSAYILAN KAPALI (satır yok = kapalı) — TÜM roller için ayrı sürgü.
    // Site Sahibi (owner) satırı tohumda AÇIK başlar; owner kendi sürgüsünü de kapatabilir (yalnızca bu özellik; yönetim paneli kilitlenmez).
    // Kapalıyken menü yok, gundem_yetkisi_var_mi() ve gundem-360-worker reddeder. Kaynak: ozellik_varsayilan_kapali (kaynak:"kapali").
    anahtar: "gundem_360",
    baslik: "Gündem 360 (Küresel İstihbarat Paneli)",
    aciklama: "Dünya haber ajansları, ekonomi, teknoloji ve think-tank yayınlarından kişiselleştirilebilir okuma paneli (Araçlar › Gündem 360). Varsayılan KAPALI; her rol için ayrı açılır. Okuma listesi, yer imleri ve seçimler üyenin Supabase hesabındadır. Açıldığında üye, kaynak RSS adreslerine Cloudflare Worker üzerinden (günlük kota korumalı; bir çekim = 1 kota) erişir. Kişi bazlı erişim ve KİŞİ BAZLI GÜNLÜK KOTA burada değil: Sistem Yedeği › Depolama Durumu › 👥 Gündem 360 kullanıcı verileri.",
    rolSutunlari: ["admin", "manager", "editor", "special_user", "user", "owner"],
    kaynak: "kapali",
  },
  {
    // Tur 9 — sonradan eklenen sekme sürgüleri (varsayılan AÇIK; owner her zaman görür). Menü: dashboard.js NAV `ozellik`.
    anahtar: "onay_kutusu", baslik: "Onay Kutusu sekmesi", aciklama: "İçerik Yönetimi › Onay Kutusu (bekleyen içerik/talep onayları). Site Sahibi her zaman görür.",
    rolSutunlari: ["editor", "manager", "admin"],
  },
  {
    anahtar: "admin_guvenligi", baslik: "Admin Güvenliği sekmesi", aciklama: "Sistem › Admin Güvenliği (2FA, oturumlar, güvenlik ayarları). Site Sahibi her zaman görür.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    anahtar: "uye_ayarlari", baslik: "Üye Ayarları sekmesi", aciklama: "Kullanıcılar › Üye Ayarları. Site Sahibi her zaman görür.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    anahtar: "github_baglantisi", baslik: "GitHub / Worker Bağlantısı sekmesi", aciklama: "Sistem › GitHub / Worker Bağlantısı. Kapatılırsa sekme gizlenir; asıl yetki worker'da ayrıca denetlenir.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    anahtar: "mesajlar_modulu", baslik: "Sohbet / Mesajlar sekmesi", aciklama: "Kullanıcılar › Sohbet / Mesajlar.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    anahtar: "yorumlarim_sekmesi", baslik: "Yorumlarım sekmesi", aciklama: "Hesabım › Yorumlarım.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    anahtar: "hesap_tehlikeli_bolge", baslik: "Hesabım (Tehlikeli Bölge) sekmesi", aciklama: "Hesap silme/dondurma gibi geri alınamaz işlemlerin bulunduğu sekme. Kapatılırsa rol için menüden kalkar.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    // bkz. migration 0195 — Supabase Kotaları alt sekmesi (Sistem Durumu). VARSAYILAN KAPALI: yalnızca Site Sahibi; Yönetici için bu sürgü açılır.
    anahtar: "sistem_kotalari", baslik: "Sistem Durumu: Supabase Kotaları", aciklama: "Sistem Durumu › Supabase Kotaları (veritabanı/depolama boyutu, aylık aktif kullanıcı, bağlantılar, en büyük tablolar, elle girilen egress/edge/realtime). Varsayılan KAPALI; Site Sahibi her zaman görür.",
    rolSutunlari: ["admin"], kaynak: "kapali",
  },
  {
    // bkz. migration 0193 — Profil sekmesi (belgeler/sertifikalar/etkinlikler + bağlantılar) yönetimi. VARSAYILAN KAPALI: yalnızca Site Sahibi; Yönetici için bu sürgü açılır.
    // Kapalıyken menü yok; profil_yetkili(), RLS (profil_kayitlari) ve github-icerik-worker (_data/profil/) sunucuda reddeder. Kaynak: ozellik_varsayilan_kapali (kaynak:"kapali").
    anahtar: "profil_belgeler",
    baslik: "Profil: Belgeler, Sertifikalar & Bağlantılar (Yönetim)",
    aciklama: "Panel › İçerik Yönetimi › Profil sekmesi: lisans/sertifika/katılım belgesi ve etkinlik kayıtlarını, dosyalarını ve hakkımdaki bağlantıları ekleme, düzenleme, gizleme, sıralama; bölüm/sayfa açma-kapama. Varsayılan KAPALI; Site Sahibi her zaman erişir. Gizli kayıtlar yalnızca Supabase'te durur (GitHub'a gitmez); yetkili Yönetici kendi görünürlüğünde bunları da görür.",
    rolSutunlari: ["admin"],
    kaynak: "kapali",
  },
  {
    // bkz. migration 0102 — HavaStil Groq kota/istek sayacını görüntüleme. VARSAYILAN KAPALI. Site Sahibi her zaman görür;
    // yalnızca Admin için açılabilir. Normal kullanıcı, demo ve misafir hiçbir koşulda göremez (karar veritabanındadır).
    anahtar: "havastil_groq_kota",
    baslik: "HavaStil Groq Kota Takibini Görüntüleme",
    aciklama: "HavaStil › Veri Doğrulama içindeki “Groq AI Kota & İstek Takibi” kutusunu (günlük/aylık istek, kalan kota, token) görme. Varsayılan KAPALI; Site Sahibi her zaman görür. Normal kullanıcılar ve demo hesaplar göremez.",
    rolSutunlari: ["admin"],
    kaynak: "kapali",
  },
  {
    // bkz. migration 0162 — Panel › Sistem › "Turnstile Güvenliği" sekmesine Yönetici erişimi. Site Sahibi HER ZAMAN erişir. Varsayılan AÇIK (önceki davranış);
    // kapatılırsa Yönetici sekmeyi göremez ve ilgili RPC'ler de (turnstile_ayar_*) sunucuda reddeder.
    anahtar: "turnstile_sekmesi",
    baslik: "Turnstile Güvenliği Sekmesi (Admin Erişimi)",
    aciklama: "Yöneticilerin Panel › Sistem › Turnstile Güvenliği sekmesini açıp ayarları görmesine/değiştirmesine izin verir. Site Sahibi her zaman erişir. Kapatılırsa Yönetici sekmeyi görmez; doğrudan RPC çağrıları da sunucuda reddedilir.",
    rolSutunlari: ["admin"],
    kaynak: "kapali",
  },
  {
    // bkz. migration 0168 — Panel › Sistem › "Silme Makbuzları & Silinen Hesap Verileri" sekmesine Yönetici erişimi. Site Sahibi HER ZAMAN erişir. Varsayılan AÇIK.
    anahtar: "silme_makbuzlari_sekmesi",
    baslik: "Silme Makbuzları Sekmesi (Admin Erişimi)",
    aciklama: "Yöneticilerin Panel › Sistem › Silme Makbuzları sekmesini görmesine, makbuzları aramasına, indirmesine ve silmesine izin verir. Site Sahibi her zaman erişir. Kapatılırsa Yönetici sekmeyi görmez; makbuz RPC'leri ve tablo okuma/silme izinleri sunucuda da reddeder.",
    rolSutunlari: ["admin"],
    kaynak: "kapali",
  },
  {
    // bkz. migration 0186 — Panel › Sistem › Silme Makbuzları sayfasındaki "Veri Sorgu Makbuzları" listesi + "Hesabım ve verilerim var mı?" aç/kapa anahtarı. Site Sahibi HER ZAMAN. VARSAYILAN KAPALI (fail-closed).
    anahtar: "hesap_sorgu_yonetimi",
    baslik: "Veri Sorgu Makbuzları ve Sorgu Anahtarı (Admin Erişimi)",
    aciklama: "Yöneticilerin “Hesabım ve verilerim var mı?” sorgularının makbuzlarını (Referans No, maskeli e-posta, sonuç, UTC zaman) görmesine/silmesine ve bu özelliği açıp kapatmasına izin verir. Varsayılan KAPALI; Site Sahibi her zaman erişir. Kapalıyken Yönetici paneli görmez; RPC/RLS de sunucuda reddeder.",
    rolSutunlari: ["admin"],
    kaynak: "kapali",
  },
  {
    // bkz. migration 0171 — Panel › Sistem › "Kriptografi & PQC" sekmesine Yönetici erişimi. VARSAYILAN KAPALI: yalnızca Site Sahibi görür; yalnızca Site Sahibi açabilir.
    anahtar: "kripto_pqc_sekmesi",
    baslik: "Kriptografi & PQC Sekmesi (Admin Erişimi)",
    aciklama: "Yöneticilerin Panel › Sistem › Kriptografi & PQC sekmesini (algoritma envanteri, geçiş sayaçları, tarayıcı Web Crypto sınaması) görmesine izin verir. Varsayılan KAPALI; Site Sahibi her zaman görür. Kapalıyken sekme gizlenir ve sayaç RPC'si sunucuda reddeder. Hiçbir anahtar/sır gösterilmez.",
    rolSutunlari: ["admin"],
    kaynak: "kapali",
  },
  {
    // bkz. migration 0108 — "İzleme ve Okuma Yönetimi" (GitHub Project'e kayıt ekleme). Eskiden yalnızca owner. VARSAYILAN KAPALI.
    anahtar: "izleme_okuma_yonetimi",
    baslik: "İzleme ve Okuma Yönetimi",
    aciklama: "İzleme (film/dizi) ve okuma (kitap) listelerine kayıt ekleme/düzenleme modülü. Varsayılan KAPALI; Site Sahibi her zaman kullanır, yalnızca Yönetici için açılabilir. Kapalıyken menü gizlenir ve Worker isteği 403 ile reddeder.",
    rolSutunlari: ["admin"],
    kaynak: "kapali",
  },
  {
    // bkz. migration 0113 — Site Duyuruları (bakım/yedekleme/felaket uyarı ekranı). Yönetici oluşturur/düzenler/yayına alır/okuyanları görür ve arar; SİLME (duyuru + okuma kaydı) yalnızca Site Sahibi. VARSAYILAN KAPALI.
    anahtar: "duyuru_yonetimi",
    baslik: "Site Duyuruları",
    aciklama: "Ziyaretçilere uyarı penceresi, üyelere panelde kalıcı şerit olarak gösterilen duyuruları yönetme (bakım, yedekleme, felaket). Yönetici açıksa: yazar, düzenler, yayına alır/kaldırır, okuyanları görür ve arar. Duyuru ve okuma kaydı SİLME yetkisi yalnızca Site Sahibindedir. Varsayılan KAPALI.",
    rolSutunlari: ["admin"],
    kaynak: "kapali",
  },
  {
    // bkz. migration 0108 — parolası unutulup açılamayan not kasalarını (notlar + ekler + kasa anahtarı) kalıcı silme. Site Sahibi: AÇIK, Yönetici: KAPALI.
    anahtar: "kilitli_kasa_temizleme",
    baslik: "Kilitli Not Kasalarını Temizleme",
    aciklama: "Parolası/kurtarma kodu kaybolup açılamayan kullanıcıların Notlarım kasasını, notlarını ve R2 eklerini KALICI siler (geri alınamaz; denetim günlüğüne yazılır). Site Sahibi her zaman yapabilir; Yönetici varsayılan KAPALI ve yalnızca Yönetici/Site Sahibi olmayan hesaplar için. Sistem Yedekleme › Artık dosyalar bölümünde kullanılır.",
    rolSutunlari: ["admin"],
    kaynak: "kapali",
  },
  {
    // bkz. migration 0140 — Medya araçları AYRI yetkilerdir (eskiden tek "Dönüştürücü" anahtarına bağlıydı). VARSAYILAN KAPALI; Dönüştürücü yetkisi açık olan roller migration ile açık başladı.
    // Karar veritabanındadır (arac_yetkisi_var_mi): menü, RLS (kasa), Worker'lar ve RPC'ler aynı kaynağa bakar.
    anahtar: "arac_transkript",
    baslik: "Transkript Stüdyosu (Groq Whisper)",
    aciklama: "Araçlar › Medya › Transkript: ses/videoyu konuşmacı ve zaman damgalı yazıya döker. Ses, Worker üzerinden Groq'a gider (üçüncü taraf). Günlük kota ve isteğe bağlı kendi Groq anahtarı geçerlidir. Varsayılan KAPALI.",
    rolSutunlari: ["admin", "manager", "editor", "special_user", "user"],
    kaynak: "kapali",
  },
  {
    // bkz. migration 0142 — Yetki Ayarları › "Medya Kotaları" sekmesi (günlük kota aç/kapa + limitler) yöneticiye de açılabilir. VARSAYILAN KAPALI.
    anahtar: "yonetim_medya_kota",
    baslik: "Medya Kotaları Yönetimi",
    aciklama: "Yetki Ayarları › Medya Kotaları sekmesi: Transkript, Medya İndirici ve Belge Dönüştürücü günlük kotalarını aç/kapa, limit değiştir, bugünkü kullanımı gör. Varsayılan KAPALI; Site Sahibi her zaman yapar. Yönetici için ayrıca 'Yetki Ayarları erişimi' de açık olmalıdır (sekme o ekranın içindedir).",
    rolSutunlari: ["admin"],
    kaynak: "kapali",
  },
  {
    anahtar: "arac_medya_indir",
    baslik: "Evrensel Medya İndirici",
    aciklama: "Araçlar › Medya › İndirici: bağlantıdan video/ses indirme (Cobalt / yt-dlp / kurulumsuz sayfa çözümleyici). Günlük kota ve isteğe bağlı kendi çözümleyici geçerlidir. Varsayılan KAPALI.",
    rolSutunlari: ["admin", "manager", "editor", "special_user", "user"],
    kaynak: "kapali",
  },
  {
    // bkz. migration 0174 — "Sunucuyu uyandır" düğmesi (medya araçları + PDF/Belge düzenleme). Site Sahibi her zaman; roller buradan açılır.
    anahtar: "arac_sunucu_uyandir",
    baslik: "Sunucuyu Uyandır",
    aciklama: "Ücretsiz sunucu (Render) boşta uyur; bu yetkisi olanlar medya araçlarında ve PDF/Belge düzenlemede 'Sunucuyu uyandır' düğmesiyle sunucuyu önceden ısıtır. Yetkisiz üyeler düğmeyi görmez, uç noktaya istek gönderse de reddedilir. Mevcut sunucu aracı yetkisi olan roller için açık başlar.",
    rolSutunlari: ["admin", "manager", "editor", "special_user", "user"],
    kaynak: "kapali",
  },
  {
    anahtar: "arac_medya_donustur",
    baslik: "Ses & Video Dönüştürücü (MP3)",
    aciklama: "Araçlar › Medya › Dönüştürücü: ses/videonun sesini tarayıcıda MP3'e küçültme. %100 istemci tarafı; veri sunucuya gitmez. Varsayılan KAPALI.",
    rolSutunlari: ["admin", "manager", "editor", "special_user", "user"],
    kaynak: "kapali",
  },
  {
    // Aşağıdaki dört araç %100 istemci tarafıdır ve "Gelişmiş Belge ve Gizlilik Araçları" yetkisine EK olarak tek tek kapatılabilir (pdf_bol / pdf_duzenle ile aynı mantık). VARSAYILAN AÇIK.
    anahtar: "arac_belge_goruntule",
    baslik: "PDF & Belge Görüntüleyici Aracı",
    aciklama: "Araçlar › PDF & Belge Çalışma Alanı › Görüntüle. Önce “Gelişmiş Belge ve Gizlilik Araçları” yetkisi gerekir; bu anahtar aracı ayrıca kapatır.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    anahtar: "arac_belge_tarayici",
    baslik: "Belge Tarayıcı & Birleştirici Aracı",
    aciklama: "Araçlar › PDF & Belge Çalışma Alanı › Tarayıcı & Birleştirici. Önce “Gelişmiş Belge ve Gizlilik Araçları” yetkisi gerekir; bu anahtar aracı ayrıca kapatır.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    anahtar: "arac_metadata",
    baslik: "Metadata Temizleyici Aracı",
    aciklama: "Araçlar › PDF & Belge Çalışma Alanı › Metadata Temizleyici. Önce “Gelişmiş Belge ve Gizlilik Araçları” yetkisi gerekir; bu anahtar aracı ayrıca kapatır.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
  {
    anahtar: "arac_donusturucu_editor",
    baslik: "Dönüştürücü & Belge Editörü Aracı",
    aciklama: "Araçlar › PDF & Belge Çalışma Alanı › Dönüştürücü & Editör (PDF · DOCX · PPTX · görsel). Önce “Gelişmiş Belge ve Gizlilik Araçları” yetkisi gerekir; bu anahtar aracı ayrıca kapatır.",
    rolSutunlari: ["user", "special_user", "editor", "manager", "admin"],
  },
];

/** Sıradan bir kullanıcının (owner OLMAYAN) kendi rolü için bir özelliğe
 * erişimi var mı? KENDI_OZELLIK_ERISIMI önbelleğinden okur (init() içinde
 * dolduruldu) — bulunamazsa (ör. RPC henüz dönmediyse/migration
 * uygulanmadıysa) GÜVENLİ VARSAYILAN true'dur (eski davranış korunur,
 * worker.js zaten asıl sunucu taraflı sınırı uyguluyor — bu sadece UI'ın
 * gereksiz bir butonu göstermemesi için bir kolaylıktır).
 */
function ozellikErisimVarMiClient(ozellikAnahtari) {
  if (KENDI_OZELLIK_ERISIMI[ozellikAnahtari] === undefined) return true;
  return KENDI_OZELLIK_ERISIMI[ozellikAnahtari] !== false;
}


// "Admin adına yayınla" kutusu işaretliyken hedef admin'in {id, ad} bilgisi
// (bkz. wireAdminAdinaTalep / yazarBilgisiniAl). null ise talep aktif değil.
let ADMIN_ADINA_HEDEF = null;

/** Her (nav linki, section) çiftinin hangi koşulda GÖRÜNMEMESİ gerektiğini
 * TEK bir yerde topluyoruz — bkz. init()'teki çağrı noktası ve neden #app
 * görünür olmadan ÖNCE çalıştığını açıklayan not. "gizle" fonksiyonu true
 * dönerse ilgili nav linki ve section DOM'dan tamamen kaldırılır (sadece
 * CSS ile gizlenmez — tutarlı olsun diye wireX() fonksiyonlarındaki AYNI
 * .remove() deseni kullanılıyor).
 */
function rolBazliArayuzuUygula() {
  const rol = GIRIS_YAPAN_PROFIL?.role;
  const kurallar = [
    { section: "profil-foto", gizle: () => rol !== "admin" && rol !== "owner" || (rol === "admin" && !ozellikErisimVarMiClient("profil_fotografi")) },
    { section: "seo-ayarlari", gizle: () => rol !== "admin" && rol !== "owner" || (rol === "admin" && !ozellikErisimVarMiClient("hakkimda_duzenleme")) },
    { section: "hakkimda", gizle: () => rol !== "admin" && rol !== "owner" || (rol === "admin" && !ozellikErisimVarMiClient("hakkimda_duzenleme")) },
    { section: "baglantilar", gizle: () => rol !== "admin" && rol !== "owner" || (rol === "admin" && !ozellikErisimVarMiClient("baglanti_yonetimi")) },
    { section: "cv", gizle: () => rol !== "admin" && rol !== "owner" || (rol === "admin" && !ozellikErisimVarMiClient("cv_yonetimi")) },
    // "Yetki Ayarları" — SADECE owner, İSTİSNASIZ (bkz. migration 0048 —
    // owner asla kısıtlanamaz, ama bu sekme de asla admin dahil kimseye
    // açılmaz; ekranda "görünüp kaybolma" sorununun en görünür örneği
    // buydu, çünkü admin için bu her zaman true'ydu ama BİR ANLIĞINA
    // görünüyordu).
    { section: "yetki-ayarlari", gizle: () => rol !== "owner" && !(rol === "admin" && YETKI_AYARLARI_ERISIMI) },
  ];

  for (const { section, gizle } of kurallar) {
    if (!gizle()) continue;
    document.querySelector(`#gy-nav a[data-section="${section}"]`)?.remove();
    document.getElementById(section)?.remove();
  }
}

async function init() {
  const { profile } = await requireAuthOrShowError({ role: ["editor", "manager"] });
  GIRIS_YAPAN_PROFIL = profile;

  // "Yetki Ayarları" (migration 0048/0053) — sayfa açılışında BİR KEZ, kendi
  // rolüm için hangi özelliklere erişimim olduğunu (owner'ın panelden
  // kısıtlamış olabileceği) çekiyoruz. BİLEREK #app GÖRÜNÜR OLMADAN ÖNCE
  // (aşağıdaki satırdan ÖNCE) çalıştırılıyor — bkz. hemen altındaki
  // rolBazliArayuzuUygula() çağrısının neden burada olduğunu açıklayan not.
  // ESKİDEN sadece role === "admin" için çalışıyordu (0048'in 3 özelliği
  // SADECE admin'i ilgilendiriyordu) — migration 0053 ile editor/manager de
  // (yazi_ekleme/duzenleme/silme) kısıtlanabilir olduğu için artık owner
  // DIŞINDA HERKES için çalışıyor (owner zaten her zaman izinli, RPC'ye hiç
  // sormaya gerek yok — bkz. migration 0048 ozellik_erisimi_var_mi kısayolu).
  if (GIRIS_YAPAN_PROFIL?.role && GIRIS_YAPAN_PROFIL.role !== "owner") {
    await Promise.all(
      OZELLIK_KATALOGU.filter((o) => !o.kaynak).map(async ({ anahtar }) => {
        try {
          const { data, error } = await supabase.rpc("ozellik_erisimi_var_mi", { p_ozellik: anahtar });
          KENDI_OZELLIK_ERISIMI[anahtar] = error ? true : data !== false;
        } catch (_err) {
          KENDI_OZELLIK_ERISIMI[anahtar] = true; // RPC/migration yoksa eski davranış
        }
      })
    );
  }

  // BUG FİX ("Yetki Ayarları" ve "CV" sekmeleri bir anlığına görünüp
  // kayboluyordu): #app'i görünür yapmadan HEMEN ÖNCE, SADECE role/izin
  // kontrolüne bağlı nav linklerini/section'ları senkron olarak
  // ekle/kaldır. Önceden bu iş wireProfilFoto/wireHakkimda/wireCv/
  // wireYetkiAyarlari fonksiyonlarının İÇİNDE, adımlar dizisi ilerlerken
  // (birçoğu await içeriyor — ağ isteği atıyor) yapılıyordu; ama #app o
  // adımlar BAŞLAMADAN ÖNCE zaten görünür kılınmıştı (aşağıdaki satır),
  // yani kullanıcı sayfa her açıldığında/yenilendiğinde bir-iki saniyeliğine
  // erişimi olmayan sekmeleri (ör. bir admin "Yetki Ayarları"nı, ya da
  // owner'ın kısıtladığı bir admin "CV"yi) GÖRÜP sonra kaybolduğunu
  // izliyordu — kafa karıştırıcı ve "sızıntı" gibi hissettiren bir
  // görünüm. Artık bu karar #app görünür olmadan TAMAMLANMIŞ oluyor; ilgili
  // wireX() fonksiyonları hâlâ AYNI kaldırma işlemini de yapıyor (idempotent
  // — element zaten yoksa .remove() çağrısı sorunsuz no-op) ama görsel
  // olarak artık hiçbir an için yanlış sekmeler DOM'da görünür durumda
  // OLMUYOR.
  if (GIRIS_YAPAN_PROFIL?.role === "admin") {
    try {
      const { data } = await supabase.rpc("yetki_ayarlari_yonetim_yetkisi_var_mi");
      YETKI_AYARLARI_ERISIMI = data === true;
    } catch (_e) { YETKI_AYARLARI_ERISIMI = false; }
  }
  rolBazliArayuzuUygula();

  document.getElementById("loading")?.setAttribute("hidden", "");
  document.getElementById("app").hidden = false;

  // Diğer panellerdeki (panel.js, admin.js) aynı düzeltme: her adım
  // birbirinden bağımsız kuruluyor, biri hata verirse geri kalanı
  // etkilenmiyor.
  const adimlar = [
    ["ayarları yükle", () => ghAyarlariniYukle()],
    ["bölüm navigasyonu", () => wireSectionNav()],
    ["içerik türü", () => wireIcerikTuruToggle()],
    ["akademik/atıf alanı", () => wireAkademikToggle()],
    ["yazar alanı", () => wireYazarAlani()],
    ["admin adına yayın isteği", () => wireAdminAdinaTalep()],
    ["editör araç çubuğu", () => wireEditorToolbar()],
    ["bağlantı doğrulama", () => wireBaglantiDogrula()],
    ["içerik formu", () => wireIcerikForm()],
    ["canlı önizleme", () => wireYayindaCanliOnizleme()],
    ["içerik listesi", () => wireIcerikListe()],
    ["klasör yönetimi", () => wireKlasorYonetimi()],
    ["profil fotoğrafı", () => wireProfilFoto()],
    ["hakkımda", () => wireHakkimda()],
    ["seo ayarları", () => wireSeoAyarlari()],
    ["bağlantılar (sosyal/akademik)", () => wireBaglantilarSosyal()],
    ["cv", () => wireCv()],
    ["yetki ayarları", () => wireYetkiAyarlari()],
  ];
  for (const [ad, fn] of adimlar) {
    try {
      await fn();
    } catch (err) {
      console.error(`github-yonetim.js: "${ad}" bölümü başlatılamadı:`, err);
    }
  }

  const tarihEl = document.getElementById("ic-date");
  if (tarihEl) tarihEl.value = new Date().toISOString().slice(0, 10);
  submitButonMetniGuncelle();
}

/* ---------------------------------------------------------------------- */
/* BÖLÜM (SECTION) BAZLI GEZİNME — admin.js ile aynı desen                */
/* ---------------------------------------------------------------------- */
function wireSectionNav() {
  const nav = document.getElementById("gy-nav");
  if (!nav) return;

  nav.querySelectorAll("a[data-section]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      const id = link.dataset.section;
      const hedef = document.getElementById(id);
      if (!hedef) return;
      hedef.scrollIntoView({ behavior: "smooth", block: "start" });
      nav.querySelectorAll("a").forEach((a) => a.classList.remove("active"));
      link.classList.add("active");
      history.replaceState(null, "", `#${id}`);
    });
  });

  if (window.location.hash) {
    const link = nav.querySelector(`a[data-section="${window.location.hash.slice(1)}"]`);
    link?.click();
  }
}

/* ---------------------------------------------------------------------- */
/* GITHUB BAĞLANTI AYARLARI                                               */
/* Owner/repo/PAT artık Worker'da (env değişkeni/secret) sabit — burada    */
/* SADECE branch (gizli olmayan, opsiyonel) kalıyor.                       */
/* ---------------------------------------------------------------------- */
function ghAyarlariniYukle() {
  document.getElementById("gh-branch").value = localStorage.getItem("gy_branch") || "";
}

function ghAyarlari() {
  return { branch: document.getElementById("gh-branch").value.trim() };
}

function wireBaglantiDogrula() {
  document.getElementById("gh-baglan-btn").addEventListener("click", () => ghBaglantisiniTestEt(true));
  // Sayfa açılır açılmaz sessizce bir kez dene — kullanıcı artık hiçbir şey
  // yapıştırmak zorunda değil (bkz. dosya başındaki GÜVENLİK MİMARİSİ notu),
  // Supabase oturumu zaten var. Başarısız olursa (Worker henüz deploy
  // edilmemiş, ağ sorunu vb.) sessizce geçilir — kullanıcı "Bağlantıyı
  // Doğrula" butonuyla hatayı görüp elle tekrar deneyebilir.
  ghBaglantisiniTestEt(false);
}

async function ghBaglantisiniTestEt(hataGoster) {
  const msgEl = document.getElementById("gh-baglanti-message");
  const branch = document.getElementById("gh-branch").value.trim();
  localStorage.setItem("gy_branch", branch);

  const btn = document.getElementById("gh-baglan-btn");
  btn.disabled = true;
  btn.textContent = "Kontrol ediliyor...";
  try {
    // ÖNCE sessionStorage önbelleğine bak (bkz. panelVerisiniYukleVeyaOnbellektenAl)
    // — varsa Worker'a/GitHub'a HİÇ istek atılmaz. Yoksa TEK istekle çekilir:
    // repo bilgisi + _posts//_projects klasörleri/dosyaları (hafif liste) +
    // config + profil fotoğrafı hepsi burada gelir (bkz. panelVerisiniYukle
    // ve worker.js'teki panelBaslangicVerisiGetir). Aşağıdaki dört
    // "...Yukle/Guncelle" çağrısı artık PANEL_VERI önbelleğinden okuyor,
    // GitHub'a AYRICA istek atmıyor.
    const { veri, onbellektenGeldi } = await panelVerisiniYukleVeyaOnbellektenAl();
    if (!veri.repo) throw new Error("Repo bilgisi alınamadı.");
    const yazmaYetkisi = veri.repo.permissions?.push;
    GH_BAGLI = true;
    showMessage(
      msgEl,
      `Bağlantı doğrulandı — "${veri.repo.full_name}" (varsayılan branch: ${veri.repo.default_branch}) — ` +
        (onbellektenGeldi ? "listeler önbellekten yüklendi (Worker'a istek atılmadı)." : "tüm listeler tek istekle yüklendi.") +
        (yazmaYetkisi ? "" : " — UYARI: Worker'ın token'ı ile yazma izni yok gibi görünüyor."),
      yazmaYetkisi ? "success" : "error"
    );
    profilFotoDurumYukle();
    cvDurumYukle();
    await icerikFormuKlasorSecimGuncelle();
    klasorListesiYukle();
    icerikListesiYukle();
  } catch (err) {
    GH_BAGLI = false;
    PANEL_VERI = null;
    if (hataGoster) {
      showMessage(msgEl, `Bağlantı doğrulanamadı: ${trHata(err)}`, "error");
    }
  } finally {
    btn.disabled = false;
    btn.textContent = "Bağlantıyı Doğrula";
  }
}

/* ---------------------------------------------------------------------- */
/* GITHUB İÇERİK PROXY'Sİ (Cloudflare Worker) YARDIMCILARI                 */
/* ---------------------------------------------------------------------- */
function encodePath(yol) {
  return yol.split("/").map(encodeURIComponent).join("/");
}

async function ghRequest(path, options = {}) {
  // Owner/repo/PAT artık burada değil, Worker'da (env değişkeni/secret) —
  // bkz. dosya başındaki GÜVENLİK MİMARİSİ notu. Kimlik kanıtı olarak
  // GitHub'a değil, Worker'a Supabase oturum token'ını gönderiyoruz; Worker
  // bunu doğrulayıp rol+yol kontrolünden geçirdikten SONRA kendi PAT'ıyla
  // GitHub'a yönlendiriyor.
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Oturum bulunamadı, tekrar giriş yapmayı dene.");

  return fetch(`${GITHUB_PROXY_WORKER_URL}${path}`, {
    ...options,
    // ÖNEMLİ — "cache: no-store" OLMADAN tarayıcı, önceki yanıtı (aynı
    // URL'ye tekrar istek atıldığında) kendi HTTP önbelleğinden
    // döndürebiliyordu. Bu panel bir "canlı" içerik yönetim aracı
    // olduğundan bu YIKICI bir sorundu: örn. bir klasör oluşturduktan hemen
    // sonra listeyi tazelemek eski (klasörün henüz olmadığı) veriyi
    // gösteriyordu; bir yazı sildikten sonra listeyi tazelemek dosyayı hâlâ
    // orada gösterip tek tek okurken "okunamadı" hatası veriyordu; bir
    // klasörün gerçekten boş olup olmadığı (silme butonunun aktif olup
    // olmayacağı) da eski veriyle hesaplanabiliyordu. "no-store" ile HER
    // istek doğrudan ağa gider, hiçbir ara katmanda önbelleklenmez.
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      ...(options.headers || {}),
    },
  });
}

/**
 * Worker'ın /panel-init uç noktasını çağırıp TÜM panel verisini (repo,
 * _posts//_projects klasörleri+dosyaları — hafif, İÇERİKSİZ liste, bkz.
 * worker.js panelBaslangicVerisiGetir başı —, config, profil fotoğrafı) TEK
 * bir istekte çeker; PANEL_VERI (RAM) önbelleğine YAZAR ve sessionStorage'a
 * da yazarak panel kapatılıp tekrar açıldığında da bu isteğin
 * TEKRARLANMAMASINI sağlar (bkz. panelVerisiniYukleVeyaOnbellektenAl). Her
 * zaman GERÇEK bir ağ isteği atar — "Yenile" ve yazma-sonrası tazeleme
 * akışları BUNU çağırır.
 */
async function panelVerisiniYukle() {
  const { branch } = ghAyarlari();
  const q = branch ? `?ref=${encodeURIComponent(branch)}` : "";
  const res = await ghRequest(`/panel-init${q}`);
  if (!res.ok) throw new Error(await ghHataMesaji(res));
  PANEL_VERI = await res.json();
  if (PANEL_VERI?.agacKesildi) {
    // bkz. worker.js panelBaslangicVerisiGetir — GitHub git/trees yanıtı
    // `truncated:true` döndürdüyse (repo ağacı GitHub'ın tek istekteki
    // sınırından büyükse) liste eksik olabilir. Bu depo ölçeğinde
    // beklenmez ama sessizce yanlış bir "tam liste" izlenimi vermemek için
    // konsola not düşülür.
    console.warn("github-yonetim.js: GitHub git/trees yanıtı kesildi (truncated) — liste eksik olabilir.");
  }
  panelVerisiniOnbellegeYaz(branch, PANEL_VERI);
  return PANEL_VERI;
}

/**
 * Panel açılışında (ghBaglantisiniTestEt → silent test) çağrılır: ÖNCE
 * sessionStorage'daki panel-init önbelleğine bakar — varsa Worker'a HİÇ
 * istek atmadan onu kullanır (panel her açılışta/DOM yeniden kurulduğunda
 * GEREKSİZ istek atılmasını önlemek için). Önbellek yoksa (ilk açılış,
 * "Yenile"den sonra ya da bir yazma işleminden sonra temizlenmişse) normal
 * ağ isteğine (panelVerisiniYukle) düşer.
 */
async function panelVerisiniYukleVeyaOnbellektenAl() {
  const { branch } = ghAyarlari();
  const onbellek = panelVerisiniOnbellekOku(branch);
  if (onbellek) {
    PANEL_VERI = onbellek;
    return { veri: onbellek, onbellektenGeldi: true };
  }
  const veri = await panelVerisiniYukle();
  return { veri, onbellektenGeldi: false };
}

/**
 * Bir yazma işleminden (klasör oluştur/sil/yeniden adlandır, içerik
 * kaydet/sil/yayınla, profil fotoğrafı değiştir) SONRA çağrılır: PANEL_VERI
 * önbelleğini TEK bir istekle tazeler VE sessionStorage'daki panel-init
 * önbelleğini bu taze veriyle GÜNCELLER (bkz. panelVerisiniYukle) — "sadece
 * Yenile butonunda veya yazma sonrasında tazele" kuralının yazma tarafı bu.
 * Başarısız olursa (ör. geçici ağ sorunu) sessizce eski (bir önceki)
 * önbellekle devam edilir — kullanıcının az önce tamamladığı işlemin
 * "başarılı" mesajını bir liste tazeleme hatası bastırmasın diye.
 */
async function panelListeleriniTazele() {
  if (!GH_BAGLI) return;
  // BUG FİX (liste anlık güncellenmiyor / silinen içerik listede kalıyor):
  // GitHub'ın Contents API'si bir commit/silme işleminden HEMEN sonra
  // istendiğinde bazen hâlâ ESKİ (işlem öncesi) içeriği döndürüyor — bu,
  // GitHub'ın kendi tarafındaki KISA SÜRELİ "eventual consistency"
  // gecikmesi, bizim "cache: no-store" / cf.cacheTtl:0 önlemlerimizle
  // ÇÖZÜLEMEZ (onlar sadece tarayıcı/Cloudflare önbelleğini devre dışı
  // bırakıyor, GitHub'ın kendi arka ucunu değil). Sonuç: örn. icerikSil()
  // önce öğeyi yerel TUM_ICERIKLER'den iyimser (optimistic) olarak
  // kaldırıyor, AMA hemen ardından çağrılan icerikListesiYukle() taze
  // sanılan (aslında hâlâ eski) PANEL_VERI'den TUM_ICERIKLER'i BAŞTAN
  // kurunca silinen öğe listede "geri geliyor" gibi görünüyordu. Aynı
  // şekilde yeni kaydedilen/yayınlanan bir içerik de bir sonraki
  // yenilemede henüz görünmeyebiliyordu. Burada GitHub'a yayılma zamanı
  // tanımak için okumadan önce kısa bir bekleme ekliyoruz.
  await new Promise((resolve) => setTimeout(resolve, 900));
  // Geçici ağ kesintisi (Safari'de "Load failed": mobilde bağlantı değişimi, sekme
  // arka plana alınması, Worker'ın soğuk açılışı) tek bir yeniden denemeyle çoğunlukla
  // geçer; bu yüzden hemen pes etmeden bir kez daha deniyoruz. Hâlâ başarısızsa eskisi
  // gibi sessizce eski önbellekle devam edilir (kullanıcının işlemi zaten başarılı).
  let sonHata = null;
  for (let deneme = 0; deneme < 2; deneme++) {
    try {
      await panelVerisiniYukle();
      return;
    } catch (err) {
      sonHata = err;
      if (deneme === 0) await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  console.warn("Panel verisi tazelenemedi (bir sonraki yenilemede tekrar denenecek):", sonHata);
}

async function ghHataMesaji(res) {
  try {
    const j = await res.json();
    return `${res.status} ${trHata(j)}`;
  } catch {
    return `${res.status} ${res.statusText}`;
  }
}

/** Dosya VEYA klasör içeriği okur. 404 ise null döner (var olmadığı anlamına gelir). */
async function ghGetContents(path) {
  const { branch } = ghAyarlari();
  const q = branch ? `?ref=${encodeURIComponent(branch)}` : "";
  const res = await ghRequest(`/contents/${encodePath(path)}${q}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(await ghHataMesaji(res));
  return res.json();
}

async function ghPutFile(path, icerikBase64, mesaj, sha = null) {
  const { branch } = ghAyarlari();
  const govde = { message: mesaj, content: icerikBase64 };
  if (sha) govde.sha = sha;
  if (branch) govde.branch = branch;
  const res = await ghRequest(`/contents/${encodePath(path)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(govde),
  });
  if (!res.ok) throw new Error(await ghHataMesaji(res));
  return res.json();
}

async function ghDeleteFile(path, sha, mesaj) {
  const { branch } = ghAyarlari();
  const govde = { message: mesaj, sha };
  if (branch) govde.branch = branch;
  const res = await ghRequest(`/contents/${encodePath(path)}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(govde),
  });
  if (!res.ok) throw new Error(await ghHataMesaji(res));
  return res.json();
}

/* Base64 <-> UTF-8 metin dönüşümü (GitHub API içeriği hep base64 bekler/döner). */
function b64Encode(str) {
  return btoa(
    encodeURIComponent(str).replace(/%([0-9A-F]{2})/g, (_, p1) => String.fromCharCode(parseInt(p1, 16)))
  );
}
function b64Decode(str) {
  return decodeURIComponent(
    atob(str)
      .split("")
      .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
      .join("")
  );
}

/* ---------------------------------------------------------------------- */
/* İÇERİK TÜRÜ SEÇİMİ (Blog / Proje) — FORM ALANLARININ DİNAMİK DEĞİŞİMİ   */
/* ---------------------------------------------------------------------- */
function icerikTuru() {
  return document.querySelector('input[name="icerik-turu"]:checked')?.value || "blog";
}

function wireIcerikTuruToggle() {
  document.querySelectorAll('input[name="icerik-turu"]').forEach((r) => {
    r.addEventListener("change", guncelleIcerikTuru);
  });
  guncelleIcerikTuru();
}

function duzenlemeModuMu() {
  return !!(DUZENLENEN_YOL || DUZENLENEN_TASLAK_ID);
}

/* ---------------------------------------------------------------------- */
/* AKADEMİK YAZI / ATIF KUTUSU (page.akademik + last_modified_at)         */
/* ---------------------------------------------------------------------- */
// "Akademik Yazı / Atıf Kutusu Göster" kutusu KAPALIYKEN "Atıf Kutusu —
// Güncelleme Tarihi" (last_modified_at) alanı tamamen GİZLENİR — bu alanın
// tek anlamı zaten atıf kutusuyla ilişkili olduğu için, kutu kapalıyken
// göstermek kafa karıştırır. Inline onclick/style KULLANILMAZ, sadece
// addEventListener (bkz. sıkı CSP notu, _plugins/csp_hash_enjekte.rb).
function wireAkademikToggle() {
  const akademikKutu = document.getElementById("ic-akademik");
  const lastModifiedWrap = document.getElementById("ic-last-modified-at-wrap");
  if (!akademikKutu || !lastModifiedWrap) return;

  function uygula() {
    lastModifiedWrap.hidden = !akademikKutu.checked;
    if (!akademikKutu.checked) {
      const lastModifiedEl = document.getElementById("ic-last-modified-at");
      if (lastModifiedEl) lastModifiedEl.value = "";
    }
  }

  akademikKutu.addEventListener("change", uygula);
  uygula();
}

async function guncelleIcerikTuru() {
  const proje = icerikTuru() === "proje";
  document.getElementById("ic-proje-alanlar").hidden = !proje;
  document.getElementById("ic-yil-oneki-wrap").hidden = !proje;
  await guncelleKlasorEtiketleri(proje);
  document.getElementById("ic-form-baslik").textContent = duzenlemeModuMu()
    ? proje
      ? "Akademik Projeyi Düzenle"
      : "Blog Yazısını Düzenle"
    : proje
    ? "Yeni Akademik Proje Ekle"
    : "Yeni Blog Yazısı Ekle";

  // YETKİ AYARLARI (migration 0053) — "yazi_ekleme" kapalıysa VE düzenleme
  // modunda DEĞİLSEK (yani gerçekten yeni bir şey ekleniyorsa), kaydet
  // butonlarını (a/b/c seçenekleri) önceden devre dışı bırakıp sebebini
  // gösteriyoruz — böylece kullanıcı formu doldurup en sonda (icerikKaydet
  // içindeki asıl kontrole çarpıp) hayal kırıklığına uğramak yerine daha
  // en baştan durumu görüyor. Düzenleme modundaysa (mevcut bir kaydı
  // açtıysa) bu kısıt HİÇ uygulanmaz — "Düzenle" butonu zaten
  // "yazi_duzenleme" ile ayrıca kontrol ediliyor (bkz. icerikKartiCiz).
  const yeniEklemeEngelli = !duzenlemeModuMu() && !ozellikErisimVarMiClient("yazi_ekleme");
  const yeniEklemeUyariEl = document.getElementById("ic-yazi-ekleme-engelli-uyari");
  if (yeniEklemeUyariEl) yeniEklemeUyariEl.hidden = !yeniEklemeEngelli;
  ["ic-submit-btn", "ic-submit-b-btn"].forEach((id) => {
    const btn = document.getElementById(id);
    if (btn) btn.disabled = yeniEklemeEngelli;
  });
}

/**
 * "GitHub yerine Supabase'te depola" anahtarı AÇIK mı? Bu anahtar SADECE
 * "Yayında" açıkken anlamlıdır (Yayında kapalıyken içerik zaten gizli
 * Supabase taslağı olarak gider, bkz. "gizli-hedef" seçimi) — bu yüzden
 * anahtarın kendisi işaretli kalsa bile "Yayında" kapalıysa false döner.
 * true ise ana gönder butonu eski "Seçenek C" akışını (icerikKaydet("c") →
 * icerikSadeceSupabaseeYayinla) çalıştırır: içerik GitHub'a HİÇ commit
 * edilmez, yayin_durumu='sadece_supabase' olarak sadece Supabase'te durur
 * ama blog/proje listesinde görünür ve indekslenebilir (bkz. migration
 * 0015, icerik/supabase-yazi.md, supabase-yazi.js).
 */
function sadeceSupabaseAcikMi() {
  return !!document.getElementById("ic-yayinda")?.checked && !!document.getElementById("ic-sadece-supabase")?.checked;
}

/**
 * Kaydet butonunun metnini o an düzenlenen/kaydedilecek içeriğin durumuna
 * göre günceller: mevcut bir kaydı düzenliyorsak her zaman "Güncelle" (hem
 * GitHub'daki bir dosya hem Supabase'teki bir taslak için — hangisine
 * kaydedileceği "Yayında" ve "GitHub yerine Supabase'te depola"
 * anahtarlarına göre otomatik belirlenir), yeni içerik ekleniyorsa
 * anahtarlara göre "GitHub'a Yayınla", "Sadece Supabase'te Yayınla" ya da
 * "Taslağı Kaydet (Gizli)".
 */
function submitButonMetniGuncelle() {
  const btn = document.getElementById("ic-submit-btn");
  const btnB = document.getElementById("ic-submit-b-btn");
  const yardimEl = document.getElementById("ic-yayin-secenek-yardim");
  const sadeceSupabaseWrap = document.getElementById("ic-sadece-supabase-wrap");
  if (!btn) return;
  const yayinda = document.getElementById("ic-yayinda")?.checked;
  const sadeceSupabase = sadeceSupabaseAcikMi();

  // "GitHub yerine Supabase'te depola" anahtarı SADECE "Yayında" açıkken
  // gösterilir — kapalıyken zaten mevcut "Nerede saklansın?" (Supabase/
  // GitHub) seçimi gizli taslak için bu ayrımı yapıyor.
  if (sadeceSupabaseWrap) sadeceSupabaseWrap.hidden = !yayinda;

  // "Seçenek B" (Supabase'e kaydet + GitHub ile yayınla) SADECE "Yayında"
  // açık VE "GitHub yerine Supabase'te depola" KAPALIYKEN anlamlıdır —
  // anahtar açıkken içerik GitHub'a hiç gitmeyeceği için gizlenir.
  if (btnB) btnB.hidden = !yayinda || sadeceSupabase;
  if (yardimEl) yardimEl.hidden = !yayinda || sadeceSupabase;

  if (duzenlemeModuMu()) {
    if (sadeceSupabase) {
      btn.textContent = "🗄️ Güncelle (Sadece Supabase)";
    } else {
      btn.textContent = yayinda ? "🅰️ Güncelle ve Doğrudan Yayınla" : "Güncelle";
    }
    if (btnB) btnB.textContent = "🅱️ Güncelle (Supabase Yedekli)";
    return;
  }
  if (sadeceSupabase) {
    btn.textContent = "🗄️ Sadece Supabase'te Yayınla (GitHub'a Commit Atma)";
  } else if (yayinda) {
    btn.textContent = "🅰️ Doğrudan GitHub'a Aktar ve Yayınla";
    if (btnB) btnB.textContent = "🅱️ Supabase'e Kaydet ve GitHub ile Yayınla";
  } else if (gizliHedefDegeriniAl() === "github") {
    btn.textContent = "GitHub'a Gizli Commit Et";
  } else {
    btn.textContent = "Taslağı Kaydet (Gizli)";
  }
}

/* ---------------------------------------------------------------------- */
/* YAZAR ALANI — SADECE owner (Site Sahibi) serbest arama ile başka biri   */
/* adına yazabilir; admin/manager/editor SADECE kendi adına yazabilir      */
/* (salt okunur alan). BUG FİX (bkz. "site sahibi adına onaysız yayın"     */
/* raporu): eskiden admin de owner ile AYNI şekilde herkesi (owner dahil)  */
/* onaysız "yazar" seçebiliyordu — bkz. wireYazarAlani içindeki not.       */
/* Bir admin başka bir admin/owner adına yazmak isterse artık (manager/    */
/* editor'da olduğu gibi) "Admin/Site Sahibi adına yayınla (onay gerekir)" */
/* kutusunu kullanmalı (bkz. wireAdminAdinaTalep).                         */
/* ---------------------------------------------------------------------- */
const YAZAR_ROL_ETIKETI = { admin: "Yönetici", owner: "Site Sahibi", editor: "Yazar", manager: "İçerik Sorumlusu" };

// admin/owner için yazar adayları (bir kez çekilir, her tuş vuruşunda
// client-side filtrelenir — bkz. mesajlar.js/chat.js'teki AYNI desen).
let YAZAR_ADAYLARI = null;
// wireYazarAlani() form iptal edilince (bkz. duzenlemeyiIptalEt) TEKRAR
// çağrılıyor — input/click olay dinleyicilerini SADECE ilk çağrıda bağlıyoruz,
// yoksa her iptalde bir kopya daha eklenip aynı arama sonucu birden fazla kez
// çizilir / kapatma tıklaması birden fazla kez tetiklenirdi.
let YAZAR_OLAYLARI_BAGLANDI = false;

/** Formdaki gizli id alanına + görünen arama kutusuna, seçilen kişiyi yazar. */
function yazarSecimiUygula(id, ad) {
  const idAlani = document.getElementById("ic-yazar-secili-id");
  const arama = document.getElementById("ic-yazar-arama");
  if (idAlani) idAlani.value = id || "";
  if (arama) arama.value = ad || "";
}

function yazarSonuclariniCiz(sonucEl, adaylar, q) {
  const eslesenler = adaylar.filter((u) => kullaniciAramayaUyuyorMu(u, q)).slice(0, 8);
  if (eslesenler.length === 0) {
    sonucEl.innerHTML = `<p class="chat-bos chat-bos--arama">Eşleşen kullanıcı yok.</p>`;
    sonucEl.hidden = false;
    return;
  }
  sonucEl.innerHTML = eslesenler
    .map((u) => {
      const ad = u.full_name || u.email;
      return `
      <button type="button" class="msg-uye-sonuc-item" data-id="${u.id}" data-ad="${escapeHtml(ad)}">
        <span class="msg-uye-sonuc-isim">${escapeHtml(u.full_name || "—")} (${YAZAR_ROL_ETIKETI[u.role] || u.role})</span>
        <span class="muted">${escapeHtml(u.email)}</span>
      </button>`;
    })
    .join("");
  sonucEl.hidden = false;
  sonucEl.querySelectorAll(".msg-uye-sonuc-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      yazarSecimiUygula(btn.dataset.id, btn.dataset.ad);
      sonucEl.hidden = true;
      sonucEl.innerHTML = "";
    });
  });
}

async function wireYazarAlani() {
  const kutuWrap = document.getElementById("ic-yazar-arama-kutusu");
  const arama = document.getElementById("ic-yazar-arama");
  const sonucEl = document.getElementById("ic-yazar-arama-sonuc");
  const girdi = document.getElementById("ic-yazar-adi");
  if (!kutuWrap || !arama || !sonucEl || !girdi || !GIRIS_YAPAN_PROFIL) return;

  const kendiAdi = GIRIS_YAPAN_PROFIL.full_name || GIRIS_YAPAN_PROFIL.email || "";

  // BUG FİX (bkz. "site sahibi adına onaysız yayın" raporu): bu arama
  // kutusu SEÇİLEN kişiyi doğrudan `yazar_id` olarak forma yazıyor ve
  // normal "Yayınla" (Seçenek A/B) butonları hiçbir onay süreci olmadan
  // GitHub'a commit atıyor. Eskiden 'admin' de 'owner' ile AYNI şekilde bu
  // kutuyu kullanıp Site Sahibi DAHİL herkesi onaysız "yazar" seçebiliyordu
  // — bu ciddi bir yetki atlatma açığıydı (bkz. Worker'daki § 4.2 ve
  // icerikKaydet'teki yeni kontrol, GERÇEK sunucu taraflı sınır zaten
  // orada). Artık SADECE owner (Site Sahibi) bu serbest aramayı kullanabilir
  // — admin de tıpkı editor gibi SADECE kendi adına yazabilir; başka bir
  // admin/owner adına yazmak isterse (manager/editor'daki ile AYNI) "Admin/
  // Site Sahibi adına yayınla (onay gerekir)" akışını kullanmalıdır (bkz.
  // wireAdminAdinaTalep — artık admin'e de açık, aşağıda).
  if (GIRIS_YAPAN_PROFIL.role !== "owner") {
    // editor/manager/admin: kendi adı dışında bir şey seçemez, alan salt okunur.
    kutuWrap.hidden = true;
    girdi.hidden = false;
    girdi.value = kendiAdi;
    girdi.readOnly = true;
    return;
  }

  // Sadece owner: içerik yönetebilen herkes (admin + owner + editor + manager)
  // arasından isim/e-posta ile arayıp yazar seçebilir — önceden bir <select>
  // listesiydi, yönetici/site sahibi/editör sayısı arttıkça sayfayı
  // şişirmemek için arama kutusuna çevrildi (bkz. panel/github-yonetim.md).
  girdi.hidden = true;
  kutuWrap.hidden = false;

  // Varsayılan: giriş yapan admin'in kendisi.
  yazarSecimiUygula(GIRIS_YAPAN_PROFIL.id, kendiAdi);

  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, full_name, email, role")
      .in("role", ["admin", "owner", "editor", "manager"])
      .order("full_name", { ascending: true });
    if (error) throw error;
    YAZAR_ADAYLARI = data || [];
  } catch (err) {
    console.error("Yazar listesi yüklenemedi:", err);
    YAZAR_ADAYLARI = GIRIS_YAPAN_PROFIL.id ? [{ id: GIRIS_YAPAN_PROFIL.id, full_name: kendiAdi, email: GIRIS_YAPAN_PROFIL.email, role: GIRIS_YAPAN_PROFIL.role }] : [];
  }

  if (!YAZAR_OLAYLARI_BAGLANDI) {
    YAZAR_OLAYLARI_BAGLANDI = true;
    arama.addEventListener("input", () => {
      const q = kucukHarfeCevirTr(arama.value.trim());
      // Arama kutusu elle temizlenirse seçili yazar da temizlenir — böylece
      // kaydedince, ekranda görünmeyen ESKİ bir seçim sessizce gönderilmez.
      const idAlani = document.getElementById("ic-yazar-secili-id");
      if (idAlani) idAlani.value = "";
      if (!q) {
        sonucEl.hidden = true;
        sonucEl.innerHTML = "";
        return;
      }
      yazarSonuclariniCiz(sonucEl, YAZAR_ADAYLARI || [], q);
    });
    document.addEventListener("click", (e) => {
      if (!sonucEl.hidden && !sonucEl.contains(e.target) && e.target !== arama) {
        sonucEl.hidden = true;
      }
    });
  }
}

/**
 * "Admin/Site Sahibi adına yayınla (onay gerekir)" özelliği — role='manager'
 * (panelde "İçerik Sorumlusu") VE role='editor' için aynı şekilde açık.
 * admin/owner bu kutuyu hiç görmez: zaten kendi adına doğrudan yazma
 * yetkileri var, onaya ihtiyaçları yok. Kutu işaretlenince:
 *   - Yazar, GİRİŞ YAPAN KİŞİ DEĞİL, seçilen admin/owner olarak kaydedilir
 *     (bkz. yazarBilgisiniAl) ve satıra hedefin rolüne göre
 *     admin_adina_talep=true YA DA sahip_adina_talep=true eklenir (bkz.
 *     icerikKaydet → icerikSupabaseeYaz/icerikSadeceSupabaseeYayinla/
 *     icerikSupabaseVeGithubaYaz).
 *   - "Yayında" anahtarı kapatılıp kilitlenir ve "GitHub'a gizli commit et
 *     (eski yöntem)" seçeneği devre dışı bırakılır — içerik SADECE gizli
 *     bir Supabase taslağı olarak kaydedilebilir; onaylanmadan GERÇEKTEN
 *     yayına alınamaz (veritabanı tetikleyicisi de bunu ayrıca zorunlu
 *     kılar, bkz. migration 0016 §6 ve migration 0023 § A.4 — bu, o
 *     kuralın istemci tarafındaki bir kolaylık yansımasıdır, güvenlik
 *     sınırı DEĞİLDİR).
 *   - Site Sahibi (owner) hedef seçilirse onay süreci FARKLIDIR: ya owner
 *     tek başına onaylar (sahip_taslak_onayla) ya da adminlerin MUTLAK
 *     ÇOĞUNLUĞU onay oyu verir (admin_sahip_talebi_oy_kullan) — bkz.
 *     migration 0023 § A.
 */
async function wireAdminAdinaTalep() {
  const sarmalayici = document.getElementById("ic-admin-adina-wrap");
  if (!sarmalayici || !GIRIS_YAPAN_PROFIL) return;

  // BUG FİX (bkz. "site sahibi adına onaysız yayın" raporu): bu kutu
  // eskiden SADECE manager/editor'e gösteriliyordu — "admin, owner (Site
  // Sahibi) adına yazmak isterse onay akışına hiç girmeden doğrudan
  // GitHub'a yazabiliyordu" açığının bir parçası buydu (bkz. wireYazarAlani
  // ve icerikKaydet'teki ilgili düzeltmeler). Artık 'admin' de bu kutuyu
  // görebilir — ama admin_listesi_getir() RPC'si (aşağıda) hem admin hem
  // owner'ı döndürdüğü için admin'in hedef listesinde KENDİSİ de görünür;
  // bu zararsızdır (kendi adına "onay" istemek anlamsız olur ama veritabanı
  // tetikleyicisi zaten caller_is_admin=true olduğunda admin'in kendi
  // talebini otomatik onaylı sayar, bkz. migration 0016 § 6) — asıl önemli
  // olan admin'in artık owner ya da BAŞKA bir admin'i seçtiğinde bu akışa
  // girmeye ZORLANMASI (bkz. wireYazarAlani'nin admin'i salt-okunur yapması).
  // owner bu kutuyu hiç görmez: zaten kendi adına doğrudan yazma yetkisi
  // var, onaya ihtiyacı yok.
  if (GIRIS_YAPAN_PROFIL.role !== "manager" && GIRIS_YAPAN_PROFIL.role !== "editor" && GIRIS_YAPAN_PROFIL.role !== "admin") {
    sarmalayici.hidden = true;
    return;
  }

  const kutu = document.getElementById("ic-admin-adina-kutu");
  const hedefSecim = document.getElementById("ic-admin-adina-hedef");
  const yayindaAnahtari = document.getElementById("ic-yayinda");
  const gizliHedefGithubRadio = document.querySelector('input[name="gizli-hedef"][value="github"]');
  if (!kutu || !hedefSecim) return;

  sarmalayici.hidden = false;

  try {
    // ÖNEMLİ: doğrudan `.from("profiles")...eq("role","admin")` KULLANMA —
    // profiles tablosunun RLS'i (migration 0016 § 3) role='editor' için
    // sadece KENDİ satırını görmesine izin verir, is_manager_or_admin()
    // 'editor'ü kapsamaz. Bu yüzden editor için o sorgu HER ZAMAN boş
    // dönerdi (RLS sessizce filtreler, hata fırlatmaz) — dropdown boş
    // kalır, "Admin adına yayınla" işaretlenince ADMIN_ADINA_HEDEF.ad ""
    // olur ve kayıt "Yazar bilgisi belirlenemedi" hatasıyla reddedilirdi.
    // admin_listesi_getir() (migration 0020, 0023'te owner'ı da kapsayacak
    // şekilde genişletildi) editor/manager/admin/owner'ın hepsine açık dar
    // kapsamlı bir RPC — RLS'i by-pass edip admin VE owner profillerinin
    // id/full_name/email/role'ünü döner.
    const { data, error } = await supabase.rpc("admin_listesi_getir");
    if (error) throw error;
    // BUG FİX: admin_listesi_getir() çağıranın KENDİSİNİ de döndürebilir
    // (rolü admin/owner ise) — bir kişinin kendi adına "onay bekleyen talep"
    // açması anlamsız (zaten kendi içeriğini doğrudan yazabilir), bu yüzden
    // hedef listesinden çağıranın kendi id'sini çıkarıyoruz. Bu SADECE
    // arayüz kolaylığıdır; veritabanı tetikleyicisi (migration 0016 § 6)
    // caller_is_admin/caller_is_owner true olduğunda talebi zaten otomatik
    // onaylı sayar, güvenlik sınırı bu filtrelemeye bağlı DEĞİLDİR.
    const hedefler = (data || []).filter((p) => p.id !== GIRIS_YAPAN_PROFIL.id);
    const ROL_ETIKETI_KISA = { admin: "Yönetici", owner: "Site Sahibi" };
    const secenekler = hedefler
      .map(
        (p) =>
          `<option value="${escapeHtml(p.id)}" data-ad="${escapeHtml(p.full_name || p.email)}" data-rol="${escapeHtml(p.role)}">${escapeHtml(p.full_name || p.email)} (${ROL_ETIKETI_KISA[p.role] || p.role})</option>`
      )
      .join("");
    // 2+ hedef varken bir PLACEHOLDER ekliyoruz — böylece kutuyu
    // işaretleyen kişi, dropdown'ın alfabetik ilk hedefi SESSİZCE
    // seçmesine güvenmek yerine hedefi BİLİNÇLİ olarak seçmek zorunda
    // kalır (bkz. icerikKaydet'teki "hedef seçilmedi" kontrolü — bu
    // placeholder'ın value'su boş olduğundan o kontrol devreye girer).
    hedefSecim.innerHTML = hedefler.length > 1 ? `<option value="">— Yönetici/Site Sahibi seç —</option>${secenekler}` : secenekler;
    // Tek hedef varsa seçim kutusunu gizle, checkbox etiketinde "X adına"
    // metnini otomatik göster (birden çok hedefte etiket sabit kalır,
    // seçim dropdown'dan yapılır).
    hedefSecim.hidden = hedefler.length <= 1;
    const etiket = document.getElementById("ic-admin-adina-etiket");
    if (etiket) {
      etiket.textContent =
        hedefler.length === 1
          ? `${hedefler[0].full_name || hedefler[0].email} adına yayınla (onay gerekir)`
          : "Yönetici/Site Sahibi adına yayınla (onay gerekir)";
    }
    // Hiç hedef bulunamadıysa (RPC hatasız ama boş döndüyse) kutuyu
    // işaretlenebilir bırakmanın anlamı yok — işaretlense bile ADMIN_ADINA_HEDEF.ad
    // hep boş kalıp "Yazar bilgisi belirlenemedi" hatasına düşerdi. Kutuyu
    // devre dışı bırakıp NEDENİNİ görünür bir ipucuyla açıklıyoruz.
    kutu.disabled = hedefler.length === 0;
    kutu.title = hedefler.length === 0 ? "Şu an sistemde admin/owner rolüne sahip bir kullanıcı bulunamadı." : "";
  } catch (err) {
    console.error("Admin/Site Sahibi listesi yüklenemedi (adına yayınla):", err);
    hedefSecim.innerHTML = "";
    kutu.disabled = true;
    kutu.title = "Liste yüklenemedi, sayfayı yenileyip tekrar dene.";
  }

  const uygula = () => {
    const aktif = kutu.checked;
    hedefSecim.style.display = aktif && !hedefSecim.hidden ? "" : "none";
    ADMIN_ADINA_HEDEF = aktif
      ? {
          id: hedefSecim.value || null,
          ad: hedefSecim.selectedOptions?.[0]?.dataset.ad || "",
          // 'admin' ya da 'owner' — icerikKaydet'te hangi talep alanının
          // (admin_adina_talep / sahip_adina_talep) yazılacağını belirler.
          rol: hedefSecim.selectedOptions?.[0]?.dataset.rol || "admin",
        }
      : null;

    // "Yayında" anahtarını kapat + kilitle: admin onaylamadan bu içerik
    // gerçekten yayına alınamaz, o yüzden formda hiç seçenek olarak
    // sunulmuyor.
    if (yayindaAnahtari) {
      if (aktif) yayindaAnahtari.checked = false;
      yayindaAnahtari.disabled = aktif;
      yayindaAnahtari.dispatchEvent(new Event("change"));
    }
    // "GitHub'a gizli commit et (eski yöntem)" seçeneği bu panelin DIŞINDA,
    // Supabase'i hiç görmeden doğrudan GitHub'a commit atar — admin onay
    // sürecini tamamen atlar, o yüzden "admin adına" talebi aktifken
    // devre dışı bırakılıp "Supabase'te taslak" seçeneğine zorlanıyor.
    if (gizliHedefGithubRadio) {
      gizliHedefGithubRadio.disabled = aktif;
      if (aktif && gizliHedefGithubRadio.checked) {
        const supabaseRadio = document.querySelector('input[name="gizli-hedef"][value="supabase"]');
        if (supabaseRadio) supabaseRadio.checked = true;
      }
    }
  };

  kutu.addEventListener("change", uygula);
  hedefSecim.addEventListener("change", uygula);
  uygula();
}

/** Formda o an seçili/girilmiş yazar bilgisini { id, ad } olarak döner. */
function yazarBilgisiniAl() {
  if (ADMIN_ADINA_HEDEF) return ADMIN_ADINA_HEDEF;
  const kutuWrap = document.getElementById("ic-yazar-arama-kutusu");
  const idAlani = document.getElementById("ic-yazar-secili-id");
  const arama = document.getElementById("ic-yazar-arama");
  const girdi = document.getElementById("ic-yazar-adi");
  if (kutuWrap && !kutuWrap.hidden) {
    return { id: idAlani?.value || null, ad: arama?.value || "" };
  }
  return { id: GIRIS_YAPAN_PROFIL?.id || null, ad: girdi?.value || "" };
}

/**
 * Bir içeriği (git dosyası ya da Supabase taslağı) tekil olarak tanımlayan
 * bir anahtar üretir (çakışma kontrolünde ve "bu, şu an düzenlenen kayıt
 * mı?" karşılaştırmalarında kullanılır).
 */
function itemAnahtari(item) {
  return item.kaynak === "supabase" ? `db:${item.taslakId}` : `git:${item.path}`;
}

function suAnDuzenlenenAnahtar() {
  if (DUZENLENEN_TASLAK_ID) return `db:${DUZENLENEN_TASLAK_ID}`;
  if (DUZENLENEN_YOL) return `git:${DUZENLENEN_YOL}`;
  return null;
}

/**
 * "Klasör" alanı hem blog hem proje formunda görünür (her iki koleksiyon
 * da alt klasörlenebilir — bkz. dosyaYoluHesapla), ama etiket/açıklama
 * metni ve dropdown'daki koleksiyon kökü (_posts/ ya da _projects/) türe
 * göre değişir. İçerik türü değiştiğinde dropdown'ı da o türün gerçek
 * klasörleriyle yeniden doldururuz (icerikFormuKlasorSecimGuncelle zaten
 * icerikTuru()'nu kendi okuyor). ASYNC: çağıran taraf (guncelleIcerikTuru
 * ve icerikDuzenlemeyeYukle) bu bitmeden devam ETMEMELİ, aksi halde
 * ardından yapılan "düzenlenen dosyanın klasörünü seçili göster" işlemi
 * bu fonksiyonun geç gelen dropdown sıfırlamasıyla ezilebilir.
 */
async function guncelleKlasorEtiketleri(proje) {
  const kokKlasor = proje ? "_projects" : "_posts";
  const ornekAltKlasor = proje ? "konferanslar" : "seyahat";
  const etiket = document.querySelector('label[for="ic-klasor-secim"]');
  if (etiket) {
    etiket.innerHTML = `Klasör (${proje ? "projenin" : "blog yazısının"} <code>${kokKlasor}/</code> altında hangi alt klasöre kaydedileceği)`;
  }
  const otomatikOption = document.querySelector('#ic-klasor-secim option[value="__auto__"]');
  if (otomatikOption) {
    otomatikOption.textContent = `Otomatik — tarihe göre yıl klasörü (örn. ${kokKlasor}/2026/)`;
  }
  const yardim = document.getElementById("ic-klasor-yardim");
  if (yardim) {
    yardim.innerHTML = `
      "Otomatik" seçiliyken dosya, yukarıdaki tarihin yılına göre
      (<code>${kokKlasor}/&lt;yıl&gt;/</code>) kaydedilir — hiçbir şey
      yapmana gerek yok. Farklı bir klasör seçersen (örn. konuya göre
      <code>${kokKlasor}/${ornekAltKlasor}/</code> ya da farklı bir yıl)
      dosya SEÇTİĞİN klasöre gider; hangi klasörde durduğu içeriğin
      linkini (permalink'ini) ETKİLEMEZ. Yeni klasörleri "📁 Klasörler"
      sekmesinden de yönetebilirsin (oluşturma, yeniden adlandırma,
      silme).
    `;
  }
  await icerikFormuKlasorSecimGuncelle();
}

/* ---------------------------------------------------------------------- */
/* İÇERİK FORMUNDAKİ "KLASÖR" SEÇİCİSİ (blog: _posts/, proje: _projects/) */
/* ---------------------------------------------------------------------- */

/** Aktif içerik türüne göre kök koleksiyon klasörünü döner. */
function kokKlasorAdi(tur) {
  return tur === "proje" ? "_projects" : "_posts";
}

/** Şu an formda seçili olan klasör değerini döner: "__auto__" ya da bir klasör adı. */
function klasorSecimDegeriniAl() {
  const secim = document.getElementById("ic-klasor-secim");
  if (!secim) return "__auto__";
  if (secim.value === "__yeni__") {
    const yeniAd = document.getElementById("ic-klasor-yeni-ad").value.trim();
    return klasorAdiTemizle(yeniAd) || "__auto__";
  }
  return secim.value;
}

/** Klasör adını dosya-sistemi-güvenli hale getirir (slug'a benzer ama Türkçe karakterleri de çevirir). */
function klasorAdiTemizle(ad) {
  return slugOlustur(ad).replace(/[^a-z0-9-]/g, "");
}

/**
 * Aktif içerik türünün (blog/proje) kök koleksiyonundaki mevcut
 * klasörleri GitHub'dan çeker ve "ic-klasor-secim" dropdown'ını doldurur.
 * "Otomatik" ve "Yeni klasör oluştur…" seçenekleri her zaman sabit kalır,
 * aradaki kısım GitHub'daki gerçek klasörlerle güncellenir. Bağlantı
 * henüz doğrulanmamışsa ya da istek başarısız olursa sessizce hiçbir şey
 * yapmaz (form yine de "Otomatik" ile normal çalışmaya devam eder).
 */
async function icerikFormuKlasorSecimGuncelle() {
  const secim = document.getElementById("ic-klasor-secim");
  if (!secim || !GH_BAGLI) return;
  const kokKlasor = kokKlasorAdi(icerikTuru());
  const oncekiDeger = secim.value;
  try {
    const klasorler = await koleksiyonKlasorleriniListele(kokKlasor);
    const ozelSecenekler = Array.from(secim.querySelectorAll('option[value="__auto__"], option[value="__yeni__"]'));
    secim.innerHTML = "";
    ozelSecenekler.forEach((o) => secim.appendChild(o));
    klasorler
      .sort((a, b) => b.localeCompare(a)) // yeni yıllar/klasörler üstte
      .forEach((ad) => {
        const opt = document.createElement("option");
        opt.value = ad;
        opt.textContent = `${kokKlasor}/${ad}/`;
        secim.insertBefore(opt, secim.querySelector('option[value="__yeni__"]'));
      });
    if ([...secim.options].some((o) => o.value === oncekiDeger)) {
      secim.value = oncekiDeger;
    } else {
      secim.value = "__auto__";
    }
  } catch (err) {
    console.error("Klasör listesi güncellenemedi:", err);
  }
}

function wireKlasorSecici() {
  const secim = document.getElementById("ic-klasor-secim");
  const yeniAdInput = document.getElementById("ic-klasor-yeni-ad");
  if (!secim || !yeniAdInput) return;
  secim.addEventListener("change", () => {
    yeniAdInput.hidden = secim.value !== "__yeni__";
    if (secim.value === "__yeni__") yeniAdInput.focus();
  });
}

/**
 * Bir yazı/proje düzenlemeye açıldığında, dosyanın gerçek yolundan
 * (item.path, örn. "_posts/2026/2026-08-14-x.md" ya da
 * "_projects/2026/x.md") hangi klasörde durduğunu çıkarır ve
 * "ic-klasor-secim" dropdown'ını buna göre ayarlar:
 *   - Klasör adı tarihin yılıyla birebir aynıysa ("otomatik" davranışın
 *     üreteceği isim) -> "Otomatik" seçili bırakılır, kullanıcı hiçbir
 *     şey değiştirmezse kaydettiğinde dosya aynı yerde kalır.
 *   - Farklı bir klasördeyse (özel isim ya da farklı yıl) -> o klasör
 *     dropdown'da yoksa geçici olarak eklenir ve seçili yapılır, böylece
 *     kaydettiğinde dosya YANLIŞLIKLA başka bir klasöre taşınmaz.
 *   - Dosya kök klasörde duruyorsa (alt klasörleme öncesinden kalma,
 *     örn. eski düz "_posts/2026-...md") -> "Otomatik" seçili bırakılır;
 *     kaydettiğinde dosya normal şekilde ilgili yıl klasörüne taşınır.
 */
function icerikDuzenlemeKlasorSecimineYansit(path, tarih, tur) {
  const secim = document.getElementById("ic-klasor-secim");
  const yeniAdInput = document.getElementById("ic-klasor-yeni-ad");
  if (!secim) return;

  const kokKlasor = kokKlasorAdi(tur);
  const parcalar = path.split("/"); // [kokKlasor, "<klasor>", "dosya.md"]
  const mevcutKlasor = parcalar.length === 3 && parcalar[0] === kokKlasor ? parcalar[1] : null;
  const otomatikOlacakKlasor = (tarih || "").slice(0, 4);

  yeniAdInput.hidden = true;
  yeniAdInput.value = "";

  if (!mevcutKlasor || mevcutKlasor === otomatikOlacakKlasor) {
    secim.value = "__auto__";
    return;
  }

  const zatenListede = [...secim.options].some((o) => o.value === mevcutKlasor);
  if (!zatenListede) {
    const opt = document.createElement("option");
    opt.value = mevcutKlasor;
    opt.textContent = `${kokKlasor}/${mevcutKlasor}/`;
    secim.insertBefore(opt, secim.querySelector('option[value="__yeni__"]'));
  }
  secim.value = mevcutKlasor;
}

/* ---------------------------------------------------------------------- */
/* KLASÖR YÖNETİMİ (_posts/ ve _projects/ altındaki alt klasörler) BÖLÜMÜ */
/* ---------------------------------------------------------------------- */

/** Verilen kök koleksiyon klasörünün ("_posts" ya da "_projects") altındaki
 * alt klasörlerin adlarını döner — artık GitHub'a AYRICA istek atmadan,
 * PANEL_VERI önbelleğinden (bkz. panelVerisiniYukle) okur. */
function koleksiyonKlasorleriniListele(kokKlasor) {
  const veri = PANEL_VERI?.koleksiyonlar?.[kokKlasor];
  if (!veri) return [];
  return veri.klasorler.map((k) => k.name);
}

/** "Klasörler" sekmesinde şu an hangi koleksiyonun (blog/proje) gösterildiğini tutar. */
let KLASOR_SEKME_TUR = "blog";

function wireKlasorYonetimi() {
  const yenileBtn = document.getElementById("kl-liste-yenile-btn");
  const olusturBtn = document.getElementById("kl-olustur-btn");
  const yeniAdInput = document.getElementById("kl-yeni-ad");
  if (!yenileBtn || !olusturBtn || !yeniAdInput) return;

  // YETKİ AYARLARI (migration 0053 eki) — "klasor_yonetimi" kapalıysa
  // oluşturma alanını en baştan devre dışı bırak (klasorOlustur() içindeki
  // asıl kontrole hiç gerek kalmadan kullanıcıyı önceden bilgilendirir).
  if (!ozellikErisimVarMiClient("klasor_yonetimi")) {
    olusturBtn.disabled = true;
    yeniAdInput.disabled = true;
    yeniAdInput.placeholder = "Site Sahibi bu yetkiyi kapatmış";
    const uyari = document.getElementById("kl-yonetimi-engelli-uyari");
    if (uyari) uyari.hidden = false;
  }

  document.querySelectorAll(".gy-klasor-tur-sekme").forEach((btn) => {
    btn.addEventListener("click", () => {
      KLASOR_SEKME_TUR = btn.dataset.klasorTur;
      document.querySelectorAll(".gy-klasor-tur-sekme").forEach((b) => {
        b.classList.toggle("active", b === btn);
        b.setAttribute("aria-selected", b === btn ? "true" : "false");
      });
      document.getElementById("kl-baslik-koleksiyon").textContent = kokKlasorAdi(KLASOR_SEKME_TUR);
      klasorListesiYukle();
    });
  });

  // "Yenile" tıklanınca GERÇEKTEN tazelenir: PANEL_VERI önbelleği TEK bir
  // istekle yenilenir (bkz. panelListeleriniTazele), sonra liste o güncel
  // önbellekten çizilir — eskisi gibi klasör başına ayrı istek YOK.
  yenileBtn.addEventListener("click", async () => {
    await panelListeleriniTazele();
    klasorListesiYukle();
  });
  olusturBtn.addEventListener("click", () => klasorOlustur());
  yeniAdInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      klasorOlustur();
    }
  });

  wireKlasorSecici();
  // "Klasörler" sekmesine her tıklandığında (bağlantı doğrulanmışsa) listeyi tazele.
  document.querySelector('#gy-nav a[data-section="klasorler"]')?.addEventListener("click", async () => {
    if (!GH_BAGLI) return;
    await panelListeleriniTazele();
    klasorListesiYukle();
  });
}

/**
 * GitHub'da "gerçek" boş klasör kavramı yoktur — bir klasör sadece
 * içinde en az bir dosya varsa var olur. Bu yüzden yeni klasör oluşturma,
 * o klasörün altına görünmez, sitede hiçbir şekilde kullanılmayan küçük
 * bir .gitkeep dosyası yazarak yapılır. Jekyll nokta ile başlayan
 * dosyaları derlemeye dahil etmez, yani bu dosya sitede ASLA görünmez
 * veya listelenmez.
 */
const GITKEEP_ICERIK = "Bu dosya, GitHub'da boş klasörlerin var olabilmesi için buradadır. Silme.\n";

/**
 * .gitkeep dosyasının içeriğini, klasörü (yeniden) oluşturan kişinin
 * kimliğini de taşıyacak şekilde üretir — TEK amacı, editor rolünün
 * SADECE KENDİ oluşturduğu boş klasörleri silebilmesini sağlamaktır (bkz.
 * klasorKartiCiz / klasorSil ve Worker'daki karşılığı). Bu bilgi olmadan
 * (ör. bu değişiklikten ÖNCE oluşturulmuş eski .gitkeep dosyalarında)
 * sahip bilinmiyor sayılır ve editor için silme varsayılan olarak
 * KAPALI kalır (bkz. gitkeepSahibiId).
 */
function gitkeepIcerigiOlustur(sahipId) {
  const satirlar = [GITKEEP_ICERIK.trimEnd()];
  if (sahipId) satirlar.push(`olusturan_id: ${sahipId}`);
  return satirlar.join("\n") + "\n";
}

/** Bir .gitkeep dosyasının düz metin içeriğinden "olusturan_id" değerini okur (yoksa null). */
function gitkeepSahibiId(icerikMetni) {
  const m = (icerikMetni || "").match(/^olusturan_id:\s*(.+)$/m);
  return m ? m[1].trim() : null;
}

async function klasorOlustur() {
  const msgEl = document.getElementById("kl-message");
  const input = document.getElementById("kl-yeni-ad");
  const btn = document.getElementById("kl-olustur-btn");
  msgEl.hidden = true;

  // YETKİ AYARLARI (migration 0053 eki) — owner "klasor_yonetimi"yi
  // kapatmışsa, GitHub'a hiç istek atmadan burada durduruyoruz. Gerçek
  // sınır worker.js'te (4.0 kontrolü, "klasor_yonetimi" anahtarı) — bu
  // sadece kullanıcıyı reddedilecek bir isteği denemekten caydıran bir
  // kolaylık katmanı.
  if (!ozellikErisimVarMiClient("klasor_yonetimi")) {
    showMessage(msgEl, "Site Sahibi, rolünün klasör oluşturma yetkisini kapatmış.", "error");
    return;
  }

  const kokKlasor = kokKlasorAdi(KLASOR_SEKME_TUR);

  const ad = klasorAdiTemizle(input.value.trim());
  if (!ad) {
    showMessage(msgEl, "Geçerli bir klasör adı gir (harf, rakam, tire).", "error");
    return;
  }

  btn.disabled = true;
  btn.textContent = "Oluşturuluyor...";
  try {
    const mevcut = await ghGetContents(`${kokKlasor}/${ad}/.gitkeep`).catch(() => null);
    if (mevcut) {
      showMessage(msgEl, `"${kokKlasor}/${ad}/" klasörü zaten var.`, "error");
      return;
    }
    await ghPutFile(
      `${kokKlasor}/${ad}/.gitkeep`,
      b64Encode(gitkeepIcerigiOlustur(GIRIS_YAPAN_PROFIL?.id)),
      `Klasör oluşturuldu: ${kokKlasor}/${ad}/`
    );
    input.value = "";
    showMessage(msgEl, `"${kokKlasor}/${ad}/" klasörü oluşturuldu.`, "success");
    await panelListeleriniTazele();
    klasorListesiYukle();
    await icerikFormuKlasorSecimGuncelle();
  } catch (err) {
    showMessage(msgEl, `Hata: ${trHata(err)}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "➕ Klasör Oluştur";
  }
}

/**
 * "Klasörler" listesini çizer — artık GitHub'a AYRICA istek atmadan,
 * PANEL_VERI önbelleğinden okur (dosya sayısı ve boş klasörlerin .gitkeep
 * sahip id'si Worker'ın /panel-init uç noktasında zaten hesaplanmış
 * geliyor, bkz. panelVerisiniYukle). Güncel veri istenen her durumda
 * (yenile butonu, sekme/klasör-türü değişimi, nav tıklaması) ÖNCE
 * panelListeleriniTazele() ile önbellek tazelenip SONRA bu fonksiyon
 * çağrılır.
 */
function klasorListesiYukle() {
  const el = document.getElementById("kl-liste");
  if (!el) return;
  const kokKlasor = kokKlasorAdi(KLASOR_SEKME_TUR);
  if (!GH_BAGLI || !PANEL_VERI) {
    el.innerHTML = '<p class="muted">Önce "GitHub Bağlantısı" sekmesinden bağlantını doğrula.</p>';
    return;
  }

  const klasorler = PANEL_VERI.koleksiyonlar?.[kokKlasor]?.klasorler || [];
  if (klasorler.length === 0) {
    el.innerHTML = '<p class="muted">Henüz hiç alt klasör yok.</p>';
    return;
  }

  const detaylar = klasorler
    .map((k) => ({ ad: k.name, path: k.path, dosyaSayisi: k.dosyaSayisi, kokKlasor, sahipId: k.sahipId ?? null }))
    .sort((a, b) => b.ad.localeCompare(a.ad));

  el.innerHTML = "";
  detaylar.forEach((k) => el.appendChild(klasorKartiCiz(k)));
}

function klasorKartiCiz(k) {
  const kart = document.createElement("div");
  kart.className = "gy-klasor-kart";
  const dolu = k.dosyaSayisi > 0;
  // editor rolü SADECE kendi oluşturduğu boş klasörleri silebilir; içerik
  // sorumlusunun (manager) ya da admin'in oluşturduğu (ya da sahibi
  // bilinmeyen, bu değişiklikten ÖNCE oluşturulmuş) boş klasörleri silemez.
  // Gerçek sınır Worker'dadır (bkz. cloudflare worker/
  // github_icerik_yonetim_worker/worker.js), burası sadece butonu önceden
  // gizleyen bir kolaylık katmanı. manager/admin bu kısıttan etkilenmez.
  const editorBaskasininKlasoruMu = GIRIS_YAPAN_PROFIL?.role === "editor" && k.sahipId !== GIRIS_YAPAN_PROFIL?.id;
  // YETKİ AYARLARI (migration 0053 eki) — "klasor_yonetimi" kapalıysa,
  // sahiplik ne olursa olsun (editor kendi klasörü olsa BİLE) hem Sil hem
  // Yeniden Adlandır tamamen gizlenir — bu ikisi ile sahiplik kontrolü
  // BİRBİRİNE EKLENEREK uygulanır (en kısıtlayıcı olan kazanır).
  const klasorYonetimiKapaliMi = !ozellikErisimVarMiClient("klasor_yonetimi");
  const silDevreDisi = dolu || editorBaskasininKlasoruMu || klasorYonetimiKapaliMi;
  const silBaslik = dolu
    ? "Önce içindeki dosyaları başka bir klasöre taşı ya da sil"
    : klasorYonetimiKapaliMi
    ? "Site Sahibi, rolünün klasör silme yetkisini kapatmış"
    : editorBaskasininKlasoruMu
    ? "Bu klasörü sadece oluşturan kişi (içerik sorumlusu/admin) silebilir"
    : "";
  kart.innerHTML = `
    <div class="gy-klasor-kart-bilgi">
      <div class="gy-klasor-kart-baslik">📁 ${escapeHtml(k.kokKlasor)}/${escapeHtml(k.ad)}/</div>
      <div class="gy-klasor-kart-meta">${k.dosyaSayisi} ${k.kokKlasor === "_projects" ? "proje" : "yazı"}</div>
    </div>
    <div class="gy-klasor-kart-aksiyonlar">
      ${klasorYonetimiKapaliMi ? "" : '<button type="button" class="gy-klasor-yenidenadlandir-btn">Yeniden Adlandır</button>'}
      <button type="button" class="gy-klasor-sil-btn" ${silDevreDisi ? "disabled" : ""} title="${silBaslik}">Sil</button>
    </div>
  `;
  kart.querySelector(".gy-klasor-yenidenadlandir-btn")?.addEventListener("click", () => klasorYenidenAdlandir(k));
  const silBtn = kart.querySelector(".gy-klasor-sil-btn");
  if (!silDevreDisi) {
    silBtn.addEventListener("click", () => klasorSil(k));
  }
  return kart;
}

/**
 * Bir klasörü yeniden adlandırır: içindeki HER dosyayı (yazılar/projeler +
 * .gitkeep) yeni klasör adının altına aynı dosya adıyla yeniden yazar,
 * sonra eskilerini siler. GitHub Contents API'de "taşıma"/"rename"
 * doğrudan yoktur, bu yüzden dosya bazında kopyala+sil yapılır. İşlem
 * sırasında bir hata olursa (örn. yarı yolda ağ kopması) klasörde hem
 * eski hem yeni dosyalar kalmış olabilir — bu durumda hata mesajı
 * kullanıcıyı listeyi yenileyip elle kontrol etmeye yönlendirir.
 */
async function klasorYenidenAdlandir(k) {
  const msgEl = document.getElementById("kl-message");
  msgEl.hidden = true;

  // YETKİ AYARLARI (migration 0053 eki) — buton zaten klasorKartiCiz'de
  // klasor_yonetimi kapalıyken hiç render edilmiyor; bu ek kontrol sadece
  // savunma amaçlı ikinci bir katman (asıl sınır worker.js'te).
  if (!ozellikErisimVarMiClient("klasor_yonetimi")) {
    showMessage(msgEl, "Site Sahibi, rolünün klasör yeniden adlandırma yetkisini kapatmış.", "error");
    return;
  }

  const yeniAdHam = window.prompt(`"${k.kokKlasor}/${k.ad}/" klasörünü nasıl adlandırmak istersin?`, k.ad);
  if (yeniAdHam === null) return;
  const yeniAd = klasorAdiTemizle(yeniAdHam.trim());
  if (!yeniAd) {
    showMessage(msgEl, "Geçerli bir klasör adı gir.", "error");
    return;
  }
  if (yeniAd === k.ad) return;

  const hedefVarMi = await ghGetContents(`${k.kokKlasor}/${yeniAd}`).catch(() => null);
  if (hedefVarMi) {
    showMessage(msgEl, `"${k.kokKlasor}/${yeniAd}/" adında bir klasör zaten var.`, "error");
    return;
  }

  if (
    !confirm(`"${k.kokKlasor}/${k.ad}/" içindeki tüm dosyalar "${k.kokKlasor}/${yeniAd}/" klasörüne taşınacak. Onaylıyor musun?`)
  ) {
    return;
  }

  try {
    const icerik = await ghGetContents(k.path);
    for (const dosya of icerik) {
      if (dosya.type !== "file") continue;
      const detay = await ghGetContents(dosya.path);
      await ghPutFile(
        `${k.kokKlasor}/${yeniAd}/${dosya.name}`,
        detay.content.replace(/\n/g, ""),
        `Klasör yeniden adlandırıldı: ${k.ad} -> ${yeniAd} (${dosya.name})`
      );
      await ghDeleteFile(
        dosya.path,
        dosya.sha,
        `Klasör yeniden adlandırıldı: ${k.ad} -> ${yeniAd} (${dosya.name} temizlendi)`
      );
    }
    showMessage(msgEl, `"${k.kokKlasor}/${k.ad}/" → "${k.kokKlasor}/${yeniAd}/" olarak yeniden adlandırıldı.`, "success");
    await panelListeleriniTazele();
    klasorListesiYukle();
    await icerikFormuKlasorSecimGuncelle();
    icerikListesiYukle();
  } catch (err) {
    showMessage(
      msgEl,
      `Hata: ${trHata(err)} — işlem yarıda kalmış olabilir, listeyi yenileyip ${k.kokKlasor}/${k.ad}/ ve ${k.kokKlasor}/${yeniAd}/ klasörlerini GitHub'dan kontrol et.`,
      "error"
    );
  }
}

/** Sadece .gitkeep içeren (yani gerçekte BOŞ olan) bir klasörü siler. Doluysa VEYA
 * (editor rolü için) başkasının oluşturduğu bir klasörse buton zaten devre dışı
 * bırakılmıştır ama yine de burada da kontrol edilir (asıl sınır Worker'dadır). */
async function klasorSil(k) {
  const msgEl = document.getElementById("kl-message");
  msgEl.hidden = true;
  if (GIRIS_YAPAN_PROFIL?.role === "editor" && k.sahipId !== GIRIS_YAPAN_PROFIL?.id) {
    showMessage(msgEl, "Bu klasörü sadece oluşturan kişi silebilir.", "error");
    return;
  }
  if (!confirm(`"${k.kokKlasor}/${k.ad}/" klasörü silinsin mi? Bu işlem geri alınamaz.`)) return;
  try {
    const icerik = await ghGetContents(k.path);
    const dosyalar = (icerik || []).filter((f) => f.type === "file");
    const gercekDosyalar = dosyalar.filter((f) => f.name !== ".gitkeep");
    if (gercekDosyalar.length > 0) {
      showMessage(msgEl, "Bu klasörde hâlâ içerik var, önce onları taşı ya da sil.", "error");
      return;
    }
    for (const dosya of dosyalar) {
      await ghDeleteFile(dosya.path, dosya.sha, `Klasör silindi: ${k.kokKlasor}/${k.ad}/ (${dosya.name})`);
    }
    showMessage(msgEl, `"${k.kokKlasor}/${k.ad}/" klasörü silindi.`, "success");
    await panelListeleriniTazele();
    klasorListesiYukle();
    await icerikFormuKlasorSecimGuncelle();
  } catch (err) {
    showMessage(msgEl, `Hata: ${trHata(err)}`, "error");
  }
}

/* ---------------------------------------------------------------------- */
/* HAFİF MARKDOWN EDİTÖR ARAÇ ÇUBUĞU                                      */
/* ---------------------------------------------------------------------- */
function wireEditorToolbar() {
  document.querySelectorAll(".gy-editor-toolbar button[data-md]").forEach((btn) => {
    btn.addEventListener("click", () => markdownUygula(btn.dataset.md));
  });
}

/**
 * Seçili metni (varsa) bir "sarmalayıcı" (wrapper) ile sarar — örn. **metin**.
 * Seçim yoksa yer tutucu metinle birlikte wrapper eklenir ve o yer tutucu
 * seçili bırakılır ki kullanıcı hemen üzerine yazabilsin.
 */
function satirIciUygula(ta, start, end, secili, onEk, sonEk, yerTutucu) {
  const govde = secili || yerTutucu;
  const yeni = `${onEk}${govde}${sonEk}`;
  ta.setRangeText(yeni, start, end, "select");
  if (!secili) {
    // Yer tutucu metni seçili bırak (onEk uzunluğu kadar içeriden başlar).
    ta.setSelectionRange(start + onEk.length, start + onEk.length + yerTutucu.length);
  }
}

/** Seçili metnin HER SATIRINI bir önekle başlatır (liste, alıntı, başlık gibi bloklar için). */
function satirBasinaUygula(ta, start, end, secili, onEkUretici, yerTutucu) {
  const govde = secili || yerTutucu;
  const satirlar = govde.split("\n");
  const yeni = satirlar.map((s, i) => `${onEkUretici(i)}${s}`).join("\n");
  ta.setRangeText(yeni, start, end, "end");
}

/** İmlecin bulunduğu satırın başında mı sonunda mı olduğuna bakmadan, blok öncesi/sonrası için gereken boş satırları ekler. */
function blokIcinBosSatirGerekliMi(ta, start) {
  if (start === 0) return { once: "", sonra: "\n" };
  const oncekiKarakter = ta.value[start - 1];
  return { once: oncekiKarakter === "\n" ? "" : "\n", sonra: "\n" };
}

function markdownUygula(tur) {
  const ta = document.getElementById("ic-body");
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const secili = ta.value.slice(start, end);

  switch (tur) {
    /* --- satır içi biçimlendirme --- */
    case "bold":
      satirIciUygula(ta, start, end, secili, "**", "**", "kalın metin");
      ta.focus();
      return;
    case "italic":
      satirIciUygula(ta, start, end, secili, "*", "*", "italik metin");
      ta.focus();
      return;
    case "strikethrough":
      satirIciUygula(ta, start, end, secili, "~~", "~~", "üstü çizili metin");
      ta.focus();
      return;
    case "inline-code":
      satirIciUygula(ta, start, end, secili, "`", "`", "kod");
      ta.focus();
      return;

    /* --- başlıklar (satır başına ##/###/#### eklenir) --- */
    case "h2":
    case "h3":
    case "h4": {
      const { once, sonra } = blokIcinBosSatirGerekliMi(ta, start);
      const onek = tur === "h2" ? "## " : tur === "h3" ? "### " : "#### ";
      const yeni = `${once}${onek}${secili || "Başlık"}${sonra}`;
      ta.setRangeText(yeni, start, end, "end");
      ta.focus();
      return;
    }

    /* --- liste türleri (satır başına eklenir) --- */
    case "list":
      satirBasinaUygula(ta, start, end, secili, () => "- ", "liste maddesi");
      ta.focus();
      return;
    case "ordered-list":
      satirBasinaUygula(ta, start, end, secili, (i) => `${i + 1}. `, "liste maddesi");
      ta.focus();
      return;
    case "task-list":
      satirBasinaUygula(ta, start, end, secili, () => "- [ ] ", "yapılacak");
      ta.focus();
      return;

    /* --- alıntı --- */
    case "quote":
      satirBasinaUygula(ta, start, end, secili, () => "> ", "alıntı metni");
      ta.focus();
      return;

    /* --- kod bloğu (dil isteğe bağlı sorulur) --- */
    case "code-block": {
      const dil = window.prompt(
        "Kod bloğunun dili (opsiyonel, boş bırakabilirsin — örn. js, python, bash):",
        ""
      );
      if (dil === null) return; // vazgeçildi
      const { once, sonra } = blokIcinBosSatirGerekliMi(ta, start);
      const govde = secili || "kod buraya";
      const yeni = `${once}\`\`\`${dil.trim()}\n${govde}\n\`\`\`${sonra}`;
      ta.setRangeText(yeni, start, end, "end");
      ta.focus();
      return;
    }

    /* --- yatay çizgi --- */
    case "hr": {
      const { once, sonra } = blokIcinBosSatirGerekliMi(ta, start);
      const yeni = `${once}---${sonra}`;
      ta.setRangeText(yeni, start, end, "end");
      ta.focus();
      return;
    }

    /* --- bağlantı --- */
    case "link": {
      const url = window.prompt("Bağlantı URL'si:", "https://");
      if (!url) return;
      satirIciUygula(ta, start, end, secili, "[", `](${url})`, "bağlantı metni");
      ta.focus();
      return;
    }

    /* --- görsel (SADECE dış URL — GitHub'a dosya yüklemez) --- */
    case "image": {
      const url = window.prompt("Görselin URL'si (dış bağlantı, örn. https://... .jpg/.png):", "https://");
      if (!url) return;
      const altMetin = window.prompt(
        "Görsel için kısa açıklama (alt metin — erişilebilirlik ve SEO için önerilir):",
        secili || ""
      );
      const { once, sonra } = blokIcinBosSatirGerekliMi(ta, start);
      const yeni = `${once}![${(altMetin || "").trim()}](${url.trim()})${sonra}`;
      ta.setRangeText(yeni, start, end, "end");
      ta.focus();
      return;
    }

    /* --- tablo şablonu (2 sütun, 2 satırlık iskelet — kullanıcı doldurur) --- */
    case "table": {
      const { once, sonra } = blokIcinBosSatirGerekliMi(ta, start);
      const yeni =
        `${once}| Başlık 1 | Başlık 2 |\n` + `| --- | --- |\n` + `| Hücre 1 | Hücre 2 |\n` + `| Hücre 3 | Hücre 4 |${sonra}`;
      ta.setRangeText(yeni, start, end, "end");
      ta.focus();
      return;
    }

    /* --- dipnot (footnote) ---
     * Kramdown'ın YERLEŞİK "[^etiket]" / "[^etiket]: açıklama" söz
     * dizimine TAM UYUMLU — burada BAŞKA bir işaretleme icat edilmiyor,
     * GitHub'a commit edilen gerçek Markdown, kramdown tarafından zaten
     * kendi haliyle doğru şekilde işlenir. Bu buton sadece elle yazma
     * zahmetini azaltıp SIRALI bir numara öneriyor:
     *   1) İmlecin/seçimin YERİNE "[^N]" işareti yazılır (seçili metni
     *      SARMAZ — dipnot işareti kramdown'da bağımsız bir satır-içi
     *      öğedir, metni değiştirmez).
     *   2) Metnin SONUNA (kendi paragrafında) "[^N]: " taslağı eklenir
     *      ve imleç hemen oraya, açıklamayı yazmaya hazır şekilde
     *      bırakılır. Kramdown, dipnot TANIMININ belgede NEREDE
     *      durduğuna bakmaz (numaraya göre eşleştirir), bu yüzden
     *      hepsini sona toplamak hem güvenli hem düzenli.
     *   3) "N" numarası, mevcut metindeki "[^sayı]" işaretlerinin
     *      EN BÜYÜĞÜNE bakılarak otomatik hesaplanır — kullanıcı aynı
     *      butona tekrar tekrar bassa bile numaralar asla çakışmaz.
     */
    case "footnote": {
      const kullanilanNumaralar = [...ta.value.matchAll(/\[\^(\d+)\]/g)].map((m) => parseInt(m[1], 10));
      const sonrakiNo = kullanilanNumaralar.length ? Math.max(...kullanilanNumaralar) + 1 : 1;
      const isaret = `[^${sonrakiNo}]`;

      // İmlecin/seçimin yerine işareti yaz.
      ta.setRangeText(isaret, start, end, "end");

      // Tanım taslağını metnin (artık işaret eklenmiş hâlinin) SONUNA ekle.
      const sonNokta = ta.value.length;
      const sonKarakter = ta.value[sonNokta - 1];
      const bosluk = sonKarakter === undefined || sonKarakter === "\n" ? "\n" : "\n\n";
      ta.setRangeText(`${bosluk}${isaret}: `, sonNokta, sonNokta, "end");
      ta.focus();
      return;
    }

    default:
      return;
  }
}

/* ---------------------------------------------------------------------- */
/* SLUG / RASTGELE ÖN İZLEME KODU ÜRETİMİ                                 */
/* ---------------------------------------------------------------------- */
function rastgeleKod(uzunluk = 8) {
  const alfabe = "abcdefghijklmnopqrstuvwxyz0123456789";
  const rastgeleBaytlar = new Uint8Array(uzunluk);
  crypto.getRandomValues(rastgeleBaytlar);
  return Array.from(rastgeleBaytlar, (b) => alfabe[b % alfabe.length]).join("");
}

const TR_HARF_ESLESTIRME = {
  ç: "c", Ç: "c", ğ: "g", Ğ: "g", ı: "i", İ: "i",
  ö: "o", Ö: "o", ş: "s", Ş: "s", ü: "u", Ü: "u",
};

function slugOlustur(metin) {
  return metin
    .split("")
    .map((ch) => TR_HARF_ESLESTIRME[ch] ?? ch)
    .join("")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/* ---------------------------------------------------------------------- */
/* FRONT MATTER OLUŞTURMA / OKUMA                                         */
/* ---------------------------------------------------------------------- */
function fmSatiri(anahtar, deger, ciplak = false) {
  if (deger === undefined || deger === null || deger === "") return null;
  if (ciplak) return `${anahtar}: ${deger}`;
  return `${anahtar}: "${String(deger).replace(/"/g, '\\"')}"`;
}

/**
 * Front matter + gövdeden tam Markdown dosya içeriğini üretir. GitHub'a
 * yazılacak HER içerik için kullanılır — hem normal yayınlama (yayinda:
 * true) hem de eski "GitHub'a gizli commit et" yöntemi (yayinda: false +
 * tahmin edilemez permalink, bkz. rehber/01-site-rehberi.md § 9) için.
 *
 * yayinda=true iken: `sitemap: true`, `permalink` hiç yazılmaz (Jekyll
 * dosya adından üretir), gizliKod sadece görünmez `onizleme_kod` alanı
 * olarak saklanır (TEK amacı: içerik sonradan "Yayından Kaldır" ile
 * Supabase'e taşınırsa AYNI ön izleme linkinin geri dönebilmesi).
 *
 * yayinda=false iken (GitHub'a gizli commit): `sitemap: false` YAZILIR
 * (aksi halde sayfa sitemap.xml'de "keşfedilebilir" kalır) ve gizliKod
 * `permalink: /blog/on-izleme-<kod>/` (ya da proje için `/projects/...`)
 * olarak yazılır — gizliliğin TEK dayanağı bu adresin tahmin edilemez
 * kalmasıdır.
 */
function dosyaIcerigiOlustur(tur, alan, gizliKod, govde, yayinda = true) {
  const satirlar = ["---"];
  satirlar.push(fmSatiri("title", alan.title));
  // date: ÖNEMLİ — ÇIPLAK (tırnaksız) yazılıyor ki Jekyll bunu bir YAML
  // Date/Time nesnesi olarak parse etsin (tırnaklı olsaydı düz metin
  // sayılır, page.date | date: "..." filtreleri ve atif-kutusu.html /
  // _layouts/post.html+project.html'deki tüm tarih hesapları bozulurdu).
  // ESKİDEN bu alan HİÇ yazılmıyordu — dosya sadece adındaki
  // (YYYY-MM-DD-slug.md) tarihe güveniyordu, bu da SADECE _posts/ için
  // (Jekyll'in kendi otomatik tarih çıkarımı sayesinde) tesadüfen
  // çalışıyordu; _projects/ için hiç çalışmıyordu VE panel bir içeriği
  // her açıp yeniden kaydettiğinde (frontMatterOku gerçek dosyadan okuduğu
  // için) "date" alanı boş geldiğinden orijinal yayın tarihi kayboluyordu.
  // Artık açıkça yazılıp okunduğu için bu döngü kırıldı.
  satirlar.push(fmSatiri("date", alan.date, true));
  // guncelleme_tarihi: TAMAMEN İSTEĞE BAĞLI, "date" ile AYNI mantıkla
  // (çıplak/tarih olarak) yazılır ama SADECE doluysa — panelde kullanıcı
  // bu kutuyu boş bırakırsa front-matter'da hiç görünmez (bkz. reklam/toc/
  // pdf_url ile aynı "opsiyonel alan" konvansiyonu).
  satirlar.push(fmSatiri("guncelleme_tarihi", alan.guncellemeTarihi, true));

  // akademik: SADECE açıkken (alan.akademik === true) yazılır — kapalıyken
  // (varsayılan) front-matter'da hiç görünmez, "reklam/toc" ile AYNI
  // minimalist konvansiyon. _includes/atif-kutusu.html bu alanı
  // `page.akademik == true` ile okur; alan hiç yoksa (ya da false ise)
  // atıf kutusu HİÇ render edilmez.
  if (alan.akademik === true) {
    satirlar.push(fmSatiri("akademik", true, true));
  }
  // last_modified_at: TAMAMEN İSTEĞE BAĞLI, "guncelleme_tarihi" ile AYNI
  // mantıkla (çıplak/tarih olarak) yazılır ama SADECE doluysa. Atıf
  // kutusundaki APA/Chicago/MLA/BibTeX "güncellendi/son güncelleme/
  // versiyon" bilgisi ÖNCELİKLE bu alandan okunur (bkz. atif-kutusu.html
  // atif_revizyon_tarihi = page.last_modified_at | default:
  // page.guncelleme_tarihi), sadece boşsa guncelleme_tarihi'ne düşer.
  satirlar.push(fmSatiri("last_modified_at", alan.lastModifiedAt, true));
  satirlar.push(fmSatiri("author", alan.author));
  // yazar_id: GitHub'a commit edilen dosyalarda da GÜVENİLİR bir sahiplik
  // kimliği tutmak için eklendi (bkz. icerikKendisineMiAit / Worker'daki
  // ownership kontrolü) — "author" sadece görüntülenen bir isim metnidir,
  // taklit edilebilir; yazar_id ise panelin kendi doldurduğu gerçek
  // Supabase kullanıcı id'sidir.
  satirlar.push(fmSatiri("yazar_id", alan.yazarId));
  // olusturan_id: içeriği GERÇEKTEN oluşturan kişinin id'si — yazar_id'den
  // FARKLI bir alan. "Admin adına yayınla" akışında yazar_id hedef admin'i
  // taşır (görünen yazar odur) ama içeriği gerçekte oluşturan editor/manager
  // hâlâ kendi id'siyle sahiplik/düzenleme hakkını korumalı (bkz.
  // icerikKendisineMiAit ve Worker'daki editorSahibiMi — klasörlerdeki
  // .gitkeep "olusturan_id" alanıyla AYNI mantık, bkz. gitkeepIcerigiOlustur).
  // Admin-adına DEĞİLSE (normal durum) bu, yazar_id ile aynı kişidir.
  satirlar.push(fmSatiri("olusturan_id", alan.olusturanId));

  // reklam: SADECE kapalıyken (alan.reklam === false) yazılır — açıkken
  // front-matter'da hiç görünmez (bkz. rehber 02'deki "AdSense hazırlığı"
  // girdisi). _layouts/default.html bu alanı `page.reklam == false` ile
  // okur; site.adsense_client_id boşsa zaten hiçbir yerde reklam
  // yüklenmediği için bu alanın o durumda bir etkisi olmaz.
  if (alan.reklam === false) {
    satirlar.push(fmSatiri("reklam", false, true));
  }

  // toc: SADECE açıkken (alan.toc === true) yazılır — kapalıyken front-
  // matter'da hiç görünmez (Kramdown/_layouts/post.html ve project.html
  // `page.toc` ile okur, hem blog hem proje için geçerli). pdf_url ise
  // doluysa yazılır; şema kontrolü (http/https) hem burada (kullanıcıya
  // anında geri bildirim için, bkz. formdanAlanlariOku) hem de
  // _layouts/post.html / project.html'de Liquid ile TEKRAR yapılır.
  if (alan.toc === true) {
    satirlar.push(fmSatiri("toc", true, true));
  }
  if (alan.pdf_url) {
    satirlar.push(fmSatiri("pdf_url", alan.pdf_url));
  }
  // veri_url: pdf_url ile BİREBİR AYNI konvansiyon (opsiyonel, doluysa
  // yazılır) — GitHub reposu/Zenodo/OSF/Kaggle gibi bir veri seti
  // adresine işaret eder. _layouts/post.html / project.html PDF
  // butonunun YANINDA bunun için ayrı bir "Veri Seti" butonu gösterir;
  // _includes/head.html ise Google Scholar için `citation_data_url`
  // meta etiketine çevirir.
  if (alan.veri_url) {
    satirlar.push(fmSatiri("veri_url", alan.veri_url));
  }

  if (tur === "proje") {
    satirlar.push(fmSatiri("venue", alan.venue));
    satirlar.push(fmSatiri("status", alan.status));
    satirlar.push(fmSatiri("summary", alan.summary));
    satirlar.push(fmSatiri("link", alan.link));
    satirlar.push(fmSatiri("link_label", alan.link_label));
  }

  satirlar.push(fmSatiri("yayinda", yayinda, true));
  if (yayinda) {
    satirlar.push(fmSatiri("sitemap", true, true));
    if (gizliKod) {
      satirlar.push(fmSatiri("onizleme_kod", gizliKod));
    }
  } else {
    satirlar.push(fmSatiri("sitemap", false, true));
    if (gizliKod) {
      const onek = tur === "proje" ? "/projects" : "/blog";
      satirlar.push(fmSatiri("permalink", `${onek}/on-izleme-${gizliKod}/`));
    }
  }

  satirlar.push("---");
  const frontMatter = satirlar.filter(Boolean).join("\n");
  return `${frontMatter}\n\n${govde.trim()}\n`;
}

/**
 * Bir içeriğin gizli ön izleme kodunu bulur: önce (eski/legacy dosyalarda
 * hâlâ olabilecek) `permalink` alanından, yoksa `onizleme_kod` alanından
 * (Supabase'teki taslak satırlarında bu alan HER ZAMAN dolu) okur. İkisi de
 * yoksa null döner.
 */
function icerikGizliKoduBul(data) {
  return permalinktenGizliKoduCikar(data?.permalink) || data?.onizleme_kod || null;
}

/** Bir permalink değerinden ("/blog/on-izleme-abc123/" gibi) gizli kodu çıkarır, yoksa null döner. */
function permalinktenGizliKoduCikar(permalink) {
  if (!permalink) return null;
  const m = String(permalink).match(/on-izleme-([a-z0-9]+)\/?$/);
  return m ? m[1] : null;
}

/** Basit front-matter okuyucu — bu panelin ürettiği sınırlı alan setiyle çalışacak şekilde tasarlandı. */
function frontMatterOku(ham) {
  const eslesme = ham.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!eslesme) return { data: {}, body: ham };

  const data = {};
  eslesme[1].split(/\r?\n/).forEach((satir) => {
    const m = satir.match(/^([a-zA-Z_]+):\s?(.*)$/);
    if (!m) return;
    const anahtar = m[1];
    let deger = m[2].trim();
    if (!deger.startsWith('"')) {
      const yorumIndex = deger.indexOf("#");
      if (yorumIndex !== -1) deger = deger.slice(0, yorumIndex).trim();
    }
    if (deger.startsWith('"') && deger.endsWith('"') && deger.length >= 2) {
      deger = deger.slice(1, -1).replace(/\\"/g, '"');
    }
    if (deger === "true") data[anahtar] = true;
    else if (deger === "false") data[anahtar] = false;
    else data[anahtar] = deger;
  });

  return { data, body: (eslesme[2] || "").replace(/^\n+/, "") };
}

/**
 * Hem blog yazıları (_posts/) hem akademik projeler (_projects/) alt
 * klasörlenebilir. Her iki koleksiyon için de dosya YOLU tamamen
 * serbesttir — permalink blog'da dosya ADINDAKİ (YYYY-AY-GUN-slug.md)
 * tarih ve slug'dan, projelerde ise `_config.yml`'deki `permalink:
 * /projects/:name/` şemasına göre YİNE dosya ADINDAN üretilir. Yani her
 * iki türde de dosyanın hangi alt klasörde durduğu URL'i ETKİLEMEZ, bu
 * yüzden klasör organizasyonu mevcut linkleri/permalink şemasını
 * bozmadan sadece depo içindeki dosya düzenini ilgilendirir.
 *
 * klasor: kullanıcının "Klasör" seçicisinden seçtiği değer.
 *   - "__auto__" (ya da boş/undefined): eskisi gibi tarihin YILINA göre
 *     otomatik hesaplanır (_posts/<yıl>/... ya da _projects/<yıl>/...).
 *     Bu VARSAYILAN davranıştır, kullanıcı hiçbir şey seçmese de aynen
 *     çalışmaya devam eder — iki koleksiyon da birbiriyle simetriktir.
 *   - başka herhangi bir değer (örn. "2027", "seyahat", "konferanslar"):
 *     dosya doğrudan <koleksiyon>/<klasor>/... altına yazılır — yıldan
 *     bağımsız, tamamen serbest bir klasör adı olabilir.
 *
 * yilOneki: SADECE proje türünde, dosya ADINA (klasöre değil) yıl öneki
 * eklenip eklenmeyeceğini belirler (örn. _projects/2026/2026-proje.md).
 * Bu, klasörlemeden bağımsız, isteğe bağlı ayrı bir tercih — ikisi
 * birlikte de kullanılabilir.
 */
/* ---------------------------------------------------------------------- */
/* .GITKEEP YAŞAM DÖNGÜSÜ — bir klasöre gerçek içerik girince .gitkeep     */
/* temizlenir, klasörün SON gerçek dosyası da silinince .gitkeep geri     */
/* eklenir (aksi halde GitHub'da "boş klasör" diye bir şey olmadığından   */
/* klasör depodan tamamen kaybolur ve "📁 Klasörler" listesinde de artık  */
/* görünmez olurdu). Her iki fonksiyon da KOZMETİK bir iyileştirmedir;    */
/* başarısız olurlarsa (ör. .gitkeep zaten yok/var) sessizce yutulur,     */
/* çağıran asıl işlemi (içerik kaydetme/silme) ASLA başarısız kılmazlar.  */
/* ---------------------------------------------------------------------- */

/** Bir dosya yolundan onu içeren klasörün yolunu döner (ör. "_posts/2026/x.md" -> "_posts/2026"). */
function ustKlasorYolu(dosyaYolu) {
  const parcalar = dosyaYolu.split("/");
  parcalar.pop();
  return parcalar.join("/");
}

/** Verilen klasörde artık gerçek içerik olduğu için, oradaki .gitkeep dosyasını (varsa) siler. */
async function klasordekiGitkeepiTemizle(klasorYolu) {
  try {
    const gitkeep = await ghGetContents(`${klasorYolu}/.gitkeep`);
    if (gitkeep) {
      await ghDeleteFile(`${klasorYolu}/.gitkeep`, gitkeep.sha, `.gitkeep temizlendi: ${klasorYolu}/`);
    }
  } catch (err) {
    console.error(`.gitkeep temizlenemedi (${klasorYolu}):`, err);
  }
}

/** Bir dosya silindikten sonra klasörde başka hiç gerçek dosya kalmadıysa, klasörü korumak için .gitkeep geri ekler.
 * Bu, klasörü fiilen (yeniden) boş hâle getiren kişinin "olusturan_id" olarak
 * kaydedilmesi anlamına gelir — bkz. gitkeepIcerigiOlustur/klasorKartiCiz. */
async function klasorBosaldiysaGitkeepEkle(klasorYolu) {
  try {
    const icerik = await ghGetContents(klasorYolu);
    const gercekVarMi = Array.isArray(icerik) && icerik.some((f) => f.type === "file" && f.name !== ".gitkeep");
    if (!gercekVarMi) {
      const zatenVarMi = Array.isArray(icerik) && icerik.some((f) => f.name === ".gitkeep");
      if (!zatenVarMi) {
        await ghPutFile(
          `${klasorYolu}/.gitkeep`,
          b64Encode(gitkeepIcerigiOlustur(GIRIS_YAPAN_PROFIL?.id)),
          `Klasör boşaldı, .gitkeep geri eklendi: ${klasorYolu}/`
        );
      }
    }
  } catch (err) {
    console.error(`.gitkeep geri eklenemedi (${klasorYolu}):`, err);
  }
}

function dosyaYoluHesapla(tur, tarih, slug, yilOneki, klasor) {
  const yil = tarih.slice(0, 4);
  const kokKlasor = tur === "blog" ? "_posts" : "_projects";
  const altKlasor = klasor && klasor !== "__auto__" ? klasor : yil;

  if (tur === "blog") {
    return `${kokKlasor}/${altKlasor}/${tarih}-${slug}.md`;
  }
  const dosyaAdi = `${yilOneki ? yil + "-" : ""}${slug}.md`;
  return `${kokKlasor}/${altKlasor}/${dosyaAdi}`;
}

/**
 * Ön izleme linki kutusunu doldurup gösterir. Hem yeni kaydetme sonrası,
 * hem mevcut bir "yayında değil" içeriği düzenlemeye açarken, hem de
 * "Yayında" kapatıldığı anda (kaydetmeden ÖNCE) kullanılır — yani link
 * tek seferlik/salt-okunur değildir: kullanıcı kodu elle değiştirebilir
 * veya zar butonuyla yenileyebilir, her değişiklik input alanına yansır
 * ve bir sonraki kayıtta o kod kalıcı hale gelir.
 *
 * Link formatı: /onizleme/?tur=<blog|proje>&kod=<kod> — bu adres
 * assets/js/github-yonetim/onizleme.js tarafından okunup Supabase'teki
 * `taslak_onizleme_getir` RPC'sine sorulur (bkz. migration 0013).
 */
/** Formda o an seçili olan "yayında değilken nerede saklansın" hedefini döner: "supabase" | "github". */
function gizliHedefDegeriniAl() {
  return document.querySelector('input[name="gizli-hedef"]:checked')?.value || "supabase";
}

/**
 * Ön izleme linkinin öneki, seçilen hedefe göre TAMAMEN farklıdır:
 *  - "supabase": /onizleme/?tur=...&kod=... — assets/js/github-yonetim/onizleme.js
 *    tarafından okunup Supabase'teki `taslak_onizleme_getir` RPC'sine
 *    sorulan, GitHub'a hiç dokunmayan bir ara sayfa.
 *  - "github": doğrudan gerçek Jekyll sayfasının adresi (/blog/on-izleme-
 *    <kod>/ ya da /projects/on-izleme-<kod>/) — içerik gerçekten bu
 *    adreste GitHub'a commit edilmiş durumda duruyor (bkz.
 *    dosyaIcerigiOlustur ve rehber/01-site-rehberi.md § 9).
 */
function onizlemeOnekiHesapla(tur, kaynak) {
  if (kaynak === "github") {
    const kokYol = tur === "proje" ? "/projects" : "/blog";
    return `${location.origin}${kokYol}/on-izleme-`;
  }
  return `${location.origin}/onizleme/?tur=${tur}&kod=`;
}

function onizlemeKutusunuGoster(tur, gizliKod, kaynak = "supabase") {
  document.getElementById("ic-onizleme-onek").textContent = onizlemeOnekiHesapla(tur, kaynak);
  document.getElementById("ic-onizleme-kod").value = gizliKod;
  document.getElementById("ic-onizleme-kutusu").hidden = false;
  onizlemeLinkGuncelle();
}

function onizlemeKutusunuGizle() {
  document.getElementById("ic-onizleme-kutusu").hidden = true;
}

/** Kod girdisinden geçerli bir slug üretir (boşsa/temizse rastgele kod üretir), salt-okunur link kutusunu tazeler. */
function onizlemeLinkGuncelle() {
  const kodEl = document.getElementById("ic-onizleme-kod");
  const linkEl = document.getElementById("ic-onizleme-link");
  const onek = document.getElementById("ic-onizleme-onek").textContent;

  const temizKod = slugOlustur(kodEl.value);
  const gecerli = temizKod.length >= 3;
  kodEl.classList.toggle("gy-kod-gecersiz", kodEl.value.trim() !== "" && !gecerli);

  linkEl.value = gecerli ? `${onek}${temizKod}` : "Geçerli bir kod gir (en az 3 karakter, harf/rakam/tire)";
}

/** Formda o an geçerli olan (kaydedilecek) ön izleme kodunu döner; boş/geçersizse null. */
function onizlemedenGecerliKoduAl() {
  const kodEl = document.getElementById("ic-onizleme-kod");
  if (!kodEl || document.getElementById("ic-onizleme-kutusu").hidden) return null;
  const temizKod = slugOlustur(kodEl.value);
  return temizKod.length >= 3 ? temizKod : null;
}

/**
 * "Yayında" anahtarına canlı olarak bağlanır: kapatıldığı anda — daha önce
 * kaydedilmiş bir kod olsun ya da olmasın — hemen bir ön izleme linki
 * gösterilir (kod yoksa yeni bir tane üretilir), böylece "yayında değil"e
 * çevrilen bir içerik daha kaydedilmeden bile linkini görüp paylaşabilir.
 * Tekrar açılırsa kutu gizlenir.
 */
function wireYayindaCanliOnizleme() {
  document.getElementById("ic-yayinda").addEventListener("change", (e) => {
    document.getElementById("ic-gizli-hedef-wrap").hidden = e.target.checked;
    if (e.target.checked) {
      onizlemeKutusunuGizle();
    } else {
      onizlemeKutusunuGoster(icerikTuru(), DUZENLENEN_GIZLI_KOD || rastgeleKod(8), gizliHedefDegeriniAl());
    }
    submitButonMetniGuncelle();
  });

  // "Nerede saklansın?" (Supabase / GitHub) seçimi değiştiğinde, hâlâ
  // "Yayında" kapalıyken canlı ön izleme kutusunun linkini de günceller
  // (öneki tamamen değişiyor — bkz. onizlemeOnekiHesapla).
  document.querySelectorAll('input[name="gizli-hedef"]').forEach((r) => {
    r.addEventListener("change", () => {
      if (!document.getElementById("ic-yayinda").checked) {
        const kodEl = document.getElementById("ic-onizleme-kod");
        onizlemeKutusunuGoster(icerikTuru(), kodEl.value || DUZENLENEN_GIZLI_KOD || rastgeleKod(8), gizliHedefDegeriniAl());
      }
      submitButonMetniGuncelle();
    });
  });

  document.getElementById("ic-onizleme-kod").addEventListener("input", onizlemeLinkGuncelle);

  // NOT: Bu input eskiden onclick="this.select()" inline attribute'u
  // kullanıyordu — CSP'nin script-src'si inline event handler
  // attribute'larını (yalnızca <script> ELEMENT içeriklerini hash'liyor,
  // bkz. _plugins/csp_hash_enjekte.rb) izin vermediği için tıklama
  // sessizce hiçbir şey yapmıyordu. Aynı davranış burada gerçek bir
  // addEventListener ile sağlanıyor.
  document.getElementById("ic-onizleme-link").addEventListener("click", function () {
    this.select();
  });

  document.getElementById("ic-onizleme-yenile-btn").addEventListener("click", () => {
    document.getElementById("ic-onizleme-kod").value = rastgeleKod(8);
    onizlemeLinkGuncelle();
  });

  const kopyalaBtn = document.getElementById("ic-onizleme-kopyala-btn");
  kopyalaBtn.addEventListener("click", async () => {
    const input = document.getElementById("ic-onizleme-link");
    if (!input.value || input.value.startsWith("Geçerli bir kod")) return;
    try {
      await navigator.clipboard.writeText(input.value);
      kopyalaBtn.textContent = "Kopyalandı ✓";
    } catch {
      input.select();
      document.execCommand("copy");
      kopyalaBtn.textContent = "Kopyalandı ✓";
    }
    setTimeout(() => (kopyalaBtn.textContent = "Kopyala"), 1600);
  });
}

/* ---------------------------------------------------------------------- */
/* İÇERİK EKLE / DÜZENLE FORMU                                            */
/* ---------------------------------------------------------------------- */
function wireIcerikForm() {
  // Ana gönder butonu (type="submit"): "GitHub yerine Supabase'te depola"
  // anahtarı açıksa Seçenek C'yi ("Sadece Supabase'te Yayınla", GitHub'a
  // commit yok), değilse Seçenek A'yı (doğrudan GitHub'a commit) çalıştırır.
  document.getElementById("icerik-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    await icerikKaydet(sadeceSupabaseAcikMi() ? "c" : "a");
  });
  const btnB = document.getElementById("ic-submit-b-btn");
  if (btnB) {
    btnB.addEventListener("click", async () => {
      await icerikKaydet("b");
    });
  }
  // Anahtar değiştiğinde buton metinleri/B butonu/yardım metni yeniden
  // hesaplanır (bkz. submitButonMetniGuncelle).
  document.getElementById("ic-sadece-supabase")?.addEventListener("change", submitButonMetniGuncelle);
  document.getElementById("ic-iptal-btn").addEventListener("click", duzenlemeyiIptalEt);
}

function duzenlemeyiKapat() {
  DUZENLENEN_YOL = null;
  DUZENLENEN_SHA = null;
  DUZENLENEN_TASLAK_ID = null;
  DUZENLENEN_GIZLI_KOD = null;
  DUZENLENEN_OLUSTURAN_ID = null;
  document.getElementById("ic-iptal-btn").hidden = true;
  guncelleIcerikTuru();
  submitButonMetniGuncelle();
}

function duzenlemeyiIptalEt() {
  duzenlemeyiKapat();
  document.getElementById("icerik-form").reset();
  document.getElementById("ic-date").value = new Date().toISOString().slice(0, 10);
  document.getElementById("ic-gizli-hedef-wrap").hidden = true;
  onizlemeKutusunuGizle();
  guncelleIcerikTuru();
  submitButonMetniGuncelle();
  // form.reset() az önce editor'ün salt-okunur yazar alanını (readonly
  // input'un JS ile atanmış değerini, native reset bunu bilmediği için)
  // boşaltmış olabilir — kendi adıyla yeniden doldur.
  wireYazarAlani();
  // "Admin adına yayınla" kutusu da form.reset() ile işaretsiz hâle
  // döndü ama ADMIN_ADINA_HEDEF değişkeni ve "Yayında"/"gizli-hedef"
  // kilitleri hâlâ eski durumda kalabilir — change olayını tetikleyip
  // uygula()'yı yeniden çalıştırıyoruz.
  document.getElementById("ic-admin-adina-kutu")?.dispatchEvent(new Event("change"));
  // "Akademik Yazı" kutusu da form.reset() ile işaretsiz hâle döndü ama
  // "ic-last-modified-at-wrap" görünürlüğü (wireAkademikToggle) bunu
  // otomatik BİLMEZ (native reset "change" olayı tetiklemez) — elle
  // tetikliyoruz.
  document.getElementById("ic-akademik")?.dispatchEvent(new Event("change"));
}

// Seçenek C artık ayrı bir butona sahip DEĞİL: "GitHub yerine Supabase'te
// depola" anahtarı açıkken ana gönder butonu (ic-submit-btn) C'yi çalıştırır
// (bkz. wireIcerikForm/submitButonMetniGuncelle) — "Gönderiliyor..." durumu
// da bu yüzden ana butonda görünür.
const SECENEK_BUTON_ID = {
  a: "ic-submit-btn",
  b: "ic-submit-b-btn",
  c: "ic-submit-btn",
};

async function icerikKaydet(secenek = "a") {
  const msgEl = document.getElementById("ic-message");
  const submitBtn = document.getElementById(SECENEK_BUTON_ID[secenek] || SECENEK_BUTON_ID.a);
  msgEl.hidden = true;

  // YETKİ AYARLARI (migration 0053) — owner "yazi_ekleme"yi kapatmışsa, bu
  // form DÜZENLEME modunda DEĞİLKEN (yani gerçekten YENİ bir dosya
  // oluşturuluyorken) kaydetmeyi burada, GitHub'a hiç istek atmadan
  // durduruyoruz. Düzenleme modundaysa (duzenlemeModuMu() true) bu kontrol
  // HİÇ uygulanmaz — o zaten "yazi_duzenleme" ile ayrı kısıtlanıyor (bkz.
  // icerikKartiCiz'deki "Düzenle" butonu gizleme kontrolü) ve worker.js
  // zaten gerçek sınırı sunucu tarafında uyguluyor; bu sadece kullanıcıyı
  // reddedilecek bir isteği denemekten önceden caydıran bir kolaylık.
  if (!duzenlemeModuMu() && !ozellikErisimVarMiClient("yazi_ekleme")) {
    showMessage(msgEl, "Site Sahibi, rolünün yeni yazı/proje ekleme yetkisini kapatmış.", "error");
    return;
  }

  const tur = icerikTuru();
  const title = document.getElementById("ic-title").value.trim();
  const date = document.getElementById("ic-date").value;
  // guncellemeTarihi TAMAMEN İSTEĞE BAĞLI — boşsa front-matter'a hiç
  // yazılmaz (bkz. dosyaIcerigiOlustur), "date" (orijinal yayın tarihi)
  // alanından BAĞIMSIZDIR, onu asla değiştirmez/ezmez.
  const guncellemeTarihi = document.getElementById("ic-guncelleme-tarihi")?.value || "";
  // akademik/last_modified_at: bkz. dosyaIcerigiOlustur başındaki not —
  // last_modified_at de guncellemeTarihi gibi TAMAMEN İSTEĞE BAĞLI, sadece
  // "akademik" açıksa (wireAkademikToggle) alan görünür durumda olur.
  const akademik = !!document.getElementById("ic-akademik")?.checked;
  const lastModifiedAt = document.getElementById("ic-last-modified-at")?.value || "";

  if (!title || !date) {
    showMessage(msgEl, "Başlık ve tarih zorunludur.", "error");
    return;
  }

  const yazar = yazarBilgisiniAl();
  if (!yazar.ad) {
    showMessage(msgEl, "Yazar bilgisi belirlenemedi (profil adı boş) — lütfen bir yazar seç/yaz.", "error");
    return;
  }
  if (ADMIN_ADINA_HEDEF && !ADMIN_ADINA_HEDEF.id) {
    showMessage(msgEl, '"Admin/Site Sahibi adına yayınla" işaretli ama hedef seçilmedi.', "error");
    return;
  }

  // BUG FİX (bkz. "site sahibi adına onaysız yayın" raporu): bir admin
  // (owner DEĞİL), "Yazar" arama kutusundan KENDİSİ DIŞINDA birini —
  // özellikle Site Sahibi'ni (owner) ya da başka bir admin'i — seçip
  // ADMIN_ADINA_HEDEF/onay kutusunu HİÇ işaretlemeden normal "Yayınla"
  // butonlarından (Seçenek A/B, ikisi de GitHub'a commit atar) birine
  // basarsa, içerik onay sürecine hiç girmeden doğrudan GERÇEKTEN yayına
  // alınabiliyordu (asıl güvenlik sınırı olan Worker artık bunu ayrıca
  // reddediyor, bkz. github_icerik_yonetim_worker/worker.js § 4.2 — ama
  // burada da erken, anlaşılır bir istemci tarafı uyarısı veriyoruz, kötü
  // niyetli olmayan bir adminin "neden reddedildi" diye şaşırmaması için).
  // Not: manager/editor için bu senaryo zaten mümkün değil — "Yazar" alanı
  // onlar için salt okunur (bkz. wireYazarAlani), sadece admin/owner
  // başkasını seçebilir; owner'a bu kısıt hiç uygulanmaz (o zaten en üst
  // yetkilidir, kendi adına ya da herkes adına doğrudan yayınlayabilir).
  if (
    GIRIS_YAPAN_PROFIL?.role === "admin" &&
    !ADMIN_ADINA_HEDEF &&
    yazar.id &&
    yazar.id !== GIRIS_YAPAN_PROFIL.id &&
    (secenek === "a" || secenek === "b" || secenek === "c") &&
    document.getElementById("ic-yayinda")?.checked
  ) {
    const hedefProfil = (YAZAR_ADAYLARI || []).find((u) => u.id === yazar.id);
    const hedefRolMu = hedefProfil?.role === "owner" || hedefProfil?.role === "admin";
    if (hedefRolMu || !hedefProfil) {
      showMessage(
        msgEl,
        `"${yazar.ad}" adına doğrudan yayınlayamazsın — bu, onay gerektiren bir işlemdir. Lütfen "Admin/Site Sahibi adına yayınla (onay gerekir)" kutusunu işaretleyip o akışı kullan.`,
        "error"
      );
      return;
    }
  }

  const slugGirdi = document.getElementById("ic-slug").value.trim();
  const slug = slugOlustur(slugGirdi || title);
  if (!slug) {
    showMessage(msgEl, "Geçerli bir dosya adı/slug üretilemedi, başlığı kontrol et.", "error");
    return;
  }

  const yayinda = document.getElementById("ic-yayinda").checked;
  const reklam = document.getElementById("ic-reklam")?.checked !== false;
  // toc/pdf_url: bkz. dosyaIcerigiOlustur başındaki not — hem blog hem
  // proje için geçerli, tur'a göre dallanmaz (reklam ile aynı desen).
  // pdf_url'de şema kontrolü burada da yapılıyor ki kullanıcı "http(s)
  // olmayan" bir değer yazdığında sessizce yok sayılmak yerine anında
  // (submit sırasında) haberdar olsun (bkz. birazdan eklenen kontrol).
  const toc = !!document.getElementById("ic-toc")?.checked;
  const pdfUrlHam = document.getElementById("ic-pdf-url")?.value.trim() || "";
  const veriUrlHam = document.getElementById("ic-veri-url")?.value.trim() || "";
  const yilOneki = tur === "proje" && document.getElementById("ic-yil-oneki").checked;
  const klasor = klasorSecimDegeriniAl();

  if (pdfUrlHam && !/^https?:\/\//i.test(pdfUrlHam)) {
    showMessage(msgEl, "PDF Bağlantısı sadece http:// veya https:// ile başlayabilir.", "error");
    return;
  }
  if (veriUrlHam && !/^https?:\/\//i.test(veriUrlHam)) {
    showMessage(msgEl, "Veri Seti URL sadece http:// veya https:// ile başlayabilir.", "error");
    return;
  }

  const alan = {
    title,
    date,
    guncellemeTarihi,
    akademik,
    lastModifiedAt,
    author: yazar.ad,
    yazarId: yazar.id,
    // Formu GÖNDEREN kişi her zaman GİRİŞ_YAPAN_PROFIL'dir — "admin adına
    // yayınla" işaretliyken bile (o zaman yazar.id hedef admin'i taşır,
    // olusturanId ise gerçek gönderen kalır). Bkz. dosyaIcerigiOlustur.
    olusturanId: GIRIS_YAPAN_PROFIL?.id || null,
    adminAdinaTalep: !!ADMIN_ADINA_HEDEF,
    // ADMIN_ADINA_HEDEF.rol 'admin' ya da 'owner' olabilir (bkz.
    // wireAdminAdinaTalep) — hangi talep alanının (admin_adina_talep /
    // sahip_adina_talep) işaretleneceğine bu belirliyor.
    hedefRol: ADMIN_ADINA_HEDEF?.rol || null,
    // reklam: bkz. dosyaIcerigiOlustur başındaki not — sadece false iken
    // front-matter'a yazılır (varsayılan = açık, front-matter'da hiç
    // görünmez, mevcut minimalist konvansiyonla tutarlı).
    reklam,
    toc,
    pdf_url: pdfUrlHam,
    veri_url: veriUrlHam,
  };
  if (tur === "proje") {
    alan.venue = document.getElementById("ic-venue").value.trim();
    alan.status = document.getElementById("ic-status").value;
    alan.summary = document.getElementById("ic-summary").value.trim();
    alan.link = document.getElementById("ic-link").value.trim();
    alan.link_label = document.getElementById("ic-link-label").value.trim();
  }

  const govde = document.getElementById("ic-body").value;
  // Kod her zaman (yayında olsa bile) korunur — bkz. dosyaIcerigiOlustur'un
  // başındaki açıklama. "Yayında değil" iken kullanıcı ön izleme kutusundaki
  // kodu elle değiştirmiş olabilir (onizlemedenGecerliKoduAl bunu okur).
  const gizliKod = !yayinda
    ? onizlemedenGecerliKoduAl() || DUZENLENEN_GIZLI_KOD || rastgeleKod(8)
    : DUZENLENEN_GIZLI_KOD || null;

  if (gizliKod && onizlemeKoduCakisiyorMu(tur, gizliKod, suAnDuzenlenenAnahtar())) {
    showMessage(
      msgEl,
      `Bu ön izleme kodu ("${gizliKod}") aynı türde başka bir içerik tarafından zaten kullanılıyor. Lütfen "🎲 Yenile" ile yeni bir kod üret ya da elle farklı bir kod yaz.`,
      "error"
    );
    return;
  }

  const dosyaYolu = dosyaYoluHesapla(tur, date, slug, yilOneki, klasor);

  const digerBtnler = Object.entries(SECENEK_BUTON_ID)
    .filter(([s]) => s !== secenek)
    .map(([, id]) => document.getElementById(id))
    .filter((b) => b && b !== submitBtn);
  submitBtn.disabled = true;
  digerBtnler.forEach((b) => (b.disabled = true));
  const oncekiMetin = submitBtn.textContent;
  submitBtn.textContent = "Gönderiliyor...";
  try {
    if (yayinda && secenek === "b") {
      // Seçenek B: içerik hem Supabase'te (yedek/arama kaydı) kalıcı
      // olarak tutulur hem de GitHub'a commit edilir.
      await icerikSupabaseVeGithubaYaz(tur, alan, gizliKod, govde, slug, dosyaYolu, msgEl);
    } else if (yayinda && secenek === "c") {
      // Seçenek C: içerik GitHub'a HİÇ commit edilmez, sadece Supabase'te
      // (gerçekten yayında bir yazı olarak) tutulur.
      await icerikSadeceSupabaseeYayinla(tur, alan, gizliKod, govde, slug, dosyaYolu, msgEl);
    } else if (yayinda) {
      // Seçenek A (varsayılan/mevcut davranış): Supabase'e hiç dokunmadan
      // doğrudan GitHub'a commit edilir.
      await icerikGitHubaYaz(tur, alan, gizliKod, govde, dosyaYolu, msgEl);
    } else if (gizliHedefDegeriniAl() === "github") {
      await icerikGitHubaGizliYaz(tur, alan, gizliKod, govde, dosyaYolu, msgEl);
    } else {
      await icerikSupabaseeYaz(tur, alan, gizliKod, govde, slug, dosyaYolu, msgEl);
    }
    await panelListeleriniTazele();
    await icerikListesiYukle();
  } catch (err) {
    showMessage(msgEl, `Hata: ${trHata(err)}`, "error");
    submitBtn.textContent = oncekiMetin;
  } finally {
    submitBtn.disabled = false;
    digerBtnler.forEach((b) => (b.disabled = false));
    submitButonMetniGuncelle();
  }
}

/** "Yayında" AÇIK olarak kaydetme: dosyayı GitHub'a commit eder, önceden bir Supabase taslağı düzenleniyorduysa o satırı siler. */
async function icerikGitHubaYaz(tur, alan, gizliKod, govde, dosyaYolu, msgEl) {
  const dosyaIcerigi = dosyaIcerigiOlustur(tur, alan, gizliKod, govde);
  const icerikB64 = b64Encode(dosyaIcerigi);
  const commitMesaji = DUZENLENEN_YOL ? `İçerik güncellendi: ${dosyaYolu}` : `Yeni içerik eklendi: ${dosyaYolu}`;

  if (DUZENLENEN_YOL && DUZENLENEN_YOL === dosyaYolu) {
    // Dosya yolu değişmedi -> doğrudan güncelle.
    await ghPutFile(dosyaYolu, icerikB64, commitMesaji, DUZENLENEN_SHA);
  } else {
    // Yeni dosya, taslaktan ilk kez yayınlanıyor, ya da düzenleme sırasında
    // dosya adı/tarih değiştiği için yol değişti -> önce hedef yolda dosya
    // var mı diye bak (sha gerekiyorsa al), sonra yaz.
    const mevcutHedef = await ghGetContents(dosyaYolu).catch(() => null);
    await ghPutFile(dosyaYolu, icerikB64, commitMesaji, mevcutHedef?.sha || null);

    // Düzenleme sırasında GİT dosyasının yolu değiştiyse eski dosyayı sil (yeniden adlandırma).
    if (DUZENLENEN_YOL && DUZENLENEN_YOL !== dosyaYolu && DUZENLENEN_SHA) {
      await ghDeleteFile(DUZENLENEN_YOL, DUZENLENEN_SHA, `Yeniden adlandırıldı: ${DUZENLENEN_YOL} -> ${dosyaYolu}`);
      // Eski klasör bu taşımayla boşaldıysa (yeniden adlandırma öncesi
      // klasörü değiştiyse), o klasörü korumak için .gitkeep geri eklenir.
      await klasorBosaldiysaGitkeepEkle(ustKlasorYolu(DUZENLENEN_YOL));
    }
  }

  // Hedef klasörde artık bu gerçek içerik var, orada duran .gitkeep varsa temizlenir.
  await klasordekiGitkeepiTemizle(ustKlasorYolu(dosyaYolu));

  // Supabase'teki bir taslak yayınlanıyorsa, artık GitHub'da yaşadığı için taslak satırı silinir.
  if (DUZENLENEN_TASLAK_ID) {
    const { error } = await supabase.from("taslak_icerikler").delete().eq("id", DUZENLENEN_TASLAK_ID);
    if (error) console.error("Taslak satırı silinemedi (dosya GitHub'a başarıyla yazıldı):", error);
  }

  DUZENLENEN_GIZLI_KOD = gizliKod;
  DUZENLENEN_TASLAK_ID = null;
  onizlemeKutusunuGizle();

  showMessage(msgEl, "İşlem başarıyla GitHub'a iletildi, 1-2 dakika içinde sitede güncellenecektir.", "success");
  // Not: duzenlemeyiKapat() burada ÇAĞRILMIYOR — form "düzenleme modunda"
  // kalır ki içerik hemen tekrar düzenlenebilsin.
  DUZENLENEN_YOL = dosyaYolu;
  DUZENLENEN_SHA = (await ghGetContents(dosyaYolu))?.sha || DUZENLENEN_SHA;
  document.getElementById("ic-iptal-btn").hidden = false;
  guncelleIcerikTuru();
}

/**
 * "Yayında" KAPALI + hedef "GitHub'a commit et" olarak seçiliyken kullanılan
 * ESKİ yöntem (bkz. rehber/01-site-rehberi.md § 9): içerik yine GitHub'a
 * commit edilir ama `yayinda: false` + tahmin edilemez bir `permalink` ile —
 * yani dosya reponun git geçmişinde durur, sadece adresi paylaşılmadığı
 * sürece gizli sayılır. Supabase'e HİÇ dokunmaz; daha önce Supabase'te bir
 * taslak düzenleniyorduysa (DUZENLENEN_TASLAK_ID doluysa) artık içerik
 * GitHub'da yaşadığı için o taslak satırı silinir (icerikGitHubaYaz ile
 * aynı davranış — bir içerik iki yerde birden asla durmaz).
 */
async function icerikGitHubaGizliYaz(tur, alan, gizliKod, govde, dosyaYolu, msgEl) {
  const dosyaIcerigi = dosyaIcerigiOlustur(tur, alan, gizliKod, govde, false);
  const icerikB64 = b64Encode(dosyaIcerigi);
  const commitMesaji = DUZENLENEN_YOL
    ? `Gizli içerik güncellendi (yayinda: false): ${dosyaYolu}`
    : `Yeni gizli içerik eklendi (GitHub, yayinda: false): ${dosyaYolu}`;

  if (DUZENLENEN_YOL && DUZENLENEN_YOL === dosyaYolu) {
    await ghPutFile(dosyaYolu, icerikB64, commitMesaji, DUZENLENEN_SHA);
  } else {
    const mevcutHedef = await ghGetContents(dosyaYolu).catch(() => null);
    await ghPutFile(dosyaYolu, icerikB64, commitMesaji, mevcutHedef?.sha || null);

    if (DUZENLENEN_YOL && DUZENLENEN_YOL !== dosyaYolu && DUZENLENEN_SHA) {
      await ghDeleteFile(DUZENLENEN_YOL, DUZENLENEN_SHA, `Yeniden adlandırıldı: ${DUZENLENEN_YOL} -> ${dosyaYolu}`);
      await klasorBosaldiysaGitkeepEkle(ustKlasorYolu(DUZENLENEN_YOL));
    }
  }

  // Hedef klasörde artık bu gerçek içerik var, orada duran .gitkeep varsa temizlenir.
  await klasordekiGitkeepiTemizle(ustKlasorYolu(dosyaYolu));

  // Supabase'teki bir taslak buradan GitHub'a taşınıyorsa, artık GitHub'da yaşadığı için taslak satırı silinir.
  if (DUZENLENEN_TASLAK_ID) {
    const { error } = await supabase.from("taslak_icerikler").delete().eq("id", DUZENLENEN_TASLAK_ID);
    if (error) console.error("Taslak satırı silinemedi (dosya GitHub'a başarıyla yazıldı):", error);
  }

  DUZENLENEN_GIZLI_KOD = gizliKod;
  DUZENLENEN_TASLAK_ID = null;
  DUZENLENEN_YOL = dosyaYolu;
  DUZENLENEN_SHA = (await ghGetContents(dosyaYolu))?.sha || DUZENLENEN_SHA;
  document.getElementById("ic-iptal-btn").hidden = false;
  onizlemeKutusunuGoster(tur, gizliKod, "github");

  showMessage(
    msgEl,
    "İçerik GitHub'a \"yayinda: false\" olarak commit edildi (eski yöntem) — 1-2 dakika içinde sitede sadece aşağıdaki gizli linkle erişilebilir olacak.",
    "success"
  );
  guncelleIcerikTuru();
}

/** "Yayında" KAPALI olarak kaydetme: içerik GitHub'a hiç dokunmadan Supabase'e yazılır. */
async function icerikSupabaseeYaz(tur, alan, gizliKod, govde, slug, dosyaYolu, msgEl) {
  const satir = {
    tur,
    baslik: alan.title,
    tarih: alan.date,
    guncelleme_tarihi: alan.guncellemeTarihi || null,
    akademik: alan.akademik === true,
    last_modified_at: alan.lastModifiedAt || null,
    slug,
    dosya_yolu: dosyaYolu,
    venue: alan.venue || null,
    durum: alan.status || null,
    ozet: alan.summary || null,
    link: alan.link || null,
    link_etiket: alan.link_label || null,
    govde,
    onizleme_kod: gizliKod,
    yayin_durumu: "taslak",
    yazar_id: alan.yazarId || null,
    yazar_adi: alan.author || null,
    // reklam: bkz. dosyaIcerigiOlustur başındaki not — draft GitHub'a
    // yayınlandığında (taslagiYayinla) bu değer front-matter'a taşınır.
    reklam: alan.reklam !== false,
    // toc/pdf_url: aynı şekilde draft GitHub'a yayınlandığında front-
    // matter'a taşınır (bkz. taslagiYayinla) — bkz. migration 0040.
    toc: alan.toc === true,
    pdf_url: alan.pdf_url || null,
    // veri_url: pdf_url ile AYNI mantık (bkz. migration 0044).
    veri_url: alan.veri_url || null,
    // "Admin/Site Sahibi adına yayınla" onay süreci (bkz. migration 0016 ve
    // 0023 / wireAdminAdinaTalep) — sunucu tarafındaki tetikleyici
    // admin_onay_durumu / sahip_onay_durumu'nu buna göre otomatik ayarlar.
    // hedefRol 'owner' ise sahip_adina_talep, aksi halde (varsayılan
    // 'admin') admin_adina_talep işaretlenir — ikisi birden asla true olmaz.
    admin_adina_talep: alan.adminAdinaTalep === true && alan.hedefRol !== "owner",
    sahip_adina_talep: alan.adminAdinaTalep === true && alan.hedefRol === "owner",
  };

  let taslakSonuc;
  if (DUZENLENEN_TASLAK_ID) {
    const { data, error } = await supabase
      .from("taslak_icerikler")
      .update(satir)
      .eq("id", DUZENLENEN_TASLAK_ID)
      .select()
      .single();
    if (error) throw new Error(trHata(error));
    taslakSonuc = data;
  } else {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from("taslak_icerikler")
      .insert({ ...satir, created_by: user?.id || null })
      .select()
      .single();
    if (error) throw new Error(trHata(error));
    taslakSonuc = data;
  }

  // Düzenlenen içerik daha önce GitHub'da yayındaysa (ya da eski sistemden
  // kalma gizli bir git dosyasıysa), içerik artık güvenle Supabase'te
  // olduğuna göre GitHub'daki dosya silinir.
  let gitSilmeHatasi = null;
  if (DUZENLENEN_YOL) {
    try {
      await ghDeleteFile(DUZENLENEN_YOL, DUZENLENEN_SHA, `Supabase'e taşındı (yayından kaldırıldı): ${DUZENLENEN_YOL}`);
      await klasorBosaldiysaGitkeepEkle(ustKlasorYolu(DUZENLENEN_YOL));
    } catch (e) {
      gitSilmeHatasi = e;
      console.error("Eski GitHub dosyası silinemedi:", e);
    }
  }

  DUZENLENEN_GIZLI_KOD = gizliKod;
  DUZENLENEN_TASLAK_ID = taslakSonuc.id;
  DUZENLENEN_YOL = null;
  DUZENLENEN_SHA = null;
  onizlemeKutusunuGoster(tur, gizliKod);

  if (gitSilmeHatasi) {
    showMessage(
      msgEl,
      `Taslak Supabase'e kaydedildi ama eski GitHub dosyası silinemedi: ${trHata(gitSilmeHatasi)}. "Mevcut İçerikler" listesinden elle silmen gerekebilir.`,
      "error"
    );
  } else {
    showMessage(
      msgEl,
      "🔒 Gizli taslak olarak Supabase'e kaydedildi — GitHub'a gönderilmedi ve blogda/listelerde görünmez. “Yayında” anahtarı KAPALI olduğu için yalnızca aşağıdaki gizli bağlantıyı bilenler görebilir. Herkese açmak için “Yayında”yı açıp tekrar kaydet.",
      "success"
    );
  }

  document.getElementById("ic-iptal-btn").hidden = false;
  guncelleIcerikTuru();
}

/**
 * "Sadece Supabase'te Yayınla" yolunda Supabase'ten dönen hatayı kullanıcıya
 * anlaşılır bir mesaja çevirir. Özellikle migration 0055'in eklediği benzersiz
 * indeks (uq_taslak_icerikler_sadece_supabase_slug) ihlal edilirse — yani aynı
 * türde (blog/proje) aynı adreste (slug) yayında başka bir içerik varsa —
 * ham "duplicate key value violates unique constraint" yerine ne yapılacağı
 * söylenir. Diğer hatalar (ör. yazar taklidi engeli) mesajıyla aynen geçer.
 */
function sadeceSupabaseHataMetni(error, slug) {
  const mesaj = String(trHata(error, ""));
  if (error?.code === "23505" || mesaj.includes("uq_taslak_icerikler_sadece_supabase_slug")) {
    return `"${slug}" adresinde (slug) zaten yayında başka bir içerik var. Başlığı ya da adresi değiştirip tekrar dene.`;
  }
  return mesaj;
}

/**
 * "Yayında" AÇIK + Seçenek C ("Sadece Supabase'te Yayınla"): içerik GitHub'a
 * HİÇ commit edilmez, sadece Supabase `taslak_icerikler` tablosuna
 * `yayin_durumu: 'sadece_supabase'` olarak yazılır. `icerikSupabaseeYaz`'dan
 * (yayın DURUMU 'taslak') farkı: o fonksiyon GİZLİ bir taslak üretir (sadece
 * gizli kod bilen /onizleme/ linkinden görülür, blog/proje listesinde
 * görünmez); bu fonksiyon ise GERÇEKTEN yayındaki bir yazı üretir —
 * icerik/blog.md ve icerik/akademik-projeler.md sayfaları bu durumdaki
 * satırları public.sadece_supabase_yayinlari_listele() RPC'siyle çekip
 * GitHub'daki yazılarla birlikte listeler (bkz. migration 0015 ve o
 * sayfalardaki <script> blokları), detay sayfası ise
 * icerik/supabase-yazi.md + sadece_supabase_yazi_getir() RPC'sidir.
 */
async function icerikSadeceSupabaseeYayinla(tur, alan, gizliKod, govde, slug, dosyaYolu, msgEl) {
  const satir = {
    tur,
    baslik: alan.title,
    tarih: alan.date,
    guncelleme_tarihi: alan.guncellemeTarihi || null,
    akademik: alan.akademik === true,
    last_modified_at: alan.lastModifiedAt || null,
    slug,
    dosya_yolu: dosyaYolu,
    venue: alan.venue || null,
    durum: alan.status || null,
    ozet: alan.summary || null,
    link: alan.link || null,
    link_etiket: alan.link_label || null,
    govde,
    // onizleme_kod alanı NOT NULL olduğu için (bkz. migration 0013) burada
    // da dolduruyoruz; bu kayıt zaten GERÇEKTEN yayında olduğundan bu kod
    // gizli bir işlev taşımaz, sadece kolon zorunluluğunu karşılar.
    onizleme_kod: gizliKod || rastgeleKod(8),
    yayin_durumu: "sadece_supabase",
    yazar_id: alan.yazarId || null,
    yazar_adi: alan.author || null,
    // reklam: icerik/supabase-yazi.js bunu sadece_supabase_yazi_getir()
    // RPC'sinden okuyup manuel reklam bloğunu ona göre gösterir/gizler
    // (bkz. migration'daki güncellenmiş RPC).
    reklam: alan.reklam !== false,
    // toc/pdf_url: aynı RPC'den okunup icerik/supabase-yazi.js tarafından
    // İçindekiler bloğu / PDF İndir butonu üretmek için kullanılır (bkz.
    // assets/js/okuma-araclari/okuma-meta-yardimci.js ve migration 0040).
    toc: alan.toc === true,
    pdf_url: alan.pdf_url || null,
    // veri_url: pdf_url ile AYNI mantık — Veri Seti butonu için (bkz.
    // migration 0044).
    veri_url: alan.veri_url || null,
    // "Admin/Site Sahibi adına yayınla" onay süreci (bkz. migration 0016 ve
    // 0023 / wireAdminAdinaTalep) — sunucu tarafındaki tetikleyici
    // admin_onay_durumu / sahip_onay_durumu'nu buna göre otomatik ayarlar.
    // hedefRol 'owner' ise sahip_adina_talep, aksi halde (varsayılan
    // 'admin') admin_adina_talep işaretlenir — ikisi birden asla true olmaz.
    admin_adina_talep: alan.adminAdinaTalep === true && alan.hedefRol !== "owner",
    sahip_adina_talep: alan.adminAdinaTalep === true && alan.hedefRol === "owner",
  };

  let taslakSonuc;
  if (DUZENLENEN_TASLAK_ID) {
    const { data, error } = await supabase
      .from("taslak_icerikler")
      .update(satir)
      .eq("id", DUZENLENEN_TASLAK_ID)
      .select()
      .single();
    if (error) throw new Error(sadeceSupabaseHataMetni(error, slug));
    taslakSonuc = data;
  } else {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from("taslak_icerikler")
      .insert({ ...satir, created_by: user?.id || null })
      .select()
      .single();
    if (error) throw new Error(sadeceSupabaseHataMetni(error, slug));
    taslakSonuc = data;
  }

  // Düzenlenen içerik daha önce GitHub'da yayındaysa, artık tek doğru kopya
  // Supabase'te olduğuna göre GitHub'daki dosya silinir (aksi hâlde aynı
  // içerik iki farklı adreste, senkronsuz iki kopya olarak yaşardı).
  let gitSilmeHatasi = null;
  if (DUZENLENEN_YOL) {
    try {
      await ghDeleteFile(DUZENLENEN_YOL, DUZENLENEN_SHA, `Sadece Supabase'te yayına taşındı: ${DUZENLENEN_YOL}`);
      await klasorBosaldiysaGitkeepEkle(ustKlasorYolu(DUZENLENEN_YOL));
    } catch (e) {
      gitSilmeHatasi = e;
      console.error("Eski GitHub dosyası silinemedi:", e);
    }
  }

  DUZENLENEN_GIZLI_KOD = null;
  DUZENLENEN_TASLAK_ID = taslakSonuc.id;
  DUZENLENEN_YOL = null;
  DUZENLENEN_SHA = null;
  onizlemeKutusunuGizle();

  if (gitSilmeHatasi) {
    showMessage(
      msgEl,
      `İçerik Supabase'te yayınlandı ama eski GitHub dosyası silinemedi: ${trHata(gitSilmeHatasi)}. "Mevcut İçerikler" listesinden elle silmen gerekebilir.`,
      "error"
    );
  } else {
    showMessage(
      msgEl,
      "İçerik yayınlandı — GitHub'a hiç commit edilmedi, sadece Supabase'te duruyor ve blog/proje listesinde görünür.",
      "success"
    );
  }

  document.getElementById("ic-iptal-btn").hidden = false;
  guncelleIcerikTuru();
}

/**
 * "Yayında" AÇIK + Seçenek B ("Supabase'e Kaydet ve GitHub ile Yayınla"):
 * içerik önce Supabase `taslak_icerikler` tablosuna `yayin_durumu:
 * 'supabase_ve_github'` olarak kaydedilir/güncellenir, ARDINDAN aynı içerik
 * GitHub'a da commit edilir. icerikGitHubaYaz'ın aksine bu satır GitHub'a
 * yazma başarılı olsa bile Supabase'den SİLİNMEZ — bilerek iki yerde birden
 * (kalıcı bir yedek/arama kaydı olarak) tutulur; icerikListesiYukle bu
 * durumu tespit edip aynı içerik için tek bir kart gösterir (bkz. "🗄️
 * Supabase yedeği" rozeti).
 */
async function icerikSupabaseVeGithubaYaz(tur, alan, gizliKod, govde, slug, dosyaYolu, msgEl) {
  const satir = {
    tur,
    baslik: alan.title,
    tarih: alan.date,
    guncelleme_tarihi: alan.guncellemeTarihi || null,
    akademik: alan.akademik === true,
    last_modified_at: alan.lastModifiedAt || null,
    slug,
    dosya_yolu: dosyaYolu,
    venue: alan.venue || null,
    durum: alan.status || null,
    ozet: alan.summary || null,
    link: alan.link || null,
    link_etiket: alan.link_label || null,
    govde,
    onizleme_kod: gizliKod,
    yayin_durumu: "supabase_ve_github",
    yazar_id: alan.yazarId || null,
    yazar_adi: alan.author || null,
    reklam: alan.reklam !== false,
    toc: alan.toc === true,
    pdf_url: alan.pdf_url || null,
    veri_url: alan.veri_url || null,
    // 0023 / wireAdminAdinaTalep) — sunucu tarafındaki tetikleyici
    // admin_onay_durumu / sahip_onay_durumu'nu buna göre otomatik ayarlar.
    // hedefRol 'owner' ise sahip_adina_talep, aksi halde (varsayılan
    // 'admin') admin_adina_talep işaretlenir — ikisi birden asla true olmaz.
    admin_adina_talep: alan.adminAdinaTalep === true && alan.hedefRol !== "owner",
    sahip_adina_talep: alan.adminAdinaTalep === true && alan.hedefRol === "owner",
  };

  let taslakSonuc;
  if (DUZENLENEN_TASLAK_ID) {
    const { data, error } = await supabase
      .from("taslak_icerikler")
      .update(satir)
      .eq("id", DUZENLENEN_TASLAK_ID)
      .select()
      .single();
    if (error) throw new Error(trHata(error));
    taslakSonuc = data;
  } else {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from("taslak_icerikler")
      .insert({ ...satir, created_by: user?.id || null })
      .select()
      .single();
    if (error) throw new Error(trHata(error));
    taslakSonuc = data;
  }

  // Supabase kaydı başarılı — şimdi aynı içerik GitHub'a commit edilir.
  // Burada bir hata olursa Supabase satırı ZATEN kaydedilmiş durumda kalır
  // (kaybolmaz) — kullanıcı "Mevcut İçerikler" listesinden tekrar
  // "Yayınla" deneyebilir, bkz. taslagiYayinla.
  const dosyaIcerigi = dosyaIcerigiOlustur(tur, alan, gizliKod, govde);
  const icerikB64 = b64Encode(dosyaIcerigi);
  const commitMesaji = DUZENLENEN_YOL
    ? `İçerik güncellendi (Supabase yedekli): ${dosyaYolu}`
    : `Yeni içerik eklendi (Supabase yedekli): ${dosyaYolu}`;

  try {
    if (DUZENLENEN_YOL && DUZENLENEN_YOL === dosyaYolu) {
      await ghPutFile(dosyaYolu, icerikB64, commitMesaji, DUZENLENEN_SHA);
    } else {
      const mevcutHedef = await ghGetContents(dosyaYolu).catch(() => null);
      await ghPutFile(dosyaYolu, icerikB64, commitMesaji, mevcutHedef?.sha || null);
      if (DUZENLENEN_YOL && DUZENLENEN_YOL !== dosyaYolu && DUZENLENEN_SHA) {
        await ghDeleteFile(DUZENLENEN_YOL, DUZENLENEN_SHA, `Yeniden adlandırıldı: ${DUZENLENEN_YOL} -> ${dosyaYolu}`);
        await klasorBosaldiysaGitkeepEkle(ustKlasorYolu(DUZENLENEN_YOL));
      }
    }
    await klasordekiGitkeepiTemizle(ustKlasorYolu(dosyaYolu));
  } catch (err) {
    DUZENLENEN_TASLAK_ID = taslakSonuc.id;
    DUZENLENEN_YOL = null;
    DUZENLENEN_SHA = null;
    DUZENLENEN_GIZLI_KOD = gizliKod;
    document.getElementById("ic-iptal-btn").hidden = false;
    showMessage(
      msgEl,
      `Taslak Supabase'e kaydedildi ama GitHub'a yazılamadı: ${trHata(err)}. "Mevcut İçerikler" listesinden tekrar "Yayınla" deneyebilirsin.`,
      "error"
    );
    return;
  }

  DUZENLENEN_GIZLI_KOD = gizliKod;
  // Supabase satırı BİLEREK korunuyor — taslakId hâlâ geçerli, "Sil"
  // artık hem GitHub dosyasını hem bu satırı birlikte silecek (bkz.
  // icerikSil).
  DUZENLENEN_TASLAK_ID = taslakSonuc.id;
  DUZENLENEN_YOL = dosyaYolu;
  DUZENLENEN_SHA = (await ghGetContents(dosyaYolu))?.sha || DUZENLENEN_SHA;
  document.getElementById("ic-iptal-btn").hidden = false;

  showMessage(
    msgEl,
    "İçerik hem Supabase'e (yedek/arama kaydı olarak) kaydedildi hem de GitHub'a commit edildi — 1-2 dakika içinde sitede yayında olacak.",
    "success"
  );
  guncelleIcerikTuru();
}

/* ---------------------------------------------------------------------- */
/* MEVCUT İÇERİKLER LİSTESİ — YÜKLEME, ARAMA, FİLTRELEME                  */
/* ---------------------------------------------------------------------- */
// Son yüklenen tüm içerikler (blog + proje) burada önbelleğe alınır;
// arama/filtre değiştikçe GitHub'a tekrar istek atmadan anında yeniden
// çizilir. Ayrıca kayıt sırasında permalink/kod çakışması kontrolü için
// de kullanılır (bkz. onizlemeKoduCakisiyorMu).
let TUM_ICERIKLER = [];
let LISTE_ARAMA = "";
let LISTE_FILTRE_TUR = "tum"; // 'tum' | 'blog' | 'proje'
let LISTE_FILTRE_DURUM = "tum"; // 'tum' | 'yayinda' | 'gizli'
// CLIENT-SIDE SAYFALAMA — bkz. listeyiYenidenCiz/icerikListesiCiz. Worker
// artık TÜM içeriklerin front-matter'ını değil sadece hafif bir envanteri
// (path/ad/sha) döndürdüğü için (bkz. worker.js panelBaslangicVerisiGetir),
// kart olarak GERÇEKTEN görünen (dolayısıyla front-matter'ı çekilecek)
// öğe sayısını sınırlamak da önemli — bu yüzden liste sayfa başı
// LISTE_SAYFA_BASI kadar öğe gösterir. Arama/filtre/tür sekmesi
// değiştiğinde 1. sayfaya dönülür (bkz. ilgili event handler'lar).
const LISTE_SAYFA_BASI = 12;
let LISTE_SAYFA_BLOG = 1;
let LISTE_SAYFA_PROJE = 1;
let LISTE_KLASOR_GORUNUMU = (() => { try { return localStorage.getItem("gy-klasor-gorunumu") === "1"; } catch { return false; } })();
const KLASOR_ACIK = new Map(); // klasör anahtarı → kullanıcının son açık/kapalı tercihi (yeniden çizimde korunur)

function wireIcerikListe() {
  // "Yenile": sessionStorage önbelleğini TEK istekle tazeleyip listeyi
  // ondan çizer — bkz. panelListeleriniTazele (artık sessionStorage'ı da
  // günceller).
  document.getElementById("ic-liste-yenile-btn").addEventListener("click", async () => {
    await panelListeleriniTazele();
    icerikListesiYukle();
  });

  const aramaEl = document.getElementById("ic-liste-arama");
  const temizleBtn = document.getElementById("ic-liste-arama-temizle");
  aramaEl.addEventListener("input", () => {
    LISTE_ARAMA = aramaEl.value.trim().toLocaleLowerCase("tr");
    temizleBtn.hidden = aramaEl.value === "";
    LISTE_SAYFA_BLOG = 1;
    LISTE_SAYFA_PROJE = 1;
    listeyiYenidenCiz();
  });
  temizleBtn.addEventListener("click", () => {
    aramaEl.value = "";
    LISTE_ARAMA = "";
    temizleBtn.hidden = true;
    LISTE_SAYFA_BLOG = 1;
    LISTE_SAYFA_PROJE = 1;
    listeyiYenidenCiz();
    aramaEl.focus();
  });

  document.querySelectorAll(".gy-tur-sekme").forEach((btn) => {
    btn.addEventListener("click", () => {
      LISTE_FILTRE_TUR = btn.dataset.filtreTur;
      document.querySelectorAll(".gy-tur-sekme").forEach((b) => {
        b.classList.toggle("active", b === btn);
        b.setAttribute("aria-selected", String(b === btn));
      });
      LISTE_SAYFA_BLOG = 1;
      LISTE_SAYFA_PROJE = 1;
      listeyiYenidenCiz();
    });
  });

  document.querySelectorAll(".gy-durum-sekme").forEach((btn) => {
    btn.addEventListener("click", () => {
      LISTE_FILTRE_DURUM = btn.dataset.filtreDurum;
      document.querySelectorAll(".gy-durum-sekme").forEach((b) => {
        b.classList.toggle("active", b === btn);
        b.setAttribute("aria-selected", String(b === btn));
      });
      LISTE_SAYFA_BLOG = 1;
      LISTE_SAYFA_PROJE = 1;
      listeyiYenidenCiz();
    });
  });
}

/**
 * Hem _posts/ hem _projects/ artık alt klasörlenebilir durumda (örn.
 * _posts/2026/... ya da _projects/seyahat/...), ama GitHub Contents API
 * bir klasörü SADECE tek seviye listeler — alt klasörlerin içini görmek
 * için her birine ayrıca istek atmak gerekir. Bu fonksiyon önce verilen
 * kök koleksiyonun (kokKlasor: "_posts" ya da "_projects") doğrudan
 * içeriğini okur; içinde tür=dir olan (yıl ya da özel adlı) girdiler
 * varsa onların içine de ayrıca bakar. Eski, alt klasörleme ÖNCESİ
 * taşınmamış (örn. "_posts/YIL-AY-GUN-slug.md") dosyalar da (varsa) hâlâ
 * listede görünmeye devam eder, geriye dönük uyumluluk için ayrıca bir
 * taşıma/migrasyon ZORUNLU DEĞİLDİR.
 */
/** ESKİ (canlı) sürüm artık kullanılmıyor — bkz. icerikListesiYukle'nin
 * PANEL_VERI önbelleğinden okuyan sürümü ve icerikOzetleriniCikar. Bu
 * fonksiyon, önbellek herhangi bir sebeple boşsa (ör. panel-init hiç
 * başarılı olmadıysa) elle çağrılabilecek bir yedek olarak bırakıldı. */
async function koleksiyonDosyalariniListele(kokKlasor) {
  const kokIcerik = await ghGetContents(kokKlasor).catch(() => []);
  if (!Array.isArray(kokIcerik)) return [];

  const kokDosyalar = kokIcerik.filter((f) => f.type === "file" && f.name.endsWith(".md"));
  const altKlasorler = kokIcerik.filter((f) => f.type === "dir");

  const altKlasorSonuclari = await Promise.all(
    altKlasorler.map((klasor) => ghGetContents(klasor.path).catch(() => []))
  );
  const altKlasorDosyalari = altKlasorSonuclari
    .flat()
    .filter((f) => f && f.type === "file" && f.name.endsWith(".md"));

  return [...kokDosyalar, ...altKlasorDosyalari];
}

/** Bir Supabase `taslak_icerikler` satırını, listeleme/kart çizimi için git dosyalarıyla AYNI şekle (item) çevirir. */
function taslakToItem(row) {
  return {
    path: null,
    sha: null,
    tur: row.tur,
    taslakId: row.id,
    kaynak: "supabase",
    data: {
      title: row.baslik,
      date: row.tarih,
      guncelleme_tarihi: row.guncelleme_tarihi,
      venue: row.venue,
      status: row.durum,
      summary: row.ozet,
      link: row.link,
      link_label: row.link_etiket,
      // BUG FİX: bu alan önceden HER ZAMAN false idi — yani
      // yayin_durumu='sadece_supabase' olan, GERÇEKTEN yayındaki (blog/proje
      // listesinde görünen) bir yazı bile panelin kendi listesinde "Gizli"
      // filtresine düşüyor ve "🔒 Gizli" rozetiyle gösteriliyordu. Sadece
      // 'taslak' durumu (onizleme_kod'a bağlı, blog/proje listesinde hiç
      // görünmeyen gerçek gizli taslak) yayinda:false sayılmalı.
      yayinda: row.yayin_durumu === "sadece_supabase",
      onizleme_kod: row.onizleme_kod,
      slug: row.slug,
      dosya_yolu: row.dosya_yolu,
      yazar_adi: row.yazar_adi,
      yazar_id: row.yazar_id,
      // Gerçek oluşturan — bkz. icerikKendisineMiAit. "Admin adına yayınla"
      // akışında yazar_id hedef admin'i taşıdığından, bu SATIR gerçekten
      // oluşturan (created_by, migration 0013) olmadan editor kendi
      // gönderdiği talebi kendi listesinde göremez/düzenleyemez hâle gelirdi.
      olusturan_id: row.created_by,
      yayin_durumu: row.yayin_durumu,
      // "Admin adına yayınla" onay süreci (bkz. migration 0016) — manager
      // (İçerik Sorumlusu) rolündeki bir kullanıcı bu talebi işaretlediyse
      // dolar; icerikKartiCiz bu alanlara göre onay rozeti/butonu gösterir.
      admin_adina_talep: row.admin_adina_talep,
      admin_onay_durumu: row.admin_onay_durumu,
    },
    body: row.govde || "",
  };
}

async function icerikListesiYukle() {
  const el = document.getElementById("ic-liste");
  if (!GH_BAGLI || !PANEL_VERI) {
    el.innerHTML = '<p class="muted">Önce "GitHub Bağlantısı" sekmesinden bağlantını doğrula.</p>';
    return;
  }

  el.innerHTML = '<p class="muted">Yükleniyor...</p>';
  try {
    // Artık GitHub'a AYRICA istek atmıyor — dosya ENVANTERİ (path/ad/sha,
    // İÇERİKSİZ) zaten PANEL_VERI önbelleğinde (bkz. panelVerisiniYukle ve
    // worker.js'teki panelBaslangicVerisiGetir — Git Trees API notu). Her
    // öğe önce "hafif" (dosya adından türetilmiş başlık) olarak listelenir;
    // GERÇEK front-matter'ı SADECE o öğe ekranda görünür bir sayfaya
    // düştüğünde (bkz. icerikListesiCiz → icerikIcerigiZenginlestir) ya da
    // "Düzenle"ye basıldığında tek tek, sha'ya göre önbellekli şekilde
    // çekilir.
    const postDetaylari = icerikOzetleriniCikar(PANEL_VERI.koleksiyonlar?._posts?.dosyalar || [], "blog");
    const projeDetaylari = icerikOzetleriniCikar(PANEL_VERI.koleksiyonlar?._projects?.dosyalar || [], "proje");
    postDetaylari.forEach((x) => (x.kaynak = "github"));
    projeDetaylari.forEach((x) => (x.kaynak = "github"));

    // Supabase'teki taslakları da getir — tek bir satırın değil ama TÜM
    // sorgunun başarısız olması ihtimaline karşı (ağ hatası, RLS vb.) bu
    // adım GitHub listesini düşürmüyor, sadece taslaklar boş gösteriliyor
    // ve konsola hata yazılıyor.
    let taslaklar = [];
    try {
      const { data, error } = await supabase.from("taslak_icerikler").select("*");
      if (error) throw error;
      taslaklar = data || [];
    } catch (e) {
      console.error("Taslaklar (Supabase) yüklenemedi:", e);
    }
    // "Seçenek B" ile yayınlanan içerikler (yayin_durumu='supabase_ve_github')
    // hem bu Supabase listesinde HEM GitHub dosya listesinde bulunur — aynı
    // içerik için İKİ ayrı kart göstermemek için, dosya_yolu eşleşen bir
    // GitHub öğesi bulunursa Supabase satırı ayrı bir kart olarak
    // eklenmez; bunun yerine GitHub öğesine "supabaseYedek" bilgisi
    // iğnelenir (bkz. icerikKartiCiz'deki "🗄️ Supabase yedeği" rozeti ve
    // icerikSil'deki ikili silme).
    const githubYolHaritasi = new Map();
    [...postDetaylari, ...projeDetaylari].forEach((it) => githubYolHaritasi.set(it.path, it));

    const supaBagimsizTaslaklar = [];
    taslaklar.forEach((row) => {
      if (row.yayin_durumu === "supabase_ve_github") {
        const eslesenGithubOgesi = githubYolHaritasi.get(row.dosya_yolu);
        if (eslesenGithubOgesi) {
          eslesenGithubOgesi.supabaseYedek = true;
          eslesenGithubOgesi.taslakId = row.id;
          eslesenGithubOgesi.data.yazar_adi = eslesenGithubOgesi.data.yazar_adi || row.yazar_adi;
          return;
        }
        // Eşleşen bir GitHub dosyası yoksa (ör. dosya elle silinmiş) yine
        // de kaybolmasın diye normal bir Supabase kartı olarak gösterilir.
      }
      supaBagimsizTaslaklar.push(taslakToItem(row));
    });

    const supaBlog = supaBagimsizTaslaklar.filter((t) => t.tur === "blog");
    const supaProje = supaBagimsizTaslaklar.filter((t) => t.tur === "proje");

    const blogTumu = [...postDetaylari, ...supaBlog].sort((a, b) => (b.data.date || "").localeCompare(a.data.date || ""));
    const projeTumu = [...projeDetaylari, ...supaProje].sort((a, b) => (b.data.date || "").localeCompare(a.data.date || ""));

    TUM_ICERIKLER = [...blogTumu, ...projeTumu];
    // Liste TAMAMEN yeniden kurulduğunda (yeni yükleme/"Yenile"/bir yazma
    // işlemi sonrası) sayfa numaraları da sıfırlanır — aksi halde bir
    // öğe silindikten sonra artık var olmayan bir sayfada kalınabilirdi.
    LISTE_SAYFA_BLOG = 1;
    LISTE_SAYFA_PROJE = 1;
    listeyiYenidenCiz();
  } catch (err) {
    el.innerHTML = `<p class="muted">Liste yüklenemedi: ${escapeHtml(trHata(err))}</p>`;
  }
}

/**
 * PANEL_VERI önbelleğindeki HAFİF dosya girdilerini (path, name, sha —
 * İÇERİK YOK, bkz. worker.js panelBaslangicVerisiGetir "Git Trees API'ye
 * geçiş" notu) listeleme öğelerine çevirir. Ağa HİÇ istek atmaz — bir
 * dosyanın front-matter'ı daha önce (bu sha ile) çekilip sessionStorage'a
 * yazılmışsa oradan zengin olarak, yoksa SADECE dosya adından türetilmiş
 * bir başlıkla ("hafif", bkz. dosyaAdindanHafifBaslikUret) döner. Hafif
 * öğelerin GERÇEK içeriği, o öğe ekranda görünür bir sayfaya düştüğünde
 * (icerikListesiCiz) ya da "Düzenle"ye basıldığında (icerikDuzenlemeyeYukle)
 * icerikIcerigiZenginlestir ile tek tek çekilir.
 */
function icerikOzetleriniCikar(dosyalar, tur) {
  return dosyalar.map((dosya) => {
    const onbellek = icerikIcerigiOnbellektenOku(dosya.sha);
    if (onbellek) {
      const data = { ...onbellek.data };
      // Kart çiziminde ve sahiplik kontrolünde (icerikKendisineMiAit)
      // kullanılan "Yazan:" alanı Supabase taslaklarında yazar_adi, GitHub
      // dosyalarında ise front-matter'daki author alanı olarak tutuluyor —
      // ikisini burada TEK bir alana (yazar_adi) eşitliyoruz.
      if (!data.yazar_adi && data.author) data.yazar_adi = data.author;
      return { path: dosya.path, sha: dosya.sha, tur, data, body: onbellek.body, hafif: false };
    }
    return {
      path: dosya.path,
      sha: dosya.sha,
      tur,
      data: dosyaAdindanHafifBaslikUret(dosya, tur),
      body: "",
      hafif: true,
    };
  });
}

/**
 * Ağa hiç gitmeden, SADECE dosya adından/yolundan bir başlık + (bulunabiliyorsa)
 * bir tarih türetir — hafif liste görünümü içindir (bkz. dosya başındaki not:
 * içerik artık panel-init ile gelmiyor). Blog yazıları her zaman
 * `YYYY-MM-DD-slug.md` biçiminde adlandırıldığı için (bkz.
 * dosyaYoluHesapla) tarih güvenilir biçimde çıkarılabilir; projelerde tarih
 * öneki opsiyonel olduğundan (yilOneki) sadece varsa kullanılır, yoksa
 * klasörün yıl adı (varsa) ya da null döner. Gerçek front-matter'daki
 * `title` alanından FARKLI olabilir — içerik çekildiğinde
 * (icerikIcerigiZenginlestir) gerçek başlıkla/tarihle DEĞİŞTİRİLİR.
 */
function dosyaAdindanHafifBaslikUret(dosya, tur) {
  let ad = dosya.name.replace(/\.md$/i, "");
  let tarih = null;
  const tamTarihEslesme = ad.match(/^(\d{4}-\d{2}-\d{2})-(.+)$/);
  const yilOnekiEslesme = !tamTarihEslesme && ad.match(/^(\d{4})-(.+)$/);
  if (tamTarihEslesme) {
    tarih = tamTarihEslesme[1];
    ad = tamTarihEslesme[2];
  } else if (yilOnekiEslesme) {
    tarih = `${yilOnekiEslesme[1]}-01-01`;
    ad = yilOnekiEslesme[2];
  } else if (dosya.yil) {
    tarih = `${dosya.yil}-01-01`;
  }
  const baslikMetni = ad.replace(/[-_]+/g, " ").trim();
  const baslik = baslikMetni
    ? baslikMetni.charAt(0).toLocaleUpperCase("tr") + baslikMetni.slice(1)
    : dosya.name;
  return { title: baslik, date: tarih };
}

/**
 * Ekranda GÖRÜNÜR bir sayfaya düşen tek bir GitHub öğesinin GERÇEK
 * front-matter'ını tek bir `/contents/<path>` isteğiyle çeker (bkz.
 * ghGetContents), sha'ya göre sessionStorage'a önbellekler (bkz.
 * icerikIcerigiOnbellegeYaz — bu sha bir daha ASLA ağdan tekrar
 * çekilmeyecektir, çünkü içerik değişirse sha da değişir) ve item'ı
 * YERİNDE (aynı referans, kart yeniden çizildiğinde otomatik yansır)
 * günceller. Zaten zenginleştirilmişse (`hafif:false`) ya da GitHub
 * kaynaklı değilse (Supabase taslağı, içeriği zaten satırda geliyor)
 * hiçbir şey yapmaz. Ağ hatası/silinmiş dosya durumunda "okunamadı"
 * rozetiyle işaretler — tek bir bozuk öğe listeyi düşürmez.
 */
async function icerikIcerigiZenginlestir(item) {
  if (!item.hafif || item.kaynak !== "github") return false;
  try {
    const dosya = await ghGetContents(item.path);
    if (!dosya || typeof dosya.content !== "string") throw new Error("İçerik okunamadı.");
    const ham = b64Decode(dosya.content.replace(/\n/g, ""));
    const { data, body } = frontMatterOku(ham);
    if (!data.yazar_adi && data.author) data.yazar_adi = data.author;
    item.data = data;
    item.body = body;
    item.sha = dosya.sha || item.sha;
    item.hafif = false;
    icerikIcerigiOnbellegeYaz(item.sha, data, body);
    return true;
  } catch (err) {
    item.data = { title: `${item.path.split("/").pop()} (okunamadı: ${trHata(err)})` };
    item.body = "";
    item.hafif = false;
    item.okunamadi = true;
    return false;
  }
}

/**
 * Bu öğe giriş yapan kullanıcıya mı ait? Önce (varsa) olusturan_id
 * karşılaştırılır — içeriği GERÇEKTEN oluşturan kişinin id'sidir (Supabase
 * taslaklarında created_by, GitHub'a commit edilen dosyalarda front-matter'a
 * eklenen olusturan_id, bkz. taslakToItem / dosyaIcerigiOlustur). Bu, "admin
 * adına yayınla" akışında yazar_id'den (görünen yazar, hedef admin) BİLEREK
 * farklı tutulur. olusturan_id hiç yoksa yazar_id'ye düşülür (bu alan
 * eklenmeden ÖNCE, admin-adına özelliğinden ÖNCE yazılmış eski içerikler için
 * olusturan_id == yazar_id zaten geçerliydi). yazar_id de yoksa (çok daha
 * eski, hiçbir kimlik alanı taşımayan içerikler) isim eşleşmesine düşülür —
 * TEK amacı editörün KENDİ eski içeriğini erişilemez hâle getirmemektir, bir
 * GÜVENLİK sınırı olarak kullanılmaz (gerçek sunucu taraflı sınır
 * Worker'dadır, bkz. cloudflare worker/github_icerik_yonetim_worker/worker.js).
 */
function icerikKendisineMiAit(item) {
  if (!GIRIS_YAPAN_PROFIL) return false;
  // ÖNCELİK: olusturan_id — içeriği GERÇEKTEN oluşturan kişi. "Admin adına
  // yayınla" akışında yazar_id (görünen yazar) hedef admin'i taşır, GERÇEK
  // oluşturan (editor/manager) DEĞİL — o yüzden editor kendi gönderdiği
  // "admin adına" içeriği (Supabase'te onay beklerken VE GitHub'a
  // yayınlandıktan sonra) hem listesinde görebilmeli hem düzenleyebilmeli/
  // silebilmeli, tıpkı "📁 Klasörler" sekmesinde .gitkeep'in olusturan_id'siyle
  // kendi oluşturduğu klasörleri yönetebilmesi gibi (bkz. klasorKartiCiz).
  if (item.data.olusturan_id) return item.data.olusturan_id === GIRIS_YAPAN_PROFIL.id;
  if (item.data.yazar_id) return item.data.yazar_id === GIRIS_YAPAN_PROFIL.id;
  const kendiAdi = (GIRIS_YAPAN_PROFIL.full_name || GIRIS_YAPAN_PROFIL.email || "").trim().toLocaleLowerCase("tr");
  const itemYazar = (item.data.yazar_adi || item.data.author || "").trim().toLocaleLowerCase("tr");
  return !!kendiAdi && kendiAdi === itemYazar;
}

/**
 * SADECE role='editor' için: üst rollere (manager/admin) ait GİZLİ (yayında
 * olmayan) bir içerik mi? Editör böyle bir içeriği listede hiç görmemeli.
 * Yayındaki (herkese açık) içerikler bu kısıtın dışındadır — onlar zaten
 * sitede herkese görünür, editör sadece onları DÜZENLEYEMEZ/SİLEMEZ (bkz.
 * icerikKartiCiz'deki ayrı kontrol). manager/admin bu fonksiyondan hiç
 * etkilenmez (her zaman false döner).
 *
 * Supabase kaynaklı taslaklar için bu zaten veritabanı seviyesinde de
 * (RLS, bkz. migration 0018) uygulanıyor — sorgu hiç dönmüyor. Buradaki
 * kontrol asıl olarak GitHub'a eskiden "yayinda: false" ile commit edilmiş,
 * artık üretilmeyen ama depoda kalmış olabilecek dosyalar İÇİNDİR (RLS
 * bunları kapsayamaz, git geçmişi Supabase dışıdır).
 */
function icerikEditoreKapaliMi(item) {
  if (GIRIS_YAPAN_PROFIL?.role !== "editor") return false;
  const yayinda = item.data.yayinda !== false;
  if (yayinda) return false;
  return !icerikKendisineMiAit(item);
}

/** Bir içerik öğesinin arama kutusu, tür sekmesi ve durum sekmesiyle eşleşip eşleşmediğini kontrol eder. */
function icerikFiltreyeUyuyorMu(item) {
  if (icerikEditoreKapaliMi(item)) return false;
  if (LISTE_FILTRE_TUR !== "tum" && item.tur !== LISTE_FILTRE_TUR) return false;

  const yayinda = item.data.yayinda !== false;
  if (LISTE_FILTRE_DURUM === "yayinda" && !yayinda) return false;
  if (LISTE_FILTRE_DURUM === "gizli" && yayinda) return false;

  if (LISTE_ARAMA) {
    // Başlık, dosya yolu, özet, venue, YAZAR ADI ve İÇERİK GÖVDESİ (metin
    // ici tam arama) — item.body her zaman zaten yüklenmiş durumda
    // (GitHub öğeleri için icerikOzetiGetir, Supabase taslakları için
    // taslakToItem tarafından doldurulur), bu yüzden ekstra bir istek
    // atmadan anında aranabilir.
    const aranan = [
      item.data.title,
      item.path || item.data.dosya_yolu,
      item.data.summary,
      item.data.venue,
      item.data.yazar_adi,
      item.body,
    ]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase("tr");
    if (!aranan.includes(LISTE_ARAMA)) return false;
  }

  return true;
}

/** Arama kutusuyla eşleşen kısmı vurgular. Vurgulama ham metin üzerinde bulunur, HTML'e yazılacak parçalar ayrı ayrı escape edilir. */
function metniVurgula(metin) {
  const ham = metin || "";
  if (!LISTE_ARAMA) return escapeHtml(ham);

  const idx = ham.toLocaleLowerCase("tr").indexOf(LISTE_ARAMA);
  if (idx === -1) return escapeHtml(ham);

  const once = ham.slice(0, idx);
  const eslesen = ham.slice(idx, idx + LISTE_ARAMA.length);
  const sonra = ham.slice(idx + LISTE_ARAMA.length);
  return `${escapeHtml(once)}<span class="gy-vurgu">${escapeHtml(eslesen)}</span>${escapeHtml(sonra)}`;
}

/** Kaydedilecek gizli kodun, aynı türde BAŞKA bir içerikte (GitHub'da ya da Supabase'de) zaten kullanılıp kullanılmadığını kontrol eder. */
function onizlemeKoduCakisiyorMu(tur, gizliKod, haricAnahtar) {
  return TUM_ICERIKLER.some(
    (item) =>
      item.tur === tur &&
      itemAnahtari(item) !== haricAnahtar &&
      icerikGizliKoduBul(item.data) === gizliKod
  );
}

function listeyiYenidenCiz() {
  const el = document.getElementById("ic-liste");
  const sonucYokEl = document.getElementById("ic-liste-sonuc-yok");

  if (TUM_ICERIKLER.length === 0) {
    el.innerHTML = '<p class="muted">Henüz yüklenmedi.</p>';
    sonucYokEl.hidden = true;
    return;
  }

  const filtrelenmis = TUM_ICERIKLER.filter(icerikFiltreyeUyuyorMu);
  const postlar = filtrelenmis.filter((i) => i.tur === "blog");
  const projeler = filtrelenmis.filter((i) => i.tur === "proje");

  el.innerHTML = "";
  sonucYokEl.hidden = filtrelenmis.length !== 0;

  // Görünüm anahtarı: Düz liste (sayfalı) ↔ Klasör görünümü (alt klasörler iç içe, tüm yazılar altında)
  const gorunumBar = document.createElement("div");
  gorunumBar.className = "gy-gorunum-bar";
  const gorunumBtn = document.createElement("button");
  gorunumBtn.type = "button";
  gorunumBtn.className = "gy-sayfalama-btn";
  gorunumBtn.setAttribute("aria-pressed", String(LISTE_KLASOR_GORUNUMU));
  gorunumBtn.textContent = LISTE_KLASOR_GORUNUMU ? "📄 Düz liste görünümü" : "🗂 Klasör görünümü";
  gorunumBtn.addEventListener("click", () => {
    LISTE_KLASOR_GORUNUMU = !LISTE_KLASOR_GORUNUMU;
    try { localStorage.setItem("gy-klasor-gorunumu", LISTE_KLASOR_GORUNUMU ? "1" : "0"); } catch { /* depolama kapalı olabilir */ }
    listeyiYenidenCiz();
  });
  gorunumBar.appendChild(gorunumBtn);
  el.appendChild(gorunumBar);

  const ciz = LISTE_KLASOR_GORUNUMU ? icerikKlasorAgaciCiz : icerikListesiCiz;
  if (LISTE_FILTRE_TUR !== "proje") el.appendChild(ciz("Blog Yazıları", postlar, "blog"));
  if (LISTE_FILTRE_TUR !== "blog") el.appendChild(ciz("Akademik Projeler", projeler, "proje"));
}


/**
 * Klasör görünümü: _posts/ ve _projects/ altındaki TÜM alt klasörleri iç içe açılır-kapanır gruplar olarak gösterir;
 * her yazı kendi klasörünün altında listelenir. Yolu olmayan (yalnızca Supabase'te duran) taslaklar "Taslaklar" grubunda toplanır.
 * Bir grup açılınca içindeki "hafif" GitHub öğeleri (yalnız envanter) o anda zenginleştirilir → gereksiz GitHub isteği atılmaz.
 */
function icerikKlasorAgaciCiz(baslik, liste, tur) {
  const wrap = document.createElement("div");
  if (liste.length === 0) return wrap;
  const h = document.createElement("div");
  h.className = "gy-liste-baslik";
  h.innerHTML = `${escapeHtml(baslik)} <span class="gy-liste-baslik-sayac">${liste.length}</span>`;
  wrap.appendChild(h);

  const kok = { ad: "", alt: new Map(), ogeler: [] };
  const kokKlasor = tur === "blog" ? "_posts" : "_projects";
  for (const item of liste) {
    let dugum = kok;
    if (!item.path) {
      if (!kok.alt.has("\u0000taslak")) kok.alt.set("\u0000taslak", { ad: "✏️ Taslaklar (yayınlanmamış)", alt: new Map(), ogeler: [] });
      dugum = kok.alt.get("\u0000taslak");
    } else {
      const parcalar = item.path.split("/").slice(0, -1).filter((x) => x && x !== kokKlasor);
      for (const p of parcalar) {
        if (!dugum.alt.has(p)) dugum.alt.set(p, { ad: `📁 ${p}`, alt: new Map(), ogeler: [] });
        dugum = dugum.alt.get(p);
      }
    }
    dugum.ogeler.push(item);
  }
  const say = (d) => d.ogeler.length + [...d.alt.values()].reduce((a, c) => a + say(c), 0);
  const aramaVar = !!(typeof LISTE_ARAMA === "string" && LISTE_ARAMA.trim());
  const dugumCiz = (d, derinlik, hedef, anahtar = tur) => {
    const gruplar = [...d.alt.entries()].sort((x, y) => x[0].localeCompare(y[0], "tr", { numeric: true }));
    for (const [ad, c] of gruplar) {
      const k = `${anahtar}/${ad}`;
      const det = document.createElement("details");
      det.className = "gy-klasor-grup";
      det.open = aramaVar || (KLASOR_ACIK.has(k) ? KLASOR_ACIK.get(k) : derinlik === 0 && gruplar.length <= 6);
      const sum = document.createElement("summary");
      sum.textContent = `${c.ad} (${say(c)})`;
      det.appendChild(sum);
      const icerik = document.createElement("div");
      icerik.className = "gy-klasor-icerik";
      det.appendChild(icerik);
      let cizildi = false;
      const doldur = () => {
        if (cizildi) return;
        cizildi = true;
        dugumCiz(c, derinlik + 1, icerik, k);
      };
      if (det.open) doldur();
      det.addEventListener("toggle", () => { KLASOR_ACIK.set(k, det.open); if (det.open) doldur(); });
      hedef.appendChild(det);
    }
    const sirali = [...d.ogeler].sort((x, y) => String(y.data?.date || "").localeCompare(String(x.data?.date || "")));
    sirali.forEach((item) => hedef.appendChild(icerikKartiCiz(item, tur)));
    const hafifler = sirali.filter((it) => it.hafif && it.kaynak === "github");
    if (hafifler.length) Promise.all(hafifler.map((it) => icerikIcerigiZenginlestir(it))).then(() => { if (LISTE_KLASOR_GORUNUMU) listeyiYenidenCiz(); });
  };
  const govde = document.createElement("div");
  govde.className = "gy-klasor-agaci";
  dugumCiz(kok, 0, govde);
  wrap.appendChild(govde);
  return wrap;
}

function icerikListesiCiz(baslik, liste, tur) {
  const wrap = document.createElement("div");
  if (liste.length === 0) return wrap; // filtre bu türde sonuç bırakmadıysa başlığı bile gösterme.

  const h = document.createElement("div");
  h.className = "gy-liste-baslik";
  h.innerHTML = `${escapeHtml(baslik)} <span class="gy-liste-baslik-sayac">${liste.length}</span>`;
  wrap.appendChild(h);

  // CLIENT-SIDE SAYFALAMA (sayfa başı LISTE_SAYFA_BASI öğe) — bkz. dosya
  // başındaki not: Worker artık her öğenin front-matter'ını değil sadece
  // hafif bir envanteri döndürüyor, bu yüzden EKRANDA GERÇEKTEN görünen
  // (dolayısıyla içeriği tek tek çekilecek) öğe sayısını sınırlamak da
  // Worker/GitHub isteklerini azaltmanın bir parçası.
  const sayfaNo = tur === "blog" ? LISTE_SAYFA_BLOG : LISTE_SAYFA_PROJE;
  const toplamSayfa = Math.max(1, Math.ceil(liste.length / LISTE_SAYFA_BASI));
  const guvenliSayfaNo = Math.min(Math.max(1, sayfaNo), toplamSayfa);
  if (guvenliSayfaNo !== sayfaNo) {
    if (tur === "blog") LISTE_SAYFA_BLOG = guvenliSayfaNo;
    else LISTE_SAYFA_PROJE = guvenliSayfaNo;
  }
  const baslangicIndeksi = (guvenliSayfaNo - 1) * LISTE_SAYFA_BASI;
  const sayfaOgeleri = liste.slice(baslangicIndeksi, baslangicIndeksi + LISTE_SAYFA_BASI);

  sayfaOgeleri.forEach((item) => wrap.appendChild(icerikKartiCiz(item, tur)));

  if (toplamSayfa > 1) {
    wrap.appendChild(sayfalamaCubuguCiz(tur, guvenliSayfaNo, toplamSayfa));
  }

  // Sadece BU SAYFADA görünen, henüz içeriği çekilmemiş ("hafif") GitHub
  // öğelerini PARALEL olarak zenginleştir (bkz. icerikIcerigiZenginlestir)
  // — sayfa dışındaki diğer onlarca/yüzlerce öğe için HİÇBİR istek
  // atılmaz. Tamamlandığında, kullanıcı bu arada başka bir sayfaya/filtreye
  // geçmediyse listeyi (dolayısıyla bu görünümü, artık zengin veriyle)
  // yeniden çizer.
  const zenginlestirilecekler = sayfaOgeleri.filter((it) => it.hafif && it.kaynak === "github");
  if (zenginlestirilecekler.length > 0) {
    Promise.all(zenginlestirilecekler.map((it) => icerikIcerigiZenginlestir(it))).then(() => {
      const halaAyniSayfaMi = (tur === "blog" ? LISTE_SAYFA_BLOG : LISTE_SAYFA_PROJE) === guvenliSayfaNo;
      if (halaAyniSayfaMi) listeyiYenidenCiz();
    });
  }

  return wrap;
}

/** "Önceki / Sayfa X / Y / Sonraki" sayfalama çubuğu — bkz. icerikListesiCiz. */
function sayfalamaCubuguCiz(tur, sayfaNo, toplamSayfa) {
  const cubuk = document.createElement("div");
  cubuk.className = "gy-sayfalama";

  const git = (yeniSayfa) => {
    if (tur === "blog") LISTE_SAYFA_BLOG = yeniSayfa;
    else LISTE_SAYFA_PROJE = yeniSayfa;
    listeyiYenidenCiz();
    document.getElementById("ic-liste")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const oncekiBtn = document.createElement("button");
  oncekiBtn.type = "button";
  oncekiBtn.className = "gy-sayfalama-btn";
  oncekiBtn.textContent = "‹ Önceki";
  oncekiBtn.disabled = sayfaNo <= 1;
  oncekiBtn.addEventListener("click", () => git(Math.max(1, sayfaNo - 1)));

  const gosterge = document.createElement("span");
  gosterge.className = "gy-sayfalama-gosterge";
  gosterge.textContent = `Sayfa ${sayfaNo} / ${toplamSayfa}`;

  const sonrakiBtn = document.createElement("button");
  sonrakiBtn.type = "button";
  sonrakiBtn.className = "gy-sayfalama-btn";
  sonrakiBtn.textContent = "Sonraki ›";
  sonrakiBtn.disabled = sayfaNo >= toplamSayfa;
  sonrakiBtn.addEventListener("click", () => git(Math.min(toplamSayfa, sayfaNo + 1)));

  cubuk.appendChild(oncekiBtn);
  cubuk.appendChild(gosterge);
  cubuk.appendChild(sonrakiBtn);
  return cubuk;
}

function icerikKartiCiz(item, tur) {
  const kart = document.createElement("div");
  kart.className = "gy-icerik-kart";

  if (item.okunamadi) {
    // Dosya içeriği okunamadı (silinmiş/ağ hatası) — sadece dosya yolunu
    // ve ("editor" rolü kendisine ait olmayan bir dosya için hariç) "Sil"
    // seçeneğini gösteriyoruz; "Düzenle" anlamsız olur çünkü form
    // doldurulacak içerik/başlık verisi yok. Yazar bilgisi okunamadığı
    // için (front-matter parse edilemedi) editor için varsayılan "kendisine
    // ait değil" sayılır — bkz. icerikKendisineMiAit.
    const editorKisitliMi = GIRIS_YAPAN_PROFIL?.role === "editor" && !icerikKendisineMiAit(item);
    // bkz. migration 0053 — Düzenle burada zaten yok (içerik okunamadığı
    // için form doldurulamaz), ama Sil için AYNI "yazi_silme" kontrolü.
    const silGosterilsinMi = !editorKisitliMi && ozellikErisimVarMiClient("yazi_silme");
    kart.innerHTML = `
      <div class="gy-icerik-kart-bilgi">
        <div class="gy-icerik-kart-baslik">${metniVurgula(item.data.title)}<span class="gy-rozet gy-rozet--gizli">Hata</span></div>
        <div class="gy-icerik-kart-meta">${metniVurgula(item.path)}</div>
      </div>
      <div class="gy-icerik-kart-aksiyonlar">
        ${silGosterilsinMi ? '<button type="button" class="gy-sil-btn">Sil</button>' : ""}
      </div>
    `;
    kart.querySelector(".gy-sil-btn")?.addEventListener("click", () => icerikSil(item));
    return kart;
  }

  const yayinda = item.data.yayinda !== false; // alan hiç yoksa yayında sayılır
  const sadeceSupabaseYayinda = item.kaynak === "supabase" && item.data.yayin_durumu === "sadece_supabase";
  // "hafif" öğe: içeriği henüz çekilmedi, başlık SADECE dosya adından
  // türetildi (bkz. dosyaAdindanHafifBaslikUret) — gerçek başlık/durum bir
  // an içinde (icerikIcerigiZenginlestir tamamlanınca) yerini alacak.
  const hafifRozet = item.hafif
    ? '<span class="gy-rozet" title="Gerçek başlık/durum yükleniyor…">⏳ Önizleme</span>'
    : "";
  const rozet = item.hafif
    ? ""
    : yayinda
    ? '<span class="gy-rozet gy-rozet--yayinda">Yayında</span>'
    : '<span class="gy-rozet gy-rozet--gizli">Gizli</span>';
  const kaynakRozet =
    item.kaynak === "supabase"
      ? sadeceSupabaseYayinda
        ? `<span class="gy-rozet gy-rozet--yayinda" title="Bu içerik GERÇEKTEN yayında (blog/proje listesinde görünür) ama GitHub'a hiç commit edilmedi, kalıcı olarak sadece Supabase'te duruyor.">🅲️ Sadece Supabase</span>`
        : `<span class="gy-rozet gy-rozet--gizli" title="Bu içerik GitHub'a hiç commit edilmedi, sadece Supabase'te (gizli taslak olarak) duruyor.">Supabase</span>`
      : !yayinda
      ? `<span class="gy-rozet gy-rozet--gizli" title="Bu içerik &quot;yayinda: false&quot; olarak GitHub'a commit edilmiş durumda (eski yöntem) — reponun git geçmişinde duruyor, sadece linki paylaşılmadığı sürece gizli.">GitHub (gizli commit)</span>`
      : "";
  const supabaseYedekRozet = item.supabaseYedek
    ? `<span class="gy-rozet gy-rozet--gizli" title="Bu içeriğin GitHub'daki hâlinin yanında Supabase'te de bir yedek/arama kaydı var (Seçenek B ile yayınlandı).">🗄️ Supabase yedeği</span>`
    : "";
  // "Admin adına yayınla" onay rozeti (bkz. migration 0016/0026 ve
  // wireAdminAdinaTalep). Onay/red yetkisi SADECE adına yazılan admin'in
  // kendisinde ya da owner'da olduğu için (migration 0026) tooltip metni de
  // bunu netleştiriyor.
  const ONAY_ROZET = {
    beklemede: '<span class="gy-rozet gy-rozet--gizli" title="Bu içerik Admin adına yayınlanmak üzere hazırlandı; sadece o adına yazılan admin ya da Site Sahibi onaylayabilir.">⏳ Admin onayı bekliyor</span>',
    onaylandi: '<span class="gy-rozet gy-rozet--yayinda" title="Adına yazıldığı admin (ya da Site Sahibi) bu içeriği kendi adına yayınlanması için onayladı.">✅ Admin onayladı</span>',
    reddedildi: '<span class="gy-rozet gy-rozet--gizli" title="Adına yazıldığı admin (ya da Site Sahibi) bu içeriğin kendi adına yayınlanma talebini reddetti.">❌ Admin reddetti</span>',
  };
  const onayRozet = item.data.admin_adina_talep ? ONAY_ROZET[item.data.admin_onay_durumu] || "" : "";
  // "Site Sahibi adına yayınla" onay rozeti (bkz. migration 0023 § A).
  const SAHIP_ONAY_ROZET = {
    beklemede: '<span class="gy-rozet gy-rozet--gizli" id="' + `gy-sahip-oy-${item.taslakId}` + '" title="Bu içerik Site Sahibi adına yayınlanmak üzere hazırlandı; Site Sahibi onayı YA DA adminlerin mutlak çoğunluğunun onay oyu bekleniyor.">⏳ Site Sahibi onayı bekliyor</span>',
    onaylandi: '<span class="gy-rozet gy-rozet--yayinda" title="Site Sahibi (ya da adminlerin mutlak çoğunluğu) bu içeriği kendi adına yayınlanması için onayladı.">✅ Site Sahibi onayladı</span>',
    reddedildi: '<span class="gy-rozet gy-rozet--gizli" title="Site Sahibi (ya da adminlerin mutlak çoğunluğu) bu içeriğin kendi adına yayınlanma talebini reddetti.">❌ Site Sahibi reddetti</span>',
  };
  const sahipOnayRozet = item.data.sahip_adina_talep ? SAHIP_ONAY_ROZET[item.data.sahip_onay_durumu] || "" : "";
  const ozet = item.data.summary
    ? `<div class="gy-icerik-kart-ozet">${metniVurgula(item.data.summary)}</div>`
    : "";
  const yazarSatiri = item.data.yazar_adi
    ? `<span class="gy-icerik-kart-yazar"> · Yazan: ${metniVurgula(item.data.yazar_adi)}</span>`
    : "";

  // Sadece Supabase'te GERÇEKTEN yayındaki bir yazının linki gizli bir kod
  // DEĞİLDİR — herkese açık slug'ıyla /icerik/supabase-yazi.html sayfasında
  // görünür (bkz. icerik/supabase-yazi.md). Diğer tüm durumlarda (gizli
  // taslak, ya da eski yöntemle "yayinda:false" commit edilmiş GitHub
  // dosyası) link, tahmin edilemez bir kod gerektiren /onizleme/ sayfasıdır.
  let onizlemeLink;
  if (sadeceSupabaseYayinda && item.data.slug) {
    onizlemeLink = `${location.origin}/icerik/supabase-yazi.html?tur=${tur}&slug=${encodeURIComponent(item.data.slug)}`;
  } else {
    const gizliKod = icerikGizliKoduBul(item.data);
    onizlemeLink = gizliKod ? `${location.origin}/onizleme/?tur=${tur}&kod=${encodeURIComponent(gizliKod)}` : null;
  }

  // Hızlı yayın-durumu aksiyonu:
  //  - Supabase'teki GİZLİ bir taslaksa: "Yayınla" (GitHub'a commit eder, taslak satırı silinir).
  //  - Supabase'te SADECE Supabase'te (zaten) yayındaysa: "GitHub'a da Aktar" (içerik yayında
  //    kalır, ekstra olarak GitHub'a da commit edilir — "Seçenek B" durumuna geçer).
  //  - GitHub'da yayındaysa: "Yayından Kaldır" (Supabase'e taşır, GitHub dosyası silinir).
  //  - GitHub'da ama "gizli" (eski sistemden kalma, bkz. dosya başındaki not): "Supabase'e Taşı"
  //    (aynı işlemi yapar — GitHub'daki dosya artık bu yeni sistemde bulunmaması gereken bir
  //    yerde durduğu için Supabase'e taşınır).
  let durumBtn;
  // "Admin adına" talebin hedefi bu kişi mi (yazar_id === giriş yapan) YA DA
  // Site Sahibi (owner) mi? — migration 0026 ile onay/red yetkisi HERHANGİ
  // bir admin'den, SADECE hedef admin + owner'a daraltıldı. Bu değişken hem
  // yayınlama kilidinde hem Onayla/Reddet butonlarının gösteriminde
  // kullanılıyor.
  const hedefAdminVeyaOwnerMi =
    GIRIS_YAPAN_PROFIL?.role === "owner" ||
    (GIRIS_YAPAN_PROFIL?.role === "admin" && !!item.data.yazar_id && GIRIS_YAPAN_PROFIL?.id === item.data.yazar_id);
  // MİGRATION 0028 § C: "admin adına" (admin_adina_talep) YA DA "Site
  // Sahibi adına" (sahip_adina_talep) işaretli bir taslakta, hedef admin/
  // owner ve içeriği GERÇEKTEN oluşturan (icerikKendisineMiAit) kişi
  // DIŞINDAKİ hiçbir admin artık bu satırı düzenleyemez/silemez/yayın
  // durumunu değiştiremez — veritabanı tarafı (taslak_update_own_or_admin/
  // taslak_delete_own_or_admin RLS politikaları, migration 0028) zaten bunu
  // reddeder, burada da Düzenle/Sil/Yayınla butonlarını gizleyerek
  // kullanıcıyı reddedilecek bir işlemi denemekten önceden caydırıyoruz.
  // owner bu kısıttan HER ZAMAN muaf (hedefAdminVeyaOwnerMi zaten owner'ı
  // kapsıyor).
  const digerAdminErisimEngelliMi =
    GIRIS_YAPAN_PROFIL?.role === "admin" &&
    (item.data.admin_adina_talep || item.data.sahip_adina_talep) &&
    !hedefAdminVeyaOwnerMi &&
    !icerikKendisineMiAit(item);
  // Admin onayı bekleyen/reddedilmiş bir "admin adına" talebi, hedef admin
  // ya da owner OLMAYAN biri gerçekten yayına alamaz — düğme devre dışı
  // bırakılıp sebebi title'da gösteriliyor (bkz. migration 0026'daki DB
  // tetikleyicisi zaten aynı kuralı zorunlu kılıyor, bu sadece kullanıcıyı
  // önceden bilgilendiren bir kolaylık katmanı).
  const onayEksikDegilMi =
    item.data.admin_adina_talep &&
    item.data.admin_onay_durumu !== "onaylandi" &&
    !hedefAdminVeyaOwnerMi;
  const kilitliOznitelik = onayEksikDegilMi
    ? `disabled title="Bu içerik, adına yazıldığı admin ${item.data.admin_onay_durumu === "reddedildi" ? "reddettiği için" : "onayı (ya da Site Sahibi onayı) bekleniyor olduğu için"} henüz yayınlanamaz."`
    : digerAdminErisimEngelliMi
    ? `disabled title="Bu içerik ${item.data.sahip_adina_talep ? "Site Sahibi" : "başka bir admin"} adına yayınlandı/talep edildi — sadece o kişi ya da Site Sahibi yayın durumunu değiştirebilir."`
    : "";
  if (item.kaynak === "supabase" && sadeceSupabaseYayinda) {
    durumBtn = `<button type="button" class="gy-durum-degistir-btn gy-durum-degistir-btn--yayinla" data-hedef="yayinla" ${kilitliOznitelik}>GitHub'a da Aktar</button>`;
  } else if (item.kaynak === "supabase") {
    durumBtn = `<button type="button" class="gy-durum-degistir-btn gy-durum-degistir-btn--yayinla" data-hedef="yayinla" ${kilitliOznitelik}>Yayınla</button>`;
  } else if (yayinda) {
    durumBtn = '<button type="button" class="gy-durum-degistir-btn" data-hedef="gizle">Yayından Kaldır</button>';
  } else {
    durumBtn = '<button type="button" class="gy-durum-degistir-btn gy-durum-degistir-btn--yayinla" data-hedef="tasi">Supabase\'e Taşı</button>';
  }
  // SADECE bu içeriğin adına yazıldığı hedef admin ya da owner, "admin
  // adına" onay bekleyen bir talebi burada doğrudan onaylayabilir/
  // reddedebilir (migration 0026) — başka bir admin bu butonları GÖRMEZ.
  const onayBtns =
    hedefAdminVeyaOwnerMi &&
    item.data.admin_adina_talep &&
    item.data.admin_onay_durumu === "beklemede"
      ? `<button type="button" class="gy-onay-btn" data-onay="1">✅ Onayla</button>
         <button type="button" class="gy-onay-btn gy-onay-btn--red" data-onay="0">❌ Reddet</button>`
      : "";
  // "Site Sahibi adına" onay bekleyen bir talep için İKİ FARKLI aksiyon
  // seti var (bkz. migration 0023 § A):
  //   - owner ise: tek başına Onayla/Reddet (sahip_taslak_onayla RPC'si).
  //   - sıradan admin ise (owner DEĞİL): Onay Ver/Red Ver OYU (adminlerin
  //     MUTLAK ÇOĞUNLUĞU sağlanınca sunucu otomatik sonuçlandırır, bkz.
  //     admin_sahip_talebi_oy_kullan RPC'si) — tek bir adminin oyu tek
  //     başına yeterli DEĞİLDİR, bu yüzden buton metni kasıtlı olarak
  //     "Onayla" değil "Onay Ver" diyor.
  const sahipOnayBtns =
    item.data.sahip_adina_talep && item.data.sahip_onay_durumu === "beklemede"
      ? GIRIS_YAPAN_PROFIL?.role === "owner"
        ? `<button type="button" class="gy-onay-btn gy-sahip-onay-btn" data-onay="1">✅ Onayla (Site Sahibi)</button>
           <button type="button" class="gy-onay-btn gy-onay-btn--red gy-sahip-onay-btn" data-onay="0">❌ Reddet (Site Sahibi)</button>`
        : GIRIS_YAPAN_PROFIL?.role === "admin"
          ? `<button type="button" class="gy-onay-btn gy-sahip-oy-btn" data-oy="onay">👍 Onay Ver</button>
             <button type="button" class="gy-onay-btn gy-onay-btn--red gy-sahip-oy-btn" data-oy="red">👎 Red Ver</button>`
          : ""
      : "";
  const linkBtn = onizlemeLink
    ? `<button type="button" class="gy-link-kopyala-mini-btn" title="${escapeHtml(onizlemeLink)}">🔗 Linki Kopyala</button>`
    : "";

  const yolGoster = item.kaynak === "supabase" ? item.data.dosya_yolu || "(henüz GitHub'a commit edilmedi)" : item.path;

  // İçerik editörü (role='editor') kendisine ait OLMAYAN bir içeriği (ör.
  // içerik sorumlusunun ya da admin'in yayındaki bir yazısını) DÜZENLEYEMEZ
  // / SİLEMEZ / yayın durumunu DEĞİŞTİREMEZ — sadece görebilir (yayındaysa).
  // Gerçek sınır Supabase RLS'i (migration 0014/0018) ve Worker'dadır (bkz.
  // cloudflare worker/github_icerik_yonetim_worker/worker.js); bu sadece
  // butonları önceden gizleyerek kullanıcıyı zaten reddedilecek bir isteği
  // denemekten caydıran bir kolaylık katmanıdır.
  const editorKisitliMi = GIRIS_YAPAN_PROFIL?.role === "editor" && !icerikKendisineMiAit(item);
  // MİGRATION 0028 § C: editor kısıtına ek olarak, "admin adına"/"Site
  // Sahibi adına" işaretli bir taslakta hedef/owner/oluşturan DIŞINDAKİ bir
  // admin de artık Düzenle/Sil butonlarını GÖRMEZ (bkz. digerAdminErisimEngelliMi
  // yukarıda) — gerçek sınır yine Supabase RLS'idir (migration 0028).
  //
  // YETKİ AYARLARI (migration 0053) — owner panelden Düzenle ve Sil'i
  // BİRBİRİNDEN BAĞIMSIZ kapatmış olabilir (bkz. OZELLIK_KATALOGU
  // "yazi_duzenleme"/"yazi_silme"). Bu kontrol yukarıdaki sahiplik
  // kontrollerinin ÜZERİNE eklenir — ikisi de geçerli olmalı ki buton
  // görünsün. ozellikErisimVarMiClient owner için hep true döner (bkz. o
  // fonksiyonun init()'te owner'ı hiç sorgulamaması), bu yüzden owner
  // burada hiç etkilenmez.
  const digerErisimEngeli = editorKisitliMi || digerAdminErisimEngelliMi;
  const duzenleGosterilsinMi = !digerErisimEngeli && ozellikErisimVarMiClient("yazi_duzenleme");
  const silGosterilsinMi = !digerErisimEngeli && ozellikErisimVarMiClient("yazi_silme");
  const duzenleSilBtnleri =
    (duzenleGosterilsinMi ? '<button type="button" class="gy-duzenle-btn">Düzenle</button>' : "") +
    (silGosterilsinMi ? '<button type="button" class="gy-sil-btn">Sil</button>' : "");

  kart.innerHTML = `
    <div class="gy-icerik-kart-bilgi">
      <div class="gy-icerik-kart-baslik">${metniVurgula(item.data.title || yolGoster)}${hafifRozet}${rozet}${kaynakRozet}${supabaseYedekRozet}${onayRozet}${sahipOnayRozet}</div>
      <div class="gy-icerik-kart-meta">${escapeHtml(item.data.date || "")} · ${metniVurgula(yolGoster)}${yazarSatiri}</div>
      ${ozet}
    </div>
    <div class="gy-icerik-kart-aksiyonlar">
      ${onayBtns}
      ${sahipOnayBtns}
      ${editorKisitliMi ? "" : durumBtn}
      ${linkBtn}
      ${duzenleSilBtnleri}
    </div>
  `;
  kart.querySelector(".gy-duzenle-btn")?.addEventListener("click", () => icerikDuzenlemeyeYukle(item, tur));
  kart.querySelector(".gy-sil-btn")?.addEventListener("click", () => icerikSil(item));
  kart.querySelector(".gy-durum-degistir-btn")?.addEventListener("click", (e) => {
    if (e.currentTarget.disabled) return;
    if (item.kaynak === "supabase") {
      taslagiYayinla(item, tur, e.currentTarget);
    } else {
      gitDenTaslagaTasi(item, tur, e.currentTarget);
    }
  });
  kart.querySelectorAll(".gy-onay-btn:not(.gy-sahip-onay-btn):not(.gy-sahip-oy-btn)").forEach((btn) => {
    btn.addEventListener("click", (e) => adminTaslakOnayla(item, tur, e.currentTarget.dataset.onay === "1", e.currentTarget));
  });
  kart.querySelectorAll(".gy-sahip-onay-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => sahipTaslakOnayla(item, tur, e.currentTarget.dataset.onay === "1", e.currentTarget));
  });
  kart.querySelectorAll(".gy-sahip-oy-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => sahipTalebineOyVer(item, tur, e.currentTarget.dataset.oy, e.currentTarget));
  });
  // "Site Sahibi onayı bekliyor" rozetindeki metni, mevcut oy durumunu
  // (X/Y admin onayladı) göstermek için zenginleştir — sadece admin/owner
  // görebilir (sahip_onay_durumu_getir RPC'si zaten is_admin() zorunlu
  // kılıyor, bkz. migration 0023 § A.6), bu yüzden diğer roller için
  // sessizce atlanıyor.
  if (
    item.data.sahip_adina_talep &&
    item.data.sahip_onay_durumu === "beklemede" &&
    (GIRIS_YAPAN_PROFIL?.role === "admin" || GIRIS_YAPAN_PROFIL?.role === "owner") &&
    item.taslakId
  ) {
    supabase
      .rpc("sahip_onay_durumu_getir", { p_taslak_id: item.taslakId })
      .then(({ data, error }) => {
        if (error || !data?.[0]) return;
        const { onay_sayisi, red_sayisi, gerekli_oy_sayisi } = data[0];
        const rozetEl = kart.querySelector(`#gy-sahip-oy-${item.taslakId}`);
        if (rozetEl) {
          rozetEl.textContent = `⏳ Site Sahibi onayı bekliyor (${onay_sayisi} onay / ${red_sayisi} red — gerekli: ${gerekli_oy_sayisi})`;
        }
      })
      .catch(() => {});
  }
  const linkKopyalaBtn = kart.querySelector(".gy-link-kopyala-mini-btn");
  if (linkKopyalaBtn) {
    linkKopyalaBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(onizlemeLink);
        linkKopyalaBtn.textContent = "Kopyalandı ✓";
      } catch {
        window.prompt("Linki elle kopyala:", onizlemeLink);
      }
      setTimeout(() => (linkKopyalaBtn.textContent = "🔗 Linki Kopyala"), 1600);
    });
  }
  return kart;
}

/**
 * Supabase'teki bir taslağı GitHub'a yayınlar: front-matter'ı taslağın
 * alanlarından yeniden üretir (onizleme_kod korunur), hedef yola (taslak
 * kaydedilirken seçilen klasör dahil, item.data.dosya_yolu) commit atar,
 * başarılı olursa taslak satırını Supabase'den siler.
 */
/**
 * SADECE bu içeriğin adına yazıldığı hedef admin'in kendisi ya da Site
 * Sahibi (owner), "admin adına" onay bekleyen bir taslağı burada
 * onaylar/reddeder (bkz. admin_taslak_onayla RPC'si, migration 0026 —
 * eskiden HERHANGİ bir admin onaylayabiliyordu, bu artık kapatıldı; RPC ve
 * veritabanı tetikleyicisi de aynı kısıtlamayı zorunlu kılıyor, buradaki
 * kontrol sadece önceden caydıran bir kolaylık katmanı). Onaylandıktan
 * sonra içerik normal "Yayınla" butonuyla (hedef admin, owner veya isteği
 * yapan manager/editor tarafından) gerçekten yayına alınabilir hâle gelir.
 */
async function adminTaslakOnayla(item, tur, onay, btn) {
  const yetkiliMi =
    GIRIS_YAPAN_PROFIL?.role === "owner" ||
    (GIRIS_YAPAN_PROFIL?.role === "admin" && !!item.data.yazar_id && GIRIS_YAPAN_PROFIL?.id === item.data.yazar_id);
  if (!yetkiliMi || !item.taslakId) return;
  btn.disabled = true;
  const oncekiMetin = btn.textContent;
  btn.textContent = "İşleniyor…";
  try {
    const { error } = await supabase.rpc("admin_taslak_onayla", {
      p_taslak_id: item.taslakId,
      p_onay: onay,
    });
    if (error) throw error;
    await icerikListesiYukle();
  } catch (err) {
    console.error("Onay/red işlemi başarısız:", err);
    alert(`İşlem başarısız: ${trHata(err)}`);
    btn.disabled = false;
    btn.textContent = oncekiMetin;
  }
}

/**
 * Site Sahibi (owner), "site sahibi adına" onay bekleyen bir taslağı TEK
 * BAŞINA onaylar/reddeder (bkz. sahip_taslak_onayla RPC'si, migration
 * 0023 § A.5). Adminlerin çoğunluk oylamasından BAĞIMSIZ bir yol — owner
 * her zaman tek başına sonuçlandırabilir.
 */
async function sahipTaslakOnayla(item, tur, onay, btn) {
  if (GIRIS_YAPAN_PROFIL?.role !== "owner" || !item.taslakId) return;
  btn.disabled = true;
  const oncekiMetin = btn.textContent;
  btn.textContent = "İşleniyor…";
  try {
    const { error } = await supabase.rpc("sahip_taslak_onayla", {
      p_taslak_id: item.taslakId,
      p_onay: onay,
    });
    if (error) throw error;
    await icerikListesiYukle();
  } catch (err) {
    console.error("Site Sahibi onay/red işlemi başarısız:", err);
    alert(`İşlem başarısız: ${trHata(err)}`);
    btn.disabled = false;
    btn.textContent = oncekiMetin;
  }
}

/**
 * Sıradan bir admin (owner DEĞİL), "site sahibi adına" onay bekleyen bir
 * taslağa OY VERİR — tek bir adminin oyu YETERLİ DEĞİLDİR, sunucu
 * tarafındaki admin_sahip_talebi_oy_kullan RPC'si (migration 0023 § A.6)
 * adminlerin MUTLAK ÇOĞUNLUĞUNA (toplam admin sayısının floor(n/2)+1'i)
 * ulaşılınca durumu otomatik 'onaylandi'/'reddedildi' yapar; ulaşılmadıysa
 * sadece oy kaydedilir ve liste "beklemede" görünmeye devam eder.
 */
async function sahipTalebineOyVer(item, tur, oy, btn) {
  if (GIRIS_YAPAN_PROFIL?.role !== "admin" || !item.taslakId) return;
  btn.disabled = true;
  const oncekiMetin = btn.textContent;
  btn.textContent = "İşleniyor…";
  try {
    const { error } = await supabase.rpc("admin_sahip_talebi_oy_kullan", {
      p_taslak_id: item.taslakId,
      p_oy: oy,
    });
    if (error) throw error;
    await icerikListesiYukle();
  } catch (err) {
    console.error("Oy kaydedilemedi:", err);
    alert(`İşlem başarısız: ${trHata(err)}`);
    btn.disabled = false;
    btn.textContent = oncekiMetin;
  }
}

async function taslagiYayinla(item, tur, btn) {
  // "sadece_supabase" (zaten GERÇEKTEN yayında) bir satır için bu buton
  // "GitHub'a da Aktar" anlamına gelir — içerik Supabase'te yayında kalmaya
  // devam eder, sadece EK olarak GitHub'a da commit edilir (bkz.
  // icerikKartiCiz'deki buton metni). Diğer tüm Supabase kaynaklı öğeler
  // (gerçek gizli taslaklar) için bu buton klasik "Yayınla" anlamına gelir:
  // GitHub'a commit edilir VE Supabase satırı silinir (içerik artık sadece
  // GitHub'da yaşar).
  const sadeceSupabaseYayinda = item.data.yayin_durumu === "sadece_supabase";
  const soruMetni = sadeceSupabaseYayinda
    ? `"${item.data.title || item.data.dosya_yolu}" içeriği Supabase'te yayında kalmaya devam ederken EK olarak GitHub'a da commit edilsin mi?`
    : `"${item.data.title || item.data.dosya_yolu}" GitHub'a yayınlansın mı?`;
  if (!confirm(soruMetni)) return;

  btn.disabled = true;
  const oncekiMetin = btn.textContent;
  btn.textContent = "İşleniyor...";
  try {
    // BUG FİX (yazar bilgisi kayboluyordu): bu alan önceden sadece
    // {title, date} taşıyordu — yani Supabase taslağı GitHub'a yayınlanınca
    // front-matter'daki author/yazar_id/olusturan_id HİÇ yazılmıyordu.
    // Sonuç: (1) yayınlanan yazıda "Yazan: X" hiç görünmüyordu, (2) editörün
    // "admin adına" gönderdiği içerik, yayınlandıktan SONRA sahiplik
    // bilgisini tamamen kaybediyor, editör artık onu ne düzenleyebiliyor ne
    // silebiliyordu (bkz. icerikKendisineMiAit / Worker'daki editorSahibiMi).
    const alan = {
      title: item.data.title,
      date: item.data.date,
      guncellemeTarihi: item.data.guncelleme_tarihi || null,
      akademik: item.data.akademik === true,
      lastModifiedAt: item.data.last_modified_at || null,
      author: item.data.yazar_adi || null,
      yazarId: item.data.yazar_id || null,
      olusturanId: item.data.olusturan_id || item.data.yazar_id || null,
      reklam: item.data.reklam !== false,
      toc: item.data.toc === true,
      pdf_url: item.data.pdf_url || null,
      veri_url: item.data.veri_url || null,
    };
    if (tur === "proje") {
      alan.venue = item.data.venue;
      alan.status = item.data.status;
      alan.summary = item.data.summary;
      alan.link = item.data.link;
      alan.link_label = item.data.link_label;
    }
    const gizliKod = icerikGizliKoduBul(item.data); // korunur — bkz. dosyaIcerigiOlustur notu
    const dosyaIcerigi = dosyaIcerigiOlustur(tur, alan, gizliKod, item.body || "");
    const dosyaYolu = item.data.dosya_yolu;

    const mevcutHedef = await ghGetContents(dosyaYolu).catch(() => null);
    await ghPutFile(dosyaYolu, b64Encode(dosyaIcerigi), `Yayınlandı: ${dosyaYolu}`, mevcutHedef?.sha || null);
    // Hedef klasörde artık bu gerçek içerik var, orada duran .gitkeep varsa temizlenir.
    await klasordekiGitkeepiTemizle(ustKlasorYolu(dosyaYolu));

    if (sadeceSupabaseYayinda) {
      // Satırı SİLMEK yerine 'supabase_ve_github' durumuna geçiriyoruz —
      // içerik artık hem GitHub'da hem Supabase'te (yedek/arama kaydı) var.
      const { error } = await supabase
        .from("taslak_icerikler")
        .update({ yayin_durumu: "supabase_ve_github" })
        .eq("id", item.taslakId);
      if (error) console.error("Taslak satırı 'supabase_ve_github' durumuna güncellenemedi:", error);
    } else {
      const { error } = await supabase.from("taslak_icerikler").delete().eq("id", item.taslakId);
      if (error) console.error("Taslak satırı silinemedi (dosya GitHub'a başarıyla yayınlandı):", error);
    }

    await panelListeleriniTazele();
    await icerikListesiYukle();
  } catch (err) {
    alert(`İşlem başarısız: ${trHata(err)}`);
    btn.disabled = false;
    btn.textContent = oncekiMetin;
  }
}

/**
 * GitHub'daki bir dosyayı Supabase'e taşır: front-matter + gövdeyi okuyup
 * `taslak_icerikler`e yazar (aynı tur+onizleme_kod varsa üzerine yazar),
 * başarılı olursa GitHub'daki dosyayı siler. Hem "yayından kaldır" (o an
 * yayında olan bir içerik için) hem de "Supabase'e taşı" (eski sistemden
 * kalma, GitHub'da hâlâ gizli duran bir dosya için) aynı işlemdir.
 */
async function gitDenTaslagaTasi(item, tur, btn) {
  const eylemAdi = item.data.yayinda === false ? "Supabase'e taşınsın" : "yayından kaldırılıp Supabase'e taşınsın";
  if (!confirm(`"${item.data.title || item.path}" ${eylemAdi} mı?`)) return;

  const gizliKod = icerikGizliKoduBul(item.data) || rastgeleKod(8);
  if (onizlemeKoduCakisiyorMu(tur, gizliKod, itemAnahtari(item))) {
    alert(
      `Bu içeriğin daha önce kullandığı ön izleme kodu ("${gizliKod}") başka bir içerikte de kullanılıyor gibi görünüyor. Formu açıp "Düzenle" ile yeni bir kod üretmen gerekiyor.`
    );
    return;
  }

  btn.disabled = true;
  const oncekiMetin = btn.textContent;
  btn.textContent = "İşleniyor...";
  try {
    const dosyaAdi = item.path.split("/").pop().replace(/\.md$/, "");
    const slug = tur === "blog" ? dosyaAdi.replace(/^\d{4}-\d{2}-\d{2}-/, "") : dosyaAdi.replace(/^\d{4}-/, "");

    const {
      data: { user },
    } = await supabase.auth.getUser();
    const satir = {
      tur,
      baslik: item.data.title || dosyaAdi,
      tarih: item.data.date || new Date().toISOString().slice(0, 10),
      slug,
      dosya_yolu: item.path,
      venue: item.data.venue || null,
      durum: item.data.status || null,
      ozet: item.data.summary || null,
      link: item.data.link || null,
      link_etiket: item.data.link_label || null,
      govde: item.body || "",
      onizleme_kod: gizliKod,
      // reklam/toc/pdf_url/veri_url/akademik/last_modified_at: GitHub'daki
      // dosyanın front-matter'ındaki değeri (varsa) korunur — bkz.
      // dosyaIcerigiOlustur/frontMatterOku.
      reklam: item.data.reklam !== false,
      toc: item.data.toc === true,
      pdf_url: item.data.pdf_url || null,
      veri_url: item.data.veri_url || null,
      akademik: item.data.akademik === true,
      last_modified_at: item.data.last_modified_at || null,
      created_by: user?.id || null,
    };
    const { error: upsertHata } = await supabase
      .from("taslak_icerikler")
      .upsert(satir, { onConflict: "tur,onizleme_kod" });
    if (upsertHata) throw new Error(trHata(upsertHata));

    await ghDeleteFile(item.path, item.sha, `Supabase'e taşındı (yayından kaldırıldı): ${item.path}`);
    await klasorBosaldiysaGitkeepEkle(ustKlasorYolu(item.path));
    await panelListeleriniTazele();
    await icerikListesiYukle();
  } catch (err) {
    alert(`İşlem başarısız: ${trHata(err)}`);
    btn.disabled = false;
    btn.textContent = oncekiMetin;
  }
}

async function icerikSil(item) {
  if (!confirm(`"${item.data.title || item.path || item.data.dosya_yolu}" silinsin mi? Bu işlem geri alınamaz.`)) return;
  try {
    if (item.kaynak === "supabase") {
      const { error } = await supabase.from("taslak_icerikler").delete().eq("id", item.taslakId);
      if (error) throw new Error(trHata(error));
    } else {
      await ghDeleteFile(item.path, item.sha, `İçerik silindi: ${item.path}`);
      // Klasör bu silinen dosyayla birlikte tamamen boşaldıysa, GitHub'da
      // "boş klasör" diye bir kavram olmadığından klasörün depodan
      // tamamen kaybolmaması için oraya .gitkeep geri eklenir (bkz. dosya
      // başındaki .gitkeep yaşam döngüsü notu).
      await klasorBosaldiysaGitkeepEkle(ustKlasorYolu(item.path));

      // "Seçenek B" ile yayınlanmış bir içerikse (bkz. supabaseYedek),
      // GitHub dosyasıyla birlikte Supabase'teki yedek/arama kaydı da
      // silinir — aksi halde GitHub'da artık var olmayan bir içeriğin
      // Supabase satırı öksüz kalır ve bir sonraki yüklemede yanlışlıkla
      // bağımsız bir taslak olarak tekrar listelenir.
      if (item.supabaseYedek && item.taslakId) {
        const { error } = await supabase.from("taslak_icerikler").delete().eq("id", item.taslakId);
        if (error) console.error("Supabase yedek satırı silinemedi (GitHub dosyası başarıyla silindi):", error);
      }
    }
    // Silinen öğeyi listeden HEMEN kaldır — "okunamadı" rozetiyle listede
    // hayalet olarak kalmasını önler (bkz. ghRequest'teki cache notu: bu
    // yerel kaldırma, olası bir gecikme/tutarlılık sorununa karşı ek bir
    // güvence, tek başına yeterli olan asıl düzeltme değil).
    TUM_ICERIKLER = TUM_ICERIKLER.filter((i) => itemAnahtari(i) !== itemAnahtari(item));
    listeyiYenidenCiz();
    await panelListeleriniTazele();
    await icerikListesiYukle();
    // EK GÜVENCE: panelListeleriniTazele'deki bekleme yeterli olmadıysa
    // (ör. GitHub o an olağandışı yavaşsa) ve icerikListesiYukle silinen
    // öğeyi hâlâ eski (silme öncesi) veriden geri getirdiyse, burada onu
    // TEKRAR eleyip yeniden çiziyoruz — silinen bir öğe hiçbir koşulda
    // listede "geri gelmiş" görünmemeli.
    const anahtar = itemAnahtari(item);
    if (TUM_ICERIKLER.some((i) => itemAnahtari(i) === anahtar)) {
      TUM_ICERIKLER = TUM_ICERIKLER.filter((i) => itemAnahtari(i) !== anahtar);
      listeyiYenidenCiz();
    }
  } catch (err) {
    alert(`Silinemedi: ${trHata(err)}`);
  }
}

async function icerikDuzenlemeyeYukle(item, tur) {
  // GitHub kaynaklı ve içeriği henüz çekilmemiş ("hafif") bir öğeyse —
  // panel-init artık front-matter TAŞIMADIĞI için (bkz. worker.js Git
  // Trees API notu) — düzenleme formunu doldurmadan ÖNCE TEK bir
  // `/contents/<path>` isteğiyle gerçek içeriği çek (sha'ya göre
  // sessionStorage'a önbellenir, bkz. icerikIcerigiZenginlestir). Zaten
  // (bu sayfada görünüp) önceden zenginleştirilmişse ya da önbellekten
  // gelmişse burası ağa hiç gitmez.
  if (item.kaynak === "github" && item.hafif) {
    const dm = document.getElementById("gh-baglanti-message");
    const basarili = await icerikIcerigiZenginlestir(item);
    if (!basarili) {
      showMessage(dm, `"${item.path}" içeriği okunamadı, düzenlenemiyor.`, "error");
      return;
    }
  }

  if (item.kaynak === "supabase") {
    DUZENLENEN_YOL = null;
    DUZENLENEN_SHA = null;
    DUZENLENEN_TASLAK_ID = item.taslakId;
  } else {
    DUZENLENEN_YOL = item.path;
    DUZENLENEN_SHA = item.sha;
    // "Seçenek B" ile yayınlanmış bir GitHub öğesiyse (supabaseYedek),
    // Supabase'teki yedek satırın id'si de hatırlanır — böylece tekrar
    // "🅱️" ile kaydedilirse YENİ bir satır açmak yerine AYNI satır
    // güncellenir (bkz. icerikSupabaseVeGithubaYaz).
    DUZENLENEN_TASLAK_ID = item.supabaseYedek ? item.taslakId : null;
  }
  DUZENLENEN_OLUSTURAN_ID = item.data.olusturan_id || item.data.yazar_id || null;

  // Yazar alanını içeriğin kayıtlı yazarına göre doldur (admin arama
  // kutusundaysa, kayıtlı yazar_id hâlâ geçerli bir adaysa onu id+ad ile
  // doldurur; editor için zaten salt okunur ve her zaman kendi adını
  // gösterir, bkz. wireYazarAlani).
  const yazarKutuWrap = document.getElementById("ic-yazar-arama-kutusu");
  if (yazarKutuWrap && !yazarKutuWrap.hidden && item.data.yazar_adi) {
    const adayId = item.data.yazar_id && (YAZAR_ADAYLARI || []).some((u) => u.id === item.data.yazar_id) ? item.data.yazar_id : null;
    yazarSecimiUygula(adayId, item.data.yazar_adi);
  }

  // "Admin adına yayınla" durumunu geri yükle (sadece manager rolünde
  // görünen kutu — bkz. wireAdminAdinaTalep).
  const adminAdinaKutu = document.getElementById("ic-admin-adina-kutu");
  if (adminAdinaKutu && !document.getElementById("ic-admin-adina-wrap")?.hidden) {
    adminAdinaKutu.checked = item.data.admin_adina_talep === true;
    if (item.data.admin_adina_talep && item.data.yazar_id) {
      const hedefSecim = document.getElementById("ic-admin-adina-hedef");
      if (hedefSecim) hedefSecim.value = item.data.yazar_id;
    }
    adminAdinaKutu.dispatchEvent(new Event("change"));
  }

  document.querySelector(`input[name="icerik-turu"][value="${tur}"]`).checked = true;
  await guncelleIcerikTuru();

  document.getElementById("ic-title").value = item.data.title || "";

  // Supabase taslaklarında slug doğrudan saklanır (bkz. taslakToItem);
  // GitHub dosyalarında dosya adından geri çıkarılır.
  const yolKaynagi = item.kaynak === "supabase" ? item.data.dosya_yolu || "" : item.path;
  const dosyaAdi = yolKaynagi.split("/").pop().replace(/\.md$/, "");

  // TARİH: artık dosyaIcerigiOlustur her zaman açık bir "date" alanı
  // yazıyor (bkz. o fonksiyondaki not), o yüzden normal şartlarda
  // item.data.date DOLU gelir ve orijinal yayın tarihi olduğu gibi
  // korunur. GERİYE DÖNÜK UYUMLULUK: bu düzeltmeden ÖNCE panelle
  // kaydedilmiş eski içeriklerde front-matter'da "date" alanı hiç
  // olmayabilir — bu durumda formu BOŞ bırakıp kullanıcıyı "bugün"e
  // zorlamak yerine, dosya adındaki tarihten (blog: YYYY-MM-DD-, proje:
  // isteğe bağlı YYYY- yıl öneki) geri türetiyoruz; o da yoksa (proje +
  // yıl öneki kapalı) son çare olarak mevcut değeri boş bırakıyoruz.
  let tarihDegeri = item.data.date || "";
  if (!tarihDegeri) {
    const tamTarihEslesme = dosyaAdi.match(/^(\d{4}-\d{2}-\d{2})-/);
    const yilOnekiEslesme = !tamTarihEslesme && dosyaAdi.match(/^(\d{4})-/);
    if (tamTarihEslesme) tarihDegeri = tamTarihEslesme[1];
    else if (yilOnekiEslesme) tarihDegeri = `${yilOnekiEslesme[1]}-01-01`;
  }
  document.getElementById("ic-date").value = tarihDegeri;
  const guncellemeTarihiEl = document.getElementById("ic-guncelleme-tarihi");
  if (guncellemeTarihiEl) guncellemeTarihiEl.value = item.data.guncelleme_tarihi || "";
  // akademik/last_modified_at: düzenlemeye açılan içeriğin mevcut değerleri
  // forma geri yüklenir; wireAkademikToggle'ın "change" dinleyicisi burada
  // TETİKLENMEDİĞİ için (değer koddan atanıyor, kullanıcı tıklamıyor)
  // görünürlüğü de burada elle senkronize ediyoruz.
  const akademikEl = document.getElementById("ic-akademik");
  const lastModifiedAtEl = document.getElementById("ic-last-modified-at");
  const lastModifiedWrapEl = document.getElementById("ic-last-modified-at-wrap");
  if (akademikEl) akademikEl.checked = item.data.akademik === true;
  if (lastModifiedAtEl) lastModifiedAtEl.value = item.data.last_modified_at || "";
  if (lastModifiedWrapEl) lastModifiedWrapEl.hidden = item.data.akademik !== true;
  document.getElementById("ic-slug").value =
    item.kaynak === "supabase"
      ? item.data.slug || ""
      : tur === "blog"
      ? dosyaAdi.replace(/^\d{4}-\d{2}-\d{2}-/, "")
      : dosyaAdi.replace(/^\d{4}-/, "");
  document.getElementById("ic-yil-oneki").checked = tur === "proje" && /^\d{4}-/.test(dosyaAdi);

  // NOT: guncelleIcerikTuru()'nun (dolayısıyla dropdown'ı GitHub'daki
  // gerçek klasörlerle dolduran icerikFormuKlasorSecimGuncelle'nin)
  // yukarıda "await" ile BİTMİŞ olması burada zorunlu — aksi halde bu
  // satırın eklediği/seçtiği klasör, geç gelen dropdown sıfırlamasıyla
  // ezilebilirdi. Supabase taslaklarında da aynı mantık, dosyanın
  // GitHub'a yayınlandığında gideceği yol (dosya_yolu) üzerinden çalışır.
  if (yolKaynagi) {
    icerikDuzenlemeKlasorSecimineYansit(yolKaynagi, item.data.date, tur);
  }

  if (tur === "proje") {
    document.getElementById("ic-venue").value = item.data.venue || "";
    document.getElementById("ic-status").value = item.data.status || "Yayınlandı";
    document.getElementById("ic-summary").value = item.data.summary || "";
    document.getElementById("ic-link").value = item.data.link || "";
    document.getElementById("ic-link-label").value = item.data.link_label || "";
  }

  document.getElementById("ic-body").value = item.body || "";
  const yayinda = item.data.yayinda !== false;
  document.getElementById("ic-yayinda").checked = yayinda;
  document.getElementById("ic-gizli-hedef-wrap").hidden = yayinda;
  // "GitHub yerine Supabase'te depola": içerik şu an GERÇEKTEN yayında ama
  // sadece Supabase'te duruyorsa (yayin_durumu='sadece_supabase') anahtar
  // açık gelir — aksi hâlde (GitHub'da duran dosya, 'supabase_ve_github'
  // ya da gizli taslak) kapalı gelir; kullanıcı isterse açıp içeriği
  // GitHub'dan Supabase'e taşıyabilir (bkz. icerikSadeceSupabaseeYayinla).
  const sadeceSupabaseAnahtari = document.getElementById("ic-sadece-supabase");
  if (sadeceSupabaseAnahtari) {
    sadeceSupabaseAnahtari.checked = item.kaynak === "supabase" && item.data.yayin_durumu === "sadece_supabase";
  }
  document.getElementById("ic-reklam").checked = item.data.reklam !== false;
  document.getElementById("ic-toc").checked = item.data.toc === true;
  document.getElementById("ic-pdf-url").value = item.data.pdf_url || "";
  document.getElementById("ic-veri-url").value = item.data.veri_url || "";

  // İçeriğin daha önce üretilmiş bir gizli ön izleme kodu varsa hatırla ve
  // göster. Permalink/onizleme_kod herhangi bir sebeple eksikse (elle
  // düzenlenmiş dosya vb.) yeni bir kod üretip gösteriyoruz. Hedef seçimi
  // (Supabase/GitHub) içeriğin şu an nerede durduğuna göre otomatik
  // ayarlanır: bir Supabase taslağı düzenleniyorsa "supabase", GitHub'da
  // "yayinda: false" olarak duran bir dosya düzenleniyorsa "github".
  DUZENLENEN_GIZLI_KOD = icerikGizliKoduBul(item.data);
  if (!yayinda) {
    const hedef = item.kaynak === "supabase" ? "supabase" : "github";
    const hedefInput = document.querySelector(`input[name="gizli-hedef"][value="${hedef}"]`);
    if (hedefInput) hedefInput.checked = true;
    onizlemeKutusunuGoster(tur, DUZENLENEN_GIZLI_KOD || rastgeleKod(8), hedef);
  } else {
    onizlemeKutusunuGizle();
  }

  document.getElementById("ic-iptal-btn").hidden = false;
  submitButonMetniGuncelle();

  // BUG FİX ("Düzenle" hiçbir şey yapmıyormuş gibi görünüyordu): eski
  // bağımsız sayfada "Tüm Yazılar" listesi ile "Yeni İçerik Ekle" formu
  // AYNI sayfanın iki bölümüydü, o yüzden düzenlemeye basılınca tek
  // gereken şey scrollIntoView() idi. Birleşik dashboard'da ise bunlar
  // artık birbirini KARŞILIKLI DIŞLAYAN iki AYRI sekme
  // (#view-content-all / #view-content-new) — kullanıcı "Tüm Yazılar &
  // Projeler" sekmesindeyken "Düzenle"ye bastığında form yukarıdaki
  // satırlarla doğru dolduruluyordu ama görünmez (display:none) kalan
  // #view-content-new'ın İÇİNDE kaldığı için scrollIntoView() hiçbir şey
  // yapmıyordu — kullanıcıya "Düzenle çalışmıyor" izlenimi veriyordu.
  // ÇÖZÜM: dashboard içindeysek (bkz. mesajlar.js'teki aynı ".dash-shell"
  // kontrolü) önce "Yeni İçerik Ekle" sekmesine GEÇİYORUZ — bunu kendi
  // showView() mantığımızı burada tekrarlamadan, dashboard.js'in ZATEN
  // sidebar'a taktığı nav linkine tıklayarak yapıyoruz (dashboard.js'e
  // TEK bir satır bile dokunmadan, sadece var olan genel amaçlı
  // mekanizmayı kullanarak). Bağımsız (dashboard dışı) sayfada bu dal
  // hiç çalışmaz (öyle bir link yok), eski davranış (doğrudan scroll)
  // aynen korunur.
  const dashIcerikYeniLink = document.querySelector(
    '.dash-shell #dash-nav a[data-view-id="content-new"]'
  );
  if (dashIcerikYeniLink && !dashIcerikYeniLink.classList.contains("active")) {
    dashIcerikYeniLink.click();
  }
  document.getElementById("icerik-ekle").scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ---------------------------------------------------------------------- */
/* PROFİL FOTOĞRAFI YÖNETİMİ (yolu _config.yml → profile_image'tan okunur) */
/*                                                                        */
/* SADECE role='admin' — editor VE manager (İçerik Sorumlusu) sitenin     */
/* profil fotoğrafını DEĞİŞTİREMEZ/SİLEMEZ. Bu bölüm/nav linki onlar için  */
/* DOM'dan tamamen kaldırılır (aşağıya bkz.); profilFotoYukle/profilFotoSil */
/* içindeki ayrı rol kontrolleri ikinci bir savunma katmanıdır — ASIL      */
/* güvenlik sınırı artık GERÇEKTEN de burada: assets/ altına yazma isteği  */
/* editor/manager'ın Supabase oturum token'ıyla Worker'a ulaşsa bile,      */
/* Worker rolü tekrar kontrol edip SADECE admin için izin veriyor (bkz.    */
/* cloudflare worker/github_icerik_worker/worker.js — "YOL (PATH)          */
/* KISITLARI"). Eskiden burada, editor/manager'a verilen bir GitHub PAT'ın */
/* bu paneli atlayıp assets/'e doğrudan yazabileceğine dair bir uyarı      */
/* vardı — artık geçerli değil, çünkü PAT hiçbir zaman onların tarayıcısına*/
/* girmiyor (bkz. dosya başındaki GÜVENLİK MİMARİSİ notu).                */
/* ---------------------------------------------------------------------- */
function wireProfilFoto() {
  const navLink = document.querySelector('#gy-nav a[data-section="profil-foto"]');
  const bolum = document.getElementById("profil-foto");

  if (GIRIS_YAPAN_PROFIL?.role !== "admin" && GIRIS_YAPAN_PROFIL?.role !== "owner") {
    navLink?.remove();
    bolum?.remove();
    document.querySelector('#hk-sekmeler [data-hk="profil-foto"]')?.remove();
    return;
  }
  // "Yetki Ayarları" (migration 0048) — owner bu özelliği admin için
  // kapatmış olabilir (bkz. OZELLIK_KATALOGU "profil_fotografi"). owner
  // bu kontrole hiç girmez (yukarıdaki if zaten geçirdi, owner asla
  // kısıtlanamaz).
  if (GIRIS_YAPAN_PROFIL?.role === "admin" && !ozellikErisimVarMiClient("profil_fotografi")) {
    navLink?.remove();
    bolum?.remove();
    document.querySelector('#hk-sekmeler [data-hk="profil-foto"]')?.remove();
    return;
  }

  fotoPaneliKur({ ghGetContents, ghPutFile, ghDeleteFile, profilYapilandirmasiniOku, configProfilYoluGuncelle, configProfilYoluTemizle, showMessage, trHata, panelListeleriniTazele, profilFotoDurumYukle });
}

/* _config.yml içeriğini okuyup `profile_image:` satırının değerini
 * (baştaki "/" temizlenmiş, repo-göreli hâliyle) çıkarır. Satır yoksa ya
 * da değeri boşsa yol=null döner. */
async function profilYapilandirmasiniOku() {
  const dosya = await ghGetContents(CONFIG_YOLU);
  if (!dosya) throw new Error("_config.yml bulunamadı.");
  const icerik = b64Decode(dosya.content.replace(/\n/g, ""));
  const eslesme = icerik.match(PROFIL_IMAGE_SATIR_REGEX);
  let yol = null;
  if (eslesme) {
    let deger = (eslesme[1] || "").trim().replace(/^["']|["']$/g, "").trim();
    if (deger) yol = deger.replace(/^\/+/, "");
  }
  return { yol, icerik, sha: dosya.sha };
}

/* profile_image satırını yakalar; 1. grup değeri, 2. grup varsa satır
 * sonu yorumunu ("  # ..." kısmı) tutar, böylece güncellerken yorum
 * korunur. */
const PROFIL_IMAGE_SATIR_REGEX = /^profile_image:[ \t]*("[^"]*"|'[^']*'|[^#\r\n]*?)?[ \t]*(#.*)?$/m;

function configIcindeProfilYoluYaz(icerik, yeniDegerYaml) {
  const eslesme = icerik.match(PROFIL_IMAGE_SATIR_REGEX);
  const yorum = eslesme && eslesme[2] ? `   ${eslesme[2]}` : "";
  const yeniSatir = `profile_image: ${yeniDegerYaml}${yorum}`;
  if (eslesme) return icerik.replace(PROFIL_IMAGE_SATIR_REGEX, yeniSatir);
  return `${yeniSatir}\n${icerik}`;
}

async function configProfilYoluGuncelle(yeniYol) {
  const { icerik, sha } = await profilYapilandirmasiniOku();
  const guncel = configIcindeProfilYoluYaz(icerik, `"/${yeniYol}"`);
  await ghPutFile(CONFIG_YOLU, b64Encode(guncel), `_config.yml: profile_image → /${yeniYol}`, sha);
}

async function configProfilYoluTemizle() {
  const { icerik, sha, yol } = await profilYapilandirmasiniOku();
  if (!yol) return; // zaten boş
  const guncel = configIcindeProfilYoluYaz(icerik, `""`);
  await ghPutFile(CONFIG_YOLU, b64Encode(guncel), "_config.yml: profile_image temizlendi", sha);
}

/* Dosya adını GitHub'a güvenli şekilde yazılabilecek, Türkçe karakterden
 * arındırılmış bir ada çevirir (ör. "Yeni Fotoğrafım Ş.PNG" -> "yeni-fotografim-s.png"). */
function profilDosyaAdiTemizle(ad) {
  const TR_HARF = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", İ: "i", Ç: "c", Ğ: "g", Ö: "o", Ş: "s", Ü: "u" };
  const sonNokta = ad.lastIndexOf(".");
  let isim = sonNokta > 0 ? ad.slice(0, sonNokta) : ad;
  let uzanti = sonNokta > 0 ? ad.slice(sonNokta + 1).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  isim = isim
    .split("")
    .map((c) => TR_HARF[c] || c)
    .join("")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  if (!isim) isim = "profile";
  return uzanti ? `${isim}.${uzanti}` : isim;
}

function profilMimeTuruTahminEt(yol) {
  const uzanti = (yol.split(".").pop() || "").toLowerCase();
  const tablo = { jpg: "jpeg", jpeg: "jpeg", png: "png", webp: "webp", gif: "gif", svg: "svg+xml", avif: "avif", bmp: "bmp" };
  return `image/${tablo[uzanti] || "jpeg"}`;
}

/**
 * Profil fotoğrafı durumunu gösterir — artık GitHub'a AYRICA istek atmadan,
 * PANEL_VERI önbelleğinden (config + profilFoto, bkz. panelVerisiniYukle)
 * okur. Worker zaten SADECE admin için bu alanları dolduruyor (bkz.
 * worker.js panelBaslangicVerisiGetir'deki güvenlik notu), o yüzden
 * editor/manager'da PANEL_VERI.config/profilFoto her zaman null gelir.
 */
function profilFotoDurumYukle() {
  // editor/manager için bölüm DOM'dan tamamen kaldırılmış olabilir
  // (bkz. wireProfilFoto) — bu fonksiyon yine de wireBaglantiDogrula
  // tarafından role'e bakılmaksızın çağrılıyor, o yüzden burada da
  // ayrıca koruyoruz.
  const el = document.getElementById("pf-mevcut");
  if (!el || (GIRIS_YAPAN_PROFIL?.role !== "admin" && GIRIS_YAPAN_PROFIL?.role !== "owner")) return;
  if (!PANEL_VERI) {
    el.innerHTML = '<p class="muted">Önce "GitHub Bağlantısı" sekmesinden bağlantını doğrula.</p>';
    return;
  }
  const configIcerik =
    typeof PANEL_VERI.config?.content === "string" ? b64Decode(PANEL_VERI.config.content.replace(/\n/g, "")) : "";
  const eslesme = configIcerik.match(PROFIL_IMAGE_SATIR_REGEX);
  let yol = null;
  if (eslesme) {
    const deger = (eslesme[1] || "").trim().replace(/^["']|["']$/g, "").trim();
    if (deger) yol = deger.replace(/^\/+/, "");
  }
  PROFIL_YOLU = yol;
  if (!PROFIL_YOLU) {
    PROFIL_SHA = null;
    el.innerHTML = '<p class="muted">Şu anda bir profil fotoğrafı yok (yapılandırmada tanımlı değil).</p>';
    return;
  }
  const dosya = PANEL_VERI.profilFoto && PANEL_VERI.profilFoto.path === PROFIL_YOLU ? PANEL_VERI.profilFoto : null;
  if (!dosya || !dosya.sha) {
    PROFIL_SHA = null;
    el.innerHTML = `<p class="muted">Şu anda bir profil fotoğrafı yok (yapılandırmadaki <code>${escapeHtml(
      PROFIL_YOLU
    )}</code> dosyası repoda bulunamadı).</p>`;
    return;
  }
  PROFIL_SHA = dosya.sha;
  const src =
    dosya.download_url ||
    `data:${profilMimeTuruTahminEt(PROFIL_YOLU)};base64,${(dosya.content || "").replace(/\n/g, "")}`;
  el.innerHTML = `<img src="${escapeHtml(src)}" alt="Mevcut profil fotoğrafı"><span class="muted">Mevcut dosya: <code>${escapeHtml(
    PROFIL_YOLU
  )}</code> (sha: ${escapeHtml(dosya.sha.slice(0, 8))}...)</span>`;
}

function dosyayiBase64eCevir(dosya) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(new Error("Dosya okunamadı"));
    reader.readAsDataURL(dosya);
  });
}

async function profilFotoYukle() {
  const msgEl = document.getElementById("pf-message");
  if (GIRIS_YAPAN_PROFIL?.role !== "admin" && GIRIS_YAPAN_PROFIL?.role !== "owner") {
    showMessage(msgEl, "Bu işlem için yetkin yok — profil fotoğrafını sadece admin değiştirebilir.", "error");
    return;
  }
  const dosyaInput = document.getElementById("pf-dosya");
  const dosya = dosyaInput.files[0];

  if (!dosya) {
    showMessage(msgEl, "Önce bir görsel seç.", "error");
    return;
  }
  if (!GH_BAGLI) {
    showMessage(msgEl, 'Önce "GitHub Bağlantısı" sekmesinden bağlantını doğrula.', "error");
    return;
  }

  const btn = document.getElementById("pf-yukle-btn");
  btn.disabled = true;
  btn.textContent = "Yükleniyor...";
  try {
    const { yol: eskiYol } = await profilYapilandirmasiniOku();
    const yeniYol = "assets/" + profilDosyaAdiTemizle(dosya.name);
    const base64 = await dosyayiBase64eCevir(dosya);

    if (eskiYol && eskiYol === yeniYol) {
      // Aynı yol/isim: dosyanın güncel sha'sını al ve üzerine yaz.
      const mevcut = await ghGetContents(yeniYol);
      await ghPutFile(yeniYol, base64, "Profil fotoğrafı güncellendi", mevcut ? mevcut.sha : null);
    } else {
      // Farklı isim/uzantı: yeni dosyayı ekle, eskisini (varsa) sil,
      // ardından _config.yml → profile_image'ı yeni yola güncelle —
      // böylece yeni yüklenen dosyanın ismi eskisinden farklı olabilir.
      await ghPutFile(yeniYol, base64, `Profil fotoğrafı eklendi (${yeniYol})`, null);
      if (eskiYol) {
        try {
          const eskiDosya = await ghGetContents(eskiYol);
          if (eskiDosya) {
            await ghDeleteFile(eskiYol, eskiDosya.sha, `Eski profil fotoğrafı kaldırıldı (${eskiYol})`);
          }
        } catch (e) {
          // Eski dosya silinemedi (ör. zaten yoktu); kritik değil, devam et.
        }
      }
      await configProfilYoluGuncelle(yeniYol);
    }

    showMessage(msgEl, "İşlem başarıyla GitHub'a iletildi, 1-2 dakika içinde sitede güncellenecektir.", "success");
    dosyaInput.value = "";
    await panelListeleriniTazele();
    profilFotoDurumYukle();
  } catch (err) {
    showMessage(msgEl, `Yüklenemedi: ${trHata(err)}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Yükle / Değiştir";
  }
}

async function profilFotoSil() {
  const msgEl = document.getElementById("pf-message");
  if (GIRIS_YAPAN_PROFIL?.role !== "admin" && GIRIS_YAPAN_PROFIL?.role !== "owner") {
    showMessage(msgEl, "Bu işlem için yetkin yok — profil fotoğrafını sadece admin silebilir.", "error");
    return;
  }

  if (!GH_BAGLI) {
    showMessage(msgEl, 'Önce "GitHub Bağlantısı" sekmesinden bağlantını doğrula.', "error");
    return;
  }
  if (!PROFIL_YOLU || !PROFIL_SHA) {
    showMessage(msgEl, "Silinecek bir profil fotoğrafı yok.", "error");
    return;
  }
  if (!confirm(`"${PROFIL_YOLU}" dosyasını silmek istediğine emin misin?`)) return;

  const btn = document.getElementById("pf-sil-btn");
  btn.disabled = true;
  try {
    await ghDeleteFile(PROFIL_YOLU, PROFIL_SHA, `Profil fotoğrafı silindi (${PROFIL_YOLU})`);
    try {
      await configProfilYoluTemizle();
    } catch (e) {
      // _config.yml temizlenemedi; dosya yine de silindi, kritik değil.
    }
    showMessage(msgEl, "İşlem başarıyla GitHub'a iletildi, 1-2 dakika içinde sitede güncellenecektir.", "success");
    await panelListeleriniTazele();
    profilFotoDurumYukle();
  } catch (err) {
    showMessage(msgEl, `Silinemedi: ${trHata(err)}`, "error");
  } finally {
    btn.disabled = false;
  }
}

/* ---------------------------------------------------------------------- */
/* HAKKIMDA (ANASAYFA) — _includes/hakkimda-kutusu.md +                    */
/* _includes/hakkimda-icerik.md düzenleme.                                 */
/*                                                                          */
/* ÖNEMLİ — BU İÇERİK HTML'DİR, MARKDOWN DEĞİL: her iki dosya da Jekyll     */
/* include'u olarak DOĞRUDAN HTML barındırır (index.md içine                */
/* {% include ... %} ile gömülür). Bu yüzden aşağıdaki textarea'lar         */
/* ic-body'deki (Markdown) editör araç çubuğunu KULLANMAZ — kullanıcı ham   */
/* HTML yazar/düzenler, biz sadece dosyayı olduğu gibi okuyup yazarız.      */
/*                                                                          */
/* hakkimda-icerik.md sabit bir SARMALAYICI (dil sekmesi butonları + CSP    */
/* uyumlu <script>) İÇİNDE iki <div class="lang-panel" id="lang-en"|        */
/* "lang-tr"> barındırır (bkz. dosyanın kendisi). Bu sarmalayıcıyı ASLA     */
/* kullanıcıya düzenletmiyoruz — sadece iki panelin İÇİNİ ayıklayıp iki ayrı */
/* textarea'ya koyuyoruz, kaydederken aynı sabit şablonun içine geri        */
/* yerleştiriyoruz. Böylece kullanıcı yanlışlıkla sekme script'ini/CSS      */
/* sınıflarını bozamaz, ama HTML içeriğin kendisini serbestçe değiştirebilir. */
/* ---------------------------------------------------------------------- */
const HAKKIMDA_KUTUSU_YOLU = "_includes/hakkimda-kutusu.md";
const HAKKIMDA_ICERIK_YOLU = "_includes/hakkimda-icerik.md";

// lang-panel div'lerini yakalamak için: id="lang-en"/"lang-tr" olan, en
// dıştaki <div ...>...</div> bloğunu (basit, iç içe <div> barındırmadığı
// varsayımıyla) çeker. Mevcut dosya yapısı bu varsayıma uyuyor (bkz.
// hakkimda-icerik.md — panel içeriği sadece <h2>/<p>/<ul>/<li>/<strong>/
// <code> gibi iç içe DIV içermeyen etiketler barındırıyor).
function hakkimdaPanelIcerigiCikar(ham, lang) {
  const re = new RegExp(
    `<div id="lang-${lang}" class="lang-panel( active)?">([\\s\\S]*?)</div>\\s*(?=<div id="lang-|$)`,
    "m"
  );
  const m = ham.match(re);
  return m ? m[2].trim() : "";
}

// Sekme sarmalayıcısını (buton çubuğu + script) HER ZAMAN sabit tutarak,
// verilen EN/TR HTML gövdelerini yeniden birleştirir. Bu, kaydedilen
// dosyanın satır satır orijinaliyle AYNI olacağı anlamına gelmez (girinti
// vb. farklı olabilir) ama İŞLEVSEL olarak (sekme geçişi, CSP hash'i script
// bloğu değişmediği için hâlâ geçerli) TAMAMEN AYNI kalır.
function hakkimdaIcerikDosyasiOlustur(enHtml, trHtml) {
  return `<div class="lang-tabs">
  <button type="button" class="lang-tab-btn active" data-lang="en">🇬🇧 English</button>
  <button type="button" class="lang-tab-btn" data-lang="tr">🇹🇷 Türkçe</button>
</div>

<script>
  (function () {
    // CSP: inline onclick yok; bu blok gerçek <script> elementi olduğundan build'de otomatik SHA-256 hash'lenir (_plugins/csp_hash_enjekte.rb).
    // DİL SEÇİMİ: tarayıcı dili Türkçe (tr, tr-TR, tr-CY… tüm varyantlar) ise Türkçe, değilse ya da okunamazsa İngilizce açılır.
    // Aday sırası: navigator.languages[0] → navigator.language → navigator.userLanguage → Intl...locale. İlk GEÇERLİ (boş olmayan metin) aday karar verir.
    // Düğmelerle elle geçiş her zaman çalışır.
    function tarayiciDiliTurkceMi() {
      var adaylar = [];
      try { if (navigator.languages && navigator.languages.length) { adaylar.push(navigator.languages[0]); } } catch (e) {}
      try { adaylar.push(navigator.language); adaylar.push(navigator.userLanguage); } catch (e) {}
      try { adaylar.push(Intl.DateTimeFormat().resolvedOptions().locale); } catch (e) {}
      for (var i = 0; i < adaylar.length; i++) {
        var a = adaylar[i];
        if (typeof a === "string" && a.replace(/\\s+/g, "") !== "") { return /^tr([-_]|$)/i.test(a.replace(/\\s+/g, "")); }
      }
      return false;
    }
    function dilAc(lang) {
      var panel = document.getElementById("lang-" + lang);
      if (!panel) { return; }
      document.querySelectorAll(".lang-panel").forEach(function (p) { p.classList.remove("active"); });
      document.querySelectorAll(".lang-tab-btn").forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-lang") === lang); });
      panel.classList.add("active");
    }
    document.querySelectorAll(".lang-tab-btn").forEach(function (btn) {
      btn.addEventListener("click", function () { dilAc(btn.getAttribute("data-lang")); });
    });
    function baslat() { dilAc(tarayiciDiliTurkceMi() ? "tr" : "en"); }
    if (document.getElementById("lang-tr")) { baslat(); } else { document.addEventListener("DOMContentLoaded", baslat); }
  })();
</script>

<div id="lang-en" class="lang-panel active">
${enHtml.trim()}
</div>

<div id="lang-tr" class="lang-panel">
${trHtml.trim()}
</div>
`;
}


/* ======================================================================= */
/* SEO & SİTE ADRESLERİ — _config.yml: description, url, baseurl,          */
/* mirror_site_url (tek commit; satır sonu yorumları korunur)              */
/* ======================================================================= */
const SEO_ALANLARI = ["description", "url", "baseurl", "mirror_site_url"];
const seoSatirRegex = (anahtar) => new RegExp(`^${anahtar}:[ \\t]*("(?:[^"\\\\]|\\\\.)*"|'[^']*'|[^#\\r\\n]*?)?[ \\t]*(#.*)?$`, "m");
function seoDegeriOku(icerik, anahtar) {
  const m = icerik.match(seoSatirRegex(anahtar)); if (!m) return null;
  let v = (m[1] || "").trim();
  if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  else if (v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1).replace(/''/g, "'");
  return v;
}
const seoYamlTirnak = (v) => `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
function seoDegeriYaz(icerik, anahtar, deger) {
  const re = seoSatirRegex(anahtar), m = icerik.match(re), yorum = m && m[2] ? `   ${m[2]}` : "";
  const satir = `${anahtar}: ${seoYamlTirnak(deger)}${yorum}`;
  return m ? icerik.replace(re, () => satir) : `${icerik.replace(/\n*$/, "\n")}${satir}\n`;
}
function seoDogrula(a) {
  const hata = [];
  const d = a.description.replace(/\s+/g, " ").trim();
  if (!d) hata.push("Açıklama boş olamaz.");
  const adres = /^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{2,5})?$/i;
  if (!adres.test(a.url)) hata.push("Ana site adresi https:// ile başlamalı, sonunda / ve yol OLMAMALI (örn. https://kullanici.github.io).");
  if (a.mirror_site_url && !adres.test(a.mirror_site_url)) hata.push("Yedek site adresi https:// ile başlamalı ve yol içermemeli.");
  if (a.baseurl !== "" && !/^\/[A-Za-z0-9._~\/-]*[A-Za-z0-9._~-]$/.test(a.baseurl)) hata.push("Alt dizin (baseurl) boş olmalı ya da / ile başlayıp / ile bitmemeli (örn. /site).");
  return { hata, description: d };
}
function wireSeoAyarlari() {
  const kok = document.getElementById("seo-ayarlari"); if (!kok) return;
  const al = (id) => kok.querySelector(`#${id}`);
  const g = { description: al("seo-description"), url: al("seo-url"), baseurl: al("seo-baseurl"), mirror_site_url: al("seo-mirror") };
  const sayac = al("seo-sayac"), mesaj = al("seo-mesaj"), kaydet = al("seo-kaydet"), yenile = al("seo-yenile");
  let sonSha = null, sonIcerik = "", ilk = {};
  const yaz = (m, hata = false) => { mesaj.textContent = m; mesaj.classList.toggle("hata", hata); };
  const sayacGuncelle = () => { const n = g.description.value.replace(/\s+/g, " ").trim().length; sayac.textContent = `${n} karakter${n > 160 ? " — Google sonuçlarında ~160. karakterden sonrası kesilebilir (yine de kaydedilir)" : n && n < 70 ? " — çok kısa; ~120-160 karakter arası ideal" : ""}`; };
  g.description.addEventListener("input", sayacGuncelle);
  async function yukle() {
    yaz("_config.yml okunuyor…");
    try {
      const d = await ghGetContents(CONFIG_YOLU); if (!d) throw new Error("_config.yml bulunamadı.");
      sonIcerik = b64Decode(d.content.replace(/\n/g, "")); sonSha = d.sha;
      for (const a of SEO_ALANLARI) { ilk[a] = seoDegeriOku(sonIcerik, a) ?? ""; g[a].value = ilk[a]; }
      sayacGuncelle(); yaz("Anlık değerler yüklendi.");
    } catch (h) { yaz(`Okunamadı: ${trHata(h)} (GitHub bağlantısını kontrol et.)`, true); }
  }
  kaydet.addEventListener("click", async () => {
    const yeni = { description: g.description.value, url: g.url.value.trim(), baseurl: g.baseurl.value.trim(), mirror_site_url: g.mirror_site_url.value.trim() };
    const { hata, description } = seoDogrula(yeni); yeni.description = description;
    if (hata.length) return yaz(hata.join(" "), true);
    const degisen = SEO_ALANLARI.filter((a) => yeni[a] !== ilk[a]); if (!degisen.length) return yaz("Değişiklik yok.");
    const AD = { description: "Site açıklaması", url: "Ana site adresi (url)", baseurl: "Alt dizin (baseurl)", mirror_site_url: "Yedek site adresi (mirror_site_url)" };
    const kisalt = (m) => (String(m).length > 70 ? `${String(m).slice(0, 70)}…` : (m || "(boş)"));
    const ozet = degisen.map((a) => `~ ${AD[a]}: ${kisalt(ilk[a])} → ${kisalt(yeni[a])}`);
    if (!(await onayIste({ baslik: "SEO & site adresleri kaydedilsin mi?", ozet, onayMetin: "Devam", not: "Değişiklik _config.yml dosyasına tek commit olarak yazılır ve site yeniden derlenir (≈1-2 dk)." }))) return yaz("Vazgeçildi — hiçbir şey kaydedilmedi.");
    if (degisen.some((a) => a === "url" || a === "baseurl" || a === "mirror_site_url")) {
      const sonOnay = await onayIste({ baslik: "SON ONAY — site adresi değişiyor", tehlikeli: true, onayMetin: "Evet, adresleri değiştir", vazgecMetin: "Hayır, vazgeç",
        ozet: ["Kanonik adresler, site haritası, RSS, schema.json, robots.txt, llms.txt ve yedek adres satırları yeni adresle yeniden üretilir.", "Yanlış girersen arama motorları ve paylaşım önizlemeleri bozuk adresi görür; Worker CORS listelerini ayrıca güncellemen gerekebilir (üstteki bilgi kutusuna bak)."], not: "Emin değilsen “Hayır, vazgeç”e bas; mevcut değerler olduğu gibi kalır." });
      if (!sonOnay) return yaz("Vazgeçildi — hiçbir şey kaydedilmedi.");
    }
    kaydet.disabled = true; yaz("Kaydediliyor…");
    try {
      const taze = await ghGetContents(CONFIG_YOLU); let icerik = b64Decode(taze.content.replace(/\n/g, ""));
      for (const a of degisen) icerik = seoDegeriYaz(icerik, a, yeni[a]);
      await ghPutFile(CONFIG_YOLU, b64Encode(icerik), `_config.yml: ${degisen.join(", ")} güncellendi (panel › SEO)`, taze.sha);
      const dogr = await ghGetContents(CONFIG_YOLU); const okunan = dogr ? b64Decode(dogr.content.replace(/\n/g, "")) : "";
      const tamam = degisen.every((a) => (seoDegeriOku(okunan, a) ?? "") === yeni[a]);
      if (!tamam) throw new Error("Yazıldı ama geri okunan değerler eşleşmiyor; “Yeniden oku” ile kontrol et.");
      ilk = { ...yeni }; sonSha = dogr.sha; yaz(`✔ Kaydedildi ve geri okunarak doğrulandı: ${degisen.map((a) => AD[a]).join(", ")}. Site yeniden derlenince (≈1-2 dk) yayında olur.`);
    } catch (h) { yaz(`Kaydedilemedi: ${trHata(h)}`, true); } finally { kaydet.disabled = false; }
  });
  yenile.addEventListener("click", yukle);
  // üst sekmeler: SEO · Hakkımda · Sosyal bağlantılar
  const sekmeler = [...document.querySelectorAll("#hk-sekmeler [data-hk]")];
  const goster = (hedef) => { if (hedef === "cv") CV_PANEL?.yukle?.().catch(() => {}); for (const b of sekmeler) { const id = b.dataset.hk === "seo" ? "seo-ayarlari" : b.dataset.hk; const sec = document.getElementById(id); if (sec) sec.hidden = id !== (hedef === "seo" ? "seo-ayarlari" : hedef); b.setAttribute("aria-selected", String(b.dataset.hk === hedef)); } };
  sekmeler.forEach((b) => b.addEventListener("click", () => goster(b.dataset.hk)));
  goster("seo"); yukle();
}

function wireHakkimda() {
  const navLink = document.querySelector('#gy-nav a[data-section="hakkimda"]');
  const bolum = document.getElementById("hakkimda");

  // SADECE admin/owner — bkz. worker.js YOL KISITLARI (hakkimdaYolu bloğu,
  // yalnizAdminYolu ile aynı grupta) ve profil fotoğrafındaki AYNI desen
  // (wireProfilFoto). Bu istemci tarafı kontrol sadece bir kolaylık;
  // gerçek yetki sınırı Worker'dadır.
  if (GIRIS_YAPAN_PROFIL?.role !== "admin" && GIRIS_YAPAN_PROFIL?.role !== "owner") {
    navLink?.remove();
    bolum?.remove();
    return;
  }
  if (GIRIS_YAPAN_PROFIL?.role === "admin" && !ozellikErisimVarMiClient("hakkimda_duzenleme")) {
    navLink?.remove();
    bolum?.remove();
    return;
  }

  document.getElementById("hk-yukle-btn").addEventListener("click", hakkimdaIcerigiYukle);
  document.getElementById("hk-kaydet-btn").addEventListener("click", hakkimdaIcerigiKaydet);

  // Form içindeki EN/TR sekme geçişi — ana sayfadaki gerçek sekmelerden
  // BAĞIMSIZ, sadece bu düzenleme formunun içinde hangi textarea'nın
  // görüneceğini kontrol eder (kaydedilen HTML'i ETKİLEMEZ).
  const formAlani = document.getElementById("hk-form-alani");
  formAlani.querySelectorAll(".lang-tab-btn[data-hk-lang]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lang = btn.dataset.hkLang;
      formAlani.querySelectorAll(".lang-tab-btn[data-hk-lang]").forEach((b) => b.classList.remove("active"));
      formAlani.querySelectorAll(".lang-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(`hk-panel-${lang}`).classList.add("active");
    });
  });
}

let HAKKIMDA_KUTUSU_SHA = null;
let HAKKIMDA_ICERIK_SHA = null;

async function hakkimdaIcerigiYukle() {
  const durumEl = document.getElementById("hk-durum");
  const msgEl = document.getElementById("hk-message");
  if (!GH_BAGLI) {
    showMessage(msgEl, 'Önce "GitHub Bağlantısı" sekmesinden bağlantını doğrula.', "error");
    return;
  }
  const btn = document.getElementById("hk-yukle-btn");
  btn.disabled = true;
  btn.textContent = "Yükleniyor...";
  try {
    const [kutuDosya, icerikDosya] = await Promise.all([
      ghGetContents(HAKKIMDA_KUTUSU_YOLU),
      ghGetContents(HAKKIMDA_ICERIK_YOLU),
    ]);
    if (!kutuDosya || !icerikDosya) {
      throw new Error("Dosyalardan biri veya ikisi de repoda bulunamadı.");
    }
    HAKKIMDA_KUTUSU_SHA = kutuDosya.sha;
    HAKKIMDA_ICERIK_SHA = icerikDosya.sha;

    const kutuHtml = b64Decode(kutuDosya.content.replace(/\n/g, ""));
    const icerikHtml = b64Decode(icerikDosya.content.replace(/\n/g, ""));

    document.getElementById("hk-baslik-html").value = kutuHtml.trim();
    document.getElementById("hk-icerik-en").value = hakkimdaPanelIcerigiCikar(icerikHtml, "en");
    document.getElementById("hk-icerik-tr").value = hakkimdaPanelIcerigiCikar(icerikHtml, "tr");
    HK_ILK = { baslik: kutuHtml.trim(), en: hakkimdaPanelIcerigiCikar(icerikHtml, "en"), tr: hakkimdaPanelIcerigiCikar(icerikHtml, "tr") };

    document.getElementById("hk-form-alani").hidden = false;
    durumEl.textContent = "Mevcut içerik yüklendi — aşağıdan düzenleyip kaydedebilirsin.";
    showMessage(msgEl, "", "success");
    msgEl.hidden = true;
  } catch (err) {
    showMessage(msgEl, `Yüklenemedi: ${trHata(err)}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Mevcut İçeriği Yükle";
  }
}

let HK_ILK = { baslik: "", en: "", tr: "" };
/** İki metin arasındaki farkı tek satırda özetler (yaklaşık: karakter sayısı farkı). */
function hkFarkOzeti(ad, eski, yeni) {
  if (eski === yeni) return null;
  const fark = yeni.length - eski.length;
  return `~ ${ad}: ${eski.length} → ${yeni.length} karakter (${fark >= 0 ? "+" : ""}${fark})`;
}
async function hakkimdaIcerigiKaydet() {
  const msgEl = document.getElementById("hk-message");
  if (!GH_BAGLI) {
    showMessage(msgEl, 'Önce "GitHub Bağlantısı" sekmesinden bağlantını doğrula.', "error");
    return;
  }
  if (!HAKKIMDA_KUTUSU_SHA || !HAKKIMDA_ICERIK_SHA) {
    showMessage(msgEl, 'Önce "Mevcut İçeriği Yükle" ile dosyaları çek.', "error");
    return;
  }

  const baslikHtml = document.getElementById("hk-baslik-html").value.trim();
  const enHtml = document.getElementById("hk-icerik-en").value.trim();
  const trHtml = document.getElementById("hk-icerik-tr").value.trim();

  if (!baslikHtml || !enHtml || !trHtml) {
    showMessage(msgEl, "Hiçbir alan boş bırakılamaz (üst başlık, İngilizce ve Türkçe içerik).", "error");
    return;
  }

  const ozet = [hkFarkOzeti("Üst başlık (_includes/hakkimda-kutusu.md)", HK_ILK.baslik, baslikHtml), hkFarkOzeti("İngilizce içerik", HK_ILK.en, enHtml), hkFarkOzeti("Türkçe içerik", HK_ILK.tr, trHtml)].filter(Boolean);
  if (!ozet.length) { showMessage(msgEl, "Değişiklik yok — kaydedilecek bir şey bulunamadı.", "success"); return; }
  if (!(await onayIste({ baslik: "Hakkımda yayınlansın mı?", ozet, onayMetin: "Evet, kaydet ve yayınla", not: "Anasayfadaki Hakkımda kutusu GitHub'a commit edilir; sitede 1-2 dakika içinde görünür. Anasayfa Hakkımda dili tarayıcı diline göre açılır (Türkçe → Türkçe, diğerleri → English)." }))) { showMessage(msgEl, "Vazgeçildi — hiçbir şey kaydedilmedi.", "success"); return; }
  const btn = document.getElementById("hk-kaydet-btn");
  btn.disabled = true;
  btn.textContent = "Kaydediliyor...";
  try {
    // İki dosya birbirinden bağımsız commit edilir (GitHub Contents API tek
    // seferde çoklu dosya commit'i desteklemiyor) — biri başarısız olursa
    // diğeri yine de denenmiş olabilir, bu yüzden hata mesajı HANGİ dosyanın
    // başarısız olduğunu açıkça belirtir.
    await ghPutFile(HAKKIMDA_KUTUSU_YOLU, b64Encode(baslikHtml + "\n"), "Hakkımda: üst başlık güncellendi", HAKKIMDA_KUTUSU_SHA);

    const yeniIcerik = hakkimdaIcerikDosyasiOlustur(enHtml, trHtml);
    await ghPutFile(HAKKIMDA_ICERIK_YOLU, b64Encode(yeniIcerik), "Hakkımda: EN/TR içerik güncellendi", HAKKIMDA_ICERIK_SHA);

    showMessage(msgEl, "Kaydedildi ve GitHub'a commit edildi — 1-2 dakika içinde sitede güncellenecektir.", "success");
    // SHA'lar artık eski (dosyalar değişti) — tekrar kaydetmeden önce
    // yeniden yüklenmesi gerekir, yanlışlıkla eski sha ile 409 almamak için
    // sıfırlıyoruz ve kullanıcıya tekrar "Yükle" demesini hatırlatıyoruz.
    HAKKIMDA_KUTUSU_SHA = null;
    HAKKIMDA_ICERIK_SHA = null;
    document.getElementById("hk-form-alani").hidden = true;
    document.getElementById("hk-durum").textContent =
      "Kaydedildi. Tekrar düzenlemek için önce içeriği yeniden yükle.";
  } catch (err) {
    showMessage(msgEl, `Kaydedilemedi: ${trHata(err)}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Kaydet ve Yayınla";
  }
}

init();

/* ---------------------------------------------------------------------- */
/* BAĞLANTILAR (Sosyal/Akademik) — anasayfadaki bağlantı düğmeleri.        */
/*                                                                          */
/* _config.yml'deki `social:` bloğuna yazar/okur. Bu blok (profile_image/  */
/* cv_url'in aksine) TEK satırlık bir alan DEĞİL, çok satırlı bir YAML     */
/* haritasıdır (bkz. _config.yml'deki güncel yorum) — bu yüzden tek        */
/* satırlık PROFIL_IMAGE_SATIR_REGEX/CV_URL_SATIR_REGEX deseni burada      */
/* KULLANILAMAZ. Bunun yerine "social:" satırından, bir SONRAKİ girintisiz */
/* (üst seviye) satıra kadar olan TÜM bloğu yakalayıp, panelde düzenlenen  */
/* girdilerden YENİDEN üretilen bir YAML bloğuyla TAMAMEN DEĞİŞTİRİYORUZ   */
/* — kısmi/satır bazlı bir güncelleme değil, blok bazlı bir güncelleme.    */
/*                                                                          */
/* Her girdi { key, label, url } üçlüsüdür. "key" sadece dahili bir        */
/* kimliktir (index.md'de <a> sırasını YAML'daki sırayla eşler); ekranda   */
/* sadece "label" görünür. url BOŞSA index.md o girdiyi hiç render etmez   */
/* (bkz. index.md {% if veri.url and veri.url != "" %}) — yani bir girdiyi */
/* "hazır değil ama ileride doldurulacak" hâlde tutmak, satırı SİLMEDEN de */
/* mümkündür.                                                              */
/* ---------------------------------------------------------------------- */

// "social:" satırından, İLK girintisiz (yani ^ ile başlayan, boşluk/tab
// olmayan bir karakterle devam eden) sonraki satıra KADAR olan tüm bloğu
// yakalar. Dosyanın sonuna kadar başka üst seviye anahtar yoksa dosya
// sonuna kadar yakalar ($). "s" (dotAll) bayrağı YOK çünkü '.' zaten her
// satırı [\s\S] ile kapsıyoruz; "m" ile ^ / $ satır başı/sonunu eşliyoruz.
/* Anasayfa bağlantı KATEGORİLERİ: artık sabit değil — panelden eklenir/silinir/yeniden adlandırılır. _config.yml'de "social_categories:" bloğunda
 * { id: "Görünen Ad" } olarak tutulur ve HER kayıtta Türkçe alfabetik (tr) sırayla yazılır; index.md dosyadaki sırayı olduğu gibi kullanır.
 * Kategorisi olmayan / silinmiş kategoriye bağlı bağlantılar anasayfada en altta "Diğer" başlığı altında görünür (hiçbir bağlantı kaybolmaz). */
const VARSAYILAN_KATEGORILER = [
  { id: "akademik", ad: "Akademik & Araştırma" }, { id: "okuma", ad: "Okuma & Kültür" },
  { id: "sosyal", ad: "Sosyal & İletişim" }, { id: "yazilim", ad: "Yazılım & Projeler" },
];
const trKarsilastir = new Intl.Collator("tr", { sensitivity: "base", numeric: true }).compare;
const kategorileriSirala = (liste) => [...liste].sort((x, y) => trKarsilastir(x.ad, y.ad) || x.id.localeCompare(y.id));
let BAGLANTI_KATEGORILERI = kategorileriSirala(VARSAYILAN_KATEGORILER);
const BAGLANTI_KATEGORI_TAHMIN = {
  github: "yazilim", playstore: "yazilim", linkedin: "sosyal", twitter: "sosyal", instagram: "sosyal", youtube: "sosyal", nsosyal: "sosyal",
  orcid: "akademik", academia: "akademik", researchgate: "akademik", scholar: "akademik", kitap1000: "okuma", substack: "okuma",
};
const baglantiKategorisiGecerli = (k) => !!k && BAGLANTI_KATEGORILERI.some((c) => c.id === k);

const SOCIAL_KATEGORI_REGEX = /^social_categories:[ \t]*\r?\n((?:[ \t]+.*(?:\r?\n|$))*)/m;
/** "social_categories:" bloğunu [{id, ad}] olarak okur; blok yoksa null (varsayılanlar kullanılır). */
function socialKategorileriniAyristir(icerik) {
  const m = icerik.match(SOCIAL_KATEGORI_REGEX);
  if (!m) return null;
  const sonuc = [];
  for (const satir of m[1].split(/\r?\n/)) {
    const e = satir.match(/^[ \t]+([A-Za-z0-9_-]+):[ \t]*("(?:[^"\\]|\\.)*"|'[^']*'|[^#\r\n]*?)[ \t]*(#.*)?$/);
    if (!e) continue;
    let v = e[2].trim();
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) v = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    else if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) v = v.slice(1, -1).replace(/''/g, "'");
    sonuc.push({ id: e[1], ad: v || e[1] });
  }
  return kategorileriSirala(sonuc);
}
function socialKategoriBlokuUret(kategoriler) {
  const satirlar = ["social_categories:"];
  for (const { id, ad } of kategorileriSirala(kategoriler)) satirlar.push(`  ${id}: ${yamlCiftTirnakliYaz(ad)}`);
  return satirlar.join("\n") + "\n";
}
function configIcindeKategorileriYaz(icerik, kategoriler) {
  const blok = socialKategoriBlokuUret(kategoriler);
  if (SOCIAL_KATEGORI_REGEX.test(icerik)) return icerik.replace(SOCIAL_KATEGORI_REGEX, blok);
  // Blok yoksa "social:" bloğunun hemen ÖNÜNE ekle (index.md ikisini birlikte okur); o da yoksa dosya sonuna.
  if (SOCIAL_BLOK_REGEX.test(icerik)) return icerik.replace(/^social:[ \t]*\r?\n/m, (m0) => `${blok}\n${m0}`);
  return `${icerik}${icerik.endsWith("\n") ? "" : "\n"}${blok}`;
}

const SOCIAL_BLOK_REGEX = /^social:[ \t]*\r?\n((?:[ \t]+.*(?:\r?\n|$))*)/m;

/** _config.yml içindeki "social:" bloğunu ayrıştırıp
 * [{ key, label, url }, ...] dizisi döner. Blok yoksa boş dizi döner
 * (panel yine de çalışır, kaydedince blok baştan oluşturulur). */
function socialBlokunuAyristir(icerik) {
  const m = icerik.match(SOCIAL_BLOK_REGEX);
  if (!m) return [];
  const gövde = m[1];
  const sonuc = [];
  // Üst seviye girdi satırı: tam olarak 2 boşluk girintili "anahtar:"
  // (alt alanlar 4 boşluk girintili "label:"/"url:"). Bu, mevcut
  // _config.yml'in kendi girinti biçimiyle (bkz. dosyanın social: bloğu)
  // birebir uyumludur — panel de HER ZAMAN aynı girinti ile yazar, bu
  // yüzden okuma/yazma döngüsü kararlıdır.
  const GIRDI_BASLIK_REGEX = /^ {2}([A-Za-z0-9_-]+):[ \t]*\r?\n((?:[ \t]{3,}.*(?:\r?\n|$))*)/gm;
  let e;
  while ((e = GIRDI_BASLIK_REGEX.exec(gövde)) !== null) {
    const key = e[1];
    const altGovde = e[2] || "";
    const labelM = altGovde.match(/^[ \t]+label:[ \t]*("(?:[^"\\]|\\.)*"|'[^']*'|[^#\r\n]*?)[ \t]*(#.*)?$/m);
    const urlM = altGovde.match(/^[ \t]+url:[ \t]*("(?:[^"\\]|\\.)*"|'[^']*'|[^#\r\n]*?)[ \t]*(#.*)?$/m);
    const temizle = (ham) => {
      if (!ham) return "";
      let v = ham.trim();
      if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
        v = v.slice(1, -1).replace(/\\"/g, '"');
      } else if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) {
        v = v.slice(1, -1).replace(/''/g, "'");
      }
      return v;
    };
    const katM = altGovde.match(/^[ \t]+category:[ \t]*("(?:[^"\\]|\\.)*"|'[^']*'|[^#\r\n]*?)[ \t]*(#.*)?$/m);
    const kat = temizle(katM ? katM[1] : "");
    sonuc.push({
      key,
      label: temizle(labelM ? labelM[1] : "") || key,
      url: temizle(urlM ? urlM[1] : ""),
      // Açıkça yazılmış kategori geçerliyse o; yazılmamışsa (eski girdi) anahtardan tahmin; ikisi de yoksa "" (kategorisiz → "Diğer").
      category: katM ? (baglantiKategorisiGecerli(kat) ? kat : "") : (baglantiKategorisiGecerli(BAGLANTI_KATEGORI_TAHMIN[key]) ? BAGLANTI_KATEGORI_TAHMIN[key] : ""),
      // Dosyadan okunan HER girdi "mevcut" sayılır — key'i SABİT kalır,
      // kullanıcı etiketi sonradan değiştirse bile (bkz. baglantiYeniEkle
      // ve baglantilariKaydet'teki "yeniMi" mantığı). Aksi hâlde her
      // etiket düzeltmesinde YAML'daki anahtar (ve dolayısıyla index.md'de
      // <a> sırası) gereksiz yere değişirdi.
      yeniMi: false,
    });
  }
  return sonuc;
}

/** YAML içinde güvenli çift tırnaklı bir string üretir (" ve \ karakterlerini
 * escape eder) — hem label hem url için kullanılır, ikisi de kullanıcı
 * girdisi olduğundan tırnak/özel karakter içerebilir. */
function yamlCiftTirnakliYaz(deger) {
  const guvenli = String(deger || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${guvenli}"`;
}

/** [{ key, label, url }, ...] dizisinden _config.yml uyumlu "social:" YAML
 * bloğunu (baştaki "social:" satırı DAHİL, sondaki "# ---..." ayırıcı
 * HARİÇ) üretir. socialBlokunuAyristir ile TAM SİMETRİK girinti kullanır. */
function socialBlokuUret(girdiler) {
  const satirlar = ["social:"];
  for (const { key, label, url, category } of girdiler) {
    satirlar.push(`  ${key}:`);
    satirlar.push(`    label: ${yamlCiftTirnakliYaz(label)}`);
    satirlar.push(`    category: ${yamlCiftTirnakliYaz(baglantiKategorisiGecerli(category) ? category : "")}`);
    satirlar.push(`    url: ${yamlCiftTirnakliYaz(url)}`);
  }
  return satirlar.join("\n") + "\n";
}

function configIcindeSocialBlokunuYaz(icerik, girdiler) {
  const yeniBlok = socialBlokuUret(girdiler);
  if (SOCIAL_BLOK_REGEX.test(icerik)) {
    return icerik.replace(SOCIAL_BLOK_REGEX, yeniBlok);
  }
  // Blok hiç yoksa (ör. biri _config.yml'den elle sildiyse) dosya sonuna ekle.
  const ayirici = icerik.endsWith("\n") ? "" : "\n";
  return `${icerik}${ayirici}${yeniBlok}`;
}

/** Kullanıcının panelde girdiği serbest metinden (ör. "Google Scholar")
 * dahili bir YAML anahtarı üretir — Türkçe karakterleri sadeleştirir,
 * boşlukları alt çizgiye çevirir, sadece a-z/0-9/_ bırakır. Aynı anahtar
 * zaten varsa sonuna -2, -3 vb. ekleyerek çakışmayı önler.
 *
 * BUG DÜZELTMESİ: Türkçe harf haritası (küçük harfe çevirmeden ÖNCE)
 * hem küçük HEM büyük harfleri kapsamalı — profilDosyaAdiTemizle'deki
 * (satır ~4302) AYNI harita burada da kullanılıyor. Bunun nedeni: JS'in
 * String.prototype.toLowerCase() metodu "İ" (Türkçe büyük noktalı I)
 * karakterini TÜRKÇE KURALINA GÖRE değil, Unicode genel kuralına göre
 * çevirir — sonuç "i" değil, "i" + görünmez bir "combining dot above"
 * karakterinden oluşan 2 kod noktalı bir dizidir. Bu görünmez karakter
 * daha sonra harf sayılmayıp alt çizgiye dönüştüğü için "ORCİD" gibi bir
 * etiket "orc_id" gibi beklenmedik şekilde bölünürdü. Çözüm: haritalamayı
 * .toLowerCase() çağrılmadan ÖNCE, büyük harfleriyle birlikte yapmak. */
function baglantiAnahtarUret(label, mevcutAnahtarlar) {
  const TR_HARF = {
    ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u",
    Ç: "c", Ğ: "g", I: "i", İ: "i", Ö: "o", Ş: "s", Ü: "u",
  };
  let taban = String(label || "baglanti")
    .split("")
    .map((c) => TR_HARF[c] || c)
    .join("")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!taban) taban = "baglanti";
  let aday = taban;
  let sayac = 2;
  while (mevcutAnahtarlar.includes(aday)) {
    aday = `${taban}_${sayac}`;
    sayac += 1;
  }
  return aday;
}

let BAGLANTILAR_SHA = null;
// Panelde o an düzenlenmekte olan girdiler — DOM'a bire bir yansır,
// kaydetme anında buradan YAML üretilir (hakkimda formundaki iki
// textarea'nın tersine, burada girdi sayısı değişken olduğu için tek bir
// dizi state'i tutmak, her satırı DOM'dan tek tek okumaktan daha güvenilirdir).
let BAGLANTILAR_LISTESI = [];

function baglantiSatiriOlustur(girdi, index) {
  const satir = document.createElement("div");
  const bosMu = !girdi.url || !girdi.url.trim();
  satir.className = bosMu ? "bg-satir bg-satir-bos" : "bg-satir";
  satir.dataset.index = String(index);
  satir.innerHTML = `
    ${bosMu ? '<span class="bg-satir-bos-etiket">URL boş — kaydedilse bile anasayfada görünmeyecek</span>' : ""}
    <div class="form-field">
      <label>Görünen Ad (Etiket)</label>
      <input type="text" class="bg-label-input" value="${escapeHtml(girdi.label)}" placeholder="ör. Google Scholar">
    </div>
    <div class="form-field">
      <label>Kategori</label>
      <select class="bg-kategori-input"><option value=""${!girdi.category ? " selected" : ""}>— Kategorisiz (Diğer) —</option>${BAGLANTI_KATEGORILERI.map((c) => `<option value="${escapeHtml(c.id)}"${girdi.category === c.id ? " selected" : ""}>${escapeHtml(c.ad)}</option>`).join("")}</select>
    </div>
    <div class="form-field">
      <label>Bağlantı (URL)</label>
      <input type="url" class="bg-url-input" value="${escapeHtml(girdi.url)}" placeholder="https://...">
    </div>
    <button type="button" class="btn-danger bg-satir-sil-btn">Sil</button>
  `;
  satir.querySelector(".bg-label-input").addEventListener("input", (e) => {
    BAGLANTILAR_LISTESI[index].label = e.target.value;
    bgDurumGuncelle();
  });
  satir.querySelector(".bg-kategori-input").addEventListener("change", (e) => {
    BAGLANTILAR_LISTESI[index].category = e.target.value;
    bgDurumGuncelle();
  });
  satir.querySelector(".bg-url-input").addEventListener("input", (e) => {
    BAGLANTILAR_LISTESI[index].url = e.target.value;
    bgDurumGuncelle();
    // Boş/dolu durumu değiştikçe ipucu şeridini canlı güncelle.
    const yeniBosMu = !e.target.value.trim();
    satir.classList.toggle("bg-satir-bos", yeniBosMu);
    let ipucu = satir.querySelector(".bg-satir-bos-etiket");
    if (yeniBosMu && !ipucu) {
      ipucu = document.createElement("span");
      ipucu.className = "bg-satir-bos-etiket";
      ipucu.textContent = "URL boş — kaydedilse bile anasayfada görünmeyecek";
      satir.prepend(ipucu);
    } else if (!yeniBosMu && ipucu) {
      ipucu.remove();
    }
  });
  satir.querySelector(".bg-satir-sil-btn").addEventListener("click", () => {
    if (!confirm(`"${girdi.label || girdi.key}" bağlantısını silmek istediğine emin misin?`)) return;
    BAGLANTILAR_LISTESI.splice(index, 1);
    baglantilarListesiniCiz();
  });
  return satir;
}


/* ---- Sosyal bağlantılar: alfabetik (tr+en uyumlu) sıralama, arama, kaydedilmemiş değişiklik takibi ---- */
const bgNorm = (m) => String(m || "").toLocaleLowerCase("tr").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ı/g, "i");
const baglantilariSirala = () => { BAGLANTILAR_LISTESI.sort((a, b) => trKarsilastir(a.label || "", b.label || "") || String(a.key).localeCompare(String(b.key))); };
let BG_ARAMA = "", BG_KAT_ARAMA = "", BG_ILK = null;
const bgAnlik = () => ({
  l: BAGLANTILAR_LISTESI.map((g) => ({ k: g.yeniMi ? "" : g.key, label: (g.label || "").trim(), url: (g.url || "").trim(), c: baglantiKategorisiGecerli(g.category) ? g.category : "" })).sort((a, b) => (a.k + a.label).localeCompare(b.k + b.label)),
  k: BAGLANTI_KATEGORILERI.map((c) => ({ id: c.id, ad: c.ad })).sort((a, b) => a.id.localeCompare(b.id)),
});
const bgIlkAl = () => { BG_ILK = JSON.stringify(bgAnlik()); };
const bgKirliMi = () => BG_ILK !== null && JSON.stringify(bgAnlik()) !== BG_ILK;
function bgDurumGuncelle(metin) {
  const el = document.getElementById("bg-kayit-durumu"); if (!el) return;
  if (metin) { el.textContent = metin; el.className = "pnl-bg-durum pnl-kayitli"; return; }
  const kirli = bgKirliMi();
  el.textContent = kirli ? "● Kaydedilmemiş değişiklik var" : "✔ Tüm değişiklikler kayıtlı";
  el.className = `pnl-bg-durum ${kirli ? "pnl-bekliyor" : "pnl-kayitli"}`;
}
function bgAramaUygula() {
  const q = bgNorm(BG_ARAMA).trim(); let gorunen = 0;
  document.querySelectorAll("#bg-liste .bg-satir").forEach((satir) => {
    const g = BAGLANTILAR_LISTESI[Number(satir.dataset.index)]; if (!g) return;
    const kat = BAGLANTI_KATEGORILERI.find((c) => c.id === g.category)?.ad || "";
    const uygun = !q || [g.label, g.url, g.key, kat].some((m) => bgNorm(m).includes(q));
    satir.hidden = !uygun; if (uygun) gorunen++;
  });
  const sayac = document.getElementById("bg-sayac"); if (sayac) sayac.textContent = q ? `${gorunen} / ${BAGLANTILAR_LISTESI.length} bağlantı` : `${BAGLANTILAR_LISTESI.length} bağlantı`;
}
function bgKatAramaUygula() {
  const q = bgNorm(BG_KAT_ARAMA).trim(); let gor = 0;
  document.querySelectorAll("#bg-kategori-kutu .bg-kat-satir").forEach((li) => { const gir = li.querySelector("input"); li.hidden = !!q && !bgNorm(gir?.value).includes(q); if (!li.hidden) gor++; });
  const ks = document.getElementById("bg-kat-sayac"); if (ks) ks.textContent = q ? `${gor} / ${BAGLANTI_KATEGORILERI.length} kategori` : `${BAGLANTI_KATEGORILERI.length} kategori`;
}
/** Kaydetmeden önce kullanıcıya gösterilecek değişiklik özeti (+ eklenen, ~ değişen, − silinen). */
function bgDegisiklikOzeti() {
  const ilk = JSON.parse(BG_ILK), simdi = bgAnlik(), ozet = [];
  const ilkL = new Map(ilk.l.filter((x) => x.k).map((x) => [x.k, x])), simdiK = new Set();
  const katAd = (arr, id) => arr.find((c) => c.id === id)?.ad || "Diğer";
  for (const g of simdi.l) {
    if (!g.k) { ozet.push(`+ Yeni bağlantı: ${g.label || "(adsız)"} → ${g.url || "(adres boş: sitede görünmez)"}`); continue; }
    simdiK.add(g.k); const o = ilkL.get(g.k); if (!o) continue;
    const f = []; if (o.label !== g.label) f.push(`ad “${o.label}” → “${g.label}”`); if (o.url !== g.url) f.push("adres değişti"); if (o.c !== g.c) f.push(`kategori ${katAd(ilk.k, o.c)} → ${katAd(simdi.k, g.c)}`);
    if (f.length) ozet.push(`~ ${g.label || o.label}: ${f.join(", ")}`);
  }
  for (const [k, o] of ilkL) if (!simdiK.has(k)) ozet.push(`− Silinen bağlantı: ${o.label}`);
  const ilkK = new Map(ilk.k.map((c) => [c.id, c.ad])), simdiKat = new Map(simdi.k.map((c) => [c.id, c.ad]));
  for (const [id, ad] of simdiKat) { if (!ilkK.has(id)) ozet.push(`+ Yeni kategori: ${ad}`); else if (ilkK.get(id) !== ad) ozet.push(`~ Kategori adı: “${ilkK.get(id)}” → “${ad}”`); }
  for (const [id, ad] of ilkK) if (!simdiKat.has(id)) ozet.push(`− Silinen kategori: ${ad}`);
  return ozet;
}

/* ---- Kategori yönetimi paneli (ekle / yeniden adlandır / sil; her zaman alfabetik) ---- */
function kategoriPaneliniCiz() {
  let kutu = document.getElementById("bg-kategori-kutu");
  if (!kutu) {
    kutu = document.createElement("section");
    kutu.id = "bg-kategori-kutu";
    kutu.className = "bg-kat-kutu";
    document.getElementById("bg-liste").before(kutu);
  }
  kutu.replaceChildren();
  const baslik = document.createElement("div");
  baslik.className = "bg-panel-baslik";
  const baslikMetin = document.createElement("h3");
  baslikMetin.textContent = "Kategoriler";
  const katSayac = document.createElement("span");
  katSayac.id = "bg-kat-sayac";
  katSayac.className = "bg-rozet";
  katSayac.textContent = `${BAGLANTI_KATEGORILERI.length} kategori`;
  baslik.append(baslikMetin, katSayac);
  const bilgi = document.createElement("p");
  bilgi.className = "muted bg-ipucu";
  bilgi.textContent = "Yeni/değişen kategoriler kaydedilene kadar yerinde kalır; kaydedince alfabetik sıraya girer. Silinen kategorideki bağlantılar “Diğer”e düşer.";
  const liste = document.createElement("ul");
  liste.className = "bg-kat-liste";
  const kullanimSayisi = (id) => BAGLANTILAR_LISTESI.filter((g) => g.category === id).length;
  for (const kat of BAGLANTI_KATEGORILERI) {
    const li = document.createElement("li");
    li.className = "bg-kat-satir";
    const girdi = document.createElement("input");
    girdi.type = "text";
    girdi.value = kat.ad;
    girdi.maxLength = 60;
    girdi.setAttribute("aria-label", `${kat.ad} kategorisinin adı`);
    girdi.addEventListener("change", () => {
      const yeniAd = girdi.value.trim();
      const cakisma = BAGLANTI_KATEGORILERI.some((c) => c.id !== kat.id && trKarsilastir(c.ad, yeniAd) === 0);
      if (!yeniAd || cakisma) { girdi.value = kat.ad; return; }
      kat.ad = yeniAd;                                           // [0194] yerinde kalır; sıralama kaydedilince
      kategoriPaneliniCiz();
      baglantilarListesiniCiz();
    });
    const sayi = document.createElement("span");
    sayi.className = "muted bg-kat-sayi";
    sayi.textContent = `${kullanimSayisi(kat.id)} bağlantı`;
    if (kat.yeni) li.classList.add("bg-yeni-oge");
    const sil = document.createElement("button");
    sil.type = "button";
    sil.className = "btn-danger bg-kat-sil";
    sil.textContent = "✕";
    sil.title = "Kategoriyi sil";
    sil.setAttribute("aria-label", `${kat.ad} kategorisini sil`);
    sil.addEventListener("click", () => {
      const n = kullanimSayisi(kat.id);
      const ek = n ? ` Bu kategorideki ${n} bağlantı silinmez; “Kategorisiz” kalır ve anasayfada en altta “Diğer” başlığında görünür.` : "";
      if (!confirm(`“${kat.ad}” kategorisi silinsin mi?${ek}`)) return;
      for (const g of BAGLANTILAR_LISTESI) if (g.category === kat.id) g.category = "";
      BAGLANTI_KATEGORILERI = BAGLANTI_KATEGORILERI.filter((c) => c.id !== kat.id);
      kategoriPaneliniCiz();
      baglantilarListesiniCiz();
    });
    li.append(girdi, sayi, sil);
    liste.append(li);
  }
  if (!BAGLANTI_KATEGORILERI.length) {
    const bos = document.createElement("li");
    bos.className = "muted";
    bos.textContent = "Hiç kategori yok: tüm bağlantılar anasayfada “Diğer” başlığında görünür. Aşağıdan yeni kategori ekleyebilirsin.";
    liste.append(bos);
  }
  const yeni = document.createElement("div");
  yeni.className = "bg-kat-yeni";
  const yeniGirdi = document.createElement("input");
  yeniGirdi.type = "text";
  yeniGirdi.maxLength = 60;
  yeniGirdi.placeholder = "＋ Yeni kategori adı";
  yeniGirdi.setAttribute("aria-label", "Yeni kategori adı");
  const ekle = document.createElement("button");
  ekle.type = "button";
  ekle.className = "btn-secondary";
  ekle.textContent = "Ekle";
  const ekleIsle = () => {
    const ad = yeniGirdi.value.trim();
    if (!ad) return;
    if (BAGLANTI_KATEGORILERI.some((c) => trKarsilastir(c.ad, ad) === 0)) { yeniGirdi.setCustomValidity("Bu kategori zaten var."); yeniGirdi.reportValidity(); yeniGirdi.setCustomValidity(""); return; }
    const id = baglantiAnahtarUret(ad, BAGLANTI_KATEGORILERI.map((c) => c.id));
    BAGLANTI_KATEGORILERI = [{ id, ad, yeni: true }, ...BAGLANTI_KATEGORILERI];   // [0194] en üstte; kaydedilince alfabetik
    kategoriPaneliniCiz();
    baglantilarListesiniCiz();
    document.getElementById("bg-kategori-kutu")?.querySelector(".bg-kat-yeni input")?.focus();
  };
  ekle.addEventListener("click", ekleIsle);
  yeniGirdi.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ekleIsle(); } });
  yeni.append(yeniGirdi, ekle);
  const katAra = document.createElement("input");
  katAra.type = "search"; katAra.className = "bg-kat-ara"; katAra.placeholder = "Kategori ara…"; katAra.setAttribute("aria-label", "Kategorilerde ara"); katAra.value = BG_KAT_ARAMA;
  katAra.addEventListener("input", () => { BG_KAT_ARAMA = katAra.value; bgKatAramaUygula(); });
  kutu.append(baslik, bilgi, katAra, liste, yeni);
  bgKatAramaUygula();
}

function baglantilarListesiniCiz() {
  const liste = document.getElementById("bg-liste");
  liste.innerHTML = "";
  if (BAGLANTILAR_LISTESI.length === 0) {
    const bos = document.createElement("p");
    bos.className = "muted";
    bos.textContent = 'Henüz hiç bağlantı yok — "+ Yeni Bağlantı Ekle" ile ilk bağlantını ekleyebilirsin.';
    liste.appendChild(bos);
    return;
  }
  // [0194] Alfabetik sıralama YALNIZCA yükleme/kaydetme sonrasında uygulanır; ekleme/düzenleme sırasında satırlar yerinde kalır (gözden kaybolmaz).
  BAGLANTILAR_LISTESI.forEach((girdi, i) => {
    liste.appendChild(baglantiSatiriOlustur(girdi, i));
  });
  bgAramaUygula();
  bgDurumGuncelle();
}

async function baglantilariYukle() {
  const durumEl = document.getElementById("bg-durum");
  const msgEl = document.getElementById("bg-message");
  if (!GH_BAGLI) {
    showMessage(msgEl, 'Önce "GitHub Bağlantısı" sekmesinden bağlantını doğrula.', "error");
    return;
  }
  const btn = document.getElementById("bg-yukle-btn");
  btn.disabled = true;
  btn.textContent = "Yükleniyor...";
  try {
    // Önce yeni konum (_data/sosyal.yml); henüz taşınmamış eski kurulumlarda _config.yml'den okunur ve ilk kayıtta yeni dosyaya yazılır.
    let dosya = await ghGetContents(SOSYAL_YOLU);
    BAGLANTILAR_SHA = dosya ? dosya.sha : null;
    if (!dosya) dosya = await ghGetContents(CONFIG_YOLU);
    if (!dosya) throw new Error("_data/sosyal.yml (ya da eski _config.yml) repoda bulunamadı.");
    const icerik = b64Decode(dosya.content.replace(/\n/g, ""));
    BAGLANTI_KATEGORILERI = socialKategorileriniAyristir(icerik) || kategorileriSirala(VARSAYILAN_KATEGORILER);
    BAGLANTILAR_LISTESI = socialBlokunuAyristir(icerik);
    baglantilariSirala();
    BAGLANTI_KATEGORILERI = kategorileriSirala(BAGLANTI_KATEGORILERI);
    bgIlkAl();
    kategoriPaneliniCiz();
    baglantilarListesiniCiz();
    bgDurumGuncelle();

    document.getElementById("bg-form-alani").hidden = false;
    durumEl.textContent = "Mevcut bağlantılar yüklendi — aşağıdan ekleyip/düzenleyip kaydedebilirsin.";
    msgEl.hidden = true;
  } catch (err) {
    showMessage(msgEl, `Yüklenemedi: ${trHata(err)}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Mevcut Bağlantıları Yükle";
  }
}

function baglantiYeniEkle() {
  // BUG DÜZELTMESİ: eskiden burada "yeni_baglanti" SABİT metninden hemen
  // bir "key" üretilip satıra yapıştırılıyordu — kullanıcı etikete ne
  // yazarsa yazsın (ör. "1000 Kitap") bu anahtar bir daha HİÇ
  // güncellenmiyordu, kaydedince YAML'a "yeni_baglanti" (ya da çakışma
  // varsa "yeni_baglanti_2", "_3"...) olarak gidiyordu — kodun içindeki
  // anahtar ile panelde görünen/girilen etiket birbirini hiç tutmuyordu.
  // Çözüm: "key" burada SABİTLENMİYOR, sadece "yeniMi: true" ile
  // işaretleniyor — gerçek anahtar, kaydetme anında (baglantilariKaydet)
  // o satırın SON HÂLDEKİ etiketinden türetilir. "key" alanı yine de
  // (geçici olarak) doldurulur çünkü baglantiSatiriOlustur/silme mantığı
  // bir anahtara ihtiyaç duyar (ör. "Sil" onay mesajında) — ama bu geçici
  // değer kaydetmeden önce mutlaka gerçek etikete göre YENİDEN üretilir.
  const mevcutAnahtarlar = BAGLANTILAR_LISTESI.map((g) => g.key);
  BAGLANTILAR_LISTESI.unshift({                                   // [0194] en üstte görünür; kaydedilince alfabetik yerine geçer
    key: baglantiAnahtarUret("", mevcutAnahtarlar),
    label: "",
    url: "",
    category: "",
    yeniMi: true,
  });
  baglantilarListesiniCiz();
  // Az önce eklenen satırın etiket kutusuna odaklan — kullanıcı hemen
  // yazmaya başlayabilsin.
  BG_ARAMA = ""; const araKutu = document.getElementById("bg-ara"); if (araKutu) araKutu.value = ""; bgAramaUygula();
  const yeniSatir = [...document.querySelectorAll("#bg-liste .bg-satir")].find((r) => { const g = BAGLANTILAR_LISTESI[Number(r.dataset.index)]; return g?.yeniMi && !g.label; });
  yeniSatir?.querySelector(".bg-label-input")?.focus();
}

async function baglantilariKaydet() {
  const msgEl = document.getElementById("bg-message");
  if (!GH_BAGLI) {
    showMessage(msgEl, 'Önce "GitHub Bağlantısı" sekmesinden bağlantını doğrula.', "error");
    return;
  }
  if (!BAGLANTILAR_SHA) {
    showMessage(msgEl, 'Önce "Mevcut Bağlantıları Yükle" ile dosyayı çek.', "error");
    return;
  }

  // BUG DÜZELTMESİ: "key" artık burada, KAYDETME ANINDA belirleniyor —
  // baglantiYeniEkle() sırasında SABİTLENMİYOR (bkz. o fonksiyondaki not).
  // Mevcut (dosyadan yüklenmiş, yeniMi=false) satırlar için "key" SABİT
  // kalır — kullanıcı sadece etiketi düzeltse bile YAML'daki anahtar
  // (ve dolayısıyla index.md'deki buton sırası) değişmez. YENİ eklenen
  // (yeniMi=true) satırlar için "key", o satırın SON HÂLDEKİ etiketinden
  // türetilir — böylece "1000 Kitap" yazıp kaydettiğinizde YAML'a
  // "1000_kitap" gibi ETİKETLE TUTARLI bir anahtar gider, "yeni_baglanti"
  // gibi anlamsız bir isim DEĞİL. Anahtarlar SIRAYLA üretilir (bir öncekiyle
  // çakışmayı da hesaba katarak) ki aynı oturumda iki yeni satıra aynı
  // etiket yazılırsa ikisi de "_2" ekiyle ayrışsın.
  const uretilenAnahtarlar = BAGLANTILAR_LISTESI.filter((g) => !g.yeniMi).map((g) => g.key);
  const gonderilecek = BAGLANTILAR_LISTESI.map((g) => {
    const temizLabel = (g.label || "").trim();
    let key = g.key;
    if (g.yeniMi) {
      key = baglantiAnahtarUret(temizLabel, uretilenAnahtarlar);
      uretilenAnahtarlar.push(key);
    }
    return {
      key,
      label: temizLabel || key,
      url: (g.url || "").trim(),
      category: baglantiKategorisiGecerli(g.category) ? g.category : "",
    };
  });

  // Aynı anahtarın YAML'da iki kez geçmesi (ör. iki farklı satırın aynı
  // "key"e sahip olması, teorik olarak sadece elle _config.yml'i bozarsa
  // olur) geçersiz/öngörülemez bir YAML üretir — kaydetmeden önce erkenden
  // ve açıkça reddediyoruz.
  const anahtarlar = gonderilecek.map((g) => g.key);
  const tekrarEden = anahtarlar.find((k, i) => anahtarlar.indexOf(k) !== i);
  if (tekrarEden) {
    showMessage(msgEl, `İç hata: "${tekrarEden}" anahtarı birden fazla satırda var. Sayfayı yenileyip tekrar dene.`, "error");
    return;
  }

  // Alfabetik (tr+en uyumlu) yazım: dosyadaki sıra anasayfadaki sırayla aynıdır.
  gonderilecek.sort((x, y) => trKarsilastir(x.label, y.label) || x.key.localeCompare(y.key));
  const ozet = bgDegisiklikOzeti();
  if (!ozet.length) { showMessage(msgEl, "Değişiklik yok — kaydedilecek bir şey bulunamadı.", "success"); bgDurumGuncelle(); return; }
  const bosUrl = gonderilecek.filter((g) => !g.url).length;
  if (!(await onayIste({ baslik: "Sosyal bağlantılar yayınlansın mı?", ozet, onayMetin: "Evet, kaydet ve yayınla",
    not: `${bosUrl ? `${bosUrl} bağlantının adresi boş: sitede görünmeyecek. ` : ""}Değişiklikler _data/sosyal.yml dosyasına tek commit olarak yazılır; anasayfada 1-2 dakika içinde alfabetik sırayla görünür.` }))) {
    showMessage(msgEl, "Vazgeçildi — hiçbir şey kaydedilmedi.", "success"); return;
  }
  const btn = document.getElementById("bg-kaydet-btn");
  btn.disabled = true;
  btn.textContent = "Kaydediliyor...";
  try {
    const dosya = await ghGetContents(SOSYAL_YOLU); // yoksa null: dosya ilk kez oluşturulur (sha verilmez)
    const icerik = dosya ? b64Decode(dosya.content.replace(/\n/g, "")) : "";
    const guncel = configIcindeKategorileriYaz(configIcindeSocialBlokunuYaz(icerik, gonderilecek), BAGLANTI_KATEGORILERI);
    await ghPutFile(SOSYAL_YOLU, b64Encode(guncel), "_data/sosyal.yml: bağlantılar güncellendi", dosya ? dosya.sha : undefined);

    // DOĞRULAMA: dosyayı geri oku, yazılanın aynısı mı kontrol et; form açık kalır, yeni sha ile düzenlemeye devam edilebilir.
    const dogrula = await ghGetContents(SOSYAL_YOLU);
    if (!dogrula) throw new Error("Yazıldı ama dosya geri okunamadı; sayfayı yenileyip kontrol et.");
    const okunan = b64Decode(dogrula.content.replace(/\n/g, ""));
    const geri = socialBlokunuAyristir(okunan), geriKat = socialKategorileriniAyristir(okunan) || [];
    const ayni = geri.length === gonderilecek.length && gonderilecek.every((g, i) => geri[i] && geri[i].key === g.key && geri[i].url === g.url && geri[i].label === g.label && (geri[i].category || "") === g.category) && geriKat.length === BAGLANTI_KATEGORILERI.length;
    if (!ayni) throw new Error("Yazıldı fakat geri okunan içerik gönderilenle eşleşmiyor; “Mevcut Bağlantıları Yükle” ile kontrol et.");
    BAGLANTILAR_SHA = dogrula.sha;
    BAGLANTILAR_LISTESI = geri;
    baglantilariSirala();                                         // kaydedildiği an alfabetik sıraya girer
    BAGLANTI_KATEGORILERI = kategorileriSirala(BAGLANTI_KATEGORILERI);
    bgIlkAl();
    kategoriPaneliniCiz();
    baglantilarListesiniCiz();
    const saat = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
    bgDurumGuncelle(`✔ Kaydedildi ve doğrulandı (${saat}) — ${geri.length} bağlantı`);
    showMessage(msgEl, `Kaydedildi, GitHub'a commit edildi ve geri okunarak doğrulandı (${geri.length} bağlantı, ${geriKat.length} kategori). Anasayfada 1-2 dakika içinde görünür.`, "success");
    document.getElementById("bg-durum").textContent = "Kaydedildi ve doğrulandı. Düzenlemeye devam edebilirsin.";
  } catch (err) {
    showMessage(msgEl, `Kaydedilemedi: ${trHata(err)}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Kaydet ve Yayınla";
  }
}

function wireBaglantilarSosyal() {
  const navLink = document.querySelector('#gy-nav a[data-section="baglantilar"]');
  const bolum = document.getElementById("baglantilar");

  // SADECE admin/owner — bkz. worker.js "_config.yml" için "social" alan
  // karşılaştırması (yalnizAdminYolu bloğu, CONFIG_YOLU_SABIT dalı) ve
  // profil fotoğrafı/hakkımda/CV ile AYNI desen. Bu istemci tarafı kontrol
  // sadece bir kolaylık; gerçek yetki sınırı Worker'dadır.
  if (GIRIS_YAPAN_PROFIL?.role !== "admin" && GIRIS_YAPAN_PROFIL?.role !== "owner") {
    navLink?.remove();
    bolum?.remove();
    return;
  }
  // "Yetki Ayarları" (migration 0048 deseni) — owner bu özelliği admin
  // için kapatmış olabilir (bkz. OZELLIK_KATALOGU "baglanti_yonetimi").
  // owner bu kontrole hiç girmez (yukarıdaki if zaten geçirdi).
  if (GIRIS_YAPAN_PROFIL?.role === "admin" && !ozellikErisimVarMiClient("baglanti_yonetimi")) {
    navLink?.remove();
    bolum?.remove();
    return;
  }

  document.getElementById("bg-yukle-btn").addEventListener("click", baglantilariYukle);
  document.getElementById("bg-yeni-ekle-btn").addEventListener("click", baglantiYeniEkle);
  document.getElementById("bg-kaydet-btn").addEventListener("click", baglantilariKaydet);
  document.getElementById("bg-ara")?.addEventListener("input", (e) => { BG_ARAMA = e.target.value; bgAramaUygula(); });
  window.addEventListener("beforeunload", (e) => { if (bgKirliMi()) { e.preventDefault(); e.returnValue = ""; } });
}


/*                                                                          */
/* _config.yml'deki `cv_url` alanına yazar/okur (profilYapilandirmasiniOku/ */
/* configIcindeProfilYoluYaz ile AYNI regex tabanlı yaklaşım, farklı bir    */
/* alan adı için). Anasayfa ({% if site.cv_url and site.cv_url != "" %}) ve */
/* /cv/ sayfası (cv/index.md) bu alanı build zamanında okuyup butonu/       */
/* yönlendirmeyi otomatik gösterir ya da gizler — bu JS dosyası SADECE      */
/* _config.yml'i günceller, anasayfadaki görünürlüğü DOĞRUDAN etkilemez     */
/* (bir sonraki Jekyll build'inde, yani commit'ten 1-2 dakika sonra yansır).*/
/*                                                                          */
/* İki yöntem: (1) PDF'i GitHub'a assets/cv/ altına yükle → cv_url o        */
/* dosyanın RAW/Pages adresi olur; (2) dış bir https:// URL'i doğrudan      */
/* cv_url'e yaz. İkisi ayrı YÖNTEM ama AYNI ALANI (cv_url) günceller — yani */
/* biri kullanılıyorken diğerine geçmek eskisinin üzerine yazar (ikisi      */
/* birden aktif olamaz, tıpkı profil fotoğrafında olduğu gibi TEK bir       */
/* "mevcut" durum vardır).                                                  */
/* ---------------------------------------------------------------------- */
const CV_URL_SATIR_REGEX = /^cv_url:[ \t]*("[^"]*"|'[^']*'|[^#\r\n]*?)?[ \t]*(#.*)?$/m;
// GitHub Pages'in kendi domain'inden servis edilen bir dosya için _config.yml
// içine site göreli ("/assets/cv/...") bir yol yazıyoruz — anasayfa/CV
// sayfası bunu zaten `site.cv_url` olarak DOĞRUDAN <a href>/<meta refresh>
// içinde kullanıyor, bu yüzden ya TAM bir https:// URL ya da "/" ile
// başlayan site-göreli bir yol olmalı.

function wireCv() {
  const navLink = document.querySelector('#gy-nav a[data-section="cv"]');
  const bolum = document.getElementById("cv");

  // SADECE admin/owner — bkz. worker.js YOL KISITLARI notu (assets/ ve
  // _config.yml zaten sadece admin/owner'a açık, CV bu ikisini kullanıyor).
  if (GIRIS_YAPAN_PROFIL?.role !== "admin" && GIRIS_YAPAN_PROFIL?.role !== "owner") {
    navLink?.remove();
    bolum?.remove();
    document.querySelector('#hk-sekmeler [data-hk="cv"]')?.remove();
    return;
  }
  // "Yetki Ayarları" (migration 0048) — owner'ın verdiği örnek TAM OLARAK
  // bu: "CV yükleme sadece owner'da olsun, admin'de olmasın". owner bu
  // kontrole hiç girmez (yukarıdaki if zaten geçirdi).
  if (GIRIS_YAPAN_PROFIL?.role === "admin" && !ozellikErisimVarMiClient("cv_yonetimi")) {
    navLink?.remove();
    bolum?.remove();
    document.querySelector('#hk-sekmeler [data-hk="cv"]')?.remove();
    return;
  }

  CV_PANEL = cvPaneliKur({ ghGetContents, ghPutFile, ghDeleteFile, b64Encode, b64Decode, CONFIG_YOLU, supabase, showMessage, trHata, panelListeleriniTazele });
  CV_PANEL.yukle().catch((h) => console.warn("CV paneli yüklenemedi:", h));
}
let CV_PANEL = null;

function cvIcindeUrlYaz(icerik, yeniDegerYaml) {
  const eslesme = icerik.match(CV_URL_SATIR_REGEX);
  const yorum = eslesme && eslesme[2] ? `   ${eslesme[2]}` : "";
  const yeniSatir = `cv_url: ${yeniDegerYaml}${yorum}`;
  if (eslesme) return icerik.replace(CV_URL_SATIR_REGEX, yeniSatir);
  // Satır _config.yml'de hiç yoksa (ör. çok eski bir kopya) başa eklenir —
  // profilYapilandirmasiniOku/configIcindeProfilYoluYaz'daki AYNI davranış.
  return `${yeniSatir}\n${icerik}`;
}

/* _config.yml içeriğini okuyup cv_url değerini (varsa) döner. Satır yoksa
 * ya da değeri boşsa deger=null döner. */
async function cvYapilandirmasiniOku() {
  const dosya = await ghGetContents(CONFIG_YOLU);
  if (!dosya) throw new Error("_config.yml bulunamadı.");
  const icerik = b64Decode(dosya.content.replace(/\n/g, ""));
  const eslesme = icerik.match(CV_URL_SATIR_REGEX);
  let deger = null;
  if (eslesme) {
    const ham = (eslesme[1] || "").trim().replace(/^["']|["']$/g, "").trim();
    if (ham) deger = ham;
  }
  return { deger, icerik, sha: dosya.sha };
}

async function cvUrlGuncelle(yeniDeger) {
  const { icerik, sha } = await cvYapilandirmasiniOku();
  const guncel = cvIcindeUrlYaz(icerik, `"${yeniDeger}"`);
  await ghPutFile(CONFIG_YOLU, b64Encode(guncel), `_config.yml: cv_url güncellendi`, sha);
}

async function cvUrlTemizle() {
  const { icerik, sha, deger } = await cvYapilandirmasiniOku();
  if (!deger) return; // zaten boş
  const guncel = cvIcindeUrlYaz(icerik, `""`);
  await ghPutFile(CONFIG_YOLU, b64Encode(guncel), "_config.yml: cv_url temizlendi", sha);
}

/** Site-göreli ("/assets/...") bir cv_url'i GitHub repo yoluna çevirir
 * (baştaki "/" kaldırılır). Dış (https://) bir URL ise null döner —
 * repoda karşılığı olmadığı için "sil" işleminde GitHub'dan dosya
 * silinmeye çalışılmaz, sadece _config.yml temizlenir. */
function cvUrlRepoYoluMu(deger) {
  if (!deger || /^https?:\/\//i.test(deger)) return null;
  return deger.replace(/^\/+/, "");
}

// migration 0049 — Supabase Storage'a yüklenen CV'nin sabit dosya adı ve
// bucket'ı. cvSupabaseYukle bu adı kullanır; cvUrlSupabaseYoluMu de bir
// cv_url değerinin bu bucket'tan mı geldiğini (silme/durum gösterimi için)
// anlamak amacıyla AYNI deseni arar.
const CV_SUPABASE_BUCKET = "cv-dosyalari";
const CV_SUPABASE_DOSYA_ADI = "ozgecmis.pdf";

/** Bir cv_url değeri, migration 0049'daki 'cv-dosyalari' Supabase Storage
 * bucket'ından mı geliyor? (getPublicUrl çıktısı her zaman ".../storage/v1/
 * object/public/cv-dosyalari/..." biçimindedir.) */
function cvUrlSupabaseYoluMu(deger) {
  return !!deger && deger.includes(`/storage/v1/object/public/${CV_SUPABASE_BUCKET}/`);
}

async function cvDurumYukle() {
  // [0194] Tek kaynak: CV_PANEL (R2 + Supabase + dış bağlantı). Eski GitHub-only gösterim kaldırıldı; panel henüz kurulmadıysa
  // wireCv() bittiğinde kendisi yükler (eski kod burada "CV eklenmemiş" yazıp yeni paneli eziyordu).
  if (!CV_PANEL) return;
  if (GIRIS_YAPAN_PROFIL?.role !== "admin" && GIRIS_YAPAN_PROFIL?.role !== "owner") return;
  await CV_PANEL.yukle();
}

async function cvPdfYukle() {
  const msgEl = document.getElementById("cv-message");
  if (GIRIS_YAPAN_PROFIL?.role !== "admin" && GIRIS_YAPAN_PROFIL?.role !== "owner") {
    showMessage(msgEl, "Bu işlem için yetkin yok — CV'yi sadece admin değiştirebilir.", "error");
    return;
  }
  if (!GH_BAGLI) {
    showMessage(msgEl, 'Önce "GitHub Bağlantısı" sekmesinden bağlantını doğrula.', "error");
    return;
  }
  const dosyaInput = document.getElementById("cv-dosya");
  const dosya = dosyaInput.files[0];
  if (!dosya) {
    showMessage(msgEl, "Önce bir PDF dosyası seç.", "error");
    return;
  }
  if (dosya.type && dosya.type !== "application/pdf" && !dosya.name.toLowerCase().endsWith(".pdf")) {
    showMessage(msgEl, "Sadece PDF dosyası yükleyebilirsin.", "error");
    return;
  }

  const btn = document.getElementById("cv-yukle-btn");
  btn.disabled = true;
  btn.textContent = "Yükleniyor...";
  try {
    const { deger: eskiDeger } = await cvYapilandirmasiniOku();
    const eskiRepoYolu = cvUrlRepoYoluMu(eskiDeger);
    const eskiSupabaseYoluMu = cvUrlSupabaseYoluMu(eskiDeger);

    // Dosya adını sabit tutuyoruz (profil fotoğrafındaki gibi orijinal adı
    // korumak yerine) — CV genelde tek bir dosya olarak kalır ve /cv/
    // linkinin İÇERİĞİ değişse de KENDİSİ (path) sabit kalırsa, tarayıcı
    // önbelleği/paylaşılan linkler için biraz daha öngörülebilir olur.
    // Yine de dosya uzantısı her zaman ".pdf" olacak şekilde zorlanır.
    const yeniYol = "assets/cv/ozgecmis.pdf";
    const base64 = await dosyayiBase64eCevir(dosya);

    if (eskiRepoYolu === yeniYol) {
      const mevcut = await ghGetContents(yeniYol);
      await ghPutFile(yeniYol, base64, "CV güncellendi", mevcut ? mevcut.sha : null);
    } else {
      await ghPutFile(yeniYol, base64, `CV eklendi (${yeniYol})`, null);
      // Eski CV dış bir URL'ydi ya da farklı bir dosyaydıysa, eğer GitHub'a
      // yüklenmiş bir dosyaysa temizle — dış bir URL'yse zaten silinecek bir
      // repo dosyası yok.
      if (eskiRepoYolu && eskiRepoYolu !== yeniYol) {
        try {
          const eskiDosya = await ghGetContents(eskiRepoYolu);
          if (eskiDosya) await ghDeleteFile(eskiRepoYolu, eskiDosya.sha, `Eski CV kaldırıldı (${eskiRepoYolu})`);
        } catch (e) {
          // Eski dosya silinemedi (ör. zaten yoktu); kritik değil, devam et.
        }
      }
    }
    // Eski CV Supabase Storage'a yüklenmişse (bkz. cvSupabaseYukle), artık
    // GitHub'a geçildiği için orayı da temizliyoruz — CV HER ZAMAN tek bir
    // kaynakta dursun, eski kopyalar Storage kotasını gereksiz tüketmesin.
    if (eskiSupabaseYoluMu) {
      try {
        await supabase.storage.from(CV_SUPABASE_BUCKET).remove([CV_SUPABASE_DOSYA_ADI]);
      } catch (e) {
        // kritik değil, devam et.
      }
    }

    await cvUrlGuncelle("/" + yeniYol);
    showMessage(msgEl, "CV yüklendi ve GitHub'a commit edildi — 1-2 dakika içinde /cv/ ve anasayfadaki buton güncellenecektir.", "success");
    dosyaInput.value = "";
    document.getElementById("cv-dosya-supabase").value = "";
    document.getElementById("cv-dis-url").value = "";
    await panelListeleriniTazele();
    cvDurumYukle();
  } catch (err) {
    showMessage(msgEl, `Yüklenemedi: ${trHata(err)}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "GitHub'a Yükle / Değiştir";
  }
}

/*
 * migration 0049 — CV'yi GitHub'a HİÇ commit etmeden, doğrudan Supabase
 * Storage'ın public "cv-dosyalari" bucket'ına yükler (blog yazılarındaki
 * "Sadece Supabase'te Yayınla" ile AYNI felsefe). supabase.storage
 * client'ı doğrudan çağrılır — bu Worker'a (GitHub PAT'ına) hiç gitmez,
 * yetki tamamen Storage RLS politikalarınca (bkz. migration 0049
 * cv_storage_yazabilir_mi — migration 0048'in "Yetki Ayarları" kısıtını da
 * kapsıyor) uygulanır.
 */
async function cvSupabaseYukle() {
  const msgEl = document.getElementById("cv-message");
  if (GIRIS_YAPAN_PROFIL?.role !== "admin" && GIRIS_YAPAN_PROFIL?.role !== "owner") {
    showMessage(msgEl, "Bu işlem için yetkin yok — CV'yi sadece admin değiştirebilir.", "error");
    return;
  }
  const dosyaInput = document.getElementById("cv-dosya-supabase");
  const dosya = dosyaInput.files[0];
  if (!dosya) {
    showMessage(msgEl, "Önce bir PDF dosyası seç.", "error");
    return;
  }
  if (dosya.type && dosya.type !== "application/pdf" && !dosya.name.toLowerCase().endsWith(".pdf")) {
    showMessage(msgEl, "Sadece PDF dosyası yükleyebilirsin.", "error");
    return;
  }

  const btn = document.getElementById("cv-supabase-yukle-btn");
  btn.disabled = true;
  btn.textContent = "Yükleniyor...";
  try {
    const { data: uploadData, error: uploadErr } = await supabase.storage
      .from(CV_SUPABASE_BUCKET)
      .upload(CV_SUPABASE_DOSYA_ADI, dosya, { upsert: true, contentType: "application/pdf" });
    if (uploadErr) throw uploadErr;

    const { data: urlData } = supabase.storage.from(CV_SUPABASE_BUCKET).getPublicUrl(uploadData.path);
    const publicUrl = urlData.publicUrl;

    // Eski CV GitHub'a yüklenmişse (bkz. cvPdfYukle), artık Supabase'e
    // geçildiği için oradaki dosyayı da temizliyoruz — CV HER ZAMAN tek bir
    // kaynakta dursun. GitHub yazma yetkisi GH_BAGLI'ya (Worker bağlantısı)
    // bağlı olduğundan, bağlı değilse bu adım sessizce atlanır (kritik
    // değil — _config.yml zaten aşağıda güncellenip yeni kaynağı gösterecek,
    // eski GitHub dosyası kullanılmayan bir artık olarak kalır).
    if (GH_BAGLI) {
      try {
        const { deger: eskiDeger } = await cvYapilandirmasiniOku();
        const eskiRepoYolu = cvUrlRepoYoluMu(eskiDeger);
        if (eskiRepoYolu) {
          const eskiDosya = await ghGetContents(eskiRepoYolu);
          if (eskiDosya) await ghDeleteFile(eskiRepoYolu, eskiDosya.sha, `CV Supabase'e taşındı, eski GitHub dosyası kaldırıldı (${eskiRepoYolu})`);
        }
        await cvUrlGuncelle(publicUrl);
      } catch (e) {
        // _config.yml GitHub Worker bağlantısı üzerinden güncellenir — bu
        // adım başarısız olursa kullanıcıyı BİLGİLENDİR (sessizce yutma,
        // aksi halde dosya yüklenir ama cv_url hiç güncellenmez, /cv/ eski
        // adresi göstermeye devam eder).
        throw new Error(
          `Dosya Supabase'e yüklendi ama _config.yml güncellenemedi (GitHub bağlantısı gerekiyor): ${trHata(e)}`
        );
      }
    } else {
      throw new Error(
        'Dosya Supabase\'e yüklendi ama cv_url\'ü güncellemek için "GitHub Bağlantısı" sekmesinden bağlantını doğrulaman gerekiyor (cv_url, GitHub\'daki _config.yml içinde tutuluyor).'
      );
    }

    showMessage(
      msgEl,
      "CV Supabase'e yüklendi ve cv_url güncellendi — 1-2 dakika içinde /cv/ ve anasayfadaki buton güncellenecektir.",
      "success"
    );
    dosyaInput.value = "";
    document.getElementById("cv-dosya").value = "";
    document.getElementById("cv-dis-url").value = "";
    await panelListeleriniTazele();
    cvDurumYukle();
  } catch (err) {
    showMessage(msgEl, `Yüklenemedi: ${trHata(err)}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Supabase'e Yükle / Değiştir";
  }
}

async function cvDisUrlKaydet() {
  const msgEl = document.getElementById("cv-message");
  if (GIRIS_YAPAN_PROFIL?.role !== "admin" && GIRIS_YAPAN_PROFIL?.role !== "owner") {
    showMessage(msgEl, "Bu işlem için yetkin yok — CV'yi sadece admin değiştirebilir.", "error");
    return;
  }
  if (!GH_BAGLI) {
    showMessage(msgEl, 'Önce "GitHub Bağlantısı" sekmesinden bağlantını doğrula.', "error");
    return;
  }
  const urlInput = document.getElementById("cv-dis-url");
  const url = urlInput.value.trim();
  if (!url) {
    showMessage(msgEl, "Önce bir bağlantı gir.", "error");
    return;
  }
  if (!/^https:\/\//i.test(url)) {
    showMessage(msgEl, "Sadece https:// ile başlayan adresler kabul edilir.", "error");
    return;
  }

  const btn = document.getElementById("cv-dis-url-kaydet-btn");
  btn.disabled = true;
  btn.textContent = "Kaydediliyor...";
  try {
    const { deger: eskiDeger } = await cvYapilandirmasiniOku();
    const eskiRepoYolu = cvUrlRepoYoluMu(eskiDeger);
    const eskiSupabaseYoluMu = cvUrlSupabaseYoluMu(eskiDeger);
    // Eskiden GitHub'a yüklenmiş bir PDF varsa, dış bir bağlantıya
    // geçildiğinde artık kullanılmayacağı için temizlenir (isteğe bağlı bir
    // iyileştirme — başarısız olursa sessizce devam edilir).
    if (eskiRepoYolu) {
      try {
        const eskiDosya = await ghGetContents(eskiRepoYolu);
        if (eskiDosya) await ghDeleteFile(eskiRepoYolu, eskiDosya.sha, `CV dış bağlantıya taşındı, eski dosya kaldırıldı (${eskiRepoYolu})`);
      } catch (e) {
        // kritik değil, devam et.
      }
    }
    // Eskiden Supabase Storage'a yüklenmiş bir PDF varsa AYNI şekilde temizle.
    if (eskiSupabaseYoluMu) {
      try {
        await supabase.storage.from(CV_SUPABASE_BUCKET).remove([CV_SUPABASE_DOSYA_ADI]);
      } catch (e) {
        // kritik değil, devam et.
      }
    }
    await cvUrlGuncelle(url);
    showMessage(msgEl, "Dış bağlantı kaydedildi — 1-2 dakika içinde /cv/ ve anasayfadaki buton güncellenecektir.", "success");
    urlInput.value = "";
    document.getElementById("cv-dosya").value = "";
    document.getElementById("cv-dosya-supabase").value = "";
    await panelListeleriniTazele();
    cvDurumYukle();
  } catch (err) {
    showMessage(msgEl, `Kaydedilemedi: ${trHata(err)}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Bu Bağlantıyı Kaydet";
  }
}

async function cvKaldir() {
  const msgEl = document.getElementById("cv-message");
  if (GIRIS_YAPAN_PROFIL?.role !== "admin" && GIRIS_YAPAN_PROFIL?.role !== "owner") {
    showMessage(msgEl, "Bu işlem için yetkin yok — CV'yi sadece admin kaldırabilir.", "error");
    return;
  }
  if (!GH_BAGLI) {
    showMessage(msgEl, 'Önce "GitHub Bağlantısı" sekmesinden bağlantını doğrula.', "error");
    return;
  }
  try {
    const { deger } = await cvYapilandirmasiniOku();
    if (!deger) {
      showMessage(msgEl, "Zaten kayıtlı bir CV yok.", "error");
      return;
    }
    if (!confirm("CV'yi kaldırmak istediğine emin misin? Anasayfadaki buton kaybolacak ve /cv/ adresi \"henüz eklenmedi\" mesajı gösterecek.")) return;

    const btn = document.getElementById("cv-sil-btn");
    btn.disabled = true;
    try {
      const repoYolu = cvUrlRepoYoluMu(deger);
      if (repoYolu) {
        try {
          const dosya = await ghGetContents(repoYolu);
          if (dosya) await ghDeleteFile(repoYolu, dosya.sha, `CV kaldırıldı (${repoYolu})`);
        } catch (e) {
          // Dosya zaten yoksa/okunamıyorsa yine de _config.yml temizlenir.
        }
      }
      // Supabase Storage'a yüklenmişse (migration 0049) AYNI şekilde temizle.
      if (cvUrlSupabaseYoluMu(deger)) {
        try {
          await supabase.storage.from(CV_SUPABASE_BUCKET).remove([CV_SUPABASE_DOSYA_ADI]);
        } catch (e) {
          // kritik değil, _config.yml yine de temizlenecek.
        }
      }
      await cvUrlTemizle();
      showMessage(msgEl, "CV kaldırıldı — 1-2 dakika içinde anasayfadaki buton kaybolacak.", "success");
      document.getElementById("cv-dosya").value = "";
      document.getElementById("cv-dis-url").value = "";
      await panelListeleriniTazele();
      cvDurumYukle();
    } finally {
      btn.disabled = false;
    }
  } catch (err) {
    showMessage(msgEl, `Kaldırılamadı: ${trHata(err)}`, "error");
  }
}

/* ---------------------------------------------------------------------- */
/* YETKİ AYARLARI (migration 0048) — SADECE owner. "Adminin hangi alana    */
/* erişimi olsun/olmasın" sorusunu owner'ın panelden, kod yazmadan          */
/* yönetebildiği matris. Aşağıdaki OZELLIK_KATALOGU listesindeki her       */
/* özelliğin KENDİ "rolSutunlari" alanı vardır (bkz. o listedeki yorumlar) */
/* — böylece bazı özellikler (profil fotoğrafı/hakkımda/CV) sadece admin  */
/* sütununu, bazıları (özel içerik/dosya paylaşımı) admin+manager         */
/* sütununu gösterebilir. owner sütunu hiç yok çünkü owner asla           */
/* kısıtlanamaz (bkz. migration'daki trigger); editor/user/special_user   */
/* için hiçbir özellikte sütun yok çünkü onlar zaten bu özelliklere sabit */
/* kodda hiç erişemiyor, owner için kısacak bir şey yok. YENİ bir özellik */
/* eklenip BAŞKA bir rol için de kısıtlama gerekiyorsa, sadece o          */
/* özelliğin rolSutunlari'na ekleme yapman ve YA_ROL_ETIKETLERI'ne o      */
/* rolün Türkçe etiketini eklemen yeterli — tablo geri kalanını otomatik  */
/* hesaplar.                                                              */
/* ---------------------------------------------------------------------- */
const YA_ROL_ETIKETLERI = {
  user: "Üye (User)",
  special_user: "Özel Üye (Special User)",
  editor: "Yazar (Editor)",
  admin: "Yönetici (Admin)",
  manager: "İçerik Sorumlusu (Manager)",
  owner: "Site Sahibi (Owner)",
};

function wireYetkiAyarlari() {
  const navLink = document.querySelector('#gy-nav a[data-section="yetki-ayarlari"]');
  const bolum = document.getElementById("yetki-ayarlari");

  // SADECE owner — bkz. migration 0048 owner_ozellik_erisimi_ayarla/
  // ozellik_erisimlerini_getir (ikisi de is_owner() zorunlu kılıyor,
  // burası SADECE görünürlük kolaylığı, asıl sınır veritabanında).
  const sahip = GIRIS_YAPAN_PROFIL?.role === "owner";
  if (!sahip && !(GIRIS_YAPAN_PROFIL?.role === "admin" && YETKI_AYARLARI_ERISIMI)) {
    navLink?.remove();
    bolum?.remove();
    return;
  }

  yetkiAyarlariTablosunuYukle();

  if (!sahip) {
    // Yetkili Yönetici: sekmeler artık BOŞ KALMAZ. Notlarım (kişi bazlı) ve Dosya Yöneticisi izinleri gerçekten yüklenir; sunucu
    // (migration 0108) yalnızca admin DIŞI roller/kişiler için yazmaya izin verir. Erişim Kalkanı: üye bazlı izin listesi Yöneticiye açık, site geneli ayarlar Site Sahibi'nde (boş ekran yok).
    // Erişim Kalkanı: panel yüklenir; Yönetici için yalnızca üye bazlı "kilitli siteyi görme izni" listesi (migration 0109), site geneli ayarlar Site Sahibi'nde.
    import("../notlar/yetki-paneli.js").then((m) => m.kur()).catch((err) => console.warn("Kullanıcı bazlı yetki paneli yüklenemedi:", err));
    return;
  }

  // Kullanıcı bazlı bölüm (Notlarım — Kişisel Not Kasası) — ayrı dosya, hata olsa matris etkilenmez.
  import("../notlar/yetki-paneli.js")
    .then((m) => m.kur())
    .catch((err) => console.warn("Kullanıcı bazlı yetki paneli yüklenemedi:", err));
}

async function yetkiAyarlariTablosunuYukle() {
  const alan = document.getElementById("ya-tablo-alani");
  const msgEl = document.getElementById("ya-message");
  const sahipMi = GIRIS_YAPAN_PROFIL?.role === "owner";
  try {
    const { data, error } = await supabase.rpc("ozellik_erisimlerini_getir");
    if (error) throw error;

    // data: [{ozellik_anahtari, rol, izinli, updated_at}, ...] — SADECE
    // GERÇEKTEN kısıtlanmış (izinli=false) satırlar döner (bkz. migration
    // § 4 yorumu). Hızlı bakış için (özellik, rol) -> izinli haritası kur;
    // haritada olmayan her kombinasyon "izinli" (varsayılan) demektir.
    const kisitHaritasi = {};
    for (const satir of data || []) {
      kisitHaritasi[`${satir.ozellik_anahtari}::${satir.rol}`] = satir.izinli;
    }

    // Varsayılan KAPALI özellikler (kaynak: donusturucu | sistem_yedek | kapali): açık olanlar ayrı RPC'lerden gelir.
    const acikHaritasi = {};
    let adminErisimi = false;
    try {
      const { data: dn, error: dnErr } = await supabase.rpc("donusturucu_yetkilerini_getir");
      if (!dnErr) {
        for (const r of dn || []) acikHaritasi[`donusturucu::${r.rol}`] = !!r.can_use_converter;
      }
    } catch (_e) { /* migration 0077 yoksa satır kapalı görünür */ }
    try {
      const { data: sy, error: syErr } = await supabase.rpc("owner_sistem_export_yetkilerini_getir");
      if (!syErr) for (const r of sy || []) acikHaritasi[`sistem_yedek::${r.rol}`] = !!r.can_export_system;
    } catch (_e) { /* migration 0074 yoksa satır kapalı görünür */ }
    try {
      const { data: kp, error: kpErr } = sahipMi ? await supabase.rpc("kapali_ozellikleri_getir") : { data: [] };
      if (!kpErr) for (const r of kp || []) {
        acikHaritasi[`${r.ozellik_anahtari}::${r.rol}`] = !!r.acik;
        if (r.ozellik_anahtari === "yetki_ayarlari" && r.rol === "admin") adminErisimi = !!r.acik;
      }
    } catch (_e) { /* migration 0078 yoksa satır kapalı görünür */ }
    const yaIzinli = (ozellik, rol) =>
      ozellik.kaynak ? acikHaritasi[`${ozellik.anahtar}::${rol}`] === true : kisitHaritasi[`${ozellik.anahtar}::${rol}`] !== false;

    // Tüm özelliklerin rolSutunlari'nın BİRLEŞİMİ — sütun başlıklarını
    // oluşturur (ilk görülme sırasına göre, katalog sırasını takip eder).
    // Yetkili admin, admin rolünün anahtarlarını göremez/değiştiremez (kendi yetkisini genişletemez).
    const yaRoller = (o) => (o.rolSutunlari || ["admin"]).filter((r) => sahipMi || (r !== "admin" && r !== "owner"));
    // ALFABETİK DÜZEN (Türkçe sıralama): özellik başlıkları ve rol sütunları A→Z; "Tüm roller" sütunu hep en sonda.
    const KATALOG_ALFABETIK = [...OZELLIK_KATALOGU].sort((a, b) => a.baslik.localeCompare(b.baslik, "tr"));
    const tumRoller = [];
    KATALOG_ALFABETIK.forEach((o) => {
      yaRoller(o).forEach((r) => {
        if (!tumRoller.includes(r)) tumRoller.push(r);
      });
    });
    // Rol hiyerarşisi: soldan sağa Üye → Özel Üye → Yazar → İçerik Sorumlusu → Yönetici (artan yetki); bilinmeyen roller sona.
    const ROL_HIYERARSI = ["user", "special_user", "editor", "manager", "admin", "owner"];
    const rolSira = (r) => { const i = ROL_HIYERARSI.indexOf(r); return i < 0 ? 99 : i; };
    tumRoller.sort((a, b) => rolSira(a) - rolSira(b));

    // "Tüm roller" sütunu: bir satırdaki (birden çok rolü olan) özelliği o satırın BÜTÜN
    // rolleri için tek tıkla kapatır/açar (altta yetkiAyariniTopluKaydet).
    const basliklar =
      tumRoller.map((r) => `<th scope="col">${escapeHtml(YA_ROL_ETIKETLERI[r] || r)}</th>`).join("") +
      '<th scope="col">Tüm roller</th>';

    const satirlarHtml = KATALOG_ALFABETIK.map((ozellik) => {
      const ozellikRolleri = yaRoller(ozellik);
      if (!ozellikRolleri.length) return "";
      const hucreler = tumRoller.map((rol) => {
        // Bu özellik bu rol için hiç tanımlı değilse (ör. "CV Yönetimi"
        // satırında "manager" sütunu) — manager zaten bu özelliğe sabit
        // kodda hiç erişemiyor, kısacak bir şey yok, boş hücre göster.
        if (!ozellikRolleri.includes(rol)) {
          return `<td class="ya-hucre-yok" aria-hidden="true" role="presentation">—</td>`;
        }
        const izinli = yaIzinli(ozellik, rol); // normal özellikler: yoksa varsayılan izinli; kaynaklılar: yoksa kapalı
        const rolEtiketi = YA_ROL_ETIKETLERI[rol] || rol;
        return `
          <td role="cell" data-label="${escapeHtml(rolEtiketi)}">
            <label class="ya-mini-toggle">
              <input type="checkbox" aria-label="${escapeHtml(`${ozellik.baslik} — ${rolEtiketi}`)}" data-ya-ozellik="${escapeHtml(ozellik.anahtar)}" data-ya-rol="${escapeHtml(rol)}" ${izinli ? "checked" : ""}>
              <span class="ya-mini-track"><span class="ya-mini-thumb"></span></span>
            </label>
          </td>`;
      }).join("");
      const hepsiIzinli = ozellikRolleri.every((r) => yaIzinli(ozellik, r));
      const masterHucre =
        ozellikRolleri.length > 1
          ? `<td role="cell" data-label="Tüm roller">
            <label class="ya-mini-toggle" title="Bu özelliği tüm roller için aç/kapat">
              <input type="checkbox" aria-label="${escapeHtml(`${ozellik.baslik} — tüm roller`)}" data-ya-master="${escapeHtml(ozellik.anahtar)}" ${hepsiIzinli ? "checked" : ""}>
              <span class="ya-mini-track"><span class="ya-mini-thumb"></span></span>
            </label>
          </td>`
          : `<td class="ya-hucre-yok" aria-hidden="true" role="presentation">—</td>`;
      return `
        <tr role="row" data-ya-ara="${escapeHtml(`${ozellik.baslik} ${ozellik.aciklama} ${ozellik.anahtar} ${ozellikRolleri.map((r) => YA_ROL_ETIKETLERI[r] || r).join(" ")}`.toLocaleLowerCase("tr"))}">
          <td role="rowheader" class="ya-ozellik-hucre">
            <span class="ya-ozellik-adi">${escapeHtml(ozellik.baslik)}
              <button type="button" class="ya-bilgi-btn" data-ya-bilgi="${escapeHtml(ozellik.anahtar)}" aria-expanded="false" aria-label="${escapeHtml(ozellik.baslik)} hakkında bilgi" title="Bu yetki ne işe yarar?">ⓘ</button></span>
            <span class="ya-ozellik-aciklama">${escapeHtml(ozellik.aciklama)}</span>
          </td>
          ${hucreler}
          ${masterHucre}
        </tr>`;
    }).join("");

    // .ya-tablo-sarmal: dar alanda (telefon) tablo satırları karta dönüşür (dashboard.css,
    // container query); desteklemeyen eski tarayıcıda yatay kaydırma yedeği çalışır.
    alan.innerHTML = `
      <div class="ya-tablo-sarmal">
        <table class="ya-tablo" role="table">
          <thead role="rowgroup"><tr role="row"><th scope="col">Özellik</th>${basliklar}</tr></thead>
          <tbody role="rowgroup">${satirlarHtml}</tbody>
        </table>
      </div>
      <p id="ya-arama-bos" class="muted" hidden>Aramayla eşleşen özellik yok.</p>
      ${sahipMi ? `<div class="ya-ek-ayar" id="ya-ek-ayar">
        <label class="ya-mini-toggle">
          <input type="checkbox" id="ya-admin-erisim" ${adminErisimi ? "checked" : ""}>
          <span class="ya-mini-track"><span class="ya-mini-thumb"></span></span>
        </label>
        <label for="ya-admin-erisim" class="ya-ek-ayar-metin">
          <strong>Adminler Yetki Ayarları'na erişebilsin</strong>
          <span class="muted">Açıkken tüm yöneticiler bu Özellikler tablosunu görür ve admin DIŞI roller (içerik sorumlusu, yazar, özel üye, üye) için özellikleri açıp kapatabilir. Admin rolünün kendi anahtarlarını ve diğer izin sekmelerini (Erişim Kalkanı, Kilit İzinleri, Dosya Yöneticisi, Tezgâh) yalnızca sen yönetirsin.</span>
        </label>
      </div>` : ""}`;

    document.getElementById("ya-admin-erisim")?.addEventListener("change", async (e) => {
      const k = e.target; k.disabled = true;
      const { error } = await supabase.rpc("owner_kapali_ozellik_ayarla", { p_ozellik: "yetki_ayarlari", p_rol: "admin", p_acik: k.checked });
      k.disabled = false;
      if (error) { k.checked = !k.checked; showMessage(msgEl, `Kaydedilemedi: ${trHata(error)}`, "error"); return; }
      showMessage(msgEl, `Adminlerin Yetki Ayarları'na erişimi: ${k.checked ? "AÇIK" : "kapalı"}.`, "success");
    });
    yetkiBilgiKur(alan, OZELLIK_KATALOGU);
    yaAramaUygula();
    if (sahipMi) { try { const m = await import("./sistem-kilitleri.js"); await m.sistemKilitleriKur(alan, { supabase, katalog: OZELLIK_KATALOGU, bildir: (t, k) => showMessage(msgEl, t, k) }); } catch (h) { console.error("Sistem kilitleri kurulamadı:", h); } }

    alan.querySelectorAll('input[data-ya-ozellik]').forEach((input) => {
      input.addEventListener("change", async () => {
        await yetkiAyariniKaydet(input);
        yaMasterSenkronla(alan, input.dataset.yaOzellik);
      });
    });
    alan.querySelectorAll("input[data-ya-master]").forEach((master) => {
      master.addEventListener("change", () => yetkiAyariniTopluKaydet(master, alan));
    });
  } catch (err) {
    alan.innerHTML = '<p class="muted">Yüklenemedi.</p>';
    showMessage(msgEl, `Yetki ayarları yüklenemedi: ${trHata(err)}`, "error");
  }
}

// Özelliğin kaynağına göre doğru RPC: normal = kısıt tablosu (varsayılan açık); donusturucu/sistem_yedek/kapali = açık listesi (varsayılan kapalı).
function yaOzellikYaz(ozellik, rol, deger) {
  const kaynak = OZELLIK_KATALOGU.find((o) => o.anahtar === ozellik)?.kaynak;
  if (kaynak === "donusturucu") return supabase.rpc("donusturucu_yetkisi_ayarla", { p_rol: rol, p_izinli: deger });
  if (kaynak === "sistem_yedek") return supabase.rpc("owner_sistem_export_yetkisi_ayarla", { p_rol: rol, p_izinli: deger });
  if (kaynak === "kapali") return supabase.rpc("owner_kapali_ozellik_ayarla", { p_ozellik: ozellik, p_rol: rol, p_acik: deger });
  return supabase.rpc("owner_ozellik_erisimi_ayarla", { p_ozellik: ozellik, p_rol: rol, p_izinli: deger });
}

// Özellikler sekmesindeki arama kutusu: başlık, açıklama, anahtar ve rol adlarında arar (Türkçe büyük/küçük harf duyarlı değil).
function yaAramaUygula() {
  const girdi = document.getElementById("ya-arama-girdi");
  const sonuc = document.getElementById("ya-arama-sonuc");
  const bos = document.getElementById("ya-arama-bos");
  const satirlar = [...document.querySelectorAll("#ya-tablo-alani tr[data-ya-ara]")];
  const kelimeler = (girdi?.value || "").toLocaleLowerCase("tr").split(/\s+/).filter(Boolean);
  let gorunen = 0;
  for (const tr of satirlar) {
    const uygun = kelimeler.every((k) => tr.dataset.yaAra.includes(k));
    tr.hidden = !uygun;
    if (uygun) gorunen += 1;
  }
  if (bos) bos.hidden = !(satirlar.length && gorunen === 0);
  if (sonuc) sonuc.textContent = kelimeler.length ? `${gorunen} / ${satirlar.length} özellik gösteriliyor.` : "";
}
document.addEventListener("input", (e) => { if (e.target?.id === "ya-arama-girdi") yaAramaUygula(); });

// Satırdaki rol anahtarlarının hepsi açıksa "Tüm roller" anahtarı da açık görünsün.
function yaMasterSenkronla(alan, ozellik) {
  const master = alan.querySelector(`input[data-ya-master="${ozellik}"]`);
  if (!master) return;
  const roller = [...alan.querySelectorAll(`input[data-ya-ozellik="${ozellik}"]`)];
  master.checked = roller.length > 0 && roller.every((r) => r.checked);
}

// "Tüm roller": satırın her rolü için MEVCUT owner_ozellik_erisimi_ayarla RPC'sini çağırır.
async function yetkiAyariniTopluKaydet(master, alan) {
  const msgEl = document.getElementById("ya-message");
  const ozellik = master.dataset.yaMaster;
  const yeniDeger = master.checked;
  const roller = [...alan.querySelectorAll(`input[data-ya-ozellik="${ozellik}"]`)];

  master.disabled = true;
  roller.forEach((r) => (r.disabled = true));
  try {
    for (const r of roller) {
      const { error } = await yaOzellikYaz(ozellik, r.dataset.yaRol, yeniDeger);
      if (error) throw error;
      r.checked = yeniDeger;
    }
    const baslik = OZELLIK_KATALOGU.find((o) => o.anahtar === ozellik)?.baslik || ozellik;
    showMessage(
      msgEl,
      yeniDeger
        ? `"${baslik}" tüm roller için yeniden açıldı.`
        : `"${baslik}" tüm roller için kapatıldı. Bu rollerdeki hiç kimse artık kullanamaz.`,
      "success"
    );
  } catch (err) {
    showMessage(msgEl, `Kaydedilemedi: ${trHata(err)}`, "error");
    // kısmen uygulanmış olabilir: gerçek durumu yeniden yükleyip tabloyu doğrulat
    yetkiAyarlariTablosunuYukle();
  } finally {
    master.disabled = false;
    roller.forEach((r) => (r.disabled = false));
    yaMasterSenkronla(alan, ozellik);
  }
}

async function yetkiAyariniKaydet(input) {
  const msgEl = document.getElementById("ya-message");
  const ozellik = input.dataset.yaOzellik;
  const rol = input.dataset.yaRol;
  const yeniDeger = input.checked; // true = izinli (varsayılana dön), false = kısıtla

  input.disabled = true;
  try {
    const { error } = await yaOzellikYaz(ozellik, rol, yeniDeger);
    if (error) throw error;

    const ozellikBaslik = OZELLIK_KATALOGU.find((o) => o.anahtar === ozellik)?.baslik || ozellik;
    const rolEtiket = YA_ROL_ETIKETLERI[rol] || rol;
    showMessage(
      msgEl,
      yeniDeger
        ? `"${ozellikBaslik}" özelliği ${rolEtiket} için tekrar açıldı.`
        : `"${ozellikBaslik}" özelliği ${rolEtiket} için kapatıldı — bu rolden bu özellik artık hem panelde gizlenecek hem sunucu tarafında reddedilecek.`,
      "success"
    );
  } catch (err) {
    input.checked = !yeniDeger; // başarısızsa toggle'ı eski haline geri al
    showMessage(msgEl, `Kaydedilemedi: ${trHata(err)}`, "error");
  } finally {
    input.disabled = false;
  }
}

/* ------------------------------------------------------------------------------------------------------------------------------------------
 * Onay Kutusu köprüsü (tur 20): Onay Kutusu sekmesi sessionStorage'a "gy_bekleyen_eylem" yazar ve ilgili sekmeye geçer; burada form/liste hazır olunca
 * ya TAM düzenleyici (Yeni İçerik Ekle formu, tüm özellikleriyle) açılır ya da taslak GitHub'a yayınlanır (mevcut taslagiYayinla akışı).
 * ------------------------------------------------------------------------------------------------------------------------------------------ */
(function onayKutusuKoprusu() {
  async function dene() {
    let bek = null;
    try { bek = JSON.parse(sessionStorage.getItem("gy_bekleyen_eylem") || "null"); } catch { bek = null; }
    if (!bek) return false;
    const hazir = bek.eylem === "yayinla" ? document.getElementById("ic-liste") : document.getElementById("ic-title");
    if (!hazir) return false;
    sessionStorage.removeItem("gy_bekleyen_eylem");
    try { if (!TUM_ICERIKLER.length) await panelVerisiniYukleVeyaOnbellektenAl(); } catch { /* aşağıda bulunamazsa bildirilir */ }
    const item = TUM_ICERIKLER.find((i) => i.taslakId === bek.taslakId);
    if (!item) { window.alert("Taslak listede bulunamadı (başka bir yetkiyle oluşturulmuş ya da silinmiş olabilir). “Tüm Yazılar & Projeler”den dene."); return true; }
    const tur = item.tur || (String(item.path || "").includes("projects") ? "proje" : "blog");
    if (bek.eylem === "yayinla") await taslagiYayinla(item, tur, document.createElement("button")); else await icerikDuzenlemeyeYukle(item, tur);
    return true;
  }
  document.addEventListener("gy:bekleyen-eylem", () => { dene(); });
  let n = 0; const t = setInterval(async () => { try { if (await dene() || ++n > 60) clearInterval(t); } catch { clearInterval(t); } }, 700);
})();
