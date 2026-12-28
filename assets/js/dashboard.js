/*
 * assets/js/dashboard.js
 *
 * panel/dashboard.html için tek giriş noktası. Eskiden 6 ayrı sayfada
 * (admin.md, uye-ayarlari.md, admin-guvenlik.md, github-yonetim.md,
 * izleme-okuma-yonetim.md, mesajlar.md) bağımsız bağımsız çalışan 6 ayrı
 * script (admin.js, uye-ayarlari.js, admin-guvenlik.js,
 * github-yonetim/github-yonetim.js, izleme-okuma-yonetim/izleme-okuma-yonetim.js,
 * mesajlar.js) BU DOSYADAN TEK SATIR BİLE DEĞİŞMEDEN çağrılıyor.
 *
 * ÇÖZÜLEN 2 MİMARİ SORUN (bkz. panel/DASHBOARD-ENTEGRASYON.md):
 *
 *  1) YÖNLENDİRME ÇAKIŞMASI: auth-guard.js -> requireAuth() rol uymazsa
 *     window.location.replace(...) ile SAYFAYI TERK EDİYOR. 6 script'i
 *     aynı sayfada <script> ile statik yüklesek, ör. bir "editor" giriş
 *     yaptığında admin.js'in requireAuthOrShowError({role:['admin','manager']})
 *     çağrısı hemen sayfayı başka yere fırlatırdı. ÇÖZÜM: bu dosya ÖNCE
 *     TEK bir requireAuth({role:null}) ile oturumu/rolü öğrenir, sidebar'ı
 *     role göre çizer, her modülün asıl script'ini SADECE kullanıcı o
 *     sekmeye ilk kez tıkladığında dynamic import() ile yükler. Yetkisi
 *     olmayan bir modülün script'i O KULLANICI İÇİN HİÇ ÇALIŞTIRILMAZ.
 *
 *  2) ID ÇAKIŞMASI: panel/admin.md ve panel/github-yonetim.md içinde
 *     BİREBİR AYNI id'ler var: "icerik-ekle", "icerikler", "icerik-form"
 *     (iki ayrı, ilgisiz form/liste — biri özel/gizli içerik, diğeri
 *     GitHub'a yayınlanan yazılar/projeler). İkisi de aynı anda DOM'da
 *     olsaydı document.getElementById() hep İLKİNİ bulur, diğer script
 *     yanlış elemanlara bağlanırdı. ÇÖZÜM: bu iki çift <template> içinde
 *     tutulur (bkz. dashboard.html sonu) ve swapSlot() ile HER ZAMAN
 *     sadece biri gerçek DOM'a taşınır (clone DEĞİL, taşıma — aynı düğüm,
 *     event listener'lar korunur).
 *
 * KESİN KURAL: bu dosya admin.js/panel.js/uye-ayarlari.js/admin-guvenlik.js/
 * github-yonetim.js/izleme-okuma-yonetim.js/mesajlar.js içindeki TEK BİR
 * SATIRA bile dokunmaz. Hepsi olduğu gibi, değiştirilmeden import edilir.
 */

import { requireAuthOrShowError } from "./auth/auth-guard.js";
import { supabase } from "./core/supabase-client.js";
import { ayrilmayaIzinVarMi, sekmeSifirla } from "./core/gezinme-kilidi.js";
import { herhangiKorunan } from "./core/arka-plan-is.js";   // arka plan iş merkezi: çalışan/indirilmemiş iş varsa sekme değişimi ve otomatik yenileme işi bozmaz
import { hubCiz, sonKullanilanKaydet } from "./hub/hub.js";
// DEMO / VİTRİN MODU (migration 0083): rol 'demo' + sahte veri katmanı. Görünürlük TEK yerden gelir: demoSekmeAcikMi()
// (izinli sekme listesi + Site Sahibi'nin canlı yapılandırması). Ayrıntı: assets/js/demo/*.
import { isDemoMode, configHazir, demoSekmeAcikMi, demoHubKartiAcikMi } from "./demo/demo-durum.js";
import { hizliKur } from "./dashboard-hizli.js";
import { zayifSifreSeridiKur } from "./core/zayif-sifre-serit.js";
import { hata as trHata } from "./core/hata-metni.js";
import { altRotaKur, parcala } from "./core/alt-rota.js";

const ILK_HASH = location.hash;   // yönlendirici adresi sadeleştirmeden önce

/* ------------------------------------------------------------------ */
/* 1) Modül tanımları                                                  */
/* ------------------------------------------------------------------ */

// role: null (herkes) | "admin" | "owner" | ["editor","manager"] vb.
// auth-guard.js'teki requireAuth() ile BİREBİR AYNI kural burada da
// UI/gezinme amaçlı tekrarlanıyor (gerçek güvenlik yine RLS + her
// modülün kendi requireAuthOrShowError çağrısında).
const MODULES = {
  // Ana Ekran (Hub): yerleşik görünüm, ayrı script yok (bkz. hub/hub.js). Görünürlük: giriş yapmış herkes.
  hub: { yerlesik: true, role: null },
  gy: { src: "./github-yonetim/github-yonetim.js", role: ["editor", "manager"] },
  admin: { src: "./admin.js", role: ["admin", "manager"] },
  uye: { src: "./uye-ayarlari.js", role: "admin" },
  guvenlik: { src: "./admin-guvenlik.js", role: "admin" },
  // İzleme ve Okuma Yönetimi (migration 0108): görünürlük role DEĞİL, Yetki Ayarları › "izleme_okuma_yonetimi" anahtarına bağlı (VARSAYILAN KAPALI; owner her zaman).
  izleme: { src: "./izleme-okuma-yonetim/izleme-okuma-yonetim.js", role: null },
  // Site Duyuruları (migration 0113): görünürlük role DEĞİL, Yetki Ayarları › "duyuru_yonetimi" anahtarına bağlı (VARSAYILAN KAPALI; owner her zaman).
  duyuru: { src: "./duyuru/duyuru-yonetim.js", role: null },
  mesajlar: { src: "./mesajlar.js", role: null },
  // Notlarım (uçtan uca şifreli not sistemi) — yayıncılık akışındaki
  // roller (editor/manager; admin ve owner otomatik geçer). SQL: not_modulu_yetkili().
  notlar: { src: "./notlar/notlar.js", role: ["editor", "manager"] },
  // R2 Dosya Yöneticisi: sekme görünürlüğü role DEĞİL, r2_arsiv_yetkilerim() izinlerine bağlı
  // (bkz. NAV'daki izin:"arsiv" ve gorunurMu()). Gerçek yetki: RLS + r2_arsiv_worker.
  arsiv: { src: "./r2-arsiv/r2-arsiv.js", role: null },
  arsivIzin: { src: "./r2-arsiv/izin-paneli.js", role: "admin" },            // yalnızca Yetki Ayarları erişimi olan yönetici yükler (GIRIS_YETKILI_YONETIM); gerçek sınır SQL (0108)
  // Akademik Kütüphane: sekme görünürlüğü Yetki Ayarları matrisindeki "akademik_kutuphane" özelliğine bağlı
  // (NAV'daki ozellik alanı + izinleriYukle). role:null -> tüm roller; gerçek yetki: RLS (0072) + worker.
  // İki sekme aynı modülü paylaşır (assets/js/akademik/kutuphane.js); modül #ak-kok / #ak-owner-kok'u kurar.
  kutuphane: { src: "./akademik/kutuphane.js", role: null },
  // Yetki Ayarları > "Alan Adı & Sayfa Erişim Kalkanı" (gatekeeper; migration 0061).
  // Gerçek yetki: site_ayarlari UPDATE politikası + owner RPC'leri is_owner() ister.
  kalkan: { src: "./gatekeeper/kalkan-paneli.js", role: "admin" },             // yönetici: yalnızca "kilitli siteyi görme izni" listesi (0109); site geneli ayarlar owner'da
  // "KVKK Sürümü" (site_ayarlari.guncel_kvkk_surumu; migration 0064/0065). Owner her zaman,
  // admin yalnızca owner anahtarı açıksa görür (NAV'daki izin:"kvkk"). Gerçek yetki:
  // kvkk_surum_yetkisi_var_mi() -> kvkk_surumunu_degistir() / kvkk_onay_ozeti().
  kvkkSurum: { src: "./kvkk/kvkk-surum-paneli.js", role: "admin" },
  // Turnstile Güvenliği (migration 0157): yalnızca Site Sahibi + Admin. Gerçek yetki: RLS + turnstile_ayar_* RPC (is_owner()/is_admin()).
  turnstileYonetim: { src: "./turnstile-yonetim/turnstile-yonetim.js", role: "admin" },
  // Kriptografi & PQC (migration 0171): varsayılan YALNIZCA Site Sahibi; Yönetici yalnızca Yetki Ayarları › Özellikler anahtarı AÇIKSA. Gerçek yetki: kripto_pqc_yetkili() / kripto_gecis_durumu().
  kriptoPqc: { src: "./kripto-pqc/kripto-pqc.js", role: "admin" },
  bakim: { src: "./bakim/bakim.js", role: "admin" },
  // "Panelim" (eski /panel/panel.html) — giriş yapmış HERKESE açık:
  // sıradan üye de, owner da aynı sekmeyi görür.
  panelim: { src: "./panel.js", role: null },
  // Üye verisi dışa aktarma izinleri (migration 0069) — SADECE Site Sahibi: hangi yönetici hangi üyelerin verisini indirebilir.
  uyeAktarimYetki: { src: "./uye-disa-aktar/yetki-paneli.js", role: "admin" },  // yönetici: güvenli devir kuralıyla (0110)
  // Sistem Yedekleme & Depolama Yönetimi (migration 0074). Sekme görünürlüğü role DEĞİL, can_export_system
  // anahtarına bağlı (NAV'daki izin:"sistemyedek" + izinleriYukle). Gerçek yetki: RPC'ler + sistem-yedek-worker.
  sistemYedek: { src: "./sistem-yedek/sistem-yedek.js", role: null },
  // Sistem Durumu: sitenin/servislerin anlık durumu (tarayıcıdan doğrudan; Cloudflare kotası harcamaz). Herkese açık; kota kartı yalnızca yetkililere.
  sistemDurumu: { src: "./sistem-durumu/sistem-durumu.js", role: null },
  // Evrensel Dosya Dönüştürücü & Belge Düzenleyici (migration 0077). %100 istemci tarafı; sekme görünürlüğü role DEĞİL,
  // can_use_converter anahtarına bağlı (NAV'daki izin:"donusturucu" + izinleriYukle). Modül kendi içinde RPC ile tekrar doğrular (Guard).
  donusturucu: { src: "./donusturucu/donusturucu.js", role: null },
  // Belge Tarayıcı & Çoklu Birleştirici (assets/js/belge-tarayici/): %100 istemci, sıfır sunucu isteği. Yetki Dönüştürücü ile AYNI
  // (can_use_converter → NAV'daki izin:"donusturucu"); modül kendi içinde donusturucu_yetkisi_var_mi() ile tekrar doğrular (Guard).
  belgeTarayici: { src: "./belge-tarayici/belge-tarayici.js", role: null },
  // Evrensel Metadata Temizleyici (assets/js/metadata-temizleyici/): Araçlar altında kendi sekmesi; yetki Dönüştürücü ile AYNI (can_use_converter).
  metadata: { src: "./metadata-temizleyici/metadata-temizleyici.js", role: null },
  // PDF Böl & Ayıkla (assets/js/pdf-bol/): %100 istemci; yetki Dönüştürücü ile AYNI satır (Yetki Ayarları › Özellikler).
  pdfbol: { src: "./pdf-bol/pdf-bol.js", role: null },
  dosyaSikistir: { src: "./dosya-sikistir/dosya-sikistir.js", role: null },
  onay: { src: "./onay-kutusu/onay-kutusu.js", role: null },
  medyadonustur: { src: "./medya-donustur/medya-donustur.js", role: null },
  sesDuzenle: { src: "./medya-donustur/ses-duzenle-sayfa.js", role: null },
  // Transkript (Groq Whisper): kendi yetki anahtarı (arac_transkript) + kota + isteğe bağlı kendi API anahtarı.
  medyaTranskript: { src: "./medya-transkript/medya-transkript.js", role: null },
  // Yetki Ayarları › Medya Kotaları (yalnızca Site Sahibi): günlük kota aç/kapa + limitler. Gerçek yetki SQL'de (owner_medya_kota_ayarla).
  medyaKotaYonetim: { src: "./medya-kota/kota-yonetim.js", role: null },
  // Evrensel Medya İndirici (açık kaynak Cobalt / yapılandırılabilir yt-dlp uç noktası; log tutmaz). Yetki Dönüştürücü ile aynı.
  medyaIndir: { src: "./medya-indir/medya-indir.js", role: null },
  // Birleşik PDF & Belge Çalışma Alanı: yerleşik kabuk (alt sekmeleri kendi modülleri doldurur) + salt-okunur belge görüntüleyici.
  calismaAlani: { yerlesik: true, role: null },
  belgeGoruntule: { src: "./belge-goruntule/belge-goruntule.js", role: null },
  yorumlarim: { src: "./yorumlarim/yorumlarim.js", role: null },
  pdfduzenle: { src: "./pdf-duzenle/pdf-duzenle.js", role: null },
  // HavaStil (migration 0099): hava durumuna göre katman/giyim danışmanı. Görünürlük role DEĞİL, Yetki Ayarları › Özellikler'deki
  // "havastil" anahtarına bağlı (VARSAYILAN KAPALI; owner her zaman). NAV'daki izin:"havastil" + izinleriYukle. Modül kendi içinde RPC ile tekrar doğrular.
  havastil: { src: "./havastil/panel.js", role: null },
  // Gündem 360 (migration 0175): küresel RSS/think-tank istihbarat paneli. Görünürlük "gundem_360" anahtarına bağlı (VARSAYILAN KAPALI; owner kendi sürgüsü açıksa).
  // NAV'daki izin:"gundem360" + izinleriYukle (gundem_yetkisi_var_mi). Modül kendi içinde RPC ile tekrar doğrular; Worker da aynı RPC'yi çağırır.
  gundem360: { src: "./gundem/panel.js", role: null },
  // Profil sekmesi yönetimi (migration 0193): belgeler (lisans/sertifika/katılım/etkinlik) + bağlantılar. Görünürlük "profil_belgeler" anahtarına bağlı
  // (VARSAYILAN KAPALI; Site Sahibi her zaman). NAV'daki izin:"profil" + izinleriYukle (profil_yetkili). Gerçek yetki: RLS + github-icerik-worker + modülün kendi RPC doğrulaması.
  profilYonetim: { src: "./profil/yonetim.js", role: null },
  // Silinen hesapların artık verisi (migration 0078). Görünürlük: owner her zaman; admin yalnızca owner anahtarı açıksa
  // (NAV'daki izin:"silmeonayi"). Gerçek yetki RPC'lerde; kalıcı silme yalnızca owner (Edge Function).
  silmeOnayi: { src: "./silme-onayi/silme-onayi.js", role: null },
  // Demo Yetki & Görünürlük Paneli: owner her zaman; admin salt-okunur görür, yazma yetkisini DB (demo_config_kaydet) verir.
  demoYetki: { src: "./demo/demo-yetki-paneli.js", role: "admin" },
  // Demo "Sistem / Metrikler" sekmesi: statik vitrin grafikleri (yalnızca demo modunda görünür; bkz. gorunurMu -> demoOnly).
  demoMetrik: { src: "./demo/demo-metrik.js", role: null },
};

// Sidebar hiyerarşisi. Her leaf: { id, label, view (gösterilecek
// #view-* elemanının sonu), module (MODULES anahtarı) }
const NAV = [
  {
    // Herkese açık grup — sıradan bir üye panele girdiğinde SADECE bunu
    // (ve Sohbet/Mesajlar'ı) görür.
    group: "Hesabım",
    icon: "🙍",
    items: [
      // defaultAcilis:false -> yetkisi olan bir yönetici panele girdiğinde
      // varsayılan olarak "Panelim" DEĞİL, ilk yetkili iş sekmesi açılır;
      // başka hiçbir sekmeye yetkisi olmayan üye içinse zaten tek seçenek
      // budur (bkz. firstAvailableView).
      // Ana Ekran: rol/yetkiye göre erişilebilen TÜM modüller tek ekranda (kartlar + arama). Varsayılan açılış.
      { id: "me-hub", icon: "🧭", label: "Ana Ekran", module: "hub", role: null },
      { id: "me-yorumlarim", icon: "💬", label: "Yorumlarım", module: "yorumlarim", role: null, defaultAcilis: false , ozellik: "yorumlarim_sekmesi" },
      // Her üye kendi verisini yedekler/geri yükler (KVKK taşınabilirlik); Site Sahibi aynı ekranda tam sistem araçlarını da görür.
      { id: "sys-yedek", icon: "📦", label: "Yedekleme & Verilerim", module: "sistemYedek", role: null, izin: "sistemyedek", defaultAcilis: false },
      { id: "me-panel", icon: "🙍", label: "Panelim", module: "panelim", role: null, defaultAcilis: false },
    ],
  },
  {
    group: "İçerik Yönetimi",
    icon: "📝",
    items: [
      { id: "content-all", icon: "📚", label: "Tüm Yazılar & Projeler", module: "gy" },
      { id: "content-new", icon: "➕", label: "Yeni İçerik Ekle", module: "gy" },
      // Onay Kutusu: onaya gönderilen taslakları inceleme (onayla / düzeltme iste / iptal / sil) + yazara düzeltme notu. Yazar da kendi taslaklarının durumunu ve notlarını burada görür.
      { id: "content-onay", icon: "✅", label: "Onay Kutusu", module: "onay", role: ["admin", "manager", "editor"] , ozellik: "onay_kutusu" },
      // role override: admin modülü (MODULES.admin) editor'e AÇILMAZ (sys-hesabim gibi sekmeler admin/manager
      // kalsın); bu iki sekme ise Yetki Ayarları'nda editor için de açılıp kapanır (migration 0066).
      // ozellik: owner kapattıysa (admin/manager/editor fark etmez) sekme hiç çizilmez; gerçek sınır RLS + worker.
      { id: "content-private", icon: "🔒", label: "Özel / Gizli Makaleler", module: "admin", role: ["admin", "manager", "editor"], ozellik: "ozel_icerik_yonetimi" },
      { id: "content-folders", icon: "📁", label: "Klasör Yönetimi", module: "gy" },
      // Profil sayfası: lisans/sertifika/katılım belgeleri, etkinlikler ve hakkımdaki bağlantılar. Yalnızca Site Sahibi (+ Yetki Ayarları'ndan açılan Yönetici).
      { id: "content-profil", icon: "🪪", label: "Profil: Belgeler & Bağlantılar", module: "profilYonetim", role: null, izin: "profil", defaultAcilis: false },
    ],
  },
  {
    group: "Medya & Takip",
    icon: "📁",
    items: [
      // "R2 Dosya Paylaşımı" artık Dosya Yöneticisi › 🔗 Bağlantılar sekmesinde (adlı/açıklamalı/süreli-sınırsız bağlantılar); #media-r2 adresi oraya yönlenir.
      { id: "media-arsiv", icon: "🗄️", label: "Dosya Yöneticisi", module: "arsiv", role: null, izin: "arsiv", defaultAcilis: false },
      { id: "media-izleme", icon: "🎬", label: "İzleme ve Okuma Yönetimi", module: "izleme", role: null, izin: "izleme" },
      // Notlarım artık burada (İçerik Yönetimi kalabalıklaşmasın diye taşındı); sekme kimliği AYNI kaldığı için eski bağlantılar çalışır.
      // defaultAcilis:false -> notlar giriş sonrası kendiliğinden açılmasın.
      { id: "content-notlar", icon: "🗒️", label: "Notlarım", module: "notlar", defaultAcilis: false },
    ],
  },
  {
    group: "Akademik Kütüphane",
    icon: "📚",
    items: [
      { id: "lib-kutuphane", icon: "📖", label: "Kütüphanem", module: "kutuphane", role: null, ozellik: "akademik_kutuphane", defaultAcilis: false },
      // Site sahibi merkezi denetimi: tüm üyelerin kaynakları, PDF'leri ve notları (salt okuma) + okuyucu motoru sürümü.
      { id: "lib-tum", icon: "🛡️", label: "Tüm Kullanıcıların Kaynakları", module: "kutuphane", role: "owner", defaultAcilis: false },
    ],
  },
  {
    group: "Kullanıcı & İletişim",
    icon: "👥",
    items: [
      { id: "users-uye", icon: "👤", label: "Üye Ayarları", module: "uye" , ozellik: "uye_ayarlari" },
      { id: "users-mesajlar", icon: "💬", label: "Sohbet / Mesajlar", module: "mesajlar" , ozellik: "mesajlar_modulu" },
    ],
  },
  {
    group: "Araçlar",
    icon: "🧰",
    items: [
      // role:null + izin:"donusturucu": owner her zaman görür; diğer roller yalnızca can_use_converter açıksa.
      // Menüde görünmeyen rol, #tool-donusturucu adresine gitse bile hash Guard'ına (gorunurMu) takılır.
      // BİRLEŞİK ÇALIŞMA ALANI: eskiden 5 ayrı sekme olan Dönüştürücü / Belge Tarayıcı / Metadata / PDF Böl / PDF Düzenleyici
      // artık TEK sekmede, "Görüntüle · Düzenle · Dönüştür" kategorileri altında (bkz. CALISMA_ALANI). Eski #tool-* adresleri yönlendirilir.
      { id: "tool-calisma-alani", icon: "🗂️", label: "PDF & Belge Çalışma Alanı", module: "calismaAlani", role: null, izin: "donusturucu", defaultAcilis: false },
      // Medya: dönüştürme + transkript ve (yeni) Evrensel Medya İndirici aynı çatı altında.
      { id: "tool-medya", icon: "🎧", label: "Medya Araçları (Dönüştür · Transkript · İndir)", module: "medyadonustur", role: null, izin: "medya", defaultAcilis: false },
      // role:null + izin:"havastil": owner her zaman görür; diğer roller yalnızca Yetki Ayarları'nda HavaStil açıldıysa.
      { id: "tool-havastil", icon: "🌦️", label: "HavaStil (Giyim Danışmanı)", module: "havastil", role: null, izin: "havastil", defaultAcilis: false },
      { id: "tool-gundem360", icon: "🧭", label: "Gündem 360", module: "gundem360", role: null, izin: "gundem360", defaultAcilis: false },
    ],
  },
  {
    group: "Sistem & Güvenlik",
    icon: "⚙️",
    items: [
      { id: "sys-durum", icon: "🩺", label: "Sistem Durumu", module: "sistemDurumu", role: null, ozellik: "sistem_durumu", defaultAcilis: false },
      { id: "sys-guvenlik", icon: "🛡️", label: "Admin Güvenliği", module: "guvenlik" , ozellik: "admin_guvenligi" },
      // MADDE 4: "Yetki Ayarları" eskiden "GitHub / Worker Bağlantı Durumu"
      // görünümünün ALTINDA, ikinci bir blok olarak duruyordu — aslında
      // bambaşka bir konu olduğu için artık KENDİ sekmesi. Script'i (gy)
      // aynı, ama görünürlüğü owner'a sabitlenmiş durumda: github-yonetim.js
      // -> wireYetkiAyarlari() zaten owner değilse bölümü DOM'dan siliyor,
      // burada da sidebar linkini hiç çizmiyoruz (item.role override'ı).
      { id: "sys-yetki", icon: "🔐", label: "Yetki Ayarları", module: "gy", role: "admin", izin: "yetkiayarlari", defaultAcilis: false },
      { id: "sys-duyuru", icon: "📢", label: "Site Duyuruları", module: "duyuru", role: null, izin: "duyuru", defaultAcilis: false },
      // role:"admin" + izin:"kvkk": owner her zaman görür; admin sadece owner "adminler KVKK
      // sürümünü değiştirebilsin" anahtarını açtıysa (bkz. gorunurMu / izinleriYukle).
      { id: "sys-kvkk", icon: "📜", label: "Hukuki Metinler", module: "kvkkSurum", role: "admin", izin: "kvkk" },
      { id: "sys-turnstile", icon: "🛡️", label: "Turnstile Güvenliği", module: "turnstileYonetim", role: "admin", izin: "turnstile" },
      // "Üye Verisi İndirme" ve "Demo Yetki & Görünürlük" artık Yetki Ayarları'nın alt sekmeleridir (tek çatı; eski #sys-uye-aktarim / #sys-demo adresleri yönlendirilir).
      // role:null + izin:"sistemyedek": owner her zaman görür; diğer roller yalnızca owner can_export_system'i açtıysa.
      { id: "sys-silme-onayi", icon: "🧹", label: "Silme Makbuzları & Silinen Hesap Verileri", module: "silmeOnayi", role: null, izin: "silmeonayi", defaultAcilis: false },
      // Demo Yetki & Görünürlük Paneli: owner her zaman; admin (rol:"admin" kapısı) salt-okunur görür, yazma DB'de.
      // Demo modunda görünen statik "Sistem / Metrikler" sayfası (gerçek R2/Supabase metriği DEĞİL).
      { id: "sys-metrik", icon: "📊", label: "Sistem / Metrikler", module: "demoMetrik", role: null, demoOnly: true, defaultAcilis: false },
      { id: "sys-github", icon: "🔑", label: "GitHub / Worker Bağlantısı", module: "gy" , ozellik: "github_baglantisi" },
      { id: "sys-hakkimda", icon: "🙋", label: "Hakkımda & Sosyal Linkler", module: "gy" },
      { id: "sys-hesabim", icon: "⚠️", label: "Hesabım (Tehlikeli Bölge)", module: "admin" , ozellik: "hesap_tehlikeli_bolge" },
      // Grubun EN ALTI: Kriptografi & PQC (owner; admin yalnızca owner anahtarını açtıysa). Fail-closed: RPC hata verirse görünmez.
      { id: "sys-bakim", icon: "🔄", label: "Otomatik Bakım", module: "bakim", role: "admin", izin: "bakim", defaultAcilis: false },
      { id: "sys-kripto", icon: "🔐", label: "Kriptografi & PQC", module: "kriptoPqc", role: "admin", izin: "kriptopqc", defaultAcilis: false },
    ],
  },
];

// Bir sekmenin gerektirdiği rol: varsa sekmenin KENDİ "role" alanı
// (ör. Yetki Ayarları -> owner), yoksa modülün rolü.
function itemRole(item) {
  return item.role !== undefined ? item.role : MODULES[item.module].role;
}

/* ------------------------------------------------------------------ */
/* 2) Rol kontrolü — auth-guard.js -> requireAuth() ile AYNI mantık    */
/* ------------------------------------------------------------------ */

function roleAllowed(required, profile) {
  if (required === null || required === undefined) return true;
  const list = Array.isArray(required) ? required : [required];
  const ownerOnly = list.length === 1 && list[0] === "owner";
  const roleOk =
    list.includes(profile.role) ||
    (!ownerOnly && profile.role === "admin") ||
    profile.role === "owner";
  const suspendedBlock = profile.role === "admin" && profile.is_suspended === true;
  return roleOk && !suspendedBlock;
}

// Rol kuralı + (varsa) dinamik izin kuralı. izin:"arsiv" -> r2_arsiv_yetkilerim()
// sonucundan en az biri true (ya da kendisine şifreli dosya paylaşılmış) olmalı.
const KILIT_ACIK_SEKMELER = new Set(["me-hub", "me-panel", "sys-yedek", "me-yorumlarim"]);   // ACİL KİLİT: owner dışında yalnız bunlar
function gorunurMu(item, profile) {
  if (!isDemoMode && profile.role !== "owner") {
    const kl = profile.izinler?.kilit;
    if (kl?.acil) return KILIT_ACIK_SEKMELER.has(item.id);
    if (profile.role === "admin" && kl && kl.adminSistem === false) profile = { ...profile, role: "user" };   // yönetici ana şalteri kapalı: normal üye gibi
  }
  // DEMO: yalnızca izinli demo sekmeleri ve yalnızca yapılandırmada açıksa; rol/izin RPC'leri hiç sorulmaz.
  if (isDemoMode) return demoSekmeAcikMi(item.id);
  if (item.demoOnly) return false; // demo'ya özel sekme, gerçek hesaplarda yok
  if (!roleAllowed(itemRole(item), profile)) return false;
  // Owner'ın Yetki Ayarları'ndan kapattığı özellik: sekme hiç görünmesin (owner etkilenmez).
  if (item.ozellik && profile.role !== "owner" && profile.izinler?.ozellikler?.[item.ozellik] === false) {
    return false;
  }
  if (item.izin === "sistemyedek") {
    return true; // artık herkes: kendi verisini yedekleme / geri yükleme (migration 0084). Tam sistem araçları arayüzde ve RPC'de ayrıca kapılı. (Demo modunda yukarıdaki demoSekmeAcikMi erken döner.)
  }
  if (item.izin === "yetkiayarlari") {
    return profile.role === "owner" || (profile.role === "admin" && !!profile.izinler?.yetkiAyarlari);
  }
  if (item.izin === "turnstile") {
    return profile.role === "owner" || (profile.role === "admin" && profile.izinler?.turnstileSekme !== false);
  }
  if (item.izin === "bakim") {
    return profile.role === "owner" || (profile.role === "admin" && profile.izinler?.bakim === true);
  }
  if (item.izin === "kriptopqc") {
    return profile.role === "owner" || (profile.role === "admin" && profile.izinler?.kriptoPqcSekme === true);
  }
  if (item.izin === "izleme") {
    return profile.role === "owner" || (profile.role === "admin" && !!profile.izinler?.izleme);
  }
  if (item.izin === "duyuru") {
    return profile.role === "owner" || (profile.role === "admin" && !!profile.izinler?.duyuru);
  }
  if (item.izin === "silmeonayi") {
    // Silme Makbuzları (0164/0168): owner her zaman; admin yalnızca Yetki Ayarları › "Silme Makbuzları Sekmesi" AÇIKSA
    // (ya da eski "Silinen Hesapların Artık Verisi" onay kuyruğu yetkisi varsa). Gerçek yetki RPC/RLS'tedir.
    return profile.role === "owner" || (profile.role === "admin" && (profile.izinler?.silmeMakbuzSekme !== false || !!profile.izinler?.silmeOnayi || profile.izinler?.hesapSorguYonetim === true));
  }
  if (item.izin === "medya") {
    return profile.role === "owner" || Object.values(profile.izinler?.araclar || {}).some((v) => v === true);
  }
  if (item.izin === "donusturucu") {
    return profile.role === "owner" || !!profile.izinler?.donusturucu;
  }
  if (item.izin === "kvkk") {
    return profile.role === "owner" || !!profile.izinler?.kvkk;
  }
  if (item.izin === "havastil") {
    return profile.role === "owner" || !!profile.izinler?.havastil;
  }
  if (item.izin === "profil") {
    // Karar sunucudadır (profil_yetkili): owner her zaman; admin yalnızca Yetki Ayarları › "Profil" sürgüsü AÇIKSA. Varsayılan KAPALI (fail-closed).
    return !!profile.izinler?.profil;
  }
  if (item.izin === "gundem360") {
    // Owner için de sunucu kararı geçerlidir (owner sürgüsünü kapatmışsa menü gizlenir); varsayılan owner AÇIK.
    return !!profile.izinler?.gundem360;
  }
  if (item.izin === "arsiv") {
    const y = profile.izinler?.arsiv;
    return !!(y && (y.oku || y.yukle || y.sil || y.paylasilan_var));
  }
  return true;
}

async function izinleriYukle(rol) {
  // Yetki Ayarları'nda rol bazında kapatılabilen özellikler (ozellik_erisimi_var_mi; hata/ağ sorununda
  // güvenli varsayılan "açık" — asıl sınır RLS ve worker'da).
  const ozellikSor = (anahtar) =>
    supabase
      .rpc("ozellik_erisimi_var_mi", { p_ozellik: anahtar, p_rol: rol })
      .then((r) => (r.error ? true : r.data !== false))
      .catch(() => true);
  // Yetki Ayarları › Özellikler'e sonradan eklenen sekme sürgüleri (varsayılan AÇIK; hata/ağda açık) + sistem kilidi + Supabase Kotaları yetkisi.
  // Ana dalgayla AYNI ANDA başlar (ardışık iki tur beklemek açılışı yavaşlatıyordu).
  const EK_OZELLIKLER = ["onay_kutusu", "admin_guvenligi", "uye_ayarlari", "github_baglantisi", "mesajlar_modulu", "yorumlarim_sekmesi", "hesap_tehlikeli_bolge"];
  const ekDalga = Promise.all([
    Promise.all(EK_OZELLIKLER.map(ozellikSor)),
    supabase.rpc("sistem_kilit_durumu").then((r) => (r.error ? null : r.data)).catch(() => null),
    supabase.rpc("sistem_kota_yetkili").then((r) => (r.error ? false : !!r.data)).catch(() => false),
  ]);
  const [arsiv, kvkk, ozelIcerik, dosyaPaylasimi, akademikKutuphane, sistemDurumuAcik, pdfBolAcik, pdfDuzenleAcik, aracBelgeG, aracBelgeT, aracMeta, aracDonEd, sistemYedek, donusturucu, silmeOnayi, yetkiAyarlari, havastil, izleme, duyuru, aracTranskript, aracMedyaDonustur, aracMedyaIndir, kotaYonetim, turnstileSekme, silmeMakbuzSekme, kriptoPqcSekme, gundem360, hesapSorguYonetim, profil] = await Promise.all([
    supabase.rpc("r2_arsiv_yetkilerim").then((r) => (r.error ? undefined : r.data)).catch(() => undefined),
    supabase.rpc("hukuki_metin_yetkisi_var_mi").then((r) => (r.error ? false : !!r.data)).catch(() => false),
    ozellikSor("ozel_icerik_yonetimi"),
    ozellikSor("dosya_paylasimi_yonetimi"),
    ozellikSor("akademik_kutuphane"),
    ozellikSor("sistem_durumu"),   // tur 14: Sistem Durumu sekmesi rol bazında kapatılabilir (varsayılan AÇIK)
    ozellikSor("pdf_bol"),
    ozellikSor("pdf_duzenle"),     // tur 19: PDF Düzenleyici ayrı anahtar         // tur 14: PDF Böl & Ayıkla ayrı anahtar (Dönüştürücü yetkisine EK olarak kapatılabilir)
    ozellikSor("arac_belge_goruntule"), ozellikSor("arac_belge_tarayici"), ozellikSor("arac_metadata"), ozellikSor("arac_donusturucu_editor"),   // 0140: her istemci aracı ayrı kapatılabilir
    // can_export_system: varsayılan KAPALI → hata/ağ sorununda da false (kvkk ile aynı güvenli yön).
    supabase.rpc("sistem_export_yetkisi_var_mi").then((r) => (r.error ? false : !!r.data)).catch(() => false),
    // can_use_converter: varsayılan KAPALI → hata/ağ sorununda da false (güvenli yön).
    supabase.rpc("donusturucu_yetkisi_var_mi").then((r) => (r.error ? false : !!r.data)).catch(() => false),
    // hesap_silme_onayi: varsayılan KAPALI → hata/ağ sorununda false.
    supabase.rpc("hesap_silme_inceleme_yetkisi_var_mi").then((r) => (r.error ? false : !!r.data)).catch(() => false),
    // adminler Yetki Ayarları'na erişebilsin (migration 0079): varsayılan KAPALI.
    supabase.rpc("yetki_ayarlari_yonetim_yetkisi_var_mi").then((r) => (r.error ? false : !!r.data)).catch(() => false),
    // havastil (migration 0099): varsayılan KAPALI → hata/ağ sorununda ya da migration yoksa false (güvenli yön).
    supabase.rpc("havastil_yetkisi_var_mi").then((r) => (r.error ? false : !!r.data)).catch(() => false),
    // izleme_okuma_yonetimi (migration 0108): varsayılan KAPALI → hata/migration yoksa false.
    supabase.rpc("izleme_okuma_yonetimi_yetkili").then((r) => (r.error ? false : !!r.data)).catch(() => false),
    // duyuru_yonetimi (migration 0113): varsayılan KAPALI → hata/migration yoksa false.
    supabase.rpc("duyuru_yonetim_yetkili").then((r) => (r.error ? false : !!r.data)).catch(() => false),
    // Medya araçları (migration 0140): her biri AYRI yetki; varsayılan KAPALI → hata/migration yoksa false.
    ...["transkript", "medya_donustur", "medya_indir"].map((a) => supabase.rpc("arac_yetkisi_var_mi", { p_arac: a }).then((r) => (r.error ? false : !!r.data)).catch(() => false)),
    // Medya Kotaları yönetimi (migration 0142): owner her zaman; admin yalnızca anahtar AÇIKSA. Varsayılan KAPALI.
    supabase.rpc("medya_kota_yonetim_yetkili").then((r) => (r.error ? false : !!r.data)).catch(() => false),
    // Turnstile Güvenliği sekmesi (migration 0162): Site Sahibi her zaman; Yönetici yalnızca Yetki Ayarları anahtarı AÇIKSA.
    // Migration henüz çalışmadıysa (RPC yok) önceki davranış korunur: Yönetici erişir (true) — gerçek yetki yine SQL'dedir.
    supabase.rpc("turnstile_sekmesi_yetkili").then((r) => (r.error ? true : !!r.data)).catch(() => true),
    // Silme Makbuzları sekmesi (migration 0168): Site Sahibi her zaman; Yönetici yalnızca Yetki Ayarları anahtarı AÇIKSA. Varsayılan AÇIK; migration yoksa önceki davranış (true).
    supabase.rpc("silme_makbuzlari_yetkili").then((r) => (r.error ? true : !!r.data)).catch(() => true),
    // Kriptografi & PQC sekmesi (migration 0171): varsayılan KAPALI (yalnızca owner) → hata/migration yoksa false (fail-closed).
    supabase.rpc("kripto_pqc_yetkili").then((r) => (r.error ? false : !!r.data)).catch(() => false),
    // Gündem 360 (migration 0175): varsayılan KAPALI → hata/migration yoksa false (fail-closed).
    supabase.rpc("gundem_yetkisi_var_mi").then((r) => (r.error ? false : !!r.data)).catch(() => false),
    // Veri Sorgu Makbuzları + "Hesabım var mı?" aç/kapa (migration 0186): varsayılan KAPALI (yalnızca Site Sahibi) → hata/migration yoksa false (fail-closed).
    supabase.rpc("hesap_sorgu_yetkili").then((r) => (r.error ? false : !!r.data)).catch(() => false),
    // Profil: belgeler & bağlantılar (migration 0193): varsayılan KAPALI (yalnızca Site Sahibi) → hata/migration yoksa false (fail-closed).
    supabase.rpc("profil_yetkili").then((r) => (r.error ? false : !!r.data)).catch(() => false),
  ]);
  const [ekDegerler, kilitDurumu, sistemKotalari] = await ekDalga;
  // Otomatik Bakım (migration 0206): varsayılan KAPALI → hata/migration yoksa false.
  const bakim = await supabase.rpc("otomatik_bakim_yetkili").then((r) => (r.error ? false : !!r.data)).catch(() => false);
  const ekOzellik = Object.fromEntries(EK_OZELLIKLER.map((k, i) => [k, ekDegerler[i]]));
  return {
    kilit: { acil: kilitDurumu?.acil_kilit === true, adminSistem: kilitDurumu?.admin_sistem_erisimi !== false },
    sistemKotalari,
    bakim,
    arsiv,
    kvkk,
    sistemYedek,
    donusturucu,
    silmeOnayi,
    yetkiAyarlari,
    havastil,
    izleme,
    duyuru,
    kotaYonetim,
    turnstileSekme,
    silmeMakbuzSekme,
    kriptoPqcSekme,
    gundem360,
    hesapSorguYonetim,
    profil,
    araclar: { transkript: aracTranskript, medya_donustur: aracMedyaDonustur, medya_indir: aracMedyaIndir },
    ozellikler: { ...ekOzellik, ozel_icerik_yonetimi: ozelIcerik, dosya_paylasimi_yonetimi: dosyaPaylasimi, akademik_kutuphane: akademikKutuphane, sistem_durumu: sistemDurumuAcik, pdf_bol: pdfBolAcik, pdf_duzenle: pdfDuzenleAcik, arac_belge_goruntule: aracBelgeG, arac_belge_tarayici: aracBelgeT, arac_metadata: aracMeta, arac_donusturucu_editor: aracDonEd },
  };
}

/* ------------------------------------------------------------------ */
/* 3) Swap-slot mekanizması (id çakışan 2 çift için)                   */
/* ------------------------------------------------------------------ */

// Her "kaynak" (template) sadece BİR KEZ, ilk ihtiyaç duyulduğunda asıl
// DOM'a taşınır (template.content.firstElementChild -> appendChild,
// clone DEĞİL). Sonraki her taşımada AYNI düğüm hareket eder, böylece
// github-yonetim.js / admin.js'in daha önce bu düğümlere taktığı
// event listener'lar kaybolmaz.
const swapCache = new Map(); // templateId -> canlı DOM düğümü

function nodeFor(templateId) {
  if (!swapCache.has(templateId)) {
    const tpl = document.getElementById(templateId);
    const node = tpl.content.firstElementChild;
    swapCache.set(templateId, node);
  }
  return swapCache.get(templateId);
}

function swapSlot(slotId, templateId) {
  const slot = document.getElementById(slotId);
  const node = nodeFor(templateId);
  if (node.parentElement !== slot) {
    slot.replaceChildren(node);
  }
}

// Bir slotu boşaltır (içindeki düğümü DOM'dan söker) ama düğümü SİLMEZ —
// swapCache'te canlı referans olarak kalmaya devam eder, event listener'ları
// korunur ve swapSlot() ile daha sonra başka/aynı bir slota tekrar
// taşınabilir. detachSlot sadece "şu an bu slotta bir şey varsa çıkar"
// yapar; slot zaten boşsa no-op'tur.
function detachSlot(slotId) {
  const slot = document.getElementById(slotId);
  if (slot && slot.firstElementChild) slot.replaceChildren();
}

// content-all / content-new: gy varyantı slot-icerikler / slot-icerik-ekle'de
// content-private: admin varyantı slot-icerikler-private / slot-icerik-ekle-private'ta
//
// BUG FİX 1 (kaybolan "Yazar" alanı / çalışmayan "Yeni İçerik Ekle" formu):
// gy ("github-yonetim.js") modülü SADECE İLK yüklendiğinde çalışan tek bir
// init() içinde hem "icerik-ekle" (content-new) HEM "icerikler"
// (content-all) bölümlerindeki elemanlara bağlanıyor (wireYazarAlani,
// wireIcerikForm, wireEditorToolbar, wireIcerikListe, wireAkademikToggle,
// wireIcerikTuruToggle, wireYayindaCanliOnizleme, wireAdminAdinaTalep vb. —
// bkz. github-yonetim.js -> init()). ensureModuleLoaded() bu init()'i bir
// DAHA ASLA tekrar çalıştırmıyor. Eskiden bu fonksiyon SADECE o an
// gösterilecek viewId'nin şablonunu gerçek DOM'a taşıyordu — yani kullanıcı
// ilk "Tüm Yazılar & Projeler"e (content-all) girdiğinde gy modülü
// yüklenip init() çalışırken "Yeni İçerik Ekle" (content-new) şablonu
// HENÜZ DOM'da değildi; wireYazarAlani/wireIcerikForm gibi fonksiyonlar
// document.getElementById() ile o elemanları bulamayıp sessizce hiçbir şey
// yapmadan çıkıyordu (bu fonksiyonların başındaki "if (!el) return"
// korumaları yüzünden hata bile fırlatmıyordu). Kullanıcı SONRA "Yeni
// İçerik Ekle"ye geçtiğinde şablon DOM'a taşınıyordu ama artık ona
// bağlanacak hiçbir olay dinleyicisi yoktu — yazar arama kutusu hiç
// görünmüyor, kaydet butonları hiçbir şey yapmıyordu.
//
// ÇÖZÜM: gy modülüne ait HER İKİ şablon da (icerikler + icerik-ekle),
// hangi gy sekmesi önce açılırsa açılsın, HER ZAMAN BİRLİKTE gerçek DOM'a
// taşınır. Böylece gy modülünün TEK SEFERLİK init()'i çalıştığı anda ikisi
// de DOM'da hazır olur ve tüm wireX() fonksiyonları elemanları sorunsuz
// bulur.
//
// BUG FİX 1b (admin.js için AYNI hastalık): admin.js -> init() de SADECE
// İLK yüklendiğinde çalışan tek bir adımlar dizisiyle "içerik listesi"
// (loadContents -> #icerik-liste), "içerik atama arama"
// (wireIcerikAtamaArama -> #icerik-atama-arama) ve "içerik formu"
// (wireContentForm -> #icerik-form) elemanlarına bağlanıyor — ama admin
// modülü content-private DIŞINDA media-r2 ve sys-hesabim sekmelerinden de
// yüklenebiliyor. Kullanıcı "Özel / Gizli Makaleler"den ÖNCE "R2 Dosya
// Paylaşımı"nı ya da "Hesabım"ı ziyaret ederse, admin.js'in init()'i o
// anda çalışır ama admin'in private şablonu HENÜZ DOM'da değildir — gy
// tarafındakiyle BİREBİR AYNI sessiz başarısızlık.
//
// BUG FİX 2 (id çakışması riski): "icerikler"/"icerik-ekle"/"icerik-form"
// id'leri gy VE admin (content-private) varyantlarında BİREBİR AYNI. Her
// iki modül de kendi varyantını (BUG FİX 1/1b sayesinde artık) HANGİ
// kendi sekmesinden girilirse girilsin DOM'a taşıdığından, owner/admin bir
// gy sekmesini VE bir admin sekmesini aynı oturumda ziyaret ederse iki
// farklı "icerik-form" düğümü AYNI ANDA gerçek DOM'da bulunur —
// document.getElementById("icerik-form") gibi çağrılar o zaman (belge
// sırasında önce gelen) YANLIŞ düğümü bulur ve diğer modülün formu
// sessizce bozulur. ÇÖZÜM: gy varyantı ile admin (private) varyantı
// KARŞILIKLI DIŞLAMALI — hangisine geçiliyorsa ÖNCE diğeri kendi
// slot'undan söktürülür (detachSlot, düğüm silinmez/listener'lar
// kaybolmaz), SONRA istenen varyant kendi slot'una taşınır. Böylece
// "icerikler"/"icerik-ekle" id'li düğümlerden HER ZAMAN sadece biri (gy
// VEYA admin) gerçek DOM'dadır — hangi modülün sekmesindeysek o modülün
// varyantı.
function ensureContentSlots(viewId, moduleKey) {
  if (moduleKey === "admin") {
    detachSlot("slot-icerikler");
    detachSlot("slot-icerik-ekle");
    swapSlot("slot-icerik-ekle-private", "tpl-admin-icerik-ekle");
    swapSlot("slot-icerikler-private", "tpl-admin-icerikler");
  } else if (moduleKey === "gy") {
    detachSlot("slot-icerik-ekle-private");
    detachSlot("slot-icerikler-private");
    swapSlot("slot-icerikler", "tpl-gy-icerikler");
    swapSlot("slot-icerik-ekle", "tpl-gy-icerik-ekle");
  } else if (moduleKey === "notlar") {
    // Not sistemi id çakışması yaratmaz ("nt-" önekli); tek yönlü taşıma yeterli.
    swapSlot("slot-notlar", "tmpl-notlar");
  }
}

/* ------------------------------------------------------------------ */
/* 4) Modül script'lerini tembel (lazy) yükleme                        */
/* ------------------------------------------------------------------ */

const loadedModules = new Set();
/** Aynı modül için eşzamanlı çağrılar (hızlı sekme geçişi) AYNI sözü bekler — "yüklendi sanıp henüz yüklenmemiş modülü kullanma" yarışı biter. */
const yuklemeSozleri = new Map();
/** Ağ/önbellek kaynaklı yükleme hataları (tarayıcıya göre farklı metin). Kod (değerlendirme) hataları bunlara UYMAZ. */
const IMPORT_AG_HATASI = /importing a module script failed|failed to fetch dynamically imported module|error loading dynamically imported module|load failed|networkerror|failed to fetch/i;

function derlemeKimligi() { try { return document.querySelector('meta[name="aea-build"]')?.content || ""; } catch { return ""; } }

/**
 * Modülü içe aktarır; YALNIZCA ağ/önbellek kaynaklı hatalarda en çok 2 kez, her seferinde yeni (önbellek kırıcı) adresle yeniden dener.
 * (Tarayıcılar başarısız bir import'u adres bazında hatırlar; aynı adresi tekrar denemek işe yaramaz.) Kod hatalarında yeniden DENEMEZ:
 * modül kısmen çalışmış olabilir ve ikinci çalıştırma olayları/dinleyicileri çiftlerdi.
 */
const IMPORT_ZAMAN_ASIMI_MS = 25000;
function importZamanAsimli(adres) {
  return new Promise((coz, red) => {
    const z = setTimeout(() => red(new Error("Failed to fetch dynamically imported module (zaman aşımı)")), IMPORT_ZAMAN_ASIMI_MS);
    import(adres).then((m) => { clearTimeout(z); coz(m); }, (h) => { clearTimeout(z); red(h); });
  });
}
async function modulIceAktar(src, bastanDene = false) {
  let son;
  for (let deneme = bastanDene ? 1 : 0; deneme < 3; deneme++) {
    try {
      if (deneme === 0) return await importZamanAsimli(src);
      return await importZamanAsimli(`${src}${src.includes("?") ? "&" : "?"}r=${derlemeKimligi() || "0"}-${deneme}-${Date.now()}`);
    } catch (err) {
      son = err;
      if (!IMPORT_AG_HATASI.test(String(err?.message || ""))) throw err;
      await new Promise((r) => setTimeout(r, 400 * (deneme + 1)));
    }
  }
  throw son;
}

function modulHatasiGoster(key, err, viewId, hedefEl) {
  const hedef = hedefEl || (viewId && document.getElementById(viewId)) || document.querySelector("#dash-main, main");
  if (!hedef) return;
  hedef.querySelector(":scope > .dash-modul-hata")?.remove();
  const ag = IMPORT_AG_HATASI.test(String(err?.message || ""));
  const kutu = document.createElement("div"); kutu.className = "auth-message error dash-modul-hata"; kutu.setAttribute("role", "alert");
  const metin = document.createElement("p");
  metin.textContent = ag ? "Bu bölümün dosyası yüklenemedi (bağlantı kesintisi ya da eski önbellek olabilir)." : `Bu bölüm yüklenemedi: ${trHata(err)}`;
  const ayrinti = document.createElement("p"); ayrinti.className = "dash-modul-ayrinti";
  ayrinti.textContent = `Teknik ayrıntı: ${key} · ${String(err?.message || err).slice(0, 140)}`;
  const dugme = document.createElement("button"); dugme.type = "button"; dugme.textContent = "Yeniden dene";
  dugme.addEventListener("click", async () => {
    dugme.disabled = true; dugme.classList.add("ui-yukleniyor");
    try {
      await modulIceAktar(MODULES[key].src, true);   // önce sayfayı yenilemeden, yeni adresle dene
      loadedModules.add(key); kutu.remove();
    } catch (h2) {
      console.error(`dashboard.js: "${key}" yeniden denemesi başarısız:`, h2);
      window.location.reload();                       // son çare: sayfayı yenile (oturum korunur)
    }
  });
  kutu.append(metin, ayrinti, dugme); hedef.prepend(kutu);
}

/* HIZ: menüye dokunur dokunmaz (parmak basıldığında / fare üzerine gelince / odaklanınca) o sekmenin kodu ARKA PLANDA önceden yüklenir;
 * tıklama tamamlandığında modül çoğunlukla hazırdır (özellikle mobilde "Hesabım" gibi sekmelerin geç açılması azalır). Yetki/ağ hatası sessizce yok sayılır. */
/* KÖK NEDEN DÜZELTMESİ (Notlarım "boş açılıyor, yenileyince geliyor"): eski kod menüye dokununca modülü ÇALIŞTIRIYORDU (import = kendi kendini başlatan modül).
 * Notlarım gibi şablonlu sekmelerin içeriği (slot) ancak tıklanınca showView'da oluşturulduğundan, modül "DOM yok" diye hiçbir şey çizmeden çalışıp
 * "yüklendi" sayılıyordu → boş sayfa. Sayfa yenilenince slot önce kurulduğu için çalışıyordu. Artık ön yükleme YALNIZCA dosyayı indirir
 * (<link rel="modulepreload">: çalıştırmaz); modül her zaman showView'da, slot kurulduktan sonra çalışır. */
const onYuklenenler = new Set();
function modulOnYukle(a) {
  const key = a?.dataset?.module, ham = key && MODULES[key]?.src;
  if (!ham) return;
  let src; try { src = import.meta.resolve ? import.meta.resolve(ham) : new URL(ham, import.meta.url).href; } catch { return; }   // resolve: import map'teki sürümlü adres
  if (!src || loadedModules.has(key) || onYuklenenler.has(src)) return;
  try { if (navigator.connection?.saveData) return; } catch { /* yok say */ }
  onYuklenenler.add(src);
  const l = document.createElement("link"); l.rel = "modulepreload"; l.href = src; document.head.append(l);
}
document.addEventListener("pointerdown", (o) => modulOnYukle(o.target?.closest?.("#dash-nav a[data-module]")), { passive: true, capture: true });
document.addEventListener("mouseover", (o) => modulOnYukle(o.target?.closest?.("#dash-nav a[data-module]")), { passive: true });
document.addEventListener("focusin", (o) => modulOnYukle(o.target?.closest?.("#dash-nav a[data-module]")), { passive: true });

/** Modül yüklenirken görünür "Yükleniyor…" satırı; dönen işlev satırı kaldırır (başarıda da hatada da çağrılır). */
function yukleniyorYerTutucu(hedef) {
  if (!hedef || hedef.querySelector?.(":scope > .dash-modul-yukleniyor")) return () => {};
  const satir = document.createElement("div");
  satir.className = "dash-modul-yukleniyor";
  satir.setAttribute("role", "status");
  satir.textContent = "Yükleniyor…";
  hedef.prepend(satir);
  return () => satir.remove();
}

function ensureModuleLoaded(key, viewId, hedefEl) {
  if (!MODULES[key]?.src) return Promise.resolve(); // yerleşik görünüm (hub): yüklenecek script yok
  if (loadedModules.has(key)) return Promise.resolve();
  if (yuklemeSozleri.has(key)) return yuklemeSozleri.get(key);
  const soz = (async () => {
    const yerTutucuHedef = hedefEl || (viewId && document.getElementById(viewId));
    const yerTutucu = yukleniyorYerTutucu(yerTutucuHedef);
    try {
      await modulIceAktar(MODULES[key].src);
      loadedModules.add(key);
      (hedefEl || (viewId && document.getElementById(viewId)))?.querySelector(":scope > .dash-modul-hata")?.remove();
    } catch (err) {
      console.error(`dashboard.js: "${key}" modülü yüklenemedi:`, err);
      // Sessizce "Yükleniyor..." ekranında kalma: nedeni ve yeniden deneme düğmesini görünür yap.
      modulHatasiGoster(key, err, viewId, hedefEl);
    } finally { yuklemeSozleri.delete(key); yerTutucu(); }
  })();
  yuklemeSozleri.set(key, soz);
  return soz;
}

/** Bu tarayıcının kalıcı, rastgele cihaz kimliği (aynı tarayıcıda yeniden girişte özel oturum adı devralınsın diye). Kişisel veri içermez. */
function cihazKimligi() {
  try {
    let k = localStorage.getItem("aea_cihaz_id");
    if (!k || !/^[A-Za-z0-9_-]{8,64}$/.test(k)) {
      k = String(crypto?.randomUUID ? crypto.randomUUID() : `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 48).padEnd(8, "0");
      localStorage.setItem("aea_cihaz_id", k);
    }
    return k;
  } catch { return null; }
}
/** Bu oturumu (alan adı, IP, ülke/şehir, tarayıcı) sunucuya BİR KEZ (sekme başına) bildirir. Sessiz; başarısızlık paneli bozmaz (migration 0160). */
async function oturumKaydiYap() {
  try {
    const jeton = (await supabase.auth.getSession()).data?.session?.access_token;
    if (!jeton) return;
    let sid = ""; try { sid = JSON.parse(atob(jeton.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")))?.session_id || ""; } catch { /* yok say */ }
    const anahtar = `aea_oturum_kaydi_${sid || "x"}`;
    try { if (sessionStorage.getItem(anahtar)) return; } catch { /* depo kapalı: her açılışta bildir */ }
    const { error } = await supabase.rpc("oturum_kaydet", { p_site: location.hostname, p_cihaz: cihazKimligi() });
    if (!error) { try { sessionStorage.setItem(anahtar, "1"); } catch { /* yok say */ } }
  } catch { /* kritik değil */ }
}

/* ------------------------------------------------------------------ */
/* 5) Sidebar çizimi + görünüm değiştirme                              */
/* ------------------------------------------------------------------ */

let activeViewId = null;
let GIRIS_PROFIL_ROLU = null;
let GIRIS_KOTA_YONETIM = false;
/** Site Sahibi ya da Yetki Ayarları erişimi AÇIK yönetici: tüm Yetki Ayarları sekmeleri bunlar için yüklenir (gerçek sınır SQL'dedir). */
let GIRIS_YETKILI_YONETIM = false;

function buildSidebar(profile) {
  const nav = document.getElementById("dash-nav");
  nav.replaceChildren();

  for (const group of NAV) {
    const visibleItems = group.items.filter((it) =>
      gorunurMu(it, profile)
    );
    if (visibleItems.length === 0) continue;

    // ANA SEKME (accordion başlığı). Eskiden burası tıklanamayan düz bir
    // yazıydı ve altındaki TÜM linkler her zaman açıktı — sol menüde aynı
    // anda 13 satır yazı durduğu için kalabalık görünüyor, odağı
    // dağıtıyordu. Artık 4 ana sekme var; sadece içinde bulunduğun grup
    // açık kalıyor (aşağıdaki gruplariAc/accordion mantığı).
    const baslik = document.createElement("button");
    baslik.type = "button";
    baslik.className = "dash-nav-group";
    baslik.setAttribute("aria-expanded", "false");

    const etiket = document.createElement("span");
    etiket.className = "dash-nav-group-label";
    etiket.textContent = `${group.icon} ${group.group}`;

    const ok = document.createElement("span");
    ok.className = "dash-nav-group-ok";
    ok.textContent = "›";
    ok.setAttribute("aria-hidden", "true");

    baslik.append(etiket, ok);

    const kutu = document.createElement("div");
    kutu.className = "dash-nav-group-items";
    kutu.hidden = true;
    const kutuId = `dash-nav-grup-${NAV.indexOf(group)}`;
    kutu.id = kutuId;
    baslik.setAttribute("aria-controls", kutuId);

    baslik.addEventListener("click", () => {
      const acik = baslik.getAttribute("aria-expanded") === "true";
      // Akordeon: bir grup açılınca diğerleri kapanır (menü hiçbir zaman
      // uzun bir liste haline gelmez). Aynı gruba tekrar basmak kapatır.
      kapatTumGruplar();
      if (!acik) acGrup(baslik);
    });

    nav.append(baslik, kutu);

    for (const item of visibleItems) {
      const a = document.createElement("a");
      a.href = `#${item.id}`;
      a.dataset.viewId = item.id;
      a.dataset.module = item.module;

      const ikon = document.createElement("span");
      ikon.className = "dash-nav-ikon";
      ikon.textContent = item.icon || "•";
      ikon.setAttribute("aria-hidden", "true");

      const yazi = document.createElement("span");
      yazi.textContent = item.label;

      a.append(ikon, yazi);
      a.addEventListener("click", (e) => {
        e.preventDefault();
        gecisiSirayaAl(item.id, item.module);
        closeMobileSidebar();
      });
      kutu.appendChild(a);
    }
  }
}

function acGrup(baslik) {
  baslik.setAttribute("aria-expanded", "true");
  const kutu = document.getElementById(baslik.getAttribute("aria-controls"));
  if (kutu) kutu.hidden = false;
}

function kapatTumGruplar() {
  document.querySelectorAll(".dash-nav-group").forEach((b) => {
    b.setAttribute("aria-expanded", "false");
    const kutu = document.getElementById(b.getAttribute("aria-controls"));
    if (kutu) kutu.hidden = true;
  });
}

// Aktif sekmeyi içeren grubu aç, diğerlerini kapat; ayrıca kapalı grubun
// başlığında da aktiflik belli olsun diye işaretle.
function aktifGrubuAc(viewId) {
  const link = document.querySelector(`#dash-nav a[data-view-id="${viewId}"]`);
  const kutu = link?.closest(".dash-nav-group-items");
  document.querySelectorAll(".dash-nav-group").forEach((b) => {
    const icerir = b.getAttribute("aria-controls") === kutu?.id;
    b.dataset.aktifIcerir = icerir ? "true" : "false";
  });
  if (!kutu) return;
  kapatTumGruplar();
  const baslik = kutu.previousElementSibling;
  if (baslik) acGrup(baslik);
}

let gecisSuruyor = false;
let hubNesnesi = null;
let hubVerisi = null; // { gruplar, profil }

/** Yeni derleme varsa hedef sekmeyle sayfayı yeniler (true döner → çağıran geçişi bırakır). Kaydedilmemiş iş sorusu bundan ÖNCE sorulmuştur. */
async function yeniSurumVarsaYenile(hedefViewId) {
  try {
    if (typeof window.aeaSurumKontrol !== "function") return false;
    const yeni = (await window.aeaSurumKontrol(false)) || (window.aeaYeniSurumVarMi && window.aeaYeniSurumVarMi());
    if (!yeni) return false;
    if ((window.aeaArkaPlan && window.aeaArkaPlan.size > 0) || herhangiKorunan()) return false;   // arka planda süren yükleme (ör. Gündem 360) kesilmesin: yenileme bir sonraki geçişe kalır
    const not = document.createElement("div");
    not.className = "aea-guncelleme-notu"; not.setAttribute("role", "status");
    not.textContent = "Yeni sürüm bulundu, sayfa güncelleniyor…";
    document.body.append(not);
    history.replaceState(null, "", `#${hedefViewId}`);
    setTimeout(() => window.location.reload(), 350);
    return true;
  } catch { return false; }
}

/* ------------------------------------------------------------------ */
/* 5b) Eski adresler (alias) + ALT SEKME KABUKLARI (Çalışma Alanı, Medya) */
/* ------------------------------------------------------------------ */

// Eski sekme adresleri (yer imleri, hub, eski mesajlar) → yeni yer. alt: kabuk içinde açılacak alt araç.
const ESKI_ADRESLER = {
  "media-cv": { id: "sys-hakkimda" },   // CV & Profil görseli artık Hakkımda & Sosyal Linkler içinde sekme (data-hk="cv" / "profil-foto")
  "media-r2": { id: "media-arsiv" },
  "tool-donusturucu": { id: "tool-calisma-alani", alt: "tool-donusturucu" },
  "tool-belge-tarayici": { id: "tool-calisma-alani", alt: "tool-belge-tarayici" },
  "tool-metadata": { id: "tool-calisma-alani", alt: "tool-metadata" },
  "tool-pdfbol": { id: "tool-calisma-alani", alt: "tool-pdfbol" },
  "tool-dosyasikistir": { id: "tool-calisma-alani", alt: "tool-dosyasikistir" },
  "tool-pdfduzenle": { id: "tool-calisma-alani", alt: "tool-pdfduzenle" },
};

// Kabuk tanımları. ozellik: Yetki Ayarları › Özellikler anahtarı (owner hariç kapalıysa alt sekme gizlenir).
const ALT_KABUKLAR = {
  "tool-calisma-alani": {
    kategoriler: [
      { id: "goruntule", etiket: "👁️ Görüntüle", araclar: [
        { id: "tool-belge-goruntule", etiket: "PDF & Belge Görüntüleyici", module: "belgeGoruntule", ozellik: "arac_belge_goruntule" } ] },
      { id: "duzenle", etiket: "✏️ Düzenle", araclar: [
        { id: "tool-pdfduzenle", etiket: "PDF Düzenleyici", module: "pdfduzenle", ozellik: "pdf_duzenle" },
        { id: "tool-pdfbol", etiket: "PDF Böl & Ayıkla", module: "pdfbol", ozellik: "pdf_bol" },
        { id: "tool-dosyasikistir", etiket: "Dosya Sıkıştır & Birleştir", module: "dosyaSikistir", ozellik: "arac_donusturucu_editor" },
        { id: "tool-belge-tarayici", etiket: "Tarayıcı & Birleştirici", module: "belgeTarayici", ozellik: "arac_belge_tarayici" },
        { id: "tool-metadata", etiket: "Metadata Temizleyici", module: "metadata", ozellik: "arac_metadata" } ] },
      { id: "donustur", etiket: "🔄 Dönüştür", araclar: [
        { id: "tool-donusturucu", etiket: "Dönüştürücü & Editör (PDF · DOCX · PPTX · görsel)", module: "donusturucu", ozellik: "arac_donusturucu_editor" } ] },
    ],
  },
  "tool-medya": {
    kategoriler: [
      { id: "donustur", etiket: "🎛️ Ses & Video", araclar: [
        { id: "tool-medya-donustur", etiket: "Ses & Video Dönüştürücü", module: "medyadonustur", aracIzni: "medya_donustur" } ] },
      { id: "kesici", etiket: "✂️ Ses Kesici", araclar: [
        { id: "tool-medya-duzenle", etiket: "Ses Kesici & Birleştirici", module: "sesDuzenle", aracIzni: "medya_donustur" } ] },
      { id: "transkript", etiket: "📝 Transkript", araclar: [
        { id: "tool-medya-transkript", etiket: "Transkript Stüdyosu", module: "medyaTranskript", aracIzni: "transkript" } ] },
      { id: "indir", etiket: "⬇️ Medya İndirici", araclar: [
        { id: "tool-medya-indir", etiket: "Evrensel Medya İndirici", module: "medyaIndir", aracIzni: "medya_indir" } ] },
    ],
  },
};

/* Panel menüleri HER ZAMAN kendi içinde A→Z sıralanır (yeni eklenen sekme de otomatik yerine oturur).
 * İstisna: "Hesabım" grubu ilk, "Ana Ekran" o grubun ilk sekmesi kalır. */
{
  const anahtar = (s) => String(s || "").replace(/^[^\p{L}\p{N}]+/u, "");
  const sirala = (dizi, deger, sabit) => dizi.sort((a, b) => {
    const sa = sabit(a), sb = sabit(b); if (sa !== sb) return sa ? -1 : 1;
    return anahtar(deger(a)).localeCompare(anahtar(deger(b)), "tr", { sensitivity: "base" });
  });
  sirala(NAV, (g) => g.group, (g) => g.group === "Hesabım");
  NAV.forEach((g) => sirala(g.items, (i) => i.label, (i) => i.id === "me-hub"));
  Object.values(ALT_KABUKLAR).forEach((k) => {
    sirala(k.kategoriler, (c) => c.etiket, () => false);
    k.kategoriler.forEach((c) => sirala(c.araclar, (a) => a.etiket, () => false));
  });
}
const ALT_SEKME_ANAHTARI = (kabukId) => `aea_altsekme_${kabukId}`;
const aktifAlt = new Map(); // kabukId -> aktif alt araç id
let GIRIS_PROFIL = null;

/** Adres kimliğini (hash) çöz: eski adresleri yeni konuma çevirir. → { item, alt } | null */
/** Eski #media-cv adresi → Hakkımda & Sosyal Linkler içindeki "CV" sekmesi. */
function hkSekmesiniAc(adresId) {
  const hedef = { "media-cv": "cv" }[adresId];
  if (hedef) setTimeout(() => document.querySelector(`#hk-sekmeler [data-hk="${hedef}"]`)?.click(), 50);
}
function navHedefiBul(adresId) {
  const esl = ESKI_ADRESLER[adresId];
  const id = esl ? esl.id : adresId;
  const item = NAV.flatMap((g) => g.items).find((it) => it.id === id);
  return item ? { item, alt: esl?.alt || null } : null;
}

function altAracGorunurMu(arac) {
  const p = GIRIS_PROFIL;
  if (!p) return true;
  if (p.role === "owner" || isDemoMode) return true;
  if (arac.aracIzni && p.izinler?.araclar?.[arac.aracIzni] !== true) return false;
  return !(arac.ozellik && p.izinler?.ozellikler?.[arac.ozellik] === false);
}

function altPaneBul(aracId) {
  return document.querySelector(`[data-ca-pane="${aracId}"]`);
}

/** Etkin alt araçtan ayrılırken: önce "ayrılma kalkanı" (kaydedilmemiş iş), sonra o aracın durumunu SIFIRLA. */
async function altAracdanAyril(kabukId, hedefAracId) {
  const onceki = aktifAlt.get(kabukId);
  if (!onceki || onceki === hedefAracId) return true;
  if (!(await ayrilmayaIzinVarMi(onceki, hedefAracId))) return false;
  sekmeSifirla(onceki, altPaneBul(onceki));
  return true;
}

async function altAracAc(kabukId, aracId) {
  const kabuk = ALT_KABUKLAR[kabukId];
  if (!kabuk) return;
  const tum = kabuk.kategoriler.flatMap((k) => k.araclar.map((a) => ({ ...a, kategori: k.id })));
  const arac = tum.find((a) => a.id === aracId && altAracGorunurMu(a)) || tum.find((a) => altAracGorunurMu(a));
  if (!arac) return;
  if (!(await altAracdanAyril(kabukId, arac.id))) return;
  aktifAlt.set(kabukId, arac.id);
  try { sessionStorage.setItem(ALT_SEKME_ANAHTARI(kabukId), arac.id); } catch { /* depo kapalı */ }
  const kok = document.getElementById(`view-${kabukId}`);
  if (!kok) return;
  kok.querySelectorAll("[data-ca-pane]").forEach((p) => { p.hidden = p.dataset.caPane !== arac.id; });
  kok.querySelectorAll("[data-ca-kat]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.caKat === arac.kategori)));
  kok.querySelectorAll("[data-ca-arac]").forEach((b) => {
    b.hidden = b.dataset.caKatYeri !== arac.kategori;
    b.setAttribute("aria-selected", String(b.dataset.caArac === arac.id));
  });
  await ensureModuleLoaded(arac.module, `view-${kabukId}`, altPaneBul(arac.id));
  yuklemeBekciKur(arac.id);
}

/** Sessiz "Yükleniyor..." takılmasına karşı bekçi: modül yüklendi ama 10 sn sonra panel hâlâ yer tutucudaysa nedeni ve "Yeniden dene" düğmesini göster. */
function yuklemeBekciKur(aracId) {
  setTimeout(() => {
    const pane = altPaneBul(aracId);
    if (!pane || pane.hidden) return;
    const yer = [...pane.querySelectorAll("p.muted")].find((p) => /^Yükleniyor/.test(p.textContent.trim()));
    if (!yer || pane.querySelector(".dash-modul-hata")) return;
    console.warn(`dashboard.js: "${aracId}" paneli 10 sn sonra hâlâ yükleniyor — olası kök neden: aynı id'li ikinci bir öğe ya da yanıt vermeyen istek.`);
    const kutu = document.createElement("div"); kutu.className = "auth-message error dash-modul-hata"; kutu.setAttribute("role", "alert");
    const m = document.createElement("p"); m.textContent = "Bu araç beklenenden uzun sürdü ve açılamadı. Sayfayı yenileyip tekrar dene; sürerse veritabanı güncellemelerinin (SQL) uygulandığından emin ol.";
    const d = document.createElement("button"); d.type = "button"; d.className = "btn"; d.textContent = "Yeniden dene"; d.addEventListener("click", () => window.location.reload());
    kutu.append(m, d); pane.prepend(kutu);
  }, 10000);
}

/** Kabuğun kategori/alt araç şeridini (bir kez) çizer. */
function altKabukKur(kabukId) {
  const kabuk = ALT_KABUKLAR[kabukId];
  const kap = document.querySelector(`[data-ca-kabuk="${kabukId}"]`);
  if (!kabuk || !kap || kap.dataset.kuruldu) return;
  kap.dataset.kuruldu = "1";
  const katSerit = document.createElement("div");
  katSerit.className = "ca-kategoriler"; katSerit.setAttribute("role", "tablist"); katSerit.setAttribute("aria-label", "Kategoriler");
  const aracSerit = document.createElement("div");
  aracSerit.className = "ca-araclar"; aracSerit.setAttribute("role", "tablist"); aracSerit.setAttribute("aria-label", "Araçlar");
  for (const k of kabuk.kategoriler) {
    const gorunen = k.araclar.filter(altAracGorunurMu);
    if (!gorunen.length) continue;
    const kb = document.createElement("button");
    kb.type = "button"; kb.className = "ca-kat"; kb.dataset.caKat = k.id; kb.setAttribute("role", "tab"); kb.textContent = k.etiket;
    kb.addEventListener("click", () => {
      const sonSecilen = gorunen.find((a) => a.id === aktifAlt.get(kabukId));
      altAracAc(kabukId, (sonSecilen || gorunen[0]).id);
    });
    katSerit.append(kb);
    for (const a of gorunen) {
      const ab = document.createElement("button");
      ab.type = "button"; ab.className = "ca-arac"; ab.dataset.caArac = a.id; ab.dataset.caKatYeri = k.id; ab.setAttribute("role", "tab"); ab.hidden = true; ab.textContent = a.etiket;
      ab.addEventListener("click", () => altAracAc(kabukId, a.id));
      aracSerit.append(ab);
    }
  }
  kap.append(katSerit, aracSerit);
}

/** Kabuk sekmesi açılırken: şeridi kur ve (varsa) istenen / son kullanılan alt aracı aç. */
async function altKabukAc(kabukId, istenenAlt) {
  if (!ALT_KABUKLAR[kabukId]) return;
  altKabukKur(kabukId);
  // STANDART: bölüm menüden açılınca HER ZAMAN ilk (en baştaki) alt sekme açılır; önceki ziyaretten hatırlanan alt sekme KULLANILMAZ.
  // Yalnızca açık bir hedef (#bolum~alt bağlantısı / Onay Kutusu köprüsü / hub kartı) istenmişse o açılır.
  await altAracAc(kabukId, istenenAlt || undefined);
}

/**
 * ALT SEKMELERİ BAŞA AL (standart davranış): bir ana bölüm menüden açıldığında (ya da yeniden tıklandığında) o bölümün İÇİNDEKİ tüm sekme şeritlerinde
 * önceki ziyaretten kalan sekme yerine HER ZAMAN en baştaki (en soldaki) sekme açılır. Örn. Yetki Ayarları → "Özellikler".
 * Açık hedef (#bolum~alt) ya da bekleyen Onay Kutusu eylemi varsa dokunulmaz. Kabuk (Araçlar) şeritleri altKabukAc ile aynı kuralı zaten uygular.
 */
function altSekmeleriBasaAl(kok) {
  if (!kok) return;
  try { sessionStorage.removeItem(YA_ALTSEKME_ANAHTARI); if (sessionStorage.getItem("gy_bekleyen_eylem")) return; } catch { /* depo kapalı */ }
  const ilkTik = (serit) => {
    const ilk = [...serit.querySelectorAll('[role="tab"], [data-ya-pane]')].find((t) => !t.hidden && !t.disabled && !t.matches(".ca-arac, .ca-kat"));
    if (ilk && ilk.getAttribute("aria-selected") !== "true") ilk.click();
  };
  for (const serit of kok.querySelectorAll('[role="tablist"], #ya-altsekmeler')) {
    if (serit.matches(".ca-kategoriler, .ca-araclar")) continue;           // kabuk şeritleri ayrıca yönetilir
    try { ilkTik(serit); } catch (h) { console.warn("Alt sekme başa alınamadı:", h); }
  }
}

/**
 * [0194] BAŞLATMA KUYRUĞU: DOMContentLoaded/init, hashchange ve nav tıklaması aynı anda showView çağırdığında
 * yarış oluşuyordu (modül iki kez yükleniyor / yarım kalıyor → "sadece sert yenilemede açılıyor").
 * Tüm geçişler tek zincirde, sırayla çalışır; aynı hedefe art arda gelen tekrarlar tek işe indirilir.
 */
let gecisZinciri = Promise.resolve();
let bekleyenGecisAnahtari = null;
function gecisiSirayaAl(viewId, moduleKey, altArac = null) {
  const anahtar = `${viewId}|${altArac || ""}`;
  if (bekleyenGecisAnahtari === anahtar) return gecisZinciri;     // aynı hedef zaten sırada
  bekleyenGecisAnahtari = anahtar;
  gecisZinciri = gecisZinciri
    .catch(() => {})
    .then(() => { if (bekleyenGecisAnahtari === anahtar) bekleyenGecisAnahtari = null; return showView(viewId, moduleKey, altArac); })
    .catch((h) => console.warn("Sekme geçişi başarısız:", h));
  return gecisZinciri;
}

async function showView(viewId, moduleKey, altArac = null) {
  if (viewId === "sys-uye-aktarim" || viewId === "sys-demo") { // eski adresler → birleşik Yetki Ayarları
    try { sessionStorage.setItem(YA_ALTSEKME_ANAHTARI, viewId === "sys-demo" ? "ya-pane-demo" : "ya-pane-uye"); } catch { /* depo kapalı */ }
    return showView("sys-yetki", "gy", "ya-hedefli");   // açık hedef var → altSekmeleriBasaAl dokunmaz
  }
  const target = document.getElementById(`view-${viewId}`);
  if (!target) return;

  // AYRILMA KALKANI: açık/kaydedilmemiş belge tutan modül (ör. Dönüştürücü) sekmeden çıkarken sorar.
  // Modal açıkken gelen ikinci geçiş isteği (çift tıklama, geri tuşu) yok sayılır; vazgeçilirse adres çubuğu eski sekmeye döner.
  if (activeViewId && activeViewId !== viewId) {
    if (gecisSuruyor) { history.replaceState(null, "", `#${activeViewId}`); return; }
    gecisSuruyor = true;
    let izin = true;
    try { izin = await ayrilmayaIzinVarMi(aktifAlt.get(activeViewId) || activeViewId, viewId); } finally { gecisSuruyor = false; }
    if (!izin) { history.replaceState(null, "", `#${activeViewId}`); return; }
    // SEKME DEĞİŞİNCE SIFIRLA: önceki sekmedeki dosya/öğe seçimleri (state, dosya girdileri, nesne URL'leri) temizlenir.
    if (ALT_KABUKLAR[activeViewId]) { const a = aktifAlt.get(activeViewId); if (a) sekmeSifirla(a, altPaneBul(a)); }
    else sekmeSifirla(activeViewId);
    // YENİ SÜRÜM KONTROLÜ (assets/js/core/surum-kontrol.js): her sekme geçişinde (en çok 30 sn'de bir, ucuz no-store istek) sunucudaki
    // derleme kimliğine bakılır; yeni deploy varsa sayfa HEDEF SEKMEYLE yenilenir — elle yenilemeye gerek kalmaz. Oturum korunur (çıkış yok).
    if (await yeniSurumVarsaYenile(viewId)) return;
  }

  ensureContentSlots(viewId, moduleKey);

  document.querySelectorAll(".dash-view").forEach((v) => (v.hidden = true));
  document.querySelectorAll("#dash-nav a").forEach((a) => a.classList.remove("active"));

  target.hidden = false;
  document
    .querySelector(`#dash-nav a[data-view-id="${viewId}"]`)
    ?.classList.add("active");

  aktifGrubuAc(viewId);

  // Aktif sekme, kendi içinde kaydırılan kenar çubuğunda görünür kalsın. scrollIntoView KULLANILMAZ: sayfayı da kaydırıp
  // "sidebar/sayfa takıldı" hissi yaratırdı; yalnızca kenar çubuğunun kendi scrollTop'u ayarlanır.
  requestAnimationFrame(() => {
    const kenar = document.getElementById("dash-sidebar");
    const link = document.querySelector(`#dash-nav a[data-view-id="${viewId}"]`);
    if (!kenar || !link || kenar.dataset.yapisik === "1" || kenar.scrollHeight <= kenar.clientHeight) return; // masaüstünde menünün iç kaydırması yok
    const k = kenar.getBoundingClientRect(), l = link.getBoundingClientRect();
    if (l.top < k.top + 8) kenar.scrollTop -= k.top + 8 - l.top;
    else if (l.bottom > k.bottom - 8) kenar.scrollTop += l.bottom - (k.bottom - 8);
  });

  // Mobil üst şeritte "şu an hangi sekmedeyim" yazsın — dar ekranda
  // sidebar kapalı olduğu için tek ipucu bu.
  const basligiAl =
    NAV.flatMap((g) => g.items).find((it) => it.id === viewId)?.label || "";
  const topbarBaslik = document.getElementById("dash-topbar-baslik");
  if (topbarBaslik) topbarBaslik.textContent = basligiAl;

  activeViewId = viewId;
  if (parcala(location.hash)[0] !== viewId) history.replaceState(null, "", `#${viewId}`);   // alt sekme yolu (#view/alt) korunur
  if (viewId !== "me-hub") sonKullanilanKaydet(viewId);
  if (viewId === "me-hub") hubuCiz();

  await ensureModuleLoaded(moduleKey, viewId);
  bosGorunumBekcisi(viewId, moduleKey, target);
  if (ALT_KABUKLAR[viewId]) await altKabukAc(viewId, altArac);
  else if (!altArac) altSekmeleriBasaAl(target);
  // Yetki Ayarları: owner için "R2 Erişim İzni" bölümü (ayrı modül; gy modülüne dokunmaz)
  // Bu iki modül yalnızca Site Sahibi'nin sekmelerini doldurur (yetkili admin yalnızca Özellikler'i görür).
  // Yetki Ayarları alt sekmeleri: Site Sahibi VE Yetki Ayarları erişimi açık yönetici için HEPSİ yüklenir. Biri hata verse diğerleri etkilenmez.
  if (viewId === "sys-yetki" && GIRIS_YETKILI_YONETIM) {
    for (const m of ["arsivIzin", "kalkan", "demoYetki", "uyeAktarimYetki", ...(GIRIS_KOTA_YONETIM ? ["medyaKotaYonetim"] : [])]) {
      try { await ensureModuleLoaded(m); } catch (err) { console.warn(`Yetki Ayarları paneli yüklenemedi (${m}):`, err); }
    }
  }
  if (viewId === "sys-yetki" && !altArac) altSekmeleriBasaAl(target);
}

/** Son güvenlik ağı: modül yüklendi ama 2,5 sn sonra görünümde hiçbir içerik yoksa (olası başlatma yarışı) sessizce boş kalmak yerine "Yeniden dene" gösterir. */
function bosGorunumBekcisi(viewId, moduleKey, target) {
  if (!MODULES[moduleKey]?.src || viewId === "me-hub") return;
  setTimeout(() => {
    if (activeViewId !== viewId || target.hidden) return;
    const icerikVar = [...target.children].some((c) => !c.hidden && !c.classList.contains("dash-modul-yukleniyor") && (c.children.length || c.textContent.trim()));
    if (icerikVar || target.querySelector(":scope > .dash-modul-hata")) return;
    modulHatasiGoster(moduleKey, new Error("Bölüm içeriği oluşmadı (başlatma)"), viewId, target);
  }, 2500);
}

function hubuCiz() {
  const kok = document.getElementById("hub-kok");
  if (!kok || !hubVerisi) return;
  hubNesnesi?.yokEt?.();
  hubNesnesi = hubCiz(kok, hubVerisi.gruplar, (id) => {
    const item = NAV.flatMap((g) => g.items).find((it) => it.id === id);
    if (item) gecisiSirayaAl(item.id, item.module);
  }, { ad: hubVerisi.ad });
}

function firstAvailableView(profile) {
  const uygun = NAV.flatMap((g) => g.items).filter((it) =>
    gorunurMu(it, profile)
  );
  // Önce "varsayılan açılışa uygun" (iş) sekmeleri; hiçbiri yoksa (ör.
  // sıradan üye) elde kalan ilk sekme — yani "Panelim".
  return uygun.find((it) => it.defaultAcilis !== false) || uygun[0] || null;
}

/* ------------------------------------------------------------------ */
/* 6) Mobil hamburger                                                  */
/* ------------------------------------------------------------------ */

/*
 * MOBİL SIDEBAR AÇ/KAPA — üç şey birden yönetiliyor:
 *
 *  1) ARKA PLAN KAYDIRMA KİLİDİ: panel açıkken arkadaki sayfa parmakla
 *     kaydırılabiliyordu; kullanıcı paneli kapattığında okuduğu yerden
 *     bambaşka bir noktada buluyordu kendini. Sadece "overflow: hidden"
 *     iOS Safari'de GÜVENİLİR DEĞİL (elastic/rubber-band kaydırma), o
 *     yüzden body'yi position:fixed yapıp kaydırma konumunu saklıyoruz —
 *     bu, assets/js/core/mobil-nav.js'teki site menüsüyle AYNI desen.
 *  2) ODAK (klavye/ekran okuyucu): panel açılınca odak panele girer,
 *     kapanınca düğmeye geri döner — odak asla görünmeyen bir elemanda
 *     kalmaz.
 *  3) inert/aria: düğmenin aria-expanded değeri her iki yolda da
 *     (düğme, overlay, Escape, bir sekmeye tıklama) senkron kalır.
 */
let kilitlenmedenOncekiKaydirma = 0;

function govdeKilidiAc() {
  const body = document.body;
  if (body.classList.contains("dash-nav-acik")) return;
  kilitlenmedenOncekiKaydirma = window.scrollY || window.pageYOffset || 0;
  body.style.top = `-${kilitlenmedenOncekiKaydirma}px`;
  body.classList.add("dash-nav-acik");
}

function govdeKilidiKapat() {
  const body = document.body;
  if (!body.classList.contains("dash-nav-acik")) return;
  body.classList.remove("dash-nav-acik");
  body.style.top = "";
  window.scrollTo(0, kilitlenmedenOncekiKaydirma);
}

function openMobileSidebar() {
  const sidebar = document.getElementById("dash-sidebar");
  const overlay = document.getElementById("dash-overlay");
  const toggle = document.getElementById("dash-nav-toggle");
  if (!sidebar) return;
  // Notlarım'ın kendi klasör menüsü açıksa kapansın: iki çekmece üst üste binmesin.
  window.dispatchEvent(new CustomEvent("dash:sidebar-acildi"));
  sidebar.classList.add("open");
  if (overlay) overlay.hidden = false;
  toggle?.setAttribute("aria-expanded", "true");
  govdeKilidiAc();
  // Odağı panele al: önce aktif sekme, yoksa ilk odaklanabilir eleman.
  const ilk =
    sidebar.querySelector("#dash-nav a.active") ||
    sidebar.querySelector("#dash-nav a, .dash-nav-group");
  // preventScroll: odak kaydırması çekmeceyi/sayfayı oynatmasın; mobilde ilk bağlantıya odak halkası da çizilmez (klavye kullanıcısı için masaüstünde korunur).
  if (window.matchMedia("(pointer: coarse)").matches) sidebar.focus?.({ preventScroll: true }); else ilk?.focus?.({ preventScroll: true });
}

function closeMobileSidebar() {
  const sidebar = document.getElementById("dash-sidebar");
  const acikti = sidebar?.classList.contains("open");
  sidebar?.classList.remove("open");
  document.getElementById("dash-overlay")?.setAttribute("hidden", "");
  document.getElementById("dash-nav-toggle")?.setAttribute("aria-expanded", "false");
  govdeKilidiKapat();
  if (acikti) document.getElementById("dash-nav-toggle")?.focus?.({ preventScroll: true });
}

/*
 * BUG FİX (ReferenceError: olcuHeaderYuksekligi tanımsızdı): bu fonksiyon
 * önceki bir düzenlemede yanlışlıkla silinmişti — sadece ÇAĞRILDIĞI yerler
 * (wireMobileNav içinde ve matchMedia/ResizeObserver dinleyicilerinde)
 * kalmış, TANIMI kaybolmuştu. Sonuç: wireMobileNav() ilk çağrıldığı anda
 * "Can't find variable: olcuHeaderYuksekligi" hatasıyla PATLIYOR, bu da
 * init()'i (üstündeki await zincirinden dolayı) yarıda kesiyor — #loading
 * asla gizlenmiyor, #app asla gösterilmiyor, sayfa SONSUZA DEK
 * "Yükleniyor..." ekranında kalıyor. Header'ın gerçek yüksekliğini ölçüp
 * --dash-header-h CSS değişkenine yazan fonksiyon burada, olduğu gibi
 * geri eklendi.
 */
function olcuHeaderYuksekligi() {
  const header = document.querySelector(".site-header");
  const shell = document.querySelector(".dash-shell");
  if (!header || !shell) return;
  shell.style.setProperty("--dash-header-h", `${Math.round(header.getBoundingClientRect().height)}px`);
}

/**
 * MASAÜSTÜ YAN MENÜ KAYMA DÜZELTMESİ: eskiden yan menü kendi içinde kaydırılıyordu (max-height + overflow:auto); sayfayı kaydırırken
 * tekerlek/dokunma menüye de "yapışıp" menüyü ayrıca kaydırıyor, iki katmanlı kayma sorunu çıkarıyordu.
 * Artık menünün İÇ kaydırması yok: menü uzunsa sayfayla birlikte akar ve ALT kenarı görünüm alanının altına hizalanınca yapışır
 * (sticky top = görünüm yüksekliği − menü yüksekliği); kısaysa klasik olarak üstte yapışır. Üst değeri burada ölçülüp CSS değişkenine yazılır.
 * Mobilde (çekmece) davranış değişmez. JS çalışmazsa eski iç-kaydırma davranışı CSS'te korunur (data-yapisik yokken).
 */
function yanMenuKonumla() {
  const kenar = document.getElementById("dash-sidebar");
  const shell = document.querySelector(".dash-shell");
  if (!kenar || !shell) return;
  if (!window.matchMedia("(min-width: 981px)").matches) {
    kenar.removeAttribute("data-yapisik");
    kenar.style.removeProperty("--dash-yan-ust");
    return;
  }
  const hdr = parseFloat(getComputedStyle(shell).getPropertyValue("--dash-header-h")) || 0;
  const ust = hdr + 8;
  const gerek = window.innerHeight - kenar.offsetHeight - 8;
  kenar.setAttribute("data-yapisik", "1");
  kenar.style.setProperty("--dash-yan-ust", `${Math.round(Math.min(ust, gerek))}px`);
}

function yanMenuIzle() {
  const kenar = document.getElementById("dash-sidebar");
  if (!kenar) return;
  yanMenuKonumla();
  window.addEventListener("resize", yanMenuKonumla, { passive: true });
  window.addEventListener("orientationchange", yanMenuKonumla, { passive: true });
  if (typeof ResizeObserver === "function") new ResizeObserver(yanMenuKonumla).observe(kenar); // grup aç/kapa, yeni sekme, yazı tipi
  if (typeof MutationObserver === "function") new MutationObserver(yanMenuKonumla).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] }); // akıllı üst menü gizlenince
  window.addEventListener("load", yanMenuKonumla, { once: true });
}

/**
 * MOBİL ÇEKMECE DOKUNMA GÜVENCESİ. Telefonda çekmece açıkken:
 *  1) Parmakla KAYDIRIRKEN bırakma anında tarayıcı bir "tık" üretebilir → menü kendi kendine bir gruba/bağlantıya girerdi.
 *     Parmak 10 px'ten fazla hareket ettiyse, ardından gelen tık (350 ms) yutulur.
 *  2) Menü içeriği ekrandan kısaysa (kaydırılacak yer yoksa) ya da listenin başında/sonunda daha fazla çekilirse iOS/Android tüm sayfayı
 *     "lastik gibi" oynatır ve arkadaki sayfa/menü titrer. Kaydırılamayan ya da sınırı aşan hareket burada iptal edilir (zincirleme kaydırma yok).
 *  3) Karartma katmanında parmak kaydırması arkadaki sayfaya geçmez; yalnızca kısa dokunuş çekmeceyi kapatır.
 */
const _cekmeceBagli = new WeakSet();
function mobilCekmeceDokunmaGuvencesi(sidebar, overlay) {
  // Her açılışta çağrılır → dinleyiciler YALNIZCA BİR KEZ bağlanır (önceden her açışta üst üste biniyordu).
  if (_cekmeceBagli.has(sidebar)) { sidebar.dataset.acilis = String(Date.now()); return; }
  _cekmeceBagli.add(sidebar);
  sidebar.dataset.acilis = String(Date.now());
  let y0 = 0, x0 = 0, t0 = 0, surukledi = false, sonSurukleme = 0, sonKaydirma = 0, yutTik = false;
  const ESIK = 6;                 // 6 px'ten fazla hareket = kaydırma, dokunma değil
  const ACILIS_KORUMA = 450;      // menüyü açan dokunuşun "hayalet tıkı" altındaki öğeye düşmesin
  const ATALET_KORUMA = 160;      // kaydırma bittikten hemen sonra gelen tık (parmakla momentum'u durdurma) yutulur
  sidebar.addEventListener("scroll", () => { sonKaydirma = Date.now(); }, { passive: true });
  sidebar.addEventListener("touchstart", (e) => {
    const t = e.touches[0]; y0 = t.clientY; x0 = t.clientX; t0 = Date.now(); surukledi = false;
    // Liste hâlâ kayarken (atalet) parmak değdiyse bu dokunuş "durdurma"dır; hiçbir öğeyi SEÇMEZ.
    yutTik = Date.now() - sonKaydirma < ATALET_KORUMA || e.touches.length > 1;
  }, { passive: true });
  sidebar.addEventListener("touchmove", (e) => {
    if (!sidebar.classList.contains("open")) return;   // yalnızca mobil çekmece; masaüstünde/tablette sayfa kaydırması serbest
    const t = e.touches[0], dy = t.clientY - y0, dx = t.clientX - x0;
    if (Math.abs(dy) > ESIK || Math.abs(dx) > ESIK) { surukledi = true; sonSurukleme = Date.now(); }
    if (e.touches.length > 1 || !e.cancelable) return;
    const kaydirilabilir = sidebar.scrollHeight > sidebar.clientHeight + 1;
    const basta = sidebar.scrollTop <= 0, sonda = sidebar.scrollTop + sidebar.clientHeight >= sidebar.scrollHeight - 1;
    if (!kaydirilabilir || (dy > 0 && basta) || (dy < 0 && sonda)) e.preventDefault();
  }, { passive: false });
  sidebar.addEventListener("touchend", () => { if (surukledi) sonSurukleme = Date.now(); }, { passive: true });
  sidebar.addEventListener("touchcancel", () => { sonSurukleme = Date.now(); yutTik = true; }, { passive: true });
  // Yakalama aşaması: öğelerin kendi dinleyicilerinden ÖNCE. Yutulan tıklar: sürükleme sonrası, atalet durdurma, açılış hayalet tıkı,
  // ve uzun basma (>700 ms: bilinçli seçim değil, genelde parmağın dinlenmesi).
  sidebar.addEventListener("click", (e) => {
    if (!sidebar.classList.contains("open")) return;
    const simdi = Date.now();
    const sik = simdi - sonSurukleme < 350 || yutTik || simdi - Number(sidebar.dataset.acilis || 0) < ACILIS_KORUMA || (t0 && simdi - t0 > 700 && e.pointerType === "touch");
    yutTik = false;
    if (sik) { e.stopPropagation(); e.preventDefault(); }
  }, true);
  overlay.addEventListener("touchmove", (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
}

function wireMobileNav() {
  const toggle = document.getElementById("dash-nav-toggle");
  const sidebar = document.getElementById("dash-sidebar");
  const overlay = document.getElementById("dash-overlay");
  if (!toggle || !sidebar || !overlay) return;
  mobilCekmeceDokunmaGuvencesi(sidebar, overlay);

  toggle.addEventListener("click", () => {
    if (sidebar.classList.contains("open")) closeMobileSidebar();
    else openMobileSidebar();
  });
  overlay.addEventListener("click", closeMobileSidebar);
  // Notlarım menüsü açılırken site menüsü kapanır (karşılıklı dışlama).
  window.addEventListener("nt:nav-acildi", () => { if (sidebar.classList.contains("open")) closeMobileSidebar(); });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && sidebar.classList.contains("open")) closeMobileSidebar();
  });

  // Ekran masaüstü genişliğine çıkarsa (telefonu yatay çevirmek, pencereyi
  // büyütmek, tablette klavyeyi kapatmak) sidebar zaten kalıcı olarak
  // görünür hale gelir — açık kalan "mobil" durumu ve ONUNLA BİRLİKTE
  // GÖVDE KİLİDİ burada temizlenmezse sayfa masaüstünde kaydırılamaz
  // halde takılı kalırdı.
  const mq = window.matchMedia("(min-width: 981px)");
  const mqDinleyici = (e) => {
    if (e.matches) closeMobileSidebar();
    olcuHeaderYuksekligi();
    yanMenuKonumla();
  };
  // addEventListener("change") Safari 14+; eski Safari için addListener.
  if (typeof mq.addEventListener === "function") mq.addEventListener("change", mqDinleyici);
  else if (typeof mq.addListener === "function") mq.addListener(mqDinleyici);

  olcuHeaderYuksekligi();
  yanMenuIzle();

  // Header yüksekliği yazı tipi yüklenmesi/tema değişimi/döndürme ile
  // değişebiliyor. ResizeObserver varsa onu kullanıyoruz (resize
  // olayının yakalayamadığı durumları da görür), yoksa resize'a düşüyoruz.
  const header = document.querySelector(".site-header");
  if (header && "ResizeObserver" in window) {
    new ResizeObserver(olcuHeaderYuksekligi).observe(header);
  } else {
    window.addEventListener("resize", olcuHeaderYuksekligi);
  }
  window.addEventListener("orientationchange", olcuHeaderYuksekligi);
}

/* ------------------------------------------------------------------ */
/* 7) Başlangıç                                                        */
/* ------------------------------------------------------------------ */

/*
 * PANEL İÇİ LİNKLER: dashboard'a taşınan eski sayfalarda birbirlerine
 * verilen linkler (ör. "← Panelim sayfasına git", "Üye Ayarları")
 * ESKİ, BAĞIMSIZ sayfalara (/panel/panel.html, /panel/uye-ayarlari.html)
 * gidiyordu — yani kullanıcı dashboard'dan tamamen çıkıyordu. Artık bu
 * linkler data-dash-git="<sekme-id>" taşıyor ve burada yakalanıp sayfa
 * yenilemeden ilgili sekmeye geçiliyor. Delege dinleyici kullanılıyor,
 * çünkü bu linklerin bir kısmı modüller tarafından SONRADAN üretiliyor.
 */
function wireDashIciLinkler() {
  document.addEventListener("click", (e) => {
    const link = e.target.closest("[data-dash-git]");
    if (!link) return;
    const hedefId = link.dataset.dashGit;
    const hedef = navHedefiBul(hedefId);
    if (!hedef) return; // tanınmayan hedef: tarayıcı normal davransın
    e.preventDefault();
    gecisiSirayaAl(hedef.item.id, hedef.item.module, hedef.alt).then(() => hkSekmesiniAc(hedefId));
    closeMobileSidebar();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

/*
 * YETKİ AYARLARI ALT SEKMELERİ ("sayfa içinde sayfa").
 * Yetki Ayarları tek uzun bir sayfaydı; her konu artık kendi sekmesinde ve aynı anda
 * yalnızca biri görünür. Paneller DOM'dan SÖKÜLMEZ (yalnızca hidden), böylece
 * github-yonetim.js / izin-paneli.js / kalkan-paneli.js / yetki-paneli.js'in id'lerle
 * bağlandığı düğümler ve event listener'lar olduğu gibi kalır.
 * Seçili sekme oturum boyunca hatırlanır (sessionStorage; kapalıysa sorun değil).
 * Klavye: ← → / Home / End (WAI-ARIA tabs deseni). Inline style/JS yok (CSP).
 */
const YA_ALTSEKME_ANAHTARI = "aea_yetki_altsekme";

function wireYetkiAltSekmeler() {
  const serit = document.getElementById("ya-altsekmeler");
  if (!serit) return;
  if (!GIRIS_KOTA_YONETIM) { document.getElementById("ya-pane-medyakota")?.remove(); document.getElementById("ya-tab-medyakota")?.remove(); } // medya kotaları: Site Sahibi + yetkilendirilmiş Yönetici
  if (!GIRIS_YETKILI_YONETIM) { document.getElementById("ya-pane-uye")?.remove(); } // üye verisi indirme izinleri: Site Sahibi + yetkili Yönetici
  // Owner değilse github-yonetim.js ilgili paneli DOM'dan silebilir; paneli olmayan sekmeyi at.
  const sekmeler = [...serit.querySelectorAll("[data-ya-pane]")].filter((s) => {
    if (document.getElementById(s.dataset.yaPane)) return true;
    s.remove();
    return false;
  });
  if (sekmeler.length === 0) return;

  const azHareket = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  function sec(hedef, { odak = false } = {}) {
    for (const s of sekmeler) {
      const aktif = s === hedef;
      s.setAttribute("aria-selected", String(aktif));
      s.tabIndex = aktif ? 0 : -1;
      const panel = document.getElementById(s.dataset.yaPane);
      if (panel) panel.hidden = !aktif;
    }
    // Şeridi yatay kaydırıp aktif sekmeyi ortala (sayfayı DİKEY kaydırmaz).
    const sol = hedef.offsetLeft - (serit.clientWidth - hedef.offsetWidth) / 2;
    serit.scrollTo({ left: Math.max(0, sol), behavior: azHareket ? "auto" : "smooth" });
    if (odak) hedef.focus();
    try {
      sessionStorage.setItem(YA_ALTSEKME_ANAHTARI, hedef.dataset.yaPane);
    } catch {
      /* depo kapalı: hatırlanmaz, önemli değil */
    }
  }

  serit.addEventListener("click", (e) => {
    const s = e.target.closest("[data-ya-pane]");
    if (s && sekmeler.includes(s)) sec(s);
  });

  serit.addEventListener("keydown", (e) => {
    const i = sekmeler.indexOf(document.activeElement);
    if (i === -1) return;
    let j = null;
    if (e.key === "ArrowRight") j = (i + 1) % sekmeler.length;
    else if (e.key === "ArrowLeft") j = (i - 1 + sekmeler.length) % sekmeler.length;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = sekmeler.length - 1;
    if (j === null) return;
    e.preventDefault();
    sec(sekmeler[j], { odak: true });
  });

  let kayitli = null;
  try {
    kayitli = sessionStorage.getItem(YA_ALTSEKME_ANAHTARI);
  } catch {
    /* yok say */
  }
  sec(sekmeler.find((s) => s.dataset.yaPane === kayitli) || sekmeler[0]);
}

const ROL_ADLARI_TR = { owner: "Site Sahibi", admin: "Yönetici", manager: "İçerik Sorumlusu", editor: "Yazar", special_user: "Özel Üye", user: "Üye", demo: "Demo Üye" };

async function init() {
  // Tek, paylaşılan temel oturum/rol kontrolü — role:null, yani sadece
  // giriş yapmış olmak yeterli. Modül-özel rol kısıtları SADECE sidebar
  // görünürlüğünü ve hangi script'in yükleneceğini belirler; her
  // modülün kendi requireAuthOrShowError({role:...}) çağrısı YİNE de
  // (savunma derinliği olarak) çalışmaya devam eder.
  document.body.classList.add("dash-sayfa"); // üst şerit düzeni (dashboard.css)
  // ziyaretciDemo: "Herkese açık demo girişi" AÇIKSA oturumsuz ziyaretçi giriş sayfasına atılmaz, vitrine alınır (auth-guard.js); KAPALIYSA giriş istenir.
  const { profile } = await requireAuthOrShowError({ role: null, ziyaretciDemo: true });
  // İSİM/ROL ARTIK ERKEN YAZILIR (BUG FİX): eskiden demo yapılandırması (en geç ~6 sn) beklendikten SONRA yazıldığı için
  // kenar çubuğundaki isim geç geliyordu.
  document.getElementById("dash-ad-soyad").textContent =
    profile.full_name || [profile.first_name, profile.last_name].filter(Boolean).join(" ") || profile.email || "";
  document.getElementById("dash-rol").textContent = isDemoMode ? "Demo / Vitrin Modu" : `Rol: ${ROL_ADLARI_TR[profile.role] || profile.role}`;
  hizliKur(); // Hemen Çıkış Yap + canlı okunmamış rozeti (assets/js/dashboard-hizli.js)
  if (!isDemoMode) zayifSifreSeridiKur(); // şifre güncel kurallara uymuyorsa Ana Ekran'da sarı şerit (her açılışta; bkz. core/zayif-sifre-serit.js)
  // Demo: görünürlük yapılandırması hazır olmadan menü çizilmez (en geç ~6 sn; başarısızsa varsayılan/önbellek).
  if (isDemoMode) await configHazir();


  GIRIS_PROFIL_ROLU = profile.role;
  profile.izinler = await izinleriYukle(profile.role);
  GIRIS_PROFIL = profile;
  GIRIS_KOTA_YONETIM = profile.role === "owner" || !!profile.izinler?.kotaYonetim;
  GIRIS_YETKILI_YONETIM = profile.role === "owner" || (profile.role === "admin" && !!profile.izinler?.yetkiAyarlari);

  // Notlarım: erişimi owner belirler (migration 0059/0060, Yetki Ayarları).
  // Karar TEK yerden gelir: veritabanındaki not_modulu_yetkili(). Menüyü kuran mevcut kurala
  // (gorunurMu -> roleAllowed(itemRole)) dokunmuyoruz; sadece modülün rolünü duruma göre ayarlıyoruz:
  //   - rol kuralı "evet" ama owner kapatmış  -> role:"owner" (owner dışında herkesi, admin dahil, eler)
  //   - rol kuralı "hayır" (user/special_user) ama owner o üyeye açmış -> role:null (giriş yapmış herkes;
  //     kapı yine veritabanındaki RLS ve worker'dadır, başkası yetkisiz zaten veri göremez)
  // Sorgu başarısız olursa (migration yok/ağ) eski davranış korunur; asıl engel RLS ve worker'dadır.
  if (profile.role !== "owner") {
    const rolKurali = roleAllowed(MODULES.notlar.role, profile);
    try {
      const { data, error } = await supabase.rpc("not_modulu_yetkili");
      if (!error && rolKurali && data === false) {
        MODULES.notlar.role = "owner";
        // Kapalı kullanıcının cihazında şifre çözme anahtarı kalmasın.
        import("./notlar/kasa.js")
          .then((k) => k.tumAnahtarlariTemizle())
          .catch(() => {});
      } else if (!error && !rolKurali && data === true) {
        MODULES.notlar.role = null;
      }
    } catch (_err) {
      /* eski davranış */
    }
  }

  // E2EE anahtar çiftini HERKES için sessizce hazırla: bir kullanıcı, panele en az bir kez
  // girdiyse başkaları ona şifreli dosya gönderebilir (alıcının açık anahtarı gerekir).
  // Worker kapalıysa/yoksa sessizce atlanır; paneli asla bozmaz.
  // (Demo'da atlanır: Worker'a hiç istek gitmesin.)
  // 2026-10: önce anahtar kaydı, sonra GİRİŞE BAĞLAMA — Notlar kasası (giriş parolası / Google'da cihazdaki KEK) sessizce açılır, mesajlaşma
  // anahtarı aynı DEK'e bağlanır. Kullanıcıya hiçbir şey sorulmaz; kasa yoksa yeni kasa KURULMAZ (kurulum Notlar'da, kurtarma metniyle).
  // Site duyuruları: üyeye kalıcı ama rahatsız etmeyen şerit (kapatınca okundu kaydı). Hata/migration yoksa sessizce hiçbir şey gösterilmez.
  import("./duyuru/duyuru-panel.js").then((m) => m.duyuruSeridiKur()).catch(() => {});
  if (!isDemoMode) oturumKaydiYap();   // Açık Oturumlar: alan adı/ülke/cihaz bilgisi (Supabase RPC; Worker kotası harcanmaz)
  if (!isDemoMode) import("./r2-arsiv/e2ee.js").then(async (m) => { await m.anahtarKaydiniSessizHazirla(); await m.girisOturumunaBagla(); }).catch(() => {}); // kayıt varsa Worker'a istek ATILMAZ (kota)

  buildSidebar(profile);
  // Hub: sidebar ile AYNI görünürlük kuralı (gorunurMu); Ana Ekran kartı kendisi için çizilmez.
  hubVerisi = {
    ad: profile.first_name || profile.full_name || "",
    gruplar: NAV.map((g) => ({ group: g.group, icon: g.icon, items: g.items.filter((it) => it.id !== "me-hub" && gorunurMu(it, profile) && (!isDemoMode || demoHubKartiAcikMi(it.id))).map((it) => ({ id: it.id, icon: it.icon, label: it.label })) })).filter((g) => g.items.length),
  };
  wireMobileNav();
  wireDashIciLinkler();
  wireYetkiAltSekmeler();

  // Not Kasası kancaları (parola değişince zarf yenileme + çıkışta anahtar temizliği):
  // Notlar sekmesi hiç açılmasa bile Şifre Değiştir / çıkış anında çalışmaları gerektiği
  // için burada, rol uygunsa ve AYRI bir import ile (hata olsa panel açılışı etkilenmez).
  if (roleAllowed(MODULES.notlar.role, profile)) {
    import("./notlar/kasa-kancalari.js")
      .then((m) => m.dashboardKancalariniKur())
      .catch((err) => console.warn("Not Kasası kancaları kurulamadı:", err));
  }

  // Sayfa YENİDEN YÜKLENMEDEN hash değişirse (ör. header'daki "Hesabım ▾"
  // menüsünden, zaten dashboard'dayken "Panelim"e tıklamak —
  // /panel/dashboard.html#me-panel aynı sayfa olduğu için tarayıcı sadece
  // hash'i değiştirir, init() TEKRAR ÇALIŞMAZ) doğru sekmeye geç.
  window.addEventListener("hashchange", () => {
    const id = parcala(window.location.hash)[0];   // "/" sonrası: sayfa içi alt sekme (örn. #sys-durum/workerlar)
    const hedef = navHedefiBul(id);
    if (hedef && (hedef.item.id !== activeViewId || hedef.alt) && gorunurMu(hedef.item, profile)) {
      gecisiSirayaAl(hedef.item.id, hedef.item.module, hedef.alt).then(() => hkSekmesiniAc(id));
    }
  });

  document.getElementById("loading")?.setAttribute("hidden", "");
  document.getElementById("app").hidden = false;
  altRotaKur(ILK_HASH);

  const requestedId = parcala(window.location.hash)[0];
  const requestedHedef = requestedId ? navHedefiBul(requestedId) : null;
  const requested = requestedHedef?.item || null;
  const target =
    requested && gorunurMu(requested, profile)
      ? requested
      : firstAvailableView(profile);
  const baslangicAlt = requested && target === requested ? requestedHedef.alt : null;

  if (isDemoMode) {
    // Vitrin bandı, alt özellik gizleme (PDF araç çubuğu, ZIP inceleme, filtre çipleri) ve "Demodan çık".
    import("./demo/demo-gorunum.js").then((m) => m.demoGorunumuKur()).catch((h) => console.warn("Demo görünümü kurulamadı:", h));
  }
  if (target) {
    await gecisiSirayaAl(target.id, target.module, baslangicAlt);
    hkSekmesiniAc(requestedId);
  } else if (isDemoMode) {
    document.getElementById("dash-main").innerHTML =
      '<p class="muted">Bu demoda şu an görüntülenecek bir bölüm açık değil. Site sahibi vitrin ayarlarını güncellemiş olabilir.</p>';
  } else {
    document.getElementById("dash-main").innerHTML =
      '<p class="muted">Bu panelde görüntüleyebileceğin bir bölüm bulunamadı.</p>';
  }
}

init();
