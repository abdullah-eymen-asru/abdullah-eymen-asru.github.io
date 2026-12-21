// Profil › Belge araçları (yalnızca Site Sahibi + yetkili yönetici; panel zaten profil_yetkili ile korunur):
//  • R2 klasör yöneticisi: belge klasörlerini gör, dosya sil, boş alt klasör aç, yetim klasörleri temizle.
//  • İndirme: tek kayıt → yazdırılabilir PDF (açıklamalarla) / Markdown / JSON / TXT; hepsi → ZIP (klasör düzeniyle) ya da tek birleşik PDF.
// CSP uyumlu: innerHTML / satır içi stil yok. Dosyalar worker'dan kısa ömürlü imzalı adresle alınır.
import { worker, el } from "../r2-arsiv/ortak.js";
import { supabase } from "../core/supabase-client.js";
import { kutuphaneYukle } from "../donusturucu/cdn.js";
import { pdfLibAl } from "../donusturucu/pdf-yukle.js";
import { onayIste } from "../github-yonetim/onay-penceresi.js";
import { boyutYaz } from "./ortak.js";
import { guvenliAd, indirYap, mdMetni, txtMetni, yazdirSayfasi } from "./belge-disa-aktar.js";

const btn = (metin, sinif, tikla, oz = {}) => { const b = el("button", `pf-btn ${sinif || ""}`.trim(), metin); b.type = "button"; for (const [k, v] of Object.entries(oz)) b.setAttribute(k, v); b.addEventListener("click", tikla); return b; };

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

/** Tek dosyayı doğrudan indirir (R2 → imzalı adres → tarayıcı). */
export async function dosyaIndir(kayit, d) { indirYap(await dosyaBlob(kayit, d), guvenliAd(d.orijinal || d.ad)); }

/* ------------------------------ toplu indirme + klasör yöneticisi paneli ------------------------------ */
export function belgeAraclariPaneli(durum, bildir, yenile) {
  const kap = el("section", "pf-ar");
  const ogeler = () => durum.bolumler.belgeler.ogeler, kAd = (id) => durum.bolumler.belgeler.klasorler.find((k) => k.id === id)?.ad || "";
  const toplamDosya = () => ogeler().reduce((n, o) => n + (o.dosyalar || []).length, 0);
  const pdfSayisi = () => ogeler().reduce((n, o) => n + (o.dosyalar || []).filter((d) => /\.pdf$/i.test(d.ad)).length, 0);
  const durumSatiri = el("p", "pf-ar-durum", "");
  durumSatiri.setAttribute("role", "status"); durumSatiri.hidden = true;
  const yaz = (m, hata) => { durumSatiri.hidden = !m; durumSatiri.textContent = m || ""; durumSatiri.classList.toggle("pf-ar-hata", !!hata); };
  // Tek seferde bir indirme: çift tıklamada iki kez ZIP üretilmesin.
  let mesgul = false;
  const calis = (is, dugme) => async () => {
    if (mesgul) return; mesgul = true; kap.classList.add("pf-ar-mesgul"); dugme?.setAttribute("aria-busy", "true");
    try { yaz("Hazırlanıyor… (dosya sayısına göre sürebilir)"); await is(); yaz("✔ Hazır — indirme başladı."); bildir("Hazır."); }
    catch (h) { yaz(`⚠ ${h.message || h}`, true); bildir(`⚠ ${h.message || h}`, true); }
    finally { mesgul = false; kap.classList.remove("pf-ar-mesgul"); dugme?.removeAttribute("aria-busy"); }
  };
  const kutucuk = (ikon, baslik, alt, is, ek = "") => {
    const b = el("button", `pf-ar-kutucuk ${ek}`.trim()); b.type = "button";
    b.append(el("span", "pf-ar-ikon", ikon), el("span", "pf-ar-metin", ""));
    b.lastChild.append(el("strong", "", baslik), el("small", "", alt));
    b.addEventListener("click", calis(is, b)); return b;
  };

  const ust = el("div", "pf-ar-ust");
  ust.append(el("h4", "", "İndir ve yedekle"), el("span", "pf-ar-rozet", `${ogeler().length} kayıt · ${toplamDosya()} dosya`));
  kap.append(ust, el("p", "pf-not pf-ar-aciklama", "Yalnızca Site Sahibi ve yetkili yönetici görür. Her şey tarayıcında hazırlanır; sunucuya ek yük binmez."));

  const izgara = el("div", "pf-ar-izgara");
  izgara.append(
    kutucuk("🗂", "ZIP — klasörlere göre", "Her belge: bilgi.md + bilgi.json + dosyaları", async () => {
      if (!ogeler().length) throw new Error("İndirilecek kayıt yok.");
      const JSZip = await kutuphaneYukle("jszip"), z = new JSZip();
      for (const o of ogeler()) {
        const yol = `${guvenliAd(kAd(o.klasor) || "Klasörsüz")}/${guvenliAd(o.baslik)}-${o.id.slice(-4)}`;
        z.file(`${yol}/bilgi.md`, mdMetni(o, kAd(o.klasor))); z.file(`${yol}/bilgi.json`, JSON.stringify(o, null, 2));
        for (const d of o.dosyalar || []) z.file(`${yol}/${guvenliAd(d.orijinal || d.ad)}`, await dosyaBlob(o.id, d));
      }
      indirYap(await z.generateAsync({ type: "blob", compression: "DEFLATE" }), `profil-belgeleri-${new Date().toISOString().slice(0, 10)}.zip`);
    }),
    kutucuk("💾", "Tam yedek", "Veritabanı dökümü + tüm R2 dosyaları (ZIP)", async () => {
      const JSZip = await kutuphaneYukle("jszip"), z = new JSZip();
      const [a, k] = await Promise.all([supabase.from("profil_ayar").select("*").eq("id", 1).maybeSingle(), supabase.from("profil_kayitlari").select("*").limit(5000)]);
      if (a.error || k.error) throw new Error((a.error || k.error).message);
      z.file("_veri/profil_ayar.json", JSON.stringify(a.data, null, 2)); z.file("_veri/profil_kayitlari.json", JSON.stringify(k.data, null, 2));
      z.file("_veri/herkese_acik_kayitlar.json", JSON.stringify(ogeler(), null, 2));
      z.file("OKU-BENI.txt", "Profil yedeği: _veri/ Supabase tablolarının dökümüdür (profil_ayar, profil_kayitlari); dosyalar/ R2'deki belge dosyalarıdır.\n");
      for (const o of ogeler()) for (const d of o.dosyalar || []) z.file(`dosyalar/${o.id}/${guvenliAd(d.orijinal || d.ad)}`, await dosyaBlob(o.id, d));
      indirYap(await z.generateAsync({ type: "blob", compression: "DEFLATE" }), `profil-yedegi-${new Date().toISOString().slice(0, 10)}.zip`);
    }, "pf-ar-vurgulu"),
    kutucuk("📄", "Tek PDF — açıklamalar", "Tüm kayıtların bilgi sayfası (yazdır → PDF)", async () => { if (!ogeler().length) throw new Error("İndirilecek kayıt yok."); yazdirSayfasi(ogeler(), kAd); }),
    kutucuk("📚", "PDF dosyalarını birleştir", `${pdfSayisi()} PDF dosyası tek PDF'e`, async () => {
      const { PDFDocument } = await pdfLibAl(), son = await PDFDocument.create({ updateMetadata: false });
      let n = 0;
      for (const o of ogeler()) for (const d of o.dosyalar || []) {
        if (!/\.pdf$/i.test(d.ad)) continue;
        const kaynak = await PDFDocument.load(await (await dosyaBlob(o.id, d)).arrayBuffer(), { ignoreEncryption: true });
        (await son.copyPages(kaynak, kaynak.getPageIndices())).forEach((sf) => son.addPage(sf)); n++;
      }
      if (!n) throw new Error("Birleştirilecek PDF dosyası yok.");
      indirYap(new Blob([await son.save()], { type: "application/pdf" }), "profil-belgeleri-birlesik.pdf");
    }),
  );
  kap.append(izgara, durumSatiri);

  /* R2 klasör yöneticisi: açılınca otomatik yüklenir; dosya başına indir/sil, klasör başına ZIP */
  const liste = el("div", "pf-r2-liste");
  const detay = el("details", "pf-ar-detay"), ozet = el("summary", "", "R2 klasör yöneticisi");
  const konum = el("p", "pf-not", "Konum: kova › public|private › profil › belgeler › <kayıt> › dosyalar. Belge silinince klasörü de otomatik silinir.");
  const yenileBtn = btn("🔄 Yenile", "pf-btn-kucuk", () => yukle());
  detay.append(ozet, konum, yenileBtn, liste);
  let yuklendi = false;
  async function yukle() {
    liste.replaceChildren(el("p", "pf-not", "Yükleniyor…"));
    try { ciz((await worker("/profil/klasorler", {})).klasorler || []); yuklendi = true; } catch (h) { liste.replaceChildren(el("p", "pf-not pf-ar-hata", `⚠ ${h.message || h}`)); }
  }
  detay.addEventListener("toggle", () => { if (detay.open && !yuklendi) yukle(); });
  const ciz = (klasorler) => {
    liste.replaceChildren();
    if (!klasorler.length) { liste.append(el("p", "pf-not", "R2'de profil belge klasörü yok.")); return; }
    for (const k of klasorler.sort((a, b) => a.kayit.localeCompare(b.kayit))) {
      const oge = ogeler().find((o) => o.id === k.kayit), yetim = !oge;
      const kutu = el("details", "pf-r2-klasor"), ozt = el("summary", "", `${yetim ? "⚠ Yetim klasör" : "📁"} ${oge?.baslik || k.kayit} · ${k.dosyalar.length} dosya`);
      kutu.append(ozt);
      for (const d of k.dosyalar) {
        const s = el("div", "pf-r2-dosya"); s.append(el("span", "pf-r2-ad", `${d.gorunurluk === "public" ? "🌐" : "🔒"} ${d.ad}`), el("small", "pf-not", `${boyutYaz(d.boyut)}${d.eski_duzen ? " · eski düzen" : ""}`));
        const adCoz = (d.ad || "").split("/").pop();
        s.append(btn("⬇", "pf-btn-kucuk", async () => { try { await dosyaIndir(k.kayit, { ad: adCoz, orijinal: adCoz }); } catch (h) { bildir(`⚠ ${h.message || h}`, true); } }, { "aria-label": `${d.ad} dosyasını indir`, title: "İndir" }));
        s.append(btn("🗑", "pf-btn-kucuk", async () => {
          if (!(await onayIste({ baslik: "Dosya R2'den silinsin mi?", tehlikeli: true, onayMetin: "Evet, sil", ozet: [`− ${d.anahtar} kalıcı silinir`], not: "Kayıtta bu dosya hâlâ listeliyse kayıttan da kaldır." }))) return;
          try { await worker("/profil/anahtar-sil", { anahtar: d.anahtar }); s.remove(); bildir("Silindi."); } catch (h) { bildir(`⚠ ${h.message || h}`, true); }
        }, { "aria-label": "Dosyayı sil", title: "Sil" }));
        kutu.append(s);
      }
      const alt = el("input", "pf-y-girdi"); alt.type = "text"; alt.placeholder = "Yeni alt klasör (harf, rakam, - _)"; alt.maxLength = 40; alt.setAttribute("aria-label", "Yeni alt klasör adı");
      const sat2 = el("div", "pf-ar-satir"); sat2.append(alt, btn("📁 Alt klasör aç", "pf-btn-kucuk", async () => {
        const a2 = alt.value.trim(); if (!a2) { alt.focus(); return; }
        try { await worker("/profil/alt-klasor", { kayit: k.kayit, alt: a2 }); alt.value = ""; bildir("Alt klasör oluşturuldu."); yukle(); } catch (h) { bildir(`⚠ ${h.message || h}`, true); }
      }));
      if (yetim) sat2.append(btn("🧹 Yetim klasörü sil", "pf-btn-kucuk", async () => {
        if (!(await onayIste({ baslik: "Yetim klasör silinsin mi?", tehlikeli: true, onayMetin: "Evet, hepsini sil", ozet: [`− ${k.kayit} altındaki ${k.dosyalar.length} dosya hiçbir kayda bağlı değil; kalıcı silinir.`] }))) return;
        try { for (const d of k.dosyalar) await worker("/profil/anahtar-sil", { anahtar: d.anahtar }); bildir("Yetim klasör silindi."); yukle(); } catch (h) { bildir(`⚠ ${h.message || h}`, true); }
      }));
      kutu.append(sat2); liste.append(kutu);
    }
  };
  kap.append(detay);
  return kap;
}
