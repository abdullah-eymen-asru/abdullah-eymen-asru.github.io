/* tablo-oku.js için ZIP erişimi (tarayıcı): merkezî dizin okunur, girişler istendikçe açılır. */
import { zipGirisleri, zipGirisOku } from "../sistem-yedek/zip-yazici.js";

const UST = 60 * 1024 * 1024;

export async function zipAc(blob) {
  const girisler = (await zipGirisleri(blob)).filter((g) => !g.dizin);
  const bul = (ad) => girisler.find((g) => g.ad === ad);
  const bayt = async (ad) => {
    const g = bul(ad);
    if (!g) return null;
    if (g.usize > UST) throw new Error(`“${ad}” çok büyük.`);
    return zipGirisOku(blob, g);
  };
  return {
    girisler,
    oku: async (ad) => { const u = await bayt(ad); return u ? new TextDecoder("utf-8").decode(u) : null; },
    blob: async (ad) => new Blob([await bayt(ad)]),
  };
}
