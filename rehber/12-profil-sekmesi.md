---
layout: default
title: "Profil sekmesi (belgeler, etkinlikler, bağlantılar) ve CV"
gizli_sayfa: true
---
[⬅️ README'ye dön](../README.md)

# 🪪 Profil sekmesi ve CV — Supabase + Cloudflare R2 (GitHub'a commit YOK)

**Panel:** İçerik Yönetimi › *Profil: Belgeler & Bağlantılar* · CV için: Sistem & Güvenlik › *Hakkımda, Sosyal Linkler, CV & SEO* › **CV** sekmesi.

## Kurulum (bir kez)
1. Supabase SQL Editor'da sırayla `0193_profil_belgeler_ve_baglantilar.sql`, sonra **`0194_profil_cv_supabase_r2.sql`** çalıştır.
2. **Yeni kova/Worker YOK.** Mevcut `r2-arsiv-worker` (binding `MY_R2_BUCKET`, değişken `BUCKET_NAME`, secret'lar: `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, değişkenler `ACCOUNT_ID`, `SUPABASE_URL`) kodunu yeniden deploy et (`cloudflare worker/r2_arsiv_worker/worker.js`). Yeni secret/binding gerekmez.
3. Kova CORS kuralın (Rehber 04 › 4.5) `PUT` içeriyorsa ek ayar gerekmez (yükleme imzalı `PUT` ile yapılır).
4. Panelde *Sayfa & Görünürlük* › "Profil sayfası herkese açık" anahtarını aç (varsayılan KAPALI).

## Veri nerede?
| Ne | Nerede |
|---|---|
| Sayfa/bölüm görünürlüğü, başlıklar, kayıt metinleri, tarihler, `is_public` | Supabase (`profil_ayar`, `profil_kayitlari`) — sayfa tarayıcıda dinamik okunur |
| PDF / görseller | R2: `public/profil/<kayıt>/<ad>` ya da `private/profil/<kayıt>/<ad>` |
| CV ayarları | Supabase `cv_ayar`; CV dosyası R2 `public/cv/ozgecmis.pdf` ya da `private/cv/…` (+ dış bağlantı seçeneği) |

GitHub'a **hiçbir** profil/CV commit'i yazılmaz. (Tek istisna: CV panelindeki isteğe bağlı "Eski GitHub CV dosyasını sil" ve profil *fotoğrafı* — favicon/og:image statik olmak zorunda.)

## Erişim kuralları (Worker + RLS her istekte doğrular)
- `GET /p/<kayıt>/<ad>` ve `GET /cv`: sayfa açık **ve** kayıt `is_public=true` değilse 404. Yanıt: `Content-Type: application/pdf`, `Content-Disposition: inline`, `Cache-Control: no-store, must-revalidate`, `X-Robots-Tag: noindex, nofollow`.
- Sayfa kapalıyken `/profil/` hiçbir veri göstermez, ana sayfaya yönlendirir ve `noindex,nofollow` taşır.
- Kayıt silinince R2 dosyaları anında silinir (eski bağlantı 404). Herkese açık → gizli geçişte dosya `public/` → `private/` taşınır, eski `public/` kopya silinir.
- Gizli dosyayı yalnızca yetkili kullanıcı, Worker'ın kısa ömürlü (120 sn) imzalı bağlantısıyla görür.

## CV — kaynak yoksa eski CV kaybolmaz
Yeni tabloda satır yoksa panel ve `/cv/`, `_config.yml › cv_url` (eski GitHub dosyası) bilgisini okur. Panelde "Yeni sisteme al" ile R2'ye taşıyabilirsin; önce bu yapılmadan başka işlem yapılamaz (veri kaybını önlemek için).

---
## Tur 9 eklemeleri (migration 0195)
- **Herkese açma ön onayı:** "Profil sayfası herkese açık" anahtarı açılırken önce özet + onay, sonra "Arama motorlarında da görünsün mü?" sorulur. Kapatınca arama motoru görünürlüğü otomatik kapanır; menü önbelleği (45 sn, `aea_profil_menu`) silinir.
- **İndeks mantığı:** Sayfada statik noindex YOK (`profil_indeks_kontrol`). `assets/js/profil/sayfa.js` çalışma zamanında `<meta robots>` ayarlar: kapalı ya da `arama_motoru_acik=false` → noindex; ikisi de açık → index. `_headers`'tan `/icerik/profil.html` kuralı kaldırıldı. Sitemap dışı kalır (`sitemap:false`).
- **Belge türleri:** Ayarlar sekmesinde ad/simge düzenlenir, yeni tür eklenir (`profil_ayar.belge_turleri`).
- **R2 yerleşimi:** `public|private/profil/belgeler/<kayit>/<ad>`; eski `profil/<kayit>/<ad>` okunmaya devam eder. Worker uçları: `/profil/klasorler`, `/profil/alt-klasor`, `/profil/anahtar-sil`.

## Tur 9 (son)
- Sistem yedeğinin TÜM SİSTEM kapsamına Profil eklendi (migration 0198): `profil_ayar`, `profil_kayitlari` ve R2'deki `public|private/profil/belgeler/...` dosyaları. Geri yüklemede bu tabloları içe aktarma ekranı otomatik yazmaz (paketten elle).
- R2 CORS kuralına `ExposeHeaders` eklendi (rehber/04, Bölüm 4.5): toplu ZIP / birleşik PDF / profil yedeği indirmeleri için.

## Tur 11
- **Belge başına dışa aktarma:** belge ayrıntı penceresinde (herkes için herkese açık kayıtta, sende gizli kayıtta da) «Bu belgeyi dışa aktar» şeridi: PDF · .md · .txt · .json · ZIP (bilgi + tüm dosyalar). Panelde kartta «⬇ İndir» menüsü ve düzenleme penceresinde dosya başına «⬇» düğmesi.
- **İndirme paneli yenilendi (Ayarlar):** kompakt kutucuklar (ZIP, Tam yedek, Tek PDF, PDF birleştir) + açılınca otomatik yüklenen R2 klasör yöneticisi (dosya başına indir/sil).
- **Onaylar:** belge/bağlantı silme, yayınlama, gizleme ve klasör silme artık «Emin misin?» penceresiyle sorar.
- **Gizli** artık her yerde (kayıt + klasör) yeşil/kırmızı sürgü.


## Tur 12: İndir, Dışa aktar / İçe aktar
- **Tek «⬇ İndir» düğmesi** (kartta ve ayrıntıda): açılan pencere ne ineceğini listeler — Bilgi formu (**gerçek PDF**, .md, .txt, .json) ve ekli dosyalar (tek tek işaretlenir). Tek öğe seçilirse doğrudan iner, birden çoksa `<belge adı>.zip` olur (`Dosyalar/<orijinal ad>`; uzantı ve ad aynen korunur).
- **Ayarlar › Dışa aktar / İçe aktar:**
  - *Dışa aktar* önce onay penceresi açar (belge/bağlantı/klasör/dosya sayısı, toplam boyut, seçenekler: PDF bilgi formları, dosyalar, belge listesi PDF'i, ekli PDF'leri birleştir). Paket düzeni: `OKU-BENI.txt`, `Belge-Listesi.pdf`, `Belgeler/<Klasör>/<Belge>/Bilgi.pdf` + `Dosyalar/`, `Baglantilar/Baglantilar.md`, `_yedek/profil.json` (geri yükleme verisi — silme).
  - *İçe aktar* ZIP'i okur, «pakette X / yeni Y / atlanacak Z» özetini gösterir; onaydan sonra klasörleri, belgeleri, bağlantıları ve R2 dosyalarını **aynı kimliklerle** yeniden kurar. Var olan kayıtlar atlanır, hiçbiri ezilmez; «sayfa ayarlarını da yükle» isteğe bağlıdır. Supabase veritabanı değişse de çalışır (R2 dosyaları yeniden yüklenir).
- **Tüm Sistem Yedeği:** «Neler pakete girsin?» listesinde yeni **Profil (belgeler, bağlantılar, dosyalar)** bileşeni (yalnızca Site Sahibi; Tüm sistem modunda varsayılan açık). Paket içinde `profil/…` klasörü olur. İçe aktar sekmesi ZIP'te profil bulursa «Profil bulundu → Profili geri yükle…» kartı gösterir; geri yükleme aynı içe aktarıcıyla yapılır.
- **Önizleme:** liste kartlarında kapak görseli/PDF ilk sayfası artık kırpılmadan tam boy; ayrıntıda görsel, PDF, video, ses ve metin dosyaları kendi oynatıcısıyla/önizlemesiyle açılır (herkese açık sayfada da).
- **Supabase kotaları:** sınır/değer kutuları metin girişidir: `500 MB`, `0,5 GB`, `1 GB 300 MB`, yalnız sayı = GB. Altında «= 1,3 GB» yorumu görünür.
- Not: migration 0198'in profil yedek sarmalayıcıları (veritabanı tablosu dökümü) duruyor; geri yükleme için önerilen yol artık Profil paketidir.
