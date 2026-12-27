/*
 * Resmî durum sayfalarının (Atlassian Statuspage) yanıtını yorumlar. Saf işlevdir: ağ ve DOM yok, node ile sınanabilir.
 * Sorun: sağlayıcılar bazı olayları aylarca "identified" bırakıyor. TAZE_GUN'den uzun süredir güncellenmeyen olay "güncel arıza" sayılmaz;
 * tek dayanağı böyle bir olay olan "yavaş" (degraded) bayrağı da uyarı üretmez. Kesinti (partial/major outage) her zaman uyarır.
 */
export const TAZE_GUN = 14;
export const BILESEN_SEV = { operational: 0, under_maintenance: 1, degraded_performance: 1, partial_outage: 2, major_outage: 3 };
const BITMIS = new Set(["resolved", "postmortem", "completed"]);

export function durumDegerlendir(veri, ilgili, simdi = Date.now()) {
  if (!Array.isArray(veri?.components)) return null;
  const yapraklar = veri.components.filter((c) => !c.group);
  const bizim = yapraklar.filter((c) => ilgili.test(c.name));
  const secili = bizim.length ? bizim : yapraklar;
  const taze = (o) => { const t = Date.parse(o.updated_at || o.created_at || ""); return !Number.isFinite(t) || simdi - t < TAZE_GUN * 864e5; };
  const ilgiliOlaylar = (veri.incidents || []).filter((o) => !BITMIS.has(o.status) && ((o.components || []).some((c) => ilgili.test(c.name)) || ilgili.test(o.name)));
  const olaylar = ilgiliOlaylar.filter(taze), bayat = ilgiliOlaylar.filter((o) => !taze(o));
  const yalnizBayat = bayat.length > 0 && olaylar.length === 0;
  const bozuk = secili.filter((c) => c.status !== "operational");
  const gozardi = yalnizBayat ? bozuk.filter((c) => c.status === "degraded_performance") : [];
  const kotu = bozuk.filter((c) => !gozardi.includes(c));
  const enKotu = Math.max(0, ...kotu.map((c) => BILESEN_SEV[c.status] ?? 1));
  return { secili, kotu, gozardi, olaylar, bayat, seviye: enKotu >= 2 ? "hata" : enKotu === 1 || olaylar.length ? "uyari" : "ok" };
}
