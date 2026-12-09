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
1. Supabase SQL Editor: **`0175_gundem_360.sql`**, ardından **`0176_gundem_kullanici_verisi_ve_yedek.sql`** (ikisi de idempotent). 0176: kullanıcıya özel `gundem_kullanici` tablosu, TTL/hız sınırı aralıkları, yedek entegrasyonu.
2. Worker dağıtımı: `cloudflare worker/gundem_360_worker/` → `wrangler deploy` (ad **`gundem-360-worker`**). Worker'ın adı/adresi **`assets/js/core/worker-envanteri.js`** dosyasında tutulur (başka yerde sabit adres yok). `SUPABASE_URL` / `SUPABASE_ANON_KEY` isteğe bağlı: [04 › 4.16](./04-cloudflare-secretlar.md).
3. **Sistem Yedeği › Depolama Durumu › Worker anahtarları**'ndan `gundem-360-worker`'ı **aç**.
4. **Yetki Ayarları › Özellikler › Gündem 360** satırından rolleri aç.

## 2. Nasıl çalışır?
- **Tarayıcıda hiçbir şey saklanmaz** (IndexedDB/localStorage yok). Tercihler, okunanlar, okuma listesi ve özel kaynaklar Supabase `gundem_kullanici` tablosundadır (kullanıcı başına tek satır, boyut sınırlı).
- **Tek Worker isteği:** seçili tüm kaynaklar tek `POST /batch` ile gider. Worker kaynakları 5 paralel bağlantıyla çeker (ücretsiz planın 6 eşzamanlı bağlantı sınırı), kaynak başına 6 sn, toplam 22 sn. Orijinal RSS olmazsa **Google News** yedeği (rozetle gösterilir).
- **Dürüst sınır:** ücretsiz planda bir Worker çağrısı en çok 50 alt-istek yapabilir (≈42 kaynak). Varsayılan seçim bunun altındadır → 1 istek. Daha fazla kaynak seçersen artan kısım için **en çok 1 ek istek** atılır.
- Önbellek Cloudflare Edge Cache'tedir (TTL ayarı). TTL 0 = önbelleksiz.

## 3. Kişiselleştirme (Supabase'de, yedeğe dahil)
Kaynak aç-kapa, kendi RSS/site ekleme, bölge/arama/tarih aralığı, okundu işareti, okuma listesi. Görünümler: **Manşet** (gazete düzeni), **Akış** (kaynaklar dengeli karışık; tek site 30 haber atsa da diğerleri görünür), **Kaynaklar** (Feedly tarzı sütun panosu).
**Veri silme:** *Kaynaklar & Verilerim › Verilerim* sekmesinde okunanlar, okuma listesi ve özel kaynaklar tek tek ✕ ile ya da "Tümünü sil" ile silinir; "Tüm Gündem 360 verilerimi sil" hepsini temizler. Okunanlar en çok 500 kayıt / 90 gün, okuma listesi 200, özel kaynak 40 ile sınırlıdır (depolama şişmez).

## 4. Yönetim ve yedek
- **Sistem Yedeği › Depolama Durumu › 🧭 Gündem 360 Worker ayarları:** Worker aç/kapa; **önbellek süresi** (dakika/saat/gün, 0 = önbelleksiz, en çok 30 gün); **hız sınırı** (0 = sınırsız); Google News yedeği. "İstek başına kaynak" ayarı kaldırıldı (zaten tek istek).
- **Yedek:** *Yedeklerim ve Verilerim › Kişisel verilerim* içinde "🧭 Gündem 360 verilerim" kartı. Veri `veritabani/json/gundem_kullanici.json` olarak yedeğe girer; geri yüklemede içe aktarmak yeterlidir (kullanıcı kimliği otomatik uyarlanır, Supabase projesi değişse de çalışır). Yönetici tablosu `gundem_ayarlari` yalnızca owner yedeğindedir.
- **Sistem Durumu › Gündem 360:** düğmeyle `/saglik` sınaması.

## 5. Güvenlik
Her `/batch` ve `/kesif` isteği Supabase JWT ister ve `gundem_yetkisi_var_mi()` ile doğrulanır; hedef URL'lerde SSRF koruması (özel/yerel adresler, kimlik bilgisi, olağandışı portlar reddedilir); CORS yalnızca site alan adlarına; harici RSS içeriği asla `innerHTML` ile basılmaz (`textContent` + güvenli DOM), bağlantılar yalnız http(s) ve `rel="noopener noreferrer"`.

## 6. Sorun giderme
| Belirti | Neden | Çözüm |
|---|---|---|
| Menüde Gündem 360 yok | Rol için özellik kapalı | Yetki Ayarları › Özellikler |
| "Worker kapalı" | `gundem-360-worker` anahtarı kapalı | Sistem Yedeği › Worker anahtarları |
| Ayar kartı "okunamadı" / "tablo yok" | 0175 / 0176 uygulanmamış | Migration'ları sırayla çalıştır |
| Bazı kaynaklar "alınamadı" | Kaynak bot engeli/yanıtsız ya da kaynak sayısı >42 | Durum bölümündeki listeye bak; Google yedeği açık olsun; seçimi azalt |
| Bazı kaynaklarda "Google News yedeği" | Orijinal RSS yok/engelli | Beklenen davranış; katalogda `rss` adresini düzelt |
| 429 | Hız sınırı | Hız sınırını artır ya da 0 (sınırsız) yap |
