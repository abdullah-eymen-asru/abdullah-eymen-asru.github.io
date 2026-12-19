/**
 * iklim.js — Mevsimlik eğilim veri katmanı: Open-Meteo CLIMATE API (CMIP6 HighResMIP iklim modelleri, günlük, 1950–2050).
 * Neden: Open-Meteo deterministik saatlik tahmin en çok 16 gün verir. 16 günün ötesi için hava durumu DEĞİL, iklim eğilimi gösterilir:
 *   seçilen ayın modelce beklenen sıcaklık/yağışı, aynı ayın 1991–2020 mevsim normaline göre ne kadar sapıyor (anomali).
 * Yöntem: üç modelin günlük değerleri ortalanır → aylık ortalama sıcaklık (°C) ve aylık yağış toplamı (mm). Normal = 1991–2020 ortalaması.
 *   Eğilim = hedef yılın ±2 yıllık (5 yıllık) penceresinin ortalaması (tek bir yılın modelce rastgele dalgalanması gürültüdür).
 * GİZLİLİK: istek tarayıcıdan doğrudan Open-Meteo'ya gider (koordinat 2 ondalık ≈ 1 km'ye yuvarlanır; iklim ızgarası zaten kabadır). Yanıt AYLIK özet olarak
 *   14 gün localStorage'da önbelleklenir (ham günlük veri saklanmaz).
 */
import { jsonAl } from "./veri.js";

const IKLIM_URL = "https://climate-api.open-meteo.com/v1/climate";
const MEVSIMSEL_URL = "https://seasonal-api.open-meteo.com/v1/seasonal";
export const MEVSIMSEL_AY_UFKU = 7;   // dinamik ufuk: bugünden itibaren 7 takvim ayı (ayın sonuna kadar)
export const KAYNAK_MEVSIMSEL = "Open-Meteo Seasonal Forecast API";
export const KAYNAK_IKLIM = "Open-Meteo Climate Projection (1950–2050)";
export const IKLIM_MODELLERI = ["EC_Earth3P_HR", "MRI_AGCM3_2_S", "CMCC_CM2_VHR4"];
export const NORMAL_BASLANGIC = 1991, NORMAL_BITIS = 2020, SON_YIL = 2050;
const ONBELLEK = "hv_iklim2_", OMUR_MS = 14 * 24 * 3600 * 1000;
const k2 = (x) => Number(x).toFixed(2);

/** Günlük diziler → { "YYYY-M": { t: ortalama °C, y: toplam mm, n: gün } }. Saf fonksiyon (test edilebilir). */
export function aylikaIndir(yanit) {
  const D = yanit?.daily;
  if (!D?.time) throw new Error("Beklenmeyen iklim yanıtı");
  const anahtarlar = (ad) => Object.keys(D).filter((k) => k === ad || k.startsWith(`${ad}_`));
  const tk = anahtarlar("temperature_2m_mean"), yk = anahtarlar("precipitation_sum");
  if (!tk.length || !yk.length) throw new Error("İklim yanıtında sıcaklık/yağış yok");
  const ort = (keys, i) => { const v = keys.map((k) => D[k][i]).filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const aylar = {};
  D.time.forEach((tarih, i) => {
    const t = ort(tk, i), y = ort(yk, i);
    if (t == null) return;
    const a = `${Number(tarih.slice(0, 4))}-${Number(tarih.slice(5, 7))}`;
    const o = (aylar[a] ||= { ts: 0, ys: 0, n: 0 });
    o.ts += t; o.ys += y ?? 0; o.n += 1;
  });
  return Object.fromEntries(Object.entries(aylar).map(([a, o]) => [a, { t: Math.round((o.ts / o.n) * 100) / 100, y: Math.round(o.ys * 10) / 10, n: o.n }]));
}

/** Kullanıcıya gösterilebilir, nedeni belli iklim hatası. tur: kota | ag | aralik | sunucu | yanit */
export class IklimHatasi extends Error { constructor(m, tur = "sunucu", ayrinti = "") { super(m); this.name = "IklimHatasi"; this.tur = tur; this.ayrinti = ayrinti; } }

function hataSinifla(h, servis) {
  const m = String(h?.message || h || "");
  if (h?.kota || h?.name === "OmKotaHatasi") return new IklimHatasi(`Open-Meteo kotası şu an yetersiz: ${m}`, "kota", m);
  if (h?.name === "AbortError" || /abort|timeout|zaman/i.test(m)) return new IklimHatasi(`${servis} zamanında yanıt vermedi. Biraz sonra tekrar dene.`, "ag", m);
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return new IklimHatasi(`${servis}'ye bağlanılamadı (ağ ya da tarayıcı engeli). İnternetini kontrol edip tekrar dene.`, "ag", m);
  if (/HTTP 400/.test(m)) return new IklimHatasi(`${servis} bu isteği reddetti: ${m}`, "aralik", m);
  return new IklimHatasi(`${servis} hata verdi: ${m}`, "sunucu", m);
}

/** Seçilen ay için desteklenen aralık denetimi. Climate API verisi 1950–2050 arasıdır; ilk 16 gün gerçek tahmin sekmesindedir. */
export function ufukKontrol(y, m, simdi = new Date()) {
  const ayBasi = new Date(Date.UTC(y, m, 1)), ayHaric = new Date(Date.UTC(y, m + 1, 1));
  if (y > SON_YIL) return { tamam: false, mesaj: `Model verisi en fazla ${SON_YIL} yılının Aralık ayına kadardır. ${y} için eğilim verilemez; ${SON_YIL} veya öncesinden bir ay seç.` };
  if (ayHaric <= new Date(Date.UTC(simdi.getFullYear(), simdi.getMonth(), simdi.getDate()))) return { tamam: false, mesaj: "Geçmiş bir ayı seçtin. Mevsimlik eğilim yalnızca bugünden sonraki aylar içindir." };
  const on6 = new Date(Date.UTC(simdi.getFullYear(), simdi.getMonth(), simdi.getDate() + 16));
  if (ayHaric <= on6) return { tamam: false, mesaj: "Bu ay 16 günlük kesin tahmin aralığında; günlük/saatlik tahmin sekmesini kullan. Eğilim için daha ileri bir ay seç." };
  return { tamam: true, mesaj: "", kismenTahmin: ayBasi < on6 };
}

/** Seçilen ay 7 aylık dinamik mevsimsel tahmin ufku içinde mi? (ufuk = bugünün ayından 7 ay sonrasının son günü; Seasonal API en çok 274 gün verir.) */
export function mevsimselUfkundaMi(y, m, simdi = new Date()) {
  const ufukSon = Date.UTC(simdi.getFullYear(), simdi.getMonth() + MEVSIMSEL_AY_UFKU + 1, 0);
  return Date.UTC(y, m, 1) <= ufukSon && Date.UTC(y, m + 1, 0) >= Date.UTC(simdi.getFullYear(), simdi.getMonth(), simdi.getDate());
}

/** Seasonal API (ECMWF SEAS5 üyeleri): bugünden hedef ayın sonuna günlük sıcaklık/yağış → hedef ayın üye-ortalaması. Önbellek: 12 saat (model günlük güncellenir). */
export async function mevsimselGetir(lat, lon, y, m, simdi = new Date()) {
  const bugun = Date.UTC(simdi.getFullYear(), simdi.getMonth(), simdi.getDate()), sonGun = Date.UTC(y, m + 1, 0);
  const gun = Math.min(274, Math.max(2, Math.round((sonGun - bugun) / 86400000) + 1));
  const url = `${MEVSIMSEL_URL}?latitude=${k2(lat)}&longitude=${k2(lon)}&daily=temperature_2m_mean,precipitation_sum&forecast_days=${gun}&timezone=auto`;
  const anahtar = `hv_mevsimsel1_${k2(lat)}_${k2(lon)}_${y}-${m + 1}_${new Date(bugun).toISOString().slice(0, 10)}`;
  try { const k = JSON.parse(localStorage.getItem(anahtar) || "null"); if (k && Date.now() - k.t < 12 * 3600 * 1000) return { ...k.v, onbellek: true }; } catch { /* depo kapalı */ }
  let yanit;
  try { yanit = await jsonAl(url, 40000); } catch (h) { throw hataSinifla(h, "Seasonal Forecast API"); }
  if (yanit?.error) throw new IklimHatasi(`Seasonal Forecast API hata verdi: ${yanit.reason || "bilinmeyen neden"}`, "sunucu", String(yanit.reason || ""));
  let aylar;
  try { aylar = aylikaIndir(yanit); } catch (h) { throw new IklimHatasi("Seasonal Forecast API beklenmeyen biçimde yanıt verdi.", "yanit", String(h?.message || h)); }
  const o = aylar[`${y}-${m + 1}`];
  if (!o) throw new IklimHatasi(`Seasonal Forecast API ${y}-${String(m + 1).padStart(2, "0")} için veri döndürmedi (ufuk sınırı olabilir).`, "aralik");
  const ayGun = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const uyeSayisi = Object.keys(yanit.daily || {}).filter((k) => k.startsWith("temperature_2m_mean_member")).length || 1;
  const v = { t: o.t, y: o.n < ayGun ? Math.round((o.y / o.n) * ayGun * 10) / 10 : o.y, n: o.n, ayGun, uyeSayisi };
  try { localStorage.setItem(anahtar, JSON.stringify({ t: Date.now(), v })); } catch { /* yok say */ }
  return { ...v, onbellek: false };
}

/** Yalnızca 1991–2020 normali (Climate API, 2 parça, 90 gün önbellek) — mevsimsel sapma bununla karşılaştırılır. */
export async function normalGetir(lat, lon) {
  const omur = 90 * 24 * 3600 * 1000;
  const parcalar = await Promise.all([dilimGetir(lat, lon, NORMAL_BASLANGIC, 2005, omur), dilimGetir(lat, lon, 2006, NORMAL_BITIS, omur)]);
  return { aylar: Object.assign({}, ...parcalar.map((p) => p.aylar)), onbellek: parcalar.every((p) => p.onbellek) };
}

/** Mevsimsel tahmin (üye ortalaması) − normal. sapmaHesapla ile AYNI şekilde döner (UI tek biçim kullanır; çevre yıl serisi yoktur). */
export function sapmaMevsimsel(normalAylar, y, m, ms) {
  const ay = m + 1;
  const normalSet = Array.from({ length: NORMAL_BITIS - NORMAL_BASLANGIC + 1 }, (_, i) => normalAylar[`${NORMAL_BASLANGIC + i}-${ay}`]).filter(Boolean);
  if (normalSet.length < 20) throw new IklimHatasi("Normal dönemi (1991–2020) için yeterli veri yok.", "yanit");
  const normalSic = ortalama(normalSet.map((x) => x.t)), normalYagis = ortalama(normalSet.map((x) => x.y));
  return {
    normalSic: r1(normalSic), normalYagis: Math.round(normalYagis), trendSic: r1(ms.t), trendYagis: Math.round(ms.y),
    sicSapma: r1(ms.t - normalSic), yagisSapmaMm: Math.round(ms.y - normalYagis), yagisSapmaYuzde: normalYagis > 0 ? Math.round(((ms.y - normalYagis) / normalYagis) * 100) : null,
    tekYil: { sic: r1(ms.t), yagis: Math.round(ms.y) }, seri: [], pencereYil: 0, mevsimsel: true, uyeSayisi: ms.uyeSayisi,
  };
}

const dilimUrl = (lat, lon, b, e) => `${IKLIM_URL}?latitude=${k2(lat)}&longitude=${k2(lon)}&start_date=${b}-01-01&end_date=${e}-12-31&models=${IKLIM_MODELLERI.join(",")}&daily=temperature_2m_mean,precipitation_sum`;

/** Tek zaman dilimi (yıl aralığı): aylık özet; kendi önbelleği vardır (normal dönemi uzun, hedef pencere kısa süre saklanır). */
async function dilimGetir(lat, lon, b, e, omurMs) {
  const anahtar = `${ONBELLEK}${k2(lat)}_${k2(lon)}_${b}-${e}`;
  try { const k = JSON.parse(localStorage.getItem(anahtar) || "null"); if (k && Date.now() - k.t < omurMs) return { aylar: k.aylar, onbellek: true }; } catch { /* depo kapalı */ }
  let yanit;
  try { yanit = await jsonAl(dilimUrl(lat, lon, b, e), 40000); }
  catch (h) {
    const m = String(h?.message || h || "");
    if (h?.kota || h?.name === "OmKotaHatasi") throw new IklimHatasi(`Open-Meteo kotası şu an yetersiz: ${m}`, "kota", m);
    if (h?.name === "AbortError" || /abort|timeout|zaman/i.test(m)) throw new IklimHatasi("İklim modeli sunucusu zamanında yanıt vermedi. Biraz sonra tekrar dene.", "ag", m);
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) throw new IklimHatasi("Open-Meteo iklim servisine bağlanılamadı (ağ ya da tarayıcı engeli). İnternetini kontrol edip tekrar dene.", "ag", m);
    if (/HTTP 400/.test(m)) throw new IklimHatasi(`Open-Meteo bu tarih aralığını reddetti (${b}–${e}). ${m}`, "aralik", m);
    throw new IklimHatasi(`İklim servisi hata verdi: ${m}`, "sunucu", m);
  }
  if (yanit?.error) throw new IklimHatasi(`İklim servisi hata verdi: ${yanit.reason || "bilinmeyen neden"}`, "sunucu", String(yanit.reason || ""));
  let aylar;
  try { aylar = aylikaIndir(yanit); } catch (h) { throw new IklimHatasi("İklim servisinden beklenmeyen biçimde yanıt geldi.", "yanit", String(h?.message || h)); }
  try { localStorage.setItem(anahtar, JSON.stringify({ t: Date.now(), aylar })); } catch { /* yok say */ }
  return { aylar, onbellek: false };
}

/** Normal dönemi (1991–2020, 2 parça, 90 gün önbellek) + hedef yılın ±2 yıllık penceresi (14 gün önbellek). 60 yıllık tek dev istek YOKTUR (kota/zaman aşımı sorunu). */
export async function iklimGetir(lat, lon, hedefYil = new Date().getFullYear() + 1) {
  const bas = Math.max(NORMAL_BITIS + 1, hedefYil - 2), son = Math.min(SON_YIL, hedefYil + 2);
  const parcalar = await Promise.all([
    dilimGetir(lat, lon, NORMAL_BASLANGIC, 2005, 90 * 24 * 3600 * 1000),
    dilimGetir(lat, lon, 2006, NORMAL_BITIS, 90 * 24 * 3600 * 1000),
    dilimGetir(lat, lon, bas, son, OMUR_MS),
  ]);
  return { aylar: Object.assign({}, ...parcalar.map((p) => p.aylar)), onbellek: parcalar.every((p) => p.onbellek), modeller: IKLIM_MODELLERI.length, yil: hedefYil };
}

const ortalama = (d) => (d.length ? d.reduce((a, b) => a + b, 0) / d.length : null);
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

/** @param {object} aylar aylikaIndir çıktısı  @param {number} y hedef yıl  @param {number} m hedef ay (0–11) */
export function sapmaHesapla(aylar, y, m) {
  const ay = m + 1;
  const yillar = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const al = (yil) => aylar[`${yil}-${ay}`] || null;
  const normalSet = yillar(NORMAL_BASLANGIC, NORMAL_BITIS).map(al).filter(Boolean);
  if (normalSet.length < 20) throw new Error("Normal dönemi için yeterli veri yok");
  const normalSic = ortalama(normalSet.map((x) => x.t)), normalYagis = ortalama(normalSet.map((x) => x.y));
  const pencere = yillar(Math.max(NORMAL_BASLANGIC, y - 2), Math.min(SON_YIL, y + 2)).map(al).filter(Boolean);
  if (!pencere.length) throw new Error("Seçilen yıl için model verisi yok");
  const trendSic = ortalama(pencere.map((x) => x.t)), trendYagis = ortalama(pencere.map((x) => x.y));
  const tek = al(y);
  const seri = yillar(Math.max(NORMAL_BASLANGIC, y - 5), Math.min(SON_YIL, y + 5)).map((yil) => { const o = al(yil); return o ? { yil, sic: r1(o.t - normalSic), yagis: normalYagis > 0 ? Math.round(((o.y - normalYagis) / normalYagis) * 100) : null } : null; }).filter(Boolean);
  return {
    normalSic: r1(normalSic), normalYagis: Math.round(normalYagis), trendSic: r1(trendSic), trendYagis: Math.round(trendYagis),
    sicSapma: r1(trendSic - normalSic), yagisSapmaMm: Math.round(trendYagis - normalYagis), yagisSapmaYuzde: normalYagis > 0 ? Math.round(((trendYagis - normalYagis) / normalYagis) * 100) : null,
    tekYil: tek ? { sic: r1(tek.t), yagis: Math.round(tek.y) } : null, seri, pencereYil: pencere.length,
  };
}
