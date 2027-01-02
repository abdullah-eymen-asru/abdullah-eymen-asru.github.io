/* Hukuki metin sistemi uçtan uca: veri-api-worker + sahte Supabase/e-posta + node:sqlite D1 + sahte R2.  node scripts/test/hukuki-testi.mjs */
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
const V = (await import("../../cloudflare%20worker/veri-api-worker/worker.js")).default;
const id = { sahip: "00000000-0000-4000-8000-000000000001", uye: "00000000-0000-4000-8000-000000000002" };
let profiller = [id.sahip, id.uye], surumler = { kvkk: "v2.0", riza: "v2.0" }; const postalar = [], rpc = [];
const y = (g, s = 200) => new Response(JSON.stringify(g), { status: s });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), yol = u.pathname, jeton = (o.headers?.Authorization || "").replace("Bearer ", ""), g = o.body ? JSON.parse(o.body) : null;
  if (u.hostname === "api.brevo.com") { postalar.push(g); return y({}, 201); }
  if (yol === "/auth/v1/user") return id[jeton] ? y({ id: id[jeton], email: `${jeton}@x.co`, user_metadata: jeton === "uye" ? { kosullar_surumu: "v1.0", kosullar_tarihi: "2026-01-01T00:00:00Z" } : {} }) : y({}, 401);
  if (yol.endsWith("/worker_anahtarlari")) return y([]);
  if (yol.endsWith("/rpc/kilit_engeli")) return y(false);
  if (yol.endsWith("/rpc/guncel_onay_surumleri")) return y([surumler]);
  if (yol.endsWith("/rpc/kvkk_surum_yetkisi_var_mi") || yol.endsWith("/rpc/riza_surum_yetkisi_var_mi")) return y(jeton === "sahip");
  if (yol.endsWith("/rpc/kvkk_surumunu_degistir")) { surumler.kvkk = g.p_surum; return y(g.p_surum); }
  if (yol.endsWith("/rpc/riza_surumunu_degistir")) { surumler.riza = g.p_surum; return y(g.p_surum); }
  if (yol.endsWith("/rpc/kvkk_onayini_ver")) { rpc.push(g); return y(null); }
  if (yol.endsWith("/rpc/kendi_onay_gecmisim")) return y(jeton === "uye" ? [{ tur: "aydinlatma", islem: "onay", surum: "v2.0", olusturma_tarihi: "2026-12-01T00:00:00Z" }] : []);
  if (yol.endsWith("/profiles")) {
    if (u.searchParams.get("select") === "role") return y([{ role: u.searchParams.get("id") === `eq.${id.sahip}` ? "owner" : "user" }]);
    const ic = /^in\.\((.*)\)$/.exec(u.searchParams.get("id") || "");
    return y((ic ? ic[1].split(",").filter((x) => profiller.includes(x)) : profiller).map((x) => ({ id: x, email: x === id.uye ? "uye@x.co" : "sahip@x.co" })));
  }
  throw new Error("beklenmeyen istek " + url);
};
const ham = new DatabaseSync(":memory:");
const d1 = { prepare: (sql) => { const h = (a) => ({ bind: (...x) => h(x), all: async () => ({ results: ham.prepare(sql).all(...a) }), first: async () => ham.prepare(sql).get(...a) ?? null, run: async () => ({ meta: ham.prepare(sql).run(...a) }), calistir: () => ham.prepare(sql).run(...a) }); return h([]); }, batch: async (l) => { ham.exec("begin"); try { for (const i of l) i.calistir(); ham.exec("commit"); } catch (e) { ham.exec("rollback"); throw e; } } };
const r2 = new Map();
const env = { SUPABASE_URL: "https://s.test", SUPABASE_SERVICE_ROLE_KEY: "eyJs", ICERIK_DB: d1, ARSIV_KOVA: { put: async (k, v) => r2.set(k, v) }, MAIL_GONDEREN: "no@x.co", BREVO_API_KEY: "k" };
let ip = 0;
async function cagir(kim, yol, govde) { const r = await V.fetch(new Request("https://v.test" + yol, { method: govde ? "POST" : "GET", headers: { Origin: "http://localhost:4000", "CF-Connecting-IP": String(ip++), ...(kim ? { Authorization: `Bearer ${kim}` } : {}) }, body: govde ? JSON.stringify(govde) : undefined }), env, { waitUntil() {} }); return { d: r.status, j: await r.json() }; }
let n = 0; const tamam = (m) => console.log(`✓ ${++n}. ${m}`);
const metin = (a) => `## ${a}\n\nBu metin sınama amaçlıdır; yeterince uzun bir gövdeye sahiptir.`;
const yayin = (tur, sinif, ek = {}) => cagir("sahip", "/hukuki/yayinla", { tur, baslik: tur.toUpperCase(), sinif, duvar: sinif !== "riza", sayfa: `/kurumsal/${tur}.html`, metin: metin(tur), ...ek });

assert.deepEqual((await cagir(null, "/hukuki/guncel")).j.belgeler, []); tamam("yayın yokken liste boş (duvar devreye girmez)");
assert.equal((await cagir("uye", "/hukuki/yayinla", { tur: "kvkk", baslik: "K", metin: metin("x") })).d, 403); assert.equal((await cagir("uye", "/hukuki/ayar", { veri: {} })).d, 403); tamam("üye yayımlayamaz, ayar değiştiremez");
for (const [t, s] of [["kvkk", "bilgi"], ["kosullar", "kabul"], ["riza", "riza"]]) assert.equal((await yayin(t, s, { surum: t === "kosullar" ? "v1.0" : "v2.0" })).d, 200);
assert.equal([...r2.keys()].filter((k) => /^legal-archive\/kvkk\/v2\.0_\d{4}-\d\d-\d\d\.md$/.test(k)).length, 1); tamam("yayın R2'ye arşivlenir");
let dur = (await cagir("uye", "/hukuki/durum", {})).j;
assert.deepEqual(dur.bekleyen, []); assert.equal(dur.onaylar.length, 2); assert.ok(dur.onaylar.find((o) => o.tur === "kvkk").hash); tamam("eski onaylar bir kez aktarılır, güncel olanlar yeniden sorulmaz");
assert.equal((await cagir("sahip", "/hukuki/durum", {})).j.bekleyen.length, 2); tamam("hiç onayı olmayan için zorunlu metinler bekler; rıza zorunlu değil");
const v21 = (await yayin("kvkk", "bilgi", { metin: metin("yeni"), eposta: true })).j;
assert.equal(v21.surum, "v2.1"); assert.equal(surumler.kvkk, "v2.1"); assert.equal(v21.kuyruk, 2); tamam("sürüm otomatik artar, Supabase eşitlenir, e-posta kuyruğa girer");
assert.equal((await yayin("kvkk", "bilgi", { metin: metin("yeni") })).j.degismedi, true); assert.equal((await yayin("kvkk", "bilgi", { surum: "v2.0", metin: metin("z") })).d, 400); tamam("aynı metin yeniden yayımlanmaz, sürüm geri gidemez");
assert.equal((await cagir("sahip", "/hukuki/kuyruk-isle", {})).j.gonderilen, 2); assert.match(postalar[0].htmlContent, new RegExp(v21.hash)); tamam("güncelleme e-postaları özetle gönderilir");
assert.equal((await cagir("uye", "/hukuki/onayla", { onaylar: [{ tur: "kvkk", surum: "v2.0" }] })).d, 409); tamam("eski sürüm onaylanamaz");
postalar.length = 0;
const on = (await cagir("uye", "/hukuki/onayla", { onaylar: [{ tur: "kvkk", surum: "v2.1" }] })).j;
assert.equal(on.eposta, true); assert.equal(rpc.at(-1).p_versiyon, "v2.1"); assert.equal(rpc.at(-1).p_yurtdisi_onay, null); assert.match(on.onaylar[0].kod, /^ONY-[0-9A-F]{16}$/); tamam("onay deftere yazılır, Supabase eşit, makbuz gider");
let dg = (await cagir(null, `/hukuki/dogrula?k=${on.onaylar[0].kod}`)).j;
assert.equal(dg.metinDegismemis, true); assert.equal(dg.kayit.surum, "v2.1"); assert.ok(!JSON.stringify(dg).includes(id.uye)); tamam("kodla doğrulama kişisel veri vermez");
assert.equal((await cagir(null, `/hukuki/dogrula?k=${v21.hash}`)).j.surumler[0].surum, "v2.1"); ham.exec("update hukuki_surum set metin = 'değişti' where tur='kvkk' and surum='v2.1'"); assert.equal((await cagir(null, `/hukuki/dogrula?k=${on.onaylar[0].kod}`)).j.metinDegismemis, false); tamam("metin sonradan değiştirilirse doğrulama bunu yakalar");
assert.equal((await cagir("sahip", "/hukuki/makbuz-gonder", { kod: on.onaylar[0].kod })).d, 404); assert.equal((await cagir("uye", "/hukuki/makbuz-gonder", { kod: on.onaylar[0].kod })).d, 200); tamam("makbuz yalnız sahibine yeniden gönderilir");
assert.equal((await cagir("uye", "/hukuki/onayla", { onaylar: [{ tur: "kvkk", surum: "v2.1", islem: "geri_cekme" }] })).d, 400); tamam("bilgilendirme geri çekilemez");
profiller = [id.sahip]; await V.scheduled({ cron: "17 3 * * *" }, env, { waitUntil: (p) => (env.bekle = p) }); await env.bekle;
assert.equal(ham.prepare("select count(*) n from hukuki_onay where user_id = ?").get(id.uye).n, 0); assert.ok(ham.prepare("select count(*) n from hukuki_onay where user_id='silinmis' and ip_ozet is null").get().n >= 2); tamam("silinen üyenin kayıtları anonimleşir");
console.log("HEPSİ GEÇTİ");
