/*
 * assets/js/profil/depo.js — Profil sekmesinin DEPOLAMA katmanı (yalnızca yönetim paneli kullanır).   [0194: GitHub'a SIFIR yazım]
 *   • Metinler (başlık/açıklama/tarih…), görünürlük (sayfa/bölüm/klasör/kayıt) ve ayarlar → Supabase (profil_kayitlari.is_public, profil_ayar).
 *   • Dosyalar → Cloudflare R2 (mevcut kova, r2-arsiv-worker): herkese açık = public/profil/<kayit>/<ad>, gizli = private/profil/<kayit>/<ad>.
 *   • Herkese açık → gizli: dosya private/ önekine TAŞINIR, eski public/ anahtarı ANINDA silinir (eski link 404). Silinen kayıtta R2'dan da silinir.
 * Bellek modeli yönetim.js ile aynı kalır: kayıt.gizli = !is_public.   CSP: innerHTML yok.
 */
import { supabase } from "../core/supabase-client.js";
import { worker } from "../r2-arsiv/ortak.js";
import { R2_WORKER, BOLUMLER, VARSAYILAN_AYAR } from "./ortak.js";

const TABLO = "profil_kayitlari", AYAR = "profil_ayar";
const sbHata = (e) => { if (e) throw new Error(e.message || "Veritabanı hatası."); };

/* ------------------------------ kayıt biçimleri ------------------------------ */
function temizVeri(k) {
  const { gizli, onceki, id, ...v } = k; // eslint-disable-line no-unused-vars
  for (const a of Object.keys(v)) if (v[a] === undefined || v[a] === null || v[a] === "" || (Array.isArray(v[a]) && !v[a].length)) delete v[a];
  return v;
}
const satirOlustur = (bolum, tur, k) => ({ id: k.id, bolum, tur, veri: temizVeri(k), is_public: !k.gizli, onceki_gorunurluk: null });
async function sbYaz(satirlar) { if (satirlar.length) { const { error } = await supabase.from(TABLO).upsert(satirlar, { onConflict: "id" }); sbHata(error); } }
async function sbSil(idler) { if (idler.length) { const { error } = await supabase.from(TABLO).delete().in("id", idler); sbHata(error); } }

/** Kayıt zorunlu olarak gizli mi? (yalnızca klasörü gizliyse; sayfa/bölüm kapalıyken zaten kimse göremez ve kayıt durumu korunur.) */
export function zorunluGizli(durum, bolum, klasorId) {
  const k = durum.bolumler[bolum].klasorler.find((x) => x.id === klasorId);
  return !!k?.gizli;
}

/* ------------------------------ R2 dosya işlemleri ------------------------------ */
const etkinGizli = (durum, bolum, o) => !!o.gizli || zorunluGizli(durum, bolum, o.klasor);
export async function dosyaYukle(oge, dosya, ilerleme) {   // her zaman private/ (kayıt kaydedilince görünürlüğe göre taşınır)
  const { ad, file } = dosya;
  const r = await worker("/profil/yukle-baslat", { alan: "profil", kayit: oge.id, ad, boyut: file.size, mime: file.type || "", gorunurluk: "private" });
  await new Promise((coz, red) => {
    const x = new XMLHttpRequest(); x.open("PUT", r.url);
    for (const [k, v] of Object.entries(r.basliklar || {})) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { if (e.lengthComputable) ilerleme?.(e.loaded / e.total); };
    x.onload = () => (x.status >= 200 && x.status < 300 ? coz() : red(new Error(`Yükleme reddedildi (${x.status}).`)));
    x.onerror = () => red(new Error("Yükleme sırasında ağ hatası (R2 CORS ayarını kontrol et)."));
    x.send(file);
  });
}
export async function dosyaSil(oge, dosya) { await worker("/profil/sil", { alan: "profil", kayit: oge.id, ad: dosya.ad }); }
async function dosyalariTasi(oge, hedefGizli) {
  for (const d of oge.dosyalar || []) await worker("/profil/tasi", { alan: "profil", kayit: oge.id, ad: d.ad, hedef: hedefGizli ? "private" : "public" });
}

/* ------------------------------ yükleme ------------------------------ */
export async function yukle() {
  const [a, k] = await Promise.all([
    supabase.from(AYAR).select("*").eq("id", 1).maybeSingle(),
    supabase.from(TABLO).select("id,bolum,tur,veri,is_public").limit(5000),
  ]);
  sbHata(a.error); sbHata(k.error);
  const durum = { ayar: { ...VARSAYILAN_AYAR, sayfa_acik: false, ...(a.data || {}) }, bolumler: {} };
  for (const ad of Object.keys(BOLUMLER)) durum.bolumler[ad] = { klasorler: [], ogeler: [] };
  for (const s of k.data || []) {
    const b = durum.bolumler[s.bolum]; if (!b) continue;
    const kayit = { ...s.veri, id: s.id, gizli: !s.is_public, onceki: null };
    (s.tur === "klasor" ? b.klasorler : b.ogeler).push(kayit);
  }
  return durum;
}

/* ------------------------------ kayıt işlemleri ------------------------------ */
export async function ogeKaydet(durum, bolum, oge, { istekGizli = false, kaldirilanDosyalar = [] } = {}) {
  const k = { ...oge, gizli: !!istekGizli, onceki: null };
  const eski = durum.bolumler[bolum].ogeler.find((o) => o.id === k.id);
  const eskiEtkin = eski ? etkinGizli(durum, bolum, eski) : undefined;
  await sbYaz([satirOlustur(bolum, "oge", k)]);
  for (const d of kaldirilanDosyalar) { try { await dosyaSil(k, d); } catch { /* dosya zaten yoksa yoksay */ } }
  // Yeni yüklenen dosyalar HER ZAMAN private/ önekine iner; nihai görünürlük herkese açıksa kayıttan sonra public/'e taşınır.
  // Önceden var olan dosyalar yalnızca etkin görünürlük değiştiyse taşınır.
  const yeniEtkin = etkinGizli(durum, bolum, k), eskiAdlar = new Set((eski?.dosyalar || []).map((d) => d.ad));
  const yeniDosyalar = (k.dosyalar || []).filter((d) => !eskiAdlar.has(d.ad)), mevcutlar = (k.dosyalar || []).filter((d) => eskiAdlar.has(d.ad));
  if (bolum === "belgeler") {
    if (!yeniEtkin) await dosyalariTasi({ ...k, dosyalar: yeniDosyalar }, false);   // herkese açıksa private/ → public/; gizliyse private/ içinde kalır
    if (eski && eskiEtkin !== yeniEtkin) await dosyalariTasi({ ...k, dosyalar: mevcutlar }, yeniEtkin);
  }
  const b = durum.bolumler[bolum], i = b.ogeler.findIndex((x) => x.id === k.id);
  if (i >= 0) b.ogeler[i] = k; else b.ogeler.push(k);
  return k;
}
export async function ogeSil(durum, bolum, id) {
  const b = durum.bolumler[bolum], oge = b.ogeler.find((o) => o.id === id);
  if (oge) { try { await worker("/profil/sil", { alan: "profil", kayit: id }); } catch (e) { throw new Error(`Dosyalar R2'dan silinemedi, kayıt korundu: ${e.message}`); } }
  await sbSil([id]);
  b.ogeler = b.ogeler.filter((x) => x.id !== id);
}
export async function gizlilikDegistir(durum, bolum, id, gizli) {
  const oge = durum.bolumler[bolum].ogeler.find((o) => o.id === id); if (!oge) throw new Error("Kayıt bulunamadı.");
  if (!gizli && zorunluGizli(durum, bolum, oge.klasor)) throw new Error("Klasör gizli olduğu için bu kayıt şimdilik herkese açılamaz.");
  return ogeKaydet(durum, bolum, oge, { istekGizli: gizli });
}

/* klasörler */
export async function klasorKaydet(durum, bolum, klasor, { istekGizli = false } = {}) {
  const b = durum.bolumler[bolum], eski = b.klasorler.find((k) => k.id === klasor.id);
  const k = { ...klasor, gizli: !!istekGizli, onceki: null };
  const etkilenen = (eski?.gizli ?? false) !== k.gizli ? b.ogeler.filter((o) => o.klasor === k.id && !o.gizli && (o.dosyalar || []).length) : [];
  await sbYaz([satirOlustur(bolum, "klasor", k)]);
  const i = b.klasorler.findIndex((x) => x.id === k.id); if (i >= 0) b.klasorler[i] = k; else b.klasorler.push(k);
  for (const o of etkilenen) if (bolum === "belgeler") await dosyalariTasi(o, k.gizli);          // klasör gizlendi/açıldı → açık kayıtların dosyaları önek değiştirir
  return { klasor: k, gizlenenler: k.gizli ? etkilenen.length : 0 };
}
export async function klasorSil(durum, bolum, id) {
  const b = durum.bolumler[bolum], k = b.klasorler.find((x) => x.id === id);
  const tasinan = b.ogeler.filter((o) => o.klasor === id);
  if (k?.gizli) for (const o of tasinan) if (!o.gizli && bolum === "belgeler") await dosyalariTasi(o, true);   // klasör gizliydi: kayıt gizli kalmalı, dosyası zaten private
  await sbYaz(tasinan.map((o) => satirOlustur(bolum, "oge", { ...o, klasor: "" })));
  await sbSil([id]);
  b.ogeler.forEach((o) => { if (o.klasor === id) o.klasor = ""; });
  b.klasorler = b.klasorler.filter((x) => x.id !== id);
}

/* sıralama */
export async function siraKaydet(durum, bolum, idler) {
  const b = durum.bolumler[bolum], degisen = [];
  idler.forEach((id, i) => { const o = b.ogeler.find((x) => x.id === id); if (o && o.sira !== (i + 1) * 10) { o.sira = (i + 1) * 10; degisen.push(satirOlustur(bolum, "oge", o)); } });
  await sbYaz(degisen);
}

/* ------------------------------ ayarlar ------------------------------ */
export async function ayarKaydet(durum, yama) {
  const yeni = { ...durum.ayar, ...yama }; const { updated_at, ...govde } = yeni; // eslint-disable-line no-unused-vars
  const { error } = await supabase.from(AYAR).upsert({ ...govde, id: 1 }, { onConflict: "id" }); sbHata(error);
  durum.ayar = yeni;
}
/* Sayfa/bölüm kapatma artık kayıt taşımaz: Worker + RLS her istekte "sayfa açık mı" diye doğrular, kapalıyken hiçbir veri/dosya verilmez.
 * Aşağıdaki üç işlev yönetim.js ile uyumluluk için duruyor (hiçbir şey yapmaz). */
export async function bolumleriGizle() { return 0; }
export function geriYayinlanabilirler() { return { klasorler: [], ogeler: [] }; }
export async function geriYayinla() { return 0; }
export { R2_WORKER };
