/**
 * veri-api-worker — iki ayrı D1: "icerik" (HavaStil konumları/tercihleri, şifreli API anahtar kasası) ve "notlar" (Notlarım + not kasası).
 * -----------------------------------------------------------------------
 * Gerekli bağlantılar (Dashboard > Worker > Settings):
 *   D1 binding : ICERIK_DB, NOTLAR_DB
 *   Secret/var : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *   İsteğe bağlı: D1_KIMLIK (bu veritabanının Database ID'si; Sistem Durumu günlük kullanımı ayrı göstersin)
 *   Cron       : 17 3 * * *   (silinmiş hesapların verisini temizler)
 * Tablolar ilk istekte kendiliğinden oluşur (elle kurmak istersen: d1/icerik/schema.sql, d1/notlar/schema.sql).
 *
 * GÜVENLİK: her satır sahibine aittir; user_id HER ZAMAN doğrulanmış oturumdan yazılır/süzülür, istemcinin gönderdiği değer yok sayılır.
 * Yetki kararı Supabase'teki aynı işlevlere sorulur (havastil_yetkisi_var_mi / _kasa_yetkisi_var_mi). Anahtarlar tarayıcıda
 * şifrelenmiş gelir; bu Worker düz anahtarı hiçbir zaman görmez.
 * TAŞIMA: bir üyenin bir tablodaki eski kayıtları, ilk erişiminde Supabase'ten bir kez kopyalanır (_tasinan işareti).
 * Supabase'teki asıl satırlar yalnızca Site Sahibi panelden "Supabase kopyalarını sil" dediğinde ve D1'de doğrulandıktan sonra silinir.
 */
const IZINLI = /^(https:\/\/abdullah-eymen-asru\.(github\.io|pages\.dev)|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
const metin = (en, zorunlu = false, ek = {}) => ({ tip: "metin", en, zorunlu, ...ek });
/** Her D1 veritabanı ayrı bir binding'dir; tablo hangisinde duracağını `vt` ile söyler. */
export const VERITABANLARI = { icerik: "ICERIK_DB", notlar: "NOTLAR_DB" };
export const TABLOLAR = {
  havastil_konumlari: {
    vt: "icerik", yetki: "havastil_yetkisi_var_mi", anahtar: ["id"], benzersiz: ["user_id", "ad"], siniri: 20,
    sutunlar: {
      id: { tip: "kimlik" }, ad: metin(40, true), yer_adi: metin(60), enlem: { tip: "sayi", en: -90, ust: 90, zorunlu: true }, boylam: { tip: "sayi", en: -180, ust: 180, zorunlu: true },
      ikon: { tip: "secim", d: ["ev", "is", "okul", "aile", "spor", "gezi", "diger"] }, ulke: metin(2), admin1: metin(60), ilce: metin(60), mahalle: metin(60), sokak: metin(60),
      sira: { tip: "tamsayi", vars: 0 }, created_at: { tip: "olusturma" }, updated_at: { tip: "guncelleme" },
    },
  },
  havastil_tercihleri: {
    vt: "icerik", yetki: "havastil_yetkisi_var_mi", anahtar: ["user_id"], benzersiz: ["user_id"], siniri: 1,
    sutunlar: {
      tolerans: { tip: "secim", d: [-3, 0, 3], vars: 0 }, senaryo: { tip: "secim", d: ["toplu", "yuruyus_ofis", "disari", "arac", "gezi", "spor"], vars: "toplu" },
      stil: { tip: "secim", d: ["auto", "K", "S", "C", "M", "D"], vars: "auto" }, canta: { tip: "secim", d: ["yok", "el", "sirt"], vars: "el" }, updated_at: { tip: "guncelleme" },
    },
  },
  havastil_ai_kasasi: {
    vt: "icerik", yetki: "_kasa_yetkisi_var_mi", anahtar: ["user_id", "saglayici"], benzersiz: ["user_id", "saglayici"], siniri: 12,
    sutunlar: {
      saglayici: { tip: "secim", d: ["gemini", "openai", "anthropic", "openrouter", "openmeteo", "groq", "cozumleyici", "openaq"], zorunlu: true },
      sifreli: { tip: "json", en: 4096, zorunlu: true }, model: metin(80), guncelleme: { tip: "guncelleme" },
    },
  },
  // Notlarım: metinler tarayıcıda uçtan uca şifrelenir; `surumlu` tablolar Postgres tetikleyicisiyle aynı kurala uyar (rev+1, updated_at, created_at sabit).
  not_kasasi: {
    vt: "notlar", yetki: "not_modulu_yetkili", anahtar: ["user_id"], benzersiz: ["user_id"], siniri: 1, surumlu: true,
    sutunlar: {
      sema_ver: { tip: "tamsayi", vars: 1 }, kdf_alg: { tip: "secim", d: ["PBKDF2-SHA256", "PBKDF2-SHA384"], vars: "PBKDF2-SHA256" }, kdf_iter: { tip: "tamsayi", vars: 600000 },
      kdf_salt: metin(64, true), dek_parola: metin(400, true), dek_kurtarma: metin(400), parola_tur: { tip: "secim", d: ["giris", "kasa"], vars: "giris" },
      rev: { tip: "tamsayi", vars: 1 }, created_at: { tip: "olusturma" }, updated_at: { tip: "guncelleme" },
    },
  },
  notlar: {
    vt: "notlar", yetki: "not_modulu_yetkili", anahtar: ["id"], benzersiz: ["id"], siniri: 20000, surumlu: true, sayfa: 100,
    sutunlar: {
      id: { tip: "kimlik" }, ciphertext: metin(700000, true), iv: metin(16, true), sema_ver: { tip: "tamsayi", vars: 1 }, rev: { tip: "tamsayi", vars: 1 },
      silindi_at: { tip: "zaman" }, created_at: { tip: "olusturma" }, updated_at: { tip: "guncelleme" },
    },
  },
  // Not eklerinin kayıtları (dosyaların kendisi R2'de, şifreli). Anahtar yalnızca sahibinin klasörü olabilir: notlar/<uid>/<uuid>.
  not_ek_kayitlari: {
    vt: "notlar", yetki: "not_modulu_yetkili", anahtar: ["r2_key"], benzersiz: ["r2_key"], siniri: 20000,
    denetle: (k, uid) => new RegExp(`^notlar/${uid}/[0-9a-f-]{36}$`, "i").test(k.r2_key),
    sutunlar: { r2_key: metin(200, true), boyut_bayt: { tip: "tamsayi", vars: 0 }, created_at: { tip: "olusturma" } },
  },
};
const ORTAK_SEMA = [
  `CREATE TABLE IF NOT EXISTS _tasinan (tablo TEXT NOT NULL, user_id TEXT NOT NULL, zaman TEXT NOT NULL, PRIMARY KEY (tablo, user_id))`,
  `CREATE TABLE IF NOT EXISTS _silinen (tablo TEXT NOT NULL, anahtar TEXT NOT NULL, PRIMARY KEY (tablo, anahtar))`,
  `CREATE TABLE IF NOT EXISTS sistem_saglik (id INTEGER PRIMARY KEY, zaman TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS _kullanicilar (user_id TEXT PRIMARY KEY, ad TEXT, guncelleme TEXT)`,
];
export const SEMA = {
  icerik: [
    `CREATE TABLE IF NOT EXISTS havastil_konumlari (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, ad TEXT NOT NULL, yer_adi TEXT, enlem REAL NOT NULL, boylam REAL NOT NULL, ikon TEXT, ulke TEXT, admin1 TEXT, ilce TEXT, mahalle TEXT, sokak TEXT, sira INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT, UNIQUE (user_id, ad))`,
    `CREATE TABLE IF NOT EXISTS havastil_tercihleri (user_id TEXT PRIMARY KEY, tolerans INTEGER NOT NULL DEFAULT 0, senaryo TEXT NOT NULL DEFAULT 'toplu', stil TEXT DEFAULT 'auto', canta TEXT DEFAULT 'el', updated_at TEXT)`,
    `CREATE TABLE IF NOT EXISTS havastil_ai_kasasi (user_id TEXT NOT NULL, saglayici TEXT NOT NULL, sifreli TEXT NOT NULL, model TEXT, guncelleme TEXT, PRIMARY KEY (user_id, saglayici))`,
    ...ORTAK_SEMA,
  ],
  notlar: [
    `CREATE TABLE IF NOT EXISTS not_kasasi (user_id TEXT PRIMARY KEY, sema_ver INTEGER NOT NULL DEFAULT 1, kdf_alg TEXT NOT NULL DEFAULT 'PBKDF2-SHA256', kdf_iter INTEGER NOT NULL DEFAULT 600000, kdf_salt TEXT NOT NULL, dek_parola TEXT NOT NULL, dek_kurtarma TEXT, parola_tur TEXT NOT NULL DEFAULT 'giris', rev INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT)`,
    `CREATE TABLE IF NOT EXISTS notlar (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, ciphertext TEXT NOT NULL, iv TEXT NOT NULL, sema_ver INTEGER NOT NULL DEFAULT 1, rev INTEGER NOT NULL DEFAULT 1, silindi_at TEXT, created_at TEXT NOT NULL, updated_at TEXT)`,
    `CREATE INDEX IF NOT EXISTS notlar_kullanici_idx ON notlar (user_id, updated_at DESC)`,
    `CREATE TABLE IF NOT EXISTS not_ek_kayitlari (r2_key TEXT PRIMARY KEY, user_id TEXT NOT NULL, boyut_bayt INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`,
    `CREATE INDEX IF NOT EXISTS not_ek_kullanici_idx ON not_ek_kayitlari (user_id, created_at)`,
    ...ORTAK_SEMA,
  ],
};

class Hata extends Error { constructor(durum, mesaj, kod) { super(mesaj); this.durum = durum; this.kod = kod; } }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const semaHazir = new WeakSet();
export async function baglan(env, vt) {
  const db = env[VERITABANLARI[vt]];
  if (!db) throw new Hata(500, `${VERITABANLARI[vt]} bağlantısı eklenmemiş.`, "ayar");
  if (!semaHazir.has(db)) { await db.batch(SEMA[vt].map((q) => db.prepare(q))); await adSutunuKur(db, vt); semaHazir.add(db); }
  return db;
}
const tablolari = (vt) => Object.keys(TABLOLAR).filter((t) => TABLOLAR[t].vt === vt);

/* ------------------------------ kullanıcı adı ------------------------------
 * Her veri tablosunda `kullanici_adi` sütunu vardır (D1 konsolunda ve gezginde okunur olsun diye). Ad tek yerden,
 * `_kullanicilar` tablosundan gelir; tetikleyiciler hem yeni satıra yazar hem ad değişince tüm satırları günceller. */
export function tetikSql(t) {
  const yay = `BEGIN UPDATE ${t} SET kullanici_adi = NEW.ad WHERE user_id = NEW.user_id; END`;
  return [
    `CREATE TRIGGER IF NOT EXISTS ad_yaz_${t} AFTER INSERT ON ${t} BEGIN UPDATE ${t} SET kullanici_adi = (SELECT ad FROM _kullanicilar WHERE user_id = NEW.user_id) WHERE rowid = NEW.rowid; END`,
    `CREATE TRIGGER IF NOT EXISTS ad_yeni_${t} AFTER INSERT ON _kullanicilar ${yay}`,
    `CREATE TRIGGER IF NOT EXISTS ad_degisti_${t} AFTER UPDATE OF ad ON _kullanicilar ${yay}`,
  ];
}
async function adSutunuKur(db, vt) {
  const tetik = [];
  for (const t of tablolari(vt)) {
    const { results } = await db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all();
    if (!results.some((s) => s.name === "kullanici_adi")) {
      try { await db.prepare(`ALTER TABLE ${t} ADD COLUMN kullanici_adi TEXT`).run(); }
      catch (h) { if (!/duplicate column/i.test(String(h?.message))) throw h; }
    }
    tetik.push(...tetikSql(t));
  }
  await db.batch(tetik.map((q) => db.prepare(q)));
}
/** Verilen üyelerin güncel adını Supabase'ten okuyup bağlı tüm D1'lere yazar (değişmeyen ada hiç yazılmaz). */
export async function adEsitle(env, idler) {
  const liste = [...new Set(idler)].filter((x) => UUID.test(String(x)));
  const adlar = [];
  for (let i = 0; i < liste.length; i += 80) {
    const r = await sb(env, `/rest/v1/profiles?id=in.(${liste.slice(i, i + 80).map(encodeURIComponent).join(",")})&select=id,full_name`);
    if (!r.ok) return false;
    adlar.push(...(await r.json()).map((p) => ({ u: p.id, a: (p.full_name || "").trim() || null })));
  }
  if (!adlar.length) return true;
  for (const vt of Object.keys(VERITABANLARI)) {
    if (!env[VERITABANLARI[vt]]) continue;
    const db = await baglan(env, vt);
    await db.prepare("INSERT INTO _kullanicilar (user_id, ad, guncelleme) SELECT json_extract(value,'$.u'), json_extract(value,'$.a'), ? FROM json_each(?) WHERE true ON CONFLICT (user_id) DO UPDATE SET ad = excluded.ad, guncelleme = excluded.guncelleme WHERE _kullanicilar.ad IS NOT excluded.ad")
      .bind(new Date().toISOString(), JSON.stringify(adlar)).run();
  }
  return true;
}
const adBakildi = new Map(); // uid → son eşitleme (Worker örneği başına; en çok 10 dakikada bir Supabase'e sorulur)
async function adTazele(env, uid) {
  if (Date.now() - (adBakildi.get(uid) || 0) < 600_000) return;
  try { if (await adEsitle(env, [uid])) adBakildi.set(uid, Date.now()); } catch (h) { console.error("ad eşitleme:", h); }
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
async function yetkiSor(env, o, ad, arg = {}) {
  const r = await sb(env, `/rest/v1/rpc/${ad}`, { method: "POST", headers: { Authorization: o.auth, "Content-Type": "application/json" }, body: JSON.stringify(arg) });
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
  if (kural.tip === "json") { const s = typeof v === "string" ? v : JSON.stringify(v); let o; try { o = JSON.parse(s); } catch { o = null; } if (!o || typeof o !== "object" || s.length > kural.en) throw new Hata(400, `${ad} geçersiz ya da çok büyük.`, "23514"); return s; }
  if (kural.tip === "olusturma" || kural.tip === "guncelleme" || kural.tip === "zaman") return Number.isNaN(Date.parse(v)) ? new Date().toISOString() : new Date(v).toISOString();
  if (kural.tip === "kimlik") return UUID.test(String(v)) ? String(v) : crypto.randomUUID();
  throw new Hata(400, "Geçersiz sütun.");
}
const sutunlariSec = (t) => ["user_id", ...Object.keys(t.sutunlar)];
function sutunKontrol(t, ad) { if (!sutunlariSec(t).includes(ad)) throw new Hata(400, `column ${ad} does not exist`, "42703"); return ad; }
const coz = (t, satir) => Object.fromEntries(Object.entries(satir).map(([k, v]) => [k, t.sutunlar[k]?.tip === "json" && typeof v === "string" ? JSON.parse(v) : v]));
const anahtarDegeri = (t, s) => t.anahtar.map((a) => s[a]).join("|");
// Taşıma/temizlik karşılaştırmalarında anahtara SAHİP de katılır: başkasının aynı kimlikli satırı "taşınmış" sayılmaz.
const kimlikSutunlari = (t) => [...new Set([...t.anahtar, "user_id"])];
const sahipliAnahtar = (t, s) => kimlikSutunlari(t).map((a) => s[a]).join("|");
const sahipliSql = (t) => kimlikSutunlari(t).join(" || '|' || ");

/* ------------------------------ toplu yazma ------------------------------ */
/** Ham satırı doğrular ve eksik alanları varsayılanla doldurur; geçersizse null. */
function hazirla(t, ham, uid) {
  if (!ham || typeof ham !== "object" || !UUID.test(String(uid))) return null;
  const k = { user_id: uid };
  for (const [ad, kural] of Object.entries(t.sutunlar)) {
    let v = null;
    try { v = dogrula(ad, kural, ham[ad]); } catch { if (kural.zorunlu) return null; }
    if (v === null) {
      if (kural.vars !== undefined) v = kural.vars;
      else if (kural.tip === "olusturma") v = new Date().toISOString();
      else if (kural.tip === "kimlik") v = crypto.randomUUID();
    }
    k[ad] = v;
  }
  return t.denetle && !t.denetle(k, uid) ? null : k;
}
/** Satırları JSON parçaları hâlinde TEK sorguyla yazar (D1'in istek başına sorgu sınırına takılmaz). Dönüş: değişen satır sayısı. */
async function topluYaz(db, tablo, satirlar, { uzerine = false, tasinaniAtla = false } = {}) {
  const t = TABLOLAR[tablo], adlar = sutunlariSec(t);
  const parcalar = [];
  let parca = [], boy = 0;
  for (const s of satirlar) {
    const m = JSON.stringify(s);
    if (parca.length && boy + m.length > 900_000) { parcalar.push(parca); parca = []; boy = 0; }
    parca.push(m); boy += m.length;
  }
  if (parca.length) parcalar.push(parca);
  let degisen = 0;
  const atla = tasinaniAtla
    ? `json_extract(value,'$.user_id') NOT IN (SELECT user_id FROM _tasinan WHERE tablo = '${tablo}') AND ${kimlikSutunlari(t).map((a) => `json_extract(value,'$.${a}')`).join(" || '|' || ")} NOT IN (SELECT anahtar FROM _silinen WHERE tablo = '${tablo}')`
    : "true";
  // Var olanın üstüne yazarken satırın sahibi DEĞİŞMEZ ve başkasının satırı ezilmez.
  const guncellenen = adlar.filter((a) => a !== "user_id" && !t.anahtar.includes(a) && !t.benzersiz.includes(a));
  const cakisma = uzerine && guncellenen.length
    ? ` ON CONFLICT (${t.anahtar.join(",")}) DO UPDATE SET ${guncellenen.map((a) => `${a} = excluded.${a}`).join(", ")} WHERE ${tablo}.user_id = excluded.user_id`
    : " ON CONFLICT DO NOTHING";
  for (const p of parcalar) {
    const r = await db.prepare(`INSERT INTO ${tablo} (${adlar.join(",")}) SELECT ${adlar.map((a) => `json_extract(value,'$.${a}')`).join(",")} FROM json_each(?) WHERE ${atla}${cakisma} RETURNING 1 AS x`).bind(`[${p.join(",")}]`).all();
    degisen += r.results?.length || 0;   // meta.changes tetikleyicilerin yazdıklarını da sayar
  }
  return degisen;
}

/* ------------------------------ Supabase'ten taşıma ------------------------------ */
const sayfaBoyu = (t) => t.sayfa || 500;
async function supabaseSayfa(env, tablo, ofset, { uid, sutunlar = "*" } = {}) {
  const t = TABLOLAR[tablo];
  const r = await sb(env, `/rest/v1/${tablo}?select=${sutunlar}${uid ? `&user_id=eq.${encodeURIComponent(uid)}` : ""}&order=${t.anahtar.map((a) => `${a}.asc`).join(",")}&limit=${sayfaBoyu(t)}&offset=${ofset}`);
  // Tablo Supabase'te hiç yoksa taşınacak bir şey yoktur; diğer hatalarda istek başarısız olur (veri kaybı olmasın).
  if (r.status === 404) return [];
  if (!r.ok) throw new Hata(502, "Eski kayıtlar okunamadı; birazdan tekrar dene.", "502");
  return r.json();
}
/** Bir üyenin bir tablodaki eski kayıtları ilk erişimde bir kez kopyalanır (_tasinan işareti). */
async function tasi(env, db, tablo, uid) {
  if (await db.prepare("SELECT 1 AS x FROM _tasinan WHERE tablo = ? AND user_id = ?").bind(tablo, uid).first()) return;
  const t = TABLOLAR[tablo];
  for (let sayfa = 0; ; sayfa++) {
    if (sayfa >= 20) throw new Hata(503, "Kayıtların çok; Site Sahibi panelden toplu taşımayı çalıştırmalı.", "503");
    const satirlar = await supabaseSayfa(env, tablo, sayfa * sayfaBoyu(t), { uid });
    if (satirlar.length) await topluYaz(db, tablo, satirlar.map((s) => hazirla(t, s, uid)).filter(Boolean), { tasinaniAtla: true });
    if (satirlar.length < sayfaBoyu(t)) break;
  }
  await db.prepare("INSERT OR IGNORE INTO _tasinan (tablo, user_id, zaman) VALUES (?, ?, ?)").bind(tablo, uid, new Date().toISOString()).run();
}
/** Site Sahibi: TÜM üyelerin satırlarını sayfa sayfa kopyalar; son sayfada kopyalanan üyeler işaretlenir. */
export async function topluTasi(env, tablo, ofset) {
  const t = TABLOLAR[tablo], db = await baglan(env, t.vt);
  const satirlar = await supabaseSayfa(env, tablo, ofset);
  const kopyalanan = satirlar.length ? await topluYaz(db, tablo, satirlar.map((s) => hazirla(t, s, s.user_id)).filter(Boolean), { tasinaniAtla: true }) : 0;
  const sonraki = satirlar.length < sayfaBoyu(t) ? null : ofset + satirlar.length;
  if (sonraki === null) await db.prepare(`INSERT OR IGNORE INTO _tasinan (tablo, user_id, zaman) SELECT DISTINCT '${tablo}', user_id, ? FROM ${tablo}`).bind(new Date().toISOString()).run();
  return { okunan: satirlar.length, kopyalanan, sonraki };
}
/** D1'de ya da silinenler listesinde OLMAYAN anahtarlar (henüz taşınmamış satırlar). */
async function eksikAnahtarlar(db, tablo, anahtarlar) {
  if (!anahtarlar.length) return new Set();
  const t = TABLOLAR[tablo];
  const { results } = await db.prepare(`SELECT value AS a FROM json_each(?) WHERE value NOT IN (SELECT ${sahipliSql(t)} FROM ${tablo}) AND value NOT IN (SELECT anahtar FROM _silinen WHERE tablo = '${tablo}')`).bind(JSON.stringify(anahtarlar)).all();
  return new Set((results || []).map((x) => x.a));
}
const anahtarSutunlari = (t) => kimlikSutunlari(t).join(",");
export async function dogrulaTasima(env, tablo, ofset) {
  const t = TABLOLAR[tablo], db = await baglan(env, t.vt);
  const satirlar = await supabaseSayfa(env, tablo, ofset, { sutunlar: anahtarSutunlari(t) });
  const eksik = await eksikAnahtarlar(db, tablo, satirlar.map((s) => sahipliAnahtar(t, s)));
  return { supabase: satirlar.length, eksik: eksik.size, sonraki: satirlar.length < sayfaBoyu(t) ? null : ofset + satirlar.length };
}
/** Supabase'teki kopyayı siler — YALNIZCA D1'de bulunduğu (ya da D1'de bilerek silindiği) o anda doğrulanan satırları. */
export async function supabaseTemizle(env, tablo, ofset) {
  const t = TABLOLAR[tablo], db = await baglan(env, t.vt);
  const satirlar = await supabaseSayfa(env, tablo, ofset, { sutunlar: anahtarSutunlari(t) });
  const eksik = await eksikAnahtarlar(db, tablo, satirlar.map((s) => sahipliAnahtar(t, s)));
  const silinecek = satirlar.filter((s) => !eksik.has(sahipliAnahtar(t, s)));
  for (let i = 0; i < silinecek.length; i += 50) {
    const p = silinecek.slice(i, i + 50), e = encodeURIComponent;
    const suzgec = t.anahtar.length === 1
      ? `${t.anahtar[0]}=in.(${p.map((s) => e(s[t.anahtar[0]])).join(",")})`
      : `or=(${p.map((s) => `and(${t.anahtar.map((a) => `${a}.eq.${e(s[a])}`).join(",")})`).join(",")})`;
    const r = await sb(env, `/rest/v1/${tablo}?${suzgec}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
    if (!r.ok) throw new Hata(502, `${tablo}: Supabase kopyası silinemedi (HTTP ${r.status}).`, "502");
  }
  // Silinenler sayfadan düştüğü için bir sonraki sayfa yalnızca geride kalan (eksik) satır sayısı kadar ilerler.
  const geride = satirlar.length - silinecek.length;
  return { silinen: silinecek.length, eksik: geride, sonraki: satirlar.length < sayfaBoyu(t) ? null : ofset + geride };
}

/* ------------------------------ sorgu ------------------------------ */
function kosul(t, uid, filtreler = []) {
  const ne = ["user_id = ?"], degerler = [uid];
  for (const [sutun, islem, deger] of filtreler) {
    if (sutun === "user_id") continue;                     // kimlik her zaman oturumdan
    sutunKontrol(t, sutun);
    if (islem === "in") {
      if (!Array.isArray(deger) || deger.length > 1000) throw new Hata(400, "Geçersiz süzgeç.");
      ne.push(`${sutun} IN (SELECT value FROM json_each(?))`); degerler.push(JSON.stringify(deger));
    } else {
      if (islem !== "eq" && islem !== "neq") throw new Hata(400, "Geçersiz süzgeç.");
      ne.push(`${sutun} ${islem === "eq" ? "=" : "<>"} ?`); degerler.push(deger);
    }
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
    const limit = Math.min(Math.max(Number(g.limit) || 500, 1), 500);
    const ofset = Math.max(Number.parseInt(g.ofset, 10) || 0, 0);
    const { results } = await db.prepare(`SELECT ${istenen.join(",")} FROM ${g.tablo} WHERE ${ne}${sira ? ` ORDER BY ${sira}` : ""} LIMIT ${limit} OFFSET ${ofset}`).bind(...degerler).all();
    return { veri: (results || []).map((s) => coz(t, s)), adet: null };
  }
  if (g.islem === "delete") {
    const donen = [...new Set([...istenen, ...kimlikSutunlari(t)])];
    const { results } = await db.prepare(`DELETE FROM ${g.tablo} WHERE ${ne} RETURNING ${donen.join(",")}`).bind(...degerler).all();
    // Silinen anahtarlar not edilir: taşıma onları geri getirmez, Supabase temizliği de "eksik" saymaz.
    if (results?.length) await db.prepare(`INSERT OR IGNORE INTO _silinen (tablo, anahtar) SELECT '${g.tablo}', value FROM json_each(?)`).bind(JSON.stringify(results.map((s) => sahipliAnahtar(t, s)))).run();
    return { veri: (results || []).map((s) => coz(t, Object.fromEntries(istenen.map((a) => [a, s[a]])))) };
  }
  if (g.islem === "update") {
    const kayit = {};
    for (const [ad, v] of Object.entries(g.veri || {})) {
      if (ad === "user_id" || ad === "kullanici_adi" || ad === "id" || t.anahtar.includes(ad) || (t.surumlu && (ad === "rev" || ad === "created_at"))) continue;
      sutunKontrol(t, ad); kayit[ad] = dogrula(ad, t.sutunlar[ad], v);
    }
    for (const [ad, kural] of Object.entries(t.sutunlar)) if (kural.tip === "guncelleme" && (t.surumlu || !(ad in kayit))) kayit[ad] = new Date().toISOString();
    const adlar = Object.keys(kayit);
    if (!adlar.length) throw new Hata(400, "Güncellenecek alan yok.");
    const atama = [...adlar.map((a) => `${a} = ?`), ...(t.surumlu ? ["rev = rev + 1"] : [])];
    const { results } = await db.prepare(`UPDATE ${g.tablo} SET ${atama.join(", ")} WHERE ${ne} RETURNING ${istenen.join(",")}`).bind(...adlar.map((a) => kayit[a]), ...degerler).all();
    return { veri: (results || []).map((s) => coz(t, s)) };
  }
  if (g.islem === "insert" || g.islem === "upsert") {
    const liste = Array.isArray(g.veri) ? g.veri : [g.veri];
    if (!liste.length || liste.length > 20) throw new Hata(400, "Geçersiz veri.");
    const sonuc = [];
    for (const ham of liste) {
      const kayit = { user_id: uid };
      for (const [ad, kural] of Object.entries(t.sutunlar)) {
        if (t.surumlu && (ad === "rev" || ad === "created_at" || ad === "updated_at")) continue;
        if (ham?.[ad] !== undefined) kayit[ad] = dogrula(ad, kural, ham[ad]);
        else if (kural.zorunlu) throw new Hata(400, `${ad} boş olamaz.`, "23502");
      }
      for (const ad of Object.keys(ham || {})) if (ad !== "user_id" && ad !== "kullanici_adi") sutunKontrol(t, ad);
      if (t.denetle && !t.denetle(kayit, uid)) throw new Hata(403, "Bu anahtar senin klasörüne ait değil.", "42501");
      if (t.sutunlar.id) kayit.id ||= crypto.randomUUID();
      if (t.sutunlar.created_at) kayit.created_at ||= new Date().toISOString();
      if (t.surumlu) { kayit.rev = 1; kayit.updated_at = kayit.created_at; }
      const mevcut = await db.prepare(`SELECT user_id FROM ${g.tablo} WHERE ${t.benzersiz.map((a) => `${a} = ?`).join(" AND ")}`).bind(...t.benzersiz.map((a) => kayit[a])).first();
      if (mevcut && (g.islem === "insert" || mevcut.user_id !== uid)) throw new Hata(409, "duplicate key value violates unique constraint", "23505");
      if (!mevcut && (await db.prepare(`SELECT COUNT(*) AS n FROM ${g.tablo} WHERE user_id = ?`).bind(uid).first()).n >= t.siniri) throw new Hata(400, `Kayıt sınırına ulaşıldı (en fazla ${t.siniri}).`, "P0001");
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
async function yedekAl(env, vt, uid, hepsi) {
  const db = await baglan(env, vt);
  const tablolar = {};
  for (const ad of tablolari(vt)) {
    const { results } = await (hepsi ? db.prepare(`SELECT * FROM ${ad}`) : db.prepare(`SELECT * FROM ${ad} WHERE user_id = ?`).bind(uid)).all();
    tablolar[ad] = (results || []).map((s) => coz(TABLOLAR[ad], s));
  }
  return { tur: `d1-${vt}`, surum: 1, kapsam: hepsi ? "tum-uyeler" : "kendi", alindi: new Date().toISOString(), tablolar };
}
/** mod "eksikleri": var olanlara dokunulmaz; "uzerine": aynı anahtarlı satır güncellenir. Sahip olmayan yalnızca KENDİ satırlarını yükler. */
async function geriYukle(env, o, sahip, paket) {
  const uid = o.uid;
  if (!paket?.tablolar || !Object.keys(VERITABANLARI).some((v) => paket.tur === `d1-${v}`)) throw new Hata(400, "Bu dosya bir D1 yedeği değil.");
  const uzerine = paket.mod === "uzerine";
  const sayilar = {};
  for (const [ad, satirlar] of Object.entries(paket.tablolar)) {
    const t = Object.hasOwn(TABLOLAR, ad) ? TABLOLAR[ad] : null;
    if (!t || !Array.isArray(satirlar)) continue;
    if (!sahip && !(await yetkiSor(env, o, t.yetki))) throw new Hata(403, `${ad}: bu bölüm için yetkin yok.`, "42501");
    const db = await baglan(env, t.vt);
    await tasi(env, db, ad, uid);
    // Aynı anahtar pakette iki kez olamaz (sahip olmayanın satırları kendi hesabına bağlanınca çakışabilir).
    let hazir = [...new Map(satirlar.map((s) => hazirla(t, s, sahip && UUID.test(String(s?.user_id)) ? s.user_id : uid)).filter(Boolean).map((s) => [anahtarDegeri(t, s), s])).values()];
    const anahtarlar = JSON.stringify(hazir.map((s) => anahtarDegeri(t, s)));
    const { results: eskiler } = await db.prepare(`SELECT ${t.anahtar.join(" || '|' || ")} AS a FROM ${ad} WHERE ${t.anahtar.join(" || '|' || ")} IN (SELECT value FROM json_each(?))`).bind(anahtarlar).all();
    const varOlanlar = new Set((eskiler || []).map((x) => x.a)), varOlan = varOlanlar.size;
    if (!sahip && hazir.length) {   // kişi başı sınırı aşan yeni satırlar atlanır
      let yer = t.siniri - (await db.prepare(`SELECT COUNT(*) AS n FROM ${ad} WHERE user_id = ?`).bind(uid).first()).n;
      hazir = hazir.filter((s) => varOlanlar.has(anahtarDegeri(t, s)) || yer-- > 0);
    }
    const degisen = hazir.length ? await topluYaz(db, ad, hazir, { uzerine }) : 0;
    const guncellenen = uzerine ? Math.min(varOlan, degisen) : 0;
    const eklenen = degisen - guncellenen;
    if (hazir.length) await db.prepare(`DELETE FROM _silinen WHERE tablo = '${ad}' AND anahtar IN (SELECT value FROM json_each(?)) AND anahtar IN (SELECT ${sahipliSql(t)} FROM ${ad})`).bind(JSON.stringify(hazir.map((s) => sahipliAnahtar(t, s)))).run();
    sayilar[ad] = { eklenen, guncellenen, atlanan: satirlar.length - eklenen - guncellenen };
  }
  return { basarili: true, sayilar };
}
/** Sistem/kişisel yedek (ZIP) için sayfalı satır okuma. Kendi satırların herkese; başkalarınınki yalnızca Site Sahibine. */
async function satirOku(env, uid, sahip, g) {
  const t = Object.hasOwn(TABLOLAR, g.tablo) ? TABLOLAR[g.tablo] : null;
  if (!t) throw new Hata(404, "Tablo bulunamadı.", "42P01");
  const db = await baglan(env, t.vt);
  const uyeler = g.uyeler === "hepsi" ? null : Array.isArray(g.uyeler) ? g.uyeler.filter((x) => UUID.test(String(x))) : [uid];
  if (!sahip && (!uyeler || uyeler.some((x) => x !== uid))) throw new Hata(403, "Başkasının kayıtlarını yalnızca Site Sahibi okuyabilir.", "42501");
  const ofset = Math.max(Number.parseInt(g.ofset, 10) || 0, 0);
  if (!ofset) {          // ilk sayfada: istenen üyelerin henüz taşınmamış kayıtları kopyalanır (yedek eksik çıkmasın)
    if (uyeler) for (const u of uyeler.slice(0, 20)) await tasi(env, db, g.tablo, u);
    else for (let o = 0, n = 0; o !== null && n < 20; n++) o = (await topluTasi(env, g.tablo, o)).sonraki;
  }
  const adet = Math.min(Math.max(Number(g.adet) || 25, 1), 500);
  const sec = uyeler ? "WHERE user_id IN (SELECT value FROM json_each(?))" : "";
  const sorgu = db.prepare(`SELECT * FROM ${g.tablo} ${sec} ORDER BY ${t.anahtar.join(",")} LIMIT ${adet} OFFSET ${ofset}`);
  const { results } = await (uyeler ? sorgu.bind(JSON.stringify(uyeler)) : sorgu).all();
  return { satirlar: (results || []).map((s) => coz(t, s)) };
}

/* ------------------------------ sahip: sağlık, gezgin ------------------------------ */
async function d1Durum(env, vt) {
  const db = await baglan(env, vt);
  const saglik = {}, imza = new Date().toISOString();
  let boyut = null;
  const olc = async (ad, fn) => { const t = Date.now(); try { await fn(); saglik[ad] = { ok: true, ms: Date.now() - t }; } catch (h) { saglik[ad] = { ok: false, ms: Date.now() - t, hata: String(h?.message || h).slice(0, 200) }; } };
  await olc("yazma", async () => { boyut = (await db.prepare("INSERT OR REPLACE INTO sistem_saglik (id, zaman) VALUES (1, ?)").bind(imza).run()).meta?.size_after ?? null; });
  await olc("okuma", async () => { if ((await db.prepare("SELECT zaman FROM sistem_saglik WHERE id = 1").first())?.zaman !== imza) throw new Error("Yazılan değer geri okunamadı."); });
  const tablolar = [];
  for (const ad of tablolari(vt)) tablolar.push({ ad, satir: (await db.prepare(`SELECT COUNT(*) AS n FROM ${ad}`).first()).n });
  return { saglik, boyut_bayt: boyut, tablolar, vt_id: (vt === "notlar" ? env.D1_KIMLIK_NOTLAR : env.D1_KIMLIK) || null, zaman: imza };
}
/* ------------------------------ kripto sayacı ------------------------------ */
/** Kasa kayıtlarının KDF dağılımı (yalnızca sayı). D1'e henüz taşınmamış üyelerin Supabase'teki kasası da sayılır. */
export async function kasaSayaci(env) {
  const db = await baglan(env, "notlar");
  const [d1, tasinan, silinen] = await db.batch([
    db.prepare("SELECT user_id, kdf_alg FROM not_kasasi"),
    db.prepare("SELECT user_id FROM _tasinan WHERE tablo = 'not_kasasi'"),
    db.prepare("SELECT anahtar AS user_id FROM _silinen WHERE tablo = 'not_kasasi'"),
  ]);
  const kasa = new Map((d1.results || []).map((x) => [x.user_id, x.kdf_alg]));
  const atla = new Set([...(tasinan.results || []), ...(silinen.results || [])].map((x) => x.user_id));
  for (let bas = 0; ; bas += 1000) {
    const r = await sb(env, `/rest/v1/not_kasasi?select=user_id,kdf_alg&order=user_id&limit=1000&offset=${bas}`);
    if (r.status === 404) break;                                   // eski tablo kaldırılmış
    if (!r.ok) throw new Hata(502, "Eski kasa kayıtları okunamadı.", "502");
    const satirlar = await r.json();
    for (const s of satirlar) if (!kasa.has(s.user_id) && !atla.has(s.user_id)) kasa.set(s.user_id, s.kdf_alg);
    if (satirlar.length < 1000) break;
  }
  const dagilim = {};
  for (const alg of kasa.values()) { const a = alg || "PBKDF2-SHA256"; dagilim[a] = (dagilim[a] || 0) + 1; }
  return dagilim;
}

/* ------------------------------ silinen hesaplar ------------------------------ */
/** Profili artık olmayan üyelerin tüm satırlarını siler. Supabase okunamazsa HİÇBİR ŞEY silmez. */
export async function artikTemizle(env) {
  let toplam = 0;
  for (const vt of Object.keys(VERITABANLARI)) {
    if (!env[VERITABANLARI[vt]]) continue;
    const db = await baglan(env, vt);
    const adlar = [...tablolari(vt), "_tasinan", "_kullanicilar"];
    const { results } = await db.prepare(adlar.map((t) => `SELECT user_id FROM ${t}`).join(" UNION ")).all();
    const idler = (results || []).map((r) => r.user_id);
    const silinecek = [];
    for (let i = 0; i < idler.length; i += 80) {
      const parca = idler.slice(i, i + 80);
      const r = await sb(env, `/rest/v1/profiles?id=in.(${parca.map(encodeURIComponent).join(",")})&select=id`);
      if (!r.ok) return { silinen: toplam, hata: `profiles HTTP ${r.status}` };
      const var_ = new Set((await r.json()).map((x) => x.id));
      silinecek.push(...parca.filter((x) => !var_.has(x)));
    }
    // Toplu yanlış silmeye karşı emniyet: hiçbir üye bulunamadıysa ve birden çok üye varsa dur (yanlış proje adresi / anahtar).
    if (silinecek.length > 1 && silinecek.length === idler.length) return { silinen: toplam, hata: "Hiçbir profil bulunamadı; güvenlik için silinmedi." };
    if (silinecek.length) await db.batch(adlar.map((t) => db.prepare(`DELETE FROM ${t} WHERE user_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(silinecek))));
    toplam += silinecek.length;
    // Gece eşitlemesi: panelden/SQL'den değiştirilen adlar da yakalanır.
    await adEsitle(env, idler.filter((x) => !silinecek.includes(x)));
  }
  return { silinen: toplam };
}

/** Her D1 bağlantısına tek satırlık okuma (kota etkisi yok denecek kadar az). Hata metni dışarı verilmez, yalnızca türü. */
async function d1Sina(env) {
  const sonuc = {};
  for (const ad of Object.values(VERITABANLARI)) {
    const t = Date.now();
    if (!env[ad]) { sonuc[ad] = { ok: false, neden: "bağlantı yok" }; continue; }
    try { await env[ad].prepare("SELECT 1 FROM sqlite_master LIMIT 1").first(); sonuc[ad] = { ok: true, ms: Date.now() - t }; }
    catch (h) { sonuc[ad] = { ok: false, ms: Date.now() - t, neden: /limit|quota|exceed/i.test(String(h?.message)) ? "günlük kota dolmuş" : "sorgu başarısız" }; }
  }
  return sonuc;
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
      if (yol === "/saglik") return json({ ok: true, ad: "veri-api-worker", ...(url.searchParams.get("d1") === "1" ? { d1: await d1Sina(env) } : {}), kapali: await wkKapaliMi(), secretlar: { ICERIK_DB: !!env.ICERIK_DB, NOTLAR_DB: !!env.NOTLAR_DB, SUPABASE_URL: !!env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: !!env.SUPABASE_SERVICE_ROLE_KEY } });
      if (!IZINLI.test(origin)) return json({ message: "İzin verilmeyen kaynak." }, 403);
      const o = await oturum(env, istek);
      let govde = null;
      if (istek.method === "POST") { const t = await istek.text(); if (t.length > 8_000_000) throw new Hata(413, "İstek çok büyük."); try { govde = JSON.parse(t); } catch { throw new Hata(400, "Geçersiz JSON."); } }

      if (yol === "/sorgu" && govde) {
        const t = Object.hasOwn(TABLOLAR, govde.tablo) ? TABLOLAR[govde.tablo] : null;
        if (!t) throw new Hata(404, "relation does not exist", "42P01");
        // Silme, yetkisi sonradan kapatılan üyeye de açıktır (kendi verisini kaldırabilmeli).
        if (govde.islem !== "delete" && !(await yetkiSor(env, o, t.yetki))) {
          if (govde.islem === "select") return json({ veri: [], adet: 0 });
          throw new Hata(403, "permission denied", "42501");
        }
        const db = await baglan(env, t.vt);
        await tasi(env, db, govde.tablo, o.uid);
        await adTazele(env, o.uid);
        return json(await sorguCalistir(db, o.uid, govde));
      }
      // Yetki, Supabase'teki sayaç işleviyle aynı kuralla denetlenir (işlev yetkisize hata döndürür).
      if (yol === "/kripto-sayac") {
        const r = await sb(env, "/rest/v1/rpc/kripto_gecis_durumu", { method: "POST", headers: { Authorization: o.auth, "Content-Type": "application/json" }, body: "{}" });
        if (!r.ok) throw new Hata(403, "Bu işlem için yetkin yok.", "42501");
        return json({ not_kasasi: await kasaSayaci(env) });
      }
      const sahip = await sahipMi(env, o.uid);
      // Ad değişince site bunu hemen çağırır; Site Sahibi başka bir üye için de çağırabilir.
      if (yol === "/ad-esitle" && govde) return json({ ok: await adEsitle(env, [sahip && govde.uid ? govde.uid : o.uid]) });
      const vt = url.searchParams.get("vt") || "icerik";
      if (!Object.hasOwn(VERITABANLARI, vt)) throw new Hata(400, "Geçersiz veritabanı.");
      if (yol === "/yedek") {
        const db = await baglan(env, vt);
        for (const t of tablolari(vt)) await tasi(env, db, t, o.uid);
        return json(await yedekAl(env, vt, o.uid, sahip && url.searchParams.get("kapsam") === "hepsi"));
      }
      if (yol === "/geri-yukle" && govde) return json(await geriYukle(env, o, sahip, govde));
      if (yol === "/satirlar" && govde) return json(await satirOku(env, o.uid, sahip, govde));
      // Kilitli kasa temizliği: Yetki Ayarları'nda izin verilen yönetici de yapabilir (yetkiyi Supabase söyler).
      if (yol === "/kasa-listesi" || (yol === "/kasa-sil" && govde)) {
        if (!(await yetkiSor(env, o, "kilitli_kasa_temizleme_yetkili"))) throw new Hata(403, "Bu işlem için yetkin yok.", "42501");
        const db = await baglan(env, "notlar");
        if (yol === "/kasa-listesi") {
          const { results } = await db.prepare("SELECT k.user_id, k.created_at AS kasa_tarihi, (SELECT COUNT(*) FROM notlar n WHERE n.user_id = k.user_id) AS not_sayisi, (SELECT COUNT(*) FROM not_ek_kayitlari e WHERE e.user_id = k.user_id) AS ek_sayisi, (SELECT COALESCE(SUM(boyut_bayt),0) FROM not_ek_kayitlari e WHERE e.user_id = k.user_id) AS ek_bayt FROM not_kasasi k WHERE k.user_id <> ?").bind(o.uid).all();
          const uygun = [];                                  // yönetici, başka yöneticinin / sahibin kasasını göremez
          for (const k of (results || []).slice(0, 40)) if (await yetkiSor(env, o, "_kilitli_kasa_hedef_uygun_mu", { p_user: k.user_id })) uygun.push(k);
          return json({ kasalar: uygun });
        }
        const hedef = String(govde.hedef || "");
        if (!UUID.test(hedef) || hedef === o.uid) throw new Hata(400, "Geçersiz hedef.");
        if (!(await yetkiSor(env, o, "_kilitli_kasa_hedef_uygun_mu", { p_user: hedef }))) throw new Hata(403, "Bu kasayı temizleme yetkin yok.", "42501");
        await tasi(env, db, "notlar", hedef); await tasi(env, db, "not_kasasi", hedef); await tasi(env, db, "not_ek_kayitlari", hedef);
        await sorguCalistir(db, hedef, { tablo: "not_ek_kayitlari", islem: "delete" });
        const n = await sorguCalistir(db, hedef, { tablo: "notlar", islem: "delete" });
        await sorguCalistir(db, hedef, { tablo: "not_kasasi", islem: "delete" });
        return json({ not: n.veri.length });
      }
      if (!sahip) throw new Hata(403, "Bu işlem yalnızca Site Sahibine açık.", "42501");
      if (yol === "/d1-durum") return json(await d1Durum(env, vt));
      if (yol === "/d1-satirlar") {
        const tablo = url.searchParams.get("tablo") || "";
        if (!Object.hasOwn(TABLOLAR, tablo)) throw new Hata(404, "Tablo bulunamadı.");
        const ofset = Math.max(0, Number.parseInt(url.searchParams.get("ofset") || "0", 10) || 0);
        const { results } = await (await baglan(env, TABLOLAR[tablo].vt)).prepare(`SELECT * FROM ${tablo} LIMIT 20 OFFSET ?`).bind(ofset).all();
        return json({ satirlar: (results || []).map((s) => coz(TABLOLAR[tablo], s)) });
      }
      if (["/tasi-hepsi", "/dogrula", "/supabase-temizle"].includes(yol) && govde) {
        if (!Object.hasOwn(TABLOLAR, govde.tablo)) throw new Hata(404, "Tablo bulunamadı.");
        const ofset = Math.max(0, Number.parseInt(govde.ofset, 10) || 0);
        if (yol === "/tasi-hepsi") return json(await topluTasi(env, govde.tablo, ofset));
        if (yol === "/dogrula") return json(await dogrulaTasima(env, govde.tablo, ofset));
        if (govde.onay !== "SIL") throw new Hata(400, "Onay eksik.");
        return json(await supabaseTemizle(env, govde.tablo, ofset));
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

const kmYol = (istek) => new URL(istek.url).pathname.replace(/\/+$/, "");
// Hangi istek yazma sayılır: null = okuma, aksi halde kilit alanı.
async function kmAlan(istek) {
  if (istek.method !== "POST") return null;
  const yol = kmYol(istek);
  if (yol === "/geri-yukle" || yol === "/kasa-sil") return "yonetim";
  if (yol !== "/sorgu") return null;
  const g = await istek.clone().json().catch(() => null);
  if (!g || g.islem === "select") return null;
  if (!Object.hasOwn(TABLOLAR, g.tablo)) return "yonetim";
  return TABLOLAR[g.tablo].vt === "notlar" ? "notlar" : "hesap";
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
    const origin = istek.headers.get("Origin") || "";
    const red = (mesaj, durum, ek, bekle) => new Response(JSON.stringify({ error: mesaj, message: mesaj, code: String(durum), ...ek }), {
      status: durum,
      headers: { "Content-Type": "application/json", "Retry-After": bekle, "Cache-Control": "no-store", ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}) },
    });
    if (wkHizAsildiMi(istek)) return red("Çok fazla istek gönderdin. Bir dakika bekleyip tekrar dene.", 429, {}, "60");
    const saglik = new URL(istek.url).pathname.replace(/\/+$/, "") === "/saglik";   // kapalıyken de yanıt verir
    if (!saglik && istek.method !== "OPTIONS" && (await wkKapaliMi())) return red("Bu servis geçici olarak kapatıldı.", 503, { kapali: true }, "300");
    if (await kmEngelli(istek, env)) {
      const o = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ error: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", message: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", code: "42501", kilit: true }), {
        status: 503,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(/^(https:\/\/abdullah-eymen-asru\.(github\.io|pages\.dev)|http:\/\/localhost(:\d+)?)$/.test(o) ? { "Access-Control-Allow-Origin": o, Vary: "Origin" } : {}) },
      });
    }
    return wkGuvenlikBasliklari(await ASIL_ISLEYICI.fetch(istek, env, ctx));
  },
  scheduled: ASIL_ISLEYICI.scheduled,
};
