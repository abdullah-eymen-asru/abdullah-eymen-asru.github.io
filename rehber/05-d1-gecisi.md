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
4. `veri-api-worker`: kodu `cloudflare worker/veri-api-worker/worker.js` dosyasından al. Bindings `ICERIK_DB`, `NOTLAR_DB`; Secrets `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; Triggers › Cron `17 3 * * *`. Deploy.
5. `r2-not-ek-worker`: `NOTLAR_DB` bağlantısını ekle, sonra yeni kodu yayımla. **Bu bağlantı yoksa not ekleri açılmaz.**
6. `sistem-yedek-worker`: `NOTLAR_DB` bağlantısını ekle, yeni kodu yayımla.
7. `izleme-okuma-api` ve `izleme-okuma-yonetim-worker`: `IZLEME_DB` bağlı olduğundan emin ol, yeni kodu yayımla. İkisi **aynı** veritabanına bağlı olmalı.
8. Her Worker için `https://<worker-adı>.aeymena.workers.dev/saglik` adresini aç: listelenen bağlantı ve secret'ların hepsi `true` olmalı.
9. Site dosyalarını GitHub'a yükle.

## 5. Supabase'teki eski kayıtları taşıma ve silme

Her üyenin eski kayıtları D1'e **ilk erişiminde bir kez** kendiliğinden kopyalanır. Hepsini bir kerede taşıyıp Supabase'i boşaltmak için:

1. Panel › Sistem Durumu › **D1 Veritabanı**.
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

**Kayıt sayfaları:** her kaydın adresi adından üretilir (`/icerik/izlediklerim/<kayit-adi>/`, `/icerik/okuduklarim/<kayit-adi>/`). Adı değiştirince adres de değişir; eski adres ve eski `/kayit/…/<no>/` adresi yenisine yönlendirilir, yorumlar kalır. Sayfalar site derlenirken oluşur (iş akışı günde 4 kez); henüz derlenmemiş adres `404.html` üzerinden gösterilir.

**Geri yükleme:** dosya seçilince önce önizleme çıkar; "Seçilenleri uygula" demeden hiçbir şey yazılmaz. Birebir aynı kayıt eklenmez, boş alanlar mevcut veriyi silmez.

## 8. Sağlık, sınırlar ve yedek

- **Sistem Durumu › D1 Veritabanı:** her veritabanına yazıp geri okur; tablo/satır sayıları ve boyut gösterir. Sınırlar (varsayılan: ücretsiz plan) panelden değiştirilir.
- **Sistem Yedeği › Depolama gezgini › D1 veritabanı:** tabloları yalnızca okur.
- **Yedek:** Sistem Durumu › D1 Veritabanı ya da Yedekleme & Verilerim › Dışa aktar. Not metinleri ve yapay zekâ anahtarları yedekte şifreli durur. Geri yükleme varsayılan olarak yalnızca eksik satırları ekler.
- Terminalden tek veritabanı: `npx wrangler d1 export <veritabanı-adı> --remote --output=yedek.sql`

## 9. Yorum yönetimi

Panel › Yorumlarım › **Yorum yönetimi**: acil koruma (yalnızca Site Sahibi), sayfayı yoruma kapatma/açma, üyeyi 1/7/30 gün ya da süresiz engelleme, gizli/görünen süzgeci. Blog, akademik ve Listelerim yorumları ayrı ayrı Panel › Yetki Ayarları › Özellikler › "Yorum ayarları"ndan açılıp kapatılır.

**Açıklama ve yazı biçimi:** `## Başlık`, `**kalın**`, `*italik*`, `- liste`, `1. liste`, `> alıntı`, tablo, `[metin](https://…)`, dipnot; boş satır yeni paragraftır. Editördeki araç çubuğu bunları senin yerine ekler.
