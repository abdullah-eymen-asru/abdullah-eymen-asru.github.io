# 13 — Bu güncellemeyi yayımlama (veritabanı 0207 → 0218)

Adımları **bu sırayla** yap. 3. adımdan 5. adımın sonuna kadar profil/CV, paylaşım bağlantıları ve Akademik Kütüphane kısa süre
çalışmayabilir; bu yüzden 3, 4 ve 5'i ara vermeden yap.

## 1. Yedek al
Panel › Yedekleme & Verilerim › Dışa aktar ile **tam yedek** al. Supabase'teki eski kayıtları **silme**.

## 2. Cloudflare'de eksik bağlantı ve anahtarları ekle
Worker › **Settings** › **Bindings** / **Variables and Secrets**. Zaten varsa dokunma.

| Worker | Eklenecek | Tür | Değer |
|---|---|---|---|
| `akademik-kutuphane-worker` | `ICERIK_DB` | D1 bağlantısı | `icerik` |
| `akademik-kutuphane-worker` | `SUPABASE_SERVICE_ROLE_KEY` | Secret | Supabase'in gizli anahtarı |
| `sistem-yedek-worker` | `ICERIK_DB` | D1 bağlantısı | `icerik` |
| `r2-arsiv-worker` | `ICERIK_DB` | D1 bağlantısı | `icerik` |

D1'de elle SQL çalıştırman gerekmez; tabloları Worker'lar kendisi oluşturur.

## 3. Supabase SQL
SQL Editor › New query › `supabase/toplu/0207_den_guncele.sql` dosyasının **tamamını** yapıştır › Run.
Site bundan sonra hiçbir veri getiremezse şunu çalıştır:
`alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';`

## 4. Worker'ları yeniden yayımla (14 adet)
Her biri için `cloudflare worker/<ad>/worker.js` dosyasının tamamını Worker'ın kod düzenleyicisine yapıştır › **Deploy**.

- [ ] `akademik-kutuphane-worker`
- [ ] `github-icerik-yonetim-worker`
- [ ] `gundem-360-worker`
- [ ] `havastil-worker`
- [ ] `izleme-okuma-api`
- [ ] `izleme-okuma-yonetim-worker`
- [ ] `r2-arsiv-worker`
- [ ] `r2-imza-worker`
- [ ] `r2-not-ek-worker`
- [ ] `sistem-yedek-worker`
- [ ] `substack-feed-proxy-worker`
- [ ] `transkript-worker`
- [ ] `turnstile-dogrulama-worker`
- [ ] `veri-api-worker`

## 5. Edge Function'ları yeniden yayımla (8 adet, Verify JWT **kapalı**)
- [ ] `admin-change-email`
- [ ] `admin-denetim-zaman-asimi`
- [ ] `admin-invite-user`
- [ ] `delete-account`
- [ ] `feed-supabase`
- [ ] `hesap-var-mi`
- [ ] `mesajlasma-kalici-silme`
- [ ] `sitemap-supabase`

## 6. Site dosyalarını GitHub'a yükle
Zip'i aç ve klasör yapısını bozmadan depoya yükle. `.github` klasörü bazı bilgisayarlarda gizli görünür; onu da yükle.

## 7. Kontrol et
Site Sahibi hesabıyla sırayla **Akademik Kütüphane**, **Profil** sayfası ve **paylaşım bağlantıları** ekranını birer kez aç.
Eski kayıtlar ilk açılışta D1'e kendiliğinden kopyalanır. Kayıtların yerinde olduğunu, bir dosya bağlantısının (`/d/…`) ve CV'nin
açıldığını, giriş ve yüklemenin çalıştığını kontrol et. Panel › Sistem Durumu'nda uyarı kalmamalı.

## 8. Güvenlik
- Sohbete ya da başka bir yere yazdığın GitHub token'ı varsa **hemen iptal et**: GitHub › Settings › Developer settings › Personal access tokens.
- Eski (legacy) Supabase anahtarlarını **en son** kapat: [anahtar geçişi](./01-site-rehberi.md#anahtar-gecisi).
