/*
 * assets/js/core/ilerleme-eta.js — Belge/dosya araçları için ORTAK ilerleme göstergesi: yüzde + geçen süre + KALAN TAHMİNİ SÜRE.
 * Kullanım:  const ip = ilerlemeEta(); kapEl.append(ip.kok); ip.baslat("Hazırlanıyor"); ip.guncelle(0.35, "Sayfa 3/9"); ip.bitir("Bitti");
 * guncelle(oran 0..1, mesaj). Kalan süre = geçen / oran × (1 − oran), yumuşatılmış; oran <%3 iken "hesaplanıyor…".
 * Sunucu işleri tek istekte bittiği için oran tahminidir ("≈" ile gösterilir). CSP uyumlu (yalnızca el/textContent, <progress>).
 */
import { el } from "../donusturucu/ortak.js";

export const sureYaz = (sn) => {
  sn = Math.max(0, Math.round(sn));
  if (sn < 60) return `${sn} sn`;
  const d = Math.floor(sn / 60), s = sn % 60;
  return d < 60 ? `${d} dk ${s} sn` : `${Math.floor(d / 60)} sa ${d % 60} dk`;
};

export function ilerlemeEta() {
  const bar = el("progress", { class: "ie-bar", max: "100", value: "0", "aria-label": "İlerleme" });
  const yuzde = el("strong", { class: "ie-yuzde", text: "%0" });
  const mesaj = el("span", { class: "ie-mesaj" });
  const sure = el("span", { class: "ie-sure" });
  const kok = el("div", { class: "ie-kok", role: "status", "aria-live": "polite", hidden: "" }, el("div", { class: "ie-ust" }, yuzde, mesaj), bar, sure);
  let t0 = 0, son = 0, yumusak = null;
  const api = {
    kok,
    baslat(m = "") { t0 = Date.now(); son = 0; yumusak = null; kok.hidden = false; kok.classList.remove("ie-bitti"); api.guncelle(0, m); },
    guncelle(oran, m) {
      oran = Math.min(1, Math.max(0, Number(oran) || 0)); if (oran < son) oran = son; son = oran;
      const gecen = (Date.now() - t0) / 1000;
      bar.value = Math.round(oran * 100); yuzde.textContent = `%${Math.round(oran * 100)}`;
      if (m != null) mesaj.textContent = m;
      let kalan = null;
      if (oran >= 0.03 && oran < 1) { const h = gecen / oran * (1 - oran); yumusak = yumusak == null ? h : yumusak * 0.7 + h * 0.3; kalan = yumusak; }
      sure.textContent = oran >= 1 ? `Geçen süre: ${sureYaz(gecen)}` : `Geçen: ${sureYaz(gecen)} · Kalan tahmini: ${kalan == null ? "hesaplanıyor…" : "≈ " + sureYaz(kalan)}`;
    },
    /** Adım sayısı bazlı: i. adımın (0..toplam-1) içinde kesir (0..1) ilerledi. */
    adim(i, toplam, kesir = 0, m) { api.guncelle((i + kesir) / Math.max(1, toplam), m); },
    bitir(m = "Tamamlandı") { api.guncelle(1, m); kok.classList.add("ie-bitti"); },
    gizle() { kok.hidden = true; },
  };
  return api;
}
