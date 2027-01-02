/* Hukuki metin arayüzü uçtan uca (Chromium): gerçek veri-api-worker + bellek içi D1, sahte Supabase.
 * jekyll build -d _site && node scripts/test/hukuki-arayuz-testi.mjs _site [ekran-görüntüsü klasörü] */
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const V = (await import("../../cloudflare%20worker/veri-api-worker/worker.js")).default;
const ROOT = path.resolve(process.argv[2] || "_site"), GOR = process.argv[3];
const T = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json" };
const srv = http.createServer((q, r) => { let u = decodeURIComponent(q.url.split("?")[0]); if (u.endsWith("/")) u += "index.html"; const f = path.join(ROOT, u); if (fs.existsSync(f) && fs.statSync(f).isFile()) { r.setHeader("content-type", T[path.extname(f)] || "application/octet-stream"); return r.end(fs.readFileSync(f)); } r.statusCode = 404; r.end(); });
await new Promise((c) => srv.listen(0, c));
const taban = `http://localhost:${srv.address().port}`;
const uid = "11111111-1111-4111-8111-111111111111", exp = Math.floor(Date.now() / 1000) + 36000;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = `${b64({ alg: "HS256" })}.${b64({ sub: uid, role: "authenticated", aal: "aal1", exp })}.x`;
const user = { id: uid, email: "a@b.co", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, factors: [] };
const profil = { id: uid, email: "a@b.co", first_name: "A", last_name: "B", full_name: "A B", role: "owner", is_suspended: false, kvkk_onay_verildi: true, kvkk_onay_versiyonu: "v2.0", yurtdisi_onay_verildi: false };
const rpc = (ad) => ({ guncel_onay_surumleri: [{ kvkk: "v2.0", riza: "v2.0" }], kendi_onay_gecmisim: [], kvkk_onay_ozeti: [{ guncel_surum: "v2.0", toplam: 1, guncel: 1, eski: 0, onaysiz: 0, sahip_mi: true, riza_surumu: "v2.0", riza_verenler: 0, riza_guncel: 0, riza_eski: 0, kvkk_yetkim: true, riza_yetkim: true }], uye_onay_durumlari: [] })[ad] ?? null;
const ham = new DatabaseSync(":memory:");
const d1 = { prepare: (sql) => { const h = (a) => ({ bind: (...x) => h(x), all: async () => ({ results: ham.prepare(sql).all(...a) }), first: async () => ham.prepare(sql).get(...a) ?? null, run: async () => ({ meta: ham.prepare(sql).run(...a) }), calistir: () => ham.prepare(sql).run(...a) }); return h([]); }, batch: async (l) => { ham.exec("begin"); try { for (const i of l) i.calistir(); ham.exec("commit"); } catch (e) { ham.exec("rollback"); throw e; } } };
const env = { SUPABASE_URL: "https://s.test", SUPABASE_SERVICE_ROLE_KEY: "eyJs", ICERIK_DB: d1 };
const y = (g, s = 200) => new Response(JSON.stringify(g), { status: s });
globalThis.fetch = async (url) => {
  const u = new URL(url);
  if (u.pathname === "/auth/v1/user") return y(user);
  if (u.pathname.endsWith("/worker_anahtarlari")) return y([]);
  if (u.pathname.endsWith("/profiles")) return y([{ id: uid, role: "owner", email: "a@b.co" }]);
  const m = /\/rpc\/(.+)$/.exec(u.pathname);
  if (m) return y(m[1].includes("yetkisi") ? true : m[1] === "kilit_engeli" ? false : rpc(m[1]));
  return y([]);
};
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1200, height: 850 } });
await ctx.addInitScript((d) => localStorage.setItem("sb-eahvcirspmvntffzphye-auth-token", d), JSON.stringify({ access_token: jwt, refresh_token: "r", token_type: "bearer", expires_in: 36000, expires_at: exp, user }));
const hatalar = [];
await ctx.route((u) => !u.href.startsWith(taban), async (rt) => {
  const q = rt.request(), u = new URL(q.url());
  if (q.method() === "OPTIONS") return rt.fulfill({ status: 204, headers: CORS });
  if (u.hostname.startsWith("veri-api-worker")) {
    const istek = new Request(q.url(), { method: q.method(), headers: { ...(q.headers().authorization ? { Authorization: q.headers().authorization } : {}), Origin: "http://localhost:4000", "CF-Connecting-IP": String(Math.random()) }, body: q.method() === "POST" ? q.postData() : undefined });
    const r = await V.fetch(istek, env, { waitUntil() {} });
    return rt.fulfill({ status: r.status, headers: CORS, contentType: "application/json", body: await r.text() });
  }
  if (u.hostname.endsWith("supabase.co")) {
    const tek = (q.headers().accept || "").includes("vnd.pgrst.object");
    let g = tek ? null : [];
    const m = /\/rpc\/(.+)$/.exec(u.pathname);
    if (u.pathname === "/auth/v1/user") g = user; else if (u.pathname.endsWith("/profiles")) g = tek ? profil : [profil]; else if (m) g = rpc(m[1]);
    return rt.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify(g) });
  }
  return rt.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: "{}" });
});
const pg = await ctx.newPage();
pg.on("pageerror", (e) => hatalar.push(e.message));
pg.on("dialog", (d) => d.accept());
const cek = async (ad) => GOR && pg.screenshot({ path: `${GOR}/${ad}.png` });
const tamam = (m) => console.log("✓ " + m);

await pg.goto(taban + "/panel/dashboard.html#sys-kvkk");
await pg.getByRole("button", { name: /İlk yayın/ }).click();
await pg.getByText("Tüm metinler yayımlandı.").waitFor({ timeout: 20000 });
assert.equal(ham.prepare("select count(*) n from hukuki_surum").get().n, 5); tamam("panelden ilk yayın: 5 metin D1'e yazıldı");
await cek("panel");
const metinler = ham.prepare("select tur, metin from hukuki_surum").all();
assert.ok(metinler.every((m) => m.metin.length > 500 && m.metin.includes("## "))); assert.ok(metinler.find((m) => m.tur === "kvkk").metin.includes("| Sağlayıcı |")); tamam("sayfa metni başlık ve tablolarıyla alındı");

await pg.goto(taban + "/panel/dashboard.html");
await pg.locator(".hk-duvar").waitFor({ timeout: 20000 });
await cek("duvar");
await pg.getByRole("button", { name: "Kaydet ve devam et" }).click();
assert.match(await pg.locator(".hk-duvar-hata").innerText(), /kutuyu işaretlemelisin/); tamam("işaretlemeden devam edilemez, uyarı görünür");
assert.equal(await pg.locator(".hk-duvar-sil").getAttribute("href"), "/hesap/veri-silme.html"); tamam("onay duvarında hesap silme yolu var");
for (const c of await pg.locator(".hk-duvar input[type=checkbox]").all()) await c.check();
await pg.getByRole("button", { name: "Kaydet ve devam et" }).click();
await pg.locator(".hk-duvar").waitFor({ state: "detached", timeout: 20000 });
assert.ok(ham.prepare("select count(*) n from hukuki_onay where islem='onay' and hash is not null").get().n >= 2); tamam("onaylar sürüm ve özetle kaydedildi");

await pg.goto(taban + "/kurumsal/kvkk-aydinlatma-metni.html");
await pg.locator(".hk-band").waitFor();
assert.match(await pg.locator(".hk-band").innerText(), /Güncel Sürüm: v2\.0 — Yürürlük: \d\d\.\d\d\.\d{4}/); assert.ok((await pg.locator(".project-body table").count()) >= 1); tamam("sayfada sürüm bandı ve D1 metni");
await cek("sayfa");

await pg.goto(taban + "/panel/dashboard.html#me-panel");
await pg.waitForTimeout(3000);
await pg.locator("summary", { hasText: "KVKK Onayı" }).first().click({ timeout: 8000 });
await pg.locator(".hk-gecmis").waitFor({ timeout: 8000 });
assert.ok((await pg.locator(".hk-kayit").count()) >= 2);
await pg.locator(".hk-kayit-ad").first().click(); await pg.locator(".hk-pencere .hk-hash").waitFor(); await cek("gecmis"); await pg.locator("#kvkk-durum").getByRole("button", { name: "Kapat" }).click();
await pg.locator(".hk-gecmis").scrollIntoViewIfNeeded(); await cek("liste"); tamam("onay geçmişi: liste ve metin penceresi");
const kod = ham.prepare("select kod from hukuki_onay where tur='kvkk' order by rowid desc").get().kod;
await pg.goto(taban + "/hukuki/dogrula/?k=" + kod);
await pg.getByText("Kayıt doğrulandı").waitFor(); tamam("onay koduyla doğrulama");
assert.deepEqual(hatalar, []); tamam("JavaScript hatası yok");
await b.close(); srv.close();
