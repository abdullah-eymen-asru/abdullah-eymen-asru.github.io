/**
 * assets/js/gundem/yardim.js — Gündem 360 küçük güvenli DOM yardımcıları (innerHTML YOK; dışarıdan gelen metin yalnızca textContent/setAttribute).
 * el(etiket, { class, text, on:{click:fn}, ...öznitelik }, ...çocuklar)
 */
export function el(etiket, oz = {}, ...cocuklar) {
  const n = document.createElement(etiket);
  for (const [k, v] of Object.entries(oz)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = (v === "null" || v === "undefined" || v === "NaN" ? "—" : v);
    else if (k === "on") { for (const [olay, fn] of Object.entries(v)) n.addEventListener(olay, fn); }
    else n.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of cocuklar.flat()) { if (c == null || c === false) continue; n.append(c.nodeType ? c : document.createTextNode(String(c))); }
  return n;
}

export function goreceZaman(t) {
  if (!t) return "";
  const s = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (s < 1) return "az önce";
  if (s < 60) return `${s} dakika önce`;
  if (s < 1440) return `${Math.round(s / 60)} saat önce`;
  const g = Math.round(s / 1440);
  return g < 31 ? `${g} gün önce` : new Date(t).toLocaleDateString("tr-TR", { dateStyle: "medium" });
}
export const tamTarih = (t) => (t ? new Date(t).toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short" }) : "");
export const gunBasi = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** "3 gün 4 saat 5 dakika 6 saniye" — en çok 4 anlamlı birim (yıl/ay/gün/saat/dakika/saniye). */
export function gecenSure(ms) {
  let s = Math.max(0, Math.floor(ms / 1000));
  const birimler = [["yıl", 31536000], ["ay", 2592000], ["gün", 86400], ["saat", 3600], ["dakika", 60], ["saniye", 1]];
  const parca = [];
  for (const [ad, sn] of birimler) { const n = Math.floor(s / sn); s -= n * sn; if (n > 0 && parca.length < 4) parca.push(`${n} ${ad}`); }
  return parca.length ? parca.join(" ") : "0 saniye";
}
/** "10 Aralık 2026 02:41:07" */
export const tamTarihSaniye = (t) => (t ? new Date(t).toLocaleString("tr-TR", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "");
