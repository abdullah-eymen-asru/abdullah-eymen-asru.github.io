/*
 * Sistem Yedekleri › D1 verileri (İzlediklerim / Okuduklarım): ayrı ayrı ya da bütünleşik dışa aktarma + geri yükleme (arayüzsüz yardımcılar).
 * Veri izleme-okuma-yonetim-worker'dan gelir (yetki Worker'da doğrulanır). innerHTML YOK, inline stil YOK (CSP).
 */
import { supabase } from "../core/supabase-client.js";
import { workerUrl } from "../core/worker-envanteri.js";
import { d1Istek } from "../core/d1-veri.js";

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

/** veri-api-worker veritabanları ("icerik", "notlar"): geri yüklenebilir JSON; anahtarlar ve not metinleri yalnızca şifreli hâlleriyle. */
export async function veriYedekDosyalari(vt) {
  const paket = await d1Istek(`/yedek?vt=${vt}&kapsam=hepsi`);
  const dosyalar = [{ ad: `d1/${vt}/${vt}.json`, icerik: JSON.stringify(paket, null, 2) + "\n" }];
  if (paket.tablolar.havastil_konumlari) {
    const sutun = ["user_id", "ad", "yer_adi", "enlem", "boylam", "ikon"];
    const csv = "\uFEFF" + [sutun, ...paket.tablolar.havastil_konumlari.map((k) => sutun.map((a) => k[a]))].map((r) => r.map(csvHucre).join(",")).join("\r\n") + "\r\n";
    dosyalar.push({ ad: "d1/icerik/havastil_konumlari.csv", icerik: csv });
  }
  return dosyalar;
}
export async function veriGeriYukle(metin, mod = "eksikleri") {
  const p = JSON.parse(metin);
  if (!/^d1-(icerik|notlar)$/.test(p.tur)) throw new Error("Bu dosya bir HavaStil / anahtar kasası / Notlarım (D1) yedeği değil.");
  return (await d1Istek("/geri-yukle", { ...p, mod })).sayilar;
}

/** Konu başına kayıt sayısı (indirme öncesi boyut tahmini ve özet için). */
export async function d1Sayilar() { return (await istek("/tani")).tani; }

/** Geri yüklemeden ÖNCE dosyayı doğrular ve özetler. */
export function d1YedekOku(metin) {
  const p = JSON.parse(metin);
  if (p.bicim !== "izleme-okuma-yedek") throw new Error("Bu dosya bir İzleme/Okuma yedeği değil.");
  return Object.keys(ADLAR).filter((k) => p[k]).map((k) => `${ADLAR[k]}: ${p[k].kayitlar.length} kayıt`);
}

/** RFC 4180 CSV ayrıştırıcı (virgül ya da noktalı virgül; tırnak içinde satır sonu korunur). */
export function csvAyristir(metin) {
  const m = String(metin).replace(/^\uFEFF/, "");
  const ilk = m.split(/\r?\n/)[0];
  const ayrac = (ilk.split(";").length > ilk.split(",").length) ? ";" : (ilk.includes("\t") ? "\t" : ",");
  const satirlar = []; let satir = [], h = "", tirnak = false;
  for (let i = 0; i < m.length; i++) {
    const c = m[i];
    if (tirnak) { if (c === '"') { if (m[i + 1] === '"') { h += '"'; i++; } else tirnak = false; } else h += c; }
    else if (c === '"' && h === "") tirnak = true;
    else if (c === ayrac) { satir.push(h); h = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && m[i + 1] === "\n") i++; satir.push(h); satirlar.push(satir); satir = []; h = ""; }
    else h += c;
  }
  if (h !== "" || satir.length) { satir.push(h); satirlar.push(satir); }
  return satirlar.filter((r) => r.some((x) => x.trim()));
}

/** CSV (Excel/Numbers dışa aktarımı) → yedek paketi. "Başlık" sütunu zorunlu; "Açıklama"/"Not" açıklamadır; kalanlar sütun sayılır. */
export function csvPaketi(metin, konu) {
  const [baslik, ...govde] = csvAyristir(metin);
  const ad = (baslik || []).map((x) => x.trim());
  const sira = (...adaylar) => ad.findIndex((x) => adaylar.includes(x.toLocaleLowerCase("tr")));
  const iB = sira("başlık", "baslik", "title", "ad"), iA = sira("açıklama", "aciklama", "not", "body"), iN = sira("numara", "#", "no");
  if (iB < 0) throw new Error('CSV\'de "Başlık" sütunu yok. İlk satır sütun adları olmalı.');
  const diger = ad.map((x, i) => i).filter((i) => ![iB, iA, iN].includes(i) && ad[i]);
  const coz = (v) => String(v ?? "").replace(/^'(?=[=+\-@\t\r])/, "");   // dışa aktarımda eklenen formül koruması
  const kayitlar = govde.filter((r) => coz(r[iB]).trim()).map((r) => ({
    ...(iN >= 0 && Number(r[iN]) > 0 ? { number: Number(r[iN]) } : {}),
    title: coz(r[iB]).trim(), body: iA >= 0 ? coz(r[iA]) : "",
    alanlar: Object.fromEntries(diger.map((i) => [ad[i], coz(r[i]).trim()]).filter(([, v]) => v)),
  }));
  if (!kayitlar.length) throw new Error("CSV'de aktarılacak kayıt yok.");
  return { bicim: "izleme-okuma-yedek", [konu]: { alanTanimlari: diger.map((i) => ({ name: ad[i], dataType: "TEXT", options: [] })), kayitlar } };
}
