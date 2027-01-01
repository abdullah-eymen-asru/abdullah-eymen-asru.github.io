/**
 * D1 okuma/paylaşım kuralları, Supabase'teki GERÇEK RLS ve işlevlerle aynı sonucu veriyor mu?
 * Gerekli: tüm migration'ları uygulanmış yerel bir Postgres (PGURL) ve Node ≥ 22 (node:sqlite).
 * Rastgele veri Postgres'e yazılır, aynısı SQLite'a kopyalanır, her izleyici için sonuçlar karşılaştırılır.
 */
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const A = await import("../../cloudflare%20worker/akademik-kutuphane-worker/d1.js");
const PG = process.env.PGARGS.split(" ");
const pg = (sql) => execFileSync("psql", [...PG, "-XqAt", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", maxBuffer: 1 << 26 }).trim();
const pgJson = (sql) => JSON.parse(pg(sql) || "null");

let tohum = Number(process.env.TOHUM || 1);
const rast = () => ((tohum = (tohum * 48271) % 2147483647) / 2147483647);
const sec = (l) => l[Math.floor(rast() * l.length)];
const kimlik = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const UYELER = [["owner", "a1"], ["admin", "a2"], ["editor", "a3"], ["user", "a4"], ["user", "a5"], ["user", "a6"]].map(([rol, s]) => ({ rol, id: kimlik(parseInt(s, 16)) }));
const [SAHIP, , , , ASKIDA, GIZLI] = UYELER;
const q = (x) => (x === null ? "null" : `'${String(x).replace(/'/g, "''")}'`);

pg(`set client_min_messages = warning;
  delete from akademik_paylasimlari; delete from akademik_koleksiyon_ogeleri; delete from akademik_koleksiyonlar; delete from akademik_notlar; delete from akademik_kaynaklar; delete from gizli_uyeler;
  ${UYELER.map((u) => `insert into auth.users(id,email) values (${q(u.id)}, ${q(u.id.slice(-4) + "@ak.tr")}) on conflict do nothing;`).join("")}
  ${UYELER.map((u, i) => `update profiles set role=${q(u.rol)}, is_suspended=${u === ASKIDA} where id=${q(u.id)};`).join("")}
  insert into gizli_uyeler(user_id) values (${q(GIZLI.id)});`);

const kaynaklar = [], klasorler = [], ogeler = [], paylasimlar = [], notlar = [];
let n = 1000;
for (const u of UYELER) {
  const kl = [];
  for (let i = 0; i < 4; i++) { const k = { id: kimlik(n++), user_id: u.id, ust_id: kl.length && rast() < 0.6 ? sec(kl).id : null, ad: `K${n}` }; kl.push(k); klasorler.push(k); }
  for (let i = 0; i < 6; i++) {
    const k = { id: kimlik(n++), user_id: u.id, baslik: `B${n}`, gorunurluk: sec(["ozel", "ozel", "ekip", "herkese_acik"]), pdf_r2_yolu: rast() < 0.5 ? `akademik-kutuphane/users/${u.id}/d${n}.pdf` : null };
    kaynaklar.push(k);
    if (rast() < 0.6) ogeler.push({ koleksiyon_id: sec(kl).id, kaynak_id: k.id, user_id: u.id });
    if (rast() < 0.5) notlar.push({ id: kimlik(n++), kaynak_id: k.id, user_id: u.id, metin: "m" });
  }
  for (let i = 0; i < 7; i++) {
    const kapsam = sec(["kutuphane", "klasor", "klasorsuz"]);
    paylasimlar.push({ id: kimlik(n++), user_id: u.id, kapsam, klasor_id: kapsam === "klasor" ? sec(kl).id : null, erisim: sec(["uyeler", "link", "herkes"]), token: `tok${n}${"x".repeat(20)}`, baslik: `P${n}`,
      pdf_okuma: rast() < 0.7, aktif: rast() < 0.85, bitis: rast() < 0.15 ? "2020-01-01T00:00:00Z" : null, ozel_dahil: rast() < 0.5 });
  }
}
const ekle = (tablo, liste) => liste.map((s) => `insert into ${tablo} (${Object.keys(s).join(",")}) values (${Object.values(s).map((v) => (typeof v === "boolean" ? v : q(v))).join(",")});`).join("\n");
pg([ekle("akademik_kaynaklar", kaynaklar), ekle("akademik_koleksiyonlar", klasorler), ekle("akademik_koleksiyon_ogeleri", ogeler), ekle("akademik_notlar", notlar), ekle("akademik_paylasimlari", paylasimlar)].join("\n"));

const ham = new DatabaseSync(":memory:");
for (const s of A.SEMA_AKADEMIK) ham.exec(s);
const zorunlu = { olusturma_tarihi: "2026-01-01", guncelleme_tarihi: "2026-01-01", created_at: "2026-01-01", updated_at: "2026-01-01" };
const lite = (tablo, liste) => { const sutun = ham.prepare(`select name from pragma_table_info('${tablo}')`).all().map((x) => x.name);
  for (const s of liste) { const d = { ...s }; for (const [k, v] of Object.entries(zorunlu)) if (sutun.includes(k)) d[k] = v; const a = Object.keys(d);
    ham.prepare(`insert into ${tablo} (${a}) values (${a.map(() => "?")})`).run(...a.map((k) => (typeof d[k] === "boolean" ? +d[k] : d[k]))); } };
lite("akademik_kaynaklar", kaynaklar); lite("akademik_koleksiyonlar", klasorler); lite("akademik_koleksiyon_ogeleri", ogeler); lite("akademik_notlar", notlar); lite("akademik_paylasimlari", paylasimlar);
const db = {
  prepare: (sql) => { const h = (a) => ({ bind: (...x) => h(x), all: async () => ({ results: ham.prepare(sql).all(...a) }), first: async () => ham.prepare(sql).get(...a), run: async () => ham.prepare(sql).run(...a), calistir: () => ham.prepare(sql).run(...a) }); return h([]); },
  batch: async (l) => { ham.exec("begin"); try { for (const i of l) i.calistir(); ham.exec("commit"); } catch (e) { ham.exec("rollback"); throw e; } },
};

const adlarSozluk = pgJson("select json_object_agg(id, full_name) from profiles");
const adlar = async (id) => adlarSozluk[id];
const olarak = (uid, sql) => `set test.uid = ${q(uid || "")};\nset role ${uid ? "authenticated" : "anon"};\n${sql}`;
let karsilastirma = 0, dolu = 0;
const esit = (a, b, ne) => { karsilastirma++; if (Array.isArray(a) ? a.length : a) dolu++; assert.deepEqual(a, b, ne); };
const sirala = (l, f = (x) => x) => (l || []).map(f).sort();

for (const u of [...UYELER, { id: null, rol: "anonim" }]) {
  const b = u.id ? pgJson(olarak(u.id, "select json_build_object('sahip', coalesce(is_owner(),false), 'yetkili', akademik_kutuphane_yetkili(), 'ekip', akademik_ekip_uyesi_mi(), 'eklenti', akademik_eklenti_yetkili(), 'gor', gizli_goruntulenebilir_mi())"))
    : { sahip: false, yetkili: false, ekip: false, eklenti: false, gor: false };
  const v = { uid: u.id, sahip: b.sahip, yetkili: b.yetkili, ekip: b.ekip, eklenti: b.eklenti, gizli: new Set(!b.gor && u.id !== GIZLI.id ? [GIZLI.id] : []) };
  const kim = `${u.rol} ${u.id?.slice(-2) || ""}`;
  if (u.id) {
    for (const [tablo, anahtar] of [["akademik_kaynaklar", "id"], ["akademik_notlar", "id"], ["akademik_koleksiyonlar", "id"], ["akademik_koleksiyon_ogeleri", "koleksiyon_id||kaynak_id"], ["akademik_paylasimlari", "id"]]) {
      const pgl = pgJson(olarak(u.id, `select coalesce(json_agg(${anahtar}::text${anahtar.includes("|") ? "" : ""}), '[]') from ${tablo}`.replace("koleksiyon_id||kaynak_id::text", "koleksiyon_id::text||kaynak_id::text")));
      const k = A.okumaKosulu(v, tablo);
      const d1l = ham.prepare(`select ${anahtar} as a from ${tablo} x where ${k.sql}`).all(...k.a);
      esit(sirala(d1l, (x) => x.a), sirala(pgl), `${kim}: ${tablo}`);
    }
    esit(sirala(await A.acikKutuphaneler(db, v, adlar), (x) => `${x.token}|${x.kaynak_sayisi}|${x.sahip}`), sirala(pgJson(olarak(u.id, "select coalesce(json_agg(t), '[]') from akademik_acik_kutuphaneler() t")), (x) => `${x.token}|${x.kaynak_sayisi}|${x.sahip}`), `${kim}: açık kütüphaneler`);
    esit(sirala(await A.paylasilanUyeler(db, v, adlar), (x) => `${x.user_id}|${x.kaynak_sayisi}|${x.paylasim_sayisi}`), sirala(pgJson(olarak(u.id, "select coalesce(json_agg(t), '[]') from akademik_paylasilan_uyeler() t")), (x) => `${x.user_id}|${x.kaynak_sayisi}|${x.paylasim_sayisi}`), `${kim}: paylaşılan üyeler`);
    for (const s of UYELER) esit(sirala(await A.uyePaylasimlari(db, v, s.id), (x) => `${x.token}|${x.kaynak_sayisi}`), sirala(pgJson(olarak(u.id, `select coalesce(json_agg(t), '[]') from akademik_uye_paylasimlari(${q(s.id)}) t`)), (x) => `${x.token}|${x.kaynak_sayisi}`), `${kim}: üye paylaşımları`);
  }
  for (const p of paylasimlar) {
    const g = pgJson(olarak(u.id, `select coalesce(akademik_paylasim_getir(${q(p.token)}), 'null')`));
    const d = await A.paylasimGetir(db, v, p.token, adlar);
    const oz = (x) => x && ({ b: x.baslik, s: x.sahip ?? null, k: sirala(x.kaynaklar, (y) => `${y.id}|${y.pdf_var}`), f: sirala(x.klasorler, (y) => `${y.id}|${y.ust_id}`), o: sirala(x.ogeler, (y) => `${y.k}|${y.s}`) });
    esit(oz(d), oz(g), `${kim}: paylaşım ${p.kapsam}/${p.erisim}/${p.user_id.slice(-2)}`);
    for (const k of kaynaklar.filter((k) => k.user_id === p.user_id)) {
      const g2 = pgJson(olarak(u.id, `select coalesce((select json_agg(t) from akademik_paylasim_pdf_yolu(${q(p.token)}, ${q(k.id)}) t), '[]')`));
      const d2 = await A.paylasimPdfYolu(db, v, p.token, k.id);
      esit(d2?.pdf_r2_yolu ?? null, g2[0]?.pdf_r2_yolu ?? null, `${kim}: pdf ${p.kapsam}/${p.erisim}`);
    }
  }
}
console.log(`✓ ${karsilastirma} karşılaştırma aynı (${dolu} tanesi boş olmayan sonuç)`);

/* ============================== yazma kuralları ============================== */
const bayrak = {};
for (const u of UYELER) {
  const b = pgJson(olarak(u.id, "select json_build_object('sahip', coalesce(is_owner(),false), 'yetkili', akademik_kutuphane_yetkili(), 'ekip', akademik_ekip_uyesi_mi(), 'eklenti', akademik_eklenti_yetkili(), 'gor', gizli_goruntulenebilir_mi())"));
  bayrak[u.id] = { uid: u.id, ...b, demo: false, ikiAdim: true, kilit: false, gizli: new Set(!b.gor && u !== GIZLI ? [GIZLI.id] : []) };
}
const pgDene = (uid, sql) => { try { return { ok: true, v: pg(olarak(uid, sql)) }; } catch (e) { return { ok: false, neden: String(e.stderr || e.message).split("\n")[0] }; } };
const d1Dene = async (f) => { try { return { ok: true, v: await f() }; } catch (e) { if (!(e instanceof A.Ret)) throw e; return { ok: false, neden: e.message }; } };
const durum = () => ({
  k: "select id,user_id,baslik,doi,gorunurluk,pdf_r2_yolu,silindi_tarihi is not null as cop,aciklama_db_otorite as oto,coalesce(aciklama_metni,'') as metin,tur,yayin_yili from akademik_kaynaklar",
  n: "select kaynak_id,user_id,coalesce(ek_id,id::text) as ek,coalesce(metin,'') as metin,tur from akademik_notlar",
  f: "select id,user_id,ust_id,ad,silindi_tarihi is not null as cop from akademik_koleksiyonlar",
  o: "select koleksiyon_id,kaynak_id,user_id from akademik_koleksiyon_ogeleri",
  p: "select id,user_id,kapsam,klasor_id,erisim,token,aktif from akademik_paylasimlari",
});
const norm = (l) => l.map((r) => JSON.stringify(Object.keys(r).sort().map((k) => (typeof r[k] === "boolean" ? +r[k] : r[k])))).sort();
function durumEsit(ne) {
  for (const [ad, sql] of Object.entries(durum())) {
    let l = ham.prepare(sql.replace("id::text", "id").replace(/uuid/g, "text")).all();
    const g = pgJson(`select coalesce(json_agg(t), '[]') from (${sql}) t`);
    // ek_id'siz notların kimliği iki tarafta da aynıdır (sınama kimliği kendisi verir)
    assert.deepEqual(norm(l), norm(g), `${ne}: ${ad} tablosu farklı`);
  }
}
ham.exec("update akademik_kaynaklar set yazarlar='[]'");
durumEsit("başlangıç");

let yeniNo = 500000;
const yeni = () => kimlik(yeniNo++);
const liste = (tablo) => ham.prepare(`select * from ${tablo}`).all().filter((x) => !x.id || x.id.startsWith("00000000"));   // eşitlemenin ürettiği kimlikler iki tarafta farklıdır
const birini = (tablo, uid) => { const l = liste(tablo); if (!l.length) return null; const benim = l.filter((x) => x.user_id === uid); return rast() < 0.75 && benim.length ? sec(benim) : sec(l); };
const sqlD = (d) => (d === null ? "null" : typeof d === "boolean" ? String(d) : typeof d === "number" ? String(d) : q(d));
const insSql = (t, s) => `insert into ${t} (${Object.keys(s).join(",")}) values (${Object.values(s).map(sqlD).join(",")})`;
const sayan = (s) => `with t as (${s} returning 1) select count(*) from t`;
const yap = (t, islem, ek) => () => A.sorgu(db, v_, { tablo: t, islem, don: true, ...ek });
let v_, yazma = 0, basarili = 0, reddedilen = 0;
const DOI = ["10.1234/a", "10.1234/B", "10.1234/b", "bozuk", null, null, null];
const TOHUM_ADIM = Number(process.env.ADIM || 250);

for (let adim = 0; adim < TOHUM_ADIM; adim++) {
  const u = sec(rast() < 0.8 ? UYELER.filter((x) => x !== ASKIDA) : UYELER);
  v_ = bayrak[u.id];
  const baskasi = sec(UYELER).id;
  const uid = rast() < 0.9 ? u.id : baskasi;
  const tur = sec(["kEkle", "kEkle", "kGuncelle", "kGuncelle", "kSil", "nEkle", "nGuncelle", "nSil", "fEkle", "fTasi", "fSil", "oEkle", "oSil", "pEkle", "pGuncelle", "pSil", "esitle", "islendi"]);
  const kay = birini("akademik_kaynaklar", u.id), kol = birini("akademik_koleksiyonlar", u.id), pay = birini("akademik_paylasimlari", u.id), not = birini("akademik_notlar", u.id), oge = birini("akademik_koleksiyon_ogeleri", u.id);
  let pgS, d1F, pgSayi = true;
  if (tur === "kEkle") {
    const s = { id: yeni(), user_id: uid, baslik: sec(["Yeni", "Y2", "  "]), doi: sec(DOI), gorunurluk: sec(["ozel", "ekip", "herkese_acik", "gizli"]), yayin_yili: sec([2020, 5000, null]),
      pdf_r2_yolu: sec([null, `akademik-kutuphane/users/${u.id}/x.pdf`, `akademik-kutuphane/users/${baskasi}/y.pdf`]) };
    pgS = sayan(insSql("akademik_kaynaklar", s)); d1F = yap("akademik_kaynaklar", "insert", { veri: s });
  } else if (tur === "kGuncelle" && kay) {
    const y = sec([{ baslik: `G${adim}` }, { doi: sec(DOI) }, { gorunurluk: "herkese_acik" }, { silindi_tarihi: "2026-05-05T00:00:00Z" }, { silindi_tarihi: null }, { user_id: baskasi }, { tur: "kitap" }, { baslik: "" }]);
    pgS = sayan(`update akademik_kaynaklar set ${Object.entries(y).map(([k, d]) => `${k}=${sqlD(d)}`)} where id=${q(kay.id)}`);
    d1F = yap("akademik_kaynaklar", "update", { veri: y, filtreler: [["eq", "id", kay.id]] });
  } else if (tur === "kSil" && kay) {
    pgS = sayan(`delete from akademik_kaynaklar where id=${q(kay.id)}`); d1F = yap("akademik_kaynaklar", "delete", { filtreler: [["eq", "id", kay.id]] });
  } else if (tur === "nEkle" && kay) {
    const s = { id: yeni(), kaynak_id: kay.id, user_id: uid, metin: `n${adim}`, tur: sec(["not", "alinti", "yanlis"]) };
    pgS = sayan(insSql("akademik_notlar", s)); d1F = yap("akademik_notlar", "insert", { veri: s });
  } else if (tur === "nGuncelle" && not) {
    const y = rast() < 0.6 || !kay ? { metin: `g${adim}` } : { kaynak_id: kay.id };
    pgS = sayan(`update akademik_notlar set ${Object.entries(y).map(([k, d]) => `${k}=${sqlD(d)}`)} where id=${q(not.id)}`);
    d1F = yap("akademik_notlar", "update", { veri: y, filtreler: [["eq", "id", not.id]] });
  } else if (tur === "nSil" && not) {
    pgS = sayan(`delete from akademik_notlar where id=${q(not.id)}`); d1F = yap("akademik_notlar", "delete", { filtreler: [["eq", "id", not.id]] });
  } else if (tur === "fEkle") {
    const s = { id: yeni(), user_id: uid, ust_id: kol && rast() < 0.6 ? kol.id : null, ad: sec(["Klasör", " ", "X"]) };
    pgS = sayan(insSql("akademik_koleksiyonlar", s)); d1F = yap("akademik_koleksiyonlar", "insert", { veri: s });
  } else if (tur === "fTasi" && kol) {
    const h = birini("akademik_koleksiyonlar", u.id);
    const y = sec([{ ust_id: h.id }, { ust_id: h.id }, { ust_id: null }, { ad: `A${adim}` }, { silindi_tarihi: "2026-05-05T00:00:00Z" }]);
    pgS = sayan(`update akademik_koleksiyonlar set ${Object.entries(y).map(([k, d]) => `${k}=${sqlD(d)}`)} where id=${q(kol.id)}`);
    d1F = yap("akademik_koleksiyonlar", "update", { veri: y, filtreler: [["eq", "id", kol.id]] });
  } else if (tur === "fSil" && kol && rast() < 0.5) {
    // Zincirleme silinen alt klasörler RETURNING'e girmez: yalnız durum karşılaştırılır.
    pgSayi = false; pgS = `delete from akademik_koleksiyonlar where id=${q(kol.id)}`; d1F = yap("akademik_koleksiyonlar", "delete", { filtreler: [["eq", "id", kol.id]] });
  } else if (tur === "oEkle" && kay && kol) {
    const s = { koleksiyon_id: kol.id, kaynak_id: kay.id, user_id: uid };
    pgS = sayan(insSql("akademik_koleksiyon_ogeleri", s) + " on conflict (koleksiyon_id,kaynak_id) do nothing");
    d1F = yap("akademik_koleksiyon_ogeleri", "upsert", { veri: s, yoksay: true }); pgSayi = false;
  } else if (tur === "oSil" && oge) {
    const f = [["eq", "koleksiyon_id", oge.koleksiyon_id], ["eq", "kaynak_id", oge.kaynak_id]];
    pgSayi = false; pgS = `delete from akademik_koleksiyon_ogeleri where koleksiyon_id=${q(oge.koleksiyon_id)} and kaynak_id=${q(oge.kaynak_id)}`; d1F = yap("akademik_koleksiyon_ogeleri", "delete", { filtreler: f });
  } else if (tur === "pEkle") {
    const kapsam = sec(["kutuphane", "klasor", "klasorsuz"]);
    const s = { id: yeni(), user_id: uid, kapsam, klasor_id: (kapsam === "klasor") === rast() < 0.85 && kol ? kol.id : null, erisim: sec(["link", "herkes", "xx"]), token: (yeniNo++).toString().padStart(40, "0"), baslik: "P" };
    pgS = sayan(insSql("akademik_paylasimlari", s)); d1F = yap("akademik_paylasimlari", "insert", { veri: s });
  } else if (tur === "pGuncelle" && pay) {
    const y = sec([{ aktif: false }, { erisim: "herkes" }, { klasor_id: kol?.id ?? null }, { token: (yeniNo++).toString().padStart(40, "1") }]);
    pgS = sayan(`update akademik_paylasimlari set ${Object.entries(y).map(([k, d]) => `${k}=${sqlD(d)}`)} where id=${q(pay.id)}`);
    d1F = yap("akademik_paylasimlari", "update", { veri: y, filtreler: [["eq", "id", pay.id]] });
  } else if (tur === "pSil" && pay && rast() < 0.4) {
    pgS = sayan(`delete from akademik_paylasimlari where id=${q(pay.id)}`); d1F = yap("akademik_paylasimlari", "delete", { filtreler: [["eq", "id", pay.id]] });
  } else if (tur === "esitle" && kay) {
    const l = Array.from({ length: Math.floor(rast() * 4) }, () => ({ ek_id: `ek${Math.floor(rast() * 6)}`, tur: "vurgu", sayfa: 2, metin: `e${adim}` })).filter((x, i, a) => a.findIndex((y) => y.ek_id === x.ek_id) === i);
    pgS = `select akademik_aciklamalari_esitle(${q(kay.id)}, ${q(JSON.stringify(l))}::jsonb)`; pgSayi = false;
    d1F = () => A.aciklamalariEsitle(db, v_, kay.id, l);
    // Başkasının kaynağına boş liste: Supabase sessizce hiçbir şey yapmaz, D1 reddeder (ikisinde de durum değişmez).
    if (kay.user_id !== u.id && !l.length) continue;
  } else if (tur === "islendi" && kay) {
    const adet = ham.prepare("select count(*) as n from akademik_notlar where kaynak_id=? and ek_id is not null").get(kay.id).n + (rast() < 0.2 ? 1 : 0);
    pgS = `select akademik_aciklamalari_r2ye_islendi(${q(kay.id)}, ${adet})`; pgSayi = false;
    d1F = () => A.aciklamalarIslendi(db, v_, kay.id, adet);
  } else continue;

  const g = pgDene(u.id, pgS), d = await d1Dene(d1F);
  const ne = `adım ${adim} (${tur}, ${u.rol} ${u.id.slice(-2)})`;
  yazma++;
  const gSayi = g.ok && pgSayi ? Number(g.v.split("\n").pop()) : null;
  // Reddetme biçimi farklı olabilir (RLS: hata ya da 0 satır); önemli olan verinin aynı kalması.
  if (g.ok && d.ok && pgSayi) assert.equal(Array.isArray(d.v) ? d.v.length : 0, gSayi, `${ne}: etkilenen satır S=${gSayi} D=${d.v?.length} ${pgS}`);
  if (g.ok !== d.ok) assert.ok((g.ok && (gSayi === 0 || !pgSayi)) || (d.ok && Array.isArray(d.v) && !d.v.length), `${ne}: Supabase ${g.ok ? "kabul" : "ret: " + g.neden} / D1 ${d.ok ? "kabul" : "ret: " + d.neden}`);
  g.ok && d.ok ? basarili++ : reddedilen++;
  durumEsit(ne);
}
console.log(`✓ ${yazma} yazma denemesi: ${basarili} kabul, ${reddedilen} ret; her adımda tablolar aynı`);

/* paylaşımı kütüphaneme ekle: kimlikler farklı üretildiği için adlar üzerinden karşılaştırılır */
const ozet = (uid) => ({ k: "select baslik, coalesce(doi,'') as doi, gorunurluk from akademik_kaynaklar where user_id=", f: "select f.ad, coalesce(u.ad,'') as ust from akademik_koleksiyonlar f left join akademik_koleksiyonlar u on u.id=f.ust_id where f.user_id=", o: "select f.ad, k.baslik from akademik_koleksiyon_ogeleri o join akademik_koleksiyonlar f on f.id=o.koleksiyon_id join akademik_kaynaklar k on k.id=o.kaynak_id where o.user_id=" });
let kopya = 0;
for (const p of liste("akademik_paylasimlari")) {
  const u = sec(UYELER); v_ = bayrak[u.id];
  const g = pgDene(u.id, `select akademik_paylasimi_kutuphaneme_ekle(${q(p.token)})`), d = await d1Dene(() => A.kutuphaneyeEkle(db, v_, p.token));
  assert.equal(d.ok, g.ok, `kopyalama ${p.kapsam}: Supabase ${g.ok || g.neden} / D1 ${d.ok || d.neden}`);
  if (g.ok) { const j = JSON.parse(g.v.split("\n").pop()); assert.deepEqual([d.v.eklenen, d.v.atlanan], [j.eklenen, j.atlanan], `kopyalama sayıları ${p.kapsam}`); kopya++; }
  for (const [ad, sql] of Object.entries(ozet())) assert.deepEqual(norm(ham.prepare(sql + q(u.id)).all()), norm(pgJson(`select coalesce(json_agg(t), '[]') from (${sql}${q(u.id)}) t`)), `kopyalama ${p.kapsam}: ${ad}`);
  if (kopya >= 12) break;
}
console.log(`✓ ${kopya} paylaşım kopyalaması aynı`);
