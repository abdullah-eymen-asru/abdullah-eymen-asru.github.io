/*
 * İndirme öncesi KABA boyut ve süre tahmini. Boyutlar sistemdeki TOPLAMLARDAN gelir (üst sınır); ölçülemeyen öğeler açıkça yazılır.
 */
import { supabase } from "../core/supabase-client.js";
import { bayt } from "./ortak.js";
import { d1Sayilar } from "./d1-yedek.js";

const BAYT_SANIYE = 1.5 * 1024 * 1024; // varsayılan indirme hızı

/** @param {{id:string, ad:string}[]} ogeler @returns {Promise<string[]>} onay penceresi satırları */
export async function yedekTahmini(ogeler) {
  const idler = new Set(ogeler.map((o) => o.id));
  let d = null, d1 = null;
  try { d = (await supabase.rpc("sistem_depolama_durumu")).data; } catch { /* yetkisi yoksa tahminsiz */ }
  if (ogeler.some((o) => o.id.startsWith("d1_"))) { try { d1 = await d1Sayilar(); } catch { /* Worker kapalı */ } }
  const r2 = (ad) => (d?.r2?.[ad] ? Number(d.r2[ad].bayt) || 0 : null);
  const toplamla = (...a) => (a.every((x) => x === null) ? null : a.reduce((n, x) => n + (x || 0), 0));
  const boyutu = (id) => {
    if (id === "veritabani") return d ? Number(d.db_bayt) || null : null;
    if (id === "r2") return toplamla(r2("arsiv"), idler.has("akademik") ? null : r2("akademik"));
    if (id === "akademik") return r2("akademik");
    if (id === "notlar") return r2("notek");
    if (id === "d1_izleme") return d1 ? d1.izleme.kayit * 900 : null;
    if (id === "d1_okuma") return d1 ? d1.okuma.kayit * 900 : null;
    return null;
  };
  const olculen = ogeler.map((o) => ({ ...o, b: boyutu(o.id) }));
  const toplam = olculen.reduce((n, o) => n + (o.b || 0), 0);
  const saniye = Math.ceil(toplam / BAYT_SANIYE + ogeler.length * 2);
  return [
    ...olculen.map((o) => `• ${o.ad}: ${o.b === null ? "boyut önceden hesaplanamıyor" : `en fazla ${bayt(o.b)}${toplam ? ` (%${Math.round((o.b / toplam) * 100)})` : ""}`}`),
    `Ölçülebilen toplam: ${toplam ? `en fazla ${bayt(toplam)}` : "yok"} · Tahmini süre: ${saniye < 60 ? `yaklaşık ${saniye} sn` : `yaklaşık ${Math.ceil(saniye / 60)} dk`} (bağlantı hızına göre değişir).`,
  ];
}
