[⬅️ README'ye dön](../README.md)

[📖 Site Rehberi](./01-site-rehberi.md) · [🔐 Supabase Sistemi](./02-supabase-sistemi.md) · [🍴 Fork Kurulumu](./03-fork-kurulumu.md) · **☁️ Cloudflare Secret & Ayarlar** · [🔄 Dönüştürücü & Belge Düzenleyici](./05-donusturucu.md) · [📑 Belge Tarayıcı & Sıkıştırma](./06-belge-tarayici.md)

---

# ☁️ Cloudflare Rehberi — Worker Secret'ları, Binding'ler ve Pages Ayarları

Bu rehber tek bir soruya cevap verir: **"Cloudflare'de hangi Worker'a hangi
değişkeni, hangi değerle girmem gerekiyor ve o değeri nereden bulacağım?"**

Her Worker için ayrı bir bölüm var. İstediğin Worker'ın bölümüne atlayıp
tabloyu yukarıdan aşağıya doldurman yeterli. Kullanmayacağın bir özelliğin
Worker'ını hiç kurmak zorunda değilsin (bkz. [🍴 Fork Kurulumu → Bölüm 4](./03-fork-kurulumu.md)).

> ⚠️ **Bu rehberdeki hiçbir değer gerçek değildir.** `<...>` içindeki her şeyi
> kendi değerinle değiştirirsin. Gerçek anahtarları ASLA repoya, `.md`/`.js`
> dosyasına, ekran görüntüsüne ya da sohbete yapıştırma.

---

## İçindekiler

0. [Önce şu 5 kavramı bil](#0-önce-şu-5-kavramı-bil)
1. [Tek bakışta: hangi Worker'a ne girilecek?](#1-tek-bakışta-hangi-workera-ne-girilecek)
2. [Değer sözlüğü: hangi değer nereden bulunur?](#2-değer-sözlüğü-hangi-değer-nereden-bulunur)
3. [Cloudflare panelinde değişken / secret / binding nasıl eklenir?](#3-cloudflare-panelinde-değişken--secret--binding-nasıl-eklenir)
4. [Worker bazlı ayrıntılı kurulum](#4-worker-bazlı-ayrıntılı-kurulum)
5. [Cloudflare Pages ayarları (build, LANG, Kasa/Erişim Kalkanı değişkenleri, deploy hook)](#5-cloudflare-pages-ayarları)
6. [GitHub Actions secret'ları](#6-github-actions-secretları)
7. [Güvenlik kontrol listesi](#7-güvenlik-kontrol-listesi)
8. [Sık karşılaşılan hatalar](#8-sık-karşılaşılan-hatalar)
9. [Merkezi Worker & Secret envanteri, KVKK, alan bazlı kalkan, oturum güvenliği](#9-merkezi-worker--secret-envanteri-kvkk-alan-bazlı-kalkan-oturum-güvenliği)

---

## 0. Önce şu 5 kavramı bil

| Kavram | Ne demek? |
|---|---|
| **Variable (Text)** | Düz yazı olarak saklanan, panelde herkesin görebildiği ayar. Gizli olmayan değerler için (ör. `SUPABASE_URL`, `GITHUB_OWNER`). |
| **Secret** | Kaydedildikten sonra bir daha **gösterilmeyen**, şifreli saklanan değer. Parola/token/anahtar niteliğindeki HER ŞEY için bunu seç. Panelde `Value encrypted` yazar. |
| **Binding** | Worker'a bir Cloudflare kaynağını (burada R2 kovasını) kod içinde kullanabileceği bir **isimle** bağlamak. Değişken değildir; ayrı bir bölümdedir. |
| **Worker adı** | Worker'ı oluştururken verdiğin isim. Adresi belirler: `https://<worker-adı>.<hesap-alt-alanın>.workers.dev` |
| **Deploy** | Kodu ya da ayarı değiştirdikten sonra **Deploy**'a basmadıkça değişiklik canlıya geçmez. Değişken eklemek de yeni bir deploy tetikler; sayfada "Deploy" ya da "Save and deploy" düğmesi çıkarsa bas. |

**Altın kural:** Bir değer birine yetki veriyorsa (token, key, secret, şifre)
→ **Secret**. Sadece bir adres/ad/numara ise → Variable olabilir.
Emin değilsen Secret seç; Secret'ın zararı yok.

---

## 1. Tek bakışta: hangi Worker'a ne girilecek?

Her Worker'ın **kendi tablosu** var; yalnızca o tabloyu uygulaman yeter. Bir Worker'a yeni bir değer gerektiğinde bu tablo güncellenir.

**Nereye eklenir?** (menü adımları §3)

| Tür | Cloudflare'deki yer |
|---|---|
| Variable / Secret | Worker › **Settings › Variables and Secrets** |
| D1 / R2 bağlantısı | Worker › **Settings › Bindings** (ad birebir yazılır) |
| Cron | Worker › **Settings › Triggers › Cron Triggers** |

✅ = gerekli · ➖ = isteğe bağlı (eklemezsen o özellik kapalı kalır ya da varsayılan kullanılır). Variable sütunundaki bir değeri Secret olarak girmek de sorun çıkarmaz.

### `izleme-okuma-api`

Klasör: `cloudflare worker/izleme-okuma-api` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “izleme-okuma-api” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `IZLEME_DB` | D1 bağlantısı | İzleme/okuma veritabanı |
| ➖ | `CACHE_SURUM` | Variable | Numarayı değiştirince önbellek sıfırlanır |

### `izleme-okuma-yonetim-worker`

Klasör: `cloudflare worker/izleme-okuma-yonetim-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “izleme-okuma-yonetim-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `SUPABASE_URL` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `SUPABASE_SERVICE_ROLE_KEY` | Secret | Yetki doğrulama (§2.2) — çok güçlü anahtar |
| ✅ | `IZLEME_DB` | D1 bağlantısı | izleme-okuma-api ile aynı veritabanı |
| ➖ | `D1_KIMLIK` | Variable | Günlük D1 okuma/yazma sayısı |

### `veri-api-worker`

Klasör: `cloudflare worker/veri-api-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “veri-api-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `SUPABASE_URL` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `SUPABASE_SERVICE_ROLE_KEY` | Secret | Yetki doğrulama (§2.2) — çok güçlü anahtar |
| ✅ | `ICERIK_DB` | D1 bağlantısı | `icerik` veritabanı |
| ✅ | `NOTLAR_DB` | D1 bağlantısı | `notlar` veritabanı |
| ✅ | `17 3 * * *` | Cron | Silinmiş üyelerin D1 kayıtlarını temizler |
| ➖ | `D1_KIMLIK` | Variable | `icerik` veritabanının kimliği (istatistik) |
| ➖ | `D1_KIMLIK_NOTLAR` | Variable | `notlar` veritabanının kimliği (istatistik) |

### `github-icerik-yonetim`

Klasör: `cloudflare worker/github-icerik-yonetim-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “github-icerik-yonetim” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `SUPABASE_URL` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `SUPABASE_SERVICE_ROLE_KEY` | Secret | Yetki doğrulama (§2.2) — çok güçlü anahtar |
| ✅ | `GITHUB_OWNER` | Variable | §2.3 |
| ✅ | `GITHUB_REPO` | Variable | §2.3 |
| ✅ | `GITHUB_PAT` | Secret | İçerik yazma yetkili token (§2.3) |

### `r2-imza-worker`

Klasör: `cloudflare worker/r2-imza-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “r2-imza-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `SUPABASE_URL` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `SUPABASE_SERVICE_ROLE_KEY` | Secret | Yetki doğrulama (§2.2) — çok güçlü anahtar |
| ✅ | `ACCOUNT_ID` | Variable | R2 adresi (§2.1) |
| ✅ | `BUCKET_NAME` | Variable | Kova adı (§2.1) |
| ✅ | `R2_ACCESS_KEY_ID` | Secret | İmzalı bağlantı (§2.1) |
| ✅ | `R2_SECRET_ACCESS_KEY` | Secret | İmzalı bağlantı (§2.1) |
| ✅ | `MY_R2_BUCKET` | R2 bağlantısı | Dosya kovası |

### `r2-arsiv-worker`

Klasör: `cloudflare worker/r2-arsiv-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “r2-arsiv-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `SUPABASE_URL` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `SUPABASE_SERVICE_ROLE_KEY` | Secret | Yetki doğrulama (§2.2) — çok güçlü anahtar |
| ✅ | `ACCOUNT_ID` | Variable | R2 adresi (§2.1) |
| ✅ | `BUCKET_NAME` | Variable | Kova adı (§2.1) |
| ✅ | `R2_ACCESS_KEY_ID` | Secret | İmzalı bağlantı (§2.1) |
| ✅ | `R2_SECRET_ACCESS_KEY` | Secret | İmzalı bağlantı (§2.1) |
| ✅ | `MY_R2_BUCKET` | R2 bağlantısı | Dosya kovası |
| ✅ | `ICERIK_DB` | D1 bağlantısı | Profil belgeleri/CV'nin görünürlüğü ve paylaşım bağlantıları (`icerik` veritabanı) |
| ➖ | `E2EE_KASA_SECRET` | Secret | Şifreli kasa (§2.4) — kaybetme |
| ➖ | `MAX_DOSYA_BAYT` | Variable | Tek dosya sınırı |
| ➖ | `R2_SINIF_A_LIMIT` | Variable | A sınıfı sınırı |
| ➖ | `R2_SINIF_B_LIMIT` | Variable | B sınıfı sınırı |

### `r2-not-ek-worker`

Klasör: `cloudflare worker/r2-not-ek-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “r2-not-ek-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `SUPABASE_URL` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `SUPABASE_ANON_KEY` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `NOT_EK_BUCKET` | R2 bağlantısı | Not eki kovası |
| ✅ | `NOTLAR_DB` | D1 bağlantısı | `notlar` veritabanı |
| ➖ | `KOTA_BAYT` | Variable | Üye başına ek kotası |

### `admin-guvenlik-bildirim-worker`

Klasör: `cloudflare worker/admin-guvenlik-bildirim-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “admin-guvenlik-bildirim-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `GIZLI_YOL` | Secret | Adresin gizli parçası (§2.4) |
| ✅ | `WEBHOOK_SHARED_SECRET` | Secret | İmza doğrulama (§2.4) |
| ➖ | `TELEGRAM_BOT_TOKEN` | Secret | Telegram (§2.5) — Telegram ya da SMS'ten biri gerekli |
| ➖ | `TELEGRAM_CHAT_ID` | Variable | Telegram (§2.5) |
| ➖ | `TWILIO_ACCOUNT_SID` | Variable | SMS (§2.5) |
| ➖ | `TWILIO_AUTH_TOKEN` | Secret | SMS (§2.5) |
| ➖ | `TWILIO_FROM_NUMBER` | Variable | SMS gönderen |
| ➖ | `TWILIO_TO_NUMBER` | Variable | SMS alıcı |

### `substack-feed-proxy-worker`

Klasör: `cloudflare worker/substack-feed-proxy-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “substack-feed-proxy-worker” başlığı**

Hiçbir şey girilmez: yalnızca kodu yayımla.

### `akademik-kutuphane-worker`

Klasör: `cloudflare worker/akademik-kutuphane-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “akademik-kutuphane-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `SUPABASE_URL` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `SUPABASE_ANON_KEY` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `AKADEMIK_BUCKET` | R2 bağlantısı | PDF kovası |
| ✅ | `ICERIK_DB` | D1 bağlantısı | Kütüphane kayıtları (`veri-api-worker`'daki `icerik` veritabanının AYNISI) |
| ✅ | `SUPABASE_SERVICE_ROLE_KEY` | Secret | Üye adları, gizli üye listesi ve eski kayıtların ilk kopyalanması |
| ➖ | `ACCOUNT_ID` | Variable | R2 adresi (§2.1) |
| ➖ | `BUCKET_NAME` | Variable | Kova adı (§2.1) |
| ➖ | `R2_ACCESS_KEY_ID` | Secret | İmzalı bağlantı (§2.1) |
| ➖ | `R2_SECRET_ACCESS_KEY` | Secret | İmzalı bağlantı (§2.1) |

### `sistem-yedek-worker`

Klasör: `cloudflare worker/sistem-yedek-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “sistem-yedek-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `SUPABASE_URL` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `SUPABASE_ANON_KEY` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `*/5 * * * *` | Cron | Silmeler, günlük sınırlar, Supabase sayımı |
| ✅ | `HESAP_SILME_ANAHTARI` | Secret | Süresi dolan hesap silmeleri; Supabase Edge Function'a da AYNI değer |
| ✅ | `ICERIK_DB` | D1 bağlantısı | Akademik kayıtlar: dosya temizliği, hesap silme |
| ✅ | `NOTLAR_DB` | D1 bağlantısı | Not ekleri ve Edge çağrı sayıları |
| ➖ | `SUPABASE_YONETIM_TOKEN` | Secret | Edge Function sayısını otomatik okur (“Supabase kullanım sayımı” bölümü) — yalnız okuma yetkili |
| ➖ | `CF_ACCOUNT_ID` | Variable | Kota kartları |
| ➖ | `CF_API_TOKEN` | Secret | Kota kartları (Analytics okuma) |
| ➖ | `CF_WORKERS_TOKEN` | Secret | Worker aç/kapat (Scripts düzenleme) |
| ➖ | `GITHUB_OWNER` | Variable | Yedeğin GitHub bölümü |
| ➖ | `GITHUB_REPO` | Variable | Yedeğin GitHub bölümü |
| ➖ | `GITHUB_PAT` | Secret | Yalnız repo özelse; salt okunur token |
| ➖ | `GITHUB_REF` | Variable | Dal adı (`main`) |
| ➖ | `ARSIV_BUCKET` | R2 bağlantısı | Arşiv dosyaları yedeğe girer |
| ➖ | `NOT_EK_BUCKET` | R2 bağlantısı | Not ekleri yedeğe girer |
| ➖ | `AKADEMIK_BUCKET` | R2 bağlantısı | Akademik PDF'ler yedeğe girer |
| ➖ | `MAX_TARAMA_SAYFA` | Variable | Depolama tarama sınırı |
| ➖ | `MAX_YUKLEME_MB` | Variable | Geri yükleme dosya sınırı |
| ➖ | `GUNLUK_ISTEK_LIMITI` | Variable | Kota sayacı üst sınırı |

### `havastil-worker`

Klasör: `cloudflare worker/havastil-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “havastil-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `SUPABASE_URL` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `SUPABASE_ANON_KEY` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `GROQ_API_KEY` | Secret | Yapay zekâ yorumu |
| ✅ | `HAVA_ANAHTAR_SIFRESI` | Secret | Üye AI anahtarlarını şifreler — değiştirme |
| ➖ | `HAVASTIL_SAYAC_SIRRI` | Secret | Misafir sayacı |
| ➖ | `IP_TUZ` | Secret | IP özetleme tuzu |
| ➖ | `OPEN_METEO_API_KEY` | Secret | Ücretli hava kotası |
| ➖ | `OPENAQ_API_KEY` | Secret | Hava kalitesi |
| ➖ | `GROQ_MODEL` | Variable | Model adı |
| ➖ | `HABER_KAYNAKLARI` | Variable | RSS listesi |

### `transkript-worker`

Klasör: `cloudflare worker/transkript-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “transkript-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `SUPABASE_URL` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `SUPABASE_ANON_KEY` | Variable | Oturum doğrulama (§2.2) |
| ➖ | `GROQ_API_KEY` | Secret | Sistem anahtarıyla transkript |
| ➖ | `GEMINI_API_KEY` | Secret | Konuşmacı ayrımı |
| ➖ | `GROQ_SES_MODELI` | Variable | Model |
| ➖ | `GROQ_CEVIRI_MODELI` | Variable | Model |
| ➖ | `GEMINI_MODELI` | Variable | Model |
| ➖ | `TRANSKRIPT_ORIGINLERI` | Variable | İzinli siteler |

### `medya-indirici-worker`

Klasör: `cloudflare worker/medya-indirici-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “medya-indirici-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `SUPABASE_URL` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `SUPABASE_ANON_KEY` | Variable | Oturum doğrulama (§2.2) |
| ➖ | `YTDLP_API_URL` | Variable | yt-dlp servisi (indirme için gerekli) |
| ➖ | `YTDLP_API_KEY` | Secret | yt-dlp anahtarı |
| ➖ | `COBALT_API_URL` | Variable | Cobalt servisi |
| ➖ | `COBALT_API_KEY` | Secret | Cobalt anahtarı |
| ➖ | `API_KEY` | Secret | Genel yedek servis anahtarı |
| ➖ | `MEDYA_ORIGINLERI` | Variable | İzinli siteler |
| ➖ | `META_MAX_MB` | Variable | Üstveri dosya sınırı |
| ➖ | `SES_MAX_MB` | Variable | Ses dosya sınırı |

### `belge-donusturucu-worker`

Klasör: `cloudflare worker/belge-donusturucu-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “belge-donusturucu-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `SUPABASE_URL` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `SUPABASE_ANON_KEY` | Variable | Oturum doğrulama (§2.2) |
| ✅ | `BELGE_API_URL` | Variable | LibreOffice servisi |
| ✅ | `BELGE_API_KEY` | Secret | Servis anahtarı |
| ➖ | `BELGE_ORIGINLERI` | Variable | İzinli siteler |
| ➖ | `META_MAX_MB` | Variable | Üstveri dosya sınırı |
| ➖ | `SES_MAX_MB` | Variable | Ses dosya sınırı |

### `turnstile-dogrulama-worker`

Klasör: `cloudflare worker/turnstile-dogrulama-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “turnstile-dogrulama-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ✅ | `TURNSTILE_SECRET` | Secret | Bot doğrulama |
| ✅ | `SUPABASE_MANAGEMENT_TOKEN` | Secret | Captcha ayarını eşitler |
| ✅ | `SUPABASE_PROJECT_REF` | Secret | Proje kimliği |
| ✅ | `SUPABASE_URL` | Secret | Yönetim uçları |
| ✅ | `SUPABASE_ANON_KEY` | Secret | Yönetim uçları |
| ➖ | `*/5 * * * *` | Cron | Kendi kendine sınama |

### `gundem-360-worker`

Klasör: `cloudflare worker/gundem-360-worker` · Ayrıntılı kurulum: aşağıda **4. bölümdeki “gundem-360-worker” başlığı**

| | Ad | Tür | Ne için? |
|---|---|---|---|
| ➖ | `SUPABASE_URL` | Variable | Boşsa koddaki varsayılan |
| ➖ | `SUPABASE_ANON_KEY` | Variable | Boşsa koddaki varsayılan |
| ➖ | `ALT_ISTEK_LIMITI` | Variable | İstek başına kaynak sınırı |

---

## 2. Değer sözlüğü: hangi değer nereden bulunur?

Her satır: **değerin adı → ne olduğu → tam olarak nereden alınacağı → Variable mı Secret mı.**

### 2.1 Cloudflare'den gelenler

| Değer | Nedir? | Nereden bulunur? | Tip |
|---|---|---|---|
| `ACCOUNT_ID` | Cloudflare hesabının 32 haneli kimliği | [dash.cloudflare.com](https://dash.cloudflare.com) → sol menüden **Storage & databases → R2 object storage → Overview**; sağdaki **Account details** kutusunda "Account ID". (Alternatif: **Workers & Pages → Overview** sayfasının sağ tarafı.) Yanındaki kopyala simgesine bas. | Variable |
| `BUCKET_NAME` | R2 kovasının adı | **R2 object storage → Overview → Buckets** listesindeki kova adı. Tam olarak (küçük harf, tire) kopyala. | Variable |
| `R2_ACCESS_KEY_ID` + `R2_SECRET_ACCESS_KEY` | R2'ye imzalı (presigned) bağlantı üretmek için API anahtar çifti | **R2 object storage → Overview → Manage API tokens** (sağ üst "API" bölümü) → **Create API token** → izin: **Object Read & Write** → "Specify bucket(s)" ile **sadece kendi kovanı** seç → **Create API Token**. Çıkan ekranda **Access Key ID** ve **Secret Access Key** görünür. ⚠️ Secret Access Key **sadece bu ekranda, bir kez** gösterilir — hemen kopyala. (Aynı ekrandaki "Token value" ve "jurisdiction URL" bu projede kullanılmaz.) | İkisi de **Secret** |
| Turnstile **Site Key** + **Secret Key** | Giriş/kayıt/şifre sıfırlama bot koruması (Cloudflare Turnstile) | Cloudflare Dashboard → **Turnstile → Add widget** → oluşan widget'ta. **Bu bir Worker değişkeni DEĞİLDİR:** Site Key → `_config.yml` `turnstile_sitekey`; Secret Key → Supabase Dashboard → Authentication → Attack Protection → *Captcha secret*. Ayrıntı: [Supabase Sistemi → Bot Koruması](./02-supabase-sistemi.md) | Site Key: `_config.yml` · Secret: Supabase |
| `MY_R2_BUCKET` / `NOT_EK_BUCKET` | Bunlar **değişken değil, binding adıdır** | Bölüm 3.2'de anlatıldığı gibi Worker → Settings → Bindings'ten eklenir. | Binding |

### 2.2 Supabase'ten gelenler (yeni anahtar sistemi)

Hepsi: [supabase.com/dashboard](https://supabase.com/dashboard) → projeni seç →
**Project Settings (⚙️) → API Keys → "Publishable and secret API keys"** sekmesi.
"Create new API keys" düğmesi görüyorsan projede henüz yalnız eski anahtarlar vardır: düğmeye bas.

**Değişken adları AYNI kaldı, yalnızca içine yazılan değer değişti:**

| Değişken adı (değişmedi) | İçine ne yazılacak? | Eski adı | Tip |
|---|---|---|---|
| `SUPABASE_URL` | `https://<proje-ref>.supabase.co` (Data API → URL; sonda `/` olmadan) | aynı | Variable |
| `SUPABASE_ANON_KEY` | **Publishable key** `sb_publishable_…` — herkese açık | `anon` `public` | Variable (Secret da olur) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Secret key** `sb_secret_…` — RLS'i atlar, çok güçlü | `service_role` | **Secret** (⚠️ asla Variable değil) |

**Nereye ne girilir?**

| Yer | `SUPABASE_URL` | Publishable (`SUPABASE_ANON_KEY`) | Secret (`SUPABASE_SERVICE_ROLE_KEY`) |
|---|---|---|---|
| `_config.yml` | `supabase_url` | `supabase_anon_key` | ❌ asla |
| Cloudflare Worker'lar (aşağıda her birinin tablosu) | ✅ | ✅ Publishable isteyen her Worker | Yalnız tablosunda ✅ olan Worker'lar |
| Cloudflare Pages (kilit katmanı) | ✅ | ✅ | ❌ |
| GitHub › Settings › Secrets › Actions | ✅ | ❌ gerekmez | ✅ (haftalık uyanık tutma ve senkron) |
| Supabase Edge Functions | Otomatik | Otomatik (`SUPABASE_PUBLISHABLE_KEYS`) | Otomatik (`SUPABASE_SECRET_KEYS`) — elle ekleme |

> 🔧 Edge Function'larda **"Verify JWT"** anahtarı **kapalı** olmalı (her fonksiyon kimliği kendi kodunda doğrular); açık kalırsa yeni anahtarlarla 401 alırsın.

> 🛑 Secret key sızarsa saldırgan veritabanındaki **her şeyi** okuyup silebilir.
> Yalnız Worker/Actions secret alanlarına gir. Sızdıysa API Keys sayfasından o anahtarı silip yenisini oluştur,
> sonra Worker ve GitHub'daki değeri güncelle.

Geçiş sırası ve eski anahtarları kapatma: [Site Rehberi › Supabase anahtar geçişi](./01-site-rehberi.md#anahtar-gecisi).

### 2.3 GitHub'dan gelenler

| Değer | Nedir? | Nereden/Nasıl alınır? | Tip |
|---|---|---|---|
| `GITHUB_OWNER` | GitHub kullanıcı adın | GitHub profil adresindeki ad (`github.com/<BURASI>`) | Variable |
| `GITHUB_REPO` | Site reposunun adı | Repo adresindeki ad, ör. `kullaniciadin.github.io` | Variable |
| `GITHUB_PAT` *(içerik yönetimi)* | Siteye yazı/proje commit'leyebilen anahtar | GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. **Resource owner:** kendin · **Repository access:** *Only select repositories* → sadece site reposu · **Repository permissions → Contents: Read and write** · Oluştur, token'ı hemen kopyala (bir kez gösterilir). | **Secret** |

### 2.4 Kendin üreteceğin değerler (rastgele sırlar)

Bunları bir yerden "bulmazsın", **kendin üretirsin**. Üretmenin en kolay yolu
bir terminal (Mac/Linux: Terminal, Windows: PowerShell veya WSL):

| Değer | Ne işe yarar? | Nasıl üretilir? | Dikkat |
|---|---|---|---|
| `SUPABASE_YONETIM_TOKEN` | Supabase kullanım sayılarını okuyan erişim anahtarı | Supabase › **Account › Access Tokens** › kapsamı daraltılmış token (yalnız bu proje, yalnız log/analytics okuma). `sistem-yedek-worker` | **Secret** |
| `HESAP_SILME_ANAHTARI` | Zamanlanmış hesap silme için ortak sır | `openssl rand -hex 32`; hem `sistem-yedek-worker` hem Supabase › Edge Functions › Secrets | **Secret** |
| `WEBHOOK_SHARED_SECRET` | Supabase'in Worker'a gönderdiği isteği doğrular | `openssl rand -hex 32` → 64 karakterlik bir yazı çıkar | **Aynı değer** Supabase'e de yazılacak (“admin-guvenlik-bildirim-worker” bölümü, adım 4). Secret. |
| `GIZLI_YOL` | Worker adresinin sonuna eklenen tahmin edilemez parça | `openssl rand -hex 12` → ör. `a1b2c3...` (sadece harf/rakam/tire; `/` koyma) | Secret. Adresin sonuna `/` ile eklenir. |
| `GK_COOKIE_SECRET` | Kasa / Erişim Kalkanı uç katmanının yetkili-geçiş cookie'sini **imzalar** (Cloudflare **Pages** projesinde durur, Worker'da değil) | `openssl rand -base64 48` (en az 32 karakter) | Değiştirirsen tüm cookie'ler anında iptal olur (acil durdurma); veri kaybı yok. Secret. Bkz. Bölüm 5.2-B |
| `E2EE_KASA_SECRET` | Dosya şifreleme anahtarlarının **ana tohumu** | `openssl rand -base64 32` → 44 karakterlik base64 yazı | 🛑 **Kaybedersen/değiştirirsen, daha önce şifrelenmiş dosyalar açılamaz hale gelir.** Bir parola yöneticisine yedekle. Secret. |

Terminalin yoksa: bir parola yöneticisinin "güçlü parola üret" özelliğini
(uzunluk 40+, harf+rakam) kullanabilirsin. `E2EE_KASA_SECRET` için **base64**
beklendiğinden onu mutlaka `openssl rand -base64 32` ile üret.

> 💡 **Terminal/CLI kullanmak zorunda değilsin.** `openssl …` komutları yalnızca rastgele değer üretmek içindir; bunun yerine parola yöneticisinde (Bitwarden, 1Password, tarayıcının “güçlü parola öner” özelliği) **40+ karakterli rastgele bir parola** üretip kullanabilirsin. Secret'ları girmek için de Cloudflare/Supabase **Dashboard** arayüzü yeterlidir; aşağıdaki Wrangler bölümü tamamen isteğe bağlıdır.

### 2.5 Telegram ve Twilio (bildirimler)

| Değer | Nereden alınır? | Tip |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Telegram'da **@BotFather**'a yaz → `/newbot` → bir ad ve `...bot` ile biten kullanıcı adı ver → sana `123456789:AA...` biçiminde token verir. | **Secret** |
| `TELEGRAM_CHAT_ID` | Mesajın gideceği sohbetin numarası. **Önce kendi botuna Telegram'dan bir kez `/start` yaz.** Sonra tarayıcıda `https://api.telegram.org/bot<TOKEN>/getUpdates` adresini aç (token'ı kendi tokenınla değiştir) → çıktıda `"chat":{"id":123456789,...}` içindeki sayı. (Alternatif: @userinfobot'a yazınca id'ni söyler.) | Variable |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `TWILIO_TO_NUMBER` | **İsteğe bağlı (SMS).** [console.twilio.com](https://console.twilio.com) ana sayfasındaki *Account SID* ve *Auth Token*; *From* = Twilio'dan aldığın numara, *To* = SMS'in gideceği kendi numaran (`+90...` biçiminde). Kullanmayacaksan dört satırı da **hiç ekleme**. | `TWILIO_AUTH_TOKEN` **Secret**; diğerleri Variable olabilir |

> ✅ Telegram **ya da** SMS'ten en az biri yapılandırılmalı. İkisi de boşsa
> Worker isteği kabul eder ama kimseye bildirim göndermez.

### 2.6 İsteğe bağlı ayar değişkenleri (hiç eklemezsen varsayılan çalışır)

| Değişken | Hangi Worker | Varsayılan | Anlamı |
|---|---|---|---|
| `MAX_DOSYA_BAYT` | `r2-arsiv-worker` | `209715200` (200 MB) | Tek dosya üst sınırı (bayt) |
| `R2_SINIF_A_LIMIT` | `r2-arsiv-worker` | `800000` (~0,8 MB) | A sınıfı (küçük) dosya limiti (bayt) |
| `R2_SINIF_B_LIMIT` | `r2-arsiv-worker` | `8000000` (~8 MB) | B sınıfı dosya limiti (bayt) |
| `KOTA_BAYT` | `r2-not-ek-worker` | `524288000` (500 MB) | Kullanıcı başına toplam not eki kotası (bayt) |
| `GK_COOKIE_DAKIKA` | Pages projesi (Kasa uç katmanı) | `15` | Yetkili-geçiş cookie ömrü, dakika (1–120) |
| `GK_AYAR_TTL_SN` | Pages projesi (Kasa uç katmanı) | `30` | `site_ayarlari` önbellek süresi, saniye (5–300) |
| `GK_HATA_KILIT` | Pages projesi (Kasa uç katmanı) | boş (açık kal) | `1` ise: ayarlar okunamazsa **ve** bilinen son ayar yoksa siteyi kilitle |
| `GITHUB_REF` | `sistem-yedek-worker` | `main` | Yedeklenecek dal adı |
| `MAX_TARAMA_SAYFA` | `sistem-yedek-worker` | `40` | Depolama taramasında TÜM kovalar için toplam en çok kaç sayfa (1000 nesne/sayfa) listelensin (Free planda 50 alt-istek sınırı var, 40'ın üstüne çıkma) |
| `MAX_YUKLEME_MB` | `sistem-yedek-worker` | `95` | Geri yüklemede tek dosya üst sınırı, MB (Workers istek gövdesi sınırı 100 MB) |
| `GUNLUK_ISTEK_LIMITI` | `sistem-yedek-worker` | `100000` | Canlı kota sayacındaki günlük üst sınır |
| `CACHE_SURUM` | `izleme-okuma-api` | `1` | Önbelleği anında sıfırlamak için numarayı değiştir (bkz. “izleme-okuma-api” bölümü) |

Hepsi **Variable (Text)**, değer sadece rakam (nokta/virgül/birim yok). `GK_*` değişkenleri Worker'a değil **Cloudflare Pages projesine** girilir (Bölüm 5.2-B).

---

## 3. Cloudflare panelinde değişken / secret / binding nasıl eklenir?

### 3.1 Variable ya da Secret ekleme

1. [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages**.
2. Listeden Worker'ına tıkla.
3. Üst sekmelerden **Settings**'e geç.
4. **Variables and secrets** bölümünde sağ üstteki **+ Add** (ya da **Add variable**) düğmesine bas.
5. **Type** seç:
   - Gizli değer → **Secret**
   - Gizli olmayan → **Text** (panelde "Variable" olarak listelenir)
6. **Variable name** kutusuna adı **birebir** yaz (büyük harf, alt çizgi; boşluk yok).
7. **Value** kutusuna değeri yapıştır. ⚠️ Başında/sonunda boşluk veya satır sonu kalmasın.
8. **Deploy** / **Save and deploy** düğmesine bas.

> Secret kaydedildikten sonra değeri bir daha göremezsin. Yanlış girdiysen
> kalem simgesiyle yeni değeri yazarak **üzerine yazarsın**.

### 3.2 R2 binding ekleme (sadece R2 kullanan Worker'larda)

1. Worker → **Settings → Bindings** → **+ Add**.
2. Tür olarak **R2 bucket** seç.
3. **Variable name:** bölümüne binding adını yaz (Worker'a göre `MY_R2_BUCKET`, `NOT_EK_BUCKET`, `AKADEMIK_BUCKET` **veya** `ARSIV_BUCKET` — Bölüm 1 tablosunda hangisi olduğu yazıyor; harfi harfine).
4. **R2 bucket:** listesinden kovanı seç.
5. **Deploy**.

---

## 4. Worker bazlı ayrıntılı kurulum

> 📍 **Genel kural:** Her Worker'ın adı ve adresi `assets/js/core/worker-envanteri.js` dosyasında (`WORKERLAR`) tutulur. Aşağıdaki her Worker bölümünün başında bu kayıt ve (varsa) adresin ayrıca sabit yazıldığı dosyalar belirtilir.

**Her Worker için ortak başlangıç (bir kez):**

1. **Workers & Pages → Create application → Create Worker** (ya da "Start with Hello World").
2. Bölüm 1'deki **önerilen adı** ver → **Deploy**.
3. **Edit code** → varsayılan kodu tamamen sil → ilgili `worker.js` dosyasının **tamamını** yapıştır → **Deploy**.
4. Aşağıdaki Worker bölümündeki tabloyu **Settings → Variables and secrets**'a gir.
5. Gerekiyorsa **Bindings**'i ekle.
6. Worker'ın adresini (`https://<ad>.<hesap>.workers.dev`) kopyala; istemcideki `.js`/`.md` dosyasında belirtilen sabite yapıştır, commit'le.

**Fork edenler için ortak not:** Worker kodlarının başında senin hesabına göre
değiştirmen gereken birkaç sabit var (kendi GitHub kullanıcı adın, site
adreslerin). Her bölümün sonundaki **"Kod içinde değiştirilecekler"**
kutusuna bak. Site adreslerini (`IZINLI_ORIGINLER` / `ALLOWED_ORIGINS`
listeleri) değiştirmeyi unutursan, tarayıcı Worker'a erişirken **CORS /
"İzin verilmeyen kaynak"** hatası alırsın.

---

### `izleme-okuma-api` — İzlediklerim / Okuduklarım (OKUMA)

> 📍 Adres/ad: `assets/js/core/worker-envanteri.js` › `WORKERLAR` › `ad: "izleme-okuma-api"`.

**Ne yapar?** D1'den listeleri okur; herkese açık, yazamaz. GitHub token'ı artık gerekmez.

- **Binding:** D1 → `IZLEME_DB` (`izleme-okuma-db`)
- **Variable (isteğe bağlı):** `CACHE_SURUM` — değerini değiştirmek önbelleği hemen sıfırlar.
- **Adres nereye yazılır?** `_config.yml` → `cloudflare_worker_url:`
- **Test:** adresin sonuna `?project=izleme` ekle; JSON gelmeli.

Kurulum ve veri aktarımı: [05 — D1'e geçiş](./05-d1-gecisi.md).

---

### `izleme-okuma-yonetim-worker` — İzleme/Okuma YAZMA

> 📍 Adres/ad: `assets/js/core/worker-envanteri.js` › `WORKERLAR` › `ad: "izleme-okuma-yonetim-worker"`.

**Ne yapar?** Panelden ekleme, güncelleme, silme, dışa/içe aktarma. Yalnızca `owner` (ya da Yetki Ayarları'ndan açılmış yönetici).

| Tip | Ad | Değer |
|---|---|---|
| **D1 binding** | `IZLEME_DB` | `izleme-okuma-db` |
| Secret | `SUPABASE_URL` | `https://<proje-ref>.supabase.co` |
| **Secret** | `SUPABASE_SERVICE_ROLE_KEY` | **Secret key** (`sb_secret_…`) — yalnızca yetki doğrulaması için |

- Sorun giderme: panelde “🩺 Veritabanı Teşhisi Çalıştır”.

---

### `veri-api-worker` — Notlarım, HavaStil verisi ve anahtar kasası (D1)

> 📍 Adres/ad: `assets/js/core/worker-envanteri.js` › `WORKERLAR` › `ad: "veri-api-worker"`.

| Tip | Ad | Değer |
|---|---|---|
| **D1 binding** | `ICERIK_DB` | `icerik` |
| **D1 binding** | `NOTLAR_DB` | `notlar` |
| Secret | `SUPABASE_URL` | `https://<proje-ref>.supabase.co` |
| **Secret** | `SUPABASE_SERVICE_ROLE_KEY` | **Secret key** (`sb_secret_…`) — oturum/rol doğrulaması ve bir kerelik taşıma |
| Cron | `17 3 * * *` | silinmiş hesapların D1 satırlarını temizler |
| Text (isteğe bağlı) | `D1_KIMLIK` | `icerik` veritabanının Database ID'si (veritabanı başına günlük kullanım) |
| Text (isteğe bağlı) | `D1_KIMLIK_NOTLAR` | `notlar` veritabanının Database ID'si |

Ayrıntı: [05 — D1'e geçiş](./05-d1-gecisi.md).

---

### `github-icerik-yonetim` — GitHub İçerik Yönetimi (mini CMS)

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "github-icerik-yonetim"` satırı (adres `https://github-icerik-yonetim.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et.

**Ne yapar?** Panelden blog yazısı/proje ekleyip repoya commit'ler. GitHub anahtarı tarayıcıya hiç girmez; sadece bu Worker'da durur.

| Tip | Ad | Değer | Nereden? |
|---|---|---|---|
| Variable | `GITHUB_OWNER` | GitHub kullanıcı adın | Bölüm 2.3 |
| Variable | `GITHUB_REPO` | Site reposunun adı | Bölüm 2.3 |
| **Secret** | `GITHUB_PAT` | Fine-grained token (Contents: Read and write, sadece site reposu) | Bölüm 2.3 |
| Variable *(ya da Secret)* | `SUPABASE_URL` | `https://<proje-ref>.supabase.co` | Bölüm 2.2 |
| **Secret** | `SUPABASE_SERVICE_ROLE_KEY` | **Secret key** (`sb_secret_…`) | Bölüm 2.2 |

- **Binding:** yok.
- **Adres nereye yazılır?** `assets/js/github-yonetim/github-yonetim.js` → `GITHUB_PROXY_WORKER_URL`
- **Kod içinde değiştirilecekler:** izinli origin listesi (`github.io` ve `pages.dev` adresleri).
- **Test:** `/panel/github-yonetim.html`'e `owner/admin/editor/manager` hesabıyla gir; "Bağlantı doğrulandı" mesajını görmelisin.

---

### `r2-imza-worker` — Özel dosya paylaşımı (imzalı indirme linki)

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "r2-imza-worker"` satırı (adres `https://r2-imza-worker.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et.

**Ne yapar?** Özel içeriklerdeki dosyalar için süreli, imzalı indirme bağlantısı üretir; kullanıcının o dosyaya erişim izni olup olmadığını da kontrol eder.

| Tip | Ad | Değer | Nereden? |
|---|---|---|---|
| Variable | `ACCOUNT_ID` | Cloudflare hesap ID | Bölüm 2.1 |
| Variable | `BUCKET_NAME` | Özel dosyaların kovasının adı | Bölüm 2.1 |
| **Secret** | `R2_ACCESS_KEY_ID` | R2 API token'ının Access Key ID'si | Bölüm 2.1 |
| **Secret** | `R2_SECRET_ACCESS_KEY` | R2 API token'ının Secret Access Key'i | Bölüm 2.1 |
| Variable | `SUPABASE_URL` | `https://<proje-ref>.supabase.co` | Bölüm 2.2 |
| **Secret** | `SUPABASE_SERVICE_ROLE_KEY` | **Secret key** (`sb_secret_…`) | Bölüm 2.2 |

- **Binding:** `MY_R2_BUCKET` → özel dosyalar kovası.
- **Adres nereye yazılır?** `assets/js/dosya-paylasim.js` → `WORKER_URL`
- **Kod içinde değiştirilecekler:** izinli origin listesi.

---

### `r2-arsiv-worker` — Dosya Arşivi / Kasa (uçtan uca şifreli)

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "r2-arsiv-worker"` satırı (adres `https://r2-arsiv-worker.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et. Ayrıca şu dosya(lar)da adres sabit yazılıdır, birlikte güncelle: `assets/js/r2-arsiv/e2ee.js (ARSIV_WORKER_URL)`; `assets/js/paylasim-yonlendir.js (WORKER)`.

**Ne yapar?** R2 dosya yöneticisinin "kontrol düzlemi": yükleme/indirme izni, kota, silme. Dosya baytları bu Worker'dan geçmez; tarayıcı doğrudan R2'ye imzalı adresle yükler.

> 🆕 **[0194] Profil belgeleri + CV de bu Worker'dadır (yeni kova/secret yok; D1 bağlantısı `ICERIK_DB` gerekir, bkz. rehber/05 §7).** Yeni uçlar: `GET /p/<kayıt>/<ad>` (herkese açık profil dosyası), `GET /cv` (herkese açık CV), `POST /profil/yukle-baslat`, `/profil/tasi`, `/profil/sil`, `/profil/indir` (yönetici). Aynı `MY_R2_BUCKET` / `BUCKET_NAME` kullanılır; anahtar önekleri `public/profil/…`, `private/profil/…`, `public/cv/…`, `private/cv/…`. Supabase tarafı: migration `0194_profil_cv_supabase_r2.sql`. Kodu güncelledikten sonra Worker'ı **yeniden deploy et**.

| Tip | Ad | Değer | Nereden? |
|---|---|---|---|
| Variable | `ACCOUNT_ID` | Cloudflare hesap ID | Bölüm 2.1 |
| Variable | `BUCKET_NAME` | Arşiv kovasının adı (r2-imza-worker ile **aynı kova** olabilir) | Bölüm 2.1 |
| **Secret** | `R2_ACCESS_KEY_ID` | R2 Access Key ID | Bölüm 2.1 |
| **Secret** | `R2_SECRET_ACCESS_KEY` | R2 Secret Access Key | Bölüm 2.1 |
| Variable | `SUPABASE_URL` | `https://<proje-ref>.supabase.co` | Bölüm 2.2 |
| **Secret** | `SUPABASE_SERVICE_ROLE_KEY` | **Secret key** (`sb_secret_…`) | Bölüm 2.2 |
| **Secret** | `E2EE_KASA_SECRET` | `openssl rand -base64 32` çıktısı | Bölüm 2.4 — 🛑 **yedekle, değiştirme** |
| Variable *(isteğe bağlı)* | `MAX_DOSYA_BAYT`, `R2_SINIF_A_LIMIT`, `R2_SINIF_B_LIMIT` | Sadece rakam | Bölüm 2.6 |

- **Binding:** `MY_R2_BUCKET` → arşiv kovası.
- **Adres nereye yazılır?** `assets/js/r2-arsiv/e2ee.js` → `ARSIV_WORKER_URL`
- **R2 kovasında CORS (zorunlu):** Tarayıcı dosyayı Worker'dan geçirmeden **doğrudan R2'ye** yükler/indirir; bu yüzden kovada CORS kuralı olmazsa yükleme "R2'ye ulaşılamadı (ağ ya da bucket CORS ayarı)" hatasıyla düşer.

  **Nereye girilir?** Cloudflare → **R2 object storage** → kovanı seç (ör. `abdullah-eymen-asru-site-ozel-dosyalar`) → **Settings** → **CORS Policy** → **Add CORS policy** → **JSON** sekmesine aşağıdakini yapıştır → **Save**:

  ```json
  [
    {
      "AllowedOrigins": [
        "https://abdullah-eymen-asru.github.io",
        "https://abdullah-eymen-asru.pages.dev"
      ],
      "AllowedMethods": [
        "GET",
        "PUT"
      ],
      "AllowedHeaders": [
        "Content-Type"
      ],
      "ExposeHeaders": [
        "Content-Length",
        "Content-Type",
        "ETag"
      ],
      "MaxAgeSeconds": 3600
    }
  ]
  ```

  **Neden bu ayarlar?**
  - `PUT` → yükleme, `GET` → indirme/önizleme. `HEAD` gerekmez: yükleme sonrası boyut doğrulamasını Worker, R2 binding'i üzerinden kendisi yapar (tarayıcı yapmaz).
  - `AllowedHeaders: Content-Type` → tarayıcının imzalı `PUT` isteğinde gönderdiği tek header bu. `*` yazmaya gerek yok; daha dar olan daha güvenlidir.
  - `ExposeHeaders` → Profil › Belgeler'deki **toplu ZIP / birleşik PDF / profil yedeği (ZIP)** indirmeleri dosyaları tarayıcıdan `GET` ile okur; `Content-Length` ilerleme çubuğu içindir. Zaten kural varsa yalnızca bu bloğu ekleyip kaydet; mevcut `AllowedMethods` (`GET`,`PUT`) ve `AllowedOrigins` aynen kalır. `HEAD`/`DELETE` yine gerekmez (silme Worker üzerinden).
  - `MaxAgeSeconds: 3600` → tarayıcı CORS ön kontrolünü 1 saat önbelleğe alır, her yüklemede tekrar sormaz.
  - `AllowedOrigins` → sadece kendi site adreslerin; sonunda `/` olmadan, `https://` ile. **Fork edenler:** bu iki adresi kendi `github.io` ve `pages.dev` adresinle değiştir.
  - Bu kural **kova bazlıdır**: `r2-imza-worker` ile `r2-arsiv-worker` aynı kovayı kullanıyorsa tek kural ikisine de yeter. Not ekleri için ayrı bir kova (`NOT_EK_BUCKET`) kullanıyorsan ona CORS **gerekmez**; o kovaya tarayıcı doğrudan değil, Worker üzerinden erişir.
  - Kuralı kaydettikten sonra yürürlüğe girmesi birkaç saniye sürebilir; hata devam ediyorsa tarayıcı önbelleğini temizleyip sayfayı sert yenile (Cmd/Ctrl+Shift+R).
- **Kod içinde değiştirilecekler:** `IZINLI_ORIGINLER` listesi.

---

### `r2-not-ek-worker` — Not Defteri ekleri ("Fikir & Araştırma Tezgâhı")

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "r2-not-ek-worker"` satırı (adres `https://r2-not-ek-worker.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et. Ayrıca şu dosya(lar)da adres sabit yazılıdır, birlikte güncelle: `assets/js/notlar/notlar.js (EK_WORKER_URL)`.

**Ne yapar?** Notlara eklenen görsel/PDF'lerin **şifreli** halini saklar. Her kullanıcı sadece kendi klasörüne erişir.

| Tip | Ad | Değer | Nereden? |
|---|---|---|---|
| Variable | `SUPABASE_URL` | `https://<proje-ref>.supabase.co` | Bölüm 2.2 |
| Variable | `SUPABASE_ANON_KEY` | **Publishable key** (`sb_publishable_…`) | Bölüm 2.2 |
| Variable *(isteğe bağlı)* | `KOTA_BAYT` | Sadece rakam (varsayılan 500 MB) | Bölüm 2.6 |

- **D1 binding (zorunlu):** `NOTLAR_DB` → `notlar` veritabanı (`veri-api-worker`'daki ile **aynı**). Ek kayıtları ve kota buradan okunur; yoksa Worker "yapılandırma eksik" hatası verir.
- **Binding:** `NOT_EK_BUCKET` → **ayrı, yeni bir kova** öneriyoruz (not ekleri diğer dosyalardan ayrı dursun). Adı serbest (ör. `notlar-ekler`).
- **Adres nereye yazılır?** `assets/js/notlar/notlar.js` → `EK_WORKER_URL`
- **Dikkat:** Bu Worker'da **Secret key YOK ve olmamalı** — kasıtlı tasarım: Worker kullanıcının kendi oturumuyla çalışır; ele geçirilse bile tüm veritabanı açılmaz. Buraya `SUPABASE_SERVICE_ROLE_KEY` ekleme.
- **Kod içinde değiştirilecekler:** `IZINLI_ORIGINLER` listesi.

---

### `admin-guvenlik-bildirim-worker` — Admin denetim bildirimleri (Telegram/SMS)

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "admin-guvenlik-bildirim-worker"` satırı (adres `https://admin-guvenlik-bildirim-worker.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et.

**Ne yapar?** Bir admin askıya alındığında/oylama olduğunda Supabase bu Worker'a istek atar; Worker de sana Telegram (ve istersen SMS) gönderir.

| Tip | Ad | Değer | Nereden? |
|---|---|---|---|
| **Secret** | `GIZLI_YOL` | Rastgele kısa yazı | Bölüm 2.4 |
| **Secret** | `WEBHOOK_SHARED_SECRET` | `openssl rand -hex 32` çıktısı | Bölüm 2.4 |
| **Secret** | `TELEGRAM_BOT_TOKEN` | BotFather'ın verdiği token | Bölüm 2.5 |
| Variable | `TELEGRAM_CHAT_ID` | Sohbet numaran | Bölüm 2.5 |
| *(isteğe bağlı)* | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `TWILIO_TO_NUMBER` | Twilio bilgilerin | Bölüm 2.5 |

- **Binding:** yok.
- **Supabase tarafı (4. adım — atlanırsa bildirim gelmez):** Supabase → **SQL Editor** → aşağıdakini kendi değerlerinle doldurup çalıştır. (Migration `0034` uygulanmış olmalı.)

  ```sql
  update public.guvenlik_bildirim_ayarlari
  set webhook_url    = 'https://<worker-adı>.<hesap>.workers.dev/<GIZLI_YOL değeri>',
      webhook_secret = '<WEBHOOK_SHARED_SECRET ile AYNI değer>',
      aktif          = true
  where id = 1;
  ```

  `webhook_url`'nin sonunda **`/` + GIZLI_YOL** olmalı. `webhook_secret` Worker'daki
  `WEBHOOK_SHARED_SECRET` ile **harfi harfine aynı** olmalı; biri farklıysa Worker 401 döner.
- **Test:** Bir denetim vakası tetikle; Telegram'a mesaj gelmiyorsa Worker → **Observability / Logs** sekmesine bak.

---

### `substack-feed-proxy-worker` — Substack yazıları

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "substack-feed-proxy-worker"` satırı (adres `https://substack-feed-proxy-worker.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et.

**Ne yapar?** Substack RSS'ini CORS izniyle sayfaya iletir. Herkese açık bilgi olduğundan **hiçbir değişken/secret/binding gerekmez.**

- **Kod içinde değiştirilecekler:** `FEED_URL` (kendi Substack feed adresin: `https://<adın>.substack.com/feed`) ve `ALLOWED_ORIGINS`.
- **Adres nereye yazılır?** `icerik/blog.md` → `SUBSTACK_FEED_PROXY_WORKER_URL`
- Substack kullanmıyorsan bu Worker'ı hiç kurma (bkz. Fork Kurulumu → Bölüm 4).

---

### `akademik-kutuphane-worker` — Akademik Kütüphane (PDF okuma / açıklamalı PDF'i R2'ye geri yazma)

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "akademik-kutuphane-worker"` satırı (adres `https://akademik-kutuphane-worker.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et. Ayrıca şu dosya(lar)da adres sabit yazılıdır, birlikte güncelle: `assets/js/akademik/ortak.js (AKADEMIK_WORKER_URL)`.

**Ne yapar?** Akademik Kütüphane'deki PDF'lerin R2'deki güvenli kapısıdır (Supabase **migration 0072** ile birlikte kurulur):

- `GET /pdf/<kaynak_id>` — PDF'i okur (**Range** destekli: büyük PDF'ler parça parça açılır).
- `PUT /pdf/<kaynak_id>` — ilk yükleme **ve** vurgu/not eklenmiş PDF'in R2'deki dosyanın **üzerine yazılması**. Üzerine yazmadan önce bir önceki sürüm otomatik yedeklenir (okuyucudaki ↶ düğmesi geri yükler).
- `DELETE /pdf/<kaynak_id>`, `POST /pdf/<kaynak_id>/onceki-surum`, `POST …/yukleme-imzasi`, `POST …/yukleme-tamam` (çok büyük dosya yolu).
- `GET /meta?url=…` — makale bağlantısından künye önerisi (sunucuda `citation_*` meta etiketlerini okur; tarayıcı başka sitelerin HTML'ini CORS yüzünden okuyamaz).

**Dosya yolu:** `akademik-kutuphane/users/<user_id>/<dosya_adi>.pdf` (ön ek sabittir, kova adı serbest). **Boyut ya da kullanıcı kotası sınırı uygulanmaz** (bilinçli istek).

| Tip | Ad | Değer | Nereden? |
|---|---|---|---|
| Variable | `SUPABASE_URL` | `https://<proje-ref>.supabase.co` | Bölüm 2.2 |
| Variable | `SUPABASE_ANON_KEY` | **Publishable key** (`sb_publishable_…`) | Bölüm 2.2 |
| Variable *(isteğe bağlı — çok büyük dosyalar)* | `ACCOUNT_ID` | Cloudflare hesap ID | Bölüm 2.1 |
| Variable *(isteğe bağlı — çok büyük dosyalar)* | `BUCKET_NAME` | `AKADEMIK_BUCKET`'ın bağlı olduğu kovanın **gerçek adı** | Bölüm 2.1 |
| **Secret** *(isteğe bağlı — çok büyük dosyalar)* | `R2_ACCESS_KEY_ID` | R2 Access Key ID | Bölüm 2.1 |
| **Secret** *(isteğe bağlı — çok büyük dosyalar)* | `R2_SECRET_ACCESS_KEY` | R2 Secret Access Key | Bölüm 2.1 |

**Kurulum adımları (sırayla):**

1. **Supabase:** `supabase/migrations/0072_akademik_kutuphane.sql` dosyasını SQL Editor'de **tek seferde** çalıştır. (Önceki 0001–0071 uygulanmış olmalı.)
2. **R2 kovası:** Cloudflare → **R2 object storage** → **Create bucket** → ad: `akademik-kutuphane` (öneri; **ayrı bir kova** kullan ki arşiv/not dosyalarıyla karışmasın). Kovaya kota ya da boyut sınırı **koyma**.
3. **Worker:** Bölüm 4'teki ortak başlangıçla `akademik-kutuphane-worker` oluştur, `cloudflare worker/akademik-kutuphane-worker/worker.js` içeriğini yapıştır, **Deploy**.
4. **Variables:** yukarıdaki tablodan `SUPABASE_URL`, `SUPABASE_ANON_KEY` ve `SUPABASE_SERVICE_ROLE_KEY`'i (tip: **Secret**) gir. **Deploy.**
5. **Binding:** Worker → **Settings → Bindings → + Add → R2 bucket** → *Variable name:* `AKADEMIK_BUCKET` (harfi harfine) → kova: `akademik-kutuphane` → **Deploy**. Aynı yerden **D1 database** → *Variable name:* `ICERIK_DB` → `icerik`.
6. **Adresi istemciye yaz:** Worker adresini (`https://akademik-kutuphane-worker.<hesap>.workers.dev`) `assets/js/akademik/ortak.js` → `AKADEMIK_WORKER_URL` sabitine yaz (varsayılan değer `aeymena` hesabına göredir), commit'le.
7. **Panelde aç/kapat:** Panel → **Yetki Ayarları** → matristeki **Akademik Kütüphane** satırı. Hangi rollerin (Üye, Özel Üye, Yazar, İçerik Sorumlusu, Yönetici) kütüphaneyi görebileceğini buradan belirlersin; **owner her zaman erişir**. (Yeni bir kalkan/izin sistemi yoktur; mevcut `ozellik_erisimleri` matrisi kullanılır.)
8. **Doğrula:** tarayıcıda `https://akademik-kutuphane-worker.<hesap>.workers.dev/saglik` → `{"ok":true,"buyuk_dosya_imzasi":false}` görmelisin (imza secret'larını girdiysen `true`).

**Kayıtlar D1'de.** Kaynaklar, notlar, klasörler, paylaşımlar ve eklenti ayarları `icerik` D1 veritabanında durur. Ek olarak iki şey gerekir (ikisi de zorunlu):

- **D1 bağlantısı:** Settings → Bindings → + Add → **D1 database** → *Variable name:* `ICERIK_DB` → `veri-api-worker`'da kullandığın `icerik` veritabanı. Aynı bağlantıyı **`sistem-yedek-worker`'a da ekle** (eklenmezse akademik dosya temizliği bilerek çalışmaz).
- **Secret:** `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API Keys → secret key). Yalnızca üye adları, gizli üye listesi ve eski kayıtların kopyalanması için kullanılır; yetki kararı yine kullanıcının kendi oturumuyla sorulur.

Kütüphane ilk açıldığında Supabase'teki eski kayıtlar kendiliğinden D1'e kopyalanır; Supabase'tekiler silinmez.

**Boyut sınırı hakkında (önemli, dürüst not):** Kodda hiçbir boyut/kota sınırı yoktur. Tek fiziksel sınır Cloudflare'in Worker'a **istek gövdesi** üst sınırıdır (Free/Pro ≈ 100 MB, Business ≈ 200 MB, Enterprise ≈ 500 MB). İstemci, **90 MB'ın üstündeki** PDF'leri otomatik olarak `…/yukleme-imzasi` yoluna yönlendirir: Worker JWT'yi doğrular ve **süreli (1 saat) imzalı R2 adresi** verir, tarayıcı dosyayı **doğrudan R2'ye** yazar (sınır yok). Bu yol için tablodaki **isteğe bağlı** dört değişken/secret'ı gir **ve** R2 kovasına CORS ekle (aşağıda). Girmezsen 90 MB'a kadar her şey çalışır; daha büyük dosyada okuyucu "imza yapılandırılmamış" hatası verir. Bu yolda önceki-sürüm yedeği alınmaz.

**R2 kovasında CORS (yalnızca büyük dosya imzası kullanacaksan):** kovayı seç → **Settings → CORS Policy → Add CORS policy → JSON**:

```json
[
  {
    "AllowedOrigins": [
      "https://abdullah-eymen-asru.github.io",
      "https://abdullah-eymen-asru.pages.dev"
    ],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["Content-Type"],
    "MaxAgeSeconds": 3600
  }
]
```

(Normal okuma/yazma Worker üzerinden olduğu için `GET` gerekmez. R2 API token'ının izni **bu kovayı** da kapsamalı: *Object Read & Write*.)

**Okuyucu motoru (PDF.js) için ek ayar yok — ama bilmen gerekenler:**

- PDF.js ve pdf-lib koda gömülmez; resmi paketler **jsDelivr** (yedek: unpkg) üzerinden **sürüm sabitli** yüklenir. Sürümü panelde **Akademik Kütüphane → Tüm Kullanıcıların Kaynakları → ⚙️ Okuyucu motoru** kartından (yalnızca owner) **Dene → Sabitle** veya **Okuyucu Motorunu Güncelle (en yeni)** ile değiştirirsin; sürüm Supabase'teki `akademik_okuyucu_ayarlari` tablosunda durur ve tüm kullanıcılara birden uygulanır.
- **CSP:** Pages/Cloudflare tarafında yeni secret gerekmez ama sitenin CSP'sine `worker-src 'self' blob:` eklendi (`_layouts/default.html` **ve** `_headers`). Bu olmadan PDF.js çalışır ama ana iş parçacığında (yavaş) çalışır. Özel bir CSP yazdıysan o satırı kendi politikana da ekle; jsDelivr/unpkg zaten `https:` kapsamında.
- **R2 kota/sınır koyma:** Cloudflare panelinde kovaya ayrıca bir boyut/kota kuralı tanımlama; sınırsız tasarım bunu varsayar.

- **Kod içinde değiştirilecekler:** `IZINLI_ORIGINLER` listesi (worker.js) ve `AKADEMIK_WORKER_URL` (`assets/js/akademik/ortak.js`).

---

### `sistem-yedek-worker` — Sistem Yedekleme & Depolama Yönetimi (R2 dosyaları + GitHub zip akışı)

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "sistem-yedek-worker"` satırı (adres `https://sistem-yedek-worker.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et.

**Ne yapar?** Panelde **Sistem & Güvenlik → 📦 Sistem Yedekleme** sekmesinden alınan tek ZIP paketinin (`site-yedek-YYYY-MM-DD.zip`) **büyük parçalarını** yetkiyi doğrulayarak tarayıcıya akıtır (Supabase **migration 0074** ile birlikte kurulur):

- `GET /r2/liste?e=<oturum>` — pakete girecek R2 dosyalarının listesi (yönetici yalnızca **kendi** dosyaları; owner "tüm sistem" kapsamında hepsi).
- `GET /r2/dosya?e=<oturum>&b=<kaynak>&k=<anahtar>` — tek dosyanın baytları (akış). Her istekte anahtar, oturumun kapsamındaki listede mi diye veritabanından yeniden doğrulanır.
- `GET /github/zip?e=<oturum>&b=github|icerik_md` — site deposunun `zipball`'ı (akış). `.md` içerik bileşeni de bu zip'ten tarayıcıda ayıklanır.
- `GET /depolama` — **yalnızca owner**: R2 kovalarının gerçek tarama özeti (veritabanında izi olmayan artık dosyalar dahil).
- `GET /saglik` — hangi binding'lerin bağlı olduğunu gösterir.

**Mimari notu:** Worker **ZIP üretmez, veritabanı satırı taşımaz.** ZIP tarayıcıda (akışlı, ZIP64) kurulur; veritabanı tabloları doğrudan Supabase RPC'lerinden gelir. Böylece Worker'da CPU/bellek sınırı sorunu yoktur (Free planda da çalışır) ve yeni bir R2 CORS kuralı gerekmez.

**D1 binding:** `NOTLAR_DB` → `notlar` veritabanı (`veri-api-worker`'daki ile **aynı**). Not eki kayıtları oradadır; bağlı değilse not eki taraması çalışmaz. Bkz. [05 — D1](./05-d1-gecisi.md).

| Tip | Ad | Değer | Nereden? |
|---|---|---|---|
| Variable | `SUPABASE_URL` | `https://<proje-ref>.supabase.co` | Bölüm 2.2 |
| Variable | `SUPABASE_ANON_KEY` | **Publishable key** (`sb_publishable_…`) | Bölüm 2.2 |
| Variable | `GITHUB_OWNER` | GitHub kullanıcı adın | Bölüm 2.3 |
| Variable | `GITHUB_REPO` | Site reposunun adı | Bölüm 2.3 |
| **Secret** *(yalnızca repo özelse)* | `GITHUB_PAT` | Fine-grained token: **Contents: Read-only**, sadece site reposu | Bölüm 2.3 — `github-icerik-yonetim`'deki (yazma yetkili) token'ı **kullanma**; bu Worker için ayrı, salt okunur bir token üret |
| Variable *(isteğe bağlı)* | `GITHUB_REF` | Dal adı (varsayılan `main`) | — |
| Variable *(isteğe bağlı)* | `MAX_TARAMA_SAYFA` | Sadece rakam (varsayılan `40`) | Bölüm 2.6 |
| Variable *(isteğe bağlı ama önerilir)* | `CF_ACCOUNT_ID` | Cloudflare **Account ID** (32 karakter) | Cloudflare paneli → sağ üst hesap menüsü → **Account home** → hesabın yanındaki **⋮ → Copy account ID** |
| **Secret** *(isteğe bağlı ama önerilir)* | `CF_API_TOKEN` | **Salt okunur** API token | Cloudflare → **My Profile → API Tokens → Create Token → Create Custom Token**. İzin: **Account → Account Analytics → Read** (başka izin EKLEME). Account Resources: yalnızca senin hesabın. |
| **Secret** *(hesap silme için gerekli)* | `HESAP_SILME_ANAHTARI` | Kendi ürettiğin rastgele uzun değer (`openssl rand -hex 32`) | **Aynı değer iki yere girilir:** (1) burada, bu Worker'a; (2) Supabase › Edge Functions › Secrets'a (aynı ad). İkisi birebir aynı olmalı. Ayrıntı: rehber/02 › *Hesap silme / silme makbuzu kurulumu*. |
| *(Bu Worker'a GİRİLMEZ — Supabase tarafı)* | `SISTEM_YEDEK_WORKER_URL` | Bu Worker'ın adresi: `https://sistem-yedek-worker.<hesap>.workers.dev` (sonda `/` yok) | **Cloudflare'e değil, Supabase › Edge Functions › Secrets'a** eklenir; `delete-account` fonksiyonu R2 dosyalarını silmek için bu Worker'ı bu adresle çağırır. (Tarayıcı kodundaki `SISTEM_YEDEK_WORKER_URL` sabiti ayrıdır: `assets/js/sistem-yedek/ortak.js`.) |

> 📊 **Bu iki değer ne işe yarar?** Panelde **R2 kullanımı** kartı (Class A/B işlem sayıları, depolama) ve Worker istek sayaçları `GET /r2/kota`, `/kota`, `/kota/analitik` uçlarından gelir; bunlar Cloudflare'in **GraphQL Analytics** API'sini bu token'la sorgular (kodda doğrulandı: `sistem-yedek-worker/worker.js › r2Kota`). İkisi yoksa uç `yapilandirilmadi` döner, kartlar "yapılandırılmadı" der; başka hiçbir şey bozulmaz. Token'da **Account Analytics: Read** yoksa kartta *"Analytics yanıtı alınamadı (token izni: Account Analytics › Read olmalı)"* hatası görünür.
> 🔁 **Worker'ı yeniden yayınla:** `/r2/kota` ucu bu Worker'ın güncel sürümünde bulunur. Eski sürümü yayınlıysa kart boş kalır → `cloudflare worker/sistem-yedek-worker/worker.js` içeriğini Worker'a yapıştırıp **Deploy** et, ardından yukarıdaki iki değeri ekleyip **tekrar Deploy** et.

- **Binding'ler (hepsi isteğe bağlı):** Her biri, ilgili Worker'ın kullandığı kovanın **aynısına** bağlanır. Bağlamadığın kaynak pakete girmez (pakette `MANIFEST.json`'a "binding yok" notu düşer), hata vermez.

  | Binding adı | Hangi kova? |
  |---|---|
  | `AKADEMIK_BUCKET` | `akademik-kutuphane-worker`'daki kova |
  | `ARSIV_BUCKET` | `r2-arsiv-worker`'da `MY_R2_BUCKET`'a bağlı kova |
  | `NOT_EK_BUCKET` | `r2-not-ek-worker`'daki kova |

- **Secret key YOK** (bilinçli): Worker kullanıcının **kendi JWT'siyle** Supabase RPC çağırır; yetki kararı veritabanındadır. Buraya `SUPABASE_SERVICE_ROLE_KEY` **ekleme**.
- **GitHub repon herkese açıksa `GITHUB_PAT` hiç gerekmez.** Özel repoda token olmadan GitHub `404` döner ve pakette hata notu görürsün.
- **`HESAP_SILME_ANAHTARI` (Secret; hesap silme için gerekli):** Üye kendi hesabını silerken R2 dosyalarının temizlenmesi için `delete-account` Edge Function'ı ile **birebir aynı** rastgele uzun değer. Kendin üretirsin (`openssl rand -hex 32`), burada **Variables and Secrets → Add → Secret** olarak girer, aynı adla Supabase › Edge Functions › Secrets'a da yazarsın. Ayrıntılı adımlar: rehber/02 › *Hesap silme / silme makbuzu kurulumu*.

- **Kod içinde değiştirilecekler:** `IZINLI_ORIGINLER` listesi (worker.js) ve `SISTEM_YEDEK_WORKER_URL` (`assets/js/sistem-yedek/ortak.js`).

**Kurulum adımları (sırayla):**

1. **Supabase:** `supabase/migrations/0074_sistem_yedekleme_ve_depolama.sql` dosyasını SQL Editor'de **tek seferde** çalıştır. (Önceki 0001–0073 uygulanmış olmalı.)
2. **Worker:** Bölüm 4'teki ortak başlangıçla `sistem-yedek-worker` oluştur, `cloudflare worker/sistem-yedek-worker/worker.js` içeriğini yapıştır, **Deploy**.
3. **Variables:** Yukarıdaki tablodan `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `GITHUB_OWNER`, `GITHUB_REPO`'yu gir (repo özelse `GITHUB_PAT`'ı **Secret** olarak ekle). **Deploy.**
4. **Binding'ler:** Worker → **Settings → Bindings → + Add → R2 bucket** ile yukarıdaki üç binding'i (kullanacaklarını) ekle → **Deploy**.
5. **Adresi istemciye yaz:** Worker adresini `assets/js/sistem-yedek/ortak.js` → `SISTEM_YEDEK_WORKER_URL` sabitine yaz (varsayılan değer `aeymena` hesabına göredir), commit'le.
6. **Yetkiyi aç (isteğe bağlı):** Panel → **Yetki Ayarları → 📦 Sistem Yedekleme** sekmesinde, yönetici / içerik sorumlusu / yazar rolleri için `can_export_system` anahtarını açarsın. **Varsayılan: hepsi kapalı; yalnızca owner erişir.**
7. **Doğrula:** `https://sistem-yedek-worker.<hesap>.workers.dev/saglik` → `{"ok":true,"kaynaklar":{"akademik":true,"arsiv":true,"notek":true},"github":true}` görmelisin (bağlamadığın kaynak `false` görünür).

**Veri izolasyonu (özet):** `can_export_system` açık bir yönetici bile yalnızca **kendi** notlarını, kaynaklarını, kendi R2 dosyalarını ve `.md`/kod bileşenlerini alır; başka kullanıcının verisini indirmek veritabanı tarafında engellenir. "Tüm sistem" (felaket yedeği) kapsamı yalnızca owner içindir. Notlar ve şifreli dosyalar pakette **şifreli halleriyle** durur (uçtan uca şifreleme korunur). Parolalar, 2FA yedek kodları ve servis anahtarları pakete hiçbir zaman girmez.

**Kota göstergeleri:** Veritabanı boyutu `pg_database_size()` ile, R2 kullanımı veritabanı kayıtlarından hesaplanır (referans: Supabase ücretsiz 500 MB, R2 ücretsiz 10 GB; sabitler `sistem_depolama_durumu()` içindedir). Owner "R2'yi gerçekten tara" düğmesiyle Worker üzerinden kovanın kendisini sayabilir. %80'de **Uyarı**, %90'da **Kritik** rozeti çıkar.

---

#### Canlı Worker istek sayacı ve diğer isteğe bağlı ayarlar

Yedekleme gezgini, içe aktarma ve üye yedekleme için **yeni secret/binding gerekmez**; yalnızca Worker kodunu yeniden deploy et.

**Canlı Worker istek sayacı** (panelde `1.450 / 100.000` gibi görünür). İstemiyorsan hiçbirini ekleme; kart "yapılandırılmadı" der, başka bir şey bozulmaz.

| Tip | Ad | Değer | Nereden? |
|---|---|---|---|
| Text | `CF_ACCOUNT_ID` | Hesap kimliği | Workers & Pages ana sayfası → sağdaki **Account ID** |
| **Secret** | `CF_API_TOKEN` | API token | My Profile → **API Tokens → Create Token → Create Custom Token**: izin **Account → Account Analytics → Read**, Account Resources: kendi hesabın, IP filtresi boş |
| Text (ops.) | `GUNLUK_ISTEK_LIMITI` | `100000` | Free plan günlük sınırı |

Ekledikten sonra **Deploy**'a bas. Panelde: Yedekleme & Verilerim → Depolama Durumu → "⚡ Worker İstekleri (bugün)". Sayı Cloudflare'den gelir ve yaklaşık 1 dakika gecikmeli olabilir.

**Neden Cloudflare panelindeki "Requests today" ile aynı?** Ücretsiz 100.000/gün kotası **Workers + Pages Functions** isteklerini birlikte sayar. Panel sayacı ikisini de okur ve ayrı gösterir (`Workers: … · Pages Functions: …`); Pages Functions kısmı `functions/_middleware.js` (Gatekeeper) çalıştıkça artar. Aynı token izni (Account Analytics › Read) ikisine de yeter. Cloudflare'deki tek tek Worker kartları **son 24 saati**, panel ise **UTC gününü** (03:00 TR'den başlar) gösterir; bu yüzden o kartlarla birebir eşleşmesi beklenmez, ama "Requests today" ile (≈1 dk gecikmeyle) eşleşmelidir.

**`_routes.json`:** kökteki bu dosya Gatekeeper Function'ını CSS/JS/yazı tipi isteklerinde çalıştırmaz (yalnızca sayfa istekleri sayılır). Dosyayı silersen Function her varlık isteğinde de çalışır ve kota daha hızlı dolar.

**Yeni uç noktalar** (hepsi yalnızca Site Sahibi; üye geri yükleme hariç): `/r2/gezgin`, `/r2/boyut`, `/r2/sil`, `/r2/kuyruk-isle`, `/r2/yukle`, `/uye/dosya`, `/kota`; üyeler için `PUT /uye/yukle` (yalnızca kendi kaydının işaret ettiği dosyaya yazar). CORS `PUT`'u da kabul eder. Kovaları silen hiçbir uç nokta yoktur.

**`delete-account` Edge Function** değişmedi. `/uye-temizle` artık çok büyük hesaplarda işlem bütçesi dolarsa HTTP 409 döner; Edge Function bu durumda veritabanına dokunmadan hata verir, aynı işlemi tekrar çalıştırmak güvenlidir.

#### Worker başına günlük sınır (veritabanı dosyası 0143 + Cron)

Yedekleme & Verilerim › Worker anahtarları'nda her Worker satırında **günlük istek sınırı** girilebilir (boş = sınırsız). Sınır **mutlaktır**: o UTC gününde Worker'a zaten 20 istek geldiyse ve sınırı 23 yaparsan **3 hakkı kalır** (20 + 23 = 43 değil). Sınır dolunca Worker'ın `workers.dev` adresi **Cloudflare'de kesilir** (sert kapatma → istek Worker'a ulaşmaz, kotaya SAYILMAZ). UTC 00:00'da (Türkiye saatiyle 03:00) ya da sınırı yükseltince/kaldırınca **bir sonraki cron çalışmasında (önerilen ayarla en geç 5 dk içinde) kendiliğinden yeniden açılır**. Elle kapattığın (Kapalı) servise bu mekanizma dokunmaz.

Kurulum (bir kez):
1. Supabase SQL Editor'da `0143_worker_gunluk_limit.sql` çalıştır.
2. `sistem-yedek-worker` kodunu yeniden dağıt (cron işleyicisi eklendi).
3. Cloudflare › Workers › `sistem-yedek-worker` › **Settings › Triggers › Cron Triggers › Add** → `*/5 * * * *` (5 dakikada bir; günde 288 istek). `* * * * *` de çalışır ama günde 1.440 Worker isteği harcar.
4. Gerekli secret'lar zaten “Worker açma/kapatma (kota koruması)” bölümü: `CF_ACCOUNT_ID`, `CF_API_TOKEN` (Account Analytics › Read), `CF_WORKERS_TOKEN` (Workers Scripts › Edit), `SUPABASE_URL`, `SUPABASE_ANON_KEY`.

#### Zamanlanmış çalışma (Cron): ne işe yarar, nasıl eklenir?

**Cron nedir?** Worker'ın kimse istek atmasa bile belirli aralıklarla kendi kendine çalışmasıdır. Sen eklemezsen Worker yalnızca biri çağırınca çalışır; yani **bekleyen üye silmeleri süresi dolsa bile silinmez** ve günlük istek sınırı kontrolü yapılmaz.

**Bu Worker'daki cron üç iş yapar:**
1. Günlük istek sınırlarını kontrol eder (sınır dolan Worker'ı kapatır).
2. 10 dakikada bir `delete-account` Edge Function'ını çağırıp (`{"mod":"otomatik"}`) süresi dolan hesap silmelerini uygular: 30 günü dolan kendi-silme talepleri ve süresi dolan "bekleyen üye silmeleri". Silinecek bir şey yoksa fonksiyon hemen "yapılacak iş yok" döner; her çağrı Supabase'in Edge Function, log ve çıkış trafiği kotalarından düşer (bu yüzden her dakika değil, 10 dakikada bir).
3. `SUPABASE_YONETIM_TOKEN` tanımlıysa, saatte bir Edge Function çağrı sayısını Supabase'ten okuyup D1 `notlar` veritabanına yazar (aşağıdaki “Supabase kullanım sayımı” bölümü).

**Nereye yazılır?** Kod içine DEĞİL, Cloudflare paneline: Cloudflare › Workers & Pages › `sistem-yedek-worker` › **Settings › Triggers › Cron Triggers › Add** → değer olarak `*/5 * * * *` yaz ("5 dakikada bir" demektir) › Save. Eskiden `* * * * *` eklediysen aynı yerden bununla değiştir.

**Cloudflare secret/variable bölümüne eklenecekler (Settings › Variables and Secrets):**

| Ad | Tür | Değer |
|---|---|---|
| `SUPABASE_URL` | Variable | `https://<proje-ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | Variable | Supabase › Project Settings › API Keys › **Publishable key** (`sb_publishable_…`) (herkese açıktır; Secret key DEĞİL) |
| `HESAP_SILME_ANAHTARI` | **Secret** | `openssl rand -hex 32` ile ürettiğin uzun rastgele değer. **Aynı değeri** Supabase › Edge Functions › Secrets › `HESAP_SILME_ANAHTARI` olarak da gir (iki yerde birebir aynı olmalı) |

**Kontrol:** Cloudflare › Worker › **Logs** (Observability) açıkken 5 dakika bekle; hata yoksa çalışıyordur. `HESAP_SILME_ANAHTARI` ya da `SUPABASE_URL` eksikse Worker sessizce atlar (hata vermez) ve silmeler uygulanmaz. Hemen denemek istersen Site Sahibi olarak Üye Ayarları › "Bekleyen üye silmeleri" bölümündeki "Şimdi uygula" kullanılabilir (cron olmadan da çalışır).

Dürüst sınırlar: kullanım Cloudflare Analytics'ten okunur ve **1–3 dk gecikmelidir**; çok yoğun bir Worker'da sınır birkaç istek aşılabilir. Yalnızca Worker'lar için geçerlidir (Pages Function `workers.dev` ile kesilemez; korumalı servislere sınır konamaz).

#### Supabase kullanım sayımı (veritabanı dosyası 0202)

**Sistem Durumu › Supabase Kotaları** ekranında veritabanı, depolama, aylık aktif kullanıcı ve bağlantılar kurulum gerektirmeden otomatik gelir. Edge Function çağrı sayısı yalnızca Supabase'in log API'sinden okunabilir; bunun için:

1. Supabase SQL Editor'da `0202_supabase_gercek_boyut_kotalar_log_temizligi.sql` çalıştır.
2. Supabase › sağ üstteki hesap menüsü › **Account › Access Tokens** › yeni, **kapsamı daraltılmış (scoped)** token: yalnızca bu proje, yalnızca log/analytics **okuma** izni. (Tam yetkili token verme: o token tüm hesabını yönetebilir.)
3. Cloudflare › `sistem-yedek-worker` › **Settings › Variables and Secrets** › **Secret**: `SUPABASE_YONETIM_TOKEN` = bu token. `NOTLAR_DB` bağlantısı da ekli olmalı (yukarıdaki D1 binding).
4. Worker'ın güncel kodunu yayımla. Ekranı açtığında sayı gelir.

Sınırlar: ücretsiz planda Supabase logları 1 gün saklar, bu yüzden toplam **kurulumdan itibaren** birikir; öncesi alınamaz. Cron kapalı kalırsa o günler eksik kalır. Sayı yalnızca bu projeyi kapsar.

**API'nin vermediği değerler:** çıkış trafiği (Egress, Cached Egress), Log Ingestion, Log Query ve Realtime. Bunlar yalnızca Supabase Dashboard › Usage sayfasında görünür; panele istersen elle not edilir.

#### Worker açma/kapatma — kota koruması (veritabanı dosyası 0088)

Panel: **Yedekleme & Verilerim → Depolama Durumu → 🔌 Worker anahtarları**. Site Sahibi ve sistem yedekleme yetkisi olan roller, Gatekeeper Function'ı ve her Worker'ı tek tek açıp kapatabilir (sistem-yedek-worker ve admin-guvenlik-bildirim-worker **korumalıdır**, kapatılamaz).

**Yumuşak katman (her zaman, ek ayar yok):** durum `public.worker_anahtarlari` tablosundadır. Kapalı servise tarayıcılar istek göndermez (`assets/js/core/worker-kapi.js`), Worker'lar gelen isteği 503 ile hemen reddeder (her Worker'ın sonunda "KOTA KORUMASI" bloğu), Gatekeeper Function isteği işlemeden `next()` ile geçirir. **Bunun için 8 Worker'ı ve Pages'i yeniden deploy etmen gerekir.** Dürüst not: Worker'a yine de ulaşan (doğrudan adrese gelen) istek kapalıyken de Cloudflare'de 1 istek sayılır; siteden gelen istekler ise kaynağında kesilir.

**Sert katman (isteğe bağlı):** Worker'ın `workers.dev` adresini Cloudflare API ile kapatır; istek Worker'a hiç ulaşmaz ve kotaya sayılmaz. `sistem-yedek-worker`'a ekle:

| Tip | Ad | Değer |
|---|---|---|
| **Secret** | `CF_WORKERS_TOKEN` | Custom Token: **Account → Workers Scripts → Edit**, Account Resources: kendi hesabın. (Analytics token'ından AYRI ve daha geniş yetkilidir; yalnızca bu Worker'da tut.) |

(`CF_ACCOUNT_ID` zaten var.) Token yoksa panelde sert kapatma seçeneği pasif görünür; hiçbir şey bozulmaz. Pages Function için sert kapatma yoktur (Cloudflare buna izin vermez); onun için `_routes.json` kullanılır.

**Gatekeeper kapalıyken:** pages.dev'de sunucu tarafı kilit yoktur (kilitli rotalar herkese açık olur); tarayıcıdaki perde güvenlik sınırı değildir. Bu yüzden kapatmayı yalnızca geçici kota acillerinde kullan.

### `havastil-worker` — HavaStil haber havuzu + isteğe bağlı yapay zekâ yorumu

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "havastil-worker"` satırı (adres `https://havastil-worker.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et. Ayrıca şu dosya(lar)da adres sabit yazılıdır, birlikte güncelle: `assets/js/havastil/haber.js (HAVASTIL_WORKER_URL)`.

**Ne yapar?** (1) HavaStil'in **resmî uyarılar** sekmesi için doğrudan RSS kaynaklarından yalnızca **hava olayıyla ilgili** başlıkları toplayıp iki **havuz** olarak sunar (`tr` ve `dunya`); (2) kullanıcı **yapay zekâ yorumunu** (Mod B) açarsa Groq'tan kısa bir yorum alır. Groq anahtarı yalnızca bu Worker'da durur. Supabase **migration 0099 + 0100** ile birlikte kurulur.

| Endpoint | Ne yapar | Notlar |
|---|---|---|
| `GET /haberler?havuz=tr\|dunya` | Haber havuzu | JWT + yetki. **Konum/il Worker'a gelmez**; il/ilçe/mahalle/sokak süzmesi tarayıcıda yapılır. Havuz Worker'da 10 dk taze, 90 dk'ya kadar "bayat ama anında" sunulur ve arka planda yenilenir → kaynaklara ≈10 dk'da en çok 1 tur istek gider. Kullanıcı kaç konum seçerse seçsin aynı havuz kullanılır. |
| `POST /stilist` | Mod B yorumu (Groq) | Yalnızca sayılar + **katalog id'leri** (+ isteğe bağlı `haberId`). Serbest metin ve konum kabul edilmez. Hata olursa yanıtta `neden` + `ipucu` döner. |
| `GET /tani` | **Bağlantı testi** | Oturum → yetki → Groq anahtarı → Groq çağrısı → haber havuzu adımlarını tek tek sınar. Arayüzde: Ayarlar › Yapay zekâ › **Bağlantıyı test et**. |
| `GET /saglik` | Sağlık | `{ ok, surum, groq_anahtari_var, open_meteo_anahtari_var, model_sirasi }` |
| `GET /istemci` | IP özeti | `{ ip_hash }` — çağıranın **tuzlu özeti** (ham IP dönmez/saklanmaz). Open-Meteo ücretsiz kotası IP başınadır; kota sayacı bu özetle "farklı IP = ayrı sayaç" çalışır. |
| `GET /openmeteo?u=<url>` | Ticari anahtar vekili | **Yalnızca plan "ticari" ve `OPEN_METEO_API_KEY` tanımlıysa** kullanılır. JWT + yetki; kota sunucuda kullanıcının jetonuyla ayrılır; yalnızca Open-Meteo alan adları geçer. Ücretsiz modda istekler TARAYICIDAN doğrudan gider (Worker'ın ortak IP'si kotayı yemesin diye). |
| `POST /hava/anahtar` | Site OpenAQ anahtarını doğrula + şifrele + kaydet / sil (yalnızca Site Sahibi/Yönetici) | Anahtar tarayıcıya dönmez; yanıtta yalnızca son 4 karakter. `HAVA_ANAHTAR_SIFRESI` gerekir. |
| `GET /hava/openaq?u=<url>` | Site OpenAQ anahtarı vekili | `OPENAQ_API_KEY` ile `api.openaq.org/v3/locations…` isteği yapar (yalnızca izinli yollar). Kullanıcı kendi anahtarını girdiyse tarayıcı doğrudan OpenAQ'ya gider, bu uç kullanılmaz. JWT + yetki; dakikada 90 istek/kullanıcı; 5 dk önbellek. |
| `GET /hava/metar?bbox=` | Havalimanı rasadı vekili | aviationweather.gov (NOAA) METAR JSON; anahtarsız. |
| `GET /hava/mgm?yol=merkezler\|sondurumlar` | MGM vekili | `servis.mgm.gov.tr` (belgelenmemiş uç; Origin başlığı Worker'dan eklenir). Varsayılan KAPALI: Ayarlar › Hava veri kaynakları'ndan yönetici açar. |

> ⚠️ **Groq modelleri (Ağustos 2026):** `llama-3.1-8b-instant` ve `llama-3.3-70b-versatile` Groq'ta **16 Ağustos 2026'da kaldırıldı** (yerleri `openai/gpt-oss-20b` / `openai/gpt-oss-120b`). Eski Worker bu modelleri çağırdığı için "yapay zekâ çalışmıyor" durumu oluşuyordu. Yeni Worker model zinciri dener: `GROQ_MODEL` (varsa ve kaldırılmış değilse) → `openai/gpt-oss-20b` → `openai/gpt-oss-120b`. Model listesi değişirse `GROQ_MODEL` ile güncel modeli yaz; kodu değiştirmene gerek yok.

| Tip | Ad | Değer | Nereden? |
|---|---|---|---|
| Variable | `SUPABASE_URL` | `https://<proje-ref>.supabase.co` (sonunda `/` olmasa da olur) | Bölüm 2.2 |
| Variable | `SUPABASE_ANON_KEY` | **Publishable key** (`sb_publishable_…`) | Bölüm 2.2 |
| **Secret** | `GROQ_API_KEY` | `gsk_...` | [console.groq.com](https://console.groq.com) → **API Keys → Create API Key** |
| **Secret** *(ops.)* | `OPEN_METEO_API_KEY` | Open-Meteo **ticari** API anahtarı | [open-meteo.com/en/pricing](https://open-meteo.com/en/pricing) → plan al → anahtar e-postayla gelir. Yalnızca ücretli plan alırsan gerekir (aşağıya bak). |
| **Secret** *(ops.)* | `OPENAQ_API_KEY` | OpenAQ **site** anahtarı | [explore.openaq.org/register](https://explore.openaq.org/register) → ücretsiz hesap → API anahtarı. Değiştirmek için yalnızca bu secret'ı güncelle (kod yayını gerekmez); sonra Ayarlar › Hava veri kaynakları › "Kaynakları test et". Kullanıcılar kendi anahtarını da girebilir. |
| **Secret** *(ops.)* | `HAVA_ANAHTAR_SIFRESI` | Site OpenAQ anahtarını **arayüzden** girebilmek için şifreleme sırrı | ≥32 rastgele karakter üret (şifre yöneticisi). Bir kez belirle, DEĞİŞTİRME (değişirse kayıtlı anahtar çözülemez, yeniden girilir). Anahtar AES-256-GCM ile şifrelenip Supabase'e yalnızca şifreli yazılır (migration 0147). |
| **Secret** *(ops.)* | `IP_TUZ` | rastgele uzun metin | IP özetinin tuzu (kota sayacı ham IP saklamaz). Boşsa varsayılan tuz kullanılır. |
| Variable *(ops.)* | `GROQ_MODEL` | zincirin başına eklenir | Groq'un güncel model listesi |
| Variable *(ops.)* | `HABER_KAYNAKLARI` | varsayılan RSS listesini değiştirir | JSON dizi: `[{"id":"ntv","ad":"NTV","havuz":"tr","tur":"genel","url":"https://…"}]` (`tur`: `ajans`/`genel`; en çok 16; yalnızca `https://`) |

**Kurulum adımları (sırayla):**

1. Cloudflare → **Workers & Pages → Create → Create Worker**, adı **`havastil-worker`** (ad, `worker_anahtarlari` satırı ve istemci kapısıyla aynı olmalı) → **Deploy** → **Edit code** → `cloudflare worker/havastil-worker/worker.js` içeriğini yapıştır → **Deploy**.
2. **Settings → Variables and Secrets**: tablodaki değerleri ekle (`GROQ_API_KEY` mutlaka **Secret**). R2 binding yok.
3. Supabase SQL Editor'de **`0099_havastil.sql`**, sonra **`0100_havastil_konum_etiket.sql`** çalıştır.
4. Siteyi yayınla (**`_headers`** dosyasında `geolocation=(self)` olmalı; yoksa GPS düğmesi çalışmaz).
5. Panel → HavaStil → **Ayarlar › Yapay zekâ › Bağlantıyı test et**: tüm adımlar ✅ olmalı. ❌ olan adım nedenini yazar (örn. “Groq anahtarı geçersiz”, “model kabul edilmedi”).
6. **Yetki Ayarları › Özellikler › HavaStil**: varsayılan tüm roller **kapalı**; yalnızca Site Sahibi kullanır.

**Haber kaynakları hakkında dürüst not:** Varsayılan kaynaklar doğrudan RSS'tir (AA, TRT Haber, NTV, Hürriyet, CNN Türk, Habertürk; dünya için BBC, Al Jazeera, DW, Guardian, NYT, NPR). MGM ve AFAD'ın herkese açık, kararlı bir RSS adresi **doğrulanamadı**; onların uyarıları AA/TRT haberlerinde “Meteoroloji”/“AFAD” atfıyla geldiği için uygulama bunları **resmî kurum kaynaklı** sayar. Önceki sürümde kullanılan Google Haberler `site:` yöntemi Cloudflare çıkışlarını engellediği için (`zaman_asimi`, `hata_503`) kaldırıldı. Her kaynağın canlı durumu: HavaStil › Ayarlar › Teşhis. Bir kaynak hep ulaşılamıyorsa `HABER_KAYNAKLARI` ile doğru adresi yaz. Katalog (giysi parçaları) değişirse: `node "cloudflare worker/havastil-worker/katalog-esitle.mjs"` ile Worker sözlüğünü yeniden üret.

**Worker aç/kapa (kota koruması):** `havastil-worker`, **Yedekleme & Verilerim → Depolama Durumu → 🔌 Worker anahtarları** listesinde (migration 0099 ekler). Kapatınca tarayıcılar istek göndermez, Worker 503 döner; HavaStil çalışmaya devam eder (haber ve yapay zekâ yorumu yerel özete düşer).
---

### `transkript-worker` — Transkript Stüdyosu (Araçlar › Medya Araçları › Transkript)

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "transkript-worker"` satırı (adres `https://transkript-worker.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et.

**Ne yapar?** Tarayıcıda küçültülen ses parçasını (≤ 20 dk, 32 kbps / 16 kHz mono MP3) **Groq Whisper** ile **zaman damgalı segmentlere** çevirir (konuşmacı atama, dakika/saat aralıkları, arama, SRT/VTT/DOCX/PDF dışa aktarma tarayıcıdadır). Modlar: orijinal dil · İngilizce (Whisper çevirisi) · Türkçe (döküm + Groq sohbet modeliyle satır satır çeviri; zaman damgaları korunur). **Konuşmacı ayrımı (`/konusmaci`):** Whisper kimin konuştuğunu bilmez; bu yüzden aynı parça **Google Gemini**'ye dinletilip her satır bir konuşmacıya atanır (isim söylenmişse adı da çıkarılır). Bunun için Worker'a `GEMINI_API_KEY` gerekir. **Kayıt tutmaz**: ses ve metin Worker'da saklanmaz, loglanmaz.

**Yetki ve kota (migration 0140):** Çağıranın Supabase oturumu ve **`arac_transkript`** yetkisi (Yetki Ayarları › Özellikler; varsayılan kapalı) kontrol edilir. Günlük kota **kullanıcı başına + tüm site** için ayrı tutulur (varsayılan: kişi başı 60 dk, site 333 dk ses/gün — aracın içindeki “Kota ayarları”ndan Site Sahibi değiştirir). **Kendi anahtarın (BYOK):** Üye, Transkript sayfasındaki “🔑 Kendi API anahtarımı kullan” bölümünden (HavaStil ile **ortak** şifreli kasa) Gemini · ChatGPT · Claude · OpenRouter anahtarı girebilir; konuşmacı ayrımı tarayıcıdan doğrudan sağlayıcıya yapılır, Worker'a ve kotaya hiç dokunmaz. **Yalnızca Gemini sesi dinler (en doğru)**; diğerleri ses göndermez, döküm metninden çıkarım yapar (daha az kesin). Üye **kendi Groq anahtarını** (HavaStil'deki şifreli kasaya, istemcide şifrelenerek) girerse sistem kotasından düşmez; anahtar Worker'a yalnızca istek başlığında gelir, **hiçbir yere yazılmaz/loglanmaz**. Site Sahibi “sistem anahtarı”nı kapatıp herkesi kendi anahtarına yönlendirebilir.

> 🔒 **Gizlilik (dürüst not):** Küçültülmüş **ses**, Groq'a (üçüncü taraf) gider. Hassas kayıtları bu araçla yazıya dökme. **Konuşmacı tanıma:** Whisper bunu yapmaz; “Konuşmacıları otomatik ayır” açıksa ses ayrıca **Google Gemini**'ye gider (site anahtarıyla Worker üzerinden ya da üyenin kendi anahtarıyla doğrudan). Kapalıyken araç duraklamaya göre *tahmini* ayrım ve elle atama sunar.
> 💸 **Ücretsiz mi?** Groq'un ücretsiz katmanı kredi kartı istemez; saatlik/günlük ses saniyesi sınırı vardır (yaklaşık saatte 2 saat, günde 8 saat ses; değişebilir). Aşımda Groq 429 döner, araç bunu anlaşılır şekilde gösterir.

| Tip | Ad | Değer | Nereden? |
|---|---|---|---|
| Variable | `SUPABASE_URL` | `https://<proje-ref>.supabase.co` | Bölüm 2.2 |
| Variable | `SUPABASE_ANON_KEY` | **Publishable key** (`sb_publishable_…`) | Bölüm 2.2 |
| **Secret** *(ops.)* | `GROQ_API_KEY` | `gsk_...` | [console.groq.com](https://console.groq.com) → API Keys → Create (ücretsiz). **Boş bırakırsan** yalnızca kendi anahtarını giren üyeler kullanabilir |
| **Secret** *(ops.)* | `GEMINI_API_KEY` | `AIza...` | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) → Create API key (ücretsiz katman var). **Boş bırakırsan** `/konusmaci` `503` döner; yalnızca kendi anahtarını giren üyeler konuşmacı ayrımı yapabilir |
| Variable *(ops.)* | `GEMINI_MODELI` | örn. `gemini-2.5-flash` | Boş: `gemini-2.5-flash` → `gemini-flash-latest` zinciri |
| Variable *(ops.)* | `GROQ_SES_MODELI` | örn. `whisper-large-v3-turbo` | Boş: `whisper-large-v3` → `whisper-large-v3-turbo` zinciri |
| Variable *(ops.)* | `GROQ_CEVIRI_MODELI` | örn. `openai/gpt-oss-120b` | Boş: `openai/gpt-oss-20b` → `openai/gpt-oss-120b` zinciri |
| Variable *(ops.)* | `TRANSKRIPT_ORIGINLERI` | `https://siteadresin.com` (virgülle çoklu) | Kendi alan adını kullanıyorsan şart (varsayılan: `abdullah-eymen-asru.github.io`, `localhost:5500`, `127.0.0.1:5500`) |

**Kurulum:** Workers & Pages → Create Worker → ad **`transkript-worker`** → Deploy → Edit code → `cloudflare worker/transkript-worker/worker.js` → Deploy → Settings → Variables and Secrets (Bölüm 3.1). **Önce Supabase'de `0140_…sql` çalışmış olmalı** (yetki + kota RPC'leri). **Kapatma anahtarı:** Yedekleme & Verilerim › Worker anahtarları listesinde `transkript-worker` satırından açılıp kapatılır (kapalıyken tarayıcılar Worker'a hiç istek göndermez).
**Test hataları:** `403` = alan adın `TRANSKRIPT_ORIGINLERI`'nde yok · `403 "erişim yetkin yok"` = `arac_transkript` kapalı · `403 "Sistem anahtarı kapalı"` = Site Sahibi sistem anahtarını kapatmış · `429` = günlük kota ya da Groq sınırı · `503` = `GROQ_API_KEY` (döküm) ya da `GEMINI_API_KEY` (konuşmacı ayrımı) yok — kendi anahtarınla dene ya da secret'ı ekle.

### `medya-indirici-worker` — Evrensel Medya İndirici (Araçlar › Medya Araçları › Medya İndirici)

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "medya-indirici-worker"` satırı (adres `https://medya-indirici-worker.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et.

**Ne yapar?** Bağlantıdan indirme adresi üretir; **bilgisayarına Docker/kurulum gerekmez**. Medya baytları Worker'dan geçmez. **Kayıt tutmaz** (bağlantı/IP/kullanıcı saklanmaz). Çözümleme sırası: ① üyenin **kendi çözümleyicisi** (varsa) → ② LinkedIn/NSosyal → `YTDLP_API_URL` → ③ Cobalt (desteklenen siteler) → ④ `YTDLP_API_URL` → ⑤ **kurulumsuz genel sayfa çözümleyici**: bağlantı doğrudan video/ses dosyasıysa onu verir; HTML sayfaysa `og:video`, `<video>/<source>`, JSON-LD ve sayfadaki `.mp4/.webm/.mp3/.m3u8` bağlantılarını bulup seçenek sunar. HLS (`.m3u8`) akışlar için VLC/ffmpeg yönergesi gösterilir. DRM'li, oturum gerektiren ya da gizlilik/anonimlik korumalı içerikler **aşılmaz**.

**Yetki ve kota (0140):** `arac_medya_indir` yetkisi (varsayılan kapalı) + günlük kota (kişi başı 15, site 200 istek/gün; Site Sahibi aracın içinden değiştirir). Üye kendi çözümleyici adresini (ör. kendi Hugging Face Space'i) şifreli kasaya girerse sistem kotasına sayılmaz.

> ⚠️ **Dürüst not:** YouTube/Instagram/X gibi siteler için bir çözümleyici (Cobalt ya da yt-dlp) gerekir; tarayıcı/Worker tek başına bunu yapamaz. **Ücretsiz ve kurulumsuz yol:** `cloudflare worker/medya-indirici-worker/ytdlp-hf-space/` klasörünü ücretsiz **Hugging Face Space (Docker)** olarak yayınla (aşağıda). YouTube bazı bulut IP'lerini engelleyebilir; çalışmazsa Space'i yeniden başlat ya da farklı bir Cobalt örneği kullan.
> **Yasal:** Yalnızca indirme hakkına sahip olduğun ya da lisansı serbest içerikleri indir.

| Tip | Ad | Değer | Nereden? |
|---|---|---|---|
| Variable | `SUPABASE_URL` | `https://<proje-ref>.supabase.co` | Bölüm 2.2 |
| Variable | `SUPABASE_ANON_KEY` | **Publishable key** (`sb_publishable_…`) | Bölüm 2.2 |
| Variable *(ops.)* | `YTDLP_API_URL` | `https://<kullanici>-<space>.hf.space/` | Aşağıdaki Hugging Face Space kurulumu |
| **Secret** *(ops.)* | `YTDLP_API_KEY` | Space'teki `API_KEY` ile **aynı** değer | Kendi ürettiğin uzun rastgele değer (Bölüm 2.4) |
| Variable *(ops.)* | `COBALT_API_URL` | örn. `https://cobalt.siteadresin.com` | Kendi/başkasının izin verdiği Cobalt örneği (isteğe bağlı) |
| **Secret** *(ops.)* | `COBALT_API_KEY` | Cobalt anahtarı | Yalnızca Cobalt zorunlu kılıyorsa |
| Variable *(ops.)* | `MEDYA_ORIGINLERI` | `https://siteadresin.com` (virgülle çoklu) | Kendi alan adını kullanıyorsan şart |

> **Hiçbir değer girmesen de** Worker çalışır: yalnızca kurulumsuz genel sayfa çözümleyiciyle (doğrudan medya bağlantıları ve açık `<video>` içeren sayfalar).

**Hugging Face Space kurulumu (ücretsiz, tarayıcıdan, Docker kurulumu yok):**
1. [huggingface.co](https://huggingface.co) → hesap aç → **New Space** → **SDK: Docker → Blank** → Public.
2. `cloudflare worker/medya-indirici-worker/ytdlp-hf-space/` içindeki 4 dosyayı (`README.md`, `Dockerfile`, `app.py`, `requirements.txt`) Space'e yükle (Files → Add file). Hugging Face bulutta derler.
3. Space → **Settings → Variables and secrets → New secret**: `API_KEY` = uzun rastgele değer.
4. Adres: `https://<kullanici>-<space-adi>.hf.space` → Worker'a `YTDLP_API_URL` (sonunda `/`) ve `YTDLP_API_KEY` olarak gir. Ücretsiz Space boştayken uyur (ilk istek ~30 sn).
Aynı Space'i **üyeler kendi hesaplarında** da kurup kendi adreslerini araçta “Kendi çözümleyicim” olarak girebilir.

#### Render.com ile kurulum (ücretsiz Docker Web Service) — Hugging Face yerine/yanında

Aynı klasör (`ytdlp-hf-space/`) Render'da da çalışır. **İki ayrı Render servisi** olabilir (ikisi de ücretsiz): **(A) yt-dlp + LibreOffice servisi** (bu klasör) ve **(B) Cobalt** (hazır `ghcr.io/imputnet/cobalt` imajı; isteğe bağlı).

**(A) yt-dlp + belge dönüştürme servisi**
1. Render → **New → Web Service** → deponu bağla (GitHub) → **Language: Docker**.
2. **Root Directory:** `cloudflare worker/medya-indirici-worker/ytdlp-hf-space` · **Dockerfile Path:** `./Dockerfile` · **Instance Type: Free**.
3. **Docker Command** (Dockerfile'daki komutu ezmek istersen; boş bırakırsan Dockerfile'ınki kullanılır):
   `python3 -m uvicorn app:app --host 0.0.0.0 --port 7860`
4. **Environment Variables:**

| Ad | Değer | Not |
|---|---|---|
| `API_KEY` | uzun rastgele değer (Bölüm 2.4) | Worker'daki `YTDLP_API_KEY` ve `BELGE_API_KEY` ile **aynı** olmalı |
| `PORT` | `7860` | Docker Command'da 7860 yazdığın için Render'a bu portu söyler |

5. **Deploy**. Adres: `https://<servis-adi>.onrender.com` → Worker'a `YTDLP_API_URL` (örn. `https://<servis-adi>.onrender.com/`) ve `BELGE_API_URL` (sonda `/` olmadan) olarak gir; `YTDLP_API_KEY` / `BELGE_API_KEY` = yukarıdaki `API_KEY`.
6. **Doğrulama:** tarayıcıda `https://<servis-adi>.onrender.com/saglik` → `{"durum":"hazir", "yt_dlp":"…", "deno":true, "ffmpeg":true, "soffice":true}` görmelisin. `deno`/`ffmpeg`/`soffice` `false` ise imaj eski: **Manual Deploy → Clear build cache & deploy**.

**(B) Cobalt (isteğe bağlı, Render'da)** — Render'da imaj olarak `ghcr.io/imputnet/cobalt:11` (Docker Hub/ghcr "Existing image"). Environment:

| Ad | Değer |
|---|---|
| `API_URL` | `https://<cobalt-servisi>.onrender.com` (kendi adresi, sonda `/` yok) |
| `API_AUTH_REQUIRED` | **`0`** (en kolay) — Worker anahtar göndermeden kullanır |

> ⚠️ **Cobalt'ta `API_KEY` diye bir değişken YOKTUR** (girsen de yok sayılır). `API_AUTH_REQUIRED=1` yaparsan Cobalt her isteği reddeder ve araç “oturum gerekiyor” gibi yanlış hatalar gösterir. Anahtarlı kullanmak istersen: Render → **Secret Files** → `keys.json` = `{"<UUIDv4>": {"name": "worker", "limit": 60}}`; `API_KEY_URL=file:///etc/secrets/keys.json`; aynı UUID'yi Worker'a **Secret `COBALT_API_KEY`** olarak gir; Worker'a `COBALT_API_URL` = Cobalt adresi.

**Render'a özgü notlar**
- Ücretsiz servis **15 dk** kullanılmayınca uyur; ilk istek **30–60 sn** sürer (araç “servis uyanıyor” diye bekler). Aylık 750 saat ücretsiz süre vardır; iki servis aynı anda 7/24 açık kalamaz — yoğun olmayan servisleri uyutmak normal.
- RAM **512 MB**: LibreOffice aynı anda tek dönüşüm yapar (sıraya alır); 60 MB üstü belgeler reddedilir.
- YouTube sık değişir: indirme birden bozulursa Render → servis → **Manual Deploy → Clear build cache & deploy** (en güncel yt-dlp kurulur). Bulut IP'leri bazen YouTube'da “bot” sayılır; o zaman Cobalt'ı dene ya da bekle.
- Hiçbir belge/medya diskte kalıcı tutulmaz; her iş geçici klasörde yapılır ve biter bitmez silinir. Araçlardaki **“Belleği ve sunucuyu temizle”** düğmesi sunucudaki geçici klasörleri hemen siler (`POST /temizle`).
- Sağlık/izleme: **Sistem ve Güvenlik › Sistem Durumu › Render servislerini sına** (yalnızca Site Sahibi).

**Worker kurulumu:** Create Worker → ad **`medya-indirici-worker`** → kod: `cloudflare worker/medya-indirici-worker/worker.js` → Deploy → Variables and Secrets. Adres `assets/js/medya-indir/medya-indir.js` içindeki `WORKER` sabitiyle aynı olmalı. **Kapatma anahtarı:** Worker anahtarları listesinde `medya-indirici-worker`.


### `belge-donusturucu-worker` — Sunucuda (LibreOffice) birebir dönüştürme: Word · Excel · PowerPoint · PDF · ODF · RTF · HTML · TXT · CSV (Araçlar › PDF & Belge › Dönüştürücü › “Sunucuda (LibreOffice)” yöntemi)

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "belge-donusturucu-worker"` satırı (adres `https://belge-donusturucu-worker.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et. Ayrıca şu dosya(lar)da adres sabit yazılıdır, birlikte güncelle: `assets/js/donusturucu/sunucu-donustur.js (BELGE_WORKER)`.

**Ne yapar?** Eski `.ppt` (ve istenirse `.pptx`) sunumları **LibreOffice** (açık kaynak) ile gerçekten açıp `.pptx` / `.pdf` olarak yeniden yazar; slayt sayfaları, şekiller, resimler, yazı tipleri ve tablolar korunur. Tarayıcı `.ppt` ikili biçiminden yalnızca düz metin okuyabildiği için bu mod olmadan eski `.ppt` dosyaları “sadece yazı” olarak döner. Bu mod **yalnızca kullanıcı kutuyu işaretlerse** çalışır; dosya Worker'da saklanmaz, Space'te işlem süresince geçici klasördedir ve hemen silinir. **Kayıt tutmaz.**

**Yetki ve kota (0141):** Dönüştürücü yetkisi + günlük kota (kişi başı 20, site 300 adet/gün). Site Sahibi: **Yetki Ayarları › 🎧 Medya Kotaları**. Açma/kapama: **Sistem Yedek › Worker anahtarları › `belge-donusturucu-worker`**.

| Tip | Ad | Değer | Nereden? |
|---|---|---|---|
| Variable | `SUPABASE_URL` | `https://<proje-ref>.supabase.co` | Bölüm 2.2 |
| Variable | `SUPABASE_ANON_KEY` | **Publishable key** (`sb_publishable_…`) | Bölüm 2.2 |
| Variable | `BELGE_API_URL` | `https://<servis>.onrender.com` **veya** `https://<kullanici>-<space>.hf.space` | **medya-indirici-worker ile aynı servis** (Render ya da Hugging Face; LibreOffice onun içinde) |
| **Secret** | `BELGE_API_KEY` | Space'teki `API_KEY` ile **aynı** değer | medya-indirici-worker ile aynı anahtar |
| Variable *(ops.)* | `BELGE_ORIGINLERI` | `https://siteadresin.com` | Kendi alan adını kullanıyorsan |
| Variable *(ops.)* | `META_MAX_MB` | `100` *(varsayılan; boş bırakabilirsin)* | Yalnızca **Metadata Temizleyici › Sunucuda derin temizlik** dosya sınırı (MB). Aşağıdaki not |

**Metadata Temizleyici — "Sunucuda derin temizlik" modu (tur 13):** aynı Worker + aynı servis kullanılır; yeni secret ZORUNLU değil. Yapılacaklar: (1) Space/Render servisinin **`app.py`, `meta_derin.py`, `Dockerfile`, `requirements.txt`** dosyalarını güncelle ve yeniden derle (pikepdf eklendi). (2) `belge-donusturucu-worker` kodunu güncelle ve Deploy et. Mod yalnızca sunucu aracı yetkisi olan rollerde görünür; dosya işlem bitince sunucudan (bellek + disk) silinir. **Rasterize** modu tamamen tarayıcıdadır, sunucu gerekmez.

**`META_MAX_MB` (dosya boyutu sınırı) — varsayılan 100 MB, hiçbir şey eklemezsen otomatik 100 olur.** Değiştirmek istersen **üç adım**: (1) **Cloudflare** › Workers › `belge-donusturucu-worker` › Settings › **Variables and Secrets** › Add › Type *Text* › Name `META_MAX_MB` › Value (örn. `100`) › Deploy. (2) **Render** › servisin › **Environment** › Add Environment Variable › `META_MAX_MB` = aynı sayı › Save (servis yeniden başlar) — **Hugging Face Space** kullanıyorsan: Space › **Settings** › **Variables and secrets** › *New variable* › `META_MAX_MB` = aynı sayı. (3) Siteyi de aynı sınıra getirmek için `assets/js/donusturucu/sunucu-donustur.js` içindeki `META_MAX = 100 * 1024 * 1024` satırındaki `100`'ü aynı sayı yap. Üçü **aynı** olmalı; biri küçükse en küçüğü geçerli olur. **Varsayılan neden 150 değil 100?** Çünkü Cloudflare'in ücretsiz/Pro planında tek istek gövdesi en çok 100 MB'dır; 150 yazsan bile 100 MB'ın üstü Worker'dan geçmez. Sitedeki istemci kodu da `assets/js/donusturucu/sunucu-donustur.js` içindeki `META_MAX` ile aynı sınırı denetler; sayıyı artırırsan oradaki `100` değerini de aynı yap. **Dürüst sınırlar:** Cloudflare Free/Pro planında bir istek en çok **100 MB** gövde alır; bu yüzden 100'ün üstü Worker üzerinden zaten geçmez. Render ücretsiz planı **512 MB RAM** verir; PDF işlenirken bellek kullanımı dosya boyutunun birkaç katı olabilir, büyük dosyada servis çökebilir. 100 MB'ın üstü için tek çözüm: ücretli Render planı **ve** Cloudflare Business/Enterprise ya da dosyayı sunucuya doğrudan (Worker'sız) yüklemek — bu, JWT/yetki/kota kontrolünü atlatacağı için bilerek yapılmadı.

**Yöntem seçimi:** Dönüştürücüde kullanıcı **💻 Tarayıcıda** (dosya cihazdan çıkmaz; düzen birebir olmayabilir) ya da **🖥️ Sunucuda (LibreOffice)** (en sadık; dosya yalnızca o işlem için gönderilir, saklanmaz, kota düşer) yöntemini açıkça seçer. Sunucu desteği: Word/ODT/RTF/HTML/TXT ⇄ PDF ve birbirleri, Excel/ODS/CSV ⇄ PDF ve birbirleri, PowerPoint/ODP ⇄ PDF ve birbirleri, PDF → Word/ODT/RTF/HTML/PowerPoint/ODP. (PDF → düz metin ve çapraz aileler — Word→Excel gibi — anlamsız olduğundan yoktur; PDF→TXT tarayıcı yöntemindedir.) **Belleği ve Sunucuyu Sıfırla** düğmesi `POST /temizle` ile sunucudaki geçici klasörleri anında sildirir. Sağlık: `GET /saglik`.

**Kurulum:** (1) Servisin `Dockerfile` ve `app.py` dosyalarını bu sürümle **güncelle** (LibreOffice eklendi; ilk derleme ~10 dk). (2) Cloudflare → Workers → Create → adı **`belge-donusturucu-worker`** → `cloudflare worker/belge-donusturucu-worker/worker.js` içeriğini yapıştır → yukarıdaki değişkenleri ekle → Deploy. (3) Worker adresi farklıysa `assets/js/donusturucu/sunucu-donustur.js` içindeki `BELGE_WORKER` sabitini düzelt.

### `turnstile-dogrulama-worker` — Bot Kalkanı ön doğrulaması (Sistem ve Güvenlik › Turnstile Güvenliği)

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "turnstile-dogrulama-worker"` satırı (adres `https://turnstile-dogrulama-worker.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et.

**Ne yapar?** Yalnızca **Bot Kalkanı AÇIKKEN** çağrılır (varsayılan KAPALI → normal ziyaretlerde bu Worker'a hiç istek gitmez). Ziyaretçinin tarayıcısındaki Turnstile kutusunun verdiği belirteci (token) Cloudflare'in `siteverify` uç noktasında doğrular ve `{ "ok": true }` ya da `{ "ok": false }` döner. Ayrıca `GET /saglik` ile **Sistem Durumu › Turnstile sınaması** için sağlık yanıtı verir (`secret_tanimli`, `yonetim_hazir`; secret'ların değeri ASLA dönmez).

**İkinci görev — Supabase captcha eşitleme:** Giriş/kayıt doğrulamasını Supabase kendisi yapar (girişlerde bu Worker'a **0 istek** gider). Kontrol Merkezi'nde (Turnstile Güvenliği) koruma açılıp kapanınca ya da zamanlanmış UTC saati gelince bu Worker, **Supabase Management API** ile Supabase'in *Attack Protection › Captcha* ayarını (`security_captcha_enabled`) otomatik açar/kapatır. Böylece istemci ile Supabase aynı anda aynı durumda olur. (Not: Management API'deki gerçek alan adı `security_captcha_enabled`'dır; `captcha_enabled` diye bir alan yoktur.)

**Önemli ayrım — iki ayrı Secret Key yeri var:**
- **Bu Worker'daki `TURNSTILE_SECRET`** → yalnızca **Bot Kalkanı** için.
- **Supabase › Authentication › Attack Protection › Captcha** (Provider: Turnstile, Captcha secret) → **giriş / kayıt / şifre sıfırlama** doğrulaması için. Aynı widget'ın aynı Secret Key'ini orada da girersin; ikisi birbirinden bağımsız çalışır.

| Tip | Ad | Değer | Nereden? |
|---|---|---|---|
| **Secret** | `TURNSTILE_SECRET` | Turnstile widget'ının **Secret Key**'i (`0x4AAA…` ile başlar) | Cloudflare Dashboard › sol menü **Turnstile** › sitende kullandığın widget'a tıkla › **Settings** (Ayarlar) › **Secret key** (gizliyse **Reveal** / unuttuysan **Rotate secret key**). Bu değeri Worker'a **Secret** olarak gir. |
| **Secret** | `SUPABASE_MANAGEMENT_TOKEN` | `sbp_…` ile başlayan **kişisel erişim belirteci** | Supabase Dashboard › sağ üst **hesap simgesi › Account Preferences › Access Tokens › Generate new token** (ad: `turnstile-worker`). Değer **yalnızca bir kez** gösterilir, hemen kopyala. ⚠ Bu belirteç hesabındaki **tüm projelere** yetkilidir (Supabase şimdilik proje-bazlı kısıtlama sunmaz): yalnızca Worker Secret'ına gir, hiçbir yere (kod, sohbet, ekran görüntüsü) yapıştırma; sızarsa Access Tokens sayfasından hemen **Revoke** et. |
| **Secret** | `SUPABASE_PROJECT_REF` | Proje referansı (20 harf/rakam; ör. `abcdefghijklmnopqrst`) | Supabase › projen › **Project Settings › General › Reference ID**. (Proje adresindeki `https://<ref>.supabase.co` kısmıdır.) |
| **Secret** | `SUPABASE_URL` | `https://<ref>.supabase.co` | Supabase › **Project Settings › Data API › Project URL** (sonunda `/` olmasın). |
| **Secret** | `SUPABASE_ANON_KEY` | **Publishable key** (`sb_publishable_…`) | Supabase › **Project Settings › API Keys › Publishable key**. Worker bunu yalnızca (1) gelen kullanıcı JWT'sini doğrulamak ve (2) herkese açık durum RPC'sini okumak için kullanır. **Secret key'i (`sb_secret_…`) bu Worker'a VERME.** |

İzinli adresler kodun başındaki `IZINLI_ORIGINLER` / `IZINLI_HOSTLAR` listesindedir; **`https://abdullah-eymen-asru.pages.dev` ve tüm Cloudflare Pages önizleme/dal alt alanları (`https://<ön ek>.abdullah-eymen-asru.pages.dev`)** kodda zaten kabul edilir. Kendi alan adın farklıysa orayı düzenle.

**4 güvenlik kilidi (kodda uygulanır)**
1. `SUPABASE_MANAGEMENT_TOKEN` ve `SUPABASE_PROJECT_REF` kodda/repoda **yoktur**; yalnızca Cloudflare **Secret**'ında durur.
2. Yönetim uç noktası (`/supabase-captcha`) gelen **Supabase JWT**'sini ister; yetki, Worker'ın kendi iddiasına değil **veritabanına** dayanır: JWT ile `turnstile_ayar_getir()` çağrılır, kişi Site Sahibi/Admin değilse **403** döner. Oturum yoksa/geçersizse 401.
3. Sıkı CORS: yalnızca izinli siteler (origin'siz ya da izinsiz istek yönetim uçlarında 403). Hız sınırı: IP başına dakikada 12 yönetim isteği.
4. Ham hata/token ASLA dışarı verilmez; yalnızca kısa kodlar döner (`yonetim_yetki`, `proje_yok`, `captcha_ayari_eksik` …).

**Adım adım kurulum**
1. Cloudflare → **Workers & Pages → Create → Create Worker** → ad: **`turnstile-dogrulama-worker`** → **Deploy**.
2. **Edit code** → varsayılan kodu sil → `cloudflare worker/turnstile-dogrulama-worker/worker.js` dosyasının **tamamını** yapıştır → **Deploy**.
3. Worker › **Settings › Variables and Secrets › Add** → Type: **Secret** olarak sırayla **beş** değişkeni ekle: `TURNSTILE_SECRET`, `SUPABASE_MANAGEMENT_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` (değerler yukarıdaki tabloda) → **Deploy**. (Secret eklemek yeni deploy tetikler; değişiklik bitince "Deploy" düğmesine bastığından emin ol.) Yalnızca Bot Kalkanı'nı kullanacaksan sadece `TURNSTILE_SECRET` yeterlidir; Supabase eşitlemesi için diğer dördü de gerekir.
3b. *(İsteğe bağlı ama zamanlanmış UTC saatiyle otomatik açma/kapama için gerekli)* Worker › **Settings › Triggers › Cron Triggers › Add** → `*/5 * * * *` (her 5 dakika; günde ~288 çağrı, ücretsiz plan 100.000). Cron eklemezsen eşitleme yalnızca panelde **Kaydet** ya da **Şimdi Eşitle**'ye bastığında yapılır; zamanlanmış saat gelince Supabase kendiliğinden değişmez.
4. **Turnstile widget'ının Hostname listesine** iki adresi de ekle: `abdullah-eymen-asru.github.io` ve `abdullah-eymen-asru.pages.dev` (Turnstile › widget › Settings › Hostname Management). Eksikse Site Key "alan adına izinli değil" (hata 110200) der.
5. Worker adresini kopyala: `https://turnstile-dogrulama-worker.<hesap-alt-alanın>.workers.dev` (bu projede alt alan adı `aeymena`; kendi hesabında Workers & Pages › sağdaki "Subdomain" kısmında yazar).

**`_config.yml` içindeki `turnstile_worker_url` alanına bağlama**
1. Repoda `_config.yml` dosyasını aç, şu satırı bul: `turnstile_worker_url: ""`
2. Adresi **tırnak içinde, sonunda `/` olmadan** yaz:
   ```yaml
   turnstile_worker_url: "https://turnstile-dogrulama-worker.aeymena.workers.dev"
   ```
3. Aynı dosyada `turnstile_sitekey` de dolu olmalı (herkese açık **Site Key**, Secret DEĞİL; aynı widget sayfasında yazar).
4. Commit → push. GitHub Pages / Cloudflare Pages yeniden yayınlar (yaklaşık 10 dk). Bu adres sayfaya `<meta name="turnstile-worker">` olarak basılır; Bot Kalkanı ve Sistem Durumu sınaması oradan okur.
5. `_config.yml` değişince Jekyll'in yeniden derlenmesi gerekir; yerel `jekyll serve` açıksa durdurup yeniden başlat.

**Doğrulama (3 yol)**
1. Tarayıcıda `https://turnstile-dogrulama-worker.<hesap>.workers.dev/saglik` → `{"ok":true,"ad":"turnstile-dogrulama-worker","secret_tanimli":true,"yonetim_hazir":true}` görmelisin. `secret_tanimli:false` ise `TURNSTILE_SECRET` eksik; `yonetim_hazir:false` ise Supabase eşitlemesinin dört secret'ından biri eksik/hatalı. `/saglik` yoksa (404/405) eski kodu yapıştırmışsın; güncel `worker.js`'i yeniden deploy et.
2. **Sistem ve Güvenlik › Sistem Durumu › Cloudflare Turnstile › "Turnstile'ı sına"** → üç satır yeşil olmalı (veritabanı · Worker · betik + Site Key). Kırmızı satırda ne yapacağın yazar.
3. **Sistem ve Güvenlik › Turnstile Güvenliği** panelinde Bot Kalkanı'nı açmadan önce (1) ve (2) yeşil olsun; ilk denemeyi gizli pencerede yap.

**SQL (Supabase SQL Editor, sırayla):** `0157_turnstile_merkezi_yonetim.sql` → `0158_worker_gizli_uye_kapisi.sql` → `0159_turnstile_olay_gecmisi.sql` → `0160_turnstile_gecmis_kalkan_modu_oturumlar.sql` → `0161_alan_bazli_kalkan_kvkk_gecmis_hareketsizlik.sql` (hepsi tekrar çalıştırılabilir; 0160 geçmiş silme hatasını düzeltir, Bot Kalkanı modunu ve Açık Oturumlar ayrıntılarını ekler; **0161** alan bazlı Bot Kalkanı, KVKK uyumlu geçmiş, eksik Worker satırları ve hareketsizlik ayarını ekler).

**Panelden eşitleme kontrolü:** Sistem ve Güvenlik › Turnstile Güvenliği › **Supabase eşitleme** bölümünü aç → *"Supabase captcha şu an AÇIK · Kontrol Merkezi'ne göre AÇIK olmalı · ✓ eşleşiyor"* görmelisin. Eşleşmiyorsa **Şimdi Eşitle**'ye bas; hata kodu Türkçe açıklanır.

**Kod içinde değiştirilecekler (fork edenler):** `worker.js` başındaki `IZINLI_ORIGINLER` ve `IZINLI_HOSTLAR` listelerine kendi site adreslerini yaz.

**Sık hatalar:** `{"ok":false,"hata":"yapilandirma"}` → `TURNSTILE_SECRET` yok · `"yonetim_yapilandirma"` (503) → Supabase eşitleme secret'larından biri yok · `"yonetim_yetki"` → Management token geçersiz/iptal · `"proje_yok"` → `SUPABASE_PROJECT_REF` yanlış · `"captcha_ayari_eksik"` → Supabase captcha ayarını reddetti (Attack Protection'da sağlayıcıyı bir kez elle Turnstile yapıp secret gir) · `"yetkisiz"` (403) → hesap Site Sahibi/Admin değil · `"sure_doldu"` → token süresi dolmuş/ikinci kez kullanılmış · `"origin"` → site adresi `IZINLI_ORIGINLER`'de yok · `"host"` → widget başka bir alan adı için üretilmiş · `"cok_istek"` → dakikada 30 istek sınırı · `"ulasilamadi"` → Cloudflare siteverify'a ulaşılamadı (Bot Kalkanı'nın "Siteye izin ver / Engelle" ayarı devreye girer).

---

#### Gatekeeper (Pages Function) günlük sınırı
1. Supabase SQL Editor'da `0144_gatekeeper_gunluk_limit.sql` dosyasını çalıştır.
2. Cloudflare Pages › Settings › Variables: `GK_LIMIT_URL` = sistem-yedek-worker adresin (örn. `https://sistem-yedek-worker.<hesap>.workers.dev`) → Pages'i yeniden dağıt.
3. Yedeklerim ve verilerim › Worker anahtarları › Gatekeeper satırına günlük sınır yaz.
- Sınır aşılınca Function **kendini atlar** (istekleri işlemeden geçirir). Pages Function workers.dev ile kesilemediği için istek yine kotaya sayılır ve kilitli sayfalar o süre **herkese açık** kalır. Kullanım analitiği 1–5 dk geriden gelir.

### `gundem-360-worker` — Gündem 360 RSS toplu geçidi (Araçlar › Gündem 360) + Cloudflare Secret tanımlama kılavuzu

> 📍 **Bu Worker'ın adı/adresi nerede tutulur?** `assets/js/core/worker-envanteri.js` › `WORKERLAR` içindeki `ad: "gundem-360-worker"` satırı (adres `https://gundem-360-worker.aeymena.workers.dev` olarak buradan türetilir; hesap alt alanı `HESAP_ALT_ALAN`). Adres/ad ileride değişirse **önce bu dosyayı** kontrol et. Gündem 360 istemcisi adresi yalnızca `workerUrl()` ile bu envanterden alır; **başka hiçbir dosyada sabit adres yoktur**.

**Ne yapar?** Seçili TÜM RSS kaynaklarını tek `POST /batch` isteğiyle çeker (1 Worker isteği), Cloudflare Edge Cache'te tutar; içerik saklamaz. Kullanıcı tercihleri/okuma listesi Supabase'dedir (migration `0176_gundem_kullanici_verisi_ve_yedek.sql`; 0175'ten SONRA çalıştırılır). Ayrıntı: [Gündem 360 rehberi](./11-gundem-360.md).

| Tip | Ad | Zorunlu? | Değer / nereden? |
|---|---|---|---|
| **Secret** | `SUPABASE_URL` | Hayır (varsayılan kodda) | `https://<ref>.supabase.co` — Supabase › Project Settings › Data API › Project URL |
| **Secret** | `SUPABASE_ANON_KEY` | Hayır (varsayılan kodda) | **Publishable key** (`sb_publishable_…`) — Supabase › Project Settings › API Keys |

Worker bunları yalnızca (1) gelen kullanıcı JWT'sini doğrulamak ve (2) `gundem_yetkisi_var_mi` / `gundem_calisma_durumu` RPC'lerini çağırmak için kullanır. **Service-role anahtarı ASLA verilmez.**

#### Cloudflare Secret nasıl tanımlanır? (Wrangler CLI)
```bash
cd "cloudflare worker/gundem-360-worker"
npx wrangler login                          # tarayıcıdan bir kez yetkilendir
npx wrangler secret put SUPABASE_URL        # istemde değeri yapıştır (ekranda görünmez)
npx wrangler secret put SUPABASE_ANON_KEY
npx wrangler secret list                    # yalnızca AD'ları listeler, değerleri göstermez
npx wrangler deploy
```
Secret'ı silmek: `npx wrangler secret delete SUPABASE_ANON_KEY`. Secret'lar `wrangler.toml`'a veya Git'e **yazılmaz**; yalnızca gizli olmayan değerler `[vars]` altında durabilir.

#### Dashboard ile
1. Cloudflare Dashboard › **Workers & Pages** › `gundem-360-worker` › **Settings** › **Variables and Secrets**.
2. **Add** › Tip: **Secret** › Ad: `SUPABASE_URL` › Değer › **Deploy**. Aynısını `SUPABASE_ANON_KEY` için yap.
3. Tip **Text** düz metindir (görünür); anahtarlar için her zaman **Secret** seç.

#### Worker binding'leri ve güvenlik notları
- Secret'lar koda `env.SUPABASE_URL` / `env.SUPABASE_ANON_KEY` olarak **binding** biçiminde gelir; bu Worker KV/R2/D1 binding'i kullanmaz. Edge Cache `caches.default` ile yapılır (binding gerekmez).
- Secret değerleri girildikten sonra Dashboard'da geri okunamaz; kaybedersen yenisini tanımla.
- Anon anahtarı zaten herkese açıktır (RLS korur); yine de ayrı tanımlamak, projeyi değiştirdiğinde kodu düzenlemeden geçiş sağlar.
- Sızıntı şüphesinde: Supabase'de anahtarı yenile → `wrangler secret put` ile güncelle.
- Worker sağlığı: Sistem Durumu › Gündem 360 ve `GET /saglik` (yalnızca "tanımlı mı" bayrakları döner).

## 5. Cloudflare Pages ayarları

Siteyi Cloudflare Pages'e bağladığında (**Workers & Pages → Create → Pages → Connect to Git**) ayarlar iki yerde durur: **Build** ve **Variables and secrets**. Pages ayarlarına sonradan:
**Workers & Pages → proje adın → Settings**'ten ulaşırsın.

### 5.1 Build ayarları (Settings → Build)

| Ayar | Girilecek değer |
|---|---|
| **Git repository** | Site reposu (`kullaniciadin/kullaniciadin.github.io`) |
| **Build command** | `bundle install && bundle exec jekyll build --config _config.yml,_config_cloudflare.yml` |
| **Build output** (directory) | `_site` |
| **Root directory** | **Boş bırak** (repo kökü) |
| **Build comments** | Enabled (isteğe bağlı; PR'lara build durumu yorumu ekler) |
| **Production branch** | `main` |
| **Automatic deployments** | Enabled (`main`'e her push'ta otomatik yayın) |
| **Build watch paths** | Include paths: `*` (her dosya değişimi build tetikler) |
| **Build cache** | Enabled (build'i hızlandırır; garip bir hata alırsan **Clear Cache** deneyebilirsin) |
| **Build system version** | **Version 3** |

> `_config_cloudflare.yml` dosyası, `_config.yml`'in üzerine **sadece Cloudflare'e özel** değerleri (Analytics ID) yazar. İki dosya virgülle, **boşluksuz** ve bu sırayla yazılmalı.

### 5.2 Variables and secrets (Settings → Variables and secrets)

Pages projesine **iki ayrı grup** değişken girilir: (A) build kodlaması için
üç Text değişkeni, (B) Kasa / Erişim Kalkanı uç katmanı için altı değişken.
Hepsi aynı yerde durur: **Workers & Pages → proje adın → Settings →
Variables and secrets**.

> 📌 **Production ve Preview ayrı ortamlardır.** Aşağıdaki değişkenleri **hem
> Production hem Preview** için gir; yalnızca birine eklersen diğer ortamda
> değişken yokmuş gibi davranılır.

#### A) Build kodlaması (her kurulumda gerekli)

Jekyll build'i Türkçe karakterli dosyalarda "invalid byte sequence" /
"US-ASCII" gibi kodlama hataları verebilir. Bunu önlemek için **üç Text
değişkeni** ekle (Type: **Text**):

| Type | Name | Value |
|---|---|---|
| Text | `LANG` | `C.UTF-8` |
| Text | `LANGUAGE` | `C.UTF-8` |
| Text | `LC_ALL` | `C.UTF-8` |

- Bunlar **gizli değil**, kodlama ayarıdır; Secret yapma, Text olsun.

#### B) Kasa / Erişim Kalkanı uç katmanı (`functions/_middleware.js`)

`pages.dev` adresindeki kilidi (Panel → Yetki Ayarları → Erişim Kalkanı)
**sunucu tarafında** da uygulayan Pages Functions katmanını kuruyorsan şu
değişkenleri gir. Kurmayacaksan bu bölümü atla; yalnızca tarayıcıda çalışan
`gatekeeper.js` perdesi kullanılır.

| Ad | Tür | Değer |
|---|---|---|
| `SUPABASE_URL` | Text | `https://<proje-ref>.supabase.co` (Bölüm 2.2) |
| `SUPABASE_ANON_KEY` | Text | Supabase → Project Settings → API Keys → **Publishable key** (`sb_publishable_…`) (gizli değil; Secret key **ASLA**) |
| `GK_COOKIE_SECRET` | **Secret** | En az 32 karakter rastgele. Üretmek için: `openssl rand -base64 48` (Bölüm 2.4) |
| `GK_COOKIE_DAKIKA` | Text, opsiyonel | Cookie ömrü, varsayılan `15` (1–120) |
| `GK_AYAR_TTL_SN` | Text, opsiyonel | `site_ayarlari` önbellek süresi (sn), varsayılan `30` (5–300) |
| `GK_HATA_KILIT` | Text, opsiyonel | `1` yaparsan: ayarlar okunamazsa **ve** bilinen son ayar yoksa siteyi kilitle. Varsayılan: açık kal (`gatekeeper.js` ile aynı ilke) |

**Önemli notlar**

- **`GK_COOKIE_SECRET` neden gerekli?** Cookie'nin sahte üretilememesi için
  imzalanması şart. Değerini değiştirmek **tüm cookie'leri anında iptal eder**
  (acil durdurma olarak da kullanılabilir). Yetkili kullanıcılar için kilit
  sayfası işlemi sessizce tekrarlar; yani değiştirmek veri kaybettirmez.
- **Anahtar türleri:** `SUPABASE_ANON_KEY` olarak yalnızca **Publishable key**
  gir. Secret key bu projeye hiçbir koşulda yazılmaz.
  Parola/imza niteliğindeki `GK_COOKIE_SECRET` mutlaka **Secret** olmalı.
- **Yetkili geçiş nasıl çalışır?** Oturum tarayıcının `localStorage`'ında
  durur, sayfa isteğiyle sunucuya gitmez. Bu yüzden kilit sayfası
  (`/_gk/el-sikisma.js`) sitenin kendi `supabase-client.js`'iyle oturumu alır,
  JWT'yi `POST /_gk/oturum`'a gönderir; uç katman JWT'yi Supabase'in
  `gk_bypass_var_mi()` RPC'siyle doğrular (**yetki kararı veritabanında
  kalır**: owner / askıda olmayan admin / izinli roller). Olumluysa
  `HttpOnly; Secure; SameSite=Lax; Path=/` (`__Host-gk`), HMAC imzalı,
  varsayılan **15 dk** ömürlü cookie verilir; sonrasında cookie yerelde
  doğrulanır. Süre dolunca kilit sayfası aynı işlemi sessizce tekrarlar.
- **Rotaya bağlı varlıklar:** `/assets/cv/*` → `/cv`, `/feed.xml` ve
  `/rss.xml` → `/blog`. Alan adı komple kilitliyken bunlar ve diğer tüm
  görsel/pdf/feed dosyaları da **403** döner. Listeyi `_middleware.js`
  içindeki `VARLIK_ROTALARI` ve `ACIK_VARLIK_*` sabitlerinden düzenlersin.
- **Dosya yeri:** `functions/_middleware.js` → repo **kökündeki** `functions/`
  klasörüne (Cloudflare Git entegrasyonu bu klasörü otomatik bulur; Jekyll
  build komutunu değiştirmene gerek yok). İstersen `tests/edge-kasa.test.mjs`
  → `tests/`. Kurulumun tüm adımları paketteki `KURULUM-KASA.md` dosyasında.

#### Genel notlar

- Değişken ekledikten/değiştirdikten sonra **yeni bir deploy** gerekir; mevcut
  yayın eski değerlerle çalışmaya devam eder.
- **Bindings** bölümüne yukarıdaki değişkenler için bir şey eklemene gerek
  yok; `KURULUM-KASA.md` ayrıca bir binding isterse orayı izle.
- Pages'te **Secret key ya da başka bir yetkili anahtar girmezsin.**
  Build'e gömülen her şey zaten herkese açıktır. Pages'e giren tek gerçek
  sır `GK_COOKIE_SECRET`'tır ve yalnızca sunucu tarafı uç katman tarafından
  okunur, siteye gömülmez; diğer gizli değerler yalnızca Worker'larda ya da
  GitHub Actions secret'larında durur.

### 5.3 Deploy Hook (zamanlanmış yazılar için)

Gelecek tarihli yazıların zamanı gelince otomatik yayınlanması için:

1. Pages projesi → **Settings → Build → Deploy hooks → +** (Add).
2. **Name:** `Deploy Hook URL` (ya da istediğin ad) · **Branch:** `main` → **Save**.
3. Çıkan `https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/...` adresini kopyala (kopyala simgesi var).
4. GitHub → repo → **Settings → Secrets and variables → Actions → New repository secret** → **Name:** `CLOUDFLARE_DEPLOY_HOOK_URL` · **Secret:** kopyaladığın adres.

> Bu adresi bilen herkes sitenin yeniden build'ini tetikleyebilir. Public bir yere yazma. Sızarsa hook'u silip yenisini oluştur.

### 5.4 GitHub Pages (yedek adres) kullanıyorsan

GitHub reposu → **Settings → Pages → Build and deployment → Source: GitHub Actions**. (Proje kendi `github-pages-deploy.yml` workflow'u ile Ruby 3.3 üzerinde build alır.) Bu, Cloudflare ayarlarından bağımsızdır.

---

## 6. GitHub Actions secret'ları

GitHub secret'larının **tek güncel tablosu** (adı, nereden alınacağı, ne işe yaradığı) Site Rehberi'ndedir:
[GitHub secret'ları](./01-site-rehberi.md#github-secretlari). Cloudflare'de değil GitHub'da dururlar:
GitHub → depo → **Settings → Secrets and variables → Actions → New repository secret**.

### 6.1 Hangisi kalmalı, hangisi silinebilir? (güncel site yapısına göre)

Repodaki tüm workflow'lar tarandı (`secrets.*` kullanımları): **tablodaki secret'ların hepsi bir workflow tarafından okunuyor. Silinecek / gereksiz secret yok** (`BAKIM_TOKEN` isteğe bağlıdır). Birini silersen ilgili otomasyon sessizce çalışmaz olur:

| Secret | Silersen ne olur? |
|---|---|
| `CLOUDFLARE_DEPLOY_HOOK_URL` | Zamanlanmış yayın (`zamanlanmis-yayin.yml`) siteyi yeniden build ettiremez; planlı yazılar zamanında görünmez. |
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | Haftalık `supabase-ping.yml` durur; ücretsiz Supabase projesi 7 gün hareketsizlikte **duraklatılabilir**. |
| `ADMIN_DENETIM_FUNCTION_URL` + `ADMIN_DENETIM_CRON_SECRET` | Yönetici denetim kayıtlarının zaman aşımı temizliği çalışmaz. |
| `MESAJ_KALICI_SILME_FUNCTION_URL` + `MESAJ_KALICI_SILME_CRON_SECRET` | Mesajlaşmada süresi dolan kayıtlar kalıcı silinmez. |

Önemli notlar:

- **`SUPABASE_ANON_KEY` GitHub'a EKLENMEZ.** Publishable (eski adıyla anon) anahtar tarayıcıda zaten herkese açık çalışır; bir workflow'un ihtiyacı yok. (Yalnızca Bölüm 4'teki Pages "kasa uç katmanı" kullanıyorsan Cloudflare Pages değişkeni olarak gerekir; o GitHub değil Cloudflare'dedir.)
- Önceki sürümde denenen "Supabase → repo senkronu" kaldırıldı; **ona ait ek secret gerekmez** ve eklediysen silebilirsin (`supabase-senkron.yml` ile birlikte).
- Her `*_CRON_SECRET` değeri, ilgili Supabase Edge Function secret'ıyla **birebir aynı** olmalı; biri değişirse ikisini birlikte güncelle.
- `SUPABASE_SERVICE_ROLE_KEY` çok güçlüdür: yalnızca GitHub secret'ı olarak dursun, hiçbir dosyaya/commit'e yazma.
- Secret'ları GitHub arayüzünde **silmek** yerine, emin değilsen önce değeri koru; workflow'lar manuel "Run workflow" ile test edilebilir.

---

## 7. Güvenlik kontrol listesi

Kurulumdan sonra tek tek işaretle:

- [ ] Parola/token/key niteliğindeki her değer **Secret** (panelde `Value encrypted`). Özellikle: `TELEGRAM_BOT_TOKEN`, `WEBHOOK_SHARED_SECRET`, `GIZLI_YOL`, `GITHUB_*`, `R2_*`, `SUPABASE_SERVICE_ROLE_KEY`, `E2EE_KASA_SECRET`, `TWILIO_AUTH_TOKEN`, `GK_COOKIE_SECRET` (Pages).
- [ ] `SUPABASE_SERVICE_ROLE_KEY` hiçbir `.js`/`.md`/`.yml` dosyasında ve hiçbir commit'te yok.
- [ ] `r2-not-ek-worker`'da Secret key yok.
- [ ] `sistem-yedek-worker`'da Secret key yok; varsa `GITHUB_PAT` **salt okunur** (Contents: Read-only) ve içerik yönetimi token'ından ayrı; `can_export_system` yalnızca gerçekten ihtiyacı olan rollerde açık.
- [ ] `akademik-kutuphane-worker`'da `SUPABASE_SERVICE_ROLE_KEY` (Secret key) **Secret** olarak girili; `AKADEMIK_BUCKET` ayrı bir kovaya bağlı; (büyük dosya imzası kullanıyorsan) R2 token'ı yalnızca ilgili kovalara izinli ve kovada `PUT`'a izinli CORS kuralı var.
- [ ] `havastil-worker`'da Secret key yok; `GROQ_API_KEY` **Secret** (Variable değil) ve hiçbir `.js`/`.md` dosyasında ya da commit'te yok; Worker'a koordinat/adres gönderilmiyor (yalnızca sayılar + kodlar).
- [ ] Kasa uç katmanını kurduysan: Pages'te `SUPABASE_ANON_KEY` olarak **Publishable key** var (Secret key değil) ve `GK_COOKIE_SECRET` en az 32 karakterli bir **Secret**; değişkenler hem Production hem Preview'a girildi.
- [ ] İzleme/okuma Worker'larından eski `GITHUB_TOKEN` secret'ı silindi ve GitHub'daki token iptal edildi.
- [ ] R2 API token'ı **sadece kendi kovalarına** izinli.
- [ ] `E2EE_KASA_SECRET` bir parola yöneticisinde yedekli.
- [ ] Her Worker'ın `IZINLI_ORIGINLER` / `ALLOWED_ORIGINS` listesinde **sadece kendi site adreslerin** var.
- [ ] Ekran görüntüsü paylaşırken (destek, sohbet, forum) Variable değerlerini (token, chat id, gizli yol, hesap id) karart. Variable olarak girilmiş gizli bir değer görüntüde okunabilir; böyle bir değeri paylaştıysan **yenile** ve Secret olarak yeniden gir.
- [ ] `turnstile-dogrulama-worker`'da yalnızca `TURNSTILE_SECRET` var ve **Secret** olarak girildi; Site Key (herkese açık) ile Secret Key karıştırılmadı; widget Hostname listesinde hem `github.io` hem `pages.dev` adresi var.
- [ ] Süresi dolan GitHub token'larının yenileme tarihini takvimine yazdın.

---

## 8. Sık karşılaşılan hatalar

| Belirti | Büyük ihtimalle sebep | Çözüm |
|---|---|---|
| Panelde "İzin verilmeyen kaynak" / tarayıcı konsolunda CORS hatası | Site adresin Worker'ın origin listesinde yok | Worker kodundaki `IZINLI_ORIGINLER`/`ALLOWED_ORIGINS`'e adresini ekle (sonunda `/` olmadan, `https://` ile), **Deploy** |
| Worker `401` / `403` döner | Supabase oturumu geçersiz, rol yetersiz, ya da secret yanlış | Çıkış-giriş yap; rolünü kontrol et; `SUPABASE_URL` ve anahtarın **aynı projeye** ait olduğunu doğrula |
| `... is not configured` / `... ayarlanmamış` benzeri mesaj | Bir değişken eksik ya da adı yanlış yazılmış | Bölüm 1 tablosuyla karşılaştır; büyük/küçük harf ve alt çizgi birebir olmalı; Deploy etmeyi unutma |
| Değişkeni ekledim ama etkisi yok | Deploy edilmedi veya yanlış ortama (Production/Preview) eklendi | Settings'te **Production** sekmesinde olduğundan emin ol, Deploy et |
| Dosya yüklerken "R2'ye ulaşılamadı (ağ ya da bucket CORS ayarı)" | R2 kovasında CORS kuralı yok ya da `AllowedOrigins`'te site adresin eksik | “r2-arsiv-worker” bölümü'teki CORS policy JSON'unu kovaya ekle; adreslerin birebir doğru olduğunu kontrol et |
| Dosya imzalı link alınamıyor | `R2_ACCESS_KEY_ID`/`SECRET` yanlış ya da token'ın izni kovana yetmiyor | Yeni R2 API token oluştur, **Object Read & Write** + doğru kova |
| Daha önce yüklenen şifreli dosyalar açılmıyor | `E2EE_KASA_SECRET` değişmiş | Eski değeri geri gir (yedekten). Eski değer kayıpsa o dosyalar kurtarılamaz |
| Telegram mesajı gelmiyor | `webhook_url` sonunda `/GIZLI_YOL` yok, `webhook_secret` farklı, bota `/start` yazılmamış, ya da `aktif = false` | “admin-guvenlik-bildirim-worker” bölümü SQL'ini tekrar çalıştır; Worker → Logs'a bak |
| Giriş/kayıt "captcha verification process failed" / "Güvenlik doğrulaması tamamlanamadı" diyor | Supabase'te Captcha AÇIK ama `_config.yml` `turnstile_sitekey` boş ya da Site Key/Secret farklı widget'lara ait; ya da Turnstile widget'ının Hostname listesinde site adresin yok | Aynı widget'ın Site Key + Secret çiftini kullan, Hostname listesine tüm site adreslerini ekle, deploy et. Acil durumda Supabase'te Captcha'yı kapat |
| Sistem Durumu › Turnstile sınamasında Worker satırı kırmızı ("turnstile_worker_url boş" / "/saglik yok" / "TURNSTILE_SECRET tanımlı değil") | `_config.yml` alanı boş, Worker eski kodla deploy edilmiş ya da Secret eklenmemiş | “turnstile-dogrulama-worker” bölümü: adresi `_config.yml`'e yaz, güncel `worker.js`'i deploy et, `TURNSTILE_SECRET`'i Secret olarak ekle |
| Turnstile sınamasında İstemci satırı kırmızı ("alan adına izinli değil" / "CSP engelledi") | Widget Hostname listesinde adres eksik ya da CSP'de `challenges.cloudflare.com` yok | Hostname'e `github.io` ve `pages.dev` ekle; CSP için `_headers` + `_layouts/default.html` `script-src` |
| Pages build'i "invalid byte sequence in US-ASCII" veya benzeri kodlama hatasıyla düşüyor | `LANG`/`LANGUAGE`/`LC_ALL` yok | Bölüm 5.2'deki üç Text değişkenini ekle, yeniden deploy et |
| Pages build'i `bundle: command not found` / gem hatası | Build command'da `bundle install` yok | Bölüm 5.1'deki komutu **aynen** kullan |
| Build komutu değişikliği etkisiz | Build cache eski | Settings → Build → Build cache → **Clear Cache**, sonra yeniden deploy |
| Kasa kuruldu ama yetkili kullanıcılar (owner/admin) da kilit ekranında kalıyor | `GK_COOKIE_SECRET` eksik ya da 32 karakterden kısa; `SUPABASE_URL` / `SUPABASE_ANON_KEY` o ortama (Production/Preview) girilmemiş | Bölüm 5.2-B tablosunu kontrol et, hem Production hem Preview'a gir, yeniden deploy et |
| Alan adı kilitliyken `/feed.xml`, `/rss.xml`, CV ve görseller `403` dönüyor | Beklenen davranış: rotaya bağlı varlıklar kilitli rotayla birlikte kapanır | Açmak istediğin dosya için `_middleware.js` içindeki `VARLIK_ROTALARI` / `ACIK_VARLIK_*` sabitlerini düzenle (Bölüm 5.2-B) |
| Akademik Kütüphane sekmesi hiç görünmüyor | Migration 0072 uygulanmadı ya da owner Yetki Ayarları'nda rolün için **Akademik Kütüphane**'yi kapattı | 0072'yi çalıştır; Yetki Ayarları matrisinde ilgili rolü aç |
| PDF açılmıyor: "Worker yapılandırması eksik (… AKADEMIK_BUCKET)" | R2 binding adı farklı yazılmış ya da eklenmemiş | “akademik-kutuphane-worker” bölümü adım 5: binding adı **`AKADEMIK_BUCKET`** olmalı, Deploy |
| PDF açılmıyor, konsolda CORS hatası | `IZINLI_ORIGINLER`'de site adresin yok ya da `AKADEMIK_WORKER_URL` yanlış | `worker.js` listesini ve `ortak.js` adresini düzelt |
| PDF açılıyor ama sayfalar çok yavaş yükleniyor | CSP'de `worker-src 'self' blob:` yok → PDF.js ana iş parçacığında çalışıyor | `_layouts/default.html` ve `_headers` CSP'sine `worker-src 'self' blob:;` ekle |
| "Okuyucu motoru yüklenemedi" | jsDelivr/unpkg engelli ya da seçilen PDF.js sürümü bozuk | Owner: ⚙️ Okuyucu motoru kartından bilinen iyi bir sürümü (varsayılan 5.6.205) sabitle |
| Kaydederken "imza yapılandırılmamış" (501) | PDF 90 MB'ın üstünde ve büyük dosya imzası secret'ları girilmemiş | “akademik-kutuphane-worker” bölümü: `ACCOUNT_ID`, `BUCKET_NAME`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` + kova CORS'u |
| Kaydederken 409 "PDF başka bir sekmede güncellenmiş" | Aynı PDF iki yerde düzenlenip biri kaydedildi | Okuyucuyu kapatıp yeniden aç, değişikliklerini tekrar uygula |
| Zamanlanmış yazı yayına çıkmıyor | `CLOUDFLARE_DEPLOY_HOOK_URL` GitHub'da yok ya da hook silinmiş | Bölüm 5.3 |
| Sistem Yedekleme sekmesi görünmüyor | Migration 0074 uygulanmadı ya da owner bu rol için `can_export_system`'i açmadı (varsayılan kapalı) | 0074'ü çalıştır; Yetki Ayarları → 📦 Sistem Yedekleme'den rolü aç |
| Yedekte R2 dosyaları yok / MANIFEST'te "binding yok" | `sistem-yedek-worker`'da `AKADEMIK_BUCKET` / `ARSIV_BUCKET` / `NOT_EK_BUCKET` bağlı değil | “sistem-yedek-worker” bölümü adım 4; `/saglik` çıktısında ilgili kaynak `true` olmalı |
| GitHub zip alınamadı (404 / 502) | Repo özel ve `GITHUB_PAT` yok ya da `GITHUB_OWNER` / `GITHUB_REPO` yanlış | “sistem-yedek-worker” bölümü: salt okunur `GITHUB_PAT` ekle, ad değerlerini kontrol et |
| Dışa aktarma "Geçerli bir dışa aktarma oturumu yok" diyor | Oturum 6 saatten eski ya da yetki işlem sırasında kapatıldı | İşlemi yeniden başlat |

---

[⬅️ README'ye dön](../README.md)

---

## 9. Merkezi Worker & Secret envanteri, KVKK, alan bazlı kalkan, oturum güvenliği

### 9.1 Merkezi envanter — TEK kaynak: `assets/js/core/worker-envanteri.js`
Sistem Durumu (Cloudflare Worker'lar, Anahtarlar ve Bağlantılar, Render, Turnstile), Yedeklerim ve Verilerim › **Worker Anahtarları (Kota Koruması)** ve GitHub/Worker bağlantı adresleri artık **aynı listeyi** okur. Bir Worker eklemek/adını değiştirmek için **yalnızca bu dosyayı** düzenle:
1. `WORKERLAR` dizisine `{ ad, klasor, etiket, tur, saglik, secretlar, ... }` satırı ekle (adres `https://<ad>.aeymena.workers.dev` olarak otomatik türetilir; hesap alt alanın farklıysa dosyadaki `HESAP_ALT_ALAN` değerini değiştir).
2. Yeni Secret kullanıyorsa `SECRETLAR` kataloğuna açıklama + "nereden bulunur" metnini yaz.
3. Veritabanı listesine eklemek için SQL Editor'de `insert into public.worker_anahtarlari (ad, etiket, tur, korumali) values ('yeni-worker','Etiket','worker',false) on conflict (ad) do nothing;` çalıştır (0161 mevcut Worker'ları zaten ekler; eksik olan satır Kota Koruması listesinde "Veritabanında kayıtlı değil" uyarısıyla görünür).
4. Worker'ın `/saglik` ucu **gizli değer döndürmez**; yalnızca her Secret için `true/false` (tanımlı mı) döner. Sistem Durumu bu bilgiyle "eksik Secret" listesini gösterir.
5. Bir Worker Kota Koruması'ndan **kapatılınca** istemciden o Worker'a **0 istek** gider (hem Sistem Durumu sınamaları hem sayfalar); kapalı Worker'lar "Kapalı" rozetiyle atlanır. `worker-kapi.js` içindeki `MUAF` listesi envanterdeki `KAPI_MUAF` ile aynı kalmalıdır.

**Yeni `/saglik` uçları:** `transkript-worker`, `admin-guvenlik-bildirim-worker`, `github-icerik-yonetim`, `izleme-okuma-api`, `izleme-okuma-yonetim-worker`, `r2-arsiv-worker`, `r2-imza-worker`, `r2-not-ek-worker`, `substack-feed-proxy-worker`. Bu Worker'ların **kodunu yeniden deploy etmelisin** (Cloudflare › Worker › Edit code › yeni `worker.js` › Deploy). Deploy edilene kadar Sistem Durumu bu Worker'lar için "sağlık ucu yok ama ayakta" (sarı) gösterir — hata değildir.
`admin-guvenlik-bildirim-worker` artık `github.io` ve `pages.dev` için CORS + `GET /saglik` içerir; `transkript-worker`, `medya-indirici-worker`, `belge-donusturucu-worker` izinli origin listesine `https://abdullah-eymen-asru.pages.dev` eklendi.

### 9.2 İzleme/okuma Worker'ları artık GitHub token'ı kullanmaz
Veriler Cloudflare D1'dedir (binding `IZLEME_DB`). Kurulum ve geçiş adımları: [05 — D1 geçişi](./05-d1-gecisi.md).

### 9.3 Render servisleri (Cobalt, yt-dlp, LibreOffice)
Ücretsiz Render servisleri 15 dk hareketsizlikte **uykuya** geçer; ilk istek 30–60 sn sürebilir. Sistem Durumu sınaması uyku için yeterli süre bekler ve `/saglik`, `/health`, `/healthz`, `/` uçlarını sırayla dener (yalnızca "uç yok, sunucu ayakta" ise sarı uyarı verir). CSP `connect-src` içinde `*.onrender.com` izinlidir. İsteğe bağlı: `_config.yml` içine `render_cobalt_url`, `render_ytdlp_url`, `render_belge_url` yazarsan tarayıcı önce doğrudan dener (servis CORS'a izin vermiyorsa otomatik olarak Worker vekiline geçer). Worker Secret'ları: `COBALT_API_URL/KEY`, `YTDLP_API_URL/KEY` (medya-indirici-worker), `BELGE_API_URL/KEY` (belge-donusturucu-worker).

### 9.4 Alan bazlı Bot Kalkanı (migration 0161)
Sistem ve Güvenlik › Turnstile Güvenliği › Bot Kalkanı › **"Kalkan hangi alan adında çalışsın?"** → *Her iki site* / *Yalnızca github.io* / *Yalnızca pages.dev*. Seçili olmayan alan adında doğrulama ekranı çıkmaz ve **Worker'a hiç istek gitmez** (kota harcanmaz). Ayar değişince herkesin eski "doğrulandı" bileti geçersiz olur (kalkan sürümü artar). Turnstile widget'ının Hostname listesinde seçtiğin alan adı bulunmalıdır.

### 9.5 KVKK uyumlu Turnstile geçmişi
- **Ham IP hiçbir yerde saklanmaz.** Her kayıt: maskeli IP (`192.168.1.***`), **tuzlanmış SHA-256 özeti** (`ip_hash`), ülke/şehir/bölge (Cloudflare başlıklarından), ISP/ASN (Worker'ın `request.cf` bilgisinden, isteğe bağlı), Turnstile `action`, `challenge_ts`, `CF-Ray`, tarayıcı/işletim sistemi (ham kullanıcı-ajanı saklanmaz), kaynak site ve kullanıcı/anonim bilgisi.
- **Tuz (`IP_HASH_SALT` karşılığı)** Worker Secret'ı DEĞİL, veritabanındaki `kvkk_ayar` tablosundadır (0161 rastgele üretir, hiçbir RPC döndürmez; tabloya doğrudan erişim kapalı). Cloudflare'e ayrıca `IP_HASH_SALT` eklemen **gerekmez**. Tuzu değiştirmek (eski özetlerle bağı kopar — tam anonimleştirme) için SQL Editor'de Site Sahibi olarak `select public.kvkk_tuz_yenile();` çalıştır.
- **Saklama süresi**: Turnstile Güvenliği › Ek güvenlik › *Geçmiş kayıtları ne kadar saklansın?* → 30 / 90 (varsayılan) / 180 gün; süresi dolanlar her yeni kayıtta otomatik silinir.
- Geçmiş listesinde her satırın altındaki **"Detayları Gör"** çekmecesi yukarıdaki alanları gösterir.
- Bilgi için konum/IP başlıkları Supabase isteğinde Cloudflare'in "Visitor location headers" yönetilen dönüşümü açıksa gelir (Cloudflare › Rules › Transform Rules › Managed Transforms › *Add visitor location headers*). Kapalıysa ülke/şehir boş kalır; sistem yine çalışır.

### 9.6 Oturum güvenliği: hareketsizlik ve risk tabanlı çıkış
- **Hareketsizlik**: her cihaz/tarayıcı kendi son etkinliğini tutar. Varsayılan **14 gün** (Panelim › Açık Oturumlar › *Hareketsizlik zaman aşımı*: 7 / 14 / 30 gün veya Kapalı). Süre dolunca **yalnızca o cihazda** oturum kapanır (diğer cihazlara dokunulmaz), önbellek temizlenir ve sayfa sert yenilenir.
- **Anında çıkış (risk)**: tarayıcı/işletim sistemi imzası değişirse, yenileme anahtarı geçersiz ya da tekrar kullanılmışsa, oturum Açık Oturumlar'dan uzaktan sonlandırılmışsa veya art arda yetkisiz (401/403) istek patlaması olursa (çıkıştan önce sunucuda oturum doğrulanır). **VPN / IP değişimi çıkış yaptırmaz.** Son çıkışlar Açık Oturumlar altında listelenir.
- **Açık Oturumlar araması**: oturum adı, tarayıcı/OS, ülke/şehir, maskeli IP ve site (github.io / pages.dev) üzerinden anlık Türkçe arama; platform/cihaz/durum süzgeçleri, sıralama ve sonuç sayacı.

### 9.7 İki modlu önbellek sıfırlama
**Cihaz Depolaması ve Önbellek Merkezi** (Sistem Durumu › Genel Bakış ve sayfa altbilgisindeki **🧹 Önbellek ve Cihaz Verileri** düğmesi; ikisi aynı bileşendir, 6 satır: sayfa/SW önbelleği, panel tercihleri, bot bileti, çevrimdışı acil giriş anahtarı, bekleyen çevrimdışı kuyruk, aktif Supabase oturumu; düğmeler: *Hızlı Önbellek Yenile (oturum açık kalır)* / *Seçilen Öğeleri Temizle* / *Tüm Cihaz Verilerini ve Önbelleği Sıfırla (çıkış yapılır)*). Eski seçenekler: **A) Komple sıfırla** (oturum kapanır, uyarı ister) veya **B) Seçmeli** — *Sayfa/Service Worker önbelleği*, *Panel verileri*, *Bot Kalkanı bileti*, *Supabase Auth oturumu* (her birinin altında neyi sildiği ve oturumu kapatıp kapatmadığı yazar). Sunucudaki verilerin hiçbiri silinmez.

### 9.8 SQL çalıştırma sırası (Supabase SQL Editor)
`0157` → `0158` → `0159` → `0160` → `0161` (hepsi tekrar çalıştırılabilir). Gündem 360 için ayrıca **`0175_gundem_360.sql`** (bkz. [rehber 11](./11-gundem-360.md)). 0161'den sonra **Sistem Durumu › Cloudflare Turnstile › Turnstile'ı sına** → "1. Veritabanı Ayarları" yeşil olmalı.

### 9.9 Yetki, R2 sınırları ve Sistem Durumu sekmeleri
- **Site Sahibi** tüm üyelerin rol ve yetkilerini değiştirebilir; Sistem Durumu sınama düğmeleri ve Worker/Secret/Turnstile/Render/R2 uç noktaları yalnızca **Site Sahibi + Yönetici** içindir (arayüz, sınama motoru ve Worker admin uçlarında doğrulanır).
- **Yetki Ayarları › Turnstile Güvenliği Sekmesi (Admin Erişimi)**: kapatılırsa yöneticiler sekmeyi açamaz ve RPC'ler 42501 döner; Site Sahibi her zaman erişir.
- **R2 limitleri HESAP geneli ortaktır** (Cloudflare ücretsiz katman: 10 GB · 1M Class A · 10M Class B / ay; kova başına ayrı kota yoktur). Sistem Durumu › Kotalar ve R2 Sınırları'nda en üstteki kartta **✎ Hesap limitlerini düzenle** ile (ücretli plana geçince) güncellenir; tüm çubuklar buna göre hesaplanır (`r2_hesap_limitleri`, yalnızca Site Sahibi/Yönetici). Kova kartlarında kullanım ve hesap kotasındaki pay görünür; isteğe bağlı kova bütçesi (`r2_kova_limitleri`) yalnızca iç ayrımdır, toplamı hesap limitini aşarsa uyarılır.
- **Genel Bakış kartları** her biri için **↻ Sına** düğmesi ve **Son sınama** zamanı gösterir.
- **Rol hatası onarımı**: `0163` profiles rol tetikleyicisini Site Sahibi'ni tanıyacak şekilde yeniden yazar (eski 0001/0002 sürümü 'sadece admin' hatası veriyordu). SQL: `0163_owner_rol_tetikleyici_onarimi_r2_hesap_limitleri.sql`.
- **Alt sekmeler** URL hash'ine bağlıdır: `#sys-durum~ana`, `~worker`, `~anahtar`, `~kota`.
- Worker'ların herkese açık `/saglik` ucuna doğrudan gelen istekler Cloudflare tarafından sayılır; kota koruması için Cloudflare WAF'ta **Rate Limiting** kuralı eklemeniz önerilir.
- SQL: `0162_turnstile_sekme_yetkisi_r2_kova_limitleri_owner_rol.sql` (tekrar çalıştırılabilir). Redeploy: `sistem-yedek-worker`, `medya-indirici-worker`, `belge-donusturucu-worker`.

---

[📖 Site Rehberi](./01-site-rehberi.md) · [🔐 Supabase Sistemi](./02-supabase-sistemi.md) · [🍴 Fork Kurulumu](./03-fork-kurulumu.md) · **☁️ Cloudflare Secret & Ayarlar** · [🔄 Dönüştürücü & Belge Düzenleyici](./05-donusturucu.md) · [📑 Belge Tarayıcı & Sıkıştırma](./06-belge-tarayici.md)

---


### Güncel GitHub token izin özeti (11 Aralık 2026 itibarıyla kontrol edildi)
| Worker | Classic token (önerilen) | Fine-grained alternatif |
|---|---|---|
| `izleme-okuma-api` (okur) | `read:project` + `repo` | Metadata Read · Contents Read · Issues Read (Projects v2 için Classic) |
| `izleme-okuma-yonetim-worker` (yazar) | `project` + `repo` | Metadata Read · Contents Read/Write · Issues Read/Write (Projects v2 için Classic) |
| `github-icerik-yonetim` (`GITHUB_PAT`) | — | Contents: Read and write (yalnız site reposu) |

Notlar: (1) GitHub yetkisiz token'a "403" yerine **"404 Not Found"** döner; Projects izni olsa bile repo izni yoksa 404 görürsün. (2) Classic token'da issue için ayrı bir okuma/yazma kapsamı yoktur, `repo` tek seçenektir. (3) Fine-grained token'da "Issues" izni vardır (Read/Write); Projects v2 resmî belgelerde yalnızca Classic token ve GitHub App ile anlatılır. (4) Token'ı güncelledikten sonra ilgili Worker'ın Secret'ını da değiştirip **Deploy** et; iki Worker'ın secret'ı ayrıdır. Sistem Durumu › Anahtarlar ve Bağlantılar › GitHub denetimi bu eksikleri gösterir.

---
## r2-arsiv-worker yeniden dağıtılmalı (klasör paylaşımı güncellemesi)
Profil dosya yerleşimi `profil/belgeler/<kayit>/…` oldu (eski yol okunur). Yeni uçlar: `/profil/klasorler`, `/profil/alt-klasor`, `/profil/anahtar-sil`. Yeni secret gerekmez.
