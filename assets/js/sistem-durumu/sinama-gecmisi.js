/**
 * assets/js/sistem-durumu/sinama-gecmisi.js — Oturum içi ölçüm geçmişi (bellekte; sayfa kapanınca silinir)
 * "Bir an yavaşladı mı, sürekli mi?" sorusuna cevap verir. Worker kartlarındaki mikro rozetler (ölçüm · ort. ms · en yavaş ms) buradan okunur.
 */
const gecmis = {};
export function gecmisEkle(ad, ok, ms) { const g = (gecmis[ad] ||= []); g.push({ ok: !!ok, ms: Number(ms) || 0 }); if (g.length > 20) g.shift(); }
export function gecmisOzeti(ad) {
  const g = gecmis[ad]; if (!g || !g.length) return null;
  const basarili = g.filter((x) => x.ok);
  const ort = basarili.length ? Math.round(basarili.reduce((a, x) => a + x.ms, 0) / basarili.length) : 0;
  return { olcum: g.length, basarisiz: g.length - basarili.length, ort, enYavas: Math.max(0, ...basarili.map((x) => x.ms)) };
}
/** Mikro rozet listesi: [{metin, sinif}] */
export function olcumRozetleri(ad, { bugun = null, limit = null } = {}) {
  const o = gecmisOzeti(ad), r = [];
  if (o) { r.push({ metin: `${o.olcum} ölçüm`, sinif: "" }); r.push({ metin: `${o.basarisiz} başarısız`, sinif: o.basarisiz ? "sd-mikro-hata" : "" }); r.push({ metin: `ort. ${o.ort} ms`, sinif: "" }); r.push({ metin: `en yavaş ${o.enYavas} ms`, sinif: o.enYavas > 3000 ? "sd-mikro-uyari" : "" }); }
  if (bugun != null) r.push({ metin: limit ? `bugün ${bugun.toLocaleString("tr-TR")} / ${limit.toLocaleString("tr-TR")}` : `bugün ${bugun.toLocaleString("tr-TR")} istek`, sinif: limit && bugun >= limit ? "sd-mikro-hata" : "" });
  return r;
}
