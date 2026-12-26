# 05 — Cloudflare D1 veritabanları

## 1. Hangi veritabanı hangi Worker'a, hangi adla bağlanır?

| D1 veritabanı (Cloudflare'deki adı) | İçinde ne var? | Worker | Bağlantı (binding) adı |
|---|---|---|---|
| **1) `izleme-okuma-db`** | İzlediklerim / Okuduklarım | `izleme-okuma-api` | `IZLEME_DB` |
| | | `izleme-okuma-yonetim-worker` | `IZLEME_DB` |
| **2) `notlar`** | Notlarım, klasörler, not kasası, not eki kayıtları | `veri-api-worker` | `NOTLAR_DB` |
| | | `r2-not-ek-worker` | `NOTLAR_DB` |
| | | `sistem-yedek-worker` | `NOTLAR_DB` |
| **3) `icerik`** | HavaStil konumları ve tercihleri, yapay zekâ anahtar kasası | `veri-api-worker` | `ICERIK_DB` |

- **Veritabanı adı** D1'i oluştururken yazdığın addır. **Bağlantı adı** Worker'a bağlarken yazdığın addır; kod yalnızca bu adı görür, birebir aynı yazılmalı.
- `veri-api-worker` **iki** bağlantı ister: `ICERIK_DB` → `icerik`, `NOTLAR_DB` → `notlar`. Karıştırırsan veriler yanlış veritabanına yazılır.

**Henüz D1'de olmayanlar (Supabase'te çalışmaya devam ediyor):** Akademik Kütüphane, Profil Belgeler & Bağlantılar, Gündem 360, medya araçlarının site anahtarı/adres ayarları, R2 arşiv kayıtları, taslaklar ve özel içerikler.

## 2. Bir D1 veritabanı nasıl oluşturulur ve bağlanır?

1. Cloudflare › **Storage & Databases › D1 › Create**. Adı tablodaki gibi yaz (`izleme-okuma-db`, `notlar`, `icerik`).
2. **Workers & Pages** › ilgili Worker › **Settings › Bindings › Add › D1 database**. *Variable name* = bağlantı adı, *D1 database* = veritabanı. Kaydet ve **Deploy** et.
3. SQL çalıştırman gerekmez: tablolar Worker'ın ilk isteğinde oluşur. Elle kurmak istersen: `d1/izleme-okuma/schema.sql`, `d1/notlar/schema.sql`, `d1/icerik/schema.sql` dosyasının içeriğini o veritabanının **Console** sekmesine yapıştır.

Terminalden yayınlıyorsan `wrangler.toml` dosyalarındaki `database_id` alanlarına kendi kimliklerini yaz. `wrangler deploy`, panelden elle eklenmiş düz (Text) değişkenleri siler.

## 3. Database ID, `D1_KIMLIK` ve `D1_KIMLIK_NOTLAR`

**Database ID nerede?** Cloudflare › Storage & Databases › D1 › veritabanının adına tıkla › sayfadaki **Database ID** (ya da `npx wrangler d1 list`).

`D1_KIMLIK` değişkenleri **isteğe bağlıdır**; yalnızca Sistem Durumu'nun günlük okuma/yazma sayısını her veritabanı için ayrı göstermesini sağlar. Yeri: Worker › Settings › **Variables and Secrets** › Add › tip **Text**.

| Worker | Değişken adı | Değer olarak hangi veritabanının Database ID'si |
|---|---|---|
| `veri-api-worker` | `D1_KIMLIK` | `icerik` |
| `veri-api-worker` | `D1_KIMLIK_NOTLAR` | `notlar` |
| `izleme-okuma-yonetim-worker` | `D1_KIMLIK` | `izleme-okuma-db` |

Günlük sayaçlar için ayrıca `sistem-yedek-worker`'da `CF_ACCOUNT_ID` ve `CF_API_TOKEN` gerekir (bkz. [04](./04-cloudflare-secretlar.md)).

## 4. Yayına alma sırası

Sırayı bozma: Worker hazır olmadan site dosyalarını yüklersen Notlarım ve HavaStil bulut kaydı hata verir.

1. Panel › Yedekleme & Verilerim › Dışa aktar ile **tam yedek** al.
2. Supabase SQL Editor'da, daha önce çalıştırmadıysan, sırayla: `supabase/migrations/0199…`, `0200…`, `0201…`.
3. Bölüm 2'ye göre üç D1 veritabanını oluştur.
4. `veri-api-worker`: kodu `cloudflare worker/veri_api_worker/worker.js` dosyasından al. Bindings `ICERIK_DB`, `NOTLAR_DB`; Secrets `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; Triggers › Cron `17 3 * * *`. Deploy.
5. `r2-not-ek-worker`: `NOTLAR_DB` bağlantısını ekle, sonra yeni kodu yayımla. **Bu bağlantı yoksa not ekleri açılmaz.**
6. `sistem-yedek-worker`: `NOTLAR_DB` bağlantısını ekle, yeni kodu yayımla.
7. `izleme-okuma-api` ve `izleme-okuma-yonetim-worker`: `IZLEME_DB` bağlı olduğundan emin ol, yeni kodu yayımla. İkisi **aynı** veritabanına bağlı olmalı.
8. Her Worker için `https://<worker-adı>.aeymena.workers.dev/saglik` adresini aç: listelenen bağlantı ve secret'ların hepsi `true` olmalı.
9. Site dosyalarını GitHub'a yükle.

## 5. Supabase'teki eski kayıtları taşıma ve silme

Her üyenin eski kayıtları D1'e **ilk erişiminde bir kez** kendiliğinden kopyalanır. Hepsini bir kerede taşıyıp Supabase'i boşaltmak için:

1. Panel › Yedekleme & Verilerim › Depolama › **Cloudflare D1 veritabanları**.
2. **Notlarım** kartında `1) Kopyala` → `2) Doğrula`. Notlarını ve eklerini açıp kontrol et.
3. Sorun yoksa `3) Supabase kopyalarını sil`.
4. Aynısını **HavaStil ve anahtar kasası** kartında yap.

`3)` yalnızca o anda D1'de olduğu doğrulanan satırları siler; tabloların kendisini silmez (Supabase'teki SQL işlevleri onlara bağlı). Elle SQL çalıştırman gerekmez.

## 6. Üye adları

`notlar` ve `icerik` tablolarında `kullanici_adi` sütunu vardır; D1 Console'da ve depolama gezgininde satırın kime ait olduğu görünür.

- Yeni satıra ad kendiliğinden yazılır.
- Üye adını profilinden değiştirdiğinde (ya da yönetici üye kartından değiştirdiğinde) site `veri-api-worker`'a bildirir ve tüm satırlar güncellenir.
- Adı SQL ile doğrudan Supabase'te değiştirirsen, gece çalışan Cron ya da üyenin sonraki kullanımı güncelleştirir.

`izleme-okuma-db` kayıtları üyelere ait olmadığı için bu sütun orada yoktur.

## 7. İzlediklerim / Okuduklarım

**GitHub panolarından ilk aktarım (bir kez, yalnızca yapmadıysan):** `d1/izleme-okuma` klasöründe
```bash
GITHUB_TOKEN=ghp_xxx node github-tasi.mjs     # classic PAT: repo + read:project
npx wrangler d1 execute izleme-okuma-db --remote --file=schema.sql
npx wrangler d1 execute izleme-okuma-db --remote --file=veri.sql
```
`veri.sql` ve `ham-yedek.json` dosyalarını siteye commit etme. İş bitince token'ı GitHub'dan iptal et ve Worker'larda `GITHUB_TOKEN` secret'ı kaldıysa sil.

**Terminalsiz:** veritabanını panelden oluştur, iki Worker'a bağla, Panel › İzleme ve Okuma Yönetimi › **Yedek** ekranından `izleme-okuma-yedek.json` dosyasını geri yükle.

**Önbellek:** okuma Worker'ı veriyi Cache API'de tutar; panelden yapılan değişiklik en geç ~1 dakikada görünür. `CACHE_SURUM` değişkeninin değerini değiştirmek önbelleği hemen sıfırlar.

**Sütunlar:** Panel › İzleme ve Okuma Yönetimi › **Sütunlar**. Yalnızca boş sütun silinebilir.

**Kayıt sayfaları:** her kaydın `/kayit/<izleme|okuma>/<no>/` sayfası site derlenirken oluşur. İş akışı günde 4 kez yeniden derler; henüz derlenmemiş kayıt `404.html` üzerinden gösterilir.

**Geri yükleme:** dosya seçilince önce önizleme çıkar; "Seçilenleri uygula" demeden hiçbir şey yazılmaz. Birebir aynı kayıt eklenmez, boş alanlar mevcut veriyi silmez.

**Kaybolan satır sonlarını onarma:** Aynı ekranda `izleme-okuma-yedek.json` dosyasını seç. "Yalnızca satır/boşluk farkı (onarım)" grubu varsayılan olarak güncellenir. "Aynı ad, farklı içerik" grubunu varsayılan "Atla" hâlinde bırakırsan sonradan yaptığın düzenlemeler korunur.

## D1 sağlık, kota ve gezgin (24.12.2026)

- **Sistem Durumu › D1 Veritabanı:** her veritabanına yazıp geri okur; tablo/satır sayıları ve boyut gösterir. Sınırlar (varsayılan: ücretsiz plan) panelden değiştirilir.
- **Sistem Yedeği › Depolama gezgini › D1 veritabanı:** tabloları yalnızca okur.
- Güncellenen Worker'lar: `izleme-okuma-yonetim-worker`, `sistem-yedek-worker`, `r2-arsiv-worker`.

## D1 #3 `icerik`: HavaStil ve anahtar kasası (24.12.2026)

**Yayın sırası** (Worker hazır olmadan dosyaları yükleme; yüklersen HavaStil bulut kaydı hata verir)

1. Supabase SQL Editor: `supabase/migrations/0199`, `0200` (çalıştırmadıysan), sonra `0201_yorum_sayfa_kapatma_ve_uye_engeli.sql`.
2. Cloudflare › Storage & Databases › D1 › **Create**: ad `icerik`.
3. Workers › **Create**: ad `veri-api-worker`, kod `cloudflare worker/veri_api_worker/worker.js` (tamamını yapıştır), Deploy.
4. Settings › Bindings › D1 database: ad `ICERIK_DB`, veritabanı `icerik`.
5. Settings › Variables and Secrets (ikisi de **Secret**): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
6. Settings › Triggers › Cron: `17 3 * * *` (silinmiş hesapların D1 satırlarını temizler).
7. `https://veri-api-worker.aeymena.workers.dev/saglik` yanıtında üç değer de `true` olmalı.
8. `izleme-okuma-yonetim-worker`'ı yeniden yayımla, sonra site dosyalarını yükle.

İsteğe bağlı `D1_KIMLIK` (Text): veritabanının kimliği (Database ID). `veri-api-worker` ve `izleme-okuma-yonetim-worker`'a
eklenirse Sistem Durumu her veritabanı için günlük okuma/yazma sayısını ayrı gösterir (`sistem-yedek-worker`'da `CF_ACCOUNT_ID`, `CF_API_TOKEN` gerekir).

**Mevcut veriler:** Tablolar kendiliğinden oluşur. Her üyenin Supabase'teki eski kayıtları, D1'e ilk erişiminde bir kez kopyalanır.
Supabase'teki eski satırlar kendiliğinden silinmez. Silmek için aşağıdaki "D1 `notlar`" bölümünün 7-8. adımlarını kullan (henüz siteye girmemiş üyelerin verisi de önce kopyalanır).

**Yedek:** Sistem Durumu › D1 Veritabanı › "HavaStil ve anahtar kasası" veya Sistem Yedeği › Dışa aktar. Geri yükleme yalnızca eksik satırları ekler.
Yapay zekâ anahtarları yedekte şifreli durur.

## Yorum yönetimi (24.12.2026, migration 0201)

Panel › Yorumlarım › **Yorum yönetimi**:
- **Acil koruma ve yorum ayarları** (yalnızca Site Sahibi).
- Bir sayfayı yoruma kapatma / açma. Kapalı sayfada yeni yorum ve yanıt yazılamaz; eskiler görünür.
- Üyeyi 1, 7, 30 gün ya da süresiz yorumdan engelleme. Site Sahibi engellenemez; yöneticiyi yalnızca Site Sahibi engelleyebilir.
- Gizli / görünen yorum süzgeci.

## D1 `notlar`: Notlarım (25.12.2026)

D1'e taşınan: not metinleri, klasörler (`notlar`) ve not kasası (`not_kasasi`). Metinler zaten tarayıcıda şifreli.
Supabase'te **kalan**: not eki kayıtları (`not_ek_kayitlari`). R2 artık dosya temizliği ve kota bu kayıtlara bakar; taşınsaydı ekler "artık dosya" sanılabilirdi.

**Yayın sırası** (sırayı bozma: Worker hazır olmadan site dosyalarını yüklersen Notlarım ve mesaj şifrelemesi açılmaz)

1. Sistem Yedeği › Dışa aktar ile tam yedek al.
2. Cloudflare › Storage & Databases › D1 › **Create**: ad `notlar`. (Tablolar kendiliğinden oluşur; elle kurmak istersen `d1/notlar/schema.sql`.)
3. `veri-api-worker` › Settings › Bindings › D1 database: ad `NOTLAR_DB`, veritabanı `notlar`.
4. Aynı Worker'ın kodunu `cloudflare worker/veri_api_worker/worker.js` ile değiştir, Deploy.
5. `https://veri-api-worker.aeymena.workers.dev/saglik` yanıtında dört değer de `true` olmalı.
6. Site dosyalarını GitHub'a yükle.
7. Panel › Yedekleme & Verilerim › Depolama › "Cloudflare D1 veritabanları" › **Notlarım**: `1) Kopyala`, `2) Doğrula`.
8. Notlarını açıp kontrol et. Sorun yoksa `3) Supabase kopyalarını sil`. Aynı adımları "HavaStil ve anahtar kasası" için de yapabilirsin.

`3)` yalnızca o anda D1'de olduğu doğrulanan satırları siler; tabloların kendisini silmez (SQL işlevleri onlara bağlı). Elle SQL çalıştırman gerekmez.

**D1_KIMLIK nerede?** Cloudflare › Storage & Databases › D1 › veritabanını aç › **Database ID** (ya da `npx wrangler d1 list`).
Workers › ilgili Worker › Settings › Variables and Secrets › Text olarak ekle: `veri-api-worker` için `D1_KIMLIK` (`icerik`) ve `D1_KIMLIK_NOTLAR` (`notlar`); `izleme-okuma-yonetim-worker` için `D1_KIMLIK`. İsteğe bağlıdır; yalnızca veritabanı başına günlük okuma/yazmayı gösterir.

**Bilinen sınır:** Supabase'teki kripto geçiş istatistiği (Kripto sekmesi) not kasalarını artık saymaz.
