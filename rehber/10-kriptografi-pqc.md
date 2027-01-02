---
layout: default
title: "Kriptografi mimarisi, algoritma geçişleri ve kuantum sonrası (PQC) hazırlık"
gizli_sayfa: true
---
[⬅️ README'ye dön](../README.md)

[📖 Site Rehberi](./01-site-rehberi.md) · [🔐 Supabase Sistemi](./02-supabase-sistemi.md) · [☁️ Cloudflare Secret & Ayarlar](./04-cloudflare-secretlar.md) · **🔏 Kriptografi & PQC**

---

# 🔏 Kriptografi mimarisi, algoritma geçişleri ve PQC hazırlığı

Bu sayfa, sitenin kullandığı **tüm kriptografik ilkelleri**, hangi verinin hangi algoritmayla korunduğunu, algoritma geçişlerinin
**geriye dönük uyumu nasıl koruduğunu** ve kuantum sonrası (PQC) yol haritasını anlatır. Panel › Sistem › **Kriptografi & PQC** sekmesi
aynı içeriği **sekmenin içinde (Rehber bölümü)** gösterir; bu dosya depodaki kalıcı karşılığıdır ve GitHub'da okunur (Pages sitesinde yayınlanmaz).
Sekme varsayılan olarak yalnızca Site Sahibi'ne görünür; Yönetici için Yetki Ayarları › Özellikler'den açılır.

**Yeni özellik eklerken:** `assets/js/kripto-pqc/kripto-kayit.js` dosyasına kayıt ekle (kriptografi kullanıyorsa `OZELLIKLER`, kullanmıyorsa gerekçesiyle `KRIPTOSUZ`).
Sekmedeki *Denetim* bölümü, kaydı olmayan menü sekmelerini otomatik uyarır; *Özellikler* bölümü kartı ve canlı sınamayı kendisi çizer.

> Dürüstlük notu: aşağıdaki tablolar depodaki gerçek kullanımı yansıtır. Bir şey yeni bir algoritmaya taşındıysa "yeni kayıtlar" ile
> "eski kayıtlar" ayrı ayrı belirtilir; hiçbir eski kayıt sessizce geçersiz kılınmaz.

---

## 1. Kuantum tehdidi — iki ayrı soru {#tehdit}

| Saldırı | Etkilediği | Etki | Sonuç |
|---|---|---|---|
| **Grover** | Simetrik şifre, özet (hash), HMAC | Etkin güvenliği yarıya indirir (n bit → ~n/2) | AES-256 (~128 bit) ve SHA-384 (~192 bit ön-görüntü) yeterli kalır. SHA-256 (~128 bit) kırık **değildir**; uzun ömürlü kayıtlarda pay için SHA-384 tercih edilir. |
| **Shor** | RSA, Diffie-Hellman, ECDH/ECDSA | Polinom zamanda **kırar** | RSA-OAEP-2048 ve X25519 kuantum bilgisayara açıktır. Çözüm daha uzun anahtar değil, **PQC algoritması** (ML-KEM, ML-DSA) kullanmaktır. |

Asıl risk **"şimdi topla, sonra çöz"**dür: bugün kaydedilen şifreli trafik/zarf, yeterince güçlü bir kuantum bilgisayar çıktığında çözülebilir.
Bu yüzden uzun süre gizli kalması gereken **anahtar anlaşması/zarflama** katmanı (RSA) önceliklidir; özetler ve simetrik şifreler değil.

---

## 2. Algoritma envanteri {#envanter}

| Kullanım | Algoritma | Kuantum durumu | Nerede |
|---|---|---|---|
| Notlar, mesajlar, dosyalar, kasa, yedekler | **AES-256-GCM** | Yeterli (Grover payı var) | `assets/js/notlar/kasa.js`, `assets/js/r2-arsiv/e2ee.js` |
| Parola → anahtar türetme (Notlar Kasası) | **PBKDF2**, 600.000 tur; yeni: SHA-384, eski: SHA-256 | Yeterli | `assets/js/notlar/kasa.js`; sütun `not_kasasi.kdf_alg` |
| Kurtarma kiti (80-bit kod → anahtar) | **PBKDF2**, 600.000 tur; yeni: SHA-384, eski: SHA-256 | Yeterli | `assets/js/kurtarma-kiti/kit.js`; sütun `e2ee_kullanici_anahtarlari.kit_kdf_alg` |
| Mesaj yedek dosyası | PBKDF2-SHA384 (dosya kendini tanımlar: `kdf.ad`) | Yeterli | `assets/js/sistem-yedek/mesaj-yedek.js` |
| Silme makbuzu mührü | **SHA-384** (yeni), SHA-256 (eski makbuzlar) | Yeterli | `silme_makbuzlari.belge_hash_alg` |
| 2FA yedek kodları | **80 bit** rastgelelik; satır-tuzlu **SHA-384** (yeni), tuzsuz SHA-256 (eski) | Yeterli | `mfa_yedek_kodlar.hash_alg` |
| Gatekeeper çerezi | **HMAC-SHA-384** (v2); v1 HMAC-SHA-256 en çok 120 dk geçerli | Yeterli | `functions/_middleware.js` |
| Havastil site anahtarı şifreleme | **HKDF-SHA-384** (v2); v1 yalnızca okunur | Yeterli | `cloudflare worker/havastil-worker/worker.js` |
| R2 imzaları (AWS SigV4) | HMAC-SHA-256 | Protokol gereği; sorun değil | `cloudflare worker/r2-imza-worker/worker.js` |
| CSP betik özetleri | SHA-256 | Protokol gereği | `_plugins/csp_hash_enjekte.rb` |
| E2EE sohbet/dosya anahtar zarflama | **RSA-OAEP-2048 (SHA-256)** | **Shor'a açık** | `assets/js/r2-arsiv/e2ee.js` |
| Gündem 360 (oturum → Worker yetkisi, kullanıcı verisi) | Supabase JWT **HS256** (simetrik) + TLS; yeni ilkel **eklenmedi** (RSA/ECDH/ECDSA yok) | Yeterli (simetrik) / TLS hibrit | `assets/js/gundem/depo.js`, `cloudflare worker/gundem-360-worker/worker.js` |
| Tarayıcı ⇄ Cloudflare | TLS 1.3, **X25519MLKEM768** (tarayıcı sunuyorsa) | Hibrit PQC (Cloudflare yönetir) | Cloudflare edge |

> **Gündem 360 notu:** verisi (okunanlar, okuma listesi, son çekim kopyası) uçtan uca şifreli değildir; RLS ile korunur ve sağlayıcı tarafında diskte şifrelidir. Gizlilik ihtiyacı artarsa Notlar Kasası modeli uygulanabilir. Worker'daki Supabase **anon** anahtarı herkese açık bir değerdir (siteyle aynı); gizli Secret key hiçbir dosyada bulunmaz.

TLS el sıkışmasını tarayıcı JavaScript'i **göremez**; bu yüzden panel bu satırı "dışarıdan doğrula" olarak işaretler ve
[Cloudflare PQ sınaması](https://pq.cloudflareresearch.com/) bağlantısını verir. Cloudflare Dashboard › SSL/TLS › Edge Certificates:
TLS 1.3 = On, Minimum TLS ≥ 1.2.

---

## 3. Algoritma çevikliği: kayıt başına etiket {#cio}

İlke: **her saklanan kriptografik çıktı hangi algoritmayla üretildiğini kendisi söyler.** Doğrulayıcı etikete bakar; etiket yoksa
"eski" kabul edilir. Böylece yeni algoritmaya geçmek, eskileri bozmadan mümkün olur.

| Veri | Etiket | Etiket yoksa |
|---|---|---|
| Silme makbuzu | `belge_hash_alg` (`sha256` / `sha384`) | `sha256` |
| 2FA yedek kodu | `hash_alg` + `kod_tuz` | `sha256`, tuzsuz |
| Not Kasası zarfı | `kdf_alg` (`PBKDF2-SHA256` / `PBKDF2-SHA384`) | `PBKDF2-SHA256` |
| Kurtarma kiti zarfı | `kit_kdf_alg` | `PBKDF2-SHA256` |
| Mesaj yedek dosyası | `kdf.ad` (dosya içinde) | `PBKDF2-SHA256` |
| Havastil sayaç sırrı özeti | `sha384:` öneki | 64 hane SHA-256 |

Yeni bir algoritma eklerken sıra: **(1)** doğrulayıcıyı hem eski hem yeni etiketi okuyacak şekilde yayınla, **(2)** yeni kayıtları
yeni etiketle yaz, **(3)** isteğe bağlı olarak eskileri kullanıcı doğrulandığında taşı, **(4)** eski etiketi **asla** silme (arşiv/makbuz doğrulaması için).

---

## 4. Anahtar türetme geçişi: PBKDF2-SHA256 → SHA-384 {#kdf-gecisi}

**Neden zarf yeniden sarılır?** KDF'nin hash'i değişince aynı paroladan **farklı** anahtar çıkar; eski zarf yeni hash'le açılamaz. Bu yüzden
geçiş, parolanın bilindiği anda — kullanıcı kilidi açtığında — yapılır.

**Notlar Kasası (`not_kasasi`):**

1. Kullanıcı parolayı girer; istemci `kdf_alg`'e göre (etiket yoksa SHA-256) anahtarı türetir ve DEK'i açar.
2. `kdf_alg = PBKDF2-SHA256` ise istemci yeni tuz + SHA-384 ile DEK'i yeniden sarar.
3. Güncelleme **atomiktir**: `update … where user_id = … and rev = <okunan rev> and kdf_alg = 'PBKDF2-SHA256'`. İki cihaz aynı anda açarsa yalnızca biri
   kazanır; kaybeden 0 satır görür ve vazgeçer. Veri hiçbir durumda yarım yazılmaz.
4. Hata olursa (ağ, migration yok, yarış) kasa zaten açıktır ve eski zarf geçerli kalır; bir sonraki açılışta yeniden denenir.
5. Başka bir cihazda önbelleğe alınmış eski anahtar geçersiz olur; o cihaz parolayı bir kez yeniden ister (parola değiştirmeyle aynı davranış).

**Kurtarma kiti (`kit_kdf_alg`):** kod doğrulandığında `e2ee_kit_kdf_yukselt` RPC'si çağrılır. RPC yalnızca satır hâlâ istemcinin okuduğu **eski tuz + IV +
eski algoritmada** ise yazar (karşılaştır-ve-değiştir); aksi halde `false` döner. Kodun kendisi (80 bit) değişmez, yalnızca sarma değişir.

**Yeni kayıtlar** doğrudan SHA-384 ile yazılır. **Eski yedek dosyaları** (kendi `kdf.ad`'ı veya etiketsiz) açılmaya devam eder.

Geri alma: sütunlar ve etiketler geriye dönük uyumludur; site kodu eski sürüme dönerse SHA-384'e taşınmış zarflar **açılamaz**. Bu yüzden önce migration,
sonra site yayınlanır ve geri dönüş gerekiyorsa taşınan zarfların sayısı (Kriptografi & PQC sekmesi › Geçiş durumu) kontrol edilir.

---

## 5. 2FA yedek kodları: 80 bit {#yedek-kod}

- Yeni kodlar `XXXX-XXXX-XXXX-XXXX-XXXX` biçimindedir: 10 bayt (80 bit) rastgelelik, 20 onaltılık hane, okunabilirlik için 4'lü bloklar.
- Saklama: satır-tuzlu SHA-384. Düz kod veritabanında tutulmaz.
- **Eski kodlar** (10 haneli, 40 bit, tuzsuz SHA-256) kullanıcı yeni kod üretene kadar geçerli kalır. Doğrulama, tire/boşluk/küçük-büyük harf farkını yok sayar ve
  hem eski hem yeni etiketi dener.
- Brute-force koruması: art arda hatalı denemede hesap geçici kilitlenir (`yedek_kod_basarisiz_sayisi`, `yedek_kod_kilit_bitis`).
- Eski kodlar 40 bit olduğundan, kullanıcılara **yeni kod üretmeleri** önerilir (Hesabım › 2FA › Yedek kodları yenile).

---

## 6. Yol haritası: RSA-OAEP-2048 → hibrit ML-KEM {#yol-haritasi}

**Durum: bilinçli olarak UYGULANMADI.** Gerekçe: WebCrypto'da ML-KEM henüz yaygın değil; kullanmak harici bir kütüphane (paket boyutu, denetim, CSP/yayın zinciri
yükü) gerektirir. Aşağıdaki plan, hazır olunduğunda izlenecek mimaridir.

**Hedef:** her zarf, **iki bağımsız** anahtar anlaşmasının birleşimiyle korunur; biri kırılsa bile gizlilik sürer.

```
DEK (AES-256-GCM)
   │ sar
   ▼
KEK = HKDF-SHA-384( ss_rsa ‖ ss_mlkem , info = "zarf-v2" ‖ kullanıcı_id ‖ sürüm )
   ├── ss_rsa   : RSA-OAEP ile sarılmış rastgele 32 bayt (mevcut yol, geriye dönük)
   └── ss_mlkem : ML-KEM-768 encapsulate (alıcının KEM açık anahtarı)
```

Adımlar:

1. **Şema sürümü:** zarf JSON'una `v` ve `alg: "RSA2048+MLKEM768"` alanı. v1 zarflar okunmaya devam eder.
2. **Anahtar çifti:** `e2ee_kullanici_anahtarlari`'na `kem_acik`, `kem_gizli_sarili` (DEK ile sarılı) ve `kem_alg` sütunları; açık anahtar yayını mevcut RSA açık anahtarıyla aynı kanaldan.
3. **Kütüphane seçimi:** önce tarayıcı WebCrypto `ML-KEM-768` (panel sekmesindeki canlı sınama bunu gösterir); yoksa denetlenmiş, bağımlılıksız bir saf-JS gerçekleme,
   self-host edilir (CDN yok) ve CSP özeti derlemede enjekte edilir.
4. **Yazma:** yeni zarflar hibrit; alıcının KEM anahtarı yoksa RSA-only'ye düşülür (etiket bunu açıkça belirtir).
5. **Okuma:** v1 (RSA) + v2 (hibrit) ikisi de açılır. v1'in kaldırılması ancak tüm kullanıcılar taşındıktan sonra, ayrı bir karar olarak.
6. **Taşıma:** kullanıcı kilidi açtığında, kendi sahip olduğu zarfları yeniden sarar (bölüm 4'teki atomik/rev-korumalı desenle). Başkasının açık anahtarıyla sarılmış zarflar
   gönderen tarafından yeniden yazılır.
7. **İmzalar** (ileride): makbuz mührü gibi uzun ömürlü ispatlar için ML-DSA-65 imzası, SHA-384 özetinin yanına **ek** olarak (hibrit imza).

Tetikleyici ölçütler: (a) WebCrypto'da ML-KEM'in Chrome, Firefox ve Safari'de stabil olması **veya** denetlenmiş küçük bir kütüphane bulunması; (b) E2EE zarflarının
uzun süre gizli kalması gereken içerik taşıması. Sekmedeki canlı sınama (a)'yı izlemenin en kolay yoludur.

---

## 7. Sorun giderme {#sorun-giderme}

| Belirti | Olası neden | Çözüm |
|---|---|---|
| Not Kasası açılıyor ama "yükseltme atlandı" uyarısı konsolda | `0171` migration'ı henüz uygulanmamış ya da yarış kaybedilmiş | Migration'ı uygula; kasa bir sonraki açılışta kendini yükseltir. |
| Yeni kasa kurulamıyor / `kdf_alg` kısıt hatası | Site yayınlandı, migration uygulanmadı | `0171`'i çalıştır (idempotent). |
| Kurtarma kiti üretilemiyor (`e2ee_kit_kaydet` bulunamadı) | Eski RPC imzası; yeni 5 parametreli sürüm yok | `0171`'i çalıştır. |
| Eski yedek kodu çalışmıyor | Kod yenilenmiş (eski satırlar silinir) veya kilit süresi | Yeni kodları kullan; kilit bitişini bekle. |
| Sekme görünmüyor | Varsayılan kapalı | Site Sahibi: Yetki Ayarları › Özellikler › Kriptografi & PQC Sekmesi. |
| Sekmede "geçiş sayaçları okunamadı" | `0171` yok veya yetki kapalı | Migration'ı uygula; rolü kontrol et. |

---

## 8. Yayın sırası {#yayin-sirasi}

1. **Migration `0171`** (Supabase SQL Editor) — idempotent; iki kez çalıştırmak güvenlidir.
2. Site (GitHub Pages) yayını.
3. Worker'lar (değişenler varsa).
4. Doğrulama: Kriptografi & PQC sekmesi › Geçiş durumu; yeni bir yedek kodu üretip kullan; Not Kasası'nı aç-kapat ve sayaçların `PBKDF2-SHA384`'e kaymasını izle.

---

## 9. Ek güvenlik önerileri {#ek-guvenlik}

- **Sırlar:** Secret key (`sb_secret_…`) ve gerçek sırlar yalnızca Supabase/Cloudflare Secrets'ta durur; depoda yalnızca herkese açık Publishable (`anon` rolü) anahtar bulunur (tasarım gereği). Depoya sır girdiyse hemen yenile (rotate).
- **CSP:** `_headers` içindeki sıkı CSP'yi koru; yeni kod `innerHTML`/inline script kullanmaz (`el()`/`textContent`).
- **Oran sınırı + Turnstile:** herkese açık uçlarda (hesap-var-mi vb.) günlük sınırlar ve Turnstile açık kalsın; `OZET_TUZ` ile IP/e-posta özetleri HMAC'lenir.
- **Hesap güvenliği:** Site Sahibi/Yönetici hesaplarında MFA zorunlu tut; yedek kodlarını çevrimdışı sakla.
- **PQC:** simetrik şifreleme için AES-256 ve SHA-384/512 kullanımına devam (kuantuma dayanıklı kabul edilir); asimetrik tarafta tarayıcılar/Cloudflare hibrit ML-KEM (X25519MLKEM768) TLS'ini zaten sunar — ek işlem gerekmez. Uygulama-düzeyi ML-KEM/ML-DSA için kararlı tarayıcı API'si henüz yoktur; yayınlandığında bu sekme üzerinden geçiş planlanır.
- **Dürüst not:** hiçbir yazılım "sıfır saldırı" garantisi veremez; bu liste riski azaltır.
