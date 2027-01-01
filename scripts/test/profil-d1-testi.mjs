/* Profil + CV (D1) uçtan uca: veri-api-worker ve r2-arsiv-worker, sahte Supabase + node:sqlite D1 + sahte R2.  node scripts/test/profil-d1-testi.mjs */
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
const V = (await import("../../cloudflare%20worker/veri-api-worker/worker.js")).default;
const R = (await import("../../cloudflare%20worker/r2-arsiv-worker/worker.js")).default;

const kisiler = { sahip: "00000000-0000-4000-8000-000000000001", uye: "00000000-0000-4000-8000-000000000002" };
const oge = (id, veri, acik = true, bolum = "belgeler", tur = "oge") => ({ id, bolum, tur, veri, is_public: acik });
const eski = {
  profil_ayar: [{ id: 1, sayfa_acik: true, belgeler_acik: true, baglantilar_acik: false, baslik: "Profilim", updated_at: "2026-12-01T00:00:00Z" }],
  cv_ayar: [{ id: 1, kaynak: "r2", r2_ad: "cv.pdf", r2_durum: "public", dis_url: "https://gizli.example", acilis: "sekme", buton_gorunur: true }],
  profil_kayitlari: [
    oge("klasorgizli", { ad: "Gizli klasör" }, false, "belgeler", "klasor"),
    oge("acikbelge1", { baslik: "Açık", dosyalar: [{ ad: "a.pdf" }] }),
    oge("gizlibelge", { baslik: "Gizli", dosyalar: [{ ad: "g.pdf" }] }, false),
    oge("klasordaki", { baslik: "Gizli klasörde", klasor: "klasorgizli", dosyalar: [{ ad: "k.pdf" }] }),
    oge("baglanti1", { baslik: "Bağlantı" }, true, "baglantilar"),
  ],
};
let supabaseBozuk = false, kilit = false;
const yanit = (g, s = 200) => new Response(JSON.stringify(g), { status: s });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), yol = u.pathname, jeton = (o.headers?.Authorization || "").replace("Bearer ", "");
  if (yol === "/auth/v1/user") return kisiler[jeton] ? yanit({ id: kisiler[jeton] }) : yanit({}, 401);
  if (yol.endsWith("/worker_anahtarlari")) return yanit([]);
  if (yol.endsWith("/rpc/kilit_engeli")) return yanit(kilit && jeton !== "sahip");
  if (yol.endsWith("/rpc/profil_yetkili") || yol.endsWith("/rpc/cv_yetkili")) return yanit(jeton === "sahip");
  if (yol.endsWith("_dosya_coz")) return yanit(null);   // 0217 sonrası
  if (yol.endsWith("/rpc/r2_islem_rezerve_et")) return yanit(true);
  const tablo = yol.split("/").pop();
  if (eski[tablo]) return supabaseBozuk ? yanit({}, 500) : yanit(eski[tablo]);
  throw new Error("beklenmeyen istek " + url);
};
const ham = new DatabaseSync(":memory:");
const d1 = {
  prepare: (sql) => { const h = (a) => ({ bind: (...x) => h(x), all: async () => ({ results: ham.prepare(sql).all(...a) }), first: async () => ham.prepare(sql).get(...a) ?? null, run: async () => ({ meta: ham.prepare(sql).run(...a) }), calistir: () => ham.prepare(sql).run(...a) }); return h([]); },
  batch: async (l) => { ham.exec("begin"); try { for (const i of l) i.calistir(); ham.exec("commit"); } catch (e) { ham.exec("rollback"); throw e; } },
};
const ortak = { SUPABASE_URL: "https://s.test", SUPABASE_ANON_KEY: "eyJa", SUPABASE_SERVICE_ROLE_KEY: "eyJs" };
const env = { ...ortak, ICERIK_DB: d1 };
const r2 = new Map(["public/profil/belgeler/acikbelge1/a.pdf", "private/profil/belgeler/gizlibelge/g.pdf", "private/profil/belgeler/klasordaki/k.pdf", "public/cv/cv.pdf"].map((k) => [k, "%PDF-1.4"]));
const kova = { get: async (k) => (r2.has(k) ? { body: r2.get(k) } : null), head: async (k) => (r2.has(k) ? {} : null) };
const r2env = { ...ortak, ICERIK_DB: d1, MY_R2_BUCKET: kova };
let ip = 0;
const istek = (kim, adres, govde) => new Request(adres, { method: govde ? "POST" : "GET", headers: { Origin: "http://localhost:4000", "CF-Connecting-IP": String(ip++), ...(kim ? { Authorization: `Bearer ${kim}` } : {}) }, body: govde ? JSON.stringify(govde) : undefined });
async function cagir(kim, yol, govde) { const r = await V.fetch(istek(kim, "https://v.test" + yol, govde), env, { waitUntil() {} }); return { d: r.status, j: await r.json() }; }
const dosya = async (yol) => (await R.fetch(istek(null, "https://r.test" + yol), r2env, { waitUntil() {} })).status;
const oku = async (kim = null, ek = "") => (await cagir(kim, "/profil/oku" + ek)).j;
const kimlikler = (v) => v.kayitlar.map((k) => k.id).sort();
let n = 0; const tamam = (m) => console.log(`✓ ${++n}. ${m}`);

assert.equal(await dosya("/p/acikbelge1/a.pdf"), 404); tamam("kopyalanmadan önce dosya sunulmaz (0217 sonrası)");
supabaseBozuk = true; assert.equal((await cagir(null, "/profil/oku")).d, 502); supabaseBozuk = false; tamam("kopyalama başarısızsa boş profil değil HATA döner");
let v = await oku();
assert.deepEqual(kimlikler(v), ["acikbelge1"]); assert.equal(v.yetkili, false); assert.equal(v.ayar.baslik, "Profilim"); assert.equal(v.cv.dis_url, ""); tamam("ziyaretçi yalnız açık kaydı görür; gizli, gizli klasördeki, kapalı bölümdeki yok");
assert.equal((await oku("uye")).kayitlar.length, 1); assert.equal((await oku("bozukjeton")).kayitlar.length, 1); tamam("yetkisiz üye / geçersiz oturum = ziyaretçi");
v = await oku("sahip"); assert.equal(v.kayitlar.length, 5); assert.equal(v.cv.dis_url, "https://gizli.example"); tamam("yetkili hepsini görür");
assert.equal((await oku(null, "?hafif=1")).kayitlar.length, 0); tamam("hafif okuma kayıt döndürmez");
assert.equal(await dosya("/p/acikbelge1/a.pdf"), 200); assert.equal(await dosya("/p/gizlibelge/g.pdf"), 404); assert.equal(await dosya("/p/klasordaki/k.pdf"), 404); assert.equal(await dosya("/cv"), 200); tamam("herkese açık dosya kuralları");
assert.equal((await cagir("uye", "/profil/yaz", { sil: ["acikbelge1"] })).d, 403); assert.equal((await cagir("uye", "/profil/cv-yaz", { yama: { kaynak: "yok" } })).d, 403); assert.equal((await cagir(null, "/profil/yaz", { sil: [] })).d, 401); tamam("yetkisiz yazma reddedilir");
kilit = true; assert.equal((await cagir("uye", "/profil/yaz", { sil: [] })).d, 503); kilit = false; tamam("kilit modunda yazma kapalı");
let r = await cagir("sahip", "/profil/yaz", { yaz: [{ id: "acikbelge1", bolum: "belgeler", tur: "oge", veri: { baslik: "Açık", dosyalar: [{ ad: "a.pdf" }] }, is_public: false }] });
assert.equal(r.d, 200, JSON.stringify(r.j)); assert.equal((await oku()).kayitlar.length, 0); assert.equal(await dosya("/p/acikbelge1/a.pdf"), 404); tamam("gizlenen kayıt anında kaybolur (dosyası da)");
r = await cagir("sahip", "/profil/yaz", { yaz: [{ id: "yenikayit1", bolum: "belgeler", tur: "oge", veri: { baslik: "Yeni" }, is_public: true }], sil: ["gizlibelge"] });
assert.deepEqual(r.j, { yazilan: 1, silinen: 1 }); assert.deepEqual(kimlikler(await oku()), ["yenikayit1"]); tamam("ekleme ve silme");
assert.equal((await cagir("sahip", "/profil/yaz", { yaz: [{ id: "K!", bolum: "belgeler", tur: "oge", veri: {} }] })).d, 400); assert.equal((await cagir("sahip", "/profil/yaz", { ayar: { baslik: "x".repeat(81) } })).d, 400); assert.equal((await cagir("sahip", "/profil/cv-yaz", { yama: { kaynak: "baska" } })).d, 400); tamam("geçersiz değer reddedilir");
r = await cagir("sahip", "/profil/yaz", { ayar: { sayfa_acik: false } }); assert.equal(r.d, 200); v = await oku(); assert.equal(v.kayitlar.length, 0); assert.equal(v.ayar.baslik, "Profilim"); tamam("sayfa kapatılınca ziyaretçi kayıt görmez, diğer ayarlar korunur");
r = await cagir("sahip", "/profil/cv-yaz", { yama: { r2_durum: "private" } }); assert.equal(r.j.cv.r2_ad, "cv.pdf"); assert.equal(await dosya("/cv"), 404); assert.equal((await oku(null, "?hafif=1")).cv.r2_ad, ""); tamam("gizlenen CV açılmaz");
