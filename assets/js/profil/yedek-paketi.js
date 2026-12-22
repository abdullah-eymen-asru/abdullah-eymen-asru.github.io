// Profil › DIŞA AKTAR / İÇE AKTAR paketi (yönetici + Sistem Yedeği ortak kullanır).
//
// Paket düzeni (insan okuyabilir, kurumlara gönderilebilir):
//   OKU-BENI.txt
//   Belge-Listesi.pdf                         ← tüm belgelerin tek PDF'te listesi (isteğe bağlı)
//   Birlesik-PDF-Dosyalari.pdf                ← ekli tüm PDF'lerin birleşimi (isteğe bağlı)
//   Belgeler/<Klasör>/<Belge adı>/Bilgi.pdf   ← gerçek PDF bilgi formu
//   Belgeler/<Klasör>/<Belge adı>/Dosyalar/<orijinal dosya adı>
//   Baglantilar/Baglantilar.md
//   _yedek/profil.json                        ← GERİ YÜKLEME için makine verisi (silme, taşıma: Belgeler/ düzeni değişse de çalışır)
// İçe aktarma: paketteki _yedek/profil.json + dosya yolları okunur; kayıtlar ve R2 dosyaları aynı kimliklerle yeniden oluşturulur.
// Zaten var olan kayıtlar ATLANIR (üzerine yazılmaz). Başka bir Supabase veritabanında da çalışır.
import * as depo from "./depo.js";
import { boyutYaz } from "./ortak.js";
import { benzersizAd, bilgiPdf, dosyaAdiTemiz, dosyaBlobu, guvenliAd, listePdf, mdMetni, orijinalAd } from "./belge-disa-aktar.js";

export const FORMAT = "profil-yedek-v1";
const KIMLIK = /^[A-Za-z0-9_-]{1,80}$/;

const tumOgeler = (durum, bolum) => durum.bolumler[bolum]?.ogeler || [];
export function paketOzeti(durum) {
  const b = tumOgeler(durum, "belgeler"), l = tumOgeler(durum, "baglantilar");
  const dosyalar = b.flatMap((o) => (o.dosyalar || []).map((d) => ({ o, d })));
  return {
    belge: b.length, baglanti: l.length, klasor: (durum.bolumler.belgeler?.klasorler || []).length + (durum.bolumler.baglantilar?.klasorler || []).length,
    dosya: dosyalar.length, bayt: dosyalar.reduce((n, x) => n + (Number(x.d.boyut) || 0), 0), pdf: dosyalar.filter((x) => /\.pdf$/i.test(x.d.ad || x.d.orijinal || "")).length,
  };
}

/* ------------------------------ DIŞA AKTAR ------------------------------ */
/** secenek: { pdf, dosyalar, liste, birlestir }. Dönen: [{ yol, veri: Blob|string }]. */
export async function paketiHazirla(durum, secenek, ilerleme = () => {}, sinyal) {
  const kAd = (id) => durum.bolumler.belgeler.klasorler.find((k) => k.id === id)?.ad || "";
  const belgeler = tumOgeler(durum, "belgeler"), cikti = [], dosyaHaritasi = [];
  const yolKullan = new Set();
  const adim = (m) => { if (sinyal?.aborted) throw new DOMException("İptal edildi", "AbortError"); ilerleme(m); };
  for (const [i, o] of belgeler.entries()) {
    adim(`Belge ${i + 1}/${belgeler.length}: ${o.baslik || "Başlıksız"}`);
    const kok = benzersizAd(`Belgeler/${guvenliAd(kAd(o.klasor) || "Klasörsüz")}/${guvenliAd(o.baslik)}`, yolKullan);
    if (secenek.pdf) cikti.push({ yol: `${kok}/Bilgi.pdf`, veri: await bilgiPdf(o, kAd(o.klasor)) });
    const kul = new Set();
    for (const d of o.dosyalar || []) {
      const kayit = { kayit: o.id, ad: d.ad, orijinal: d.orijinal || d.ad, boyut: d.boyut || 0, mime: d.mime || "" };
      if (secenek.dosyalar) {
        adim(`Dosya: ${orijinalAd(d)}`);
        const yol = `${kok}/Dosyalar/${benzersizAd(orijinalAd(d), kul)}`;
        cikti.push({ yol, veri: await dosyaBlobu(o, d) }); kayit.yol = yol;
      }
      dosyaHaritasi.push(kayit);
    }
  }
  if (secenek.liste && belgeler.length) { adim("Belge listesi PDF'i hazırlanıyor…"); cikti.push({ yol: "Belge-Listesi.pdf", veri: await listePdf(belgeler, kAd, "Belgelerim ve etkinliklerim") }); }
  if (secenek.birlestir) {
    adim("PDF dosyaları birleştiriliyor…");
    const { pdfLibAl } = await import("../donusturucu/pdf-yukle.js"), { PDFDocument } = await pdfLibAl(), son = await PDFDocument.create({ updateMetadata: false });
    let n = 0;
    for (const o of belgeler) for (const d of o.dosyalar || []) {
      if (!/\.pdf$/i.test(d.ad || d.orijinal || "")) continue;
      const kaynak = await PDFDocument.load(await (await dosyaBlobu(o, d)).arrayBuffer(), { ignoreEncryption: true });
      (await son.copyPages(kaynak, kaynak.getPageIndices())).forEach((s) => son.addPage(s)); n++;
    }
    if (n) cikti.push({ yol: "Birlesik-PDF-Dosyalari.pdf", veri: new Blob([await son.save()], { type: "application/pdf" }) });
  }
  const baglantilar = tumOgeler(durum, "baglantilar");
  if (baglantilar.length) cikti.push({ yol: "Baglantilar/Baglantilar.md", veri: `# Bağlantılarım\n\n${baglantilar.map((b) => `- [${b.baslik || b.url}](${b.url || ""})${b.kisa ? ` — ${b.kisa}` : ""}${b.gizli ? " 🔒" : ""}`).join("\n")}\n` });
  const { updated_at, ...ayar } = durum.ayar || {}; // eslint-disable-line no-unused-vars
  cikti.push({ yol: "_yedek/profil.json", veri: JSON.stringify({ format: FORMAT, olusturma: new Date().toISOString(), ayar, bolumler: durum.bolumler, dosyalar: dosyaHaritasi }, null, 1) });
  const o = paketOzeti(durum);
  cikti.unshift({ yol: "OKU-BENI.txt", veri: [
    "PROFİL PAKETİ", `Oluşturma: ${new Date().toLocaleString("tr-TR")}`, `${o.belge} belge/etkinlik · ${o.baglanti} bağlantı · ${o.klasor} klasör · ${o.dosya} dosya (${boyutYaz(o.bayt)})`, "",
    "Belgeler/            Her belge kendi klasöründe: Bilgi.pdf (bilgi formu) + Dosyalar/ (orijinal dosyalar).",
    "Belge-Listesi.pdf    Tüm belgelerin tek PDF'te listesi (varsa).",
    "Baglantilar/         Bağlantıların okunabilir listesi.",
    "_yedek/profil.json   GERİ YÜKLEME verisi. SİLME / DEĞİŞTİRME.",
    "", "Geri yüklemek için: Panel › Profil › Ayarlar › «İçe aktar» (bu ZIP'i seç). Başka bir Supabase veritabanında da çalışır.", ""].join("\n") });
  return cikti;
}

export async function zipYap(dosyalar, ilerleme = () => {}) {
  const { kutuphaneYukle } = await import("../donusturucu/cdn.js");
  const z = new (await kutuphaneYukle("jszip"))();
  for (const d of dosyalar) z.file(d.yol, d.veri);
  return z.generateAsync({ type: "blob", compression: "DEFLATE" }, (m) => ilerleme(`ZIP yazılıyor… %${Math.round(m.percent)}`));
}

/** Sistem Yedeği için: tüm profil (PDF + dosyalar + geri yükleme verisi) "profil/" önekiyle, ekDosyalar biçiminde. */
export async function sistemYedegiDosyalari(ilerleme = () => {}, sinyal) {
  const durum = await depo.yukle();
  const paket = await paketiHazirla(durum, { pdf: true, dosyalar: true, liste: true, birlestir: false }, ilerleme, sinyal);
  const cikis = [];
  for (const p of paket) cikis.push({ ad: `profil/${p.yol}`, icerik: typeof p.veri === "string" ? p.veri : new Uint8Array(await p.veri.arrayBuffer()) });
  return cikis;
}

/* ------------------------------ İÇE AKTAR ------------------------------ */
/** ZIP dosyasını (profil paketi ya da içinde profil/ klasörü olan sistem yedeği) açar ve doğrular. */
export async function paketiAc(file) {
  const { kutuphaneYukle } = await import("../donusturucu/cdn.js");
  const z = await (await kutuphaneYukle("jszip")).loadAsync(file);
  const girdi = Object.keys(z.files).find((a) => /(^|\/)_yedek\/profil\.json$/.test(a) && !/^__MACOSX\//.test(a));
  if (!girdi) throw new Error("Bu ZIP bir Profil paketi değil (_yedek/profil.json bulunamadı). Profil › Ayarlar › Dışa aktar ile aldığın paketi seç.");
  let m; try { m = JSON.parse(await z.files[girdi].async("string")); } catch { throw new Error("_yedek/profil.json okunamadı (bozuk dosya)."); }
  if (m?.format !== FORMAT) throw new Error(`Desteklenmeyen paket biçimi (${m?.format || "bilinmiyor"}).`);
  const onek = girdi.slice(0, -"_yedek/profil.json".length);
  return { z, onek, m };
}
export function iceAktarOzeti(paket, durum) {
  const { m } = paket, say = (bolum, tur) => (m.bolumler?.[bolum]?.[tur] || []).filter((x) => KIMLIK.test(x.id || ""));
  const varlar = new Set([...Object.values(durum.bolumler)].flatMap((b) => [...b.ogeler, ...b.klasorler].map((x) => x.id)));
  const belgeler = say("belgeler", "ogeler"), baglantilar = say("baglantilar", "ogeler"), klasorler = [...say("belgeler", "klasorler"), ...say("baglantilar", "klasorler")];
  const yeniBelge = belgeler.filter((o) => !varlar.has(o.id)), dosyalar = yeniBelge.flatMap((o) => (o.dosyalar || []));
  return {
    belge: belgeler.length, baglanti: baglantilar.length, klasor: klasorler.length,
    yeniBelge: yeniBelge.length, yeniBaglanti: baglantilar.filter((o) => !varlar.has(o.id)).length, yeniKlasor: klasorler.filter((k) => !varlar.has(k.id)).length,
    atlanan: belgeler.length + baglantilar.length + klasorler.length - yeniBelge.length - baglantilar.filter((o) => !varlar.has(o.id)).length - klasorler.filter((k) => !varlar.has(k.id)).length,
    dosya: dosyalar.length, bayt: dosyalar.reduce((n, d) => n + (Number(d.boyut) || 0), 0),
  };
}
/** Geri yükler. secenek: { ayar:boolean }. Dönen: { eklenen, atlanan, dosya, hatalar[] } */
export async function geriYukle(durum, paket, secenek, ilerleme = () => {}) {
  const { z, onek, m } = paket, hatalar = [], sonuc = { klasor: 0, belge: 0, baglanti: 0, dosya: 0, atlanan: 0, hatalar };
  const varlar = () => new Set(Object.values(durum.bolumler).flatMap((b) => [...b.ogeler, ...b.klasorler].map((x) => x.id)));
  const harita = new Map((m.dosyalar || []).map((d) => [`${d.kayit}/${d.ad}`, d]));
  for (const bolum of ["belgeler", "baglantilar"]) {
    for (const k of (m.bolumler?.[bolum]?.klasorler || [])) {
      if (!KIMLIK.test(k.id || "")) { hatalar.push(`Geçersiz klasör kimliği atlandı: ${String(k.id).slice(0, 30)}`); continue; }
      if (varlar().has(k.id)) { sonuc.atlanan++; continue; }
      try { ilerleme(`Klasör: ${k.ad || k.id}`); await depo.klasorKaydet(durum, bolum, { ...k }, { istekGizli: !!k.gizli }); sonuc.klasor++; } catch (h) { hatalar.push(`Klasör “${k.ad}”: ${h.message || h}`); }
    }
  }
  for (const bolum of ["belgeler", "baglantilar"]) {
    const liste = m.bolumler?.[bolum]?.ogeler || [];
    for (const [i, o] of liste.entries()) {
      if (!KIMLIK.test(o.id || "")) { hatalar.push(`Geçersiz kayıt kimliği atlandı: ${String(o.id).slice(0, 30)}`); continue; }
      if (varlar().has(o.id)) { sonuc.atlanan++; continue; }
      ilerleme(`${bolum === "belgeler" ? "Belge" : "Bağlantı"} ${i + 1}/${liste.length}: ${o.baslik || o.id}`);
      try {
        const kalan = [];
        for (const d of o.dosyalar || []) {
          const bilgi = harita.get(`${o.id}/${d.ad}`), girdi = bilgi?.yol ? z.files[`${onek}${bilgi.yol}`] || z.files[bilgi.yol] : null;
          if (!girdi) { hatalar.push(`“${o.baslik}”: ${orijinalAd(d)} pakette yok (dosyalar dışa aktarılırken seçilmemiş olabilir); kayıt dosyasız eklendi.`); continue; }
          const blob = await girdi.async("blob");
          await depo.dosyaYukle({ id: o.id }, { ad: d.ad, file: new File([blob], d.ad, { type: d.mime || "" }) });
          kalan.push(d); sonuc.dosya++;
        }
        await depo.ogeKaydet(durum, bolum, { ...o, dosyalar: kalan }, { istekGizli: !!o.gizli });
        sonuc[bolum === "belgeler" ? "belge" : "baglanti"]++;
      } catch (h) { hatalar.push(`“${o.baslik || o.id}”: ${h.message || h}`); }
    }
  }
  if (secenek.ayar && m.ayar) {
    try { const { id, sayfa_acik, arama_motoru_acik, updated_at, ...yama } = m.ayar; await depo.ayarKaydet(durum, yama); } // eslint-disable-line no-unused-vars
    catch (h) { hatalar.push(`Sayfa ayarları: ${h.message || h}`); }
  }
  return sonuc;
}
export { dosyaAdiTemiz };
