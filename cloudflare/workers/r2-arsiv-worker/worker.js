/**
 * r2_arsiv_worker/worker.js  — 5. izole worker (mevcut 4'ü DEĞİŞTİRMEZ)
 *
 * Görev: R2 Dosya Yöneticisi için sadece "kontrol düzlemi". Dosya baytları
 * ASLA bu worker'dan geçmez; tarayıcı doğrudan R2'ye presigned URL ile
 * PUT/GET yapar (CPU/süre kotası riski sıfır).
 *
 * Uç noktalar (hepsi Authorization: Bearer <Supabase JWT> ister):
 *   GET  /kasa-anahtari   -> kullanıcıya özel E2EE kasa anahtarı (HKDF)
 *   POST /yukle-baslat    -> yetki + MIME/boyut doğrulama + kota rezervi + presigned PUT
 *   POST /yukle-bitir     -> R2'de HEAD ile boyut doğrula, kaydı 'hazir' yap
 *   POST /indir           -> yetki + presigned GET (kısa ömürlü); {satir_ici:true} görsel/PDF önizleme
 *   GET  /d/<slug>        -> (0123/0124) herkese açık bağlantı: BİLGİ SAYFASI (ad, boyut, tür, süre + İndir düğmesi; sayaç artmaz)
 *   GET  /d/<slug>?indir=1 | ?o=1 -> DB doğrular, sayaç artar, imzalı R2 adresine 302 (oturum gerekmez)
 *   GET  /m/<yazi>/<dosya> -> (0128) yazı medyası: ayar açıksa imzalı R2 adresine 302; GET /medya-durum -> {acik, gorsel_otomatik}
 *   POST /sil             -> yetki + R2 toplu silme (binding) + DB kaydı silme
 *   GET  /p/<kayit>/<ad>, GET /cv -> (0194) Profil/CV dosyası: DB doğrular, R2'den akıtır (inline PDF, no-store); sayfa kapalı/gizli ise 404
 *   POST /profil/yukle-baslat | /profil/tasi | /profil/sil | /profil/indir | /profil/klasorler | /profil/alt-klasor | /profil/anahtar-sil -> (0194/0195) public/ ve private/ önekleri (yetki: profil_yetkili_uid / cv_yetkili_uid)
 *
 * Gerekli Secret/Var (wrangler secret put ...):
 *   ACCOUNT_ID, BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 *   E2EE_KASA_SECRET   (base64, 32 bayt rastgele — SADECE bu worker'da durur)
 * İsteğe bağlı Var: MAX_DOSYA_BAYT (vars. 5368709120 = 5 GiB), R2_SINIF_A_LIMIT (vars. 800000),
 *   R2_SINIF_B_LIMIT (vars. 8000000)
 * R2 binding adı: MY_R2_BUCKET (mevcut r2_storage_worker ile aynı kova)
 */

/* Supabase anahtarı: eski (eyJ…, JWT) anahtar Authorization başlığında da gönderilir; yeni (sb_publishable_/sb_secret_) anahtar YALNIZ apikey ile gider. */
const sbYetki = (k) => (String(k || "").startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {});
const IZINLI_ORIGINLER = new Set([
  "https://abdullah-eymen-asru.github.io",
  "https://abdullah-eymen-asru.pages.dev",   // yedek site (Cloudflare Pages)
  "http://127.0.0.1:5500",
  "http://localhost:5500",
]);

const VARSAYILAN_MAX = 5 * 1024 ** 3;          // tur 17: 5 GiB (R2 tek PUT tavanı); MAX_DOSYA_BAYT ile düşürülebilir // 200 MB
const INDIRME_SURESI = 300;       // sn
const YUKLEME_SURESI = 900;       // sn

/* ------------------------- MIME beyaz listesi ------------------------- */
// SVG/HTML bilinçli olarak YOK (script taşıyabilir). application/octet-stream
// sadece şifreli (opak) yüklemelerde kabul edilir.
const MIME_WHITELIST = new Set([
  "application/pdf",
  "image/png", "image/jpeg", "image/gif", "image/webp", "image/avif",
  "text/plain", "text/csv", "text/markdown", "application/json",
  "application/zip", "application/x-7z-compressed", "application/gzip",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/msword", "application/vnd.ms-excel", "application/vnd.ms-powerpoint",
  "application/vnd.oasis.opendocument.text", "application/vnd.oasis.opendocument.spreadsheet",
  "audio/mpeg", "audio/mp4", "audio/wav", "audio/ogg", "audio/flac",
  "audio/x-m4a", "audio/aac", "audio/webm", "audio/opus", "audio/x-wav", "video/ogg",
  "video/mp4", "video/webm", "video/quicktime",
]);

// Dosya adındaki HERHANGİ bir uzantı segmenti bunlardan biriyse reddedilir
// ("fatura.exe.pdf" de dahil — çift uzantı numarası).
const YASAKLI_UZANTILAR = new Set([
  "exe","dll","bat","cmd","com","msi","msp","scr","pif","cpl","lnk","reg","inf",
  "ps1","psm1","vbs","vbe","wsf","wsh","js","mjs","cjs","jse","jar","hta","sh","bash",
  "apk","app","dmg","pkg","deb","rpm","bin","run","appimage","iso","img",
  "html","htm","xhtml","svg","swf","php","phtml","asp","aspx","jsp","py","pl","rb",
  "docm","xlsm","pptm","dotm","xltm","potm","ade","adp","chm","gadget","msc","scf",
]);

/* ------------------------------- yardımcılar ------------------------------ */
const enc = new TextEncoder();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function corsBasliklari(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function json(govde, durum, origin) {
  return new Response(JSON.stringify(govde), {
    status: durum,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsBasliklari(origin) },
  });
}

class HttpHata extends Error {
  constructor(durum, mesaj) { super(mesaj); this.durum = durum; }
}

const rfc3986 = (s) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function hmac(anahtar, veri) {
  const k = await crypto.subtle.importKey(
    "raw", anahtar, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, typeof veri === "string" ? enc.encode(veri) : veri);
}
async function sha256Hex(s) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
}
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const b64coz = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/* ------------------------- SigV4 presigned URL (R2) ------------------------ */
async function presign(env, { method, key, saniye, imzaliBasliklar = {}, ekSorgu = {} }) {
  const host = `${env.ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const bolge = "auto", servis = "s3";
  const simdi = new Date();
  const amzTarih = simdi.toISOString().replace(/[:-]|\.\d{3}/g, ""); // 20260101T000000Z
  const gun = amzTarih.slice(0, 8);
  const kapsam = `${gun}/${bolge}/${servis}/aws4_request`;

  const basliklar = { host, ...imzaliBasliklar };
  const basIsimleri = Object.keys(basliklar).map((k) => k.toLowerCase()).sort();
  const kanonikBasliklar = basIsimleri
    .map((k) => `${k}:${String(Object.entries(basliklar).find(([x]) => x.toLowerCase() === k)[1]).trim()}\n`)
    .join("");
  const imzaliBasStr = basIsimleri.join(";");

  const sorgu = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${env.R2_ACCESS_KEY_ID}/${kapsam}`,
    "X-Amz-Date": amzTarih,
    "X-Amz-Expires": String(saniye),
    "X-Amz-SignedHeaders": imzaliBasStr,
    ...ekSorgu,
  };
  const kanonikSorgu = Object.keys(sorgu).sort()
    .map((k) => `${rfc3986(k)}=${rfc3986(sorgu[k])}`).join("&");

  const yol = `/${env.BUCKET_NAME}/${key.split("/").map(rfc3986).join("/")}`;
  const kanonikIstek = [method, yol, kanonikSorgu, kanonikBasliklar, imzaliBasStr, "UNSIGNED-PAYLOAD"].join("\n");
  const imzalanacak = ["AWS4-HMAC-SHA256", amzTarih, kapsam, await sha256Hex(kanonikIstek)].join("\n");

  let k = await hmac(enc.encode("AWS4" + env.R2_SECRET_ACCESS_KEY), gun);
  k = await hmac(k, bolge); k = await hmac(k, servis); k = await hmac(k, "aws4_request");
  const imza = hex(await hmac(k, imzalanacak));

  return `https://${host}${yol}?${kanonikSorgu}&X-Amz-Signature=${imza}`;
}

/* ------------------------------- Supabase -------------------------------- */
/* 2FA sunucuda da zorunlu: doğrulanmış uygulaması olan hesap, kodu girmeden (AAL2 olmadan) işlem yapamaz.
   Jeton bu çağrıdan önce Supabase Auth'a doğrulatılmıştır; burada yalnızca içindeki "aal" alanı okunur. */
function aal2Eksik(kullanici, jeton) {
  if (!(kullanici?.factors || []).some((f) => f.status === "verified")) return false;
  try { return JSON.parse(atob(String(jeton).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal !== "aal2"; } catch { return true; }
}

async function jwtDogrula(env, istek) {
  const auth = istek.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) throw new HttpHata(401, "Oturum gerekli.");
  const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { Authorization: auth, apikey: env.SUPABASE_SERVICE_ROLE_KEY },
  });
  if (!r.ok) throw new HttpHata(401, "Oturum geçersiz veya süresi dolmuş.");
  const u = await r.json();
  if (!u?.id || !UUID_RE.test(u.id)) throw new HttpHata(401, "Oturum geçersiz.");
  if (aal2Eksik(u, auth.slice(7))) throw new HttpHata(403, "İki aşamalı doğrulama kodunu girerek oturumu tamamla.");
  return u.id;
}

async function rpc(env, ad, args) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${ad}`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const metin = await r.text();
  if (!r.ok) {
    let kod = "", mesaj = "";
    try { const e = JSON.parse(metin); kod = e.code || ""; mesaj = e.message || ""; } catch { /* yoksay */ }
    if (kod === "42501") throw new HttpHata(403, "Bu işlem için yetkin yok.");
    if (kod === "P0002") throw new HttpHata(404, "Öğe bulunamadı.");
    // RPC'lerin kendi (kullanıcıya gösterilebilir) Türkçe hata metinleri
    if (kod === "P0001") throw new HttpHata(409, mesaj);
    throw new HttpHata(502, "Veritabanı işlemi başarısız.");
  }
  return metin ? JSON.parse(metin) : null;
}

async function yetkiZorunlu(env, uid, islem) {
  const var_ = await rpc(env, "r2_arsiv_yetkisi", { p_uid: uid, p_islem: islem });
  if (var_ !== true) throw new HttpHata(403, "Bu işlem için yetkin yok.");
}

async function kotaRezerve(env, sinif, adet) {
  const limit = Number(sinif === "A" ? env.R2_SINIF_A_LIMIT || 800000 : env.R2_SINIF_B_LIMIT || 8000000);
  const izin = await rpc(env, "r2_islem_rezerve_et", { p_sinif: sinif, p_adet: adet, p_limit: limit });
  if (izin !== true) throw new HttpHata(429, "Bu ayki R2 işlem kotası güvenlik eşiğine ulaştı; işlem yapılmadı.");
}

/* --------------------------- doğrulama kuralları --------------------------- */
function adDogrula(ad) {
  if (typeof ad !== "string") throw new HttpHata(400, "Dosya adı gerekli.");
  const t = ad.trim();
  if (t.length < 1 || t.length > 200 || /[\/\\\u0000-\u001f\u007f]/.test(t) || t === "." || t === "..")
    throw new HttpHata(400, "Geçersiz dosya adı.");
  return t;                                      // tur 14: HER format yüklenebilir; riskli türler aşağıda güvenli moda alınır (uzantiRiskli)
}
/** Çalıştırılabilir/komut dosyası/HTML-SVG benzeri uzantı (çift uzantı dahil). Bu dosyalar octet-stream saklanır, YALNIZCA indirilir. */
function uzantiRiskli(ad) { return String(ad).toLowerCase().split(".").slice(1).some((u) => YASAKLI_UZANTILAR.has(u)); }

function klasorYoluDogrula(yol) {
  const y = yol ?? "";
  if (typeof y !== "string" || y.length > 2000) throw new HttpHata(400, "Geçersiz klasör yolu.");
  if (y === "") return "";
  if (!/^([^\/\\\u0000-\u001f\u007f]{1,200}\/){1,10}$/.test(y) || /(^|\/)\.\.(\/|$)/.test(y))
    throw new HttpHata(400, "Geçersiz klasör yolu.");
  return y;
}

function mimeDogrula(mime, sifreli) {
  // tur 14: bilinmeyen/boş tür reddedilmez; "application/octet-stream" olarak saklanır (tarayıcı asla çalıştırmaz/göstermez, yalnızca indirilir).
  const m = String(mime || "").toLowerCase().split(";")[0].trim();
  return MIME_WHITELIST.has(m) ? m : "application/octet-stream";
}

/* -------------------------------- uç noktalar ------------------------------- */
async function kasaAnahtari(env, uid) {
  // Kullanıcıya özel 256 bit anahtar: HKDF(E2EE_KASA_SECRET, salt, info="kasa:<uid>").
  // Deterministik -> şifre sıfırlansa bile aynı anahtar, eski dosyalar açılır.
  const ham = await crypto.subtle.importKey("raw", b64coz(env.E2EE_KASA_SECRET), "HKDF", false, ["deriveBits"]);
  const bitler = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode("r2arsiv-e2ee-v1"), info: enc.encode(`kasa:${uid}`) },
    ham, 256);
  return { anahtar: b64(bitler), surum: 1 };
}

async function yukleBaslat(env, uid, g) {
  await yetkiZorunlu(env, uid, "yukle");
  const max = Number(env.MAX_DOSYA_BAYT || VARSAYILAN_MAX);
  const sifreli = g.sifreli === true;
  const ad = adDogrula(g.ad);
  const klasor = klasorYoluDogrula(g.klasor_yolu);
  const boyut = Number(g.boyut);
  if (!Number.isInteger(boyut) || boyut < 1 || boyut > max)
    throw new HttpHata(413, `Dosya boyutu 1 bayt ile ${Math.floor(max / 1048576)} MB arasında olmalı.`);

  // Şifreli dosyada sunucu içeriği göremez: R2'ye giden tür daima octet-stream,
  // asıl tür sadece (istemci beyanlı) üst veri olarak saklanır ve yine beyaz listeden geçer.
  const riskli = uzantiRiskli(ad);
  const gercekMime = riskli ? "application/octet-stream" : mimeDogrula(g.mime, sifreli);
  const r2Mime = sifreli ? "application/octet-stream" : gercekMime;

  await kotaRezerve(env, "A", 1);                       // PUT = Class A
  const r2Key = `arsiv/${crypto.randomUUID()}`;
  const id = await rpc(env, "r2_arsiv_yukleme_baslat", {
    p_sahip: uid, p_ad: ad, p_klasor_yolu: klasor, p_boyut: boyut,
    p_mime: r2Mime, p_gercek_mime: gercekMime, p_sifreli: sifreli, p_r2_key: r2Key,
  });
  const url = await presign(env, {
    method: "PUT", key: r2Key, saniye: YUKLEME_SURESI,
    imzaliBasliklar: { "content-type": r2Mime },
  });
  return { id, url, basliklar: { "Content-Type": r2Mime }, sure_sn: YUKLEME_SURESI };
}

async function yukleBitir(env, uid, g) {
  if (!UUID_RE.test(g.id || "")) throw new HttpHata(400, "Geçersiz kayıt.");
  await yetkiZorunlu(env, uid, "yukle");
  const bekleyen = (await rpc(env, "r2_arsiv_bekleyen_getir", { p_id: g.id, p_sahip: uid }))?.[0];
  if (!bekleyen) throw new HttpHata(404, "Bekleyen yükleme bulunamadı.");

  await kotaRezerve(env, "B", 1);                       // HEAD = Class B
  const nesne = await env.MY_R2_BUCKET.head(bekleyen.r2_key);
  if (!nesne) throw new HttpHata(409, "Dosya R2'ye ulaşmamış; yükleme tamamlanmadı.");

  const max = Number(env.MAX_DOSYA_BAYT || VARSAYILAN_MAX);
  if (nesne.size !== Number(bekleyen.boyut) || nesne.size > max) {
    // Beyan edilenle gerçek boyut tutmuyor -> nesneyi ve kaydı temizle.
    await env.MY_R2_BUCKET.delete(bekleyen.r2_key);
    await rpc(env, "r2_arsiv_kayitlari_sil", { p_id: g.id });
    throw new HttpHata(422, "Yüklenen dosyanın boyutu beyan edilenle uyuşmuyor; yükleme iptal edildi.");
  }
  await rpc(env, "r2_arsiv_yukleme_bitir", { p_id: g.id, p_sahip: uid, p_boyut: nesne.size });
  return { tamam: true };
}

async function indir(env, uid, g) {
  if (!UUID_RE.test(g.id || "")) throw new HttpHata(400, "Geçersiz kayıt.");
  const satir = (await rpc(env, "r2_arsiv_indirme_anahtari", { p_uid: uid, p_id: g.id }))?.[0];
  // Gizli üyenin dosyası / yetkisiz erişim aynı yanıtı verir (404): dosyanın var olduğu bile sızmaz (0158).
  if (!satir) throw new HttpHata(404, "Bulunamadı.");
  await kotaRezerve(env, "B", 1);                       // GET = Class B
  const ek = {};
  if (!satir.sifreli) {
    // Önizleme (satir_ici) YALNIZCA görsel ve PDF için; diğer her şey "attachment" (indirme).
    // Güvenlik: tür, yükleme anında beyaz listeden geçmiş saklı türdür (HTML/SVG zaten yok).
    const satirIciUygun = g.satir_ici === true &&
      (/^image\/(png|jpeg|gif|webp|avif)$/.test(satir.mime || "") || satir.mime === "application/pdf");
    ek["response-content-disposition"] =
      `${satirIciUygun ? "inline" : "attachment"}; filename*=UTF-8''${rfc3986(satir.ad)}`;
    ek["response-content-type"] = satir.mime || "application/octet-stream";
  }
  const url = await presign(env, { method: "GET", key: satir.r2_key, saniye: INDIRME_SURESI, ekSorgu: ek });
  return { url, sifreli: satir.sifreli, sure_sn: INDIRME_SURESI };
}

/** Özel/gizli makale eki: erişimi (yönetici ya da yayında + süresi dolmamış erişim) veritabanı doğrular; kısa ömürlü indirme adresi döner (0131). */
async function ozelIndir(env, uid, g) {
  if (!UUID_RE.test(g.content_id || "") || !UUID_RE.test(g.arsiv_id || "")) throw new HttpHata(400, "Geçersiz kayıt.");
  const satir = (await rpc(env, "ozel_icerik_dosya_coz", { p_uid: uid, p_content_id: g.content_id, p_arsiv_id: g.arsiv_id }))?.[0];
  if (!satir?.r2_key) throw new HttpHata(404, "Bulunamadı.");
  await kotaRezerve(env, "B", 1);
  const url = await presign(env, { method: "GET", key: satir.r2_key, saniye: 60, ekSorgu: {
    "response-content-disposition": `attachment; filename*=UTF-8''${rfc3986(satir.ad)}`, "response-content-type": satir.mime || "application/octet-stream" } });
  return { url, ad: satir.ad, sure_sn: 60 };
}

async function sil(env, uid, g) {
  if (!UUID_RE.test(g.id || "")) throw new HttpHata(400, "Geçersiz kayıt.");
  // Yetki + silinecek anahtarlar tek RPC'de (klasörse alt ağaç dahil).
  const satirlar = await rpc(env, "r2_arsiv_silinecekleri_getir", { p_uid: uid, p_id: g.id });
  const anahtarlar = satirlar.map((s) => s.r2_key).filter(Boolean);
  // Binding.delete(dizi) en çok 1000 anahtar alır; silme işlemleri ücretsizdir.
  for (let i = 0; i < anahtarlar.length; i += 1000) {
    await env.MY_R2_BUCKET.delete(anahtarlar.slice(i, i + 1000));
  }
  // R2 BAŞARILI olduktan sonra DB: arada hata olursa kayıtlar kalır, tekrar deneme güvenlidir.
  await rpc(env, "r2_arsiv_kayitlari_sil", { p_id: g.id });
  return { tamam: true, silinen_nesne: anahtarlar.length };
}


/* ------------------------------ paylaşım bağlantıları (D1) ------------------------------
 * Bağlantılar, bağlantı klasörleri ve ayarı D1 `icerik` veritabanında; dosyanın kendisi (r2_arsiv) ve yetkiler Supabase'te.
 * Kurallar Supabase'teki r2_baglanti_* işlevlerinin aynısıdır. İlk kullanımda eski kayıtlar bir kez kopyalanır. */
const BG_SEMA = [
  "CREATE TABLE IF NOT EXISTS r2_baglantilari (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, dosya_id TEXT, dosya_ad TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, ad TEXT NOT NULL, aciklama TEXT, bitis TEXT, iptal INTEGER NOT NULL DEFAULT 0, indirme_sayisi INTEGER NOT NULL DEFAULT 0, son_indirme TEXT, klasor TEXT, created_at TEXT NOT NULL, updated_at TEXT)",
  "CREATE INDEX IF NOT EXISTS r2_baglantilari_uye ON r2_baglantilari (user_id, created_at)",
  "CREATE TABLE IF NOT EXISTS r2_baglanti_klasorleri (user_id TEXT NOT NULL, yol TEXT NOT NULL, PRIMARY KEY (user_id, yol))",
  "CREATE TABLE IF NOT EXISTS r2_baglanti_ayar (id INTEGER PRIMARY KEY CHECK (id = 1), alan_adlari TEXT NOT NULL, varsayilan_gecerlilik TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS baglanti_durum (ad TEXT PRIMARY KEY, zaman TEXT)",
];
const BG_AYAR = { alan_adlari: [{ ad: "github.io (ana site)", url: "https://abdullah-eymen-asru.github.io", aktif: true }, { ad: "pages.dev (yedek)", url: "https://abdullah-eymen-asru.pages.dev", aktif: true }], varsayilan_gecerlilik: "7g" };
const BG_SUTUN = ["id", "user_id", "dosya_id", "dosya_ad", "slug", "ad", "aciklama", "bitis", "iptal", "indirme_sayisi", "son_indirme", "klasor", "created_at", "updated_at"];
const BG_OKUMA = new Set(["ayar_oku", "listele", "klasor_listele", "yedek"]);

async function bgSb(env, yol) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${yol}`, { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY) } });
  if (!r.ok) throw new HttpHata(502, "Veritabanı okunamadı; biraz sonra tekrar dene.");
  return r.json();
}
const bgEkleSql = (cakisma) => `INSERT OR ${cakisma} INTO r2_baglantilari (${BG_SUTUN.join(", ")}) SELECT ${BG_SUTUN.map((s) => `json_extract(value,'$.${s}')`).join(", ")} FROM json_each(?)`;
const bgSatir = (s) => Object.fromEntries(BG_SUTUN.map((k) => [k, k === "iptal" ? (s.iptal ? 1 : 0) : k === "indirme_sayisi" ? Number(s.indirme_sayisi) || 0 : s[k] ?? null]));

const bgHazirDb = new WeakSet();
async function bgDb(env) {
  const db = env.ICERIK_DB;
  if (!db) throw new HttpHata(503, "Bağlantılar şu an kullanılamıyor (ICERIK_DB bağlantısı eksik).");
  if (bgHazirDb.has(db)) return db;
  await db.batch(BG_SEMA.map((q) => db.prepare(q)));
  if (!(await db.prepare("SELECT 1 AS v FROM baglanti_durum WHERE ad = 'tasindi'").first())) {
    const hepsi = async (tablo, secim, sira) => { const l = []; for (let i = 0; ; i += 1000) { const p = await bgSb(env, `${tablo}?select=${secim}&order=${sira}&limit=1000&offset=${i}`); l.push(...p); if (p.length < 1000) return l; } };
    const baglantilar = await hepsi("r2_baglantilari", BG_SUTUN.join(","), "id");
    const klasorler = await hepsi("r2_baglanti_klasorleri", "user_id,yol", "id");
    const ayar = (await bgSb(env, "r2_baglanti_ayar?select=alan_adlari,varsayilan_gecerlilik"))[0];
    const adimlar = [];
    for (let i = 0; i < baglantilar.length; i += 200) adimlar.push(db.prepare(bgEkleSql("IGNORE")).bind(JSON.stringify(baglantilar.slice(i, i + 200).map(bgSatir))));
    for (let i = 0; i < klasorler.length; i += 200) adimlar.push(db.prepare("INSERT OR IGNORE INTO r2_baglanti_klasorleri (user_id, yol) SELECT json_extract(value,'$.user_id'), json_extract(value,'$.yol') FROM json_each(?)").bind(JSON.stringify(klasorler.slice(i, i + 200))));
    if (ayar) adimlar.push(db.prepare("INSERT OR IGNORE INTO r2_baglanti_ayar (id, alan_adlari, varsayilan_gecerlilik) VALUES (1, ?, ?)").bind(JSON.stringify(ayar.alan_adlari), ayar.varsayilan_gecerlilik));
    adimlar.push(db.prepare("INSERT OR IGNORE INTO baglanti_durum (ad, zaman) VALUES ('tasindi', ?)").bind(new Date().toISOString()));
    await db.batch(adimlar);
  }
  bgHazirDb.add(db);
  return db;
}
async function bgAyarOku(db) {
  const s = await db.prepare("SELECT alan_adlari, varsayilan_gecerlilik FROM r2_baglanti_ayar WHERE id = 1").first();
  return s ? { alan_adlari: JSON.parse(s.alan_adlari), varsayilan_gecerlilik: s.varsayilan_gecerlilik } : BG_AYAR;
}
const bgIn = "IN (SELECT value FROM json_each(?))";
const bgJson = (l) => JSON.stringify([...new Set(l.filter(Boolean))]);
/** Kimliklere göre Supabase satırları (100'erli). */
async function bgSbIn(env, tablo, secim, idler) {
  const l = [], temiz = [...new Set(idler.filter((x) => UUID_RE.test(String(x))))];
  for (let i = 0; i < temiz.length; i += 100) l.push(...(await bgSb(env, `${tablo}?id=in.(${temiz.slice(i, i + 100).join(",")})&select=${secim}`)));
  return l;
}
/** Herkese açık bağlantının durumu. "yok": bağlantı yok, sahibi silinmiş ya da gizli. */
async function bgDurum(env, slug) {
  const db = await bgDb(env);
  const b = await db.prepare("SELECT * FROM r2_baglantilari WHERE slug = ?").bind(String(slug || "").toLowerCase()).first();
  if (!b) return { durum: "yok" };
  const uye = (await bgSbIn(env, "profiles", "id,full_name", [b.user_id]))[0];
  if (!uye) { await db.prepare("DELETE FROM r2_baglantilari WHERE user_id = ?").bind(b.user_id).run(); return { durum: "yok" }; }   // hesap silinmiş: kayıtları da gider
  if ((await rpc(env, "gizli_dosya_sahibi_mi", { p_sahip: b.user_id })) === true) return { durum: "yok" };
  let d = null;
  if (UUID_RE.test(b.dosya_id || "")) d = (await bgSb(env, `r2_arsiv?id=eq.${b.dosya_id}&select=ad,r2_key,mime,boyut,tur,durum,sifreli,sahip_id`))[0] || null;
  if (d && (d.tur !== "dosya" || d.durum !== "hazir" || d.sifreli)) d = null;
  if (d && (await rpc(env, "gizli_dosya_sahibi_mi", { p_sahip: d.sahip_id })) === true) return { durum: "yok" };
  const durum = b.iptal ? "iptal" : b.bitis && Date.parse(b.bitis) <= Date.now() ? "doldu" : !d ? "dosya_yok" : "gecerli";
  return { durum, b, d, sahip_ad: (uye.full_name || "").trim() || null };
}
async function bgBilgi(env, slug) {
  const { durum, b, d, sahip_ad } = await bgDurum(env, slug);
  if (durum === "yok") return { durum };
  const ortak = { durum, ad: b.ad, bitis: b.bitis, olusturma: b.created_at };
  return durum === "gecerli" ? { ...ortak, aciklama: b.aciklama, dosya_ad: b.dosya_ad, boyut: d.boyut, mime: d.mime, indirme_sayisi: b.indirme_sayisi, sahip_ad } : ortak;
}
async function bgCoz(env, slug) {
  const { durum, b, d } = await bgDurum(env, slug);
  if (durum !== "gecerli") return { durum };
  await env.ICERIK_DB.prepare("UPDATE r2_baglantilari SET indirme_sayisi = indirme_sayisi + 1, son_indirme = ? WHERE id = ?").bind(new Date().toISOString(), b.id).run();
  return { durum, r2_key: d.r2_key, ad: d.ad, mime: d.mime };
}

const bgKlasorTemizle = (p) => String(p ?? "").split("/").map((x) => x.trim()).filter(Boolean).join("/") || null;
function bgKlasorDogrula(v) {
  if (/[\\\u0000-\u001f\u007f]/.test(v)) throw new HttpHata(400, "Klasör adında geçersiz karakter var.");
  if (v.split("/").length > 8) throw new HttpHata(400, "Klasör derinliği en fazla 8 olabilir.");
}
const bgNorm = (s) => String(s ?? "").replace(/[İIıÇçĞğÖöŞşÜüÂâÎîÛû]/g, (c) => "iiiccggoossuuaaiiuu"["İIıÇçĞğÖöŞşÜüÂâÎîÛû".indexOf(c)]).toLowerCase();
async function bgSlugUret(db, ad) {
  const taban = String(ad || "").toLowerCase().replace(/[çğıöşüâîûéè]/g, (c) => "cgiosuaiuee"["çğıöşüâîûéè".indexOf(c)]).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "dosya";
  const alfa = "abcdefghjkmnpqrstuvwxyz23456789";
  for (let i = 0; ; i++) {
    const son = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => alfa[b % alfa.length]).join("");
    const slug = `${taban}-${son}`;
    if (i > 8 || !(await db.prepare("SELECT 1 AS v FROM r2_baglantilari WHERE slug = ?").bind(slug).first())) return slug;
  }
}
const bgMetin = (v, en) => { const s = String(v ?? "").trim(); if (s.length > en) throw new HttpHata(400, "Metin çok uzun."); return s || null; };
function bgBitis(v, enAzSn = 0) {
  if (v === null || v === undefined || v === "") return null;
  const t = Date.parse(v);
  if (Number.isNaN(t) || t <= Date.now() + enAzSn * 1000) throw new HttpHata(400, "Bitiş zamanı gelecekte olmalı (ya da sınırsız seç).");
  return new Date(t).toISOString();
}
async function bgIslem(env, istek, uid, op, g) {
  const db = await bgDb(env);
  const auth = istek.headers.get("Authorization");
  const rol = (await bgSbIn(env, "profiles", "id,role", [uid]))[0]?.role;
  const sahipMi = rol === "owner";
  const benimki = async (id) => {
    const b = await db.prepare("SELECT * FROM r2_baglantilari WHERE id = ?").bind(String(id || "")).first();
    if (!b || (b.user_id !== uid && !sahipMi)) throw new HttpHata(404, "Bağlantı bulunamadı.");
    return b;
  };
  const yetkiliYonetici = async () => {
    if (sahipMi) return true;
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/is_admin`, { method: "POST", headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: auth, "Content-Type": "application/json" }, body: "{}" });
    return r.ok && (await r.json()) === true;
  };
  switch (op) {
    case "ayar_oku": return bgAyarOku(db);
    case "ayar_kaydet": {
      if (!(await yetkiliYonetici())) throw new HttpHata(403, "Yetkisiz işlem.");
      const l = g.p_alan_adlari, v = g.p_varsayilan || "7g";
      if (!Array.isArray(l) || l.length < 1 || l.length > 8) throw new HttpHata(400, "En az 1, en çok 8 alan adı olmalı.");
      for (const o of l) {
        if (!/^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{2,5})?$/.test(o?.url || "")) throw new HttpHata(400, `Alan adı https:// ile başlamalı ve yol içermemeli: ${o?.url || "(boş)"}`);
        if (!o.ad || String(o.ad).length > 60) throw new HttpHata(400, "Her alan adının kısa bir adı olmalı (1-60 karakter).");
      }
      if (!["1s", "1g", "7g", "30g", "1y", "sinirsiz"].includes(v)) throw new HttpHata(400, "Geçersiz geçerlilik süresi.");
      await db.prepare("INSERT OR REPLACE INTO r2_baglanti_ayar (id, alan_adlari, varsayilan_gecerlilik) VALUES (1, ?, ?)").bind(JSON.stringify(l.map((o) => ({ ad: String(o.ad), url: o.url, aktif: o.aktif !== false }))), v).run();
      return null;
    }
    case "listele": {
      const { results } = sahipMi ? await db.prepare("SELECT * FROM r2_baglantilari ORDER BY created_at DESC LIMIT 5000").all() : await db.prepare("SELECT * FROM r2_baglantilari WHERE user_id = ? ORDER BY created_at DESC LIMIT 5000").bind(uid).all();
      const uyeler = new Map((await bgSbIn(env, "profiles", "id,full_name", results.map((b) => b.user_id))).map((p) => [p.id, p.full_name]));
      const silinmis = results.filter((b) => !uyeler.has(b.user_id)).map((b) => b.user_id);
      if (silinmis.length) await db.prepare(`DELETE FROM r2_baglantilari WHERE user_id ${bgIn}`).bind(bgJson(silinmis)).run();
      const dosyalar = new Set((await bgSbIn(env, "r2_arsiv", "id", results.map((b) => b.dosya_id))).map((d) => d.id));
      const ara = bgNorm(String(g.p_ara || "").trim());
      return results.filter((b) => uyeler.has(b.user_id)).filter((b) => !ara || [b.ad, b.aciklama, b.dosya_ad, b.klasor, b.slug, sahipMi ? uyeler.get(b.user_id) : ""].some((x) => bgNorm(x).includes(ara))).slice(0, 1000).map((b) => {
        const dosyaId = dosyalar.has(b.dosya_id) ? b.dosya_id : null;
        return { id: b.id, slug: b.slug, ad: b.ad, aciklama: b.aciklama, dosya_id: dosyaId, dosya_ad: b.dosya_ad, bitis: b.bitis, iptal: !!b.iptal, durum: b.iptal ? "iptal" : !dosyaId ? "dosya_yok" : b.bitis && Date.parse(b.bitis) <= Date.now() ? "doldu" : "aktif", indirme_sayisi: b.indirme_sayisi, son_indirme: b.son_indirme, created_at: b.created_at, sahip_ad: b.user_id === uid ? null : (uyeler.get(b.user_id) || "").trim() || "(adsız üye)", benim: b.user_id === uid, klasor: b.klasor };
      });
    }
    case "olustur": {
      if (!UUID_RE.test(g.p_dosya_id || "")) throw new HttpHata(404, "Dosya bulunamadı ya da henüz hazır değil.");
      const d = (await bgSb(env, `r2_arsiv?id=eq.${g.p_dosya_id}&select=id,ad,tur,durum,sifreli`))[0];
      if (!d || d.tur !== "dosya" || d.durum !== "hazir") throw new HttpHata(404, "Dosya bulunamadı ya da henüz hazır değil.");
      if (d.sifreli) throw new HttpHata(409, "Uçtan uca şifreli dosyalar herkese açık bağlantıyla paylaşılamaz (anahtar yalnızca seçtiğin kişilerdedir).");
      if (!sahipMi && (await rpc(env, "r2_arsiv_yetkisi", { p_uid: uid, p_islem: "oku" })) !== true && (await rpc(env, "r2_arsiv_yetkisi", { p_uid: uid, p_islem: "yukle" })) !== true) throw new HttpHata(403, "Arşiv erişimin yok.");
      const ad = bgMetin(g.p_ad, 300) || d.ad, id = crypto.randomUUID(), slug = await bgSlugUret(db, ad), simdi = new Date().toISOString();
      await db.prepare(bgEkleSql("ABORT")).bind(JSON.stringify([bgSatir({ id, user_id: uid, dosya_id: d.id, dosya_ad: d.ad, slug, ad, aciklama: bgMetin(g.p_aciklama, 2000), bitis: bgBitis(g.p_bitis, 30), created_at: simdi, updated_at: simdi })])).run();
      return [{ id, slug }];
    }
    case "guncelle": {
      const b = await benimki(g.p_id), ad = bgMetin(g.p_ad, 300);
      if (!ad) throw new HttpHata(400, "Ad boş olamaz.");
      await db.prepare("UPDATE r2_baglantilari SET ad = ?, aciklama = ?, bitis = ?, iptal = ?, updated_at = ? WHERE id = ?").bind(ad, bgMetin(g.p_aciklama, 2000), g.p_bitis_degistir ? bgBitis(g.p_bitis) : b.bitis, (g.p_iptal ?? !!b.iptal) ? 1 : 0, new Date().toISOString(), b.id).run();
      return null;
    }
    case "sifirla": {
      const b = await benimki(g.p_id), slug = await bgSlugUret(db, b.ad);
      await db.prepare("UPDATE r2_baglantilari SET slug = ?, updated_at = ? WHERE id = ?").bind(slug, new Date().toISOString(), b.id).run();
      return slug;
    }
    case "sil": { const b = await benimki(g.p_id); await db.prepare("DELETE FROM r2_baglantilari WHERE id = ?").bind(b.id).run(); return null; }
    case "tasi": {
      const b = await benimki(g.p_id), v = bgKlasorTemizle(g.p_klasor);
      const adimlar = [db.prepare("UPDATE r2_baglantilari SET klasor = ?, updated_at = ? WHERE id = ?").bind(v, new Date().toISOString(), b.id)];
      if (v) { bgKlasorDogrula(v); if (b.user_id === uid) adimlar.push(db.prepare("INSERT OR IGNORE INTO r2_baglanti_klasorleri (user_id, yol) VALUES (?, ?)").bind(uid, v)); }
      await db.batch(adimlar);
      return null;
    }
    case "klasor_ekle": {
      const v = bgKlasorTemizle(g.p_yol);
      if (!v) throw new HttpHata(400, "Klasör adı boş olamaz.");
      bgKlasorDogrula(v);
      await db.prepare("INSERT OR IGNORE INTO r2_baglanti_klasorleri (user_id, yol) VALUES (?, ?)").bind(uid, v).run();
      return v;
    }
    case "klasor_listele": {
      const { results } = await db.prepare("SELECT yol FROM r2_baglanti_klasorleri WHERE user_id = ?1 UNION SELECT klasor FROM r2_baglantilari WHERE user_id = ?1 AND klasor IS NOT NULL ORDER BY 1").bind(uid).all();
      return results;
    }
    case "klasor_sil": {
      const v = bgKlasorTemizle(g.p_yol);
      if (!v) throw new HttpHata(404, "Klasör bulunamadı.");
      const ust = v.split("/").slice(0, -1).join("/") || null;
      const alt = (s) => s === v || String(s).startsWith(`${v}/`);
      const { results: bag } = await db.prepare("SELECT id, klasor FROM r2_baglantilari WHERE user_id = ? AND klasor IS NOT NULL").bind(uid).all();
      const { results: kl } = await db.prepare("SELECT yol FROM r2_baglanti_klasorleri WHERE user_id = ?").bind(uid).all();
      const etkilenen = bag.filter((b) => alt(b.klasor)), silinecek = kl.map((k) => k.yol).filter(alt);
      const adimlar = [db.prepare(`DELETE FROM r2_baglanti_klasorleri WHERE user_id = ? AND yol ${bgIn}`).bind(uid, JSON.stringify(silinecek))];
      if (g.p_baglantilari_sil) adimlar.push(db.prepare(`DELETE FROM r2_baglantilari WHERE id ${bgIn}`).bind(JSON.stringify(etkilenen.map((b) => b.id))));
      else {
        const yeni = (yol) => (yol === v ? ust : [ust, yol.slice(v.length + 1)].filter(Boolean).join("/"));
        adimlar.push(db.prepare("UPDATE r2_baglantilari SET klasor = json_extract(j.value,'$[1]') FROM json_each(?) AS j WHERE r2_baglantilari.id = json_extract(j.value,'$[0]')").bind(JSON.stringify(etkilenen.map((b) => [b.id, yeni(b.klasor)]))));
        adimlar.push(db.prepare("INSERT OR IGNORE INTO r2_baglanti_klasorleri (user_id, yol) SELECT ?, value FROM json_each(?) WHERE true").bind(uid, JSON.stringify(silinecek.filter((s) => s !== v).map(yeni))));
      }
      await db.batch(adimlar);
      return etkilenen.length;
    }
    /* Sistem yedeği: yalnız Site Sahibi. */
    case "yedek": {
      if (!sahipMi) throw new HttpHata(403, "Yalnız Site Sahibi.");
      const { results: baglantilar } = await db.prepare("SELECT * FROM r2_baglantilari ORDER BY id").all();
      const { results: klasorler } = await db.prepare("SELECT user_id, yol FROM r2_baglanti_klasorleri ORDER BY user_id, yol").all();
      return { r2_baglantilari: baglantilar.map((b) => ({ ...b, iptal: !!b.iptal })), r2_baglanti_klasorleri: klasorler, r2_baglanti_ayar: [{ id: true, ...(await bgAyarOku(db)) }] };
    }
    case "geri_yukle": {
      if (!sahipMi) throw new HttpHata(403, "Yalnız Site Sahibi.");
      const l = (Array.isArray(g.satirlar) ? g.satirlar : []).slice(0, 5000);
      let eklenen = 0;
      if (g.tablo === "r2_baglantilari") {
        const temiz = l.filter((s) => UUID_RE.test(s?.id || "") && UUID_RE.test(s.user_id || "") && /^[a-z0-9-]{6,80}$/.test(s.slug || "") && s.ad && s.dosya_ad && s.created_at).map(bgSatir);
        for (let i = 0; i < temiz.length; i += 200) eklenen += (await db.prepare(bgEkleSql("IGNORE")).bind(JSON.stringify(temiz.slice(i, i + 200))).run()).meta?.changes || 0;
      } else if (g.tablo === "r2_baglanti_klasorleri") {
        for (const s of l) if (UUID_RE.test(s?.user_id || "") && bgKlasorTemizle(s.yol)) eklenen += (await db.prepare("INSERT OR IGNORE INTO r2_baglanti_klasorleri (user_id, yol) VALUES (?, ?)").bind(s.user_id, bgKlasorTemizle(s.yol)).run()).meta?.changes || 0;
      } else throw new HttpHata(400, "Bilinmeyen tablo.");
      return { eklenen, atlanan: l.length - eklenen };
    }
    default: throw new HttpHata(404, "Bulunamadı.");
  }
}

/* ------------------- HERKESE AÇIK BAĞLANTI: GET /d/<slug> (0123) -------------------
 * Oturum/Origin GEREKMEZ (bağlantıyı alan herkes açar). Geçerlilik (süre/iptal/dosya) her tıklamada DB'den doğrulanır; geçerliyse kısa ömürlü imzalı
 * R2 adresine 302 verilir (dosya baytı Worker'dan geçmez). Her açılış R2 Class B kotasına sayılır; kota dolarsa dosya verilmez. */
const sayfa = (durum, baslik, mesaj) => new Response(
  `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${baslik}</title>` +
  `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.2rem;line-height:1.6"><h1>${baslik}</h1><p>${mesaj}</p></body></html>`,
  { status: durum, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" } });
const htmlKac = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const boyutYaz = (n) => { n = Number(n); if (!(n >= 0)) return "—"; const b = ["B", "KB", "MB", "GB", "TB"]; let i = 0; while (n >= 1024 && i < b.length - 1) { n /= 1024; i++; } return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${b[i]}`; };
const tarihYaz = (t) => { try { return new Intl.DateTimeFormat("tr-TR", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Istanbul" }).format(new Date(t)); } catch { return String(t || ""); } };
const turEtiketi = (m) => (/^image\//.test(m || "") ? "Görsel" : m === "application/pdf" ? "PDF belgesi" : /zip|compressed/.test(m || "") ? "Arşiv (ZIP)" : /word|officedocument\.wordprocessing/.test(m || "") ? "Word belgesi" : /sheet|excel/.test(m || "") ? "Excel tablosu" : /^text\//.test(m || "") ? "Metin dosyası" : (m || "Dosya"));
const BILGI_BASLIK = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };
const BILGI_CSS = ":root{color-scheme:light dark;--bg:#f4f6fb;--kart:#fff;--yazi:#16202e;--soluk:#5b6678;--cizgi:#dde3ee;--vurgu:#2563eb}@media(prefers-color-scheme:dark){:root{--bg:#12151c;--kart:#1b1f2a;--yazi:#e8ecf4;--soluk:#9aa6ba;--cizgi:#2c3342;--vurgu:#6ea8ff}}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:1.2rem;background:var(--bg);color:var(--yazi);font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.55}.kart{width:min(34rem,100%);background:var(--kart);border:1px solid var(--cizgi);border-radius:18px;padding:1.6rem 1.5rem;box-shadow:0 10px 30px rgba(0,0,0,.08)}.ikon{font-size:2.4rem;line-height:1}h1{font-size:1.35rem;margin:.6rem 0 .3rem;overflow-wrap:anywhere}p.acik{margin:.2rem 0 1rem;color:var(--soluk);overflow-wrap:anywhere;white-space:pre-wrap}dl{display:grid;grid-template-columns:auto 1fr;gap:.45rem 1rem;margin:1rem 0 1.3rem;font-size:.92rem}dt{color:var(--soluk)}dd{margin:0;overflow-wrap:anywhere}.dugmeler{display:flex;flex-wrap:wrap;gap:.6rem}.dugme{display:inline-flex;align-items:center;justify-content:center;gap:.4rem;min-height:2.9rem;padding:.55rem 1.2rem;border-radius:12px;border:1px solid var(--vurgu);background:var(--vurgu);color:#fff;font-weight:600;text-decoration:none;font-size:1rem}.dugme.ikincil{background:transparent;color:var(--vurgu)}.alt{margin-top:1.2rem;font-size:.78rem;color:var(--soluk)}";
function bilgiSayfasi(durum, govde) {
  return new Response(`<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${htmlKac(govde.baslik)}</title><style>${BILGI_CSS}</style><body><main class="kart">${govde.html}<p class="alt">Bu bağlantıya sahip olan herkes dosyayı indirebilir.</p></main></body></html>`, { status: durum, headers: BILGI_BASLIK });
}
async function herkeseAcikBaglanti(env, istek) {
  const u = new URL(istek.url);
  const slug = decodeURIComponent(u.pathname.slice(3)).toLowerCase().replace(/\/+$/, "");
  if (!/^[a-z0-9-]{6,80}$/.test(slug)) return sayfa(404, "Bağlantı bulunamadı", "Bu adres geçerli bir paylaşım bağlantısı değil.");
  const dogrudan = u.searchParams.get("indir") === "1" || u.searchParams.get("o") === "1";

  /* 1) VARSAYILAN: bilgi sayfası (sayaç artmaz, R2 kotası harcanmaz). Dosya ayrıntıları + İndir düğmesi. */
  if (!dogrudan) {
    let b;
    try { b = await bgBilgi(env, slug); } catch { return sayfa(502, "Geçici sorun", "Bağlantı şu an doğrulanamadı. Biraz sonra tekrar dene."); }
    if (!b || b.durum === "yok") return sayfa(404, "Bağlantı bulunamadı", "Bu paylaşım bağlantısı yok ya da silinmiş.");
    if (b.durum === "doldu") return sayfa(410, "Bağlantının süresi doldu", `“${htmlKac(b.ad)}” paylaşımının geçerlilik süresi bitti. Dosyayı sana gönderen kişiden yeni bir bağlantı iste.`);
    if (b.durum === "iptal") return sayfa(410, "Bağlantı iptal edildi", `“${htmlKac(b.ad)}” paylaşımı sahibi tarafından kapatıldı.`);
    if (b.durum !== "gecerli") return sayfa(410, "Dosya artık yok", "Bu bağlantıya ait dosya kaldırılmış.");
    const onizlenebilir = /^image\/(png|jpeg|gif|webp|avif)$/.test(b.mime || "") || b.mime === "application/pdf";
    const satirlar = [["Dosya adı", b.dosya_ad], ["Tür", turEtiketi(b.mime)], ["Boyut", boyutYaz(b.boyut)], ["Paylaşım tarihi", tarihYaz(b.olusturma)], ["Geçerlilik", b.bitis ? `${tarihYaz(b.bitis)} tarihine kadar` : "Süresiz"]];
    const riskliDosya = uzantiRiskli(b.dosya_ad);
    const html = `<div class="ikon" aria-hidden="true">${/^image\//.test(b.mime || "") ? "🖼️" : b.mime === "application/pdf" ? "📕" : "📄"}</div><h1>${htmlKac(b.ad)}</h1>` +
      (b.aciklama ? `<p class="acik">${htmlKac(b.aciklama)}</p>` : "") +
      `<dl>${satirlar.map(([k, v]) => `<dt>${htmlKac(k)}</dt><dd>${htmlKac(v)}</dd>`).join("")}</dl>` +
      (riskliDosya ? `<p class="acik">⚠️ Bu dosya türü çalıştırılabilir olabilir. Yalnızca göndereni tanıyorsan ve güveniyorsan aç.</p>` : "") +
      `<div class="dugmeler"><a class="dugme" href="?indir=1" rel="nofollow">⬇ İndir</a>${onizlenebilir ? '<a class="dugme ikincil" href="?o=1" rel="nofollow">👁 Önizle</a>' : ""}</div>`;
    return bilgiSayfasi(200, { baslik: `${b.ad} · İndir`, html });
  }

  /* 2) İNDİRME / ÖNİZLEME: geçerliliği DB doğrular, sayaç artar, kısa ömürlü imzalı R2 adresine 302. */
  let satir;
  try { satir = await bgCoz(env, slug); } catch { return sayfa(502, "Geçici sorun", "Bağlantı şu an doğrulanamadı. Biraz sonra tekrar dene."); }
  if (!satir || satir.durum === "yok") return sayfa(404, "Bağlantı bulunamadı", "Bu paylaşım bağlantısı yok ya da silinmiş.");
  if (satir.durum === "doldu") return sayfa(410, "Bağlantının süresi doldu", "Bu paylaşım bağlantısının geçerlilik süresi bitti. Dosyayı sana gönderen kişiden yeni bir bağlantı iste.");
  if (satir.durum === "iptal") return sayfa(410, "Bağlantı iptal edildi", "Bu paylaşım bağlantısı sahibi tarafından kapatıldı.");
  if (satir.durum !== "gecerli" || !satir.r2_key) return sayfa(410, "Dosya artık yok", "Bu bağlantıya ait dosya kaldırılmış.");
  try { await kotaRezerve(env, "B", 1); } catch (e) { return sayfa(429, "Şimdilik açılamıyor", "Sitenin aylık dosya erişim kotası doldu. Daha sonra tekrar dene."); }
  const inline = u.searchParams.get("o") === "1" && (/^image\/(png|jpeg|gif|webp|avif)$/.test(satir.mime || "") || satir.mime === "application/pdf");
  const url = await presign(env, { method: "GET", key: satir.r2_key, saniye: INDIRME_SURESI, ekSorgu: {
    "response-content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${rfc3986(satir.ad)}`,
    "response-content-type": satir.mime || "application/octet-stream" } });
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" } });
}

/* ------------------- Yazı medyası: /m/<yazi>/<dosya> ve /medya-durum (0128) ------------------- */
let MEDYA_AYAR = { t: 0, v: { acik: true, gorsel_otomatik: true } };
async function medyaAyar(env) {                                   // 60 sn bellek önbelleği: her görsel için DB sorgusu yok
  if (Date.now() - MEDYA_AYAR.t < 60000) return MEDYA_AYAR.v;
  try { let v = await rpc(env, "r2_medya_ayar_oku", {}); if (Array.isArray(v)) v = v[0]; if (v && typeof v === "object") MEDYA_AYAR = { t: Date.now(), v: { acik: v.acik !== false, gorsel_otomatik: v.gorsel_otomatik !== false } }; } catch { MEDYA_AYAR.t = Date.now() - 50000; }
  return MEDYA_AYAR.v;
}
function medyaDurumYaniti(ayar) {
  return new Response(JSON.stringify(ayar), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=60" } });
}
async function medyaIstegi(env, istek) {
  const u = new URL(istek.url);
  const parca = u.pathname.slice(3).split("/").map((x) => { try { return decodeURIComponent(x); } catch { return ""; } });
  const [yazi, ad] = parca;
  if (parca.length !== 2 || !/^[a-z0-9][a-z0-9-]{0,119}$/.test(yazi || "") || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/.test(ad || "")) return sayfa(404, "Dosya bulunamadı", "Bu medya adresi geçerli değil.");
  const ayar = await medyaAyar(env);
  const hedefTur = istek.headers.get("Sec-Fetch-Dest") || "";                 // "document" = kullanıcı adrese tıkladı/girdi; "image" = <img>
  const sayfaIstegi = hedefTur === "document" && u.searchParams.get("indir") !== "1" && u.searchParams.get("o") !== "1";
  if (!ayar.acik) {
    if (sayfaIstegi) return sayfa(503, "Medya geçici olarak kapalı", "Bu dosyaya şu an erişilemiyor. Daha sonra tekrar dene.");
    return new Response("Medya geçici olarak kapalı.", { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "3600", "Content-Type": "text/plain; charset=utf-8" } });
  }
  let satir;
  try { satir = (await rpc(env, "r2_medya_coz", { p_yazi: yazi, p_ad: ad }))?.[0]; } catch { return new Response("Geçici sorun.", { status: 502, headers: { "Cache-Control": "no-store" } }); }
  if (!satir?.r2_key) return sayfa(404, "Dosya bulunamadı", "Bu dosya yok ya da kaldırılmış.");
  // satır içi gösterilebilir türler: görsel, PDF, ses, video (medya türleri güvenlidir; çalıştırılabilir içerik asla buraya girmez)
  const satirIci = /^image\/(png|jpeg|gif|webp|avif)$/.test(satir.mime || "") || satir.mime === "application/pdf" || /^(audio|video)\//.test(satir.mime || "");

  /* 1) Adrese doğrudan gidildiyse: DOSYA BİLGİ SAYFASI (ad, tür, boyut, tarih + İndir / Önizle). R2'ye istek yok, kota harcanmaz. */
  if (sayfaIstegi) {
    const gorsel = /^image\//.test(satir.mime || "") && satirIci, ses = /^audio\//.test(satir.mime || ""), video = /^video\//.test(satir.mime || ""), riskliDosya = uzantiRiskli(satir.ad);
    const satirlar = [["Dosya adı", satir.ad], ["Tür", turEtiketi(satir.mime)], ["Boyut", boyutYaz(satir.boyut)], ["Yüklenme", tarihYaz(satir.yuklenme)]];
    const html = (gorsel ? '<img class="onizleme" src="?o=1" alt="Önizleme" loading="lazy">' : ses ? '<audio controls preload="none" src="?o=1" class="oynatici"></audio>' : video ? '<video controls preload="none" playsinline src="?o=1" class="oynatici"></video>' : `<div class="ikon" aria-hidden="true">${satir.mime === "application/pdf" ? "📕" : "📄"}</div>`) +
      `<h1>${htmlKac(satir.ad)}</h1>` +
      (riskliDosya ? '<p class="acik">⚠️ Bu dosya türü çalıştırılabilir olabilir. Yalnızca kaynağa güveniyorsan aç.</p>' : "") +
      `<dl>${satirlar.map(([k, v]) => `<dt>${htmlKac(k)}</dt><dd>${htmlKac(v)}</dd>`).join("")}</dl>` +
      `<div class="dugmeler"><a class="dugme" href="?indir=1" rel="nofollow">⬇ İndir</a>${satirIci ? '<a class="dugme ikincil" href="?o=1" rel="nofollow">👁 Aç / Önizle</a>' : ""}</div>`;
    return new Response(`<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${htmlKac(satir.ad)} · İndir</title><style>${BILGI_CSS}.oynatici{width:100%;margin:0 0 .6rem}.onizleme{max-width:100%;max-height:18rem;border-radius:12px;display:block;margin:0 auto .6rem;background:#fff}</style><body><main class="kart">${html}<p class="alt">Bu dosya bir yazıya/projeye eklidir; bağlantıya sahip olan herkes indirebilir.</p></main></body></html>`,
      { status: 200, headers: { ...BILGI_BASLIK, "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https: data:; media-src 'self' https:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" } });
  }

  /* 2) Gömülü kullanım (<img>) ya da ?indir=1 / ?o=1: kota düş, imzalı R2 adresine 302. */
  try { await kotaRezerve(env, "B", 1); } catch { return new Response("Kota dolu.", { status: 429, headers: { "Cache-Control": "no-store" } }); }
  const inline = satirIci && u.searchParams.get("indir") !== "1";
  const adres = await presign(env, { method: "GET", key: satir.r2_key, saniye: INDIRME_SURESI, ekSorgu: {
    "response-content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${rfc3986(satir.ad)}`,
    "response-content-type": satir.mime || "application/octet-stream" } });
  // ?b=1 (yalnızca PDF): evrensel PDF okuyucu baytları CORS ile okuyabilsin diye Worker, imzalı adresten akıtır
  // (R2 kovasına ayrıca CORS gerekmez; kota yukarıda zaten bir kez düşüldü). Yalnızca izinli site kökenlerine yanıt verir.
  if (u.searchParams.get("b") === "1" && satir.mime === "application/pdf") {
    const orijin = istek.headers.get("Origin") || "";
    if (!IZINLI_ORIGINLER.has(orijin)) return new Response("Yasak.", { status: 403, headers: { "Cache-Control": "no-store" } });
    const r = await fetch(adres);
    if (!r.ok) return new Response("Dosya alınamadı.", { status: 502, headers: { "Cache-Control": "no-store" } });
    return new Response(r.body, { status: 200, headers: {
      "Content-Type": "application/pdf", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox",
      "Access-Control-Allow-Origin": orijin, "Vary": "Origin", "Cache-Control": "private, max-age=240", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" } });
  }
  return new Response(null, { status: 302, headers: { Location: adres, "Cache-Control": "private, max-age=240", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" } });
}


/* ------------------- PROFİL + CV DOSYALARI (0194): public/ ve private/ önekleri, GitHub'a/Supabase Storage'a hiçbir şey yazılmaz -------------------
 * R2 anahtarları (Tur 8 klasör yapısı): public/profil/belgeler/<kayit>/<ad> · private/profil/belgeler/<kayit>/<ad> · public/cv/<ad> · private/cv/<ad>.
 * (Eski düzen public|private/profil/<kayit>/<ad> okuma/taşıma/silmede GERİYE DÖNÜK desteklenir; dosyalar dokunulunca yeni klasöre taşınır.)
 * Herkese açık okuma (GET /p/<kayit>/<ad>, GET /cv) her istekte DB'den doğrulanır: sayfa açık + bölüm açık + klasör açık + kayıt is_public (profil_dosya_coz)
 * ya da cv_ayar.kaynak='r2' ve r2_durum='public' (cv_dosya_coz). Yanıtlar önbelleğe alınmaz (no-store). Yönetim uçları /profil/* JWT + yetki ister. */
const PF_ID_RE = /^[a-z0-9]{6,40}$/;
const PF_AD_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/;
const PF_MAX = 100 * 1024 * 1024;
const PF_TUR = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif" };
const pfUz = (ad) => String(ad).toLowerCase().split(".").pop();
const pfTur = (ad) => PF_TUR[pfUz(ad)] || "application/octet-stream";
function pfAnahtar(alan, kayit, ad, gor) {
  if (gor !== "public" && gor !== "private") throw new HttpHata(400, "Geçersiz görünürlük.");
  if (!PF_AD_RE.test(ad || "")) throw new HttpHata(400, "Geçersiz dosya adı.");
  if (alan === "cv") return `${gor}/cv/${ad}`;
  if (alan !== "profil" || !PF_ID_RE.test(kayit || "")) throw new HttpHata(400, "Geçersiz kayıt.");
  return `${gor}/profil/belgeler/${kayit}/${ad}`;
}
const pfEskiAnahtar = (gor, kayit, ad) => `${gor}/profil/${kayit}/${ad}`;   // Tur 8 öncesi düzen (yalnızca geriye dönük okuma/taşıma/silme)
async function pfYetki(env, uid, alan) {
  const ok = await rpc(env, alan === "cv" ? "cv_yetkili_uid" : "profil_yetkili_uid", { p_uid: uid });
  if (ok !== true) throw new HttpHata(403, "Bu işlem için yetkin yok.");
}
/* Herkese açık dosya kararı D1'deki kayıtlardan (veri-api-worker ile AYNI `icerik` veritabanı). ICERIK_DB yoksa ya da kayıtlar henüz
 * D1'e kopyalanmadıysa Supabase işlevine sorulur; 0217 o işlevleri kapattığı için eski (bayat) kayıtlarla dosya sunulmaz. */
async function pfD1Hazir(env) {
  if (!env.ICERIK_DB) return false;
  try { return !!(await env.ICERIK_DB.prepare("SELECT 1 AS v FROM profil_durum WHERE ad = 'tasindi'").first()); }
  catch (h) { if (/no such table/i.test(String(h?.message))) return false; throw h; }
}
const pfJson = (m) => { try { return JSON.parse(m) || {}; } catch { return {}; } };
const pfAyarD1 = async (env, ad) => pfJson((await env.ICERIK_DB.prepare("SELECT veri FROM profil_ayar_d1 WHERE ad = ?").bind(ad).first())?.veri);
async function pfCvCoz(env) {
  if (!(await pfD1Hazir(env))) return (await rpc(env, "cv_dosya_coz", {}))?.[0];
  const c = await pfAyarD1(env, "cv");
  return c.kaynak === "r2" && c.r2_durum === "public" && c.r2_ad ? { anahtar: `public/cv/${c.r2_ad}`, ad: c.r2_ad } : null;
}
async function pfDosyaCoz(env, kayit, ad) {
  if (!(await pfD1Hazir(env))) return (await rpc(env, "profil_dosya_coz", { p_kayit: kayit, p_ad: ad })) || "";
  const k = await env.ICERIK_DB.prepare("SELECT veri FROM profil_kayitlari WHERE id = ? AND tur = 'oge' AND bolum = 'belgeler' AND is_public = 1").bind(kayit).first();
  if (!k) return "";
  const a = await pfAyarD1(env, "profil"), veri = pfJson(k.veri);
  if (a.sayfa_acik !== true || a.belgeler_acik !== true || !(veri.dosyalar || []).some((d) => d?.ad === ad)) return "";
  if (veri.klasor && !(await env.ICERIK_DB.prepare("SELECT 1 AS v FROM profil_kayitlari WHERE id = ? AND tur = 'klasor' AND is_public = 1").bind(veri.klasor).first())) return "";
  return `public/profil/belgeler/${kayit}/${ad}`;
}
async function pfHerkeseAcik(env, istek, yol) {
  const u = new URL(istek.url), origin = istek.headers.get("Origin") || "";
  const cors = IZINLI_ORIGINLER.has(origin) ? { "Access-Control-Allow-Origin": origin, "Vary": "Origin" } : {};
  const yok = (d, m) => new Response(m, { status: d, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store, must-revalidate", "X-Robots-Tag": "noindex, nofollow", ...cors } });
  let anahtar = "", ad = "";
  try {
    if (yol === "/cv") { const r = await pfCvCoz(env); anahtar = r?.anahtar || ""; ad = r?.ad || ""; }
    else {
      const [kayit, dosya] = yol.slice(3).split("/").map((x) => { try { return decodeURIComponent(x); } catch { return ""; } });
      if (!PF_ID_RE.test(kayit || "") || !PF_AD_RE.test(dosya || "")) return yok(404, "Bulunamadı.");
      anahtar = await pfDosyaCoz(env, kayit, dosya); ad = dosya;
    }
  } catch { return yok(502, "Geçici sorun."); }
  if (!anahtar) return yok(404, "Bulunamadı.");
  try { await kotaRezerve(env, "B", 1); } catch { return yok(429, "Kota dolu."); }
  let nesne = await env.MY_R2_BUCKET.get(anahtar);
  if (!nesne && anahtar.startsWith("public/profil/belgeler/")) nesne = await env.MY_R2_BUCKET.get(anahtar.replace("public/profil/belgeler/", "public/profil/"));   // eski düzen
  // Veritabanı "herkese açık" diyor ama dosya özel önekte kalmışsa (eski kaydetme hatası) yine sun. Yetki kararını yukarıdaki *_dosya_coz verdi.
  if (!nesne && anahtar.startsWith("public/")) {
    const ozel = anahtar.replace(/^public\//, "private/");
    nesne = await env.MY_R2_BUCKET.get(ozel) || (ozel.startsWith("private/profil/belgeler/") ? await env.MY_R2_BUCKET.get(ozel.replace("private/profil/belgeler/", "private/profil/")) : null);
  }
  if (!nesne) return yok(404, "Bulunamadı.");
  const tur = pfTur(ad), gomulebilir = tur !== "application/octet-stream" && u.searchParams.get("indir") !== "1";
  return new Response(nesne.body, { status: 200, headers: {
    "Content-Type": tur, "Content-Disposition": `${gomulebilir ? "inline" : "attachment"}; filename*=UTF-8''${rfc3986(ad)}`,
    "Cache-Control": "no-store, must-revalidate", "X-Content-Type-Options": "nosniff", ...(gomulebilir && tur !== "application/pdf" ? { "Content-Security-Policy": "sandbox" } : {}),
    "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer", ...cors } });
}
async function pfYukleBaslat(env, uid, g) {
  await pfYetki(env, uid, g.alan);
  const boyut = Number(g.boyut);
  if (!Number.isInteger(boyut) || boyut < 1 || boyut > PF_MAX) throw new HttpHata(413, "Dosya boyutu 1 bayt ile 100 MB arasında olmalı.");
  if (uzantiRiskli(g.ad || "")) throw new HttpHata(415, "Bu dosya türü (çalıştırılabilir/betik) yüklenemez.");
  const key = pfAnahtar(g.alan, g.kayit, g.ad, g.gorunurluk), mime = pfTur(g.ad);
  await kotaRezerve(env, "A", 1);
  const url = await presign(env, { method: "PUT", key, saniye: YUKLEME_SURESI, imzaliBasliklar: { "content-type": mime } });
  return { url, basliklar: { "Content-Type": mime }, anahtar: key };
}
async function pfTasi(env, uid, g) {
  await pfYetki(env, uid, g.alan);
  const hedef = g.hedef === "public" ? "public" : "private", kaynak = hedef === "public" ? "private" : "public";
  const k = pfAnahtar(g.alan, g.kayit, g.ad, kaynak), h = pfAnahtar(g.alan, g.kayit, g.ad, hedef);
  await kotaRezerve(env, "B", 1); await kotaRezerve(env, "A", 1);
  let kAktif = k, nesne = await env.MY_R2_BUCKET.get(k);
  if (!nesne && g.alan === "profil") { kAktif = pfEskiAnahtar(kaynak, g.kayit, g.ad); nesne = await env.MY_R2_BUCKET.get(kAktif); }
  if (!nesne) { if (await env.MY_R2_BUCKET.head(h)) return { tamam: true, tasindi: false }; throw new HttpHata(404, "Dosya bulunamadı."); }
  await env.MY_R2_BUCKET.put(h, nesne.body, { httpMetadata: { contentType: pfTur(g.ad) } });
  await env.MY_R2_BUCKET.delete(kAktif);                       // eski önek ANINDA silinir → eski herkese açık adres 404 verir
  return { tamam: true, tasindi: true };
}
async function pfSil(env, uid, g) {
  await pfYetki(env, uid, g.alan);
  const anahtarlar = [];
  if (g.ad) for (const gor of ["public", "private"]) { anahtarlar.push(pfAnahtar(g.alan, g.kayit, g.ad, gor)); if (g.alan === "profil") anahtarlar.push(pfEskiAnahtar(gor, g.kayit, g.ad)); }
  else {
    if (g.alan === "profil" && !PF_ID_RE.test(g.kayit || "")) throw new HttpHata(400, "Geçersiz kayıt.");
    for (const gor of ["public", "private"]) {
      for (const onek of g.alan === "cv" ? [`${gor}/cv/`] : [`${gor}/profil/belgeler/${g.kayit}/`, `${gor}/profil/${g.kayit}/`]) {   // yeni + eski düzen: belge silinince KLASÖRÜ de gider
        let imlec; do { const l = await env.MY_R2_BUCKET.list({ prefix: onek, cursor: imlec, limit: 1000 }); l.objects.forEach((o) => anahtarlar.push(o.key)); imlec = l.truncated ? l.cursor : undefined; } while (imlec);
      }
    }
  }
  for (let i = 0; i < anahtarlar.length; i += 1000) await env.MY_R2_BUCKET.delete(anahtarlar.slice(i, i + 1000));
  return { tamam: true, silinen: anahtarlar.length };
}
async function pfIndir(env, uid, g) {
  await pfYetki(env, uid, g.alan);
  let key = null, ad = g.ad;
  for (const gor of ["private", "public"]) {
    const adaylar = [pfAnahtar(g.alan, g.kayit, g.ad, gor), ...(g.alan === "profil" ? [pfEskiAnahtar(gor, g.kayit, g.ad)] : [])];
    for (const k of adaylar) if (await env.MY_R2_BUCKET.head(k)) { key = k; break; }
    if (key) break;
  }
  if (!key) throw new HttpHata(404, "Dosya bulunamadı.");
  await kotaRezerve(env, "B", 1);
  const url = await presign(env, { method: "GET", key, saniye: 120, ekSorgu: {
    "response-content-disposition": `${g.satir_ici === false ? "attachment" : "inline"}; filename*=UTF-8''${rfc3986(ad)}`, "response-content-type": pfTur(ad) } });
  return { url };
}

/** Yönetim: R2'deki profil klasör ağacı (public/private › profil › belgeler › <kayıt> › dosyalar). Yalnızca yetkili. */
async function pfKlasorler(env, uid) {
  await pfYetki(env, uid, "profil");
  await kotaRezerve(env, "B", 1);
  const kayitlar = new Map();
  for (const gor of ["public", "private"]) {
    for (const onek of [`${gor}/profil/belgeler/`, `${gor}/profil/`]) {
      let imlec; do {
        const l = await env.MY_R2_BUCKET.list({ prefix: onek, cursor: imlec, limit: 1000 });
        for (const o of l.objects) {
          const parca = o.key.slice(onek.length).split("/");
          if (onek === `${gor}/profil/` && (parca[0] === "belgeler" || parca.length < 2)) continue;     // eski düzen: <kayıt>/<ad>
          const [kayit, ...gerisi] = parca; if (!kayit || !gerisi.length) continue;
          const ad = gerisi.join("/");
          if (!kayitlar.has(kayit)) kayitlar.set(kayit, { kayit, dosyalar: [] });
          kayitlar.get(kayit).dosyalar.push({ ad, boyut: o.size, gorunurluk: gor, anahtar: o.key, eski_duzen: onek === `${gor}/profil/` });
        }
        imlec = l.truncated ? l.cursor : undefined;
      } while (imlec);
    }
  }
  return { kok: "profil/belgeler/", klasorler: [...kayitlar.values()] };
}
/** Yönetim: belge klasörü içinde boş ALT KLASÖR oluşturur (R2'de gerçek klasör yoktur; .klasor işaret nesnesi konur, listede görünür). */
async function pfAltKlasor(env, uid, g) {
  await pfYetki(env, uid, "profil");
  if (!PF_ID_RE.test(g.kayit || "") || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/.test(g.alt || "")) throw new HttpHata(400, "Geçersiz kayıt ya da alt klasör adı (harf, rakam, - _).");
  await kotaRezerve(env, "A", 1);
  await env.MY_R2_BUCKET.put(`private/profil/belgeler/${g.kayit}/${g.alt}/.klasor`, new Uint8Array(0), { httpMetadata: { contentType: "application/octet-stream" } });
  return { tamam: true };
}
/** Yönetim: tek bir R2 anahtarını (yalnızca profil/ altında) sil — klasör yöneticisinden. */
async function pfAnahtarSil(env, uid, g) {
  await pfYetki(env, uid, "profil");
  const k = String(g.anahtar || "");
  if (!/^(public|private)\/profil\/(belgeler\/)?[a-z0-9]{6,40}\/[A-Za-z0-9._\/-]{1,200}$/.test(k) || k.includes("..")) throw new HttpHata(400, "Geçersiz anahtar.");
  await env.MY_R2_BUCKET.delete(k);
  return { tamam: true };
}

/* --------------------------------- giriş --------------------------------- */
const ASIL_ISLEYICI = {
  async fetch(istek, env) {
    const origin = istek.headers.get("Origin") || "";
    const _yol0 = new URL(istek.url).pathname;
    if (istek.method === "GET" && _yol0.startsWith("/d/")) return herkeseAcikBaglanti(env, istek);
    if (istek.method === "GET" && _yol0.startsWith("/m/")) return medyaIstegi(env, istek);
    if (istek.method === "GET" && (_yol0.startsWith("/p/") || _yol0 === "/cv")) return pfHerkeseAcik(env, istek, _yol0);
    if (istek.method === "GET" && _yol0 === "/medya-durum") return medyaDurumYaniti(await medyaAyar(env));
    if (istek.method === "OPTIONS") {
      return IZINLI_ORIGINLER.has(origin)
        ? new Response(null, { status: 204, headers: corsBasliklari(origin) })
        : new Response(null, { status: 403 });
    }
    if (!IZINLI_ORIGINLER.has(origin)) return json({ hata: "İzin verilmeyen kaynak." }, 403, "null");

    try {
      const yol = new URL(istek.url).pathname;
      const uid = await jwtDogrula(env, istek);

      if (istek.method === "GET" && yol === "/kasa-anahtari") return json(await kasaAnahtari(env, uid), 200, origin);
      if (istek.method !== "POST") throw new HttpHata(405, "Yöntem desteklenmiyor.");

      const ct = istek.headers.get("Content-Type") || "";
      if (!ct.includes("application/json")) throw new HttpHata(415, "JSON bekleniyor.");
      const govde = await istek.json().catch(() => { throw new HttpHata(400, "Geçersiz JSON."); });

      if (yol.startsWith("/baglanti/")) return json({ veri: await bgIslem(env, istek, uid, yol.slice(10), govde || {}) }, 200, origin);

      switch (yol) {
        case "/yukle-baslat": return json(await yukleBaslat(env, uid, govde), 200, origin);
        case "/yukle-bitir":  return json(await yukleBitir(env, uid, govde), 200, origin);
        case "/indir":        return json(await indir(env, uid, govde), 200, origin);
        case "/ozel-indir":   return json(await ozelIndir(env, uid, govde), 200, origin);
        case "/sil":          return json(await sil(env, uid, govde), 200, origin);
        case "/profil/yukle-baslat": return json(await pfYukleBaslat(env, uid, govde), 200, origin);
        case "/profil/tasi":  return json(await pfTasi(env, uid, govde), 200, origin);
        case "/profil/sil":   return json(await pfSil(env, uid, govde), 200, origin);
        case "/profil/indir": return json(await pfIndir(env, uid, govde), 200, origin);
        case "/profil/klasorler": return json(await pfKlasorler(env, uid), 200, origin);
        case "/profil/alt-klasor": return json(await pfAltKlasor(env, uid, govde), 200, origin);
        case "/profil/anahtar-sil": return json(await pfAnahtarSil(env, uid, govde), 200, origin);
        default: throw new HttpHata(404, "Bulunamadı.");
      }
    } catch (e) {
      if (e instanceof HttpHata) return json({ hata: e.message }, e.durum, origin);
      console.error("r2_arsiv_worker:", e);
      return json({ hata: "Beklenmeyen sunucu hatası." }, 500, origin);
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
const WK_AD = "r2-arsiv-worker";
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
  if (istek.method !== "POST") return null;
  const yol = kmYol(istek);
  if (yol.startsWith("/baglanti/")) return BG_OKUMA.has(yol.slice(10)) ? null : "yonetim";   // Supabase'teki bağlantı tablolarının kilit alanı
  return ["/indir", "/ozel-indir", "/profil/indir", "/profil/klasorler"].includes(yol) ? null : "dosyalar";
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
      for (const ad of ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'ACCOUNT_ID', 'BUCKET_NAME', 'E2EE_KASA_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'ICERIK_DB']) secretlar[ad] = !!env[ad];
      return new Response(JSON.stringify({ ok: true, ad: "r2-arsiv-worker", kapali: await wkKapaliMi(env), secretlar }), {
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
