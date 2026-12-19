/* assets/js/medya-donustur/ses-ortak.js — Ses & Video Dönüştürücü ile Transkript Stüdyosu'nun ORTAK ses işleme parçaları (tarayıcıda; sunucuya hiçbir şey gitmez). */
const LAME = "https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js";
export const ORNEK = 22050, PARCA_SN = 20 * 60;
export const SES_KABUL = "audio/*,video/*,.mp3,.wav,.wave,.m4a,.m4b,.aac,.ogg,.oga,.opus,.flac,.wma,.aif,.aiff,.aifc,.amr,.3gp,.3g2,.mka,.caf,.ac3,.mp2,.weba,.webm,.mp4,.m4v,.mov,.mkv,.avi";
let lamePromise = null;
export function lameYukle() {
  if (window.lamejs) return Promise.resolve(window.lamejs);
  return (lamePromise ||= new Promise((coz, red) => { const s = document.createElement("script"); s.src = LAME; s.crossOrigin = "anonymous"; s.onload = () => (window.lamejs ? coz(window.lamejs) : red(new Error("MP3 kodlayıcı yüklenemedi."))); s.onerror = () => { lamePromise = null; red(new Error("MP3 kodlayıcı (lamejs) indirilemedi; ağ ya da engelleyiciyi kontrol et.")); }; document.head.append(s); }));
}
export async function sesCoz(dosya) {
  const AC = window.AudioContext || window.webkitAudioContext; const ac = new AC();
  try { return await ac.decodeAudioData(await dosya.arrayBuffer()); }
  catch { throw new Error("Bu dosyanın sesi tarayıcıda çözülemedi (AVI/özel kodek olabilir). MP4, MOV, WAV, MP3, M4A, OGG veya WEBM dene."); }
  finally { ac.close?.(); }
}
export async function monoOrnekle(buf) {                                   // tüm kanalları ortala + ORNEK Hz'e indir (OfflineAudioContext)
  const frames = Math.ceil(buf.duration * ORNEK), off = new OfflineAudioContext(1, frames, ORNEK), kaynak = off.createBufferSource();
  kaynak.buffer = buf; kaynak.connect(off.destination); kaynak.start(); return (await off.startRendering()).getChannelData(0);
}
export function mp3Kodla(lame, f32, kbps, ilerle) {
  const enc = new lame.Mp3Encoder(1, ORNEK, kbps), blok = 1152, parcalar = [], i16 = new Int16Array(f32.length);
  for (let i = 0; i < f32.length; i++) { const s = Math.max(-1, Math.min(1, f32[i])); i16[i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
  for (let i = 0; i < i16.length; i += blok) { const b = enc.encodeBuffer(i16.subarray(i, i + blok)); if (b.length) parcalar.push(new Uint8Array(b)); if (ilerle && i % (blok * 400) === 0) ilerle(i / i16.length); }
  const son = enc.flush(); if (son.length) parcalar.push(new Uint8Array(son)); return new Blob(parcalar, { type: "audio/mpeg" });
}
/* Olay döngüsüne nefes: setTimeout(0) arka plan sekmelerinde ≥1 sn'ye (sonra dakikada 1'e) kısılır; MessageChannel kısılmaz → başka sekmedeyken de iş hızı düşmez. */
const nefesKanali = (() => { let k = null; const b = []; try { k = new MessageChannel(); k.port1.onmessage = () => { const f = b.shift(); f?.(); }; } catch { k = null; } return () => new Promise((r) => { if (k) { b.push(r); k.port2.postMessage(0); } else setTimeout(r, 0); }); })();
export const sleep = nefesKanali;
export const nefes = nefesKanali;

/** İlerleme çubuğu + geçen/kalan süre (iki araç da kullanır). */
import { isTakipci } from "../core/arka-plan-is.js";
import { tahminMotoru } from "../core/tahmin-motoru.js";
export function ilerlemeKur(bildir) {
  const cubuk = document.createElement("progress"); cubuk.className = "md-ilerleme"; cubuk.max = 100; cubuk.hidden = true;
  const sureYazi = document.createElement("p"); sureYazi.className = "md-soluk md-sure"; sureYazi.hidden = true;
  const takip = isTakipci(sureYazi);   // arka plan iş merkezi (başka sekmeye geçilse de iş sürer)
  const tm = tahminMotoru();           // ortak yüzde/kalan süre motoru (core/tahmin-motoru.js)
  const ilr = { etiket: "", oran: null, z: null,
    baslat(etiket, tahminSn = 0) { takip.ilerle(null, etiket); tm.baslat(tahminSn); this.etiket = etiket; this.oran = null; cubuk.hidden = false; sureYazi.hidden = false; cubuk.removeAttribute("value"); clearInterval(this.z); this.z = setInterval(() => this.ciz(), 500); this.ciz(); },
    guncelle(oran, etiket) { if (etiket) this.etiket = etiket; this.oran = oran; tm.guncelle(oran); const n = performance.now(); if (n - (this.sonCiz || 0) < 150 && !(oran != null && oran >= 0.999)) return; this.sonCiz = n; takip.ilerle(oran, this.etiket); this.ciz(); },   // arayüz en çok ~7 kez/sn güncellenir (her paketi çizmek siteyi kasıyordu)
    ciz() { const y = tm.yuzde;
      if (y != null) cubuk.value = y; else cubuk.removeAttribute("value");
      bildir(`${this.etiket}${y != null ? ` — %${y}` : ""}`); sureYazi.textContent = tm.sure().metin; },
    /** basarili=true → "bitti" bildirimi; false → iptal/hata (bildirim kalkar); verilmezse oran ≥ %97 başarı sayılır. */
    bitir(son, basarili) { const ok = basarili ?? (this.oran != null && this.oran >= 0.97); if (ok) { tm.bitir(); takip.bitti(son || ""); } else takip.kapat(); clearInterval(this.z); cubuk.hidden = true; sureYazi.hidden = true; if (son) bildir(son); } };
  return { ilr, cubuk, sureYazi };
}
