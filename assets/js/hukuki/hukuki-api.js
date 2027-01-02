/* Hukuki metinlerin tek kaynağı (veri-api-worker → D1). Okuma herkese açıktır; Worker'a ulaşılamazsa null döner, sayfa bozulmaz. */
import { workerUrl } from "../core/worker-envanteri.js";

let onbellek = null;
async function al(yol) {
  const r = await fetch(`${workerUrl("veri-api-worker")}${yol}`, { cache: "no-store" });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error(j?.message || "Hukuki metin bilgisi şu an alınamıyor.");
  return j;
}
/** → { belgeler, ayar } | null */
export function hukukiGuncel({ yenile = false } = {}) {
  if (yenile || !onbellek) onbellek = al("/hukuki/guncel").then((j) => (Array.isArray(j.belgeler) ? j : null)).catch(() => null);
  return onbellek;
}
export const hukukiMetin = (tur, surum = "") => al(`/hukuki/metin?tur=${encodeURIComponent(tur)}&surum=${encodeURIComponent(surum)}`);
export const hukukiDogrula = (k) => al(`/hukuki/dogrula?k=${encodeURIComponent(k)}`);
export async function hukukiIstek(yol, govde = {}) {
  const { d1Istek } = await import("../core/d1-veri.js");
  return d1Istek(`/hukuki/${yol}`, govde);
}
export const trTarih = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric" }); };
export const trZaman = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short" }); };
