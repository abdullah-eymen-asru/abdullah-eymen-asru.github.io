/**
 * assets/js/gundem/ayarlar.js — Gündem 360 · "Kaynaklar & Verilerim" paneli
 *   Kaynaklar     : kataloğu aç/kapa (ui-surgu), arama, toplu aç/kapa, önerilen başlangıç
 *   Kaynak ekle   : site/RSS adresi → Worker /kesif (RSS bulunursa o, yoksa Google News site: yedeği)
 *   Verilerim     : okundu işaretleri, okuma listesi, özel kaynaklar — TEK TEK ya da TOPLU silinebilir (veritabanında yer kaplamasın)
 * Hiçbir şey tarayıcıda saklanmaz; tüm kayıtlar depo.js üzerinden Supabase'dedir. innerHTML yok.
 */
import { KATALOG, KATEGORILER, BOLGELER, kaynakBul, varsayilanKaynaklar } from "./katalog.js";
import { normalizeEt, kisaHash } from "./ayristir.js";
import { kesifEt } from "./getir.js";
import { OKUNAN_AZAMI, OKUNAN_GUN, YERIMI_AZAMI, OZEL_AZAMI } from "./depo.js";
import { el, goreceZaman } from "./yardim.js";

const GOSTER_AZAMI = 60;

export function ayarPaneliKur({ depo, secili, kaynaklar, secimDegisti, tumunuSilindi, jetonAl, bildir, okunanAd }) {
  const kok = el("section", { class: "g360-panel", "aria-label": "Kaynaklar ve verilerim" });
  const sekmeBar = el("div", { class: "g360-alt-sekmeler", role: "tablist" });
  const govde = el("div", { class: "g360-panel-govde" });
  kok.append(sekmeBar, govde);
  let sekme = "kaynaklar", ara = "";

  const SEKMELER = [["kaynaklar", "Kaynaklar"], ["ekle", "Kaynak ekle"], ["veri", "Verilerim"]];
  function sekmeleriCiz() {
    sekmeBar.replaceChildren(...SEKMELER.map(([id, ad]) => el("button", { type: "button", role: "tab", class: `g360-alt-sekme${id === sekme ? " aktif" : ""}`, "aria-selected": id === sekme ? "true" : "false", text: ad,
      on: { click: () => { sekme = id; ciz(); } } })));
  }

  /* ---------- Kaynaklar ---------- */
  function anahtar(k) {
    const girdi = el("input", { type: "checkbox", class: "ui-surgu", role: "switch", "aria-label": `${k.ad} kaynağını aç/kapat`, "data-ui-sessiz": "" });
    girdi.checked = secili.has(k.id);
    girdi.addEventListener("change", () => { if (girdi.checked) secili.add(k.id); else secili.delete(k.id); secimDegisti(); });
    return girdi;
  }
  function kaynakSatiri(k) {
    const not = k.rss ? "" : " · RSS yok → Google News";
    return el("label", { class: "g360-kaynak-satir" }, anahtar(k),
      el("span", { class: "g360-kaynak-ad" }, el("strong", { text: k.ad }), el("small", { class: "muted", text: `${BOLGELER[k.bolge] || ""}${not}` })));
  }
  function gorunenler() {
    const q = normalizeEt(ara);
    return kaynaklar().filter((k) => !q || normalizeEt(`${k.ad} ${BOLGELER[k.bolge] || ""} ${KATEGORILER[k.kat] || ""}`).includes(q));
  }
  function kaynaklarCiz() {
    const arama = el("input", { type: "search", class: "g360-girdi", placeholder: "Kaynak, bölge ya da kategori ara…", "aria-label": "Kaynak ara", value: ara });
    arama.addEventListener("input", () => { ara = arama.value; listeCiz(); });
    const toplu = (ac) => { for (const k of gorunenler()) { if (ac) secili.add(k.id); else secili.delete(k.id); } secimDegisti(); ciz(); };
    const uste = el("div", { class: "g360-arac-alt" }, arama,
      el("button", { type: "button", class: "g360-btn", text: "Görünenleri aç", on: { click: () => toplu(true) } }),
      el("button", { type: "button", class: "g360-btn", text: "Görünenleri kapat", on: { click: () => toplu(false) } }),
      el("button", { type: "button", class: "g360-btn", text: "Önerilen başlangıç", on: { click: () => { secili.clear(); for (const id of varsayilanKaynaklar()) secili.add(id); for (const o of depo.ozel) secili.add(o.id); secimDegisti(); ciz(); } } }));
    const liste = el("div", { class: "g360-kaynak-liste" });
    function listeCiz() {
      const gor = gorunenler(), gruplar = new Map();
      for (const k of gor) { if (!gruplar.has(k.kat)) gruplar.set(k.kat, []); gruplar.get(k.kat).push(k); }
      const parcalar = [];
      for (const [kat, ks] of gruplar) {
        const acik = ks.filter((k) => secili.has(k.id)).length;
        parcalar.push(el("details", { class: "g360-grup", open: ara ? "" : null },
          el("summary", {}, el("strong", { text: kat === "ozel" ? "Özel kaynaklarım" : KATEGORILER[kat] || kat }), el("span", { class: "muted", text: ` · ${acik}/${ks.length} açık` })),
          el("div", { class: "g360-kaynak-izgara" }, ks.map(kaynakSatiri))));
      }
      liste.replaceChildren(...(parcalar.length ? parcalar : [el("p", { class: "muted", text: "Eşleşen kaynak yok." })]));
    }
    listeCiz();
    govde.replaceChildren(el("p", { class: "g360-not", text: "Seçimin hesabında (Supabase) saklanır; tarayıcıda hiçbir şey tutulmaz. Değişiklikler hemen kaydedilir; haberleri yeni seçime göre getirmek için “Yenile”ye bas." }), uste, liste);
  }

  /* ---------- Kaynak ekle ---------- */
  function ekleCiz() {
    const girdi = el("input", { type: "text", class: "g360-girdi", placeholder: "ornek.com ya da https://ornek.com/feed", "aria-label": "Site veya RSS adresi", autocomplete: "off", spellcheck: "false" });
    const sonuc = el("p", { class: "g360-not", role: "status", "aria-live": "polite" });
    const ekle = el("button", { type: "button", class: "g360-btn g360-btn--birincil", text: "Kaynağı ekle" });
    const yap = async () => {
      if (depo.ozel.length >= OZEL_AZAMI) { sonuc.textContent = `En çok ${OZEL_AZAMI} özel kaynak eklenebilir; birini silip tekrar dene.`; return; }
      ekle.disabled = true; sonuc.textContent = "Adres inceleniyor…";
      try {
        const g = await kesifEt(girdi.value, { jeton: await jetonAl() });
        const adres = new URL(/^https?:\/\//i.test(girdi.value.trim()) ? girdi.value.trim() : `https://${girdi.value.trim()}`);
        const site = (g.tur === "site" ? g.google.site : adres.hostname).replace(/^www\./, "");
        const rss = g.tur === "feed" ? g.feed : null;
        const id = `o-${kisaHash(rss || site)}`;
        if (depo.ozel.some((o) => o.id === id) || kaynakBul(id)) { sonuc.textContent = "Bu kaynak zaten ekli."; return; }
        depo.ozelYaz([...depo.ozel, { id, ad: site, rss, site, dil: "en" }]);
        secili.add(id); secimDegisti();
        sonuc.textContent = rss ? `Eklendi: ${site} (orijinal RSS bulundu).` : `Eklendi: ${site}. Bu sitenin RSS adresi bulunamadı; haberler Google News (site:${site}) yedeğiyle getirilecek.`;
        girdi.value = "";
      } catch (h) { sonuc.textContent = `Eklenemedi: ${String(h?.message || h).slice(0, 160)}`; }
      finally { ekle.disabled = false; }
    };
    ekle.addEventListener("click", yap);
    girdi.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); yap(); } });
    govde.replaceChildren(el("p", { class: "g360-not", text: "Bir site adresi ya da doğrudan RSS/Atom bağlantısı gir. RSS otomatik aranır; bulunamazsa Google News yedeği kullanılır ve sana bildirilir. Özel kaynaklar “Özel Listem” sekmesinde de görünür." }),
      el("div", { class: "g360-arac-alt" }, girdi, ekle), sonuc);
  }

  /* ---------- Verilerim ---------- */
  function silDugmesi(metin, fn, tehlike = false) {
    return el("button", { type: "button", class: `g360-btn${tehlike ? " g360-btn--tehlike" : ""}`, text: metin, on: { click: fn } });
  }
  function kayitBolumu(baslik, aciklama, liste, satir, tumunuSil) {
    const govdeLi = el("ul", { class: "g360-kayit-liste" });
    for (const o of liste.slice(0, GOSTER_AZAMI)) govdeLi.append(satir(o));
    return el("section", { class: "g360-veri-bolum" },
      el("div", { class: "g360-veri-baslik" }, el("h4", { text: `${baslik} (${liste.length})` }), liste.length ? silDugmesi("Tümünü sil", () => { if (window.confirm(`${baslik} listesindeki ${liste.length} kayıt silinsin mi?`)) { tumunuSil(); ciz(); } }, true) : null),
      el("p", { class: "g360-not", text: aciklama }),
      liste.length ? govdeLi : el("p", { class: "muted", text: "Kayıt yok." }),
      liste.length > GOSTER_AZAMI ? el("p", { class: "g360-not", text: `İlk ${GOSTER_AZAMI} kayıt gösteriliyor; kalanları “Tümünü sil” ile temizleyebilirsin.` }) : null);
  }
  function veriCiz() {
    const okunan = depo.okunanlar, yerimi = depo.yerimleri, ozel = depo.ozel;
    const satir = (metin, alt, sil) => el("li", { class: "g360-kayit" }, el("span", { class: "g360-kayit-metin" }, el("span", { text: metin }), el("small", { class: "muted", text: alt })),
      el("button", { type: "button", class: "g360-ikon-btn", "aria-label": "Sil", title: "Sil", text: "✕", on: { click: () => { sil(); ciz(); } } }));
    const dkTarih = (z) => goreceZaman(z * 60000);
    govde.replaceChildren(
      el("p", { class: "g360-not", text: "Bu veriler hesabında (Supabase) tutulur; haber içeriği değil yalnızca küçük künyeler saklanır. Tarayıcında hiçbir şey kalmaz. Aşağıdan tek tek ya da toplu silebilirsin; yedeğe ve geri yüklemeye dahildir." }),
      kayitBolumu("Okundu işaretleri", `En çok ${OKUNAN_AZAMI} kayıt ve ${OKUNAN_GUN} gün tutulur; eskileri kendiliğinden silinir.`, okunan,
        (o) => satir(o.b || "(başlıksız)", `${okunanAd(o.k)} · ${dkTarih(o.z)}`, () => depo.okunanlariSil(o.h)), () => depo.okunanlariSil()),
      kayitBolumu("Okuma listesi", `En çok ${YERIMI_AZAMI} yazı; kendiliğinden silinmez.`, yerimi,
        (o) => satir(o.b || "(başlıksız)", `${o.s || okunanAd(o.k)} · ${dkTarih(o.z)}`, () => depo.yerimleriniSil(o.h)), () => depo.yerimleriniSil()),
      kayitBolumu("Özel kaynaklarım", `En çok ${OZEL_AZAMI} kaynak.`, ozel,
        (o) => satir(o.ad, o.rss ? "orijinal RSS" : "Google News yedeği", () => { secili.delete(o.id); depo.ozelYaz(depo.ozel.filter((x) => x.id !== o.id)); secimDegisti(); }),
        () => { for (const o of depo.ozel) secili.delete(o.id); depo.ozelYaz([]); secimDegisti(); }),
      el("div", { class: "g360-veri-bolum" }, el("h4", { text: "Her şeyi sil" }), el("p", { class: "g360-not", text: "Kaynak seçimlerin, özel kaynakların, okundu işaretlerin, okuma listen ve tercihlerin silinir; Gündem 360 ilk günkü haline döner." }),
        silDugmesi("Tüm Gündem 360 verilerimi sil", async () => {
          if (!window.confirm("Tüm Gündem 360 verilerin (kaynak seçimleri, okuma listesi, okundu işaretleri) kalıcı olarak silinsin mi?")) return;
          try { await depo.hepsiniSil(); tumunuSilindi(); bildir("Tüm Gündem 360 verilerin silindi."); } catch (h) { bildir(`Silinemedi: ${String(h?.message || h).slice(0, 120)}`); }
        }, true)));
  }

  function ciz() { sekmeleriCiz(); if (sekme === "kaynaklar") kaynaklarCiz(); else if (sekme === "ekle") ekleCiz(); else veriCiz(); }
  ciz();
  return { kok, ciz };
}
