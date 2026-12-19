/*
 * assets/js/belge-tarayici/dogrudan.js — KAYNAĞI YENİDEN KODLAMADAN KORUMA (boyut şişmesini önler).
 * Neden: her sayfa decode → tuval → JPEG/PNG olarak yeniden kodlanıyordu. Kamera JPEG'i q≈85–90'dır; %95 ile yeniden kodlamak 1,5–2,5 kat,
 * PNG'ye kodlamak 5–10 kat büyütür. Sayfaya hiçbir işlem (döndürme, köşe düzeltme, filtre, küçültme) uygulanmayacaksa özgün bayt'lar aynen kullanılır.
 * Gizlilik: aynen kullanımda bile ÜST VERİ (EXIF/GPS, XMP, IPTC, yorum; PNG'de eXIf/tEXt/iTXt/zTXt/tIME) KAYIPSIZ ayıklanır — piksel dokunulmaz.
 * Yalnızca saf bayt işlemleri (DOM yok): Node'da da test edilebilir.
 */

/** JPEG: SOF/EXIF yönü okur, üst veri bölümlerini (APP1, APP13, APP15, COM) kayıpsız çıkarır. Dönüş: { bayt, yon, bilesen, w, h } ya da null (JPEG değil/bozuk). */
export function jpegTemizle(u8) {
  if (!u8 || u8.length < 4 || u8[0] !== 0xff || u8[1] !== 0xd8) return null;
  const parcalar = [u8.subarray(0, 2)]; let i = 2, yon = 1, bilesen = 0, w = 0, h = 0, sosGordu = false;
  while (i + 4 <= u8.length) {
    if (u8[i] !== 0xff) return null;
    const m = u8[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd9) { parcalar.push(u8.subarray(i)); i = u8.length; sosGordu = true; break; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { parcalar.push(u8.subarray(i, i + 2)); i += 2; continue; }
    const uz = (u8[i + 2] << 8) | u8[i + 3]; if (uz < 2 || i + 2 + uz > u8.length) return null;
    const seg = u8.subarray(i, i + 2 + uz);
    if (m === 0xe1 && uz > 14 && u8[i + 4] === 0x45 && u8[i + 5] === 0x78 && u8[i + 6] === 0x69 && u8[i + 7] === 0x66) {   // "Exif"
      const t = i + 10, le = u8[t] === 0x49; const o16 = (p) => (le ? u8[p] | (u8[p + 1] << 8) : (u8[p] << 8) | u8[p + 1]);
      const o32 = (p) => (le ? (u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16) | (u8[p + 3] << 24)) >>> 0 : ((u8[p] << 24) | (u8[p + 1] << 16) | (u8[p + 2] << 8) | u8[p + 3]) >>> 0);
      try { const ifd = t + o32(t + 4), n = o16(ifd); for (let k = 0; k < n && k < 64; k++) { const e = ifd + 2 + k * 12; if (o16(e) === 0x0112) { yon = o16(e + 8) || 1; break; } } } catch { /* yön okunamadı → 1 */ }
    }
    const at = m === 0xe1 || m === 0xed || m === 0xef || m === 0xfe;                 // EXIF/XMP · IPTC · APP15 · yorum
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { h = (u8[i + 5] << 8) | u8[i + 6]; w = (u8[i + 7] << 8) | u8[i + 8]; bilesen = u8[i + 9]; }
    if (!at) parcalar.push(seg);
    i += 2 + uz;
    if (m === 0xda) { parcalar.push(u8.subarray(i)); sosGordu = true; i = u8.length; break; }   // tarama verisi: aynen
  }
  if (!sosGordu || !bilesen) return null;
  let top = 0; for (const p of parcalar) top += p.length;
  const c = new Uint8Array(top); let o = 0; for (const p of parcalar) { c.set(p, o); o += p.length; }
  return { bayt: c, yon, bilesen, w, h };
}

const PNG_IMZA = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_KALSIN = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "pHYs", "bKGD"]);
/** PNG: görüntüyü etkilemeyen yardımcı parçalar (eXIf, tEXt, iTXt, zTXt, tIME…) çıkarılır. APNG (acTL) ise null (animasyon bozulmasın). */
export function pngTemizle(u8) {
  if (!u8 || u8.length < 33 || PNG_IMZA.some((b, k) => u8[k] !== b)) return null;
  const parcalar = [u8.subarray(0, 8)]; let i = 8, w = 0, h = 0, renkTuru = 0;
  while (i + 12 <= u8.length) {
    const uz = ((u8[i] << 24) | (u8[i + 1] << 16) | (u8[i + 2] << 8) | u8[i + 3]) >>> 0, ad = String.fromCharCode(u8[i + 4], u8[i + 5], u8[i + 6], u8[i + 7]);
    if (i + 12 + uz > u8.length) return null;
    if (ad === "acTL") return null;
    if (ad === "IHDR") { w = ((u8[i + 8] << 24) | (u8[i + 9] << 16) | (u8[i + 10] << 8) | u8[i + 11]) >>> 0; h = ((u8[i + 12] << 24) | (u8[i + 13] << 16) | (u8[i + 14] << 8) | u8[i + 15]) >>> 0; renkTuru = u8[i + 17]; }
    if (PNG_KALSIN.has(ad)) parcalar.push(u8.subarray(i, i + 12 + uz));
    i += 12 + uz; if (ad === "IEND") break;
  }
  let top = 0; for (const p of parcalar) top += p.length;
  const c = new Uint8Array(top); let o = 0; for (const p of parcalar) { c.set(p, o); o += p.length; }
  return { bayt: c, w, h, renkTuru };
}

/** Sayfaya hiçbir işlem uygulanmayacak mı? (döndürme/köşe/filtre/küçültme yok) */
export function islemsizMi(oge, ayar, cikisW, cikisH) {
  const mod = oge.mod && oge.mod !== "genel" ? oge.mod : ayar.mod;
  const donuk = ((Math.round((oge.dondur || 0) / 90) % 4) + 4) % 4 !== 0;
  const koseVar = !!oge.kose && !oge.kose.every(([x, y], i) => Math.abs(x - (i === 1 || i === 2 ? 1 : 0)) < 0.002 && Math.abs(y - (i >= 2 ? 1 : 0)) < 0.002);
  return mod === "orijinal" && !donuk && !koseVar && cikisW === oge.w && cikisH === oge.h;
}
