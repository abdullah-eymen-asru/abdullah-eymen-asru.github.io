// Tek belge için İNDİRME (ayrıntı penceresi + kart + panel hepsi AYNI pencereyi kullanır: tek "İndir" düğmesi).
//  • Pencere önce NELERİN ineceğini gösterir; kullanıcı onaylayınca indirme başlar (yanlış indirme olmaz).
//  • Bilgi formu GERÇEK PDF'tir (pdfmake · Roboto: Türkçe karakterler). İsteğe bağlı: Markdown / düz metin / JSON.
//  • Dosyalar orijinal adlarıyla (uzantı korunur). Tek öğe seçilirse doğrudan o dosya; birden çoksa temiz klasörlü tek ZIP.
// Hafif modül: yönetici araçlarını içe aktarmaz; ZIP/PDF kütüphaneleri yalnızca gerektiğinde yüklenir. CSP: innerHTML yok.
import { el, BELGE_TURLERI, tarihYaz, boyutYaz, dosyaUrlCoz } from "./ortak.js";

/* ------------------------------ ad yardımcıları ------------------------------ */
/** Dosya adını güvenli yapar; UZANTIYI KORUR (uzun adlar yalnızca gövdeden kısaltılır). */
export function dosyaAdiTemiz(ad, azami = 120) {
  const s = String(ad || "dosya").normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/\s+/g, " ").trim();
  const m = /(\.[A-Za-z0-9]{1,8})$/.exec(s), uz = m ? m[1] : "", govde = (uz ? s.slice(0, -uz.length) : s).replace(/^[.\s-]+|[.\s-]+$/g, "");
  return `${(govde || "dosya").slice(0, Math.max(10, azami - uz.length))}${uz}`;
}
export const guvenliAd = (s) => dosyaAdiTemiz(s, 80).replace(/\.[A-Za-z0-9]{1,8}$/, "") || "adsiz";
/** ZIP içinde aynı ad çakışırsa "(2)" ekler. */
export function benzersizAd(ad, kullanilan) {
  const m = /(\.[A-Za-z0-9]{1,8})$/.exec(ad), uz = m ? m[1] : "", govde = uz ? ad.slice(0, -uz.length) : ad;
  let aday = ad, n = 2;
  while (kullanilan.has(aday.toLowerCase())) aday = `${govde} (${n++})${uz}`;
  kullanilan.add(aday.toLowerCase()); return aday;
}
export const indirYap = (blob, ad) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = ad; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
export const orijinalAd = (d) => dosyaAdiTemiz(d.orijinal || d.ad);

/* ------------------------------ bilgi metinleri ------------------------------ */
export function kayitSatirlari(o, klasorAd) {
  const tur = BELGE_TURLERI[o.tur] || BELGE_TURLERI.diger || { ad: "", ikon: "" };
  const s = [["Başlık", o.baslik], ["Tür", tur.ad], ["Kurum", o.kurum], ["Klasör", klasorAd], ["Tarih", o.tarih ? tarihYaz(o.tarih) : ""],
    ["Geçerlilik sonu", o.sure_dolmaz ? "Süresi dolmaz" : (o.bitis ? tarihYaz(o.bitis) : "")], ["Yer", o.yer], ["Rol", o.rol], ["Doğrulama bağlantısı", o.baglanti],
    ["Görünürlük", o.gizli ? "Gizli (yalnızca ben)" : "Herkese açık"]];
  for (const k of o.kimlikler || []) s.push([k.ad || "Kimlik", k.deger]);
  if ((o.etiketler || []).length) s.push(["Etiketler", o.etiketler.map((e) => `#${e}`).join(" ")]);
  if (o.kisa) s.push(["Kısa açıklama", o.kisa]);
  if (o.detay) s.push(["Açıklama", o.detay]);
  if ((o.dosyalar || []).length) s.push(["Ekli dosyalar", o.dosyalar.map(orijinalAd).join(", ")]);
  return s.filter(([, v]) => v);
}
export const mdMetni = (o, kAd) => `# ${o.baslik || "Başlıksız"}\n\n${kayitSatirlari(o, kAd).filter(([a]) => a !== "Başlık").map(([a, v]) => (a === "Açıklama" ? `## ${a}\n\n${v}\n` : `- **${a}:** ${v}`)).join("\n")}\n`;
export const txtMetni = (o, kAd) => kayitSatirlari(o, kAd).map(([a, v]) => `${a}: ${v}`).join("\n") + "\n";

/* ------------------------------ gerçek PDF (pdfmake) ------------------------------ */
async function pdfBlobu(icerik, baslik) {
  const { kutuphaneYukle } = await import("../donusturucu/cdn.js");
  const pdfMake = await kutuphaneYukle("pdfmake");
  const dd = { info: { title: baslik, creator: "Profil" }, pageSize: "A4", pageMargins: [40, 48, 40, 48], defaultStyle: { fontSize: 10.5, lineHeight: 1.25 },
    styles: { b1: { fontSize: 18, bold: true, margin: [0, 0, 0, 6] }, b2: { fontSize: 12, bold: true, margin: [0, 10, 0, 4] }, ad: { bold: true, color: "#444" }, ust: { fontSize: 9, color: "#777" } },
    footer: (s, t) => ({ text: `${s} / ${t}`, alignment: "center", fontSize: 8, color: "#888", margin: [0, 12, 0, 0] }), content: icerik };
  return new Promise((coz, red) => { try { pdfMake.createPdf(dd).getBlob(coz); } catch (h) { red(h); } });
}
const kayitBlogu = (o, kAd, baslikStili = "b1") => [
  { text: o.baslik || "Başlıksız", style: baslikStili },
  { table: { widths: [110, "*"], body: kayitSatirlari(o, kAd).filter(([a]) => a !== "Başlık").map(([a, v]) => [{ text: a, style: "ad" }, { text: String(v) }]) }, layout: "lightHorizontalLines" },
];
/** Tek belge bilgi formu → gerçek PDF. */
export const bilgiPdf = (o, kAd) => pdfBlobu([...kayitBlogu(o, kAd), { text: `Oluşturma: ${new Date().toLocaleDateString("tr-TR")}`, style: "ust", margin: [0, 14, 0, 0] }], o.baslik || "Belge");
/** Birden çok belge → tek PDF (kurumlara göndermek için liste). */
export const listePdf = (ogeler, kAd, baslik = "Belge listesi") => pdfBlobu([
  { text: baslik, style: "b1" }, { text: `${ogeler.length} kayıt · ${new Date().toLocaleDateString("tr-TR")}`, style: "ust", margin: [0, 0, 0, 8] },
  ...ogeler.flatMap((o, i) => [...kayitBlogu(o, kAd(o.klasor), "b2"), ...(i < ogeler.length - 1 ? [{ text: "", margin: [0, 6, 0, 6] }] : [])])], baslik);

/* ------------------------------ dosya alma ------------------------------ */
export async function dosyaBlobu(o, d) {
  const url = await dosyaUrlCoz(o, d, { indir: true });
  const r = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
  if (!r.ok) throw new Error(`“${orijinalAd(d)}” alınamadı (HTTP ${r.status}). R2 CORS'ta GET izni gerekir.`);
  return r.blob();
}

/* ------------------------------ ortak pencere ------------------------------ */
/** Basit modal: Esc/dışarı tıklama kapatır. Dönen: { kok, kapat }. */
export function pencereAc(baslik, govde, { genis = false } = {}) {
  const onceki = document.activeElement;
  const kapatBtn = el("button", { type: "button", class: "pf-kapak-btn pf-dlg-kapat", "aria-label": "Kapat", text: "✕" });
  const kutu = el("div", { class: `pf-dlg${genis ? " pf-dlg-genis" : ""}`, role: "dialog", "aria-modal": "true", "aria-label": baslik },
    el("div", { class: "pf-dlg-ust" }, el("h3", { text: baslik }), kapatBtn), govde);
  const kaplama = el("div", { class: "pf-dlg-arka" }, kutu);
  let kapali = false;
  const tus = (e) => { if (e.key === "Escape") { e.stopPropagation(); kapat(); } };
  function kapat() { if (kapali) return; kapali = true; document.removeEventListener("keydown", tus, true); kaplama.remove(); try { onceki?.focus?.(); } catch { /* yoksay */ } }
  kapatBtn.addEventListener("click", kapat);
  kaplama.addEventListener("mousedown", (e) => { if (e.target === kaplama) kapat(); });
  document.addEventListener("keydown", tus, true);
  document.body.append(kaplama); kapatBtn.focus();
  return { kok: kutu, kapat };
}

const secim = (metin, ipucu, varsayilan, degisti) => {
  const g = el("input", { type: "checkbox", class: "pf-dlg-kutu" }); g.checked = !!varsayilan; g.addEventListener("change", degisti);
  return { g, etiket: el("label", { class: "pf-dlg-sec" }, g, el("span", { class: "pf-dlg-sec-metin" }, el("strong", { text: metin }), ipucu ? el("small", { text: ipucu }) : null)) };
};

/** TEK "İndir" penceresi: ne ineceğini listeler, onayla → indirir. ctx.klasorAd: (id)=>ad */
export function belgeIndirDialogu(o, ctx = {}) {
  const kAd = (id) => ctx.klasorAd?.(id) || "";
  const dosyalar = o.dosyalar || [], ad = guvenliAd(o.baslik);
  const ozet = el("p", { class: "pf-dlg-ozet", role: "status" }), durum = el("p", { class: "pf-dlg-durum", role: "status" }); durum.hidden = true;
  const guncelle = () => {
    const parcalar = secimler();
    const adet = parcalar.bilgi.length + parcalar.dosya.length;
    const boyut = parcalar.dosya.reduce((n, d) => n + (Number(d.boyut) || 0), 0);
    indirBtn.disabled = !adet;
    ozet.replaceChildren(el("strong", { text: adet ? "İnecekler: " : "Hiçbir şey seçilmedi." }),
      adet ? document.createTextNode(`${[...parcalar.bilgi.map((b) => b.ad), ...parcalar.dosya.map(orijinalAd)].join(", ")} — ${adet === 1 ? "doğrudan dosya olarak" : `tek ZIP (${ad}.zip)`}${boyut ? ` · yaklaşık ${boyutYaz(boyut)}` : ""}`) : null);
  };
  const bilgiTanim = [
    { id: "pdf", ad: `${ad} - Bilgi.pdf`, etiket: "PDF — bilgi formu", ipucu: "Önerilen: kurumlara göndermek için", varsayilan: true, uret: () => bilgiPdf(o, kAd(o.klasor)), mime: "application/pdf" },
    { id: "md", ad: `${ad} - Bilgi.md`, etiket: "Markdown (.md)", varsayilan: false, uret: async () => new Blob([mdMetni(o, kAd(o.klasor))], { type: "text/markdown" }) },
    { id: "txt", ad: `${ad} - Bilgi.txt`, etiket: "Düz metin (.txt)", varsayilan: false, uret: async () => new Blob([txtMetni(o, kAd(o.klasor))], { type: "text/plain" }) },
    { id: "json", ad: `${ad} - Bilgi.json`, etiket: "JSON (.json)", ipucu: "Yeniden içe aktarmak için", varsayilan: false, uret: async () => new Blob([JSON.stringify(o, null, 2)], { type: "application/json" }) },
  ].map((b) => ({ ...b, ...secim(b.etiket, b.ipucu, b.varsayilan, guncelle) }));
  const dosyaSecimleri = dosyalar.map((d) => ({ d, ...secim(orijinalAd(d), boyutYaz(d.boyut), true, guncelle) }));
  const secimler = () => ({ bilgi: bilgiTanim.filter((b) => b.g.checked), dosya: dosyaSecimleri.filter((x) => x.g.checked).map((x) => x.d) });

  const tumDosya = dosyalar.length > 1 ? el("button", { type: "button", class: "pf-btn pf-btn-kucuk", text: "Tümünü seç / kaldır" }) : null;
  tumDosya?.addEventListener("click", () => { const hepsi = dosyaSecimleri.every((x) => x.g.checked); dosyaSecimleri.forEach((x) => { x.g.checked = !hepsi; }); guncelle(); });
  const vazgec = el("button", { type: "button", class: "pf-btn", text: "Vazgeç" });
  const indirBtn = el("button", { type: "button", class: "pf-btn pf-btn-birincil", text: "⬇ İndir" });
  const govde = el("div", { class: "pf-dlg-govde" },
    el("section", { class: "pf-dlg-bolum" }, el("h4", { text: "Bilgi formu" }), el("div", { class: "pf-dlg-liste" }, bilgiTanim.map((b) => b.etiket))),
    dosyalar.length ? el("section", { class: "pf-dlg-bolum" }, el("div", { class: "pf-dlg-bolum-ust" }, el("h4", { text: `Ekli dosyalar (${dosyalar.length})` }), tumDosya), el("div", { class: "pf-dlg-liste" }, dosyaSecimleri.map((x) => x.etiket))) : el("p", { class: "pf-not", text: "Bu belgede ekli dosya yok; yalnızca bilgi formu inebilir." }),
    ozet, durum, el("div", { class: "pf-dlg-eylem" }, vazgec, indirBtn));
  const p = pencereAc(`İndir: ${o.baslik || "Başlıksız"}`, govde);
  vazgec.addEventListener("click", p.kapat);
  let mesgul = false;
  indirBtn.addEventListener("click", async () => {
    if (mesgul) return; mesgul = true; indirBtn.disabled = vazgec.disabled = true;
    durum.hidden = false; durum.classList.remove("pf-dlg-hata");
    try {
      const { bilgi, dosya } = secimler(), kullanilan = new Set();
      const ogeler = [];
      for (const b of bilgi) { durum.textContent = `${b.ad} hazırlanıyor…`; ogeler.push({ yol: b.ad, blob: await b.uret() }); }
      for (const d of dosya) { durum.textContent = `${orijinalAd(d)} alınıyor…`; ogeler.push({ yol: `Dosyalar/${orijinalAd(d)}`, blob: await dosyaBlobu(o, d) }); }
      if (ogeler.length === 1) indirYap(ogeler[0].blob, ogeler[0].yol.replace(/^Dosyalar\//, ""));
      else {
        durum.textContent = "ZIP hazırlanıyor…";
        const { kutuphaneYukle } = await import("../donusturucu/cdn.js");
        const z = new (await kutuphaneYukle("jszip"))();
        for (const e of ogeler) z.file(e.yol.startsWith("Dosyalar/") ? `Dosyalar/${benzersizAd(e.yol.slice(9), kullanilan)}` : e.yol, e.blob);
        indirYap(await z.generateAsync({ type: "blob", compression: "DEFLATE" }), `${ad}.zip`);
      }
      durum.textContent = "✔ İndirme başladı. Bu pencereyi kapatabilirsin.";
    } catch (h) { durum.classList.add("pf-dlg-hata"); durum.textContent = `⚠ ${h?.message || h}`; }
    finally { mesgul = false; vazgec.disabled = false; vazgec.textContent = "Kapat"; indirBtn.disabled = false; guncelle(); }
  });
  guncelle();
  return p;
}
