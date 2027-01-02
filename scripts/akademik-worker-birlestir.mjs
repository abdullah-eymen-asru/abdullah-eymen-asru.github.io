/* akademik-kutuphane-worker Cloudflare paneline TEK dosya olarak yapıştırılır: d1.js'i worker.js'in işaretli bölümüne gömer.
 *   node scripts/akademik-worker-birlestir.mjs          → gömer
 *   node scripts/akademik-worker-birlestir.mjs --dogrula → güncel değilse hata verir */
import { readFileSync, writeFileSync } from "node:fs";
const K = new URL("../cloudflare%20worker/akademik-kutuphane-worker/", import.meta.url);
const BAS = "/* >>> d1.js (elle düzenleme: scripts/akademik-worker-birlestir.mjs) */\n", SON = "/* <<< d1.js */\n";
const d1 = readFileSync(new URL("d1.js", import.meta.url.replace(/[^/]*$/, "akademik/")), "utf8").replace(/^export (?=(async function|function|const|class) )/gm, "");
const w = readFileSync(new URL("worker.js", K), "utf8");
const a = w.indexOf(BAS), b = w.indexOf(SON);
if (a < 0 || b < 0) throw new Error("worker.js içinde işaretler yok");
const yeni = w.slice(0, a + BAS.length) + d1 + w.slice(b);
if (process.argv.includes("--dogrula")) { if (yeni !== w) { console.error("worker.js güncel değil: birleştiriciyi çalıştır."); process.exit(1); } console.log("✓ worker.js güncel"); }
else writeFileSync(new URL("worker.js", K), yeni);
