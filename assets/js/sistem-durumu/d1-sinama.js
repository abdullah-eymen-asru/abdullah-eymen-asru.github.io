/*
 * Cloudflare D1 arka plan sınaması (Sistem Durumu › Bağımlı dış servisler). İki Worker'ın /saglik adresi tek satırlık bir D1 okuması yapar.
 * Kotayı korumak için sonuç 5 dakika saklanır; "Sına" düğmesi zorla yeniler. Oturum belirteci ve gizli değer gönderilmez/alınmaz.
 */
import { workerUrl } from "../core/worker-envanteri.js";

const SURE = 5 * 60 * 1000;
let son = null;

/** İki Worker yanıtını veritabanı listesine çevirir (saf işlev). ok: true çalışıyor, false sorun, null bilinmiyor. */
export function d1Yorumla(veriApi, izleme) {
  const liste = [];
  for (const [bag, ad] of [["ICERIK_DB", "İçerik (HavaStil, anahtar kasası)"], ["NOTLAR_DB", "Notlarım"]]) {
    const d = veriApi?.d1?.[bag];
    if (d) liste.push({ ad, ok: !!d.ok, ayrinti: d.ok ? `${d.ms} ms` : d.neden || "sorgu başarısız" });
    else liste.push({ ad, ok: null, ayrinti: veriApi ? "veri-api-worker'ın güncel sürümü yayınlanmamış" : "veri-api-worker yanıt vermedi" });
  }
  const ad = "İzleme / Okuma";
  if (!izleme) liste.push({ ad, ok: null, ayrinti: "izleme-okuma-api yanıt vermedi" });
  else if (izleme.secretlar?.IZLEME_DB === false) liste.push({ ad, ok: false, ayrinti: "IZLEME_DB bağlantısı yok" });
  else liste.push({ ad, ok: !!izleme.surum, ayrinti: izleme.surum ? "okunuyor" : "sorgu başarısız" });
  return liste;
}

export async function d1Sina(sonda, zorla = false) {
  if (!zorla && son && Date.now() - son.zaman < SURE) return son;
  const [a, b] = await Promise.all([
    sonda(`${workerUrl("veri-api-worker")}/saglik?d1=1`, { json: true }),
    sonda(`${workerUrl("izleme-okuma-api")}/saglik`, { json: true }),
  ]);
  son = { zaman: Date.now(), liste: d1Yorumla(a.veri, b.veri) };
  return son;
}
