/*
 * Sistem Yedekleri › D1 verileri (İzlediklerim / Okuduklarım): ayrı ayrı ya da bütünleşik dışa aktarma + geri yükleme (arayüzsüz yardımcılar).
 * Veri izleme-okuma-yonetim-worker'dan gelir (yetki Worker'da doğrulanır). innerHTML YOK, inline stil YOK (CSP).
 */
import { supabase } from "../core/supabase-client.js";
import { workerUrl } from "../core/worker-envanteri.js";
import { d1Istek } from "../core/d1-veri.js";

const ADLAR = { izleme: "İzlediklerim", okuma: "Okuduklarım" };
const gun = () => new Date().toISOString().slice(0, 10);

/** İzleme/Okuma yönetim Worker'ına istek (govde: JSON metni). */
export async function istek(yol, govde) {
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
  const satirlar = [["Sıra", "Numara", "Başlık", ...s, "Not"], ...[...bolum.kayitlar].sort((a, b) => a.number - b.number).map((k, i) => [k.no ?? i + 1, k.number, k.title, ...s.map((a) => k.alanlar[a]), k.body])];
  return "\uFEFF" + satirlar.map((r) => r.map(csvHucre).join(",")).join("\r\n") + "\r\n";
}

export function mdUret(ad, bolum) {
  const s = sutunlar(bolum);
  const h = (v) => String(v ?? "").replaceAll("|", "\\|").replace(/\s*\n\s*/g, " ");
  return [`# ${ad} (${bolum.kayitlar.length} kayıt)`, "", `| Sıra | Başlık | ${[...s, "Açıklama"].map(h).join(" | ")} |`, `|${" --- |".repeat(s.length + 3)}`,
    ...[...bolum.kayitlar].sort((a, b) => a.number - b.number).map((k, i) => `| ${k.no ?? i + 1} | ${h(k.title)} | ${s.map((a) => h(k.alanlar[a])).join(" | ")} | ${h(k.body)} |`), ""].join("\n");
}

/** İki liste tek CSV'de: "Liste" sütunu her satırın hangi listeye ait olduğunu söyler (içe aktarımda buna bakılır). */
export function birlesikCsv(paket) {
  const konular = Object.keys(ADLAR).filter((k) => paket[k]);
  const s = [...new Set(konular.flatMap((k) => sutunlar(paket[k])))];
  const satirlar = [["Liste", "Sıra", "Numara", "Başlık", ...s, "Not"],
    ...konular.flatMap((k) => [...paket[k].kayitlar].sort((a, b) => a.number - b.number).map((r, i) => [ADLAR[k], r.no ?? i + 1, r.number, r.title, ...s.map((a) => r.alanlar[a]), r.body]))];
  return "\uFEFF" + satirlar.map((r) => r.map(csvHucre).join(",")).join("\r\n") + "\r\n";
}
export const birlesikMd = (paket) => Object.keys(ADLAR).filter((k) => paket[k]).map((k) => mdUret(ADLAR[k], paket[k])).join("\n");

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

/** Seçmeli indirme listesi: [anahtar, dosya adı, ekran etiketi]. */
export const YEDEK_SECENEKLERI = [
  ...Object.keys(ADLAR).flatMap((k) => [["json", "JSON (geri yüklenebilir)"], ["csv", "CSV (Excel / Numbers)"], ["md", "Markdown (okunur tablo)"]].map(([u, e]) => ({ anahtar: `${k}.${u}`, grup: ADLAR[k], konu: k, uzanti: u, etiket: e }))),
  ...[["json", "JSON (iki liste birlikte)"], ["csv", "CSV (“Liste” sütunlu)"], ["md", "Markdown (iki ayrı tablo)"]].map(([u, e]) => ({ anahtar: `izleme-okuma.${u}`, grup: "Bütünleşik", konu: null, uzanti: u, etiket: e })),
];

/** Yalnızca seçilen dosyaları üretir (veri bir kez okunur). */
export async function d1SecmeliDosyalar(secim) {
  const paket = await istek("/disa-aktar?bolum=hepsi");
  return YEDEK_SECENEKLERI.filter((x) => secim.has(x.anahtar) && (!x.konu || paket[x.konu])).map((x) => ({
    ad: `d1/izleme-okuma/${x.anahtar}`,
    icerik: !x.konu ? (x.uzanti === "json" ? JSON.stringify(paket, null, 2) + "\n" : x.uzanti === "csv" ? birlesikCsv(paket) : birlesikMd(paket))
      : x.uzanti === "json" ? JSON.stringify({ bicim: paket.bicim, surum: paket.surum, tarih: paket.tarih, [x.konu]: paket[x.konu] }, null, 2) + "\n"
        : x.uzanti === "csv" ? csvUret(paket[x.konu]) : mdUret(ADLAR[x.konu], paket[x.konu]),
  }));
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
