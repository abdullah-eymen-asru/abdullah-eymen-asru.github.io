/**
 * r2-not-ek-worker — Cloudflare Worker
 * -----------------------------------------------------------------------
 * "Fikir & Araştırma Tezgâhı" notlarına eklenen görsel/PDF'ler için ŞİFRELİ
 * (ciphertext) nesne deposu. Dosyalar tarayıcıda AES-GCM ile şifrelenip buraya
 * gelir; Worker ve R2 sadece anlamsız bayt yığını görür.
 *
 * NEDEN AYRI BİR WORKER? Mevcut r2_imza_worker (eski adı r2_storage_worker) sadece GET (imzalı indirme)
 * yapıyor ve "özel içerik" (content_access) mantığına bağlı. Not ekleri farklı
 * bir güven modeli: her kullanıcı SADECE kendi klasörüne (notlar/<uid>/...) yazar,
 * okur, siler. İkisini karıştırmak mevcut worker'ın yetki mantığını kirletirdi.
 *
 * API (hepsi Authorization: Bearer <supabase access_token> ister)
 *   PUT    ?key=notlar/<uid>/<uuid>   gövde = şifreli bayt     → 200 {ok, boyut}
 *   GET    ?key=notlar/<uid>/<uuid>                            → şifreli bayt (octet-stream)
 *   DELETE ?key=notlar/<uid>/<uuid>                            → 200 {ok}
 *
 * Güvenlik:
 *  - Origin TAM eşleşme (r2_imza_worker'daki düzeltmeyle aynı mantık).
 *  - Token Supabase /auth/v1/user ile doğrulanır; key'in <uid> kısmı token'daki
 *    kullanıcıyla BİREBİR eşleşmelidir (başkasının klasörüne yazma/okuma yok).
 *  - Yetki: SQL'deki not_modulu_yetkili() (rol listesi + owner'ın Yetki Ayarları'ndaki
 *    rol/kullanıcı bazlı kapatmaları, migration 0059). RLS de aynı fonksiyonu kullanır.
 *    Kapatılan kullanıcı ekleri indiremez/yükleyemez/silemez.
 *  - Boyut: tek dosya en fazla 25 MB; kullanıcı başına toplam kota KOTA_BAYT
 *    (not_ek_kayitlari tablosundan okunur).
 *  - İçerik şifreli olduğundan Content-Type HER ZAMAN application/octet-stream;
 *    MIME ve dosya adı zaten şifreli notun içinde.
 *
 * Ortam değişkenleri (Worker > Settings > Variables and Secrets) — GİZLİ ANAHTAR YOK:
 *   SUPABASE_URL        ör. https://eahvcirspmvntffzphye.supabase.co            (Text)
 *   SUPABASE_ANON_KEY   assets/js/core/supabase-client.js'teki herkese açık anon key (Text)
 *   KOTA_BAYT           (opsiyonel) varsayılan 524288000 (500 MB)               (Text)
 * R2 Binding:  NOT_EK_BUCKET  → bir R2 bucket'ı (önerilen: yeni, ayrı bir bucket)
 * D1 Binding:  NOTLAR_DB      → D1 `notlar` (veri-api-worker ile AYNI veritabanı; ek kayıtları/kota)
 *
 * NEDEN service_role YOK?  Worker, kullanıcının KENDİ jetonuyla Supabase'e soru sorar;
 * profil ve kota sorguları RLS'ten geçer (0056 migration'ı: sadece kendi satırın).
 * Worker ele geçirilse bile saldırganın elinde tüm veritabanını açan bir anahtar olmaz.
 * -----------------------------------------------------------------------
 */

/* Supabase anahtarı: eski (eyJ…, JWT) anahtar Authorization başlığında da gönderilir; yeni (sb_publishable_/sb_secret_) anahtar YALNIZ apikey ile gider. */
const sbYetki = (k) => (String(k || "").startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {});
const IZINLI_ORIGINLER = [
  "https://abdullah-eymen-asru.github.io",
  "https://abdullah-eymen-asru.pages.dev",
  "http://localhost:4000",
  "http://127.0.0.1:5500",
];

const TEK_DOSYA_UST_SINIR = 25 * 1024 * 1024;
const VARSAYILAN_KOTA = 500 * 1024 * 1024;
const ANAHTAR_DESENI = /^notlar\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/i;

function json(govde, durum, cors) {
  return new Response(JSON.stringify(govde), {
    status: durum,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/** Kota: ek kayıtları D1 `notlar`dadır; henüz taşınmamış eski satırlar Supabase'ten okunur (aynı anahtar iki kez sayılmaz). */
async function kullanilanBayt(env, servis, uid) {
  const boyutlar = new Map();
  const kr = await fetch(`${env.SUPABASE_URL}/rest/v1/not_ek_kayitlari?user_id=eq.${uid}&select=r2_key,boyut_bayt`, { headers: servis });
  for (const k of kr.ok ? await kr.json() : []) boyutlar.set(k.r2_key, Number(k.boyut_bayt || 0));
  try {
    const silinen = await env.NOTLAR_DB.prepare("SELECT anahtar FROM _silinen WHERE tablo = 'not_ek_kayitlari' AND anahtar LIKE ?").bind(`%|${uid}`).all();
    for (const x of silinen.results || []) boyutlar.delete(x.anahtar.split("|")[0]);
    const d1 = await env.NOTLAR_DB.prepare("SELECT r2_key, boyut_bayt FROM not_ek_kayitlari WHERE user_id = ?").bind(uid).all();
    for (const k of d1.results || []) boyutlar.set(k.r2_key, Number(k.boyut_bayt || 0));
  } catch (h) { if (!/no such table/i.test(String(h?.message))) throw h; }
  return [...boyutlar.values()].reduce((t, b) => t + b, 0);
}

const ASIL_ISLEYICI = {
  async fetch(istek, env) {
    const origin = istek.headers.get("Origin") || "";
    const izinli = IZINLI_ORIGINLER.includes(origin);
    const cors = {
      "Access-Control-Allow-Origin": izinli ? origin : IZINLI_ORIGINLER[0],
      "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };

    if (istek.method === "OPTIONS") return new Response(null, { headers: cors });
    if (!["GET", "PUT", "DELETE"].includes(istek.method)) return json({ error: "Desteklenmeyen yöntem." }, 405, cors);
    if (!izinli) return json({ error: "Erişim reddedildi: yetkisiz Origin." }, 403, cors);

    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.NOT_EK_BUCKET || !env.NOTLAR_DB) {
      return json({ error: "Worker yapılandırması eksik (SUPABASE_URL, SUPABASE_ANON_KEY, NOT_EK_BUCKET, NOTLAR_DB)." }, 500, cors);
    }

    // --- 1) Anahtar biçimi ---
    const url = new URL(istek.url);
    const anahtar = url.searchParams.get("key") || "";
    const eslesme = ANAHTAR_DESENI.exec(anahtar);
    if (!eslesme) return json({ error: "Geçersiz 'key'." }, 400, cors);
    const anahtarSahibi = eslesme[1].toLowerCase();

    // --- 2) Kimlik doğrulama ---
    const baslik = istek.headers.get("Authorization") || "";
    if (!baslik.startsWith("Bearer ")) return json({ error: "Giriş gerekli." }, 401, cors);
    let kullaniciId;
    try {
      const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
        headers: { Authorization: baslik, apikey: env.SUPABASE_ANON_KEY },
      });
      if (!r.ok) throw new Error("oturum");
      kullaniciId = String((await r.json()).id || "").toLowerCase();
    } catch {
      return json({ error: "Oturum doğrulanamadı." }, 401, cors);
    }

    // --- 3) Sahiplik: key'deki uid == token'daki uid ---
    if (!kullaniciId || kullaniciId !== anahtarSahibi) {
      return json({ error: "Bu klasöre erişim izniniz yok." }, 403, cors);
    }

    // --- 4) Yetki: SQL'deki not_modulu_yetkili() — TEK doğruluk kaynağı ---
    // Rol listesi + askıdaki admin + owner'ın Yetki Ayarları'ndaki rol bazlı ve kullanıcı bazlı
    // kapatmaları (migration 0059) hepsi o fonksiyonda. Kullanıcının KENDİ jetonuyla çağrılır.
    // Kullanıcının KENDİ jetonu + anon key: sorgular RLS'ten geçer (service_role KULLANMIYORUZ).
    const servis = { apikey: env.SUPABASE_ANON_KEY, Authorization: baslik };
    try {
      const pr = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/not_modulu_yetkili`, {
        method: "POST",
        headers: { ...servis, "Content-Type": "application/json" },
        body: "{}",
      });
      if (!pr.ok) throw new Error("rpc");
      if ((await pr.json()) !== true) {
        return json({ error: "Bu özellik hesabın için kapalı ya da yetkin yok." }, 403, cors);
      }
    } catch {
      return json({ error: "Yetki doğrulanamadı." }, 502, cors);
    }

    // --- 5) İşlem ---
    try {
      if (istek.method === "GET") {
        const nesne = await env.NOT_EK_BUCKET.get(anahtar);
        if (!nesne) return json({ error: "Bulunamadı." }, 404, cors);
        return new Response(nesne.body, {
          headers: {
            ...cors,
            "Content-Type": "application/octet-stream",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      if (istek.method === "DELETE") {
        await env.NOT_EK_BUCKET.delete(anahtar);
        return json({ ok: true }, 200, cors);
      }

      // PUT
      const bildirilen = parseInt(istek.headers.get("Content-Length") || "0", 10);
      if (!bildirilen || bildirilen > TEK_DOSYA_UST_SINIR + 64) {
        return json({ error: "Dosya boyutu geçersiz ya da 25 MB'ı aşıyor." }, 413, cors);
      }

      // Kota: kayıtlı toplam + bu dosya
      const kota = parseInt(env.KOTA_BAYT || "", 10) || VARSAYILAN_KOTA;
      const toplam = await kullanilanBayt(env, servis, kullaniciId);
      if (toplam + bildirilen > kota) {
        return json({ error: `Ek depolama kotan doldu (${Math.round(kota / 1048576)} MB). Eski ekleri sil.` }, 413, cors);
      }

      // Üzerine yazmayı engelle: anahtar tek kullanımlık (uuid) olmalı
      if (await env.NOT_EK_BUCKET.head(anahtar)) return json({ error: "Bu anahtar zaten kullanılmış." }, 409, cors);

      const govde = await istek.arrayBuffer();
      if (govde.byteLength > TEK_DOSYA_UST_SINIR + 64 || govde.byteLength < 29) {
        return json({ error: "Dosya boyutu geçersiz." }, 413, cors);
      }
      await env.NOT_EK_BUCKET.put(anahtar, govde, { httpMetadata: { contentType: "application/octet-stream" } });
      return json({ ok: true, boyut: govde.byteLength }, 200, cors);
    } catch (hata) {
      return json({ error: "Depolama hatası: " + (hata?.message || "bilinmiyor") }, 500, cors);
    }
  },
};

/* ============================================================================
 * KOTA KORUMASI (migration 0088 · public.worker_anahtarlari) — Site Sahibi/yetkili yönetici bu servisi panelden
 * (Yedekleme & Verilerim › Worker anahtarları) KAPATTIYSA istek, asıl kod çalışmadan 503 ile reddedilir.
 * Durum Worker örneğinde 30 sn bellekte tutulur (en çok 30 sn'de bir 1 Supabase isteği). Okunamazsa servis AÇIK kabul
 * edilir (fail-open): bu koruma kendi başına bir kesinti sebebi olmamalı. Değerler herkese açıktır (Publishable/anon anahtar gizli değildir).
 * DÜRÜST NOT: reddedilen istek de Cloudflare'de 1 istek sayılır; kazanç CPU/alt-istektir. İstekleri kaynağında kesen
 * katman istemci kapısıdır (assets/js/core/worker-kapi.js); workers.dev'i tamamen kapatmak isteğe bağlı "sert kapatma"dır.
 * ========================================================================== */
const WK_AD = "r2-not-ek-worker";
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
const kmYol = (istek) => new URL(istek.url).pathname.replace(/\/+$/, "");
async function kmAlan(istek) {
  return ["GET", "HEAD", "OPTIONS"].includes(istek.method) ? null : "notlar";
}
// KİLİT MODU (migration 0203): yazma isteklerinde Supabase'e "bu kullanıcı için kilitli mi?" diye sorulur.
// Site Sahibi hiçbir zaman engellenmez. İşlev yoksa/ulaşılamazsa istek normal yetki denetimine bırakılır.
async function kmEngelli(istek, env) {
  const auth = istek.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const alan = await kmAlan(istek);
  if (!alan) return false;
  try {
    const anahtar = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY;
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/kilit_engeli`, {
      method: "POST",
      headers: { apikey: anahtar, Authorization: auth, "Content-Type": "application/json" },
      body: JSON.stringify({ p_alan: alan }),
    });
    return r.ok && (await r.json()) === true;
  } catch {
    return false;
  }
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
      for (const ad of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'NOTLAR_DB', 'NOT_EK_BUCKET']) secretlar[ad] = !!env[ad];
      return new Response(JSON.stringify({ ok: true, ad: "r2-not-ek-worker", kapali: await wkKapaliMi(env), secretlar }), {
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
    if (await kmEngelli(istek, env)) {
      const o = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ error: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", message: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", code: "42501", kilit: true }), {
        status: 503,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(/^(https:\/\/abdullah-eymen-asru\.(github\.io|pages\.dev)|http:\/\/localhost(:\d+)?)$/.test(o) ? { "Access-Control-Allow-Origin": o, Vary: "Origin" } : {}) },
      });
    }
    return ASIL_ISLEYICI.fetch(istek, env, ctx);
  },
};
