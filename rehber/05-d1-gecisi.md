# 05 — Cloudflare D1'e geçiş (aşama aşama)

| Aşama | Veritabanı | Binding | Durum |
|---|---|---|---|
| D1 #1 | `izleme-okuma-db` (İzlediklerim / Okuduklarım) | `IZLEME_DB` | **Hazır** |
| D1 #2 | Notlarım | — | Henüz yapılmadı (Supabase'te çalışmaya devam ediyor) |
| D1 #3 `icerik` | HavaStil (konum, tercih) ve yapay zekâ/medya anahtar kasası | `ICERIK_DB` | **Hazır** |
| D1 #3 `icerik` | Akademik Kütüphane, Profil Belgeler & Bağlantılar, Gündem 360 | — | Henüz yapılmadı (Supabase'te çalışmaya devam ediyor) |

## D1 #1 kurulum sırası (bu sırayla)

Aktarımdan sonra GitHub panosuna kayıt ekleme: yeni kayıtlar D1'e gitmez.

1. Veritabanını oluştur (bir kez), çıkan `database_id` değerini **iki** `wrangler.toml` dosyasına yapıştır:
   `npx wrangler d1 create izleme-okuma-db`
2. Şema ve veri (`d1/izleme-okuma` klasöründe):
   ```bash
   GITHUB_TOKEN=ghp_xxx node github-tasi.mjs     # classic PAT: repo + read:project
   npx wrangler d1 execute izleme-okuma-db --remote --file=schema.sql
   npx wrangler d1 execute izleme-okuma-db --remote --file=veri.sql
   ```
   Betiğin yazdığı kayıt sayılarını panolarla karşılaştır; `UYARI` satırı varsa oku. `ham-yedek.json` dosyasını sakla.
   `veri.sql` ve `ham-yedek.json` dosyalarını **siteye commit etme**.
3. İki Worker'ı dağıt (`wrangler.toml` bulunan klasörde `npx wrangler deploy`). Panelden düzenliyorsan:
   kodu yapıştır, **Settings → Bindings → Add → D1 database**, ad `IZLEME_DB`.
   `wrangler deploy` panelde elle eklediğin düz (Text) değişkenleri siler; `SUPABASE_URL` değişkenini **Secret** olarak ekle
   (`npx wrangler secret put SUPABASE_URL`). `CACHE_SURUM` kullanıyorsan yeniden ekle.
4. Siteyi (ön yüz dosyalarını) yayınla.
5. Kontrol: Listelerim açılıyor mu, panelde “Mevcut Kayıtlar” dolu mu, ekle → düzenle → sil dene.
6. Her şey doğruysa: iki Worker'dan `GITHUB_TOKEN` secret'ını sil ve GitHub'daki bu token'ları iptal et.

## Secret / binding listesi (D1 #1)

| Worker | Binding | Secret |
|---|---|---|
| `izleme-okuma-api` | `IZLEME_DB` | — |
| `izleme-okuma-yonetim-worker` | `IZLEME_DB` | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |

## Önbellek ve kota

Okuma Worker'ı veriyi Cache API'de tutar. Konu başına tek satırlık sürüm numarası her Worker örneğinde en çok dakikada bir okunur;
veri değişmedikçe kayıt tabloları okunmaz. Panelden yapılan değişiklik en geç ~1 dakikada görünür.
Not: her ziyaret yine 1 **Worker isteği** sayılır (workers.dev üzerinde bunu sıfırlamak mümkün değildir).

## Yedek

Panel → Yedekleme & Verilerim → Tüm Sistem: “İzlediklerim / Okuduklarım (D1)” kartı (ayrı ya da bütünleşik JSON + CSV + Markdown,
JSON geri yüklenebilir). “Tam Sistem” yedeği `d1/izleme-okuma/` klasörünü kendiliğinden içerir.
Tek konuyu taşımak için: `npx wrangler d1 export izleme-okuma-db --remote --table=izleme_kayitlari --table=izleme_alanlar --table=izleme_surum --output=izleme.sql`

## Sütun ekleme

Panel → İzleme ve Okuma Yönetimi → **Sütunlar**: metin, sayı, tarih ya da seçim listesi sütunu eklenir. Yalnızca boş sütun silinebilir.

## Terminalsiz kurulum

1. Cloudflare panelinde D1 veritabanını oluştur; **iki** Worker'a da `IZLEME_DB` adıyla bağla ve Deploy et.
2. `https://<worker>.aeymena.workers.dev/saglik` yanıtında `"IZLEME_DB": true` olmalı. `d1_baglantilari` o Worker'ın gördüğü D1 bağlantı adlarıdır.
3. Panel → Yedekleme & Verilerim → D1 kartından `izleme-okuma-yedek.json` dosyasını geri yükle. Tablolar kendiliğinden kurulur.

## Kayıt sayfaları, yorumlar ve güvenli geri yükleme (23.12.2026)

**Yayına alma sırası**
1. Supabase SQL Editor'da `supabase/migrations/0199_yorum_kapatma_ve_spam_korumasi.sql` dosyasını çalıştır.
2. İki worker'ı yeniden yayımla: `izleme_okuma_api/worker.js` ve `izleme_okuma_yonetim_worker/worker.js`.
3. Site dosyalarını GitHub'a yükle; derleme bitince her kaydın `/kayit/<izleme|okuma>/<no>/` sayfası oluşur.

**Kayıt sayfaları:** `_plugins/listeler_sayfalari.rb` derleme anında D1'den okur (arama motorları için). İş akışı günde 4 kez yeniden derler; henüz derlenmemiş yeni kayıt `404.html` üzerinden gösterilir (o sırada HTTP durumu 404'tür, indekslenmez).

**Açıklama biçimi:** `## Başlık`, `**kalın**`, `*italik*`, `- liste`, `1. liste`, `> alıntı`, `[metin](https://…)`, boş satır = yeni paragraf, baştaki boşluklar = girinti.

**Yorum ayarları:** Panel › Yetki Ayarları › Özellikler › "Yorum ayarları". Blog, akademik, Listelerim ayrı ayrı; ACİL anahtarı hepsini durdurur.

**Geri yükleme:** Panel › İzleme ve Okuma Yönetimi › Yedek. Dosya seçilince önce önizleme çıkar; "Seçilenleri uygula" demeden hiçbir şey yazılmaz. Birebir aynı kayıt eklenmez, boş alanlar mevcut veriyi silmez.

**Kaybolan satır sonlarını onarma:** Aynı ekranda `izleme-okuma-yedek.json` dosyasını seç. "Yalnızca satır/boşluk farkı (onarım)" grubu varsayılan olarak güncellenir. "Aynı ad, farklı içerik" grubunu varsayılan "Atla" hâlinde bırakırsan sonradan yaptığın düzenlemeler korunur.

## D1 sağlık, kota ve gezgin (24.12.2026)

- **Sistem Durumu › D1 Veritabanı:** D1'e gerçekten yazıp geri okur; tablo/satır sayıları ve boyut gösterir.
  Sınırlar (varsayılan: ücretsiz plan) panelden değiştirilir ve D1'de `sistem_limitleri` tablosunda saklanır.
  Tablolar ilk açılışta kendiliğinden oluşur, SQL çalıştırman gerekmez.
- Günlük okuma/yazma sayaçları için `sistem-yedek-worker`'da `CF_ACCOUNT_ID` ve `CF_API_TOKEN`
  (Account Analytics: Read) gerekir (bkz. `04-cloudflare-secretlar.md`).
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
