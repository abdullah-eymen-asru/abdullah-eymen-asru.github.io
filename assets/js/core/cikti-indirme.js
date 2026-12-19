/*
 * assets/js/core/cikti-indirme.js — Belge/dosya araçları için ORTAK "indirme seçenekleri" paneli (her yerde AYNI davranış):
 *   • Tek tek indir  — her dosya kendi ADIYLA ayrı ayrı iner (tarayıcı "birden çok indirme" izni isteyebilir).
 *   • ZIP olarak indir — hepsi tek ZIP içinde, dosya adları korunur (aynı ad çakışırsa "(2)" eklenir).
 *   • Tek PDF'te birleştir — PDF çıktılar sırayla tek PDF olur; adı değiştirilebilir (yalnızca ≥2 PDF varsa).
 * kaynak(): [{ ad, blob|u8 }] döndüren işlev (her tıklamada çağrılır → hep güncel sonuçlar).
 */
import { el, indir } from "../donusturucu/ortak.js";
import { pdfLibAl } from "../donusturucu/pdf-yukle.js";
import { ZipYazici } from "../notlar/disa-aktar/zip.js";
import { ilerlemeEta } from "./ilerleme-eta.js";

const bl = (x) => (x instanceof Blob ? x : new Blob([x.blob || x.u8 || x]));
const govdeAd = (ad) => String(ad || "dosya").replace(/\.[^.\/\\]+$/, "");
const pdfMi = (o) => /\.pdf$/i.test(o.ad || "");

function benzersiz(adlar) {
  const gorulen = new Map();
  return adlar.map((ad) => {
    const k = ad.toLowerCase(); const n = (gorulen.get(k) || 0) + 1; gorulen.set(k, n);
    if (n === 1) return ad;
    const m = /^(.*?)(\.[^.]+)?$/.exec(ad); return `${m[1]} (${n})${m[2] || ""}`;
  });
}

export function ciktiPaneli(kaynak, { baslik = "İndirme seçenekleri", zipAdi = "dosyalar.zip", birlesikVarsayilan } = {}) {
  const ip = ilerlemeEta();
  const mesaj = el("p", { class: "dn-muted ds-soluk", role: "status", "aria-live": "polite" });
  const tek = el("button", { type: "button", class: "ds-btn", text: "⬇️ Tek tek indir (ayrı ayrı)" });
  const zip = el("button", { type: "button", class: "ds-btn", text: "🗜️ Hepsini ZIP olarak indir" });
  const birles = el("button", { type: "button", class: "ds-btn", text: "🧩 PDF'leri tek dosyada birleştir" });
  const adGirdi = el("input", { type: "text", class: "ds-girdi", "aria-label": "Birleşik dosya adı", placeholder: "Birleşik dosya adı", maxlength: "120" });
  const kutu = el("div", { class: "ds-kart ds-cikti" }, el("h3", { text: baslik }),
    el("div", { class: "ds-satir" }, tek, zip, birles),
    el("label", { class: "ds-alan" }, el("span", { text: "Birleşik PDF adı (.pdf otomatik eklenir)" }), adGirdi),
    ip.kok, mesaj);

  const liste = () => (kaynak() || []).filter((o) => o && (o.blob || o.u8));
  function guncelle() {
    const l = liste(), pdfler = l.filter(pdfMi);
    kutu.hidden = l.length === 0;
    tek.disabled = zip.disabled = !l.length;
    birles.hidden = pdfler.length < 2; adGirdi.closest("label").hidden = pdfler.length < 2;
    if (!adGirdi.value && pdfler.length) adGirdi.value = birlesikVarsayilan?.(pdfler) || `${govdeAd(pdfler[0].ad)}-birlesik`;
  }
  tek.addEventListener("click", async () => {
    const l = liste(); tek.disabled = true;
    try {
      for (let i = 0; i < l.length; i++) { indir(bl(l[i]), l[i].ad); mesaj.textContent = `İndiriliyor: ${i + 1}/${l.length} — ${l[i].ad}`; await new Promise((c) => setTimeout(c, 450)); }
      mesaj.textContent = `${l.length} dosya ayrı ayrı indirildi. Tarayıcı "birden çok dosya" izni sorarsa izin ver.`;
    } finally { tek.disabled = false; }
  });
  zip.addEventListener("click", async () => {
    const l = liste(); zip.disabled = true; ip.baslat("ZIP hazırlanıyor…");
    try {
      const adlar = benzersiz(l.map((o) => o.ad)); const z = new ZipYazici();
      for (let i = 0; i < l.length; i++) { await z.dosyaEkle(adlar[i], new Uint8Array(await bl(l[i]).arrayBuffer())); ip.adim(i + 1, l.length, 0, `${i + 1}/${l.length} eklendi`); }
      indir(z.bitir(), zipAdi); ip.bitir("ZIP indirildi"); mesaj.textContent = "";
    } catch (h) { ip.gizle(); mesaj.textContent = `ZIP hazırlanamadı: ${h?.message || h}`; } finally { zip.disabled = false; }
  });
  birles.addEventListener("click", async () => {
    const pdfler = liste().filter(pdfMi); birles.disabled = true; ip.baslat("PDF'ler birleştiriliyor…");
    try {
      const lib = await pdfLibAl(); const hedef = await lib.PDFDocument.create();
      for (let i = 0; i < pdfler.length; i++) {
        const k = await lib.PDFDocument.load(await bl(pdfler[i]).arrayBuffer(), { updateMetadata: false });
        for (const s of await hedef.copyPages(k, k.getPageIndices())) hedef.addPage(s);
        ip.adim(i + 1, pdfler.length, 0, `${i + 1}/${pdfler.length} — ${pdfler[i].ad}`);
      }
      const ad = (adGirdi.value.trim().replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]+/g, " ") || "birlestirilmis") + ".pdf";
      indir(new Blob([await hedef.save({ useObjectStreams: true })], { type: "application/pdf" }), ad); ip.bitir(`${ad} indirildi`);
    } catch (h) { ip.gizle(); mesaj.textContent = `Birleştirilemedi: ${h?.message || h}`; } finally { birles.disabled = false; }
  });
  guncelle();
  return { kok: kutu, guncelle };
}
