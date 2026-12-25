/*
 * Supabase → D1 taşıma kutusu (yalnızca Site Sahibi; yetki Worker'da doğrulanır): 1) Kopyala  2) Doğrula  3) Supabase kopyalarını sil.
 * Silme düğmesi ancak doğrulamada eksik 0 çıkarsa açılır; Worker silerken her satırın D1'de olduğunu YENİDEN denetler. CSP: innerHTML yok.
 */
import { d1Istek } from "../core/d1-veri.js";

const el = (t, c, m) => { const e = document.createElement(t); if (c) e.className = c; if (m != null) e.textContent = m; return e; };
const dugme = (m) => { const b = el("button", "sd-btn", m); b.type = "button"; return b; };

/** Sayfalı uç noktayı bitene dek çağırır. */
async function dolas(yol, govde, topla) {
  for (let ofset = 0, n = 0; ofset !== null; n++) {
    if (n > 2000) throw new Error("Beklenenden fazla sayfa; işlem durduruldu.");
    const s = await d1Istek(yol, { ...govde, ofset });
    topla(s);
    ofset = s.sonraki;
  }
}

export function d1TasimaKutusu(vt) {
  const kutu = el("div", "kt-satir"), durum = el("ul"), eylem = el("div", "sd-eylemler");
  durum.setAttribute("role", "status");
  const kopyala = dugme("1) Supabase'ten D1'e kopyala"), dogrula = dugme("2) Doğrula"), sil = dugme("3) Supabase kopyalarını sil");
  sil.disabled = true;
  const yaz = (m) => durum.append(el("li", null, m));
  async function calistir(is) {
    const silAcik = !sil.disabled;
    kopyala.disabled = dogrula.disabled = sil.disabled = true;
    durum.replaceChildren();
    try { await is(); } catch (h) { yaz(`❌ ${h.message || h}`); sil.disabled = !silAcik; }
    kopyala.disabled = dogrula.disabled = false;
  }
  kopyala.addEventListener("click", () => calistir(async () => {
    for (const tablo of vt.tablolar) {
      let okunan = 0, yeni = 0;
      await dolas("/tasi-hepsi", { tablo }, (s) => { okunan += s.okunan; yeni += s.kopyalanan; });
      yaz(`✓ ${tablo}: Supabase'te ${okunan} satır, D1'e yeni kopyalanan ${yeni}.`);
    }
    yaz("Şimdi 2) Doğrula'ya bas.");
  }));
  async function eksikSay() {
    let toplamEksik = 0, toplam = 0;
    for (const tablo of vt.tablolar) {
      let supabase = 0, eksik = 0;
      await dolas("/dogrula", { tablo }, (s) => { supabase += s.supabase; eksik += s.eksik; });
      yaz(`${eksik ? "⚠️" : "✓"} ${tablo}: Supabase ${supabase} satır, D1'de eksik ${eksik}.`);
      toplamEksik += eksik; toplam += supabase;
    }
    return { toplamEksik, toplam };
  }
  dogrula.addEventListener("click", () => calistir(async () => {
    const { toplamEksik, toplam } = await eksikSay();
    if (toplamEksik) yaz("Eksik var: önce 1) Kopyala'yı yeniden çalıştır.");
    else if (!toplam) yaz("Supabase'te silinecek kayıt kalmamış.");
    else { sil.disabled = false; yaz("Hepsi D1'de. Önce sistem yedeği al, sonra istersen 3. adımla Supabase kopyalarını sil."); }
  }));
  sil.addEventListener("click", () => {
    if (window.prompt(`${vt.ad}: Supabase'teki eski satırlar KALICI silinecek (${vt.tablolar.join(", ")}). Güncel sistem yedeğini aldıysan onaylamak için SİL yaz.`) !== "SİL") return;
    calistir(async () => {
      for (const tablo of vt.tablolar) {
        let silinen = 0, eksik = 0;
        await dolas("/supabase-temizle", { tablo, onay: "SIL" }, (s) => { silinen += s.silinen; eksik += s.eksik; });
        yaz(`✓ ${tablo}: ${silinen} satır Supabase'ten silindi${eksik ? `, ${eksik} satır D1'de olmadığı için BIRAKILDI` : ""}.`);
      }
      sil.disabled = true;
    });
  });
  eylem.append(kopyala, dogrula, sil);
  kutu.append(el("strong", null, "Supabase'ten taşıma ve temizlik"), el("p", "muted", "Yeni D1 bağlantısını ekleyip Worker'ı yayımladıktan sonra bir kez çalıştır."), eylem, durum);
  return kutu;
}
