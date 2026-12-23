// Cloudflare Worker — İzlediklerim / Okuduklarım OKUMA servisi (herkese açık). Kaynak: D1 (binding: IZLEME_DB).
// Yanıt biçimi eski GitHub Projects sürümüyle aynıdır: {generatedAt, projectTitle, count, fieldOrder, items[]}.
//
// NEREDEYSE SIFIR D1 OKUMASI: her konunun tek satırlık bir sürüm numarası vardır (yazma Worker'ı artırır).
//  • sürüm, Worker örneğinde 60 sn bellekte tutulur (en çok dakikada 1 satır okuması),
//  • veri, sürüm numarasını içeren anahtarla caches.default'ta saklanır: veri değişmedikçe D1'e gidilmez.
// Panelden ekleme/güncelleme/silme en geç 60 sn içinde tüm veri merkezlerinde görünür.

// D1 bağlantısını bulur: beklenen ad IZLEME_DB. Ad farklı yazıldıysa ve Worker'da TEK bir D1 bağlantısı varsa o kullanılır.
const d1Adlari = (env) => Object.keys(env || {}).filter((ad) => typeof env[ad]?.prepare === "function" && typeof env[ad]?.batch === "function");
function d1Bul(env) {
  if (env.IZLEME_DB) return env.IZLEME_DB;
  const adlar = d1Adlari(env);
  return adlar.length === 1 ? env[adlar[0]] : null;
}
const BASLIKLAR = { izleme: "İzlediklerim", okuma: "Okuduklarım" };
const SURUM_TTL_MS = 60000;
const surumBellek = new Map(); // konu -> { t, surum }

async function surumOku(db, konu) {
  const b = surumBellek.get(konu);
  if (b && Date.now() - b.t < SURUM_TTL_MS) return b.surum;
  const r = await db.prepare(`SELECT surum FROM ${konu}_surum WHERE id = 1`).first();
  const surum = r?.surum ?? 0;
  surumBellek.set(konu, { t: Date.now(), surum });
  return surum;
}

// GitHub issue şablonundan gelen "Tür: …/Puan: …" satırları sütunları yineler; yalnızca bunlardan oluşan metin not sayılmaz.
// (Veritabanında durur; panelde görünür ve yedeğe girer.)
function notMetni(metin, adlar) {
  const satirlar = String(metin || "").split("\n").map((s) => s.trim()).filter(Boolean);
  const sablon = satirlar.every((s) => adlar.some((ad) => s.startsWith(`${ad}:`)));
  // D1 konsolundan yüklenen verilerde satır sonları boşluğa dönebiliyor: tek satırlık "Tür: … Puan: …" yığını da not sayılmaz.
  const tekSatirSablon = satirlar.length === 1 && adlar.some((ad) => satirlar[0].startsWith(`${ad}:`)) && adlar.filter((ad) => satirlar[0].includes(`${ad}:`)).length >= 3;
  return sablon || tekSatirSablon ? "" : metin;
}

async function paketUret(db, konu) {
  const [alanlar, kayitlar] = await db.batch([
    db.prepare(`SELECT ad FROM ${konu}_alanlar ORDER BY sira, ad`),
    db.prepare(`SELECT numara, baslik, aciklama, alanlar, durum FROM ${konu}_kayitlari ORDER BY sira, numara`),
  ]);
  const adlar = alanlar.results.map((x) => x.ad);
  const items = kayitlar.results.map((k) => {
    let a = {};
    try { a = JSON.parse(k.alanlar) || {}; } catch { /* bozuk satır: alansız göster */ }
    return { ...a, id: k.numara, title: k.baslik, url: null, state: k.durum, _not: notMetni(k.aciklama, adlar) };
  });
  return { projectTitle: BASLIKLAR[konu], count: items.length, fieldOrder: alanlar.results.map((x) => x.ad), items };
}

const ASIL_ISLEYICI = {
  async fetch(request, env, ctx) {
    const istekOrigin = request.headers.get("Origin") || "";
    const corsHeaders = {
      "Access-Control-Allow-Origin": WK_IZINLI_ORIGIN.test(istekOrigin) ? istekOrigin : "https://abdullah-eymen-asru.github.io",
      Vary: "Origin",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "X-Content-Type-Options": "nosniff",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
    const json = (govde, status, ek = {}) => new Response(govde, { status, headers: { "Content-Type": "application/json; charset=utf-8", ...ek, ...corsHeaders } });
    if (request.method !== "GET") return json(JSON.stringify({ error: "Yalnızca GET." }), 405);

    const url = new URL(request.url);
    const projectKey = url.searchParams.get("project");
    const konular = projectKey === "hepsi" ? ["izleme", "okuma"] : Object.hasOwn(BASLIKLAR, projectKey || "") ? [projectKey] : null;
    if (!konular) return json(JSON.stringify({ error: "Geçersiz 'project' (izleme | okuma | hepsi)." }), 400);
    const db = d1Bul(env);
    if (!db) return json(JSON.stringify({ error: "Sunucu yapılandırma hatası: IZLEME_DB bağlı değil.", kod: "db_yok" }), 500);

    try {
      const surumler = await Promise.all(konular.map((k) => surumOku(db, k)));
      const anahtar = new Request(`${url.origin}/?project=${projectKey}&_v=${surumler.join(".")}-${encodeURIComponent(env.CACHE_SURUM || "3")}`);
      const cache = caches.default;
      const tarayici = { "Cache-Control": "public, max-age=60" };
      const onbellekte = await cache.match(anahtar);
      if (onbellekte) return json(await onbellekte.text(), 200, { ...tarayici, "X-Cache": "HIT" });

      const paketler = await Promise.all(konular.map((k) => paketUret(db, k)));
      const generatedAt = new Date().toISOString();
      const govde = JSON.stringify(projectKey === "hepsi" ? { generatedAt, izleme: paketler[0], okuma: paketler[1] } : { generatedAt, ...paketler[0] });
      ctx.waitUntil(cache.put(anahtar, new Response(govde, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=86400" } })));
      return json(govde, 200, { ...tarayici, "X-Cache": "MISS" });
    } catch (err) {
      console.error("Worker hatası:", err);
      return json(JSON.stringify({ error: "Veri şu anda alınamadı. Lütfen daha sonra tekrar dene.", kod: "db_hatasi" }), 502);
    }
  },
};

/* ============================================================================
 * KOTA KORUMASI (migration 0088 · public.worker_anahtarlari) — Site Sahibi/yetkili yönetici bu servisi panelden
 * (Yedekleme & Verilerim › Worker anahtarları) KAPATTIYSA istek, asıl kod çalışmadan 503 ile reddedilir.
 * Durum Worker örneğinde 30 sn bellekte tutulur (en çok 30 sn'de bir 1 Supabase isteği). Okunamazsa servis AÇIK kabul
 * edilir (fail-open): bu koruma kendi başına bir kesinti sebebi olmamalı. Değerler herkese açıktır (anon anahtar gizli değildir).
 * DÜRÜST NOT: reddedilen istek de Cloudflare'de 1 istek sayılır; kazanç CPU/alt-istektir. İstekleri kaynağında kesen
 * katman istemci kapısıdır (assets/js/core/worker-kapi.js); workers.dev'i tamamen kapatmak isteğe bağlı "sert kapatma"dır.
 * ========================================================================== */
const WK_AD = "izleme-okuma-api";
const WK_SB_URL = "https://eahvcirspmvntffzphye.supabase.co";
const WK_SB_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhaHZjaXJzcG12bnRmZnpwaHllIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxOTgxODMsImV4cCI6MjEwMTc3NDE4M30._f-GKSsffxFo66w3g0NJfmOWEhlsjU4Y6mlcTlcPJ2E";
const WK_TTL_MS = 30000;
let wkDurum = { t: 0, kapali: false };
async function wkKapaliMi() {
  if (Date.now() - wkDurum.t < WK_TTL_MS) return wkDurum.kapali;
  try {
    const kontrol = new AbortController();
    const zamanAsimi = setTimeout(() => kontrol.abort(), 1500);
    const r = await fetch(`${WK_SB_URL}/rest/v1/worker_anahtarlari?ad=eq.${WK_AD}&select=acik`, {
      headers: { apikey: WK_SB_ANON, Authorization: `Bearer ${WK_SB_ANON}` },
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
      secretlar.IZLEME_DB = !!d1Bul(env);
      return new Response(JSON.stringify({ ok: true, ad: "izleme-okuma-api", kapali: await wkKapaliMi(), secretlar, d1_baglantilari: d1Adlari(env) }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}) },
      });
    }
    if (istek.method !== "OPTIONS" && (await wkKapaliMi())) {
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
    return ASIL_ISLEYICI.fetch(istek, env, ctx);
  },
};
