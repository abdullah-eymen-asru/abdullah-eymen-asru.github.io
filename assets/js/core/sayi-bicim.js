/*
 * assets/js/core/sayi-bicim.js — panelde büyük sayıları TAŞMADAN ve anlaşılır göstermek için ortak biçimleyici.
 *   sayiKisa(1234)      → "1.234"        (10 binin altı: tam, binlik ayraçlı)
 *   sayiKisa(125000)    → "125 bin"      sayiKisa(2300000) → "2,3 milyon"      sayiKisa(4100000000) → "4,1 milyar"
 *   sayiTam(125000)     → "125.000"      (ipucu/title ve ekran okuyucu için tam değer)
 * Geçersiz/negatif/NaN → "—". Sayı kutularında kısa metni göster, tam değeri title'a yaz.
 */
const TAM = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 0 });
const ONDALIK = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });

export function sayiTam(n) {
  const v = Number(n);
  return Number.isFinite(v) ? TAM.format(v) : "—";
}

export function sayiKisa(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  if (a < 10000) return TAM.format(v);
  if (a < 1e6) return `${ONDALIK.format(v / 1e3)} bin`;
  if (a < 1e9) return `${ONDALIK.format(v / 1e6)} milyon`;
  return `${ONDALIK.format(v / 1e9)} milyar`;
}
