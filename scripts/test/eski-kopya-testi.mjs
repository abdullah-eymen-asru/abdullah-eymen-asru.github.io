// Taşınmış modüllerin Supabase kopyalarını silme: taşınmadan silmez; D1'de olmayanı bırakır. Çalıştır: node scripts/test/eski-kopya-testi.mjs
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { eskiDurum, eskiSil } from "../../cloudflare worker/veri-api-worker/worker.js";

const ham = new DatabaseSync(":memory:");
const stmt = (q, a = []) => ({ bind: (...b) => stmt(q, b), first: async () => ham.prepare(q).get(...a) ?? null, all: async () => ({ results: ham.prepare(q).all(...a) }), run: async () => (ham.prepare(q).run(...a), {}) });
const env = { ICERIK_DB: { prepare: (q) => stmt(q), batch: async (l) => Promise.all(l.map((x) => x.run())) }, SUPABASE_URL: "https://x.test", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_x" };
const sbVeri = { profil_kayitlari: [{ id: "a" }, { id: "b" }] };
const silinen = [];
globalThis.fetch = async (u, o = {}) => {
  const url = new URL(u), tablo = url.pathname.split("/").pop();
  if (o.method === "DELETE") { silinen.push(decodeURIComponent(url.search)); return new Response(null, { status: 204 }); }
  return Response.json(sbVeri[tablo] || []);
};
let d = await eskiDurum(env, "profil");
assert.equal(d.tasindi, false);
await assert.rejects(eskiSil(env, "profil"), /tamamlanmamış/);
assert.equal(silinen.length, 0); console.log("✓ taşınmadan silinmez");
ham.exec("CREATE TABLE profil_durum (ad TEXT, zaman TEXT); INSERT INTO profil_durum VALUES ('tasindi','x'); CREATE TABLE profil_kayitlari (id TEXT); INSERT INTO profil_kayitlari VALUES ('a')");
d = await eskiDurum(env, "profil");
assert.deepEqual(d.tablolar[0].eksik, ["b"]);
let s = await eskiSil(env, "profil", false);
assert.deepEqual(s.sonuc[0], { tablo: "profil_kayitlari", silinen: 1, birakilan: 1 });
assert.match(silinen[0], /id=in\.\("a"\)$/); console.log("✓ yalnız D1'de olan silinir");
s = await eskiSil(env, "profil", true);
assert.equal(s.sonuc[0].silinen, 2); console.log("✓ istenirse hepsi silinir");
