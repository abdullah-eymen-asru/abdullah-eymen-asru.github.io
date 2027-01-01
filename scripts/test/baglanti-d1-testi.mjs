/* Paylaşım bağlantıları (D1) uçtan uca: r2-arsiv-worker + sahte Supabase + node:sqlite.  node scripts/test/baglanti-d1-testi.mjs */
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
const R = (await import("../../cloudflare%20worker/r2-arsiv-worker/worker.js")).default;

const U = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const kisiler = { sahip: U(1), uye: U(2), diger: U(3) };
let profiller = [{ id: U(1), role: "owner", full_name: "Sahip" }, { id: U(2), role: "user", full_name: "Üye Bir" }, { id: U(3), role: "user", full_name: "Diğer" }];
let dosyalar = [{ id: U(7), ad: "rapor.pdf", r2_key: "arsiv/rapor.pdf", mime: "application/pdf", boyut: 10, tur: "dosya", durum: "hazir", sifreli: false, sahip_id: U(2) }, { id: U(8), ad: "gizli.bin", r2_key: "k", mime: "x", boyut: 1, tur: "dosya", durum: "hazir", sifreli: true, sahip_id: U(2) }];
const eski = { r2_baglantilari: [{ id: U(9), user_id: U(2), dosya_id: U(7), dosya_ad: "rapor.pdf", slug: "eski-baglanti-abc", ad: "Eski bağlantı", aciklama: null, bitis: null, iptal: false, indirme_sayisi: 5, son_indirme: null, klasor: "A/B", created_at: "2026-01-01T00:00:00+00:00", updated_at: "2026-01-01T00:00:00+00:00" }], r2_baglanti_klasorleri: [{ user_id: U(2), yol: "A" }], r2_baglanti_ayar: [] };
let gizli = null, bozuk = false, kilit = false;
const yanit = (g, s = 200) => new Response(JSON.stringify(g), { status: s });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), yol = u.pathname, jeton = (o.headers?.Authorization || "").replace("Bearer ", ""), g = o.body ? JSON.parse(o.body) : {};
  if (yol === "/auth/v1/user") return kisiler[jeton] ? yanit({ id: kisiler[jeton] }) : yanit({}, 401);
  if (yol.endsWith("/worker_anahtarlari")) return yanit([]);
  if (yol.endsWith("/rpc/kilit_engeli")) return yanit(kilit && jeton !== "sahip");
  if (yol.endsWith("/rpc/gizli_dosya_sahibi_mi")) return yanit(g.p_sahip === gizli);
  if (yol.endsWith("/rpc/r2_arsiv_yetkisi")) return yanit(g.p_uid !== U(3));
  if (yol.endsWith("/rpc/is_admin")) return yanit(false);
  if (yol.endsWith("/rpc/r2_islem_rezerve_et")) return yanit(true);
  const tablo = yol.split("/").pop(), f = u.searchParams.get("id") || "";
  const sec = (l) => (f.startsWith("eq.") ? l.filter((x) => x.id === f.slice(3)) : f.startsWith("in.") ? l.filter((x) => f.slice(4, -1).split(",").includes(x.id)) : l);
  if (tablo === "profiles") return yanit(sec(profiller));
  if (tablo === "r2_arsiv") return yanit(sec(dosyalar));
  if (eski[tablo]) return bozuk ? yanit({}, 500) : yanit(eski[tablo]);
  throw new Error("beklenmeyen istek " + url);
};
const ham = new DatabaseSync(":memory:");
const d1 = {
  prepare: (sql) => { const h = (a) => ({ bind: (...x) => h(x), all: async () => ({ results: ham.prepare(sql).all(...a) }), first: async () => ham.prepare(sql).get(...a) ?? null, run: async () => ({ meta: ham.prepare(sql).run(...a) }), calistir: () => ham.prepare(sql).run(...a) }); return h([]); },
  batch: async (l) => { ham.exec("begin"); try { for (const i of l) i.calistir(); ham.exec("commit"); } catch (e) { ham.exec("rollback"); throw e; } },
};
const env = { SUPABASE_URL: "https://s.test", SUPABASE_ANON_KEY: "eyJa", SUPABASE_SERVICE_ROLE_KEY: "eyJs", ICERIK_DB: d1, ACCOUNT_ID: "a", BUCKET_NAME: "b", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s" };
let ip = 0;
async function cagir(kim, op, g = {}) {
  const r = await R.fetch(new Request(`https://r.test/baglanti/${op}`, { method: "POST", headers: { Origin: "https://abdullah-eymen-asru.github.io", "Content-Type": "application/json", "CF-Connecting-IP": String(ip++), ...(kim ? { Authorization: `Bearer ${kim}` } : {}) }, body: JSON.stringify(g) }), env, { waitUntil() {} });
  const j = await r.json(); return { d: r.status, j, v: j.veri };
}
const ac = async (slug, ek = "") => (await R.fetch(new Request(`https://r.test/d/${slug}${ek}`, { headers: { "CF-Connecting-IP": String(ip++) } }), env, { waitUntil() {} }));
let n = 0; const tamam = (m) => console.log(`✓ ${++n}. ${m}`);

bozuk = true; assert.equal((await ac("eski-baglanti-abc")).status, 502); bozuk = false; tamam("kopyalanamazsa 'yok' değil 'geçici sorun'");
assert.equal((await ac("eski-baglanti-abc")).status, 200); let r = await ac("eski-baglanti-abc", "?indir=1"); assert.equal(r.status, 302); assert.match(r.headers.get("Location"), /arsiv\/rapor\.pdf/); tamam("eski bağlantı aynı adresle çalışır");
r = await cagir("uye", "listele"); assert.equal(r.d, 200, JSON.stringify(r.j)); assert.equal(r.v[0].indirme_sayisi, 6); assert.equal(r.v[0].benim, true); tamam("listeleme ve indirme sayacı");
assert.equal((await cagir("diger", "listele")).v.length, 0); assert.equal((await cagir("sahip", "listele")).v[0].sahip_ad, "Üye Bir"); assert.equal((await cagir(null, "listele")).d, 401); tamam("başkası göremez; sahip görür");
for (const op of ["sil", "sifirla", "tasi", "guncelle"]) assert.equal((await cagir("diger", op, { p_id: U(9), p_ad: "x" })).d, 404, op); tamam("başkasının bağlantısı değiştirilemez");
assert.equal((await cagir("diger", "olustur", { p_dosya_id: U(7), p_ad: "x" })).d, 403); assert.equal((await cagir("uye", "olustur", { p_dosya_id: U(8), p_ad: "x" })).d, 409); assert.equal((await cagir("uye", "olustur", { p_dosya_id: U(7), p_bitis: "2000-01-01" })).d, 400); tamam("yetkisiz / şifreli / geçmiş tarihli oluşturma reddedilir");
r = await cagir("uye", "olustur", { p_dosya_id: U(7), p_ad: "Yeni Çalışma" }); const yeni = r.v[0]; assert.match(yeni.slug, /^yeni-calisma-[a-z0-9]{8}$/); assert.equal((await ac(yeni.slug)).status, 200); tamam("yeni bağlantı");
await cagir("uye", "guncelle", { p_id: yeni.id, p_ad: "Yeni", p_iptal: true }); assert.equal((await ac(yeni.slug)).status, 410); assert.equal((await ac(yeni.slug, "?indir=1")).status, 410); tamam("iptal edilen bağlantı açılmaz");
await cagir("uye", "guncelle", { p_id: yeni.id, p_ad: "Yeni", p_iptal: false }); ham.prepare("UPDATE r2_baglantilari SET bitis = '2000-01-01T00:00:00Z' WHERE id = ?").run(yeni.id); assert.equal((await ac(yeni.slug, "?indir=1")).status, 410); tamam("süresi dolan açılmaz");
const s2 = (await cagir("uye", "sifirla", { p_id: U(9) })).v; assert.equal((await ac("eski-baglanti-abc")).status, 404); assert.equal((await ac(s2)).status, 200); tamam("adres sıfırlanınca eskisi ölür");
gizli = U(2); assert.equal((await ac(s2, "?indir=1")).status, 404); gizli = null; tamam("gizli üyenin bağlantısı görünmez");
kilit = true; assert.equal((await cagir("uye", "sil", { p_id: U(9) })).d, 503); assert.equal((await cagir("uye", "listele")).d, 200); kilit = false; tamam("kilit modunda yazma kapalı, okuma açık");
await cagir("uye", "tasi", { p_id: U(9), p_klasor: "A/B/C" }); await cagir("uye", "klasor_sil", { p_yol: "A/B" });
assert.equal((await cagir("uye", "listele")).v.find((x) => x.id === U(9)).klasor, "A/C"); assert.deepEqual((await cagir("uye", "klasor_listele")).v.map((x) => x.yol), ["A", "A/C"]); tamam("klasör silinince içerik üste kayar");
await cagir("uye", "klasor_sil", { p_yol: "A", p_baglantilari_sil: true }); assert.equal((await cagir("uye", "listele")).v.some((x) => x.id === U(9)), false); tamam("klasör bağlantılarıyla silinir");
assert.equal((await cagir("uye", "ayar_kaydet", { p_alan_adlari: [{ ad: "x", url: "https://a.b" }] })).d, 403); assert.equal((await cagir("sahip", "ayar_kaydet", { p_alan_adlari: [{ ad: "x", url: "http://a.b" }] })).d, 400); tamam("ayarı yalnız yönetici, yalnız https");
dosyalar = dosyalar.filter((x) => x.id !== U(7)); assert.equal((await cagir("uye", "listele")).v[0].durum, "dosya_yok"); assert.equal((await ac(yeni.slug)).status, 410); tamam("dosyası silinen bağlantı açılmaz");
profiller = profiller.filter((x) => x.id !== U(2)); assert.equal((await ac(yeni.slug)).status, 404); assert.equal(ham.prepare("SELECT COUNT(*) AS n FROM r2_baglantilari").get().n, 0); tamam("hesabı silinen üyenin bağlantıları kalkar");
