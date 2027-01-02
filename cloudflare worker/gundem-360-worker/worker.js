/**
 * gundem-360-worker — Cloudflare Worker (Gündem 360 & Küresel Strateji İstihbarat Paneli)
 * ---------------------------------------------------------------------------------------------------------------------
 * NE YAPAR: Seçili TÜM RSS/Atom kaynakları için TEK bir toplu (batch) geçittir. Tarayıcı tüm kaynakları tek POST /batch isteğiyle ister;
 * Worker kaynakları (en çok 5 paralel) çeker, Cloudflare edge önbelleği (TTL ayarlı) arkasında tutar ve ham baytları geri geçirir.
 * Tarayıcıda hiçbir şey SAKLANMAZ (IndexedDB/localStorage yok); tercihler, okundu/yer imleri ve son çekim kopyası Supabase'dedir (istemci yazar).
 *
 * DEPOLAMA: Worker'ın kendisi hiçbir şey saklamaz (KV/D1/R2 yok); yalnızca Cloudflare'in geçici edge önbelleğini kullanır. Son çekimin
 * küçük künye kopyasını (cihazlar arası paylaşım için) İSTEMCİ kullanıcının Supabase satırına yazar. Worker XML'i AYRIŞTIRMAZ — baytları olduğu gibi iletir; ayrıştırma tarayıcıdadır
 * (Worker CPU süresi ücretsiz planda ~10 ms/istek: XML işlemek bu bütçeyi yer, bayt iletmek yemez).
 *
 * UÇLAR
 *   GET  /saglik            Herkese açık, gizli bilgi yok: açık/kapalı, ayarlar, hangi Secret tanımlı (yalnızca true/false), bellek sayaçları.
 *   POST /batch             { kaynaklar:[{id,rss,site,dil}], pencere:"1d|3d|7d|30d" } → ikili çerçeveli yanıt (aşağıya bak). OTURUM + YETKİ ister.
 *   POST /kesif             { url } → { tur:"feed"|"site", feed?:url, adaylar?:[url], google?:{site} }  Özel site/RSS ekleme. OTURUM + YETKİ ister.
 *
 * ÇERÇEVELİ YANIT (batch): JSON kaçışı yapmamak için (CPU), yanıt şu çerçevelerin ardışık birleşimidir:
 *     <başlık JSON'u tek satır>\n<tam len bayt gövde>\n
 *   Başlık: { id, ok, kaynak:"orijinal"|"google_yedek", edge:"hit"|"miss", durum, len, charset, neden? }
 *   Yanıt başlığında X-G360-Toplam / X-G360-Atlanan gibi sayaçlar bulunur. Gövde ham XML baytlarıdır (charset başlıkta).
 *
 * KOTA KORUMASI
 *   • Ücretsiz planda bir Worker çağrısı en çok 50 alt-istek yapabilir (burada 44 kullanılır). Bu yüzden 82 kaynak tek çağrıya SIĞMAZ.
 *     Çözüm: ÇOK AŞAMALI + KALDIĞI YERDEN DEVAM. İstemci yalnızca bayat/eksik kaynakları ister (taze olanlar Supabase'deki kopyadan gelir);
 *     Worker önce tüm ORİJİNAL RSS'leri dener, kalan bütçeyle çözülemeyenler için sırayla Google News → Bing News → okuma vekili dener.
 *     Yetmeyenler "butce"/"sure"/"yedek_bekliyor" (+ hangi adayların denendiği) olarak döner; istemci aynı işi TEKRARLAMADAN kaldığı yerden
 *     devam eder (en çok 4 geçiş, ilerleme yoksa durur).
 *   • Kapı: worker_anahtarlari('gundem-360-worker') KAPALIYSA her istek 503 (Sistem Yedeği › Worker anahtarları; 60 sn bellek; okunamazsa AÇIK).
 *   • Ayarlar (Sistem Yedeği › Gündem 360 Worker ayarları): ttl_dk (0 = önbellek yok), hiz_dk (IP başına dakikada istek; 0 = sınırsız),
 *     google_yedek (Google/Bing/vekil yedek zincirini açar-kapar). public.gundem_calisma_durumu() anon RPC'sinden okunur; 60 sn bellek.
 *   • Edge Cache: kaynağa yapılan fetch'e cf.cacheTtlByStatus verilir (kaynak başına ek cache.match/put alt-isteği YOK).
 *   • Eşzamanlılık: en çok 5 kaynak paralel (Workers: 6 eşzamanlı giden bağlantı). Orijinal için 5 sn, yedekler için 6,5 sn zaman aşımı;
 *     1. faz 16 sn'den sonra yeni kaynak başlatmaz, toplam 38 sn.
 *   • BİR ÇEKİM = 1 KOTA (0181): istemci her çekim için rastgele bir "oturum" kimliği üretip tüm /batch çağrılarında gönderir; oturumun
 *     ilk çağrısı günlük kotadan 1 düşer, devam çağrıları (en çok 20, 5 dk içinde) düşmez. Kaynaklar paralel parçalara bölünerek çekilir.
 *     Ücretli planda ALT_ISTEK_LIMITI (düz değişken, örn. 900) tanımlanırsa tüm kaynaklar gerçekten TEK Worker çağrısına sığar.
 *   • Günlük sınır (0179): kullanıcı başına UTC günü başına istek sayısı; 00:00 UTC'de sıfırlanır (TR değil). Sayaç Supabase'de.
 *   • Yetki: her /batch ve /kesif, çağıranın Supabase JWT'siyle gundem_yetkisi_var_mi() RPC'sini çağırır. Açık proxy DEĞİLDİR.
 *   • SSRF savunması: yalnızca https + 443; IP literali, localhost, .local/.internal/.workers.dev ve kimlik bilgili adresler reddedilir.
 *
 * SECRET'LAR (hepsi isteğe bağlı — tanımlı değilse kodun içindeki herkese açık varsayılanlar kullanılır):
 *   SUPABASE_URL, SUPABASE_ANON_KEY   (Supabase › Project Settings › API Keys › Publishable key; HERKESE AÇIK bir değerdir)
 * KURULUM: rehber/11-gundem-360.md ve rehber/04-cloudflare-secretlar.md § 4.14.
 */

/* Supabase anahtarı: eski (eyJ…, JWT) anahtar Authorization başlığında da gönderilir; yeni (sb_publishable_/sb_secret_) anahtar YALNIZ apikey ile gider. */
const sbYetki = (k) => (String(k || "").startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {});
const WK_AD = "gundem-360-worker";
const VARSAYILAN_SB_URL = "https://eahvcirspmvntffzphye.supabase.co";
const VARSAYILAN_SB_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhaHZjaXJzcG12bnRmZnpwaHllIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxOTgxODMsImV4cCI6MjEwMTc3NDE4M30._f-GKSsffxFo66w3g0NJfmOWEhlsjU4Y6mlcTlcPJ2E";

const IZINLI_ORIGIN = /^(https:\/\/(abdullah-eymen-asru\.(github\.io|pages\.dev))|http:\/\/localhost(:\d+)?)$/;

/* ---- sabit sınırlar (ayarlardan GELMEZ: kötü ayar Worker'ı bozamasın) ---- */
const ALT_ISTEK_BUTCESI = 44;          // ücretsiz plan: istek başına 50 alt-istek; 6 pay bırakılır (yetki + ayar + kesif payı)
const BATCH_MUTLAK_UST = 300;          // tek istekte kabul edilen kaynak sayısı (gerçek sınır alt-istek bütçesidir)
const PARALEL = 5;                     // aynı anda en çok bu kadar kaynak (Workers: 6 eşzamanlı giden bağlantı)
const ORIJINAL_FAZ_MS = 16000;         // 1. faz (tüm orijinal RSS'ler) bu süreden sonra yeni kaynak başlatmaz
const TOPLAM_SURE_MS = 38000;          // yedek fazı dahil toplam süre
const ORIJINAL_ZAMAN_ASIMI_MS = 5000;  // yanıt vermeyen siteler havuzu tıkamasın
const YEDEK_ZAMAN_ASIMI_MS = 6500;
const KAYNAK_BAYT_UST = 1.5 * 1024 * 1024;
const PENCERELER = new Set(["1d", "3d", "7d", "30d"]);
const GOOGLE_DIL = {
  tr: ["tr", "TR", "TR:tr"], en: ["en-US", "US", "US:en"], de: ["de", "DE", "DE:de"], fr: ["fr", "FR", "FR:fr"],
  es: ["es-419", "US", "US:es-419"], ja: ["ja", "JP", "JP:ja"], ru: ["ru", "RU", "RU:ru"],
};
const VARSAYILAN_AYAR = Object.freeze({ acik: true, ttl_dk: 45, hiz_dk: 20, google_yedek: true });

/* ---------------------------------------------------------------- yardımcılar */
function corsBasliklari(origin) {
  return IZINLI_ORIGIN.test(origin || "")
    ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Expose-Headers": "X-G360-Toplam, X-G360-Atlanan, X-G360-Butce, X-G360-Butce-Ust", "Access-Control-Max-Age": "86400", Vary: "Origin" }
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
const siteAlani = (site) => {
  const alan = String(site || "").replace(/^https?:\/\//, "").replace(/[^a-z0-9.\-/_]/gi, "").slice(0, 120);
  return alan && alan.includes(".") ? alan : null;
};
/** 3. yol: Bing News RSS (site: araması). Google engellerse/kısıtlarsa bağımsız ikinci arama kaynağı. */
const bingAdresi = (site, dil) => {
  const alan = siteAlani(site);
  if (!alan) return null;
  const mkt = { tr: "tr-TR", de: "de-DE", fr: "fr-FR", es: "es-ES", ar: "ar-SA", ru: "ru-RU" }[dil] || "en-US";
  return `https://www.bing.com/news/search?q=${encodeURIComponent(`site:${alan}`)}&format=rss&setmkt=${mkt}&qft=${encodeURIComponent('sortbydate="1"')}`;
};
/** 4. yol: orijinal RSS'i açık bir okuma vekili üzerinden dene (siteler Cloudflare IP'lerini engelliyorsa farklı çıkış IP'si). */
const vekilAdresi = (rss) => (rss ? `https://api.allorigins.win/raw?url=${encodeURIComponent(rss)}` : null);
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
    const r = await fetch(`${sbUrl}/rest/v1/rpc/gundem_calisma_durumu`, { method: "POST", headers: { apikey: anon, ...sbYetki(anon), "Content-Type": "application/json" }, body: "{}", signal: k.signal });
    clearTimeout(z);
    if (r.ok) {
      const d = await r.json();
      durumOnbellek = { t: Date.now(), v: {
        acik: d?.acik !== false,
        ttl_dk: sayi(d?.ttl_dk, 0, 43200, VARSAYILAN_AYAR.ttl_dk),     // 0 = önbellek yok
        hiz_dk: sayi(d?.hiz_dk, 0, 100000, VARSAYILAN_AYAR.hiz_dk),   // 0 = sınırsız
        google_yedek: d?.google_yedek !== false,
      } };
    } else durumOnbellek = { t: Date.now() - 55000, v: durumOnbellek.v };          // 5 sn sonra yeniden dene, eskiyi koru
  } catch { durumOnbellek = { t: Date.now() - 55000, v: durumOnbellek.v }; }       // okunamazsa AÇIK + son bilinen ayar (fail-open)
  return durumOnbellek.v;
}

/* ---------------------------------------------------------------- oturum + yetki + GÜNLÜK SINIR (UTC günü)
 * Her /batch ve /kesif isteği kullanıcının JWT'siyle gundem_istek_kullan() RPC'sini çağırır (0179): yetki kararı + günlük sayaç tek çağrıda,
 * atomik. "Gün" UTC gününe göredir (Worker saatiyle aynı; TR saatiyle değil) → 00:00 UTC'de sıfırlanır. Sayaç sunucuda (Supabase) tutulduğu için
 * Worker örnekleri/bölgeleri arasında tutarlıdır. 0179 henüz uygulanmamışsa (RPC yok) eski gundem_yetkisi_var_mi() yoluna düşer (sınırsız).
 * Yalnızca "izin yok" kararı 60 sn bellekte tutulur; sayaç her istekte sunucudan geçer. */
const yetkiOnbellek = new Map();
async function rpcCagir(sbUrl, anon, jeton, ad, butce, govde = "{}") {
  const k = new AbortController(), z = setTimeout(() => k.abort(), 3500);
  butce.harca();
  try { return await fetch(`${sbUrl}/rest/v1/rpc/${ad}`, { method: "POST", headers: { apikey: anon, Authorization: `Bearer ${jeton}`, "Content-Type": "application/json" }, body: govde, signal: k.signal }); }
  finally { clearTimeout(z); }
}
async function yetkiliMi(istek, env, butce, oturum = null) {
  const m = /^Bearer\s+([\w-]+\.[\w-]+\.[\w-]+)$/.exec(istek.headers.get("Authorization") || "");
  if (!m) return { ok: false, durum: 401, hata: "Oturum gerekli." };
  const jeton = m[1], simdi = Date.now();
  const var_ = yetkiOnbellek.get(jeton);
  if (var_ && !var_.ok && simdi - var_.t < 60000) return { ok: false, durum: 403, hata: "Gündem 360 bu hesap için açık değil." };
  const sbUrl = env.SUPABASE_URL || VARSAYILAN_SB_URL, anon = env.SUPABASE_ANON_KEY || VARSAYILAN_SB_ANON;
  try {
    // 0181: aynı "çekim oturumu"nun devam çağrıları günlük kotadan düşmez (bir çekim = 1 kota). Eski sürümde (0179) fazladan alan yok sayılır.
    const oturumKimligi = typeof oturum === "string" && /^[A-Za-z0-9_-]{8,48}$/.test(oturum) ? oturum : null;
    let r = await rpcCagir(sbUrl, anon, jeton, "gundem_istek_kullan", butce, JSON.stringify(oturumKimligi ? { p_oturum: oturumKimligi } : {})), eski = false;
    if (r.status === 404 && oturumKimligi) r = await rpcCagir(sbUrl, anon, jeton, "gundem_istek_kullan", butce);        // 0181 yok, 0179 var
    if (r.status === 404) { eski = true; r = await rpcCagir(sbUrl, anon, jeton, "gundem_yetkisi_var_mi", butce); }   // 0179 yok: eski yol
    if (r.status === 401 || r.status === 403) return { ok: false, durum: 401, hata: "Oturum geçersiz veya süresi dolmuş." };
    if (!r.ok) return { ok: false, durum: 502, hata: "Yetki doğrulanamadı." };
    const sonuc = await r.json();
    const izin = eski ? sonuc === true : sonuc?.izin === true;
    if (yetkiOnbellek.size > 500) yetkiOnbellek.clear();
    const kim = jeton.slice(-24);
    yetkiOnbellek.set(jeton, { t: simdi, ok: izin, kim });
    if (!izin) return { ok: false, durum: 403, hata: "Gündem 360 bu hesap için açık değil." };
    if (!eski && sonuc.asildi) return { ok: false, durum: 429, gunluk: true, hata: `Günlük Worker istek sınırına ulaştın (${sonuc.kullanilan}/${sonuc.sinir}). Sayaç her gün 00:00 UTC'de (Türkiye 03:00) sıfırlanır.` };
    return { ok: true, kim };
  } catch { return { ok: false, durum: 502, hata: "Yetki doğrulaması yanıt vermedi." }; }
}

/* ---------------------------------------------------------------- IP başına hız sınırı (en iyi çaba; bellek içi) */
const hizKayit = new Map();
const oturumGorulen = new Map();   // çekim oturumu → ilk görülme (hız sınırı oturum başına bir kez sayılır)
function hizAsildi(istek, limitDk) {
  if (limitDk <= 0) return false;   // 0 = sınırsız
  const ip = istek.headers.get("CF-Connecting-IP") || "?", simdi = Date.now();
  if (hizKayit.size > 3000) { for (const [k, v] of hizKayit) if (simdi - v.t > 60000) hizKayit.delete(k); if (hizKayit.size > 3000) hizKayit.clear(); }
  const k = hizKayit.get(ip);
  if (!k || simdi - k.t > 60000) { hizKayit.set(ip, { t: simdi, n: 1 }); return false; }
  k.n += 1;
  return k.n > limitDk;
}

/* ---------------------------------------------------------------- alt-istek bütçesi */
function butceOlustur(ust = ALT_ISTEK_BUTCESI) {
  let n = 0;
  return { harca() { n += 1; return n; }, kalan: () => ust - n, var: (adet = 1) => n + adet <= ust, kullanilan: () => n, ust };
}
/** Ücretli planda istek başına alt-istek sınırı çok daha yüksektir: ALT_ISTEK_LIMITI (düz değişken) tanımlanırsa o kullanılır (20–990). */
function butceUstu(env) {
  const n = Math.trunc(Number(env?.ALT_ISTEK_LIMITI));
  return Number.isFinite(n) && n >= 20 ? Math.min(n, 990) : ALT_ISTEK_BUTCESI;
}

/* ---------------------------------------------------------------- tek kaynak çekimi */
const TARAYICI_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 Gundem360";
/** ttlSn > 0 ise Cloudflare edge önbelleği (cf) kullanılır: TTL boyunca kaynağa gidilmez; 0 ise önbellek yok. */
async function disaridanGetir(url, butce, ttlSn = 0, zamanAsimi = YEDEK_ZAMAN_ASIMI_MS) {
  butce.harca();
  const k = new AbortController(), z = setTimeout(() => k.abort(), zamanAsimi);
  try {
    const secenek = { signal: k.signal, redirect: "follow", headers: { Accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5", "Accept-Language": "en-US,en;q=0.8,tr;q=0.6", "User-Agent": TARAYICI_UA } };
    if (ttlSn > 0) secenek.cf = { cacheEverything: true, cacheTtlByStatus: { "200-299": ttlSn, "300-599": -1 } };
    const r = await fetch(url, secenek);
    if (!r.ok) return { ok: false, neden: `http_${r.status}` };
    const uzunluk = Number(r.headers.get("Content-Length") || 0);
    if (uzunluk > KAYNAK_BAYT_UST) return { ok: false, neden: "buyuk" };
    const bayt = new Uint8Array(await r.arrayBuffer());
    if (bayt.length > KAYNAK_BAYT_UST) return { ok: false, neden: "buyuk" };
    if (!akisMi(bayt)) return { ok: false, neden: "akis_degil" };
    const durum = String(r.headers.get("cf-cache-status") || "").toLowerCase();
    return { ok: true, bayt, charset: charsetBul(r.headers.get("Content-Type"), bayt), edge: durum === "hit" ? "hit" : "miss" };
  } catch (h) { return { ok: false, neden: h?.name === "AbortError" ? "zaman_asimi" : "ag" }; }
  finally { clearTimeout(z); }
}

/** Aday sırası (hepsi 1 alt-istek): orijinal → Google News → Bing News → vekil. Yedekler "google_yedek" ayarıyla birlikte açılır/kapanır. */
const ADAY_SIRASI = ["orijinal", "google_yedek", "bing_yedek", "vekil"];
function adayAdresi(ad, k, pencere, ayar) {
  const rss = k.rss ? guvenliHedefMi(k.rss) : null;
  if (ad === "orijinal") return rss;
  if (!ayar.google_yedek) return null;
  if (ad === "google_yedek") return googleAdresi(k.site, k.dil, pencere);
  if (ad === "bing_yedek") return bingAdresi(k.site, k.dil);
  if (ad === "vekil") return vekilAdresi(rss);
  return null;
}
/**
 * Bir kaynak için TEK aday denenir (bütçe/süre yönetimi çağırandadır). Dönüş: { ok:true, ... } | { ok:false, neden }.
 * "uygun_degil" = bu aday bu kaynak için yok (adres yok/yedek kapalı) — alt-istek HARCANMAZ.
 */
async function adayDene(ad, k, pencere, ayar, butce, zamanAsimi) {
  const url = adayAdresi(ad, k, pencere, ayar);
  if (!url) return { ok: false, neden: "uygun_degil" };
  const s = await disaridanGetir(url, butce, ayar.ttl_dk * 60, zamanAsimi);
  return s.ok ? { ok: true, kaynak: ad, edge: s.edge, bayt: s.bayt, charset: s.charset } : { ok: false, neden: s.neden };
}

/**
 * ÇOK AŞAMALI ÇÖZÜM (bütçeyi asıl tüketen yedek zincirinin tüm kaynaklara yetmemesi sorununu bitirir):
 *   Faz 1: tüm kaynakların ORİJİNAL RSS'i (kaynak başına en çok 1 alt-istek). Daha önce istemcinin denediği adaylar (k.denendi) atlanır.
 *   Faz 2…: hâlâ çözülemeyenler için sırayla Google → Bing → vekil; her tur kalan bütçeyle yapılır.
 * Bütçe/süre yetmediği için HİÇ denenmeyen kaynaklar "butce"/"sure" (istemci yalnızca bunları ister), bir kısmı denenip kalanı denenemeyenler
 * "yedek_bekliyor" + denendi listesi döner (istemci bir sonraki istekte kaldığı yerden devam eder → aynı iş TEKRAR yapılmaz).
 */
async function kaynaklariCoz(liste, pencere, ayar, butce) {
  const basla = Date.now();
  const durum = new Map(liste.map((k) => [k.id, { k, denendi: [...k.denendi], son: null, sonuc: null }]));
  const faz = async (ad, hedefler, bitis, zamanAsimi) => {
    await havuz(hedefler, PARALEL, async (d) => {
      if (d.sonuc) return;
      if (Date.now() > bitis) { d.son = d.son || "sure"; return; }
      if (!adayAdresi(ad, d.k, pencere, ayar)) { d.denendi.push(ad); return; }       // uygun değil: alt-istek yok
      if (!butce.var(1)) { d.son = "butce"; return; }
      const s = await adayDene(ad, d.k, pencere, ayar, butce, zamanAsimi);
      d.denendi.push(ad);
      if (s.ok) d.sonuc = { id: d.k.id, ...s }; else d.son = s.neden;
    });
  };
  const tum = [...durum.values()];
  // Faz 1
  const f1 = tum.filter((d) => !d.denendi.includes("orijinal"));
  for (const d of f1) d.son = null;
  await faz("orijinal", f1, basla + ORIJINAL_FAZ_MS, ORIJINAL_ZAMAN_ASIMI_MS);
  // Faz 2…: yedek adayları, her seferinde çözülmemişler üzerinde
  for (const ad of ADAY_SIRASI.slice(1)) {
    const bekleyen = tum.filter((d) => !d.sonuc && !d.denendi.includes(ad) && d.denendi.includes("orijinal"));
    if (!bekleyen.length) continue;
    await faz(ad, bekleyen, basla + TOPLAM_SURE_MS, YEDEK_ZAMAN_ASIMI_MS);
  }
  return tum.map((d) => {
    if (d.sonuc) return d.sonuc;
    const orijinalDenendi = d.denendi.includes("orijinal");
    const kalan = ADAY_SIRASI.filter((a) => !d.denendi.includes(a) && adayAdresi(a, d.k, pencere, ayar));
    if (!orijinalDenendi) return { id: d.k.id, ok: false, neden: d.son === "sure" ? "sure" : "butce", denendi: d.denendi };
    if (kalan.length && (d.son === "butce" || d.son === "sure")) return { id: d.k.id, ok: false, neden: "yedek_bekliyor", denendi: d.denendi };
    const adaylarVar = ADAY_SIRASI.some((a) => adayAdresi(a, d.k, pencere, ayar));
    const neden = !adaylarVar ? (d.k.rss ? "adres_gecersiz" : ayar.google_yedek ? "site_yok" : "yedek_kapali") : (d.son && d.son !== "uygun_degil" ? d.son : "bilinmiyor");
    return { id: d.k.id, ok: false, neden, denendi: d.denendi };
  });
}

/** En çok n iş aynı anda; sıra korunur. */
async function havuz(liste, n, is) {
  const sonuc = new Array(liste.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, liste.length) }, async () => {
    while (i < liste.length) { const j = i++; sonuc[j] = await is(liste[j]); }
  }));
  return sonuc;
}

/* ---------------------------------------------------------------- çerçeveleme */
const kodlayici = new TextEncoder();
function cerceveleriBirlestir(sonuclar) {
  const parcalar = [];
  let toplam = 0;
  for (const s of sonuclar) {
    const govde = s.ok ? s.bayt : new Uint8Array(0);
    const baslik = kodlayici.encode(`${JSON.stringify(s.ok ? { id: s.id, ok: true, kaynak: s.kaynak, edge: s.edge, len: govde.length, charset: s.charset } : { id: s.id, ok: false, neden: s.neden, denendi: s.denendi, len: 0 })}\n`);
    parcalar.push(baslik, govde, kodlayici.encode("\n"));
    toplam += baslik.length + govde.length + 1;
  }
  const cikis = new Uint8Array(toplam);
  let i = 0;
  for (const p of parcalar) { cikis.set(p, i); i += p.length; }
  return cikis;
}

/* ---------------------------------------------------------------- uçlar */
async function batchIsle(gov, cors, ayar, butce) {
  const pencere = PENCERELER.has(gov?.pencere) ? gov.pencere : "7d";
  const liste = Array.isArray(gov?.kaynaklar) ? gov.kaynaklar : null;
  if (!liste || !liste.length) return json({ error: "kaynaklar boş." }, 400, cors);
  const temiz = [], gorulen = new Set();
  for (const k of liste.slice(0, BATCH_MUTLAK_UST)) {
    const id = typeof k?.id === "string" && /^[\w.:-]{1,64}$/.test(k.id) ? k.id : null;
    if (!id || gorulen.has(id)) continue;
    gorulen.add(id);
    temiz.push({ id, rss: typeof k.rss === "string" ? k.rss : null, site: typeof k.site === "string" ? k.site : "", dil: typeof k.dil === "string" ? k.dil : "en",
      denendi: Array.isArray(k.denendi) ? k.denendi.filter((x) => ADAY_SIRASI.includes(x)).slice(0, 4) : [] });
  }
  const hepsi = await kaynaklariCoz(temiz, pencere, ayar, butce);
  const ertelenen = hepsi.filter((s) => !s.ok && (s.neden === "butce" || s.neden === "sure" || s.neden === "yedek_bekliyor")).length;
  return new Response(cerceveleriBirlestir(hepsi), { status: 200, headers: {
    "Content-Type": "application/x-gundem360", "Cache-Control": "no-store", ...GUVENLIK, ...cors,
    "X-G360-Toplam": String(hepsi.length), "X-G360-Atlanan": String(ertelenen), "X-G360-Butce": String(butce.kullanilan()), "X-G360-Butce-Ust": String(butce.ust),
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
    const k = new AbortController(), z = setTimeout(() => k.abort(), YEDEK_ZAMAN_ASIMI_MS);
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
    const butce = butceOlustur(butceUstu(env));

    if (yol === "/saglik" && istek.method === "GET") {
      const ayar = await calismaDurumu(env, butce);
      return json({
        ok: true, worker: WK_AD, acik: ayar.acik, ayar: { ttl_dk: ayar.ttl_dk, hiz_dk: ayar.hiz_dk, google_yedek: ayar.google_yedek },
        sinirlar: { alt_istek_butcesi: butce.ust, kaynak_bayt: KAYNAK_BAYT_UST, orijinal_zaman_asimi_ms: ORIJINAL_ZAMAN_ASIMI_MS, yedek_zaman_asimi_ms: YEDEK_ZAMAN_ASIMI_MS, paralel: PARALEL, toplam_sure_ms: TOPLAM_SURE_MS },
        supabase_url_var: !!env.SUPABASE_URL, supabase_anon_var: !!env.SUPABASE_ANON_KEY,
        varsayilanlar_kullaniliyor: !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY,
        bellek: { yetki_kaydi: yetkiOnbellek.size, hiz_kaydi: hizKayit.size },
        mantik: "Orijinal RSS → (gerekirse) Google News yedeği; Cloudflare edge önbelleği (TTL). İçerik KALICI saklanmaz.",
      }, 200, cors, { "Cache-Control": "public, max-age=30" });
    }

    if (istek.method !== "POST" || (yol !== "/batch" && yol !== "/kesif")) return json({ error: "Bulunamadı." }, 404, cors);

    const ayar = await calismaDurumu(env, butce);
    if (!ayar.acik) return json({ error: "Bu servis geçici olarak kapatıldı.", kapali: true }, 503, cors, { "Retry-After": "300" });
    let gov = null;
    if (yol === "/batch") {
      if (Number(istek.headers.get("Content-Length") || 0) > 400000) return json({ error: "İstek çok büyük." }, 413, cors);
      try { gov = await istek.json(); } catch { return json({ error: "Geçersiz JSON." }, 400, cors); }
    }
    // Hız sınırı çekim OTURUMU başınadır: aynı oturumun paralel parçaları/devam turları (bir çekim) dakikalık sınırı tekrar tüketmez.
    const oturumId = typeof gov?.oturum === "string" && /^[A-Za-z0-9_-]{8,48}$/.test(gov.oturum) ? gov.oturum : null, simdiMs = Date.now();
    const bilinen = oturumId && simdiMs - (oturumGorulen.get(oturumId) || 0) < 300000;
    if (!bilinen && hizAsildi(istek, ayar.hiz_dk)) return json({ error: "Çok fazla istek: kısa süre bekleyip tekrar dene.", hiz: true }, 429, cors, { "Retry-After": "60" });
    if (oturumId && !bilinen) { if (oturumGorulen.size > 500) oturumGorulen.clear(); oturumGorulen.set(oturumId, simdiMs); }
    const y = await yetkiliMi(istek, env, butce, gov?.oturum);
    if (!y.ok) return json({ error: y.hata, ...(y.gunluk ? { gunluk: true } : {}) }, y.durum, cors, y.gunluk ? { "Retry-After": "3600" } : undefined);

    if (yol === "/batch") return batchIsle(gov, cors, ayar, butce);
    return kesifIsle(istek, ctx, cors, butce);
  },
};

async function kmAlan(istek) {
  return istek.method === "POST" ? "araclar" : null;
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
    if (await kmEngelli(istek, env)) {
      const o = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ hata: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", error: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", message: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", code: "42501", kilit: true }), {
        status: 503,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(/^(https:\/\/abdullah-eymen-asru\.(github\.io|pages\.dev)|http:\/\/localhost(:\d+)?)$/.test(o) ? { "Access-Control-Allow-Origin": o, Vary: "Origin" } : {}) },
      });
    }
    try { return await ASIL.fetch(istek, env, ctx); }
    catch (h) {
      console.error("gundem-360-worker:", h?.message || h);
      return json({ error: "Beklenmeyen sunucu hatası." }, 500, corsBasliklari(istek.headers.get("Origin") || ""));
    }
  },
};
