/*
 * Sistem Yedekleri › D1 verileri (İzlediklerim / Okuduklarım): ayrı ayrı ya da bütünleşik dışa aktarma + geri yükleme.
 * Veri izleme-okuma-yonetim-worker'dan gelir (yetki Worker'da doğrulanır). innerHTML YOK, inline stil YOK (CSP).
 */
import { supabase } from "../core/supabase-client.js";
import { workerUrl } from "../core/worker-envanteri.js";
import { el, dugme } from "./ortak.js";

const ADLAR = { izleme: "İzlediklerim", okuma: "Okuduklarım" };
const gun = () => new Date().toISOString().slice(0, 10);

async function istek(yol, govde) {
  const { data } = await supabase.auth.getSession();
  const r = await fetch(`${workerUrl("izleme-okuma-yonetim-worker")}${yol}`, {
    method: govde ? "POST" : "GET",
    headers: { Authorization: `Bearer ${data?.session?.access_token || ""}`, ...(govde ? { "Content-Type": "application/json" } : {}) },
    ...(govde ? { body: govde } : {}),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.message || j?.error || `HTTP ${r.status}`);
  return j;
}

const sutunlar = (bolum) => [...new Set([...bolum.alanTanimlari.map((a) => a.name), ...bolum.kayitlar.flatMap((k) => Object.keys(k.alanlar))])];
// Baştaki = + - @ Excel'de formül sayılır → tek tırnakla etkisizleştir.
const csvHucre = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replaceAll('"', '""')}"`; };

export function csvUret(bolum) {
  const s = sutunlar(bolum);
  const satirlar = [["Numara", "Başlık", ...s, "Not"], ...bolum.kayitlar.map((k) => [k.number, k.title, ...s.map((a) => k.alanlar[a]), k.body])];
  return "\uFEFF" + satirlar.map((r) => r.map(csvHucre).join(",")).join("\r\n") + "\r\n";
}

export function mdUret(ad, bolum) {
  const s = sutunlar(bolum);
  const h = (v) => String(v ?? "").replaceAll("|", "\\|").replace(/\s*\n\s*/g, " ");
  return [`# ${ad} (${bolum.kayitlar.length} kayıt)`, "", `| # | Başlık | ${s.map(h).join(" | ")} |`, `|${" --- |".repeat(s.length + 2)}`,
    ...bolum.kayitlar.map((k) => `| ${k.number} | ${h(k.title)} | ${s.map((a) => h(k.alanlar[a])).join(" | ")} |`), ""].join("\n");
}

/** Yedek paketi dosyaları: içe aktarılabilir JSON + okunabilir CSV/Markdown. */
export async function d1YedekDosyalari(bolumSecimi = "hepsi") {
  const paket = await istek(`/disa-aktar?bolum=${bolumSecimi}`);
  const kok = bolumSecimi === "hepsi" ? "izleme-okuma" : bolumSecimi;
  const dosyalar = [{ ad: `d1/izleme-okuma/${kok}.json`, icerik: JSON.stringify(paket, null, 2) + "\n" }];
  for (const k of Object.keys(ADLAR)) {
    if (!paket[k]) continue;
    dosyalar.push({ ad: `d1/izleme-okuma/${k}.csv`, icerik: csvUret(paket[k]) }, { ad: `d1/izleme-okuma/${k}.md`, icerik: mdUret(ADLAR[k], paket[k]) });
  }
  return dosyalar;
}

function indir(ad, icerik) {
  const a = el("a", { href: URL.createObjectURL(new Blob([icerik], { type: "application/octet-stream" })), download: ad.split("/").pop() });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function d1YedekKarti(mesaj) {
  const calistir = async (btn, is) => {
    btn.disabled = true;
    try { await is(); } catch (h) { mesaj(`D1 yedeği: ${h.message || h}`); } finally { btn.disabled = false; }
  };
  const indirDugmesi = (metin, bolum) => {
    const btn = dugme({ metin, ikonAdi: "indir", tur: "ikincil", kucuk: true });
    btn.addEventListener("click", () => calistir(btn, async () => { for (const d of await d1YedekDosyalari(bolum)) { indir(d.ad, d.icerik); await new Promise((c) => setTimeout(c, 400)); } }));
    return btn;
  };
  const dosya = el("input", { type: "file", accept: ".json,application/json", class: "sy-girdi", "aria-label": "İzleme/Okuma yedeği (JSON)" });
  dosya.addEventListener("change", async () => {
    const f = dosya.files?.[0];
    if (!f) return;
    try {
      const metin = await f.text();
      const p = JSON.parse(metin);
      if (p.bicim !== "izleme-okuma-yedek") throw new Error("Bu dosya bir İzleme/Okuma yedeği değil.");
      const ozet = Object.keys(ADLAR).filter((k) => p[k]).map((k) => `${ADLAR[k]}: ${p[k].kayitlar.length}`).join(", ");
      if (!window.confirm(`Geri yüklenecek → ${ozet}.\nAynı numaralı kayıtların üzerine yazılır, diğerleri korunur. Devam edilsin mi?`)) return;
      const r = await istek("/ice-aktar", metin);
      mesaj(`Geri yüklendi: ${Object.entries(r.sayilar).map(([k, n]) => `${ADLAR[k]} ${n}`).join(", ")}`, "success");
    } catch (h) { mesaj(`İçe aktarılamadı: ${h.message || h}`); } finally { dosya.value = ""; }
  });
  return el("section", { class: "sy-adim" },
    el("h3", { class: "sy-adim-baslik" }, "🎬 İzlediklerim / Okuduklarım (D1)"),
    el("p", { class: "sy-adim-aciklama", text: "Her indirme: geri yüklenebilir JSON + okunabilir CSV ve Markdown." }),
    indirDugmesi("İzlediklerim", "izleme"), " ", indirDugmesi("Okuduklarım", "okuma"), " ", indirDugmesi("Bütünleşik", "hepsi"),
    el("p", { class: "muted", text: "Geri yükle (JSON):" }), dosya);
}
