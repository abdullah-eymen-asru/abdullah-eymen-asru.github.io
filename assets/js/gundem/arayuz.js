/**
 * assets/js/gundem/arayuz.js — Gündem 360 arayüzü (gazete manşeti + Feedly tarzı kaynak panosu).
 * Üç görünüm: MANŞET (öne çıkan + kategori bölümleri + 10 dakikalık okuma planı), AKIŞ (kaynaklar arası dengeli sıra),
 * KAYNAKLAR (her kaynağın kendi sütunu: çok yayın yapan site diğerlerini aşağı itemez).
 * Denge kuralı: her sıralamada önce her kaynağın en yeni 1. haberi, sonra 2. haberleri… (dengele()).
 * CSP/GÜVENLİK: innerHTML yok; dışarıdan gelen her metin textContent/setAttribute ile; bağlantılar guvenliBaglanti() süzgecinden geçer.
 * Veri: haber içeriği hiçbir yerde saklanmaz; tercih/okundu/yer imi Supabase'dedir (depo.js); tarayıcıda depolama YOK.
 */
import { KATALOG, BOLGELER, SEKMELER, KATEGORILER, varsayilanKaynaklar } from "./katalog.js";
import { okumaSuresiDk, normalizeEt, guvenliBaglanti, kisaHash } from "./ayristir.js";
import { depoAc } from "./depo.js";
import { kaynaklariYukle, nedenMetni, pencereGunu, cekimIstatistik } from "./getir.js";
import { ayarPaneliKur } from "./ayarlar.js";
import { el, goreceZaman, tamTarih, gunBasi, tamTarihSaniye } from "./yardim.js";

const ARALIKLAR = [
  { ad: "Bugün", pencere: "1d", gun: 0 }, { ad: "Son 3 Gün", pencere: "3d", gun: 3 },
  { ad: "Son 7 Gün", pencere: "7d", gun: 7 }, { ad: "Son 30 Gün", pencere: "30d", gun: 30 },
];
const GORUNUMLER = [["manset", "Manşet"], ["akis", "Akış"], ["kaynaklar", "Kaynaklar"]];
const SAYFA = 30;
const YENILE_BEKLEME_MS = 20 * 1000;
const YUKLEME_TAVAN_MS = 150 * 1000;                  // tüm yükleme için en uzun bekleme (sonra durum "getiriliyor"dan çıkar)
const BOLUMLER = ["dunya", "ekonomi", "teknoloji", "thinktank", "ozel"];
const zamanDeger = (o) => o.oge.tarih || 0;

export async function gundemKur(kok, { supabase, oturum }) {
  kok.replaceChildren(el("p", { class: "muted", text: "Gündem 360 hazırlanıyor…" }));
  const depo = await depoAc(supabase, oturum.user.id);
  const T = depo.tercih;
  const sekmeIdler = SEKMELER.map((s) => s.id);
  const d = {
    sekme: sekmeIdler.includes(T.sekme) ? T.sekme : "ozet",
    aralik: Number.isInteger(T.aralik) && T.aralik >= 0 && T.aralik < ARALIKLAR.length ? T.aralik : 1,
    gorunum: GORUNUMLER.some(([id]) => id === T.gorunum) ? T.gorunum : "manset",
    bolge: BOLGELER[T.bolge] ? T.bolge : "", gizle: T.gizle === true, ara: "", kaynak: "", yerimler: false, sayfa: 1, panel: false,
  };
  const tumKaynaklar = () => [...KATALOG, ...depo.ozel.map((o) => ({ ...o, kat: "ozel", bolge: "kuresel", vars: false }))];
  const kaynakAd = (id) => tumKaynaklar().find((k) => k.id === id)?.ad || id;
  const gecerli = new Set(tumKaynaklar().map((k) => k.id));
  const secili = new Set((Array.isArray(T.secili) ? T.secili : varsayilanKaynaklar()).filter((id) => gecerli.has(id)));
  const aktif = () => tumKaynaklar().filter((k) => secili.has(k.id));
  const veri = new Map();
  let kopyaZ = null, yukleniyor = false, sonYukleme = 0, sonIstek = 0, sonIstekZamani = 0, ilerlemeZ = null, kontrol = null, yenilemeGerekli = false;
  let sonCekimOzeti = "", sonCekimUyari = false;
  let asamaDurum = null, sayacZ = null, sonSureMs = 0, sonKullanilan = null, kotaOnce = null, sonKota = null;
  const sn = (ms) => (ms >= 90000 ? `${Math.round(ms / 6000) / 10} dk` : `${Math.max(1, Math.round(ms / 1000))} sn`);
  /** Yükleme sırasında canlı ilerleme + tahmini kalan süre (son çekim ölçümlerinden). */
  function yuklemeMetni() {
    const a = asamaDurum;
    if (!a) return "Haberler getiriliyor… (süre tahmini hesaplanıyor)";
    const kalan = Math.max(0, a.kalanMs - (Date.now() - a.t));
    return `Haberler getiriliyor… ${a.bitenKaynak}/${a.toplamKaynak} kaynak · tur ${a.tur}/${a.turAzami} · ${a.parcaBiten}/${a.parcaToplam} parça · tahmini kalan ≈ ${kalan < 2500 ? "birkaç sn" : sn(kalan)}`;
  }

  /* ---------- iskelet ---------- */
  const kullanimSatiri = el("p", { class: "g360-kullanim", hidden: "" }), sonCekimSatiri = el("p", { class: "g360-son-cekim", role: "status" }), adSatiri = el("p", { class: "g360-tarih" }), durumPili = el("span", { class: "g360-pil", role: "status", "aria-live": "polite" });
  const uyari = el("p", { class: "g360-uyari", role: "alert", hidden: "" });
  const sekmeBar = el("div", { class: "g360-sekmeler", role: "tablist", "aria-label": "Görünüm kategorileri" });
  const aralikKutu = el("div", { class: "g360-aralik", role: "group", "aria-label": "Tarih aralığı" });
  const gorunumKutu = el("div", { class: "g360-aralik", role: "group", "aria-label": "Görünüm" });
  const araGirdi = el("input", { type: "search", class: "g360-girdi", placeholder: "Haber başlığı, özet, kaynak adı ya da bölge ara…", "aria-label": "Haberlerde ara" });
  const kaynakGirdi = el("input", { type: "search", class: "g360-girdi g360-girdi--kaynak", list: "g360-kaynak-listesi", placeholder: "Kaynağa göre süz (ad yaz ya da seç)…", "aria-label": "Kaynağa göre süz", autocomplete: "off" });
  const kaynakListe = el("datalist", { id: "g360-kaynak-listesi" });
  const bolgeSecim = el("select", { class: "g360-girdi g360-secim", "aria-label": "Bölge" }, el("option", { value: "", text: "Tüm bölgeler" }), ...Object.entries(BOLGELER).map(([k, a]) => el("option", { value: k, text: a })));
  const YENILE_ETIKET = "⟳ Haberleri getir";
  const yenileBtn = el("button", { type: "button", class: "g360-btn g360-btn--birincil", text: YENILE_ETIKET, title: "Eskiyen veya henüz çekilmemiş kaynakları günceller. Tüm kaynaklar tek çekimde gelir ve günlük hakkından yalnızca 1 düşer." });
  const zorlaBtn = el("button", { type: "button", class: "g360-btn", text: "Hepsini baştan çek", title: "Güncel olanlar dahil tüm kaynakları sıfırdan çeker (1 çekim hakkı).", on: { click: () => yukle("zorla") } });
  const yardimSatiri = el("p", { class: "g360-not g360-arac-not", text: "Haberleri getir: yalnızca eskiyen ya da eksik kaynakları günceller. Hepsini baştan çek: her kaynağı sıfırdan çeker. Her seferinde son 30 gün gelir; Bugün / 3 / 7 gün düğmeleri bunu süzer." });
  const listeBtn = el("button", { type: "button", class: "g360-btn" });
  const gizleBtn = el("button", { type: "button", class: "g360-btn", "aria-pressed": "false", text: "Okunanları gizle" });
  const panelBtn = el("button", { type: "button", class: "g360-btn", text: "⚙ Kaynaklar & Verilerim" });
  const durumKutu = el("details", { class: "g360-durum" });
  const ozelSerit = el("section", { class: "g360-ozel-serit", "aria-label": "Özel kaynaklarım", hidden: "" });
  const panelKutu = el("div", { hidden: "" });
  const icerik = el("div", { class: "g360-icerik" });
  const panel = ayarPaneliKur({
    depo, secili, kaynaklar: tumKaynaklar, okunanAd: kaynakAd,
    secimDegisti: () => { kaydet(); for (const id of [...veri.keys()]) if (!secili.has(id)) veri.delete(id); if (sonYukleme) { clearTimeout(kopyaZ); kopyaZ = setTimeout(() => akisKopyasiniYaz(), 2500); } yenilemeGerekli = true; yenileBtn.textContent = "⟳ Seçimi uygula ve getir"; ciz(); },
    tumunuSilindi: () => { secili.clear(); for (const id of varsayilanKaynaklar()) secili.add(id); veri.clear(); sonYukleme = 0; yenilemeGerekli = true; yukle("zorla"); },
    jetonAl: async () => (await supabase.auth.getSession()).data?.session?.access_token || null,
    bildir: (m) => bildir(m),
  });
  panelKutu.append(panel.kok);
  kok.replaceChildren(el("section", { class: "g360", "aria-label": "Gündem 360" },
    el("header", { class: "g360-gazete" }, el("p", { class: "g360-kicker", text: "KÜRESEL STRATEJİ İSTİHBARAT PANELİ" }),
      el("h2", { class: "g360-ad", text: "Gündem 360" }), adSatiri, sonCekimSatiri, kullanimSatiri, durumPili),
    uyari, sekmeBar,
    ozelSerit,
    el("div", { class: "g360-arac" }, el("div", { class: "g360-arac-ust" }, aralikKutu, gorunumKutu, araGirdi, kaynakGirdi, kaynakListe, bolgeSecim),
      el("div", { class: "g360-arac-alt" }, yenileBtn, zorlaBtn, listeBtn, gizleBtn, panelBtn), yardimSatiri),
    durumKutu, panelKutu, icerik));

  /** Panel başka sekmedeyken de yükleme SÜRER (görünüm yalnızca gizlenir). Sürerken: menüde ⟳ işareti, sayfa yenilemesi ertelenir, bitince bildirim. */
  function arkaPlan(acik) {
    try {
      window.aeaArkaPlan = window.aeaArkaPlan || new Set();
      if (acik) window.aeaArkaPlan.add("gundem360"); else window.aeaArkaPlan.delete("gundem360");
      document.querySelector('#dash-nav a[data-view-id="tool-gundem360"]')?.classList.toggle("g360-nav-mesgul", acik);
      if (!acik) {
        const gorunur = kok.closest(".dash-view")?.hidden === false;
        if (!gorunur) { document.querySelector('#dash-nav a[data-view-id="tool-gundem360"]')?.classList.add("g360-nav-hazir"); }
      }
    } catch { /* menü yoksa sorun değil */ }
  }
  function bildir(metin) { uyari.textContent = metin; uyari.hidden = !metin; }
  function kaydet() { depo.tercihYaz({ secili: [...secili], sekme: d.sekme, aralik: d.aralik, gorunum: d.gorunum, bolge: d.bolge, gizle: d.gizle }); }

  /* ---------- veri hazırlama ---------- */
  function havuz(kaynakSinirsiz = false) {
    const kategoriler = SEKMELER.find((s) => s.id === d.sekme)?.kategoriler || null;
    const gun = ARALIKLAR[d.aralik].gun, bas = gun === 0 ? gunBasi() : Date.now() - gun * 86400000;
    const q = normalizeEt(d.ara), gorulen = new Set(), basliklar = new Set(), cikti = [], simdi = Date.now();
    for (const k of aktif()) {
      if (kategoriler && !kategoriler.includes(k.kat)) continue;
      if (d.bolge && k.bolge !== d.bolge) continue;
      if (!kaynakSinirsiz && d.kaynak && k.id !== d.kaynak) continue;
      const kayit = veri.get(k.id);
      if (!kayit?.ok) continue;
      for (const oge0 of kayit.ogeler) {
        if (oge0.tarih && oge0.tarih < bas) continue;
        const oge = oge0.tarih && oge0.tarih > simdi ? { ...oge0, tarih: simdi } : oge0;     // ileri tarihli akışlar en üstü işgal etmesin
        const h = kisaHash(oge.link);
        if (gorulen.has(h)) continue;
        const nb = normalizeEt(oge.baslik).slice(0, 80);
        if (basliklar.has(nb)) continue;
        if (q && !normalizeEt(`${oge.baslik} ${oge.ozet} ${k.ad} ${BOLGELER[k.bolge] || ""}`).includes(q)) continue;
        if (d.gizle && depo.okunduMu(h)) continue;
        gorulen.add(h); basliklar.add(nb); cikti.push({ h, oge, k, kayit });
      }
    }
    return cikti;
  }
  /** Kaynaklar arası denge: önce her kaynağın en yeni haberi, sonra ikinciler… Aynı turda en yeniler önde. */
  function dengele(liste) {
    const gruplar = new Map();
    for (const o of liste) { if (!gruplar.has(o.k.id)) gruplar.set(o.k.id, []); gruplar.get(o.k.id).push(o); }
    const diziler = [...gruplar.values()].map((g) => g.sort((a, b) => zamanDeger(b) - zamanDeger(a)));
    const cikti = [];
    for (let r = 0; ; r += 1) {
      const tur = diziler.map((g) => g[r]).filter(Boolean);
      if (!tur.length) break;
      tur.sort((a, b) => zamanDeger(b) - zamanDeger(a));
      cikti.push(...tur);
    }
    return cikti;
  }
  const sinirla = (liste, n, kaynakBasina) => {
    const sayi = new Map(), cikti = [];
    for (const o of liste) { const s = sayi.get(o.k.id) || 0; if (s >= kaynakBasina) continue; sayi.set(o.k.id, s + 1); cikti.push(o); if (cikti.length >= n) break; }
    return cikti;
  };

  /* ---------- kart parçaları ---------- */
  const ROZET = { google_yedek: ["Google News Yedek", "Kaynağın RSS'i yok ya da yanıt vermedi; Google News üzerinden getirildi."], bing_yedek: ["Bing News Yedek", "Orijinal RSS ve Google News alınamadı; Bing News üzerinden getirildi."], vekil: ["Vekil RSS", "Site doğrudan erişimi engelledi; orijinal RSS okuma vekili üzerinden getirildi."] };
  const rozet = (kayit) => {
    const r = ROZET[kayit.kaynak];
    if (kayit.eskiAkis) return el("span", { class: "g360-rozet g360-rozet--hata", text: "Eski akış", title: "Sitenin RSS'i uzun süredir güncellenmiyor ve yedek yollar daha yeni haber getirmedi. Site adına tıklayıp doğrudan siteye bakabilirsin." });
    if (kayit.bayat) return el("span", { class: "g360-rozet g360-rozet--hata", text: "Eski kopya", title: "Son yenileme başarısız oldu; önceki başarılı çekim gösteriliyor." });
    return r ? el("span", { class: "g360-rozet g360-rozet--yedek", text: r[0], title: r[1] }) : el("span", { class: "g360-rozet g360-rozet--rss", text: "Orijinal RSS" });
  };
  function okunduDegistir(o, kart, okundu) {
    depo.okunduAyarla(o.h, o.oge.baslik, o.k.id, okundu);
    kart.classList.toggle("okundu", okundu);
    const b = kart.querySelector(".g360-okundu-btn"); if (b) { b.setAttribute("aria-pressed", String(okundu)); b.title = okundu ? "Okunmadı işaretle" : "Okundu işaretle"; }
  }
  function eylemler(o, kart) {
    const okundu = el("button", { type: "button", class: "g360-ikon-btn g360-okundu-btn", "aria-label": "Okundu olarak işaretle", "aria-pressed": String(depo.okunduMu(o.h)), title: depo.okunduMu(o.h) ? "Okunmadı işaretle" : "Okundu işaretle", text: "✓",
      on: { click: () => okunduDegistir(o, kart, !depo.okunduMu(o.h)) } });
    const yer = el("button", { type: "button", class: "g360-ikon-btn g360-yer-btn", "aria-label": "Okuma listesine ekle", "aria-pressed": String(depo.yerimiMi(o.h)), title: "Okuma listesine ekle/çıkar", text: "🔖" });
    yer.addEventListener("click", () => {
      const ekle = !depo.yerimiMi(o.h);
      if (!depo.yerimiAyarla(o.h, { baslik: o.oge.baslik, link: o.oge.link, kaynakId: o.k.id, kaynakAd: o.k.ad }, ekle)) { bildir(depo.kota.kayit_acik === false ? "Kaydetme site sahibi tarafından kapatıldı." : `Okuma listesi kotan doldu (${depo.kota.yerimi_azami}). Önce bazılarını sil.`); return; }
      yer.setAttribute("aria-pressed", String(ekle)); listeBtnGuncelle();
    });
    return el("div", { class: "g360-eylem" }, okundu, yer);
  }
  function baslikBaglanti(o, kart, sinif = "g360-kart-baslik") {
    const href = guvenliBaglanti(o.oge.link);
    const a = el(href ? "a" : "span", { class: sinif, text: o.oge.baslik });
    if (href) { a.setAttribute("href", href); a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener noreferrer"); a.addEventListener("click", () => { if (!depo.okunduMu(o.h)) okunduDegistir(o, kart, true); }); }
    return a;
  }
  function meta(o) {
    const o2 = okumaSuresiDk(o.oge, o.k.kat);
    const parcalar = [o.oge.tarih ? el("time", { datetime: new Date(o.oge.tarih).toISOString(), title: tamTarih(o.oge.tarih), text: goreceZaman(o.oge.tarih) }) : null,
      el("span", { text: `⏱ ${o2.kesin ? "" : "~"}${o2.dk} dk` }), o.oge.yazar ? el("span", { class: "g360-yazar", text: o.oge.yazar }) : null];
    return el("p", { class: "g360-meta" }, parcalar.filter(Boolean).flatMap((p, i) => (i ? [" · ", p] : [p])));
  }
  function kunye(o) {
    return el("p", { class: "g360-kunye" }, el("span", { class: "g360-kaynak", text: o.oge.yayinci && o.k.rss === null ? `${o.k.ad} · ${o.oge.yayinci}` : o.k.ad }), rozet(o.kayit),
      el("span", { class: "g360-bolge", text: BOLGELER[o.k.bolge] || "" }));
  }
  /** boyut: lead | orta | kucuk | satir */
  function kart(o, boyut = "orta", sira = 0) {
    const k = el("article", { class: `g360-kart g360-kart--${boyut}${depo.okunduMu(o.h) ? " okundu" : ""}` });
    if (boyut === "satir") {
      k.append(el("span", { class: "g360-satir-kaynak", text: o.k.ad }), baslikBaglanti(o, k, "g360-satir-baslik"), el("span", { class: "g360-satir-zaman", text: goreceZaman(o.oge.tarih) }), eylemler(o, k));
      return k;
    }
    if (sira) k.append(el("span", { class: "g360-sira", text: String(sira) }));
    k.append(kunye(o), baslikBaglanti(o, k, boyut === "lead" ? "g360-kart-baslik g360-kart-baslik--lead" : "g360-kart-baslik"));
    if (o.oge.ozet && boyut !== "kucuk") k.append(el("p", { class: "g360-ozet", text: o.oge.ozet }));
    k.append(el("div", { class: "g360-kart-alt" }, meta(o), eylemler(o, k)));
    return k;
  }
  const bos = (baslik, aciklama, dugme) => el("div", { class: "g360-bos" }, el("p", { class: "g360-bos-baslik", text: baslik }), el("p", { class: "muted", text: aciklama }), dugme || null);
  const bolumBasligi = (metin, alt) => el("h3", { class: "g360-bolum" }, el("span", { text: metin }), alt ? el("small", { class: "muted", text: alt }) : null);

  /* ---------- görünümler ---------- */
  function okumaPlani(dengeli) {
    const secilen = [], sayi = new Map(), kat = new Map(); let toplam = 0;
    const havuzGen = dengeli.filter((o) => o.oge.tarih && !depo.okunduMu(o.h));
    for (let tur = 0; tur < 3 && toplam < 10; tur += 1) {
      for (const o of havuzGen) {
        if (toplam >= 10 || secilen.includes(o)) continue;
        if ((sayi.get(o.k.id) || 0) >= 1 + (tur > 1 ? 1 : 0) || (kat.get(o.k.kat) || 0) > tur + 1) continue;
        const dk = okumaSuresiDk(o.oge, o.k.kat).dk;
        if (toplam + dk > 12 && secilen.length) continue;
        secilen.push(o); sayi.set(o.k.id, (sayi.get(o.k.id) || 0) + 1); kat.set(o.k.kat, (kat.get(o.k.kat) || 0) + 1); toplam += dk;
      }
    }
    return { secilen, toplam };
  }

  function mansetCiz(liste) {
    const dengeli = dengele(liste), taze = liste.slice().sort((a, b) => zamanDeger(b) - zamanDeger(a));
    const kullanilan = new Set(), al = (o) => { if (o) kullanilan.add(o.h); return o; };
    const lead = al(taze.slice(0, 40).find((o) => (o.oge.ozet || "").length > 80) || taze[0]);
    const ikinci = [];
    for (const o of dengeli) { if (ikinci.length >= 2) break; if (kullanilan.has(o.h) || o.k.id === lead.k.id) continue; ikinci.push(al(o)); }
    const plan = okumaPlani(dengeli);
    const yanSutun = el("aside", { class: "g360-yan", "aria-label": "10 dakikalık okuma planı" },
      bolumBasligi("10 dakikalık okuma", `${plan.secilen.length} seçki · ~${plan.toplam} dk`),
      el("ol", { class: "g360-plan" }, plan.secilen.map((o, i) => { const li = el("li", { class: `g360-plan-oge${depo.okunduMu(o.h) ? " okundu" : ""}` }); const k = el("span", { class: "g360-plan-kaynak", text: o.k.ad }); li.append(k, baslikBaglanti(o, li, "g360-plan-baslik"), el("span", { class: "g360-plan-dk", text: `${okumaSuresiDk(o.oge, o.k.kat).kesin ? "" : "~"}${okumaSuresiDk(o.oge, o.k.kat).dk} dk` })); return li; })));
    const parcalar = [el("div", { class: "g360-ust" },
      el("div", { class: "g360-ana" }, kart(lead, "lead"), el("div", { class: "g360-ikili" }, ikinci.map((o) => kart(o, "orta")))), yanSutun)];

    /* son gelişmeler şeridi (kaynak başına 1) */
    const son = sinirla(taze.filter((o) => !kullanilan.has(o.h)), 8, 1);
    if (son.length) parcalar.push(el("section", { class: "g360-serit", "aria-label": "Son gelişmeler" }, el("span", { class: "g360-serit-etiket", text: "SON GELİŞMELER" }), el("div", { class: "g360-serit-liste" }, son.map((o) => kart(o, "satir")))));

    if (d.sekme === "ozet") {
      for (const id of BOLUMLER) {
        const s = SEKMELER.find((x) => x.id === id);
        const oge = sinirla(dengeli.filter((o) => s.kategoriler.includes(o.k.kat) && !kullanilan.has(o.h)), 7, 2);
        if (!oge.length) continue;
        const [bas, ...digerleri] = oge; oge.forEach(al);
        parcalar.push(el("section", { class: "g360-kisim" }, bolumBasligi(`${s.ikon} ${s.ad}`, `${oge.length} başlık`),
          el("div", { class: "g360-kisim-izgara" }, el("div", { class: "g360-kisim-bas" }, kart(bas, "orta")), el("div", { class: "g360-kisim-liste" }, digerleri.map((o) => kart(o, "satir"))))));
      }
    } else {
      const kalan = dengeli.filter((o) => !kullanilan.has(o.h));
      if (kalan.length) {
        const goster = kalan.slice(0, d.sayfa * SAYFA);
        parcalar.push(el("section", { class: "g360-kisim" }, bolumBasligi("Diğer başlıklar", `${kalan.length} haber`), el("div", { class: "g360-sutunlar" }, goster.map((o) => kart(o, "kucuk")))));
        if (kalan.length > goster.length) parcalar.push(dahaFazla());
      }
    }
    icerik.replaceChildren(...parcalar);
  }

  function dahaFazla() { return el("p", { class: "g360-daha" }, el("button", { type: "button", class: "g360-btn", text: "Daha fazla göster", on: { click: () => { d.sayfa += 1; ciz(); } } })); }

  function akisCiz(liste) {
    const dengeli = dengele(liste);
    const sayim = new Map(); for (const o of liste) sayim.set(o.k.id, (sayim.get(o.k.id) || 0) + 1);
    const yanlar = el("div", { class: "g360-cipler", role: "group", "aria-label": "Kaynağa göre süz" },
      el("button", { type: "button", class: `g360-cip${d.kaynak ? "" : " aktif"}`, text: "Tüm kaynaklar", on: { click: () => { d.kaynak = ""; d.sayfa = 1; ciz(); } } }),
      [...sayim.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([id, n]) => el("button", { type: "button", class: `g360-cip${d.kaynak === id ? " aktif" : ""}`, text: `${kaynakAd(id)} · ${n}`, on: { click: () => { d.kaynak = id; d.sayfa = 1; ciz(); } } })));
    const goster = dengeli.slice(0, d.sayfa * SAYFA);
    icerik.replaceChildren(yanlar, bolumBasligi("Akış", `${dengeli.length} haber · kaynaklar arası dengeli sıra`),
      el("div", { class: "g360-akis" }, goster.map((o, i) => kart(o, "orta", i + 1))), ...(dengeli.length > goster.length ? [dahaFazla()] : []));
  }

  /** Kaynağın ana sayfası (katalogdaki site alanı; özel kaynakta RSS adresinin kökü). */
  function anaSayfa(k) {
    const site = String(k.site || "").trim();
    if (site) return guvenliBaglanti(/^https?:\/\//i.test(site) ? site : `https://${site}`);
    try { return k.rss ? guvenliBaglanti(new URL(k.rss).origin) : null; } catch { return null; }
  }
  function kaynaklarCiz() {
    const kategoriler = SEKMELER.find((s) => s.id === d.sekme)?.kategoriler || null, q = normalizeEt(d.ara);
    const kartlar = [];
    for (const k of aktif()) {
      if (kategoriler && !kategoriler.includes(k.kat)) continue;
      if (d.bolge && k.bolge !== d.bolge) continue;
      if (d.kaynak && k.id !== d.kaynak) continue;
      const kayit = veri.get(k.id);
      const liste = kayit?.ok ? havuz(true).filter((o) => o.k.id === k.id).sort((a, b) => zamanDeger(b) - zamanDeger(a)) : [];
      if (q && !liste.length) continue;
      kartlar.push({ k, kayit, liste });
    }
    kartlar.sort((a, b) => (b.liste[0] ? zamanDeger(b.liste[0]) : -1) - (a.liste[0] ? zamanDeger(a.liste[0]) : -1));
    const sutunlar = kartlar.map(({ k, kayit, liste }) => {
      const kutu = el("section", { class: "g360-sutun" });
      const ana = anaSayfa(k), ad = el(ana ? "a" : "span", { class: "g360-sutun-ad", text: k.ad });
      if (ana) { ad.setAttribute("href", ana); ad.setAttribute("target", "_blank"); ad.setAttribute("rel", "noopener noreferrer"); ad.setAttribute("title", `${k.ad} ana sayfasını yeni sekmede aç`); }
      const ust = el("header", { class: "g360-sutun-ust" }, el("h4", {}, ad), kayit?.ok ? rozet(kayit) : el("span", { class: "g360-rozet g360-rozet--hata", text: kayit ? "Alınamadı" : "Bekliyor" }));
      const ic = el("div", { class: "g360-sutun-liste" });
      let acik = false;
      const doldur = () => {
        if (!kayit) { ic.replaceChildren(el("p", { class: "muted", text: "Henüz yüklenmedi." })); return; }
        if (!kayit.ok) { ic.replaceChildren(el("p", { class: "muted", text: nedenMetni(kayit.neden) })); return; }
        if (!liste.length) { ic.replaceChildren(el("p", { class: "muted", text: "Bu aralıkta haber yok." })); return; }
        const goster = liste.slice(0, acik ? 20 : 5);
        ic.replaceChildren(...goster.map((o) => kart(o, "satir")), ...(liste.length > 5 ? [el("button", { type: "button", class: "g360-btn g360-sutun-daha", text: acik ? "Daha az" : `+${Math.min(liste.length, 20) - 5} haber daha`, on: { click: () => { acik = !acik; doldur(); } } })] : []));
      };
      doldur();
      kutu.append(ust, ic);
      return kutu;
    });
    icerik.replaceChildren(bolumBasligi("Kaynak panosu", `${kartlar.length} kaynak · en yeni yayın yapan üstte`), sutunlar.length ? el("div", { class: "g360-pano" }, sutunlar) : bos("Gösterilecek kaynak yok", "Filtreleri gevşet ya da kaynak ekle."));
  }

  function yerimleriCiz() {
    const liste = depo.yerimleri;
    icerik.replaceChildren(bolumBasligi("Okuma listem", `${liste.length}${depo.kota.yerimi_azami > 0 ? `/${depo.kota.yerimi_azami}` : ""}`),
      liste.length ? el("ul", { class: "g360-kayit-liste" }, liste.map((y) => {
        const href = guvenliBaglanti(y.u);
        const a = el(href ? "a" : "span", { class: "g360-kart-baslik", text: y.b || "(başlıksız)" });
        if (href) { a.setAttribute("href", href); a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener noreferrer"); }
        return el("li", { class: "g360-kayit" }, el("span", { class: "g360-kayit-metin" }, a, el("small", { class: "muted", text: `${y.s || kaynakAd(y.k)} · ${goreceZaman(y.z * 60000)}` })),
          el("button", { type: "button", class: "g360-ikon-btn", "aria-label": "Listeden çıkar", title: "Listeden çıkar", text: "✕", on: { click: () => { depo.yerimleriniSil(y.h); listeBtnGuncelle(); yerimleriCiz(); } } }));
      })) : bos("Okuma listen boş", "Bir yazının yanındaki 🔖 simgesiyle buraya ekleyebilirsin."));
  }

  /* ---------- çizim ---------- */
  function sekmeleriCiz() {
    sekmeBar.replaceChildren(...SEKMELER.map((s) => el("button", { type: "button", role: "tab", class: `g360-sekme${s.id === d.sekme ? " aktif" : ""}`, "aria-selected": String(s.id === d.sekme),
      on: { click: () => { d.sekme = s.id; d.sayfa = 1; d.kaynak = ""; kaydet(); d.yerimler = false; ciz(); } } }, el("span", { "aria-hidden": "true", text: s.ikon }), el("span", { text: s.ad }))));
    const dugmeler = (kutu, liste, secili_, sec) => kutu.replaceChildren(...liste.map(([id, ad]) => el("button", { type: "button", class: `g360-aralik-btn${id === secili_ ? " aktif" : ""}`, "aria-pressed": String(id === secili_), text: ad, on: { click: () => sec(id) } })));
    dugmeler(aralikKutu, ARALIKLAR.map((a, i) => [i, a.ad]), d.aralik, (i) => { d.aralik = i; d.sayfa = 1; kaydet(); ciz(); });      // tek çekimde 30 günün tamamı gelir: aralık değişince yeniden çekim gerekmez
    dugmeler(gorunumKutu, GORUNUMLER, d.gorunum, (id) => { d.gorunum = id; d.sayfa = 1; d.yerimler = false; kaydet(); ciz(); });
  }
  function listeBtnGuncelle() { listeBtn.textContent = d.yerimler ? "← Haberlere dön" : `🔖 Okuma listesi (${depo.yerimleri.length})`; }
  function durumuCiz() {
    const ak = aktif(), kayitlar = ak.map((k) => [k, veri.get(k.id)]);
    const tamam = kayitlar.filter(([, r]) => r?.ok), hata = kayitlar.filter(([, r]) => r && !r.ok), bayat = tamam.filter(([, r]) => r.bayat);
    const sayi = (ad) => tamam.filter(([, r]) => r.kaynak === ad).length;
    const google = sayi("google_yedek"), bing = sayi("bing_yedek"), vekil = sayi("vekil"), orijinal = tamam.length - google - bing - vekil;
    const bekleyen = kayitlar.filter(([, r]) => !r).length;
    const ozet = `${ak.length} kaynak · ${orijinal} orijinal RSS · ${google + bing + vekil} yedek yolla${bayat.length ? ` · ${bayat.length} eski kopya` : ""} · ${hata.length} alınamadı${bekleyen ? ` · ${bekleyen} bekliyor` : ""}`;
    durumPili.textContent = yukleniyor ? yuklemeMetni() : "";
    durumPili.hidden = !yukleniyor;
    durumPili.className = "g360-pil g360-pil--mesgul";
    sonCekimOzeti = sonYukleme ? `${tamam.length}/${ak.length} kaynak hazır${hata.length ? ` · ${hata.length} kaynak alınamadı` : ""}${sonSureMs ? ` · ${sn(sonSureMs)} sürdü` : ""}` : "";
    sonCekimUyari = Boolean(sonYukleme && hata.length);
    zorlaBtn.disabled = yukleniyor;
    durumKutu.replaceChildren(el("summary", { text: `Kaynak durumu · ${ozet}` }),
      el("p", { class: "g360-not", text: `Her kaynak için sırayla: orijinal RSS → Google News → Bing News → okuma vekili denenir (biri çalışınca durur; yedek yolu rozetle gösterilir). Sonuç Supabase'de hesabına kopyalanır: başka cihazdan girince Worker'a gitmeden aynı haberler görünür; yalnızca bayat (${BAYAT_OTOMATIK_MS / 60000} dk+) ya da eksik kaynaklar yeniden çekilir. Google: ${google} · Bing: ${bing} · vekil: ${vekil}.` }),
      hata.length ? el("ul", { class: "g360-hata-liste" }, hata.map(([k, r]) => el("li", {}, el("strong", { text: k.ad }), el("span", { class: "muted", text: ` — ${nedenMetni(r.neden)}` })))) : null,
      bayat.length ? el("p", { class: "g360-not", text: `Eski kopya gösterilenler (yenileme başarısız): ${bayat.map(([k]) => k.ad).join(", ")}` }) : null);
  }
  function ciz() {
    sekmeleriCiz(); durumuCiz(); listeBtnGuncelle(); sonCekimCiz(); kaynakFiltresiniCiz();
    gizleBtn.setAttribute("aria-pressed", String(d.gizle)); gizleBtn.classList.toggle("aktif", d.gizle);
    adSatiri.textContent = new Date().toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    uyari.hidden = !uyari.textContent;
    if (depo.durum.hata && !uyari.textContent) bildir(depo.durum.hata);
    ozelSerit.hidden = d.sekme !== "ozel" || d.yerimler; if (!ozelSerit.hidden) ozelSeritCiz();
    if (d.yerimler) { yerimleriCiz(); return; }
    if (!aktif().length) { icerik.replaceChildren(bos("Hiç kaynak seçili değil", "Kaynaklar & Verilerim panelinden kaynak aç.", el("button", { type: "button", class: "g360-btn g360-btn--birincil", text: "Kaynakları aç", on: { click: () => { d.panel = true; panelGoster(); } } }))); return; }
    if (!veri.size) { icerik.replaceChildren(bos(yukleniyor ? "Haberler getiriliyor…" : "Haber yok", yukleniyor ? "Kaynaklar birkaç parça hâlinde aynı anda getiriliyor; günlük hakkından yalnızca 1 düşer. Başka sekmeye geçebilirsin, yükleme arka planda sürer." : "Henüz haber getirilmedi. Yukarıdaki “Haberleri getir” düğmesine basınca kaynaklar çekilir (sayfa açılınca kendiliğinden çekilmez).")); return; }
    if (d.gorunum === "kaynaklar") { kaynaklarCiz(); return; }
    const liste = havuz();

    if (!liste.length) { icerik.replaceChildren(bos("Bu filtrelerle haber bulunamadı", yukleniyor ? "Kaynaklar hâlâ getiriliyor…" : "Aralığı genişlet, aramayı temizle ya da başka kaynaklar aç.")); return; }
    if (d.gorunum === "akis") akisCiz(liste); else mansetCiz(liste);
  }
  /** "Özel Listem" sekmesinin tepesinde: özel kaynaklar + her birinin yanında KALDIR düğmesi (listeden ve veritabanından silinir). */
  function ozelSeritCiz() {
    const liste = depo.ozel;
    const kaldir = (o) => {
      if (!window.confirm(`“${o.ad}” özel kaynağı tamamen kaldırılsın mı? (Kaynaklar & Verilerim › Verilerim’den süre içinde geri alınamaz; gerekirse yeniden eklersin.)`)) return;
      secili.delete(o.id); veri.delete(o.id); if (d.kaynak === o.id) d.kaynak = "";
      depo.ozelYaz(depo.ozel.filter((x) => x.id !== o.id)); kaydet();
      if (sonYukleme) { clearTimeout(kopyaZ); kopyaZ = setTimeout(() => akisKopyasiniYaz(), 2500); }
      ciz();
    };
    ozelSerit.replaceChildren(
      el("div", { class: "g360-ozel-ust" }, el("strong", { text: `Özel kaynaklarım (${liste.length}${depo.kota.ozel_azami > 0 ? `/${depo.kota.ozel_azami}` : ""})` }),
        el("button", { type: "button", class: "g360-btn", text: "+ Kaynak ekle", on: { click: () => { d.panel = true; panelGoster(); panel.sekmeAc?.("ekle"); panelKutu.scrollIntoView?.({ block: "nearest" }); } } })),
      liste.length
        ? el("ul", { class: "g360-ozel-liste" }, liste.map((o) => el("li", { class: "g360-ozel-oge" },
            el("button", { type: "button", class: `g360-cip${d.kaynak === o.id ? " aktif" : ""}`, title: "Yalnızca bu kaynağı göster", text: o.ad, on: { click: () => { d.kaynak = d.kaynak === o.id ? "" : o.id; d.sayfa = 1; ciz(); } } }),
            el("button", { type: "button", class: "g360-ikon-btn", "aria-label": `${o.ad} kaynağını kaldır`, title: "Bu özel kaynağı kaldır", text: "🗑", on: { click: () => kaldir(o) } }))))
        : el("p", { class: "muted", text: "Henüz özel kaynak yok. “+ Kaynak ekle” ile bir site ya da RSS adresi ekleyebilirsin." }));
  }

  /** Kaynak filtresi: datalist yalnızca bu sekme/bölgedeki AÇIK kaynakları önerir; yazılan ad (ya da ad parçası) bir kaynakla eşleşince süzer. */
  function kaynakFiltresiniCiz() {
    const kategoriler = SEKMELER.find((x) => x.id === d.sekme)?.kategoriler || null;
    const adaylar = aktif().filter((k) => (!kategoriler || kategoriler.includes(k.kat)) && (!d.bolge || k.bolge === d.bolge)).sort((a, b) => a.ad.localeCompare(b.ad, "tr"));
    kaynakListe.replaceChildren(...adaylar.map((k) => el("option", { value: k.ad })));
    if (document.activeElement !== kaynakGirdi) kaynakGirdi.value = d.kaynak ? kaynakAd(d.kaynak) : "";
    kaynakGirdi.classList.toggle("g360-girdi--aktif", !!d.kaynak);
  }
  function kaynakSec(deger) {
    const q = normalizeEt(deger.trim());
    if (!q) { if (d.kaynak) { d.kaynak = ""; d.sayfa = 1; ciz(); } return; }
    const tam = aktif().find((k) => normalizeEt(k.ad) === q);
    const parca = tam || (() => { const l = aktif().filter((k) => normalizeEt(k.ad).includes(q)); return l.length === 1 ? l[0] : null; })();
    if (parca && parca.id !== d.kaynak) { d.kaynak = parca.id; d.sayfa = 1; ciz(); }
  }
  function panelGoster() { panelKutu.hidden = !d.panel; panelBtn.setAttribute("aria-expanded", String(d.panel)); if (d.panel) panel.ciz(); }

  /* ---------- son çekim kopyası (Supabase, cihazlar arası) ---------- */
  const BAYAT_OTOMATIK_MS = 30 * 60 * 1000, BAYAT_ELLE_MS = 5 * 60 * 1000, BASARISIZ_BEKLEME_MS = 2 * 60 * 1000;
  const SAKLA_OGE = 15;                                  // kaynak başına saklanan en yeni haber sayısı (kopya küçük kalsın)
  const sikistir = (r) => r.ok
    ? { t: Math.floor(r.t / 1000), k: r.kaynak || "orijinal", g: r.pencereGun || 7, o: [...r.ogeler].sort((a, b) => (b.tarih || 0) - (a.tarih || 0)).slice(0, SAKLA_OGE).map((e) => ({ b: String(e.baslik || "").slice(0, 200), l: String(e.link || "").slice(0, 300), o: String(e.ozet || "").slice(0, 180), t: e.tarih ? Math.floor(e.tarih / 60000) : 0, y: String(e.yazar || "").slice(0, 40), p: String(e.yayinci || "").slice(0, 40), w: e.kelime | 0 })) }
    : { t: Math.floor(r.t / 1000), n: r.neden || "bilinmiyor" };
  const genislet = (e) => (e && Array.isArray(e.o))
    ? { ok: true, t: e.t * 1000, kaynak: e.k, edge: null, pencereGun: e.g, ogeler: e.o.map((x) => ({ baslik: x.b, link: x.l, ozet: x.o, tarih: x.t ? x.t * 60000 : 0, yazar: x.y, yayinci: x.p, kelime: x.w })) }
    : { ok: false, t: (e?.t || 0) * 1000, neden: e?.n || "bilinmiyor" };
  async function akisKopyasiniYaz() {
    const nesne = {};
    for (const [id, r] of veri) if (secili.has(id) && r) nesne[id] = sikistir(r.bayat ? { ...r, ok: true } : r);
    await depo.akisYaz(sonYukleme || Date.now(), nesne);
  }
  async function akisKopyasiniOku() {
    const kopya = await depo.akisOku();
    if (!kopya) return;
    for (const [id, e] of Object.entries(kopya.kaynaklar)) if (secili.has(id)) veri.set(id, genislet(e));
    sonYukleme = kopya.sonCekim || 0;
  }

  /** Hangi kaynaklar yeniden çekilmeli? Taze kopyası olanlar Worker'a HİÇ gönderilmez (kota korunur). */
  function bayatlar(mod) {
    const pencereGun = pencereGunu("30d"), simdi = Date.now();
    const sinir = mod === "elle" ? BAYAT_ELLE_MS : BAYAT_OTOMATIK_MS;
    return aktif().filter((k) => {
      if (mod === "zorla") return true;
      const r = veri.get(k.id);
      if (!r) return true;
      if (!r.ok) return simdi - r.t > BASARISIZ_BEKLEME_MS;
      return (r.pencereGun || 0) < pencereGun || simdi - r.t > sinir;
    });
  }

  /* ---------- yükleme ---------- */
  async function yukle(mod = "otomatik") {
    if (yukleniyor) return;
    if (mod === "elle" && Date.now() - sonIstekZamani < YENILE_BEKLEME_MS) { bildir("Az önce denendi; kota için birkaç saniye bekle."); return; }
    const ak = aktif();
    if (!ak.length) { ciz(); return; }
    const hedef = bayatlar(mod);
    yenilemeGerekli = false; yenileBtn.textContent = YENILE_ETIKET; bildir(depo.durum.hata || "");
    if (!hedef.length) {
      bildir(mod === "elle" ? `Tüm kaynaklar güncel (en eski kopya ${tamTarihSaniye(Math.min(...ak.map((k) => veri.get(k.id)?.t || Date.now())))}) — Worker isteği harcanmadı. Hepsini sıfırdan çekmek için “Hepsini baştan çek”.` : "");
      sonIstek = 0; ciz(); return;
    }
    yukleniyor = true; yenileBtn.disabled = true; yenileBtn.textContent = "⟳ Getiriliyor…"; sonIstekZamani = Date.now();
    arkaPlan(true); asamaDurum = null; kotaOnce = sonKullanilan; sonKota = null;
    clearInterval(sayacZ); sayacZ = setInterval(() => { durumPili.textContent = yuklemeMetni(); }, 1000);
    kontrol?.abort(); kontrol = new AbortController();
    const tavan = setTimeout(() => kontrol.abort(), YUKLEME_TAVAN_MS);        // hiçbir şey sonsuza kadar "getiriliyor" göstermesin
    ciz();
    let basarili = false;
    try {
      const jeton = (await supabase.auth.getSession()).data?.session?.access_token;
      const pencere = "30d";                                                    // her çekimde 30 günün tamamı gelir; Bugün/3/7 gün yalnızca süzgeçtir
      const { sonuc, istek, sureMs } = await kaynaklariYukle(hedef, { pencere, jeton, sinyal: kontrol.signal, asama: (a) => { asamaDurum = a; durumPili.textContent = yuklemeMetni(); }, ilerleme: (id, kayit) => { veri.set(id, birlestir(veri.get(id), kayit)); ilerlemeZ = ilerlemeZ || setTimeout(() => { ilerlemeZ = null; ciz(); }, 400); } });
      for (const id of [...veri.keys()]) if (!secili.has(id)) veri.delete(id);
      for (const [id, kayit] of sonuc) veri.set(id, birlestir(veri.get(id), kayit));
      sonIstek = istek; sonSureMs = sureMs;
      basarili = [...sonuc.values()].some((r) => r.ok);
      if (basarili) sonYukleme = Date.now();
      const hep = [...sonuc.values()];
      if (hep.length && hep.every((r) => !r.ok)) bildir(nedenMetni(hep[0].neden));
    } catch (h) { bildir(kontrol.signal.aborted ? "Haberler zamanında getirilemedi; ağ yavaş olabilir. Bir süre sonra tekrar dene." : `Haberler getirilemedi: ${String(h?.message || h).slice(0, 140)}`); }
    finally {
      clearTimeout(tavan); clearInterval(sayacZ); sayacZ = null; asamaDurum = null;
      yukleniyor = false; yenileBtn.disabled = false; yenileBtn.textContent = YENILE_ETIKET; arkaPlan(false); ciz(); kullanimYukle();
    }
    // Supabase'e kopya yazımı ARKA PLANDA: yavaş/askıdaki bir yazma "getiriliyor" durumunu asla tutmaz.
    if (basarili) akisKopyasiniYaz().catch(() => {});
  }
  /** Yeni çekim başarısızsa ve eski başarılı kopya varsa eskisini TUTAR (bayat işaretiyle): haber kaybolmaz. */
  function birlestir(eski, yeni) { return !yeni.ok && eski?.ok ? { ...eski, bayat: true, yenilemeNeden: yeni.neden } : yeni; }

  /* ---------- olaylar ---------- */
  let araZ = null;
  araGirdi.addEventListener("input", () => { clearTimeout(araZ); araZ = setTimeout(() => { d.ara = araGirdi.value; d.sayfa = 1; ciz(); }, 200); });
  kaynakGirdi.addEventListener("input", () => kaynakSec(kaynakGirdi.value));
  kaynakGirdi.addEventListener("change", () => { kaynakSec(kaynakGirdi.value); kaynakFiltresiniCiz(); });
  bolgeSecim.value = d.bolge;
  bolgeSecim.addEventListener("change", () => { d.bolge = bolgeSecim.value; d.sayfa = 1; kaydet(); ciz(); });
  yenileBtn.addEventListener("click", () => yukle(yenilemeGerekli ? "otomatik" : "elle"));
  listeBtn.addEventListener("click", () => { d.yerimler = !d.yerimler; ciz(); });
  gizleBtn.addEventListener("click", () => { d.gizle = !d.gizle; d.sayfa = 1; kaydet(); ciz(); });
  panelBtn.addEventListener("click", () => { d.panel = !d.panel; panelGoster(); });

  /* Worker istek sayacım (UTC günü): son işlemdeki istek + bugünkü toplam + KALAN; hangi kural geçerli (genel kota / kişiye özel / sahip). 0179/0180 yoksa satır gizli. */
  const KURAL_ETIKET = { genel: "genel kural", kisi: "sana özel sınır" };
  async function kullanimYukle() {
    try {
      const { data, error } = await supabase.rpc("gundem_istek_durumum");
      if (error || !data || typeof data !== "object" || Array.isArray(data)) { kullanimSatiri.hidden = true; return; }
      const n = Number(data.kullanilan) || 0, sinir = Number(data.sinir) || 0;
      if (kotaOnce !== null && sonKota === null) sonKota = Math.max(0, n - kotaOnce);
      sonKullanilan = n;
      const kalan = sinir > 0 ? Math.max(sinir - n, 0) : null;
      kullanimSatiri.textContent = kalan === null
        ? `Bugün ${n} kez haber getirdin · günlük sınırın yok`
        : kalan === 0 ? `Bugünkü çekim hakkın bitti (${n}/${sinir}). Türkiye saatiyle 03:00'te yenilenir.`
          : `Kalan çekim hakkın: ${kalan} / ${sinir} (bugün ${n} kullanıldı · ${KURAL_ETIKET[data.kaynak] || "günlük sınır"} · TR 03:00'te yenilenir)`;
      kullanimSatiri.title = sonIstek > 0 ? `Son çekim ${sonKota ?? 1} hak harcadı (${sonIstek} parça paralel gönderildi).` : "Her “Haberleri getir” 1 hak harcar. Gün, UTC saatine göre başlar.";
      kullanimSatiri.classList.toggle("g360-kullanim--dolu", kalan === 0);
      kullanimSatiri.hidden = false;
    } catch { kullanimSatiri.hidden = true; }
  }

  /* son çekim: yalnızca tarih ve saat (geçen süre yazılmaz); her çizimde güncellenir */
  function sonCekimCiz() {
    sonCekimSatiri.textContent = sonYukleme ? `Son güncelleme: ${tamTarih(sonYukleme)}${sonCekimOzeti ? ` · ${sonCekimOzeti}` : ""}` : "Henüz haber getirilmedi";
    sonCekimSatiri.classList.toggle("g360-son-cekim--uyari", sonCekimUyari);
  }

  /* Sekmeye dönülünce "hazır" noktası kalkar (menü bağlantısına tıklanınca ya da görünüm açılınca) */
  try { new MutationObserver(() => { if (kok.closest(".dash-view")?.hidden === false) document.querySelector('#dash-nav a[data-view-id="tool-gundem360"]')?.classList.remove("g360-nav-hazir"); }).observe(kok.closest(".dash-view") || document.body, { attributes: true, attributeFilter: ["hidden"] }); } catch { /* yok say */ }
  ciz();
  kullanimYukle();
  await akisKopyasiniOku();               // başka cihazda çekilmiş kopya varsa hemen göster (Worker isteği YOK)
  sonCekimCiz(); ciz();
  /* Sayfa açılınca Worker'a GİTMEZ: kullanıcı "Haberleri getir"e basınca çekilir (kota yalnızca o zaman harcanır). */
  sonCekimCiz();
}
