/*
 * assets/js/core/tahmin-motoru.js — TÜM sitenin ortak yüzde / kalan süre hesabı (ilerleme-eta.js, donusturucu/ortak.js, medya-donustur/ses-ortak.js kullanır).
 * Eski hesaplar iki yerde yanıltıyordu: (1) en baştaki kaba tahmin ("~3 sn") iş çok uzun sürse de ekranda kalıyordu; (2) kalan süre = geçen/oran × (1−oran)
 * ilk anlarda ve tek adımlı işlerde (sunucu yanıtı beklerken) çok oynuyordu.
 * Bu motor:
 *  • HIZI son ~40 sn'lik penceredeki gerçek ilerlemeden ölçer (tarayıcı/internet/sunucu hızı kendiliğinden hesaba girer) ve yumuşatır;
 *  • yeterli veri yokken (ilk ≥4 sn ve ≥%3 ilerleme olmadan) kalan süre UYDURMAZ: "hesaplanıyor…" der; başta verilen kaba tahmini yalnızca süre dolana dek, "yaklaşık" diye gösterir;
 *  • ilerleme 20 sn durursa (sunucu/ağ bekleniyor) eski tahmini dondurmaz: "yanıt bekleniyor…" der;
 *  • iş bitmeden yüzde en çok %99 görünür; kalan süre ilerlemeyle geriye doğru sıçramaz (yükselirse yumuşar);
 *  • oran bilinmiyorsa (belirsiz çubuk) yüzde göstermez, yalnız geçen süreyi gösterir.
 */
export const sureBicim = (sn) => {
  sn = Math.max(0, Math.round(sn));
  if (sn < 60) return `${sn} sn`;
  const d = Math.floor(sn / 60), s = sn % 60;
  if (d < 60) return `${d} dk ${String(s).padStart(2, "0")} sn`;
  return `${Math.floor(d / 60)} sa ${String(d % 60).padStart(2, "0")} dk`;
};

export function tahminMotoru() {
  let t0 = 0, ipucu = 0, oran = null, ornekler = [], yumusak = null, sonDegisim = 0, bitti = false;
  const PENCERE = 40000, DURGUN = 20000;
  const m = {
    baslat(ipucuSn = 0) { t0 = Date.now(); ipucu = ipucuSn || 0; oran = null; ornekler = []; yumusak = null; sonDegisim = t0; bitti = false; },
    /** o: 0..1 ya da null (bilinmiyor) */
    guncelle(o) {
      if (!t0) m.baslat();
      if (o == null || !Number.isFinite(o)) { oran = null; return; }
      o = Math.min(1, Math.max(0, o)); if (oran != null && o < oran) o = oran;       // geriye gitmez
      const simdi = Date.now(); if (oran == null || o > oran + 1e-6) sonDegisim = simdi;
      oran = o; ornekler.push([simdi, o]); while (ornekler.length > 2 && simdi - ornekler[0][0] > PENCERE) ornekler.shift();
    },
    bitir() { bitti = true; oran = 1; },
    get gecen() { return t0 ? (Date.now() - t0) / 1000 : 0; },
    /** Ekranda gösterilecek yüzde (0-99) ya da null (bilinmiyor) */
    get yuzde() { if (oran == null) return null; return bitti ? 100 : Math.min(99, Math.floor(oran * 100)); },
    /** { metin, kalanSn } — metin her zaman dürüst: ölçüm yoksa "hesaplanıyor…" */
    sure() {
      const gecen = m.gecen, g = `Geçen ${sureBicim(gecen)}`;
      if (!t0) return { metin: "", kalanSn: null };
      if (bitti) return { metin: g, kalanSn: 0 };
      const simdi = Date.now();
      if (oran != null && oran > 0 && simdi - sonDegisim > DURGUN) return { metin: `${g} · yanıt bekleniyor…`, kalanSn: null };
      if (oran != null && oran >= 0.03 && gecen >= 4 && ornekler.length >= 2) {
        const [ta, oa] = ornekler[0], [tb, ob] = ornekler[ornekler.length - 1];
        let hiz = tb > ta && ob > oa ? (ob - oa) / ((tb - ta) / 1000) : 0;               // oran/sn (pencere)
        const ortHiz = oran / Math.max(1, gecen);                                         // tüm işin ortalaması
        hiz = hiz > 0 ? (hiz * 0.6 + ortHiz * 0.4) : ortHiz;
        if (hiz > 0) {
          const ham = (1 - oran) / hiz; yumusak = yumusak == null ? ham : (ham > yumusak * 1.5 ? yumusak * 0.7 + ham * 0.3 : yumusak * 0.6 + ham * 0.4);
          const k = Math.max(0, yumusak - (simdi - (ornekler[ornekler.length - 1][0])) / 1000);
          return { metin: oran >= 0.985 || k < 3 ? `${g} · birazdan biter` : `${g} · tahmini kalan ≈ ${sureBicim(k)}`, kalanSn: k };
        }
      }
      if (ipucu && gecen < ipucu && oran == null) return { metin: `${g} · yaklaşık ${sureBicim(ipucu)} sürebilir`, kalanSn: ipucu - gecen };
      return { metin: `${g} · kalan süre hesaplanıyor…`, kalanSn: null };
    },
  };
  return m;
}
