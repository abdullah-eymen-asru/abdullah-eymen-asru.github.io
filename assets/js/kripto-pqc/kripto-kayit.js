/*
 * assets/js/kripto-pqc/kripto-kayit.js — SİTENİN KRİPTOGRAFİ KAYDI (tek doğruluk kaynağı).
 *
 * YENİ BİR ÖZELLİK EKLENDİĞİNDE:
 *   • Kriptografi kullanıyorsa → aşağıdaki OZELLIKLER dizisine bir kayıt ekle (ne korunuyor, hangi ilkel, hangi sondayla canlı sınanacak,
 *     hangi geçiş sayacı izlenecek, hangi dosyalar). "Kriptografi & PQC › Özellikler" sekmesi kartı OTOMATİK çizer ve canlı sınar.
 *   • Kriptografi kullanmıyorsa → KRIPTOSUZ nesnesine panel sekme kimliğini ve nedenini yaz.
 *   • Hiçbirini yapmazsan sekme, sol menüdeki o özelliği "Kriptografi bildirimi eksik" uyarısıyla listeler (kripto-pqc.js › denetim).
 *
 * Alanlar:
 *   id        benzersiz kısa ad            ad/ikon/grup   görünüm
 *   panel[]   bu özelliği sunan panel sekme kimlikleri (dashboard.js NAV id'leri)
 *   korur     neyin gizliliği/bütünlüğü korunuyor (tek cümle)
 *   ilkeller[] { rol, alg, kuantum: ok|uyari|bilgi, sonda?: SONDALAR anahtarı (tarayıcıda canlı sınanır), not? }
 *   sayac     { anahtar: kripto_gecis_durumu() anahtarı, yeni: [etiketler], eski: [etiketler], birim: "kullanıcı"|"makbuz"…, kapsam: "kimler/neler sayılıyor",
 *               tasima: "eski kayıt nasıl yeni algoritmaya geçer", degismez?: true (eski kayıtlar sorun değil, taşınmaz) } — kaç kayıt yeni algoritmaya geçti
 *   eskiUyum  eski kayıtların nasıl okunmaya devam ettiği
 *   dosyalar[] ilgili kaynak dosyalar
 *   risk      varsa açık risk / yol haritası notu
 */

/** Kuantum durumu: ok = Grover payı yeterli / simetrik · uyari = Shor'a açık (hibrit PQC gerekir) · bilgi = dışarıdan doğrulanır */
export const OZELLIKLER = [
  {
    id: "not-kasasi", ad: "Notlar Kasası", ikon: "🗒️", grup: "Uçtan uca gizlilik", panel: ["content-notlar"],
    korur: "Notların ve eklerin yalnızca senin parolanla açılabilmesi (sunucu düz metni görmez).",
    ilkeller: [
      { rol: "İçerik şifreleme", alg: "AES-256-GCM", kuantum: "ok", sonda: "aes-gcm" },
      { rol: "Parola → anahtar türetme", alg: "PBKDF2-SHA384 · 600.000 tur (yeni) / SHA-256 (eski)", kuantum: "ok", sonda: "pbkdf2-384" },
    ],
    sayac: { anahtar: "not_kasasi", yeni: ["PBKDF2-SHA384"], eski: ["PBKDF2-SHA256"], birim: "kullanıcı", kapsam: "Notlar Kasası kurmuş kullanıcılar", tasima: "Kullanıcı kasasını bir sonraki açışında otomatik olarak yeni algoritmaya taşınır." },
    eskiUyum: "Zarf kdf_alg etiketini taşır; etiketsiz = SHA-256. Kilit açıldığında rev-korumalı (atomik) olarak SHA-384'e taşınır.",
    dosyalar: ["assets/js/notlar/kasa.js", "supabase/migrations/0056_notlar_e2ee.sql", "supabase/migrations/0171_*.sql"],
  },
  {
    id: "kurtarma-kiti", ad: "Kurtarma Kiti", ikon: "🧰", grup: "Uçtan uca gizlilik", panel: ["me-panel", "users-uye"],
    korur: "Parolanı unutursan notlarını ve mesajlarını açabilmen için 80 bit'lik kurtarma kodu ile sarılmış anahtar.",
    ilkeller: [
      { rol: "Kod → anahtar türetme", alg: "PBKDF2-SHA384 · 600.000 tur (yeni) / SHA-256 (eski)", kuantum: "ok", sonda: "pbkdf2-384" },
      { rol: "Anahtar sarma", alg: "AES-256-GCM", kuantum: "ok", sonda: "aes-gcm" },
    ],
    sayac: { anahtar: "kurtarma_kiti", yeni: ["PBKDF2-SHA384"], eski: ["PBKDF2-SHA256"], birim: "kullanıcı", kapsam: "Kurtarma kiti üretmiş kullanıcılar", tasima: "Kullanıcı kurtarma kodunu kullandığında otomatik olarak taşınır." },
    eskiUyum: "kit_kdf_alg etiketi; etiket yoksa SHA-256. Kod doğrulanınca e2ee_kit_kdf_yukselt (karşılaştır-ve-değiştir) ile taşınır.",
    dosyalar: ["assets/js/kurtarma-kiti/kit.js", "supabase/migrations/0171_*.sql"],
  },
  {
    id: "mesajlar", ad: "Sohbet / Mesajlar (E2EE)", ikon: "💬", grup: "Uçtan uca gizlilik", panel: ["users-mesajlar"],
    korur: "Mesaj ve ek içeriklerinin yalnızca konuşma üyelerince okunabilmesi.",
    ilkeller: [
      { rol: "Mesaj/dosya şifreleme", alg: "AES-256-GCM", kuantum: "ok", sonda: "aes-gcm" },
      { rol: "Anahtar zarflama", alg: "RSA-OAEP-2048 (SHA-256)", kuantum: "uyari", sonda: "rsa-oaep", not: "Shor algoritmasına açık; hibrit RSA + ML-KEM yol haritada." },
      { rol: "Hibrit PQC (hedef)", alg: "ML-KEM-768", kuantum: "bilgi", sonda: "ml-kem", not: "Henüz uygulanmadı; tarayıcıda yerel destek göründüğünde geçilebilir." },
    ],
    risk: "“Şimdi topla, sonra çöz”: bugün kaydedilen RSA zarfları ileride çözülebilir. Plan: rehber › Yol haritası.",
    eskiUyum: "Hibrit geçişte v1 (RSA) zarflar okunmaya devam edecek.",
    dosyalar: ["assets/js/r2-arsiv/e2ee.js"],
  },
  {
    id: "dosyalar", ad: "Dosya Yöneticisi (R2 arşiv)", ikon: "🗂️", grup: "Depolama", panel: ["media-arsiv"],
    korur: "Arşivlenen dosyaların gizliliği (E2EE) ve depolama isteklerinin imzalanması.",
    ilkeller: [
      { rol: "Dosya şifreleme", alg: "AES-256-GCM", kuantum: "ok", sonda: "aes-gcm" },
      { rol: "Anahtar zarflama", alg: "RSA-OAEP-2048", kuantum: "uyari", sonda: "rsa-oaep" },
      { rol: "R2 istek imzası (AWS SigV4)", alg: "HMAC-SHA-256", kuantum: "ok", not: "Protokol gereği SHA-256; Grover payı yeterli." },
    ],
    dosyalar: ["assets/js/r2-arsiv/e2ee.js", "cloudflare worker/r2-imza-worker/worker.js"],
  },
  {
    id: "yedek", ad: "Yedekleme & Verilerim", ikon: "💾", grup: "Yedek", panel: ["sys-yedek"],
    korur: "Mesaj yedek dosyalarının parolayla şifrelenmesi.",
    ilkeller: [
      { rol: "Parola → anahtar", alg: "PBKDF2-SHA384 · 600.000 tur", kuantum: "ok", sonda: "pbkdf2-384" },
      { rol: "Yedek şifreleme", alg: "AES-256-GCM", kuantum: "ok", sonda: "aes-gcm" },
    ],
    eskiUyum: "Yedek dosyası kendini tanımlar (kdf.ad); eski dosyalar PBKDF2-SHA256 olarak açılır.",
    dosyalar: ["assets/js/sistem-yedek/mesaj-yedek.js"],
  },
  {
    id: "yedek-kod", ad: "2FA Yedek Kodları", ikon: "🔑", grup: "Kimlik", panel: ["sys-hesabim", "me-panel"],
    korur: "İki adımlı doğrulama cihazı kaybolursa hesabı kurtarma kodları.",
    ilkeller: [
      { rol: "Kod gücü", alg: "80 bit rastgelelik · XXXX-XXXX-XXXX-XXXX-XXXX", kuantum: "ok" },
      { rol: "Saklama", alg: "Satır-tuzlu SHA-384 (yeni) / SHA-256 (eski)", kuantum: "ok", sonda: "sha384" },
    ],
    sayac: { anahtar: "yedek_kodlari", yeni: ["sha384"], eski: ["sha256"], birim: "kullanıcı", kapsam: "Kullanılmamış 2FA yedek kodu bulunan kullanıcılar", tasima: "Kullanıcı yeni yedek kod ürettiğinde (Hesabım › 2FA) yeni 80 bit biçime geçer." },
    eskiUyum: "Eski 10 haneli (40 bit) kodlar yenilenene kadar geçerli; doğrulama iki biçimi de dener. Yenilemen önerilir.",
    dosyalar: ["supabase/migrations/0171_*.sql"],
  },
  {
    id: "makbuz", ad: "Silme Makbuzları", ikon: "🧾", grup: "Bütünlük", panel: ["sys-silme-onayi"],
    korur: "Hesap/veri silme kayıtlarının değiştirilemez mühürlenmesi.",
    ilkeller: [{ rol: "Belge mührü", alg: "SHA-384 (yeni) / SHA-256 (eski)", kuantum: "ok", sonda: "sha384" }],
    sayac: { anahtar: "silme_makbuzlari", yeni: ["sha384"], eski: ["sha256"], birim: "makbuz", kapsam: "Üretilmiş silme makbuzları", degismez: true, tasima: "Makbuzlar değiştirilemez kayıtlardır: eskiler SHA-256 olarak kalır ve doğrulanır, yalnızca yeni makbuzlar SHA-384 olur. Taşıma gerekmez." },
    eskiUyum: "belge_hash_alg etiketi; eski makbuzlar SHA-256 ile doğrulanmaya devam eder (değişmez kayıt).",
    dosyalar: ["assets/js/silme-makbuzu/makbuz-belge.js"],
  },
  {
    id: "havastil", ad: "HavaStil", ikon: "🌦️", grup: "Araçlar", panel: ["tool-havastil"],
    korur: "HavaStil site anahtarının şifreli saklanması ve sayaç sırrının özetlenmesi.",
    ilkeller: [
      { rol: "Anahtar türetme", alg: "HKDF-SHA-384 (v2) / SHA-256 türevi (v1, yalnızca okunur)", kuantum: "ok", sonda: "hkdf-384" },
      { rol: "Şifreleme", alg: "AES-256-GCM", kuantum: "ok", sonda: "aes-gcm" },
    ],
    dosyalar: ["cloudflare worker/havastil-worker/worker.js", "assets/js/havastil/ai-kasa.js"],
  },
  {
    id: "gundem360", ad: "Gündem 360", ikon: "🧭", grup: "Araçlar", panel: ["tool-gundem360"],
    korur: "Gündem 360 kullanıcı verisi (okunanlar, okuma listesi, tercihler, son çekim kopyası) yalnızca kendi hesabına açık; Worker yalnızca oturumlu ve yetkili kullanıcıya hizmet verir.",
    ilkeller: [
      { rol: "Oturum belirteci (Supabase JWT → Worker yetkisi)", alg: "HMAC-SHA-256 (HS256) · simetrik", kuantum: "ok", sonda: "hmac-384", not: "Simetrik imza: Shor'a açık değil, Grover payı yeterli. Sonda HMAC-SHA-384 ilkelinin tarayıcıda çalıştığını doğrular." },
      { rol: "Aktarım (tarayıcı ⇄ Cloudflare ⇄ Worker ⇄ Supabase)", alg: "TLS 1.3 (+ X25519MLKEM768 hibrit PQC, edge'de)", kuantum: "bilgi", not: "Cloudflare/Supabase yönetir; tarayıcı JS'i el sıkışmayı göremez — dışarıdan doğrula." },
      { rol: "Depoda saklama (Supabase)", alg: "Sağlayıcı tarafı disk şifreleme (AES-256)", kuantum: "ok", not: "Gündem verisi uçtan uca şifreli DEĞİL (RLS ile korunur): okuma alışkanlıkları sağlayıcı/DB yöneticisince görülebilir. Haber içeriği değil yalnızca künyeler saklanır." },
    ],
    risk: "Yeni bir kripto ilkeli EKLENMEDİ (RSA/ECDH/ECDSA yok). Tek PQC-ilgili nokta TLS: “şimdi topla, sonra çöz” yalnızca TLS yakalamasıyla olur; edge'de hibrit ML-KEM ile hafifler. Uçtan uca gizlilik gerekirse Not Kasası modeli (AES-256-GCM + PBKDF2-SHA384) uygulanabilir.",
    eskiUyum: "Geçiş gerektiren eski kayıt yok (simetrik/özet ilkeller).",
    dosyalar: ["assets/js/gundem/depo.js", "cloudflare worker/gundem-360-worker/worker.js", "supabase/migrations/0176_*.sql", "supabase/migrations/0177_*.sql"],
  },
  {
    id: "gatekeeper", ad: "Gizli İçerik Çerezi (Gatekeeper)", ikon: "🚪", grup: "Erişim", panel: ["content-private"],
    korur: "Özel/gizli sayfalara erişim çerezinin sahteciliğe karşı imzalanması.",
    ilkeller: [{ rol: "Çerez imzası", alg: "HMAC-SHA-384 (v2); v1 HMAC-SHA-256 ≤120 dk", kuantum: "ok", sonda: "hmac-384" }],
    dosyalar: ["functions/_middleware.js"],
  },
  {
    id: "tls", ad: "Aktarım (TLS)", ikon: "🌐", grup: "Altyapı", panel: [],
    korur: "Tarayıcı ⇄ Cloudflare edge arasındaki tüm trafik.",
    ilkeller: [{ rol: "Anahtar anlaşması", alg: "TLS 1.3 + X25519MLKEM768 (hibrit PQC)", kuantum: "bilgi", not: "Cloudflare yönetir; tarayıcı JS'i görmez — dışarıdan doğrula." }],
    dosyalar: ["_headers (HSTS, CSP)"],
  },
  {
    id: "csp", ad: "Betik Bütünlüğü (CSP / SRI)", ikon: "🛡️", grup: "Altyapı", panel: [],
    korur: "İzinli betiklerin değiştirilmediğinin doğrulanması.",
    ilkeller: [{ rol: "CSP/SRI özetleri", alg: "SHA-256 / SHA-384", kuantum: "ok", not: "Protokol gereği; Grover payı yeterli." }],
    dosyalar: ["_plugins/csp_hash_enjekte.rb", "_headers"],
  },
];

/** Kriptografi KULLANMAYAN panel sekmeleri ve nedeni. Buraya yazılmayan ve OZELLIKLER.panel'de olmayan sekme "bildirimi eksik" sayılır. */
export const KRIPTOSUZ = {
  "me-hub": "Yalnızca kısayol ekranı.",
  "me-yorumlarim": "Herkese açık yorumlar; erişim RLS ile.",
  "content-all": "Herkese açık içerik yönetimi; erişim RLS ile.",
  "content-new": "İçerik düzenleyici; GitHub API yetkisi ile.",
  "content-onay": "Moderasyon kuyruğu; RLS.",
  "content-folders": "Klasör düzeni; RLS.",
  "content-profil": "Belge ve bağlantılar uçtan uca şifrelenmez; gizli kayıtlar sunucu yetkisiyle (RLS + Worker denetimi) korunur, aktarım TLS ile.",
  "media-izleme": "Herkese açık izleme/okuma kayıtları; RLS.",
  "media-cv": "Herkese açık CV/profil görseli.",
  "lib-kutuphane": "Akademik kaynak listesi; erişim RLS ile.",
  "lib-tum": "Akademik kaynak listesi; RLS.",
  "tool-calisma-alani": "Tarayıcıda yerel belge işleme; sunucuya gitmez.",
  "tool-medya": "Dönüştürme/indirme; Worker yetkisi (Bearer).",
  "sys-durum": "Salt-okunur sağlık görünümü.",
  "sys-guvenlik": "Denetim kayıtları ve bildirim ayarları; erişim RLS/RPC ile.",
  "sys-yetki": "Rol/özellik anahtarları; RLS + SECURITY DEFINER RPC.",
  "sys-duyuru": "Herkese açık duyurular.",
  "sys-kvkk": "Herkese açık hukuki metinler.",
  "sys-turnstile": "Bot doğrulaması Cloudflare tarafında; gizli anahtar Worker secret'ı.",
  "sys-metrik": "Salt-okunur ölçümler.",
  "sys-github": "GitHub erişimi Worker üzerinden; panelde ayrı bir kriptografik ilkel yok.",
  "sys-hakkimda": "Herkese açık profil metni/bağlantılar.",
  "sys-bakim": "Bakım raporu salt-okunur gösterilir; güncellemeler GitHub Actions'ta çalışır, panelde anahtar ya da şifreleme yok.",
  "sys-kripto": "Bu sekmenin kendisi (yalnızca sayaç okur).",
};
