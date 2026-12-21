/*
 * assets/js/github-yonetim/onay-penceresi.js — Panel için ortak ONAY penceresi.
 * Kaydet / sil / değiştir düğmeleri işe başlamadan önce "ne olacağını" özetler; kullanıcı onaylarsa devam edilir.
 *   const tamam = await onayIste({ baslik, ozet: ["…", "…"], onayMetin: "Kaydet", tehlikeli: false, not: "…" });
 * ozet: satır dizisi ("+ ", "− ", "~ " ile başlayanlar renk alır) ya da Node. Escape / dışarı tık / Vazgeç → false.
 * CSP: innerHTML yok, satır içi stil yok (stiller assets/css/panel-onay.css).
 */
const olustur = (etiket, sinif, metin) => { const e = document.createElement(etiket); if (sinif) e.className = sinif; if (metin != null) e.textContent = metin; return e; };

export function onayIste({ baslik = "Emin misin?", ozet = [], onayMetin = "Onayla", vazgecMetin = "Vazgeç", tehlikeli = false, not = "", onizleme = null } = {}) {
  // ozet: dizi, tek metin ya da Node olabilir (düz metin verilirse harf harf satıra bölünmesin).
  ozet = Array.isArray(ozet) ? ozet : (ozet == null || ozet === "" ? [] : [ozet]);
  return new Promise((coz) => {
    const onceki = document.activeElement;
    const kutu = olustur("div", `pnl-onay-kutu${tehlikeli ? " pnl-onay-tehlike" : ""}`);
    kutu.setAttribute("role", "alertdialog"); kutu.setAttribute("aria-modal", "true"); kutu.setAttribute("aria-label", baslik);
    kutu.append(olustur("h3", "pnl-onay-baslik", baslik));
    if (onizleme) kutu.append(onizleme);
    const liste = olustur("ul", "pnl-onay-ozet");
    for (const s of ozet) {
      const li = olustur("li");
      if (s instanceof Node) li.append(s);
      else { const m = String(s); const t = /^([+−~-]) /.exec(m); if (t) li.className = t[1] === "+" ? "pnl-ekle" : t[1] === "~" ? "pnl-degis" : "pnl-sil"; li.textContent = m; }
      liste.append(li);
    }
    if (ozet.length) kutu.append(liste);
    if (not) kutu.append(olustur("p", "pnl-onay-not", not));
    const vazgec = olustur("button", "btn-secondary csp-w-auto", vazgecMetin); vazgec.type = "button";
    const tamam = olustur("button", tehlikeli ? "btn-danger csp-w-auto" : "btn-primary csp-w-auto", onayMetin); tamam.type = "button";
    kutu.append(olustur("div", "pnl-onay-eylem")); kutu.lastChild.append(vazgec, tamam);
    const arka = olustur("div", "pnl-onay-arka"); arka.append(kutu);
    const kapat = (v) => { document.removeEventListener("keydown", tus, true); arka.remove(); onceki?.focus?.(); coz(v); };
    const tus = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); kapat(false); }
      else if (e.key === "Tab") { const a = [vazgec, tamam], i = a.indexOf(document.activeElement); e.preventDefault(); a[(i + (e.shiftKey ? -1 : 1) + a.length) % a.length].focus(); }
    };
    vazgec.addEventListener("click", () => kapat(false)); tamam.addEventListener("click", () => kapat(true));
    arka.addEventListener("mousedown", (e) => { if (e.target === arka) kapat(false); });
    document.addEventListener("keydown", tus, true);
    document.body.append(arka); (tehlikeli ? vazgec : tamam).focus();
  });
}
/** Kısa yardımcı: iki aşamalı (özet + son onay) — kritik değişiklikler için. */
export async function ikiAsamaliOnay(ilk, son) { return (await onayIste(ilk)) && (await onayIste(son)); }
