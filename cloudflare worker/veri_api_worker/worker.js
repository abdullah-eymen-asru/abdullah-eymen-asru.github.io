/**
 * veri-api-worker — D1 #2 "içerik": HavaStil konumları/tercihleri ve şifreli API anahtar kasası (HavaStil + Medya Araçları).
 * -----------------------------------------------------------------------
 * Gerekli bağlantılar (Dashboard > Worker > Settings):
 *   D1 binding : ICERIK_DB
 *   Secret/var : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *   İsteğe bağlı: D1_KIMLIK (bu veritabanının Database ID'si; Sistem Durumu günlük kullanımı ayrı göstersin)
 *   Cron       : 17 3 * * *   (silinmiş hesapların verisini temizler)
 * Tablolar ilk istekte kendiliğinden oluşur.
 *
 * GÜVENLİK: her satır sahibine aittir; user_id HER ZAMAN doğrulanmış oturumdan yazılır/süzülür, istemcinin gönderdiği değer yok sayılır.
 * Yetki kararı Supabase'teki aynı işlevlere sorulur (havastil_yetkisi_var_mi / _kasa_yetkisi_var_mi). Anahtarlar tarayıcıda
 * şifrelenmiş gelir; bu Worker düz anahtarı hiçbir zaman görmez.
 * TAŞIMA: bir üyenin bir tablodaki eski kayıtları, ilk erişiminde Supabase'ten bir kez kopyalanır (_tasinan işareti).
 * Supabase'teki asıl satırlar silinmez.
 */
const IZINLI = /^(https:\/\/abdullah-eymen-asru\.(github\.io|pages\.dev)|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
const metin = (en, zorunlu = false) => ({ tip: "metin", en, zorunlu });
export const TABLOLAR = {
  havastil_konumlari: {
    yetki: "havastil_yetkisi_var_mi", anahtar: ["id"], benzersiz: ["user_id", "ad"], siniri: 20,
    sutunlar: {
      id: { tip: "kimlik" }, ad: metin(40, true), yer_adi: metin(60), enlem: { tip: "sayi", en: -90, ust: 90, zorunlu: true }, boylam: { tip: "sayi", en: -180, ust: 180, zorunlu: true },
      ikon: { tip: "secim", d: ["ev", "is", "okul", "aile", "spor", "gezi", "diger"] }, ulke: metin(2), admin1: metin(60), ilce: metin(60), mahalle: metin(60), sokak: metin(60),
      sira: { tip: "tamsayi" }, created_at: { tip: "olusturma" }, updated_at: { tip: "guncelleme" },
    },
  },
  havastil_tercihleri: {
    yetki: "havastil_yetkisi_var_mi", anahtar: ["user_id"], benzersiz: ["user_id"], siniri: 1,
    sutunlar: {
      tolerans: { tip: "secim", d: [-3, 0, 3] }, senaryo: { tip: "secim", d: ["toplu", "yuruyus_ofis", "disari", "arac", "gezi", "spor"] },
      stil: { tip: "secim", d: ["auto", "K", "S", "C", "M", "D"] }, canta: { tip: "secim", d: ["yok", "el", "sirt"] }, updated_at: { tip: "guncelleme" },
    },
  },
  havastil_ai_kasasi: {
    yetki: "_kasa_yetkisi_var_mi", anahtar: ["user_id", "saglayici"], benzersiz: ["user_id", "saglayici"], siniri: 12,
    sutunlar: {
      saglayici: { tip: "secim", d: ["gemini", "openai", "anthropic", "openrouter", "openmeteo", "groq", "cozumleyici", "openaq"], zorunlu: true },
      sifreli: { tip: "json", en: 4096, zorunlu: true }, model: metin(80), guncelleme: { tip: "guncelleme" },
    },
  },
};
const SEMA = [
  `CREATE TABLE IF NOT EXISTS havastil_konumlari (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, ad TEXT NOT NULL, yer_adi TEXT, enlem REAL NOT NULL, boylam REAL NOT NULL, ikon TEXT, ulke TEXT, admin1 TEXT, ilce TEXT, mahalle TEXT, sokak TEXT, sira INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT, UNIQUE (user_id, ad))`,
  `CREATE TABLE IF NOT EXISTS havastil_tercihleri (user_id TEXT PRIMARY KEY, tolerans INTEGER NOT NULL DEFAULT 0, senaryo TEXT NOT NULL DEFAULT 'toplu', stil TEXT DEFAULT 'auto', canta TEXT DEFAULT 'el', updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS havastil_ai_kasasi (user_id TEXT NOT NULL, saglayici TEXT NOT NULL, sifreli TEXT NOT NULL, model TEXT, guncelleme TEXT, PRIMARY KEY (user_id, saglayici))`,
  `CREATE TABLE IF NOT EXISTS _tasinan (tablo TEXT NOT NULL, user_id TEXT NOT NULL, zaman TEXT NOT NULL, PRIMARY KEY (tablo, user_id))`,
  `CREATE TABLE IF NOT EXISTS sistem_saglik (id INTEGER PRIMARY KEY, zaman TEXT NOT NULL)`,
];

class Hata extends Error { constructor(durum, mesaj, kod) { super(mesaj); this.durum = durum; this.kod = kod; } }

let semaHazir = new WeakSet();
async function semayiKur(db) {
  if (semaHazir.has(db)) return;
  await db.batch(SEMA.map((q) => db.prepare(q)));
  semaHazir.add(db);
}

/* ------------------------------ Supabase ------------------------------ */
const sb = (env, yol, ek = {}) => fetch(`${env.SUPABASE_URL}${yol}`, { ...ek, headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, ...(ek.headers || {}) } });

async function oturum(env, istek) {
  const auth = istek.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) throw new Hata(401, "Oturum gerekli.", "401");
  const r = await sb(env, "/auth/v1/user", { headers: { Authorization: auth } });
  if (!r.ok) throw new Hata(401, "Oturum geçersiz veya süresi dolmuş.", "401");
  const u = await r.json();
  if (!u?.id) throw new Hata(401, "Oturum geçersiz.", "401");
  return { uid: u.id, auth };
}
async function yetkiSor(env, o, ad) {
  const r = await sb(env, `/rest/v1/rpc/${ad}`, { method: "POST", headers: { Authorization: o.auth, "Content-Type": "application/json" }, body: "{}" });
  return r.ok && (await r.json()) === true;
}
async function sahipMi(env, uid) {
  const r = await sb(env, `/rest/v1/profiles?id=eq.${encodeURIComponent(uid)}&select=role`);
  return r.ok && (await r.json())?.[0]?.role === "owner";
}

/* ------------------------------ değer doğrulama ------------------------------ */
function dogrula(ad, kural, v) {
  if (v === null || v === undefined || v === "") { if (kural.zorunlu) throw new Hata(400, `${ad} boş olamaz.`, "23502"); return null; }
  if (kural.tip === "metin") { const s = String(v); if (s.length > kural.en) throw new Hata(400, `${ad} en fazla ${kural.en} karakter olabilir.`, "23514"); return s; }
  if (kural.tip === "sayi") { const n = Number(v); if (!Number.isFinite(n) || n < kural.en || n > kural.ust) throw new Hata(400, `${ad} geçersiz.`, "23514"); return n; }
  if (kural.tip === "tamsayi") { const n = Number(v); if (!Number.isInteger(n)) throw new Hata(400, `${ad} geçersiz.`, "23514"); return n; }
  if (kural.tip === "secim") { if (!kural.d.includes(v)) throw new Hata(400, `${ad} geçersiz.`, "23514"); return v; }
  if (kural.tip === "json") { const s = JSON.stringify(v); if (typeof v !== "object" || s.length > kural.en) throw new Hata(400, `${ad} geçersiz ya da çok büyük.`, "23514"); return s; }
  if (kural.tip === "olusturma" || kural.tip === "guncelleme") return Number.isNaN(Date.parse(v)) ? new Date().toISOString() : new Date(v).toISOString();
  if (kural.tip === "kimlik") return /^[0-9a-f-]{36}$/i.test(String(v)) ? String(v) : crypto.randomUUID();
  throw new Hata(400, "Geçersiz sütun.");
}
const sutunlariSec = (t) => ["user_id", ...Object.keys(t.sutunlar)];
function sutunKontrol(t, ad) { if (!sutunlariSec(t).includes(ad)) throw new Hata(400, `column ${ad} does not exist`, "42703"); return ad; }
const coz = (t, satir) => Object.fromEntries(Object.entries(satir).map(([k, v]) => [k, t.sutunlar[k]?.tip === "json" && typeof v === "string" ? JSON.parse(v) : v]));

/* ------------------------------ tek seferlik taşıma ------------------------------ */
async function tasi(env, db, tablo, uid) {
  const var_ = await db.prepare("SELECT 1 AS x FROM _tasinan WHERE tablo = ? AND user_id = ?").bind(tablo, uid).first();
  if (var_) return;
  const t = TABLOLAR[tablo];
  const r = await sb(env, `/rest/v1/${tablo}?user_id=eq.${encodeURIComponent(uid)}&select=*&limit=200`);
  // Tablo Supabase'te hiç yoksa taşınacak bir şey yoktur; diğer hatalarda işaret KONMAZ (veri kaybı olmasın) ve istek başarısız olur.
  if (!r.ok && r.status !== 404) throw new Hata(502, "Eski kayıtlar okunamadı; birazdan tekrar dene.", "502");
  const satirlar = r.ok ? await r.json() : [];
  const sorgular = satirlar.map((s) => {
    const k = { user_id: uid };
    for (const [ad, kural] of Object.entries(t.sutunlar)) if (s[ad] !== null && s[ad] !== undefined) { try { k[ad] = dogrula(ad, kural, s[ad]); } catch { if (kural.zorunlu) return null; } }
    if (tablo === "havastil_konumlari") { k.id ||= crypto.randomUUID(); k.created_at ||= new Date().toISOString(); }
    const adlar = Object.keys(k);
    return db.prepare(`INSERT OR IGNORE INTO ${tablo} (${adlar.join(",")}) VALUES (${adlar.map(() => "?").join(",")})`).bind(...adlar.map((a) => k[a]));
  }).filter(Boolean);
  sorgular.push(db.prepare("INSERT OR IGNORE INTO _tasinan (tablo, user_id, zaman) VALUES (?, ?, ?)").bind(tablo, uid, new Date().toISOString()));
  await db.batch(sorgular);
}

/* ------------------------------ sorgu ------------------------------ */
function kosul(t, uid, filtreler = []) {
  const ne = ["user_id = ?"], degerler = [uid];
  for (const [sutun, islem, deger] of filtreler) {
    if (sutun === "user_id") continue;                     // kimlik her zaman oturumdan
    sutunKontrol(t, sutun);
    if (islem !== "eq" && islem !== "neq") throw new Hata(400, "Geçersiz süzgeç.");
    ne.push(`${sutun} ${islem === "eq" ? "=" : "<>"} ?`); degerler.push(deger);
  }
  return [ne.join(" AND "), degerler];
}
export async function sorguCalistir(db, uid, g) {
  const t = Object.hasOwn(TABLOLAR, g.tablo) ? TABLOLAR[g.tablo] : null;
  if (!t) throw new Hata(404, `relation ${String(g.tablo).slice(0, 60)} does not exist`, "42P01");
  const istenen = !g.sutunlar || g.sutunlar === "*" ? sutunlariSec(t) : String(g.sutunlar).split(",").map((x) => sutunKontrol(t, x.trim()));
  const [ne, degerler] = kosul(t, uid, g.filtreler);
  if (g.islem === "select") {
    if (g.say) { const n = (await db.prepare(`SELECT COUNT(*) AS n FROM ${g.tablo} WHERE ${ne}`).bind(...degerler).first()).n; if (g.bas) return { veri: null, adet: n }; }
    const sira = (g.sira || []).map(([s, artan]) => `${sutunKontrol(t, s)} ${artan === false ? "DESC" : "ASC"}`).join(", ");
    const limit = Math.min(Math.max(Number(g.limit) || 200, 1), 500);
    const { results } = await db.prepare(`SELECT ${istenen.join(",")} FROM ${g.tablo} WHERE ${ne}${sira ? ` ORDER BY ${sira}` : ""} LIMIT ${limit}`).bind(...degerler).all();
    return { veri: (results || []).map((s) => coz(t, s)), adet: null };
  }
  if (g.islem === "delete") {
    const { results } = await db.prepare(`DELETE FROM ${g.tablo} WHERE ${ne} RETURNING ${istenen.join(",")}`).bind(...degerler).all();
    return { veri: (results || []).map((s) => coz(t, s)) };
  }
  if (g.islem === "update") {
    const kayit = {};
    for (const [ad, v] of Object.entries(g.veri || {})) { if (ad === "user_id" || ad === "id") continue; sutunKontrol(t, ad); kayit[ad] = dogrula(ad, t.sutunlar[ad], v); }
    for (const [ad, kural] of Object.entries(t.sutunlar)) if (kural.tip === "guncelleme" && !(ad in kayit)) kayit[ad] = new Date().toISOString();
    const adlar = Object.keys(kayit);
    if (!adlar.length) throw new Hata(400, "Güncellenecek alan yok.");
    const { results } = await db.prepare(`UPDATE ${g.tablo} SET ${adlar.map((a) => `${a} = ?`).join(", ")} WHERE ${ne} RETURNING ${istenen.join(",")}`).bind(...adlar.map((a) => kayit[a]), ...degerler).all();
    return { veri: (results || []).map((s) => coz(t, s)) };
  }
  if (g.islem === "insert" || g.islem === "upsert") {
    const liste = Array.isArray(g.veri) ? g.veri : [g.veri];
    if (!liste.length || liste.length > 50) throw new Error("Geçersiz veri.");
    const sonuc = [];
    for (const ham of liste) {
      const kayit = { user_id: uid };
      for (const [ad, kural] of Object.entries(t.sutunlar)) {
        if (ham?.[ad] !== undefined) kayit[ad] = dogrula(ad, kural, ham[ad]);
        else if (kural.zorunlu) throw new Hata(400, `${ad} boş olamaz.`, "23502");
      }
      for (const ad of Object.keys(ham || {})) if (ad !== "user_id") sutunKontrol(t, ad);
      if (t.sutunlar.id) kayit.id ||= crypto.randomUUID();
      if (t.sutunlar.created_at) kayit.created_at ||= new Date().toISOString();
      const mevcut = await db.prepare(`SELECT 1 AS x FROM ${g.tablo} WHERE ${t.benzersiz.map((a) => `${a} = ?`).join(" AND ")}`).bind(...t.benzersiz.map((a) => kayit[a])).first();
      if (mevcut && g.islem === "insert") throw new Hata(409, "duplicate key value violates unique constraint", "23505");
      if (!mevcut && (await db.prepare(`SELECT COUNT(*) AS n FROM ${g.tablo} WHERE user_id = ?`).bind(uid).first()).n >= t.siniri) throw new Hata(400, `En fazla ${t.siniri} konum kaydedebilirsin.`, "P0001");
      const adlar = Object.keys(kayit);
      const guncellenen = adlar.filter((a) => !t.benzersiz.includes(a) && a !== "id" && a !== "created_at");
      const cakisma = g.islem === "upsert" ? ` ON CONFLICT (${t.benzersiz.join(",")}) DO ${guncellenen.length ? `UPDATE SET ${guncellenen.map((a) => `${a} = excluded.${a}`).join(", ")}` : "NOTHING"}` : "";
      const { results } = await db.prepare(`INSERT INTO ${g.tablo} (${adlar.join(",")}) VALUES (${adlar.map(() => "?").join(",")})${cakisma} RETURNING ${istenen.join(",")}`).bind(...adlar.map((a) => kayit[a])).all();
      sonuc.push(...(results || []).map((s) => coz(t, s)));
    }
    return { veri: sonuc };
  }
  throw new Hata(400, "Geçersiz işlem.");
}

/* ------------------------------ yedek ------------------------------ */
async function yedekAl(db, uid, hepsi) {
  const tablolar = {};
  for (const [ad] of Object.entries(TABLOLAR)) {
    const { results } = await (hepsi ? db.prepare(`SELECT * FROM ${ad}`) : db.prepare(`SELECT * FROM ${ad} WHERE user_id = ?`).bind(uid)).all();
    tablolar[ad] = (results || []).map((s) => coz(TABLOLAR[ad], s));
  }
  return { tur: "d1-icerik", surum: 1, kapsam: hepsi ? "tum-uyeler" : "kendi", alindi: new Date().toISOString(), tablolar };
}
/** Var olan kayıtların üstüne YAZMAZ; yalnızca eksikleri ekler. Sahip olmayan yalnızca kendi satırlarını geri yükler. */
async function geriYukle(db, uid, sahip, paket) {
  if (paket?.tur !== "d1-icerik" || !paket.tablolar) throw new Hata(400, "Bu dosya bir içerik (D1) yedeği değil.");
  const sayilar = {};
  for (const [ad, t] of Object.entries(TABLOLAR)) {
    let eklenen = 0, atlanan = 0;
    for (const s of paket.tablolar[ad] || []) {
      const hedef = sahip && typeof s.user_id === "string" && /^[0-9a-f-]{36}$/i.test(s.user_id) ? s.user_id : uid;
      try {
        const k = { user_id: hedef };
        for (const [sutun, kural] of Object.entries(t.sutunlar)) { if (s[sutun] !== undefined && s[sutun] !== null) k[sutun] = dogrula(sutun, kural, s[sutun]); else if (kural.zorunlu) throw new Error("eksik"); }
        if (t.sutunlar.id) k.id ||= crypto.randomUUID();
        if (t.sutunlar.created_at) k.created_at ||= new Date().toISOString();
        const adlar = Object.keys(k);
        const r = await db.prepare(`INSERT OR IGNORE INTO ${ad} (${adlar.join(",")}) VALUES (${adlar.map(() => "?").join(",")})`).bind(...adlar.map((a) => k[a])).run();
        if (r.meta.changes) eklenen++; else atlanan++;
      } catch { atlanan++; }
    }
    sayilar[ad] = { eklenen, atlanan };
  }
  return { basarili: true, sayilar };
}

/* ------------------------------ sahip: sağlık, gezgin ------------------------------ */
async function d1Durum(env) {
  const db = env.ICERIK_DB;
  const saglik = {}, imza = new Date().toISOString();
  let boyut = null;
  const olc = async (ad, fn) => { const t = Date.now(); try { await fn(); saglik[ad] = { ok: true, ms: Date.now() - t }; } catch (h) { saglik[ad] = { ok: false, ms: Date.now() - t, hata: String(h?.message || h).slice(0, 200) }; } };
  await olc("yazma", async () => { boyut = (await db.prepare("INSERT OR REPLACE INTO sistem_saglik (id, zaman) VALUES (1, ?)").bind(imza).run()).meta?.size_after ?? null; });
  await olc("okuma", async () => { if ((await db.prepare("SELECT zaman FROM sistem_saglik WHERE id = 1").first())?.zaman !== imza) throw new Error("Yazılan değer geri okunamadı."); });
  const tablolar = [];
  for (const ad of Object.keys(TABLOLAR)) tablolar.push({ ad, satir: (await db.prepare(`SELECT COUNT(*) AS n FROM ${ad}`).first()).n });
  return { saglik, boyut_bayt: boyut, tablolar, vt_id: env.D1_KIMLIK || null, zaman: imza };
}
/* ------------------------------ silinen hesaplar ------------------------------ */
/** Profili artık olmayan üyelerin tüm satırlarını siler. Supabase okunamazsa HİÇBİR ŞEY silmez. */
export async function artikTemizle(env) {
  const db = env.ICERIK_DB;
  await semayiKur(db);
  const { results } = await db.prepare(`${[...Object.keys(TABLOLAR), "_tasinan"].map((t) => `SELECT user_id FROM ${t}`).join(" UNION ")}`).all();
  const idler = (results || []).map((r) => r.user_id);
  const silinecek = [];
  for (let i = 0; i < idler.length; i += 80) {
    const parca = idler.slice(i, i + 80);
    const r = await sb(env, `/rest/v1/profiles?id=in.(${parca.map(encodeURIComponent).join(",")})&select=id`);
    if (!r.ok) return { silinen: 0, hata: `profiles HTTP ${r.status}` };
    const var_ = new Set((await r.json()).map((x) => x.id));
    silinecek.push(...parca.filter((x) => !var_.has(x)));
  }
  // Toplu yanlış silmeye karşı emniyet: hiçbir üye bulunamadıysa ve birden çok üye varsa dur (yanlış proje adresi / anahtar).
  if (silinecek.length > 1 && silinecek.length === idler.length) return { silinen: 0, hata: "Hiçbir profil bulunamadı; güvenlik için silinmedi." };
  for (const uid of silinecek) await db.batch([...Object.keys(TABLOLAR), "_tasinan"].map((t) => db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(uid)));
  return { silinen: silinecek.length };
}

/* ------------------------------ giriş ------------------------------ */
const ASIL_ISLEYICI = {
  async fetch(istek, env) {
    const origin = istek.headers.get("Origin") || "";
    const cors = IZINLI.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" } : {};
    const json = (g, durum = 200) => new Response(JSON.stringify(g), { status: durum, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors } });
    const url = new URL(istek.url), yol = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (istek.method === "OPTIONS") return new Response(null, { status: IZINLI.test(origin) ? 204 : 403, headers: cors });
      if (yol === "/saglik") return json({ ok: true, ad: "veri-api-worker", kapali: await wkKapaliMi(), secretlar: { ICERIK_DB: !!env.ICERIK_DB, SUPABASE_URL: !!env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: !!env.SUPABASE_SERVICE_ROLE_KEY } });
      if (!IZINLI.test(origin)) return json({ message: "İzin verilmeyen kaynak." }, 403);
      if (!env.ICERIK_DB) throw new Hata(500, "ICERIK_DB bağlantısı eklenmemiş.", "ayar");
      const o = await oturum(env, istek), db = env.ICERIK_DB;
      await semayiKur(db);
      let govde = null;
      if (istek.method === "POST") { const t = await istek.text(); if (t.length > 2_000_000) throw new Hata(413, "İstek çok büyük."); try { govde = JSON.parse(t); } catch { throw new Hata(400, "Geçersiz JSON."); } }

      if (yol === "/sorgu" && govde) {
        const t = Object.hasOwn(TABLOLAR, govde.tablo) ? TABLOLAR[govde.tablo] : null;
        if (!t) throw new Hata(404, "relation does not exist", "42P01");
        // Silme, yetkisi sonradan kapatılan üyeye de açıktır (kendi verisini kaldırabilmeli).
        if (govde.islem !== "delete" && !(await yetkiSor(env, o, t.yetki))) {
          if (govde.islem === "select") return json({ veri: [], adet: 0 });
          throw new Hata(403, "permission denied", "42501");
        }
        await tasi(env, db, govde.tablo, o.uid);
        return json(await sorguCalistir(db, o.uid, govde));
      }
      const sahip = await sahipMi(env, o.uid);
      if (yol === "/yedek") { for (const t of Object.keys(TABLOLAR)) await tasi(env, db, t, o.uid); return json(await yedekAl(db, o.uid, sahip && url.searchParams.get("kapsam") === "hepsi")); }
      if (yol === "/geri-yukle" && govde) return json(await geriYukle(db, o.uid, sahip, govde));
      if (!sahip) throw new Hata(403, "Bu işlem yalnızca Site Sahibine açık.", "42501");
      if (yol === "/d1-durum") return json(await d1Durum(env));
      if (yol === "/d1-satirlar") {
        const tablo = url.searchParams.get("tablo") || "";
        if (!Object.hasOwn(TABLOLAR, tablo)) throw new Hata(404, "Tablo bulunamadı.");
        const ofset = Math.max(0, Number.parseInt(url.searchParams.get("ofset") || "0", 10) || 0);
        const { results } = await db.prepare(`SELECT * FROM ${tablo} LIMIT 20 OFFSET ?`).bind(ofset).all();
        return json({ satirlar: (results || []).map((s) => coz(TABLOLAR[tablo], s)) });
      }
      if (yol === "/temizle" && istek.method === "POST") return json(await artikTemizle(env));
      throw new Hata(404, "Bulunamadı.");
    } catch (h) {
      if (h instanceof Hata) return json({ message: h.message, code: h.kod || String(h.durum) }, h.durum);
      if (/UNIQUE constraint/i.test(String(h?.message))) return json({ message: "duplicate key value violates unique constraint", code: "23505" }, 409);
      console.error(h);
      return json({ message: "Beklenmeyen sunucu hatası.", code: "500" }, 500);
    }
  },
  async scheduled(_olay, env, ctx) { ctx.waitUntil(artikTemizle(env)); },
};

/* ============================================================================
 * KOTA KORUMASI (migration 0088 · public.worker_anahtarlari) — Site Sahibi/yetkili yönetici bu servisi panelden
 * (Yedekleme & Verilerim › Worker anahtarları) KAPATTIYSA istek, asıl kod çalışmadan 503 ile reddedilir.
 * Durum Worker örneğinde 30 sn bellekte tutulur (en çok 30 sn'de bir 1 Supabase isteği). Okunamazsa servis AÇIK kabul
 * edilir (fail-open): bu koruma kendi başına bir kesinti sebebi olmamalı. Değerler herkese açıktır (anon anahtar gizli değildir).
 * DÜRÜST NOT: reddedilen istek de Cloudflare'de 1 istek sayılır; kazanç CPU/alt-istektir. İstekleri kaynağında kesen
 * katman istemci kapısıdır (assets/js/core/worker-kapi.js); workers.dev'i tamamen kapatmak isteğe bağlı "sert kapatma"dır.
 * ========================================================================== */
const WK_AD = "veri-api-worker";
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
const WK_HIZ_LIMIT = 240;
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
    const origin = istek.headers.get("Origin") || "";
    const red = (mesaj, durum, ek, bekle) => new Response(JSON.stringify({ error: mesaj, message: mesaj, code: String(durum), ...ek }), {
      status: durum,
      headers: { "Content-Type": "application/json", "Retry-After": bekle, "Cache-Control": "no-store", ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}) },
    });
    if (wkHizAsildiMi(istek)) return red("Çok fazla istek gönderdin. Bir dakika bekleyip tekrar dene.", 429, {}, "60");
    const saglik = new URL(istek.url).pathname.replace(/\/+$/, "") === "/saglik";   // kapalıyken de yanıt verir
    if (!saglik && istek.method !== "OPTIONS" && (await wkKapaliMi())) return red("Bu servis geçici olarak kapatıldı.", 503, { kapali: true }, "300");
    return wkGuvenlikBasliklari(await ASIL_ISLEYICI.fetch(istek, env, ctx));
  },
  scheduled: ASIL_ISLEYICI.scheduled,
};
