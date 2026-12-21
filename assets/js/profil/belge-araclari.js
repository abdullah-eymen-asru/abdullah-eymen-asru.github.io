// Profil › Belge araçları (yalnızca Site Sahibi + yetkili yönetici; panel zaten profil_yetkili ile korunur):
//  • R2 klasör yöneticisi: belge klasörlerini gör, dosya sil, boş alt klasör aç, yetim klasörleri temizle.
//  • İndirme: tek kayıt → yazdırılabilir PDF (açıklamalarla) / Markdown / JSON / TXT; hepsi → ZIP (klasör düzeniyle) ya da tek birleşik PDF.
// CSP uyumlu: innerHTML / satır içi stil yok. Dosyalar worker'dan kısa ömürlü imzalı adresle alınır.
import { worker, el } from "../r2-arsiv/ortak.js";
import { supabase } from "../core/supabase-client.js";
import { kutuphaneYukle } from "../donusturucu/cdn.js";
import { pdfLibAl } from "../donusturucu/pdf-yukle.js";
import { onayIste } from "../github-yonetim/onay-penceresi.js";
import { BELGE_TURLERI, boyutYaz, tarihYaz } from "./ortak.js";

const btn = (metin, sinif, tikla, oz = {}) => { const b = el("button", `pf-btn ${sinif || ""}`.trim(), metin); b.type = "button"; for (const [k, v] of Object.entries(oz)) b.setAttribute(k, v); b.addEventListener("click", tikla); return b; };
const guvenliAd = (s) => String(s || "adsiz").normalize("NFKD").replace(/[^\p{L}\p{N}._ -]+/gu, "").trim().slice(0, 80) || "adsiz";
const indirYap = (blob, ad) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = ad; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); };

/* ------------------------------ kayıt → metin biçimleri ------------------------------ */
function kayitSatirlari(o, klasorAd) {
  const tur = BELGE_TURLERI[o.tur] || BELGE_TURLERI.diger || { ad: "", ikon: "" };
  const s = [["Başlık", o.baslik], ["Tür", tur.ad], ["Kurum", o.kurum], ["Klasör", klasorAd], ["Tarih", o.tarih ? tarihYaz(o.tarih) : ""],
    ["Geçerlilik sonu", o.sure_dolmaz ? "Süresi dolmaz" : (o.bitis ? tarihYaz(o.bitis) : "")], ["Yer", o.yer], ["Rol", o.rol], ["Doğrulama bağlantısı", o.baglanti],
    ["Görünürlük", o.gizli ? "Gizli (yalnızca ben)" : "Herkese açık"]];
  for (const k of o.kimlikler || []) s.push([k.ad || "Kimlik", k.deger]);
  if (o.kisa) s.push(["Kısa açıklama", o.kisa]);
  if (o.detay) s.push(["Açıklama", o.detay]);
  if ((o.dosyalar || []).length) s.push(["Dosyalar", o.dosyalar.map((d) => d.orijinal || d.ad).join(", ")]);
  return s.filter(([, v]) => v);
}
const mdMetni = (o, kAd) => `# ${o.baslik || "Başlıksız"}\n\n${kayitSatirlari(o, kAd).filter(([a]) => a !== "Başlık").map(([a, v]) => (a === "Açıklama" ? `## ${a}\n\n${v}\n` : `- **${a}:** ${v}`)).join("\n")}\n`;
const txtMetni = (o, kAd) => kayitSatirlari(o, kAd).map(([a, v]) => `${a}: ${v}`).join("\n") + "\n";

/** Yazdırılabilir sayfa (tarayıcının "PDF olarak kaydet"i): Türkçe karakter sorunu olmaz. */
function yazdirSayfasi(kayitlar, klasorAdi) {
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

/* ------------------------------ dosya alma ------------------------------ */
async function dosyaBlob(kayit, d) {
  const { url } = await worker("/profil/indir", { alan: "profil", kayit, ad: d.ad, satir_ici: false });
  const r = await fetch(url);
  if (!r.ok) throw new Error(`“${d.orijinal || d.ad}” alınamadı (${r.status}). R2 CORS'unda GET izni gerekir.`);
  return r.blob();
}

export function kayitIndirMenusu(o, durum, bildir) {
  const kAd = (id) => durum.bolumler.belgeler.klasorler.find((k) => k.id === id)?.ad || "";
  const kap = el("details", "pf-indir-menu"), ozet = el("summary", "pf-btn pf-btn-kucuk", "⬇ İndir"); kap.append(ozet);
  const sat = el("div", "pf-indir-liste");
  const calis = (is) => async () => { try { bildir("Hazırlanıyor…"); await is(); bildir("Hazır."); } catch (h) { bildir(`⚠ ${h.message || h}`, true); } };
  const ad = guvenliAd(o.baslik);
  sat.append(
    btn("📄 PDF (açıklamalarla)", "pf-btn-kucuk", calis(async () => yazdirSayfasi([o], kAd))),
    btn("📝 Markdown (.md)", "pf-btn-kucuk", calis(async () => indirYap(new Blob([mdMetni(o, kAd(o.klasor))], { type: "text/markdown" }), `${ad}.md`))),
    btn("🧾 Düz metin (.txt)", "pf-btn-kucuk", calis(async () => indirYap(new Blob([txtMetni(o, kAd(o.klasor))], { type: "text/plain" }), `${ad}.txt`))),
    btn("🧩 JSON (.json)", "pf-btn-kucuk", calis(async () => indirYap(new Blob([JSON.stringify(o, null, 2)], { type: "application/json" }), `${ad}.json`))),
    ...((o.dosyalar || []).length ? [btn("📦 Dosyalarıyla ZIP", "pf-btn-kucuk", calis(async () => {
      const JSZip = await kutuphaneYukle("jszip"), z = new JSZip();
      z.file("bilgi.md", mdMetni(o, kAd(o.klasor))); z.file("bilgi.json", JSON.stringify(o, null, 2));
      for (const d of o.dosyalar) z.file(`dosyalar/${guvenliAd(d.orijinal || d.ad)}`, await dosyaBlob(o.id, d));
      indirYap(await z.generateAsync({ type: "blob", compression: "DEFLATE" }), `${ad}.zip`);
    }))] : []));
  kap.append(sat); return kap;
}

/* ------------------------------ toplu indirme + klasör yöneticisi paneli ------------------------------ */
export function belgeAraclariPaneli(durum, bildir, yenile) {
  const kap = el("section", "pf-y-grup pf-araclar"); kap.append(el("h4", "", "📦 İndirme ve R2 klasörleri"));
  const ogeler = () => durum.bolumler.belgeler.ogeler, kAd = (id) => durum.bolumler.belgeler.klasorler.find((k) => k.id === id)?.ad || "";
  const calis = (is) => async () => { try { bildir("Hazırlanıyor… (dosya sayısına göre sürebilir)"); await is(); bildir("Hazır."); } catch (h) { bildir(`⚠ ${h.message || h}`, true); } };
  kap.append(el("p", "pf-not", "Yalnızca Site Sahibi ve yetkili yönetici görür. Tüm indirmeler tarayıcıda hazırlanır."));
  const sat = el("div", "pf-y-eylem");
  sat.append(
    btn("🗂 Hepsi ZIP (klasörlere göre)", "", calis(async () => {
      const JSZip = await kutuphaneYukle("jszip"), z = new JSZip();
      for (const o of ogeler()) {
        const yol = `${guvenliAd(kAd(o.klasor) || "Klasörsüz")}/${guvenliAd(o.baslik)}-${o.id.slice(-4)}`;
        z.file(`${yol}/bilgi.md`, mdMetni(o, kAd(o.klasor))); z.file(`${yol}/bilgi.json`, JSON.stringify(o, null, 2));
        for (const d of o.dosyalar || []) z.file(`${yol}/${guvenliAd(d.orijinal || d.ad)}`, await dosyaBlob(o.id, d));
      }
      indirYap(await z.generateAsync({ type: "blob", compression: "DEFLATE" }), `profil-belgeleri-${new Date().toISOString().slice(0, 10)}.zip`);
    })),
    btn("💾 Profil yedeği (veri + dosyalar, ZIP)", "pf-btn-birincil", calis(async () => {
      const JSZip = await kutuphaneYukle("jszip"), z = new JSZip();
      const [a, k] = await Promise.all([supabase.from("profil_ayar").select("*").eq("id", 1).maybeSingle(), supabase.from("profil_kayitlari").select("*").limit(5000)]);
      if (a.error || k.error) throw new Error((a.error || k.error).message);
      z.file("_veri/profil_ayar.json", JSON.stringify(a.data, null, 2)); z.file("_veri/profil_kayitlari.json", JSON.stringify(k.data, null, 2));
      z.file("OKU-BENI.txt", "Profil yedeği: _veri/ Supabase tablolarının dökümüdür (profil_ayar, profil_kayitlari); dosyalar/ R2'deki belge dosyalarıdır.\n");
      for (const o of ogeler()) for (const d of o.dosyalar || []) z.file(`dosyalar/${o.id}/${guvenliAd(d.orijinal || d.ad)}`, await dosyaBlob(o.id, d));
      indirYap(await z.generateAsync({ type: "blob", compression: "DEFLATE" }), `profil-yedegi-${new Date().toISOString().slice(0, 10)}.zip`);
    })),
    btn("📄 Hepsi tek PDF (açıklamalar)", "", calis(async () => yazdirSayfasi(ogeler(), kAd))),
    btn("📚 Tüm PDF dosyalarını birleştir", "", calis(async () => {
      const { PDFDocument } = await pdfLibAl(), son = await PDFDocument.create({ updateMetadata: false });
      let n = 0;
      for (const o of ogeler()) for (const d of o.dosyalar || []) {
        if (!/\.pdf$/i.test(d.ad)) continue;
        const kaynak = await PDFDocument.load(await (await dosyaBlob(o.id, d)).arrayBuffer(), { ignoreEncryption: true });
        (await son.copyPages(kaynak, kaynak.getPageIndices())).forEach((s) => son.addPage(s)); n++;
      }
      if (!n) throw new Error("Birleştirilecek PDF dosyası yok.");
      indirYap(new Blob([await son.save()], { type: "application/pdf" }), "profil-belgeleri-birlesik.pdf");
    })),
  );
  kap.append(sat);

  /* R2 klasör yöneticisi */
  const liste = el("div", "pf-r2-liste"), yukleBtn = btn("🔄 R2 klasörlerini yükle", "", async () => {
    liste.replaceChildren(el("p", "pf-not", "Yükleniyor…"));
    try { ciz((await worker("/profil/klasorler", {})).klasorler || []); } catch (h) { liste.replaceChildren(el("p", "pf-not", `⚠ ${h.message || h}`)); }
  });
  const ciz = (klasorler) => {
    liste.replaceChildren();
    if (!klasorler.length) { liste.append(el("p", "pf-not", "R2'de profil belge klasörü yok.")); return; }
    for (const k of klasorler.sort((a, b) => a.kayit.localeCompare(b.kayit))) {
      const oge = ogeler().find((o) => o.id === k.kayit), yetim = !oge;
      const kutu = el("details", "pf-r2-klasor"), ozet = el("summary", "", `${yetim ? "⚠ Yetim klasör" : "📁"} ${oge?.baslik || k.kayit} · ${k.dosyalar.length} dosya`);
      kutu.append(ozet);
      for (const d of k.dosyalar) {
        const s = el("div", "pf-r2-dosya", `${d.gorunurluk === "public" ? "🌐" : "🔒"} ${d.ad} · ${boyutYaz(d.boyut)}${d.eski_duzen ? " · eski düzen" : ""}`);
        s.append(btn("🗑", "pf-btn-kucuk", async () => {
          if (!(await onayIste({ baslik: "Dosya R2'den silinsin mi?", tehlikeli: true, onayMetin: "Evet, sil", ozet: `${d.anahtar} kalıcı silinir.`, not: "Kayıtta bu dosya hâlâ listeliyse kayıttan da kaldır." }))) return;
          try { await worker("/profil/anahtar-sil", { anahtar: d.anahtar }); s.remove(); bildir("Silindi."); } catch (h) { bildir(`⚠ ${h.message || h}`, true); }
        }, { "aria-label": "Dosyayı sil" }));
        kutu.append(s);
      }
      const alt = el("input", "pf-y-girdi"); alt.type = "text"; alt.placeholder = "Yeni alt klasör (harf, rakam, - _)"; alt.maxLength = 40; alt.setAttribute("aria-label", "Yeni alt klasör adı");
      const sat2 = el("div", "pf-y-eylem"); sat2.append(alt, btn("📁 Alt klasör aç", "pf-btn-kucuk", async () => {
        const a = alt.value.trim(); if (!a) { alt.focus(); return; }
        try { await worker("/profil/alt-klasor", { kayit: k.kayit, alt: a }); alt.value = ""; bildir("Alt klasör oluşturuldu."); yukleBtn.click(); } catch (h) { bildir(`⚠ ${h.message || h}`, true); }
      }));
      if (yetim) sat2.append(btn("🧹 Yetim klasörü sil", "pf-btn-kucuk", async () => {
        if (!(await onayIste({ baslik: "Yetim klasör silinsin mi?", tehlikeli: true, onayMetin: "Evet, hepsini sil", ozet: `${k.kayit} altındaki ${k.dosyalar.length} dosya hiçbir kayda bağlı değil; kalıcı silinir.` }))) return;
        try { for (const d of k.dosyalar) await worker("/profil/anahtar-sil", { anahtar: d.anahtar }); bildir("Yetim klasör silindi."); yukleBtn.click(); } catch (h) { bildir(`⚠ ${h.message || h}`, true); }
      }));
      kutu.append(sat2); liste.append(kutu);
    }
  };
  kap.append(el("h4", "", "R2 klasör yöneticisi"), el("p", "pf-not", "Konum: kova › public|private › profil › belgeler › <kayıt> › dosyalar. Belge silinince klasörü de otomatik silinir; burada elle de yönetebilirsin."), yukleBtn, liste);
  return kap;
}
