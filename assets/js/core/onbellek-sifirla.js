/**
 * assets/js/core/onbellek-sifirla.js — İki modlu önbellek sıfırlama (Sistem Durumu sekmesi + Footer)
 * ---------------------------------------------------------------------------------------------------------------------
 * A) KOMPLE SIFIRLA : her şeyi siler (sayfa/SW önbelleği, panel verileri, Bot Kalkanı bileti, Supabase oturumu). OTURUM KAPANIR.
 * B) SEÇMELİ        : her kutunun altında NE sildiği ve oturumu kapatıp kapatmadığı yazar; yalnız işaretlenenler silinir.
 * CSP uyumlu: innerHTML yok, inline stil/olay yok (tüm olaylar addEventListener).
 */
import { supabase } from "./supabase-client.js";

const el = (t, oz = {}, ...c) => { const n = document.createElement(t); for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : v); } for (const x of c.flat()) if (x != null && x !== false) n.append(x.nodeType ? x : document.createTextNode(String(x))); return n; };

const BOT_ANAHTARLARI = ["aea_bk_gecis_v1", "aea_ts_durum_v1", "aea_wk_v1"];
const PANEL_ONEKLERI = ["gy_", "mt:", "r2_medya_durum", "aea_ak_", "aea_panel_", "aea_tercih_"];
const OTURUM_ANAHTARLARI = ["aea_auth_hint", "aea_oturumu_hatirla", "aea_bilincli_cikis_t"];

export const SECENEKLER = [
  { kimlik: "sayfa", etiket: "Sayfa ve Service Worker önbelleği", oturumKapatir: false,
    aciklama: "Tarayıcının Cache Storage'ındaki sayfa/dosya kopyalarını ve Service Worker kaydını siler; sayfa sunucudan taze çekilir. Oturumunuz KAPANMAZ." },
  { kimlik: "panel", etiket: "Panel verileri", oturumKapatir: false,
    aciklama: "Panelde yerel olarak saklanan görünüm tercihleri, medya/transkript önbellekleri ve çevrimdışı kuyruk (IndexedDB \"aea-kesinti\") temizlenir. Sunucudaki verileriniz silinmez. Oturumunuz KAPANMAZ." },
  { kimlik: "bot", etiket: "Bot Kalkanı bileti", oturumKapatir: false,
    aciklama: "Bot Kalkanı geçiş bileti ve Worker/Turnstile durum önbelleği silinir; bir sonraki sayfada doğrulama yeniden yapılabilir. Oturumunuz KAPANMAZ." },
  { kimlik: "oturum", etiket: "Supabase Auth oturumu", oturumKapatir: true,
    aciklama: "Yalnızca bu cihazdaki oturum kapatılır (diğer cihazlar etkilenmez) ve yerel oturum kayıtları silinir. OTURUMUNUZ KAPANIR; yeniden giriş yapmanız gerekir." },
];

function anahtarSil(sart) {
  for (const depo of [localStorage, sessionStorage]) {
    try { for (const k of Object.keys(depo)) if (sart(k)) depo.removeItem(k); } catch { /* depo kapalı olabilir */ }
  }
}
function idbSil(ad) {
  return new Promise((coz) => { try { const r = indexedDB.deleteDatabase(ad); r.onsuccess = r.onerror = r.onblocked = () => coz(); } catch { coz(); } });
}

const ISLEMLER = {
  async sayfa() {
    try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* Cache API yok */ }
    try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch { /* SW yok */ }
  },
  async panel() {
    anahtarSil((k) => PANEL_ONEKLERI.some((o) => k.startsWith(o)));
    await idbSil("aea-kesinti");
  },
  async bot() { anahtarSil((k) => BOT_ANAHTARLARI.includes(k)); },
  async oturum() {
    try { await supabase?.auth.signOut({ scope: "local" }); } catch { /* ağ hatası: yerel kayıt yine silinir */ }
    anahtarSil((k) => /^sb-.*-auth-token/.test(k) || OTURUM_ANAHTARLARI.includes(k));
    await idbSil("aea-oturum");
  },
};

/** @param {string[]} secimler SECENEKLER kimlikleri; sıra: oturum en sonda */
export async function onbellekSifirla(secimler) {
  const sira = ["sayfa", "panel", "bot", "oturum"].filter((k) => secimler.includes(k));
  for (const k of sira) { try { await ISLEMLER[k](); } catch (h) { console.warn(`Önbellek sıfırlama (${k}):`, h); } }
  location.reload();
}

/** Ortak arayüz: iki mod. Sistem Durumu kartı ve Footer diyaloğu aynı gövdeyi kullanır. */
export function sifirlamaGovdesi({ sonra } = {}) {
  const kutular = SECENEKLER.map((s) => {
    const k = el("input", { type: "checkbox", id: `obs-${s.kimlik}`, value: s.kimlik });
    return { s, k, satir: el("label", { class: `obs-secenek${s.oturumKapatir ? " obs-uyari" : ""}`, for: `obs-${s.kimlik}` }, k,
      el("span", {}, el("strong", { text: s.etiket }), el("small", { class: "muted", text: s.aciklama }))) };
  });
  const durum = el("p", { class: "muted", role: "status", "aria-live": "polite" });
  const komple = el("button", { type: "button", class: "sd-btn sd-btn-tehlike", text: "A) Komple sıfırla (oturum kapanır)" });
  const secili = el("button", { type: "button", class: "sd-btn", text: "B) Seçilenleri sıfırla" });
  const calistir = async (liste, onay) => {
    if (!liste.length) { durum.textContent = "Önce en az bir öğe seçin."; return; }
    if (liste.includes("oturum") && !window.confirm(onay)) return;
    komple.disabled = secili.disabled = true; durum.textContent = "Temizleniyor…";
    await onbellekSifirla(liste); sonra?.();
  };
  komple.addEventListener("click", () => calistir(SECENEKLER.map((s) => s.kimlik), "Bu cihazdaki oturumunuz kapanacak ve tüm yerel önbellek silinecek. Devam edilsin mi?"));
  secili.addEventListener("click", () => calistir(kutular.filter((x) => x.k.checked).map((x) => x.s.kimlik), "Seçimlerinizde oturum da var: bu cihazdaki oturumunuz kapanacak. Devam edilsin mi?"));
  return el("div", { class: "obs-govde" },
    el("h4", { text: "A) Komple sıfırlama" }),
    el("p", { class: "muted", text: "Aşağıdaki dört öğenin tümünü siler ve sayfayı yeniler. Bu cihazdaki oturum kapanır; sunucudaki hiçbir veri silinmez." }), komple,
    el("h4", { text: "B) Seçmeli sıfırlama" }), ...kutular.map((x) => x.satir), secili, durum);
}

/** Sistem Durumu sekmesi için kart. */
export function sifirlamaKarti() {
  return el("section", { class: "sd-kart obs-kart", id: "sd-onbellek-sifirla" }, el("h3", { text: "🧹 Önbellek sıfırlama" }),
    el("p", { class: "muted", text: "Eski dosya/önbellek yüzünden bir sorun yaşıyorsanız önce seçmeli sıfırlamayı, olmazsa komple sıfırlamayı deneyin." }), sifirlamaGovdesi());
}

/** Footer düğmesi (#onbellek-sifirla-ac-btn) → <dialog>. */
export function sifirlamaDiyaloguKur() {
  const dugme = document.getElementById("onbellek-sifirla-ac-btn");
  if (!dugme || dugme.dataset.hazir) return;
  dugme.dataset.hazir = "1";
  const kapat = el("button", { type: "button", class: "sd-btn sd-btn-kucuk", text: "Kapat" });
  const d = el("dialog", { class: "obs-diyalog", "aria-label": "Önbellek sıfırlama" }, el("h3", { text: "🧹 Önbellek sıfırlama" }), sifirlamaGovdesi({ sonra: () => d.close() }), kapat);
  kapat.addEventListener("click", () => d.close());
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  document.body.append(d);
  dugme.addEventListener("click", (e) => { e.preventDefault(); if (typeof d.showModal === "function") d.showModal(); else d.setAttribute("open", ""); });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", sifirlamaDiyaloguKur); else sifirlamaDiyaloguKur();
}
