/**
 * assets/js/gundem/arayuz.js — Gündem 360 arayüzü (editoryal bülten görünümü).
 * CSP/GÜVENLİK: innerHTML / outerHTML / insertAdjacentHTML / document.write KULLANILMAZ. Dışarıdan gelen her metin yalnızca textContent
 * ya da setAttribute ile (bağlantılar guvenliBaglanti() süzgecinden geçerek) basılır. Satır içi stil/olay yok; görünüm assets/css/gundem.css.
 * Veri: sunucuda/veritabanında DEPOLANMAZ. Seçimler, okundu işaretleri, okuma listesi ve önbellek kullanıcının tarayıcısındadır (depo.js).
 */
import { KATALOG, KATEGORILER, BOLGELER, SEKMELER, varsayilanKaynaklar } from "./katalog.js";
import { okumaSuresiDk, normalizeEt, guvenliBaglanti, kisaHash } from "./ayristir.js";
import { depoAc } from "./depo.js";
import { kaynaklariYukle, kesifEt, workerSaglik, nedenMetni } from "./getir.js";

const ARALIKLAR = [
  { deger: 0, ad: "Bugün", pencere: "1d" },
  { deger: 3, ad: "Son 3 Gün", pencere: "3d" },
  { deger: 7, ad: "Son 7 Gün", pencere: "7d" },
  { deger: 30, ad: "Son 30 Gün", pencere: "30d" },
];
const SAYFA_BOYUTU = 30;
const OZEL_AZAMI = 40;
const OZET_HEDEF_DK = 10;
const ZORLA_YENILE_BEKLEME_MS = 60 * 1000;

/* ---------------------------------------------------------------- küçük DOM yardımcıları (güvenli) */
function el(etiket, oz = {}, ...cocuklar) {
  const n = document.createElement(etiket);
  for (const [k, v] of Object.entries(oz)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else n.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of cocuklar.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
}
const rtf = new Intl.RelativeTimeFormat("tr", { numeric: "auto" });
function goreceZaman(t) {
  if (!t) return "tarih yok";
  const sn = (t - Date.now()) / 1000, a = Math.abs(sn);
  if (a < 3600) return rtf.format(Math.round(sn / 60), "minute");
  if (a < 86400) return rtf.format(Math.round(sn / 3600), "hour");
  if (a < 86400 * 30) return rtf.format(Math.round(sn / 86400), "day");
  return new Date(t).toLocaleDateString("tr-TR");
}
const tamTarih = (t) => (t ? new Date(t).toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short" }) : "");
const gunBasi = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const dkMetni = (dk, kesin) => `${kesin ? "" : "~"}${dk} dk`;
function kopya(o) { return JSON.parse(JSON.stringify(o)); }

/* ---------------------------------------------------------------- ana kurulum */
export async function gundemKur(kok, { supabase, oturum }) {
  const uid = oturum?.user?.id || "anon";
  const depo = await depoAc(uid);
  const jetonAl = async () => (await supabase.auth.getSession()).data?.session?.access_token || null;   // her çağrıda taze jeton (süre dolumu yenilenmiş olur)

  const VARSAYILAN = { secili: varsayilanKaynaklar(), ozel: [], sekme: "ozet", aralik: 3, bolge: "", ara: "", okunduGizle: false, gorunum: "akis" };
  const t = depo.tercihOku(VARSAYILAN);
  if (!Array.isArray(t.secili)) t.secili = VARSAYILAN.secili;
  if (!Array.isArray(t.ozel)) t.ozel = [];
  t.ozel = t.ozel.filter((o) => o && typeof o.id === "string" && typeof o.ad === "string").slice(0, OZEL_AZAMI);
  if (!SEKMELER.some((s) => s.id === t.sekme)) t.sekme = "ozet";
  if (!ARALIKLAR.some((a) => a.deger === t.aralik)) t.aralik = 3;
  let kaydetZamani = 0;
  const tercihKaydet = () => { clearTimeout(kaydetZamani); kaydetZamani = setTimeout(() => depo.tercihYaz(t), 250); };

  const veri = new Map();          // kaynakId → son sonuç
  let iptal = null;                // süren yüklemenin AbortController'ı
  let sayfa = 1;
  let sonZorla = 0;
  let yukleniyor = false;
  let ilerlemeZamani = 0;

  const tumKaynaklar = () => [...KATALOG, ...t.ozel.map((o) => ({ ...o, kat: "ozel", vars: false }))];
  const secili = () => new Set([...t.secili, ...t.ozel.map((o) => o.id)]);
  const sekmeKaynaklari = () => {
    const s = SEKMELER.find((x) => x.id === t.sekme) || SEKMELER[0];
    const acik = secili();
    return tumKaynaklar().filter((k) => acik.has(k.id) && (!s.kategoriler || s.kategoriler.includes(k.kat)));
  };

  /* ---------- iskelet ---------- */
  const workerPil = el("span", { class: "g360-pil g360-pil--yok", text: "Worker: henüz kullanılmadı" });
  const baslik = el("header", { class: "g360-baslik" },
    el("p", { class: "g360-kicker", text: "GÜNDEM 360 · KÜRESEL STRATEJİ İSTİHBARATI" }),
    el("h2", { class: "g360-h", text: "Bugünün gündemi, tek bakışta" }),
    el("p", { class: "g360-tarih", text: new Date().toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) }),
    el("p", { class: "g360-not", text: "Haberler hiçbir sunucuda saklanmaz; yalnızca bu tarayıcıda geçici önbelleğe alınır. Kartlardaki rozet, içeriğin kaynağın kendi RSS'inden mi yoksa Google News yedeğinden mi geldiğini gösterir." }),
    workerPil);

  const sekmeSatiri = el("div", { class: "g360-sekmeler", role: "tablist", "aria-label": "Gündem görünümleri" });
  const aralikSatiri = el("div", { class: "g360-aralik", role: "group", "aria-label": "Tarih aralığı" });
  const araGirdi = el("input", { class: "g360-girdi", type: "search", placeholder: "Başlık, özet, kaynak veya bölge ara…", "aria-label": "Anahtar kelime veya bölge ara", maxlength: "80", autocomplete: "off" });
  const bolgeSecim = el("select", { class: "g360-girdi g360-secim", "aria-label": "Bölge süzgeci" }, el("option", { value: "", text: "Tüm bölgeler" }), ...Object.entries(BOLGELER).map(([k, ad]) => el("option", { value: k, text: ad })));
  const yenileBtn = el("button", { type: "button", class: "g360-btn g360-btn--birincil", text: "⟳ Yenile" });
  const listeBtn = el("button", { type: "button", class: "g360-btn", "aria-pressed": "false" });
  const okunduBtn = el("button", { type: "button", class: "g360-btn", "aria-pressed": "false", text: "Okunanları gizle" });
  const kaynakBtn = el("button", { type: "button", class: "g360-btn", "aria-expanded": "false", text: "⚙ Kaynaklarım" });
  const arac = el("div", { class: "g360-arac" },
    el("div", { class: "g360-arac-ust" }, aralikSatiri, araGirdi, bolgeSecim),
    el("div", { class: "g360-arac-alt" }, yenileBtn, listeBtn, okunduBtn, kaynakBtn));

  const bildirim = el("div", { class: "g360-bildirim", role: "status", "aria-live": "polite", hidden: true });
  const durumOzet = el("summary", { class: "g360-durum-ozet", text: "Kaynak durumu" });
  const durumGovde = el("div", { class: "g360-durum-govde" });
  const durum = el("details", { class: "g360-durum" }, durumOzet, durumGovde);
  const kaynakPaneli = el("section", { class: "g360-kaynak-paneli", "aria-label": "Kaynak kataloğu ve özel kaynaklar", hidden: true });
  const icerik = el("div", { class: "g360-icerik" });

  kok.replaceChildren(el("div", { class: "g360" }, baslik, sekmeSatiri, arac, bildirim, durum, kaynakPaneli, icerik));
  araGirdi.value = t.ara; bolgeSecim.value = t.bolge;

  /* ---------- bildirim ---------- */
  function bildir(metin, tur = "bilgi") {
    if (!metin) { bildirim.hidden = true; bildirim.replaceChildren(); return; }
    bildirim.className = `g360-bildirim g360-bildirim--${tur}`;
    bildirim.replaceChildren(document.createTextNode(metin));
    bildirim.hidden = false;
  }

  /* ---------- sekmeler / aralık ---------- */
  function sekmeleriCiz() {
    sekmeSatiri.replaceChildren(...SEKMELER.map((s) => {
      const b = el("button", { type: "button", role: "tab", class: `g360-sekme${t.sekme === s.id && t.gorunum === "akis" ? " aktif" : ""}`, "aria-selected": String(t.sekme === s.id && t.gorunum === "akis") }, el("span", { "aria-hidden": "true", text: s.ikon }), el("span", { text: s.ad }));
      b.addEventListener("click", () => { t.sekme = s.id; t.gorunum = "akis"; sayfa = 1; tercihKaydet(); hepsiniCiz(); yukle(false); });
      return b;
    }));
  }
  function aralikCiz() {
    aralikSatiri.replaceChildren(...ARALIKLAR.map((a) => {
      const b = el("button", { type: "button", class: `g360-aralik-btn${t.aralik === a.deger ? " aktif" : ""}`, "aria-pressed": String(t.aralik === a.deger), text: a.ad });
      b.addEventListener("click", () => { if (t.aralik === a.deger) return; t.aralik = a.deger; sayfa = 1; tercihKaydet(); aralikCiz(); yukle(false); });
      return b;
    }));
  }
  function dugmeleriGuncelle() {
    const n = depo.yerimleri().length;
    listeBtn.textContent = `🔖 Okuma listesi (${n})`;
    listeBtn.setAttribute("aria-pressed", String(t.gorunum === "liste"));
    listeBtn.classList.toggle("aktif", t.gorunum === "liste");
    okunduBtn.setAttribute("aria-pressed", String(t.okunduGizle));
    okunduBtn.classList.toggle("aktif", t.okunduGizle);
    kaynakBtn.setAttribute("aria-expanded", String(!kaynakPaneli.hidden));
    yenileBtn.disabled = yukleniyor;
    yenileBtn.textContent = yukleniyor ? "Yükleniyor…" : "⟳ Yenile";
  }

  /* ---------- öğe derleme ---------- */
  function ogeleriDerle() {
    const aralik = ARALIKLAR.find((a) => a.deger === t.aralik) || ARALIKLAR[1];
    const baslangic = aralik.deger === 0 ? gunBasi() : Date.now() - aralik.deger * 86400000;
    const q = normalizeEt(t.ara.trim());
    const bolgeAdlari = BOLGELER;
    const liste = [];
    for (const k of sekmeKaynaklari()) {
      const v = veri.get(k.id);
      if (!v || !v.ok) continue;
      if (t.bolge && k.bolge !== t.bolge) continue;
      const bolgeAd = bolgeAdlari[k.bolge] || "";
      for (const o of v.ogeler || []) {
        if (o.tarih && o.tarih < baslangic) continue;
        const id = kisaHash(`${k.id}|${o.link}`);
        const { dk, kesin } = okumaSuresiDk(o, k.kat);
        const kayit = { id, baslik: o.baslik, link: o.link, ozet: o.ozet, tarih: o.tarih, yazar: o.yazar, yayinci: o.yayinci, kaynakId: k.id, kaynakAd: k.ad, bolge: k.bolge, bolgeAd, kat: k.kat, rozet: v.kaynak, dk, kesin };
        if (q && !normalizeEt(`${o.baslik} ${o.ozet} ${k.ad} ${bolgeAd} ${o.yazar}`).includes(q)) continue;
        if (t.okunduGizle && depo.okunduMu(id)) continue;
        liste.push(kayit);
      }
    }
    liste.sort((a, b) => (b.tarih || 0) - (a.tarih || 0));
    const gorulen = new Set();   // aynı bağlantıyı iki kaynaktan gösterme
    return liste.filter((o) => (gorulen.has(o.link) ? false : (gorulen.add(o.link), true)));
  }

  /** "10 dakikalık okuma": kategoriler arası dengeli, kaynak başına ≤ 2, toplam tahmini süre ≈ 10 dk. */
  function gunOzeti(liste) {
    const simdi = Date.now();
    let havuz = liste.filter((o) => o.tarih && simdi - o.tarih < 36 * 3600 * 1000 && !depo.okunduMu(o.id));
    if (havuz.length < 8) havuz = liste.filter((o) => !depo.okunduMu(o.id)).slice(0, 120);
    const sira = ["genel", "ekonomi", "siyaset", "teknoloji", "thinktank", "ozel"];
    const kovalar = new Map(sira.map((k) => [k, havuz.filter((o) => o.kat === k)]));
    const secilen = [], kaynakSay = new Map();
    let toplam = 0, ilerledi = true;
    while (ilerledi && secilen.length < 14) {
      ilerledi = false;
      for (const k of sira) {
        const kova = kovalar.get(k);
        const i = kova.findIndex((o) => (kaynakSay.get(o.kaynakId) || 0) < 2 && (toplam + o.dk <= OZET_HEDEF_DK || secilen.length < 5));
        if (i < 0) continue;
        const [o] = kova.splice(i, 1);
        secilen.push(o); toplam += o.dk; kaynakSay.set(o.kaynakId, (kaynakSay.get(o.kaynakId) || 0) + 1); ilerledi = true;
        if (toplam >= OZET_HEDEF_DK && secilen.length >= 5) return { liste: secilen, toplam };
      }
    }
    return { liste: secilen, toplam };
  }

  /* ---------- kart ---------- */
  function rozetOlustur(rozet) {
    return rozet === "google_yedek"
      ? el("span", { class: "g360-rozet g360-rozet--yedek", title: "Kaynağın kendi RSS'i yanıt vermedi ya da yok: içerik Google News yedeğinden geldi.", text: "Google News Yedek" })
      : el("span", { class: "g360-rozet g360-rozet--orijinal", title: "İçerik kaynağın kendi orijinal RSS/Atom akışından geldi.", text: "Orijinal RSS" });
  }
  function kartCiz(o, { sira = 0, buyuk = false } = {}) {
    const okundu = depo.okunduMu(o.id), yerimli = depo.yerimiMi(o.id);
    const href = guvenliBaglanti(o.link);
    const baslikEl = href
      ? el("a", { class: "g360-kart-baslik", href, target: "_blank", rel: "noopener noreferrer", text: o.baslik })
      : el("span", { class: "g360-kart-baslik", text: o.baslik });
    const okunduDugmesi = el("button", { type: "button", class: "g360-ikon-btn", "aria-pressed": String(okundu), "aria-label": okundu ? "Okunmadı olarak işaretle" : "Okundu olarak işaretle", title: okundu ? "Okunmadı yap" : "Okundu işaretle", text: "✓" });
    const yerimiDugmesi = el("button", { type: "button", class: "g360-ikon-btn", "aria-pressed": String(yerimli), "aria-label": yerimli ? "Okuma listesinden çıkar" : "Okuma listesine ekle", title: yerimli ? "Listeden çıkar" : "Okuma listesine ekle", text: "🔖" });
    const kart = el("article", { class: `g360-kart${okundu ? " okundu" : ""}${buyuk ? " g360-kart--buyuk" : ""}`, "data-id": o.id },
      el("div", { class: "g360-kart-ust" },
        sira ? el("span", { class: "g360-sira", "aria-hidden": "true", text: String(sira) }) : null,
        el("span", { class: "g360-kaynak-ad", text: o.kaynakAd || o.yayinci || "" }),
        rozetOlustur(o.rozet),
        o.bolgeAd ? el("span", { class: "g360-bolge-etiket", text: o.bolgeAd }) : null),
      el("h3", { class: "g360-kart-h" }, baslikEl),
      o.ozet ? el("p", { class: "g360-kart-ozet", text: o.ozet }) : null,
      el("div", { class: "g360-kart-alt" },
        el("span", { class: "g360-meta", title: tamTarih(o.tarih), text: goreceZaman(o.tarih) }),
        el("span", { class: "g360-meta", title: o.kesin ? "Tam metinden hesaplandı" : "Tahmini: akış yalnızca özet veriyor", text: `⏱ ${dkMetni(o.dk, o.kesin)}` }),
        o.yazar ? el("span", { class: "g360-meta g360-meta--yazar", text: o.yazar }) : null,
        el("span", { class: "g360-kart-eylem" }, okunduDugmesi, yerimiDugmesi)));
    const okunduYap = (d) => { depo.okunduAyarla(o.id, d); kart.classList.toggle("okundu", d); okunduDugmesi.setAttribute("aria-pressed", String(d)); okunduDugmesi.title = d ? "Okunmadı yap" : "Okundu işaretle"; if (d && t.okunduGizle) listeyiCiz(); };
    okunduDugmesi.addEventListener("click", () => okunduYap(!depo.okunduMu(o.id)));
    baslikEl.addEventListener("click", () => { if (!depo.okunduMu(o.id)) okunduYap(true); });
    yerimiDugmesi.addEventListener("click", () => {
      const yeni = !depo.yerimiMi(o.id);
      if (!depo.yerimiAyarla(o, yeni)) { bildir(`Okuma listesi dolu (en çok ${depo.yerimiAzami} öğe). Önce bazılarını çıkar.`, "uyari"); return; }
      yerimiDugmesi.setAttribute("aria-pressed", String(yeni));
      yerimiDugmesi.setAttribute("aria-label", yeni ? "Okuma listesinden çıkar" : "Okuma listesine ekle");
      dugmeleriGuncelle();
      if (t.gorunum === "liste" && !yeni) listeyiCiz();
    });
    return kart;
  }

  /* ---------- liste ---------- */
  function bosDurum(baslikMetni, aciklama) { return el("div", { class: "g360-bos" }, el("p", { class: "g360-bos-baslik", text: baslikMetni }), el("p", { class: "g360-bos-aciklama", text: aciklama })); }

  function listeyiCiz() {
    dugmeleriGuncelle();
    if (t.gorunum === "liste") return yerimiListesiCiz();
    const sekme = SEKMELER.find((s) => s.id === t.sekme) || SEKMELER[0];
    const kaynaklar = sekmeKaynaklari();
    if (!kaynaklar.length) {
      icerik.replaceChildren(bosDurum(sekme.id === "ozel" ? "Henüz özel kaynak eklemedin" : "Bu görünüm için açık kaynak yok",
        sekme.id === "ozel" ? "“⚙ Kaynaklarım” bölümünden herhangi bir sitenin adresini veya RSS bağlantısını yapıştırarak kendi listeni kur." : "“⚙ Kaynaklarım” bölümünden bu kategorideki kaynakları aç."));
      return;
    }
    const liste = ogeleriDerle();
    if (!liste.length) {
      icerik.replaceChildren(bosDurum(yukleniyor ? "Kaynaklar yükleniyor…" : "Bu süzgeçlerle gösterilecek öğe yok", yukleniyor ? "Akışlar geldikçe burada belirecek." : "Tarih aralığını genişletmeyi, aramayı temizlemeyi veya “Okunanları gizle”yi kapatmayı dene."));
      return;
    }
    const parcalar = [];
    let kalanListe = liste;
    if (sekme.id === "ozet" && !t.ara.trim()) {
      const oz = gunOzeti(liste);
      if (oz.liste.length) {
        const idler = new Set(oz.liste.map((o) => o.id));
        kalanListe = liste.filter((o) => !idler.has(o.id));
        parcalar.push(el("section", { class: "g360-ozet", "aria-label": "10 dakikalık özet" },
          el("div", { class: "g360-ozet-baslik" },
            el("h3", { class: "g360-bolum-h", text: "10 dakikalık okuma" }),
            el("p", { class: "g360-ozet-alt", text: `${oz.liste.length} seçki · tahmini toplam ${oz.toplam} dk · kategoriler arası dengeli, kaynak başına en çok 2` })),
          el("div", { class: "g360-ozet-liste" }, ...oz.liste.map((o, i) => kartCiz(o, { sira: i + 1, buyuk: i === 0 })))));
      }
    }
    const goster = kalanListe.slice(0, sayfa * SAYFA_BOYUTU);
    if (goster.length) {
      parcalar.push(el("section", { class: "g360-akis", "aria-label": "Tüm gelişmeler" },
        el("h3", { class: "g360-bolum-h", text: sekme.id === "ozet" && parcalar.length ? "Tüm gelişmeler" : `${sekme.ad} · ${liste.length} öğe` }),
        el("div", { class: "g360-izgara" }, ...goster.map((o) => kartCiz(o)))));
    }
    if (kalanListe.length > goster.length) {
      const daha = el("button", { type: "button", class: "g360-btn g360-daha", text: `Daha fazla göster (${kalanListe.length - goster.length})` });
      daha.addEventListener("click", () => { sayfa += 1; listeyiCiz(); });
      parcalar.push(daha);
    }
    icerik.replaceChildren(...parcalar);
  }

  function yerimiListesiCiz() {
    const q = normalizeEt(t.ara.trim());
    const liste = depo.yerimleri().filter((o) => !q || normalizeEt(`${o.baslik} ${o.ozet} ${o.kaynakAd} ${BOLGELER[o.bolge] || ""}`).includes(q))
      .map((o) => ({ ...o, bolgeAd: BOLGELER[o.bolge] || "", rozet: veri.get(o.kaynakId)?.kaynak || "orijinal", dk: o.dk || 3, kesin: !!o.kesin }));
    if (!liste.length) { icerik.replaceChildren(bosDurum("Okuma listen boş", "Kartlardaki 🔖 düğmesiyle öğe ekle. Liste yalnızca bu tarayıcıda saklanır; başka cihazlarda görünmez.")); return; }
    const topDk = liste.reduce((s, o) => s + o.dk, 0);
    icerik.replaceChildren(el("section", { class: "g360-akis" },
      el("h3", { class: "g360-bolum-h", text: `Okuma listem · ${liste.length} öğe · tahmini ${topDk} dk` }),
      el("p", { class: "g360-ozet-alt", text: "Bu liste yalnızca bu tarayıcıda saklanır (sunucuya gönderilmez). Başka tarayıcıya aktarılmaz." }),
      el("div", { class: "g360-izgara" }, ...liste.map((o) => kartCiz(o)))));
  }

  /* ---------- kaynak durumu ---------- */
  function durumuCiz() {
    const kaynaklar = sekmeKaynaklari();
    let orijinal = 0, yedek = 0, hata = 0, bekleyen = 0, onbellek = 0;
    const satirlar = kaynaklar.map((k) => {
      const v = veri.get(k.id);
      let rozet, ayrinti;
      if (!v) { bekleyen += 1; rozet = el("span", { class: "g360-rozet g360-rozet--bekle", text: "bekliyor" }); ayrinti = ""; }
      else if (v.ok) {
        if (v.kaynak === "google_yedek") yedek += 1; else orijinal += 1;
        if (v.onbellek) onbellek += 1;
        rozet = rozetOlustur(v.kaynak);
        ayrinti = `${(v.ogeler || []).length} öğe · ${v.yol === "worker" ? `Worker${v.edge ? ` (edge ${v.edge})` : ""}` : "doğrudan tarayıcı"}${v.onbellek ? " · tarayıcı önbelleği" : ""}`;
      } else { hata += 1; rozet = el("span", { class: "g360-rozet g360-rozet--hata", text: "alınamadı" }); ayrinti = nedenMetni(v.neden); }
      return el("li", { class: "g360-durum-satir" }, el("span", { class: "g360-durum-ad", text: k.ad }), rozet, el("small", { class: "g360-meta", text: ayrinti }));
    });
    const parcalar = [`${kaynaklar.length} kaynak`, `${orijinal} orijinal RSS`, `${yedek} Google News yedek`];
    if (onbellek) parcalar.push(`${onbellek} önbellekten`);
    if (hata) parcalar.push(`${hata} alınamadı`);
    if (bekleyen) parcalar.push(`${bekleyen} bekliyor`);
    durumOzet.textContent = `Kaynak durumu · ${parcalar.join(" · ")}`;
    durumGovde.replaceChildren(
      el("p", { class: "g360-not", text: "Orijinal RSS her zaman önce denenir. Yalnızca olmazsa (ya da kaynağın RSS'i yoksa) Google News yedeği devreye girer. “Yenile” tarayıcı önbelleğini atlar; Worker’ın edge önbelleği (30–60 dk) kota koruması için kalır." }),
      el("ul", { class: "g360-durum-liste" }, ...satirlar));
  }

  /* ---------- yükleme ---------- */
  let ilkWorkerDurumu = false;
  async function workerPilGuncelle() {
    const s = await workerSaglik();
    if (!s) { workerPil.className = "g360-pil g360-pil--hata"; workerPil.textContent = "Worker: ulaşılamadı"; return; }
    workerPil.className = `g360-pil g360-pil--${s.acik ? "ok" : "hata"}`;
    workerPil.textContent = s.acik ? `Worker: açık · edge önbellek ${s.ayar?.ttl_dk} dk · parti ${s.ayar?.batch_max}${s.ayar?.google_yedek ? "" : " · Google yedeği kapalı"}` : "Worker: yönetici tarafından kapatıldı";
  }
  durum.addEventListener("toggle", () => { if (durum.open && !ilkWorkerDurumu) { ilkWorkerDurumu = true; workerPilGuncelle(); } });

  async function yukle(zorla) {
    if (t.gorunum === "liste") { listeyiCiz(); return; }
    if (zorla) {
      const gecen = Date.now() - sonZorla;
      if (gecen < ZORLA_YENILE_BEKLEME_MS) { bildir(`Çok sık yenileme kota koruması için sınırlı: ${Math.ceil((ZORLA_YENILE_BEKLEME_MS - gecen) / 1000)} sn sonra tekrar dene.`, "uyari"); return; }
      sonZorla = Date.now();
    }
    iptal?.abort();
    const k = new AbortController();
    iptal = k;
    const kaynaklar = sekmeKaynaklari();
    if (!kaynaklar.length) { yukleniyor = false; durumuCiz(); listeyiCiz(); return; }
    yukleniyor = true; bildir("");
    dugmeleriGuncelle(); durumuCiz(); listeyiCiz();
    const pencere = (ARALIKLAR.find((a) => a.deger === t.aralik) || ARALIKLAR[1]).pencere;
    const jeton = await jetonAl();
    try {
      await kaynaklariYukle(kaynaklar, {
        depo, pencere, zorla, jeton, sinyal: k.signal,
        ilerleme: (id, sonuc) => {
          veri.set(id, sonuc);
          const simdi = Date.now();
          if (simdi - ilerlemeZamani > 300) { ilerlemeZamani = simdi; durumuCiz(); listeyiCiz(); }   // her kaynakta değil, kısık aralıkla çiz
        },
      });
    } catch (h) { console.error("Gündem 360 yükleme hatası:", h); bildir("Kaynaklar yüklenirken beklenmeyen bir hata oluştu. Sayfayı yenileyip tekrar dene.", "hata"); }
    if (iptal !== k) return;   // daha yeni bir yükleme başladı
    yukleniyor = false;
    const neden = kaynaklar.map((x) => veri.get(x.id)).filter((v) => v && !v.ok).map((v) => v.neden);
    if (neden.includes("worker_kapali")) bildir("Gündem 360 Worker’ı şu an kapalı. CORS izni veren kaynaklar yine doğrudan yüklenir; diğerleri için yöneticinin Worker’ı açması gerekir.", "uyari");
    else if (neden.includes("yetki")) bildir("Bu hesapta Gündem 360 Worker erişimi kapalı görünüyor. Yönetici Yetki Ayarları’ndan açabilir.", "uyari");
    else if (neden.includes("hiz")) bildir("Kısa süreli hız sınırına takıldın; birkaç dakika sonra “Yenile” ile tekrar dene.", "uyari");
    durumuCiz(); listeyiCiz();
    if (ilkWorkerDurumu) workerPilGuncelle();
  }

  /* ---------- kaynak paneli ---------- */
  const kpArama = el("input", { class: "g360-girdi", type: "search", placeholder: "Katalogda ara (ad, bölge, kategori)…", "aria-label": "Katalogda kaynak ara", maxlength: "60", autocomplete: "off" });
  const kpKat = el("select", { class: "g360-girdi g360-secim", "aria-label": "Kategori süzgeci" }, el("option", { value: "", text: "Tüm kategoriler" }), ...Object.entries(KATEGORILER).map(([k, ad]) => el("option", { value: k, text: ad })));
  const kpBolge = el("select", { class: "g360-girdi g360-secim", "aria-label": "Bölge süzgeci (katalog)" }, el("option", { value: "", text: "Tüm bölgeler" }), ...Object.entries(BOLGELER).map(([k, ad]) => el("option", { value: k, text: ad })));
  const kpListe = el("div", { class: "g360-kp-liste" });
  const ozelGirdi = el("input", { class: "g360-girdi", type: "text", inputmode: "url", placeholder: "Site adresi veya RSS/Atom bağlantısı (örn. ornek.com)", "aria-label": "Özel site veya RSS bağlantısı", maxlength: "300", autocomplete: "off" });
  const ozelBtn = el("button", { type: "button", class: "g360-btn g360-btn--birincil", text: "Ekle" });
  const ozelMesaj = el("p", { class: "g360-not", role: "status", "aria-live": "polite" });
  const ozelListe = el("ul", { class: "g360-ozel-liste" });

  function secimDegistir(ids, ac) {
    const k = new Set(t.secili);
    for (const id of ids) { if (ac) k.add(id); else k.delete(id); }
    t.secili = [...k]; tercihKaydet();
  }
  function kaynakSatiri(k) {
    const acik = secili().has(k.id);
    const kutu = el("input", { type: "checkbox", class: "ui-surgu", "aria-label": `${k.ad} kaynağını ${acik ? "kapat" : "aç"}` });
    kutu.checked = acik;
    kutu.addEventListener("change", () => { secimDegistir([k.id], kutu.checked); sayfa = 1; durumuCiz(); listeyiCiz(); if (kutu.checked && !veri.has(k.id)) yukle(false); });
    return el("label", { class: "g360-kp-satir" }, kutu,
      el("span", { class: "g360-kp-metin" }, el("strong", { text: k.ad }),
        el("small", { class: "g360-meta", text: `${KATEGORILER[k.kat] || "Özel"} · ${BOLGELER[k.bolge] || ""} · ${k.rss ? "RSS/Atom" : "Yalnızca Google News"}` })));
  }
  function katalogCiz() {
    const q = normalizeEt(kpArama.value.trim());
    const f = KATALOG.filter((k) => (!kpKat.value || k.kat === kpKat.value) && (!kpBolge.value || k.bolge === kpBolge.value)
      && (!q || normalizeEt(`${k.ad} ${KATEGORILER[k.kat]} ${BOLGELER[k.bolge]} ${k.site}`).includes(q)));
    kpListe.replaceChildren(...(f.length ? Object.entries(KATEGORILER).filter(([kid]) => f.some((k) => k.kat === kid)).map(([kid, ad]) => {
      const grup = f.filter((k) => k.kat === kid);
      return el("section", { class: "g360-kp-grup" }, el("h4", { class: "g360-kp-grup-h", text: `${ad} (${grup.length})` }), ...grup.map(kaynakSatiri));
    }) : [el("p", { class: "g360-not", text: "Bu süzgeçle eşleşen kaynak yok." })]));
    kpListe.dataset.sayi = String(f.length);
  }
  function ozelListeCiz() {
    ozelListe.replaceChildren(...t.ozel.map((o) => {
      const sil = el("button", { type: "button", class: "g360-btn g360-btn--tehlike", "aria-label": `${o.ad} özel kaynağını kaldır`, text: "Kaldır" });
      sil.addEventListener("click", () => {
        t.ozel = t.ozel.filter((x) => x.id !== o.id); t.secili = t.secili.filter((x) => x !== o.id); veri.delete(o.id); tercihKaydet();
        ozelListeCiz(); durumuCiz(); listeyiCiz();
      });
      return el("li", { class: "g360-ozel-satir" }, el("span", { class: "g360-kp-metin" }, el("strong", { text: o.ad }), el("small", { class: "g360-meta", text: o.rss ? `RSS: ${o.rss}` : `Google News yedeği (site:${o.site})` })), sil);
    }));
    if (!t.ozel.length) ozelListe.replaceChildren(el("li", { class: "g360-not", text: "Henüz özel kaynak yok." }));
  }
  async function ozelEkle() {
    if (t.ozel.length >= OZEL_AZAMI) { ozelMesaj.textContent = `En çok ${OZEL_AZAMI} özel kaynak eklenebilir.`; return; }
    const girdi = ozelGirdi.value.trim();
    if (!girdi) { ozelMesaj.textContent = "Bir site adresi veya RSS/Atom bağlantısı yaz."; return; }
    ozelBtn.disabled = true; ozelMesaj.textContent = "Akış aranıyor…";
    try {
      const sonuc = await kesifEt(girdi, { jeton: await jetonAl() });
      const adres = new URL(/^https?:\/\//i.test(girdi) ? girdi : `https://${girdi}`);
      const alan = adres.hostname.replace(/^www\./, "");
      const yeni = { id: `ozel-${kisaHash(sonuc.tur === "feed" ? sonuc.feed : alan)}`, ad: alan, dil: "en", bolge: "kuresel", rss: sonuc.tur === "feed" ? sonuc.feed : null, site: sonuc.tur === "feed" ? alan : sonuc.google.site };
      if (t.ozel.some((o) => o.id === yeni.id)) { ozelMesaj.textContent = "Bu kaynak zaten listende."; return; }
      t.ozel.push(yeni); tercihKaydet(); ozelGirdi.value = "";
      ozelMesaj.textContent = sonuc.tur === "feed"
        ? `✓ RSS/Atom akışı bulundu ve eklendi: ${sonuc.feed}`
        : `ℹ ${alan} için RSS/Atom akışı bulunamadı. Otomatik yedek olarak Google News (site:${alan}) akışı oluşturuldu; kartlarda “Google News Yedek” rozetiyle görünecek.`;
      ozelListeCiz(); t.sekme = "ozel"; t.gorunum = "akis"; sekmeleriCiz(); await yukle(false);
    } catch (h) { ozelMesaj.textContent = `Eklenemedi: ${h?.message || "bilinmeyen hata"}`; }
    finally { ozelBtn.disabled = false; }
  }
  ozelBtn.addEventListener("click", ozelEkle);
  ozelGirdi.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ozelEkle(); } });
  [kpArama, kpKat, kpBolge].forEach((x) => x.addEventListener("input", katalogCiz));

  const oneriBtn = el("button", { type: "button", class: "g360-btn", text: "Önerilen başlangıç listesi" });
  oneriBtn.addEventListener("click", () => { t.secili = varsayilanKaynaklar(); tercihKaydet(); katalogCiz(); durumuCiz(); listeyiCiz(); yukle(false); });
  const gorunenAc = el("button", { type: "button", class: "g360-btn", text: "Görünenlerin hepsini aç" });
  gorunenAc.addEventListener("click", () => { const ids = [...kpListe.querySelectorAll("input")].length; if (ids > 40 && !window.confirm(`${ids} kaynak açılacak ve yükleme uzun sürebilir. Devam edilsin mi?`)) return; const q = normalizeEt(kpArama.value.trim()); secimDegistir(KATALOG.filter((k) => (!kpKat.value || k.kat === kpKat.value) && (!kpBolge.value || k.bolge === kpBolge.value) && (!q || normalizeEt(`${k.ad} ${KATEGORILER[k.kat]} ${BOLGELER[k.bolge]} ${k.site}`).includes(q))).map((k) => k.id), true); katalogCiz(); durumuCiz(); yukle(false); });
  const gorunenKapat = el("button", { type: "button", class: "g360-btn", text: "Görünenlerin hepsini kapat" });
  gorunenKapat.addEventListener("click", () => { const q = normalizeEt(kpArama.value.trim()); secimDegistir(KATALOG.filter((k) => (!kpKat.value || k.kat === kpKat.value) && (!kpBolge.value || k.bolge === kpBolge.value) && (!q || normalizeEt(`${k.ad} ${KATEGORILER[k.kat]} ${BOLGELER[k.bolge]} ${k.site}`).includes(q))).map((k) => k.id), false); katalogCiz(); durumuCiz(); listeyiCiz(); });
  const temizleBtn = el("button", { type: "button", class: "g360-btn g360-btn--tehlike", text: "Bu tarayıcıdaki Gündem 360 verilerini sil" });
  temizleBtn.addEventListener("click", async () => {
    if (!window.confirm("Seçimlerin, özel kaynakların, okundu işaretlerin, okuma listen ve önbellek bu tarayıcıdan silinecek. Emin misin?")) return;
    await depo.hepsiniSil();
    Object.assign(t, kopya(VARSAYILAN)); veri.clear(); katalogCiz(); ozelListeCiz(); sekmeleriCiz(); aralikCiz(); araGirdi.value = ""; bolgeSecim.value = ""; hepsiniCiz(); yukle(false);
    bildir("Bu tarayıcıdaki Gündem 360 verileri silindi.", "bilgi");
  });
  kaynakPaneli.append(
    el("h3", { class: "g360-bolum-h", text: "Kendi panelini kur" }),
    el("p", { class: "g360-not", text: "Açıp kapattığın kaynaklar ve eklediğin özel akışlar yalnızca bu tarayıcıda saklanır." }),
    el("div", { class: "g360-kp-ozel" },
      el("h4", { class: "g360-kp-grup-h", text: "Özel site / RSS ekle" }),
      el("div", { class: "g360-kp-ekle" }, ozelGirdi, ozelBtn), ozelMesaj, ozelListe),
    el("div", { class: "g360-kp-araclar" }, kpArama, kpKat, kpBolge),
    el("div", { class: "g360-kp-eylemler" }, oneriBtn, gorunenAc, gorunenKapat),
    kpListe,
    el("div", { class: "g360-kp-alt" }, temizleBtn));

  /* ---------- olaylar ---------- */
  let aramaZamani = 0;
  araGirdi.addEventListener("input", () => { clearTimeout(aramaZamani); aramaZamani = setTimeout(() => { t.ara = araGirdi.value; sayfa = 1; tercihKaydet(); listeyiCiz(); }, 200); });
  bolgeSecim.addEventListener("change", () => { t.bolge = bolgeSecim.value; sayfa = 1; tercihKaydet(); listeyiCiz(); durumuCiz(); });
  yenileBtn.addEventListener("click", () => yukle(true));
  listeBtn.addEventListener("click", () => { t.gorunum = t.gorunum === "liste" ? "akis" : "liste"; sayfa = 1; tercihKaydet(); hepsiniCiz(); if (t.gorunum === "akis") yukle(false); });
  okunduBtn.addEventListener("click", () => { t.okunduGizle = !t.okunduGizle; tercihKaydet(); listeyiCiz(); });
  kaynakBtn.addEventListener("click", () => { kaynakPaneli.hidden = !kaynakPaneli.hidden; if (!kaynakPaneli.hidden) { katalogCiz(); ozelListeCiz(); } dugmeleriGuncelle(); });

  function hepsiniCiz() { sekmeleriCiz(); aralikCiz(); durumuCiz(); listeyiCiz(); }
  hepsiniCiz();
  if (!depo.kalici) bildir("Bu tarayıcı kalıcı depolamayı engelliyor (gizli sekme olabilir): önbellek, okundu işaretleri ve okuma listesi sayfa kapanınca kaybolabilir.", "uyari");
  await yukle(false);
}
