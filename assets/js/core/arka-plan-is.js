/*
 * assets/js/core/arka-plan-is.js — ARKA PLAN İŞ MERKEZİ (tüm Belgelerim ve Medya araçları ortak kullanır).
 * ---------------------------------------------------------------------------------------------------
 * Sorun: araçlar arası geçişte sekmeSifirla() çalışıyor, çalışan işi ve belleği siliyordu; iş bitince de kullanıcı başka
 *        sekmedeyse haberi olmuyor, sonucu indirmeyi unutuyordu.
 * Çözüm:
 *  • İlerleme bileşenleri (ilerleme-eta.js, donusturucu/ortak.js › ilerlemeCubugu, medya-donustur/ses-ortak.js › ilerlemeKur)
 *    burada bir "iş" kaydeder. Çalışan VEYA bitmiş-ama-indirilmemiş işi olan araç sekmesinden ayrılınca durum SIFIRLANMAZ
 *    (gezinme-kilidi.js › sekmeSifirla bu modüle sorar). Görünüm yalnızca gizlenir; JS çalışmaya devam eder.
 *  • Her sekmede görünen köşe bildirimleri: çalışırken ilerleme çubuğu, bitince "İşlem bitti — indirmeyi unutma" + "Araca git" + ✕ (kapat).
 *  • İş sürerken Web Lock tutulur (tarayıcının sekmeyi dondurması/uyutması engellenir) ve sekme gizliyken başlığa ✔ eklenir.
 *  • Bir indirme başladığında (a[download]) o araca ait bitmiş işler "indirildi" sayılır ve korumadan çıkar.
 * Dürüst sınır: tarayıcı sekmesi tamamen kapatılırsa iş durur; işlem ana iş parçacığında ise arka plandaki tarayıcı sekmesinde
 * zamanlayıcılar yavaşlayabilir (bu yüzden uzun döngülerde MessageChannel kullanılır). CSP: innerHTML YOK.
 */
const ARAC_ADI = {
  "tool-pdfduzenle": "PDF Düzenleyici", "tool-pdfbol": "PDF Böl & Ayıkla", "tool-dosyasikistir": "Dosya Sıkıştır & Birleştir",
  "tool-belge-tarayici": "Tarayıcı & Birleştirici", "tool-metadata": "Metadata Temizleyici", "tool-donusturucu": "Dönüştürücü & Editör",
  "tool-belge-goruntule": "PDF & Belge Görüntüleyici", "tool-medya-donustur": "Ses & Video Dönüştürücü",
  "tool-medya-transkript": "Transkript Stüdyosu", "tool-medya-duzenle": "Ses Kesici & Birleştirici", "tool-medya-indir": "Evrensel Medya İndirici",
};
const isler = new Map();       // id → { id, arac, ad, durum, oran, mesaj, t0, indirildi, kapali, dugum }
let sayac = 0, kap = null, kilitBirak = null, baslikOnce = null;

const el = (t, o = {}, ...c) => {
  const e = document.createElement(t);
  for (const [k, v] of Object.entries(o)) { if (v == null || v === false) continue; if (k === "class") e.className = v; else if (k === "text") e.textContent = String(v); else e.setAttribute(k, v === true ? "" : String(v)); }
  for (const x of c.flat()) if (x != null && x !== false) e.append(x);
  return e;
};
const aracBul = (dugum) => { try { return dugum?.closest?.("[data-ca-pane]")?.getAttribute("data-ca-pane") || dugum?.closest?.(".dash-view")?.getAttribute("data-view") || ""; } catch { return ""; } };

function kapAl() {
  if (kap && kap.isConnected) return kap;
  kap = el("div", { class: "aea-is-kap", role: "region", "aria-label": "Arka plan işleri", "aria-live": "polite" });
  document.body.appendChild(kap);
  return kap;
}

function webKilit() {
  const calisan = [...isler.values()].some((j) => j.durum === "calisiyor");
  if (calisan && !kilitBirak && navigator.locks?.request) {
    navigator.locks.request("aea-arka-plan-is", () => new Promise((bitir) => { kilitBirak = bitir; })).catch(() => {});
  } else if (!calisan && kilitBirak) { const b = kilitBirak; kilitBirak = null; b(); }
}
function baslikGuncelle() {
  const bekleyen = [...isler.values()].filter((j) => j.durum === "bitti" && !j.indirildi).length;
  if (baslikOnce == null) baslikOnce = document.title.replace(/^✔ \(\d+\) /, "");
  document.title = bekleyen && document.hidden ? `✔ (${bekleyen}) ${baslikOnce}` : baslikOnce;
}
document.addEventListener("visibilitychange", baslikGuncelle);

function kartCiz(j) {
  if (j.kapali) { j.dugum?.remove(); j.dugum = null; j.bar = j.metin = null; return; }
  // ÇALIŞIRKEN kartı baştan kurma (saniyede yüzlerce DOM yeniden yaratımı siteyi kasıyordu): yalnız çubuk ve metin yerinde güncellenir
  if (j.dugum && j.durum === "calisiyor" && j.cizilenDurum === "calisiyor" && j.bar && j.metin) {
    if (j.oran != null) j.bar.value = Math.round(j.oran * 100); else j.bar.removeAttribute("value");
    const m = (j.mesaj || "Arka planda çalışıyor…") + (j.oran != null ? ` · %${Math.round(j.oran * 100)}` : "");
    if (j.metin.textContent !== m) j.metin.textContent = m; return;
  }
  if (!j.dugum) { j.dugum = el("div", { class: "aea-is-kart" }); kapAl().appendChild(j.dugum); }
  const kapat = el("button", { type: "button", class: "aea-is-kapat", "aria-label": `${j.ad} bildirimini kapat`, title: "Kapat", text: "✕" });
  kapat.addEventListener("click", () => { j.kapali = true; kartCiz(j); if (j.durum !== "calisiyor") isler.delete(j.id); });
  const git = el("button", { type: "button", class: "aea-is-git", text: "Araca git" });
  git.addEventListener("click", () => { if (j.arac) location.hash = `#${j.arac}`; });
  const bitti = j.durum === "bitti", hata = j.durum === "hata";
  const bar = j.durum === "calisiyor" ? el("progress", { class: "aea-is-bar", max: "100" }) : null;
  if (bar && j.oran != null) bar.value = Math.round(j.oran * 100);
  j.dugum.className = `aea-is-kart${bitti ? " aea-is-kart--bitti" : ""}${hata ? " aea-is-kart--hata" : ""}`;
  j.dugum.replaceChildren(...[
    el("div", { class: "aea-is-ust" },
      el("strong", { class: "aea-is-ad", text: `${bitti ? "✔ " : hata ? "⚠ " : "⏳ "}${j.ad}` }), kapat),
    (j.metin = el("p", { class: "aea-is-metin", text: bitti ? (j.mesaj || "İşlem bitti") + " — sonucu indirmeyi unutma." : hata ? (j.mesaj || "İşlem tamamlanamadı.") : (j.mesaj || "Arka planda çalışıyor…") + (j.oran != null ? ` · %${Math.round(j.oran * 100)}` : "") })),
    (j.bar = bar), el("div", { class: "aea-is-eylem" }, git)].filter(Boolean));   // bar null iken append(null) "null" yazısı basıyordu
  j.cizilenDurum = j.durum;
}

/** İlerleme bileşeni, ilk etkinlikte bunu çağırır. kokDugum: bileşenin DOM kökü (hangi araca ait olduğu buradan bulunur). */
export function isTakipci(kokDugum) {
  let j = null;
  const ac = () => {
    if (j && j.durum === "calisiyor") return j;
    const arac = aracBul(kokDugum);
    j = { id: ++sayac, arac, ad: ARAC_ADI[arac] || "Arka plan işi", durum: "calisiyor", oran: null, mesaj: "", t0: Date.now(), indirildi: false, kapali: false, dugum: null };
    isler.set(j.id, j); webKilit(); kartCiz(j); return j;
  };
  return {
    ilerle(oran, mesaj) {
      const x = ac(); x.oran = oran == null ? null : Math.max(0, Math.min(1, oran)); if (mesaj != null && mesaj !== "") x.mesaj = String(mesaj).slice(0, 120); kartCiz(x);
    },
    bitti(mesaj) {
      const x = j && j.durum === "calisiyor" ? j : null; if (!x) return;
      x.durum = "bitti"; x.oran = 1; x.mesaj = mesaj && !/^tamamland/i.test(mesaj) ? String(mesaj).slice(0, 120) : "İşlem bitti"; webKilit(); baslikGuncelle(); kartCiz(x);
      try { window.dispatchEvent(new CustomEvent("aea:is-bitti", { detail: { arac: x.arac } })); } catch { /* yok say */ }
    },
    hata(mesaj) { const x = j; if (!x) return; x.durum = "hata"; x.mesaj = String(mesaj || "İşlem tamamlanamadı.").slice(0, 160); webKilit(); kartCiz(x); },
    /** Bileşen gizlendi: bitmemişse iptal/ayrılma sayılır (kart kaldırılır). */
    kapat() { const x = j; if (x && x.durum === "calisiyor") { isler.delete(x.id); x.kapali = true; kartCiz(x); webKilit(); } j = null; },
  };
}

/** gezinme-kilidi.js › sekmeSifirla bunu sorar: true → o aracın durumuna DOKUNMA (çalışan/indirilmemiş iş var). */
export function aracKorunuyor(viewId) {
  for (const j of isler.values()) if (j.arac === viewId && (j.durum === "calisiyor" || (j.durum === "bitti" && !j.indirildi))) return true;
  return false;
}
export const herhangiKorunan = () => [...isler.values()].some((j) => j.durum === "calisiyor" || (j.durum === "bitti" && !j.indirildi));
export const calisanSayisi = () => [...isler.values()].filter((j) => j.durum === "calisiyor").length;
export const bekleyenIndirme = () => [...isler.values()].filter((j) => j.durum === "bitti" && !j.indirildi).length;

/** Tümünü sıfırla (toplu bellek temizliği): bitmiş işleri ve bildirimleri kaldırır; çalışan iş varsa dokunmaz (onay istenir). */
export function bitmisIsleriTemizle() {
  for (const j of [...isler.values()]) if (j.durum !== "calisiyor") { j.kapali = true; kartCiz(j); isler.delete(j.id); }
  baslikGuncelle();
}
export function indirildiIsaretle(viewId) {
  for (const j of isler.values()) if (j.durum === "bitti" && (!viewId || j.arac === viewId)) { j.indirildi = true; }
  baslikGuncelle();
}

/* İndirme algılama: a[download].click() → görünen araca ait bitmiş işler "indirildi" sayılır. */
if (typeof HTMLAnchorElement !== "undefined" && !HTMLAnchorElement.prototype.__aeaIs) {
  const asil = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    try {
      if (this.hasAttribute("download")) {
        const gorunen = document.querySelector(".ca-pane:not([hidden])")?.getAttribute("data-ca-pane");
        queueMicrotask(() => { indirildiIsaretle(gorunen); for (const j of [...isler.values()]) if (j.indirildi && j.durum === "bitti") { j.kapali = true; kartCiz(j); isler.delete(j.id); } });
      }
    } catch { /* yok say */ }
    return asil.apply(this, arguments);
  };
  HTMLAnchorElement.prototype.__aeaIs = true;
}

export const aracCalisiyor = (viewId) => [...isler.values()].some((j) => j.arac === viewId && j.durum === "calisiyor");
export const baskaAraccaCalisan = (viewId) => [...isler.values()].some((j) => j.arac !== viewId && j.durum === "calisiyor");

/** Kısa bilgi bildirimi (✕ ile kapanır, birkaç sn sonra kendiliğinden kalkar). */
export function bilgiToast(mesaj, ms = 7000) {
  const kart = el("div", { class: "aea-is-kart aea-is-kart--bitti", role: "status" });
  const kapat = el("button", { type: "button", class: "aea-is-kapat", "aria-label": "Bildirimi kapat", title: "Kapat", text: "✕" });
  const sil = () => { kart.remove(); };
  kapat.addEventListener("click", sil);
  kart.append(el("div", { class: "aea-is-ust" }, el("span", { class: "aea-is-metin", text: String(mesaj) }), kapat));
  kapAl().appendChild(kart);
  if (ms) setTimeout(sil, ms);
}
