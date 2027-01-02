/* Onay duvarı: zorunlu metnin güncel sürümünü onaylamamış üye devam edemez. Onaylamak istemeyen ÇIKIŞ yapabilir ya da
 * metinleri onaylamadan HESABINI SİLEBİLİR. Bilgilendirme metni "okudum", sözleşme "kabul", açık rıza ayrı ve isteğe bağlıdır. */
import { supabase } from "../core/supabase-client.js";
import { hukukiGuncel, hukukiMetin, hukukiIstek, trTarih } from "./hukuki-api.js";
import { metindenDom } from "./metin-bicim.js";
import { isDemoMode } from "../demo/demo-durum.js";

const el = (t, s, m) => { const e = document.createElement(t); if (s) e.className = s; if (m !== undefined) e.textContent = m; return e; };
const BEYAN = { bilgi: "Okudum, anladım / bilgilendirildim", kabul: "Okudum, kabul ediyorum", riza: "Açık rıza veriyorum (zorunlu değil)" };

/** true: duvar yeni sisteme göre işlendi · false: yeni sistem kullanılamıyor (eski onay penceresi devreye girsin). */
export async function onayDuvari() {
  if (isDemoMode) return false;
  const g = await hukukiGuncel({ yenile: true });
  if (!g || !g.belgeler.length) return false;
  let durum;
  try { durum = await hukukiIstek("durum"); } catch (h) { console.warn("Onay durumu okunamadı:", h.message); return false; }
  if (!durum.bekleyen.length) return true;
  await goster(durum.bekleyen);
  return true;
}

function goster(bekleyen) {
  return new Promise((coz) => {
    if (!document.getElementById("hukuki-css")) { const l = el("link"); l.id = "hukuki-css"; l.rel = "stylesheet"; l.href = "/assets/css/hukuki.css"; document.head.append(l); }
    const zemin = el("div", "hk-duvar"); zemin.setAttribute("role", "dialog"); zemin.setAttribute("aria-modal", "true"); zemin.setAttribute("aria-labelledby", "hk-duvar-baslik");
    const kutu = el("div", "hk-duvar-kutu");
    const baslik = el("h2", "", "Güncel yasal metinler"); baslik.id = "hk-duvar-baslik";
    kutu.append(baslik, el("p", "", "Devam etmeden önce aşağıdaki güncel metinleri incele."));
    const kutular = [];
    for (const b of bekleyen) {
      const satir = el("div", "hk-duvar-satir");
      const ac = el("details");
      const ozet = el("summary", "", `${b.baslik} — ${b.surum} (${trTarih(b.yururluk)})`);
      const govde = el("div", "hk-metin", "Yükleniyor…");
      ac.append(ozet, govde);
      ac.addEventListener("toggle", async () => {
        if (!ac.open || govde.dataset.tamam) return;
        try { govde.replaceChildren(metindenDom((await hukukiMetin(b.tur, b.surum)).metin)); govde.dataset.tamam = "1"; } catch (h) { govde.textContent = h.message; }
      });
      const etiket = el("label", "hk-duvar-onay");
      const c = el("input"); c.type = "checkbox";
      etiket.append(c, el("span", "", BEYAN[b.sinif] || BEYAN.bilgi));
      kutular.push({ b, c });
      satir.append(ac, etiket);
      kutu.append(satir);
    }
    const hata = el("p", "hk-duvar-hata"); hata.setAttribute("role", "alert"); hata.hidden = true;
    const devam = el("button", "hk-btn hk-btn--ana", "Kaydet ve devam et"); devam.type = "button";
    const cikis = el("button", "hk-btn", "Çıkış yap"); cikis.type = "button";
    const sil = el("a", "hk-duvar-sil", "Yeni koşulları kabul etmiyorum ve hesabımı silmek istiyorum");
    sil.href = "/hesap/veri-silme.html";
    const dugmeler = el("div", "hk-duvar-dugmeler"); dugmeler.append(cikis, devam);
    kutu.append(hata, dugmeler, sil);
    zemin.append(kutu);
    document.body.append(zemin);
    document.documentElement.classList.add("hk-kilit");
    cikis.addEventListener("click", async () => { try { await supabase.auth.signOut(); } catch { /* yine de ayrıl */ } location.href = "/"; });
    devam.addEventListener("click", async () => {
      const eksik = kutular.find(({ b, c }) => b.sinif !== "riza" && !c.checked);
      if (eksik) { hata.textContent = `Devam etmek için “${eksik.b.baslik}” satırındaki kutuyu işaretlemelisin.`; hata.hidden = false; eksik.c.focus(); return; }
      devam.disabled = true; hata.hidden = true;
      try {
        await hukukiIstek("onayla", { onaylar: kutular.map(({ b, c }) => ({ tur: b.tur, surum: b.surum, islem: b.sinif === "riza" && !c.checked ? "geri_cekme" : "onay" })) });
        zemin.remove(); document.documentElement.classList.remove("hk-kilit"); coz();
      } catch (h) { hata.textContent = `Kaydedilemedi: ${h.message}`; hata.hidden = false; devam.disabled = false; }
    });
    kutular[0]?.c.focus();
  });
}
