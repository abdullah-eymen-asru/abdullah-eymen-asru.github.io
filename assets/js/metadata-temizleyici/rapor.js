/*
 * assets/js/metadata-temizleyici/rapor.js — İNDİRİLEBİLİR RAPORLAR (CSV + PDF). Tamamen yerel üretilir; hiçbir şey sunucuya gitmez.
 * CSV: UTF-8 (BOM'lu → Excel Türkçe karakterleri doğru açar); hücre başındaki = + - @ karakterleri formül enjeksiyonuna karşı kaçırılır.
 * PDF: metin tuval (canvas) üzerinde çizilip sayfa görseli olarak pdf-lib ile birleştirilir (standart PDF yazı tipleri Türkçe harfleri desteklemediğinden).
 */
import { topluOrtalama } from "./dogrula.js";

const hucre = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
const yz = (y) => (y === null || y === undefined ? "—" : `%${String(y).replace(".", ",")}`);

function satirlariDuzle(r, onEk = "") {
  const cikti = [];
  for (const s of r.satirlar) cikti.push([r.ad, onEk, s.katman, s.ad, s.etiket || s.durum, s.eski, s.yeni, s.neden]);
  for (const g of r.gomulu || []) cikti.push(...satirlariDuzle({ ad: r.ad, satirlar: g.satirlar, gomulu: g.gomulu }, `${onEk}${onEk ? " › " : ""}${g.ad}`));
  return cikti;
}

export function csvRaporu(raporlar) {
  const L = [["Dosya", "Gömülü dosya", "Katman", "Alan", "Durum", "Eski değer", "Yeni değer", "Açıklama"].map(hucre).join(",")];
  for (const r of raporlar) {
    if (r.desteklenmiyor) { L.push([r.ad, "", "—", "—", "Doğrulanamadı", "", "", r.mesaj].map(hucre).join(",")); continue; }
    for (const s of satirlariDuzle(r)) L.push(s.map(hucre).join(","));
  }
  L.push("", ["ÖZET"].map(hucre).join(","), ["Dosya", "Tür", "Bulunan", "Silindi", "Kaldı", "Bulunamadı", "Doğrulanamayan", "Bilerek korunan", "Temizlik %", "Bütünlük"].map(hucre).join(","));
  for (const r of raporlar) {
    const s = r.sayilar; const b = (r.kontroller || []).map((c) => `${c.ad}: ${c.durum}`).join(" | ");
    L.push([r.ad, r.tur, s.bulunan, s.silinen, s.kalan, s.bulunamadi, s.dogrulanamayan, s.korunan, r.desteklenmiyor ? "desteklenmiyor" : yz(r.yuzde), b].map(hucre).join(","));
  }
  const t = topluOrtalama(raporlar);
  L.push([`TOPLU ORTALAMA (${t.yuzdeliDosya}/${t.dosya} dosya)`, "", t.toplam.bulunan, t.toplam.silinen, t.toplam.kalan, t.toplam.bulunamadi, t.toplam.dogrulanamayan, t.toplam.korunan, yz(t.ortalama), "Formül: Silindi ÷ (Bulunan + Doğrulanamayan). Garanti değildir."].map(hucre).join(","));
  return new Blob(["﻿", L.join("\r\n")], { type: "text/csv;charset=utf-8" });
}

/* ------------------------------------------------------------------ PDF (tuval sayfaları) */
const SAYFA_W = 1240, SAYFA_H = 1754, KENAR = 70;
export async function pdfRaporu(raporlar, PDFLib) {
  if (!PDFLib?.PDFDocument) throw new Error("pdf-lib yüklenemedi.");
  const sayfalar = []; let tuval, c, y;
  const yeniSayfa = () => { tuval = document.createElement("canvas"); tuval.width = SAYFA_W; tuval.height = SAYFA_H; c = tuval.getContext("2d"); c.fillStyle = "#fff"; c.fillRect(0, 0, SAYFA_W, SAYFA_H); y = KENAR; sayfalar.push(tuval); };
  const yaz = (m, { boy = 22, kalin = false, renk = "#111", gir = 0, aralik = 1.35 } = {}) => {
    c.font = `${kalin ? "700 " : ""}${boy}px system-ui, "Segoe UI", Arial, sans-serif`; c.fillStyle = renk;
    const kelimeler = String(m).split(/\s+/); let satir = "";
    const max = SAYFA_W - 2 * KENAR - gir;
    const bas = () => { if (y + boy * aralik > SAYFA_H - KENAR) yeniSayfa(); };
    for (const k of kelimeler) { const dene = satir ? `${satir} ${k}` : k; if (c.measureText(dene).width > max && satir) { bas(); c.font = `${kalin ? "700 " : ""}${boy}px system-ui, "Segoe UI", Arial, sans-serif`; c.fillStyle = renk; c.fillText(satir, KENAR + gir, y + boy); y += boy * aralik; satir = k; } else satir = dene; }
    bas(); c.font = `${kalin ? "700 " : ""}${boy}px system-ui, "Segoe UI", Arial, sans-serif`; c.fillStyle = renk; c.fillText(satir, KENAR + gir, y + boy); y += boy * aralik;
  };
  const bosluk = (n = 12) => { y += n; };
  const durumRenk = { Silindi: "#0a7d32", Kaldı: "#b42318", Bulunamadı: "#555", Doğrulanamadı: "#b26b00" };
  yeniSayfa();
  yaz("Metadata Temizleme Raporu", { boy: 40, kalin: true }); yaz(`Oluşturulma: ${new Date().toLocaleString("tr-TR")} · ${raporlar.some((x) => x.mod === "sunucu") ? "Sunucu modu kullanılan dosyalar yalnızca işlem süresince şifreli olarak sunucuya iletildi ve işlem anında silindi; diğerleri tarayıcıda işlendi." : "Tüm işlem tarayıcıda yapıldı, dosyalar hiçbir sunucuya gönderilmedi."}`, { boy: 18, renk: "#555" }); bosluk(10);
  const t = topluOrtalama(raporlar);
  yaz(`Toplu ortalama temizlik: ${yz(t.ortalama)}  (${t.yuzdeliDosya}/${t.dosya} dosya hesaba katıldı${t.desteklenmeyen ? `, ${t.desteklenmeyen} desteklenmeyen` : ""})`, { boy: 26, kalin: true });
  yaz(`Toplam: ${t.toplam.bulunan} bulundu · ${t.toplam.silinen} silindi · ${t.toplam.kalan} kaldı · ${t.toplam.dogrulanamayan} doğrulanamadı · ${t.toplam.bulunamadi} katmanda bulunamadı`, { boy: 20 });
  yaz("Yüzde formülü: Silindi ÷ (Bulunan + Doğrulanamayan) × 100. Doğrulanamayan alanlar ASLA silinmiş sayılmaz. Yüzde yalnızca taranan alan/katmanlar içindir; %100 bile olsa gizlilik GARANTİSİ değildir (görünen içerik, yüz, plaka, metin taranmaz).", { boy: 18, renk: "#555" });
  for (const r of raporlar) {
    bosluk(20); c.fillStyle = "#e5e7eb"; c.fillRect(KENAR, y, SAYFA_W - 2 * KENAR, 3); bosluk(14);
    yaz(r.ad, { boy: 28, kalin: true });
    if (r.desteklenmiyor) { yaz(r.mesaj, { boy: 20, renk: "#b42318" }); continue; }
    const s = r.sayilar;
    yaz(`Tür: ${r.tur} · Boyut: ${r.boyut} → ${r.cikanBoyut} bayt · Çıktı: ${r.cikanAd} · Temizlik: ${yz(r.yuzde)}${r.yuzde === null ? " (taranan katmanlarda üst veri bulunamadı)" : ""}`, { boy: 20 });
    yaz(`Bulunan ${s.bulunan} · Silindi ${s.silinen} · Kaldı ${s.kalan} · Doğrulanamayan ${s.dogrulanamayan} · Bulunamadı (katman) ${s.bulunamadi} · Bilerek korunan ${s.korunan}`, { boy: 19 });
    if (r.islemler?.length) { yaz("Uygulanan işlemler:", { boy: 20, kalin: true }); r.islemler.forEach((o) => yaz(`• ${o}`, { boy: 18, gir: 16 })); }
    if (r.kontroller?.length) { yaz("Bütünlük / açılabilirlik:", { boy: 20, kalin: true }); r.kontroller.forEach((k) => yaz(`• ${k.ad}: ${k.durum}${k.detay ? ` — ${k.detay}` : ""}`, { boy: 18, gir: 16, renk: k.durum === "Başarısız" ? "#b42318" : "#111" })); }
    yaz("Alan alan envanter (eski → yeni):", { boy: 20, kalin: true });
    const yaz2 = (liste, onek) => { for (const x of liste.satirlar) { if (x.durum === "Bulunamadı") continue; yaz(`[${x.etiket || x.durum}] ${onek}${x.katman} › ${x.ad}: ${x.eski || "—"} → ${x.yeni || "(silindi)"}${x.neden ? `  (${x.neden})` : ""}`, { boy: 17, gir: 16, renk: durumRenk[x.durum] || "#111" }); } for (const g of liste.gomulu || []) { yaz(`Gömülü: ${g.ad} (${g.tur})`, { boy: 18, kalin: true, gir: 16 }); yaz2(g, `${g.ad} › `); } };
    yaz2(r, "");
    const bul = r.satirlar.filter((x) => x.durum === "Bulunamadı").map((x) => x.katman); if (bul.length) yaz(`Taranıp bulunamayan katmanlar: ${bul.join(", ")}`, { boy: 17, renk: "#555" });
    if (r.riskler?.length) { yaz("Kalan riskler:", { boy: 20, kalin: true }); r.riskler.forEach((k) => yaz(`• ${k}`, { boy: 17, gir: 16, renk: "#8a4b00" })); }
  }
  const doc = await PDFLib.PDFDocument.create();
  for (const tv of sayfalar) {
    const jpg = await new Promise((cz) => tv.toBlob(cz, "image/jpeg", 0.92)); const img = await doc.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
    const sf = doc.addPage([595, 842]); sf.drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
  }
  doc.setTitle("Metadata Temizleme Raporu");
  return new Blob([await doc.save()], { type: "application/pdf" });
}
