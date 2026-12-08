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
1. Supabase SQL Editor: **`0175_gundem_360.sql`** (idempotent; iki kez çalıştırmak güvenlidir).
2. Worker dağıtımı: `cloudflare worker/gundem_360_worker/` klasöründen `wrangler deploy` (Worker adı **`gundem-360-worker`**). `SUPABASE_URL` ve `SUPABASE_ANON_KEY` Secret'ları **isteğe bağlıdır** (aşağıda §5; Cloudflare Secret rehberi: [04 › 4.16](./04-cloudflare-secretlar.md)).
3. **Sistem Yedeği › Depolama Durumu › Worker anahtarları**'ndan `gundem-360-worker`'ı **aç** (varsayılan KAPALI).
4. **Yetki Ayarları › Özellikler › Gündem 360** satırından rolleri aç (`owner, admin, manager, editor, special_user, user`; varsayılan hepsi kapalı, owner satırı seed'de açık).

## 2. Nasıl çalışır?
| Katman | Ne yapar | Kota etkisi |
|---|---|---|
| 1 · Tarayıcı | Akışlar IndexedDB'de (kullanıcıya özel veritabanı) 30 dk saklanır | Süre dolmadan 0 istek |
| 2 · Doğrudan | CORS izni veren RSS'ler tarayıcıdan çekilir (5 eşzamanlı) | Worker'a uğramaz |
| 3 · Worker batch | CORS engelli kaynaklar TEK `POST /batch` isteğiyle; ham baytlar geri geçirilir, ayrıştırma tarayıcıda | 1 istek / yükleme; yanıt Edge Cache'te TTL boyunca |
| 4 · Yedek | Orijinal RSS yoksa **Google News** (`site:alanadi when:7d`) — arayüzde rozetle gösterilir | Ayardan kapatılabilir |
| 5 · Eski kopya | Kaynak yanıtsızsa ≤24 saatlik eski kopya | — |

Ücretsiz plan sınırları (10 ms CPU, 50 alt-istek, 100 bin istek/gün) için: alt-istek bütçesi **44**, istek başına en çok **20** kaynak (varsayılan 8), kaynak başına 8 sn zaman aşımı ve 1,5 MB üst sınır, IP başına hız sınırı. Bütçeyi aşan kaynaklar atlanır; tarayıcı bunları sonraki partide yeniden dener.

## 3. Kişiselleştirme (yalnızca tarayıcıda)
Bölge/disiplin/kaynak aç-kapa; kendi site ya da RSS/Atom bağlantını ekleme (otomatik RSS keşfi; bulunamazsa Google News `site:` yedeği ve bildirim); sekmeler (Günün Özeti, Ekonomi, Teknoloji, Dünya & Jeopolitik, Think-Tank Raporları, Özel Listem); tarih aralığı (Bugün, 3/7/30 gün); arama; tahmini okuma süresi; okundu işaretleme; okuma listesi. Tüm bunlar kullanıcının tarayıcısında kalır; "Yerel verileri sil" düğmesi hepsini temizler.

## 4. Yönetim
- **Yetki Ayarları › Özellikler › Gündem 360:** rol başına anahtar (owner dahil).
- **Sistem Yedeği › Depolama Durumu › 🧭 Gündem 360 Worker ayarları:** Worker aç/kapa, önbellek süresi (TTL, 5–240 dk; öneri 30–60), batch boyutu (1–20; öneri 6–10), hız sınırı (1–120/dk/IP), Google News yedeği aç/kapa. Worker ayarları ≤60 sn içinde alır. Sert kapatma / günlük istek sınırı için genel **Worker anahtarları** kartı.
- **Sistem Durumu › Gündem 360:** düğmeyle `/saglik` sınaması, anahtar/ayar durumu, çalışma mantığı.

## 5. Güvenlik
Her `/batch` ve `/kesif` isteği Supabase JWT ister ve `gundem_yetkisi_var_mi()` ile doğrulanır; hedef URL'lerde SSRF koruması (özel/yerel adresler, kimlik bilgisi, olağandışı portlar reddedilir); CORS yalnızca site alan adlarına; harici RSS içeriği asla `innerHTML` ile basılmaz (`textContent` + güvenli DOM), bağlantılar yalnız http(s) ve `rel="noopener noreferrer"`.

## 6. Sorun giderme
| Belirti | Neden | Çözüm |
|---|---|---|
| Menüde Gündem 360 yok | Rol için özellik kapalı | Yetki Ayarları › Özellikler |
| "Worker kapalı" | `gundem-360-worker` anahtarı kapalı | Sistem Yedeği › Worker anahtarları |
| Ayar kartı "okunamadı" | 0175 uygulanmamış | Migration'ı çalıştır |
| Bazı kaynaklarda "Google News yedeği" | Orijinal RSS yok/engelli | Beklenen davranış; katalogda `rss` adresini düzelt |
| 429 | Hız sınırı | Ayarlardan `hiz_dk` artır / biraz bekle |
