/*
 * Sistem Yedekleri › D1 verileri (İzlediklerim / Okuduklarım): ayrı ayrı ya da bütünleşik dışa aktarma + geri yükleme (arayüzsüz yardımcılar).
 * Veri izleme-okuma-yonetim-worker'dan gelir (yetki Worker'da doğrulanır). innerHTML YOK, inline stil YOK (CSP).
 */
import { supabase } from "../core/supabase-client.js";
import { workerUrl } from "../core/worker-envanteri.js";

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

/** Konu başına kayıt sayısı (indirme öncesi boyut tahmini ve özet için). */
export async function d1Sayilar() { return (await istek("/tani")).tani; }

/** Geri yüklemeden ÖNCE dosyayı doğrular ve özetler. */
export function d1YedekOku(metin) {
  const p = JSON.parse(metin);
  if (p.bicim !== "izleme-okuma-yedek") throw new Error("Bu dosya bir İzleme/Okuma yedeği değil.");
  return Object.keys(ADLAR).filter((k) => p[k]).map((k) => `${ADLAR[k]}: ${p[k].kayitlar.length} kayıt`);
}
