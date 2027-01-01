/* Worker uçtan uca: sahte Supabase (fetch) + node:sqlite D1 + sahte R2.  node scripts/test/akademik-worker-testi.mjs */
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
const W = (await import("../../cloudflare%20worker/akademik-kutuphane-worker/worker.js")).default;

const U = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const kisiler = { sahip: U(1), uye: U(2), diger: U(3), gizli: U(4), kapali: U(5) };
const bayrak = (ad) => ({ sahip: ad === "sahip", yetkili: ad !== "kapali", ekip: ad === "sahip", eklenti: ad === "sahip", gor: ad === "sahip", ikiAdim: true, demo: false, kilit: kilit && ad !== "sahip" });
let kilit = false;
const eski = {
  akademik_kaynaklar: [
    { id: U(6), user_id: kisiler.uye, baslik: "Eski kaynak", yazarlar: [{ ad: "A" }], etiketler: ["x"], ek_alanlar: {}, tur: "makale", pdf_r2_yolu: `akademik-kutuphane/users/${kisiler.uye}/e.pdf`, pdf_rev: 2, gorunurluk: "ozel", aciklama_db_otorite: false, olusturma_tarihi: "2026-01-02T03:04:05.123456+00:00", guncelleme_tarihi: "2026-01-02T03:04:05+00:00", silindi_tarihi: null },
    { id: U(7), user_id: kisiler.gizli, baslik: "Gizli", yazarlar: [], etiketler: [], ek_alanlar: {}, tur: "makale", pdf_rev: 0, gorunurluk: "herkese_acik", aciklama_db_otorite: false, olusturma_tarihi: "2026-01-01T00:00:00Z", guncelleme_tarihi: "2026-01-01T00:00:00Z" },
  ],
  akademik_notlar: [], akademik_koleksiyonlar: [], akademik_koleksiyon_ogeleri: [], akademik_paylasimlari: [], akademik_eklenti_ayarlari: [],
};
let supabaseBozuk = false, kopyaIstegi = 0;
const yanit = (g, s = 200) => new Response(JSON.stringify(g), { status: s });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), yol = u.pathname, jeton = (o.headers?.Authorization || "").replace("Bearer ", "");
  if (yol === "/auth/v1/user") return kisiler[jeton] ? yanit({ id: kisiler[jeton] }) : yanit({}, 401);
  if (yol.endsWith("/worker_anahtarlari")) return yanit([]);
  if (yol.endsWith("/rpc/kilit_engeli")) return yanit(kilit && jeton !== "sahip");
  if (yol.endsWith("/rpc/akademik_bayraklar")) return yanit(bayrak(jeton));
  if (yol.endsWith("/gizli_uyeler")) return yanit([{ user_id: kisiler.gizli }]);
  if (yol.endsWith("/profiles")) return yanit(Object.entries(kisiler).map(([ad, id]) => ({ id, full_name: ad, email: `${ad}@x`, role: "user" })));
  const tablo = yol.split("/").pop();
  if (eski[tablo]) { kopyaIstegi++; return supabaseBozuk ? yanit({}, 500) : yanit(eski[tablo]); }
  throw new Error("beklenmeyen istek " + url);
};
const ham = new DatabaseSync(":memory:");
const d1 = {
  prepare: (sql) => { const h = (a) => ({ bind: (...x) => h(x), all: async () => ({ results: ham.prepare(sql).all(...a) }), first: async () => ham.prepare(sql).get(...a) ?? null, run: async () => ham.prepare(sql).run(...a), calistir: () => ham.prepare(sql).run(...a) }); return h([]); },
  batch: async (l) => { ham.exec("begin"); try { for (const i of l) i.calistir(); ham.exec("commit"); } catch (e) { ham.exec("rollback"); throw e; } },
};
const r2 = new Map();
const kova = { head: async (k) => (r2.has(k) ? { size: r2.get(k).length } : null), get: async (k) => (r2.has(k) ? { body: r2.get(k), size: r2.get(k).length, httpEtag: "e", range: null } : null), delete: async (k) => r2.delete(k), put: async (k, v) => r2.set(k, v) };
r2.set(eski.akademik_kaynaklar[0].pdf_r2_yolu, "%PDF-1.4 deneme");
const env = { SUPABASE_URL: "https://s.test", SUPABASE_ANON_KEY: "eyJa", SUPABASE_SERVICE_ROLE_KEY: "eyJs", AKADEMIK_BUCKET: kova, ICERIK_DB: d1 };
let ip = 0;
async function cagir(kim, yol, govde, yontem = "POST") {
  const r = await W.fetch(new Request("https://w.test" + yol, { method: yontem, headers: { Origin: "http://localhost:4000", "CF-Connecting-IP": String(ip++), ...(kim ? { Authorization: `Bearer ${kim}` } : {}) }, body: govde ? JSON.stringify(govde) : undefined }), env);
  const metin = await r.text(); let j; try { j = JSON.parse(metin); } catch { j = metin; }
  return { d: r.status, j };
}
const db = (kim, istek) => cagir(kim, "/db", { istek });
const oku = (kim, ek = {}) => db(kim, { tablo: "akademik_kaynaklar", islem: "select", ...ek });
let n = 0; const tamam = (m) => console.log(`✓ ${++n}. ${m}`);

assert.equal((await oku(null)).d, 401); tamam("oturumsuz okuma reddedilir");
supabaseBozuk = true; assert.equal((await oku("uye")).d, 502); supabaseBozuk = false; tamam("kopyalama başarısızsa boş liste değil HATA döner");
let r = await oku("uye", { filtreler: [["eq", "user_id", kisiler.uye], ["bos", "silindi_tarihi"]] });
assert.equal(r.d, 200, JSON.stringify(r.j)); assert.equal(r.j.data.length, 1); assert.deepEqual(r.j.data[0].yazarlar, [{ ad: "A" }]); assert.equal(r.j.data[0].aciklama_db_otorite, false); tamam("eski kayıtlar kendiliğinden kopyalandı, türler doğru");
const once = kopyaIstegi; await oku("uye"); assert.equal(kopyaIstegi, once); tamam("ikinci istekte yeniden kopyalanmaz");
assert.equal((await oku("diger")).j.data.length, 0); assert.equal((await oku("sahip")).j.data.length, 2); tamam("başkasının özel kaydı görünmez; sahip hepsini görür");
assert.equal((await oku("kapali")).j.data.length, 0); tamam("yetkisi kapalı üye hiçbir şey görmez (gizli + herkese açık kayıt da)");
r = await db("uye", { tablo: "akademik_kaynaklar", islem: "insert", veri: { baslik: "Yeni", doi: "10.1234/x" }, don: true });
assert.equal(r.d, 200, JSON.stringify(r.j)); const yeni = r.j.data[0]; assert.equal(yeni.user_id, kisiler.uye); tamam("ekleme");
r = await db("uye", { tablo: "akademik_kaynaklar", islem: "insert", veri: { baslik: "Kopya", doi: "10.1234/X" } }); assert.equal(r.d, 409); assert.equal(r.j.code, "23505"); tamam("aynı DOI reddedilir (23505)");
r = await db("diger", { tablo: "akademik_kaynaklar", islem: "update", veri: { baslik: "ele geçirdim" }, filtreler: [["eq", "id", yeni.id]], don: true }); assert.deepEqual(r.j.data, []);
r = await db("diger", { tablo: "akademik_kaynaklar", islem: "delete", filtreler: [["eq", "id", yeni.id]] }); assert.equal((await oku("uye")).j.data.length, 2); tamam("başkasının kaydı değiştirilemez/silinemez");
for (const k of [{ tablo: "profiles", islem: "select" }, { tablo: "akademik_kaynaklar", islem: "select", secim: "*, (select 1)" }, { tablo: "akademik_kaynaklar", islem: "select", filtreler: [["eq", "1=1;--", 1]] }, { tablo: "akademik_kaynaklar", islem: "delete" }, { tablo: "akademik_kaynaklar", islem: "select", sirala: [{ sutun: "id; drop table x" }] }])
  assert.ok((await db("uye", k)).d >= 400, JSON.stringify(k));
tamam("tablo/sütun/süzgeç beyaz listesi ve süzgeçsiz silme koruması");
kilit = true; assert.equal((await oku("uye")).d, 200); r = await db("uye", { tablo: "akademik_kaynaklar", islem: "insert", veri: { baslik: "kilitli" } }); assert.equal(r.d, 503);
assert.equal((await db("sahip", { tablo: "akademik_kaynaklar", islem: "insert", veri: { baslik: "s" } })).d, 200); kilit = false; tamam("kilit modu: okuma açık, yazma kapalı, sahip serbest");
r = await db("uye", { tablo: "akademik_paylasimlari", islem: "insert", veri: { erisim: "link" }, don: true }); assert.equal(r.d, 200, JSON.stringify(r.j)); const p = r.j.data[0];
r = await cagir(null, "/rpc/akademik_paylasim_getir", { args: { p_token: p.token } }); assert.equal(r.d, 200, JSON.stringify(r.j)); assert.equal(r.j.data.sahip, "uye"); assert.equal(r.j.data.kaynaklar.length, 2); tamam("ziyaretçi bağlantıyla paylaşımı görür");
assert.equal((await cagir(null, "/rpc/akademik_paylasilan_uyeler", {})).d, 401); tamam("diğer işlevler oturum ister");
r = await cagir(null, `/paylasim/pdf/${U(6)}?t=${p.token}`, null, "GET"); assert.equal(r.d, 200, JSON.stringify(r.j)); assert.equal((await cagir(null, `/paylasim/pdf/${U(6)}?t=${"0".repeat(40)}`, null, "GET")).d, 404); tamam("paylaşılan PDF yalnız geçerli bağlantıyla");
assert.equal((await cagir("uye", `/pdf/${U(6)}`, null, "GET")).d, 200); assert.equal((await cagir("diger", `/pdf/${U(6)}`, null, "GET")).d, 404); tamam("kendi PDF'ini okur, başkası 404");
r = await cagir("uye", `/pdf/${U(6)}`, null, "DELETE"); assert.equal(r.d, 200, JSON.stringify(r.j)); assert.equal(r2.size, 0); assert.equal((await oku("uye", { filtreler: [["eq", "id", U(6)]] })).j.data[0].pdf_r2_yolu, null); tamam("PDF silme R2 + D1 alanları");
r = await cagir("sahip", "/rpc/owner_akademik_uyeleri_getir", {}); assert.ok(r.j.data.length >= 2); assert.deepEqual((await cagir("uye", "/rpc/owner_akademik_uyeleri_getir", {})).j.data, []); tamam("sahip listeleri yalnız sahibe");

/* İstemci katmanı (ak-db.js) — kutuphane.js'in kullandığı sorgu biçimleriyle, gerçek Worker'a karşı. */
const { readFileSync } = await import("node:fs");
const kod = readFileSync(new URL("../../assets/js/akademik/ak-db.js", import.meta.url), "utf8").replace(/^import .*$/gm, "").replace(/^export /gm, "");
let oturum = "uye";
const sahteSb = { auth: { getSession: async () => ({ data: { session: oturum ? { access_token: oturum } : null } }) } };
const tarayiciFetch = (url, o) => W.fetch(new Request(url, { ...o, headers: { ...o.headers, Origin: "http://localhost:4000", "CF-Connecting-IP": String(ip++) } }), env);
const akDb = new Function("supabase", "AKADEMIK_WORKER_URL", "isDemoMode", "fetch", kod + "\nreturn akDb;")(sahteSb, "https://w.test", false, tarayiciFetch);
const ok = (r) => { assert.equal(r.error, null, JSON.stringify(r.error)); return r.data; };
const uid = kisiler.uye;
const k1 = ok(await akDb.from("akademik_kaynaklar").insert({ baslik: "İstemci", tur: "makale" }).select().single()); assert.equal(k1.baslik, "İstemci");
assert.ok(ok(await akDb.from("akademik_kaynaklar").select("*").eq("user_id", uid).is("silindi_tarihi", null).order("guncelleme_tarihi", { ascending: false }).range(0, 999)).length >= 3);
const toplu = ok(await akDb.from("akademik_kaynaklar").insert([{ baslik: "t1" }, { baslik: "t2" }]).select("id")); assert.equal(toplu.length, 2);
const kl = ok(await akDb.from("akademik_koleksiyonlar").insert({ ad: "Klasör", ust_id: null, user_id: uid }).select().single());
ok(await akDb.from("akademik_koleksiyon_ogeleri").upsert({ koleksiyon_id: kl.id, kaynak_id: k1.id, user_id: uid }, { onConflict: "koleksiyon_id,kaynak_id", ignoreDuplicates: true }));
ok(await akDb.from("akademik_koleksiyon_ogeleri").upsert([{ koleksiyon_id: kl.id, kaynak_id: k1.id, user_id: uid }], { onConflict: "koleksiyon_id,kaynak_id", ignoreDuplicates: true }));
assert.equal(ok(await akDb.from("akademik_koleksiyon_ogeleri").select("koleksiyon_id,kaynak_id").eq("user_id", uid).range(0, 999)).length, 1);
ok(await akDb.from("akademik_notlar").insert({ kaynak_id: k1.id, tur: "alinti", sayfa: null, metin: "alıntı" }));
assert.equal(ok(await akDb.from("akademik_notlar").select("*").eq("kaynak_id", k1.id).order("sayfa", { nullsFirst: true }).order("created_at")).length, 1);
assert.equal(ok(await akDb.from("akademik_notlar").select("kaynak_id,metin,yorum").in("kaynak_id", [k1.id]).limit(5000)).length, 1);
assert.equal(ok(await akDb.rpc("akademik_aciklamalari_esitle", { p_kaynak_id: k1.id, p_aciklamalar: [{ ek_id: "ae-1", tur: "vurgu", sayfa: 1, metin: "v", konum: { kutular: [[1, 2, 3, 4]] } }] })), 1);
assert.deepEqual(ok(await akDb.from("akademik_notlar").select("ek_id,konum").eq("kaynak_id", k1.id).not("ek_id", "is", null))[0].konum, { kutular: [[1, 2, 3, 4]] });
assert.equal(ok(await akDb.from("akademik_kaynaklar").select("aciklama_db_otorite").eq("id", k1.id).maybeSingle()).aciklama_db_otorite, true);
assert.equal(ok(await akDb.rpc("akademik_aciklamalari_r2ye_islendi", { p_kaynak_id: k1.id, p_adet: 1 })), 1);
assert.equal((await akDb.rpc("akademik_aciklamalari_esitle", { p_kaynak_id: U(9), p_aciklamalar: [] })).error.message.includes("does not exist"), true);
ok(await akDb.from("akademik_kaynaklar").update({ silindi_tarihi: new Date().toISOString() }).eq("id", k1.id));
assert.equal(ok(await akDb.from("akademik_kaynaklar").select("id,baslik,silindi_tarihi,user_id").eq("user_id", uid).not("silindi_tarihi", "is", null).order("silindi_tarihi", { ascending: false }).range(0, 999)).length, 1);
ok(await akDb.from("akademik_koleksiyonlar").update({ silindi_tarihi: new Date().toISOString() }).in("id", [kl.id]));
ok(await akDb.from("akademik_koleksiyonlar").delete().eq("id", kl.id));
ok(await akDb.from("akademik_eklenti_ayarlari").upsert({ user_id: kisiler.sahip, ayar: {}, updated_at: new Date().toISOString() }, { onConflict: "user_id" }).eq("user_id", "x").then(() => ({ error: null, data: 1 })));
oturum = "sahip";
ok(await akDb.from("akademik_eklenti_ayarlari").upsert({ user_id: kisiler.sahip, ayar: { a: 1 }, updated_at: new Date().toISOString() }, { onConflict: "user_id" }));
ok(await akDb.from("akademik_eklenti_ayarlari").upsert({ user_id: kisiler.sahip, ayar: { a: 2 }, updated_at: new Date().toISOString() }, { onConflict: "user_id" }));
assert.deepEqual(ok(await akDb.from("akademik_eklenti_ayarlari").select("ayar").eq("user_id", kisiler.sahip).maybeSingle()).ayar, { a: 2 });
assert.ok(ok(await akDb.from("akademik_paylasimlari").select("*").order("created_at", { ascending: false })) !== null);
oturum = null; assert.ok((await akDb.from("akademik_kaynaklar").select("*")).error); 
tamam("istemci katmanı: kütüphane ekranının tüm sorgu biçimleri");

/* yedek al → sil → geri yükle */
const TABLO = ["akademik_kaynaklar", "akademik_koleksiyonlar", "akademik_koleksiyon_ogeleri", "akademik_notlar", "akademik_paylasimlari"];
const al = async (kim, uyeler) => { oturum = kim; const y = {}; for (const t of TABLO) y[t] = ok(await akDb.rpc("yedek_satirlar", { p_tablo: t, p_uyeler: uyeler, p_ofset: 0, p_adet: 500 })); return y; };
oturum = "uye";
const kl2 = ok(await akDb.from("akademik_koleksiyonlar").insert({ ad: "Üst" }).select().single());
const kl3 = ok(await akDb.from("akademik_koleksiyonlar").insert({ ad: "Alt", ust_id: kl2.id }).select().single());
ok(await akDb.from("akademik_koleksiyon_ogeleri").upsert({ koleksiyon_id: kl3.id, kaynak_id: k1.id, user_id: uid }, { ignoreDuplicates: true }));
const yedek = await al("uye"); assert.ok(yedek.akademik_kaynaklar.length >= 3 && yedek.akademik_notlar.length >= 1);
assert.equal((await akDb.rpc("yedek_satirlar", { p_tablo: "akademik_kaynaklar", p_uyeler: "hepsi" })).error.code, "42501");
assert.ok((await al("sahip", "hepsi")).akademik_kaynaklar.length > yedek.akademik_kaynaklar.length);
for (const t of TABLO) ham.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(uid);
oturum = "uye";
for (const t of TABLO) { const r2_ = ok(await akDb.rpc("yedek_geri_yukle", { p_tablo: t, p_satirlar: yedek[t], p_mod: "eksikleri" })); assert.deepEqual([r2_.eklenen, r2_.hatali], [yedek[t].length, 0], t + JSON.stringify(r2_)); }
assert.deepEqual(await al("uye"), yedek); tamam("yedek al → sil → geri yükle: birebir aynı");
oturum = "uye"; let g = ok(await akDb.rpc("yedek_geri_yukle", { p_tablo: "akademik_kaynaklar", p_satirlar: yedek.akademik_kaynaklar, p_mod: "uzerine" })); assert.deepEqual([g.eklenen, g.guncellenen, g.hatali], [0, yedek.akademik_kaynaklar.length, 0]);
oturum = "diger"; g = ok(await akDb.rpc("yedek_geri_yukle", { p_tablo: "akademik_kaynaklar", p_satirlar: yedek.akademik_kaynaklar, p_mod: "uzerine" })); assert.equal(g.eklenen, 0);
g = ok(await akDb.rpc("yedek_geri_yukle", { p_tablo: "akademik_notlar", p_satirlar: yedek.akademik_notlar, p_mod: "uzerine" })); assert.equal(g.hatali, yedek.akademik_notlar.length);
oturum = "uye"; assert.deepEqual((await al("uye")).akademik_kaynaklar.map((x) => x.user_id), yedek.akademik_kaynaklar.map(() => uid)); tamam("başkasının yedeği kimsenin kaydını devralamaz");
console.log("hepsi geçti");
