/* Panelim → KVKK ve yasal onay geçmişim: filtreli, kendi içinde kayan liste; metin/özet penceresi; kopyala ve e-postayla makbuz. */
import { showMessage } from "../core/supabase-client.js";
import { hukukiGuncel, hukukiMetin, hukukiIstek, trTarih, trZaman } from "./hukuki-api.js";
import { metindenDom } from "./metin-bicim.js";
import { onayDuvari } from "./duvar.js";

const el = (t, s, m) => { const e = document.createElement(t); if (s) e.className = s; if (m !== undefined) e.textContent = m; return e; };
const dugme = (m, f, s = "hk-btn") => { const b = el("button", s, m); b.type = "button"; b.addEventListener("click", f); return b; };

export async function onayGecmisim(kok) {
  if (!document.getElementById("hukuki-css")) { const l = el("link"); l.id = "hukuki-css"; l.rel = "stylesheet"; l.href = "/assets/css/hukuki.css"; document.head.append(l); }
  const g = await hukukiGuncel({ yenile: true });
  if (!g || !g.belgeler.length) return false;
  let d;
  try { d = await hukukiIstek("durum"); } catch (h) { console.warn("Onay geçmişi okunamadı:", h.message); return false; }
  const ad = new Map(d.belgeler.map((b) => [b.tur, b]));
  const mesaj = el("p", "auth-message"); mesaj.hidden = true;
  const turSec = el("select"); turSec.setAttribute("aria-label", "Belge türü");
  turSec.add(new Option("Tüm belgeler", ""));
  for (const b of d.belgeler) turSec.add(new Option(b.baslik, b.tur));
  const durumSec = el("select"); durumSec.setAttribute("aria-label", "Durum");
  for (const [k, m] of [["", "Tüm durumlar"], ["guncel", "Güncel onaylar"], ["eski", "Eski sürümler"], ["bekleyen", "Onay bekleyenler"]]) durumSec.add(new Option(m, k));
  const liste = el("div", "hk-gecmis"); liste.setAttribute("tabindex", "0"); liste.setAttribute("aria-label", "Onay kayıtları");
  const pencere = el("dialog", "hk-pencere");

  const incele = async (o) => {
    const govde = el("div", "hk-metin", "Yükleniyor…");
    pencere.replaceChildren(el("h3", "", `${ad.get(o.tur)?.baslik || o.tur} ${o.surum || ""}`), el("p", "hk-hash", `SHA-256: ${o.hash || "bu eski kayıtta özet yok"}`), govde, dugme("Kapat", () => pencere.close()));
    pencere.showModal();
    try { govde.replaceChildren(metindenDom((await hukukiMetin(o.tur, o.surum)).metin)); } catch { govde.textContent = "Bu sürümün metni arşivde yok (yeni sistemden önceki onay)."; }
  };
  const satir = (o, sonKod) => {
    const b = ad.get(o.tur);
    const guncel = sonKod.has(o.kod) && o.islem === "onay" && b && o.surum === b.surum;
    const s = el("div", `hk-kayit${sonKod.has(o.kod) ? " hk-kayit--son" : ""}`);
    const rozet = el("span", `hk-rozet ${guncel ? "iyi" : o.islem === "geri_cekme" ? "kotu" : "eski"}`, o.islem === "geri_cekme" ? "Geri çekildi" : guncel ? `Güncel - ${o.surum}` : `Eski Sürüm - ${o.surum || "?"}`);
    const ust = dugme(b?.baslik || o.tur, () => incele(o), "hk-kayit-ad");
    const dugmeler = el("div", "hk-kayit-dugme");
    if (o.hash) dugmeler.append(dugme("📋 Hash", async () => { try { await navigator.clipboard.writeText(o.hash); showMessage(mesaj, "SHA-256 kopyalandı.", "success"); } catch { showMessage(mesaj, o.hash, "warning"); } }));
    const makbuz = el("a", "hk-btn", "Makbuz"); makbuz.href = `/hukuki/dogrula/?k=${o.kod}`; makbuz.target = "_blank"; makbuz.rel = "noopener";
    dugmeler.append(makbuz, dugme("✉️ E-postala", async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      try { await hukukiIstek("makbuz-gonder", { kod: o.kod }); showMessage(mesaj, "Makbuz e-posta adresine gönderildi.", "success"); } catch (h) { showMessage(mesaj, h.message, "error"); }
      btn.disabled = false;
    }));
    s.append(ust, rozet, el("span", "hk-kayit-zaman", `${trZaman(o.zaman)} · ${o.kod}`), dugmeler);
    return s;
  };
  const ciz = () => {
    const son = new Map(); for (const o of d.onaylar) if (!son.has(o.tur)) son.set(o.tur, o.kod);
    const sonKod = new Set(son.values());
    const guncelMi = (o) => sonKod.has(o.kod) && o.islem === "onay" && ad.get(o.tur)?.surum === o.surum;
    const t = turSec.value, f = durumSec.value;
    const bekleyen = d.bekleyen.filter((b) => (!t || b.tur === t) && (!f || f === "bekleyen"));
    const kayit = f === "bekleyen" ? [] : d.onaylar.filter((o) => (!t || o.tur === t) && (!f || (f === "guncel") === guncelMi(o)));
    // Her belgenin son durumu üstte, geçmiş sürümler altında tarih sırasıyla.
    kayit.sort((a, b) => Number(sonKod.has(b.kod)) - Number(sonKod.has(a.kod)) || b.zaman.localeCompare(a.zaman));
    liste.replaceChildren(...bekleyen.map((b) => {
      const s = el("div", "hk-kayit hk-kayit--bekliyor");
      s.append(el("strong", "", b.baslik), el("span", "hk-rozet kotu", "Yeni Sürüm Onay Bekliyor"), el("span", "hk-kayit-zaman", `${b.surum} · ${trTarih(b.yururluk)}`), dugme("İncele ve onayla", async () => { await onayDuvari(); d = await hukukiIstek("durum"); ciz(); }, "hk-btn hk-btn--ana"));
      return s;
    }), ...kayit.map((o) => satir(o, sonKod)));
    if (!liste.children.length) liste.append(el("p", "muted", "Bu filtreyle kayıt yok."));
  };
  turSec.addEventListener("change", ciz); durumSec.addEventListener("change", ciz);
  const cubuk = el("div", "hk-filtre"); cubuk.append(turSec, durumSec);
  kok.append(el("h3", "", "Yasal onay geçmişim"), cubuk, mesaj, liste, pencere);
  ciz();
  return true;
}
