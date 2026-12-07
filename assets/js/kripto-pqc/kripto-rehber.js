/*
 * assets/js/kripto-pqc/kripto-rehber.js — "Kriptografi & PQC › Rehber" içeriği (sekmenin içinde okunur; ayrı bir sayfa/ağ isteği gerekmez).
 * Aynı içeriğin depodaki kalıcı belge karşılığı: rehber/10-kriptografi-pqc.md (GitHub'da okunur; Pages sitesinde YAYINLANMAZ — /rehber/ robots'ta kapalı).
 * Biçim: { id, baslik, p: [paragraf…], liste?: [madde…], tablo?: { b: [başlıklar], s: [[hücre…]…] }, kod?: "metin" }
 */
export const REHBER = [
  {
    id: "tehdit", baslik: "Kuantum tehdidi: iki ayrı soru",
    p: ["Grover algoritması simetrik şifre ve özetlerin etkin güvenliğini yarıya indirir; Shor algoritması ise RSA/ECDH gibi açık anahtarlı sistemleri tümden kırar. Bu yüzden önlem de farklıdır.",
      "Asıl risk “şimdi topla, sonra çöz”dür: bugün kaydedilen şifreli zarf, yeterince güçlü bir kuantum bilgisayar çıktığında çözülebilir. Bu yüzden uzun süre gizli kalması gereken anahtar zarflama (RSA) katmanı önceliklidir."],
    tablo: { b: ["Saldırı", "Etkilediği", "Sonuç"], s: [
      ["Grover", "AES, SHA, HMAC", "AES-256 (~128 bit) ve SHA-384 (~192 bit) yeterli. SHA-256 kırık değildir; uzun ömürlü kayıtlarda pay için SHA-384 tercih edilir."],
      ["Shor", "RSA, DH, ECDH/ECDSA", "RSA-OAEP-2048 ve X25519 açık. Çözüm daha uzun anahtar değil, PQC (ML-KEM, ML-DSA) kullanmaktır."],
    ] },
  },
  {
    id: "cio", baslik: "Algoritma çevikliği: kayıt başına etiket",
    p: ["İlke: saklanan her kriptografik çıktı hangi algoritmayla üretildiğini kendisi söyler. Doğrulayıcı etikete bakar; etiket yoksa kayıt “eski” sayılır. Böylece yeni algoritmaya geçmek eski kayıtları bozmaz."],
    tablo: { b: ["Veri", "Etiket", "Etiket yoksa"], s: [
      ["Silme makbuzu", "belge_hash_alg (sha256 / sha384)", "sha256"],
      ["2FA yedek kodu", "hash_alg + kod_tuz", "sha256, tuzsuz"],
      ["Not Kasası zarfı", "kdf_alg (PBKDF2-SHA256 / SHA384)", "PBKDF2-SHA256"],
      ["Kurtarma kiti zarfı", "kit_kdf_alg", "PBKDF2-SHA256"],
      ["Mesaj yedek dosyası", "kdf.ad (dosya içinde)", "PBKDF2-SHA256"],
      ["Havastil sayaç sırrı özeti", "sha384: öneki", "64 hane SHA-256"],
    ] },
    liste: ["Yeni algoritma eklerken sıra: (1) doğrulayıcıyı hem eski hem yeni etiketi okuyacak şekilde yayınla, (2) yeni kayıtları yeni etiketle yaz, (3) istersen eskileri kullanıcı doğrulanınca taşı, (4) eski etiketi asla silme (arşiv/makbuz doğrulaması için)."],
  },
  {
    id: "kdf-gecisi", baslik: "Anahtar türetme geçişi: PBKDF2-SHA256 → SHA-384",
    p: ["KDF'nin özet fonksiyonu değişince aynı paroladan farklı anahtar çıkar; eski zarf yeni özetle açılamaz. Bu yüzden zarf, parolanın bilindiği anda — kullanıcı kilidi açtığında — yeniden sarılır."],
    liste: [
      "Notlar Kasası: istemci kdf_alg'e göre anahtarı türetip DEK'i açar; eski SHA-256 ise yeni tuz + SHA-384 ile yeniden sarar.",
      "Güncelleme atomiktir: update … where user_id=… and rev=<okunan rev> and kdf_alg='PBKDF2-SHA256'. İki cihaz aynı anda açarsa yalnızca biri kazanır, diğeri 0 satır görüp vazgeçer; veri yarım yazılmaz.",
      "Kurtarma kiti: e2ee_kit_kdf_yukselt RPC'si yalnızca satır hâlâ okunan eski tuz + IV + eski algoritmadaysa yazar (karşılaştır-ve-değiştir).",
      "Hata olursa (ağ, migration yok, yarış) kasa zaten açıktır, eski zarf geçerli kalır; sonraki açılışta yeniden denenir.",
      "Başka cihazdaki önbellekli eski anahtar geçersiz olur; o cihaz parolayı bir kez yeniden ister (parola değiştirmeyle aynı davranış).",
      "Geri alma: site kodu eski sürüme dönerse SHA-384'e taşınmış zarflar açılamaz. Önce migration, sonra site yayınla; geri dönmeden önce Geçiş sayaçlarına bak.",
    ],
  },
  {
    id: "yedek-kod", baslik: "2FA yedek kodları: 80 bit",
    liste: [
      "Yeni kodlar XXXX-XXXX-XXXX-XXXX-XXXX biçimindedir: 10 bayt (80 bit) rastgelelik, 20 onaltılık hane.",
      "Saklama: satır-tuzlu SHA-384. Düz kod veritabanında tutulmaz.",
      "Eski kodlar (10 hane, 40 bit, tuzsuz SHA-256) yeni kod üretilene kadar geçerlidir; doğrulama tire/boşluk/büyük-küçük harf farkını yok sayar ve iki biçimi de dener.",
      "Art arda hatalı denemede hesap geçici kilitlenir. Eski kodlar 40 bit olduğundan kullanıcılara yeni kod üretmeleri önerilir.",
    ],
  },
  {
    id: "yol-haritasi", baslik: "Yol haritası: RSA-OAEP-2048 → hibrit ML-KEM",
    p: ["Durum: bilinçli olarak UYGULANMADI. Gerekçe: WebCrypto'da ML-KEM henüz yaygın değil; kullanmak harici bir kütüphane (paket boyutu, denetim, CSP/yayın zinciri yükü) gerektirir. Hedef: her zarf iki bağımsız anahtar anlaşmasının birleşimiyle korunur; biri kırılsa bile gizlilik sürer."],
    kod: "DEK (AES-256-GCM)\n   │ sar\n   ▼\nKEK = HKDF-SHA-384( ss_rsa ‖ ss_mlkem , info = \"zarf-v2\" ‖ kullanıcı_id ‖ sürüm )\n   ├── ss_rsa   : RSA-OAEP ile sarılmış rastgele 32 bayt (mevcut yol)\n   └── ss_mlkem : ML-KEM-768 encapsulate (alıcının KEM açık anahtarı)",
    liste: [
      "1) Şema sürümü: zarf JSON'una v ve alg: \"RSA2048+MLKEM768\" alanı; v1 zarflar okunmaya devam eder.",
      "2) Anahtar çifti: e2ee_kullanici_anahtarlari'na kem_acik, kem_gizli_sarili (DEK ile sarılı) ve kem_alg sütunları.",
      "3) Kütüphane: önce tarayıcı WebCrypto ML-KEM-768 (Tarayıcı sekmesindeki canlı sınama bunu gösterir); yoksa denetlenmiş, bağımlılıksız bir saf-JS gerçekleme self-host edilir (CDN yok) ve CSP özeti derlemede enjekte edilir.",
      "4) Yazma: yeni zarflar hibrit; alıcının KEM anahtarı yoksa RSA-only'ye düşülür (etiket bunu açıkça belirtir).",
      "5) Okuma: v1 + v2 ikisi de açılır; v1'in kaldırılması ancak herkes taşındıktan sonra ayrı bir karar.",
      "6) Taşıma: kullanıcı kilidi açtığında kendi zarflarını atomik/rev-korumalı desenle yeniden sarar; başkasının açık anahtarıyla sarılmışları gönderen yeniden yazar.",
      "7) İleride: makbuz mührü gibi uzun ömürlü ispatlar için SHA-384'ün yanına EK olarak ML-DSA-65 imzası (hibrit imza).",
      "Tetikleyici: (a) WebCrypto ML-KEM'in Chrome/Firefox/Safari'de stabil olması veya denetlenmiş küçük kütüphane; (b) E2EE zarflarının uzun süre gizli kalması gereken içerik taşıması.",
    ],
  },
  {
    id: "sorun", baslik: "Sorun giderme",
    tablo: { b: ["Belirti", "Olası neden", "Çözüm"], s: [
      ["Kasa açılıyor ama konsolda “yükseltme atlandı”", "0171 migration'ı uygulanmamış ya da yarış kaybedildi", "Migration'ı uygula; kasa sonraki açılışta kendini yükseltir."],
      ["Yeni kasa kurulamıyor / kdf_alg kısıt hatası", "Site yayınlandı, migration uygulanmadı", "0171'i çalıştır (idempotent)."],
      ["Kurtarma kiti üretilemiyor (e2ee_kit_kaydet bulunamadı)", "Eski RPC imzası", "0171'i çalıştır."],
      ["Eski yedek kodu çalışmıyor", "Kod yenilenmiş (eski satırlar silinir) veya kilit süresi", "Yeni kodları kullan; kilit bitişini bekle."],
      ["Sekme görünmüyor", "Varsayılan kapalı", "Site Sahibi: Yetki Ayarları › Özellikler › Kriptografi & PQC Sekmesi."],
      ["Geçiş sayaçları okunamadı", "0171 yok veya yetki kapalı", "Migration'ı uygula; rolü kontrol et."],
    ] },
  },
  {
    id: "yayin", baslik: "Yayın sırası",
    liste: ["1) Migration 0171 (Supabase SQL Editor) — idempotent, iki kez çalıştırmak güvenli.", "2) Site (Pages).", "3) Worker'lar (değişenler varsa).", "4) Doğrula: Geçiş sekmesi sayaçları; yeni yedek kodu üret ve kullan; Not Kasası'nı aç-kapat ve sayaçların SHA-384'e kaymasını izle."],
  },
];
