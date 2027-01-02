// Cloudflare Worker — İzlediklerim / Okuduklarım OKUMA servisi (herkese açık). Kaynak: D1 (binding: IZLEME_DB).
// Yanıt biçimi eski GitHub Projects sürümüyle aynıdır: {generatedAt, projectTitle, count, fieldOrder, items[]}.
//
// NEREDEYSE SIFIR D1 OKUMASI: her konunun tek satırlık bir sürüm numarası vardır (yazma Worker'ı artırır).
//  • sürüm, Worker örneğinde 60 sn bellekte tutulur (en çok dakikada 1 satır okuması),
//  • veri, sürüm numarasını içeren anahtarla caches.default'ta saklanır: veri değişmedikçe D1'e gidilmez.
// Panelden ekleme/güncelleme/silme en geç 60 sn içinde tüm veri merkezlerinde görünür.

// D1 bağlantısını bulur: beklenen ad IZLEME_DB. Ad farklı yazıldıysa ve Worker'da TEK bir D1 bağlantısı varsa o kullanılır.
/* Supabase anahtarı: eski (eyJ…, JWT) anahtar Authorization başlığında da gönderilir; yeni (sb_publishable_/sb_secret_) anahtar YALNIZ apikey ile gider. */
const sbYetki = (k) => (String(k || "").startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {});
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

/* AÇIKLAMA TEMİZLEME (iki izleme/okuma Worker'ında AYNI): GitHub'dan taşınan "Tür: …/Puan: …" şablon satırları sütunları
 * yineler; not sayılmaz. Eskiden şablondan başka bir şey yoksa TÜM metin gizleniyordu — bir şablon satırının sonuna yazılan
 * not da kayboluyordu. Artık yalnızca şablon kısmı ayıklanır, sonradan yazılan her şey korunur. */
const SABLON_DEGERI = [/^[?\d]{1,4}[-./][?\d]{1,2}[-./][?\d]{1,4}/, /^[?\d]+(?:[.,]\d+)?\s*\/\s*10/];
function sablonArtigi(deger, ad, alanDegeri) {
  const v = String(alanDegeri ?? "").trim();
  const adaylar = v ? [v] : [];
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) adaylar.push(v.split("-").reverse().join("-"), v.split("-").reverse().join("."));
  const sinirda = (n) => !/[\p{L}\p{N}]/u.test(deger.charAt(n));
  let n = adaylar.find((a) => deger.startsWith(a) && sinirda(a.length))?.length || 0;
  if (!n) n = SABLON_DEGERI.map((r) => deger.match(r)?.[0].length || 0).find(Boolean) || 0;
  if (!n && /Sayfa|Bölüm|Sezon/.test(ad)) n = deger.match(/^[?\d]+(?![\p{L}\p{N}])/u)?.[0].length || 0;
  if (!n) return deger.split(/\s+/).length > 4 ? deger : ""; // sütunun eski değeri (kısa) atılır; uzun cümle nottur
  return deger.slice(n).replace(/^[\s,;.:–—-]+/, "").trim();
}
function notMetni(metin, adlar, degerler = {}) {
  let t = String(metin || "").replace(/\r\n?/g, "\n");
  if (!t.trim()) return "";
  const basi = (s) => adlar.find((ad) => s.startsWith(`${ad}:`));
  // D1 konsolundan yüklenen verilerde satır sonları boşluğa dönebiliyor: tek satırlık "Tür: … Puan: …" yığınını satırlara ayır.
  if (!t.trim().includes("\n") && basi(t.trim()) && adlar.filter((ad) => t.includes(`${ad}:`)).length >= 3) {
    const kacis = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    t = t.trim().replace(new RegExp(`\\s+(?=(?:${adlar.map(kacis).join("|")}):)`, "g"), "\n");
  }
  const satirlar = t.split("\n");
  const kalan = [];
  let i = 0, sablon = 0;
  for (; i < satirlar.length; i++) {
    const s = satirlar[i].trim();
    if (!s) continue;
    const ad = basi(s);
    if (!ad) break;
    sablon++;
    const artik = sablonArtigi(s.slice(ad.length + 1).trim(), ad, degerler[ad]);
    if (artik) kalan.push(artik);
  }
  const govde = satirlar.slice(i).join("\n").trim();
  if (!sablon || (sablon === 1 && (kalan.length || govde))) return String(metin); // tek "Ad: …" satırı gerçek notun başlangıcı olabilir
  return [kalan.join("\n"), govde].filter(Boolean).join("\n\n");
}

/** Addan adres parçası: Türkçe ve aksanlı harfler sadeleşir ("Kış Uykusu" → "kis-uykusu"). */
export function adParcasi(ad) {
  return String(ad || "").replace(/[ıİ]/g, "i").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 80).replace(/^-+|-+$/g, "");
}
const ADRES_KOKU = { izleme: "/icerik/izlediklerim/", okuma: "/icerik/okuduklarim/" };
/** Her kayda benzersiz `_adres` verir; artık kullanılmayan eski adresleri { parça: numara } olarak döndürür. */
function adresle(konu, items, eskiAdlar) {
  const kullanilan = new Set();
  for (const k of [...items].sort((a, b) => a.id - b.id)) {
    const temel = adParcasi(k.title) || `kayit-${k.id}`;      // Latin dışı adlar numarayla ayrılır
    let p = temel;
    for (let i = 1; kullanilan.has(p); i++) p = i === 1 ? `${temel}-${k.id}` : `${temel}-${k.id}-${i}`;
    kullanilan.add(p);
    k._adres = `${ADRES_KOKU[konu]}${p}/`;
  }
  const eski = {};
  const varOlan = new Set(items.map((k) => k.id));
  for (const { numara, ad } of eskiAdlar) {
    const p = adParcasi(ad);
    if (!p || !varOlan.has(numara)) continue;
    for (const aday of [p, `${p}-${numara}`]) if (!kullanilan.has(aday)) eski[aday] = numara;
  }
  return eski;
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
    return { ...a, id: k.numara, title: k.baslik, url: null, state: k.durum, _not: notMetni(k.aciklama, adlar, a) };
  });
  // Görünen sıra numarası saklanmaz: kayıt sırasından hesaplanır, bu yüzden her zaman 1..N boşluksuzdur.
  const sirali = new Map(items.map((k) => k.id).sort((x, y) => x - y).map((id, i) => [id, i + 1]));
  for (const k of items) k.no = sirali.get(k.id);
  let eskiAdlar = [];
  // Tablo yönetim Worker'ının ilk isteğinde kurulur; o güncellenmeden önce yoksa yalnız eski adres listesi boş kalır.
  try { eskiAdlar = (await db.prepare(`SELECT numara, ad FROM ${konu}_eski_adlar`).all()).results; } catch { /* henüz yok */ }
  const eskiAdresler = adresle(konu, items, eskiAdlar);
  return { eskiAdresler, projectTitle: BASLIKLAR[konu], count: items.length, fieldOrder: alanlar.results.map((x) => x.ad), items };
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
      const anahtar = new Request(`${url.origin}/?project=${projectKey}&_v=${surumler.join(".")}-${encodeURIComponent(env.CACHE_SURUM || "6")}`);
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
 * edilir (fail-open): bu koruma kendi başına bir kesinti sebebi olmamalı. Değerler herkese açıktır (Publishable/anon anahtar gizli değildir).
 * DÜRÜST NOT: reddedilen istek de Cloudflare'de 1 istek sayılır; kazanç CPU/alt-istektir. İstekleri kaynağında kesen
 * katman istemci kapısıdır (assets/js/core/worker-kapi.js); workers.dev'i tamamen kapatmak isteğe bağlı "sert kapatma"dır.
 * ========================================================================== */
const WK_AD = "izleme-okuma-api";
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
      // D1 sürüm numaraları: panel, yazma Worker'ının gördüğüyle karşılaştırır (iki Worker farklı D1'e bağlanmışsa uyarır).
      let surum = null;
      try { const db = d1Bul(env); surum = {}; for (const k of Object.keys(BASLIKLAR)) surum[k] = (await db.prepare(`SELECT surum FROM ${k}_surum WHERE id = 1`).first())?.surum ?? 0; } catch { surum = null; }
      return new Response(JSON.stringify({ surum, ok: true, ad: "izleme-okuma-api", kapali: await wkKapaliMi(env), secretlar, d1_baglantilari: d1Adlari(env) }), {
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
    return ASIL_ISLEYICI.fetch(istek, env, ctx);
  },
};
