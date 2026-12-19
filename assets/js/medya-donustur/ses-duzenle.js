/*
 * assets/js/medya-donustur/ses-duzenle.js — Ses Kesici & Birleştirici (Medya Araçları › ✂️ Ses Kesici sekmesi).
 *
 * NE İŞE YARAR (sade): Bir ses/video dosyasının sesini açarsın; dalga şeklinde istediğin bölümü SİLERSİN ya da yalnız onu TUTARSIN;
 * başka ses dosyalarını sona EKLEYİP BİRLEŞTİRİRSİN; istediğin biçimde indirirsin. Dosya adı/uzantısı fark etmez.
 *
 * NASIL ÇALIŞIR:
 *  • Tarayıcı modu (varsayılan): dosya cihazında çözülür (gerçek yüzde + kalan süre ile). Hiçbir şey sunucuya gitmez.
 *      Çözme: mediabunny/WebCodecs ile AKIŞLI (uzun kayıtlar için, ilerleme gerçek); olmazsa decodeAudioData (küçük dosyalar).
 *  • Sunucu modu (isteğe bağlı, "Sunucuyu uyandır"): tarayıcının tanımadığı biçimler (WMA, AMR, AC3, AIFF…) ya da çok uzun kayıtlar için
 *      dosya geçici olarak ffmpeg'e gönderilir; sunucuda kesilir/dönüştürülür, sonuç iner, sunucudaki kopya silinir. Birleştirme yalnız tarayıcı modundadır.
 *  • Düzenleme "kesim listesi"dir (EDL): bellekte kopya çıkmaz, geri al sınırsızdır; yalnız indirirken birleşik ses üretilir.
 * GÜVENLİK: innerHTML yok (el()); iş bitince/sıfırlanınca ses verisi bırakılır.
 */
import { el, indir, bayt, adsizAl } from "../donusturucu/ortak.js";
import { lameYukle, sesCoz, nefes } from "./ses-ortak.js";
import { mediabunnyYukle } from "../medya-transkript/ses-akis.js";
import { BELGE_WORKER } from "../donusturucu/sunucu-donustur.js";
import { supabase } from "../core/supabase-client.js";
import { sunucuUyandirKutusu, uyandirmaYetkisi } from "../core/sunucu-uyandir.js";
import { hata as trHata } from "../core/hata-metni.js";

/* ───────────────────────── saf yardımcılar (test edilebilir) ───────────────────────── */
/** saniye → "sa:dk:sn.d" (her zaman saat dahil: 0:03:25.4) */
export const sureYaz = (sn) => { sn = Math.max(0, sn || 0); const sa = Math.floor(sn / 3600), d = Math.floor((sn - sa * 3600) / 60), s = sn - sa * 3600 - d * 60, p = (x) => (x < 10 ? "0" : "") + x; return `${sa}:${p(d)}:${s < 10 ? "0" : ""}${s.toFixed(1)}`; };
/** kısa okunur süre (özet için): 3 sa 25 dk 04 sn */
export const sureOzet = (sn) => { sn = Math.max(0, Math.round(sn || 0)); const sa = Math.floor(sn / 3600), d = Math.floor((sn % 3600) / 60), s = sn % 60; return `${sa ? sa + " sa " : ""}${sa || d ? d + " dk " : ""}${s} sn`; };
/** "1:23.5", "83,5", "1:02:03" → saniye; geçersizse null */
export function sureCoz(m) {
  const t = String(m || "").trim().replace(",", "."); if (!t) return null;
  const p = t.split(":"); if (p.length > 3 || p.some((x) => !/^\d+(\.\d+)?$/.test(x))) return null;
  return p.reduce((a, x) => a * 60 + Number(x), 0);
}
const topUzun = (edl) => edl.reduce((a, g) => a + (g.b - g.a), 0);
/** parçanın yerel [u0,u1) bölümü (efekt özellikleri korunur; kesilen uçta yumuşatma düşer) */
const parca = (g, u0, u1) => { const u = g.b - g.a, o = { ...g, a: g.a + u0, b: g.a + u1 }; if (u0 > 0) o.fi = 0; if (u1 < u) o.fo = 0; return o; };
/** Kesim listesinde [x,y) (zaman çizelgesi örnek indeksleri) aralığını siler → yeni liste */
export function edlSil(edl, x, y) {
  const o = []; let t = 0;
  for (const g of edl) {
    const u = g.b - g.a, bas = t, son = t + u; t = son;
    if (y <= bas || x >= son) { o.push(g); continue; }
    if (x > bas) o.push(parca(g, 0, x - bas));
    if (y < son) o.push(parca(g, y - bas, u));
  }
  return o;
}
/** x konumunda bir parçayı ikiye böler (yalnız konum parçanın içindeyse) */
export function edlBol(edl, x) {
  const o = []; let t = 0;
  for (const g of edl) { const u = g.b - g.a, bas = t; t += u; if (x > bas && x < bas + u) o.push(parca(g, 0, x - bas), parca(g, x - bas, u)); else o.push(g); }
  return o;
}
/** [x,y) aralığının parçaları (kopyalama/kesme panosu için) */
export function edlAl(edl, x, y) {
  const o = []; let t = 0;
  for (const g of edlBol(edlBol(edl, x), y)) { const u = g.b - g.a, bas = t; t += u; if (bas >= x && bas + u <= y && u > 0) o.push({ ...g }); }
  return o;
}
export function edlTut(edl, x, y) { return edlAl(edl, x, y); }
/** [x,y) içindeki parçalara fn(g, sira, adet) uygular (önce uçlardan böler) */
export function edlOzellik(edl, x, y, fn) {
  const p = edlBol(edlBol(edl, x), y), ic = []; let t = 0;
  p.forEach((g, i) => { const u = g.b - g.a; if (t >= x && t + u <= y && u > 0) ic.push(i); t += u; });
  return p.map((g, i) => { const s = ic.indexOf(i); return s < 0 ? g : fn({ ...g }, s, ic.length); });
}
/** boş parçaları atar (bitişik parçaları kendiliğinden BİRLEŞTİRMEZ: bölünmüş parçalar ayrı taşınabilsin) */
export function edlBirlestir(edl) { return edl.filter((g) => g.b - g.a > 0); }
/** x konumuna `yeni` parçalarını ekler; gerekirse mevcut parçayı ortadan böler */
export function edlEkle(edl, x, yeni) {
  const o = []; let t = 0, bitti = false;
  for (const g of edl) {
    const u = g.b - g.a, bas = t, son = t + u; t = son;
    if (!bitti && x <= bas) { o.push(...yeni); bitti = true; }
    if (!bitti && x < son) { o.push(parca(g, 0, x - bas), ...yeni, parca(g, x - bas, u)); bitti = true; continue; }
    o.push(g);
  }
  if (!bitti) o.push(...yeni);
  return o;
}
/** i. parçayı j. sıraya taşır */
export function edlTasi(edl, i, j) {
  if (i < 0 || i >= edl.length || j < 0 || j >= edl.length || i === j) return edl;
  const o = edl.slice(); const [g] = o.splice(i, 1); o.splice(j, 0, g); return o;
}
/** parça başlangıç/bitiş örnek indeksleri */
export function edlSinirlari(edl) { let t = 0; return edl.map((g) => { const a = t; t += g.b - g.a; return { ...g, x0: a, x1: t }; }); }
/** Kesim listesi + ilk kaynak → ilk kaynaktaki (orijinal zaman) SİLİNEN aralıklar [[a,b],…] sn; yalnız kaynak 0 varsa ve efekt yoksa geçerli, değilse null */
export function silinenAraliklar(edl, kaynakUzun, rate) {
  if (edl.some((g) => g.k !== 0 || (g.g != null && g.g !== 1) || g.fi || g.fo)) return null;
  const o = []; let son = 0;
  for (const g of edl) { if (g.a > son) o.push([son / rate, g.a / rate]); son = Math.max(son, g.b); }
  if (son < kaynakUzun) o.push([son / rate, kaynakUzun / rate]);
  // başa sığmayan sıra dışı birleştirmeler (kaynak içinde geri atlama) sunucuda anlatılamaz
  for (let i = 1; i < edl.length; i++) if (edl[i].a < edl[i - 1].b) return null;
  return o.filter(([a, b]) => b - a > 0.001);
}
/** doğrusal örnek hızı dönüşümü (düzenleme için yeterli) */
function yenidenOrnekle(x, rate, hedef) {
  if (rate === hedef) return x; const oran = rate / hedef, n = Math.floor(x.length / oran), y = new Float32Array(n);
  for (let i = 0; i < n; i++) { const p = i * oran, i0 = Math.floor(p), f = p - i0; y[i] = x[i0] * (1 - f) + (x[Math.min(x.length - 1, i0 + 1)] || 0) * f; }
  return y;
}
export function kanallaEsle(kanal, hedefK) {
  if (kanal.length === hedefK) return kanal;
  if (hedefK === 1) { const n = kanal[0].length, m = new Float32Array(n), c = kanal.length; for (let i = 0; i < n; i++) { let t = 0; for (let j = 0; j < c; j++) t += kanal[j][i]; m[i] = t / c; } return [m]; }
  return Array.from({ length: hedefK }, (_, j) => kanal[Math.min(j, kanal.length - 1)]);
}

/** WAV (16/24-bit PCM veya 32-bit float); blok üretici `oku(a, b)` → [Float32Array kanal…] ; Blob parça parça birikir */
export async function wavYaz({ rate, kanalSayisi, toplam, oku, bit = 16 }, ilerle) {
  const c = kanalSayisi, bps = bit / 8, veriBayt = toplam * c * bps;
  if (veriBayt > 4294967000) throw new Error("WAV 4 GB'ı aşıyor; başka biçim seç ya da sesi kısalt.");
  const h = new DataView(new ArrayBuffer(44)), yaz = (o, s) => { for (let i = 0; i < s.length; i++) h.setUint8(o + i, s.charCodeAt(i)); };
  yaz(0, "RIFF"); h.setUint32(4, 36 + veriBayt, true); yaz(8, "WAVE"); yaz(12, "fmt "); h.setUint32(16, 16, true); h.setUint16(20, bit === 32 ? 3 : 1, true); h.setUint16(22, c, true);
  h.setUint32(24, rate, true); h.setUint32(28, rate * c * bps, true); h.setUint16(32, c * bps, true); h.setUint16(34, bit, true); yaz(36, "data"); h.setUint32(40, veriBayt, true);
  const parcalar = [h.buffer], BLOK = 1 << 18;
  for (let i = 0; i < toplam; i += BLOK) {
    const e = Math.min(toplam, i + BLOK), k = oku(i, e), n = e - i, buf = new ArrayBuffer(n * c * bps), dv = new DataView(buf);
    for (let j = 0; j < c; j++) for (let x = 0, p = j * bps; x < n; x++, p += c * bps) {
      const s = Math.max(-1, Math.min(1, k[j][x]));
      if (bit === 16) dv.setInt16(p, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      else if (bit === 24) { const v = Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff); dv.setUint8(p, v & 255); dv.setUint8(p + 1, (v >> 8) & 255); dv.setUint8(p + 2, (v >> 16) & 255); }
      else dv.setFloat32(p, s, true);
    }
    parcalar.push(buf); ilerle?.(e / toplam); await nefes();
  }
  return new Blob(parcalar, { type: "audio/wav" });
}
const LAME_HZ = [48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000];
export async function mp3Yaz(lame, { rate, kanalSayisi, toplam, oku }, kbps, ilerle) {
  if (!LAME_HZ.includes(rate)) throw new Error("MP3 için örnek hızı 8–48 kHz standartlarından biri olmalı (Gelişmiş › Örnek hızı).");
  const c = Math.min(2, kanalSayisi), enc = new lame.Mp3Encoder(c, rate, kbps), blok = 1152 * 20, parcalar = [];
  const i16 = (k) => { const o = new Int16Array(k.length); for (let i = 0; i < k.length; i++) { const s = Math.max(-1, Math.min(1, k[i])); o[i] = s < 0 ? s * 0x8000 : s * 0x7fff; } return o; };
  for (let i = 0; i < toplam; i += blok) {
    const e = Math.min(toplam, i + blok), k = oku(i, e), b = c === 2 ? enc.encodeBuffer(i16(k[0]), i16(k[1])) : enc.encodeBuffer(i16(k[0]));
    if (b.length) parcalar.push(new Uint8Array(b)); ilerle?.(e / toplam); await nefes();
  }
  const son = enc.flush(); if (son.length) parcalar.push(new Uint8Array(son)); return new Blob(parcalar, { type: "audio/mpeg" });
}

/* ───────────────────────── çıktı biçimleri ───────────────────────── */
/** motor: "tarayici" (yerleşik/lamejs) | "mediabunny" (WebCodecs; ek yüklenir) | "sunucu" (ffmpeg) */
export const BICIMLER = [
  { id: "wav", ad: "WAV — kayıpsız, büyük", motor: "tarayici", uz: "wav", kayipli: false },
  { id: "mp3", ad: "MP3 — her yerde çalar", motor: "tarayici", uz: "mp3", kayipli: true },
  { id: "m4a", ad: "M4A (AAC) — küçük, telefon/Apple", motor: "mediabunny", uz: "m4a", kayipli: true, kodek: "aac", kap: "mp4" },
  { id: "opus", ad: "OGG Opus — en küçük, konuşma için", motor: "mediabunny", uz: "ogg", kayipli: true, kodek: "opus", kap: "ogg" },
  { id: "webm", ad: "WebM Opus", motor: "mediabunny", uz: "webm", kayipli: true, kodek: "opus", kap: "webm" },
  { id: "flac", ad: "FLAC — kayıpsız, WAV'dan küçük", motor: "mediabunny", uz: "flac", kayipli: false, kodek: "flac", kap: "flac" },
  { id: "aac", ad: "AAC (ADTS)", motor: "sunucu", uz: "aac", kayipli: true },
  { id: "ogg", ad: "OGG Vorbis", motor: "sunucu", uz: "ogg", kayipli: true },
  { id: "wma", ad: "WMA", motor: "sunucu", uz: "wma", kayipli: true },
  { id: "aiff", ad: "AIFF", motor: "sunucu", uz: "aiff", kayipli: false },
  { id: "ac3", ad: "AC3 (Dolby Digital)", motor: "sunucu", uz: "ac3", kayipli: true },
  { id: "amr", ad: "AMR (telefon kaydı, 8 kHz mono)", motor: "sunucu", uz: "amr", kayipli: true },
  { id: "mp2", ad: "MP2", motor: "sunucu", uz: "mp2", kayipli: true },
  { id: "mka", ad: "Matroska Ses (MKA)", motor: "sunucu", uz: "mka", kayipli: true },
  { id: "caf", ad: "CAF (Apple)", motor: "sunucu", uz: "caf", kayipli: false },
  { id: "au", ad: "AU", motor: "sunucu", uz: "au", kayipli: false },
];
const KABUL = "audio/*,video/*,.mp3,.wav,.wave,.m4a,.m4b,.aac,.ogg,.oga,.opus,.flac,.wma,.aif,.aiff,.aifc,.amr,.awb,.3gp,.3g2,.mka,.caf,.ac3,.eac3,.mp2,.weba,.webm,.mp4,.m4v,.mov,.mkv,.avi,.wv,.ape,.dts,.au,.snd,.mid,.ra,.spx,.gsm,.voc,.tta,.mpc";

/** mediabunny ile kodla (tarayıcıda WebCodecs). Başarısızsa anlaşılır hata fırlatır. */
async function mediabunnyKodla(mb, b, { rate, kanalSayisi, toplam, oku }, kbps, ilerle) {
  const FORMAT = { mp4: mb.Mp4OutputFormat, ogg: mb.OggOutputFormat, webm: mb.WebMOutputFormat, flac: mb.FlacOutputFormat }[b.kap];
  if (!FORMAT || !mb.Output || !mb.AudioSampleSource || !mb.AudioSample) throw new Error("Bu biçim için tarayıcı kodlayıcısı yüklenemedi; Sunucu modunu dene.");
  if (mb.canEncodeAudio && !(await mb.canEncodeAudio(b.kodek, { numberOfChannels: kanalSayisi, sampleRate: rate, bitrate: kbps * 1000 }).catch(() => false)))
    throw new Error(`Bu tarayıcı ${b.ad.split(" —")[0]} kodlayamıyor; MP3/WAV seç ya da Sunucu modunu kullan.`);
  const hedef = new mb.BufferTarget(), cikti = new mb.Output({ format: new FORMAT(), target: hedef });
  const kaynak = new mb.AudioSampleSource(b.kayipli ? { codec: b.kodek, bitrate: kbps * 1000 } : { codec: b.kodek });
  cikti.addAudioTrack(kaynak); await cikti.start();
  const BLOK = rate * 5;
  for (let i = 0; i < toplam; i += BLOK) {
    const e = Math.min(toplam, i + BLOK), k = oku(i, e), n = e - i, d = new Float32Array(n * kanalSayisi);
    for (let j = 0; j < kanalSayisi; j++) d.set(k[j], j * n);
    const s = new mb.AudioSample({ data: d, format: "f32-planar", numberOfChannels: kanalSayisi, sampleRate: rate, timestamp: i / rate });
    await kaynak.add(s); s.close?.(); ilerle?.(e / toplam); await nefes();
  }
  kaynak.close?.(); await cikti.finalize();
  return new Blob([hedef.buffer], { type: b.uz === "m4a" ? "audio/mp4" : b.uz === "flac" ? "audio/flac" : b.uz === "webm" ? "audio/webm" : "audio/ogg" });
}

/** Sunucuya (ffmpeg) gönder: XHR ile gerçek yükleme/indirme yüzdesi. Dönüş: Blob */
async function sunucuSes(dosya, hedef, q, ilerle, sinyal) {
  const jwt = (await supabase.auth.getSession()).data?.session?.access_token; if (!jwt) throw new Error("Oturum gerekli; yeniden giriş yap.");
  const ps = new URLSearchParams({ islem: "ses", hedef, ad: dosya.name, ...q });
  return new Promise((coz, red) => {
    const x = new XMLHttpRequest(); x.open("POST", `${BELGE_WORKER}/donustur?${ps}`); x.responseType = "blob"; x.setRequestHeader("Authorization", `Bearer ${jwt}`); x.setRequestHeader("Content-Type", "application/octet-stream");
    x.upload.onprogress = (e) => { if (e.lengthComputable) ilerle?.(0.4 * e.loaded / e.total, "Sunucuya gönderiliyor"); };
    x.upload.onload = () => ilerle?.(0.4, "Sunucuda işleniyor (ffmpeg)");
    x.onprogress = (e) => { if (e.lengthComputable && e.total) ilerle?.(0.8 + 0.2 * e.loaded / e.total, "Sonuç indiriliyor"); };
    x.onerror = () => red(new Error("Ses sunucusuna ulaşılamadı (ücretsiz sunucu uykuda olabilir): “Sunucuyu uyandır”a bas, 1 dk sonra tekrar dene."));
    x.onabort = () => red(Object.assign(new Error("İptal edildi."), { name: "AbortError" }));
    x.onload = async () => {
      if (x.status === 200 && x.response?.size > 16) return coz(x.response);
      let m = ""; try { m = JSON.parse(await x.response.text()).hata; } catch { /* gövde yok */ }
      red(Object.assign(new Error(m || `Sunucu hatası (${x.status}).`), { kullaniciMesaji: m || `Sunucu hatası (${x.status}).` }));
    };
    sinyal?.addEventListener("abort", () => x.abort(), { once: true });
    x.send(dosya);
  });
}

/** promise'i ms içinde bitmezse reddeder (sessiz takılmaya karşı: kullanıcı hep bir sonuç ya da neden görür) */
const zamanAsimli = (p, ms, mesaj) => new Promise((coz, red) => { const z = setTimeout(() => red(Object.assign(new Error(mesaj), { zamanAsimi: true })), ms); p.then((v) => { clearTimeout(z); coz(v); }, (e) => { clearTimeout(z); red(e); }); });
/* ───────────────────────── arayüz ───────────────────────── */
const RENKLER = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4", "#ec4899", "#84cc16"];
const SESSIZ_RENK = "#9ca3af";
const renkAl = (k) => (k < 0 ? SESSIZ_RENK : RENKLER[k % RENKLER.length]);
const CETVEL_H = 20, SERIT_H = 18;           // tuvalde üstte: zaman cetveli + parça adı şeridi (parça taşımak için tutamaç)
/** Sürgü anahtar (sitedeki yeşil/kırmızı .ui-surgu): onay kutusu + açıklama */
function anahtarSatiri(etiket, aciklama, baslangic = false) {
  const k = el("input", { type: "checkbox", role: "switch", class: "ui-surgu", "aria-label": etiket }); k.checked = baslangic;
  return { k, satir: el("label", { class: "ui-surgu-satir sd-anahtar" }, k, el("span", {}, el("strong", { text: etiket }), el("small", { class: "md-soluk", text: aciklama }))) };
}
const dBtn = (metin, baslik, sinif = "md-btn sd-d") => el("button", { type: "button", class: sinif, text: metin, title: baslik || "", "aria-label": baslik || metin });
const grupKur = (baslik, ...cocuklar) => el("div", { class: "sd-grup" }, el("span", { class: "sd-grup-ad", text: baslik }), el("div", { class: "sd-grup-icerik" }, ...cocuklar));
const sureEtiket = (sn, adim) => (adim >= 1 ? sureYaz(sn).replace(/\.\d$/, "") : sureYaz(sn));

export function sesDuzenleyiciKur({ bildir, ilr }) {
  let kaynaklar = [], edl = [], geri = [], ileri = [], bas = 0, son = 0, ac = null, oyn = null, oturumRate = 44100, oturumKanal = 2, dalgaTepe = null;
  let iptal = null, aciyor = false, acSira = Promise.resolve(), acNo = 0, islemde = false, calmaSn = null, yerModu = "son", pano = null, vBas = 0, vSure = 0;
  let sabitKirli = true, cizBekle = false, tasiParca = null, tasiHedef = null;
  const kayitSn = () => topUzun(edl) / oturumRate;
  const girdi = el("input", { type: "file", multiple: true, accept: KABUL, hidden: true }), ekleGirdi = el("input", { type: "file", multiple: true, accept: KABUL, hidden: true });
  const sec = dBtn("📂 Ses/video dosyası aç", "Yeni bir dosyayla baştan başla (mevcut düzenleme kapanır)", "md-btn md-birincil");
  const ekle = dBtn("➕ Ses ekle", "Başka bir ses dosyası ekler. Nereye eklendiğini yandaki seçenekler belirler.", "md-btn md-birincil sd-d");
  const iptalAc = dBtn("✖ Açmayı iptal et"); iptalAc.hidden = true;
  const durum = el("p", { class: "md-soluk", role: "status", text: "Bir ses ya da video dosyası aç (dosya türü fark etmez). Sonra dalgada sürükleyerek aralık seç; bir yere tıklayarak imleç koy." });
  /* ── dalga + cetvel ── */
  const tuval = el("canvas", { class: "sd-tuval", width: 1200, height: 170, tabindex: "0", role: "application", "aria-label": "Ses dalgası. Tıkla: imleç. Sürükle: aralık seç. Üstteki renkli şeridi sürükle: parçayı taşı. Ctrl+tekerlek: yakınlaş. Boşluk: çal/durdur." });
  const onTuval = document.createElement("canvas"); onTuval.width = tuval.width; onTuval.height = tuval.height;
  const kaydir = el("input", { type: "range", class: "sd-kaydir", min: "0", max: "1000", value: "0", "aria-label": "Dalgada sağa sola kaydır", hidden: true });
  const yakinYaz = el("span", { class: "md-soluk sd-yakin", text: "" });
  const zIn = dBtn("🔍＋", "Yakınlaş (Ctrl + tekerlek ya da +)"), zOut = dBtn("🔍－", "Uzaklaş (Ctrl + tekerlek ya da -)"), zSec = dBtn("🎯 Seçime yakınla", "Seçili aralığı tüm genişliğe sığdırır"), zTum = dBtn("↔ Tümü", "Bütün kaydı göster");
  /* ── süre kutuları + imleç ── */
  const basG = el("input", { type: "text", class: "md-girdi sd-sure", inputmode: "decimal", placeholder: "0:00:00.0", "aria-label": "Başlangıç ya da imleç konumu (saat:dakika:saniye)", title: "Seçimin başlangıcı. Seçim yokken imlecin konumu. Elle yazabilirsin: 1:02:03.5 ya da 62:03 ya da düz saniye." });
  const sonG = el("input", { type: "text", class: "md-girdi sd-sure", inputmode: "decimal", placeholder: "0:00:00.0", "aria-label": "Seçimin bitişi (saat:dakika:saniye)", title: "Seçimin bitişi. Başlangıçla aynıysa seçim yok, yalnız imleç var." });
  const uzunG = el("span", { class: "md-soluk sd-uzun", text: "" });
  const tumunuSec = dBtn("Hepsini seç", "Tüm kaydı seç (Ctrl+A)"), secimiTemizle = dBtn("Seçimi kaldır", "Seçimi kaldırır; imleç kalır");
  const itmeler = [[-10, "−10 sn"], [-1, "−1 sn"], [-0.1, "−0.1"], [0.1, "+0.1"], [1, "+1 sn"], [10, "+10 sn"]].map(([d, m]) => { const b = dBtn(m, `İmleci (seçimi) ${d > 0 ? "ileri" : "geri"} kaydır: ${m}`, "md-btn sd-mini"); b.addEventListener("click", () => imlecKaydir(d)); return b; });
  /* ── oynatma (durum belli olsun) ── */
  const dinle = dBtn("▶ Dinle", "Seçili aralığı çalar; seçim yoksa imleçten sona kadar çalar (Boşluk)"), durdur = dBtn("⏹ Durdur", "Çalmayı durdurur (Boşluk)");
  const rozet = el("span", { class: "sd-rozet", role: "status", "aria-live": "polite", text: "⏹ Durdu" });
  const doner = el("span", { class: "sd-doner", "aria-hidden": "true", text: "◐" });
  const canli = el("span", { class: "sd-canli", text: "0:00:00.0 / 0:00:00.0", title: "Çalma konumu / toplam süre" });
  const ses = el("input", { type: "range", class: "sd-ses", min: "0", max: "300", value: "100", "aria-label": "Çalma sesi (yüzde)", title: "Genel ses düzeyi: dinlerken ve indirirken, özel dB verilmemiş bölümlere uygulanır. Kayıt çok kısıksa 300'e kadar yükselt." });
  const sesGirdi = el("input", { type: "text", inputmode: "numeric", class: "md-girdi sd-sesgirdi", value: "100", maxlength: "3", "aria-label": "Çalma sesi yüzde olarak (0 ile 300 arası yaz)", title: "Elle yaz (0–300) ve Enter: %100 = dosyanın kendi sesi (hiçbir şey eklenmez/çıkarılmaz). Yukarı/aşağı ok ±1, PageUp/PageDown ±10. Özel dB verilmemiş bölümlerde indirilen dosyaya da uygulanır; özel dB’li bölümde yalnız o geçerlidir." });
  const sesYazi = el("span", { class: "md-soluk sd-sesyazi" }, "🔊 ", sesGirdi, "%"), sesDb = el("span", { class: "md-soluk sd-sesdb", text: "= özgün ses" }), seviye = el("span", { class: "sd-seviye", title: "Çıkış düzeyi: uygulamadan çıkan sesin anlık gücü. Çubuk hareket ediyor ama ses duyulmuyorsa cihaz sesini / sekme sessizini / Mac sessiz modunu kontrol et." }, el("span", { class: "sd-seviye-ic" }));
  const basDur = el("button", { type: "button", class: "md-btn sd-d sd-basdur", "aria-pressed": "false", title: "Çalmayı başlatır / durdurur (Boşluk)", text: "▶ Başlat" });
  const sesNot = el("small", { class: "md-soluk sd-sesnot", text: "Özel dB ayarlanmamış bölümlerde indirilen dosyaya da uygulanır; özel dB’li bölümde yalnız o geçerli. %100 üstünde patlama yumuşak sınırlanır.", title: "Genel ses düzeyi = çıktı düzeyi. Bir parçaya “Ses düzeyini uygula” ile dB verdiysen o parça kendi ayarında kalır, genel düzey ona eklenmez. %100’ün üzerinde ses 1.0’ı aşıp bozulmasın diye yumuşak sınırlayıcı çalışır. “Sesi eşitle” açıksa en son o ayarlar." });
  const serit = el("div", { class: "sd-serit" }, basDur, doner, rozet, canli, el("span", { class: "sd-sesgrup" }, sesYazi, ses, sesDb, seviye), sesNot);
  /* ── düzenleme ── */
  const geriBtn = dBtn("↩ Geri al", "Son işlemi geri al (Ctrl+Z)"), ileriBtn = dBtn("↪ Yinele", "Geri alınanı yinele (Ctrl+Y)");
  const kesBtn = dBtn("✂ Kes", "Seçimi panoya alıp siler (Ctrl+X). Sonra İmleç koyup Yapıştır ile başka yere koyabilirsin."), kopBtn = dBtn("⧉ Kopyala", "Seçimi panoya kopyalar (Ctrl+C)"), yapBtn = dBtn("📋 Yapıştır", "Panodakini imlecin olduğu yere ekler (Ctrl+V)");
  const sil = dBtn("🗑 Sil", "Seçili bölümü çıkarır; önceki ve sonraki kısımlar birleşir (Delete)"), tut = dBtn("🎯 Yalnız seçiliyi bırak", "Seçili bölümün DIŞINDAKİ baş ve son kısımlar atılır");
  const bolBtn = dBtn("✂| İmleçten böl", "Bulunduğun parçayı imleçte ikiye böler; iki yarıyı ayrı ayrı taşıyabilirsin");
  /* ── ekleme noktası: Başa / İmleç / Seçim sonu / Sona ── */
  const yerDugmeler = [["bas", "Başa", "Yeni sesi en başa koyar"], ["imlec", "İmlece", "Yeni sesi dalgada tıkladığın / yazdığın imleç noktasına koyar"], ["secimsonu", "Seçim sonuna", "Yeni sesi seçili aralığın bitişine koyar"], ["son", "Sona", "Yeni sesi en sona koyar"]].map(([d, m, t]) => { const b = dBtn(m, t, "md-btn sd-mini sd-secenek"); b.addEventListener("click", () => yerSec(d, true)); b.dataset.yer = d; return b; });
  const yerYazi = el("span", { class: "md-soluk sd-yerbilgi", text: "" });
  const sessizSn = el("input", { type: "text", class: "md-girdi sd-sure", inputmode: "decimal", value: "1", "aria-label": "Eklenecek sessizlik süresi (saniye)", title: "Eklenecek sessizliğin süresi (saniye ya da dk:sn)" });
  const sessizEkle = dBtn("➕ Sessizlik ekle", "Ekleme noktasına yazdığın süre kadar boşluk ekler");
  const sessizYap = dBtn("🔇 Seçimi sessiz yap", "Seçili bölümü siler değil, sessizleştirir (süre aynı kalır)");
  const dbG = el("input", { type: "number", class: "md-girdi sd-db", min: "-40", max: "24", step: "1", value: "6", "aria-label": "Ses düzeyi değişimi (desibel)", title: "+6 dB ≈ iki kat yüksek, −6 dB ≈ yarı" });
  const dbBtn = dBtn("🔊 Ses düzeyini uygula", "Seçime (seçim yoksa tüm sese) dB kadar yükseltir / alçaltır");
  const fiBtn = dBtn("↗ Yumuşak giriş", "Seçimin başında sesi sıfırdan yükseltir (seçim yoksa ilk saniye)"), foBtn = dBtn("↘ Yumuşak çıkış", "Seçimin sonunda sesi sıfıra indirir (seçim yoksa son saniye)");
  const efektDet = el("details", { class: "sd-gelismis" }, el("summary", { text: "🎛 Efektler & sessizlik (seçime uygulanır; seçim yoksa tüm sese)" }),
    el("div", { class: "sd-satir" }, sessizYap, el("span", { class: "md-soluk", text: "Sessizlik süresi:" }), sessizSn, sessizEkle),
    el("div", { class: "sd-satir" }, el("span", { class: "md-soluk", text: "Ses düzeyi (dB):" }), dbG, dbBtn, fiBtn, foBtn));
  const parcaListe = el("div", { class: "sd-parcalar", role: "list" });
  const yardimDet = el("details", { class: "sd-gelismis" }, el("summary", { text: "❓ Nasıl kullanılır? (kısayollar)" }),
    el("ul", { class: "sd-yardim-liste" },
      el("li", { text: "Dalgaya tıkla → imleç (turuncu çizgi). Sürükle → aralık seç (kırmızı). Süreleri üstteki kutulara saat:dakika:saniye yazarak da girebilirsin." }),
      el("li", { text: "Sil: seçileni çıkarır. Yalnız seçiliyi bırak: seçilenin dışını atar. Kes/Kopyala/Yapıştır: Audacity'deki gibi pano." }),
      el("li", { text: "Ses ekle: önce Başa / İmlece / Seçim sonuna / Sona'dan birini seç, sonra dosyayı seç. İmleç koyunca “İmlece” kendiliğinden seçilir." }),
      el("li", { text: "Parçaları taşı: dalganın üstündeki renkli şeridi ya da listede ⠿ tutamacını sürükle; ayrıca ↑ ↓ ⇤ ⇥ düğmeleri var. İmleçten böl ile bir parçayı ikiye ayırabilirsin." }),
      el("li", { text: "Yakınlaş: 🔍 düğmeleri, Ctrl+tekerlek ya da + / −. Kaydır: alttaki çubuk ya da Shift+tekerlek." }),
      el("li", { text: "Klavye (dalga seçiliyken): Boşluk çal/durdur · ← → imleci 0,1 sn (Shift 1 sn, Alt 10 sn) kaydırır · Delete sil · Ctrl+Z/Y geri/yinele · Ctrl+A hepsi · Home/End başa/sona." })));
  const bicim = el("select", { class: "md-girdi", "aria-label": "Çıktı biçimi" });
  const grup = (ad, liste) => el("optgroup", { label: ad }, ...liste.map((b) => el("option", { value: b.id, text: b.ad })));
  bicim.append(grup("Tarayıcıda (dosya cihazdan çıkmaz)", BICIMLER.filter((b) => b.motor !== "sunucu")), grup("Sunucuda — ffmpeg (geçici)", BICIMLER.filter((b) => b.motor === "sunucu")));
  const kbps = el("select", { class: "md-girdi", "aria-label": "Ses kalitesi (bit hızı)" }, ...[[64, "64 kbps — küçük, konuşma"], [96, "96 kbps"], [128, "128 kbps — iyi (öneri)"], [192, "192 kbps — çok iyi"], [256, "256 kbps"], [320, "320 kbps — en yüksek"]].map(([v, t]) => el("option", { value: String(v), text: t })));
  kbps.value = "128";
  const hz = el("select", { class: "md-girdi", "aria-label": "Örnek hızı" }, el("option", { value: "0", text: "Değiştirme (kaynakla aynı)" }), ...[48000, 44100, 32000, 22050, 16000, 8000].map((v) => el("option", { value: String(v), text: `${v / 1000} kHz` })));
  const kanalS = el("select", { class: "md-girdi", "aria-label": "Kanal" }, el("option", { value: "0", text: "Kaynakla aynı" }), el("option", { value: "2", text: "Stereo (2 kanal)" }), el("option", { value: "1", text: "Mono (1 kanal)" }));
  const bitS = el("select", { class: "md-girdi", "aria-label": "WAV bit derinliği" }, el("option", { value: "16", text: "16-bit (standart)" }), el("option", { value: "24", text: "24-bit (stüdyo)" }), el("option", { value: "32", text: "32-bit float" }));
  const normA = anahtarSatiri("Sesi eşitle (normalize)", "Çok kısık ya da çok yüksek kaydı standart bir seviyeye getirir.");
  const fadeA = anahtarSatiri("Başta yumuşak giriş, sonda yumuşak çıkış", "Tüm kaydın başında ve sonunda 0,3 sn geçiş (çıtırtıyı önler).");
  const monoA = anahtarSatiri("Mono yap (bellek ve dosya boyutunu yarıya indirir)", "Tek kanallı (mono) ses, stereo'nun yarı boyutundadır; konuşma kayıtlarında fark edilmez. Müzikte stereo kalması daha iyidir. Dosyayı açmadan ÖNCE seçersen bellekten de tasarruf edersin.");
  /* İşlem yeri: Otomatik / Bu cihaz / Sunucu — ana ekranda görünür */
  const yer = el("select", { class: "md-girdi", "aria-label": "İşlem yeri" },
    el("option", { value: "otomatik", text: "Otomatik (önerilir)" }), el("option", { value: "tarayici", text: "Bu cihazda (dosya cihazdan çıkmaz)" }), el("option", { value: "sunucu", text: "Sunucuda — hızlı, geçici" }));
  const yerYazi2 = el("small", { class: "md-soluk", text: "Otomatik: uzun/büyük tek dosyalarda sunucu (daha hızlı), diğerlerinde bu cihaz kullanılır. Sunucuya giden dosya işlem bitince sunucudan SİLİNİR. Sunucu tek kaynak dosyada kesme, sıra değiştirme, sessizlik, ses düzeyi ve yumuşak geçişi de yapar; ikinci bir dosya eklediysen bu cihazda işlenir." });
  const uyandir = sunucuUyandirKutusu({ hedef: "belge" });
  const yerKutu = el("div", { class: "sd-yer", hidden: true }, el("label", { class: "sd-alan" }, el("span", { text: "İşlem yeri" }), yer), yerYazi2, uyandir);
  const indirBtn = dBtn("⬇ Düzenlenmiş sesi indir", "Sonucu seçili biçimde indirir", "md-btn md-birincil sd-d");
  const sifirlaBtn = dBtn("🧹 Düzenleyiciyi temizle");
  const gelismis = el("details", { class: "sd-gelismis" }, el("summary", { text: "⚙ Gelişmiş özellikler (çıktı biçimi, kalite)" }),
    el("div", { class: "sd-izgara" },
      el("label", { class: "sd-alan" }, el("span", { text: "Çıktı biçimi" }), bicim), el("label", { class: "sd-alan" }, el("span", { text: "Kalite (bit hızı) — kayıplı biçimler" }), kbps),
      el("label", { class: "sd-alan" }, el("span", { text: "Örnek hızı" }), hz), el("label", { class: "sd-alan" }, el("span", { text: "Kanal" }), kanalS), el("label", { class: "sd-alan" }, el("span", { text: "WAV bit derinliği" }), bitS)),
    normA.satir, fadeA.satir);
  const duzenDugmeleri = [ekle, dinle, durdur, basDur, tumunuSec, secimiTemizle, sil, tut, kesBtn, kopBtn, bolBtn, sessizEkle, sessizYap, sessizSn, dbG, dbBtn, fiBtn, foBtn, zIn, zOut, zSec, zTum, indirBtn, basG, sonG, ...itmeler, ...yerDugmeler, tuval];
  const kilit = () => {
    const yok = !edl.length || aciyor || islemde; duzenDugmeleri.forEach((b) => { b.disabled = yok; }); tuval.tabIndex = yok ? -1 : 0;
    geriBtn.disabled = yok || !geri.length; ileriBtn.disabled = yok || !ileri.length; yapBtn.disabled = yok || !pano; sec.disabled = islemde; sifirlaBtn.disabled = false;
    if (kaynaklar[0]?.dalgasiz) [ekle, dinle, durdur, basDur, tumunuSec, kesBtn, kopBtn, bolBtn, sessizEkle, sessizYap, dbBtn, fiBtn, foBtn, zIn, zOut, zSec, zTum, ...itmeler, ...yerDugmeler].forEach((b) => { b.disabled = true; });
    parcaListe.querySelectorAll("button").forEach((b) => { b.disabled = yok; });
  };

  /* zaman çizelgesinden [a,b) örnek aralığı oku (kesim listesi + efektler + kaynaklar → kanal dizileri). Sessizlik parçaları (k<0) sıfır bırakılır. */
  /** Genel çalma/çıktı sesi (kaydırıcı): 1 = özgün. */
  const genelKaz = () => { const v = Number(ses.value); return Number.isFinite(v) ? Math.max(0, Math.min(300, v)) / 100 : 1; };
  /** Yumuşak sınırlayıcı: |x| 0.89'u aşarsa tanh ile 1'in altında kalacak şekilde yumuşatır (patlama/kırpılma olmaz). */
  const yumusakSinir = (c) => { const T = 0.89, R = 1 - T; for (let i = 0; i < c.length; i++) { const v = c[i], m = v < 0 ? -v : v; if (m > T) c[i] = (v < 0 ? -1 : 1) * (T + R * Math.tanh((m - T) / R)); } };
  /** genel=true: özel dB verilmemiş (g yok) parçalara genel ses düzeyi uygulanır; özel dB'li parçada yalnız o geçerlidir (üst üste binmez). */
  function oku(a, b, hedefK = oturumKanal, genel = false) {
    const G = genel ? genelKaz() : 1, n = Math.max(0, b - a), cikti = Array.from({ length: hedefK }, () => new Float32Array(n)); let t = 0;
    for (const g of edl) {
      const u = g.b - g.a, bas_ = t, son_ = t + u; t = son_; if (son_ <= a) continue; if (bas_ >= b) break;
      if (g.k < 0) continue;
      const kay = kaynaklar[g.k]?.kanal; if (!kay?.length) continue;
      const x0 = Math.max(a, bas_), x1 = Math.min(b, son_), kazanc = g.g == null ? G : g.g, fi = g.fi || 0, fo = g.fo || 0, efekt = kazanc !== 1 || fi || fo;
      for (let j = 0; j < hedefK; j++) {
        const hedef = cikti[j]; hedef.set(kay[Math.min(j, kay.length - 1)].subarray(g.a + (x0 - bas_), g.a + (x1 - bas_)), x0 - a);
        if (efekt) for (let x = x0; x < x1; x++) { const i = x - bas_; let c = kazanc; if (fi && i < fi) c *= i / fi; if (fo && i >= u - fo) c *= (u - i) / fo; hedef[x - a] *= c; }
      }
    }
    if (genel && (G > 1 || edl.some((g) => g.g != null && g.g > 1))) for (const c of cikti) yumusakSinir(c);
    return cikti;
  }
  const dalgaVar = () => edl.length && edl.every((g) => g.k < 0 || kaynaklar[g.k]?.kanal?.length);
  const kaynakAdi = (k) => (k < 0 ? "Sessizlik" : kaynaklar[k]?.ad || "?");
  const parcaAdi = (p) => p.ad || kaynakAdi(p.k);
  /* görünüm penceresi (yakınlaştırma): [b, e] saniye */
  function goruntu() { const top = kayitSn(), s = vSure > 0 && vSure < top ? vSure : top, b = Math.max(0, Math.min(top - s, vBas)); return { b, e: b + s, s, top }; }
  function tepeHesapla() {
    const W = tuval.width, g = goruntu(); dalgaTepe = new Float32Array(W * 2); if (!g.top || !dalgaVar()) return;
    const n0 = Math.floor(g.b * oturumRate), n1 = Math.min(topUzun(edl), Math.ceil(g.e * oturumRate)), adim = Math.max(1e-9, (n1 - n0) / W);
    for (let s = 0; s < W; s++) {
      const a = n0 + Math.floor(s * adim), b = Math.max(a + 1, n0 + Math.floor((s + 1) * adim)), k = oku(a, Math.min(n1, a + Math.min(b - a, 4096)), 1)[0]; let mn = 0, mx = 0;
      for (let i = 0; i < k.length; i += Math.max(1, k.length >> 6)) { if (k[i] < mn) mn = k[i]; if (k[i] > mx) mx = k[i]; }
      dalgaTepe[s * 2] = mn; dalgaTepe[s * 2 + 1] = mx;
    }
  }
  const xPx = (sn, g) => ((sn - g.b) / g.s) * tuval.width;
  function sabitCiz() {
    const g2 = onTuval.getContext("2d"), W = tuval.width, H = tuval.height, renk = getComputedStyle(tuval).color || "#4a6", gv = goruntu(), top = gv.top;
    g2.clearRect(0, 0, W, H); sabitKirli = false; if (!edl.length || !top) return;
    const dal0 = CETVEL_H + SERIT_H, dalH = H - dal0, orta = dal0 + dalH / 2;
    // parça bantları + sınırlar + adlar (şerit)
    g2.font = "12px sans-serif"; g2.textBaseline = "middle";
    for (const p of edlSinirlari(edl)) {
      const x0 = xPx(p.x0 / oturumRate, gv), x1 = xPx(p.x1 / oturumRate, gv); if (x1 < 0 || x0 > W) continue; const rn = renkAl(p.k);
      g2.globalAlpha = .13; g2.fillStyle = rn; g2.fillRect(x0, dal0, x1 - x0, dalH); g2.globalAlpha = .85; g2.fillRect(x0, CETVEL_H, Math.max(1, x1 - x0), SERIT_H - 1); g2.globalAlpha = 1;
      g2.fillStyle = rn; g2.fillRect(x0, dal0, 2, dalH);
      if (x1 - x0 > 46) { g2.fillStyle = "#fff"; g2.save(); g2.beginPath(); g2.rect(Math.max(0, x0), CETVEL_H, x1 - Math.max(0, x0), SERIT_H); g2.clip(); g2.fillText(`⠿ ${parcaAdi(p)}${p.g === 0 ? " 🔇" : ""}`, Math.max(0, x0) + 5, CETVEL_H + SERIT_H / 2); g2.restore(); }
    }
    // cetvel
    g2.fillStyle = "rgba(128,128,128,.18)"; g2.fillRect(0, 0, W, CETVEL_H); g2.fillStyle = renk; g2.strokeStyle = renk; g2.font = "11px sans-serif"; g2.textBaseline = "middle";
    const adimlar = [0.01, 0.05, 0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600, 1800, 3600, 7200], hedefAdim = (gv.s / W) * 110, adim = adimlar.find((x) => x >= hedefAdim) || 7200;
    for (let t = Math.ceil(gv.b / adim) * adim; t <= gv.e + 1e-9; t += adim) { const x = xPx(t, gv); g2.globalAlpha = .6; g2.fillRect(x, CETVEL_H - 6, 1, 6); g2.globalAlpha = .9; g2.fillText(sureEtiket(t, adim), x + 3, CETVEL_H / 2 - 1); }
    g2.globalAlpha = 1;
    if (!dalgaVar()) { g2.fillStyle = renk; g2.globalAlpha = .6; g2.font = "15px sans-serif"; g2.fillText("Dalga biçimi yok (bu dosya tarayıcıda açılamadı) — süreleri yazarak Sunucu modunda kesebilirsin.", 16, orta); g2.globalAlpha = 1; return; }
    g2.fillStyle = renk; g2.fillRect(0, orta, W, 1);
    for (let x = 0; x < W; x++) { const mn = dalgaTepe[x * 2], mx = dalgaTepe[x * 2 + 1]; g2.fillRect(x, orta - mx * (dalH / 2 - 3), 1, Math.max(1, (mx - mn) * (dalH / 2 - 3))); }
  }
  function ciz() {
    const g = tuval.getContext("2d"), W = tuval.width, H = tuval.height, gv = goruntu();
    if (sabitKirli) sabitCiz();
    g.clearRect(0, 0, W, H); if (!edl.length) return; g.drawImage(onTuval, 0, 0);
    const dal0 = CETVEL_H + SERIT_H, dalH = H - dal0;
    if (son > bas) { g.fillStyle = "rgba(220,60,60,0.28)"; g.fillRect(xPx(bas, gv), dal0, xPx(son, gv) - xPx(bas, gv), dalH); }
    else { const x = xPx(bas, gv); if (x >= 0 && x <= W) { g.fillStyle = "#f59e0b"; g.fillRect(x - 1, CETVEL_H, 2, H - CETVEL_H); g.beginPath(); g.moveTo(x - 6, CETVEL_H); g.lineTo(x + 6, CETVEL_H); g.lineTo(x, CETVEL_H + 8); g.fill(); } }
    if (tasiParca != null && tasiHedef != null) { const x = xPx(tasiHedef, gv); g.fillStyle = "#fff"; g.fillRect(x - 2, CETVEL_H, 4, H - CETVEL_H); g.fillStyle = "#f59e0b"; g.fillRect(x - 1, CETVEL_H, 2, H - CETVEL_H); }
    if (calmaSn != null) { const x = xPx(Math.min(gv.top, calmaSn), gv); g.fillStyle = "#fff"; g.fillRect(x - 1, CETVEL_H, 2, H - CETVEL_H); g.fillStyle = "#22c55e"; g.fillRect(x - 1, 0, 2, CETVEL_H); }
  }
  /** sık çağrılan çizimleri tek kareye indirger (seçim sürüklerken / çalarken kasmaz) */
  function ciziste(dalgaYenile = false) {
    if (dalgaYenile) { tepeHesapla(); sabitKirli = true; }
    if (cizBekle) return; cizBekle = true; requestAnimationFrame(() => { cizBekle = false; ciz(); });
  }
  function yakinGuncelle() {
    const g = goruntu(), tam = g.s >= g.top - 1e-6; kaydir.hidden = tam || !edl.length;
    if (!tam) kaydir.value = String(Math.round((g.b / Math.max(1e-9, g.top - g.s)) * 1000));
    yakinYaz.textContent = edl.length ? (tam ? `Görünüm: tümü (${sureOzet(g.top)})` : `Görünüm: ${sureYaz(g.b)} → ${sureYaz(g.e)} (${sureOzet(g.s)} / ${sureOzet(g.top)})`) : "";
  }
  function yakinla(katsayi, merkezSn) {
    const g = goruntu(); if (!g.top) return; const yeniS = Math.max(Math.min(g.top, 0.05), Math.min(g.top, g.s / katsayi)); if (yeniS >= g.top - 1e-6) { vSure = 0; vBas = 0; }
    else { const m = merkezSn ?? (son > bas ? (bas + son) / 2 : bas || g.b + g.s / 2), oran = Math.max(0, Math.min(1, (m - g.b) / g.s)); vSure = yeniS; vBas = Math.max(0, Math.min(g.top - yeniS, m - oran * yeniS)); }
    yakinGuncelle(); ciziste(true);
  }
  function gorunuruYap(sn) { const g = goruntu(); if (g.s >= g.top) return; if (sn < g.b || sn > g.e) { vBas = Math.max(0, Math.min(g.top - g.s, sn - g.s * 0.1)); yakinGuncelle(); ciziste(true); } }
  function yerBilgisi() {
    const ad = { bas: "en başa", imlec: `imlece (${sureYaz(Math.min(bas, kayitSn()))})`, secimsonu: `seçimin sonuna (${sureYaz(Math.max(son, bas))})`, son: "en sona" }[yerModu];
    yerDugmeler.forEach((b) => { const a = b.dataset.yer === yerModu; b.classList.toggle("sd-aktif", a); b.setAttribute("aria-pressed", a ? "true" : "false"); });
    yerYazi.textContent = `Yeni ses ${ad} eklenir.`;
  }
  function yerSec(d, bildirimVer) { yerModu = d; yerBilgisi(); if (bildirimVer) bildir(`Yeni ses artık ${({ bas: "en başa", imlec: "imleç noktasına", secimsonu: "seçimin sonuna", son: "en sona" })[d]} eklenecek.`); }
  function ozet() {
    if (!edl.length) { durum.textContent = "Bir ses ya da video dosyası aç (dosya türü fark etmez). Sonra dalgada sürükleyerek aralık seç; bir yere tıklayarak imleç koy."; uzunG.textContent = ""; return; }
    const bel = kaynaklar.reduce((a, k) => a + (k.kanal || []).reduce((x, c) => x + c.length * 4, 0), 0), sec_ = son > bas;
    durum.textContent = `Toplam ${sureYaz(kayitSn())} (${sureOzet(kayitSn())}) · ${edl.length} parça · ${oturumRate} Hz · ${oturumKanal === 1 ? "mono" : "stereo"} · bellekte ≈ ${bayt(bel)}`;
    uzunG.textContent = sec_ ? `Seçim: ${sureOzet(son - bas)}` : "Seçim yok — yalnız imleç";
    if (calmaSn == null) canli.textContent = `${sureYaz(Math.min(bas, kayitSn()))} / ${sureYaz(kayitSn())}`;
  }
  /* ── parça listesi: sürükle-bırak + düğmeler ── */
  function parcalariCiz() {
    parcaListe.replaceChildren();
    const ps = edlSinirlari(edl);
    if (!ps.length) return;
    parcaListe.append(el("p", { class: "md-soluk", text: `Parçalar (${ps.length}) — sıra = çalma sırası. ⠿ tutamacını sürükleyerek ya da ↑ ↓ ⇤ ⇥ ile istediğin yere taşı.` }));
    ps.slice(0, 120).forEach((p, i) => {
      const t0 = p.x0 / oturumRate, t1 = p.x1 / oturumRate, rn = renkAl(p.k);
      const b = (m, baslik, f) => { const d = dBtn(m, baslik, "md-btn sd-mini"); d.addEventListener("click", f); return d; };
      const tut_ = el("span", { class: "sd-tutamac", title: "Sürükle: parçayı başka yere taşı", role: "button", "aria-label": "Parçayı sürükleyerek taşı", text: "⠿" });
      tut_.addEventListener("pointerdown", (o) => parcaSurukle(o, i, tut_));
      const bilgi = `${sureYaz(t0)} → ${sureYaz(t1)} · ${sureOzet(t1 - t0)}${p.g != null && p.g !== 1 ? (p.g === 0 ? " · 🔇 sessiz" : ` · ${(20 * Math.log10(p.g)).toFixed(1)} dB`) : ""}${p.fi ? " · ↗ giriş" : ""}${p.fo ? " · ↘ çıkış" : ""}`;
      parcaListe.append(el("div", { class: "sd-parca", role: "listitem", "data-i": String(i), style: `border-left-color:${rn}` }, tut_,
        el("span", { class: "sd-parca-ad" }, adAlani(i, p), el("small", { class: "md-soluk", text: bilgi })),
        b("Seç", "Bu parçayı seç", () => { bas = t0; son = t1; aralikYaz(); }),
        b("▶", "Bu parçayı dinle", () => cal(t0, t1)),
        b("↑", "Bir öne al", () => { if (i > 0) degistir(edlTasi(edl, i, i - 1), `Parça ${i + 1} bir öne alındı.`); }),
        b("↓", "Bir geriye al", () => { if (i < ps.length - 1) degistir(edlTasi(edl, i, i + 1), `Parça ${i + 1} bir geriye alındı.`); }),
        b("⇤", "En başa al", () => { if (i > 0) degistir(edlTasi(edl, i, 0), `Parça ${i + 1} en başa alındı.`); }),
        b("⇥", "En sona al", () => { if (i < ps.length - 1) degistir(edlTasi(edl, i, ps.length - 1), `Parça ${i + 1} en sona alındı.`); }),
        b("⧉", "Bu parçanın bir kopyasını hemen arkasına ekle", () => { const c = edl.slice(); c.splice(i + 1, 0, { ...edl[i] }); degistir(c, `Parça ${i + 1} çoğaltıldı.`); }),
        b("🗑", "Bu parçayı sil", () => { if (ps.length < 2) { bildir("Son parçayı silemezsin.", true); return; } degistir(edl.filter((_, j) => j !== i), `Parça ${i + 1} silindi.`); })));
    });
    if (ps.length > 120) parcaListe.append(el("p", { class: "md-soluk", text: `… ve ${ps.length - 120} parça daha (ilk 120'si gösteriliyor).` }));
    kilit();
  }
  /** parça adı: tıkla ya da ✎ → yerinde düzenle (Enter kaydeder, Esc vazgeçer); ad geri alınabilir bir işlemdir */
  function adAlani(i, p) {
    const kap = el("span", { class: "sd-ad-kap" }), ad = parcaAdi(p);
    const goster = () => {
      const yazi = el("strong", { class: "sd-ad-yazi", text: `${i + 1}. ${ad}`, title: "Adı değiştirmek için tıkla", tabindex: "0", role: "button" }), kalem = dBtn("✎", "Parçayı yeniden adlandır", "md-btn sd-mini");
      yazi.addEventListener("click", duzenle); yazi.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); duzenle(); } }); kalem.addEventListener("click", duzenle);
      kap.replaceChildren(yazi, kalem);
    };
    const duzenle = () => {
      const g = el("input", { type: "text", class: "md-girdi sd-ad-girdi", maxlength: "60", value: ad, "aria-label": `${i + 1}. parçanın adı` }); let bitti = false;
      const kaydet = (iptal_) => {
        if (bitti) return; bitti = true; const yeni = String(g.value || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 60);
        if (iptal_ || !yeni || yeni === ad) { goster(); return; }
        geri.push(edl); if (geri.length > 200) geri.shift(); ileri = []; edl = edl.map((x, j) => (j === i ? { ...x, ad: yeni } : x)); sabitKirli = true; ciziste(); kilit(); parcalariCiz(); bildir(`✎ ${i + 1}. parçanın adı “${yeni}” oldu.`);
      };
      g.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); kaydet(false); } else if (e.key === "Escape") { e.preventDefault(); kaydet(true); } });
      g.addEventListener("blur", () => kaydet(false)); kap.replaceChildren(g); g.focus(); g.select();
    };
    goster(); return kap;
  }
  /** listede ⠿ ile sürükle: bırakılan satırın yerine taşır (dokunmatik ve fareyle çalışır) */
  function parcaSurukle(o, i, tutamac) {
    if (o.button != null && o.button > 0) return; o.preventDefault(); const satirlar = [...parcaListe.querySelectorAll(".sd-parca")]; let hedef = i;
    try { tutamac.setPointerCapture(o.pointerId); } catch { /* yok say */ }
    satirlar[i]?.classList.add("sd-suruklenen");
    const temizle = () => satirlar.forEach((s) => s.classList.remove("sd-suruklenen", "sd-hedef-ust", "sd-hedef-alt"));
    const tasi = (e) => { hedef = satirlar.findIndex((s) => { const r = s.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom; }); if (hedef < 0) hedef = e.clientY < satirlar[0].getBoundingClientRect().top ? 0 : satirlar.length - 1; satirlar.forEach((s, j) => { s.classList.toggle("sd-hedef-ust", j === hedef && hedef < i); s.classList.toggle("sd-hedef-alt", j === hedef && hedef > i); }); };
    const bit = () => { tutamac.removeEventListener("pointermove", tasi); tutamac.removeEventListener("pointerup", bit); tutamac.removeEventListener("pointercancel", iptalEt); temizle(); if (hedef !== i && hedef >= 0) degistir(edlTasi(edl, i, hedef), `Parça ${i + 1} → ${hedef + 1}. sıraya taşındı.`); };
    const iptalEt = () => { tutamac.removeEventListener("pointermove", tasi); tutamac.removeEventListener("pointerup", bit); tutamac.removeEventListener("pointercancel", iptalEt); temizle(); };
    tutamac.addEventListener("pointermove", tasi); tutamac.addEventListener("pointerup", bit); tutamac.addEventListener("pointercancel", iptalEt);
  }
  function aralikYaz() { basG.value = sureYaz(bas); sonG.value = sureYaz(son); yerBilgisi(); ciziste(); ozet(); }
  function aralikOku(hangisi) {
    const a = sureCoz(basG.value), b = sureCoz(sonG.value), top = kayitSn();
    if (a == null || b == null) { bildir("Süre biçimi: saat:dakika:saniye (örn. 0:03:25.5 ya da 3:25). Düz saniye de yazabilirsin.", true); return false; }
    bas = Math.max(0, Math.min(top, a)); son = Math.max(0, Math.min(top, b));
    // yazarken diğer kutuyu bozma: yalnız tutarsızlıkta, DEĞİŞTİRİLMEYEN uç değişeni izler (başı sonun ötesine yazarsan son = baş; sonu başın gerisine yazarsan baş = son)
    if (son < bas) { if (hangisi === "bas") son = bas; else bas = son; }
    if (son <= bas && yerModu !== "imlec") yerModu = "imlec";                      // imleç elle girildi → ekleme noktası artık imleç
    gorunuruYap(bas); aralikYaz(); return true;
  }
  /** imleci (seçim varsa seçimi) d saniye kaydırır */
  function imlecKaydir(d) {
    const top = kayitSn(); if (!top) return; const u = Math.max(0, son - bas); let b = Math.max(0, Math.min(top - u, bas + d)); bas = b; son = b + u; if (u <= 0) yerModu = "imlec"; gorunuruYap(bas); aralikYaz();
  }
  function degistir(yeniEdl, mesaj) { geri.push(edl); if (geri.length > 200) geri.shift(); ileri = []; edl = edlBirlestir(yeniEdl); bas = Math.min(bas, kayitSn()); son = bas; vBas = Math.max(0, Math.min(vBas, Math.max(0, kayitSn() - (vSure || kayitSn())))); if (vSure >= kayitSn()) vSure = 0; yakinGuncelle(); ciziste(true); kilit(); aralikYaz(); parcalariCiz(); bildir(mesaj); }

  /* ── çalma: parça parça (5 sn) planlanır; durum rozeti + canlı süre (saat:dk:sn) ── */
  function calmaDurumu(calis) {
    dinle.classList.toggle("sd-aktif", calis); dinle.setAttribute("aria-pressed", calis ? "true" : "false"); durdur.classList.toggle("sd-aktif", !calis); durdur.setAttribute("aria-pressed", !calis ? "true" : "false");
    rozet.textContent = calis ? "▶ Çalıyor" : "⏹ Durdu"; basDur.textContent = calis ? "⏹ Durdur" : "▶ Başlat"; basDur.classList.toggle("sd-aktif", calis); basDur.setAttribute("aria-pressed", calis ? "true" : "false"); rozet.classList.toggle("sd-calis", calis); doner.classList.toggle("sd-donuyor", calis); serit.classList.toggle("sd-serit-calis", calis);
  }
  let master = null, analiz = null, analizVeri = null;
  /* Çalma sesi: yalnız dinleme kazancı. %100 = özgün (dosya + uygulanmış dB/geçiş ayarları, olduğu gibi). dB ayarları ve indirilen dosya buna bağlı değildir. */
  let sesZaman = 0;
  function sesUygula(yuzde, kaynak) {
    let v = Math.round(Number(String(yuzde).replace(",", ".")));
    if (!Number.isFinite(v)) v = Number(ses.value);
    v = Math.max(0, Math.min(300, v));
    ses.value = String(v); if (kaynak !== "girdi") sesGirdi.value = String(v);
    sesDb.textContent = v === 100 ? "= özgün ses" : v === 0 ? "= sessiz" : `= ${v > 100 ? "+" : "−"}${Math.abs(20 * Math.log10(v / 100)).toFixed(1)} dB`;
    if (oyn && kaynak !== "ilk") { clearTimeout(sesZaman); sesZaman = setTimeout(() => { if (!oyn) return; const k = calmaSn ?? bas, bit = oyn.bitisSn; durdurCal(); cal(k, bit); }, 180); }   // çalarken değişirse kaldığı yerden yeni düzeyle sürer
  }
  ses.addEventListener("input", () => sesUygula(ses.value));
  sesGirdi.addEventListener("input", () => { sesGirdi.value = sesGirdi.value.replace(/[^0-9]/g, "").slice(0, 3); if (sesGirdi.value !== "") sesUygula(sesGirdi.value, "girdi"); });
  sesGirdi.addEventListener("change", () => sesUygula(sesGirdi.value === "" ? ses.value : sesGirdi.value));
  sesGirdi.addEventListener("blur", () => sesUygula(sesGirdi.value === "" ? ses.value : sesGirdi.value));
  sesGirdi.addEventListener("keydown", (e) => {
    e.stopPropagation(); const adim = { ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
    if (adim) { e.preventDefault(); sesUygula(Number(ses.value) + adim); } else if (e.key === "Enter") { e.preventDefault(); sesUygula(sesGirdi.value === "" ? ses.value : sesGirdi.value); sesGirdi.blur(); }
  });
  basDur.addEventListener("click", () => { if (oyn) { durdurCal(true); bildir("⏹ Durduruldu."); } else dinle.click(); });
  function durdurCal(nedenYazi) {
    if (!oyn) { calmaDurumu(false); return; } clearInterval(oyn.z); cancelAnimationFrame(oyn.raf);
    for (const s of oyn.src) { try { s.onended = null; s.stop(); } catch { /* yok say */ } }
    oyn = null; seviye.firstChild.style.width = "0%"; const son_ = calmaSn; calmaSn = null; calmaDurumu(false); ciziste(); ozet(); if (nedenYazi && son_ != null) canli.textContent = `${sureYaz(son_)} / ${sureYaz(kayitSn())} (durdu)`;
  }
  async function cal(b, e) {
    durdurCal();
    if (!dalgaVar()) { bildir("Bu dosya tarayıcıda açılamadığı için dinlenemez.", true); return; }
    try {
      if (!ac) { ac = new (window.AudioContext || window.webkitAudioContext)(); master = null; }
      if (ac.state === "suspended") await Promise.race([ac.resume?.(), new Promise((r) => setTimeout(r, 2500))]);
      if (ac.state !== "running") { bildir("Tarayıcı sesi başlatmadı (ses çıkışı kapalı görünüyor). Sayfada bir yere tıklayıp Dinle'ye yeniden bas; olmazsa sekmenin sessize alınmadığını kontrol et.", true); return; }
      if (!master) { master = ac.createGain(); analiz = ac.createAnalyser(); analiz.fftSize = 1024; analizVeri = new Float32Array(analiz.fftSize); master.connect(analiz); analiz.connect(ac.destination); }
      master.gain.value = 1;   /* ses düzeyi parça verisine işlenir (indirilenle birebir) */
      const rate = oturumRate, topN = topUzun(edl), bitisN = Math.min(topN, Math.ceil(e * rate)); let sonraki = Math.max(0, Math.floor(b * rate));
      if (sonraki >= bitisN) { bildir("Çalınacak bir bölüm yok (imleç sonda).", true); return; }
      const PARCA = Math.round(rate * 5), t0 = ac.currentTime + 0.1, o = { src: [], z: 0, raf: 0 }; let planT = t0; oyn = o; calmaDurumu(true);
      const planla = () => {
        if (oyn !== o) return;
        while (sonraki < bitisN && planT - ac.currentTime < 12) {
          const y = Math.min(bitisN, sonraki + PARCA), k = oku(sonraki, y, oturumKanal, true), buf = ac.createBuffer(oturumKanal, y - sonraki, rate);
          k.forEach((x, i) => buf.copyToChannel(x, i)); const s = ac.createBufferSource(); s.buffer = buf; s.connect(master); s.start(planT);
          if (!o.sessizUyari) { let tepe = 0; for (const c of k) for (let q = 0; q < c.length; q += 29) { const v = Math.abs(c[q]); if (v > tepe) tepe = v; } if (tepe < 0.002) { o.sessizUyari = true; bildir("⚠ Çalınan bölüm neredeyse sessiz (kayıt çok kısık, bu bölüm sessiz ya da kanal boş olabilir). Dalga düzse sessizdir; “Ses düzeyi (dB)” efektiyle yükseltebilirsin.", true); } else o.sessizUyari = false; }
          s.onended = () => { o.src = o.src.filter((q) => q !== s); }; o.src.push(s); planT += buf.duration; sonraki = y;
        }
        if (sonraki >= bitisN && ac.currentTime >= planT) { durdurCal(); bildir("⏹ Çalma bitti."); }
      };
      planla(); o.z = setInterval(planla, 300);
      const bitisSn = bitisN / rate; o.bitisSn = bitisSn; let sonYazi = 0;
      const kare = () => { if (oyn !== o) return; if (analiz) { analiz.getFloatTimeDomainData(analizVeri); let m = 0; for (let q = 0; q < analizVeri.length; q++) { const v = Math.abs(analizVeri[q]); if (v > m) m = v; } seviye.firstChild.style.width = `${Math.min(100, Math.round(Math.sqrt(m) * 100))}%`; } calmaSn = Math.max(b, Math.min(bitisSn, b + (ac.currentTime - t0))); const t = Math.floor(calmaSn * 10); if (t !== sonYazi) { sonYazi = t; canli.textContent = `${sureYaz(calmaSn)} / ${sureYaz(kayitSn())}`; } gorunuruYap(calmaSn); ciz(); o.raf = requestAnimationFrame(kare); };
      o.raf = requestAnimationFrame(kare);
      if (!o.sessizUyari) bildir(`▶ ${sureYaz(b)} → ${sureYaz(Math.min(e, topN / rate))} çalıyor… (Durdur ile kes)`);
    } catch (h) { durdurCal(); bildir(trHata(h), true); }
  }
  /* ── dosya çözme: AKIŞLI (gerçek yüzde) → olmazsa decodeAudioData ── */
  async function cozAkisli(mb, f, sinyal, ekliyor) {
    const input = new mb.Input({ source: new mb.BlobSource(f), formats: mb.ALL_FORMATS }), iz = await input.getPrimaryAudioTrack();
    if (!iz) throw new Error("Bu dosyada ses izi yok.");
    if (!(await iz.canDecode())) throw Object.assign(new Error("Bu ses kodeği tarayıcıda çözülemiyor."), { kodek: true });
    const sure = (await input.getDurationFromMetadata?.().catch(() => null)) || (await input.computeDuration());
    const sr0 = iz.sampleRate || 44100, uzun = sure > 40 * 60;                         // 40 dk üstü: bellek koruması için mono + 22,05 kHz
    const rate = ekliyor ? oturumRate : (uzun ? Math.min(22050, sr0) : Math.min(48000, sr0));
    const hedefK = ekliyor ? oturumKanal : (monoA.k.checked || uzun ? 1 : Math.min(2, iz.numberOfChannels || 2));
    const kapasite = Math.ceil(sure * rate) + rate * 2, kanal = Array.from({ length: hedefK }, () => new Float32Array(kapasite));
    let dolu = 0, oran = sr0 / rate, g = 0, oIdx = -1, say = 0; const top = new Float64Array(hedefK);
    const sink = new mb.AudioSampleSink(iz); let tmp = []; const it = sink.samples()[Symbol.asyncIterator]();
    for (;;) {
      const { value: o, done } = await zamanAsimli(it.next(), 45000, "Ses çözücü yanıt vermedi.");
      if (done) break;
      if (sinyal.aborted) { o.close(); try { await it.return?.(); } catch { /* yok say */ } throw Object.assign(new Error("İptal edildi."), { name: "AbortError" }); }
      const n = o.numberOfFrames, c = o.numberOfChannels; for (let j = 0; j < c; j++) { if (!tmp[j] || tmp[j].length < n) tmp[j] = new Float32Array(n); o.copyTo(tmp[j], { planeIndex: j, format: "f32-planar", frameCount: n }); }
      const t = o.timestamp; o.close();
      for (let i = 0; i < n; i++, g++) {
        const idx = Math.floor(g / oran);
        if (idx !== oIdx) { if (say && dolu < kapasite) { for (let j = 0; j < hedefK; j++) kanal[j][dolu] = top[j] / say; dolu++; } oIdx = idx; top.fill(0); say = 0; }
        if (hedefK === 1 && c > 1) { let t = 0; for (let j = 0; j < c; j++) t += tmp[j][i]; top[0] += t / c; }      // mono'ya indirirken TÜM kanalların ortalaması (yalnız ilk kanal alınırsa o kanal sessizse ses duyulmaz)
        else for (let j = 0; j < hedefK; j++) top[j] += tmp[Math.min(j, c - 1)][i];
        say++;
      }
      ilr.guncelle(Math.min(0.99, t / Math.max(1, sure)), `“${f.name}” çözülüyor`); await nefes();
    }
    if (say && dolu < kapasite) { for (let j = 0; j < hedefK; j++) kanal[j][dolu] = top[j] / say; dolu++; }
    return { rate, kanal: kanal.map((k) => k.slice(0, dolu)), sure };
  }
  async function cozTam(f, ekliyor) {
    if (f.size > 300 * 1024 * 1024) throw Object.assign(new Error("Bu büyük dosya tarayıcıda tek seferde açılamıyor; İşlem yerini “Sunucuda” yap."), { buyuk: true });
    ilr.guncelle(null, `“${f.name}” çözülüyor (bu yöntemde ilerleme ölçülemez; bekle)`);
    const buf = await sesCoz(f), hedefK = ekliyor ? oturumKanal : (monoA.k.checked ? 1 : Math.min(2, buf.numberOfChannels));
    return { rate: buf.sampleRate, kanal: kanallaEsle(Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i).slice()), hedefK), sure: buf.duration };
  }
  const konumSn = (secim) => { const top = kayitSn(); return secim === "bas" ? 0 : secim === "imlec" ? Math.min(bas, top) : secim === "secimsonu" ? Math.min(Math.max(son, bas), top) : top; };

  /**
   * Dosya açma/ekleme. YARIŞ KORUMASI: istekler sıraya girer (aynı anda iki çözme olmaz); "Aç" (değiştir) isteği önceki bekleyen/çalışan açmaları iptal eder;
   * "Ekle" istekleri sırayla arkasına eklenir. Duruma yalnız çözme BİTİNCE ve iptal edilmediyse yazılır → dosya sessizce kaybolmaz / üst üste binmez.
   */
  function acIste(dosyalar, degistirMi, yerSecimi) {
    const liste = Array.from(dosyalar || []); if (!liste.length) return;
    if (degistirMi) {
      if (edl.length && (geri.length || edl.length > 1 || kaynaklar.length > 1) && !window.confirm("Mevcut düzenlemen kapanacak ve yeni dosya baştan açılacak. Devam edilsin mi?")) return;
      iptal?.abort(); acNo++;
    }
    const no = acNo, ctrl = new AbortController(); if (degistirMi) iptal = ctrl; else if (!iptal) iptal = ctrl;
    acSira = acSira.then(() => ac_(liste, degistirMi, yerSecimi, no, ctrl)).catch((h) => { console.warn("ses-duzenle açma:", h); });
    return acSira;
  }
  async function ac_(liste, degistirMi, yerSecimi, no, ctrl) {
    if (no !== acNo || ctrl.signal.aborted) return;                       // bu istekten sonra "Aç" geldi ya da iptal edildi
    const sinyal = ctrl.signal; iptal = ctrl; aciyor = true; iptalAc.hidden = false; kilit();
    let eklenen = 0;
    try {
      for (let i = 0; i < liste.length; i++) {
        const f = liste[i], ekleModu = !degistirMi || i > 0;
        ilr.baslat(`“${f.name}” açılıyor (${i + 1}/${liste.length})`, Math.max(3, f.size / (6 * 1024 * 1024)));
        let veri = null, hata = null; ilr.guncelle(null, `“${f.name}” için ses çözücü hazırlanıyor`);
        const ekliyor = ekleModu && kaynaklar.length > 0;
        const mb = await zamanAsimli(mediabunnyYukle(), 20000, "Ses çözücü yüklenemedi (internet?).").catch((h) => { hata = h; return null; });
        if (sinyal.aborted) throw Object.assign(new Error("İptal"), { name: "AbortError" });
        if (mb) { try { veri = await cozAkisli(mb, f, sinyal, ekliyor); } catch (h) { if (h?.name === "AbortError") throw h; hata = h; console.warn("Akışlı çözme başarısız:", h); } }
        if (!veri) { try { veri = await cozTam(f, ekliyor); } catch (h) { if (h?.name === "AbortError") throw h; hata = hata && !h.buyuk ? hata : h; } }
        if (sinyal.aborted || no !== acNo) throw Object.assign(new Error("İptal"), { name: "AbortError" });   // çözme bittiğinde artık geçersizse HİÇBİR duruma yazma
        if (!veri) {
          ilr.bitir("", false);
          if (!kaynaklar.length || !ekliyor) { if (degistirMi && i === 0) { await sunucuYalnizKaynak(f); return; } }
          throw new Error(`“${f.name}” tarayıcıda açılamadı; birleştirmeye eklenemez. Önce başka biçime çevir (Dönüştür sekmesi ya da İşlem yeri: Sunucuda).`);
        }
        if (!ekliyor) {                                                      // yeni oturum
          durdurCal(); kaynaklar = []; edl = []; geri = []; ileri = []; vBas = 0; vSure = 0; yerModu = "son"; oturumRate = veri.rate; oturumKanal = veri.kanal.length;
          kaynaklar.push({ ad: adsizAl(f.name), dosya: f, rate: veri.rate, kanal: veri.kanal, boyut: f.size }); edl = [{ k: 0, a: 0, b: veri.kanal[0].length }];
        } else {                                                             // ek dosya: oturumun örnek hızına/kanalına uydur, seçilen yere yerleştir
          veri = { rate: oturumRate, sure: veri.sure, kanal: kanallaEsle(veri.kanal.map((k) => yenidenOrnekle(k, veri.rate, oturumRate)), oturumKanal) };
          kaynaklar.push({ ad: adsizAl(f.name), dosya: f, rate: oturumRate, kanal: veri.kanal, boyut: f.size });
          const seg = { k: kaynaklar.length - 1, a: 0, b: veri.kanal[0].length };
          const n = Math.round(konumSn(eklenen === 0 ? yerSecimi : "imlec_devam") * oturumRate), x = eklenen === 0 ? n : (ekleNoktasi ?? n);
          geri.push(edl); if (geri.length > 200) geri.shift(); ileri = []; edl = edlEkle(edl, x, [seg]); if (ekleBasN == null) ekleBasN = x; ekleNoktasi = x + seg.b; eklenen++;
        }
        ilr.bitir("", false); await nefes();
      }
      const eklendi = eklenen > 0;
      if (eklendi) { bas = ekleBasN / oturumRate; son = ekleNoktasi / oturumRate; } else { bas = 0; son = 0; vBas = 0; vSure = 0; }
      ekleNoktasi = null; ekleBasN = null; yakinGuncelle(); ciziste(true); kilit(); aralikYaz(); parcalariCiz(); if (eklendi) gorunuruYap(bas);
      bildir(eklendi ? `✔ ${liste.length} dosya eklendi: ${sureYaz(bas)} → ${sureYaz(son)} (dalgada kırmızı seçili). Taşımak için üstteki renkli şeridi ya da Parçalar listesini kullan.` : `✔ Hazır (${liste.length} dosya, toplam ${sureYaz(kayitSn())}). Dalgaya tıklayıp imleç koy ya da sürükleyerek aralık seç.`);
    } catch (h) { ekleNoktasi = null; ekleBasN = null; ilr.bitir("", false); if (h?.name === "AbortError") bildir("Açma iptal edildi."); else bildir(trHata(h), true); }
    finally { if (iptal === ctrl) iptal = null; aciyor = !!iptal; iptalAc.hidden = !aciyor; kilit(); }
  }
  let ekleNoktasi = null, ekleBasN = null;
  /** Tarayıcının hiç çözemediği dosya: dalga yok; süre yazarak SUNUCUDA kesilebilir */
  async function sunucuYalnizKaynak(f) {
    kaynaklar = [{ ad: adsizAl(f.name), dosya: f, rate: 1000, kanal: [], dalgasiz: true }]; yer.value = "sunucu";
    let sure = 0; try { const { sureOku } = await import("../medya-transkript/ses-akis.js"); sure = await sureOku(f); } catch { /* yok say */ }
    oturumRate = 1000; kaynaklar[0].uzunOrnek = Math.round((sure || 0) * 1000); edl = [{ k: 0, a: 0, b: Math.max(1, kaynaklar[0].uzunOrnek) }]; geri = []; ileri = []; bas = 0; son = 0; aciyor = false; vBas = 0; vSure = 0; yakinGuncelle(); tepeHesapla(); sabitKirli = true; kilit(); tut.disabled = false; aralikYaz(); parcalariCiz();
    bildir(`⚠ “${f.name}” tarayıcıda açılamadı (dalga gösterilemez). Başlangıç/Bitiş yazıp “Seçili aralığı sil” diyebilir ya da yalnız biçim dönüştürebilirsin; işlem Sunucuda (ffmpeg) yapılır.${sure ? "" : " Süre okunamadı; silmek için süreleri kendin yaz."}`, true);
  }
  iptalAc.addEventListener("click", () => { iptal?.abort(); acNo++; });
  /* ── olaylar ── */
  sec.addEventListener("click", () => girdi.click()); ekle.addEventListener("click", () => ekleGirdi.click());
  girdi.addEventListener("change", () => { const l = Array.from(girdi.files || []); girdi.value = ""; acIste(l, true, "son"); });
  ekleGirdi.addEventListener("change", () => { const l = Array.from(ekleGirdi.files || []); ekleGirdi.value = ""; acIste(l, false, yerModu); });
  basG.addEventListener("change", () => aralikOku("bas")); sonG.addEventListener("change", () => aralikOku("son"));
  kaydir.addEventListener("input", () => { const g = goruntu(); vBas = (Number(kaydir.value) / 1000) * Math.max(0, g.top - g.s); yakinGuncelle(); ciziste(true); });

  /* dalga üzerinde: tıkla = imleç, sürükle = aralık, üst renkli şerit = parça taşı */
  let surukle = null;
  const konumuAl = (e) => { const r = tuval.getBoundingClientRect(), g = goruntu(); const px = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))), py = ((e.clientY - r.top) / Math.max(1, r.height)) * tuval.height; return { sn: Math.max(0, Math.min(g.top, g.b + px * g.s)), py }; };
  const parcaBul = (sn) => { const n = sn * oturumRate; return edlSinirlari(edl).findIndex((p) => n >= p.x0 && n < p.x1); };
  const birakHedefi = (i, sn) => { const ps = edlSinirlari(edl), ot = ps.filter((_, j) => j !== i), j = ot.filter((p) => (p.x0 + p.x1) / 2 / oturumRate < sn).length; return { j, sn: (j < ot.length ? ot[j].x0 : topUzun(edl)) / oturumRate }; };
  tuval.addEventListener("pointerdown", (e) => {
    if (!edl.length || aciyor || kaynaklar[0]?.dalgasiz) return; tuval.focus({ preventScroll: true }); const { sn, py } = konumuAl(e);
    try { tuval.setPointerCapture(e.pointerId); } catch { /* yok say */ }
    if (py >= CETVEL_H && py < CETVEL_H + SERIT_H) { const i = parcaBul(sn); if (i >= 0) { tasiParca = i; tasiHedef = birakHedefi(i, sn).sn; surukle = { tasi: true }; tuval.style.cursor = "grabbing"; ciziste(); return; } }
    surukle = { bas: sn }; bas = son = sn; aralikYaz();
  });
  tuval.addEventListener("pointermove", (e) => {
    if (!surukle) { const { py } = konumuAl(e); tuval.style.cursor = py >= CETVEL_H && py < CETVEL_H + SERIT_H ? "grab" : "crosshair"; return; }
    const { sn } = konumuAl(e);
    if (surukle.tasi) { tasiHedef = birakHedefi(tasiParca, sn).sn; ciziste(); return; }
    bas = Math.min(surukle.bas, sn); son = Math.max(surukle.bas, sn); aralikYaz();
  });
  const biraktir = (e) => {
    if (!surukle) return;
    if (surukle.tasi) {
      const i = tasiParca, { sn } = konumuAl(e), h = birakHedefi(i, sn); tasiParca = null; tasiHedef = null; surukle = null; tuval.style.cursor = "grab";
      if (h.j !== i) degistir(edlTasi(edl, i, h.j), `Parça ${i + 1} → ${h.j + 1}. sıraya taşındı.`); else ciziste();
      return;
    }
    surukle = null; if (son - bas < 0.03) { son = bas; if (yerModu !== "imlec") yerSec("imlec", false); }          // tıklama = imleç koyma → ekleme noktası kendiliğinden imleç olur
    aralikYaz();
  };
  tuval.addEventListener("pointerup", biraktir);
  tuval.addEventListener("pointercancel", () => { surukle = null; tasiParca = null; tasiHedef = null; ciziste(); });
  tuval.addEventListener("wheel", (e) => {
    if (!edl.length) return; const { sn } = konumuAl(e);
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); yakinla(e.deltaY < 0 ? 1.4 : 1 / 1.4, sn); }
    else if (e.shiftKey) { e.preventDefault(); const g = goruntu(); vBas = Math.max(0, Math.min(g.top - g.s, g.b + (e.deltaY / 400) * g.s)); yakinGuncelle(); ciziste(true); }
  }, { passive: false });
  zIn.addEventListener("click", () => yakinla(1.6)); zOut.addEventListener("click", () => yakinla(1 / 1.6));
  zSec.addEventListener("click", () => { if (son - bas < 0.05) { bildir("Önce yakınlaşmak istediğin aralığı seç.", true); return; } const g = goruntu(); vSure = Math.max(0.05, (son - bas) * 1.1); vBas = Math.max(0, Math.min(g.top - vSure, bas - (son - bas) * 0.05)); if (vSure >= g.top) vSure = 0; yakinGuncelle(); ciziste(true); });
  zTum.addEventListener("click", () => { vSure = 0; vBas = 0; yakinGuncelle(); ciziste(true); });

  const secim = () => (son > bas ? { x: Math.round(bas * oturumRate), y: Math.round(son * oturumRate) } : null);
  dinle.addEventListener("click", () => { const top = kayitSn(); if (son > bas) cal(bas, son); else cal(Math.min(bas, Math.max(0, top - 0.1)), top); });
  durdur.addEventListener("click", () => { durdurCal(true); bildir("⏹ Durduruldu."); });
  tumunuSec.addEventListener("click", () => { bas = 0; son = kayitSn(); aralikYaz(); });
  secimiTemizle.addEventListener("click", () => { son = bas; aralikYaz(); });
  const secimYok = (m) => { bildir(m || "Önce dalgada sürükleyerek bir aralık seç (ya da Başlangıç/Bitiş kutularına süre yaz).", true); };
  function silIslem() {
    const s = secim(); if (!s) return secimYok("Önce silinecek aralığı seç.");
    if (s.y - s.x >= topUzun(edl)) return bildir("Tüm sesi silemezsin; aralığı daralt.", true);
    durdurCal(); const kes = son - bas; degistir(edlSil(edl, s.x, s.y), `🗑 ${sureOzet(kes)} silindi. Yeni uzunluk ${sureOzet(kayitSn() - kes)}.`);
  }
  sil.addEventListener("click", silIslem);
  tut.addEventListener("click", () => { const s = secim(); if (!s) return secimYok("Önce tutmak istediğin aralığı seç."); durdurCal(); const k = son - bas; degistir(edlTut(edl, s.x, s.y), `🎯 Yalnız seçili ${sureOzet(k)} bırakıldı; baş ve son kısımlar atıldı.`); });
  kopBtn.addEventListener("click", () => { const s = secim(); if (!s) return secimYok("Önce kopyalanacak aralığı seç."); pano = edlAl(edl, s.x, s.y); kilit(); bildir(`⧉ ${sureOzet(son - bas)} panoya kopyalandı. İmleç koyup “Yapıştır”a bas.`); });
  kesBtn.addEventListener("click", () => {
    const s = secim(); if (!s) return secimYok("Önce kesilecek aralığı seç."); if (s.y - s.x >= topUzun(edl)) return bildir("Tüm sesi kesemezsin; aralığı daralt.", true);
    pano = edlAl(edl, s.x, s.y); durdurCal(); const k = son - bas; degistir(edlSil(edl, s.x, s.y), `✂ ${sureOzet(k)} kesildi ve panoya alındı. İmleç koyup “Yapıştır”a bas.`); kilit();
  });
  yapBtn.addEventListener("click", () => {
    if (!pano?.length) return bildir("Pano boş: önce bir aralığı Kopyala ya da Kes.", true);
    const s = secim(), temel = s ? edlSil(edl, s.x, s.y) : edl, x = Math.round(Math.min(bas, kayitSn() - (s ? son - bas : 0)) * oturumRate), uz = pano.reduce((a, g) => a + (g.b - g.a), 0);
    durdurCal(); const yeni = edlEkle(temel, Math.max(0, x), pano.map((g) => ({ ...g }))), bas0 = Math.max(0, x) / oturumRate; degistir(yeni, `📋 ${sureOzet(uz / oturumRate)} ${sureYaz(bas0)} noktasına yapıştırıldı.`); bas = bas0; son = bas0 + uz / oturumRate; aralikYaz();
  });
  bolBtn.addEventListener("click", () => { const x = Math.round(bas * oturumRate), yeni = edlBol(edl, x); if (yeni.length === edl.length) return bildir("İmleç bir parçanın içinde olmalı (kenarında değil). Dalgaya bir noktaya tıkla.", true); degistir(yeni, `✂| Parça ${sureYaz(bas)} noktasında ikiye bölündü; yarıları ayrı taşıyabilirsin.`); });
  sessizEkle.addEventListener("click", () => {
    const sn = sureCoz(sessizSn.value); if (sn == null || sn <= 0 || sn > 3600) return bildir("Sessizlik süresi 0'dan büyük ve en çok 1 saat olmalı (örn. 2 ya da 0:00:02.5).", true);
    const n = Math.round(sn * oturumRate), x = Math.round(konumSn(yerModu) * oturumRate); durdurCal(); degistir(edlEkle(edl, x, [{ k: -1, a: 0, b: n }]), `➕ ${sureOzet(sn)} sessizlik ${sureYaz(x / oturumRate)} noktasına eklendi.`);
  });
  const efektAraligi = () => { const s = secim(); return s || { x: 0, y: topUzun(edl) }; };
  sessizYap.addEventListener("click", () => { const s = secim(); if (!s) return secimYok("Önce sessizleştirilecek aralığı seç."); durdurCal(); degistir(edlOzellik(edl, s.x, s.y, (g) => ({ ...g, g: 0 })), "🔇 Seçili bölüm sessizleştirildi (süre aynı kaldı)."); });
  dbBtn.addEventListener("click", () => {
    const db = Number(dbG.value); if (!Number.isFinite(db) || db < -40 || db > 24) return bildir("Desibel −40 ile +24 arasında olmalı.", true);
    const r = efektAraligi(), lin = 10 ** (db / 20); durdurCal(); degistir(edlOzellik(edl, r.x, r.y, (g) => ({ ...g, g: (g.g == null ? 1 : g.g) * lin })), `🔊 ${db > 0 ? "+" : ""}${db} dB uygulandı (${secim() ? "seçime" : "tüm sese"}). Aşırı yükseltme bozulma yapabilir.`);
  });
  fiBtn.addEventListener("click", () => { const s = secim(), r = efektAraligi(), n = s ? r.y - r.x : Math.min(r.y - r.x, Math.round(oturumRate)); durdurCal(); degistir(edlOzellik(edl, r.x, r.y, (g, i) => (i === 0 ? { ...g, fi: Math.min(n, g.b - g.a) } : g)), "↗ Yumuşak giriş uygulandı."); });
  foBtn.addEventListener("click", () => { const s = secim(), r = efektAraligi(), n = s ? r.y - r.x : Math.min(r.y - r.x, Math.round(oturumRate)); durdurCal(); degistir(edlOzellik(edl, r.x, r.y, (g, i, c) => (i === c - 1 ? { ...g, fo: Math.min(n, g.b - g.a) } : g)), "↘ Yumuşak çıkış uygulandı."); });
  geriBtn.addEventListener("click", () => { if (!geri.length) return; durdurCal(); ileri.push(edl); edl = geri.pop(); bas = Math.min(bas, kayitSn()); son = bas; yakinGuncelle(); ciziste(true); kilit(); aralikYaz(); parcalariCiz(); bildir("↩ Geri alındı."); });
  ileriBtn.addEventListener("click", () => { if (!ileri.length) return; durdurCal(); geri.push(edl); edl = ileri.pop(); bas = Math.min(bas, kayitSn()); son = bas; yakinGuncelle(); ciziste(true); kilit(); aralikYaz(); parcalariCiz(); bildir("↪ Yinelendi."); });
  /* klavye (dalga odaktayken) */
  tuval.addEventListener("keydown", (e) => {
    if (!edl.length || aciyor || islemde) return; const m = e.ctrlKey || e.metaKey, k = e.key;
    const adim = e.altKey ? 10 : e.shiftKey ? 1 : 0.1;
    if (k === " ") { e.preventDefault(); if (oyn) { durdurCal(true); bildir("⏹ Durduruldu."); } else dinle.click(); }
    else if (k === "ArrowLeft") { e.preventDefault(); imlecKaydir(-adim); } else if (k === "ArrowRight") { e.preventDefault(); imlecKaydir(adim); }
    else if (k === "Home") { e.preventDefault(); bas = son = 0; gorunuruYap(0); aralikYaz(); } else if (k === "End") { e.preventDefault(); bas = son = kayitSn(); gorunuruYap(bas); aralikYaz(); }
    else if (k === "Delete" || k === "Backspace") { e.preventDefault(); silIslem(); }
    else if (m && k.toLowerCase() === "z") { e.preventDefault(); (e.shiftKey ? ileriBtn : geriBtn).click(); } else if (m && k.toLowerCase() === "y") { e.preventDefault(); ileriBtn.click(); }
    else if (m && k.toLowerCase() === "a") { e.preventDefault(); tumunuSec.click(); } else if (m && k.toLowerCase() === "c") { e.preventDefault(); kopBtn.click(); }
    else if (m && k.toLowerCase() === "x") { e.preventDefault(); kesBtn.click(); } else if (m && k.toLowerCase() === "v") { e.preventDefault(); yapBtn.click(); }
    else if (k === "+" || k === "=") { e.preventDefault(); zIn.click(); } else if (k === "-") { e.preventDefault(); zOut.click(); }
  });

  /* ── indirme ── */
  /** Sunucuya gönderilebilir plan: yalnız TEK kaynak dosya; basit silmeler "sil", diğer her şey (sıra, sessizlik, ses düzeyi, yumuşak geçiş) "edl" olarak. null = yapılamaz (2. dosya var ya da >80 parça). */
  function sunucuPlani() {
    const ilk = kaynaklar[0]; if (!ilk || !edl.length || edl.some((g) => g.k > 0)) return null;
    const G = genelKaz(), sil_ = G === 1 ? silinenAraliklar(edl, ilk.uzunOrnek ?? (ilk.kanal[0]?.length || 0), oturumRate) : null; if (sil_ !== null) return { sil: sil_ };
    if (edl.length > 80) return null;
    const sn = (x) => (x / oturumRate).toFixed(3), carp = (x) => Number(x).toFixed(4);
    return { edl: edl.map((g) => (g.k < 0 ? `z~0~${sn(g.b - g.a)}~1~0~0` : `s~${sn(g.a)}~${sn(g.b)}~${carp(g.g == null ? G : g.g)}~${sn(g.fi || 0)}~${sn(g.fo || 0)}`)).join(",") };
  }
  /** İşlem yerini seç: sunucu/tarayıcı + gerekçe */
  function yerKarari(b) {
    const ilk = kaynaklar[0], tek = sunucuPlani() !== null;
    if (b.motor === "sunucu") return { sunucu: true, neden: "bu biçim yalnız sunucuda üretilir" };
    if (yer.value === "sunucu") return { sunucu: true, neden: "sen sunucuyu seçtin" };
    if (yer.value === "tarayici") return { sunucu: false, neden: "bu cihazda" };
    if (yerKutu.hidden || !tek) return { sunucu: false, neden: yerKutu.hidden ? "bu cihazda" : "ikinci bir dosya eklendiği için bu cihazda işlenir" };
    const sn = ilk.uzunOrnek ? ilk.uzunOrnek / 1000 : (ilk.kanal[0]?.length || 0) / oturumRate;
    if (ilk.dalgasiz || sn >= 20 * 60 || (ilk.dosya?.size || 0) >= 60 * 1024 * 1024) return { sunucu: true, neden: "uzun/büyük dosyada sunucu daha hızlı" };
    return { sunucu: false, neden: "kısa dosyada bu cihaz daha hızlı" };
  }
  async function indirIslem() {
    if (!edl.length || islemde || aciyor) return; durdurCal(); islemde = true; kilit(); const ctrl = new AbortController(); iptal = ctrl;
    const b = BICIMLER.find((x) => x.id === bicim.value) || BICIMLER[0], kb = Number(kbps.value), hedefHz = Number(hz.value) || 0, hedefK = Number(kanalS.value) || 0;
    try {
      const ilk = kaynaklar[0], karar = yerKarari(b), sunucuMu = karar.sunucu, ad = `${kaynaklar.length === 1 ? ilk.ad : `${ilk.ad}-birlesik`}_duzenlendi`;
      ilr.baslat(sunucuMu ? "Sunucu hazırlanıyor" : `${b.ad.split(" —")[0]} hazırlanıyor`, Math.max(3, kayitSn() / (sunucuMu ? 60 : 30)));
      bildir(`ℹ İşlem yeri: ${sunucuMu ? "SUNUCU" : "bu cihaz"} (${karar.neden}).`);
      let blob;
      if (sunucuMu) {
        const plan = sunucuPlani();
        if (!plan) throw new Error("Sunucu yalnız TEK kaynak dosyayla çalışır (en çok 80 parça). İkinci bir dosya eklediysen ya da çok parçalıysa İşlem yerini “Bu cihazda” yap.");
        if (ilk.dalgasiz && !ilk.uzunOrnek && plan.sil?.length) throw new Error("Bu dosyanın süresi okunamadığı için aralık silinemiyor; yalnız biçim dönüştürebilirsin.");
        const silStr = plan.sil ? (ilk.dalgasiz && !ilk.uzunOrnek ? [] : plan.sil).map(([a, c]) => `${a.toFixed(3)}-${c.toFixed(3)}`).join(",") : "";
        const q = { kbps: String(b.kayipli ? kb : 0), hz: String(hedefHz || 0), kanal: String(hedefK || (monoA.k.checked ? 1 : plan.edl ? oturumKanal : 0)), norm: normA.k.checked ? "1" : "0" }; if (silStr) q.sil = silStr; if (plan.edl) q.edl = plan.edl;
        blob = await sunucuSes(ilk.dosya, b.id === "wav" ? "wav" : b.id, q, (o, m) => ilr.guncelle(o, m), ctrl.signal);
      } else {
        let toplam = topUzun(edl), rate = oturumRate, kanalSayisi = hedefK || (monoA.k.checked ? 1 : oturumKanal);
        const dogrudan = (x, y) => oku(x, y, oturumKanal, true);
        let hedefOku = (x, y) => kanallaEsle(dogrudan(x, y), kanalSayisi);
        if (hedefHz && hedefHz !== oturumRate) {
          ilr.guncelle(0.02, "Örnek hızı değiştiriliyor"); const tum = kanallaEsle(oku(0, toplam, oturumKanal, true), kanalSayisi).map((k) => yenidenOrnekle(k, oturumRate, hedefHz));
          rate = hedefHz; toplam = tum[0].length; hedefOku = (x, y) => tum.map((k) => k.subarray(x, y));
        }
        let kazanc = 1; if (normA.k.checked) { ilr.guncelle(0.03, "Ses seviyesi ölçülüyor"); let tepe = 0; for (let i = 0; i < toplam; i += 1 << 18) { for (const k of hedefOku(i, Math.min(toplam, i + (1 << 18)))) for (let x = 0; x < k.length; x += 7) { const v = Math.abs(k[x]); if (v > tepe) tepe = v; } await nefes(); } kazanc = tepe > 1e-4 ? Math.min(20, 0.97 / tepe) : 1; }
        const gec = fadeA.k.checked ? Math.round(0.3 * rate) : 0, ugra = (x, y) => {
          const k0 = hedefOku(x, y), k = kazanc !== 1 || gec ? k0.map((c) => Float32Array.from(c)) : k0;
          if (kazanc !== 1 || gec) for (const c of k) for (let i = 0; i < c.length; i++) { let g = kazanc; const p = x + i; if (gec) { if (p < gec) g *= p / gec; else if (p > toplam - gec) g *= Math.max(0, (toplam - p) / gec); } c[i] *= g; }
          return k;
        };
        const gir = { rate, kanalSayisi, toplam, oku: ugra }, ilerle = (o) => ilr.guncelle(0.05 + o * 0.94, "Kodlanıyor");
        if (b.id === "wav") blob = await wavYaz({ ...gir, bit: Number(bitS.value) }, ilerle);
        else if (b.id === "mp3") blob = await mp3Yaz(await lameYukle(), gir, kb, ilerle);
        else { const mb = await mediabunnyYukle(); if (!mb) throw new Error("Bu biçim için kodlayıcı yüklenemedi (internet?). MP3/WAV seç ya da İşlem yerini “Sunucuda” yap."); blob = await mediabunnyKodla(mb, b, gir, kb, ilerle); }
      }
      ilr.bitir(`✔ ${b.ad.split(" —")[0]} hazır · ${bayt(blob.size)}`, true); indir(blob, `${ad}.${b.uz}`); bildir(`✔ ${sureOzet(kayitSn())} · ${bayt(blob.size)} indirildi (${b.ad.split(" —")[0]})${sunucuMu ? " · sunucudaki geçici kopya silindi" : ""}.`);
    } catch (h) { ilr.bitir("", false); if (h?.name === "AbortError") bildir("İptal edildi."); else bildir(trHata(h), true); } finally { if (iptal === ctrl) iptal = null; islemde = false; kilit(); }
  }
  indirBtn.addEventListener("click", indirIslem);
  uyandirmaYetkisi().then((v) => { yerKutu.hidden = !v; if (!v) yer.value = "tarayici"; }).catch(() => {});
  bicim.addEventListener("change", () => { const b = BICIMLER.find((x) => x.id === bicim.value); if (b?.motor === "sunucu" && !yerKutu.hidden) bildir(`ℹ ${b.ad.split(" —")[0]} sunucuda (ffmpeg) üretilir; sunucu uykudaysa önce “Sunucuyu uyandır”a bas.`); });

  function sifirla() {
    acNo++; iptal?.abort(); iptal = null; aciyor = false; islemde = false; durdurCal(); try { ac?.close?.(); } catch { /* yok say */ } ac = null; master = null; analiz = null; kaynaklar = []; edl = []; geri = []; ileri = []; bas = son = 0; dalgaTepe = null; ekleNoktasi = null; ekleBasN = null;
    pano = null; vBas = 0; vSure = 0; yerModu = "son"; tasiParca = null; tasiHedef = null; sabitKirli = true;
    tuval.getContext("2d")?.clearRect(0, 0, tuval.width, tuval.height); onTuval.getContext("2d")?.clearRect(0, 0, onTuval.width, onTuval.height); basG.value = ""; sonG.value = ""; girdi.value = ""; ekleGirdi.value = "";
    monoA.k.checked = false; normA.k.checked = false; fadeA.k.checked = false; yer.value = "otomatik"; iptalAc.hidden = true; canli.textContent = "0:00:00.0 / 0:00:00.0";
    parcaListe.replaceChildren(); yakinGuncelle(); yerBilgisi(); kilit(); ozet();
  }
  sifirlaBtn.addEventListener("click", () => { sifirla(); bildir("🧹 Düzenleyici belleği temizlendi."); });
  yerBilgisi(); calmaDurumu(false); kilit();
  const kart = el("div", { class: "md-kart sd-kart" }, el("h2", { text: "✂ Ses Kesici & Birleştirici" }),
    el("p", { class: "md-soluk", text: "Dosya aç → dalgada kes, sil, kopyala, taşı, ses ekle → istediğin biçimde indir. Dosya türü fark etmez. Her düğmenin üstüne gelince ne yaptığı yazar." }),
    grupKur("1 · Dosya", sec, ekle, iptalAc), grupKur("Yeni ses nereye eklensin?", ...yerDugmeler, yerYazi), monoA.satir, durum,
    el("div", { class: "sd-satir" }, zIn, zOut, zSec, zTum, yakinYaz), tuval, kaydir,
    grupKur("2 · Zaman (sa:dk:sn) — imleç ve seçim", el("div", { class: "sd-satir" }, el("span", { class: "md-soluk", text: "Başlangıç / imleç" }), basG, el("span", { class: "md-soluk", text: "Bitiş" }), sonG, uzunG, tumunuSec, secimiTemizle),
      el("div", { class: "sd-satir" }, el("span", { class: "md-soluk", text: "İmleci kaydır:" }), ...itmeler)),
    grupKur("3 · Dinle", el("div", { class: "sd-satir" }, dinle, durdur, el("span", { class: "md-soluk", text: "Seçim varsa seçimi, yoksa imleçten sonrasını çalar." }))),
    grupKur("4 · Düzenle", el("div", { class: "sd-satir" }, sil, tut, kesBtn, kopBtn, yapBtn, bolBtn, geriBtn, ileriBtn)),
    efektDet, grupKur("Parçalar (sürükleyerek sırala)", parcaListe), yerKutu, gelismis, yardimDet,
    el("div", { class: "sd-satir" }, indirBtn, sifirlaBtn), serit, girdi, ekleGirdi);
  yakinGuncelle();
  kart.sifirla = sifirla; return kart;
}
