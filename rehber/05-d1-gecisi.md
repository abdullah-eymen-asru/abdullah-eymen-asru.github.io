# 05 — Cloudflare D1'e geçiş (aşama aşama)

| Aşama | Veritabanı | Binding | Durum |
|---|---|---|---|
| D1 #1 | `izleme-okuma-db` (İzlediklerim / Okuduklarım) | `IZLEME_DB` | **Hazır** |
| D1 #2 | Notlarım | — | Henüz yapılmadı (Supabase'te çalışmaya devam ediyor) |
| D1 #3 | Akademik Kütüphane, Profil, Havastil, Medya, Gündem 360 | — | Henüz yapılmadı (Supabase'te çalışmaya devam ediyor) |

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
