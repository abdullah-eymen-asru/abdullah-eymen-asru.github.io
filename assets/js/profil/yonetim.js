/*
 * assets/js/profil/yonetim.js — Yönetim paneli › İçerik Yönetimi › "Profil: Belgeler & Bağlantılar".
 * Üç sekme: 🎓 Belgeler & Etkinlikler · 🔗 Bağlantılar · ⚙️ Sayfa & Görünürlük.
 * Kayıtlar kartlar hâlinde listelenir (sitedeki görünümle AYNI kod: gorunum.js); düzenleme bir pencerede yapılır. Hiçbir alan zorunlu değildir.
 * Depolama kuralı depo.js başında: metin/görünürlük → Supabase, dosya → Cloudflare R2 (GitHub’a yazım YOK). Bu dosya yalnızca arayüzdür.
 * Kendi kendini başlatır (dashboard bu modülü sekme ilk açıldığında import eder). CSP: innerHTML yok, satır içi stil/olay yok.
 */
import { supabase } from "../core/supabase-client.js";
import { onayIste } from "../github-yonetim/onay-penceresi.js";
import { hata as trHata } from "../core/hata-metni.js";
import { belgeTurleriUygula, el, BELGE_TURLERI, BOLUMLER, aramaMetni, aramaEslesir, sirala, yeniId, dosyaAdiYap, dosyaIkon, boyutYaz, guvenliUrl, mdYerlestir } from "./ortak.js";
import { belgeKarti, baglantiKarti, ayrintiAc } from "./gorunum.js";
import * as depo from "./depo.js";
import { belgeAraclariPaneli, kayitIndirMenusu, dosyaIndir } from "./belge-araclari.js";

const kok = document.getElementById("profil-yonetim-kok");
let durum = null;
const ui = { sekme: "belgeler", klasor: "", sorgu: "", tur: "", gorunurluk: "", sira: "", surukle: null };
let mesajKutusu = null;

/* ------------------------------ küçük yardımcılar ------------------------------ */
function bildir(metin, hata = false) {
  if (!mesajKutusu) return;
  mesajKutusu.textContent = metin || ""; mesajKutusu.className = `pf-y-mesaj${hata ? " pf-y-hata" : ""}`; mesajKutusu.hidden = !metin;
}
async function islem(is, basari) {
  try { bildir("Çalışıyor…"); const s = await is(); bildir(basari ? (typeof basari === "function" ? basari(s) : basari) : ""); return s ?? true; }
  catch (h) { bildir(`⚠ ${trHata(h)}`, true); return null; }
}
const btn = (metin, sinif, tikla, oz = {}) => el("button", { type: "button", class: `pf-btn ${sinif || ""}`.trim(), text: metin, onclick: tikla, ...oz });
function alan(etiket, girdi, ipucu) { return el("label", { class: "pf-y-alan" }, el("span", { class: "pf-y-etiket", text: etiket }), girdi, ipucu ? el("small", { class: "pf-not", text: ipucu }) : null); }
const girdi = (deger, oz = {}) => { const g = el("input", { type: "text", class: "pf-y-girdi", autocomplete: "off", spellcheck: "false", ...oz }); g.value = deger ?? ""; return g; };
const bolum = () => durum.bolumler[ui.sekme];
const klasorAd = (id) => bolum().klasorler.find((k) => k.id === id)?.ad || "";

/** Küçük pencere: kapatma (Esc / dışarı / ✕), odak yakalama. icerik: Node. Dönüş: { kapat }. */
function pencere(baslik, icerik, { genis = false, kapaninca } = {}) {
  const onceki = document.activeElement;
  const kutu = el("div", { class: `pf-y-kutu${genis ? " pf-y-genis" : ""}`, role: "dialog", "aria-modal": "true", "aria-label": baslik },
    el("div", { class: "pf-y-kutu-ust" }, el("h2", { text: baslik }), el("button", { type: "button", class: "pf-kapat", "aria-label": "Kapat", text: "✕" })), icerik);
  const arka = el("div", { class: "pf-y-arka" }, kutu);
  const kapat = (sessiz = false) => { arka.remove(); document.body.classList.remove("pf-modal-acik"); document.removeEventListener("keydown", tus, true); onceki?.focus?.(); if (!sessiz) kapaninca?.(); };
  const tus = (e) => {
    if (e.key === "Escape") { e.stopPropagation(); kapat(); return; }
    if (e.key !== "Tab") return;
    const o = [...kutu.querySelectorAll("button,[href],input,select,textarea,[tabindex]:not([tabindex='-1'])")].filter((x) => !x.disabled && !x.hidden && x.offsetParent !== null);
    if (!o.length) return;
    const ilk = o[0], son = o[o.length - 1];
    if (e.shiftKey && document.activeElement === ilk) { e.preventDefault(); son.focus(); } else if (!e.shiftKey && document.activeElement === son) { e.preventDefault(); ilk.focus(); }
  };
  kutu.querySelector(".pf-kapat").addEventListener("click", () => kapat());
  arka.addEventListener("mousedown", (e) => { if (e.target === arka) kapat(); });
  document.addEventListener("keydown", tus, true);
  document.body.classList.add("pf-modal-acik"); document.body.append(arka);
  (kutu.querySelector("input,textarea,select") || kutu.querySelector(".pf-kapat")).focus();
  return { kapat };
}

/* ------------------------------ klasör penceresi ------------------------------ */
function klasorPenceresi(klasor) {
  const yeni = !klasor, ad = girdi(klasor?.ad || "", { maxlength: "80", placeholder: "Klasör adı" });
  const gizli = el("input", { type: "checkbox", class: "ui-surgu", role: "switch", "aria-label": "Gizli klasör" }); gizli.checked = !!klasor?.gizli;
  const not = el("p", { class: "pf-not", text: "Gizli klasör: klasör ve içindeki tüm kayıtlar yalnızca sende görünür; GitHub’a hiçbir şey yazılmaz." });
  const form = el("form", { class: "pf-y-form" }, alan("Ad", ad), el("label", { class: "pf-y-onay pf-surgu-satir" }, gizli, el("span", { text: "🔒 Gizli klasör (yalnızca ben)" })), not, el("div", { class: "pf-y-eylem" }, btn("Vazgeç", "", () => p.kapat()), el("button", { type: "submit", class: "pf-btn pf-btn-birincil", text: "Kaydet" })));
  const p = pencere(yeni ? "Yeni klasör" : "Klasörü düzenle", form);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const adi = ad.value.trim(); if (!adi) { ad.focus(); return; }
    p.kapat(true);
    const k = klasor ? { ...klasor, ad: adi } : { id: yeniId("k"), ad: adi, sira: (bolum().klasorler.length + 1) * 10 };
    const s = await islem(() => depo.klasorKaydet(durum, ui.sekme, k, { istekGizli: gizli.checked }), (r) => `Klasör kaydedildi${r.gizlenenler ? ` · ${r.gizlenenler} kayıt gizlendi` : ""}.`);
    if (s) ciz();
  });
}

/* ------------------------------ kayıt düzenleyici ------------------------------ */
function kimlikSatiri(k, liste) {
  const ad = girdi(k.ad, { placeholder: "Ad (ör. Kimlik no, Credential ID)", maxlength: "60", "aria-label": "Kimlik adı" });
  const deger = girdi(k.deger, { placeholder: "Değer", maxlength: "120", "aria-label": "Kimlik değeri" });
  const url = girdi(k.url, { placeholder: "Doğrulama bağlantısı (isteğe bağlı)", inputmode: "url", maxlength: "500", "aria-label": "Kimlik bağlantısı" });
  const satir = el("div", { class: "pf-y-kimlik" }, ad, deger, url, btn("✕", "pf-btn-kucuk", () => { liste.splice(liste.indexOf(k), 1); satir.remove(); }, { "aria-label": "Kimliği kaldır" }));
  ad.addEventListener("input", () => { k.ad = ad.value; }); deger.addEventListener("input", () => { k.deger = deger.value; }); url.addEventListener("input", () => { k.url = url.value; });
  return satir;
}
function mdAraci(alanEl) {
  const sar = (on, son = on, yer = "metin") => { const a = alanEl.selectionStart, b = alanEl.selectionEnd, secili = alanEl.value.slice(a, b) || yer; alanEl.setRangeText(`${on}${secili}${son}`, a, b, "select"); alanEl.focus(); alanEl.dispatchEvent(new Event("input")); };
  const satir = (on) => { const a = alanEl.selectionStart, bas = alanEl.value.lastIndexOf("\n", a - 1) + 1; alanEl.setRangeText(on, bas, bas, "end"); alanEl.focus(); alanEl.dispatchEvent(new Event("input")); };
  return el("div", { class: "pf-y-md-arac" },
    btn("B", "pf-btn-kucuk", () => sar("**"), { "aria-label": "Kalın" }), btn("I", "pf-btn-kucuk", () => sar("*"), { "aria-label": "İtalik" }),
    btn("• Liste", "pf-btn-kucuk", () => satir("- ")), btn("Başlık", "pf-btn-kucuk", () => satir("## ")), btn("🔗", "pf-btn-kucuk", () => sar("[", "](https://)", "bağlantı metni"), { "aria-label": "Bağlantı" }));
}

async function dosyaBolumu(oge, bagla) {
  const dosyalar = (oge.dosyalar || []).map((d) => ({ ...d })), kaldirilan = [], yeniYuklenen = new Set();
  const liste = el("ul", { class: "pf-y-dosyalar" }), kuyrukListe = el("ul", { class: "pf-y-kuyruk" }), ozet = el("p", { class: "pf-not" });
  ozet.hidden = true;
  const ciz = () => {
    liste.replaceChildren(...dosyalar.map((d) => el("li", { class: "pf-y-dosya" }, el("span", { text: dosyaIkon(d), "aria-hidden": "true" }),
      el("div", { class: "pf-y-dosya-ad" }, el("strong", { text: d.ad }), el("small", { class: "pf-not", text: `${d.orijinal && d.orijinal !== d.ad ? `Orijinal: ${d.orijinal} · ` : ""}${boyutYaz(d.boyut)}` })),
      yeniYuklenen.has(d) || !oge.id ? null : btn("⬇", "pf-btn-kucuk", async () => { try { await dosyaIndir(oge.id, d); bildir("✔ İndirme başladı."); } catch (h) { bildir(`⚠ ${h.message || h}`, true); } }, { "aria-label": `${d.ad} dosyasını indir`, title: "Bu dosyayı indir" }),
      btn("✕ Kaldır", "pf-btn-kucuk", () => { dosyalar.splice(dosyalar.indexOf(d), 1); if (yeniYuklenen.has(d)) { yeniYuklenen.delete(d); } kaldirilan.push(d); ciz(); }, { "aria-label": `${d.ad} dosyasını kaldır` }))));
    if (!dosyalar.length) liste.replaceChildren(el("li", { class: "pf-not", text: "Ekli dosya yok (bağlantı-yalnız kayıt olabilir)." }));
  };
  ciz();
  const dosyaGirdi = el("input", { type: "file", multiple: true, hidden: true });
  const birak = el("div", { class: "pf-y-birak", tabindex: "0", role: "button", "aria-label": "Dosya seçmek için tıkla ya da sürükle" }, el("strong", { text: "Dosyaları buraya sürükle" }), el("span", { class: "pf-not", text: "ya da tıkla · her format (PDF, görsel, belge…) · birden çok dosya · Cloudflare R2" }));
  const yukle = async (dosyaListesi) => {
    for (const file of [...dosyaListesi]) {
      const kullanilan = new Set(dosyalar.map((x) => x.ad.toLowerCase())), ad = dosyaAdiYap(file.name, kullanilan);
      const satir = el("li", { class: "pf-not", text: `${file.name} yükleniyor…` }); kuyrukListe.append(satir);
      try {
        await depo.dosyaYukle(oge, { ad, file }, (o) => { satir.textContent = `${file.name} — %${Math.round(o * 100)}`; });
        const d = { ad, orijinal: file.name, boyut: file.size, mime: file.type || "" };
        dosyalar.push(d); yeniYuklenen.add(d); satir.remove(); ciz(); bildir("✔ Dosya yüklendi. Kaydet’e basınca kayda bağlanır.");
      } catch (h) { satir.textContent = `⚠ ${file.name}: ${trHata(h)}`; }
    }
  };
  birak.addEventListener("click", () => dosyaGirdi.click());
  birak.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); dosyaGirdi.click(); } });
  ["dragenter", "dragover"].forEach((o) => birak.addEventListener(o, (e) => { e.preventDefault(); birak.classList.add("pf-y-surukle"); }));
  ["dragleave", "drop"].forEach((o) => birak.addEventListener(o, (e) => { e.preventDefault(); birak.classList.remove("pf-y-surukle"); }));
  birak.addEventListener("drop", (e) => yukle(e.dataTransfer.files));
  dosyaGirdi.addEventListener("change", () => { yukle(dosyaGirdi.files); dosyaGirdi.value = ""; });
  bagla({ dosyalar: () => dosyalar, kaldirilan: () => kaldirilan, yeniYuklenen: () => [...yeniYuklenen] });
  return el("div", { class: "pf-y-dosya-bolum" }, liste, birak, dosyaGirdi, ozet, kuyrukListe);
}

const TARIH_RE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
function klasorSecimi(secili) {
  const s = el("select", { class: "pf-y-girdi" }, el("option", { value: "", text: "(klasörsüz)" }), ...bolum().klasorler.map((k) => el("option", { value: k.id, text: `${k.gizli ? "🔒 " : ""}${k.ad}` })));
  s.value = secili || ""; return s;
}
function etiketGirdisi(oge) {
  const g = girdi((oge.etiketler || []).join(", "), { placeholder: "virgülle ayır: ör. python, eğitim, 2024", list: "pf-y-etiket-liste" });
  const tum = new Set(bolum().ogeler.flatMap((o) => o.etiketler || []));
  return { g, liste: el("datalist", { id: "pf-y-etiket-liste" }, ...[...tum].sort().map((t) => el("option", { value: t }))) };
}
const etiketleriAl = (g) => [...new Set(g.value.split(",").map((t) => t.trim()).filter(Boolean))].slice(0, 20);

function duzenleyici(eski) {
  const bol = ui.sekme, yeni = !eski;
  const oge = eski ? structuredClone(eski) : { id: yeniId("b"), tur: bol === "belgeler" ? "sertifika" : undefined, klasor: ui.klasor || "" };
  const durumNesne = {};
  const mesaj = el("p", { class: "pf-y-mesaj", role: "status", hidden: true });
  const ana = el("div", { class: "pf-y-form-govde" });
  const gizli = el("input", { type: "checkbox", class: "ui-surgu", role: "switch", "aria-label": "Gizli (yalnızca ben)" }); gizli.checked = eski ? !!eski.gizli : false;
  const kisa = el("textarea", { class: "pf-y-girdi", rows: "2", maxlength: "300", placeholder: "Bir iki cümle (isteğe bağlı)" }); kisa.value = oge.kisa || "";
  const klasor = klasorSecimi(oge.klasor), etiket = etiketGirdisi(oge);
  const gizliNot = el("p", { class: "pf-not" });
  const gizliGuncelle = () => {
    const z = depo.zorunluGizli(durum, bol, klasor.value);
    if (z) gizli.checked = true; gizli.disabled = z;
    gizliNot.textContent = z ? "Bu klasör ya da bölüm gizli/kapalı olduğu için kayıt gizli kalır." : gizli.checked ? "Yalnızca sen görürsün (metin Supabase’te, dosya R2 private/ önekinde; GitHub’a hiçbir şey yazılmaz)." : "Herkese açık: sayfada görünür (metin Supabase’te, dosya R2 public/ önekinde; GitHub’a hiçbir şey yazılmaz).";
  };
  klasor.addEventListener("change", gizliGuncelle);
  gizli.addEventListener("change", async () => {   // gizli → herkese açık geçişi onaylı; gizlemek serbest
    if (!gizli.checked && !(await onayIste({ baslik: "Herkese açık yapılsın mı?", tehlikeli: true, onayMetin: "Evet, herkese açık", ozet: ["Kaydedince bu kayıt (ve dosyaları) sayfada herkese görünür olur."], not: "Kaydetmeden vazgeçersen değişmez." }))) { gizli.checked = true; }
    gizliGuncelle();
  });
  let form, alanlar;

  if (bol === "belgeler") {
    const tur = el("select", { class: "pf-y-girdi" }, ...Object.entries(BELGE_TURLERI).map(([k, v]) => el("option", { value: k, text: `${v.ikon} ${v.ad}` }))); tur.value = oge.tur || "sertifika";
    const baslik = girdi(oge.baslik, { maxlength: "160", placeholder: "Belge / etkinlik adı" }), kurum = girdi(oge.kurum, { maxlength: "160", placeholder: "Veren kurum / düzenleyen" });
    const tarih = girdi(oge.tarih, { placeholder: "2024-05-12 · 2024-05 · 2024", maxlength: "10" }), bitis = girdi(oge.bitis, { placeholder: "Bitiş (isteğe bağlı)", maxlength: "10" });
    const dolmaz = el("input", { type: "checkbox", class: "ui-surgu", role: "switch", "aria-label": "Süresi dolmaz" }); dolmaz.checked = !!oge.sure_dolmaz;
    const dolmazGuncelle = () => { bitis.disabled = dolmaz.checked; if (dolmaz.checked) bitis.value = ""; }; dolmaz.addEventListener("change", dolmazGuncelle); dolmazGuncelle();
    const yer = girdi(oge.yer, { maxlength: "120", placeholder: "Yer (etkinlik/fuar için)" }), rol = girdi(oge.rol, { maxlength: "80", placeholder: "Rolün (katılımcı, konuşmacı, gönüllü…)" });
    const kimlikler = (oge.kimlikler || []).map((k) => ({ ...k })), kimlikKap = el("div", { class: "pf-y-kimlikler" });
    kimlikler.forEach((k) => kimlikKap.append(kimlikSatiri(k, kimlikler)));
    const kimlikEkle = btn("➕ Kimlik ekle", "pf-btn-kucuk", () => { const k = { ad: "", deger: "", url: "" }; kimlikler.push(k); kimlikKap.append(kimlikSatiri(k, kimlikler)); });
    const baglanti = girdi(oge.baglanti, { inputmode: "url", maxlength: "500", placeholder: "https://… (doğrulama / belge sayfası)" }), baglantiAd = girdi(oge.baglanti_ad, { maxlength: "40", placeholder: "Düğme yazısı (varsayılan: Doğrula ↗)" });
    const detay = el("textarea", { class: "pf-y-girdi", rows: "6", maxlength: "20000", placeholder: "Ayrıntılı açıklama (Markdown: **kalın**, listeler, bağlantılar)" }); detay.value = oge.detay || "";
    const onizle = el("div", { class: "pf-y-md-onizleme pf-detay", hidden: true });
    const onizleDugme = btn("👁 Önizle", "pf-btn-kucuk", () => { onizle.hidden = !onizle.hidden; detay.hidden = !onizle.hidden; if (!onizle.hidden) mdYerlestir(onizle, detay.value); });
    alanlar = { tur, baslik, kurum, tarih, bitis, dolmaz, yer, rol, baglanti, baglantiAd, detay, kimlikler };
    ana.append(
      el("div", { class: "pf-y-izgara" }, alan("Tür", tur), alan("Başlık", baslik), alan("Kurum", kurum), alan("Klasör", klasor)),
      el("fieldset", { class: "pf-y-grup pf-tarih-kutu" }, el("legend", { text: "📅 Tarih ayarları" }),
        el("div", { class: "pf-y-izgara" }, alan("Başlangıç / veriliş", tarih, "2024 · 2024-05 · 2024-05-12"), alan("Geçerlilik sonu", bitis, "Boş bırakılabilir")),
        el("div", { class: "pf-surgu-satir" }, dolmaz, el("span", { text: "Süresi dolmaz" }))),
      el("div", { class: "pf-y-izgara" }, alan("Yer", yer), alan("Rol", rol)),
      alan("Kısa açıklama", kisa),
      el("fieldset", { class: "pf-y-grup" }, el("legend", { text: "Kimlik / sicil numaraları" }), kimlikKap, kimlikEkle),
      el("div", { class: "pf-y-izgara" }, alan("Doğrulama bağlantısı", baglanti), alan("Düğme yazısı", baglantiAd)),
      el("div", { class: "pf-y-alan" }, el("span", { class: "pf-y-etiket", text: "Ayrıntı (Markdown)" }), mdAraci(detay), detay, onizle, onizleDugme),
      alan("Etiketler", etiket.g), etiket.liste,
      el("fieldset", { class: "pf-y-grup" }, el("legend", { text: "Dosyalar (görsel, PDF, belge…)" }), el("div", { id: "pf-y-dosya-yer" })),
    );
  } else {
    const baslik = girdi(oge.baslik, { maxlength: "160", placeholder: "Başlık" }), url = girdi(oge.url, { inputmode: "url", maxlength: "500", placeholder: "https://…" });
    const ikon = girdi(oge.ikon, { maxlength: "2", placeholder: "İsteğe bağlı simge (1-2 harf/emoji)" });
    alanlar = { baslik, url, ikon };
    ana.append(el("div", { class: "pf-y-izgara" }, alan("Başlık", baslik), alan("Adres (URL)", url), alan("Klasör", klasor), alan("Simge", ikon)), alan("Kısa açıklama", kisa), alan("Etiketler", etiket.g), etiket.liste);
  }
  ana.append(el("div", { class: "pf-y-onay pf-y-gizli pf-surgu-satir" }, gizli, el("span", { text: "🔒 Gizli (yalnızca ben)" })), gizliNot);
  gizliGuncelle();
  const kaydet = el("button", { type: "submit", class: "pf-btn pf-btn-birincil", text: "💾 Kaydet" });
  form = el("form", { class: "pf-y-form", novalidate: true }, ana, mesaj, el("div", { class: "pf-y-eylem" }, btn("Vazgeç", "", () => p.kapat()), kaydet));
  const p = pencere(yeni ? (bol === "belgeler" ? "Yeni belge / etkinlik" : "Yeni bağlantı") : "Kaydı düzenle", form, { genis: true,
    kapaninca: async () => { for (const d of durumNesne.dosya?.yeniYuklenen() || []) { try { await depo.dosyaSil(oge, d); } catch { /* yoksay */ } } } });
  if (bol === "belgeler") dosyaBolumu(oge, (n) => { durumNesne.dosya = n; }).then((n) => form.querySelector("#pf-y-dosya-yer").replaceWith(n));

  const hataYaz = (m) => { mesaj.textContent = `⚠ ${m}`; mesaj.className = "pf-y-mesaj pf-y-hata"; mesaj.hidden = false; };
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const k = { ...oge, klasor: klasor.value, kisa: kisa.value.trim(), etiketler: etiketleriAl(etiket.g) };
    if (bol === "belgeler") {
      const a = alanlar;
      for (const [ad, d] of [["Tarih", a.tarih.value.trim()], ["Bitiş", a.bitis.value.trim()]]) if (d && !TARIH_RE.test(d)) return hataYaz(`${ad} biçimi: 2024, 2024-05 ya da 2024-05-12.`);
      if (a.baglanti.value.trim() && !guvenliUrl(a.baglanti.value.trim())) return hataYaz("Doğrulama bağlantısı http:// ya da https:// ile başlamalı.");
      Object.assign(k, { tur: a.tur.value, baslik: a.baslik.value.trim(), kurum: a.kurum.value.trim(), tarih: a.tarih.value.trim(), bitis: a.dolmaz.checked ? "" : a.bitis.value.trim(), sure_dolmaz: a.dolmaz.checked || undefined,
        yer: a.yer.value.trim(), rol: a.rol.value.trim(), baglanti: a.baglanti.value.trim(), baglanti_ad: a.baglantiAd.value.trim(), detay: a.detay.value.trim(),
        kimlikler: a.kimlikler.map((x) => ({ ad: x.ad.trim(), deger: x.deger.trim(), url: guvenliUrl(x.url) })).filter((x) => x.ad || x.deger || x.url) });
      k.dosyalar = durumNesne.dosya?.dosyalar() || [];
      if (!k.baslik) k.baslik = (k.dosyalar[0]?.orijinal || "").replace(/\.[^.]+$/, "");
      if (!k.baslik && !k.kurum && !k.kisa && !k.baglanti && !k.dosyalar.length && !k.detay) return hataYaz("Boş kayıt kaydedilmez: en az bir şey (başlık, dosya, bağlantı…) ekle.");
    } else {
      let u = alanlar.url.value.trim(); if (u && !/^[a-z][a-z0-9+.-]*:/i.test(u) && /^[^\s/]+\.[^\s/]+/.test(u)) u = `https://${u}`;
      if (u && !guvenliUrl(u)) return hataYaz("Adres http:// ya da https:// ile başlamalı.");
      Object.assign(k, { baslik: alanlar.baslik.value.trim(), url: u, ikon: alanlar.ikon.value.trim() });
      if (!k.baslik && !k.url) return hataYaz("En az bir başlık ya da adres gerekli.");
    }
    if (k.sira == null) k.sira = (Math.max(0, ...bolum().ogeler.map((o) => Number(o.sira) || 0)) + 10);
    kaydet.disabled = true;
    const kaldirilan = durumNesne.dosya?.kaldirilan() || [];
    durumNesne.dosya = null;                                  // kaydedildi: kapanışta yüklenenler silinmesin
    const s = await islem(() => depo.ogeKaydet(durum, bol, k, { istekGizli: gizli.disabled ? !!(eski && eski.gizli && eski.onceki !== "herkes") : gizli.checked, kaldirilanDosyalar: kaldirilan }), "✔ Kaydedildi.");
    if (s) { p.kapat(true); ciz(); } else { kaydet.disabled = false; }
  });
}

/* ------------------------------ liste ------------------------------ */
function eylemler(o) {
  const manuel = ui.sira === "manuel";
  return [
    btn("✏️ Düzenle", "pf-btn-kucuk", () => duzenleyici(o)),
    ui.sekme === "belgeler" ? kayitIndirMenusu(o, durum, (m, h) => bildir(m, h)) : null,
    btn(o.gizli ? "🌐 Yayınla" : "🔒 Gizle", "pf-btn-kucuk", async () => {
      const ad = o.baslik || "Başlıksız", bag = ui.sekme === "belgeler" ? "kayıt" : "bağlantı";
      const tamam = await onayIste(o.gizli
        ? { baslik: `“${ad}” yayınlansın mı?`, tehlikeli: true, onayMetin: "Evet, herkese açık yap", vazgecMetin: "Vazgeç", ozet: [`+ Bu ${bag} sayfada HERKESE görünür olur`, ...(ui.sekme === "belgeler" && (o.dosyalar || []).length ? ["+ Ekli dosyalar R2'de herkese açık alana taşınır"] : [])], not: "İstediğin an tekrar gizleyebilirsin." }
        : { baslik: `“${ad}” gizlensin mi?`, onayMetin: "Evet, gizle", vazgecMetin: "Vazgeç", ozet: [`− Bu ${bag} sayfadan kalkar; yalnızca sen görürsün`, ...(ui.sekme === "belgeler" && (o.dosyalar || []).length ? ["~ Ekli dosyalar R2'de özel alana taşınır"] : [])], not: "Silinmez; istediğin an tekrar yayınlayabilirsin." });
      if (tamam && await islem(() => depo.gizlilikDegistir(durum, ui.sekme, o.id, !o.gizli), o.gizli ? "Yayınlandı." : "Gizlendi.")) ciz();
    }),
    manuel ? btn("↑", "pf-btn-kucuk", () => tasi(o.id, -1), { "aria-label": "Yukarı taşı" }) : null,
    manuel ? btn("↓", "pf-btn-kucuk", () => tasi(o.id, 1), { "aria-label": "Aşağı taşı" }) : null,
    btn("🗑", "pf-btn-kucuk", async () => {
      const ad = o.baslik || "Başlıksız", dosyaN = (o.dosyalar || []).length;
      const tamam = await onayIste({ baslik: `“${ad}” silinsin mi?`, tehlikeli: true, onayMetin: "Evet, kalıcı sil", vazgecMetin: "Vazgeç",
        ozet: [`− ${ui.sekme === "belgeler" ? "Kayıt" : "Bağlantı"} kalıcı silinir`, ...(dosyaN ? [`− ${dosyaN} ekli dosya R2'den de silinir`] : []), "− Bu işlem geri alınamaz"], not: "Yalnızca sayfadan kaldırmak istiyorsan “Gizle”yi kullan." });
      if (tamam && await islem(() => depo.ogeSil(durum, ui.sekme, o.id), "Silindi.")) ciz();
    }, { "aria-label": "Sil" }),
  ];
}
async function tasi(id, yon, hedefId = null) {
  const hepsi = sirala(bolum().ogeler, "manuel"), idler = hepsi.map((o) => o.id), i = idler.indexOf(id);
  if (i < 0) return;
  let j;
  if (hedefId) j = idler.indexOf(hedefId);
  else {                                                         // görünen listedeki komşuyla yer değiştir
    const gorunen = gorunenler().map((o) => o.id), gi = gorunen.indexOf(id), komsu = gorunen[gi + yon];
    if (komsu == null) return; j = idler.indexOf(komsu);
  }
  if (j < 0 || j === i) return;
  idler.splice(i, 1); idler.splice(j, 0, id);
  if (await islem(() => depo.siraKaydet(durum, ui.sekme, idler), "Sıra kaydedildi.")) ciz();
}
function gorunenler() {
  const b = bolum();
  const secili = b.ogeler.filter((o) => (!ui.klasor || o.klasor === ui.klasor) && (!ui.tur || (o.tur || "diger") === ui.tur) && (!ui.gorunurluk || (ui.gorunurluk === "gizli" ? o.gizli : !o.gizli)) && aramaEslesir(aramaMetni(o, klasorAd(o.klasor)), ui.sorgu));
  return sirala(secili, ui.sira);
}

let listeKap, klasorKap, sayacKap;
function listeyiCiz() {
  const b = bolum(), ctx = { klasorAd, ac: (o) => ayrintiAc(o, ctx), eylemler };
  const secili = gorunenler();
  const kartlar = secili.map((o) => {
    const kart = ui.sekme === "belgeler" ? belgeKarti(o, ctx) : baglantiKarti(o, ctx);
    if (ui.sira === "manuel") {
      kart.draggable = true;
      kart.addEventListener("dragstart", (e) => { ui.surukle = o.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", o.id); kart.classList.add("pf-y-suruklenen"); });
      kart.addEventListener("dragend", () => { ui.surukle = null; kart.classList.remove("pf-y-suruklenen"); });
      kart.addEventListener("dragover", (e) => { if (ui.surukle) e.preventDefault(); });
      kart.addEventListener("drop", (e) => { e.preventDefault(); if (ui.surukle && ui.surukle !== o.id) tasi(ui.surukle, 0, o.id); });
    }
    return kart;
  });
  listeKap.className = ui.sekme === "belgeler" ? "pf-izgara" : "pf-link-liste";
  listeKap.replaceChildren(...(kartlar.length ? kartlar : [el("p", { class: "pf-bos", text: b.ogeler.length ? "Aramayla eşleşen kayıt yok." : "Henüz kayıt yok. “➕ Yeni” ile başla." })]));
  const gizli = b.ogeler.filter((o) => o.gizli).length;
  sayacKap.textContent = `${secili.length}/${b.ogeler.length} kayıt · ${b.ogeler.length - gizli} herkese açık · ${gizli} gizli${ui.sira === "manuel" ? " · ↑↓ ya da sürükle-bırak ile sırala" : ""}`;
}
function klasorleriCiz() {
  const b = bolum(), sayac = new Map(); for (const o of b.ogeler) sayac.set(o.klasor || "", (sayac.get(o.klasor || "") || 0) + 1);
  const chip = (id, ad, n) => el("button", { type: "button", class: "pf-chip", "aria-pressed": ui.klasor === id ? "true" : "false", text: `${ad} · ${n}`, onclick: () => { ui.klasor = id; klasorleriCiz(); listeyiCiz(); } });
  const sec = b.klasorler.find((k) => k.id === ui.klasor);
  klasorKap.replaceChildren(chip("", "Tümü", b.ogeler.length), ...sirala(b.klasorler.map((k) => ({ ...k, baslik: k.ad })), "manuel").map((k) => chip(k.id, `${k.gizli ? "🔒 " : ""}${k.ad}`, sayac.get(k.id) || 0)),
    btn("➕ Klasör", "pf-btn-kucuk", () => klasorPenceresi(null)),
    sec ? btn("✏️ Adı/gizliliği", "pf-btn-kucuk", () => klasorPenceresi(sec)) : null,
    sec ? btn("🗑 Klasörü sil", "pf-btn-kucuk", async () => {
      const n = (sec.id ? bolum().ogeler.filter((o) => o.klasor === sec.id).length : 0);
      const tamam = await onayIste({ baslik: `“${sec.ad}” klasörü silinsin mi?`, tehlikeli: true, onayMetin: "Evet, klasörü sil", vazgecMetin: "Vazgeç", ozet: ["− Klasör silinir", `~ İçindeki ${n} kayıt silinmez, klasörsüz kalır`], not: "Kayıtlar korunur." });
      if (tamam && await islem(() => depo.klasorSil(durum, ui.sekme, sec.id), "Klasör silindi.")) { ui.klasor = ""; ciz(); }
    }) : null);
}

function bolumPaneli() {
  const arama = el("input", { type: "search", class: "pf-arama", placeholder: ui.sekme === "belgeler" ? "Ara: belge, kurum, kimlik no, etiket, tarih…" : "Ara: başlık, açıklama, alan adı, etiket…", "aria-label": "Kayıtlarda ara", autocomplete: "off" });
  arama.value = ui.sorgu; let z; arama.addEventListener("input", () => { clearTimeout(z); z = setTimeout(() => { ui.sorgu = arama.value; listeyiCiz(); }, 120); });
  const sec = (etiket, secenekler, anahtar) => { const s = el("select", { class: "pf-sec", "aria-label": etiket }, ...secenekler.map(([v, a]) => el("option", { value: v, text: a }))); s.value = ui[anahtar]; s.addEventListener("change", () => { ui[anahtar] = s.value; listeyiCiz(); if (anahtar === "sira") ciz(); }); return s; };
  const turler = ui.sekme === "belgeler" ? sec("Tür", [["", "Tüm türler"], ...Object.entries(BELGE_TURLERI).map(([k, v]) => [k, `${v.ikon} ${v.ad}`])], "tur") : null;
  const siralar = sec("Sıralama", ui.sekme === "belgeler" ? [["tarih", "Yeniden eskiye"], ["tarih-eski", "Eskiden yeniye"], ["manuel", "Benim sıralamam"], ["ad", "A → Z"]] : [["manuel", "Benim sıralamam"], ["ad", "A → Z"]], "sira");
  klasorKap = el("div", { class: "pf-klasorler" }); listeKap = el("div"); sayacKap = el("p", { class: "pf-sonuc", role: "status" });
  const yeni = btn("➕ Yeni", "pf-btn-birincil", () => duzenleyici(null));
  const bolge = el("div", {}, el("div", { class: "pf-arac" }, arama, turler, sec("Görünürlük", [["", "Hepsi"], ["acik", "Herkese açık"], ["gizli", "Gizli"]], "gorunurluk"), siralar, yeni), klasorKap, sayacKap, listeKap);
  klasorleriCiz(); listeyiCiz();
  return bolge;
}

/* ------------------------------ belge türleri (ad/ikon düzenle, yeni ekle) ------------------------------ */
function turYoneticisi() {
  const kap = el("div", { class: "pf-tur-yonetici" }, el("h4", { text: "Belge türleri" }), el("p", { class: "pf-not", text: "Adı ve simgeyi değiştirebilir, yeni tür ekleyebilirsin. Yerleşik türler silinmez (kayıtların bozulmaması için)." }));
  const satirlar = [];
  const satirEkle = (k, v) => {
    const ad = girdi(v.ad, { maxlength: "40", "aria-label": "Tür adı" }), ikon = girdi(v.ikon, { maxlength: "4", "aria-label": "Simge", class: "pf-y-girdi pf-tur-ikon" });
    const satir = el("div", { class: "pf-tur-satir" }, ikon, ad);
    satirlar.push({ k, ad, ikon }); kap.append(satir);
  };
  Object.entries(BELGE_TURLERI).forEach(([k, v]) => satirEkle(k, v));
  const yeniAd = girdi("", { maxlength: "40", placeholder: "Yeni tür adı", "aria-label": "Yeni tür adı" }), yeniIkon = girdi("📌", { maxlength: "4", "aria-label": "Yeni tür simgesi", class: "pf-y-girdi pf-tur-ikon" });
  kap.append(el("div", { class: "pf-tur-satir" }, yeniIkon, yeniAd, btn("＋ Ekle", "", () => {
    const ad = yeniAd.value.trim(); if (!ad) { yeniAd.focus(); return; }
    const k = `t_${Math.random().toString(36).slice(2, 8)}`; BELGE_TURLERI[k] = { ad, ikon: yeniIkon.value || "📌" };
    satirEkle(k, BELGE_TURLERI[k]); yeniAd.value = "";
  })));
  kap.append(btn("💾 Türleri kaydet", "pf-btn-birincil", async () => {
    const ozel = {}; satirlar.forEach((s) => { const ad = s.ad.value.trim(); if (ad) ozel[s.k] = { ad, ikon: s.ikon.value.trim() || "📎" }; });
    if (await islem(() => depo.ayarKaydet(durum, { belge_turleri: ozel }), "Türler kaydedildi.")) { belgeTurleriUygula(ozel); ciz(); }
  }));
  return kap;
}

/* ------------------------------ ayarlar sekmesi ------------------------------ */
function ayarPaneli() {
  const a = durum.ayar, kap = el("div", { class: "pf-y-ayar" });
  const anahtar = (etiket, ipucu, deger, degisince) => { const c = el("input", { type: "checkbox", role: "switch" }); c.checked = deger; c.addEventListener("change", () => degisince(c)); return el("label", { class: "pf-y-ayar-satir" }, c, el("span", {}, el("strong", { text: etiket }), el("small", { class: "pf-not", text: ipucu }))); };
  const kapat = async (c, adlar, mesajKapat, anahtarAdi) => {
    const acik = c.checked, n = adlar.reduce((t, b) => t + durum.bolumler[b].ogeler.filter((o) => !o.gizli).length + durum.bolumler[b].klasorler.filter((k) => !k.gizli).length, 0);
    let indeks = false, indeksKapat = true;
    if (!acik) {
      if (!(await onayIste({ baslik: "Kapatılsın mı?", tehlikeli: true, onayMetin: "Evet, kapat", ozet: [`${mesajKapat} Ziyaretçiler (${n} herkese açık kayıt/klasör dahil) hiçbir veriye ve PDF’e ulaşamaz; eski adresler 404 verir.`], not: "Kayıtların silinmez; yeniden açınca aynen geri gelir. Arama motoru görünürlüğü de otomatik kapanır." }))) { c.checked = true; return; }
      if (anahtarAdi === "sayfa_acik" && a.arama_motoru_acik === true) {
        indeksKapat = await onayIste({ baslik: "Arama motorlarından da çıkarılsın mı?", onayMetin: "Evet, indeksten çıkar", vazgecMetin: "Hayır, tercih kalsın", ozet: ["Evet dersen “Arama motorlarında görünsün” de kapanır. Hayır dersen sayfa kapalı kalır (zaten noindex olur) ama tercih saklanır; sayfayı yeniden açarken sorulur."], not: "Google gibi motorların önbelleğinden kalkması günler sürebilir." });
      }
    } else if (anahtarAdi === "sayfa_acik") {
      // Herkese açmadan ÖN ONAY (son kez): ziyaretçilerin neyi göreceği açıkça yazılır; ardından arama motoru tercihi sorulur.
      if (!(await onayIste({ baslik: "Profil sayfası HERKESE açılsın mı?", tehlikeli: true, onayMetin: "Evet, herkese aç", vazgecMetin: "Vazgeç", ozet: [`Sayfa yayına girer: ${durum.bolumler.belgeler.ogeler.filter((o) => !o.gizli).length} herkese açık belge/etkinlik ve ${durum.bolumler.baglantilar.ogeler.filter((o) => !o.gizli).length} bağlantı ziyaretçilere görünür; PDF’ler indirilebilir.`], not: "“Gizli” işaretli kayıtlar görünmez. İstediğin an tekrar kapatabilirsin." }))) { c.checked = false; return; }
      indeks = await onayIste({ baslik: "Arama motorlarında da görünsün mü?", onayMetin: "Evet, indekslensin", vazgecMetin: "Hayır, yalnızca adresi bilenler", ozet: ["Evet dersen Google gibi arama motorları sayfayı indeksleyebilir. Hayır dersen sayfa açık olur ama aramalarda çıkmaz (noindex)."], not: "Bunu daha sonra “Arama motorlarında görünsün” anahtarından değiştirebilirsin." });
    }
    const s = await islem(async () => {
      if (!acik) { await depo.ayarKaydet(durum, { [anahtarAdi]: false, ...(anahtarAdi === "sayfa_acik" && indeksKapat ? { arama_motoru_acik: false } : {}) }); return 0; }
      await depo.ayarKaydet(durum, { [anahtarAdi]: true, ...(anahtarAdi === "sayfa_acik" ? { arama_motoru_acik: indeks } : {}) });
      return 0;
    }, acik ? "Açıldı." : "Kapatıldı.");
    if (s === null) c.checked = !acik;
    else { try { sessionStorage.removeItem("aea_profil_menu"); } catch { /* yok say */ } }   // menü bağlantısı hemen güncellensin
    ciz();
  };
  const baslik = girdi(a.baslik, { maxlength: "60" }), bBaslik = girdi(a.belgeler_baslik, { maxlength: "60" }), lBaslik = girdi(a.baglantilar_baslik, { maxlength: "60" }), aciklama = girdi(a.aciklama, { maxlength: "300" });
  const sirSec = (deger, secenekler) => { const s = el("select", { class: "pf-y-girdi" }, ...secenekler.map(([v, t]) => el("option", { value: v, text: t }))); s.value = deger; return s; };
  const bSira = sirSec(a.belgeler_siralama || "tarih", [["tarih", "Yeniden eskiye (tarih)"], ["tarih-eski", "Eskiden yeniye"], ["manuel", "Benim sıralamam"], ["ad", "A → Z"]]);
  const lSira = sirSec(a.baglantilar_siralama || "manuel", [["manuel", "Benim sıralamam"], ["ad", "A → Z"]]);
  const cv = anahtar("CV düğmesi", "Profil sayfasının üstünde, ana sayfadaki CV ile aynı dosyaya giden düğme.", a.cv_goster !== false, (c) => islem(() => depo.ayarKaydet(durum, { cv_goster: c.checked }), "Kaydedildi."));
  const kaydetMetin = btn("💾 Başlık ve sıralamaları kaydet", "pf-btn-birincil", () => islem(() => depo.ayarKaydet(durum, { baslik: baslik.value.trim() || "Profil", aciklama: aciklama.value.trim(), belgeler_baslik: bBaslik.value.trim() || "Belgeler & Etkinlikler", baglantilar_baslik: lBaslik.value.trim() || "Bağlantılar", belgeler_siralama: bSira.value, baglantilar_siralama: lSira.value }), "Kaydedildi."));
  let bekleyen = 0; for (const b of Object.keys(BOLUMLER)) { const g = depo.geriYayinlanabilirler(durum, b); bekleyen += g.ogeler.length + g.klasorler.length; }
  kap.append(
    el("div", { class: "pf-bildirim", role: "note" }, el("p", { text: "🔒 Tüm Profil verisi Supabase’te, dosyalar Cloudflare R2’dedir; GitHub’a hiçbir şey yazılmaz. Kapalı sayfa/bölümde ziyaretçiler hiçbir veri/PDF alamaz; yalnızca sen ve yetkilendirdiğin yönetici görür." })),
    anahtar("Profil sayfası herkese açık", "Kapalıyken menüde görünmez; adres açılırsa “yayında değil” yazar; sitemap ve indeksten çıkar.", a.sayfa_acik !== false, (c) => kapat(c, Object.keys(BOLUMLER), "Profil sayfası tamamen kapatılacak.", "sayfa_acik")),
    anahtar("🔎 Arama motorlarında görünsün", "Yalnızca sayfa açıkken etkilidir. Kapalıyken sayfa noindex olur (Google vb. listelemez).", a.arama_motoru_acik === true, (c) => islem(async () => { if (c.checked && a.sayfa_acik === false) throw new Error("Önce Profil sayfasını herkese aç."); await depo.ayarKaydet(durum, { arama_motoru_acik: c.checked }); }, "Kaydedildi.").then((r) => { if (r === null) c.checked = !c.checked; })),
    anahtar("🎓 Belgeler & Etkinlikler bölümü açık", "Kapatınca yalnızca bu bölüm gizlenir.", a.belgeler_acik !== false, (c) => kapat(c, ["belgeler"], "Belgeler bölümü kapatılacak.", "belgeler_acik")),
    anahtar("🔗 Bağlantılar bölümü açık", "Kapatınca yalnızca bu bölüm gizlenir.", a.baglantilar_acik !== false, (c) => kapat(c, ["baglantilar"], "Bağlantılar bölümü kapatılacak.", "baglantilar_acik")),
    cv,
    bekleyen ? el("div", { class: "pf-bildirim" }, el("p", { text: `${bekleyen} kayıt/klasör, kapatma sırasında gizlendi ve geri yayınlanmayı bekliyor.` }), btn("↩ Hepsini geri yayınla", "", async () => { if (await islem(async () => { for (const b of Object.keys(BOLUMLER)) await depo.geriYayinla(durum, b); }, "Geri yayınlandı (kapalı bölüm/klasördekiler gizli kalır).")) ciz(); })) : null,
    el("div", { class: "pf-y-izgara" }, alan("Sayfa başlığı", baslik), alan("Sayfa açıklaması", aciklama), alan("Belgeler sekme adı", bBaslik), alan("Bağlantılar sekme adı", lBaslik), alan("Belgeler varsayılan sırası", bSira), alan("Bağlantılar varsayılan sırası", lSira)),
    kaydetMetin,
    turYoneticisi(),
    belgeAraclariPaneli(durum, (m, h) => bildir(m, h), ciz),
    el("p", { class: "pf-not" }, "Değişiklikler anında yansır (derleme beklenmez). ", el("a", { href: "../icerik/profil.html", target: "_blank", rel: "noopener", text: "Profil sayfasını aç ↗" })),
    el("p", { class: "pf-not", text: "Dosyalar arama motorlarına kapalıdır (noindex); sayfadaki metinler ise sayfa açıkken indekslenebilir. Gizli kayıtlar hiçbir yerde indekslenmez." }),
  );
  return kap;
}

/* ------------------------------ ana çizim ------------------------------ */
function ciz() {
  const sekmeler = el("div", { class: "pf-sekmeler", role: "tablist" },
    ...[["belgeler", `${BOLUMLER.belgeler.ikon} Belgeler & Etkinlikler (${durum.bolumler.belgeler.ogeler.length})`], ["baglantilar", `${BOLUMLER.baglantilar.ikon} Bağlantılar (${durum.bolumler.baglantilar.ogeler.length})`], ["ayar", "⚙️ Sayfa & Görünürlük"]]
      .map(([id, ad]) => el("button", { type: "button", role: "tab", class: "pf-sekme", "aria-selected": ui.sekme === id ? "true" : "false", text: ad, onclick: () => { if (ui.sekme !== id) { ui.sekme = id; ui.klasor = ""; ui.tur = ""; ui.sorgu = ""; ui.gorunurluk = ""; ui.sira = ""; } ciz(); } })));
  if (ui.sekme !== "ayar" && !ui.sira) ui.sira = ui.sekme === "belgeler" ? durum.ayar.belgeler_siralama || "tarih" : durum.ayar.baglantilar_siralama || "manuel";
  mesajKutusu = el("p", { class: "pf-y-mesaj", role: "status", "aria-live": "polite", hidden: true });
  kok.replaceChildren(sekmeler, mesajKutusu, ui.sekme === "ayar" ? ayarPaneli() : bolumPaneli());
}

async function basla() {
  if (!kok) return;
  kok.replaceChildren(el("p", { class: "muted", text: "Yükleniyor…" }));
  try {
    const { data: yetki, error } = await supabase.rpc("profil_yetkili");
    if (error || yetki !== true) { kok.replaceChildren(el("p", { class: "auth-message error", text: "Bu bölüm yalnızca Site Sahibi ve yetkilendirilmiş yöneticiler içindir (Yetki Ayarları › Özellikler › Profil)." })); return; }
    durum = await depo.yukle();
    belgeTurleriUygula(durum.ayar?.belge_turleri);
    ciz();
  } catch (h) {
    kok.replaceChildren(el("p", { class: "auth-message error", role: "alert", text: `Profil verisi yüklenemedi: ${trHata(h)}` }), btn("Yeniden dene", "", basla));
  }
}
basla();
