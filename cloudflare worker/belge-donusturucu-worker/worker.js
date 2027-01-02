/**
 * belge_donusturucu_worker/worker.js — Sunum/Belge dönüştürme için ince, KAYIT TUTMAYAN aracı (LibreOffice, açık kaynak).
 *
 * Neden: eski .ppt ikili biçimi tarayıcıda yalnızca düz metne indirgenebilir (tasarım, resim, şekil kaybolur). LibreOffice sunumu
 * gerçekten açıp pptx/pdf olarak yeniden yazar → slayt sayfaları, şekiller, resimler, yazı tipleri, tablolar korunur.
 * Cloudflare Worker LibreOffice çalıştıramaz; bu yüzden dosya, ÜCRETSİZ Hugging Face Space'teki /belge uç noktasına iletilir
 * (aynı Space: cloudflare worker/medya_indirici_worker/ytdlp-hf-space). Worker yalnızca kapı bekçisidir: oturum + yetki + kota + boyut.
 *
 * Uç nokta:  POST /donustur?hedef=<biçim>&ad=dosya.<uzantı>  (Word/Excel/PowerPoint/OpenDocument/RTF/HTML/TXT/CSV/PDF)  ·  GET /saglik  ·  POST /temizle     (Authorization: Bearer <Supabase JWT>; gövde = ham dosya, en çok 55 MB)
 *   Yetki: donusturucu_yetkisi_var_mi()  ·  Kota: medya_kota_durumu('belge_donustur') önce, başarıdan sonra medya_kota_harca (iade yok).
 *   Yanıt: dönüştürülmüş dosya baytları (200) | {hata} (4xx/5xx)
 *
 * GİZLİLİK: Dosya Worker'da saklanmaz/okunmaz (akış olarak geçer); Space'te yalnızca işlem süresince geçici klasördedir ve hemen silinir.
 *   Hiçbir günlük (console.log) yoktur. Dönüştürme yalnızca kullanıcı AÇIKÇA onay verdiğinde (arayüzde) yapılır.
 *
 * Secret/Var:  SUPABASE_URL, SUPABASE_ANON_KEY (Publishable key: sb_publishable_…)  ·  BELGE_API_URL (örn. https://kullanici-space.hf.space)  ·  BELGE_API_KEY (Space'teki API_KEY ile aynı)
 *              BELGE_ORIGINLERI (isteğe bağlı, virgüllü ek origin listesi)  ·  META_MAX_MB (isteğe bağlı, derin metadata temizliği için dosya sınırı, varsayılan 150)
 */
const VARSAYILAN_ORIGINLER = ["https://abdullah-eymen-asru.github.io", "https://abdullah-eymen-asru.pages.dev", "http://127.0.0.1:5500", "http://localhost:5500"];
const MAX_BAYT = 55 * 1024 * 1024;
// Space'teki (ytdlp-hf-space/app.py) aile/hedef tablosuyla AYNI olmalı.
const YAZI = new Set(["doc", "docx", "odt", "rtf", "txt", "html", "htm"]);
const TABLO = new Set(["xls", "xlsx", "ods", "csv"]);
const SUNUM = new Set(["ppt", "pps", "pot", "pptx", "ppsx", "potx", "odp"]);
const HEDEF_TABLOSU = {
  yazi: ["pdf", "docx", "doc", "odt", "rtf", "txt", "html"], tablo: ["pdf", "xlsx", "xls", "ods", "csv", "html"],
  sunum: ["pdf", "pptx", "ppt", "odp"], pdf: ["docx", "odt", "rtf", "html", "pptx", "odp"],
};
const aile = (uz) => (YAZI.has(uz) ? "yazi" : TABLO.has(uz) ? "tablo" : SUNUM.has(uz) ? "sunum" : uz === "pdf" ? "pdf" : null);
const ARAC = "belge_donustur";

class HttpHata extends Error { constructor(kod, mesaj) { super(mesaj); this.kod = kod; } }
const izinliOrigin = (env, o) => !!o && (VARSAYILAN_ORIGINLER.includes(o) || String(env.BELGE_ORIGINLERI || "").split(",").map((s) => s.trim()).includes(o));
const cors = (o) => ({ "Access-Control-Allow-Origin": o, "Vary": "Origin", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "600" });
const json = (veri, durum, o) => new Response(JSON.stringify(veri), { status: durum, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(o ? cors(o) : {}) } });

async function rpc(env, auth, ad, govde) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${ad}`, { method: "POST", headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: auth, "Content-Type": "application/json" }, body: JSON.stringify(govde || {}) });
  if (r.status === 401) throw new HttpHata(401, "Oturum geçersiz veya süresi dolmuş.");
  return r;
}

/** Çoklu uç sağlık denemesi: /saglik, /health, /healthz, / sırayla; ilk "ayakta" yanıtta durur. denemeler[] ve neden_kodu döner (Sistem Durumu akıllı teşhisi için). */
async function cokluSaglik(taban, yollar = ["/saglik", "/health", "/healthz", "/"], ms = 40000) {
  const denemeler = []; const t0 = Date.now(); let json = null;
  for (const y of yollar) {
    const t1 = Date.now();
    try {
      const r = await fetch(`${taban}${y}`, { signal: AbortSignal.timeout(ms), headers: { Accept: "application/json" } });
      denemeler.push({ yol: y, durum: r.status, ms: Date.now() - t1 });
      if (r.ok) { json = await r.json().catch(() => null); return { ulasilabilir: true, ms: Date.now() - t0, denemeler, json, neden_kodu: y === "/saglik" ? "ok" : "saglik_ucu_yok_ama_ayakta" }; }
    } catch (e) { denemeler.push({ yol: y, durum: 0, ms: Date.now() - t1, hata: e?.name === "TimeoutError" ? "zaman_asimi" : "ag" }); }
  }
  const ayakta = denemeler.some((d) => d.durum > 0 && d.durum < 500);   // 404/401/403: sunucu ayakta, yalnızca bu uç yok/yetkili
  const sonHata = denemeler[denemeler.length - 1]?.hata;
  return { ulasilabilir: ayakta, ms: Date.now() - t0, denemeler, json, neden_kodu: ayakta ? "saglik_ucu_yok_ama_ayakta" : sonHata === "zaman_asimi" ? "zaman_asimi" : denemeler.some((d) => d.durum >= 500) ? "sunucu_hatasi" : "dns_ag" };
}

const UYANDIR_SON = new Map();

async function kmAlan(istek) {
  return istek.method === "OPTIONS" ? null : "araclar";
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
  async fetch(istek, env) {
    if (await kmEngelli(istek, env)) {
      const o = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ hata: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", error: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", message: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", code: "42501", kilit: true }), {
        status: 503,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(/^(https:\/\/abdullah-eymen-asru\.(github\.io|pages\.dev)|http:\/\/localhost(:\d+)?)$/.test(o) ? { "Access-Control-Allow-Origin": o, Vary: "Origin" } : {}) },
      });
    }
    const origin = istek.headers.get("Origin") || "";
    const yol = new URL(istek.url).pathname.replace(/\/+$/, "") || "/";
    if (istek.method === "OPTIONS") return izinliOrigin(env, origin) ? new Response(null, { status: 204, headers: cors(origin) }) : new Response(null, { status: 403 });
    if (!izinliOrigin(env, origin)) return json({ hata: "Bu kaynak için izin yok." }, 403);
    try {
      const auth = istek.headers.get("Authorization") || "";
      const yapilandirildi = env.SUPABASE_URL && env.SUPABASE_ANON_KEY && env.BELGE_API_URL && env.BELGE_API_KEY;
      // GET /saglik : YALNIZCA Admin / Site Sahibi (sınama Render'ı uyandırır; diğer üyeler gereksiz yere uyandıramasın); sunucunun hazır olup olmadığını ve yeteneklerini (LibreOffice vb.) döndürür. Gizli değer yok.
      if (istek.method === "GET" && yol === "/saglik") {
        if (!auth.startsWith("Bearer ")) throw new HttpHata(401, "Oturum gerekli.");
        if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) throw new HttpHata(503, "Worker yapılandırması eksik.");
        const yr = await rpc(env, auth, "is_admin_or_owner_gorebilir");
        const yk = yr.ok ? await yr.json().catch(() => null) : null;
        if (yk !== true) throw new HttpHata(403, "Bu sınama yalnızca Admin ve Site Sahibi içindir.");
        const secretlar = Object.fromEntries(["BELGE_API_URL", "BELGE_API_KEY", "SUPABASE_URL", "SUPABASE_ANON_KEY"].map((a) => [a, !!env[a]]));   // yalnızca VAR/YOK
        if (!yapilandirildi) return json({ yapilandirildi: false, secretlar }, 200, origin);
        const t0 = Date.now();
        const c = await cokluSaglik(new URL(env.BELGE_API_URL).origin);
        return json({ yapilandirildi: true, secretlar, ulasilabilir: c.ulasilabilir, ms: Date.now() - t0, soffice: !!c.json?.soffice, denemeler: c.denemeler, neden_kodu: c.neden_kodu, neden: c.ulasilabilir ? null : c.neden_kodu }, 200, origin);
      }
      // POST /uyandir : "Sunucuyu uyandır" — YALNIZCA oturumlu + 'sunucu_uyandir' özelliği açık roller (Yetki Ayarları › Özellikler). Veri taşımaz; yalnızca sağlık ucunu yoklar.
      if (istek.method === "POST" && yol === "/uyandir") {
        if (!auth.startsWith("Bearer ")) throw new HttpHata(401, "Oturum gerekli.");
        if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) throw new HttpHata(503, "Worker yapılandırması eksik.");
        const yr = await rpc(env, auth, "arac_yetkisi_var_mi", { p_arac: "sunucu_uyandir" });
        if (!yr.ok) throw new HttpHata(502, "Yetki doğrulanamadı.");
        if ((await yr.json().catch(() => false)) !== true) throw new HttpHata(403, "Sunucuyu uyandırma yetkin yok (Yetki Ayarları › Özellikler).");
        const SUNUCU = env.BELGE_API_URL;
        if (!SUNUCU) throw new HttpHata(503, "Sunucu yapılandırılmamış.");
        // İstek sınırı: aynı oturum 15 sn içinde tekrar yoklarsa son sonuç döner (isolate belleği; kaba ama yeterli kötüye kullanım freni).
        const anahtar = auth.slice(-24), simdi = Date.now(), o = UYANDIR_SON.get(anahtar);
        if (o && simdi - o.t < 15000) return json({ ...o.s, onbellek: true }, 200, origin);
        const t0 = Date.now();
        const c = await cokluSaglik(new URL(SUNUCU).origin, ["/saglik", "/health", "/healthz", "/"], 55000);
        const s = { ok: true, hazir: c.ulasilabilir, ms: Date.now() - t0, neden_kodu: c.neden_kodu, yetenek: { ffmpeg: !!c.json?.ffmpeg, deno: !!c.json?.deno, soffice: !!c.json?.soffice } };
        if (UYANDIR_SON.size > 200) UYANDIR_SON.clear();
        UYANDIR_SON.set(anahtar, { t: simdi, s });
        return json(s, 200, origin);
      }
      // POST /temizle : kullanıcının isteğiyle sunucudaki TÜM geçici belge klasörlerini hemen siler (oturum gerekir).
      if (istek.method === "POST" && yol === "/temizle") {
        if (!auth.startsWith("Bearer ")) throw new HttpHata(401, "Oturum gerekli.");
        if (!yapilandirildi) throw new HttpHata(503, "Belge dönüştürme sunucusu yapılandırılmamış.");
        const r = await fetch(`${new URL(env.BELGE_API_URL).origin}/temizle`, { method: "POST", headers: { Authorization: `Bearer ${env.BELGE_API_KEY}` }, signal: AbortSignal.timeout(45000) }).catch(() => null);
        if (!r?.ok) throw new HttpHata(502, "Sunucuya ulaşılamadı (uykuda olabilir). Uykudaki sunucuda zaten belge yoktur.");
        return json({ ok: true, ...(await r.json().catch(() => ({}))) }, 200, origin);
      }
      if (istek.method !== "POST" || yol !== "/donustur") throw new HttpHata(404, "Bulunamadı.");
      if (!auth.startsWith("Bearer ")) throw new HttpHata(401, "Oturum gerekli.");
      if (!yapilandirildi) throw new HttpHata(503, "Belge dönüştürme sunucusu yapılandırılmamış.");

      const u = new URL(istek.url), hedef = u.searchParams.get("hedef") || "", ad = (u.searchParams.get("ad") || "").slice(0, 200);
      const uz = ad.includes(".") ? ad.split(".").pop().toLowerCase() : "";
      const fam = aile(uz);
      // islem=sikistir&duzey=ekran|kitap|baski : yalnızca PDF — sunucuda Ghostscript ile gerçek sıkıştırma (yazı seçilebilir kalır).
      const sikistir = u.searchParams.get("islem") === "sikistir", duzey = ["ekran", "kitap", "baski"].includes(u.searchParams.get("duzey")) ? u.searchParams.get("duzey") : "kitap";
      // islem=bol&sayfalar=1-3,5 : yalnızca PDF — sunucuda Ghostscript ile seçili sayfaları AYRI bir PDF olarak keser.
      const bol = u.searchParams.get("islem") === "bol", sayfalar = String(u.searchParams.get("sayfalar") || "");
      // islem=metadata&ekdosya=1 : PDF/Office/ODF/ZIP — sunucuda DERİN metadata temizliği (pikepdf; JPEG olmayan görseller + ICC dahil; metin seçilebilir kalır). ekdosya=1 → PDF ek dosyaları da silinir.
      // islem=ses : HER ses/video girişi → seçilen ses biçimi (ffmpeg, Space'te). Parametreler: hedef, kbps, hz, kanal, sil=a-b,c-d (silinecek aralıklar, sn), edl=<düzenleme listesi>, norm=1. Yetki: medya_donustur.
      const SES_HEDEFLERI = ["mp3", "mp2", "m4a", "aac", "ogg", "opus", "webm", "flac", "wav", "aiff", "wma", "ac3", "amr", "mka", "caf", "au"];
      if (u.searchParams.get("islem") === "ses") {
        if (!SES_HEDEFLERI.includes(hedef)) throw new HttpHata(400, "Desteklenmeyen ses biçimi.");
        const sb = Number(istek.headers.get("Content-Length") || 0), sMax = (Number(env.SES_MAX_MB) || 150) * 1024 * 1024;
        if (!Number.isFinite(sb) || sb < 64) throw new HttpHata(400, "Dosya boş ya da bozuk.");
        if (sb > sMax) throw new HttpHata(413, `Dosya çok büyük (en fazla ${Math.round(sMax / 1048576)} MB).`);
        const yy = await rpc(env, auth, "arac_yetkisi_var_mi", { p_arac: "medya_donustur" });
        if (!yy.ok) throw new HttpHata(502, "Yetki doğrulanamadı.");
        if ((await yy.json().catch(() => false)) !== true) throw new HttpHata(403, "Ses araçlarına erişim yetkin yok.");
        const sayi = (k, a, b) => { const n = Math.round(Number(u.searchParams.get(k)) || 0); return n >= a && n <= b ? n : 0; };
        const sil = String(u.searchParams.get("sil") || ""); if (sil && !/^\d+(\.\d+)?-\d+(\.\d+)?(,\d+(\.\d+)?-\d+(\.\d+)?){0,300}$/.test(sil)) throw new HttpHata(400, "Silinecek aralıklar geçersiz.");
        // edl: düzenleme listesi (parça sırası, sessizlik, ses düzeyi, yumuşak geçiş) — en çok 80 parça
        const edl = String(u.searchParams.get("edl") || ""); const _P = "[sz]~\\d{1,6}(?:\\.\\d{1,3})?~\\d{1,6}(?:\\.\\d{1,3})?~\\d{1,3}(?:\\.\\d{1,4})?~\\d{1,4}(?:\\.\\d{1,3})?~\\d{1,4}(?:\\.\\d{1,3})?"; if (edl && (edl.length > 6000 || !new RegExp(`^${_P}(?:,${_P}){0,79}$`).test(edl))) throw new HttpHata(400, "Düzenleme listesi geçersiz ya da çok uzun (en çok 80 parça).");
        const q = `islem=ses&hedef=${hedef}&ad=${encodeURIComponent(ad)}&kbps=${sayi("kbps", 16, 512)}&hz=${sayi("hz", 8000, 192000)}&kanal=${sayi("kanal", 1, 2)}&norm=${u.searchParams.get("norm") === "1" ? "1" : ""}${sil ? `&sil=${sil}` : ""}${edl ? `&edl=${encodeURIComponent(edl)}` : ""}`;
        const sUst = await fetch(`${String(env.BELGE_API_URL).replace(/\/+$/, "")}/belge?${q}`, {
          method: "POST", headers: { Authorization: `Bearer ${env.BELGE_API_KEY}`, "Content-Type": "application/octet-stream", "Content-Length": String(sb) }, body: istek.body, duplex: "half",
        }).catch(() => null);
        if (!sUst) throw new HttpHata(502, "Ses sunucusuna ulaşılamadı (ücretsiz Space uykuda olabilir; “Sunucuyu uyandır”a bas, 1 dk sonra tekrar dene).");
        if (!sUst.ok) { const j = await sUst.json().catch(() => null); throw new HttpHata(sUst.status === 401 ? 502 : sUst.status >= 500 && sUst.status !== 504 ? 502 : sUst.status, j?.hata || "Ses işlenemedi."); }
        return new Response(sUst.body, { status: 200, headers: { "Content-Type": sUst.headers.get("Content-Type") || "application/octet-stream", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...cors(origin) } });
      }
      // islem=gorsel : HER görsel (HEIC/HEIF, TIFF, AVIF, BMP, ICO, PSD, RAW…) → png | jpg | webp (Space'te Pillow-HEIF/ImageMagick). Yetki: belge dönüştürücü yetkisi (aşağıdaki ortak denetim).
      const gorsel = u.searchParams.get("islem") === "gorsel";
      const GORSEL_UZ = ["heic", "heif", "heics", "avif", "tif", "tiff", "bmp", "ico", "gif", "jpg", "jpeg", "jfif", "png", "webp", "svg", "psd", "dng", "cr2", "nef", "arw", "orf", "rw2", "jp2", "j2k"];
      const meta = u.searchParams.get("islem") === "metadata", ekdosya = u.searchParams.get("ekdosya") === "1" ? "1" : "";
      const META_UZ = ["pdf", "zip", "docx", "xlsx", "pptx", "dotx", "xltx", "potx", "docm", "xlsm", "pptm", "odt", "ods", "odp", "odg", "ott", "ots"];
      const maxBayt = meta ? Math.max(MAX_BAYT, (Number(env.META_MAX_MB) || 100) * 1024 * 1024) : MAX_BAYT;
      if (gorsel) { if (!GORSEL_UZ.includes(uz)) throw new HttpHata(400, "Bu görsel biçimi sunucuda desteklenmiyor."); if (!["png", "jpg", "webp"].includes(hedef)) throw new HttpHata(400, "Hedef png, jpg ya da webp olmalı."); }
      else if (meta) { if (!META_UZ.includes(uz)) throw new HttpHata(400, "Sunucuda derin temizlik yalnızca PDF, Office, ODF ve ZIP için."); }
      else if (bol) { if (uz !== "pdf") throw new HttpHata(400, "Sunucuda bölme yalnızca PDF için."); if (!/^\d{1,5}(-\d{1,5})?(,\d{1,5}(-\d{1,5})?){0,60}$/.test(sayfalar)) throw new HttpHata(400, "Sayfa aralığı geçersiz."); }
      else if (sikistir) { if (uz !== "pdf") throw new HttpHata(400, "Sunucuda sıkıştırma yalnızca PDF için."); }
      else if (!fam || !HEDEF_TABLOSU[fam].includes(hedef) || hedef === uz) throw new HttpHata(400, "Desteklenmeyen dönüşüm.");
      const boyut = Number(istek.headers.get("Content-Length") || 0);
      if (!Number.isFinite(boyut) || boyut < 512) throw new HttpHata(400, "Dosya boş ya da bozuk.");
      if (boyut > maxBayt) throw new HttpHata(413, `Dosya çok büyük (en fazla ${Math.round(maxBayt / 1048576)} MB).`);

      const y = await rpc(env, auth, "donusturucu_yetkisi_var_mi");
      if (!y.ok) throw new HttpHata(502, "Yetki doğrulanamadı.");
      if ((await y.json().catch(() => false)) !== true) throw new HttpHata(403, "Dönüştürücü aracına erişim yetkin yok.");

      const k = await rpc(env, auth, "medya_kota_durumu", { p_arac: ARAC });
      if (!k.ok) throw new HttpHata(502, "Kota durumu okunamadı.");
      const kd = await k.json().catch(() => null);
      if (kd?.kullanici?.kalan === 0) throw new HttpHata(429, "Bugünkü sunucu dönüştürme hakkın doldu. Yarın (Türkiye saati gece yarısı) yenilenir.");
      if (kd?.genel?.kalan === 0) throw new HttpHata(429, "Tüm site için bugünkü sunucu dönüştürme hakkı doldu. Yarın yenilenir.");

      const ust = await fetch(`${String(env.BELGE_API_URL).replace(/\/+$/, "")}/belge?hedef=${hedef}&ad=${encodeURIComponent(ad)}${sikistir ? `&islem=sikistir&duzey=${duzey}` : ""}${meta ? `&islem=metadata&ekdosya=${ekdosya}` : ""}${bol ? `&islem=bol&sayfalar=${encodeURIComponent(sayfalar)}` : ""}${gorsel ? "&islem=gorsel" : ""}`, {
        method: "POST", headers: { Authorization: `Bearer ${env.BELGE_API_KEY}`, "Content-Type": "application/octet-stream", "Content-Length": String(boyut) }, body: istek.body, duplex: "half",
      }).catch(() => null);
      if (!ust) throw new HttpHata(502, "Dönüştürme sunucusuna ulaşılamadı (ücretsiz Space uykuda olabilir; 1 dk sonra tekrar dene).");
      if (!ust.ok) { const j = await ust.json().catch(() => null); throw new HttpHata(ust.status === 401 ? 502 : ust.status >= 500 && ust.status !== 504 ? 502 : ust.status, j?.hata || "Dönüştürme başarısız."); }

      // Başarı → kota düş (iade yolu yoktur). Hata verirse dönüştürme yine teslim edilir.
      let kota = null; try { const h = await rpc(env, auth, "medya_kota_harca", { p_arac: ARAC, p_miktar: 1, p_kendi: false }); if (h.ok) kota = await h.json(); } catch { /* yoksay */ }
      const basliklar = { "Content-Type": ust.headers.get("Content-Type") || "application/octet-stream", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Access-Control-Expose-Headers": "X-Kota, X-Meta-Rapor", ...cors(origin) };
      if (meta && ust.headers.get("X-Meta-Rapor")) basliklar["X-Meta-Rapor"] = ust.headers.get("X-Meta-Rapor");
      if (kota) basliklar["X-Kota"] = JSON.stringify({ k: kota.kullanici?.kalan ?? null, g: kota.genel?.kalan ?? null });
      return new Response(ust.body, { status: 200, headers: basliklar });
    } catch (h) {
      if (h instanceof HttpHata) return json({ hata: h.message }, h.kod, origin);
      return json({ hata: "Beklenmeyen hata." }, 500, origin);
    }
  },
};
