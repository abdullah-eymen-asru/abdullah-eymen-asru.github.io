/**
 * turnstile-dogrulama-worker — Cloudflare Worker (Bot Kalkanı ön doğrulaması + Supabase captcha eşitleme)
 * -----------------------------------------------------------------------------------------------------
 * UÇ NOKTALAR
 *   POST /                  { "token": "..." }  → { ok: true } | { ok: false, hata }      (Bot Kalkanı; herkese açık, yalnızca doğrulama)
 *   GET  /saglik            → { ok, ad, secret_tanimli, yonetim_hazir }                    (Sistem Durumu sınaması; secret DEĞERİ asla dönmez)
 *   GET  /supabase-captcha  → { ok, supabase_acik, istenen, eslesiyor }                    (Site Sahibi/Admin JWT'si ŞART)
 *   POST /supabase-captcha  { "islem": "esitle" } → Supabase captcha'sını Kontrol Merkezi'ndeki duruma eşitler (JWT ŞART)
 *   scheduled (Cron)        → zamanlanmış UTC saati geldiğinde aynı eşitlemeyi kendiliğinden yapar (isteğe bağlı, aşağıya bak)
 *
 * NEDEN: Giriş/kayıt doğrulamasını Supabase Auth kendisi yapar → girişlerde bu Worker'a 0 istek gider. Ancak Supabase'in
 *   "Captcha protection" ayarı, Kontrol Merkezi'ndeki (Turnstile Güvenliği) ayar/zamanlamayla aynı anda açılıp kapanmalıdır;
 *   yoksa istemci token göndermezken Supabase isteği reddeder. Bu Worker, Supabase Management API
 *   (PATCH /v1/projects/{ref}/config/auth → security_captcha_enabled) ile bu eşitlemeyi yapar.
 *
 * GİZLİ DEĞİŞKENLER (HEPSİ Cloudflare › Worker › Settings › Variables and Secrets › "Secret"; KODDA/REPOYDA YOKTUR):
 *   TURNSTILE_SECRET            Turnstile widget'ının Secret Key'i (siteverify + Supabase captcha secret'ı)
 *   SUPABASE_MANAGEMENT_TOKEN   Supabase › Account › Access Tokens › Generate new token (sbp_...)  ← YÜKSEK YETKİLİ, yalnızca burada
 *   SUPABASE_PROJECT_REF        Proje referansı (Supabase › Project Settings › General › Reference ID; ör. abcdefghijklmnopqrst)
 *   SUPABASE_URL                https://<ref>.supabase.co
 *   SUPABASE_ANON_KEY           Supabase › Project Settings › API Keys › Publishable key, sb_publishable_… (JWT'yi doğrulamak ve durum RPC'si için)
 *   (SERVICE_ROLE anahtarı GEREKMEZ ve bu Worker'a VERİLMEMELİDİR.)
 *
 * GÜVENLİK KİLİTLERİ
 *   1) Yönetim uç noktaları Supabase JWT ister. Yetki, kodun kendi iddiasına değil VERİTABANINA dayanır: JWT ile
 *      turnstile_ayar_getir() RPC'si çağrılır; fonksiyon owner/admin değilse 42501 döner → 403.
 *   2) Sıkı CORS: yalnızca github.io, pages.dev (+ önizleme alt alanları), localhost:4000. Origin'siz/izinsiz istek yönetim uçlarında 403.
 *   3) Ham hata/token ASLA dışarı verilmez; yalnızca kısa kodlar döner (Management API'nin yanıt gövdesi hiç iletilmez).
 *   4) IP başına hız sınırı (en iyi çaba); yönetim uçları ayrıca sıkıdır.
 *
 * ZAMANLANMIŞ EŞİTLEME (isteğe bağlı): Worker › Settings › Triggers › Cron Triggers › "* /5 * * * *" (her 5 dk; boşluksuz yaz: yıldız, eğik çizgi, 5).
 *   Günde ~288 çağrı (ücretsiz plan 100.000). Eklemezsen eşitleme yalnızca panelden "Kaydet"/"Şimdi eşitle" ile yapılır.
 */
/* Supabase anahtarı: eski (eyJ…, JWT) anahtar Authorization başlığında da gönderilir; yeni (sb_publishable_/sb_secret_) anahtar YALNIZ apikey ile gider. */
const sbYetki = (k) => (String(k || "").startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {});
const IZINLI_ORIGINLER = new Set([
  "https://abdullah-eymen-asru.github.io",
  "https://abdullah-eymen-asru.pages.dev",
  "http://localhost:4000",
]);
const IZINLI_HOSTLAR = new Set(["abdullah-eymen-asru.github.io", "abdullah-eymen-asru.pages.dev", "localhost"]);
// Cloudflare Pages önizleme/dal alt alanları: <hash>.abdullah-eymen-asru.pages.dev, <dal>.abdullah-eymen-asru.pages.dev
const PAGES_ALT_ALAN = /^(?:[a-z0-9-]+\.)+abdullah-eymen-asru\.pages\.dev$/;
const originIzinli = (o) => {
  if (!o) return false;
  if (IZINLI_ORIGINLER.has(o)) return true;
  try { const u = new URL(o); return u.protocol === "https:" && !u.port && PAGES_ALT_ALAN.test(u.hostname); } catch { return false; }
};
const hostIzinli = (h) => IZINLI_HOSTLAR.has(h) || PAGES_ALT_ALAN.test(h);

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const YONETIM_API = "https://api.supabase.com/v1/projects/";
const PENCERE_MS = 60000, PENCERE_LIMIT = 30, YONETIM_LIMIT = 12;
const sayac = new Map();        // isolate içi, en iyi çaba (kalıcı sınır için Cloudflare Rate Limiting Rules kullan)
const yonetimSayac = new Map();

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": originIzinli(origin) ? origin : "https://abdullah-eymen-asru.github.io",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "600",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    Vary: "Origin",
  };
}
function yanit(govde, durum, origin) {
  return new Response(JSON.stringify(govde), { status: durum, headers: { ...cors(origin), "Content-Type": "application/json; charset=utf-8" } });
}
function hizAsildi(harita, ip, limit) {
  const simdi = Date.now();
  if (harita.size > 2000) harita.clear();
  const k = harita.get(ip);
  if (!k || simdi - k.b > PENCERE_MS) { harita.set(ip, { b: simdi, n: 1 }); return false; }
  k.n += 1;
  return k.n > limit;
}
async function zamanAsimli(url, secenek, ms = 8000) {
  const kd = new AbortController();
  const z = setTimeout(() => kd.abort(), ms);
  try { return await fetch(url, { ...secenek, signal: kd.signal }); } finally { clearTimeout(z); }
}

/* ------------------------------------------------------------------------------------------------ Supabase ↔ Kontrol Merkezi */
const yonetimHazir = (env) => Boolean(env.SUPABASE_MANAGEMENT_TOKEN && /^[a-z0-9]{10,40}$/.test(String(env.SUPABASE_PROJECT_REF || "")) && env.SUPABASE_URL && env.SUPABASE_ANON_KEY);
const taban = (env) => String(env.SUPABASE_URL || "").replace(/\/+$/, "");

/** Kontrol Merkezi durumundan "Supabase captcha açık olmalı mı?" — giriş/kayıt/şifre sıfırlama/doğrulama modüllerinden biri etkinse evet. */
function istenenCaptcha(d) {
  if (!d || typeof d !== "object") return null;
  if (d.moduller && typeof d.moduller === "object") return Boolean(d.moduller.giris || d.moduller.kayit || d.moduller.sifre_sifirlama || d.moduller.dogrulama);
  return Boolean(d.etkin_simdi && (d.mod_giris || d.mod_kayit || d.mod_sifre_sifirlama || d.mod_dogrulama));
}

/** Herkese açık hafif durum RPC'si (anon anahtar) — cron yolunda kullanılır. */
async function merkezDurumu(env) {
  const r = await zamanAsimli(`${taban(env)}/rest/v1/rpc/turnstile_durum_getir`, {
    method: "POST", headers: { apikey: env.SUPABASE_ANON_KEY, ...sbYetki(env.SUPABASE_ANON_KEY), "Content-Type": "application/json" }, body: "{}",
  });
  if (!r.ok) throw new Error("merkez_durumu");
  return r.json();
}

/** Yönetim uçları için yetki: JWT → veritabanındaki owner/admin denetimi. Başarılıysa { ok:true, ayar }. */
async function yoneticiMi(istek, env) {
  const m = /^Bearer\s+([A-Za-z0-9._~+/=-]{20,4096})$/.exec(istek.headers.get("Authorization") || "");
  if (!m) return { ok: false, durum: 401, hata: "oturum_yok" };
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return { ok: false, durum: 500, hata: "yapilandirma" };
  let r;
  try {
    r = await zamanAsimli(`${taban(env)}/rest/v1/rpc/turnstile_ayar_getir`, {
      method: "POST", headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${m[1]}`, "Content-Type": "application/json" }, body: "{}",
    });
  } catch { return { ok: false, durum: 502, hata: "ulasilamadi" }; }
  if (r.status === 401) return { ok: false, durum: 401, hata: "oturum_gecersiz" };
  if (r.status === 403) return { ok: false, durum: 403, hata: "yetkisiz" };
  if (!r.ok) return { ok: false, durum: 502, hata: "ulasilamadi" };
  let ayar = null;
  try { ayar = await r.json(); } catch { /* aşağıda ele alınır */ }
  if (!ayar || typeof ayar !== "object") return { ok: false, durum: 502, hata: "ulasilamadi" };
  return { ok: true, ayar };
}

async function yonetimCagri(env, yontem, govde) {
  const r = await zamanAsimli(`${YONETIM_API}${env.SUPABASE_PROJECT_REF}/config/auth`, {
    method: yontem,
    headers: { Authorization: `Bearer ${env.SUPABASE_MANAGEMENT_TOKEN}`, "Content-Type": "application/json" },
    body: govde ? JSON.stringify(govde) : undefined,
  }, 10000);
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error("yonetim_yetki"), { kod: "yonetim_yetki" });
  if (r.status === 404) throw Object.assign(new Error("proje_yok"), { kod: "proje_yok" });
  if (r.status === 429) throw Object.assign(new Error("cok_istek"), { kod: "cok_istek" });
  if (r.status === 400) throw Object.assign(new Error("captcha_ayari_eksik"), { kod: "captcha_ayari_eksik" });
  if (!r.ok) throw Object.assign(new Error("yonetim_hatasi"), { kod: "yonetim_hatasi" });
  return r.json().catch(() => ({}));
}
const hataKodu = (h) => (h && h.kod) || (h && h.name === "AbortError" ? "zaman_asimi" : "yonetim_hatasi");

async function supabaseCaptchaOku(env) {
  const c = await yonetimCagri(env, "GET");
  if (typeof c.security_captcha_enabled !== "boolean") throw Object.assign(new Error("alan_yok"), { kod: "alan_yok" });
  return c.security_captcha_enabled;
}
async function supabaseCaptchaYaz(env, acik) {
  const govde = { security_captcha_enabled: acik };
  // Açarken sağlayıcı + secret de ayarlanır (aynı Turnstile secret'ı): Supabase secret'ı sonradan geri okutmaz, ilk kurulumda eksik kalmasın.
  if (acik && env.TURNSTILE_SECRET) { govde.security_captcha_provider = "turnstile"; govde.security_captcha_secret = env.TURNSTILE_SECRET; }
  await yonetimCagri(env, "PATCH", govde);
}
async function esitle(env, istenen) {
  const mevcut = await supabaseCaptchaOku(env);
  if (mevcut === istenen) return { supabase_acik: mevcut, degisti: false };
  await supabaseCaptchaYaz(env, istenen);
  return { supabase_acik: istenen, degisti: true };
}

async function yonetimUcu(istek, env, origin) {
  // Kilit 2: yalnızca izinli origin (tarayıcı); origin'siz (curl vb.) ve izinsiz istek reddedilir
  if (!originIzinli(origin)) return yanit({ ok: false, hata: "origin" }, 403, origin);
  const ip = istek.headers.get("CF-Connecting-IP") || "?";
  if (hizAsildi(yonetimSayac, ip, YONETIM_LIMIT)) return yanit({ ok: false, hata: "cok_istek" }, 429, origin);
  if (istek.method !== "GET" && istek.method !== "POST") return yanit({ ok: false, hata: "yontem" }, 405, origin);
  // Kilit 1: JWT + veritabanında owner/admin
  const y = await yoneticiMi(istek, env);
  if (!y.ok) return yanit({ ok: false, hata: y.hata }, y.durum, origin);
  if (!yonetimHazir(env)) return yanit({ ok: false, hata: "yonetim_yapilandirma" }, 503, origin);
  const istenen = istenenCaptcha(y.ayar);
  if (istenen === null) return yanit({ ok: false, hata: "ulasilamadi" }, 502, origin);
  try {
    if (istek.method === "GET") {
      const mevcut = await supabaseCaptchaOku(env);
      return yanit({ ok: true, supabase_acik: mevcut, istenen, eslesiyor: mevcut === istenen }, 200, origin);
    }
    let islem = "";
    try { islem = String((await istek.json())?.islem || ""); } catch { return yanit({ ok: false, hata: "gecersiz" }, 400, origin); }
    if (islem !== "esitle") return yanit({ ok: false, hata: "gecersiz" }, 400, origin);
    const s = await esitle(env, istenen);
    return yanit({ ok: true, supabase_acik: s.supabase_acik, istenen, eslesiyor: true, degisti: s.degisti }, 200, origin);
  } catch (h) {
    return yanit({ ok: false, hata: hataKodu(h) }, 502, origin);   // Kilit 3: ham yanıt/token iletilmez, yalnızca kısa kod
  }
}

async function zamanlanmisEsitle(env) {
  if (!yonetimHazir(env)) return;
  try {
    const istenen = istenenCaptcha(await merkezDurumu(env));
    if (istenen === null) return;
    const s = await esitle(env, istenen);
    if (s.degisti) console.log(`Supabase captcha ${s.supabase_acik ? "AÇILDI" : "KAPATILDI"} (zamanlanmış eşitleme).`);
  } catch (h) { console.log(`Zamanlanmış eşitleme başarısız: ${hataKodu(h)}`); }
}

/* ------------------------------------------------------------------------------------------------ Worker */
export default {
  async fetch(istek, env) {
    const origin = istek.headers.get("Origin") || "";
    const yol = new URL(istek.url).pathname;
    if (istek.method === "OPTIONS") return new Response(null, { status: originIzinli(origin) || !origin ? 204 : 403, headers: cors(origin) });
    // Sağlık/yanıt testi (Sistem Durumu › Turnstile sınaması): kimlik doğrulama YOK; secret'ların DEĞERİ asla dönmez, yalnızca tanımlı olup olmadığı.
    if (istek.method === "GET" && yol === "/saglik") {
      return yanit({ ok: true, ad: "turnstile-dogrulama-worker", secret_tanimli: Boolean(env.TURNSTILE_SECRET), yonetim_hazir: yonetimHazir(env) }, 200, origin);
    }
    if (yol === "/supabase-captcha") return yonetimUcu(istek, env, origin);

    if (istek.method !== "POST") return yanit({ ok: false, hata: "yontem" }, 405, origin);
    if (origin && !originIzinli(origin)) return yanit({ ok: false, hata: "origin" }, 403, origin);
    const ip = istek.headers.get("CF-Connecting-IP") || "";
    if (hizAsildi(sayac, ip || "?", PENCERE_LIMIT)) return yanit({ ok: false, hata: "cok_istek" }, 429, origin);
    if (!env.TURNSTILE_SECRET) return yanit({ ok: false, hata: "yapilandirma" }, 500, origin);

    let token = "";
    try { token = String((await istek.json())?.token || ""); } catch { return yanit({ ok: false, hata: "gecersiz" }, 400, origin); }
    if (!token || token.length > 2048) return yanit({ ok: false, hata: "gecersiz" }, 400, origin);

    const form = new FormData();
    form.append("secret", env.TURNSTILE_SECRET);
    form.append("response", token);
    if (ip) form.append("remoteip", ip);
    try {
      const r = await zamanAsimli(SITEVERIFY, { method: "POST", body: form });
      if (!r.ok) return yanit({ ok: false, hata: "ulasilamadi" }, 502, origin);
      const s = await r.json();
      if (!s.success) {
        const kodlar = Array.isArray(s["error-codes"]) ? s["error-codes"] : [];
        // Süresi dolmuş/yeniden kullanılmış token ayrı bildirilir (panelde "Süre doldu" olarak görünür)
        return yanit({ ok: false, hata: kodlar.includes("timeout-or-duplicate") ? "sure_doldu" : "dogrulanamadi" }, 200, origin);
      }
      if (s.hostname && !hostIzinli(String(s.hostname))) return yanit({ ok: false, hata: "host" }, 200, origin);
      // KVKK: ham IP dönmez. Yalnızca istemcinin geçmiş kaydına ekleyeceği ağ bilgisi (ASN/ISP) ve Turnstile'ın kendi alanları döner.
      return yanit({ ok: true, action: typeof s.action === "string" ? s.action.slice(0, 32) : null, challenge_ts: s.challenge_ts || null,
        asn: istek.cf?.asn ? String(istek.cf.asn) : null, isp: typeof istek.cf?.asOrganization === "string" ? istek.cf.asOrganization.slice(0, 80) : null }, 200, origin);
    } catch {
      return yanit({ ok: false, hata: "ulasilamadi" }, 502, origin);
    }
  },

  // Cron Trigger: zamanlanmış UTC saati geldiğinde Supabase captcha'sını Kontrol Merkezi'yle eşitler.
  async scheduled(_olay, env, ctx) { ctx.waitUntil(zamanlanmisEsitle(env)); },
};
