/*
 * Akademik Kütüphane · D1 okuma ve paylaşım kuralları (worker.js bu dosyayı içine alarak yayımlanır).
 * Postgres karşılığı: migration 0072, 0117–0120, 0156, 0158 (RLS + işlevler). Eşdeğerlik: scripts/test/akademik-d1-esdegerlik.
 *
 * `v` = istek sahibinin bayrakları (Supabase'ten sorulur, istemciden ASLA alınmaz):
 *   uid (anonimse null) · sahip is_owner() · yetkili akademik_kutuphane_yetkili() · ekip akademik_ekip_uyesi_mi()
 *   eklenti akademik_eklenti_yetkili() · demo · ikiAdim · kilit · gizli: bu kişiden gizlenmesi gereken üye kimlikleri (kendisi hariç)
 */
export const SEMA_AKADEMIK = [
  `CREATE TABLE IF NOT EXISTS akademik_kaynaklar (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, baslik TEXT NOT NULL, yazarlar TEXT NOT NULL DEFAULT '[]', yayin_yili INTEGER, dergi_veya_yayinevi TEXT, doi TEXT, isbn TEXT, url TEXT, ozet TEXT, etiketler TEXT NOT NULL DEFAULT '[]', ek_alanlar TEXT NOT NULL DEFAULT '{}', tur TEXT NOT NULL DEFAULT 'makale', pdf_r2_yolu TEXT, pdf_dosya_adi TEXT, pdf_boyut_bayt INTEGER, pdf_rev INTEGER NOT NULL DEFAULT 0, pdf_guncelleme_tarihi TEXT, gorunurluk TEXT NOT NULL DEFAULT 'ozel', olusturma_tarihi TEXT NOT NULL, guncelleme_tarihi TEXT NOT NULL, aciklama_db_otorite INTEGER NOT NULL DEFAULT 0, aciklama_metni TEXT, silindi_tarihi TEXT)`,
  `CREATE INDEX IF NOT EXISTS akademik_kaynaklar_user_idx ON akademik_kaynaklar (user_id, guncelleme_tarihi DESC)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS akademik_kaynaklar_doi_idx ON akademik_kaynaklar (user_id, lower(doi)) WHERE doi IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS akademik_notlar (id TEXT PRIMARY KEY, kaynak_id TEXT NOT NULL, user_id TEXT NOT NULL, tur TEXT NOT NULL DEFAULT 'not', sayfa INTEGER, metin TEXT, yorum TEXT, renk TEXT, etiketler TEXT NOT NULL DEFAULT '[]', konum TEXT, ek_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (kaynak_id, ek_id))`,
  `CREATE INDEX IF NOT EXISTS akademik_notlar_user_idx ON akademik_notlar (user_id)`,
  `CREATE TABLE IF NOT EXISTS akademik_koleksiyonlar (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, ust_id TEXT, ad TEXT NOT NULL, sira INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, silindi_tarihi TEXT)`,
  `CREATE INDEX IF NOT EXISTS akademik_koleksiyon_ust_idx ON akademik_koleksiyonlar (ust_id)`,
  `CREATE INDEX IF NOT EXISTS akademik_koleksiyon_user_idx ON akademik_koleksiyonlar (user_id)`,
  `CREATE TABLE IF NOT EXISTS akademik_koleksiyon_ogeleri (koleksiyon_id TEXT NOT NULL, kaynak_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (koleksiyon_id, kaynak_id))`,
  `CREATE INDEX IF NOT EXISTS akademik_oge_kaynak_idx ON akademik_koleksiyon_ogeleri (kaynak_id)`,
  `CREATE TABLE IF NOT EXISTS akademik_paylasimlari (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kapsam TEXT NOT NULL DEFAULT 'kutuphane', klasor_id TEXT, erisim TEXT NOT NULL DEFAULT 'link', token TEXT NOT NULL UNIQUE, baslik TEXT NOT NULL, aciklama TEXT, pdf_okuma INTEGER NOT NULL DEFAULT 1, aktif INTEGER NOT NULL DEFAULT 1, bitis TEXT, created_at TEXT NOT NULL, ozel_dahil INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS akademik_eklenti_ayarlari (user_id TEXT PRIMARY KEY, ayar TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL)`,
];

const HAYIR = { sql: "0", a: [] };
/** Gizli üye süzgeci (Postgres'teki kısıtlayıcı politika). */
const acik = (v, sutun) => ({ sql: `${sutun} NOT IN (SELECT value FROM json_each(?))`, a: [JSON.stringify([...v.gizli])] });
const ve = (...p) => ({ sql: p.map((x) => `(${x.sql})`).join(" AND "), a: p.flatMap((x) => x.a) });
const veya = (...p) => ({ sql: p.map((x) => `(${x.sql})`).join(" OR "), a: p.flatMap((x) => x.a) });
const k_ = (sql, ...a) => ({ sql, a });

/** akademik_kaynak_gorunur_mu + gizli süzgeci; `t` tablo takma adı. */
export function kaynakGorunur(v, t) {
  const rls = v.sahip ? k_("1") : !v.yetkili ? HAYIR
    : veya(k_(`${t}.user_id = ?`, v.uid), k_(`${t}.gorunurluk = 'herkese_acik'`), ...(v.ekip ? [k_(`${t}.gorunurluk = 'ekip'`)] : []));
  return ve(rls, acik(v, `${t}.user_id`));
}
/** Klasörün kendisinde ya da altında görülebilen kaynak var mı? (akademik_klasor_gorunur_mu: içeride gizli süzgeci YOK) */
function klasorIciGorunur(v, t) {
  if (!v.yetkili && !v.sahip) return HAYIR;
  const g = kaynakGorunur({ ...v, gizli: new Set() }, "kk");
  return k_(`EXISTS (WITH RECURSIVE alt(id) AS (SELECT ${t}.id UNION SELECT c.id FROM akademik_koleksiyonlar c JOIN alt ON c.ust_id = alt.id)
    SELECT 1 FROM alt JOIN akademik_koleksiyon_ogeleri o ON o.koleksiyon_id = alt.id JOIN akademik_kaynaklar kk ON kk.id = o.kaynak_id WHERE ${g.sql})`, ...g.a);
}
const OKUMA = {
  akademik_kaynaklar: (v) => kaynakGorunur(v, "x"),
  akademik_notlar: (v) => ve(v.sahip ? k_("1") : v.yetkili ? k_("x.user_id = ?", v.uid) : HAYIR, acik(v, "x.user_id")),
  akademik_koleksiyonlar: (v) => ve(v.sahip ? k_("1") : v.yetkili ? veya(k_("x.user_id = ?", v.uid), klasorIciGorunur(v, "x")) : HAYIR, acik(v, "x.user_id")),
  akademik_koleksiyon_ogeleri: (v) => {
    if (v.sahip) return acik(v, "x.user_id");
    if (!v.yetkili) return HAYIR;
    const g = kaynakGorunur(v, "kk");
    return ve(veya(k_("x.user_id = ?", v.uid), k_(`EXISTS (SELECT 1 FROM akademik_kaynaklar kk WHERE kk.id = x.kaynak_id AND ${g.sql})`, ...g.a)), acik(v, "x.user_id"));
  },
  akademik_paylasimlari: (v) => (v.yetkili && v.uid ? k_("x.user_id = ?", v.uid) : HAYIR),
  akademik_eklenti_ayarlari: (v) => (v.eklenti && v.uid ? k_("x.user_id = ?", v.uid) : HAYIR),
};
/** Tablodaki, bu kişinin görebildiği satırları süzen koşul (takma ad: x). Listede olmayan tablo okunamaz. */
export function okumaKosulu(v, tablo) {
  if (!Object.hasOwn(OKUMA, tablo) || !v.uid) return HAYIR;
  return OKUMA[tablo](v);
}

/* ------------------------------ paylaşım ------------------------------ */
const hepsi = async (db, q, a = []) => (await db.prepare(q).bind(...a).all()).results || [];
const bir = async (db, q, a = []) => (await db.prepare(q).bind(...a).first()) || null;
const gecerliSql = "p.aktif = 1 AND (p.bitis IS NULL OR p.bitis > ?)";

/** akademik_paylasim_kaynaklari: paylaşımın kapsadığı kaynak kimlikleri için alt sorgu. */
export function paylasimKaynakSql(v, p) {
  const g = acik(v, "k.user_id"), gk = acik(v, "c.user_id"), go = acik(v, "o.user_id");
  const a = [], q = [];
  let sql = "SELECT k.id FROM akademik_kaynaklar k WHERE k.user_id = ? AND " + g.sql;
  a.push(p.user_id, ...g.a);
  if (!p.ozel_dahil) sql += " AND k.gorunurluk <> 'ozel'";
  if (p.kapsam === "klasor") {
    sql += ` AND EXISTS (SELECT 1 FROM akademik_koleksiyon_ogeleri o WHERE o.kaynak_id = k.id AND ${go.sql} AND o.koleksiyon_id IN (
      WITH RECURSIVE alt(id) AS (SELECT c.id FROM akademik_koleksiyonlar c WHERE c.id = ? AND ${gk.sql}
        UNION SELECT c.id FROM akademik_koleksiyonlar c JOIN alt ON c.ust_id = alt.id WHERE ${gk.sql}) SELECT id FROM alt))`;
    q.push(...go.a, p.klasor_id, ...gk.a, ...gk.a);
  } else if (p.kapsam === "klasorsuz") {
    sql += ` AND NOT EXISTS (SELECT 1 FROM akademik_koleksiyon_ogeleri o WHERE o.kaynak_id = k.id AND ${go.sql})`;
    q.push(...go.a);
  }
  return { sql, a: [...a, ...q] };
}
export async function paylasimGecerli(db, v, token, simdi = new Date().toISOString()) {
  const p = await bir(db, `SELECT * FROM akademik_paylasimlari p WHERE p.token = ? AND ${gecerliSql}`, [String(token), simdi]);
  return !p || (p.erisim === "uyeler" && !v.uid) ? null : p;
}
export async function paylasimSayisi(db, v, p) {
  const k = paylasimKaynakSql(v, p);
  return (await bir(db, `SELECT COUNT(*) AS n FROM (${k.sql})`, k.a)).n;
}
const adi = (ad) => (ad && ad.trim()) || "Üye";
const jsonCoz = (m, y) => { try { return JSON.parse(m); } catch { return y; } };
/** akademik_paylasim_getir. `adlar(uid)` → üyenin görünen adı. */
export async function paylasimGetir(db, v, token, adlar) {
  const p = await paylasimGecerli(db, v, token);
  if (!p) return null;
  const k = paylasimKaynakSql(v, p);
  const kaynaklar = (await hepsi(db, `SELECT * FROM akademik_kaynaklar WHERE id IN (${k.sql}) ORDER BY baslik, id`, k.a)).map((s) => ({
    id: s.id, tur: s.tur, baslik: s.baslik, yazarlar: jsonCoz(s.yazarlar, []), yayin_yili: s.yayin_yili, dergi_veya_yayinevi: s.dergi_veya_yayinevi, doi: s.doi, isbn: s.isbn, url: s.url, ozet: s.ozet,
    etiketler: jsonCoz(s.etiketler, []), ek_alanlar: jsonCoz(s.ek_alanlar, {}), pdf_var: !!(s.pdf_r2_yolu && p.pdf_okuma), pdf_boyut_bayt: s.pdf_boyut_bayt, aciklama_metni: s.aciklama_metni,
  }));
  const gk = acik(v, "c.user_id");
  const kok = p.kapsam === "kutuphane" ? k_("c.ust_id IS NULL") : p.kapsam === "klasor" ? k_("c.id = ?", p.klasor_id) : HAYIR;
  const klasorler = (await hepsi(db, `WITH RECURSIVE agac(id, ust_id, ad) AS (
      SELECT c.id, c.ust_id, c.ad FROM akademik_koleksiyonlar c WHERE c.user_id = ? AND ${kok.sql} AND ${gk.sql}
      UNION SELECT c.id, c.ust_id, c.ad FROM akademik_koleksiyonlar c JOIN agac a ON c.ust_id = a.id WHERE ${gk.sql}
    ) SELECT * FROM agac ORDER BY ad, id`, [p.user_id, ...kok.a, ...gk.a, ...gk.a])).map((c) => ({ id: c.id, ust_id: c.id === p.klasor_id ? null : c.ust_id, ad: c.ad }));
  const go = acik(v, "o.user_id");
  const ogeler = await hepsi(db, `SELECT o.koleksiyon_id AS k, o.kaynak_id AS s FROM akademik_koleksiyon_ogeleri o WHERE o.user_id = ? AND ${go.sql}
      AND o.kaynak_id IN (${k.sql}) AND o.koleksiyon_id IN (SELECT value FROM json_each(?))`, [p.user_id, ...go.a, ...k.a, JSON.stringify(klasorler.map((c) => c.id))]);
  const sahip = v.gizli.has(p.user_id) ? null : adi(await adlar(p.user_id));
  return { baslik: p.baslik, aciklama: p.aciklama, sahip, erisim: p.erisim, pdf_okuma: !!p.pdf_okuma, kapsam: p.kapsam, kaynaklar, klasorler, ogeler };
}
/** akademik_paylasim_pdf_yolu (0158: gizli üyenin dosyası açılmaz). */
export async function paylasimPdfYolu(db, v, token, kaynakId) {
  const p = await paylasimGecerli(db, v, token);
  if (!p || !p.pdf_okuma || v.gizli.has(p.user_id)) return null;
  const k = paylasimKaynakSql(v, p);
  return bir(db, `SELECT pdf_r2_yolu, pdf_dosya_adi, user_id, pdf_rev FROM akademik_kaynaklar WHERE id = ? AND pdf_r2_yolu IS NOT NULL AND id IN (${k.sql})`, [String(kaynakId), ...k.a]);
}
/** Üyelere/herkese açık, geçerli paylaşımlar (isteğe bağlı: tek üyenin). */
async function acikPaylasimlar(db, v, erisimler, uye = null) {
  if (!v.uid) return [];
  return hepsi(db, `SELECT * FROM akademik_paylasimlari p WHERE ${gecerliSql} AND p.erisim IN (SELECT value FROM json_each(?)) ${uye ? "AND p.user_id = ?" : ""} ORDER BY p.created_at DESC LIMIT 200`,
    [new Date().toISOString(), JSON.stringify(erisimler), ...(uye ? [uye] : [])]).then((l) => l.filter((p) => !v.gizli.has(p.user_id)));
}
export async function acikKutuphaneler(db, v, adlar) {
  const liste = (await acikPaylasimlar(db, v, ["herkes"])).slice(0, 100);
  return Promise.all(liste.map(async (p) => ({ token: p.token, baslik: p.baslik, aciklama: p.aciklama, sahip: adi(await adlar(p.user_id)), kaynak_sayisi: await paylasimSayisi(db, v, p) })));
}
export async function uyePaylasimlari(db, v, uye) {
  const liste = await acikPaylasimlar(db, v, ["herkes", "uyeler"], uye);
  return Promise.all(liste.map(async (p) => ({ token: p.token, baslik: p.baslik, aciklama: p.aciklama, kapsam: p.kapsam, erisim: p.erisim, kaynak_sayisi: await paylasimSayisi(db, v, p) })));
}
export async function paylasilanUyeler(db, v, adlar) {
  if (!v.uid) return [];
  const u = new Map();
  const al = (id) => u.get(id) || u.set(id, { user_id: id, kaynak_sayisi: 0, paylasim_sayisi: 0 }).get(id);
  if (v.yetkili) {
    const g = kaynakGorunur(v, "k");
    for (const s of await hepsi(db, `SELECT k.user_id, COUNT(*) AS n FROM akademik_kaynaklar k WHERE k.user_id <> ? AND ${g.sql} GROUP BY k.user_id`, [v.uid, ...g.a])) al(s.user_id).kaynak_sayisi = s.n;
  }
  for (const p of await acikPaylasimlar(db, v, ["herkes", "uyeler"])) if (p.user_id !== v.uid) al(p.user_id).paylasim_sayisi += 1;
  return Promise.all([...u.values()].map(async (x) => ({ ...x, ad: adi(await adlar(x.user_id)) })));
}

/* ============================== genel sorgu (okuma + yazma) ============================== */
/* İstemci supabase benzeri bir istek gönderir; tablo, sütun ve işleçler burada beyaz listeyle sınırlıdır.
 * Postgres karşılığı: RLS yazma politikaları + CHECK kısıtları + tetikleyiciler. Hata kodları aynı tutulur (23505, 23514, 42501…). */

const TUR = { m: "metin", s: "sayi", b: "mantik", j: "json" };
const sutunlar = (tanim) => Object.fromEntries(tanim.split(" ").map((x) => { const [ad, t] = x.split(":"); return [ad, TUR[t || "m"]]; }));
export const TABLOLAR = {
  akademik_kaynaklar: { kimlik: "id", sutun: sutunlar("id user_id baslik yazarlar:j yayin_yili:s dergi_veya_yayinevi doi isbn url ozet etiketler:j ek_alanlar:j tur pdf_r2_yolu pdf_dosya_adi pdf_boyut_bayt:s pdf_rev:s pdf_guncelleme_tarihi gorunurluk olusturma_tarihi guncelleme_tarihi aciklama_db_otorite:b aciklama_metni silindi_tarihi"),
    varsayilan: (z) => ({ id: yeniKimlik(), yazarlar: [], etiketler: [], ek_alanlar: {}, tur: "makale", pdf_rev: 0, gorunurluk: "ozel", aciklama_db_otorite: false, olusturma_tarihi: z, guncelleme_tarihi: z }), guncellendi: "guncelleme_tarihi" },
  akademik_notlar: { kimlik: "id", sutun: sutunlar("id kaynak_id user_id tur sayfa:s metin yorum renk etiketler:j konum:j ek_id created_at updated_at"),
    varsayilan: (z) => ({ id: yeniKimlik(), tur: "not", etiketler: [], created_at: z, updated_at: z }), guncellendi: "updated_at" },
  akademik_koleksiyonlar: { kimlik: "id", sutun: sutunlar("id user_id ust_id ad sira:s created_at silindi_tarihi"), varsayilan: (z) => ({ id: yeniKimlik(), sira: 0, created_at: z }) },
  akademik_koleksiyon_ogeleri: { kimlik: null, sutun: sutunlar("koleksiyon_id kaynak_id user_id"), varsayilan: () => ({}) },
  akademik_paylasimlari: { kimlik: "id", sutun: sutunlar("id user_id kapsam klasor_id erisim token baslik aciklama pdf_okuma:b aktif:b bitis created_at ozel_dahil:b"),
    varsayilan: (z) => ({ id: yeniKimlik(), kapsam: "kutuphane", erisim: "link", token: yeniToken(), baslik: "Akademik kütüphanem", pdf_okuma: true, aktif: true, ozel_dahil: true, created_at: z }) },
  akademik_eklenti_ayarlari: { kimlik: "user_id", sutun: sutunlar("user_id ayar:j updated_at"), varsayilan: (z) => ({ ayar: {}, updated_at: z }) },
};
const yeniKimlik = () => crypto.randomUUID();
const yeniToken = () => (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "").slice(0, 40);

export class Ret extends Error { constructor(mesaj, code = "23514", durum = 400) { super(mesaj); this.code = code; this.durum = durum; } }
const yetkisiz = () => new Ret("Bu işlem için yetkin yok.", "42501", 403);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nesneMi = (d) => d !== null && typeof d === "object" && !Array.isArray(d);
const uzun = (d, n) => typeof d === "string" && [...d].length > n;

/** Tek değerin CHECK kısıtları (null → NOT NULL sütunsa ret). */
const BOS_OLAMAZ = new Set("id user_id baslik yazarlar etiketler ek_alanlar tur pdf_rev gorunurluk olusturma_tarihi guncelleme_tarihi aciklama_db_otorite kaynak_id koleksiyon_id created_at updated_at ad sira kapsam erisim token pdf_okuma aktif ozel_dahil ayar".split(" "));
const KURAL = {
  akademik_kaynaklar: {
    baslik: (d) => typeof d === "string" && d.trim().length >= 1 && !uzun(d.trim(), 1000), yazarlar: Array.isArray, etiketler: Array.isArray, ek_alanlar: nesneMi,
    yayin_yili: (d) => Number.isInteger(d) && d >= 0 && d <= 3000, dergi_veya_yayinevi: (d) => !uzun(d, 500), doi: (d) => /^10\.[0-9]{4,9}\/\S+$/.test(d),
    isbn: (d) => /^[0-9Xx-]{10,17}$/.test(d), url: (d) => !uzun(d, 2000), ozet: (d) => !uzun(d, 20000), pdf_dosya_adi: (d) => !uzun(d, 300), pdf_boyut_bayt: (d) => d >= 0,
    tur: (d) => ["makale", "kitap", "kitap_bolumu", "bildiri", "tez", "rapor", "web", "diger"].includes(d), gorunurluk: (d) => ["ozel", "ekip", "herkese_acik"].includes(d),
  },
  akademik_notlar: {
    tur: (d) => ["not", "alinti", "vurgu", "altcizgi", "ustcizgi", "cizim", "sekil", "yapiskan", "metin"].includes(d), sayfa: (d) => Number.isInteger(d) && d >= 1,
    metin: (d) => !uzun(d, 200000), yorum: (d) => !uzun(d, 200000), renk: (d) => /^#[0-9a-fA-F]{6}$/.test(d), ek_id: (d) => !uzun(d, 100), konum: nesneMi, etiketler: Array.isArray,
  },
  akademik_koleksiyonlar: { ad: (d) => typeof d === "string" && d.trim().length >= 1 && !uzun(d, 500), sira: Number.isInteger },
  akademik_paylasimlari: {
    kapsam: (d) => ["kutuphane", "klasor", "klasorsuz"].includes(d), erisim: (d) => ["uyeler", "link", "herkes"].includes(d), token: (d) => /^[0-9a-f]{40}$/.test(d),
    baslik: (d) => typeof d === "string" && d.trim().length >= 1 && !uzun(d, 500), aciklama: (d) => !uzun(d, 5000),
  },
  akademik_eklenti_ayarlari: { ayar: (d) => nesneMi(d) && new TextEncoder().encode(JSON.stringify(d)).length <= 8192 },
};
const tarihMi = (s) => /(_tarihi|_at|^bitis)$/.test(s);

/** İstemciden gelen satırı denetler; bilinmeyen sütun reddedilir. */
function denetle(tablo, ham) {
  if (!nesneMi(ham)) throw new Ret("Geçersiz kayıt.", "22023");
  const t = TABLOLAR[tablo], s = {};
  for (const [ad, d0] of Object.entries(ham)) {
    if (d0 === undefined) continue;
    if (!Object.hasOwn(t.sutun, ad)) throw new Ret(`Bilinmeyen sütun: ${ad}`, "42703");
    let d = d0;
    if (d === null) { if (BOS_OLAMAZ.has(ad)) throw new Ret(`${ad} boş olamaz.`, "23502"); s[ad] = null; continue; }
    const tur = t.sutun[ad];
    if (tur === "metin") {
      if (typeof d !== "string") throw new Ret(`Geçersiz değer: ${ad}`, "22P02");
      if (tarihMi(ad)) { const z = Date.parse(d); if (Number.isNaN(z)) throw new Ret(`Geçersiz tarih: ${ad}`, "22007"); d = new Date(z).toISOString(); }
      else if ((ad === "id" || ad.endsWith("_id")) && ad !== "ek_id") { if (!UUID.test(d)) throw new Ret(`Geçersiz kimlik: ${ad}`, "22P02"); d = d.toLowerCase(); }
    } else if (tur === "sayi") { d = Number(d); if (!Number.isFinite(d)) throw new Ret(`Geçersiz sayı: ${ad}`, "22P02"); }
    else if (tur === "mantik") { if (typeof d !== "boolean") throw new Ret(`Geçersiz değer: ${ad}`, "22P02"); }
    const k = KURAL[tablo]?.[ad];
    if (k && !k(d)) throw new Ret(`Geçersiz değer: ${ad}`);
    s[ad] = d;
  }
  return s;
}
const kodla = (tur, d) => d === undefined || d === null ? null : tur === "json" ? JSON.stringify(d) : tur === "mantik" ? (d ? 1 : 0) : d;
const coz = (tur, d) => d === null || d === undefined ? null : tur === "json" ? jsonCoz(d, null) : tur === "mantik" ? !!d : d;
const satirCoz = (tablo, r) => Object.fromEntries(Object.entries(r).map(([a, d]) => [a, coz(TABLOLAR[tablo].sutun[a], d)]));

function sutunDenetle(tablo, ad) {
  if (typeof ad !== "string" || !Object.hasOwn(TABLOLAR[tablo].sutun, ad)) throw new Ret(`Bilinmeyen sütun: ${ad}`, "42703");
  return ad;
}
function filtreSql(tablo, filtreler = []) {
  if (!Array.isArray(filtreler) || filtreler.length > 10) throw new Ret("Geçersiz süzgeç.", "22023");
  return filtreler.map(([islec, ad, d]) => {
    const t = TABLOLAR[tablo].sutun[sutunDenetle(tablo, ad)], s = `x.${ad}`;
    if (islec === "eq") return k_(`${s} = ?`, kodla(t, d));
    if (islec === "in") { if (!Array.isArray(d)) throw new Ret("Geçersiz süzgeç.", "22023"); return k_(`${s} IN (SELECT value FROM json_each(?))`, JSON.stringify(d.map((y) => kodla(t, y)))); }
    if (islec === "bos") return k_(`${s} IS NULL`);
    if (islec === "dolu") return k_(`${s} IS NOT NULL`);
    throw new Ret("Geçersiz süzgeç.", "22023");
  });
}
const secimListesi = (tablo, secim) => (!secim || secim === "*" ? "x.*" : String(secim).split(",").map((a) => `x.${sutunDenetle(tablo, a.trim())}`).join(", "));

/** Parametre sınırı (100) ve sorgu sayısı sınırı yüzünden toplu yazımlar tek JSON parametresiyle yapılır; 900 KB'ta bölünür. */
function paketle(satirlar) {
  const paketler = []; let p = [], boy = 0;
  for (const s of satirlar) {
    const n = JSON.stringify(s).length;
    if (p.length && boy + n > 900000) { paketler.push(p); p = []; boy = 0; }
    p.push(s); boy += n;
  }
  if (p.length) paketler.push(p);
  return paketler.map((x) => JSON.stringify(x));
}
function topluEkle(db, tablo, satirlar, son = "") {
  const adlar = Object.keys(TABLOLAR[tablo].sutun);
  return paketle(satirlar.map((s) => Object.fromEntries(adlar.map((a) => [a, kodla(TABLOLAR[tablo].sutun[a], s[a])]))))
    .map((p) => db.prepare(`INSERT INTO ${tablo} (${adlar.join(", ")}) SELECT ${adlar.map((a) => `json_extract(value, '$.${a}')`).join(", ")} FROM json_each(?) WHERE true ${son}`).bind(p));
}
const sqlHatasi = (e) => {
  if (e instanceof Ret) return e;
  const m = String(e?.message || e);
  if (/UNIQUE constraint/i.test(m)) return new Ret("Bu kayıt zaten var (duplicate key).", "23505", 409);
  return e;
};
const topluCalistir = async (db, ifadeler) => { if (!ifadeler.length) return; try { await db.batch(ifadeler); } catch (e) { throw sqlHatasi(e); } };

const kimlikler = async (db, q, l) => new Set((await hepsi(db, q, [JSON.stringify(l)])).map((r) => r.id));
/** Verilen kimliklerin hepsi bu kullanıcının mı? (Postgres: WITH CHECK'teki EXISTS) */
async function benimOlmali(db, v, tablo, liste, mesaj) {
  const l = [...new Set(liste.filter(Boolean))];
  if (!l.length) return;
  const q = await db.prepare(`SELECT COUNT(*) AS n FROM ${tablo} WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))`).bind(v.uid, JSON.stringify(l)).first();
  if (q.n !== l.length) throw new Ret(mesaj || "Bağlı kayıt sana ait değil.", "42501", 403);
}
async function iliskiDenetle(db, v, tablo, satirlar) {
  if (tablo === "akademik_kaynaklar") {
    const onek = `akademik-kutuphane/users/${v.uid}/`;
    for (const s of satirlar) { const y = s.pdf_r2_yolu; if (y && !(y.startsWith(onek) && !y.includes("..") && y.endsWith(".pdf"))) throw new Ret("Geçersiz PDF yolu."); }
  }
  if (tablo === "akademik_notlar") await benimOlmali(db, v, "akademik_kaynaklar", satirlar.map((s) => s.kaynak_id));
  if (tablo === "akademik_koleksiyonlar") await benimOlmali(db, v, "akademik_koleksiyonlar", satirlar.map((s) => s.ust_id));
  if (tablo === "akademik_koleksiyon_ogeleri") {
    await benimOlmali(db, v, "akademik_koleksiyonlar", satirlar.map((s) => s.koleksiyon_id));
    await benimOlmali(db, v, "akademik_kaynaklar", satirlar.map((s) => s.kaynak_id));
  }
  if (tablo === "akademik_paylasimlari") {
    await benimOlmali(db, v, "akademik_koleksiyonlar", satirlar.map((s) => s.klasor_id));
    for (const s of satirlar) if ((s.kapsam === "klasor") !== !!s.klasor_id) throw new Ret("Klasör paylaşımı için klasör seçilmeli.");
  }
}
/** Klasör kendi içine / altına taşınamaz. */
async function donguDenetle(db, idler, ust) {
  if (!ust) return;
  const atalar = await kimlikler(db, `WITH RECURSIVE a(id, n) AS (SELECT value, 0 FROM json_each(?) UNION SELECT c.ust_id, a.n + 1 FROM akademik_koleksiyonlar c JOIN a ON c.id = a.id WHERE c.ust_id IS NOT NULL AND a.n < 50) SELECT id FROM a`, [ust]);
  if (idler.some((i) => atalar.has(i))) throw new Ret("Klasör kendi içine ya da alt klasörüne taşınamaz.", "P0001");
}

function yazmaKapisi(v, tablo) {
  if (!v.uid || v.demo || !v.ikiAdim) throw yetkisiz();
  if (v.kilit) throw new Ret("Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", "42501", 503);
  if (tablo === "akademik_eklenti_ayarlari" ? !v.eklenti : !v.yetkili) throw yetkisiz();
}

/** Zincirleme silmeler (Postgres'te ON DELETE CASCADE). `idler`: JSON metni. */
function silmeIfadeleri(db, tablo, idler) {
  const q = (sql) => db.prepare(sql).bind(idler);
  const J = "(SELECT value FROM json_each(?))";
  if (tablo === "akademik_kaynaklar") return [q(`DELETE FROM akademik_notlar WHERE kaynak_id IN ${J}`), q(`DELETE FROM akademik_koleksiyon_ogeleri WHERE kaynak_id IN ${J}`), q(`DELETE FROM akademik_kaynaklar WHERE id IN ${J}`)];
  if (tablo === "akademik_koleksiyonlar") {
    const alt = `(WITH RECURSIVE alt(id) AS (SELECT value FROM json_each(?) UNION SELECT c.id FROM akademik_koleksiyonlar c JOIN alt ON c.ust_id = alt.id) SELECT id FROM alt)`;
    return [q(`DELETE FROM akademik_koleksiyon_ogeleri WHERE koleksiyon_id IN ${alt}`), q(`DELETE FROM akademik_paylasimlari WHERE klasor_id IN ${alt}`), q(`DELETE FROM akademik_koleksiyonlar WHERE id IN ${alt}`)];
  }
  return [q(`DELETE FROM ${tablo} WHERE ${TABLOLAR[tablo].kimlik || "rowid"} IN ${J}`)];
}

/**
 * istek = { tablo, islem: "select"|"insert"|"update"|"delete"|"upsert", secim, filtreler: [[işleç, sütun, değer]], sirala: [{ sutun, artan, bosOnce }],
 *           limit, basla, veri, yoksay (upsert: çakışanı atla), don (yazılan satırları döndür) }
 * Dönüş: satır dizisi.
 */
export async function sorgu(db, v, istek) {
  const { tablo, islem } = istek || {};
  if (!Object.hasOwn(TABLOLAR, tablo)) throw new Ret("Bilinmeyen tablo.", "42P01", 404);
  const t = TABLOLAR[tablo];
  const filtre = filtreSql(tablo, istek.filtreler);

  if (islem === "select") {
    if (!v.uid || v.demo || !v.ikiAdim) return [];
    const kosul = ve(okumaKosulu(v, tablo), ...filtre);
    const sirala = (istek.sirala || []).slice(0, 4).map((s) => `x.${sutunDenetle(tablo, s.sutun)} ${s.artan === false ? "DESC" : "ASC"} NULLS ${s.bosOnce ?? s.artan === false ? "FIRST" : "LAST"}`);
    const limit = Math.min(Math.max(Number.parseInt(istek.limit ?? 1000, 10) || 0, 0), 5000), basla = Math.max(Number.parseInt(istek.basla ?? 0, 10) || 0, 0);
    const satirlar = await hepsi(db, `SELECT ${secimListesi(tablo, istek.secim)} FROM ${tablo} x WHERE ${kosul.sql} ORDER BY ${[...sirala, "x.rowid"].join(", ")} LIMIT ${limit} OFFSET ${basla}`, kosul.a);
    return satirlar.map((r) => satirCoz(tablo, r));
  }

  yazmaKapisi(v, tablo);
  const simdi = new Date().toISOString();
  const donus = async (idler) => (!istek.don || !idler.length ? [] : (await hepsi(db, `SELECT ${secimListesi(tablo, istek.secim)} FROM ${tablo} x WHERE x.user_id = ? AND x.${t.kimlik} IN (SELECT value FROM json_each(?)) ORDER BY x.rowid`, [v.uid, JSON.stringify(idler)])).map((r) => satirCoz(tablo, r)));

  if (islem === "insert" || islem === "upsert") {
    const ham = Array.isArray(istek.veri) ? istek.veri : [istek.veri];
    if (ham.length > 1000) throw new Ret("Tek seferde en fazla 1000 kayıt.", "54000");
    const satirlar = ham.map((h) => {
      const s = denetle(tablo, h);
      if (s.user_id && s.user_id !== v.uid) throw yetkisiz();
      const tam = { ...t.varsayilan(simdi), ...s, user_id: v.uid };
      for (const [ad] of Object.entries(t.sutun)) if (BOS_OLAMAZ.has(ad) && (tam[ad] === undefined || tam[ad] === null)) throw new Ret(`${ad} boş olamaz.`, "23502");
      return tam;
    });
    await iliskiDenetle(db, v, tablo, satirlar);
    let son = "";
    if (islem === "upsert") {
      if (tablo === "akademik_koleksiyon_ogeleri" && istek.yoksay) son = "ON CONFLICT (koleksiyon_id, kaynak_id) DO NOTHING";
      else if (tablo === "akademik_eklenti_ayarlari") son = "ON CONFLICT (user_id) DO UPDATE SET ayar = excluded.ayar, updated_at = excluded.updated_at";
      else throw new Ret("Bu tabloda desteklenmiyor.", "0A000");
    }
    if (tablo === "akademik_koleksiyonlar") for (const s of satirlar) if (s.ust_id === s.id) throw new Ret("Klasör kendi içine taşınamaz.", "P0001");
    await topluCalistir(db, topluEkle(db, tablo, satirlar, son));
    return donus(t.kimlik ? satirlar.map((s) => s[t.kimlik]) : []);
  }

  if (islem !== "update" && islem !== "delete") throw new Ret("Geçersiz işlem.", "22023");
  if (!filtre.length) throw new Ret("Süzgeçsiz toplu işlem yapılamaz.", "21000");
  const kosul = ve(k_("x.user_id = ?", v.uid), ...filtre);
  const hedef = await hepsi(db, `SELECT x.rowid AS _sira, x.* FROM ${tablo} x WHERE ${kosul.sql}`, kosul.a);
  if (!hedef.length) return [];
  const anahtarlar = hedef.map((r) => (t.kimlik ? r[t.kimlik] : r._sira));

  if (islem === "delete") {
    const sonuc = await donus(t.kimlik ? anahtarlar : []);
    await topluCalistir(db, silmeIfadeleri(db, tablo, JSON.stringify(anahtarlar)));
    return sonuc;
  }

  const yama = denetle(tablo, istek.veri);
  for (const a of ["user_id", ...(t.kimlik ? [t.kimlik] : [])]) if (a in yama) { if (hedef.some((r) => r[a] !== yama[a])) throw new Ret("Kayıt sahibi / kimliği değiştirilemez.", "42501", 403); delete yama[a]; }
  if (t.guncellendi) yama[t.guncellendi] = simdi;
  if (!Object.keys(yama).length) return donus(anahtarlar);
  await iliskiDenetle(db, v, tablo, hedef.map((r) => ({ ...satirCoz(tablo, r), ...yama })));
  if (tablo === "akademik_koleksiyonlar" && "ust_id" in yama) await donguDenetle(db, anahtarlar, yama.ust_id);
  const adlar = Object.keys(yama);
  try {
    await db.prepare(`UPDATE ${tablo} SET ${adlar.map((a) => `${a} = ?`).join(", ")} WHERE ${t.kimlik || "rowid"} IN (SELECT value FROM json_each(?))`)
      .bind(...adlar.map((a) => kodla(t.sutun[a], yama[a])), JSON.stringify(anahtarlar)).run();
  } catch (e) { throw sqlHatasi(e); }
  return donus(t.kimlik ? anahtarlar : []);
}

/* ============================== işlevler (RPC) ============================== */
/** akademik_aciklamalari_esitle: kaynağın PDF açıklama özetini birebir eşitler. */
export async function aciklamalariEsitle(db, v, kaynakId, liste) {
  yazmaKapisi(v, "akademik_notlar");
  if (!Array.isArray(liste ?? [])) throw new Ret("p_aciklamalar bir dizi olmalı.", "P0001");
  const kid = String(kaynakId).toLowerCase();
  if (!(await bir(db, "SELECT 1 AS v FROM akademik_kaynaklar WHERE id = ?", [kid]))) throw new Ret("Kaynak artık yok (does not exist).", "P0002", 404);   // bekleyen taslak silinsin
  await benimOlmali(db, v, "akademik_kaynaklar", [kid], "Kaynak sana ait değil.");
  const simdi = new Date().toISOString();
  const tek = new Map();
  for (const a of liste || []) {
    if (!a || a.ek_id === undefined || a.ek_id === null) continue;
    const s = denetle("akademik_notlar", { kaynak_id: kid, tur: a.tur, sayfa: a.sayfa === "" || a.sayfa == null ? null : Number(a.sayfa), metin: a.metin ?? null, yorum: a.yorum ?? null, renk: a.renk || null, konum: nesneMi(a.konum) ? a.konum : null, ek_id: String(a.ek_id) });
    if (tek.has(s.ek_id)) throw new Ret("Aynı açıklama iki kez gönderildi.", "21000");
    tek.set(s.ek_id, { ...TABLOLAR.akademik_notlar.varsayilan(simdi), ...s, user_id: v.uid });
  }
  await topluCalistir(db, [
    db.prepare("DELETE FROM akademik_notlar WHERE kaynak_id = ? AND user_id = ? AND ek_id IS NOT NULL AND ek_id NOT IN (SELECT value FROM json_each(?))").bind(kid, v.uid, JSON.stringify([...tek.keys()])),
    ...topluEkle(db, "akademik_notlar", [...tek.values()], "ON CONFLICT (kaynak_id, ek_id) DO UPDATE SET tur = excluded.tur, sayfa = excluded.sayfa, metin = excluded.metin, yorum = excluded.yorum, renk = excluded.renk, konum = excluded.konum, updated_at = excluded.updated_at"),
    db.prepare("UPDATE akademik_kaynaklar SET aciklama_db_otorite = 1, guncelleme_tarihi = ? WHERE id = ? AND aciklama_db_otorite = 0").bind(simdi, kid),
  ]);
  return tek.size;
}
/** akademik_aciklamalari_r2ye_islendi: açıklamalar PDF'e yazıldı; satırlar aranabilir özete çevrilip silinir. */
export async function aciklamalarIslendi(db, v, kaynakId, adet) {
  yazmaKapisi(v, "akademik_notlar");
  const kid = String(kaynakId).toLowerCase();
  await benimOlmali(db, v, "akademik_kaynaklar", [kid], "Yetkisiz işlem.");
  const l = await hepsi(db, "SELECT metin, yorum FROM akademik_notlar WHERE kaynak_id = ? AND ek_id IS NOT NULL ORDER BY rowid", [kid]);
  if (l.length !== Number(adet ?? -1)) return -1;
  const metin = l.map((r) => `${r.metin || ""} ${r.yorum || ""}`.trim()).join(" ").slice(0, 20000);
  await topluCalistir(db, [
    db.prepare("DELETE FROM akademik_notlar WHERE kaynak_id = ? AND ek_id IS NOT NULL").bind(kid),
    db.prepare("UPDATE akademik_kaynaklar SET aciklama_metni = ?, aciklama_db_otorite = 0, guncelleme_tarihi = ? WHERE id = ?").bind(metin || null, new Date().toISOString(), kid),
  ]);
  return l.length;
}
/** akademik_paylasimi_kutuphaneme_ekle: paylaşılan künye + klasörler kopyalanır (PDF kopyalanmaz). */
export async function kutuphaneyeEkle(db, v, token) {
  yazmaKapisi(v, "akademik_kaynaklar");
  const p = await paylasimGecerli(db, v, token);
  if (!p) throw new Ret("Paylaşım bulunamadı.", "P0001", 404);
  if (p.user_id === v.uid) throw new Ret("Bu zaten senin kütüphanen.", "P0001");
  const simdi = new Date().toISOString();
  const klasor = (ad, ust) => ({ ...TABLOLAR.akademik_koleksiyonlar.varsayilan(simdi), user_id: v.uid, ust_id: ust, ad });
  const kok = klasor([...`${p.baslik} (paylaşılan)`].slice(0, 120).join(""), null);
  const agac = p.kapsam === "klasorsuz" ? [] : await hepsi(db, `WITH RECURSIVE a(id, ust_id, ad, sev) AS (
      SELECT id, ust_id, ad, 1 FROM akademik_koleksiyonlar WHERE user_id = ? AND ${p.kapsam === "klasor" ? "id = ?" : "ust_id IS NULL"}
      UNION SELECT c.id, c.ust_id, c.ad, a.sev + 1 FROM akademik_koleksiyonlar c JOIN a ON c.ust_id = a.id WHERE a.sev < 50) SELECT * FROM a ORDER BY sev`,
    [p.user_id, ...(p.kapsam === "klasor" ? [p.klasor_id] : [])]);
  const klasorler = [kok], harita = new Map();
  for (const r of agac) {
    const y = klasor(r.ad, r.id === p.klasor_id || !r.ust_id ? kok.id : harita.get(r.ust_id) || kok.id);
    harita.set(r.id, y.id); klasorler.push(y);
  }
  const k = paylasimKaynakSql(v, p);
  const kaynaklar = await hepsi(db, `SELECT * FROM akademik_kaynaklar WHERE id IN (${k.sql})`, k.a);
  const eskiOge = await hepsi(db, "SELECT koleksiyon_id AS k, kaynak_id AS s FROM akademik_koleksiyon_ogeleri WHERE kaynak_id IN (SELECT value FROM json_each(?))", [JSON.stringify(kaynaklar.map((s) => s.id))]);
  const doiVar = new Set((await hepsi(db, "SELECT lower(doi) AS d FROM akademik_kaynaklar WHERE user_id = ? AND doi IS NOT NULL", [v.uid])).map((r) => r.d));
  const yeni = [], ogeler = []; let atlanan = 0;
  for (const s of kaynaklar) {
    if (s.doi && doiVar.has(s.doi.toLowerCase())) { atlanan++; continue; }
    if (s.doi) doiVar.add(s.doi.toLowerCase());
    const e = satirCoz("akademik_kaynaklar", s);
    const y = { ...TABLOLAR.akademik_kaynaklar.varsayilan(simdi), user_id: v.uid };
    for (const a of ["baslik", "yazarlar", "yayin_yili", "dergi_veya_yayinevi", "doi", "isbn", "url", "ozet", "etiketler", "ek_alanlar", "tur"]) y[a] = e[a];
    yeni.push(y);
    const hedefler = eskiOge.filter((o) => o.s === s.id && harita.has(o.k)).map((o) => harita.get(o.k));
    for (const h of hedefler.length ? hedefler : [kok.id]) ogeler.push({ koleksiyon_id: h, kaynak_id: y.id, user_id: v.uid });
  }
  await topluCalistir(db, [
    ...topluEkle(db, "akademik_koleksiyonlar", klasorler),
    ...topluEkle(db, "akademik_kaynaklar", yeni),
    ...topluEkle(db, "akademik_koleksiyon_ogeleri", ogeler, "ON CONFLICT (koleksiyon_id, kaynak_id) DO NOTHING"),
  ]);
  return { eklenen: yeni.length, atlanan, klasor: kok.id };
}

/* ------------------------------ Site Sahibi görünümü ------------------------------ */
/** `kisi(uid)` → { full_name, email, role } | null */
export async function sahipUyeleri(db, v, kisi) {
  if (!v.sahip || !v.ikiAdim) return [];
  const g = acik(v, "k.user_id");
  const l = await hepsi(db, `SELECT k.user_id, COUNT(*) AS n, COALESCE(SUM(k.pdf_boyut_bayt), 0) AS b FROM akademik_kaynaklar k WHERE ${g.sql} GROUP BY k.user_id`, g.a);
  const s = await Promise.all(l.map(async (r) => { const p = (await kisi(r.user_id)) || {}; return { id: r.user_id, full_name: p.full_name ?? null, email: p.email ?? null, role: p.role ?? null, kaynak_sayisi: r.n, toplam_boyut: r.b }; }));
  return s.sort((a, b) => String(a.full_name || "￿").localeCompare(String(b.full_name || "￿"), "tr"));
}
export async function sahipKaynaklari(db, v, uye, kisi) {
  if (!v.sahip || !v.ikiAdim) return [];
  const g = acik(v, "k.user_id"), gn = acik(v, "n.user_id");
  const l = await hepsi(db, `SELECT k.*, (SELECT COUNT(*) FROM akademik_notlar n WHERE n.kaynak_id = k.id AND ${gn.sql}) AS not_sayisi FROM akademik_kaynaklar k
    WHERE ${g.sql} AND k.silindi_tarihi IS NULL ${uye ? "AND k.user_id = ?" : ""} ORDER BY k.guncelleme_tarihi DESC LIMIT 1000`, [...gn.a, ...g.a, ...(uye ? [String(uye)] : [])]);
  return Promise.all(l.map(async ({ not_sayisi, ...r }) => { const p = (await kisi(r.user_id)) || {}; return { ...satirCoz("akademik_kaynaklar", r), full_name: p.full_name ?? null, email: p.email ?? null, role: p.role ?? null, not_sayisi }; }));
}

/* ------------------------------ sistem yedeği / geri yükleme / silme kuyruğu ------------------------------ */
const ANAHTAR = { akademik_kaynaklar: "id", akademik_notlar: "id", akademik_koleksiyonlar: "id", akademik_koleksiyon_ogeleri: "koleksiyon_id, kaynak_id", akademik_paylasimlari: "id", akademik_eklenti_ayarlari: "user_id" };
const yedekTablosu = (ad) => { if (!Object.hasOwn(ANAHTAR, ad)) throw new Ret("Bilinmeyen tablo.", "42P01", 404); return ad; };

/** Yedek için sayfalı ham okuma. Kendi satırların herkese; başkalarınınki yalnızca Site Sahibine. `uyeler`: yok = kendisi, "hepsi" ya da kimlik listesi. */
export async function yedekSatirlari(db, v, ad, uyeler, ofset, adet) {
  const tablo = yedekTablosu(ad);
  if (!v.uid || !v.ikiAdim || v.demo) throw yetkisiz();
  const l = uyeler === "hepsi" ? null : Array.isArray(uyeler) ? uyeler.map((x) => String(x).toLowerCase()) : [v.uid];
  if (!v.sahip && (!l || l.some((x) => x !== v.uid))) throw new Ret("Başkasının kayıtlarını yalnızca Site Sahibi okuyabilir.", "42501", 403);
  const n = Math.min(Math.max(Number.parseInt(adet, 10) || 100, 1), 500), o = Math.max(Number.parseInt(ofset, 10) || 0, 0);
  const s = await hepsi(db, `SELECT * FROM ${tablo} ${l ? "WHERE user_id IN (SELECT value FROM json_each(?))" : ""} ORDER BY ${ANAHTAR[tablo]} LIMIT ${n} OFFSET ${o}`, l ? [JSON.stringify(l)] : []);
  return s.map((r) => satirCoz(tablo, r));
}

/**
 * mod "eksikleri": var olana dokunulmaz; "uzerine": aynı kimlikli satır güncellenir (başka üyenin satırı ASLA devralınmaz).
 * Site Sahibi olmayanın satırları kendi hesabına bağlanır. Bağlı kaydı henüz gelmemiş satır "hatalı" sayılır (istemci sonraki turda yeniden dener).
 */
export async function yedekGeriYukle(db, v, ad, satirlar, mod) {
  const tablo = yedekTablosu(ad), t = TABLOLAR[tablo];
  if (!v.uid || !v.ikiAdim || v.demo) throw yetkisiz();
  if (!v.sahip) yazmaKapisi(v, tablo);
  if (!Array.isArray(satirlar) || satirlar.length > 500) throw new Ret("En fazla 500 satır.", "54000");
  const simdi = new Date().toISOString(), hatalar = [];
  let hatali = 0;
  const hata = (m) => { hatali++; if (hatalar.length < 5 && !hatalar.includes(m)) hatalar.push(m); };
  const aday = [];
  for (const ham of satirlar) {
    try {
      const temiz = Object.fromEntries(Object.entries(ham || {}).filter(([a]) => Object.hasOwn(t.sutun, a)));   // bilinmeyen sütun atlanır
      const uid = v.sahip && UUID.test(String(temiz.user_id)) ? String(temiz.user_id).toLowerCase() : v.uid;
      delete temiz.user_id;
      if (temiz.pdf_r2_yolu) {
        const y = String(temiz.pdf_r2_yolu).replace(/^akademik-kutuphane\/users\/[0-9a-f-]{36}\//i, `akademik-kutuphane/users/${uid}/`);
        temiz.pdf_r2_yolu = y.startsWith(`akademik-kutuphane/users/${uid}/`) && !y.includes("..") && y.endsWith(".pdf") ? y : null;
      }
      const s = { ...t.varsayilan(simdi), ...denetle(tablo, temiz), user_id: uid };
      for (const a of Object.keys(t.sutun)) if (BOS_OLAMAZ.has(a) && (s[a] === undefined || s[a] === null)) throw new Ret(`${a} boş olamaz.`);
      aday.push(s);
    } catch (e) { if (!(e instanceof Ret)) throw e; hata(e.message); }
  }
  // Bağlı kayıtlar aynı üyenin olmalı (veritabanında ya da aynı pakette).
  const sahipHaritasi = async (tbl, idler) => new Map(idler.length ? (await hepsi(db, `SELECT id, user_id FROM ${tbl} WHERE id IN (SELECT value FROM json_each(?))`, [JSON.stringify(idler)])).map((r) => [r.id, r.user_id]) : []);
  const klasorler = await sahipHaritasi("akademik_koleksiyonlar", aday.flatMap((s) => [s.ust_id, s.klasor_id, s.koleksiyon_id]).filter(Boolean));
  if (tablo === "akademik_koleksiyonlar") for (const s of aday) if (!klasorler.has(s.id)) klasorler.set(s.id, s.user_id);
  const kaynaklar = await sahipHaritasi("akademik_kaynaklar", aday.map((s) => s.kaynak_id).filter(Boolean));
  const gecerli = aday.filter((s) => {
    const tamam = (!s.ust_id || (klasorler.get(s.ust_id) === s.user_id && s.ust_id !== s.id)) && (!s.klasor_id || klasorler.get(s.klasor_id) === s.user_id) &&
      (!s.koleksiyon_id || klasorler.get(s.koleksiyon_id) === s.user_id) && (!s.kaynak_id || kaynaklar.get(s.kaynak_id) === s.user_id) &&
      (tablo !== "akademik_paylasimlari" || (s.kapsam === "klasor") === !!s.klasor_id);
    if (!tamam) hata("Bağlı kayıt bulunamadı.");
    return tamam;
  });
  const say = async () => (await bir(db, `SELECT COUNT(*) AS n FROM ${tablo}`)).n;
  const once = await say();
  const anahtar = ANAHTAR[tablo];
  let var_ = 0;
  if (mod === "uzerine" && t.kimlik && gecerli.length) var_ = (await bir(db, `SELECT COUNT(*) AS n FROM ${tablo} WHERE ${t.kimlik} IN (SELECT value FROM json_each(?))`, [JSON.stringify(gecerli.map((s) => s[t.kimlik]))])).n;
  const guncelle = Object.keys(t.sutun).filter((a) => !anahtar.split(", ").includes(a) && a !== "user_id").map((a) => `${a} = excluded.${a}`).join(", ");
  const son = mod === "uzerine" && t.kimlik ? `ON CONFLICT (${anahtar}) DO UPDATE SET ${guncelle} WHERE ${tablo}.user_id = excluded.user_id ON CONFLICT DO NOTHING` : "ON CONFLICT DO NOTHING";
  await topluCalistir(db, topluEkle(db, tablo, gecerli, son));
  const eklenen = (await say()) - once;
  const guncellenen = Math.min(var_, gecerli.length - eklenen);
  return { eklenen, guncellenen, atlanan: satirlar.length - hatali - eklenen - guncellenen, hatali, hatalar };
}

/** Yedekteki tekil PDF'leri ad + boyutla kayda eşler (sistem_r2_dosya_esle'nin akademik kısmı). */
export async function dosyaEsle(db, v, dosyalar, tumu) {
  if (!v.uid || !v.ikiAdim || v.demo || (tumu && !v.sahip)) throw yetkisiz();
  if (!Array.isArray(dosyalar) || dosyalar.length > 200) throw new Ret("En çok 200 dosya.", "54000");
  const l = await hepsi(db, `SELECT pdf_r2_yolu AS anahtar, user_id AS sahip, baslik AS etiket, pdf_dosya_adi AS ad, pdf_boyut_bayt AS boyut FROM akademik_kaynaklar
    WHERE pdf_r2_yolu IS NOT NULL AND pdf_dosya_adi IN (SELECT value FROM json_each(?)) ${tumu ? "" : "AND user_id = ?"}`,
    [JSON.stringify(dosyalar.map((d) => String(d?.ad))), ...(tumu ? [] : [v.uid])]);
  return dosyalar.map((d) => ({ ad: d?.ad, adaylar: l.filter((x) => x.ad === d?.ad && x.boyut === Number(d?.boyut)).map((x) => ({ kaynak: "akademik", anahtar: x.anahtar, sahip: x.sahip, etiket: x.etiket })) }));
}
