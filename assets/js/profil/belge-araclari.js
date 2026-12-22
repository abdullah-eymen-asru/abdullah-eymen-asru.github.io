// Profil › Ayarlar › DIŞA AKTAR / İÇE AKTAR + R2 klasör yöneticisi (yalnızca Site Sahibi + yetkili yönetici).
//  • Dışa aktar: ne ineceğini listeleyen onay penceresi → temiz klasör düzenli ZIP (PDF bilgi formları + orijinal dosyalar + geri yükleme verisi).
//  • İçe aktar: aynı ZIP → kayıtlar ve R2 dosyaları aynı kimliklerle yeniden oluşur (başka Supabase'te de çalışır; var olanlar atlanır).
// CSP uyumlu: innerHTML / satır içi stil yok. Dosyalar worker'dan kısa ömürlü imzalı adresle alınır.
import { worker, el as elr } from "../r2-arsiv/ortak.js";
import { onayIste } from "../github-yonetim/onay-penceresi.js";
import { boyutYaz, el } from "./ortak.js";
import { guvenliAd, indirYap, pencereAc } from "./belge-disa-aktar.js";
import { geriYukle, iceAktarOzeti, paketOzeti, paketiAc, paketiHazirla, zipYap } from "./yedek-paketi.js";

const btn = (metin, sinif, tikla, oz = {}) => { const b = elr("button", `pf-btn ${sinif || ""}`.trim(), metin); b.type = "button"; for (const [k, v] of Object.entries(oz)) b.setAttribute(k, v); b.addEventListener("click", tikla); return b; };

/* ------------------------------ dosya alma ------------------------------ */
async function dosyaBlob(kayit, d) {
  const { url } = await worker("/profil/indir", { alan: "profil", kayit, ad: d.ad, satir_ici: false });
  const r = await fetch(url);
  if (!r.ok) throw new Error(`“${d.orijinal || d.ad}” alınamadı (${r.status}). R2 CORS'unda GET izni gerekir.`);
  return r.blob();
}
/** Tek dosyayı doğrudan indirir (R2 → imzalı adres → tarayıcı). */
export async function dosyaIndir(kayit, d) { indirYap(await dosyaBlob(kayit, d), guvenliAd(d.orijinal || d.ad)); }

const secimSatiri = (metin, ipucu, varsayilan, degisti) => {
  const g = el("input", { type: "checkbox", class: "pf-dlg-kutu" }); g.checked = !!varsayilan; g.addEventListener("change", degisti || (() => {}));
  return { g, etiket: el("label", { class: "pf-dlg-sec" }, g, el("span", { class: "pf-dlg-sec-metin" }, el("strong", { text: metin }), ipucu ? el("small", { text: ipucu }) : null)) };
};
const tarihDamga = () => new Date().toISOString().slice(0, 10);

/* ------------------------------ dışa / içe aktar penceresi ------------------------------ */
export function disaAktarDialogu(durum, bildir) {
  const o = paketOzeti(durum);
  const s = {
    pdf: secimSatiri("Belge bilgi formları (PDF)", `${o.belge} belge — her biri için Bilgi.pdf`, true),
    dosya: secimSatiri("Ekli dosyalar", `${o.dosya} dosya · ${boyutYaz(o.bayt)} (R2'den indirilir)`, true),
    liste: secimSatiri("Belge listesi (tek PDF)", "Tüm belgelerin özetini içeren tek PDF", true),
    birles: secimSatiri("Ekli PDF'leri tek PDF'te birleştir", `${o.pdf} PDF dosyası`, false),
  };
  if (!o.dosya) { s.dosya.g.checked = false; s.dosya.g.disabled = true; }
  if (!o.pdf) s.birles.g.disabled = true;
  const durumP = el("p", { class: "pf-dlg-durum", role: "status" }); durumP.hidden = true;
  const vazgec = el("button", { type: "button", class: "pf-btn", text: "Vazgeç" }), git = el("button", { type: "button", class: "pf-btn pf-btn-birincil", text: "⬇ ZIP olarak indir" });
  const govde = el("div", { class: "pf-dlg-govde" },
    el("p", { class: "pf-dlg-ozet" }, el("strong", { text: "Pakete girecekler: " }), `${o.belge} belge, ${o.baglanti} bağlantı, ${o.klasor} klasör. Geri yükleme verisi (_yedek/profil.json) her zaman pakete eklenir.`),
    el("section", { class: "pf-dlg-bolum" }, el("h4", { text: "Seçenekler" }), el("div", { class: "pf-dlg-liste" }, Object.values(s).map((x) => x.etiket))),
    el("p", { class: "pf-not", text: `Düzen: Belgeler/<Klasör>/<Belge>/Bilgi.pdf + Dosyalar/. Dosya adları aynen korunur.` }),
    durumP, el("div", { class: "pf-dlg-eylem" }, vazgec, git));
  const p = pencereAc("Profili dışa aktar", govde);
  vazgec.addEventListener("click", p.kapat);
  let mesgul = false;
  git.addEventListener("click", async () => {
    if (mesgul) return; mesgul = true; git.disabled = vazgec.disabled = true; durumP.hidden = false; durumP.classList.remove("pf-dlg-hata");
    try {
      const paket = await paketiHazirla(durum, { pdf: s.pdf.g.checked, dosyalar: s.dosya.g.checked, liste: s.liste.g.checked, birlestir: s.birles.g.checked }, (m) => { durumP.textContent = m; });
      const blob = await zipYap(paket, (m) => { durumP.textContent = m; });
      indirYap(blob, `Profil-Yedegi-${tarihDamga()}.zip`);
      durumP.textContent = `✔ İndirme başladı (${boyutYaz(blob.size)}). Pencereyi kapatabilirsin.`; bildir("Hazır.");
    } catch (h) { durumP.classList.add("pf-dlg-hata"); durumP.textContent = `⚠ ${h?.message || h}`; }
    finally { mesgul = false; vazgec.disabled = false; vazgec.textContent = "Kapat"; git.disabled = false; }
  });
  return p;
}

/** İçe aktar: ZIP seç → özet + onay → geri yükle. dosya verilirse seçici atlanır (Sistem Yedeği akışı). */
export async function iceAktarDialogu(durum, bildir, yenile, dosya) {
  const f = dosya || await new Promise((coz) => {
    const g = el("input", { type: "file", accept: ".zip,application/zip" });
    g.addEventListener("change", () => coz(g.files?.[0] || null)); g.addEventListener("cancel", () => coz(null)); g.click();
  });
  if (!f) return;
  let paket;
  try { paket = await paketiAc(f); } catch (h) { bildir(`⚠ ${h.message || h}`, true); return; }
  const ozet = iceAktarOzeti(paket, durum);
  const ayar = secimSatiri("Sayfa ayarlarını da yükle", "Başlık, görünüm vb. mevcut ayarların yerine geçer", false);
  const durumP = el("p", { class: "pf-dlg-durum", role: "status" }); durumP.hidden = true;
  const hatalar = el("ul", { class: "pf-dlg-hatalar" });
  const vazgec = el("button", { type: "button", class: "pf-btn", text: "Vazgeç" }), git = el("button", { type: "button", class: "pf-btn pf-btn-birincil", text: "⬆ Geri yükle" });
  git.disabled = !(ozet.yeniBelge + ozet.yeniBaglanti + ozet.yeniKlasor);
  const govde = el("div", { class: "pf-dlg-govde" },
    el("p", { class: "pf-dlg-ozet" }, el("strong", { text: "Pakette: " }), `${ozet.belge} belge, ${ozet.baglanti} bağlantı, ${ozet.klasor} klasör.`),
    el("p", { class: "pf-dlg-ozet" }, el("strong", { text: "Yüklenecek (yeni): " }), `${ozet.yeniBelge} belge, ${ozet.yeniBaglanti} bağlantı, ${ozet.yeniKlasor} klasör, ${ozet.dosya} dosya (${boyutYaz(ozet.bayt)}).`),
    el("p", { class: "pf-not", text: `Zaten var olan ${ozet.atlanan} kayıt atlanır; hiçbir kayıt üzerine yazılmaz. Dosyalar R2'ye yeniden yüklenir.` }),
    el("section", { class: "pf-dlg-bolum" }, el("div", { class: "pf-dlg-liste" }, ayar.etiket)),
    durumP, hatalar, el("div", { class: "pf-dlg-eylem" }, vazgec, git));
  const p = pencereAc("Profili içe aktar", govde);
  vazgec.addEventListener("click", p.kapat);
  let mesgul = false;
  git.addEventListener("click", async () => {
    if (mesgul) return; mesgul = true; git.disabled = vazgec.disabled = true; durumP.hidden = false; durumP.classList.remove("pf-dlg-hata");
    try {
      const sn = await geriYukle(durum, paket, { ayar: ayar.g.checked }, (m) => { durumP.textContent = m; });
      durumP.textContent = `✔ Tamamlandı: ${sn.belge} belge, ${sn.baglanti} bağlantı, ${sn.klasor} klasör, ${sn.dosya} dosya yüklendi; ${sn.atlanan} kayıt zaten vardı.${sn.hatalar.length ? ` ${sn.hatalar.length} uyarı:` : ""}`;
      for (const h of sn.hatalar.slice(0, 30)) hatalar.append(el("li", { text: h }));
      bildir("İçe aktarma bitti."); yenile?.();
    } catch (h) { durumP.classList.add("pf-dlg-hata"); durumP.textContent = `⚠ ${h?.message || h}`; }
    finally { mesgul = false; vazgec.disabled = false; vazgec.textContent = "Kapat"; }
  });
}

/* ------------------------------ ayarlar paneli ------------------------------ */
export function belgeAraclariPaneli(durum, bildir, yenile) {
  const kap = elr("section", "pf-ar");
  const ogeler = () => durum.bolumler.belgeler.ogeler;
  const o = paketOzeti(durum);
  const ust = elr("div", "pf-ar-ust");
  ust.append(elr("h4", "", "Dışa aktar / İçe aktar"), elr("span", "pf-ar-rozet", `${o.belge} belge · ${o.baglanti} bağlantı · ${o.dosya} dosya`));
  const satir = elr("div", "pf-ar-eylem");
  satir.append(
    btn("⬇ Dışa aktar", "pf-btn-birincil", () => disaAktarDialogu(durum, bildir)),
    btn("⬆ İçe aktar", "", () => iceAktarDialogu(durum, bildir, yenile)),
  );
  kap.append(ust, elr("p", "pf-not pf-ar-aciklama", "Dışa aktar: kurumlara gönderebileceğin düzenli bir ZIP (PDF bilgi formları + orijinal dosyalar). İçe aktar: aynı ZIP'ten tüm belge, bağlantı ve R2 dosyalarını eskisi gibi geri getirir; Supabase değişse de çalışır. İşlemden önce ne olacağı gösterilir."), satir);

  /* R2 klasör yöneticisi: açılınca otomatik yüklenir; dosya başına indir/sil, klasör başına ZIP */
  const liste = elr("div", "pf-r2-liste");
  const detay = elr("details", "pf-ar-detay"), ozet = elr("summary", "", "R2 klasör yöneticisi");
  const konum = elr("p", "pf-not", "Konum: kova › public|private › profil › belgeler › <kayıt> › dosyalar. Belge silinince klasörü de otomatik silinir.");
  const yenileBtn = btn("🔄 Yenile", "pf-btn-kucuk", () => yukle());
  detay.append(ozet, konum, yenileBtn, liste);
  let yuklendi = false;
  async function yukle() {
    liste.replaceChildren(elr("p", "pf-not", "Yükleniyor…"));
    try { ciz((await worker("/profil/klasorler", {})).klasorler || []); yuklendi = true; } catch (h) { liste.replaceChildren(elr("p", "pf-not pf-ar-hata", `⚠ ${h.message || h}`)); }
  }
  detay.addEventListener("toggle", () => { if (detay.open && !yuklendi) yukle(); });
  const ciz = (klasorler) => {
    liste.replaceChildren();
    if (!klasorler.length) { liste.append(elr("p", "pf-not", "R2'de profil belge klasörü yok.")); return; }
    for (const k of klasorler.sort((a, b) => a.kayit.localeCompare(b.kayit))) {
      const oge = ogeler().find((o) => o.id === k.kayit), yetim = !oge;
      const kutu = elr("details", "pf-r2-klasor"), ozt = elr("summary", "", `${yetim ? "⚠ Yetim klasör" : "📁"} ${oge?.baslik || k.kayit} · ${k.dosyalar.length} dosya`);
      kutu.append(ozt);
      for (const d of k.dosyalar) {
        const s = elr("div", "pf-r2-dosya"); s.append(elr("span", "pf-r2-ad", `${d.gorunurluk === "public" ? "🌐" : "🔒"} ${d.ad}`), elr("small", "pf-not", `${boyutYaz(d.boyut)}${d.eski_duzen ? " · eski düzen" : ""}`));
        const adCoz = (d.ad || "").split("/").pop();
        s.append(btn("⬇", "pf-btn-kucuk", async () => { try { await dosyaIndir(k.kayit, { ad: adCoz, orijinal: adCoz }); } catch (h) { bildir(`⚠ ${h.message || h}`, true); } }, { "aria-label": `${d.ad} dosyasını indir`, title: "İndir" }));
        s.append(btn("🗑", "pf-btn-kucuk", async () => {
          if (!(await onayIste({ baslik: "Dosya R2'den silinsin mi?", tehlikeli: true, onayMetin: "Evet, sil", ozet: [`− ${d.anahtar} kalıcı silinir`], not: "Kayıtta bu dosya hâlâ listeliyse kayıttan da kaldır." }))) return;
          try { await worker("/profil/anahtar-sil", { anahtar: d.anahtar }); s.remove(); bildir("Silindi."); } catch (h) { bildir(`⚠ ${h.message || h}`, true); }
        }, { "aria-label": "Dosyayı sil", title: "Sil" }));
        kutu.append(s);
      }
      const alt = elr("input", "pf-y-girdi"); alt.type = "text"; alt.placeholder = "Yeni alt klasör (harf, rakam, - _)"; alt.maxLength = 40; alt.setAttribute("aria-label", "Yeni alt klasör adı");
      const sat2 = elr("div", "pf-ar-satir"); sat2.append(alt, btn("📁 Alt klasör aç", "pf-btn-kucuk", async () => {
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
