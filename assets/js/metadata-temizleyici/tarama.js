/*
 * assets/js/metadata-temizleyici/tarama.js — METADATA ENVANTER TARAYICISI (istemci taraflı; dosya hiçbir yere gönderilmez).
 * -------------------------------------------------------------------------------------------------------------------------
 * metadataTara(blob, ad, {PDFLib, derinlik}) → {
 *   tur, alanlar:[{katman, ad, deger, temizlenebilir}],   // bulunan her üst veri alanı
 *   kapsam:[{katman, durum:"tarandi"|"taranamadi", neden}],// hangi katmanlar bakıldı (alan çıkmayan = "Bulunamadı"; taranamayan = "Doğrulanamadı")
 *   gomulu:[{ad, tur, alanlar, kapsam}]                    // kap içindeki (Office/ODF/ZIP/PDF) gömülü dosyaların AYRI envanteri
 * }
 * Aynı tarayıcı temizlemeden ÖNCE ve SONRA çalışır → bağımsız doğrulama (karşılaştırma: dogrula.js).
 * Desteklenen: JPEG · PNG · WebP · GIF · TIFF · HEIC/HEIF/AVIF · MP4/MOV/M4A · MP3 (ID3) · FLAC · PDF · DOCX/XLSX/PPTX · ODT/ODS/ODP · ZIP.
 * DÜRÜST SINIR: pikselin/sesin/metnin İÇİNDEKİ bilgi (yüz, plaka, görünen yazı) taranmaz — yalnızca dosya üst verisi.
 */
import { zipMerkeziDizin, inflateRaw, turTespit } from "./motor.js";

const u8 = async (b) => new Uint8Array(await b.arrayBuffer());
const dv = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const ascii = (b, o, n) => { let s = ""; for (let i = o; i < Math.min(b.length, o + n); i++) s += String.fromCharCode(b[i]); return s; };
const metinDec = new TextDecoder("utf-8", { fatal: false });
const kisalt = (s, n = 140) => { s = String(s).replace(/[\u0000-\u001f]+/g, " ").trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };
const ikili = (n) => `(ikili veri, ${n} bayt)`;
export const BELLEK_TARAMA = 100 * 1024 * 1024;
const MEDYA_UZ = /\.(jpe?g|png|gif|webp|tiff?|heic|heif|avif|mp3|flac|m4a|mp4|mov|pdf|docx|xlsx|pptx|odt|ods|odp|zip)$/i;

/* ------------------------------------------------------------------ yardımcı: alan/kapsam toplayıcı */
function toplayici() {
  const alanlar = [], kapsam = new Map();
  return {
    alanlar,
    bak: (katman) => { if (!kapsam.has(katman)) kapsam.set(katman, { katman, durum: "tarandi", neden: "" }); },
    yok: (katman, neden) => { kapsam.set(katman, { katman, durum: "taranamadi", neden }); },
    ekle: (katman, ad, deger, temizlenebilir = true) => { if (!kapsam.has(katman)) kapsam.set(katman, { katman, durum: "tarandi", neden: "" }); alanlar.push({ katman, ad, deger: kisalt(deger), temizlenebilir }); },
    bitir: (tur, gomulu = []) => ({ tur, alanlar, kapsam: [...kapsam.values()], gomulu }),
  };
}

/* ------------------------------------------------------------------ XMP / IPTC */
function xmpAlanlari(metin, t, katman = "XMP") {
  t.bak(katman);
  const gor = new Set();
  const ekle = (k, v) => { v = String(v).trim(); if (!v || /^(xmpmeta|RDF|Description|Seq|Bag|Alt|li)$/i.test(k.split(":").pop()) || gor.has(k + v)) return; gor.add(k + v); t.ekle(katman, k, v); };
  for (const m of metin.matchAll(/\s((?:xmp|dc|photoshop|tiff|exif|aux|xmpMM|pdf|pdfx|crs|Iptc4xmpCore|Iptc4xmpExt|xmpRights|MicrosoftPhoto|stEvt|stRef|CreatorTool|lr|dam|prism)[A-Za-z0-9]*:[A-Za-z0-9_]+)="([^"]*)"/g)) ekle(m[1], m[2]);
  for (const m of metin.matchAll(/<((?:xmp|dc|photoshop|tiff|exif|aux|pdf|pdfx|xmpMM|xmpRights|Iptc4xmpCore|lr|dam|prism)[A-Za-z0-9]*:[A-Za-z0-9_]+)(?:\s[^>]*)?>([^<]+)</g)) ekle(m[1], m[2]);
  for (const m of metin.matchAll(/<(stEvt:[A-Za-z]+)>([^<]+)</g)) ekle(`${m[1]} (düzenleme geçmişi)`, m[2]);
}
const IPTC = { 5: "Title", 15: "Category", 20: "SupplementalCategory", 25: "Keywords", 40: "SpecialInstructions", 55: "DateCreated", 60: "TimeCreated", 80: "Byline (Yazar)", 85: "BylineTitle", 90: "City", 92: "Sublocation", 95: "ProvinceState", 100: "CountryCode", 101: "CountryName", 103: "OriginalTransmissionRef", 105: "Headline", 110: "Credit", 115: "Source", 116: "Copyright", 120: "Caption", 122: "CaptionWriter" };
function iptcAlanlari(b, t) {                                       // Photoshop 3.0 / 8BIM kaynakları
  t.bak("IPTC");
  let o = 0;
  while (o + 12 <= b.length) {
    if (ascii(b, o, 4) !== "8BIM") break;
    const id = (b[o + 4] << 8) | b[o + 5];
    let nl = b[o + 6]; nl += (nl + 1) % 2 === 0 ? 0 : 1;           // Pascal ad (çift hizalı)
    let p = o + 6 + 1 + b[o + 6]; if ((1 + b[o + 6]) % 2) p += 1;
    const boy = dv(b).getUint32(p, false); p += 4;
    if (id === 0x0404) {
      let q = p;
      while (q + 5 <= p + boy) {
        if (b[q] !== 0x1c) break;
        const rec = b[q + 1], set = b[q + 2], uz = (b[q + 3] << 8) | b[q + 4];
        if (rec === 2 && IPTC[set]) t.ekle("IPTC", IPTC[set], metinDec.decode(b.subarray(q + 5, q + 5 + uz)));
        else if (rec === 2) t.ekle("IPTC", `Kayıt 2:${set}`, metinDec.decode(b.subarray(q + 5, q + 5 + uz)));
        q += 5 + uz;
      }
    } else if (id !== 0x03ed && id !== 0x040f) t.ekle("Photoshop kaynakları", `Kaynak 0x${id.toString(16)}`, ikili(boy));
    o = p + boy + (boy % 2);
  }
}

/* ------------------------------------------------------------------ EXIF / TIFF IFD */
const TAG_IFD0 = { 269: "DocumentName", 270: "ImageDescription", 271: "Make (üretici)", 272: "Model (cihaz modeli)", 285: "PageName", 305: "Software (yazılım)", 306: "DateTime (tarih)", 315: "Artist (sahibi/yazar)", 316: "HostComputer", 33432: "Copyright", 0xc62f: "CameraSerialNumber", 0xc614: "UniqueCameraModel", 0x9c9b: "XPTitle", 0x9c9c: "XPComment", 0x9c9d: "XPAuthor", 0x9c9e: "XPKeywords", 0x9c9f: "XPSubject", 0xa480: "GDALMetadata", 0x013d: "Predictor?" };
const TAG_EXIF = { 0x829a: "ExposureTime", 0x829d: "FNumber", 0x8822: "ExposureProgram", 0x8827: "ISO", 0x9003: "DateTimeOriginal (çekim tarihi)", 0x9004: "DateTimeDigitized", 0x9010: "OffsetTime", 0x9011: "OffsetTimeOriginal", 0x9012: "OffsetTimeDigitized", 0x9201: "ShutterSpeed", 0x9202: "Aperture", 0x9204: "ExposureBias", 0x9207: "MeteringMode", 0x9209: "Flash", 0x920a: "FocalLength", 0x927c: "MakerNote (üretici notu)", 0x9286: "UserComment", 0xa420: "ImageUniqueID", 0xa430: "CameraOwnerName (cihaz sahibi)", 0xa431: "BodySerialNumber (gövde seri no)", 0xa432: "LensSpecification", 0xa433: "LensMake", 0xa434: "LensModel (lens)", 0xa435: "LensSerialNumber (lens seri no)", 0xa401: "CustomRendered", 0xa402: "ExposureMode", 0xa403: "WhiteBalance", 0xa406: "SceneCaptureType", 0x8830: "SensitivityType", 0xa300: "FileSource", 0xa301: "SceneType", 0x9290: "SubSecTime", 0x9291: "SubSecTimeOriginal", 0x9292: "SubSecTimeDigitized", 0xa40a: "Sharpness", 0xa40c: "SubjectDistanceRange", 0xa215: "ExposureIndex" };
const TAG_GPS = { 0: "GPSVersionID", 1: "GPSLatitudeRef", 2: "GPSLatitude (enlem)", 3: "GPSLongitudeRef", 4: "GPSLongitude (boylam)", 5: "GPSAltitudeRef", 6: "GPSAltitude (yükseklik)", 7: "GPSTimeStamp", 8: "GPSSatellites", 9: "GPSStatus", 10: "GPSMeasureMode", 12: "GPSSpeedRef", 13: "GPSSpeed", 16: "GPSImgDirectionRef", 17: "GPSImgDirection (yön)", 18: "GPSMapDatum", 23: "GPSDestBearing", 27: "GPSProcessingMethod", 29: "GPSDateStamp", 30: "GPSDifferential", 31: "GPSHPositioningError" };
const TIP_BOY = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];

export function tiffAlanlari(b, taban, t, { thumb = true, durum = null } = {}) {
  // b: bayt dizisi; taban: TIFF başlığının b içindeki konumu. Dönüş: yok (t'ye yazar)
  const v = dv(b);
  const le = ascii(b, taban, 2) === "II";
  if (!le && ascii(b, taban, 2) !== "MM") { t.yok("EXIF", "TIFF başlığı çözülemedi"); return; }
  const u16 = (o) => v.getUint16(taban + o, le), u32 = (o) => v.getUint32(taban + o, le);
  t.bak("EXIF"); t.bak("GPS"); t.bak("IPTC"); t.bak("XMP");
  const ziyaret = new Set();
  const deger = (tip, say, vo) => {
    const boy = (TIP_BOY[tip] || 1) * say; const ofs = boy <= 4 ? vo : u32(vo);
    if (taban + ofs + boy > b.length) return "(okunamadı)";
    const o = taban + ofs;
    if (tip === 2) return metinDec.decode(b.subarray(o, o + Math.max(0, say - 1)));
    if (tip === 5 || tip === 10) { const r = []; for (let i = 0; i < Math.min(say, 6); i++) { const p = tip === 5 ? v.getUint32(o + i * 8, le) : v.getInt32(o + i * 8, le), q = tip === 5 ? v.getUint32(o + i * 8 + 4, le) : v.getInt32(o + i * 8 + 4, le); r.push(q ? +(p / q).toFixed(5) : p); } return r.join(", "); }
    if (tip === 3) { const r = []; for (let i = 0; i < Math.min(say, 8); i++) r.push(v.getUint16(o + i * 2, le)); return r.join(", "); }
    if (tip === 4 || tip === 9) { const r = []; for (let i = 0; i < Math.min(say, 8); i++) r.push(v.getUint32(o + i * 4, le)); return r.join(", "); }
    if (tip === 1 || tip === 7 || tip === 6) { const s = b.subarray(o, o + Math.min(boy, 200)); const p = [...s].every((c) => c === 0 || (c >= 32 && c < 127)); return p && boy > 1 ? metinDec.decode(s) : ikili(boy); }
    return ikili(boy);
  };
  const ifd = (ofs, ad, katman) => {
    if (!ofs || ziyaret.has(ofs) || taban + ofs + 2 > b.length) return 0;
    ziyaret.add(ofs);
    const n = u16(ofs); const e0 = ofs + 2;
    for (let i = 0; i < n; i++) {
      const eo = e0 + i * 12; if (taban + eo + 12 > b.length) break;
      const tag = u16(eo), tip = u16(eo + 2), say = u32(eo + 4);
      if (tag === 0x8769) { ifd(u32(eo + 8), "Exif", "EXIF"); continue; }
      if (tag === 0x8825) { ifd(u32(eo + 8), "GPS", "GPS"); continue; }
      if (tag === 0xa005) { continue; }
      if (tag === 0x02bc) { const ofs2 = say <= 4 ? eo + 8 : u32(eo + 8); xmpAlanlari(metinDec.decode(b.subarray(taban + ofs2, taban + ofs2 + say)), t); continue; }
      if (tag === 0x83bb) { const ofs2 = say * (TIP_BOY[tip] || 1) <= 4 ? eo + 8 : u32(eo + 8); const ham = b.subarray(taban + ofs2, taban + ofs2 + say * (TIP_BOY[tip] || 1)); t.bak("IPTC"); t.ekle("IPTC", "IPTC-NAA bloğu", ikili(ham.length)); continue; }
      if (tag === 0x8649) { t.ekle("Photoshop kaynakları", "Photoshop görüntü kaynakları", ikili(say)); continue; }
      let ad2 = null;
      if (ad === "IFD0") ad2 = TAG_IFD0[tag] || null;                  // yapısal TIFF etiketleri (boyut, sıkıştırma…) üst veri DEĞİLDİR; yön (0x112) görüntü doğru görünsün diye korunur
      else if (katman === "GPS") ad2 = TAG_GPS[tag] || `GPS 0x${tag.toString(16)}`;
      else if (katman === "EXIF") ad2 = TAG_EXIF[tag] || (/^(0x9000|0x9101|0xa000|0xa001|0xa002|0xa003|0xa005|0xa217|0x9102|0x9208|0x9203)$/.test(`0x${tag.toString(16)}`) ? null : `Exif 0x${tag.toString(16)}`);
      else ad2 = TAG_IFD0[tag] || null;
      if (ad2) t.ekle(katman, ad2, deger(tip, say, eo + 8));
    }
    return u32(e0 + n * 12);
  };
  const ilk = u32(4);
  const sonraki = ifd(ilk, "IFD0", "EXIF");
  if (thumb && sonraki) { t.bak("Küçük resim"); if (sonraki > 0) { const n = u16(sonraki); let jp = false; for (let i = 0; i < n; i++) { const tag = u16(sonraki + 2 + i * 12); if (tag === 0x0201 || tag === 0x0111) jp = true; } if (jp) t.ekle("Küçük resim", "Gömülü önizleme (IFD1)", "EXIF içinde küçük resim var"); } }
  return durum;
}

/* ------------------------------------------------------------------ biçim tarayıcıları */
async function jpegTara(file, t) {
  const b = await u8(file.slice(0, Math.min(file.size, 8 * 1024 * 1024)));
  ["EXIF", "GPS", "IPTC", "XMP", "Yorum (COM)", "ICC profili", "Küçük resim"].forEach((k) => t.bak(k));
  let o = 2;
  while (o + 4 <= b.length && b[o] === 0xff) {
    const m = b[o + 1];
    if (m === 0xff) { o++; continue; }
    if (m === 0xda || m === 0xd9) break;
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { o += 2; continue; }
    const uz = (b[o + 2] << 8) | b[o + 3]; const g = b.subarray(o + 4, o + 2 + uz);
    if (m === 0xe1 && ascii(g, 0, 6) === "Exif\0\0") tiffAlanlari(g, 6, t);
    else if (m === 0xe1 && ascii(g, 0, 28).startsWith("http://ns.adobe.com/xap/1.0/")) xmpAlanlari(metinDec.decode(g.subarray(29)), t);
    else if (m === 0xe1 && ascii(g, 0, 33).startsWith("http://ns.adobe.com/xmp/extension/")) t.ekle("XMP", "XMP uzantı bloğu", ikili(g.length));
    else if (m === 0xed && ascii(g, 0, 9) === "Photoshop") iptcAlanlari(g.subarray(14), t);
    else if (m === 0xfe) t.ekle("Yorum (COM)", "JPEG yorumu", metinDec.decode(g));
    else if (m === 0xe2 && ascii(g, 0, 11) === "ICC_PROFILE") t.ekle("ICC profili", "Renk profili", `${g.length} bayt (renk doğruluğu için KORUNUR)`, false);
    else if (m === 0xe2 && ascii(g, 0, 4) === "MPF\0") t.ekle("EXIF", "MPF (çoklu resim) bloğu", ikili(g.length));
    else if (m >= 0xe1 && m <= 0xef && m !== 0xee) t.ekle("EXIF", `APP${m - 0xe0} uygulama bloğu`, `${ascii(g, 0, 12).replace(/[^\x20-\x7e]/g, "")} (${g.length} bayt)`);
    o += 2 + uz;
  }
}
async function pngTara(file, t) {
  const b = await u8(file.slice(0, Math.min(file.size, 16 * 1024 * 1024)));
  ["Metin parçaları", "EXIF", "GPS", "XMP", "Zaman (tIME)", "ICC profili"].forEach((k) => t.bak(k));
  const v = dv(b); let o = 8;
  while (o + 12 <= b.length) {
    const n = v.getUint32(o), tip = ascii(b, o + 4, 4), g = b.subarray(o + 8, o + 8 + n);
    if (tip === "tEXt") { const i = g.indexOf(0); t.ekle("Metin parçaları", `tEXt: ${ascii(g, 0, i)}`, metinDec.decode(g.subarray(i + 1))); }
    else if (tip === "zTXt") { const i = g.indexOf(0); let s = "(sıkıştırılmış)"; try { s = metinDec.decode(await inflateZlib(g.subarray(i + 2))); } catch { /* yok say */ } t.ekle("Metin parçaları", `zTXt: ${ascii(g, 0, i)}`, s); }
    else if (tip === "iTXt") { const i = g.indexOf(0); const ad = ascii(g, 0, i); const comp = g[i + 1]; let q = i + 3; while (q < g.length && g[q] !== 0) q++; q++; while (q < g.length && g[q] !== 0) q++; q++; let s; try { s = metinDec.decode(comp ? await inflateZlib(g.subarray(q)) : g.subarray(q)); } catch { s = "(çözülemedi)"; } if (/xmp/i.test(ad)) xmpAlanlari(s, t); else t.ekle("Metin parçaları", `iTXt: ${ad}`, s); }
    else if (tip === "eXIf") tiffAlanlari(g, 0, t);
    else if (tip === "tIME") t.ekle("Zaman (tIME)", "Son değiştirme zamanı", `${v.getUint16(o + 8)}-${g[2]}-${g[3]} ${g[4]}:${g[5]}:${g[6]}`);
    else if (tip === "iCCP") t.ekle("ICC profili", "Renk profili", `${ascii(g, 0, g.indexOf(0))} (renk doğruluğu için KORUNUR)`, false);
    if (tip === "IEND") break;
    o += 12 + n;
  }
}
async function inflateZlib(u) { return new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer()); }
async function webpTara(file, t) {
  const b = await u8(file.slice(0, Math.min(file.size, 32 * 1024 * 1024)));
  ["EXIF", "GPS", "XMP", "ICC profili"].forEach((k) => t.bak(k));
  const v = dv(b); let o = 12;
  while (o + 8 <= b.length) {
    const tip = ascii(b, o, 4), n = v.getUint32(o + 4, true), g = b.subarray(o + 8, o + 8 + n);
    if (tip === "EXIF") tiffAlanlari(g, ascii(g, 0, 6) === "Exif\0\0" ? 6 : 0, t);
    else if (tip === "XMP ") xmpAlanlari(metinDec.decode(g), t);
    else if (tip === "ICCP") t.ekle("ICC profili", "Renk profili", `${n} bayt (KORUNUR)`, false);
    o += 8 + n + (n & 1);
  }
}
async function gifTara(file, t) {
  const b = await u8(file.slice(0, Math.min(file.size, 64 * 1024 * 1024)));
  ["GIF yorumu", "XMP", "Uygulama uzantıları", "Düz metin uzantısı"].forEach((k) => t.bak(k));
  let o = 13; const flag = b[10]; if (flag & 0x80) o += 3 * (2 ** ((flag & 7) + 1));
  const altBloklar = (p) => { const bas = p, parca = []; while (p < b.length && b[p] !== 0) { parca.push(b.subarray(p + 1, p + 1 + b[p])); p += b[p] + 1; } return { son: p + 1, parca, bas }; };
  while (o < b.length) {
    if (b[o] === 0x3b) break;
    if (b[o] === 0x21) {
      const et = b[o + 1];
      if (et === 0xfe) { const r = altBloklar(o + 2); t.ekle("GIF yorumu", "Comment Extension", metinDec.decode(new Uint8Array(r.parca.flatMap((x) => [...x])))); o = r.son; }
      else if (et === 0xff) {
        const id = ascii(b, o + 3, 11); const r = altBloklar(o + 3 + 11 + 0 - 0 + 0);
        const rr = altBloklar(o + 14);
        if (id === "XMP DataXMP") xmpAlanlari(metinDec.decode(b.subarray(o + 14, rr.son)), t);
        else if (id === "NETSCAPE2.0" || id === "ANIMEXTS1.0") { /* animasyon döngüsü: yapısal, üst veri değil */ }
        else t.ekle("Uygulama uzantıları", `Uygulama: ${id}`, ikili(rr.son - o));
        o = rr.son; void r;
      } else if (et === 0x01) { const r = altBloklar(o + 2 + 13 + 0); t.ekle("Düz metin uzantısı", "Plain Text Extension", ikili(r.son - o)); o = r.son; }
      else { const r = altBloklar(o + 2 + (et === 0xf9 ? 0 : 0)); o = r.son; }
    } else if (b[o] === 0x2c) {
      const f2 = b[o + 9]; o += 10; if (f2 & 0x80) o += 3 * (2 ** ((f2 & 7) + 1)); o += 1;
      while (o < b.length && b[o] !== 0) o += b[o] + 1; o += 1;
    } else break;
  }
}
async function tiffTara(file, t) {
  if (file.size > BELLEK_TARAMA) { t.yok("EXIF", "Dosya bellek sınırını aşıyor"); return; }
  const b = await u8(file); tiffAlanlari(b, 0, t, { thumb: false });
}
export function heicOgeleri(b) {                                    // meta kutusundan Exif/XMP öğelerinin konumları
  const v = dv(b); const r = { ogeler: [], kutular: [] };
  const kutu = (o, son) => { const k = []; while (o + 8 <= son) { let n = v.getUint32(o), tip = ascii(b, o + 4, 4), h = 8; if (n === 1) { n = Number(v.getBigUint64(o + 8)); h = 16; } else if (n === 0) n = son - o; if (n < h || o + n > son) break; k.push({ tip, o, n, h }); o += n; } return k; };
  const ust = kutu(0, b.length); const meta = ust.find((k) => k.tip === "meta"); if (!meta) return r;
  const alt = kutu(meta.o + meta.h + 4, meta.o + meta.n);
  const iinf = alt.find((k) => k.tip === "iinf"), iloc = alt.find((k) => k.tip === "iloc"); if (!iinf || !iloc) return r;
  const ver = b[iinf.o + 8]; let p = iinf.o + 12 + (ver === 0 ? 2 : 4);
  const tipler = new Map(), isimler = new Map();
  for (const k of kutu(p, iinf.o + iinf.n)) {
    if (k.tip !== "infe") continue;
    const ev = b[k.o + 8]; if (ev < 2) continue;
    const id = ev === 2 ? v.getUint16(k.o + 12) : v.getUint32(k.o + 12);
    const tp = ascii(b, k.o + (ev === 2 ? 18 : 20), 4); tipler.set(id, tp);
    let q = k.o + (ev === 2 ? 22 : 24); let s = ""; while (q < k.o + k.n && b[q]) s += String.fromCharCode(b[q++]);
    isimler.set(id, s);
    if (tp === "mime") { let q2 = q + 1, ct = ""; while (q2 < k.o + k.n && b[q2]) ct += String.fromCharCode(b[q2++]); isimler.set(id, ct); }
  }
  const lv = b[iloc.o + 8]; let q = iloc.o + 12; const ob = b[q] >> 4, lb = b[q] & 15, bb = b[q + 1] >> 4, ib = lv === 1 || lv === 2 ? b[q + 1] & 15 : 0; q += 2;
  const oku = (n) => { let x = 0; for (let i = 0; i < n; i++) x = x * 256 + b[q++]; return x; };
  const say = lv < 2 ? oku(2) : oku(4);
  for (let i = 0; i < say; i++) {
    const id = lv < 2 ? oku(2) : oku(4); let yontem = 0; if (lv === 1 || lv === 2) yontem = oku(2) & 15; oku(2); const taban = oku(bb); const ne = oku(2);
    const ext = []; for (let j = 0; j < ne; j++) { if ((lv === 1 || lv === 2) && ib) oku(ib); const eo = oku(ob), el = oku(lb); ext.push({ ofs: taban + eo, uz: el }); }
    const tp = tipler.get(id); if (yontem === 0 && ext.length && (tp === "Exif" || (tp === "mime" && /xml|xmp/i.test(isimler.get(id) || "")))) r.ogeler.push({ id, tip: tp, ext });
  }
  return r;
}
async function heicTara(file, t) {
  ["EXIF", "GPS", "XMP", "Küçük resim"].forEach((k) => t.bak(k));
  if (file.size > BELLEK_TARAMA) { t.yok("EXIF", "Dosya bellek sınırını aşıyor"); return; }
  const b = await u8(file); const { ogeler } = heicOgeleri(b);
  for (const og of ogeler) {
    const e = og.ext[0]; if (!e || e.ofs + e.uz > b.length) continue;
    const g = b.subarray(e.ofs, e.ofs + e.uz);
    if (g.every((x) => x === 0)) continue;                          // sıfırlanmış = temiz
    if (og.tip === "Exif") { const tiff = 4 + (g.length > 4 ? new DataView(g.buffer, g.byteOffset).getUint32(0) : 0); try { tiffAlanlari(g, tiff, t); } catch { t.ekle("EXIF", "Exif öğesi", ikili(g.length)); } }
    else xmpAlanlari(metinDec.decode(g), t);
  }
}
const ISO_KAP = new Set(["moov", "trak", "mdia", "minf", "stbl", "udta", "ilst", "edts", "dinf"]);
async function isoTara(file, t) {
  ["Kutu: udta/meta", "Zaman damgaları", "uuid kutuları"].forEach((k) => t.bak(k));
  let o = 0; const MAC = 2082844800;
  const tarih = (s) => (s ? new Date((s - MAC) * 1000).toISOString().replace(/\.000Z$/, "Z") : "");
  const yuru = async (blob, taban, son, derin) => {
    let p = 0; const b = await u8(blob);
    while (p + 8 <= b.length) {
      let n = dv(b).getUint32(p), tip = ascii(b, p + 4, 4), h = 8; if (n === 1) { n = Number(dv(b).getBigUint64(p + 8)); h = 16; } else if (n === 0) n = b.length - p; if (n < h || p + n > b.length) break;
      const g = b.subarray(p + h, p + n);
      if (tip === "mvhd" || tip === "tkhd" || tip === "mdhd") { const ver = g[0]; const c = ver === 1 ? Number(dv(g).getBigUint64(4)) : dv(g).getUint32(4), m = ver === 1 ? Number(dv(g).getBigUint64(12)) : dv(g).getUint32(8); if (c || m) t.ekle("Zaman damgaları", `${tip} oluşturma/değiştirme`, `${tarih(c)} / ${tarih(m)}`); }
      else if (tip === "uuid") t.ekle("uuid kutuları", "uuid kutusu", ikili(n));
      else if (tip === "meta") { t.ekle("Kutu: udta/meta", "meta kutusu", ikili(n)); await yuruKutu(g.subarray(4), t, tarih); }
      else if (tip === "udta") { t.ekle("Kutu: udta/meta", "udta kutusu", ikili(n)); await yuruKutu(g, t, tarih); }
      else if (ISO_KAP.has(tip) && derin < 6) await yuru(new Blob([g]), 0, 0, derin + 1);
      p += n;
    }
  };
  const ust = file.size; while (o + 8 <= ust) { const bas = await u8(file.slice(o, o + 16)); let n = dv(bas).getUint32(0), tip = ascii(bas, 4, 4), h = 8; if (n === 1) { n = Number(dv(bas).getBigUint64(8)); h = 16; } else if (n === 0) n = ust - o; if (n < h || o + n > ust) break; if (["moov", "meta", "uuid"].includes(tip) && n < 256 * 1024 * 1024) await yuru(file.slice(o, o + n), 0, 0, 0); o += n; }
}
async function yuruKutu(b, t, tarih) {                              // udta/ilst içindeki etiketler (©nam, ©ART …)
  let p = 0; const v = dv(b);
  while (p + 8 <= b.length) {
    const n = v.getUint32(p), tip = ascii(b, p + 4, 4); if (n < 8 || p + n > b.length) break;
    const g = b.subarray(p + 8, p + n);
    if (tip === "ilst") await yuruKutu(g, t, tarih);
    else if (tip.charCodeAt(0) === 0xa9 || ["covr", "----", "cprt", "desc", "aART", "trkn", "disk", "tmpo", "cpil"].includes(tip)) {
      const d = ascii(g, 4, 4) === "data" ? g.subarray(16) : g; t.ekle("Kutu: udta/meta", `Etiket ${tip.replace("©", "©")}`, tip === "covr" ? ikili(d.length) : metinDec.decode(d));
    }
    p += n;
  }
}
const ID3_ADLARI = { TIT2: "Başlık", TPE1: "Sanatçı", TALB: "Albüm", TYER: "Yıl", TDRC: "Kayıt tarihi", TCON: "Tür", TCOM: "Besteci", TENC: "Kodlayan", TSSE: "Kodlayıcı yazılımı", TPUB: "Yayıncı", TRCK: "Parça no", COMM: "Yorum", USLT: "Şarkı sözü", APIC: "Kapak resmi", PRIV: "Özel veri (PRIV)", GEOB: "Gömülü nesne", WXXX: "URL", TXXX: "Özel metin", UFID: "Benzersiz kimlik", TCOP: "Telif", TOWN: "Sahibi", TDAT: "Tarih", TIME: "Saat", TLEN: "Uzunluk" };
async function mp3Tara(file, t) {
  ["ID3v2", "ID3v1", "APE etiketi"].forEach((k) => t.bak(k));
  const bas = await u8(file.slice(0, 10));
  if (ascii(bas, 0, 3) === "ID3") {
    const sz = (bas[6] << 21) | (bas[7] << 14) | (bas[8] << 7) | bas[9]; const b = await u8(file.slice(0, Math.min(file.size, 10 + sz)));
    const ver = bas[3]; let o = 10;
    if (bas[5] & 0x40) { o += ver === 4 ? ((b[10] << 21) | (b[11] << 14) | (b[12] << 7) | b[13]) : dv(b).getUint32(10); }
    while (o + 10 <= b.length) {
      const id = ver === 2 ? ascii(b, o, 3) : ascii(b, o, 4); if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
      const hs = ver === 2 ? 6 : 10; const n = ver === 2 ? (b[o + 3] << 16) | (b[o + 4] << 8) | b[o + 5] : ver === 4 ? (b[o + 4] << 21) | (b[o + 5] << 14) | (b[o + 6] << 7) | b[o + 7] : dv(b).getUint32(o + 4);
      const g = b.subarray(o + hs, o + hs + n); const ad = ID3_ADLARI[id] || id;
      if (id[0] === "T" && id !== "TXXX") { const e = g[0]; const dec = new TextDecoder(e === 1 ? "utf-16" : e === 2 ? "utf-16be" : e === 3 ? "utf-8" : "latin1"); t.ekle("ID3v2", `${id} ${ad}`, dec.decode(g.subarray(1))); }
      else t.ekle("ID3v2", `${id} ${ad}`, ikili(n));
      o += hs + n;
    }
    if (o <= 10 && sz) t.ekle("ID3v2", "ID3v2 başlığı", ikili(sz));
  }
  if (file.size > 128) { const k = await u8(file.slice(file.size - 128)); if (ascii(k, 0, 3) === "TAG") { const al = (a, n) => metinDec.decode(k.subarray(a, a + n)).replace(/\0.*$/, ""); t.ekle("ID3v1", "Başlık/Sanatçı/Albüm", `${al(3, 30)} / ${al(33, 30)} / ${al(63, 30)}`); } }
  if (file.size > 160) { const k = await u8(file.slice(file.size - 160, file.size)); if (ascii(k, 0, 160).includes("APETAGEX")) t.ekle("APE etiketi", "APEv2 etiketi", "var"); }
}
async function flacTara(file, t) {
  ["Vorbis yorumları", "Kapak/Resim", "Uygulama blokları", "Cue sheet"].forEach((k) => t.bak(k));
  const b = await u8(file.slice(0, Math.min(file.size, 16 * 1024 * 1024))); let o = 4;
  while (o + 4 <= b.length) {
    const son = b[o] & 0x80, tip = b[o] & 0x7f, n = (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]; const g = b.subarray(o + 4, o + 4 + n);
    if (tip === 4) { const v = dv(g); let p = 0; const vn = v.getUint32(p, true); t.ekle("Vorbis yorumları", "Vendor (kodlayıcı)", metinDec.decode(g.subarray(4, 4 + vn))); p = 4 + vn; const say = v.getUint32(p, true); p += 4; for (let i = 0; i < say && p + 4 <= g.length; i++) { const l = v.getUint32(p, true); const s = metinDec.decode(g.subarray(p + 4, p + 4 + l)); const e = s.indexOf("="); t.ekle("Vorbis yorumları", e > 0 ? s.slice(0, e) : "Yorum", e > 0 ? s.slice(e + 1) : s); p += 4 + l; } }
    else if (tip === 6) t.ekle("Kapak/Resim", "PICTURE bloğu", ikili(n));
    else if (tip === 2) t.ekle("Uygulama blokları", "APPLICATION bloğu", ikili(n));
    else if (tip === 5) t.ekle("Cue sheet", "CUESHEET bloğu", ikili(n));
    o += 4 + n; if (son) break;
  }
}

/* ------------------------------------------------------------------ PDF */
/** JPEG 2000 (JP2/JPX) kutu ve COM taraması: xml/uuid/jp2i/asoc kutuları, ICC renk tanımı (colr yöntem 2/3) ve COM yorum işaretçileri sayılır.
 *  Ayrıştırılamazsa null (→ "taranamadı"). Yalnızca ana başlık/kutu düzeyi; görüntü verisi okunmaz. */
export function jp2Tara(b) {
  try {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength); const s = { xml: 0, uuid: 0, hak: 0, icc: 0, com: 0 };
    const tip = (o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
    const kod = (bas, bit) => {
      if (b[bas] !== 0xff || b[bas + 1] !== 0x4f) throw new Error("kod akımı");
      let i = bas + 2;
      while (i + 4 <= bit && b[i] === 0xff) { const m = b[i + 1]; if (m === 0x90) return; const uz = dv.getUint16(i + 2); if (m === 0x64) s.com++; i += 2 + uz; }
    };
    if (b.length > 1 && b[0] === 0xff && b[1] === 0x4f) { kod(0, b.length); return s; }       // çıplak kod akımı
    const kutular = (bas, bit, derin) => {
      let i = bas;
      while (i + 8 <= bit) {
        let uz = dv.getUint32(i), baslik = 8; const t = tip(i + 4);
        if (uz === 1) { uz = Number(dv.getBigUint64(i + 8)); baslik = 16; } else if (uz === 0) uz = bit - i;
        if (uz < baslik || i + uz > bit) throw new Error("kutu");
        if (t === "xml ") s.xml++; else if (t === "uuid") s.uuid++; else if (t === "jp2i" || t === "asoc") s.hak++;
        else if (t === "jp2h" && derin < 2) kutular(i + baslik, i + uz, derin + 1);
        else if (t === "colr") { const y = b[i + baslik]; if (y === 2 || y === 3) s.icc++; }
        else if (t === "jp2c") kod(i + baslik, i + uz);
        i += uz;
      }
    };
    kutular(0, b.length, 0); return s;
  } catch { return null; }
}

async function pdfTara(file, t, PDFLib, derinlik) {
  ["Belge bilgisi (Info)", "XMP", "Sayfa/nesne üst verisi", "Ek dosyalar", "Betik (JavaScript)", "Açıklamalar (yazar)"].forEach((k) => t.bak(k));
  const gomulu = [];
  if (!PDFLib?.PDFDocument) { t.yok("Belge bilgisi (Info)", "pdf-lib yüklenemedi"); return gomulu; }
  if (file.size > BELLEK_TARAMA) { t.yok("Belge bilgisi (Info)", "Dosya bellek sınırını aşıyor"); return gomulu; }
  const { PDFDocument, PDFName, PDFDict, PDFRawStream, PDFString, PDFHexString, PDFArray, PDFRef, decodePDFRawStream } = PDFLib;
  let doc;
  try { doc = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false, ignoreEncryption: false }); }
  catch (h) { t.yok("Belge bilgisi (Info)", /encrypt/i.test(String(h?.message)) ? "Şifreli PDF: içerik okunamadı" : "PDF çözümlenemedi"); return gomulu; }
  const ctx = doc.context; const metin = (x) => { if (!x) return ""; if (x.decodeText) return x.decodeText(); if (x.asString) return x.asString(); if (x.toString) return String(x).replace(/^\/|^\(|\)$/g, ""); return ""; };
  const info = ctx.trailerInfo?.Info ? ctx.lookup(ctx.trailerInfo.Info) : null;
  if (info?.entries) for (const [k, v] of info.entries()) { const d = metin(ctx.lookup(v)); if (d) t.ekle("Belge bilgisi (Info)", String(k).replace(/^\//, ""), d); }
  const cat = doc.catalog; const md = cat.get(PDFName.of("Metadata"));
  if (md) { try { const s = ctx.lookup(md); xmpAlanlari(metinDec.decode(decodePDFRawStream(s).decode()), t); } catch { t.ekle("XMP", "XMP akışı", "okunamadı"); } }
  const nm = cat.lookup?.(PDFName.of("Names")); const ef = nm?.lookup?.(PDFName.of("EmbeddedFiles"));
  if (ef) t.ekle("Ek dosyalar", "Gömülü ek dosyalar (EmbeddedFiles)", "var — içerikleri bu araçla temizlenmez, ayrıca elden geçir", false);
  if (nm?.has?.(PDFName.of("JavaScript")) || cat.has(PDFName.of("OpenAction"))) t.ekle("Betik (JavaScript)", "JavaScript / OpenAction", "var — çalışan betik içerir olabilir", false);
  let imgMeta = 0, imgIcc = 0, jpx = 0, jpxTarandi = 0, jpxXml = 0, jpxUuid = 0, jpxHak = 0, jpxIcc = 0, jpxCom = 0, nesneMeta = 0, pieceInfo = 0, thumb = 0, sayac = 0, anotYazar = 0, resim = 0, jpegResim = 0, jpegGomuluAlan = 0;
  for (const [ref, nesne] of ctx.enumerateIndirectObjects()) {
    sayac++; if (sayac > 200000) break;
    const d = nesne instanceof PDFRawStream ? nesne.dict : nesne instanceof PDFDict ? nesne : null; if (!d) continue;
    if (d.has(PDFName.of("PieceInfo"))) pieceInfo++;
    if (d.has(PDFName.of("Thumb"))) thumb++;
    if (d.has(PDFName.of("Metadata")) && ref !== md) nesneMeta++;
    if (d.has(PDFName.of("T")) && (d.get(PDFName.of("Subtype"))?.toString?.() || "").length && /Annot|Text|FreeText|Highlight|Stamp|Ink/i.test(String(d.get(PDFName.of("Subtype"))))) anotYazar++;
    if (nesne instanceof PDFRawStream && String(d.get(PDFName.of("Subtype"))) === "/Image") {
      resim++; const f = String(d.get(PDFName.of("Filter")) || "");
      if (d.has(PDFName.of("Metadata"))) imgMeta++;
      try { const cs = d.lookup(PDFName.of("ColorSpace")); if (cs && cs.get && String(cs.get(0)) === "/ICCBased") imgIcc++; } catch { /* yok say */ }
      if (/JPXDecode/.test(f)) {
        jpx++;
        if (f.replace(/[\s\[\]]/g, "") === "/JPXDecode" && nesne.contents.length < 60 * 1024 * 1024) {
          const j = jp2Tara(nesne.contents);
          if (j) { jpxTarandi++; jpxXml += j.xml; jpxUuid += j.uuid; jpxHak += j.hak; jpxIcc += j.icc; jpxCom += j.com; }
        }
      }
      if (/DCTDecode/.test(f) && jpegResim < 60 && nesne.contents.length < 40 * 1024 * 1024) {
        jpegResim++; const alt = toplayici(); await jpegTara(new Blob([nesne.contents]), alt); const sonuc = alt.bitir("jpeg");
        if (sonuc.alanlar.length) { jpegGomuluAlan += sonuc.alanlar.length; gomulu.push({ ad: `PDF görseli (nesne ${ref.objectNumber})`, tur: "jpeg", alanlar: sonuc.alanlar, kapsam: sonuc.kapsam }); }
      }
    }
  }
  if (nesneMeta) t.ekle("Sayfa/nesne üst verisi", "Nesne XMP akışları (/Metadata)", `${nesneMeta} nesne`);
  if (pieceInfo) t.ekle("Sayfa/nesne üst verisi", "Uygulama özel verisi (/PieceInfo)", `${pieceInfo} nesne`);
  if (thumb) t.ekle("Sayfa/nesne üst verisi", "Sayfa küçük resimleri (/Thumb)", `${thumb} sayfa`);
  if (anotYazar) t.ekle("Açıklamalar (yazar)", "Açıklama/not yazarı (/T)", `${anotYazar} açıklama — yazar adı içerir olabilir`, false);
  if (imgMeta) t.ekle("Gömülü görseller", "Görsel XMP akışı (/Metadata)", `${imgMeta} görsel`);
  if (imgIcc) t.ekle("Gömülü görseller", "Görsel ICC renk profili", `${imgIcc} görsel — standart modda renk doğruluğu için KORUNUR; derin temizlikte cihaz renk uzayına çevrilir`, false);
  if (jpxXml) t.ekle("Gömülü görseller (JPX)", "JPX XML kutusu (XMP/IPTC olabilir)", `${jpxXml} kutu`);
  if (jpxUuid) t.ekle("Gömülü görseller (JPX)", "JPX UUID kutusu (EXIF/XMP/IPTC olabilir)", `${jpxUuid} kutu`);
  if (jpxHak) t.ekle("Gömülü görseller (JPX)", "JPX telif/ilişki kutusu (jp2i/asoc)", `${jpxHak} kutu`);
  if (jpxCom) t.ekle("Gömülü görseller (JPX)", "JPX COM yorum işaretçisi", `${jpxCom} işaretçi`);
  if (jpxIcc) t.ekle("Gömülü görseller (JPX)", "JPX gömülü ICC renk profili", `${jpxIcc} görsel — standart modda renk doğruluğu için KORUNUR; derin temizlikte sıfırlanır`, false);
  if (jpx && jpxTarandi < jpx) t.yok("Gömülü görseller (JPX)", `${jpx - jpxTarandi} JPEG2000 görselin kutuları ayrıştırılamadı (sıkıştırma zinciri/boyut): içerideki üst veri BİLİNMİYOR`);
  else if (jpx) t.bak("Gömülü görseller (JPX)");
  else if (resim) t.bak("Gömülü görseller");
  void PDFString; void PDFHexString; void PDFArray; void PDFRef; void jpegGomuluAlan; void derinlik;
  return gomulu;
}

/* ------------------------------------------------------------------ ZIP / OOXML / ODF */
async function zipOku(file, g) {
  const yl = await u8(file.slice(g.ofs, g.ofs + 30)); const v = dv(yl);
  const ds = g.ofs + 30 + v.getUint16(26, true) + v.getUint16(28, true);
  const ham = await u8(file.slice(ds, ds + g.csize));
  return g.yontem === 8 ? inflateRaw(ham) : ham;
}
const xmlDegerleri = (xml, katman, t, atla = /^$/) => { for (const m of xml.matchAll(/<((?:dc|dcterms|cp|meta|office|dc|xmp)?:?[A-Za-z][A-Za-z0-9]*)(?:\s[^>]*)?>([^<]+)<\/\1>/g)) { const ad = m[1], d = m[2].trim(); if (d && !atla.test(ad) && !/^(Properties|coreProperties)$/.test(ad)) t.ekle(katman, ad, d); } };
async function zipTara(file, ad, t, PDFLib, derinlik, tur) {
  let girdiler, cdOfs;
  try { ({ girdiler, cdOfs } = await zipMerkeziDizin(file)); } catch (h) { t.yok("Arşiv yapısı", String(h?.message || "ZIP okunamadı").slice(0, 120)); return []; }
  const gomulu = []; void cdOfs;
  ["Belge özellikleri", "Küçük resim", "Zaman damgaları", "Extra alanlar / yorumlar", "Yorumlar ve izleme", "Gömülü dosyalar"].forEach((k) => t.bak(k));
  const tarihler = new Set(); let eks = 0;
  for (const g of girdiler) { if (g.extraBayt.length) eks++; }
  const kuyruk = await u8(file.slice(Math.max(0, file.size - 66000)));
  let eo = -1; for (let i = kuyruk.length - 22; i >= 0; i--) if (kuyruk[i] === 0x50 && kuyruk[i + 1] === 0x4b && kuyruk[i + 2] === 5 && kuyruk[i + 3] === 6) { eo = i; break; }
  if (eo >= 0) { const yz = dv(kuyruk).getUint16(eo + 20, true); if (yz) t.ekle("Extra alanlar / yorumlar", "Arşiv yorumu", metinDec.decode(kuyruk.subarray(eo + 22, eo + 22 + yz))); }
  { // merkezi dizinden tarih/yorum uzunlukları
    const cd = await u8(file.slice(cdOfs, Math.min(file.size, cdOfs + 8 * 1024 * 1024))); const v = dv(cd); let o = 0, yorumlu = 0;
    while (o + 46 <= cd.length && v.getUint32(o, true) === 0x02014b50) { const tm = v.getUint16(o + 12, true), dt = v.getUint16(o + 14, true); if (dt !== 0x21 || tm !== 0) tarihler.add(`${dt}:${tm}`); const nL = v.getUint16(o + 28, true), eL = v.getUint16(o + 30, true), cL = v.getUint16(o + 32, true); if (cL) yorumlu++; o += 46 + nL + eL + cL; }
    if (tarihler.size) t.ekle("Zaman damgaları", "Girdi zaman damgaları", `${girdiler.length} girdi için ${tarihler.size} farklı tarih/saat değeri (1980-01-01 dışında)`);
    if (yorumlu) t.ekle("Extra alanlar / yorumlar", "Girdi yorumları", `${yorumlu} girdide yorum`);
  }
  if (eks) t.ekle("Extra alanlar / yorumlar", "Extra alanlar (genişletilmiş zaman, UID/GID)", `${eks} girdide`);
  const bul = (a) => girdiler.find((g) => g.ad === a);
  const oku = async (a) => { const g = bul(a); return g && !(g.bayrak & 1) && g.usize < 8 * 1024 * 1024 ? metinDec.decode(await zipOku(file, g)) : null; };
  if (tur === "ooxml") {
    for (const a of ["docProps/core.xml", "docProps/app.xml", "docProps/custom.xml"]) { try { const x = await oku(a); if (x) xmlDegerleri(x, "Belge özellikleri", t, /^(vt:.*|Template|DocSecurity|ScaleCrop|LinksUpToDate|SharedDoc|HyperlinksChanged|AppVersion)$/); } catch { t.yok("Belge özellikleri", `${a} okunamadı`); } }
    if (girdiler.some((g) => /^docProps\/thumbnail\./i.test(g.ad))) t.ekle("Küçük resim", "docProps/thumbnail", "belgenin ilk sayfa önizlemesi var");
    const yo = girdiler.filter((g) => /(^|\/)(comments\d*|commentsExtended|commentsIds)\.xml$/i.test(g.ad) || /^ppt\/comments\//.test(g.ad) || /^xl\/threadedComments\//.test(g.ad));
    if (yo.length) t.ekle("Yorumlar ve izleme", "Yorum dosyaları", `${yo.length} dosya (yorum yazarı/metni içerir)`, false);
    if (girdiler.some((g) => /(^|\/)people\.xml$/.test(g.ad))) t.ekle("Yorumlar ve izleme", "people.xml (yazar listesi)", "var", false);
    for (const dosya of ["word/document.xml", "xl/workbook.xml"]) { const x = await oku(dosya); if (x) { const ins = (x.match(/<w:ins\b/g) || []).length, del = (x.match(/<w:del\b/g) || []).length; if (ins + del) t.ekle("Yorumlar ve izleme", "İzlenen değişiklikler (revizyon)", `${ins} ekleme, ${del} silme — yazar/tarih içerir`, false); const yaz = new Set([...x.matchAll(/w:author="([^"]+)"/g)].map((m) => m[1])); if (yaz.size) t.ekle("Yorumlar ve izleme", "Değişiklik yazarları", [...yaz].slice(0, 6).join(", "), false); const rs = x.match(/w:rsid\w*="[0-9A-F]{8}"/g); if (rs) t.ekle("Yorumlar ve izleme", "rsid (düzenleme oturumu) kimlikleri", `${new Set(rs).size} farklı kimlik`, false); } }
    if (girdiler.some((g) => /^customXml\//.test(g.ad))) t.ekle("Gömülü dosyalar", "customXml parçaları", "var", false);
    if (girdiler.some((g) => /vbaProject\.bin$/.test(g.ad))) t.ekle("Gömülü dosyalar", "VBA makro projesi", "var", false);
    if (girdiler.some((g) => /printerSettings/.test(g.ad))) t.ekle("Gömülü dosyalar", "Yazıcı ayarları (printerSettings)", "var — cihaz/yazıcı adı içerebilir", false);
  } else if (tur === "odf") {
    try { const x = await oku("meta.xml"); if (x) xmlDegerleri(x, "Belge özellikleri", t, /^(office:.*|meta:document-statistic)$/); for (const m of x.matchAll(/<meta:user-defined meta:name="([^"]+)"[^>]*>([^<]*)</g)) t.ekle("Belge özellikleri", `Özel: ${m[1]}`, m[2]); } catch { t.yok("Belge özellikleri", "meta.xml okunamadı"); }
    if (girdiler.some((g) => /^Thumbnails\//i.test(g.ad))) t.ekle("Küçük resim", "Thumbnails/", "belge önizlemesi var");
    const ic = await oku("content.xml"); if (ic) { const ch = (ic.match(/<text:tracked-changes\b/g) || []).length, an = (ic.match(/<office:annotation\b/g) || []).length; if (ch) t.ekle("Yorumlar ve izleme", "İzlenen değişiklikler", "var", false); if (an) t.ekle("Yorumlar ve izleme", "Yorumlar (annotation)", `${an} yorum (yazar içerir)`, false); }
  }
  if (derinlik < 2) {                                               // GÖMÜLÜ dosyalar: ayrı envanter
    let n = 0, atlanan = 0;
    for (const g of girdiler) {
      if (!MEDYA_UZ.test(g.ad) || g.bayrak & 1) { if (MEDYA_UZ.test(g.ad)) { atlanan++; } continue; }
      if (g.usize > 60 * 1024 * 1024 || n >= 150) { atlanan++; continue; }
      n++; try { const u = await zipOku(file, g); const alt = await metadataTara(new Blob([u]), g.ad, { PDFLib, derinlik: derinlik + 1 }); if (alt.alanlar.length || alt.gomulu.length || alt.kapsam.some((k) => k.durum === "taranamadi")) gomulu.push({ ad: g.ad, tur: alt.tur, alanlar: alt.alanlar, kapsam: alt.kapsam, gomulu: alt.gomulu }); } catch { atlanan++; }
    }
    t.bak("Gömülü dosyalar");
    if (atlanan) t.yok("Gömülü dosyalar (atlananlar)", `${atlanan} gömülü dosya şifreli/çok büyük/okunamaz olduğu için taranamadı`);
  } else t.yok("Gömülü dosyalar (iç içe)", "İç içe arşiv derinliği sınırı (2) aşıldı");
  void ad;
  return gomulu;
}

/* ------------------------------------------------------------------ ana giriş */
export async function metadataTara(blob, ad, { PDFLib = null, derinlik = 0 } = {}) {
  const bas = await u8(blob.slice(0, 16));
  let tur = turTespit(ad, bas);
  const t = toplayici();
  if (!tur) { const uz = (String(ad).toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1]; return { ...t.bitir(uz || "bilinmiyor"), desteklenmiyor: true }; }
  let gomulu = [];
  try {
    if (tur === "jpeg") await jpegTara(blob, t); else if (tur === "png") await pngTara(blob, t); else if (tur === "webp") await webpTara(blob, t);
    else if (tur === "gif") await gifTara(blob, t); else if (tur === "tiff") await tiffTara(blob, t); else if (tur === "heic") await heicTara(blob, t);
    else if (tur === "iso") await isoTara(blob, t); else if (tur === "mp3") await mp3Tara(blob, t); else if (tur === "flac") await flacTara(blob, t);
    else if (tur === "pdf") gomulu = await pdfTara(blob, t, PDFLib, derinlik);
    else gomulu = await zipTara(blob, ad, t, PDFLib, derinlik, tur);
  } catch (h) { t.yok("Tarama", `Bu katman okunurken hata: ${String(h?.message || h).slice(0, 100)}`); }
  return t.bitir(tur, gomulu);
}
