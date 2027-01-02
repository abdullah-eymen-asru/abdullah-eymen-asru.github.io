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
/* Supabase anahtarı: eski (eyJ…, JWT) anahtar Authorization başlığında da gönderilir; yeni (sb_publishable_/sb_secret_) anahtar YALNIZ apikey ile gider. */
const sbYetki = (k) => (String(k || "").startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {});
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
    `CREATE TABLE IF NOT EXISTS gundem_ogeler (user_id TEXT NOT NULL, tur TEXT NOT NULL, anahtar TEXT NOT NULL, sira INTEGER NOT NULL DEFAULT 0, veri TEXT NOT NULL, silme_id INTEGER, PRIMARY KEY (user_id, tur, anahtar))`,
    `CREATE INDEX IF NOT EXISTS gundem_ogeler_silme_idx ON gundem_ogeler (silme_id) WHERE silme_id IS NOT NULL`,
    `CREATE TABLE IF NOT EXISTS gundem_tercih (user_id TEXT PRIMARY KEY, veri TEXT NOT NULL, guncelleme TEXT)`,
    `CREATE TABLE IF NOT EXISTS gundem_akis (user_id TEXT NOT NULL, kaynak TEXT NOT NULL, son_cekim INTEGER NOT NULL DEFAULT 0, veri TEXT NOT NULL, PRIMARY KEY (user_id, kaynak))`,
    `CREATE TABLE IF NOT EXISTS gundem_silinen (id INTEGER PRIMARY KEY AUTOINCREMENT, hedef_id TEXT NOT NULL, silen_id TEXT NOT NULL, kapsam TEXT NOT NULL, zaman TEXT NOT NULL, geri_alindi INTEGER NOT NULL DEFAULT 0, tercih TEXT, adet TEXT)`,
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
  for (const t of [...tablolari(vt), ...(vt === "icerik" ? ["gundem_tercih"] : [])]) {   // öğe tablosuna ad yazılmaz (her öğe için ek yazma kotası harcardı)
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
const sb = (env, yol, ek = {}) => fetch(`${env.SUPABASE_URL}${yol}`, { ...ek, headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY), ...(ek.headers || {}) } });

/* 2FA sunucuda da zorunlu: doğrulanmış uygulaması olan hesap, kodu girmeden (AAL2 olmadan) işlem yapamaz.
   Jeton bu çağrıdan önce Supabase Auth'a doğrulatılmıştır; burada yalnızca içindeki "aal" alanı okunur. */
function aal2Eksik(kullanici, jeton) {
  if (!(kullanici?.factors || []).some((f) => f.status === "verified")) return false;
  try { return JSON.parse(atob(String(jeton).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal !== "aal2"; } catch { return true; }
}

async function oturum(env, istek) {
  const auth = istek.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) throw new Hata(401, "Oturum gerekli.", "401");
  const r = await sb(env, "/auth/v1/user", { headers: { Authorization: auth } });
  if (!r.ok) throw new Hata(401, "Oturum geçersiz veya süresi dolmuş.", "401");
  const u = await r.json();
  if (!u?.id) throw new Hata(401, "Oturum geçersiz.", "401");
  if (aal2Eksik(u, auth.slice(7))) throw new Hata(403, "İki aşamalı doğrulama kodunu girerek oturumu tamamla.", "403");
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

/* ------------------------------ taşınmış modüllerin Supabase kopyaları ------------------------------
   Kütüphane, profil ve bağlantı verileri kendi Worker'larında bir kez D1'e kopyalandı (aynı ICERIK_DB). Burada Site Sahibi
   önce bu kopyaların tam yedeğini indirir, sonra Supabase'teki satırları siler. D1 taşıması tamamlanmamışsa hiçbir şey silinmez. */
export const ESKI_GRUPLAR = {
  akademik: { bayrak: "akademik_durum", tablolar: [   // silme sırası: önce bağlı tablolar
    ["akademik_koleksiyon_ogeleri", ["koleksiyon_id", "kaynak_id"]], ["akademik_notlar", ["id"]], ["akademik_paylasimlari", ["id"]],
    ["akademik_eklenti_ayarlari", ["user_id"]], ["akademik_kaynaklar", ["id"]], ["akademik_koleksiyonlar", ["id"]]] },
  profil: { bayrak: "profil_durum", tablolar: [["profil_kayitlari", ["id"]]] },
  baglanti: { bayrak: "baglanti_durum", tablolar: [["r2_baglantilari", ["id"]], ["r2_baglanti_klasorleri", ["user_id", "yol"]]] },
};
async function eskiSupabase(env, tablo, anahtar) {
  const l = [];
  for (let i = 0; i < 30_000; i += 1000) {
    const r = await sb(env, `/rest/v1/${tablo}?select=*&order=${anahtar.join(",")}&limit=1000&offset=${i}`);
    if (r.status === 404) return l;                                   // tablo hiç kurulmamış
    if (!r.ok) throw new Hata(502, `${tablo}: Supabase okunamadı (HTTP ${r.status}).`, "502");
    const sayfa = await r.json(); l.push(...sayfa);
    if (sayfa.length < 1000) return l;
  }
  throw new Hata(413, `${tablo} beklenenden büyük.`);
}
export async function eskiDurum(env, grup) {
  const g = ESKI_GRUPLAR[grup];
  if (!g) throw new Hata(404, "Grup bulunamadı.");
  const db = await baglan(env, "icerik");
  const tasindi = await db.prepare(`SELECT 1 AS v FROM ${g.bayrak} WHERE ad = 'tasindi'`).first().catch(() => null);   // tablo yoksa: taşınmamış
  const tablolar = [];
  for (const [ad, anahtar] of g.tablolar) {
    const satirlar = await eskiSupabase(env, ad, anahtar);
    const kimlik = (s) => anahtar.map((a) => String(s[a])).join("|");
    const d1 = tasindi && satirlar.length ? new Set(((await db.prepare(`SELECT ${anahtar.join(", ")} FROM ${ad}`).all()).results || []).map(kimlik)) : new Set();
    tablolar.push({ tablo: ad, anahtar, satirlar, eksik: satirlar.filter((s) => !d1.has(kimlik(s))).map(kimlik) });
  }
  return { grup, tasindi: !!tasindi, tablolar };
}
/** `hepsi`: D1'de karşılığı olmayanlar (taşımadan sonra sitede silinmiş kayıtlar) da silinsin. */
export async function eskiSil(env, grup, hepsi) {
  const d = await eskiDurum(env, grup);
  if (!d.tasindi) throw new Hata(409, "Bu modülün D1 taşıması henüz tamamlanmamış; önce ilgili sayfayı bir kez aç.");
  const sonuc = [];
  for (const t of d.tablolar) {
    const atla = new Set(hepsi ? [] : t.eksik);
    const silinecek = t.satirlar.filter((s) => !atla.has(t.anahtar.map((a) => String(s[a])).join("|")));
    const e = (v) => encodeURIComponent(`"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`);
    for (let i = 0; i < silinecek.length; i += 40) {
      const p = silinecek.slice(i, i + 40);
      const suzgec = t.anahtar.length === 1
        ? `${t.anahtar[0]}=in.(${p.map((s) => e(s[t.anahtar[0]])).join(",")})`
        : `or=(${p.map((s) => `and(${t.anahtar.map((a) => `${a}.eq.${e(s[a])}`).join(",")})`).join(",")})`;
      const r = await sb(env, `/rest/v1/${t.tablo}?${suzgec}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
      if (!r.ok) throw new Hata(502, `${t.tablo}: silinemedi (HTTP ${r.status}).`, "502");
    }
    sonuc.push({ tablo: t.tablo, silinen: silinecek.length, birakilan: t.satirlar.length - silinecek.length });
  }
  return { grup, sonuc };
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
  if (vt === "icerik") {
    await gTasi(env, db, hepsi ? null : [uid]);
    tablolar[G_AD] = await gSatirOku(db, hepsi ? null : [uid]);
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
    if (ad === G_AD && Array.isArray(satirlar)) { sayilar[ad] = await gGeriYukle(env, o, sahip, await baglan(env, "icerik"), satirlar, uzerine); continue; }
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
  if (!t && g.tablo !== G_AD) throw new Hata(404, "Tablo bulunamadı.", "42P01");
  const db = await baglan(env, t ? t.vt : "icerik");
  const uyeler = g.uyeler === "hepsi" ? null : Array.isArray(g.uyeler) ? g.uyeler.filter((x) => UUID.test(String(x))) : [uid];
  if (!sahip && (!uyeler || uyeler.some((x) => x !== uid))) throw new Hata(403, "Başkasının kayıtlarını yalnızca Site Sahibi okuyabilir.", "42501");
  const ofset = Math.max(Number.parseInt(g.ofset, 10) || 0, 0);
  if (!t) {              // Gündem 360: üye başına tek satır biçiminde
    if (!ofset) await gTasi(env, db, uyeler);
    const adet = Math.min(Math.max(Number(g.adet) || 25, 1), 500);
    return { satirlar: (await gSatirOku(db, uyeler)).slice(ofset, ofset + adet) };
  }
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

/* ============================================================================
 * GÜNDEM 360 kullanıcı verisi (Supabase gundem_kullanici / gundem_akis → D1 `icerik`)
 * ----------------------------------------------------------------------------
 * D1'de bir satır en çok 2 MB olabildiği için her okundu işareti / yer imi / özel kaynak AYRI satırdır.
 * Kota ve erişim KURALLARI Supabase'te kalır (gundem_kotam / gundem_yetkisi_var_mi, migration 0177); burada uygulanır.
 * Silme "yumuşak"tır (silme_id): süre içinde geri alınır. Silinen veri Supabase'teki eski kopyadan da hemen silinir.
 * Dışa/içe aktarmada veri, eski `gundem_kullanici` satırı biçiminde görünür (yedekler uyumlu kalır).
 * ========================================================================== */
const G_AD = "gundem_kullanici";
const G_LISTE = {   // istek alanı → satır türü, anahtar alanı
  ozel_kaynaklar: { tur: "ozel", anahtar: "id", ad: "Özel kaynak", kota: "ozel_azami", en: 10000 },
  okunanlar: { tur: "okunan", anahtar: "h", ad: "Okundu işareti", kota: "okunan_azami", en: 100000 },
  yer_imleri: { tur: "yerimi", anahtar: "h", ad: "Okuma listesi", kota: "yerimi_azami", en: 100000 },
};
const G_KAPSAM = ["okunanlar", "yer_imleri", "ozel_kaynaklar", "tercih", "tumu"];
const nesne = (v) => v && typeof v === "object" && !Array.isArray(v);
const jsonOku = (m, yedek) => { try { return JSON.parse(m); } catch { return yedek; } };
/** Büyük listeyi D1'in metin sınırının altında JSON dizisi parçalarına böler. */
function gParcala(liste) {
  const parcalar = [];
  let p = [], boy = 0;
  for (const x of liste) {
    const m = JSON.stringify(x);
    if (p.length && boy + m.length > 800_000) { parcalar.push(`[${p.join(",")}]`); p = []; boy = 0; }
    p.push(m); boy += m.length + 1;
  }
  if (p.length) parcalar.push(`[${p.join(",")}]`);
  return parcalar;
}
/** İstemciden/yedekten gelen diziyi {u, t, k, s, v} satırlarına çevirir (geçersiz ve yinelenen öğeler atlanır). */
function gSatirlar(uid, alan, dizi) {
  const t = G_LISTE[alan], harita = new Map();
  (Array.isArray(dizi) ? dizi : []).slice(0, t.en).forEach((o, i) => {
    if (!nesne(o)) return;
    const k = String(o[t.anahtar] ?? "").slice(0, 64), v = JSON.stringify(o);
    if (!k || v.length > 4000 || harita.has(k)) return;
    // Okundu ve okuma listesi zamana göre (yeni üstte) sıralanır; özel kaynaklar kullanıcının sırasıyla.
    harita.set(k, { u: uid, t: t.tur, k, s: t.tur === "ozel" ? i : -(Number(o.z) || 0), v });
  });
  return [...harita.values()];
}
const gOgeYazSql = (cakisma) => `INSERT INTO gundem_ogeler (user_id, tur, anahtar, sira, veri) SELECT json_extract(value,'$.u'), json_extract(value,'$.t'), json_extract(value,'$.k'), json_extract(value,'$.s'), json_extract(value,'$.v') FROM json_each(?) WHERE true ON CONFLICT (user_id, tur, anahtar) ${cakisma}`;
const G_UZERINE = "DO UPDATE SET veri = excluded.veri, sira = excluded.sira, silme_id = NULL";
const G_EKSIK = "DO UPDATE SET veri = excluded.veri, sira = excluded.sira, silme_id = NULL WHERE gundem_ogeler.silme_id IS NOT NULL";
async function gOgeYaz(db, satirlar, cakisma) {
  for (const p of gParcala(satirlar)) await db.prepare(gOgeYazSql(cakisma)).bind(p).run();
}

/** Supabase'teki eski satırları bir kez kopyalar. uidler=null → tüm üyeler (yedek / yönetim özeti). */
async function gTasi(env, db, uidler) {
  const { results: isaretli } = await db.prepare("SELECT user_id FROM _tasinan WHERE tablo = ?").bind(G_AD).all();
  const bitti = new Set((isaretli || []).map((x) => x.user_id));
  const liste = uidler ? uidler.filter((u) => UUID.test(String(u)) && !bitti.has(u)) : null;
  if (liste && !liste.length) return;
  for (let ofset = 0, tur = 0; tur < 10; tur++, ofset += 100) {
    let hedef = null, satirlar = [];
    if (liste) hedef = liste.slice(ofset, ofset + 100);
    if (hedef && !hedef.length) return;
    const r = await sb(env, `/rest/v1/${G_AD}?select=*&order=user_id&${hedef ? `user_id=in.(${hedef.map(encodeURIComponent).join(",")})` : `limit=100&offset=${ofset}`}`);
    if (r.status === 404) satirlar = [];                                  // eski tablo kaldırılmış
    else if (!r.ok) throw new Hata(502, "Eski Gündem 360 kayıtları okunamadı.", "502");
    else satirlar = await r.json();
    const yeni = satirlar.filter((s) => !bitti.has(s.user_id));
    await gOgeYaz(db, yeni.flatMap((s) => Object.keys(G_LISTE).flatMap((a) => gSatirlar(s.user_id, a, s[a]))), "DO NOTHING");
    for (const p of gParcala(yeni.filter((s) => nesne(s.tercih)).map((s) => ({ u: s.user_id, v: JSON.stringify(s.tercih), z: s.guncelleme || new Date().toISOString() })))) {
      await db.prepare("INSERT INTO gundem_tercih (user_id, veri, guncelleme) SELECT json_extract(value,'$.u'), json_extract(value,'$.v'), json_extract(value,'$.z') FROM json_each(?) WHERE true ON CONFLICT DO NOTHING").bind(p).run();
    }
    const isle = hedef || yeni.map((s) => s.user_id);                     // kaydı olmayan üye de işaretlenir (bir daha sorulmaz)
    if (isle.length) await db.prepare("INSERT OR IGNORE INTO _tasinan (tablo, user_id, zaman) SELECT ?, value, ? FROM json_each(?)").bind(G_AD, new Date().toISOString(), JSON.stringify(isle)).run();
    if (!hedef && satirlar.length < 100) return;
  }
}
/** Üyelerin verisi, eski Supabase satırı biçiminde. uidler=null → herkes. */
async function gSatirOku(db, uidler) {
  const sec = uidler ? "AND user_id IN (SELECT value FROM json_each(?))" : "";
  const bagla = (q) => (uidler ? db.prepare(q).bind(JSON.stringify(uidler)) : db.prepare(q));
  const [o, t] = await Promise.all([
    bagla(`SELECT user_id, tur, veri FROM gundem_ogeler WHERE silme_id IS NULL ${sec} ORDER BY user_id, tur, sira, anahtar`).all(),
    bagla(`SELECT user_id, veri, guncelleme FROM gundem_tercih WHERE 1 = 1 ${sec}`).all(),
  ]);
  const harita = new Map();
  const al = (u) => harita.get(u) || harita.set(u, { user_id: u, tercih: {}, ozel_kaynaklar: [], okunanlar: [], yer_imleri: [], guncelleme: null }).get(u);
  const alanAdi = Object.fromEntries(Object.entries(G_LISTE).map(([a, x]) => [x.tur, a]));
  for (const x of o.results || []) { const v = jsonOku(x.veri, null); if (v && alanAdi[x.tur]) al(x.user_id)[alanAdi[x.tur]].push(v); }
  for (const x of t.results || []) Object.assign(al(x.user_id), { tercih: jsonOku(x.veri, {}), guncelleme: x.guncelleme });
  return [...harita.values()].sort((a, b) => a.user_id.localeCompare(b.user_id));
}
/** Etkin kural (kota / kayıt açık mı). İşlev yoksa sınırsız; okunamazsa yazma reddedilir. */
async function gKural(env, o) {
  const r = await sb(env, "/rest/v1/rpc/gundem_kotam", { method: "POST", headers: { Authorization: o.auth, "Content-Type": "application/json" }, body: "{}" });
  if (r.status === 404) return { kayit_acik: true, geri_al_dk: 5 };
  if (!r.ok) throw new Hata(502, "Kota kuralı okunamadı, biraz sonra tekrar dene.", "502");
  return await r.json();
}
/** Silinen veri Supabase'teki eski kopyada kalmasın. */
async function gEskiyiSil(env, uid, kapsam) {
  const yol = `?user_id=eq.${encodeURIComponent(uid)}`;
  const istekler = kapsam === "tumu"
    ? [sb(env, `/rest/v1/${G_AD}${yol}`, { method: "DELETE" }), sb(env, `/rest/v1/gundem_akis${yol}`, { method: "DELETE" })]
    : [sb(env, `/rest/v1/${G_AD}${yol}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [kapsam]: kapsam === "tercih" ? {} : [] }) })];
  for (const r of await Promise.all(istekler)) if (!r.ok && r.status !== 404) console.error("gündem eski kopya silinemedi:", r.status);
}

async function gundemIslem(env, o, yol, g) {
  const uid = o.uid, simdi = new Date().toISOString();
  const db = await baglan(env, "icerik");
  const sahip = await sahipMi(env, uid);

  if (yol === "/gundem/oku") {
    await adTazele(env, uid);
    await gTasi(env, db, [uid]);
    const [s] = await gSatirOku(db, [uid]);
    return s || { user_id: uid, tercih: {}, ozel_kaynaklar: [], okunanlar: [], yer_imleri: [] };
  }

  if (yol === "/gundem/yaz") {
    if (!(await yetkiSor(env, o, "gundem_yetkisi_var_mi"))) throw new Hata(403, "Gündem 360 bu hesap için açık değil.", "42501");
    await gTasi(env, db, [uid]);
    const k = sahip ? null : await gKural(env, o);
    const kapali = () => new Hata(403, "GUNDEM_KAYIT_KAPALI: Gündem 360 verilerini kaydetme site sahibi tarafından bu hesap için kapatıldı (silmek serbest).", "P0001");
    const planlar = [];
    for (const [alan, t] of Object.entries(G_LISTE)) {                    // önce TÜMÜ denetlenir, sonra yazılır
      if (!Array.isArray(g[alan])) continue;
      if (g[alan].length > t.en) throw new Hata(413, `${t.ad} sayısı çok yüksek.`);
      const yeni = gSatirlar(uid, alan, g[alan]);
      const { results } = await db.prepare("SELECT anahtar, veri, sira FROM gundem_ogeler WHERE user_id = ? AND tur = ? AND silme_id IS NULL").bind(uid, t.tur).all();
      const eski = new Map((results || []).map((x) => [x.anahtar, x]));
      if (k) {
        const sinir = k[t.kota] | 0;
        if (k.kayit_acik === false && yeni.length > eski.size) throw kapali();
        if (sinir > 0 && yeni.length > sinir && yeni.length > eski.size) throw new Hata(403, `GUNDEM_KOTA: ${t.ad} kotası doldu (en çok ${sinir}).`, "P0001");
      }
      const kalan = new Set(yeni.map((x) => x.k));
      planlar.push({
        tur: t.tur,
        yaz: yeni.filter((x) => { const e = eski.get(x.k); return !e || e.veri !== x.v || e.sira !== x.s; }),
        sil: [...eski.keys()].filter((a) => !kalan.has(a)),
      });
    }
    let tercih = null;
    if (nesne(g.tercih)) {
      tercih = JSON.stringify(g.tercih);
      if (tercih.length > 200000) throw new Hata(413, "Tercihler çok büyük.");
      const e = await db.prepare("SELECT veri FROM gundem_tercih WHERE user_id = ?").bind(uid).first();
      if (k && k.kayit_acik === false && (e?.veri || "{}") !== tercih) throw kapali();
      if (e?.veri === tercih) tercih = null;
    }
    for (const p of planlar) {
      for (const parca of gParcala(p.sil)) await db.prepare("DELETE FROM gundem_ogeler WHERE user_id = ? AND tur = ? AND silme_id IS NULL AND anahtar IN (SELECT value FROM json_each(?))").bind(uid, p.tur, parca).run();
      await gOgeYaz(db, p.yaz, G_UZERINE);
    }
    if (tercih !== null) await db.prepare("INSERT INTO gundem_tercih (user_id, veri, guncelleme) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET veri = excluded.veri, guncelleme = excluded.guncelleme").bind(uid, tercih, simdi).run();
    return { ok: true };
  }

  if (yol === "/gundem/akis-oku") {
    let { results } = await db.prepare("SELECT kaynak, son_cekim, veri FROM gundem_akis WHERE user_id = ?").bind(uid).all();
    if (!results?.length && !(await db.prepare("SELECT 1 AS x FROM _tasinan WHERE tablo = 'gundem_akis' AND user_id = ?").bind(uid).first())) {
      const r = await sb(env, `/rest/v1/gundem_akis?user_id=eq.${encodeURIComponent(uid)}&select=son_cekim,kaynaklar`);
      const [s] = r.ok ? await r.json() : [];
      if (s?.kaynaklar) await gAkisYaz(db, uid, Date.parse(s.son_cekim) || 0, s.kaynaklar);
      if (r.ok || r.status === 404) await db.prepare("INSERT OR IGNORE INTO _tasinan (tablo, user_id, zaman) VALUES ('gundem_akis', ?, ?)").bind(uid, simdi).run();
      ({ results } = await db.prepare("SELECT kaynak, son_cekim, veri FROM gundem_akis WHERE user_id = ?").bind(uid).all());
    }
    if (!results?.length) return { sonCekim: 0, kaynaklar: null };
    return { sonCekim: results[0].son_cekim, kaynaklar: Object.fromEntries(results.map((x) => [x.kaynak, jsonOku(x.veri, null)])) };
  }
  if (yol === "/gundem/akis-yaz") {
    if (!(await yetkiSor(env, o, "gundem_yetkisi_var_mi"))) throw new Hata(403, "Gündem 360 bu hesap için açık değil.", "42501");
    if (!nesne(g.kaynaklar)) throw new Hata(400, "Geçersiz veri.");
    await gAkisYaz(db, uid, Number(g.sonCekim) || Date.now(), g.kaynaklar);
    await db.prepare("INSERT OR IGNORE INTO _tasinan (tablo, user_id, zaman) VALUES ('gundem_akis', ?, ?)").bind(uid, simdi).run();
    return { ok: true };
  }

  if (yol === "/gundem/sil") {
    const kapsam = g.kapsam, hedef = g.hedef || uid;
    if (!G_KAPSAM.includes(kapsam) || !UUID.test(String(hedef))) throw new Hata(400, "Geçersiz kapsam.");
    if (hedef !== uid && !sahip) throw new Hata(403, "Yetkisiz işlem.", "42501");
    await gTasi(env, db, [hedef]);
    const eskiSinir = new Date(Date.now() - 86_400_000).toISOString();
    await db.batch([
      db.prepare("DELETE FROM gundem_ogeler WHERE silme_id IN (SELECT id FROM gundem_silinen WHERE zaman < ?)").bind(eskiSinir),
      db.prepare("DELETE FROM gundem_silinen WHERE zaman < ?").bind(eskiSinir),
    ]);
    const turler = kapsam === "tumu" ? ["ozel", "okunan", "yerimi"] : G_LISTE[kapsam] ? [G_LISTE[kapsam].tur] : [];
    const turJson = JSON.stringify(turler);
    const sayim = await db.prepare("SELECT tur, COUNT(*) AS n FROM gundem_ogeler WHERE user_id = ? AND silme_id IS NULL AND tur IN (SELECT value FROM json_each(?)) GROUP BY tur").bind(hedef, turJson).all();
    const adet = Object.fromEntries((sayim.results || []).map((x) => [x.tur, x.n]));
    const tercih = kapsam === "tercih" || kapsam === "tumu" ? (await db.prepare("SELECT veri FROM gundem_tercih WHERE user_id = ?").bind(hedef).first())?.veri || null : null;
    let id = null;
    if (Object.keys(adet).length || tercih) {
      const r = await db.prepare("INSERT INTO gundem_silinen (hedef_id, silen_id, kapsam, zaman, geri_alindi, tercih, adet) VALUES (?, ?, ?, ?, 0, ?, ?) RETURNING id").bind(hedef, uid, kapsam, simdi, tercih, JSON.stringify(adet)).first();
      id = r.id;
      await db.prepare("UPDATE gundem_ogeler SET silme_id = ? WHERE user_id = ? AND silme_id IS NULL AND tur IN (SELECT value FROM json_each(?))").bind(id, hedef, turJson).run();
      if (tercih) await db.prepare("DELETE FROM gundem_tercih WHERE user_id = ?").bind(hedef).run();
    }
    if (kapsam === "tumu") await db.prepare("DELETE FROM gundem_akis WHERE user_id = ?").bind(hedef).run();
    await gEskiyiSil(env, hedef, kapsam);
    return { id };
  }

  if (yol === "/gundem/geri-al" || yol === "/gundem/silinenler") {
    const dk = (await gKural(env, o)).geri_al_dk || 5;
    const sinir = new Date(Date.now() - dk * 60_000).toISOString();
    if (yol === "/gundem/silinenler") {
      const { results } = await db.prepare(`SELECT id, hedef_id, kapsam, zaman, adet FROM gundem_silinen WHERE geri_alindi = 0 AND zaman >= ? ${sahip ? "" : "AND silen_id = ?"} ORDER BY id DESC LIMIT 100`).bind(...(sahip ? [sinir] : [sinir, uid])).all();
      return { liste: (results || []).map((s) => { const a = jsonOku(s.adet, {}); return { id: s.id, hedef_id: s.hedef_id, kapsam: s.kapsam, zaman: s.zaman, kendi: s.hedef_id === uid, kalan_sn: Math.max(0, Math.round((Date.parse(s.zaman) + dk * 60_000 - Date.now()) / 1000)), okunan: a.okunan || 0, yerimi: a.yerimi || 0, ozel: a.ozel || 0 }; }) };
    }
    const s = await db.prepare("SELECT * FROM gundem_silinen WHERE id = ?").bind(Number(g.id) || 0).first();
    if (!s) throw new Hata(404, "Kayıt bulunamadı (süresi dolmuş olabilir).");
    if (s.silen_id !== uid && !sahip) throw new Hata(403, "Yetkisiz işlem.", "42501");
    if (s.geri_alindi) throw new Hata(409, "Bu silme zaten geri alınmış.");
    if (s.zaman < sinir) throw new Hata(409, `Geri alma süresi (${dk} dk) doldu.`);
    const islemler = [
      db.prepare("UPDATE gundem_ogeler SET silme_id = NULL WHERE silme_id = ?").bind(s.id),
      db.prepare("UPDATE gundem_silinen SET geri_alindi = 1 WHERE id = ?").bind(s.id),
    ];
    if (s.tercih) islemler.push(db.prepare("INSERT INTO gundem_tercih (user_id, veri, guncelleme) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET veri = excluded.veri, guncelleme = excluded.guncelleme").bind(s.hedef_id, s.tercih, simdi));
    await db.batch(islemler);
    return { ok: true };
  }

  if (yol === "/gundem/ozet") {
    if (!sahip) throw new Hata(403, "Bu işlem yalnızca Site Sahibine açık.", "42501");
    await gTasi(env, db, null);
    const [o1, t1, a1] = await db.batch([
      db.prepare("SELECT user_id, tur, COUNT(*) AS n, SUM(LENGTH(CAST(veri AS BLOB))) AS b FROM gundem_ogeler WHERE silme_id IS NULL GROUP BY user_id, tur"),
      db.prepare("SELECT user_id, LENGTH(CAST(veri AS BLOB)) AS b, guncelleme FROM gundem_tercih"),
      db.prepare("SELECT COALESCE(SUM(LENGTH(CAST(veri AS BLOB))), 0) AS b FROM gundem_akis"),
    ]);
    const u = new Map();
    const al = (id) => u.get(id) || u.set(id, { id, okunan: 0, yerimi: 0, ozel: 0, bayt: 0, guncelleme: null }).get(id);
    for (const x of o1.results || []) { const h = al(x.user_id); h[x.tur] = x.n; h.bayt += x.b || 0; }
    for (const x of t1.results || []) { const h = al(x.user_id); h.bayt += x.b || 0; h.guncelleme = x.guncelleme; }
    const kullanicilar = [...u.values()];
    return { kullanicilar, toplam: { kullanici: kullanicilar.length, bayt: kullanicilar.reduce((n, h) => n + h.bayt, 0), akis_bayt: a1.results?.[0]?.b || 0 } };
  }
  throw new Hata(404, "Bulunamadı.");
}
async function gAkisYaz(db, uid, sonCekim, kaynaklar) {
  const satirlar = Object.entries(kaynaklar).slice(0, 500).map(([k, v]) => ({ k: k.slice(0, 64), v: JSON.stringify(v) })).filter((x) => x.v.length <= 700_000);
  if (satirlar.reduce((n, x) => n + x.v.length, 0) > 7_000_000) throw new Hata(413, "Çekim kopyası çok büyük.");
  await db.prepare("DELETE FROM gundem_akis WHERE user_id = ?").bind(uid).run();
  for (const p of gParcala(satirlar)) await db.prepare("INSERT OR REPLACE INTO gundem_akis (user_id, kaynak, son_cekim, veri) SELECT ?, json_extract(value,'$.k'), ?, json_extract(value,'$.v') FROM json_each(?)").bind(uid, sonCekim, p).run();
}
/** Panelden "Kopyala → Doğrula → Supabase kopyalarını sil" (Gündem). Sayfa boyu 500; `ofset` yalnız kalan satırları atlar. */
async function gTasimaAdimi(env, yol, ofset) {
  const db = await baglan(env, "icerik");
  if (yol === "/tasi-hepsi") {
    const say = async () => (await db.prepare("SELECT COUNT(*) AS n FROM _tasinan WHERE tablo = ?").bind(G_AD).first()).n;
    const once = await say();
    await gTasi(env, db, null);
    const kopyalanan = (await say()) - once;
    const r = await sb(env, `/rest/v1/${G_AD}?select=user_id&limit=1000`);
    const okunan = r.ok ? (await r.json()).length : 0;
    return { okunan, kopyalanan, sonraki: null };
  }
  const r = await sb(env, `/rest/v1/${G_AD}?select=user_id&order=user_id&limit=500&offset=${ofset}`);
  if (r.status === 404) return { supabase: 0, silinen: 0, eksik: 0, sonraki: null };
  if (!r.ok) throw new Hata(502, "Eski Gündem 360 kayıtları okunamadı.", "502");
  const idler = (await r.json()).map((x) => x.user_id);
  const { results } = await db.prepare("SELECT user_id FROM _tasinan WHERE tablo = ? AND user_id IN (SELECT value FROM json_each(?))").bind(G_AD, JSON.stringify(idler)).all();
  const tasinan = new Set((results || []).map((x) => x.user_id));
  const eksik = idler.length - tasinan.size;
  if (yol === "/dogrula") return { supabase: idler.length, eksik, sonraki: idler.length < 500 ? null : ofset + idler.length };
  const liste = [...tasinan];
  for (let i = 0; i < liste.length; i += 50) {
    const s = `?user_id=in.(${liste.slice(i, i + 50).map(encodeURIComponent).join(",")})`;
    for (const t of [G_AD, "gundem_akis"]) {
      const c = await sb(env, `/rest/v1/${t}${s}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
      if (!c.ok && c.status !== 404) throw new Hata(502, `${t}: Supabase kopyası silinemedi (HTTP ${c.status}).`, "502");
    }
  }
  return { silinen: liste.length, eksik, sonraki: idler.length < 500 ? null : ofset + eksik };
}
/** Yedekten geri yükleme: "eksikleri" yalnız olmayanı ekler; "uzerine" aynı anahtarlı öğeyi günceller. Sahip olmayan kendi hesabına ve kotası kadar yükler. */
async function gGeriYukle(env, o, sahip, db, satirlar, uzerine) {
  if (!sahip && !(await yetkiSor(env, o, "gundem_yetkisi_var_mi"))) throw new Hata(403, "Gündem 360: bu bölüm için yetkin yok.", "42501");
  const k = sahip ? null : await gKural(env, o);
  if (k && k.kayit_acik === false) throw new Hata(403, "Gündem 360 verisi kaydetme bu hesap için kapalı.", "42501");
  let eklenen = 0, guncellenen = 0, atlanan = 0;
  for (const s of satirlar.slice(0, 1000)) {
    const uid = sahip && UUID.test(String(s?.user_id)) ? s.user_id : o.uid;
    if (!nesne(s)) { atlanan++; continue; }
    await gTasi(env, db, [uid]);
    let degisti = 0, yeniKisi = true;
    for (const [alan, t] of Object.entries(G_LISTE)) {
      const gelen = gSatirlar(uid, alan, s[alan]);
      const { results } = await db.prepare("SELECT anahtar FROM gundem_ogeler WHERE user_id = ? AND tur = ? AND silme_id IS NULL").bind(uid, t.tur).all();
      const var_ = new Set((results || []).map((x) => x.anahtar));
      if (var_.size) yeniKisi = false;
      let yer = k && (k[t.kota] | 0) > 0 ? (k[t.kota] | 0) - var_.size : Infinity;
      const yaz = gelen.filter((x) => (var_.has(x.k) ? uzerine : yer-- > 0));
      await gOgeYaz(db, yaz, uzerine ? G_UZERINE : G_EKSIK);
      degisti += yaz.length;
    }
    if (nesne(s.tercih) && JSON.stringify(s.tercih).length <= 200000) {
      const r = await db.prepare(`INSERT INTO gundem_tercih (user_id, veri, guncelleme) VALUES (?, ?, ?) ON CONFLICT (user_id) DO ${uzerine ? "UPDATE SET veri = excluded.veri, guncelleme = excluded.guncelleme" : "NOTHING"} RETURNING 1 AS x`).bind(uid, JSON.stringify(s.tercih), new Date().toISOString()).all();
      if (r.results?.length) degisti++;
    }
    if (!degisti) atlanan++; else if (yeniKisi) eklenen++; else guncellenen++;
  }
  return { eklenen, guncellenen, atlanan };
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
  if (vt === "icerik" && (await db.prepare("SELECT 1 AS v FROM sqlite_master WHERE type = 'table' AND name = 'profil_kayitlari'").first())) for (const ad of ["profil_kayitlari", "profil_ayar_d1"]) tablolar.push({ ad, satir: (await db.prepare(`SELECT COUNT(*) AS n FROM ${ad}`).first()).n });
  if (vt === "icerik" && (await db.prepare("SELECT 1 AS v FROM sqlite_master WHERE type = 'table' AND name = 'r2_baglantilari'").first())) for (const ad of ["r2_baglantilari", "r2_baglanti_klasorleri"]) tablolar.push({ ad, satir: (await db.prepare(`SELECT COUNT(*) AS n FROM ${ad}`).first()).n });
  if (vt === "icerik") for (const ad of ["gundem_ogeler", "gundem_tercih", "gundem_akis", ...((await akademikVarMi(db)) ? AKADEMIK_ADLAR : [])]) tablolar.push({ ad, satir: (await db.prepare(`SELECT COUNT(*) AS n FROM ${ad}`).first()).n });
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

/* Akademik Kütüphane tabloları aynı `icerik` veritabanında; sahibi akademik-kutuphane-worker'dır. Burada yalnız sayım ve silinen hesap temizliği. */
const AKADEMIK_ADLAR = ["akademik_kaynaklar", "akademik_notlar", "akademik_koleksiyonlar", "akademik_koleksiyon_ogeleri", "akademik_paylasimlari", "akademik_eklenti_ayarlari"];
const akademikVarMi = async (db) => !!(await db.prepare("SELECT 1 AS v FROM sqlite_master WHERE type = 'table' AND name = 'akademik_eklenti_ayarlari'").first());

/* ------------------------------ silinen hesaplar ------------------------------ */
/** Profili artık olmayan üyelerin tüm satırlarını siler. Supabase okunamazsa HİÇBİR ŞEY silmez. */
export async function artikTemizle(env) {
  let toplam = 0;
  for (const vt of Object.keys(VERITABANLARI)) {
    if (!env[VERITABANLARI[vt]]) continue;
    const db = await baglan(env, vt);
    const adlar = [...tablolari(vt), ...(vt === "icerik" ? ["gundem_ogeler", "gundem_tercih", "gundem_akis", ...((await akademikVarMi(db)) ? AKADEMIK_ADLAR : [])] : []), "_tasinan", "_kullanicilar"];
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
    if (silinecek.length) await db.batch([...adlar.map((t) => db.prepare(`DELETE FROM ${t} WHERE user_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(silinecek))),
      ...(vt === "icerik" ? [db.prepare("DELETE FROM gundem_silinen WHERE hedef_id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(silinecek))] : [])]);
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
/* ------------------------------ Profil + CV ------------------------------
 * Profil sayfası ayarı, belge/bağlantı kayıtları ve CV ayarı `icerik` veritabanında. Kurallar Supabase'teki (0193/0194) RLS'in aynısı:
 * ziyaretçi yalnızca "sayfa açık + bölüm açık + klasör açık + kayıt herkese açık" olanı görür; yazma profil_yetkili / cv_yetkili.
 * Dosyalar R2'dedir; r2-arsiv-worker herkese açık dosyayı sunarken aynı tabloları okur. */
const PF_SEMA = [
  "CREATE TABLE IF NOT EXISTS profil_ayar_d1 (ad TEXT PRIMARY KEY, veri TEXT NOT NULL, guncelleme TEXT)",
  "CREATE TABLE IF NOT EXISTS profil_kayitlari (id TEXT PRIMARY KEY, bolum TEXT NOT NULL, tur TEXT NOT NULL, veri TEXT NOT NULL, is_public INTEGER NOT NULL DEFAULT 0, guncelleme TEXT)",
  "CREATE TABLE IF NOT EXISTS profil_durum (ad TEXT PRIMARY KEY, zaman TEXT)",
];
const PF_ID = /^[a-z0-9]{6,40}$/;
const PF_SAYFA_VARSAYILAN = { id: 1, sayfa_acik: false, belgeler_acik: true, baglantilar_acik: true, baslik: "Profil", aciklama: "", belgeler_baslik: "Belgeler & Etkinlikler", baglantilar_baslik: "Bağlantılar", belgeler_siralama: "tarih", baglantilar_siralama: "manuel", cv_goster: true, belge_turleri: {}, arama_motoru_acik: false };
const PF_CV_VARSAYILAN = { id: 1, kaynak: "yok", dis_url: "", r2_ad: "", r2_boyut: 0, r2_durum: "yok", buton_gorunur: true, acilis: "sekme", sayfa_baslik: "", sayfa_aciklama: "" };
const pfMantik = () => ({ t: "mantik" });
const pfMetin = (en) => ({ t: "metin", en });
const pfSecim = (...d) => ({ t: "secim", d });
const PF_AYAR_KURAL = {
  profil: { sayfa_acik: pfMantik(), belgeler_acik: pfMantik(), baglantilar_acik: pfMantik(), baslik: pfMetin(80), aciklama: pfMetin(400), belgeler_baslik: pfMetin(80), baglantilar_baslik: pfMetin(80), belgeler_siralama: pfSecim("tarih", "tarih-eski", "manuel", "ad"), baglantilar_siralama: pfSecim("manuel", "ad"), cv_goster: pfMantik(), belge_turleri: { t: "nesne", en: 20000 }, arama_motoru_acik: pfMantik() },
  cv: { kaynak: pfSecim("yok", "r2", "dis"), dis_url: pfMetin(600), r2_ad: pfMetin(160), r2_boyut: { t: "sayi" }, r2_durum: pfSecim("yok", "public", "private"), buton_gorunur: pfMantik(), acilis: pfSecim("sekme", "indir"), sayfa_baslik: pfMetin(120), sayfa_aciklama: pfMetin(400) },
};
/** Yalnızca bilinen alanlar alınır; geçersiz değer isteği reddettirir. */
function pfAyarDogrula(ad, yama) {
  if (!nesne(yama)) throw new Hata(400, "Geçersiz ayar.", "23514");
  const temiz = {};
  for (const [k, kural] of Object.entries(PF_AYAR_KURAL[ad])) {
    if (yama[k] === undefined) continue;
    const v = yama[k];
    const uygun = kural.t === "mantik" ? typeof v === "boolean"
      : kural.t === "metin" ? typeof v === "string" && [...v].length <= kural.en
      : kural.t === "secim" ? kural.d.includes(v)
      : kural.t === "sayi" ? Number.isSafeInteger(v) && v >= 0
      : nesne(v) && JSON.stringify(v).length < kural.en;
    if (!uygun) throw new Hata(400, `${k} geçersiz.`, "23514");
    temiz[k] = v;
  }
  return temiz;
}
function pfKayitDogrula(k) {
  if (!nesne(k) || !PF_ID.test(String(k.id)) || !["belgeler", "baglantilar"].includes(k.bolum) || !["oge", "klasor"].includes(k.tur) || !nesne(k.veri)) throw new Hata(400, "Geçersiz profil kaydı.", "23514");
  const veri = JSON.stringify(k.veri);
  if (new TextEncoder().encode(veri).length >= 120000) throw new Hata(400, "Kayıt çok büyük.", "23514");
  return { id: k.id, bolum: k.bolum, tur: k.tur, veri, is_public: k.is_public ? 1 : 0 };
}
const pfKayitSql = (cakisma) => `INSERT ${cakisma === "atla" ? "OR IGNORE " : ""}INTO profil_kayitlari (id, bolum, tur, veri, is_public, guncelleme) SELECT json_extract(value,'$.id'), json_extract(value,'$.bolum'), json_extract(value,'$.tur'), json_extract(value,'$.veri'), json_extract(value,'$.is_public'), ? FROM json_each(?) WHERE true${cakisma === "atla" ? "" : " ON CONFLICT (id) DO UPDATE SET bolum = excluded.bolum, tur = excluded.tur, veri = excluded.veri, is_public = excluded.is_public, guncelleme = excluded.guncelleme"}`;

const pfHazirDb = new WeakSet();
/** D1 bağlantısı; ilk kullanımda Supabase'teki eski satırlar BİR KEZ kopyalanır (Supabase'tekiler silinmez). */
export async function pfBaglan(env) {
  const db = await baglan(env, "icerik");
  if (pfHazirDb.has(db)) return db;
  await db.batch(PF_SEMA.map((q) => db.prepare(q)));
  if (!(await db.prepare("SELECT 1 AS v FROM profil_durum WHERE ad = 'tasindi'").first())) {
    const getir = async (yol) => { const r = await sb(env, `/rest/v1/${yol}`); if (!r.ok) throw new Hata(502, "Eski profil kayıtları okunamadı; birazdan tekrar dene.", "502"); return r.json(); };
    const kayitlar = [];
    for (let i = 0; ; i += 1000) {
      const l = await getir(`profil_kayitlari?select=id,bolum,tur,veri,is_public&order=id&limit=1000&offset=${i}`);
      kayitlar.push(...l); if (l.length < 1000) break;
    }
    const [sayfa, cv] = await Promise.all([getir("profil_ayar?select=*&id=eq.1"), getir("cv_ayar?select=*&id=eq.1")]);
    const zaman = new Date().toISOString(), adimlar = [];
    for (let i = 0; i < kayitlar.length; i += 200) adimlar.push(db.prepare(pfKayitSql("atla")).bind(zaman, JSON.stringify(kayitlar.slice(i, i + 200).map((k) => ({ ...k, veri: JSON.stringify(k.veri ?? {}), is_public: k.is_public ? 1 : 0 })))));
    for (const [ad, satir] of [["profil", sayfa[0]], ["cv", cv[0]]]) if (satir) adimlar.push(db.prepare("INSERT OR IGNORE INTO profil_ayar_d1 (ad, veri, guncelleme) VALUES (?, ?, ?)").bind(ad, JSON.stringify(satir), satir.updated_at || zaman));
    adimlar.push(db.prepare("INSERT OR IGNORE INTO profil_durum (ad, zaman) VALUES ('tasindi', ?)").bind(zaman));
    await db.batch(adimlar);
  }
  pfHazirDb.add(db);
  return db;
}
async function pfOku(db, yetkili, cvYetkili, hafif = false) {
  const { results: ayarlar } = await db.prepare("SELECT ad, veri, guncelleme FROM profil_ayar_d1").all();
  const al = (ad, varsayilan) => { const s = ayarlar.find((a) => a.ad === ad); return s ? { ...varsayilan, ...jsonOku(s.veri, {}), updated_at: s.guncelleme } : null; };
  const ayar = al("profil", PF_SAYFA_VARSAYILAN);
  let cv = al("cv", PF_CV_VARSAYILAN);
  if (cv && !cvYetkili) cv = { ...cv, dis_url: cv.kaynak === "dis" ? cv.dis_url : "", r2_ad: cv.kaynak === "r2" && cv.r2_durum === "public" ? cv.r2_ad : "" };
  const { results } = hafif ? { results: [] } : await db.prepare("SELECT id, bolum, tur, veri, is_public FROM profil_kayitlari LIMIT 5000").all();   // menü ve CV düğmesi kayıt okutmaz (D1 okuma kotası)
  let kayitlar = results.map((s) => ({ id: s.id, bolum: s.bolum, tur: s.tur, veri: jsonOku(s.veri, {}), is_public: !!s.is_public }));
  if (!yetkili) {
    const bolumAcik = (b) => !!ayar?.sayfa_acik && !!(b === "belgeler" ? ayar.belgeler_acik : b === "baglantilar" && ayar.baglantilar_acik);
    const acikKlasor = new Set(kayitlar.filter((k) => k.tur === "klasor" && k.is_public).map((k) => k.id));
    kayitlar = kayitlar.filter((k) => k.is_public && bolumAcik(k.bolum) && (k.tur === "klasor" || !k.veri.klasor || acikKlasor.has(k.veri.klasor)));
  }
  return { ayar, cv, kayitlar, yetkili: !!yetkili };
}
async function pfAyarYaz(db, ad, yama) {
  const temiz = pfAyarDogrula(ad, yama);
  const varsayilan = ad === "cv" ? PF_CV_VARSAYILAN : PF_SAYFA_VARSAYILAN;
  const eski = await db.prepare("SELECT veri FROM profil_ayar_d1 WHERE ad = ?").bind(ad).first();
  const yeni = { ...varsayilan, ...(eski ? jsonOku(eski.veri, {}) : {}), ...temiz, id: 1 };
  delete yeni.updated_at;
  const zaman = new Date().toISOString();
  await db.prepare("INSERT INTO profil_ayar_d1 (ad, veri, guncelleme) VALUES (?, ?, ?) ON CONFLICT (ad) DO UPDATE SET veri = excluded.veri, guncelleme = excluded.guncelleme").bind(ad, JSON.stringify(yeni), zaman).run();
  return { ...yeni, updated_at: zaman };
}
/** Ziyaretçiye de açık okuma: oturum yoksa ya da geçersizse yalnızca herkese açık veri döner. */
async function pfOkumaIstegi(env, istek) {
  let yetkili = false, cvYetkili = false;
  if ((istek.headers.get("Authorization") || "").startsWith("Bearer ")) {
    try { const o = await oturum(env, istek); [yetkili, cvYetkili] = await Promise.all([yetkiSor(env, o, "profil_yetkili"), yetkiSor(env, o, "cv_yetkili")]); } catch { yetkili = cvYetkili = false; }
  }
  return pfOku(await pfBaglan(env), yetkili, cvYetkili, new URL(istek.url).searchParams.get("hafif") === "1");
}
async function pfYazmaIstegi(env, o, yol, g) {
  if (yol === "/profil/cv-yaz") {
    if (!(await yetkiSor(env, o, "cv_yetkili"))) throw new Hata(403, "permission denied", "42501");
    return { cv: await pfAyarYaz(await pfBaglan(env), "cv", g.yama) };
  }
  if (yol !== "/profil/yaz") throw new Hata(404, "Bulunamadı.");
  if (!(await yetkiSor(env, o, "profil_yetkili"))) throw new Hata(403, "permission denied", "42501");
  const db = await pfBaglan(env);
  if (g.ayar !== undefined) return { ayar: await pfAyarYaz(db, "profil", g.ayar) };
  const yaz = (Array.isArray(g.yaz) ? g.yaz : []).map(pfKayitDogrula);
  const sil = (Array.isArray(g.sil) ? g.sil : []).filter((x) => PF_ID.test(String(x)));
  if (yaz.length > 5000 || sil.length > 5000) throw new Hata(413, "Tek seferde çok fazla kayıt.");
  const adimlar = [], zaman = new Date().toISOString();
  for (let i = 0; i < yaz.length; i += 200) adimlar.push(db.prepare(pfKayitSql("uzerine")).bind(zaman, JSON.stringify(yaz.slice(i, i + 200))));
  if (sil.length) adimlar.push(db.prepare("DELETE FROM profil_kayitlari WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(sil)));
  if (adimlar.length) await db.batch(adimlar);
  return { yazilan: yaz.length, silinen: sil.length };
}

/* ------------------------------ Hukuki metinler: sürüm, SHA-256, onay defteri, arşiv, e-posta (D1 "icerik") ------------------------------
 * TEK KAYNAK: yayımlanan metin, sürüm ve yürürlük tarihi buradadır; sayfalar, onay duvarı ve Panelim buradan okur.
 * Supabase'teki guncel_kvkk_surumu / guncel_riza_surumu yalnızca giriş kapısı için eşit tutulur (yayında birlikte yazılır).
 * İsteğe bağlı: ARSIV_KOVA (R2) → legal-archive/<tür>/<sürüm>_<tarih>.md · e-posta: EPOSTA_SAGLAYICI, BREVO_API_KEY | RESEND_API_KEY, MAIL_GONDEREN */
const HK_SEMA = [
  "CREATE TABLE IF NOT EXISTS hukuki_belge (tur TEXT PRIMARY KEY, baslik TEXT NOT NULL, sinif TEXT NOT NULL, duvar INTEGER NOT NULL DEFAULT 0, sayfa TEXT NOT NULL, sira INTEGER NOT NULL DEFAULT 100)",
  "CREATE TABLE IF NOT EXISTS hukuki_surum (tur TEXT NOT NULL, surum TEXT NOT NULL, yururluk TEXT NOT NULL, metin TEXT NOT NULL, hash TEXT NOT NULL, yayinlayan TEXT, olusturma TEXT NOT NULL, sira INTEGER NOT NULL, arsiv TEXT, PRIMARY KEY (tur, surum))",
  "CREATE TABLE IF NOT EXISTS hukuki_onay (kod TEXT PRIMARY KEY, user_id TEXT NOT NULL, tur TEXT NOT NULL, surum TEXT, hash TEXT, islem TEXT NOT NULL DEFAULT 'onay', zaman TEXT NOT NULL, ip_ozet TEXT, ua TEXT, kaynak TEXT NOT NULL DEFAULT 'site')",
  "CREATE INDEX IF NOT EXISTS hukuki_onay_uye ON hukuki_onay (user_id, zaman)",
  "CREATE TABLE IF NOT EXISTS hukuki_ayar (id INTEGER PRIMARY KEY, veri TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS hukuki_aktarilan (user_id TEXT PRIMARY KEY)",
  "CREATE TABLE IF NOT EXISTS eposta_kuyrugu (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, tur TEXT NOT NULL, surum TEXT NOT NULL, deneme INTEGER NOT NULL DEFAULT 0)",
];
const HK_TUR = /^[a-z][a-z0-9-]{1,39}$/, HK_SURUM = /^v[0-9]{1,3}\.[0-9]{1,3}$/;
const HK_SUPABASE = { kvkk: ["kvkk_surum_yetkisi_var_mi", "kvkk_surumunu_degistir", "guncel_kvkk_surumu"], riza: ["riza_surum_yetkisi_var_mi", "riza_surumunu_degistir", "guncel_riza_surumu"] };
const hkHazir = new WeakSet();
async function hkBaglan(env) {
  const db = env.ICERIK_DB;
  if (!db) throw new Hata(503, "ICERIK_DB bağlantısı yok.", "kurulum");
  if (!hkHazir.has(db)) { await db.batch(HK_SEMA.map((s) => db.prepare(s))); hkHazir.add(db); }
  return db;
}
const hkOzet = async (metin) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(metin)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const hkMetinDuzelt = (m) => String(m ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim() + "\n";
const hkSayi = (v) => { const [a, b] = v.slice(1).split("."); return Number(a) * 1000 + Number(b); };
const hkKod = () => "ONY-" + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
const HK_GUNCEL = "SELECT b.tur, b.baslik, b.sinif, b.duvar, b.sayfa, s.surum, s.yururluk, s.hash FROM hukuki_belge b JOIN hukuki_surum s ON s.tur = b.tur AND s.sira = (SELECT MAX(sira) FROM hukuki_surum x WHERE x.tur = b.tur) ORDER BY b.sira, b.tur";
const hkGuncel = async (db) => (await db.prepare(HK_GUNCEL).all()).results || [];
const hkAyar = async (db) => { const s = await db.prepare("SELECT veri FROM hukuki_ayar WHERE id = 1").first(); try { return JSON.parse(s?.veri || "{}"); } catch { return {}; } };
const hkSite = (env, istek) => (env.SITE_URL || istek?.headers.get("Origin") || "").replace(/\/+$/, "");
// Cron çağrısında istek yoktur: SITE_URL tanımlı değilse, site sahibinin son yayında kaydedilen adresi kullanılır.
const hkSiteKayitli = async (env, db) => hkSite(env) || (await db.prepare("SELECT veri FROM hukuki_ayar WHERE id = 2").first())?.veri || "";

/* ---------- e-posta ---------- */
const hkEpostaHazir = (env) => !!(env.MAIL_GONDEREN && ((env.EPOSTA_SAGLAYICI || "brevo").toLowerCase() === "resend" ? env.RESEND_API_KEY : env.BREVO_API_KEY));
const hkKacir = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function hkSablon({ baslik, giris, satirlar, ozet, baglanti }) {
  const tr = satirlar.map(([a, b]) => `<tr><td style="padding:6px 10px;color:#5b6472">${hkKacir(a)}</td><td style="padding:6px 10px;font-family:monospace;word-break:break-all">${hkKacir(b)}</td></tr>`).join("");
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1b1f27;border:1px solid #e3e7ee;border-radius:10px;overflow:hidden"><div style="background:#2a5697;color:#fff;padding:16px 20px;font-size:18px">${hkKacir(baslik)}</div><div style="padding:20px"><p>${hkKacir(giris)}</p><table style="width:100%;border-collapse:collapse;background:#f5f7fb;font-size:13px">${tr}</table>${ozet ? `<p style="white-space:pre-wrap;font-size:13px;color:#444;border-left:3px solid #d5dbe6;padding-left:10px">${hkKacir(ozet)}</p>` : ""}<p><a href="${hkKacir(baglanti)}" style="color:#2a5697">Metnin tamamını aç ve doğrula</a></p></div></div>`;
}
async function hkGonder(env, kime, konu, html) {
  if (!hkEpostaHazir(env) || !kime) return false;
  const resend = (env.EPOSTA_SAGLAYICI || "").toLowerCase() === "resend";
  const r = await fetch(resend ? "https://api.resend.com/emails" : "https://api.brevo.com/v3/smtp/email", {
    method: "POST", headers: { "Content-Type": "application/json", ...(resend ? { Authorization: `Bearer ${env.RESEND_API_KEY}` } : { "api-key": env.BREVO_API_KEY }) },
    body: JSON.stringify(resend ? { from: env.MAIL_GONDEREN, to: [kime], subject: konu, html } : { sender: { email: env.MAIL_GONDEREN }, to: [{ email: kime }], subject: konu, htmlContent: html }),
  });
  if (!r.ok) console.error("e-posta:", r.status);
  return r.ok;
}
const hkOzetMetni = (m) => m.replace(/[#*|]/g, "").replace(/\n{2,}/g, "\n").slice(0, 700) + (m.length > 700 ? "…" : "");
async function hkMakbuzGonder(env, site, kime, belge, onaylar) {
  let tamam = true;
  for (const o of onaylar) {
    const b = belge.get(o.tur) || { baslik: o.tur, sayfa: "/" };
    tamam = (await hkGonder(env, kime, `Onay makbuzu: ${b.baslik} ${o.surum || ""}`, hkSablon({ baslik: "Onay Makbuzu", giris: o.islem === "geri_cekme" ? `${b.baslik} için verdiğin rızayı geri çektin.` : `${b.baslik} metnine ilişkin beyanın kaydedildi.`, satirlar: [["Belge", b.baslik], ["Sürüm", o.surum || "-"], ["Tarih (UTC)", o.zaman], ["Onay kodu", o.kod], ["SHA-256", o.hash || "-"]], baglanti: `${site}/hukuki/dogrula/?k=${o.kod}` }))) && tamam;
  }
  return tamam;
}
async function hkKuyrukIsle(env, site, sinir = 20) {
  const db = await hkBaglan(env);
  site = site || (await hkSiteKayitli(env, db));
  if (!hkEpostaHazir(env)) return { gonderilen: 0, kalan: (await db.prepare("SELECT COUNT(*) n FROM eposta_kuyrugu").first()).n, hata: "E-posta anahtarları tanımlı değil." };
  const { results } = await db.prepare("SELECT k.id, k.user_id, k.tur, k.surum, b.baslik, b.sayfa, s.hash, s.yururluk, s.metin FROM eposta_kuyrugu k JOIN hukuki_belge b ON b.tur = k.tur JOIN hukuki_surum s ON s.tur = k.tur AND s.surum = k.surum WHERE k.deneme < 3 ORDER BY k.id LIMIT ?").bind(sinir).all();
  let gonderilen = 0;
  if (results?.length) {
    const r = await sb(env, `/rest/v1/profiles?id=in.(${[...new Set(results.map((x) => x.user_id))].map(encodeURIComponent).join(",")})&select=id,email`);
    if (!r.ok) return { gonderilen: 0, hata: `profiles HTTP ${r.status}` };
    const posta = new Map((await r.json()).map((x) => [x.id, x.email]));
    for (const k of results) {
      const kime = posta.get(k.user_id);
      const oldu = !kime || (await hkGonder(env, kime, `Yasal metin güncellendi: ${k.baslik} ${k.surum}`, hkSablon({ baslik: "Yasal Metin Güncelleme Bilgilendirmesi", giris: `${k.baslik} güncellendi. Bir sonraki girişinde yeni sürümü görebilirsin.`, satirlar: [["Belge", k.baslik], ["Yeni sürüm", k.surum], ["Yürürlük", k.yururluk], ["SHA-256", k.hash]], ozet: hkOzetMetni(k.metin), baglanti: `${site}${k.sayfa}` })));
      await db.prepare(oldu ? "DELETE FROM eposta_kuyrugu WHERE id = ?" : "UPDATE eposta_kuyrugu SET deneme = deneme + 1 WHERE id = ?").bind(k.id).run();
      if (oldu && kime) gonderilen++;
    }
  }
  return { gonderilen, kalan: (await db.prepare("SELECT COUNT(*) n FROM eposta_kuyrugu WHERE deneme < 3").first()).n };
}

/* ---------- herkese açık okuma ---------- */
async function hkAcik(env, url, yol) {
  const db = await hkBaglan(env);
  if (yol === "/hukuki/guncel") return { belgeler: await hkGuncel(db), ayar: await hkAyar(db) };
  if (yol === "/hukuki/metin") {
    const tur = url.searchParams.get("tur") || "", surum = url.searchParams.get("surum") || "";
    const s = await db.prepare(`SELECT s.tur, s.surum, s.yururluk, s.metin, s.hash, b.baslik FROM hukuki_surum s JOIN hukuki_belge b ON b.tur = s.tur WHERE s.tur = ?1 AND (?2 = '' OR s.surum = ?2) ORDER BY s.sira DESC LIMIT 1`).bind(tur, surum).first();
    if (!s) throw new Hata(404, "Metin bulunamadı.");
    return s;
  }
  // Doğrulama: onay kodu ya da metin özeti. Kişisel veri döndürmez.
  const k = String(url.searchParams.get("k") || "").trim();
  if (/^ONY-[0-9A-F]{16}$/i.test(k)) {
    const o = await db.prepare("SELECT o.kod, o.tur, o.surum, o.hash, o.islem, o.zaman, o.kaynak, b.baslik, s.metin FROM hukuki_onay o LEFT JOIN hukuki_belge b ON b.tur = o.tur LEFT JOIN hukuki_surum s ON s.tur = o.tur AND s.surum = o.surum WHERE o.kod = ?").bind(k.toUpperCase()).first();
    if (!o) return { bulundu: false };
    const { metin, ...kayit } = o;
    return { bulundu: true, tip: "onay", kayit, metinDegismemis: o.hash && metin ? (await hkOzet(metin)) === o.hash : null };
  }
  if (/^[0-9a-f]{64}$/i.test(k)) {
    const { results } = await db.prepare("SELECT s.tur, s.surum, s.yururluk, s.hash, b.baslik FROM hukuki_surum s JOIN hukuki_belge b ON b.tur = s.tur WHERE s.hash = ?").bind(k.toLowerCase()).all();
    return { bulundu: !!results?.length, tip: "metin", surumler: results || [] };
  }
  throw new Hata(400, "Onay kodu (ONY-…) ya da 64 haneli SHA-256 özeti gir.");
}

/* ---------- üye ---------- */
async function hkIz(env, istek) {
  const ip = istek.headers.get("CF-Connecting-IP") || "";
  return { ip: ip ? (await hkOzet(`${ip}|${env.SUPABASE_SERVICE_ROLE_KEY || ""}`)).slice(0, 24) : null, ua: (istek.headers.get("User-Agent") || "").slice(0, 200) };
}
const hkKimlik = async (env, o) => { const r = await sb(env, "/auth/v1/user", { headers: { Authorization: o.auth } }); return r.ok ? r.json() : {}; };
const HK_ONAY_SQL = "INSERT OR IGNORE INTO hukuki_onay (kod, user_id, tur, surum, hash, islem, zaman, ip_ozet, ua, kaynak) VALUES (?,?,?,?,?,?,?,?,?,?)";
/** Eski (Supabase) onay geçmişini bir kez defterine aktarır; özet, aynı sürüm D1'de varsa eklenir. */
async function hkEskiAktar(env, db, o) {
  if (await db.prepare("SELECT 1 FROM hukuki_aktarilan WHERE user_id = ?").bind(o.uid).first()) return;
  const r = await sb(env, "/rest/v1/rpc/kendi_onay_gecmisim", { method: "POST", headers: { Authorization: o.auth, "Content-Type": "application/json" }, body: "{}" });
  if (!r.ok) return;   // sonra yeniden denenir
  const adim = [];
  const surumHash = async (tur, surum) => (await db.prepare("SELECT hash FROM hukuki_surum WHERE tur = ? AND surum = ?").bind(tur, surum || "").first())?.hash || null;
  for (const g of (await r.json()) || []) {
    const tur = g.tur === "acik_riza" ? "riza" : "kvkk";
    adim.push(db.prepare(HK_ONAY_SQL).bind(hkKod(), o.uid, tur, g.surum || null, await surumHash(tur, g.surum), g.islem, new Date(g.olusturma_tarihi).toISOString(), null, null, "eski kayıt"));
  }
  const u = await hkKimlik(env, o), m = u.user_metadata || {};
  if (m.kosullar_surumu) adim.push(db.prepare(HK_ONAY_SQL).bind(hkKod(), o.uid, "kosullar", m.kosullar_surumu, await surumHash("kosullar", m.kosullar_surumu), "onay", m.kosullar_tarihi || new Date().toISOString(), null, null, "eski kayıt"));
  await db.batch([...adim, db.prepare("INSERT OR IGNORE INTO hukuki_aktarilan (user_id) VALUES (?)").bind(o.uid)]);
}
async function hkDurum(env, db, o) {
  await hkEskiAktar(env, db, o);
  const belgeler = await hkGuncel(db);
  const onaylar = (await db.prepare("SELECT kod, tur, surum, hash, islem, zaman, kaynak FROM hukuki_onay WHERE user_id = ? ORDER BY zaman DESC, rowid DESC LIMIT 300").bind(o.uid).all()).results || [];
  const son = new Map(); for (const x of onaylar) if (!son.has(x.tur)) son.set(x.tur, x);
  const bekleyen = belgeler.filter((b) => {
    const s = son.get(b.tur);
    if (b.sinif === "riza") return !!s && s.islem === "onay" && s.surum !== b.surum;   // rıza zorunlu değildir; yalnız eskiyen rıza sorulur
    return !!b.duvar && !(s && s.islem === "onay" && s.surum === b.surum);
  });
  return { belgeler, onaylar, bekleyen };
}
async function hkOnayla(env, db, o, istek, govde) {
  const belgeler = await hkGuncel(db), harita = new Map(belgeler.map((b) => [b.tur, b]));
  const liste = (Array.isArray(govde.onaylar) ? govde.onaylar : []).slice(0, 20).map((x) => {
    const b = harita.get(String(x?.tur));
    if (!b) throw new Hata(400, "Geçersiz metin türü.");
    if (x.surum !== b.surum) throw new Hata(409, `${b.baslik} bu sırada güncellendi; sayfayı yenile.`);
    const islem = x.islem === "geri_cekme" ? "geri_cekme" : "onay";
    if (islem === "geri_cekme" && b.sinif !== "riza") throw new Hata(400, "Yalnız açık rıza geri çekilebilir.");
    return { tur: b.tur, surum: b.surum, hash: b.hash, islem };
  });
  if (!liste.length) throw new Hata(400, "Onaylanacak metin yok.");
  await hkEskiAktar(env, db, o);
  // Giriş kapısı (Supabase) ile eşit tut; başarısızsa kayıt yazılmaz.
  const kvkk = liste.find((x) => x.tur === "kvkk"), riza = liste.find((x) => x.tur === "riza");
  if (kvkk || riza) {
    const r = await sb(env, "/rest/v1/rpc/kvkk_onayini_ver", { method: "POST", headers: { Authorization: o.auth, "Content-Type": "application/json" }, body: JSON.stringify({ p_versiyon: kvkk ? kvkk.surum : null, p_yurtdisi_onay: riza ? riza.islem === "onay" : null, p_yurtdisi_versiyon: riza?.islem === "onay" ? riza.surum : null }) });
    if (!r.ok) throw new Hata(502, "Onay kaydedilemedi, tekrar dene.");
  }
  const iz = await hkIz(env, istek), zaman = new Date().toISOString();
  for (const x of liste) Object.assign(x, { kod: hkKod(), zaman });
  await db.batch(liste.map((x) => db.prepare(HK_ONAY_SQL).bind(x.kod, o.uid, x.tur, x.surum, x.hash, x.islem, zaman, iz.ip, iz.ua, "site")));
  const u = await hkKimlik(env, o);
  const eposta = await hkMakbuzGonder(env, hkSite(env, istek), u.email, harita, liste).catch(() => false);
  return { onaylar: liste, eposta };
}

/* ---------- yayın ve yönetim ---------- */
async function hkYayinla(env, db, o, istek, g) {
  const site = istek.headers.get("Origin"); // yalnızca yetkili yayıncıdan gelir; cron e-postalarındaki bağlantılar için saklanır
  if (site) await db.prepare("INSERT OR REPLACE INTO hukuki_ayar (id, veri) VALUES (2, ?)").bind(site.replace(/\/+$/, "")).run();
  const tur = String(g.tur || ""), metin = hkMetinDuzelt(g.metin);
  if (!HK_TUR.test(tur)) throw new Hata(400, "Tür kısa adı küçük harf, rakam ve tire olmalı.");
  const sahip = await sahipMi(env, o.uid);
  if (!sahip && !(HK_SUPABASE[tur] && (await yetkiSor(env, o, HK_SUPABASE[tur][0])))) throw new Hata(403, "Bu metni yayımlama yetkin yok.", "42501");
  if (metin.length < 40 || metin.length > 400_000) throw new Hata(400, "Metin boş ya da çok uzun.");
  const eski = await db.prepare("SELECT surum, hash, sira FROM hukuki_surum WHERE tur = ? ORDER BY sira DESC LIMIT 1").bind(tur).first();
  const mevcut = await db.prepare("SELECT * FROM hukuki_belge WHERE tur = ?").bind(tur).first();
  const hash = await hkOzet(metin);
  if (eski && eski.hash === hash && !g.surum) return { degismedi: true, surum: eski.surum, hash };
  const surum = String(g.surum || (eski ? `v${eski.surum.slice(1).split(".")[0]}.${Number(eski.surum.split(".")[1]) + 1}` : "v1.0"));
  if (!HK_SURUM.test(surum)) throw new Hata(400, 'Sürüm "v1.2" biçiminde olmalı.');
  if (eski && hkSayi(surum) <= hkSayi(eski.surum)) throw new Hata(400, `Yeni sürüm ${eski.surum} sürümünden büyük olmalı.`);
  const yururluk = /^\d{4}-\d{2}-\d{2}$/.test(g.yururluk) ? g.yururluk : new Date().toISOString().slice(0, 10);
  const baslik = String(g.baslik || mevcut?.baslik || "").trim().slice(0, 120);
  if (!baslik) throw new Hata(400, "Başlık gerekli.");
  const sinif = ["bilgi", "kabul", "riza"].includes(g.sinif) ? g.sinif : mevcut?.sinif || "bilgi";
  const sayfa = /^\/[A-Za-z0-9/_.-]{1,120}$/.test(g.sayfa || "") ? g.sayfa : mevcut?.sayfa || `/hukuki/metin/?tur=${tur}`;
  const duvar = g.duvar === undefined ? mevcut?.duvar || 0 : g.duvar ? 1 : 0;
  if (HK_SUPABASE[tur]) {
    const r = await sb(env, "/rest/v1/rpc/guncel_onay_surumleri", { method: "POST", headers: { Authorization: o.auth, "Content-Type": "application/json" }, body: "{}" });
    const simdiki = r.ok ? (await r.json())?.[0]?.[tur] : null;
    if (simdiki !== surum) {
      const y = await sb(env, `/rest/v1/rpc/${HK_SUPABASE[tur][1]}`, { method: "POST", headers: { Authorization: o.auth, "Content-Type": "application/json" }, body: JSON.stringify({ p_surum: surum }) });
      if (!y.ok) throw new Hata(502, "Supabase sürümü güncellenemedi; yayın yapılmadı.");
    }
  }
  const arsiv = `legal-archive/${tur}/${surum}_${yururluk}.md`;
  let arsivlendi = false;
  if (env.ARSIV_KOVA) { await env.ARSIV_KOVA.put(arsiv, `<!-- ${baslik} ${surum} · yürürlük ${yururluk} · sha256 ${hash} -->\n${metin}`, { httpMetadata: { contentType: "text/markdown; charset=utf-8" } }); arsivlendi = true; }
  await db.batch([
    db.prepare("INSERT INTO hukuki_belge (tur, baslik, sinif, duvar, sayfa) VALUES (?1,?2,?3,?4,?5) ON CONFLICT(tur) DO UPDATE SET baslik = ?2, sinif = ?3, duvar = ?4, sayfa = ?5").bind(tur, baslik, sinif, duvar, sayfa),
    db.prepare("INSERT INTO hukuki_surum (tur, surum, yururluk, metin, hash, yayinlayan, olusturma, sira, arsiv) VALUES (?,?,?,?,?,?,?,?,?)").bind(tur, surum, yururluk, metin, hash, o.uid, new Date().toISOString(), (eski?.sira || 0) + 1, arsivlendi ? arsiv : null),
  ]);
  let kuyruk = 0;
  if (g.eposta && eski) {
    for (let ofset = 0; ofset < 20000; ofset += 1000) {
      const r = await sb(env, `/rest/v1/profiles?select=id&order=id&limit=1000&offset=${ofset}`);
      if (!r.ok) break;
      const idler = (await r.json()).map((x) => x.id);
      if (idler.length) await db.prepare("INSERT INTO eposta_kuyrugu (user_id, tur, surum) SELECT value, ?1, ?2 FROM json_each(?3)").bind(tur, surum, JSON.stringify(idler)).run();
      kuyruk += idler.length;
      if (idler.length < 1000) break;
    }
  }
  return { tur, surum, yururluk, hash, arsivlendi, kuyruk };
}
async function hkIstek(env, istek, o, yol, govde) {
  const db = await hkBaglan(env);
  if (yol === "/hukuki/durum") return hkDurum(env, db, o);
  if (yol === "/hukuki/onayla") return hkOnayla(env, db, o, istek, govde);
  if (yol === "/hukuki/makbuz-gonder") {
    const k = await db.prepare("SELECT kod, tur, surum, hash, islem, zaman FROM hukuki_onay WHERE kod = ? AND user_id = ?").bind(String(govde.kod || ""), o.uid).first();
    if (!k) throw new Hata(404, "Kayıt bulunamadı.");
    if (!hkEpostaHazir(env)) throw new Hata(503, "E-posta gönderimi henüz kurulmadı.");
    const u = await hkKimlik(env, o);
    if (!(await hkMakbuzGonder(env, hkSite(env, istek), u.email, new Map((await hkGuncel(db)).map((b) => [b.tur, b])), [k]))) throw new Hata(502, "E-posta gönderilemedi.");
    return { gonderildi: true };
  }
  if (yol === "/hukuki/yayinla") return hkYayinla(env, db, o, istek, govde);
  if (!(await sahipMi(env, o.uid))) throw new Hata(403, "Bu işlem yalnızca Site Sahibine açık.", "42501");
  if (yol === "/hukuki/ayar") {
    const veri = JSON.stringify(govde.veri || {});
    if (veri.length > 50_000) throw new Hata(413, "Ayar çok büyük.");
    await db.prepare("INSERT INTO hukuki_ayar (id, veri) VALUES (1, ?1) ON CONFLICT(id) DO UPDATE SET veri = ?1").bind(veri).run();
    return { ayar: JSON.parse(veri) };
  }
  if (yol === "/hukuki/arsiv") {
    return { belgeler: (await db.prepare("SELECT * FROM hukuki_belge ORDER BY sira, tur").all()).results, surumler: (await db.prepare("SELECT tur, surum, yururluk, hash, olusturma, arsiv, metin FROM hukuki_surum ORDER BY tur, sira").all()).results, r2: !!env.ARSIV_KOVA, eposta: hkEpostaHazir(env), kuyruk: (await db.prepare("SELECT COUNT(*) n FROM eposta_kuyrugu WHERE deneme < 3").first()).n,
      onaylar: (await db.prepare("SELECT kod, user_id, tur, surum, hash, islem, zaman, kaynak FROM hukuki_onay ORDER BY zaman").all()).results };   // yalnız Site Sahibi; yedek/kanıt için
  }
  if (yol === "/hukuki/kuyruk-isle") return hkKuyrukIsle(env, hkSite(env, istek));
  throw new Hata(404, "Bulunamadı.");
}
/** Silinmiş üyelerin defter kayıtları ANONİMLEŞTİRİLİR (hangi sürümün ne zaman onaylandığı kanıtı kalır; kimlik, IP, tarayıcı silinir). */
async function hkAnonimlestir(env) {
  const db = await hkBaglan(env);
  const idler = ((await db.prepare("SELECT DISTINCT user_id FROM hukuki_onay WHERE user_id <> 'silinmis' UNION SELECT user_id FROM hukuki_aktarilan").all()).results || []).map((x) => x.user_id);
  const yok = [];
  for (let i = 0; i < idler.length; i += 80) {
    const parca = idler.slice(i, i + 80);
    const r = await sb(env, `/rest/v1/profiles?id=in.(${parca.map(encodeURIComponent).join(",")})&select=id`);
    if (!r.ok) return;
    const var_ = new Set((await r.json()).map((x) => x.id));
    yok.push(...parca.filter((x) => !var_.has(x)));
  }
  if (!yok.length || (yok.length > 1 && yok.length === idler.length)) return;
  const j = JSON.stringify(yok);
  await db.batch([
    db.prepare("UPDATE hukuki_onay SET user_id = 'silinmis', ip_ozet = NULL, ua = NULL WHERE user_id IN (SELECT value FROM json_each(?))").bind(j),
    db.prepare("DELETE FROM hukuki_aktarilan WHERE user_id IN (SELECT value FROM json_each(?))").bind(j),
    db.prepare("DELETE FROM eposta_kuyrugu WHERE user_id IN (SELECT value FROM json_each(?))").bind(j),
  ]);
}

const ASIL_ISLEYICI = {
  async fetch(istek, env) {
    const origin = istek.headers.get("Origin") || "";
    const cors = IZINLI.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" } : {};
    const json = (g, durum = 200) => new Response(JSON.stringify(g), { status: durum, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors } });
    const url = new URL(istek.url), yol = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (istek.method === "OPTIONS") return new Response(null, { status: IZINLI.test(origin) ? 204 : 403, headers: cors });
      if (yol === "/saglik") return json({ ok: true, ad: "veri-api-worker", ...(url.searchParams.get("d1") === "1" ? { d1: await d1Sina(env) } : {}), kapali: await wkKapaliMi(env), secretlar: { ICERIK_DB: !!env.ICERIK_DB, NOTLAR_DB: !!env.NOTLAR_DB, SUPABASE_URL: !!env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: !!env.SUPABASE_SERVICE_ROLE_KEY }, istege_bagli: { eposta: hkEpostaHazir(env), arsiv_kovasi: !!env.ARSIV_KOVA } });
      if (!IZINLI.test(origin)) return json({ message: "İzin verilmeyen kaynak." }, 403);
      if (yol === "/profil/oku" && istek.method === "GET") return json(await pfOkumaIstegi(env, istek));
      if (istek.method === "GET" && ["/hukuki/guncel", "/hukuki/metin", "/hukuki/dogrula"].includes(yol)) return json(await hkAcik(env, url, yol));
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
      if (yol.startsWith("/gundem/") && govde) return json(await gundemIslem(env, o, yol, govde));
      if (yol.startsWith("/hukuki/") && govde) return json(await hkIstek(env, istek, o, yol, govde));
      if (yol.startsWith("/profil/") && govde) return json(await pfYazmaIstegi(env, o, yol, govde));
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
      if (yol === "/eski/durum" && govde) return json(await eskiDurum(env, govde.grup));
      if (yol === "/eski/sil" && govde) {
        if (govde.onay !== "SIL") throw new Hata(400, "Onay eksik.");
        return json(await eskiSil(env, govde.grup, govde.hepsi === true));
      }
      if (yol === "/d1-durum") return json(await d1Durum(env, vt));
      if (yol === "/d1-satirlar") {
        const tablo = url.searchParams.get("tablo") || "";
        if (!Object.hasOwn(TABLOLAR, tablo)) throw new Hata(404, "Tablo bulunamadı.");
        const ofset = Math.max(0, Number.parseInt(url.searchParams.get("ofset") || "0", 10) || 0);
        const { results } = await (await baglan(env, TABLOLAR[tablo].vt)).prepare(`SELECT * FROM ${tablo} LIMIT 20 OFFSET ?`).bind(ofset).all();
        return json({ satirlar: (results || []).map((s) => coz(TABLOLAR[tablo], s)) });
      }
      if (["/tasi-hepsi", "/dogrula", "/supabase-temizle"].includes(yol) && govde) {
        const gundem = govde.tablo === G_AD;
        if (!gundem && !Object.hasOwn(TABLOLAR, govde.tablo)) throw new Hata(404, "Tablo bulunamadı.");
        const ofset = Math.max(0, Number.parseInt(govde.ofset, 10) || 0);
        if (gundem) {
          if (yol === "/supabase-temizle" && govde.onay !== "SIL") throw new Hata(400, "Onay eksik.");
          return json(await gTasimaAdimi(env, yol, ofset));
        }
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
  async scheduled(olay, env, ctx) {
    // "*/15 * * * *": yalnız bekleyen bilgilendirme e-postaları · gece: temizlik + anonimleştirme
    if (olay?.cron && olay.cron.startsWith("*/")) return ctx.waitUntil(hkKuyrukIsle(env, hkSite(env)).catch((h) => console.error(h)));
    ctx.waitUntil((async () => { await artikTemizle(env); await hkAnonimlestir(env); })().catch((h) => console.error(h)));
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
const WK_AD = "veri-api-worker";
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
  if (yol === "/geri-yukle" || yol === "/kasa-sil" || yol === "/profil/yaz" || yol === "/profil/cv-yaz") return "yonetim";
  if (yol === "/hukuki/yayinla" || yol === "/hukuki/ayar") return "yonetim";
  if (["/gundem/yaz", "/gundem/akis-yaz", "/gundem/sil", "/gundem/geri-al"].includes(yol)) return "hesap";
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
    if (!saglik && istek.method !== "OPTIONS" && (await wkKapaliMi(env))) return red("Bu servis geçici olarak kapatıldı.", 503, { kapali: true }, "300");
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
