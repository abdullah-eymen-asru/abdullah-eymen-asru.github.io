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

## Bilinen sınır

Yeni **sütun** (alan) tanımlamak için panelde ekran yok; D1 konsolundan `izleme_alanlar` / `okuma_alanlar` tablosuna satır ekle
(sonra `*_surum` değerini 1 artır). Seçenek listesine yeni değer panelden eklenebilir.
