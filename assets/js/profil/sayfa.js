/*
 * assets/js/profil/sayfa.js — /icerik/profil.html (herkese açık Profil sayfası).
 * VERİ (0194): tamamı Supabase'ten (profil_ayar + profil_kayitlari, RLS) dinamik çekilir; GitHub'a/Jekyll verisine bağlı DEĞİL. Anon yalnızca "sayfa açık + bölüm açık +
 * kayıt herkese açık" olanı görür; yetkili oturum gizlileri de 🔒 rozetiyle görür. Sayfa KAPALIysa ziyaretçi hiçbir veri almaz ve ana sayfaya yönlendirilir (sayfa noindex,nofollow).
 * CSP: innerHTML yok, satır içi stil/olay yok.
 */
import { belgeTurleriUygula, el, BOLUMLER, BELGE_TURLERI, VARSAYILAN_AYAR, aramaMetni, aramaEslesir, sirala, yonetimOnizlemesiniAc } from "./ortak.js";
import { belgeKarti, baglantiKarti, ayrintiAc } from "./gorunum.js";

const kok = document.getElementById("profil-uygulama");
let AYAR = { ...VARSAYILAN_AYAR, sayfa_acik: false };
const hashBolum = () => (location.hash || "").replace("#", "");

/** Supabase'ten (anon: yalnızca herkese açık + sayfa/bölüm/klasör açık olanlar; yetkili oturum: hepsi) ayar + kayıtlar. Hiçbir veri GitHub'dan gelmez. */
async function veriGetir() {
  const { supabase } = await import("../core/supabase-client.js");
  const [a, k] = await Promise.all([
    supabase.from("profil_ayar").select("*").eq("id", 1).maybeSingle(),
    supabase.from("profil_kayitlari").select("id,bolum,tur,veri,is_public").limit(5000),
  ]);
  if (a.error) throw a.error; if (k.error) throw k.error;
  let yetkili = false;
  try { const { data: { session } } = await supabase.auth.getSession(); if (session) yetkili = (await supabase.rpc("profil_yetkili")).data === true; } catch { yetkili = false; }
  return { ayar: a.data, kayitlar: k.data || [], yetkili };
}
function bolumModeli(kayitlar, bolum) {
  const m = { klasorler: [], ogeler: [] };
  for (const k of kayitlar.filter((x) => x.bolum === bolum)) (k.tur === "klasor" ? m.klasorler : m.ogeler).push({ ...k.veri, id: k.id, gizli: !k.is_public });
  return m;
}

/* ------------------------------ bölüm arayüzü ------------------------------ */
function bolumArayuzu(bolum, model, siralamaVarsayilan) {
  const durum = { sorgu: "", klasor: "", tur: "", sira: siralamaVarsayilan };
  const klasorAd = (id) => model.klasorler.find((k) => k.id === id)?.ad || "";
  const ctx = { klasorAd, ac: (o) => ayrintiAc(o, ctx) };
  const arama = el("input", { type: "search", class: "pf-arama", placeholder: bolum === "belgeler" ? "Ara: belge, kurum, kimlik no, etiket, tarih…" : "Ara: başlık, açıklama, alan adı, etiket…", "aria-label": `${BOLUMLER[bolum].kisa} içinde ara`, autocomplete: "off", spellcheck: "false" });
  const sonuc = el("p", { class: "pf-sonuc", role: "status", "aria-live": "polite" });
  const klasorSerit = el("div", { class: "pf-klasorler", role: "group", "aria-label": "Klasör filtresi" });
  const turSec = el("select", { class: "pf-sec", "aria-label": "Tür" }, el("option", { value: "", text: "Tüm türler" }), ...Object.entries(BELGE_TURLERI).map(([k, v]) => el("option", { value: k, text: `${v.ikon} ${v.ad}` })));
  const sirSec = el("select", { class: "pf-sec", "aria-label": "Sıralama" },
    ...(bolum === "belgeler"
      ? [["tarih", "Yeniden eskiye"], ["tarih-eski", "Eskiden yeniye"], ["manuel", "Benim sıralamam"], ["ad", "A → Z"]]
      : [["manuel", "Benim sıralamam"], ["ad", "A → Z"]]).map(([v, a]) => el("option", { value: v, text: a })));
  sirSec.value = durum.sira;
  const liste = el("div", { class: bolum === "belgeler" ? "pf-izgara" : "pf-link-liste" });
  const arac = el("div", { class: "pf-arac" }, arama, bolum === "belgeler" ? turSec : null, sirSec);
  const kapsayici = el("section", { class: "pf-bolum-kok", id: `pf-${bolum}`, "aria-label": BOLUMLER[bolum].ad }, arac, klasorSerit, sonuc, liste);

  function klasorSeridiCiz() {
    const sayac = new Map(); for (const o of model.ogeler) sayac.set(o.klasor || "", (sayac.get(o.klasor || "") || 0) + 1);
    const dugme = (id, ad, n) => { const b = el("button", { type: "button", class: "pf-chip", "aria-pressed": durum.klasor === id ? "true" : "false", text: `${ad} · ${n}` }); b.addEventListener("click", () => { durum.klasor = id; ciz(); }); return b; };
    const kullanilan = model.klasorler.filter((k) => sayac.get(k.id));
    klasorSerit.hidden = kullanilan.length < 1;
    klasorSerit.replaceChildren(dugme("", "Tümü", model.ogeler.length), ...kullanilan.map((k) => dugme(k.id, `${k.gizli ? "🔒 " : ""}${k.ad}`, sayac.get(k.id))));
  }
  const metinler = new Map(model.ogeler.map((o) => [o.id, aramaMetni(o, klasorAd(o.klasor))]));
  function ciz() {
    klasorSeridiCiz();
    let secili = model.ogeler.filter((o) => (!durum.klasor || o.klasor === durum.klasor) && (!durum.tur || (o.tur || "diger") === durum.tur) && aramaEslesir(metinler.get(o.id), durum.sorgu));
    secili = sirala(secili, durum.sira);
    liste.replaceChildren(...secili.map((o) => (bolum === "belgeler" ? belgeKarti(o, ctx) : baglantiKarti(o, ctx))));
    sonuc.textContent = !model.ogeler.length ? "" : secili.length ? `${secili.length} kayıt gösteriliyor${durum.sorgu || durum.klasor || durum.tur ? ` (toplam ${model.ogeler.length})` : ""}.` : "Aramanla eşleşen kayıt yok.";
    if (!model.ogeler.length) liste.replaceChildren(el("p", { class: "pf-bos", text: "Burada henüz bir şey yok." }));
  }
  let zaman; arama.addEventListener("input", () => { clearTimeout(zaman); zaman = setTimeout(() => { durum.sorgu = arama.value; ciz(); }, 120); });
  turSec.addEventListener("change", () => { durum.tur = turSec.value; ciz(); });
  sirSec.addEventListener("change", () => { durum.sira = sirSec.value; ciz(); });
  ciz();
  return kapsayici;
}

/* ------------------------------ ana akış ------------------------------ */
function kapaliGoster(metin) {
  const k = document.getElementById("profil-kapali");
  if (k && metin) k.textContent = metin;
  k?.removeAttribute("hidden");
  document.querySelector(".pf-ust")?.setAttribute("hidden", "");
  kok.replaceChildren();
}
function robotsMetasi(indekslenebilir) {
  let m = document.querySelector('meta[name="robots"]');
  if (!m) { m = document.createElement("meta"); m.setAttribute("name", "robots"); document.head.append(m); }
  m.setAttribute("content", indekslenebilir ? "index, follow" : "noindex, nofollow, noarchive");
}
robotsMetasi(false);   // veri gelene kadar ve hata durumunda güvenli taraf: noindex
async function basla() {
  if (!kok) return;
  let v;
  try { v = await veriGetir(); }
  catch { kok.replaceChildren(el("p", { class: "pf-bos", role: "alert", text: "Profil şu an yüklenemedi. Biraz sonra tekrar dene." })); return; }
  AYAR = { ...VARSAYILAN_AYAR, sayfa_acik: false, ...(v.ayar || {}) };
  belgeTurleriUygula(AYAR.belge_turleri);
  const yetkili = v.yetkili, sayfaAcik = AYAR.sayfa_acik !== false;
  if (yetkili) yonetimOnizlemesiniAc();               // kapalı sayfa/bölümde herkese açık dosya adresi 404 verir; yetkili imzalı adresten okur
  robotsMetasi(sayfaAcik && AYAR.arama_motoru_acik === true);   // kapalı ya da "arama motorlarına açık" kapalıysa noindex; ikisi de açıksa indekslenebilir
  const h1 = document.querySelector(".pf-ust h1"); if (h1 && sayfaAcik) h1.textContent = AYAR.baslik || "Profil";
  if (!sayfaAcik && !yetkili) {                       // KAPALI: ziyaretçi hiçbir veri görmez; ana sayfaya yönlendirilir (noindex zaten sayfada)
    kapaliGoster("Bu sayfa şu an yayında değil. Ana sayfaya yönlendiriliyorsunuz…");
    const ana = kok.dataset.ana || "/";
    setTimeout(() => location.replace(ana), 1200);
    return;
  }
  if (sayfaAcik && AYAR.aciklama) document.querySelector(".pf-ust")?.append(el("p", { class: "pf-giris", text: AYAR.aciklama }));
  const bolumler = ["belgeler", "baglantilar"].map((b) => ({ id: b, acik: sayfaAcik && AYAR[`${b}_acik`] !== false, model: bolumModeli(v.kayitlar, b) }));
  const gorunenler = bolumler.filter((b) => b.acik || (yetkili && b.model.ogeler.length));
  const bildirim = [];
  if (yetkili && !sayfaAcik) bildirim.push("Bu sayfa herkese KAPALI: ziyaretçiler hiçbir veri göremez. Yalnızca sen (yetkili) görüyorsun.");
  else if (yetkili) for (const b of bolumler) if (!b.acik && b.model.ogeler.length) bildirim.push(`“${BOLUMLER[b.id].ad}” bölümü herkese KAPALI; içeriği yalnızca sen görüyorsun.`);
  let cvVar = false;
  if (AYAR.cv_goster !== false) { try { const { cvDurumu } = await import("../core/cv-durum.js"); cvVar = (await cvDurumu()).var; } catch { cvVar = false; } }

  if (!gorunenler.length) {
    // Yetkili (sen) için yönlendirme YAPILMAZ: ayarı yönetebilesin diye sayfa açık kalır; ziyaretçiler zaten yukarıda yönlendirilir.
    if (!yetkili) { kapaliGoster("Bu sayfa şu an yayında değil. Ana sayfaya yönlendiriliyorsunuz…"); setTimeout(() => location.replace(kok.dataset.ana || "/"), 1200); return; }
    kapaliGoster(sayfaAcik ? "Profil sayfası açık ama gösterilecek herkese açık kayıt yok. Panel › İçerik Yönetimi › Profil'den kayıt ekle ya da gizli kayıtları herkese aç." : "Profil sayfası KAPALI: ziyaretçiler ana sayfaya yönlendirilir. Bu mesajı yalnızca sen (yetkili) görüyorsun.");
    document.querySelector(".pf-ust")?.removeAttribute("hidden");
    return;
  }
  const govde = [];
  if (bildirim.length) govde.push(el("div", { class: "pf-bildirim", role: "note" }, bildirim.map((m) => el("p", { text: `🔒 ${m}` }))));
  if (cvVar) govde.push(el("p", { class: "pf-cv" }, el("a", { class: "pf-btn", href: kok.dataset.cv || "/cv/", text: "📄 CV’mi görüntüle" })));

  const paneller = gorunenler.map((b) => ({ ...b, pano: bolumArayuzu(b.id, b.model, b.id === "belgeler" ? AYAR.belgeler_siralama || "tarih" : AYAR.baglantilar_siralama || "manuel") }));
  if (paneller.length > 1) {
    const sekmeler = el("div", { class: "pf-sekmeler", role: "tablist", "aria-label": "Profil bölümleri" });
    const sec = (id, hashYaz = true) => {
      for (const p of paneller) { p.pano.hidden = p.id !== id; p.sekme.setAttribute("aria-selected", p.id === id ? "true" : "false"); p.sekme.tabIndex = p.id === id ? 0 : -1; }
      if (hashYaz) history.replaceState(null, "", `#${id}`);
    };
    for (const p of paneller) { p.sekme = el("button", { type: "button", role: "tab", class: "pf-sekme", text: `${BOLUMLER[p.id].ikon} ${p.id === "belgeler" ? AYAR.belgeler_baslik || BOLUMLER[p.id].ad : AYAR.baglantilar_baslik || BOLUMLER[p.id].ad} (${p.model.ogeler.length})` }); p.sekme.addEventListener("click", () => sec(p.id)); sekmeler.append(p.sekme); }
    govde.push(sekmeler, ...paneller.map((p) => p.pano));
    sec(paneller.some((p) => p.id === hashBolum()) ? hashBolum() : paneller[0].id, false);
  } else govde.push(paneller[0].pano);
  kok.replaceChildren(...govde);
}
basla();
