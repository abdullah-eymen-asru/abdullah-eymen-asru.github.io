/**
 * assets/js/gundem/ayarlar.js — Gündem 360 · "Kaynaklar & Verilerim" paneli
 *   Kaynaklar     : kataloğu aç/kapa (ui-surgu), arama, toplu aç/kapa, önerilen başlangıç
 *   Kaynak ekle   : site/RSS adresi → Worker /kesif (RSS bulunursa o, yoksa Google News site: yedeği)
 *   Verilerim     : okundu işaretleri, okuma listesi, özel kaynaklar — TEK TEK ya da TOPLU silinebilir (veritabanında yer kaplamasın)
 * Hiçbir şey tarayıcıda saklanmaz; tüm kayıtlar depo.js üzerinden Supabase'dedir. innerHTML yok.
 */
import { maskele } from "../core/uye-kimlik.js";
import { KATALOG, KATEGORILER, BOLGELER, kaynakBul, varsayilanKaynaklar } from "./katalog.js";
import { normalizeEt, kisaHash } from "./ayristir.js";
import { kesifEt } from "./getir.js";
import { el, goreceZaman } from "./yardim.js";

const SAYFA = 40;
/** Boş / null / "null" / "undefined" değerleri yerine kısa, anlamlı bir metin gösterir. */
const dolu = (v, yedek) => { const t = v == null ? "" : String(v).trim(); return !t || /^(null|undefined|nan)$/i.test(t) ? yedek : t; };                                  // her kutuda bir seferde gösterilen kayıt (gerisi "Daha fazla" ile)

export function ayarPaneliKur({ depo, secili, kaynaklar, secimDegisti: secimDegistiDis, tumunuSilindi, jetonAl, bildir, okunanAd }) {
  const kok = el("section", { class: "g360-panel", "aria-label": "Kaynaklar ve verilerim" });
  const kaynakAdi = (id) => dolu(id == null ? null : okunanAd(id), "Kaynak bilinmiyor");
  const sekmeBar = el("div", { class: "g360-alt-sekmeler", role: "tablist" });
  const govde = el("div", { class: "g360-panel-govde" });
  kok.append(sekmeBar, govde);
  let sekme = "kaynaklar", ara = "";
  const secimDegisti = () => { secimDegistiDis(); degisti(); };

  /* ---------- Kaydet çubuğu: değişiklik durumunu ve kaydı açıkça gösterir ---------- */
  const kbIkon = el("span", { class: "g360-kb-ikon", "aria-hidden": "true" });
  const kbMetin = el("span", { class: "g360-kb-metin" });
  const kbDugme = el("button", { type: "button", class: "g360-btn g360-btn--birincil", text: "💾 Kaydet" });
  const kaydetBar = el("div", { class: "g360-kaydet-bar", role: "status", "aria-live": "polite" }, kbIkon, kbMetin, kbDugme);
  let kbDurum = "temiz", kbSon = "", kbHata = "";
  function kaydetGuncelle() {
    const bekliyor = depo.bekliyor;
    if (kbDurum === "kaydediliyor") { /* sürüyor */ }
    else if (depo.durum.hata) { kbDurum = "hata"; kbHata = depo.durum.hata; }
    else if (bekliyor) kbDurum = "bekliyor";
    else if (kbDurum === "bekliyor" || kbDurum === "hata") { kbDurum = "kayitli"; kbSon = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }); }
    const M = {
      temiz: ["✓", "Tüm değişiklikler hesabında kayıtlı.", "temiz"],
      kayitli: ["✓", `Kaydedildi (${kbSon}). Değişikliklerin hesabında güvende.`, "kayitli"],
      bekliyor: ["●", "Kaydedilmemiş değişiklik var. Birkaç saniye içinde kendiliğinden kaydedilir; beklemeden “Kaydet”e basabilirsin.", "bekliyor"],
      kaydediliyor: ["…", "Kaydediliyor…", "bekliyor"],
      hata: ["⚠", `Kaydedilemedi: ${dolu(kbHata, "bilinmeyen hata")} “Kaydet” ile yeniden dene.`, "hata"],
    }[kbDurum];
    kbIkon.textContent = M[0]; kbMetin.textContent = M[1]; kaydetBar.dataset.durum = M[2];
    kbDugme.disabled = kbDurum === "kaydediliyor" || kbDurum === "temiz" || kbDurum === "kayitli";
  }
  kbDugme.addEventListener("click", async () => {
    kbDurum = "kaydediliyor"; kaydetGuncelle();
    const r = await depo.hemenKaydet();
    if (r.ok) { kbDurum = "kayitli"; kbSon = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }); bildir("Değişiklikler kaydedildi ✓"); }
    else { kbDurum = "hata"; kbHata = dolu(r.hata, "bağlantıyı kontrol et."); }
    kaydetGuncelle();
  });
  const degisti = () => { kbDurum = "bekliyor"; kaydetGuncelle(); };
  const kbSayac = setInterval(() => { if (!kok.isConnected) { clearInterval(kbSayac); return; } kaydetGuncelle(); }, 700);
  kaydetGuncelle();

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
    const satir = el("label", { class: "g360-kaynak-satir" }, anahtar(k),
      el("span", { class: "g360-kaynak-ad" }, el("strong", { text: k.ad }), el("small", { class: "muted", text: `${k.kat === "ozel" ? (k.rss ? "özel · orijinal RSS" : "özel · Google News yedeği") : BOLGELER[k.bolge] || ""}${k.kat === "ozel" ? "" : not}` })));
    if (k.kat === "ozel") {                              // özel kaynak tamamen KALDIRILABİLİR (listede ve veritabanında yer kaplamaz)
      const kaldir = el("button", { type: "button", class: "g360-ikon-btn", "aria-label": `${k.ad} kaynağını kaldır`, title: "Özel kaynağı kaldır", text: "🗑" });
      kaldir.addEventListener("click", (e) => {
        e.preventDefault();
        if (!window.confirm(`“${k.ad}” özel kaynağı listenden tamamen kaldırılsın mı?`)) return;
        secili.delete(k.id); depo.ozelYaz(depo.ozel.filter((x) => x.id !== k.id)); secimDegisti(); ciz();
      });
      satir.append(kaldir);
    }
    return satir;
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
    govde.replaceChildren(kaydetBar, el("p", { class: "g360-not", text: "Seçimin hesabında (Supabase) saklanır; tarayıcıda hiçbir şey tutulmaz. Değişiklikler hemen kaydedilir; haberleri yeni seçime göre getirmek için “Yeni haberleri getir”e bas." }), uste, liste);
  }

  /* ---------- Kaynak ekle ---------- */
  function ekleCiz() {
    const girdi = el("input", { type: "text", class: "g360-girdi", placeholder: "ornek.com ya da https://ornek.com/feed", "aria-label": "Site veya RSS adresi", autocomplete: "off", spellcheck: "false" });
    const sonuc = el("p", { class: "g360-not", role: "status", "aria-live": "polite" });
    const ekle = el("button", { type: "button", class: "g360-btn g360-btn--birincil", text: "Kaynağı ekle" });
    const yap = async () => {
      if (!depo.ozelEklenebilir()) { sonuc.textContent = `Özel kaynak kotan doldu (en çok ${depo.kota.ozel_azami}). Birini silip tekrar dene ya da site sahibinden kota iste.`; return; }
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
    govde.replaceChildren(kaydetBar, el("p", { class: "g360-not", text: "Bir site adresi ya da doğrudan RSS/Atom bağlantısı gir. RSS otomatik aranır; bulunamazsa Google News yedeği kullanılır ve sana bildirilir. Özel kaynaklar “Özel Listem” sekmesinde de görünür." }),
      el("div", { class: "g360-arac-alt" }, girdi, ekle), sonuc);
  }

  /* ---------- Verilerim ---------- */
  const sinirMetni = (n) => (n > 0 ? String(n) : "sınırsız");
  const sureMetni = (sn) => `${Math.floor(sn / 60)}:${String(sn % 60).padStart(2, "0")}`;
  let geriAlSayac = null;
  const geriAlKutu = el("div", { class: "g360-geri-al", role: "status", "aria-live": "polite", hidden: true });
  const silinenKutu = el("section", { class: "g360-veri-bolum", hidden: true });
  const bolumDurum = new Map();                     // bölüm başlığı → { ara, sayfa }

  function silDugmesi(metin, fn, tehlike = false) {
    return el("button", { type: "button", class: `g360-btn${tehlike ? " g360-btn--tehlike" : ""}`, text: metin, on: { click: fn } });
  }
  /** Toplu silme + geri alma çubuğu. geriAl(): silmeyi yapan modülün kendi ek geri yüklemesi (ör. kaynak seçimi). */
  async function topluSil(kapsam, ad, adet, sonra) {
    if (!window.confirm(`${ad}: ${adet} kayıt silinsin mi? (${depo.kota.geri_al_dk || 5} dakika içinde geri alabilirsin.)`)) return;
    try {
      const id = await depo.sil(kapsam);
      sonra?.();
      geriAlGoster(id, `${ad}: ${adet} kayıt silindi.`, kapsam);
      ciz();
    } catch (h) { bildir(`Silinemedi: ${String(h?.message || h).slice(0, 140)}`); }
  }
  function geriAlGoster(id, mesaj, kapsam) {
    clearInterval(geriAlSayac);
    if (id == null) { geriAlKutu.hidden = true; return; }
    let kalan = (depo.kota.geri_al_dk || 5) * 60;
    const metin = el("span", { text: mesaj });
    const sayac = el("strong", { text: ` ${sureMetni(kalan)}` });
    const geri = el("button", { type: "button", class: "g360-btn g360-btn--birincil", text: "↩ Geri al", on: { click: async () => {
      geri.disabled = true;
      try {
        await depo.geriAl(id);
        if (kapsam === "ozel_kaynaklar" || kapsam === "tumu" || kapsam === "tercih") {
          if (Array.isArray(depo.tercih.secili)) { secili.clear(); for (const x of depo.tercih.secili) secili.add(x); }
          for (const o of depo.ozel) secili.add(o.id);
          secimDegisti();
        }
        clearInterval(geriAlSayac); geriAlKutu.hidden = true; bildir("Silme geri alındı ✓"); ciz();
      } catch (h) { geri.disabled = false; bildir(`Geri alınamadı: ${String(h?.message || h).slice(0, 140)}`); }
    } } });
    geriAlKutu.replaceChildren(metin, sayac, geri);
    geriAlKutu.hidden = false;
    geriAlSayac = setInterval(() => { kalan -= 1; if (kalan <= 0) { clearInterval(geriAlSayac); geriAlKutu.hidden = true; } else sayac.textContent = ` ${sureMetni(kalan)}`; }, 1000);
  }

  /** Aranabilir, sayfalı, kendi içinde kayan kayıt kutusu. */
  function kayitBolumu({ baslik, aciklama, liste, metni, satir, kapsam, tumunuSil }) {
    const d = bolumDurum.get(baslik) || { ara: "", sayfa: 1 };
    bolumDurum.set(baslik, d);
    const kutu = el("section", { class: "g360-veri-bolum" });
    const ul = el("ul", { class: "g360-kayit-liste" });
    const alt = el("div", { class: "g360-veri-alt" });
    const aramaGirdi = el("input", { type: "search", class: "g360-girdi g360-girdi--kucuk", placeholder: "Bu listede ara…", "aria-label": `${baslik} içinde ara` });
    aramaGirdi.value = d.ara;
    function icerikCiz() {
      const q = normalizeEt(d.ara);
      const suzulen = q ? liste.filter((o) => normalizeEt(metni(o)).includes(q)) : liste;
      const gorunen = suzulen.slice(0, d.sayfa * SAYFA);
      ul.replaceChildren(...(gorunen.length ? gorunen.map((o) => satir(o)) : [el("li", { class: "g360-kayit g360-kayit--bos" }, el("span", { class: "muted", text: liste.length ? "Eşleşen kayıt yok." : "Henüz kayıt yok." }))]));
      alt.replaceChildren(el("span", { class: "g360-not", text: `${gorunen.length}/${suzulen.length} gösteriliyor` }),
        suzulen.length > gorunen.length ? el("button", { type: "button", class: "g360-btn", text: `Daha fazla (${Math.min(SAYFA, suzulen.length - gorunen.length)})`, on: { click: () => { d.sayfa += 1; icerikCiz(); } } }) : null,
        q && suzulen.length ? silDugmesi(`Eşleşen ${suzulen.length} kaydı sil`, () => { for (const o of suzulen) tumunuSil.tek(o); ciz(); }, true) : null);
    }
    aramaGirdi.addEventListener("input", () => { d.ara = aramaGirdi.value; d.sayfa = 1; icerikCiz(); });
    kutu.append(
      el("div", { class: "g360-veri-baslik" }, el("h4", { text: `${baslik} (${liste.length})` }),
        liste.length ? silDugmesi("Tümünü sil", () => topluSil(kapsam, baslik, liste.length, tumunuSil.sonra), true) : null),
      el("p", { class: "g360-not", text: aciklama }),
      liste.length > 3 ? aramaGirdi : null, ul, alt);
    icerikCiz();
    return kutu;
  }

  async function silinenleriYukle() {
    try {
      const liste = await depo.silinenler();
      if (!liste.length) { silinenKutu.hidden = true; return; }
      const ad = { okunanlar: "Okundu işaretleri", yer_imleri: "Okuma listesi", ozel_kaynaklar: "Özel kaynaklar", tercih: "Tercihler", tumu: "Tüm veriler" };
      silinenKutu.replaceChildren(el("h4", { text: `Geri alınabilir silmeler (${liste.length})` }),
        el("p", { class: "g360-not", text: `Silme sonrası ${depo.kota.geri_al_dk || 5} dakika içinde geri alınabilir.` }),
        el("ul", { class: "g360-kayit-liste" }, liste.map((x) => el("li", { class: "g360-kayit" },
          el("span", { class: "g360-kayit-metin" }, el("span", { text: `${ad[x.kapsam] || dolu(x.kapsam, "Silinen veri")}${x.kendi ? "" : ` — ${dolu(x.ad || maskele(x.eposta), "kullanıcı")}`}` }),
            el("small", { class: "muted", text: `${x.okunan | 0} okundu · ${x.yerimi | 0} liste · ${x.ozel | 0} özel kaynak · kalan ${sureMetni(Math.max(0, x.kalan_sn | 0))}` })),
          silDugmesi("↩ Geri al", async () => {
            try { await depo.geriAl(x.id); if (x.kendi) { if (Array.isArray(depo.tercih.secili)) { secili.clear(); for (const i of depo.tercih.secili) secili.add(i); } for (const o of depo.ozel) secili.add(o.id); secimDegisti(); } bildir("Silme geri alındı ✓"); ciz(); }
            catch (h) { bildir(`Geri alınamadı: ${String(h?.message || h).slice(0, 140)}`); }
          })))));
      silinenKutu.hidden = false;
    } catch { silinenKutu.hidden = true; }
  }

  function veriCiz() {
    const okunan = depo.okunanlar, yerimi = depo.yerimleri, ozel = depo.ozel, k = depo.kota;
    const satir = (metin, alt, sil) => el("li", { class: "g360-kayit" }, el("span", { class: "g360-kayit-metin" }, el("span", { text: dolu(metin, "(adsız)") }), el("small", { class: "muted", text: dolu(alt, "ayrıntı yok") })),
      el("button", { type: "button", class: "g360-ikon-btn", "aria-label": "Sil", title: "Sil", text: "✕", on: { click: () => { sil(); ciz(); } } }));
    const dkTarih = (z) => goreceZaman(z * 60000);
    const uyarilar = [];
    if (k.kayit_acik === false) uyarilar.push("Bu hesap için kaydetme site sahibi tarafından kapatıldı: yeni kayıt eklenemez, ama silebilirsin.");
    if (depo.durum.hata) uyarilar.push(depo.durum.hata);
    const ozelSil = (o) => { secili.delete(o.id); depo.ozelYaz(depo.ozel.filter((x) => x.id !== o.id)); secimDegisti(); };
    govde.replaceChildren(
      kaydetBar,
      ...uyarilar.map((u) => el("p", { class: "g360-uyari", text: u })),
      el("p", { class: "g360-not", text: "Bu veriler hesabında (Supabase) tutulur; haber içeriği değil yalnızca küçük künyeler saklanır. Tarayıcında hiçbir şey kalmaz. Tek tek (✕) ya da toplu silebilirsin; toplu silmeler kısa süre geri alınabilir; yedeğe ve geri yüklemeye dahildir." }),
      geriAlKutu,
      kayitBolumu({ baslik: "Okundu işaretleri", kapsam: "okunanlar",
        aciklama: `Kota: ${sinirMetni(k.okunan_azami)} kayıt${k.okunan_gun > 0 ? ` · ${k.okunan_gun} gün` : " · süresiz"}. Dolunca en eskiler düşer.`,
        liste: okunan, metni: (o) => `${dolu(o.b, "")} ${kaynakAdi(o.k)}`,
        satir: (o) => satir(dolu(o.b, "(başlıksız yazı)"), [kaynakAdi(o.k), dkTarih(o.z)].filter(Boolean).join(" · "), () => depo.okunanlariSil(o.h)), tumunuSil: { tek: (o) => depo.okunanlariSil(o.h) } }),
      kayitBolumu({ baslik: "Okuma listesi", kapsam: "yer_imleri", aciklama: `Kota: ${sinirMetni(k.yerimi_azami)} yazı · kendiliğinden silinmez.`,
        liste: yerimi, metni: (o) => `${dolu(o.b, "")} ${dolu(o.s, kaynakAdi(o.k))}`,
        satir: (o) => satir(dolu(o.b, "(başlıksız yazı)"), [dolu(o.s, kaynakAdi(o.k)), dkTarih(o.z)].filter(Boolean).join(" · "), () => depo.yerimleriniSil(o.h)), tumunuSil: { tek: (o) => depo.yerimleriniSil(o.h) } }),
      kayitBolumu({ baslik: "Özel kaynaklarım", kapsam: "ozel_kaynaklar", aciklama: `Kota: ${sinirMetni(k.ozel_azami)} kaynak.`,
        liste: ozel, metni: (o) => `${o.ad} ${o.site || ""}`,
        satir: (o) => satir(dolu(o.ad, dolu(o.site, "(adsız kaynak)")), o.rss ? "orijinal RSS" : "Google News yedeği", () => ozelSil(o)),
        tumunuSil: { tek: ozelSil, sonra: () => { for (const o of ozel) secili.delete(o.id); secimDegisti(); } } }),
      silinenKutu,
      el("div", { class: "g360-veri-bolum" }, el("h4", { text: "Her şeyi sil" }), el("p", { class: "g360-not", text: "Kaynak seçimlerin, özel kaynakların, okundu işaretlerin, okuma listen, tercihlerin ve son çekim kopyan silinir; Gündem 360 ilk günkü haline döner. Süre içinde geri alınabilir." }),
        silDugmesi("Tüm Gündem 360 verilerimi sil", () => topluSil("tumu", "Tüm Gündem 360 verileri", okunan.length + yerimi.length + ozel.length, () => { tumunuSilindi(); }), true)));
    silinenleriYukle();
  }

  function ciz() { sekmeleriCiz(); if (sekme === "kaynaklar") kaynaklarCiz(); else if (sekme === "ekle") ekleCiz(); else veriCiz(); }
  ciz();
  return { kok, ciz, sekmeAc: (id) => { if (SEKMELER.some(([x]) => x === id)) { sekme = id; ciz(); } } };
}
