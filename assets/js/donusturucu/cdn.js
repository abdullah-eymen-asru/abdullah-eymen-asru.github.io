/*
 * assets/js/donusturucu/cdn.js — Açık kaynak kütüphanelerin SÜRÜM SABİTLİ, tembel (lazy) yüklenmesi.
 * -----------------------------------------------------------------------
 *  GÜVENLİK
 *   - Her kütüphane TAM sürüme sabitlenir (aralık / "latest" YOK). Sürümler yayımlandıktan en az 2 hafta
 *     sonra seçildi (yeni yayımlanan paketlerdeki olası kötü amaçlı sürümlere karşı).
 *   - Önce jsDelivr, olmazsa unpkg (aynı npm paketi/aynı dosya yolu) denenir.
 *   - "sri" dolu olan kütüphaneler Subresource Integrity ile doğrulanır (bayt değişirse yüklenmez).
 *     Boş olanlar için hash üretimi: rehber/05-donusturucu.md § SRI.
 *   - Kullanıcının DOSYASI bu dosyadan asla ağa çıkmaz; yalnızca kütüphane kodu indirilir.
 *   - PDF.js + pdf-lib: mevcut Akademik Kütüphane yükleyicisi (assets/js/akademik/motor.js) yeniden kullanılır
 *     (bkz. pdf-yukle.js).
 * -----------------------------------------------------------------------
 */

import { hata as trHata } from "../core/hata-metni.js";
export const KUTUPHANELER = {
  jszip: {
    paket: "jszip", surum: "3.10.2", dosya: "dist/jszip.min.js", global: "JSZip", lisans: "MIT veya GPL-3.0",
    sri: "sha384-DdGlNq+wVXAn83gXqwyeFHB7iyXy6L0rLrNzgDmhKWPjiJLg9vj6qosYmZmkMfQ+",
    amac: "ZIP okuma/yazma (EPUB, DOCX, çoklu çıktı paketi)",
  },
  docx: {
    paket: "docx", surum: "9.16.2", dosya: "dist/index.iife.js", global: "docx", lisans: "MIT",
    sri: "sha384-N5FalU11rkMn4iXbuLNeqDkaEDkS8A5qj2AO0BPRYee6aqexA451/IAX89Uis0N5",
    amac: "Word (.docx) üretimi",
  },
  marked: {
    paket: "marked", surum: "18.4.2", dosya: "lib/marked.umd.js", global: "marked", lisans: "MIT",
    sri: "sha384-QvXNYvhpa+lukFijvdYPjJP+Qm5GmSdn1bMcP3nmWpGuIacZRn49EQA41RxKqYFT",
    amac: "Markdown → HTML",
  },
  mammoth: {
    paket: "mammoth", surum: "1.13.1", dosya: "mammoth.browser.min.js", global: "mammoth", lisans: "BSD-2-Clause",
    sri: "sha384-bQoq4ieEm8Csj50AInBmWbAeEP4t5EXnDZS9LUXf3XyBh09kWLkOpaMb7BxarpIL", amac: "Word (.docx) → HTML",
  },
  dompurify: {
    paket: "dompurify", surum: "3.5.1", dosya: "dist/purify.min.js", global: "DOMPurify", lisans: "Apache-2.0 veya MPL-2.0",
    sri: "sha384-0wW2WsM7JTc/TTsxe+kNSzU+dvZH64ADzDeTAofsegjyZ0zHFqR13c2PNlRYidAV", amac: "HTML temizleme (XSS koruması); yüklenemezse yerleşik katı temizleyici kullanılır",
  },
  pdfmake: {
    paket: "pdfmake", surum: "0.2.23", dosya: "build/pdfmake.min.js", global: "pdfMake", lisans: "MIT",
    sri: "sha384-8Fgcdr1c4x0qG8ByTWhXwvf1iBa6tQReFeLNBSkvCN9F+/RZuP1ha8RUydfLSGeG", amac: "PDF üretimi (Roboto gömülü: Türkçe/Latin-Ext/Kiril/Yunanca)",
    ek: ["build/vfs_fonts.js"],
  },
  utif: {
    paket: "utif", surum: "3.1.0", dosya: "UTIF.js", global: "UTIF", lisans: "MIT",
    sri: "sha384-RyBmXHdfZ/Uon+ud+/AqSyWpUWnKYt2tkRG/P4gWoRUGDU+qIAV3tGBPNlYTBZEF", amac: "TIFF çözme (Chrome/Firefox çözemez; Safari yerel çözer) — Belge Tarayıcı",
  },
  pako: {
    paket: "pako", surum: "2.2.0", dosya: "dist/pako.min.js", global: "pako", lisans: "MIT AND Zlib",
    sri: "sha384-vH04Z+zI3w7R5bYp/CyMXrqL2G1nakpI6Sa1+0jVZGPBz42IYZJbJRRm9phihVLH", amac: "Deflate sıkıştırmalı TIFF'ler için (UTIF'in isteğe bağlı bağımlılığı)",
  },
  pptxgenjs: {
    paket: "pptxgenjs", surum: "4.0.1", dosya: "dist/pptxgen.bundle.js", global: "PptxGenJS", lisans: "MIT",
    sri: "sha384-qb0Xhi7LLYpvW1HCK6oMrmDLSY9sy7vwm6ZlV6KjtrlL9yg30+YN4neTwnmX+Kp8",
    amac: "PowerPoint (.pptx) üretimi — hiçbir şey sunucuya gitmez",
  },
  heic2any: {
    paket: "heic2any", surum: "0.0.4", dosya: "dist/heic2any.min.js", global: "heic2any", lisans: "MIT",
    sri: "sha384-OTofQ0MEeiSgh62havBcemCIK0gqj809wX6UA0uPISNMRnR6NZyCdGzX3SbLrgwL", amac: "HEIC/HEIF (iPhone) görsellerini çözme — WebAssembly gerektirir ('wasm-unsafe-eval')",
  },
};

const CDN_TABANLARI = [
  (p, s, d) => `https://cdn.jsdelivr.net/npm/${p}@${s}/${d}`,
  (p, s, d) => `https://unpkg.com/${p}@${s}/${d}`,
];

function scriptYukle(src, sri) {
  return new Promise((coz, red) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    if (sri) { s.integrity = sri; s.crossOrigin = "anonymous"; }
    s.referrerPolicy = "no-referrer";
    s.onload = () => { s.remove(); coz(); };
    s.onerror = () => { s.remove(); red(new Error(`Yüklenemedi: ${src}`)); };
    document.head.append(s);
  });
}

const sozler = new Map();
// Test/özel dağıtım için: globalThis.__DN_CDN__ = (paket, surum, dosya) => url
const cdnTabanlari = () => (globalThis.__DN_CDN__ ? [globalThis.__DN_CDN__, ...CDN_TABANLARI] : CDN_TABANLARI);

export function kutuphaneYukle(ad) {
  const k = KUTUPHANELER[ad];
  if (!k) return Promise.reject(new Error(`Bilinmeyen kütüphane: ${ad}`));
  if (globalThis[k.global] && (ad !== "pdfmake" || globalThis.pdfMake?.vfs)) return Promise.resolve(globalThis[k.global]);
  if (!sozler.has(ad)) {
    sozler.set(ad, (async () => {
      let sonHata;
      for (const taban of cdnTabanlari()) {
        try {
          await scriptYukle(taban(k.paket, k.surum, k.dosya), k.sri);
          for (const ek of k.ek || []) await scriptYukle(taban(k.paket, k.surum, ek), null);
          if (!globalThis[k.global]) throw new Error(`${k.paket}: beklenen genel nesne (${k.global}) bulunamadı.`);
          return globalThis[k.global];
        } catch (h) { sonHata = h; }
      }
      throw new Error(`${k.paket} ${k.surum} yüklenemedi (internet bağlantını kontrol et). ${trHata(sonHata, "")}`.trim());
    })().catch((h) => { sozler.delete(ad); throw h; }));
  }
  return sozler.get(ad);
}

/** Rehber / arayüz için okunabilir liste. */
export const kutuphaneListesi = () =>
  Object.values(KUTUPHANELER).map((k) => ({ ad: k.paket, surum: k.surum, lisans: k.lisans, amac: k.amac, sri: !!k.sri }));
