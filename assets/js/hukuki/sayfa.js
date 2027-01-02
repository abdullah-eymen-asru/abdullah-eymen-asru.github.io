/* Hukuki metin sayfaları: üstte güncel sürüm bandı, gövdede D1'de yayımlanmış metin. Yayın yoksa sayfanın kendi metni kalır. */
import { hukukiGuncel, hukukiMetin, trTarih } from "./hukuki-api.js";
import { metindenDom, ayarUygula } from "./metin-bicim.js";

async function kur() {
  const g = await hukukiGuncel();
  if (g) ayarUygula(document, g.ayar);
  const kok = document.querySelector("[data-hukuki-tur]");
  if (!kok) return;
  const tur = kok.dataset.hukukiTur || new URLSearchParams(location.search).get("tur") || "";
  const govde = kok.querySelector(".project-body");
  const b = g?.belgeler.find((x) => x.tur === tur);
  if (!b) { if (!kok.dataset.hukukiTur) govde.textContent = "Bu metin henüz yayımlanmadı."; return; }
  const band = document.createElement("p");
  band.className = "hk-band";
  band.textContent = `Güncel Sürüm: ${b.surum} — Yürürlük: ${trTarih(b.yururluk)}`;
  const ozet = document.createElement("a");
  ozet.href = `/hukuki/dogrula/?k=${b.hash}`;
  ozet.className = "hk-ozet";
  ozet.textContent = `SHA-256: ${b.hash.slice(0, 16)}… (doğrula)`;
  band.append(ozet);
  kok.querySelector("h1")?.after(band);
  kok.querySelector("p.meta")?.remove();
  try {
    const m = await hukukiMetin(tur, b.surum);
    govde.replaceChildren(metindenDom(m.metin));
    if (!kok.dataset.hukukiTur) { kok.querySelector("h1").textContent = m.baslik; document.title = m.baslik; }
  } catch (h) { console.warn("Hukuki metin alınamadı:", h.message); }
}
kur();
