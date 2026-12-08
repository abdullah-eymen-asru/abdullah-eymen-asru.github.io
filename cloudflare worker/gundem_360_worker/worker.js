/**
 * gundem-360-worker — Cloudflare Worker (Gündem 360 & Küresel Strateji İstihbarat Paneli)
 * ---------------------------------------------------------------------------------------------------------------------
 * NE YAPAR: Yalnızca CORS izni VERMEYEN RSS/Atom kaynakları için TOPLU (batch) bir geçittir. Tarayıcı, CORS'a izin veren
 * kaynakları Worker'a HİÇ uğramadan doğrudan çeker (katman 3). Geri kalanlar tek bir POST /batch isteğinde, paralel olarak,
 * Cloudflare Edge Cache (caches.default) arkasında çekilir (katman 2). Tarayıcı ayrıca kendi IndexedDB önbelleğini kullanır (katman 1).
 *
 * SIFIR DEPOLAMA: Haber içeriği hiçbir yerde KALICI saklanmaz (Supabase/R2/KV/D1 yok). Tek "depo", Cloudflare'in kendi geçici edge
 * önbelleğidir (TTL dolunca kendiliğinden silinir). Worker XML'i AYRIŞTIRMAZ — baytları olduğu gibi iletir; ayrıştırma tarayıcıdadır
 * (Worker CPU süresi ücretsiz planda ~10 ms/istek: XML işlemek bu bütçeyi yer, bayt iletmek yemez).
 *
 * UÇLAR
 *   GET  /saglik            Herkese açık, gizli bilgi yok: açık/kapalı, ayarlar, hangi Secret tanımlı (yalnızca true/false), bellek sayaçları.
 *   POST /batch             { kaynaklar:[{id,rss,site,dil}], pencere:"1d|3d|7d|30d" } → ikili çerçeveli yanıt (aşağıya bak). OTURUM + YETKİ ister.
 *   POST /kesif             { url } → { tur:"feed"|"site", feed?:url, adaylar?:[url], google?:{site} }  Özel site/RSS ekleme. OTURUM + YETKİ ister.
 *
 * ÇERÇEVELİ YANIT (batch): JSON kaçışı yapmamak için (CPU), yanıt şu çerçevelerin ardışık birleşimidir:
 *     <başlık JSON'u tek satır>\n<tam len bayt gövde>\n
 *   Başlık: { id, ok, kaynak:"orijinal"|"google_yedek", edge:"hit"|"miss"|"stale", durum, len, charset, neden? }
 *   Yanıt başlığında X-G360-Toplam / X-G360-Atlanan gibi sayaçlar bulunur. Gövde ham XML baytlarıdır (charset başlıkta).
 *
 * KOTA KORUMASI (çok katmanlı)
 *   • Kapı: worker_anahtarlari('gundem-360-worker') KAPALIYSA her istek 503 (Sistem Yedeği › Worker anahtarları; 30 sn bellek; okunamazsa AÇIK).
 *   • Ayarlar (Sistem Yedeği › Gündem 360 Worker ayarları): ttl_dk, batch_max, hiz_dk (IP başına dakikada batch sayısı), google_yedek.
 *     public.gundem_calisma_durumu() anon RPC'sinden okunur; 60 sn bellekte tutulur; okunamazsa güvenli varsayılanlar.
 *   • Edge Cache: kaynak başına tek kayıt (key = sabit iç URL). Taze (≤ ttl_dk) → "hit", Worker kaynağa gitmez. Kaynak bozulursa
 *     24 saate kadar "stale" son iyi kopya sunulur. Önbellek TTL'i 30–60 dk aralığında tutulması önerilir (varsayılan 45).
 *   • Alt-istek bütçesi: ücretsiz planda istek başına 50 alt-istek sınırı vardır. Worker kendi sayacını tutar (üst sınır 44) ve
 *     bütçe biten kaynakları { neden:"butce" } diye bildirir; tarayıcı bunları sonraki partide tekrar ister. Hata ASLA yutulmaz.
 *   • Yetki: her /batch ve /kesif, çağıranın Supabase JWT'siyle gundem_yetkisi_var_mi() RPC'sini çağırır (kimlik + rol tek adımda).
 *     Sonuç 60 sn bellekte tutulur (jeton bazlı). Açık proxy DEĞİLDİR: oturumsuz/yetkisiz istek reddedilir.
 *   • SSRF savunması: yalnızca https + 443; IP literali, localhost, .local/.internal/.workers.dev ve kimlik bilgili adresler reddedilir.
 *   • Boyut/süre sınırları: kaynak başına 1,5 MB, 8 sn; batch başına en çok batch_max kaynak (üst sınır 20).
 *
 * SECRET'LAR (hepsi isteğe bağlı — tanımlı değilse kodun içindeki herkese açık varsayılanlar kullanılır):
 *   SUPABASE_URL, SUPABASE_ANON_KEY   (Supabase › Project Settings › API; anon anahtar HERKESE AÇIK bir değerdir)
 * KURULUM: rehber/11-gundem-360.md ve rehber/04-cloudflare-secretlar.md § 4.14.
 */

const WK_AD = "gundem-360-worker";
const VARSAYILAN_SB_URL = "https://eahvcirspmvntffzphye.supabase.co";
const VARSAYILAN_SB_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhaHZjaXJzcG12bnRmZnpwaHllIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxOTgxODMsImV4cCI6MjEwMTc3NDE4M30._f-GKSsffxFo66w3g0NJfmOWEhlsjU4Y6mlcTlcPJ2E";

const IZINLI_ORIGIN = /^(https:\/\/(abdullah-eymen-asru\.(github\.io|pages\.dev))|http:\/\/localhost(:\d+)?)$/;

/* ---- sabit sınırlar (ayarlardan GELMEZ: kötü ayar Worker'ı bozamasın) ---- */
const ALT_ISTEK_BUTCESI = 44;          // ücretsiz plan: istek başına 50 alt-istek; 6 pay bırakılır (yetki + ayar + kesif payı)
const BATCH_MUTLAK_UST = 20;
const KAYNAK_ZAMAN_ASIMI_MS = 8000;
const KAYNAK_BAYT_UST = 1.5 * 1024 * 1024;
const STALE_SANIYE = 24 * 60 * 60;     // son iyi kopya ömrü
const PENCERELER = new Set(["1d", "3d", "7d", "30d"]);
const GOOGLE_DIL = {
  tr: ["tr", "TR", "TR:tr"], en: ["en-US", "US", "US:en"], de: ["de", "DE", "DE:de"], fr: ["fr", "FR", "FR:fr"],
  es: ["es-419", "US", "US:es-419"], ja: ["ja", "JP", "JP:ja"], ru: ["ru", "RU", "RU:ru"],
};
const VARSAYILAN_AYAR = Object.freeze({ acik: true, ttl_dk: 45, batch_max: 8, hiz_dk: 20, google_yedek: true });

/* ---------------------------------------------------------------- yardımcılar */
function corsBasliklari(origin) {
  return IZINLI_ORIGIN.test(origin || "")
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Expose-Headers": "X-G360-Toplam, X-G360-Atlanan, X-G360-Butce", "Access-Control-Max-Age": "86400", Vary: "Origin" }
    : { Vary: "Origin" };
}
const GUVENLIK = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
function json(veri, durum, cors, ek = {}) {
  return new Response(JSON.stringify(veri), { status: durum, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...GUVENLIK, ...cors, ...ek } });
}
const sayi = (v, min, max, yedek) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : yedek; };

/** SSRF/kötüye kullanım savunması: yalnızca genel internetteki https:443 alan adları. */
export function guvenliHedefMi(ham) {
  let u;
  try { u = new URL(String(ham)); } catch { return null; }
  if (u.protocol !== "https:" || (u.port && u.port !== "443") || u.username || u.password) return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes(".") || h.length > 253) return null;
  if (/^[\d.]+$/.test(h) || h.includes(":") || h.startsWith("[")) return null;                       // IPv4/IPv6 literali
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|workers\.dev|pages\.dev)$/.test(h)) return null;
  if (/\.(arpa|onion)$/.test(h)) return null;
  u.hash = "";
  return u.toString();
}
const googleAdresi = (site, dil, pencere) => {
  const [hl, gl, ceid] = GOOGLE_DIL[dil] || GOOGLE_DIL.en;
  const alan = String(site || "").replace(/^https?:\/\//, "").replace(/[^a-z0-9.\-/_]/gi, "").slice(0, 120);
  if (!alan || !alan.includes(".")) return null;
  return `https://news.google.com/rss/search?q=${encodeURIComponent(`site:${alan} when:${pencere}`)}&hl=${hl}&gl=${gl}&ceid=${ceid}`;
};
const onbellekAnahtari = (url) => `https://gundem360.internal/k/${encodeURIComponent(url)}`;

/** Ucuz akış denetimi: yalnızca ilk 6 KB'a bakar (XML ayrıştırma YOK). */
function akisMi(bayt) {
  const bas = new TextDecoder("latin1").decode(bayt.subarray(0, 6144)).toLowerCase();
  if (!/<(rss|feed|rdf:rdf)[\s>]/.test(bas)) return false;
  if (/<html[\s>]/.test(bas.slice(0, 600))) return false;
  return true;
}
function charsetBul(basliktaki, bayt) {
  const ct = /charset=([\w-]+)/i.exec(basliktaki || "");
  if (ct) return ct[1].toLowerCase();
  const x = /<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(new TextDecoder("latin1").decode(bayt.subarray(0, 200)));
  return x ? x[1].toLowerCase() : "utf-8";
}

/* ---------------------------------------------------------------- kapı + ayar (Supabase, 60 sn bellek) */
let durumOnbellek = { t: 0, v: VARSAYILAN_AYAR };
async function calismaDurumu(env, butce) {
  if (Date.now() - durumOnbellek.t < 60000) return durumOnbellek.v;
  const sbUrl = env.SUPABASE_URL || VARSAYILAN_SB_URL, anon = env.SUPABASE_ANON_KEY || VARSAYILAN_SB_ANON;
  try {
    const k = new AbortController(), z = setTimeout(() => k.abort(), 1800);
    butce.harca();
    const r = await fetch(`${sbUrl}/rest/v1/rpc/gundem_calisma_durumu`, { method: "POST", headers: { apikey: anon, Authorization: `Bearer ${anon}`, "Content-Type": "application/json" }, body: "{}", signal: k.signal });
    clearTimeout(z);
    if (r.ok) {
      const d = await r.json();
      durumOnbellek = { t: Date.now(), v: {
        acik: d?.acik !== false,
        ttl_dk: sayi(d?.ttl_dk, 5, 240, VARSAYILAN_AYAR.ttl_dk),
        batch_max: sayi(d?.batch_max, 1, BATCH_MUTLAK_UST, VARSAYILAN_AYAR.batch_max),
        hiz_dk: sayi(d?.hiz_dk, 1, 120, VARSAYILAN_AYAR.hiz_dk),
        google_yedek: d?.google_yedek !== false,
      } };
    } else durumOnbellek = { t: Date.now() - 55000, v: durumOnbellek.v };          // 5 sn sonra yeniden dene, eskiyi koru
  } catch { durumOnbellek = { t: Date.now() - 55000, v: durumOnbellek.v }; }       // okunamazsa AÇIK + son bilinen ayar (fail-open)
  return durumOnbellek.v;
}

/* ---------------------------------------------------------------- oturum + yetki (jeton başına 60 sn bellek) */
const yetkiOnbellek = new Map();
async function yetkiliMi(istek, env, butce) {
  const m = /^Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)$/.exec(istek.headers.get("Authorization") || "");
  if (!m) return { ok: false, durum: 401, hata: "Oturum gerekli." };
  const jeton = m[1], simdi = Date.now();
  const var_ = yetkiOnbellek.get(jeton);
  if (var_ && simdi - var_.t < 60000) return var_.ok ? { ok: true, kim: var_.kim } : { ok: false, durum: 403, hata: "Gündem 360 bu hesap için açık değil." };
  const sbUrl = env.SUPABASE_URL || VARSAYILAN_SB_URL, anon = env.SUPABASE_ANON_KEY || VARSAYILAN_SB_ANON;
  try {
    const k = new AbortController(), z = setTimeout(() => k.abort(), 3500);
    butce.harca();
    const r = await fetch(`${sbUrl}/rest/v1/rpc/gundem_yetkisi_var_mi`, { method: "POST", headers: { apikey: anon, Authorization: `Bearer ${jeton}`, "Content-Type": "application/json" }, body: "{}", signal: k.signal });
    clearTimeout(z);
    if (r.status === 401 || r.status === 403) return { ok: false, durum: 401, hata: "Oturum geçersiz veya süresi dolmuş." };
    if (!r.ok) return { ok: false, durum: 502, hata: "Yetki doğrulanamadı." };
    const ok = (await r.json()) === true;
    if (yetkiOnbellek.size > 500) yetkiOnbellek.clear();
    const kim = jeton.slice(-24);
    yetkiOnbellek.set(jeton, { t: simdi, ok, kim });
    return ok ? { ok: true, kim } : { ok: false, durum: 403, hata: "Gündem 360 bu hesap için açık değil." };
  } catch { return { ok: false, durum: 502, hata: "Yetki doğrulaması yanıt vermedi." }; }
}

/* ---------------------------------------------------------------- IP başına hız sınırı (en iyi çaba; bellek içi) */
const hizKayit = new Map();
function hizAsildi(istek, limitDk) {
  const ip = istek.headers.get("CF-Connecting-IP") || "?", simdi = Date.now();
  if (hizKayit.size > 3000) { for (const [k, v] of hizKayit) if (simdi - v.t > 60000) hizKayit.delete(k); if (hizKayit.size > 3000) hizKayit.clear(); }
  const k = hizKayit.get(ip);
  if (!k || simdi - k.t > 60000) { hizKayit.set(ip, { t: simdi, n: 1 }); return false; }
  k.n += 1;
  return k.n > limitDk;
}

/* ---------------------------------------------------------------- alt-istek bütçesi */
function butceOlustur() {
  let n = 0;
  return { harca() { n += 1; return n; }, kalan: () => ALT_ISTEK_BUTCESI - n, var: (adet = 1) => n + adet <= ALT_ISTEK_BUTCESI, kullanilan: () => n };
}

/* ---------------------------------------------------------------- tek kaynak çekimi */
async function disaridanGetir(url, butce) {
  butce.harca();
  const k = new AbortController(), z = setTimeout(() => k.abort(), KAYNAK_ZAMAN_ASIMI_MS);
  try {
    const r = await fetch(url, { signal: k.signal, redirect: "follow", headers: { Accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5", "User-Agent": "Mozilla/5.0 (compatible; Gundem360/1.0; +https://abdullah-eymen-asru.github.io)" }, cf: { cacheTtl: 0 } });
    if (!r.ok) return { ok: false, neden: `http_${r.status}` };
    const uzunluk = Number(r.headers.get("Content-Length") || 0);
    if (uzunluk > KAYNAK_BAYT_UST) return { ok: false, neden: "buyuk" };
    const bayt = new Uint8Array(await r.arrayBuffer());
    if (bayt.length > KAYNAK_BAYT_UST) return { ok: false, neden: "buyuk" };
    if (!akisMi(bayt)) return { ok: false, neden: "akis_degil" };
    return { ok: true, bayt, charset: charsetBul(r.headers.get("Content-Type"), bayt) };
  } catch (h) { return { ok: false, neden: h?.name === "AbortError" ? "zaman_asimi" : "ag" }; }
  finally { clearTimeout(z); }
}

/** Edge Cache'ten oku. Dönüş: { bayt, charset, yas } | null */
async function onbellektenOku(url, butce) {
  if (!butce.var(1)) return null;
  butce.harca();
  try {
    const r = await caches.default.match(onbellekAnahtari(url));
    if (!r) return null;
    return { bayt: new Uint8Array(await r.arrayBuffer()), charset: r.headers.get("X-G360-Charset") || "utf-8", yas: (Date.now() - Number(r.headers.get("X-G360-Zaman") || 0)) / 1000, kaynak: r.headers.get("X-G360-Kaynak") || "orijinal" };
  } catch { return null; }
}
function onbellegeYaz(ctx, url, bayt, charset, kaynak, butce) {
  if (!butce.var(1)) return;
  butce.harca();
  ctx.waitUntil(caches.default.put(onbellekAnahtari(url), new Response(bayt, { headers: {
    "Cache-Control": `public, max-age=${STALE_SANIYE}`, "X-G360-Zaman": String(Date.now()), "X-G360-Charset": charset, "X-G360-Kaynak": kaynak,
  } })).catch(() => {}));
}

/** Bir kaynağı çöz: taze önbellek → orijinal RSS → (açıksa) Google News yedeği → bayat önbellek. */
async function kaynakCoz(k, pencere, ayar, ctx, butce) {
  const rss = k.rss ? guvenliHedefMi(k.rss) : null;
  const google = ayar.google_yedek ? googleAdresi(k.site, k.dil, pencere) : null;
  if (!rss && !google) return { id: k.id, ok: false, neden: k.rss ? "adres_gecersiz" : ayar.google_yedek ? "site_yok" : "yedek_kapali" };
  const ttl = ayar.ttl_dk * 60;
  const adaylar = [];
  if (rss) adaylar.push({ url: rss, kaynak: "orijinal" });
  if (google) adaylar.push({ url: google, kaynak: "google_yedek" });

  let bayat = null;
  for (const a of adaylar) {
    const o = await onbellektenOku(a.url, butce);
    if (o && o.yas <= ttl) return { id: k.id, ok: true, kaynak: a.kaynak, edge: "hit", bayt: o.bayt, charset: o.charset };
    if (o && !bayat) bayat = { ...o, kaynak: a.kaynak };
    // Orijinal RSS bayat/yoksa ve Google adayı taze önbellekte DEĞİLSE sırayla ağdan dene (aşağıda)
  }
  let sonNeden = "bilinmiyor";
  for (const a of adaylar) {
    if (!butce.var(2)) return { id: k.id, ok: false, neden: "butce" };
    const s = await disaridanGetir(a.url, butce);
    if (s.ok) { onbellegeYaz(ctx, a.url, s.bayt, s.charset, a.kaynak, butce); return { id: k.id, ok: true, kaynak: a.kaynak, edge: "miss", bayt: s.bayt, charset: s.charset }; }
    sonNeden = s.neden;
  }
  if (bayat) return { id: k.id, ok: true, kaynak: bayat.kaynak, edge: "stale", bayt: bayat.bayt, charset: bayat.charset };
  return { id: k.id, ok: false, neden: sonNeden };
}

/* ---------------------------------------------------------------- çerçeveleme */
const kodlayici = new TextEncoder();
function cerceveleriBirlestir(sonuclar) {
  const parcalar = [];
  let toplam = 0;
  for (const s of sonuclar) {
    const govde = s.ok ? s.bayt : new Uint8Array(0);
    const baslik = kodlayici.encode(`${JSON.stringify(s.ok ? { id: s.id, ok: true, kaynak: s.kaynak, edge: s.edge, len: govde.length, charset: s.charset } : { id: s.id, ok: false, neden: s.neden, len: 0 })}\n`);
    parcalar.push(baslik, govde, kodlayici.encode("\n"));
    toplam += baslik.length + govde.length + 1;
  }
  const cikis = new Uint8Array(toplam);
  let i = 0;
  for (const p of parcalar) { cikis.set(p, i); i += p.length; }
  return cikis;
}

/* ---------------------------------------------------------------- uçlar */
async function batchIsle(istek, env, ctx, cors, ayar, butce) {
  let gov;
  try { gov = await istek.json(); } catch { return json({ error: "Geçersiz JSON." }, 400, cors); }
  const pencere = PENCERELER.has(gov?.pencere) ? gov.pencere : "7d";
  const liste = Array.isArray(gov?.kaynaklar) ? gov.kaynaklar : null;
  if (!liste || !liste.length) return json({ error: "kaynaklar boş." }, 400, cors);
  const sinir = Math.min(ayar.batch_max, BATCH_MUTLAK_UST);
  const temiz = [], gorulen = new Set();
  for (const k of liste.slice(0, 60)) {
    const id = typeof k?.id === "string" && /^[\w.:-]{1,64}$/.test(k.id) ? k.id : null;
    if (!id || gorulen.has(id)) continue;
    gorulen.add(id);
    temiz.push({ id, rss: typeof k.rss === "string" ? k.rss : null, site: typeof k.site === "string" ? k.site : "", dil: typeof k.dil === "string" ? k.dil : "en" });
  }
  const islenecek = temiz.slice(0, sinir), atlanan = temiz.slice(sinir).map((k) => ({ id: k.id, ok: false, neden: "batch_siniri" }));
  // Kaynaklar paralel çözülür; alt-istek bütçesi ortak sayaçtan harcanır (tek iş parçacığı: yarış yok).
  const sonuclar = await Promise.all(islenecek.map((k) => kaynakCoz(k, pencere, ayar, ctx, butce)));
  const hepsi = [...sonuclar, ...atlanan];
  const govde = cerceveleriBirlestir(hepsi);
  return new Response(govde, { status: 200, headers: {
    "Content-Type": "application/x-gundem360", "Cache-Control": "no-store", ...GUVENLIK, ...cors,
    "X-G360-Toplam": String(hepsi.length), "X-G360-Atlanan": String(atlanan.length + sonuclar.filter((s) => s.neden === "butce").length), "X-G360-Butce": String(butce.kullanilan()),
  } });
}

const KESIF_YOLLARI = ["/feed", "/rss", "/atom.xml", "/feed.xml", "/rss.xml", "/index.xml"];
async function kesifIsle(istek, ctx, cors, butce) {
  let gov;
  try { gov = await istek.json(); } catch { return json({ error: "Geçersiz JSON." }, 400, cors); }
  let ham = String(gov?.url || "").trim();
  if (ham && !/^https?:\/\//i.test(ham)) ham = `https://${ham}`;
  const hedef = guvenliHedefMi(ham.replace(/^http:\/\//i, "https://"));
  if (!hedef) return json({ error: "Geçerli bir https adresi gir (IP, yerel ve özel adresler kabul edilmez)." }, 400, cors);
  const u = new URL(hedef);
  // 1) adres zaten bir akış mı?
  const ilk = await disaridanGetir(hedef, butce);
  if (ilk.ok) return json({ tur: "feed", feed: hedef }, 200, cors);
  // 2) HTML ise <link rel="alternate"> ara (yalnızca ilk 120 KB; regex — ayrıştırıcı yok)
  const adaylar = [];
  try {
    butce.harca();
    const k = new AbortController(), z = setTimeout(() => k.abort(), KAYNAK_ZAMAN_ASIMI_MS);
    const r = await fetch(hedef, { signal: k.signal, redirect: "follow", headers: { Accept: "text/html,*/*;q=0.5", "User-Agent": "Mozilla/5.0 (compatible; Gundem360/1.0)" } });
    clearTimeout(z);
    if (r.ok) {
      const metin = new TextDecoder("utf-8").decode((await r.arrayBuffer()).slice(0, 120 * 1024));
      for (const m of metin.matchAll(/<link\b[^>]*>/gi)) {
        const etiket = m[0];
        if (!/rel=["']?alternate/i.test(etiket) || !/type=["']?application\/(rss|atom)\+xml/i.test(etiket)) continue;
        const h = /href=["']([^"']+)["']/i.exec(etiket);
        if (!h) continue;
        try { const g = guvenliHedefMi(new URL(h[1].replace(/&amp;/g, "&"), r.url || hedef).toString()); if (g && !adaylar.includes(g)) adaylar.push(g); } catch { /* bozuk href */ }
        if (adaylar.length >= 4) break;
      }
    }
  } catch { /* HTML okunamadı; yaygın yolları dene */ }
  // 3) yaygın yollar (en çok 4 alt-istek)
  if (!adaylar.length) for (const y of KESIF_YOLLARI.slice(0, 4)) adaylar.push(`${u.origin}${y}`);
  for (const a of adaylar.slice(0, 4)) {
    if (!butce.var(2)) break;
    const s = await disaridanGetir(a, butce);
    if (s.ok) return json({ tur: "feed", feed: a }, 200, cors);
  }
  // 4) bulunamadı → Google News yedeği (site:alan) önerilir
  return json({ tur: "site", google: { site: u.hostname.replace(/^www\./, "") } }, 200, cors);
}

const ASIL = {
  async fetch(istek, env, ctx) {
    const origin = istek.headers.get("Origin") || "";
    const cors = corsBasliklari(origin);
    if (istek.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, ...GUVENLIK } });
    const yol = new URL(istek.url).pathname.replace(/\/+$/, "") || "/";
    const butce = butceOlustur();

    if (yol === "/saglik" && istek.method === "GET") {
      const ayar = await calismaDurumu(env, butce);
      return json({
        ok: true, worker: WK_AD, acik: ayar.acik, ayar: { ttl_dk: ayar.ttl_dk, batch_max: ayar.batch_max, hiz_dk: ayar.hiz_dk, google_yedek: ayar.google_yedek },
        sinirlar: { alt_istek_butcesi: ALT_ISTEK_BUTCESI, kaynak_bayt: KAYNAK_BAYT_UST, kaynak_zaman_asimi_ms: KAYNAK_ZAMAN_ASIMI_MS, batch_mutlak_ust: BATCH_MUTLAK_UST },
        supabase_url_var: !!env.SUPABASE_URL, supabase_anon_var: !!env.SUPABASE_ANON_KEY,
        varsayilanlar_kullaniliyor: !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY,
        bellek: { yetki_kaydi: yetkiOnbellek.size, hiz_kaydi: hizKayit.size },
        mantik: "Orijinal RSS → (gerekirse) Google News yedeği → Edge Cache (TTL) → bayat son iyi kopya. İçerik KALICI saklanmaz.",
      }, 200, cors, { "Cache-Control": "public, max-age=30" });
    }

    if (istek.method !== "POST" || (yol !== "/batch" && yol !== "/kesif")) return json({ error: "Bulunamadı." }, 404, cors);

    const ayar = await calismaDurumu(env, butce);
    if (!ayar.acik) return json({ error: "Bu servis geçici olarak kapatıldı.", kapali: true }, 503, cors, { "Retry-After": "300" });
    if (hizAsildi(istek, ayar.hiz_dk)) return json({ error: "Çok fazla istek: kısa süre bekleyip tekrar dene.", hiz: true }, 429, cors, { "Retry-After": "60" });
    const y = await yetkiliMi(istek, env, butce);
    if (!y.ok) return json({ error: y.hata }, y.durum, cors);

    if (yol === "/batch") return batchIsle(istek, env, ctx, cors, ayar, butce);
    return kesifIsle(istek, ctx, cors, butce);
  },
};

export default {
  async fetch(istek, env, ctx) {
    try { return await ASIL.fetch(istek, env, ctx); }
    catch (h) {
      console.error("gundem-360-worker:", h?.message || h);
      return json({ error: "Beklenmeyen sunucu hatası." }, 500, corsBasliklari(istek.headers.get("Origin") || ""));
    }
  },
};
