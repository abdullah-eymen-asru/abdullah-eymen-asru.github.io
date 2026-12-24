/**
 * assets/js/sistem-durumu/kart-izgara.js — Sistem Durumu için ortak ızgara (grid) kart bileşeni
 * ---------------------------------------------------------------------------------------------------------------------
 * "Anahtarlar ve bağlantılar", "Cloudflare Worker'lar", Turnstile ve Render bölümleri AYNI bileşeni kullanır → tutarlı görünüm:
 *   • Üstte canlı arama kutusu (Türkçe büyük/küçük harf duyarsız) + durum filtresi (düğme grubu) + (isteğe bağlı) kategori filtresi + sonuç sayacı
 *   • Kartlar Türkçe alfabetik sıraya (A → Z; ç ğ ı ö ş ü doğru yerde) dizilir; kart başına tekil "↻ …" düğmesi
 *   • Kart düğümleri korunur: filtre/sıralama kartı yeniden oluşturmaz → açık akordeonlar ve rozetler kaybolmaz
 * Öğe biçimi: { id, baslik, altBaslik, seviye: ok|uyari|hata|yok|bekliyor, grup: saglikli|sorunlu|ucretsiz, kategori, metin, rozetler:[{metin, sinif}],
 *               ek: Node, rehber: Node, aranan: string, dugme: { metin, calistir: async () => ({...kısmi güncelleme}) } }
 * innerHTML YOK, inline stil/olay YOK (tüm olaylar addEventListener).
 */
import { trKarsilastir, trKucuk } from "../core/worker-envanteri.js";

const el = (t, oz = {}, ...c) => { const n = document.createElement(t); for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = (v === "null" || v === "undefined" || v === "NaN" ? "—" : v); else n.setAttribute(k, v === true ? "" : v); } for (const x of c.flat()) if (x != null && x !== false) n.append(x.nodeType ? x : document.createTextNode(String(x))); return n; };

const IKON = { ok: "✓", uyari: "!", hata: "✕", yok: "–", bekliyor: "…" };
/** Kart gövdesinde YALNIZCA tek satırlık gerçek neden: ilk cümle/parantez öncesi. Uç listesi ve çoklu olasılık "Detaylı Çözüm Rehberi"ndedir. */
function tekSatir(oge) {
  const m = String(oge.metin || "").replace(/\s+/g, " ").trim();
  if (oge.seviye !== "hata" && oge.seviye !== "uyari") return m;
  const kisa = m.split(/ \(|\. |; /)[0].trim();
  return kisa.length > 140 ? `${kisa.slice(0, 137)}…` : kisa;
}
/** Ayrıntılı metin + rehber: tek kapalı akordeonda. Sağlıklı kartta rehber olduğu gibi kalır. */
function rehberKutusu(oge) {
  const ayrinti = (oge.seviye === "hata" || oge.seviye === "uyari") && oge.metin && tekSatir(oge) !== String(oge.metin).trim() ? oge.metin : "";
  if (!ayrinti || !oge.rehber) return oge.rehber || (ayrinti ? el("details", { class: "sd-rehber sd-rehber-ac" }, el("summary", { text: "Detaylı Çözüm Rehberi" }), el("div", { class: "sd-rehber-govde" }, el("p", { text: ayrinti }))) : null);
  const govde = oge.rehber.querySelector?.(".sd-rehber-govde");
  if (govde && !govde.querySelector(".sd-tam-metin")) govde.prepend(el("p", { class: "sd-tam-metin", text: `Tam sonuç: ${ayrinti}` }));
  return oge.rehber;
}
const SEVIYE_ETIKET = { ok: "Sağlıklı", uyari: "Uyarı", hata: "Sorunlu", yok: "Bilinmiyor", bekliyor: "Sınanmadı" };

/**
 * @param {object} o
 * @param {string} o.id  kapsayıcı kimliği
 * @param {string} o.baslik
 * @param {string} [o.aciklama]
 * @param {Array<{kimlik:string, etiket:string}>} o.durumlar  durum filtresi düğmeleri (ilki varsayılan "Tümü"; kimlik "tumu" | "sorunlu" | "saglikli" | "ucretsiz")
 * @param {Array<{kimlik:string, etiket:string}>} [o.kategoriler]  kategori filtresi (ilki "Tümü")
 * @param {string} o.aramaYer
 * @param {Array} o.ogeler
 */
export function izgaraKutusu({ id, baslik, aciklama, durumlar, kategoriler, aramaYer, ogeler, ustEylem, altNot }) {
  const durum = { arama: "", grup: "tumu", kategori: "tumu" };
  const kartlar = new Map();                                  // kimlik → { oge, dugum }
  const kok = el("section", { class: "sd-kart sd-izgara-kutu", id });
  const baslikSatiri = el("div", { class: "sd-izgara-baslik" }, el("h3", { text: baslik }));
  const arama = el("input", { type: "search", class: "sd-girdi sd-izgara-arama", placeholder: aramaYer, "aria-label": aramaYer, autocomplete: "off", spellcheck: "false" });
  const sayac = el("span", { class: "muted sd-izgara-sayac", role: "status", "aria-live": "polite" });
  const grupDugmeleri = durumlar.map((d) => { const b = el("button", { type: "button", class: "sd-filtre", "aria-pressed": d.kimlik === "tumu" ? "true" : "false", "data-grup": d.kimlik, text: d.etiket }); b.addEventListener("click", () => { durum.grup = d.kimlik; grupDugmeleri.forEach((x) => x.setAttribute("aria-pressed", x === b ? "true" : "false")); ciz(); }); return b; });
  let kategoriSecici = null;
  if (kategoriler?.length) {
    kategoriSecici = el("select", { class: "sd-girdi sd-izgara-kategori", "aria-label": "Kategori süzgeci" }, ...kategoriler.map((k) => el("option", { value: k.kimlik, text: k.etiket })));
    kategoriSecici.addEventListener("change", () => { durum.kategori = kategoriSecici.value; ciz(); });
  }
  arama.addEventListener("input", () => { durum.arama = trKucuk(arama.value).trim(); ciz(); });
  const araCubuk = el("div", { class: "sd-izgara-arac" }, arama, el("div", { class: "sd-filtre-grubu", role: "group", "aria-label": "Durum süzgeci" }, ...grupDugmeleri), kategoriSecici, sayac);
  const izgara = el("div", { class: "sd-izgara-kartlar" });
  const bos = el("p", { class: "muted sd-izgara-bos", hidden: true, text: "Süzgece uyan kart yok." });
  kok.append(baslikSatiri, aciklama ? el("p", { class: "muted", text: aciklama }) : null, ustEylem || null, araCubuk, izgara, bos, altNot || null);

  function kartDugumu(oge) {
    const dugme = oge.dugme ? el("button", { type: "button", class: "sd-btn sd-btn-kucuk sd-k-dugme", text: oge.dugme.metin, "aria-label": `${oge.baslik}: ${oge.dugme.metin}` }) : null;
    const n = el("article", { class: `sd-k sd-${oge.seviye || "bekliyor"}`, "data-id": oge.kimlik },
      el("header", { class: "sd-k-ust" }, el("h4", {}, el("span", { class: "sd-nokta", "aria-hidden": "true" }), el("span", { class: "sd-k-ad", text: oge.baslik })), dugme),
      oge.altBaslik ? el("p", { class: "muted sd-k-alt", text: oge.altBaslik }) : null,
      oge.metin ? el("p", { class: "sd-k-metin", text: tekSatir(oge) }) : null,
      el("div", { class: "sd-k-rozetler" }, el("span", { class: `sd-k-durum sd-durum-${oge.seviye || "bekliyor"}`, text: oge.durumMetni || SEVIYE_ETIKET[oge.seviye || "bekliyor"] }), ...(oge.rozetler || []).map((r) => el("span", { class: `sd-mikro ${r.sinif || ""}`, text: r.metin }))),
      el("p", { class: "muted sd-son-sinama", text: oge.sonSinama ? `Son sınama: ${new Date(oge.sonSinama).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : "Son sınama: henüz sınanmadı" }),
      oge.ek || null, rehberKutusu(oge));
    if (dugme) dugme.addEventListener("click", async () => {
      dugme.disabled = true; dugme.classList.add("ui-yukleniyor"); n.classList.add("sd-sinaniyor");
      try { const g = await oge.dugme.calistir(oge); if (g) guncelle(oge.kimlik, g); }
      catch (h) { console.error(`Sistem Durumu: "${oge.baslik}" sınaması:`, h); guncelle(oge.kimlik, { seviye: "uyari", grup: "sorunlu", metin: `Kontrol tamamlanamadı (${String(h?.message || "hata").slice(0, 100)}).` }); }
      finally { const g = kartlar.get(oge.kimlik); g?.dugum.querySelector(".sd-k-dugme")?.removeAttribute("disabled"); g?.dugum.querySelector(".sd-k-dugme")?.classList.remove("ui-yukleniyor"); g?.dugum.classList.remove("sd-sinaniyor"); }
    });
    return n;
  }
  function aranan(oge) { return trKucuk([oge.baslik, oge.altBaslik, oge.metin, oge.aranan, oge.kategoriEtiketi, SEVIYE_ETIKET[oge.seviye]].filter(Boolean).join(" ")); }
  function uyar(oge) {
    if (durum.grup === "sorunlu" && !(oge.seviye === "hata" || oge.seviye === "uyari")) return false;
    if (durum.grup === "saglikli" && oge.seviye !== "ok") return false;
    if (durum.grup === "ucretsiz" && oge.grup !== "ucretsiz") return false;
    if (durum.kategori !== "tumu" && oge.kategori !== durum.kategori) return false;
    if (durum.arama && !aranan(oge).includes(durum.arama)) return false;
    return true;
  }
  function ciz() {
    const sirali = [...kartlar.values()].sort((a, b) => trKarsilastir(a.oge.baslik, b.oge.baslik));
    let goster = 0;
    for (const g of sirali) { const u = uyar(g.oge); g.dugum.hidden = !u; if (u) goster++; izgara.append(g.dugum); }     // append: mevcut düğümü yeni sıraya TAŞIR
    sayac.textContent = `${goster} / ${sirali.length} kart`;
    bos.hidden = goster > 0 || !sirali.length;
  }
  /** Bir kartı kısmen günceller (yalnızca o kartın düğümü yeniden kurulur; akordeon açıksa açık kalır). */
  function guncelle(kimlik, kismi) {
    const g = kartlar.get(kimlik); if (!g) return;
    const acik = g.dugum.querySelector("details[open]") != null;
    Object.assign(g.oge, kismi);
    if (kismi && "seviye" in kismi && !("sonSinama" in kismi)) g.oge.sonSinama = Date.now();   // her sonuç güncellemesi = bir sınama
    const yeni = kartDugumu(g.oge);
    if (acik) yeni.querySelector("details")?.setAttribute("open", "");
    g.dugum.replaceWith(yeni); g.dugum = yeni; ciz();
  }
  function kur(liste) {
    for (const oge of liste) { const dugum = kartDugumu(oge); kartlar.set(oge.kimlik, { oge, dugum }); }
    ciz();
  }
  kur(ogeler);
  return {
    kok, guncelle, yenidenKur(liste) { kartlar.clear(); izgara.replaceChildren(); kur(liste); },
    ogeler: () => [...kartlar.values()].map((g) => g.oge), kart: (k) => kartlar.get(k)?.oge, ciz,
    /** Tüm kartların düğmelerini sırayla (ya da paralel) çalıştırır; tek tek denetle düğmesiyle aynı işlev. */
    async hepsiniCalistir({ paralel = true, ilerleme } = {}) {
      const liste = [...kartlar.values()].filter((g) => g.oge.dugme), bekleyen = new Set(liste.map((g) => g.oge));
      const bildir = () => ilerleme?.(liste.length - bekleyen.size, liste.length, [...bekleyen].map((o) => o.baslik));
      for (const g of liste) guncelle(g.oge.kimlik, { durumMetni: "Sınanıyor…", sonSinama: g.oge.sonSinama });
      bildir();
      const isler = liste.map((g) => async () => {
        try { const s = await g.oge.dugme.calistir(g.oge); if (s) guncelle(g.oge.kimlik, s); }
        catch (h) { console.error(h); guncelle(g.oge.kimlik, { seviye: "uyari", grup: "sorunlu", durumMetni: "Sınanamadı", metin: `Kontrol tamamlanamadı (${String(h?.message || "hata").slice(0, 100)}).` }); }
        finally { bekleyen.delete(g.oge); bildir(); }
      });
      if (paralel) await Promise.all(isler.map((f) => f())); else for (const f of isler) await f();
    },
  };
}

export const SEVIYE_SAYIM = (ogeler) => ({ hata: ogeler.filter((o) => o.seviye === "hata").length, uyari: ogeler.filter((o) => o.seviye === "uyari").length, ok: ogeler.filter((o) => o.seviye === "ok").length });
export { el as elOlustur };
