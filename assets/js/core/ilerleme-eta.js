/*
 * assets/js/core/ilerleme-eta.js — Belge/dosya araçları için ORTAK ilerleme göstergesi: yüzde + geçen süre + KALAN TAHMİNİ SÜRE.
 * Kullanım:  const ip = ilerlemeEta(); kapEl.append(ip.kok); ip.baslat("Hazırlanıyor"); ip.guncelle(0.35, "Sayfa 3/9"); ip.bitir("Bitti");
 * guncelle(oran 0..1, mesaj). Kalan süre = geçen / oran × (1 − oran), yumuşatılmış; oran <%3 iken "hesaplanıyor…".
 * Sunucu işleri tek istekte bittiği için oran tahminidir ("≈" ile gösterilir). CSP uyumlu (yalnızca el/textContent, <progress>).
 */
import { el } from "../donusturucu/ortak.js";
import { isTakipci } from "./arka-plan-is.js";
import { tahminMotoru, sureBicim } from "./tahmin-motoru.js";

export const sureYaz = sureBicim;

export function ilerlemeEta() {
  const bar = el("progress", { class: "ie-bar", max: "100", value: "0", "aria-label": "İlerleme" });
  const yuzde = el("strong", { class: "ie-yuzde", text: "%0" });
  const mesaj = el("span", { class: "ie-mesaj" });
  const sure = el("span", { class: "ie-sure" });
  const kok = el("div", { class: "ie-kok", role: "status", "aria-live": "polite", hidden: "" }, el("div", { class: "ie-ust" }, yuzde, mesaj), bar, sure);
  let t0 = 0, son = 0, zm = null; const tm = tahminMotoru();
  const takip = isTakipci(kok);   // arka plan iş merkezi: başka sekmeye geçilse de iş sürer, bitince bildirim çıkar
  const api = {
    kok,
    baslat(m = "", ipucuSn = 0) { t0 = Date.now(); son = 0; tm.baslat(ipucuSn); clearInterval(zm); zm = setInterval(() => { if (kok.hidden || kok.classList.contains("ie-bitti")) clearInterval(zm); else sure.textContent = tm.sure().metin; }, 1000); kok.hidden = false; kok.classList.remove("ie-bitti"); api.guncelle(0, m); },
    guncelle(oran, m) {
      oran = Math.min(1, Math.max(0, Number(oran) || 0)); if (oran < son) oran = son; son = oran;
      tm.guncelle(oran);
      const y = oran >= 1 ? 100 : (tm.yuzde ?? 0); bar.value = y; yuzde.textContent = `%${y}`;
      if (m != null) mesaj.textContent = m;
      if (oran > 0 || t0) takip.ilerle(oran, m);
      sure.textContent = oran >= 1 ? `Geçen süre: ${sureYaz(tm.gecen)}` : tm.sure().metin;
    },
    /** Adım sayısı bazlı: i. adımın (0..toplam-1) içinde kesir (0..1) ilerledi. */
    adim(i, toplam, kesir = 0, m) { api.guncelle((i + kesir) / Math.max(1, toplam), m); },
    bitir(m = "Tamamlandı") { tm.bitir(); clearInterval(zm); api.guncelle(1, m); kok.classList.add("ie-bitti"); takip.bitti(m); },
    gizle() { clearInterval(zm); kok.hidden = true; takip.kapat(); },
  };
  return api;
}
