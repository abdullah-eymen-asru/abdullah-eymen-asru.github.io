/**
 * r2-imza-worker — Cloudflare Worker (Dashboard "Quick Edit" ile uyumlu)
 * -----------------------------------------------------------------------
 * R2 bucket'ındaki HERHANGİ BİR nesne için, sıfır npm bağımlılığıyla
 * (yalnızca Web Crypto API kullanarak) AWS Signature V4 ile imzalanmış,
 * süreli (presigned) bir indirme URL'i üretir.
 *
 * GÜVENLİK: Bu Worker hem KİMLİK DOĞRULAMA (geçerli bir Supabase oturumu
 * var mı?) HEM DE YETKİLENDİRME (bu KULLANICININ bu DOSYAYA erişim izni
 * var mı?) yapar — sadece geçerli bir oturum yeterli değildir. objectKey
 * konvansiyonu "<special_content.id>/<dosya-adı>" olduğu için ilk klasör
 * segmenti content_id olarak content_access tablosunda aranır (admin her
 * zaman izinlidir). Bu kontrol olmadan, giriş yapmış HERHANGİ bir üye
 * (özel içerik ataması olmasa bile) bir objectKey'i bir şekilde öğrenirse
 * o dosya için süresiz imzalı link alabilirdi — hatta admin erişimini geri
 * alsa/süresi dolsa bile.
 *
 * Gerekli ortam değişkenleri (Cloudflare Dashboard > Worker > Settings
 * > Variables and Secrets):
 *   ACCOUNT_ID                 Cloudflare hesap ID'si
 *   BUCKET_NAME                 R2 bucket adı
 *   R2_ACCESS_KEY_ID            R2 API token Access Key ID
 *   R2_SECRET_ACCESS_KEY        R2 API token Secret Access Key   (Encrypt/Secret)
 *   SUPABASE_URL                ör. https://eahvcirspmvntffzphye.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY   Supabase Secret key (sb_secret_…; eski adı service_role)   (Encrypt/Secret)
 *
 * R2 Binding (Settings > Bindings): MY_R2_BUCKET adıyla bucket'ını bağla
 * — bu Worker sadece dosyanın var olup olmadığını (head()) kontrol etmek
 * için binding'i kullanıyor, presigned URL üretimi düz HTTP imzalama.
 */

/**
 * Owner'ın panelden ("🔐 Yetki Ayarları" sekmesi, bkz. migration 0048)
 * kısıtlamış olabileceği bir (özellik, rol) çiftini Supabase'teki
 * ozellik_erisimi_var_mi() RPC'sinden sorar. github_icerik_yonetim_worker
 * içindeki AYNI isimli fonksiyonla BİREBİR aynı desen — bu iki worker
 * birbirinden bağımsız deploy edildiği için kod PAYLAŞILMIYOR, kasıtlı
 * olarak burada da ayrıca tanımlı.
 */
/* Supabase anahtarı: eski (eyJ…, JWT) anahtar Authorization başlığında da gönderilir; yeni (sb_publishable_/sb_secret_) anahtar YALNIZ apikey ile gider. */
const sbYetki = (k) => (String(k || "").startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {});
async function ozellikErisimVarMi(env, rol, ozellikAnahtari) {
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/ozellik_erisimi_var_mi`, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_ozellik: ozellikAnahtari, p_rol: rol }),
    });
    if (!res.ok) return true; // RPC yoksa/hata verirse eski davranışta kal
    const sonuc = await res.json();
    return sonuc !== false; // sadece açıkça false ise kısıtla
  } catch (_err) {
    return true;
  }
}

/* 2FA sunucuda da zorunlu: doğrulanmış uygulaması olan hesap, kodu girmeden (AAL2 olmadan) işlem yapamaz.
   Jeton bu çağrıdan önce Supabase Auth'a doğrulatılmıştır; burada yalnızca içindeki "aal" alanı okunur. */
function aal2Eksik(kullanici, jeton) {
  if (!(kullanici?.factors || []).some((f) => f.status === "verified")) return false;
  try { return JSON.parse(atob(String(jeton).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal !== "aal2"; } catch { return true; }
}

const ASIL_ISLEYICI = {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || request.headers.get("Referer") || "";

    // 1. Domain / Referer Kısıtlaması (İzin verilen Origin'ler)
    const allowedOrigins = [
      "https://abdullah-eymen-asru.github.io",
      "https://abdullah-eymen-asru.pages.dev",
      "http://localhost:4000",
      "http://127.0.0.1:5500",
    ];

    // GÜVENLİK DÜZELTMESİ (Origin doğrulama açığı): burada ÖNCEDEN iki ayrı
    // hata vardı:
    //   1) `origin.startsWith(o)` — bu, "https://abdullah-eymen-asru.github.io"
    //      ile başlayan HERHANGİ bir origin'i kabul ediyordu, ör. saldırganın
    //      kontrolündeki "https://abdullah-eymen-asru.github.io.evil.com" bile
    //      bu kontrolü geçerdi (startsWith yalnızca ÖNEKİ karşılaştırır, tüm
    //      host'u DEĞİL).
    //   2) `origin.includes(".pages.dev")` — bu, Cloudflare Pages'in HERKESE
    //      AÇIK, ücretsiz bir servis olduğu ve *.pages.dev altında istediği
    //      adı kaydedebildiği gerçeğini göz ardı ediyordu: saldırgan kendi
    //      "her-hangi-bir-ad.pages.dev" sitesini kurup bu kontrolü sorunsuz
    //      geçebilirdi. Bu Worker, geçerli bir Supabase oturum token'ı VE
    //      (dosya indirmede) content_access yetkisi gerektirdiği için tek
    //      başına istismar edilemez, ama savunma derinliği ilkesine aykırıydı
    //      ve supabase/functions/*/index.ts'teki (bkz. ALLOWED_ORIGINS) daha
    //      sıkı, TAM EŞLEŞME tabanlı yaklaşımla tutarsızdı.
    // Düzeltme: listedeki adreslerle TAM (===) eşleşme aranır — ne önek
    // eşleşmesi ne de ".pages.dev" için genel bir joker karakter.
    const isAllowedOrigin = allowedOrigins.includes(origin);
    const corsOrigin = isAllowedOrigin ? origin : "https://abdullah-eymen-asru.github.io";

    const corsHeaders = {
      "Access-Control-Allow-Origin": corsOrigin,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      Vary: "Origin",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    if (request.method !== "GET") {
      return new Response(JSON.stringify({ error: "Sadece GET destekleniyor." }), {
        status: 405,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // İzinsiz Domain Kontrolü
    if (!isAllowedOrigin && origin !== "") {
      // NOT (hata ayıklama kolaylığı): mesaja HANGİ origin/referer'ın
      // reddedildiğini de ekliyoruz. Tarayıcıdan siteni kullanırken bu
      // hatayı alırsan, mesajdaki değer gerçekten
      // "https://abdullah-eymen-asru.github.io" ile TAM eşleşmiyorsa
      // (ör. yanlışlıkla farklı bir adresten test ediyorsundur, ya da bir
      // tarayıcı uzantısı Origin/Referer'ı değiştiriyordur) hemen görürsün.
      return new Response(
        JSON.stringify({
          error: "Erişim reddedildi: Yetkisiz Origin.",
          alinanOriginVeyaReferer: origin,
        }),
        {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    const url = new URL(request.url);
    const objectKey = url.searchParams.get("key");

    if (!objectKey) {
      return new Response(JSON.stringify({ error: "'key' parametresi gerekli." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // "arsiv/" öneki YENİ R2 Dosya Yöneticisi'ne (r2_arsiv_worker) aittir ve oradaki
    // izin tablosuyla (r2_arsiv_izinleri) yönetilir. Eski worker'ın "blanket" yetkisiyle
    // bu önekin imzalanması, owner'ın yeni izin kısıtlamalarını atlatırdı.
    if (objectKey.startsWith("arsiv/")) {
      return new Response(JSON.stringify({ error: "Bu yol Dosya Yöneticisi'ne aittir." }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Path traversal / bucket dışına çıkma girişimlerini engelle.
    if (objectKey.includes("..") || objectKey.startsWith("/")) {
      return new Response(JSON.stringify({ error: "Geçersiz 'key' parametresi." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // expiresIn opsiyonel query parametresi (saniye), varsayılan 3600,
    // üst sınır 7 gün (AWS SigV4 presigned URL üst sınırı).
    let expiresIn = parseInt(url.searchParams.get("expiresIn") || "3600", 10);
    if (!Number.isFinite(expiresIn) || expiresIn <= 0) expiresIn = 3600;
    expiresIn = Math.min(expiresIn, 604800);

    // 2. Supabase JWT Doğrulaması (Kullanıcı Girişi Kontrolü)
    const authHeader = request.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Bu dosyayı indirmek için giriş yapmalısınız." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const token = authHeader.split(" ")[1];
    let userId = null;

    try {
      // Supabase Auth API üzerinden token doğrula
      const userRes = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
        headers: {
          Authorization: `Bearer ${token}`,
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        },
      });

      if (!userRes.ok) {
        throw new Error("Geçersiz veya süresi dolmuş oturum.");
      }

      const userData = await userRes.json();
      if (aal2Eksik(userData, token)) return new Response(JSON.stringify({ error: "İki aşamalı doğrulama kodunu girerek oturumu tamamla." }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      userId = userData.id;
    } catch (err) {
      return new Response(JSON.stringify({ error: "Oturum doğrulanamadı. Lütfen yeniden giriş yapın." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 2.5. YETKİ KONTROLÜ (Object-Level Authorization)
    // ÖNEMLİ GÜVENLİK DÜZELTMESİ: Adım 2 sadece "geçerli bir Supabase
    // oturumu var mı?" diye bakıyordu — "BU kullanıcının BU dosyaya erişim
    // izni var mı?" diye HİÇ bakmıyordu. Bu, giriş yapmış HERHANGİ bir
    // üyenin (özel içerik ataması olmasa bile) objectKey'i bir şekilde
    // öğrenirse imzalı link alabilmesine, hatta admin erişimi geri alsa
    // veya süresi dolsa (content_access.son_gecerlilik_tarihi) bile eski
    // bir objectKey biliniyorsa süresiz erişime devam edilebilmesine yol
    // açıyordu — yani veritabanındaki gerçek yetkilendirme burada hiç
    // uygulanmıyordu. Artık service_role anahtarıyla (zaten elimizde var,
    // aşağıda log yazarken de kullanılıyor) admin panelindeki RLS
    // mantığının AYNISINI burada da uyguluyoruz:
    //   - Çağıran role='user' DIŞINDA biriyse (special_user/editor/manager/
    //     admin/owner) -> her zaman izinli (bkz. migration 0023 § D).
    //   - role='user' ise -> objectKey'in ilk klasör segmenti (content_id) için
    //     content_access satırı var mı VE süresi dolmamış mı diye bakılır.
    const contentId = objectKey.split("/")[0];
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    try {
      const restHeaders = {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY),
      };

      const profilRes = await fetch(
        `${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}&select=role,is_suspended`,
        { headers: restHeaders }
      );
      const profilData = profilRes.ok ? await profilRes.json() : [];
      // 'manager' (panelde "İçerik Sorumlusu") rolü, admin panelindeki R2
      // Dosya Paylaşımı bölümüne admin ile AYNI (herhangi bir key için,
      // content_access ataması aranmadan) erişebiliyor — bkz.
      // supabase/migrations/0016_..._admin_adina_onay.sql ve panel/admin.md.
      const rol = profilData?.[0]?.role;
      const askidaMi = !!profilData?.[0]?.is_suspended;
      // İSTEK (bkz. supabase/migrations/0023_..._erisim_duzeltmeleri.sql § D):
      // özel içerik ve R2 storage erişimi artık SADECE admin/manager/owner
      // için değil, role='user' (sıradan Üye) HARİÇ HERKES için blanket
      // (content_access ataması aranmadan) açık olmalı — yani special_user
      // ve editor de dahil. Hiyerarşi: Site Sahibi > Yönetici >
      // İçerik Sorumlusu > Editör > Özel Üye > Üye. Bu Worker, Supabase
      // RLS'den (has_content_access(), aynı migration'da güncellendi) BAĞIMSIZ
      // kendi rol kontrolünü yaptığı için ikisinin de senkron güncellenmesi
      // gerekiyor — biri güncellenip diğeri unutulursa iki taraf arasında
      // tutarsızlık (ör. sayfada dosya görünür ama indirme linki 403 döner
      // ya da tam tersi) oluşur.
      //
      // GÜVENLİK AÇIĞI DÜZELTMESİ (bkz. migration
      // 0032_askiya_alinan_admin_tum_yerlerde_yetkisiz.sql — has_content_
      // access() tarafında AYNI düzeltme yapıldı): is_suspended hiç
      // sorulmuyordu, yani askıya alınmış bir admin bu Worker'dan HER
      // R2 dosyasını indirmeye devam edebiliyordu. Sadece 'admin' rolü
      // askıya alınabildiği için (owner asla, diğerleri bu sisteme dahil
      // değil) kontrolü tüm rollere uygulamak zararsız.
      const herkeseAcikRolMuVarsayilan = !!rol && rol !== "user" && !askidaMi;

      // EK KISIT KATMANI (migration 0048) — owner panelden ("🔐 Yetki
      // Ayarları" sekmesi) admin/manager'ın "R2 Dosya Paylaşımı" blanket
      // erişimini (content_access ataması ARANMADAN her dosyaya erişim)
      // KISMIŞ olabilir. Kısıtlanmışsa bu kullanıcı artık role='user' ile
      // AYNI yolu izler: sadece content_access'te açıkça kendisine
      // atanmış dosyalara erişebilir. special_user/owner bu ek
      // kontrole hiç girmez (katalogda admin+manager+editor sütunu var — editor
      // için bkz. migration 0066 —, owner zaten hiç kısıtlanamaz) — gereksiz ağ isteğinden kaçınmak
      // için erkenden atlanıyor.
      let herkeseAcikRolMu = herkeseAcikRolMuVarsayilan;
      if (herkeseAcikRolMu && (rol === "admin" || rol === "manager" || rol === "editor")) {
        const izinli = await ozellikErisimVarMi(env, rol, "dosya_paylasimi_yonetimi");
        if (!izinli) herkeseAcikRolMu = false;
      }

      if (!herkeseAcikRolMu) {
        if (!uuidRegex.test(contentId)) {
          throw new Error("yetkisiz");
        }
        const erisimRes = await fetch(
          `${env.SUPABASE_URL}/rest/v1/content_access?content_id=eq.${contentId}&user_id=eq.${userId}&select=son_gecerlilik_tarihi`,
          { headers: restHeaders }
        );
        const erisimData = erisimRes.ok ? await erisimRes.json() : [];
        const erisim = erisimData?.[0];
        const suresiGecmis =
          erisim?.son_gecerlilik_tarihi && new Date(erisim.son_gecerlilik_tarihi) <= new Date();

        if (!erisim || suresiGecmis) {
          throw new Error("yetkisiz");
        }
      }
    } catch (_err) {
      return new Response(
        JSON.stringify({ error: "Bu dosyaya erişim izniniz yok." }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    try {
      // 3. Dosya R2'de Var mı Kontrolü
      const object = await env.MY_R2_BUCKET.head(objectKey);
      if (!object) {
        return new Response(JSON.stringify({ error: "Dosya R2 depolamasında bulunamadı." }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // 4. Presigned URL Üretimi
      const presignedUrl = await generatePresignedUrl({
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
        accountId: env.ACCOUNT_ID,
        bucketName: env.BUCKET_NAME,
        objectKey,
        expiresIn,
      });

      // 5. Supabase Veritabanına İndirme Analitiği (Log) Kaydetme
      const logRes = await fetch(`${env.SUPABASE_URL}/rest/v1/indirme_loglari`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY),
          Prefer: "return=minimal",
        },
        body: JSON.stringify({
          user_id: userId,
          dosya_adi: objectKey,
        }),
      });
      if (!logRes.ok) {
        console.error("İndirme logu yazılamadı:", logRes.status, await logRes.text().catch(() => ""));
      }

      const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();

      // İndirme adresini doğrudan döndür. Hem "downloadUrl" hem "url" alanı
      // veriyoruz ki hangi frontend fonksiyonunu kullanırsan kullan çalışsın.
      return new Response(
        JSON.stringify({ downloadUrl: presignedUrl, url: presignedUrl, expiresAt, key: objectKey, expiresIn }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    } catch (err) {
      console.error("İmza worker hatası:", err);
      return new Response(JSON.stringify({ error: "İşlem tamamlanamadı. Lütfen tekrar deneyin." }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
  },
};

// Imzalama İşlemi için Yardımcı Fonksiyonlar (Web Crypto API)
async function generatePresignedUrl({ accessKeyId, secretAccessKey, accountId, bucketName, objectKey, expiresIn }) {
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const region = "auto";
  const service = "s3";

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;

  // objectKey klasör içerebilir (ör. "content-id/dosya.pdf"). Her path
  // parçasını AYRI encode edip "/" ile tekrar birleştiriyoruz, aksi halde
  // "/" karakteri "%2F" olur ve hem canonical URI hem dönen link bozulur.
  const encodedKey = objectKey
    .split("/")
    .map((parca) => encodeURIComponent(parca))
    .join("/");
  const canonicalUri = `/${bucketName}/${encodedKey}`;

  const queryParams = new URLSearchParams({
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${accessKeyId}/${credentialScope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": expiresIn.toString(),
    "X-Amz-SignedHeaders": "host",
  });

  // AWS SigV4 canonical query string ALFABETİK sıralı olmalı; elle sıralıyoruz.
  const canonicalQueryString = [...queryParams.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");

  const canonicalRequest = [
    "GET",
    canonicalUri,
    canonicalQueryString,
    `host:${host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const canonicalRequestHash = await sha256Hex(canonicalRequest);

  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, credentialScope, canonicalRequestHash].join("\n");

  const signingKey = await getSignatureKey(secretAccessKey, dateStamp, region, service);
  const signature = await hmacHex(signingKey, stringToSign);

  const finalQueryString = `${canonicalQueryString}&X-Amz-Signature=${signature}`;

  return `https://${host}${canonicalUri}?${finalQueryString}`;
}

async function sha256Hex(message) {
  const msgUint8 = new TextEncoder().encode(message);
  const hashBuffer = await crypto.subtle.digest("SHA-256", msgUint8);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmacHex(key, message) {
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function getSignatureKey(key, dateStamp, regionName, serviceName) {
  const kDate = await hmacRaw(new TextEncoder().encode("AWS4" + key), dateStamp);
  const kRegion = await hmacRaw(kDate, regionName);
  const kService = await hmacRaw(kRegion, serviceName);
  return await hmacRaw(kService, "aws4_request");
}

async function hmacRaw(key, message) {
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(message));
}

/* ============================================================================
 * KOTA KORUMASI (migration 0088 · public.worker_anahtarlari) — Site Sahibi/yetkili yönetici bu servisi panelden
 * (Yedekleme & Verilerim › Worker anahtarları) KAPATTIYSA istek, asıl kod çalışmadan 503 ile reddedilir.
 * Durum Worker örneğinde 30 sn bellekte tutulur (en çok 30 sn'de bir 1 Supabase isteği). Okunamazsa servis AÇIK kabul
 * edilir (fail-open): bu koruma kendi başına bir kesinti sebebi olmamalı. Değerler herkese açıktır (Publishable/anon anahtar gizli değildir).
 * DÜRÜST NOT: reddedilen istek de Cloudflare'de 1 istek sayılır; kazanç CPU/alt-istektir. İstekleri kaynağında kesen
 * katman istemci kapısıdır (assets/js/core/worker-kapi.js); workers.dev'i tamamen kapatmak isteğe bağlı "sert kapatma"dır.
 * ========================================================================== */
const WK_AD = "r2-imza-worker";
const WK_SB_URL = "https://eahvcirspmvntffzphye.supabase.co";
const WK_SB_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhaHZjaXJzcG12bnRmZnpwaHllIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxOTgxODMsImV4cCI6MjEwMTc3NDE4M30._f-GKSsffxFo66w3g0NJfmOWEhlsjU4Y6mlcTlcPJ2E";
const WK_TTL_MS = 30000;
let wkDurum = { t: 0, kapali: false };
async function wkKapaliMi(env) {
  if (Date.now() - wkDurum.t < WK_TTL_MS) return wkDurum.kapali;
  try {
    const kontrol = new AbortController();
    const zamanAsimi = setTimeout(() => kontrol.abort(), 1500);
    const r = await fetch(`${WK_SB_URL}/rest/v1/worker_anahtarlari?ad=eq.${WK_AD}&select=acik`, {
      headers: { apikey: env?.SUPABASE_ANON_KEY || WK_SB_ANON, ...sbYetki(env?.SUPABASE_ANON_KEY || WK_SB_ANON) },
      signal: kontrol.signal,
    });
    clearTimeout(zamanAsimi);
    if (r.ok) {
      const satirlar = await r.json();
      wkDurum = { t: Date.now(), kapali: Array.isArray(satirlar) && satirlar.length === 1 && satirlar[0].acik === false };
    } else {
      wkDurum = { t: Date.now() - WK_TTL_MS + 5000, kapali: wkDurum.kapali }; // hata: bilinen son durumla 5 sn daha dayan
    }
  } catch {
    wkDurum = { t: Date.now() - WK_TTL_MS + 5000, kapali: wkDurum.kapali };
  }
  return wkDurum.kapali;
}
const WK_IZINLI_ORIGIN = /^(https:\/\/(abdullah-eymen-asru\.(github\.io|pages\.dev))|http:\/\/localhost(:\d+)?)$/;
// GÜVENLİK: IP başına hız sınırı (en iyi çaba). Aynı IP'den dakikada WK_HIZ_LIMIT'ten
// fazla istek gelirse 429 döner; bot ve kota tüketme saldırılarının ilk savunması.
// Bellek içi tutulur (her Worker örneği için ayrı) — kalıcı/küresel sınır için
// Cloudflare "Rate Limiting Rules" kuralını panelden ayrıca açman önerilir.
const WK_HIZ_LIMIT = 120;
const WK_HIZ_PENCERE_MS = 60000;
const wkHizKayit = new Map();
function wkHizAsildiMi(istek) {
  if (istek.method === "OPTIONS") return false;
  const ip = istek.headers.get("CF-Connecting-IP") || "bilinmiyor";
  const simdi = Date.now();
  if (wkHizKayit.size > 5000) {
    for (const [k, v] of wkHizKayit) if (simdi - v.t > WK_HIZ_PENCERE_MS) wkHizKayit.delete(k);
    if (wkHizKayit.size > 5000) wkHizKayit.clear();
  }
  const k = wkHizKayit.get(ip);
  if (!k || simdi - k.t > WK_HIZ_PENCERE_MS) { wkHizKayit.set(ip, { t: simdi, n: 1 }); return false; }
  k.n += 1;
  return k.n > WK_HIZ_LIMIT;
}
// GÜVENLİK (derinlemesine savunma): iç işleyicinin döndürdüğü HER yanıta nosniff + Referrer-Policy ekler (zaten varsa dokunmaz).
// WebSocket (101) yanıtları olduğu gibi geçer; gövde akışı korunur.
function wkGuvenlikBasliklari(r) {
  if (!r || r.status === 101 || r.webSocket) return r;
  const n = new Response(r.body, r);
  if (!n.headers.has("X-Content-Type-Options")) n.headers.set("X-Content-Type-Options", "nosniff");
  if (!n.headers.has("Referrer-Policy")) n.headers.set("Referrer-Policy", "no-referrer");
  return n;
}

export default {
  async fetch(istek, env, ctx) {
    if (wkHizAsildiMi(istek)) {
      const origin = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ error: "Çok fazla istek gönderdin. Bir dakika bekleyip tekrar dene." }), {
        status: 429,
        headers: {
          "Content-Type": "application/json",
          "Retry-After": "60",
          "Cache-Control": "no-store",
          ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
        },
      });
    }
    // GET /saglik: gizli değer DÖNDÜRMEZ (yalnızca Secret'ın tanımlı olup olmadığı: true/false). Sistem Durumu sınaması için; kapalı Worker'da bile yanıt verir (kapali alanı).
    if (istek.method === "GET" && new URL(istek.url).pathname.replace(/\/+$/, "") === "/saglik") {
      const origin = istek.headers.get("Origin") || "";
      const secretlar = {};
      for (const ad of ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'ACCOUNT_ID', 'BUCKET_NAME', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) secretlar[ad] = !!env[ad];
      return new Response(JSON.stringify({ ok: true, ad: "r2-imza-worker", kapali: await wkKapaliMi(env), secretlar }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}) },
      });
    }
    if (istek.method !== "OPTIONS" && (await wkKapaliMi(env))) {
      const origin = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ error: "Bu servis geçici olarak kapatıldı.", kapali: true }), {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "Retry-After": "300",
          "Cache-Control": "no-store",
          ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
        },
      });
    }
    return wkGuvenlikBasliklari(await ASIL_ISLEYICI.fetch(istek, env, ctx));
  },
};
