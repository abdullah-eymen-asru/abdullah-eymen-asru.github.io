/**
 * assets/js/core/worker-envanteri.js — MERKEZİ WORKER & SECRET ENVANTERİ (TEK KAYNAK)
 * ---------------------------------------------------------------------------------------------------------------------
 * Sistem Durumu › Cloudflare Worker'lar, Sistem Durumu › Anahtarlar ve bağlantılar, Yedeklerim ve Verilerim › Worker anahtarları
 * (kota koruması) ve GitHub / Worker Bağlantısı sayfaları Worker adlarını, adreslerini ve Secret listelerini YALNIZCA bu dosyadan okur.
 * Yeni bir Worker eklemek için: aşağıdaki WORKERLAR listesine tek satır ekle (+ cloudflare worker/<klasor>/worker.js). Başka dosyada
 * Worker adı/adresi KODLAMA. Veritabanındaki worker_anahtarlari satırı (migration 0088/0161) yalnızca aç/kapa durumudur; ad bu dosyadan gelir.
 *
 * Bu dosya DOM'a dokunmaz, ağ isteği yapmaz (saf veri + yardımcı işlevler) → her yerden güvenle içe aktarılır. Secret DEĞERİ burada
 * ASLA bulunmaz; yalnızca adı, ne işe yaradığı ve nereden alınacağı yazılır.
 * CSP: inline betik/olay yok.
 */

/** workers.dev alt alan adı (Cloudflare hesap alt alanı): https://<worker>.<HESAP>.workers.dev */
export const HESAP_ALT_ALAN = "aeymena";
export const WORKERS_DEV = `${HESAP_ALT_ALAN}.workers.dev`;

/** Kategori kimlikleri → Türkçe ad (Anahtarlar ve bağlantılar kategori süzgeci) */
export const KATEGORILER = Object.freeze({
  api: "API & Token",
  worker: "Worker Secret",
  veritabani: "Veritabanı & Oturum",
  guvenlik: "Güvenlik & CSP",
});

/**
 * Secret kataloğu: ad → { aciklama, nereden (Secret'ın DEĞERİNİ üretmek için menü yolu), kategori }.
 * "nereden" yalnızca değerin kaynağını söyler; Secret'ı Worker'a girme yolu workerSecretYolu(workerAd) ile üretilir.
 */
export const SECRETLAR = Object.freeze({
  D1_KIMLIK: { kategori: "worker", aciklama: "Bu Worker'ın D1 veritabanının Database ID'si (değişken, gizli değil).", nereden: "Cloudflare › Storage & Databases › D1 › veritabanı › Database ID" },
  D1_KIMLIK_NOTLAR: { kategori: "worker", aciklama: "Notlarım D1 veritabanının Database ID'si (değişken, gizli değil).", nereden: "Cloudflare › Storage & Databases › D1 › notlar › Database ID" },
  ICERIK_DB: { kategori: "worker", aciklama: "İkinci D1 veritabanı (HavaStil kayıtları ve anahtar kasası) bağlantısı.", nereden: "Worker › Settings › Bindings › Add › D1 database" },
  GITHUB_PAT: { kategori: "api", aciklama: "Depoya içerik yazar / yedek alır (GitHub API).", nereden: "GitHub › Settings › Developer settings › Personal access tokens › Generate new token (Contents: Read & Write; classic: repo)" },
  GITHUB_OWNER: { kategori: "api", aciklama: "GitHub kullanıcı/organizasyon adı (değişken).", nereden: "Depo adresinde github.com/<BURASI>/…" },
  GITHUB_REPO: { kategori: "api", aciklama: "GitHub depo adı (değişken).", nereden: "Depo adresinde github.com/…/<BURASI>" },
  GROQ_API_KEY: { kategori: "api", aciklama: "Groq (Whisper ses→metin, HavaStil yorumu) sistem anahtarı.", nereden: "console.groq.com › API Keys › Create API Key" },
  GEMINI_API_KEY: { kategori: "api", aciklama: "Gemini ile konuşmacı ayrımı (isteğe bağlı).", nereden: "aistudio.google.com › Get API key" },
  OPEN_METEO_API_KEY: { etiket: "Open-Meteo Ticari Anahtar (İsteğe bağlı — Ücretsiz resmi açık API zaten aktif)", kategori: "api", aciklama: "Open-Meteo ticari anahtarı (isteğe bağlı; yoksa ücretsiz kota).", nereden: "open-meteo.com › Pricing › API Key" },
  OPENAQ_API_KEY: { etiket: "OpenAQ Hava Kalitesi Anahtarı (İsteğe bağlı — İnce toz / PM2.5 ölçümü için)", kategori: "api", aciklama: "OpenAQ hava kalitesi anahtarı (isteğe bağlı).", nereden: "explore.openaq.org › Account › API Key" },
  HAVA_ANAHTAR_SIFRESI: { kategori: "worker", aciklama: "Kullanıcıların kendi AI anahtarlarını kasada şifreleyen parola (≥ 32 karakter).", nereden: "Kendin üret: openssl rand -base64 48" },
  HAVASTIL_SAYAC_SIRRI: { kategori: "worker", aciklama: "HavaStil misafir sayacı imza sırrı.", nereden: "Kendin üret: openssl rand -base64 32" },
  IP_TUZ: { kategori: "worker", aciklama: "HavaStil IP özetleme tuzu (isteğe bağlı).", nereden: "Kendin üret: openssl rand -hex 32" },
  R2_ACCESS_KEY_ID: { kategori: "api", aciklama: "R2 S3 uyumlu erişim kimliği (imzalı bağlantılar).", nereden: "Cloudflare › R2 › Manage R2 API Tokens › Create API token (Object Read & Write)" },
  R2_SECRET_ACCESS_KEY: { kategori: "api", aciklama: "R2 S3 uyumlu gizli anahtar.", nereden: "Cloudflare › R2 › Manage R2 API Tokens › token oluştururken yalnızca BİR KEZ gösterilir" },
  ACCOUNT_ID: { kategori: "api", aciklama: "Cloudflare hesap kimliği (değişken).", nereden: "Cloudflare Dashboard › sağ kenar çubuğu › Account ID" },
  CF_ACCOUNT_ID: { kategori: "api", aciklama: "Cloudflare hesap kimliği (Analytics + Worker yönetimi).", nereden: "Cloudflare Dashboard › sağ kenar çubuğu › Account ID" },
  CF_API_TOKEN: { kategori: "api", aciklama: "Cloudflare Analytics/R2 kullanım okuma token'ı.", nereden: "Cloudflare › My Profile › API Tokens › Create Token (Account Analytics: Read, R2: Read)" },
  SUPABASE_YONETIM_TOKEN: { kategori: "api", aciklama: "Supabase kullanım sayılarını okumak için (yalnızca okuma yetkili erişim anahtarı).", nereden: "Supabase › Account › Access Tokens (yalnızca bu proje, log/analytics okuma)" },
  CF_WORKERS_TOKEN: { kategori: "api", aciklama: "Sert kapatma için Workers Scripts düzenleme token'ı (isteğe bağlı).", nereden: "Cloudflare › My Profile › API Tokens › Create Token (Workers Scripts: Edit)" },
  BUCKET_NAME: { kategori: "worker", aciklama: "R2 kova adı (değişken).", nereden: "Cloudflare › R2 › kova adı" },
  E2EE_KASA_SECRET: { kategori: "worker", aciklama: "Uçtan uca şifreli kasa imza sırrı.", nereden: "Kendin üret: openssl rand -base64 48" },
  TURNSTILE_SECRET: { kategori: "guvenlik", aciklama: "Turnstile widget'ının Secret Key'i (siteverify).", nereden: "Cloudflare › Turnstile › widget › Settings › Secret key" },
  SUPABASE_MANAGEMENT_TOKEN: { kategori: "veritabani", aciklama: "Supabase captcha ayarını açıp kapatan yönetim token'ı (YÜKSEK YETKİLİ).", nereden: "supabase.com › Account (sağ üst) › Access Tokens › Generate new token (sbp_…)" },
  SUPABASE_PROJECT_REF: { kategori: "veritabani", aciklama: "Supabase proje referansı (değişken).", nereden: "Supabase › Project Settings › General › Reference ID" },
  SUPABASE_URL: { kategori: "veritabani", aciklama: "Supabase proje adresi (değişken).", nereden: "Supabase › Project Settings › Data API › Project URL" },
  SUPABASE_ANON_KEY: { kategori: "veritabani", aciklama: "Supabase herkese açık anahtar (yeni adıyla “publishable”).", nereden: "Supabase › Project Settings › API Keys › Publishable key (sb_publishable_…)" },
  SUPABASE_SERVICE_ROLE_KEY: { kategori: "veritabani", aciklama: "Supabase gizli anahtar (yeni adıyla “secret”; YÜKSEK YETKİLİ, yalnızca Worker'da).", nereden: "Supabase › Project Settings › API Keys › Secret keys (sb_secret_…)" },
  GIZLI_YOL: { kategori: "guvenlik", aciklama: "Güvenlik bildirimi Worker'ının gizli URL yolu.", nereden: "Kendin üret: openssl rand -hex 24 (pg_net webhook adresindeki yol)" },
  WEBHOOK_SHARED_SECRET: { kategori: "guvenlik", aciklama: "Veritabanı → Worker webhook imzası (X-Webhook-Secret).", nereden: "Kendin üret: openssl rand -hex 32; aynı değeri Supabase tarafındaki ayara da yaz (migration 0034)" },
  TELEGRAM_BOT_TOKEN: { kategori: "api", aciklama: "Telegram bildirim botu token'ı (Telegram veya Twilio'dan biri yeter).", nereden: "Telegram › @BotFather › /newbot" },
  TELEGRAM_CHAT_ID: { kategori: "api", aciklama: "Bildirimin gideceği Telegram sohbet kimliği.", nereden: "Bota mesaj at › api.telegram.org/bot<TOKEN>/getUpdates › chat.id" },
  TWILIO_ACCOUNT_SID: { kategori: "api", aciklama: "Twilio SMS hesap kimliği (isteğe bağlı).", nereden: "console.twilio.com › Account Info" },
  TWILIO_AUTH_TOKEN: { kategori: "api", aciklama: "Twilio yetkilendirme token'ı (isteğe bağlı).", nereden: "console.twilio.com › Account Info › Auth Token" },
  TWILIO_FROM_NUMBER: { kategori: "api", aciklama: "Twilio gönderen numara (isteğe bağlı).", nereden: "console.twilio.com › Phone Numbers" },
  TWILIO_TO_NUMBER: { kategori: "api", aciklama: "SMS alacak numara (isteğe bağlı).", nereden: "Kendi telefon numaran (+90…)" },
  BELGE_API_URL: { kategori: "worker", aciklama: "Render'daki LibreOffice servisinin adresi.", nereden: "dashboard.render.com › servis › üstteki https://….onrender.com adresi" },
  BELGE_API_KEY: { kategori: "worker", aciklama: "LibreOffice servisiyle paylaşılan anahtar.", nereden: "Render › servis › Environment › API_KEY ile AYNI değer" },
  YTDLP_API_URL: { kategori: "worker", aciklama: "yt-dlp servisinin adresi.", nereden: "dashboard.render.com › servis › üstteki https://….onrender.com adresi" },
  YTDLP_API_KEY: { kategori: "worker", aciklama: "yt-dlp servisiyle paylaşılan anahtar.", nereden: "Render › servis › Environment › API_KEY ile AYNI değer" },
  COBALT_API_URL: { kategori: "worker", aciklama: "Cobalt çözümleyici adresi (isteğe bağlı).", nereden: "dashboard.render.com › Cobalt servisi › adres" },
  COBALT_API_KEY: { kategori: "worker", aciklama: "Cobalt API anahtarı (Cobalt kimlik doğrulama istiyorsa).", nereden: "Render › Cobalt › keys.json içindeki UUID" },
});

/**
 * Worker envanteri.
 *   ad        workers.dev alt alanı (https://<ad>.<HESAP>.workers.dev) — Cloudflare'deki GERÇEK Worker adı
 *   klasor    cloudflare worker/<klasor>/worker.js
 *   etiket    Panelde görünen ad
 *   tur       "worker" | "pages_function" (Gatekeeper)
 *   saglik    Sırayla denenecek uçlar (ilk yanıt veren kullanılır). "!" ile başlayan uç oturum (Bearer) ister.
 *   saglikAnahtar  Worker /saglik yanıtındaki gizli-alan→Secret eşlemesi (yalnızca "tanımlı mı?" bilgisi)
 *   secretlar [ad, zorunlu(true/false), etkisi]
 *   yapilandirmaMeta  <meta name="..."> ile istemciye verilen adres varsa (adresi _config.yml'den okumak için)
 *   korumali  Panelden KAPATILAMAZ (kendi paneli / güvenlik uyarısı)
 *   render    Arkasında Render servisi olan Worker
 *   yonetici  Sınama yalnızca Admin/Site Sahibi (Bearer ister)
 */
export const WORKERLAR = Object.freeze([
  { ad: "admin-guvenlik-bildirim-worker", klasor: "admin-guvenlik-bildirim-worker", etiket: "Admin güvenlik bildirimleri", tur: "worker", korumali: true,
    saglik: ["/saglik"], secretlar: [["GIZLI_YOL", true, "bildirim adresi çalışmaz"], ["WEBHOOK_SHARED_SECRET", true, "imzasız istek reddedilemez"], ["TELEGRAM_BOT_TOKEN", false, "Telegram'a bildirim gitmez (Twilio varsa SMS gider)"], ["TELEGRAM_CHAT_ID", false, "Telegram'a bildirim gitmez"], ["TWILIO_ACCOUNT_SID", false, "SMS gitmez"], ["TWILIO_AUTH_TOKEN", false, "SMS gitmez"]] },
  { ad: "akademik-kutuphane-worker", klasor: "akademik-kutuphane-worker", etiket: "Akademik Kütüphane", tur: "worker",
    saglik: ["/saglik"], saglikAnahtar: { buyuk_dosya_imzasi: ["büyük dosya imza anahtarı", false, "yalnızca çok büyük dosya yüklemesi etkilenir"] },
    secretlar: [["R2_ACCESS_KEY_ID", true, "dosya yükleme/indirme çalışmaz"], ["R2_SECRET_ACCESS_KEY", true, "dosya yükleme/indirme çalışmaz"], ["ACCOUNT_ID", true, "R2 adresi kurulamaz"], ["SUPABASE_URL", true, "oturum doğrulanamaz"], ["SUPABASE_ANON_KEY", true, "oturum doğrulanamaz"], ["SUPABASE_SERVICE_ROLE_KEY", true, "kütüphane açılmaz"]] },
  { ad: "belge-donusturucu-worker", klasor: "belge-donusturucu-worker", etiket: "Belge Dönüştürücü (LibreOffice)", tur: "worker", render: "libreoffice", yonetici: true,
    saglik: ["!/saglik"], secretlar: [["BELGE_API_URL", true, "sunucuda belge dönüşümü çalışmaz"], ["BELGE_API_KEY", true, "Render servisi isteği reddeder"], ["SUPABASE_URL", true, "oturum doğrulanamaz"], ["SUPABASE_ANON_KEY", true, "oturum doğrulanamaz"]] },
  { ad: "github-icerik-yonetim", klasor: "github-icerik-yonetim-worker", etiket: "GitHub İçerik Yönetimi", tur: "worker",
    saglik: ["!/saglik"], secretlar: [["GITHUB_PAT", true, "içerik GitHub'a yazılamaz"], ["GITHUB_OWNER", true, "depo bulunamaz"], ["GITHUB_REPO", true, "depo bulunamaz"], ["SUPABASE_URL", true, "yetki doğrulanamaz"], ["SUPABASE_SERVICE_ROLE_KEY", true, "yetki doğrulanamaz"]] },
  { ad: "havastil-worker", klasor: "havastil-worker", etiket: "HavaStil — stilist yorumu (Groq)", tur: "worker",
    saglik: ["/saglik"], saglikAnahtar: { groq_anahtari_var: ["GROQ_API_KEY", true, "HavaStil yapay zekâ yorumu çalışmaz"], anahtar_sifresi_var: ["HAVA_ANAHTAR_SIFRESI", true, "HavaStil'de kullanıcı AI anahtarları kaydedilemez"], open_meteo_anahtari_var: ["OPEN_METEO_API_KEY", false, "ücretsiz kota kullanılır"], openaq_anahtari_var: ["OPENAQ_API_KEY", false, "hava kalitesi için yedek kaynak kullanılır"] },
    secretlar: [["GROQ_API_KEY", true, "HavaStil yapay zekâ yorumu çalışmaz"], ["HAVA_ANAHTAR_SIFRESI", true, "kullanıcı AI anahtarları kaydedilemez"], ["HAVASTIL_SAYAC_SIRRI", false, "misafir sayacı doğrulanamaz"], ["OPEN_METEO_API_KEY", false, "ücretsiz kota kullanılır"], ["OPENAQ_API_KEY", false, "yedek kaynak kullanılır"], ["SUPABASE_URL", true, "oturum doğrulanamaz"], ["SUPABASE_ANON_KEY", true, "oturum doğrulanamaz"]] },
  // Gündem 360 (migration 0175): CORS engelli RSS kaynakları için TOPLU geçit + Edge Cache + Google News yedeği. İçerik SAKLAMAZ.
  // Secret'ların ikisi de isteğe bağlıdır (tanımlı değilse koddaki herkese açık Supabase varsayılanları kullanılır).
  { ad: "gundem-360-worker", klasor: "gundem-360-worker", etiket: "Gündem 360 — RSS toplu geçit (Edge Cache)", tur: "worker",
    saglik: ["/saglik"], saglikAnahtar: { supabase_url_var: ["SUPABASE_URL", false, "koddaki varsayılan Supabase adresi kullanılır"], supabase_anon_var: ["SUPABASE_ANON_KEY", false, "koddaki varsayılan (eski tip) anahtar kullanılır — eski anahtarlar kapatılınca çalışmaz, Publishable key'i gir"] },
    secretlar: [["SUPABASE_URL", false, "koddaki varsayılan Supabase adresi kullanılır"], ["SUPABASE_ANON_KEY", false, "koddaki varsayılan (eski tip) anahtar kullanılır — eski anahtarlar kapatılınca çalışmaz, Publishable key'i gir"]] },
  { ad: "veri-api-worker", klasor: "veri-api-worker", etiket: "HavaStil kayıtları ve anahtar kasası (D1)", tur: "worker",
    saglik: ["/saglik"], secretlar: [["ICERIK_DB", true, "HavaStil bulut kaydı ve kayıtlı API anahtarları çalışmaz (D1 binding)"], ["NOTLAR_DB", true, "Notlarım ve not kasası (mesaj şifrelemesi dahil) açılmaz (D1 binding)"], ["D1_KIMLIK_NOTLAR", false, "Notlarım veritabanının günlük okuma/yazması ayrı gösterilemez"], ["SUPABASE_URL", true, "oturum doğrulanamaz"], ["SUPABASE_SERVICE_ROLE_KEY", true, "oturum doğrulanamaz"], ["D1_KIMLIK", false, "bu veritabanının günlük okuma/yazması ayrı gösterilemez"]] },
  { ad: "izleme-okuma-api", klasor: "izleme-okuma-api", etiket: "İzleme/Okuma — herkese açık liste API", tur: "worker", yapilandirmaMeta: "cloudflare-worker",
    saglik: ["/saglik"], secretlar: [["IZLEME_DB", true, "Listelerim yüklenmez (D1 binding)"]] },
  { ad: "izleme-okuma-yonetim-worker", klasor: "izleme-okuma-yonetim-worker", etiket: "İzleme/Okuma — yönetim", tur: "worker",
    saglik: ["!/saglik"], secretlar: [["IZLEME_DB", true, "liste yönetimi çalışmaz (D1 binding)"], ["SUPABASE_URL", true, "yetki doğrulanamaz"], ["SUPABASE_SERVICE_ROLE_KEY", true, "yetki doğrulanamaz"], ["D1_KIMLIK", false, "bu veritabanının günlük okuma/yazması ayrı gösterilemez"]] },
  { ad: "medya-indirici-worker", klasor: "medya-indirici-worker", etiket: "Medya — evrensel medya indirici (Cobalt / yt-dlp)", tur: "worker", render: "medya", yonetici: true,
    saglik: ["!/saglik"], secretlar: [["YTDLP_API_URL", true, "yt-dlp ile indirme çalışmaz"], ["YTDLP_API_KEY", true, "yt-dlp servisi isteği reddeder"], ["COBALT_API_URL", false, "Cobalt çözümleyici kullanılmaz"], ["COBALT_API_KEY", false, "Cobalt kimlik doğrulaması isterse indirme başarısız olur"], ["SUPABASE_URL", true, "oturum doğrulanamaz"], ["SUPABASE_ANON_KEY", true, "oturum doğrulanamaz"]] },
  { ad: "r2-arsiv-worker", klasor: "r2-arsiv-worker", etiket: "Dosya Yöneticisi (R2 arşiv · Profil belgeleri · CV)", tur: "worker",
    saglik: ["/saglik"], secretlar: [["R2_ACCESS_KEY_ID", true, "imzalı bağlantılar üretilemez"], ["R2_SECRET_ACCESS_KEY", true, "imzalı bağlantılar üretilemez"], ["ACCOUNT_ID", true, "R2 adresi kurulamaz"], ["BUCKET_NAME", true, "kova bulunamaz"], ["E2EE_KASA_SECRET", false, "şifreli kasa çalışmaz"], ["SUPABASE_URL", true, "yetki doğrulanamaz"], ["SUPABASE_SERVICE_ROLE_KEY", true, "yetki doğrulanamaz"], ["ICERIK_DB", true, "profil belgeleri, CV ve paylaşım bağlantıları çalışmaz"]] },
  { ad: "r2-imza-worker", klasor: "r2-imza-worker", etiket: "Dosya paylaşımı (R2 imza)", tur: "worker",
    saglik: ["/saglik"], secretlar: [["R2_ACCESS_KEY_ID", true, "paylaşım bağlantısı üretilemez"], ["R2_SECRET_ACCESS_KEY", true, "paylaşım bağlantısı üretilemez"], ["ACCOUNT_ID", true, "R2 adresi kurulamaz"], ["BUCKET_NAME", true, "kova bulunamaz"], ["SUPABASE_URL", true, "yetki doğrulanamaz"], ["SUPABASE_SERVICE_ROLE_KEY", true, "yetki doğrulanamaz"]] },
  { ad: "r2-not-ek-worker", klasor: "r2-not-ek-worker", etiket: "Not ekleri (R2)", tur: "worker",
    saglik: ["/saglik"], secretlar: [["SUPABASE_URL", true, "oturum doğrulanamaz"], ["SUPABASE_ANON_KEY", true, "oturum doğrulanamaz"], ["NOTLAR_DB", true, "not eki yüklenemez (D1 notlar bağlantısı)"], ["NOT_EK_BUCKET", true, "R2 kovası bağlı değil"]] },
  { ad: "sistem-yedek-worker", klasor: "sistem-yedek-worker", etiket: "Sistem yedekleme (bu panelin kendisi)", tur: "worker", korumali: true,
    saglik: ["/saglik"], secretlar: [["CF_ACCOUNT_ID", false, "kota/analitik kartları boş kalır"], ["CF_API_TOKEN", false, "kota/analitik kartları boş kalır"], ["CF_WORKERS_TOKEN", false, "sert kapatma kullanılamaz"], ["GITHUB_PAT", false, "yedeğin GitHub bölümü çalışmaz"], ["GITHUB_OWNER", false, "yedeğin GitHub bölümü çalışmaz"], ["GITHUB_REPO", false, "yedeğin GitHub bölümü çalışmaz"], ["NOTLAR_DB", false, "not eki yetim taraması ve not ekleri geri yüklemesi çalışmaz (D1 notlar bağlantısı)"], ["SUPABASE_YONETIM_TOKEN", false, "Supabase Edge Function çağrı sayısı otomatik toplanamaz"], ["HESAP_SILME_ANAHTARI", true, "süresi dolan hesap silmeleri uygulanmaz"], ["SUPABASE_URL", true, "oturum doğrulanamaz"], ["SUPABASE_ANON_KEY", true, "oturum doğrulanamaz"]] },
  { ad: "substack-feed-proxy-worker", klasor: "substack-feed-proxy-worker", etiket: "Substack besleme vekili", tur: "worker",
    saglik: ["/saglik"], secretlar: [] },
  { ad: "transkript-worker", klasor: "transkript-worker", etiket: "Medya — transkript (Groq Whisper)", tur: "worker",
    saglik: ["/saglik"], saglikAnahtar: { groq_anahtari_var: ["GROQ_API_KEY", false, "yalnızca üyenin kendi Groq anahtarıyla çalışır"], gemini_anahtari_var: ["GEMINI_API_KEY", false, "konuşmacı ayrımı duraklama tahminine düşer"] },
    secretlar: [["GROQ_API_KEY", true, "sistem anahtarıyla transkript üretilemez"], ["GEMINI_API_KEY", false, "yapay zekâ konuşmacı ayrımı çalışmaz"], ["SUPABASE_URL", true, "yetki doğrulanamaz"], ["SUPABASE_ANON_KEY", true, "yetki doğrulanamaz"]] },
  { ad: "turnstile-dogrulama-worker", klasor: "turnstile-dogrulama-worker", etiket: "Turnstile doğrulama (Bot Kalkanı)", tur: "worker", yapilandirmaMeta: "turnstile-worker",
    saglik: ["/saglik"], saglikAnahtar: { secret_tanimli: ["TURNSTILE_SECRET", true, "Turnstile doğrulaması her zaman başarısız olur"], yonetim_hazir: ["SUPABASE_MANAGEMENT_TOKEN / SUPABASE_PROJECT_REF / SUPABASE_URL / SUPABASE_ANON_KEY", true, "Supabase captcha otomatik eşitlenemez"] },
    secretlar: [["TURNSTILE_SECRET", true, "doğrulama başarısız olur"], ["SUPABASE_MANAGEMENT_TOKEN", true, "Supabase captcha eşitlenemez"], ["SUPABASE_PROJECT_REF", true, "Supabase captcha eşitlenemez"], ["SUPABASE_URL", true, "yönetim uçları çalışmaz"], ["SUPABASE_ANON_KEY", true, "yönetim uçları çalışmaz"]] },
  { ad: "gatekeeper-function", klasor: "functions", etiket: "Gatekeeper (Pages Function) — sunucu tarafı kilit", tur: "pages_function", saglik: [], secretlar: [], sadeceAcikKapali: true },
]);

/** Render (veya benzeri) arka uç servisleri: hangi Worker üzerinden, hangi alanla sınanır? */
export const RENDER_SERVISLERI = Object.freeze([
  { id: "cobalt", etiket: "Cobalt", workerAd: "medya-indirici-worker", alan: "cobalt", sahipOnly: true, metaAdres: "render-cobalt-url", secretlar: ["COBALT_API_URL", "COBALT_API_KEY"] },
  { id: "ytdlp", etiket: "yt-dlp", workerAd: "medya-indirici-worker", alan: "ytdlp", sahipOnly: true, metaAdres: "render-ytdlp-url", secretlar: ["YTDLP_API_URL", "YTDLP_API_KEY"] },
  { id: "libreoffice", etiket: "LibreOffice", workerAd: "belge-donusturucu-worker", alan: "belge", sahipOnly: false, metaAdres: "render-belge-url", secretlar: ["BELGE_API_URL", "BELGE_API_KEY"] },
]);

/* ---------------------------------------------------------------- yardımcılar */

const trSirala = (a, b) => String(a).localeCompare(String(b), "tr", { sensitivity: "base", numeric: true });
/** Türkçe alfabetik (A → Z) sıralayıcı; ç, ğ, ı, ö, ş, ü doğru yerine oturur. */
export const trKarsilastir = trSirala;
export const trKucuk = (s) => String(s ?? "").toLocaleLowerCase("tr");

export const workerBul = (ad) => WORKERLAR.find((w) => w.ad === ad) || null;
export const workerAdlari = () => WORKERLAR.map((w) => w.ad);
/** Sınanabilen (HTTP ucu olan) Worker'lar: Pages Function ve yalnızca-aç/kapa kayıtlar hariç. */
export const sinanabilirWorkerlar = () => WORKERLAR.filter((w) => w.tur === "worker" && !w.sadeceAcikKapali);

const meta = (ad) => (typeof document !== "undefined" ? document.querySelector(`meta[name="${ad}"]`)?.content?.trim().replace(/\/+$/, "") || "" : "");
/** Worker'ın taban adresi. _config.yml'den gelen <meta> adresi (turnstile-worker, cloudflare-worker) varsa O, yoksa envanterdeki workers.dev adresi. */
export function workerUrl(w) {
  const o = typeof w === "string" ? workerBul(w) : w;
  if (!o) return "";
  const m = o.yapilandirmaMeta ? meta(o.yapilandirmaMeta) : "";
  return /^https:\/\//.test(m) ? m : `https://${o.ad}.${WORKERS_DEV}`;
}
/** İstemci kapısının (worker-kapi.js) ve tüm panellerin ortak adres deseni */
export const WORKER_ADRES_DESENI = /^https:\/\/([a-z0-9-]+)\.[a-z0-9-]+\.workers\.dev(?:[/?#]|$)/i;

/** Worker'ın Secret'ını Cloudflare'de girme yolu (menü yolu) */
export const workerSecretYolu = (ad) => `Cloudflare Dashboard › Workers & Pages › ${ad} › Settings › Variables and Secrets › Add (Type: Secret) › Deploy`;
export const workerKayitYolu = (ad) => `Cloudflare Dashboard › Workers & Pages › ${ad} › Overview (Deployments, Metrics) / Settings › Domains & Routes (workers.dev AÇIK mı?)`;
export const workerKayitlariYolu = "Cloudflare Dashboard › Workers & Pages (listede Worker'ı ara)";

/** Bir Worker'ın /saglik yanıtını (yalnızca "tanımlı mı?" booleanları) envanterle eşleştirip eksik Secret listesi üretir. */
export function eksikSecretlar(w, saglikVeri) {
  const o = typeof w === "string" ? workerBul(w) : w;
  const v = saglikVeri && typeof saglikVeri === "object" ? saglikVeri : null;
  const zorunlu = [], istege = [];
  if (!o || !v) return { zorunlu, istege, bilinen: false };
  let bilinen = false;
  for (const [alan, [etiket, z, etki]] of Object.entries(o.saglikAnahtar || {})) if (alan in v) { bilinen = true; if (v[alan] === false) (z ? zorunlu : istege).push({ ad: etiket, etki }); }
  if (v.secretlar && typeof v.secretlar === "object") {     // evrensel biçim: { secretlar: { GITHUB_TOKEN: true, … } }
    bilinen = true;
    for (const [ad, [, z, etki]] of o.secretlar.map((s) => [s[0], s])) if (ad in v.secretlar && v.secretlar[ad] === false) (z ? zorunlu : istege).push({ ad, etki });
  }
  if (v.kaynaklar && typeof v.kaynaklar === "object") for (const [k, d] of Object.entries(v.kaynaklar)) if (d === false) { bilinen = true; istege.push({ ad: `${k} (kova/binding)`, etki: "bu kaynağa bağlı özellik çalışmaz" }); }
  return { zorunlu, istege, bilinen };
}

/** Tüm Worker'ları gerekli Secret'larıyla düz bir "anahtar kartı" listesine çevirir (Anahtarlar ve bağlantılar ızgarası bunu kullanır). */
export function secretKartlari() {
  const harita = new Map();
  for (const w of WORKERLAR) for (const [ad, zorunlu, etki] of w.secretlar) {
    const bilgi = SECRETLAR[ad] || { kategori: "worker", aciklama: "", nereden: "" };
    const kayit = harita.get(ad) || { ad, kategori: bilgi.kategori, aciklama: bilgi.aciklama, nereden: bilgi.nereden, workerlar: [], zorunlu: false };
    kayit.workerlar.push({ ad: w.ad, etiket: w.etiket, zorunlu, etki });
    kayit.zorunlu ||= zorunlu;
    harita.set(ad, kayit);
  }
  return [...harita.values()].sort((a, b) => trSirala(a.ad, b.ad));
}

/** İstemci kapısı (worker-kapi.js) bu Worker'ları kapalı listesinden bağımsız her zaman geçirir. worker-kapi.js'deki MUAF ile AYNI olmalı (doğrulama betiği karşılaştırır). */
export const KAPI_MUAF = Object.freeze(["sistem-yedek-worker", "admin-guvenlik-bildirim-worker"]);
