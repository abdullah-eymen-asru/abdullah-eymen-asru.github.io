---
layout: default
title: "Gündem 360 — Küresel Strateji İstihbarat Paneli"
gizli_sayfa: true
---
[⬅️ README'ye dön](../README.md)

[📖 Site Rehberi](./01-site-rehberi.md) · [🔐 Supabase Sistemi](./02-supabase-sistemi.md) · [☁️ Cloudflare Secret & Ayarlar](./04-cloudflare-secretlar.md) · **🧭 Gündem 360**

---

# 🧭 Gündem 360 — Küresel Strateji İstihbarat Paneli

Panelde **Araçlar › 🧭 Gündem 360**. Dünya ajansları, ekonomi, teknoloji, siyaset bilimi/Uİ dergileri ve bölgelere göre etiketli think-tank kaynaklarını (82 kaynaklık katalog) tek bir editoryal "10 dakikalık bülten" ekranında toplar. **Haber/makale içeriği hiçbir yerde saklanmaz** (ne Supabase ne R2).

## 1. Kurulum (sırayla)
1. Supabase SQL Editor: **`0175_gundem_360.sql`**, ardından **`0176_gundem_kullanici_verisi_ve_yedek.sql`** **`0177_gundem_yonetim_kota_geri_al_akis.sql`** **`0178_gundem_kullanici_bazli_erisim.sql`** **`0179_gundem_gunluk_worker_siniri.sql`**, **`0180_gundem_kota_listesi_ve_kalan.sql`** ve **`0181_gundem_cekim_oturumu.sql`** (hepsi idempotent; sırayla). 0179: kullanıcı başına günlük Worker istek sınırı (UTC günü). Worker'ı yeniden deploy et (sayaç çağrısı); 0179 uygulanmamışsa Worker eski yetki yoluna düşer ve sınır uygulanmaz. 0178: kullanıcı bazlı erişim (rol kapalı olsa da özel izinle aç / rol açık olsa da kullanıcı için kapat). 0177: site sahibi kota/kapatma/silme-geri alma + cihazlar arası son çekim kopyası. 0176: kullanıcıya özel `gundem_kullanici` tablosu, TTL/hız sınırı aralıkları, yedek entegrasyonu.
2. Worker dağıtımı: `cloudflare worker/gundem-360-worker/` → `wrangler deploy` (ad **`gundem-360-worker`**). Worker'ın adı/adresi **`assets/js/core/worker-envanteri.js`** dosyasında tutulur (başka yerde sabit adres yok). `SUPABASE_URL` / `SUPABASE_ANON_KEY` isteğe bağlı: [Cloudflare rehberi › gundem-360-worker](./04-cloudflare-secretlar.md).
3. **Sistem Yedeği › Depolama Durumu › Worker anahtarları**'ndan `gundem-360-worker`'ı **aç**.
4. **Yetki Ayarları › Özellikler › Gündem 360** satırından rolleri aç. Tek bir kullanıcı için istisna: **Sistem Yedeği › Depolama Durumu › 👥 Gündem 360 kullanıcı verileri › Kullanıcı bul** → kullanıcıyı bul → *Erişim*: «Rol ayarını izle» / «Özel izinle AÇ» / «Bu kullanıcı için KAPAT» → *Erişimi uygula*. Menü, panel ve Worker aynı karar fonksiyonunu (`gundem_yetkisi_var_mi`) kullanır.

## 2. Nasıl çalışır?
- **Tarayıcıda hiçbir şey saklanmaz** (IndexedDB/localStorage yok). Tercihler, okunanlar, okuma listesi, özel kaynaklar ve **son çekim kopyası** Cloudflare D1'dedir (`icerik` veritabanı; `veri-api-worker` okur/yazar). Kota ve erişim kuralları Supabase'te durur. Kurulum için bkz. [05](./05-d1-gecisi.md).
- **Cihazlar arası kopya:** Bir cihazda çekilen haberlerin künyeleri hesabına kaydedilir. Başka cihazdan girince önce bu kopya gösterilir (Worker isteği yok); en üstte **"Son çekim: 10 Aralık 2026 02:41:07"** (yalnızca tarih-saat) görünür. Yalnızca bayat (30 dk+; elle Yenile'de 5 dk+) ya da eksik/başarısız kaynaklar yeniden çekilir. "Tümünü yeniden çek" hepsini zorlar. Yenileme başarısız olursa eski kopya "Eski kopya" rozetiyle korunur.
- **Çekim zinciri (kaynak başına):** orijinal RSS → Google News → Bing News → okuma vekili. Biri çalışınca durur; rozet hangisinin kullanıldığını gösterir. Worker önce TÜM orijinalleri dener, kalan bütçeyle yedekleri dener; yetmeyenleri "butçe/süre/yedek bekliyor" diye döner ve istemci **kaldığı yerden** devam eder (aynı iş tekrarlanmaz; en çok 4 geçiş; ilerleme yoksa durur).
- **Dürüst sınır:** ücretsiz planda bir Worker çağrısı en çok 50 alt-istek yapabilir (≈44 kullanılır). 82 kaynağın hepsi bayatsa 2–3 çağrı gerekir; sonraki yenilemelerde yalnızca bayat olanlar gider (genelde 0–1 çağrı). Worker 5 paralel bağlantı kullanır (6 eşzamanlı sınır); orijinal 5 sn, yedek 6,5 sn, toplam 38 sn.
- Bazı siteler (AP, Brookings, Carnegie…) bulut IP'lerini engeller; bunlar için Google/Bing/vekil denenir. Hepsi başarısız olursa kaynak "alınamadı" listesinde nedeniyle görünür.
- Önbellek Cloudflare Edge Cache'tedir (TTL ayarı; 0 = önbelleksiz).

## 3. Kişiselleştirme (Supabase'de, yedeğe dahil)
Kaynak aç-kapa, kendi RSS/site ekleme, bölge/arama/tarih aralığı, okundu işareti, okuma listesi. Görünümler: **Manşet** (gazete düzeni), **Akış** (kaynaklar dengeli karışık; tek site 30 haber atsa da diğerleri görünür), **Kaynaklar** (Feedly tarzı sütun panosu).
**Veri silme:** *Kaynaklar & Verilerim › Verilerim* sekmesinde okunanlar, okuma listesi ve özel kaynaklar tek tek ✕ ile ya da "Tümünü sil" ile silinir; "Tüm Gündem 360 verilerimi sil" hepsini temizler. Okunanlar en çok 500 kayıt / 90 gün, okuma listesi 200, özel kaynak 40 ile sınırlıdır (depolama şişmez).

## 4. Yönetim ve yedek
- **Sistem Yedeği › Depolama Durumu › 🧭 Gündem 360 Worker ayarları:** Worker aç/kapa; önbellek süresi (dakika/saat/gün, 0 = önbelleksiz); hız sınırı (0 = sınırsız); yedek zinciri (Google/Bing/vekil) aç/kapa.
- **👥 Gündem 360 kullanıcı verileri (yalnızca Site Sahibi):** *Genel kural* — kaydetme açık/kapalı, okundu/okuma listesi/özel kaynak kotası (varsayılan **sınırsız**, 0 = sınırsız), okundu saklama günü, silmeyi geri alma süresi (varsayılan 5 dk). *Kullanıcı bazlı* — kaydı kapat ya da kota koy, kullanıcının verisini (okundu / liste / özel kaynak / tercih / tümü) sil. Listeler kendi içinde kayar, aranabilir. **Hatalı silme → "Geri alınabilir silmeler" listesinden süre içinde "↩ Geri al".** Site sahibi hesabı hiçbir kurala takılmaz. Kurallar veritabanında uygulanır.
- **Kullanıcı tarafı (Kaynaklar & Verilerim › Verilerim):** her kutu kendi içinde kayar, aranabilir, sayfalıdır; tek tek ✕ ya da toplu silme. Toplu silmeden sonra yeşil çubuktan süre dolmadan "Geri al".
- **Yedek:** *Kişisel verilerim* içinde "🧭 Gündem 360 verilerim". Veri `veritabani/json/gundem_kullanici.json` olarak girer; içe aktarmak yeterlidir. Site sahibi tam yedeği ayrıca `gundem_ayarlari`, `gundem_kota`, `gundem_kullanici_kural` tablolarını içerir. `gundem_akis` (son çekim kopyası) türetilmiş veri olduğu için yedeğe girmez.
- **Sistem Durumu › Gündem 360:** düğmeyle `/saglik` sınaması.

## 4b. Günlük Worker istek sınırı (UTC)
Sistem Yedeği › Depolama Durumu › 👥 kartında **Genel günlük sınır** (0 = sınırsız, varsayılan) ve her kullanıcının **Kural › Günlük Worker istek sınırı** alanı (boş = genel, 0 = o kullanıcı için sınırsız, sayı = günlük en çok istek). **Gün UTC gününe göredir (Türkiye saatine göre değil):** sayaç her gün 00:00 UTC'de (TR 03:00) sıfırlanır; Worker aynı saatle çalışır. Sayılan: kullanıcının Worker'a gönderdiği her `/batch` ve `/kesif` isteği (bir "Yeni haberleri getir" 1–3 istek olabilir). Site sahibi muaftır. Aşılınca Worker 429 + `gunluk:true` döner, kullanıcı "Günlük Worker istek sınırına ulaştın" görür. Sayaç Supabase'de (`gundem_istek_sayac`) atomik tutulur; kullanıcıya özel sınırlar tam yedeğe girer.

**Düğmeler:** *Yeni haberleri getir* yalnızca eskiyen/eksik kaynakları günceller (hızlı, kota harcamaz). *Hepsini baştan çek* tüm kaynakları sıfırdan çeker. Üstte yalnızca "Son çekim: tarih saat" yazar (geçen süre yazılmaz).

## 5. Güvenlik
**Worker'daki Supabase bilgileri risk mi?** Hayır: `VARSAYILAN_SB_URL` ve `VARSAYILAN_SB_ANON` herkese açık proje adresi ve `anon` rolü anahtarıdır (siteyle aynı değerler; veriyi RLS korur). Asla Secret key'i (`sb_secret_…`) repoya/Worker koduna yazma; istersen `SUPABASE_URL` / `SUPABASE_ANON_KEY` ortam değişkenleriyle geçersiz kıl.

**Özel kaynak kaldırma:** Kaynaklar › Özel listem'de her özel kaynağın yanında 🗑 düğmesi vardır; kaldırınca listeden, seçimden ve Supabase'deki son çekim kopyasından silinir.

Her `/batch` ve `/kesif` isteği Supabase JWT ister ve `gundem_yetkisi_var_mi()` ile doğrulanır; hedef URL'lerde SSRF koruması (özel/yerel adresler, kimlik bilgisi, olağandışı portlar reddedilir); CORS yalnızca site alan adlarına; harici RSS içeriği asla `innerHTML` ile basılmaz (`textContent` + güvenli DOM), bağlantılar yalnız http(s) ve `rel="noopener noreferrer"`.

## 6. Sorun giderme
| Belirti | Neden | Çözüm |
|---|---|---|
| Menüde Gündem 360 yok | Rol için özellik kapalı | Yetki Ayarları › Özellikler |
| "Worker kapalı" | `gundem-360-worker` anahtarı kapalı | Sistem Yedeği › Worker anahtarları |
| Ayar kartı "okunamadı" / "tablo yok" | 0175 / 0176 / 0177 uygulanmamış | Migration'ları sırayla çalıştır |
| Bazı kaynaklar "alınamadı" | Kaynak bot engeli/yanıtsız ya da kaynak sayısı >42 | Durum bölümündeki listeye bak; Google yedeği açık olsun; seçimi azalt |
| Bazı kaynaklarda "Google News yedeği" | Orijinal RSS yok/engelli | Beklenen davranış; katalogda `rss` adresini düzelt |
| 429 | Hız sınırı | Hız sınırını artır ya da 0 (sınırsız) yap |


## Bir çekim = 1 kota, paralel parçalar, süre tahmini (7. tur)
- **Neden birden çok Worker çağrısı?** Cloudflare ücretsiz planında bir Worker çağrısı en çok 50 alt-istek (dış istek) yapabilir; her kaynak ≥1 alt-istektir. Bu yüzden 100+ kaynak tek çağrıya sığmaz.
- **Kota:** tarayıcı her çekim için rastgele bir *oturum* kimliği üretir; `0181` ile oturumun yalnızca ilk çağrısı günlük kotadan düşer (devam çağrıları: en çok 20, 5 dk içinde). Hız sınırı da oturum başına bir kez sayılır.
- **Hız:** kaynaklar eşit parçalara bölünüp en çok 4 çağrı **aynı anda** gönderilir; yalnızca yedek zinciri gereken kaynaklar sonraki turda tekrar istenir (en çok 4 tur). Durum çubuğunda ilerleme ve **tahmini kalan süre** (bu oturumdaki önceki çekimlerin ölçümüne göre) görünür; çekim bitince süre ve oturum ortalaması gösterilir.
- **Gerçekten tek çağrı:** ücretli Workers planında Worker'a düz değişken `ALT_ISTEK_LIMITI` (ör. `900`) ekle → tarayıcı `/saglik`'tan okuyup tüm kaynakları tek çağrıda ister.
- **Kullanıcı başına günlük kota listesi** (Sistem Yedeği › Depolama Durumu › 👥 Gündem 360 kullanıcı verileri): tüm hesaplar, bugünkü kullanım/kalan, kişiye özel sınır (0180).

## 8. tur — davranış değişiklikleri
- **Sayfa açılınca kendiliğinden çekim YOK.** Haberler yalnızca “⟳ Haberleri getir” (ya da “Hepsini baştan çek”) ile çekilir; başka cihazda çekilmiş son kopya (Supabase) açılışta zaten gösterilir. Kota yalnızca bu düğmelere basınca harcanır.
- **Tek çekimde 30 gün:** her çekim son 30 günü getirir; Bugün / 3 / 7 / 30 gün düğmeleri yalnızca süzgeçtir (yeniden çekim gerektirmez).
- **Ölü RSS algılama:** orijinal RSS en yeni yazısı 45 günden eskiyse (ya da boşsa) akış “ölü” sayılır ve Google/Bing yedeği denenir; yedek de bir şey getirmezse orijinal “Eski akış” rozetiyle korunur. (CSIS'in `rss.xml` adresi gibi yıllardır güncellenmeyen akışlar bu yüzden “Bu aralıkta haber yok” gösteriyordu.) Bing yedeği artık tarihe göre sıralı sorgulanır.
- Kaynak kartlarında **site adına tıklayınca kaynağın ana sayfası** yeni sekmede açılır.
- Kataloğa eklendi: **Al-Monitor**, **Türkiye Araştırmaları Vakfı (TAV)**, **KÜME — Kültür ve Medeniyet Vakfı** (kumevakfi.org; RSS yok → Google/Bing yedeği). Üçü “önerilen başlangıç”tadır; mevcut kullanıcılar “Kaynaklar & Verilerim”den işaretleyerek ekler.
- **Sistem Yedeği › Gündem 360 kullanıcı verileri** yeniden tasarlandı: tek “Hesaplar” listesi (tüm hesaplar), kişi bazlı günlük çekim hakkı ve erişim aynı formda, “verilerini yönet / sil” hesabın içinde, sayı alanları yalnızca rakam kabul eder, “Listeyi yenile” tüm hesapların bugünkü kullanımını da yeniler.
