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

const ESKI_ADLAR = { akademik: "Akademik Kütüphane", profil: "Profil kayıtları", baglanti: "Paylaşım bağlantıları" };

function indir(ad, veri) {
  const a = el("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(veri, null, 2)], { type: "application/json" })); a.download = ad;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** Kendi kendine D1'e taşınmış modüllerin Supabase'te kalan kopyaları: yedek indir → sil. */
export function eskiKopyaKutusu() {
  const kutu = el("div", "kt-satir"), durum = el("ul"), eylem = el("div", "sd-eylemler");
  durum.setAttribute("role", "status");
  const yaz = (m) => durum.append(el("li", null, m));
  for (const [grup, ad] of Object.entries(ESKI_ADLAR)) {
    const b = dugme(`${ad}: yedeği indir ve sil`);
    b.addEventListener("click", async () => {
      b.disabled = true; durum.replaceChildren();
      try {
        const d = await d1Istek("/eski/durum", { grup });
        if (!d.tasindi) return yaz(`⚠️ ${ad} henüz D1'e taşınmamış görünüyor. İlgili sayfayı bir kez açıp tekrar dene. Hiçbir şey silinmedi.`);
        const toplam = d.tablolar.reduce((t, x) => t + x.satirlar.length, 0), eksik = d.tablolar.reduce((t, x) => t + x.eksik.length, 0);
        if (!toplam) return yaz(`✓ ${ad}: Supabase'te silinecek kayıt kalmamış.`);
        for (const x of d.tablolar) yaz(`${x.tablo}: Supabase ${x.satirlar.length} satır${x.eksik.length ? `, ${x.eksik.length} tanesi D1'de yok` : ""}.`);
        indir(`supabase-yedek-${grup}-${new Date().toISOString().slice(0, 10)}.json`, d);
        yaz("Yedek dosyası indirildi. Açılıp açılmadığını kontrol et.");
        if (window.prompt(`${ad}: ${toplam - eksik} satır Supabase'ten KALICI silinecek. İndirilen yedek dosyasını sakladıysan SİL yaz.`) !== "SİL") return yaz("Vazgeçildi; hiçbir şey silinmedi.");
        const hepsi = eksik > 0 && window.confirm(`${eksik} satır D1'de yok (taşımadan sonra sitede silmiş olabilirsin). Bunlar da Supabase'ten silinsin mi? Emin değilsen İptal'e bas.`);
        const s = await d1Istek("/eski/sil", { grup, onay: "SIL", hepsi });
        for (const x of s.sonuc) yaz(`✓ ${x.tablo}: ${x.silinen} satır silindi${x.birakilan ? `, ${x.birakilan} satır bırakıldı` : ""}.`);
      } catch (h) { yaz(`❌ ${h.message || h}`); } finally { b.disabled = false; }
    });
    eylem.append(b);
  }
  kutu.append(el("strong", null, "Taşınmış modüllerin Supabase kopyaları"), el("p", "muted", "Kütüphane, profil ve bağlantılar D1'e kendiliğinden taşındı. Sitede her şeyin yerinde olduğunu gördükten sonra eski kopyaları buradan sil."), eylem, durum);
  return kutu;
}
