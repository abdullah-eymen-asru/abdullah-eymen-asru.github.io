// Tek belge için dışa aktarma (ayrıntı penceresinde herkes — herkese açık kayıt — ve panelde yönetici kullanır).
// Hafif modül: yönetici araçlarını (worker, supabase) İÇE AKTARMAZ; ZIP kütüphanesi yalnızca ZIP istenince yüklenir.
// CSP uyumlu: innerHTML / satır içi stil yok.
import { el, BELGE_TURLERI, tarihYaz, dosyaUrlCoz } from "./ortak.js";

export const guvenliAd = (s) => String(s || "adsiz").normalize("NFKD").replace(/[^\p{L}\p{N}._ -]+/gu, "").trim().slice(0, 80) || "adsiz";
export const indirYap = (blob, ad) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = ad; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); };

export function kayitSatirlari(o, klasorAd) {
  const tur = BELGE_TURLERI[o.tur] || BELGE_TURLERI.diger || { ad: "", ikon: "" };
  const s = [["Başlık", o.baslik], ["Tür", tur.ad], ["Kurum", o.kurum], ["Klasör", klasorAd], ["Tarih", o.tarih ? tarihYaz(o.tarih) : ""],
    ["Geçerlilik sonu", o.sure_dolmaz ? "Süresi dolmaz" : (o.bitis ? tarihYaz(o.bitis) : "")], ["Yer", o.yer], ["Rol", o.rol], ["Doğrulama bağlantısı", o.baglanti],
    ["Görünürlük", o.gizli ? "Gizli (yalnızca ben)" : "Herkese açık"]];
  for (const k of o.kimlikler || []) s.push([k.ad || "Kimlik", k.deger]);
  if ((o.etiketler || []).length) s.push(["Etiketler", o.etiketler.map((e) => `#${e}`).join(" ")]);
  if (o.kisa) s.push(["Kısa açıklama", o.kisa]);
  if (o.detay) s.push(["Açıklama", o.detay]);
  if ((o.dosyalar || []).length) s.push(["Dosyalar", o.dosyalar.map((d) => d.orijinal || d.ad).join(", ")]);
  return s.filter(([, v]) => v);
}
export const mdMetni = (o, kAd) => `# ${o.baslik || "Başlıksız"}\n\n${kayitSatirlari(o, kAd).filter(([a]) => a !== "Başlık").map(([a, v]) => (a === "Açıklama" ? `## ${a}\n\n${v}\n` : `- **${a}:** ${v}`)).join("\n")}\n`;
export const txtMetni = (o, kAd) => kayitSatirlari(o, kAd).map(([a, v]) => `${a}: ${v}`).join("\n") + "\n";

/** Yazdırılabilir sayfa (tarayıcının "PDF olarak kaydet"i): Türkçe karakter sorunu olmaz. */
export function yazdirSayfasi(kayitlar, klasorAdi) {
  const w = window.open("", "_blank");
  if (!w) throw new Error("Açılır pencere engellendi; bu site için izin ver ve tekrar dene.");
  const d = w.document; d.title = kayitlar.length === 1 ? (kayitlar[0].baslik || "Belge") : "Profil belgeleri";
  const st = d.createElement("style"); st.textContent = "body{font:14px/1.5 system-ui,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0 0 6px}article{page-break-inside:avoid;border-bottom:1px solid #ccc;padding:14px 0}dl{display:grid;grid-template-columns:11rem 1fr;gap:4px 12px;margin:8px 0}dt{font-weight:600}dd{margin:0;white-space:pre-wrap}"; d.head.append(st);
  for (const o of kayitlar) {
    const a = d.createElement("article"), h = d.createElement("h1"); h.textContent = o.baslik || "Başlıksız"; a.append(h);
    const dl = d.createElement("dl");
    for (const [ad, v] of kayitSatirlari(o, klasorAdi(o.klasor)).filter(([x]) => x !== "Başlık")) { const dt = d.createElement("dt"); dt.textContent = ad; const dd = d.createElement("dd"); dd.textContent = v; dl.append(dt, dd); }
    a.append(dl); d.body.append(a);
  }
  setTimeout(() => { try { w.focus(); w.print(); } catch { /* kullanıcı elle yazdırır */ } }, 400);
}

async function dosyaBlobu(o, d) {
  const url = await dosyaUrlCoz(o, d, { indir: true });
  const r = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
  if (!r.ok) throw new Error(`“${d.orijinal || d.ad}” alınamadı (${r.status}).`);
  return r.blob();
}

/** Kompakt "Bu belgeyi dışa aktar" şeridi: PDF · MD · TXT · JSON · (dosya varsa) ZIP. ctx.klasorAd: (id)=>ad. */
export function belgeDisaAktarBolumu(o, ctx = {}) {
  const kAd = (id) => ctx.klasorAd?.(id) || "";
  const ad = guvenliAd(o.baslik), durum = el("p", { class: "pf-not pf-da-durum", role: "status" }); durum.hidden = true;
  let mesgul = false;
  const dugme = (etiket, is, ipucu) => {
    const b = el("button", { type: "button", class: "pf-btn pf-btn-kucuk", text: etiket, title: ipucu || "" });
    b.addEventListener("click", async () => {
      if (mesgul) return; mesgul = true; b.disabled = true; durum.hidden = false; durum.classList.remove("pf-da-hata"); durum.textContent = "Hazırlanıyor…";
      try { await is(); durum.textContent = "✔ Hazır."; } catch (h) { durum.classList.add("pf-da-hata"); durum.textContent = `⚠ ${h?.message || h}`; }
      finally { mesgul = false; b.disabled = false; }
    });
    return b;
  };
  const dosyalar = o.dosyalar || [];
  const sirit = el("div", { class: "pf-da-sirit" },
    dugme("📄 PDF", async () => yazdirSayfasi([o], kAd), "Bilgi sayfası: yazdırma penceresinde «PDF olarak kaydet»"),
    dugme("📝 .md", async () => indirYap(new Blob([mdMetni(o, kAd(o.klasor))], { type: "text/markdown" }), `${ad}.md`)),
    dugme("🧾 .txt", async () => indirYap(new Blob([txtMetni(o, kAd(o.klasor))], { type: "text/plain" }), `${ad}.txt`)),
    dugme("🧩 .json", async () => indirYap(new Blob([JSON.stringify(o, null, 2)], { type: "application/json" }), `${ad}.json`)),
    dosyalar.length ? dugme(`📦 ZIP (${dosyalar.length} dosya)`, async () => {
      const { kutuphaneYukle } = await import("../donusturucu/cdn.js");
      const JSZip = await kutuphaneYukle("jszip"), z = new JSZip();
      z.file("bilgi.md", mdMetni(o, kAd(o.klasor))); z.file("bilgi.json", JSON.stringify(o, null, 2));
      for (const d of dosyalar) z.file(`dosyalar/${guvenliAd(d.orijinal || d.ad)}`, await dosyaBlobu(o, d));
      indirYap(await z.generateAsync({ type: "blob", compression: "DEFLATE" }), `${ad}.zip`);
    }, "Bilgi + tüm dosyalar") : null);
  return el("section", { class: "pf-bolum pf-da" }, el("h3", { text: "Bu belgeyi dışa aktar" }), sirit, durum);
}
