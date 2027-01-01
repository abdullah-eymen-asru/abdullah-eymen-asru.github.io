/* assets/js/core/gundem-d1.js — Gündem 360 verisi için veri-api-worker çağrısı. Demo modunda Worker'a gidilmez: boş veri döner, yazma reddedilir. */
import { d1Istek } from "./d1-veri.js";
import { isDemoMode } from "../demo/demo-durum.js";

const DEMO = {
  "/gundem/oku": { tercih: {}, ozel_kaynaklar: [], okunanlar: [], yer_imleri: [] },
  "/gundem/akis-oku": { sonCekim: 0, kaynaklar: null },
  "/gundem/silinenler": { liste: [] },
  "/gundem/ozet": { kullanicilar: [], toplam: { kullanici: 0, bayt: 0, akis_bayt: 0 } },
};
export async function gundemIstek(yol, govde = {}) {
  if (isDemoMode) {
    if (DEMO[yol]) return structuredClone(DEMO[yol]);
    throw new Error("Demo modunda değişiklik kaydedilmez.");
  }
  return d1Istek(yol, govde);
}
