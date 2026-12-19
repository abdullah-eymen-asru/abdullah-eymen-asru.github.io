/*
 * assets/js/metadata-temizleyici/derin.js — İKİ İLERİ DÜZEY MOD
 *  Mod 1  "Sunucuda Derin Temizlik": belge-donusturucu-worker → Python sunucusu (pikepdf). Tarayıcı sınırlarını (60 MB, 2 kat arşiv) kaldırır;
 *         PDF'de JPEG olmayan görseller (Flate/JPX/CCITT) dahil tüm görsel /Metadata'sı ve ICC profilleri sıfırlanır; METİNLER SEÇİLEBİLİR KALIR.
 *         Yalnızca "sunucu aracı" yetkisi olanlara görünür. Dosya yalnızca işlem süresince sunucuda durur, sonra silinir (kalıcı depolama yok).
 *  Mod 2  "Rasterize PDF (sıfır sunucu)": her sayfa tarayıcıda temiz tuvale çizilir, yepyeni bir PDF kurulur → gizli katman/açıklama/gömülü nesne KALMAZ;
 *         metin seçilebilirliği kaybolur, boyut artabilir. Dosya cihazdan çıkmaz.
 */
import { pdfjsAl, pdfLibAl, pdfBirak } from "../donusturucu/pdf-yukle.js";
import { sunucudaDonustur } from "../donusturucu/sunucu-donustur.js";
import { nefes } from "../medya-donustur/ses-ortak.js";

export const DPI_SECENEKLERI = [{ id: 150, ad: "Standart · 150 DPI" }, { id: 220, ad: "Yüksek · 220 DPI" }];

export async function rasterizePdf(file, { dpi = 150, ilerle, iptal } = {}) {
  const pdfjs = await pdfjsAl(); const lib = await pdfLibAl();
  const veri = new Uint8Array(await file.arrayBuffer());
  const gorev = pdfjs.getDocument({ data: veri, isEvalSupported: false, enableXfa: false }); let pdf;
  try { pdf = await gorev.promise; } catch (h) { pdfBirak(gorev, null); throw Object.assign(new Error("pdf"), { kullaniciMesaji: /password/i.test(String(h?.name || h?.message)) ? "PDF parola korumalı; önce parolasını kaldır." : "PDF açılamadı; bozuk olabilir." }); }
  const yeni = await lib.PDFDocument.create({ updateMetadata: false });   // pdf-lib kendi Producer/Creator/tarih alanlarını EKLEMESİN
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      iptal?.();
      const sayfa = await pdf.getPage(n); const v0 = sayfa.getViewport({ scale: 1 });
      let k = dpi / 72; if (v0.width * v0.height * k * k > 36_000_000) k = Math.sqrt(36_000_000 / (v0.width * v0.height));   // bellek güvenliği
      const vp = sayfa.getViewport({ scale: k });
      const c = document.createElement("canvas"); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
      await sayfa.render({ canvasContext: x, canvas: c, viewport: vp }).promise;
      const jpg = await new Promise((cz) => c.toBlob(cz, "image/jpeg", dpi >= 220 ? 0.93 : 0.88));
      c.width = 0; c.height = 0;                                    // belleği hemen bırak (Canvas)
      const img = await yeni.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
      yeni.addPage([v0.width, v0.height]).drawImage(img, { x: 0, y: 0, width: v0.width, height: v0.height });
      sayfa.cleanup?.(); ilerle?.(n / pdf.numPages, `Sayfa ${n}/${pdf.numPages} yeniden çiziliyor…`);
      await nefes();
    }
  } finally { pdfBirak(gorev, pdf); }
  const bytes = await yeni.save({ useObjectStreams: false });
  return { blob: new Blob([bytes], { type: "application/pdf" }), ozet: [`${pdf.numPages} sayfa ${dpi} DPI temiz tuvale yeniden çizildi; eski PDF yapısı (gizli katman, açıklama, gömülü nesne, görsel üst verisi) atıldı`, "Uyarı: metinler artık seçilemez/aranamaz"] };
}

export async function sunucuDerin(file, { ekdosya = false, ilerle } = {}) {
  const uz = (file.name.split(".").pop() || "pdf").toLowerCase();
  const blob = await sunucudaDonustur(file, uz, { islem: "metadata", ekdosya, ilerle });
  const r = blob.sunucuRapor || {};
  const ozet = [];
  if (uz === "pdf") {
    ozet.push(`Sunucuda (pikepdf) derin temizlendi: ${r.gorsel ?? 0} görsel işlendi (JPEG ${r.jpeg_gorsel ?? 0}, JPEG 2000 ${r.jpx_gorsel ?? 0} piksellerden yeniden kodlandı${r.jpx_atlandi ? `, ${r.jpx_atlandi} atlandı` : ""}, diğer biçim ${r.diger_gorsel ?? 0}), ${r.icc ?? 0} ICC renk profili cihaz renk uzayına çevrildi, ${r.nesne_meta ?? 0} nesne üst verisi silindi; METİNLER SEÇİLEBİLİR kaldı`);
    if (r.yorum_katmani) ozet.push(`${r.yorum_katmani} yorum/işaretleme açıklaması kaldırıldı`);
    if (ekdosya) ozet.push(`${r.ek_dosya ?? 0} gömülü ek dosya kaldırıldı`);
  } else ozet.push(`Sunucuda yeniden paketlendi: ${r.belge_ozellik ?? 0} belge özelliği boşaltıldı, ${r.kucuk_resim ?? 0} küçük resim atıldı, ${r.gomulu ?? 0} gömülü dosya temizlendi${r.atlanan ? `, ${r.atlanan} atlandı` : ""} (iç içe en fazla 8 kat)`);
  ozet.push("Gizlilik: dosya yalnızca işlem süresince şifreli bağlantıyla sunucuya iletildi, işlem biter bitmez sunucudan silindi.");
  return { blob, ozet };
}
