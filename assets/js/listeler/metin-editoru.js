/*
 * Açıklama alanı için küçük biçim araç çubuğu + önizleme (textarea üzerinde). Kaydedilen şey düz metindir
 * (core/metin-bicimi.js kuralları): paragraflar, başlıklar, listeler, girintiler aynen korunur. innerHTML/inline stil yok.
 */
import { bicimle } from "../core/metin-bicimi.js";

const el = (t, c, m) => { const e = document.createElement(t); if (c) e.className = c; if (m != null) e.textContent = m; return e; };

function satirlaraUygula(t, donustur) {
  const bas = t.value.lastIndexOf("\n", t.selectionStart - 1) + 1;
  let son = t.value.indexOf("\n", t.selectionEnd); if (son < 0) son = t.value.length;
  const yeni = t.value.slice(bas, son).split("\n").map(donustur).join("\n");
  t.setRangeText(yeni, bas, son, "end");
}
function sar(t, on, arka, ornek) {
  const s = t.value.slice(t.selectionStart, t.selectionEnd) || ornek;
  t.setRangeText(`${on}${s}${arka}`, t.selectionStart, t.selectionEnd, "end");
}
const DUGMELER = [
  ["Başlık", "Başlık", (t) => satirlaraUygula(t, (s) => `## ${s.replace(/^#{1,3}\s+/, "")}`)],
  ["K", "Kalın", (t) => sar(t, "**", "**", "kalın")],
  ["İ", "İtalik", (t) => sar(t, "*", "*", "italik")],
  ["• Liste", "Madde listesi", (t) => satirlaraUygula(t, (s) => `- ${s}`)],
  ["1. Liste", "Numaralı liste", (t) => satirlaraUygula(t, (s, i) => `${i + 1}. ${s}`)],
  ["❝", "Alıntı", (t) => satirlaraUygula(t, (s) => `> ${s}`)],
  ["→", "Girintiyi artır", (t) => satirlaraUygula(t, (s) => `    ${s}`)],
  ["←", "Girintiyi azalt", (t) => satirlaraUygula(t, (s) => s.replace(/^ {1,4}/, ""))],
  ["🔗", "Bağlantı", (t) => sar(t, "[", "](https://)", "bağlantı metni")],
];

export function editorKur(t) {
  if (!t || t.dataset.editor) return;
  t.dataset.editor = "1"; t.rows = 14; t.classList.add("me-alan");
  const cubuk = el("div", "me-cubuk"); cubuk.setAttribute("role", "toolbar"); cubuk.setAttribute("aria-label", "Metin biçimi");
  const onizleme = el("div", "kayit-aciklama me-onizleme"); onizleme.hidden = true;
  for (const [ad, baslik, islem] of DUGMELER) {
    const b = el("button", "me-btn", ad); b.type = "button"; b.title = baslik; b.setAttribute("aria-label", baslik);
    b.addEventListener("click", () => { islem(t); t.focus(); t.dispatchEvent(new Event("input", { bubbles: true })); });
    cubuk.append(b);
  }
  const gor = el("button", "me-btn me-gor", "👁 Önizle"); gor.type = "button"; gor.setAttribute("aria-pressed", "false");
  const goster = (acik) => {
    onizleme.hidden = !acik; t.hidden = acik; gor.textContent = acik ? "✏️ Yazmaya dön" : "👁 Önizle"; gor.setAttribute("aria-pressed", String(acik));
    if (acik) onizleme.replaceChildren(bicimle(t.value));
  };
  gor.addEventListener("click", () => goster(onizleme.hidden));
  t.form?.addEventListener("reset", () => goster(false));
  cubuk.append(gor);
  t.before(cubuk); t.after(onizleme);
}
