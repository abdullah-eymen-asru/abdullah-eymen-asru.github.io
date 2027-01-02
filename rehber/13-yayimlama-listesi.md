# 13 — Bu güncellemeyi yayımlama (Ocak 2027)

Daha önce `site-tur12` paketini (veritabanı 0207 → 0218) **yüklemediysen** önce aşağıdaki [önceki güncelleme](#onceki) adımlarını bitir.
Bu turda **yeni SQL yok**.

## 1. Yedek al
Panel › Yedekleme & Verilerim › Dışa aktar › tam yedek.

## 2. Worker'lar (Cloudflare › Worker › Edit code › `worker.js`'in tamamını yapıştır › Deploy)
| Worker | Neden | Zorunlu mu? |
|---|---|---|
| `veri-api-worker` | Yasal metin sistemi, Supabase kopyalarını silme | **Evet** |
| `akademik-kutuphane-worker` | Her şey tek `worker.js` dosyasında | **Evet** |
| Diğerleri | Yalnız açıklama satırları değişti | Hayır |

`veri-api-worker` için ayrıca:
- **Settings › Triggers › Cron Triggers:** `17 3 * * *` ve `*/15 * * * *` (ikisi de).
- **Variables and Secrets** (e-posta istiyorsan): `MAIL_GONDEREN` (doğrulanmış gönderen adresin), `BREVO_API_KEY` (Secret).
  Resend kullanacaksan `EPOSTA_SAGLAYICI` = `resend` ve `RESEND_API_KEY`. `SITE_URL` = sitenin adresi (ör. `https://abdullah-eymen-asru.pages.dev`).
- **Bindings** (isteğe bağlı): R2 bucket, ad `ARSIV_KOVA` → eski sürümler `legal-archive/` altına da yazılır. Bağlamazsan arşiv D1'de durur.

Kontrol: `https://<veri-api adresi>/saglik` → `ok: true`, `istege_bagli.eposta` ve `arsiv_kovasi`.

## 3. Edge Function `delete-account`
Supabase › Edge Functions › `delete-account` › kodun tamamını yapıştır › Deploy, **Verify JWT kapalı**.
Silme makbuzu e-postası istiyorsan aynı `MAIL_GONDEREN`, `BREVO_API_KEY` (ya da Resend ikilisi) ve `SITE_URL` değerlerini
Edge Functions › Secrets'a da ekle.

## 4. Site dosyaları
Zip'i klasör yapısını bozmadan GitHub'a yükle. Depoda **şu eski dosyayı sil:** `cloudflare worker/akademik-kutuphane-worker/d1.js`.

## 5. Yasal metinleri bir kez yayımla
Panel › Hukuki Metinler › **ilk yayın** düğmesi. Bundan sonra sürüm numarası yalnız buradan yükseltilir.

## 6. Supabase'teki eski kopyaları sil
Önce sitede her kaydın yerinde olduğunu gör. Sonra Panel › Sistem Durumu › D1 Veritabanı:
- Notlar, HavaStil/anahtar kasası ve Gündem 360: **1) Kopyala → 2) Doğrula → 3) Sil**.
- Kütüphane, profil, bağlantılar: **“yedeği indir ve sil”** düğmeleri.

## 7. Supabase anahtarları
[Anahtar geçişi](./01-site-rehberi.md#anahtar-gecisi) tablosunu sırayla uygula. Eski anahtarları **en son** kapat.

## 8. Güvenlik
Sohbete yazdığın GitHub token'ını **iptal et**: GitHub › Settings › Developer settings › Personal access tokens.

---

<a id="onceki"></a>
# Önceki güncelleme (veritabanı 0207 → 0218)

Adımları **bu sırayla** yap. 3. adımdan 5. adımın sonuna kadar profil/CV, paylaşım bağlantıları ve Akademik Kütüphane kısa süre
çalışmayabilir; bu yüzden 3, 4 ve 5'i ara vermeden yap.

## 1. Yedek al
Panel › Yedekleme & Verilerim › Dışa aktar ile **tam yedek** al. Supabase'teki eski kayıtları bu aşamada **silme**.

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
