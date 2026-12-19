/*
 * assets/js/donusturucu/donusturucu.js — Evrensel Dosya Dönüştürücü & Tarayıcı İçi Belge Düzenleyici (panel girişi).
 * -----------------------------------------------------------------------
 *  GİZLİLİK : Dosyalar yalnızca bu sekmenin belleğinde (File/Blob/ArrayBuffer) tutulur. Supabase'e, R2'ye, Worker'a ya da
 *             herhangi bir sunucuya gönderilmez. Ağ trafiği yalnızca açık kaynak kütüphane kodunun (CDN) indirilmesidir.
 *  GUARD    : Modül, kütüphane yüklemeden ve arayüz kurmadan ÖNCE donusturucu_yetkisi_var_mi() RPC'sini sorar
 *             (menü gizleme + hash yönlendirme dashboard.js'te; bu ikinci, derinlemesine savunma katmanıdır).
 *  BELLEK   : her indirme sonrası URL.revokeObjectURL; düzenleyici kapanınca PDF.js belgeleri/tuvaller serbest bırakılır.
 * -----------------------------------------------------------------------
 */
import { supabase, showMessage } from "../core/supabase-client.js";
import { el, bos, dugme, ilerlemeCubugu, bayt, indir, tumUrlleriSerbestBirak, onayIste, formIste, hataMetni, adsizAl, uzantiAl, dosyaAdiTemizle, metinOku, isBaglami, IptalHatasi } from "./ortak.js";
import { FORMATLAR, turBul, hedefler, cokluDegerlendir, duzenleyiciTuru, vurguDili } from "./tur-matrisi.js";
import { donustur, zipPaketle, pdfBirlestir, htmldenCikti, pdfSayfaGorselleri } from "./donustur.js";
import { cikisDestekleniyor } from "./motor-gorsel.js";
import { belgeHtmlAl } from "./belge-oku.js";
import { veriDonustur } from "./motor-veri.js";
import { kutuphaneListesi } from "./cdn.js";
import { sifirla as bellekSifirla, kaydet as bellekKaydet, dugumKaydet } from "./bellek.js";
import { ayrilmaKancasiKaydet, sekmeSifirlamaKaydet } from "../core/gezinme-kilidi.js";
import { sunucuHedefleri, sunucuOrtakHedefler, sunucuTahminSn, yerelTahminSn, SUNUCU_UYKU_NOTU } from "./sunucu-matris.js";
import { sunucuyuTemizle, sunucudaDonustur } from "./sunucu-donustur.js";
import { sunucuUyandirKutusu } from "../core/sunucu-uyandir.js";
import { UYARI_ESIGI, buyukDosyaUyarisi, yerelYonerge } from "./buyuk-dosya.js";
import { hata as trHata } from "../core/hata-metni.js";

const MAKS_TEK = 250 * 1024 * 1024;
const MAKS_TOPLAM = 500 * 1024 * 1024;
const KABUL = ".pdf,.docx,.doc,.odt,.rtf,.xlsx,.xls,.ods,.odp,.html,.htm,.md,.markdown,.txt,.epub,.pptx,.ppt,.pps,.ppsx,.jpg,.jpeg,.png,.webp,.avif,.bmp,.ico,.svg,.gif,.heic,.heif,.csv,.tsv,.json,.xml,.js,.ts,.css,.py,.yml,.yaml,.sql,.sh,.ini,.log";

const kok = document.getElementById("dn-kok");
const mesajEl = document.getElementById("dn-mesaj");
const bildir = (m, t = "info") => { if (mesajEl) { if (!m) { mesajEl.hidden = true; mesajEl.textContent = ""; } else showMessage(mesajEl, m, t); } };

let dosyalar = []; // {file, tur, uzanti, kod}
let hedef = null;
let calisiyor = null; // isBaglami
let duzenleyici = null; // {tur, nesne, dosyaAdi, ...}
let kirliBekci = null;

const ustUyandir = sunucuUyandirKutusu({ hedef: "belge" });
const girdi = el("input", { type: "file", multiple: true, accept: KABUL, hidden: true, "aria-label": "Dosya seç" });
const liste = el("ul", { class: "dn-dosyalar", "aria-label": "Seçilen dosyalar" });
const ilerleme = ilerlemeCubugu();
const kontrolAlani = el("div", { class: "dn-kontrol" });
const ana = el("div", { class: "dn-ana" });
const calismaAlani = el("div", { class: "dn-calisma", hidden: true });

/* ------------------------------ dosya seçimi ------------------------------ */

function dosyalariAl(fl) {
  bildir("");
  const yeni = [];
  const reddedilen = [];
  const uyarilar = [];
  for (const f of fl) {
    const t = turBul(f);
    if (!t.tur) reddedilen.push(f.name);
    else if (f.size === 0) reddedilen.push(`${f.name} (boş)`);
    else if (f.size > MAKS_TEK) reddedilen.push(`${f.name} (${bayt(f.size)} > 250 MB sınırı) — ${yerelYonerge(f.name)}`);
    else { yeni.push({ file: f, ...t }); if (f.size > UYARI_ESIGI) uyarilar.push(buyukDosyaUyarisi(f.name, bayt(f.size))); }
  }
  const toplam = [...dosyalar, ...yeni].reduce((a, d) => a + d.file.size, 0);
  if (toplam > MAKS_TOPLAM) { bildir("Toplam boyut 500 MB'ı aşıyor; tarayıcı belleği için dosyaları parçalara böl.", "error"); return; }
  dosyalar = [...dosyalar, ...yeni];
  delete SECENEK.sunucu;   // yöntem seçimi her yeni dosya kümesinde varsayılana döner
  if (reddedilen.length) bildir(`Desteklenmeyen/uygunsuz dosya atlandı: ${reddedilen.join(" · ")}`, "error");
  else if (uyarilar.length) bildir(uyarilar.join(" "), "info");
  hedef = null;
  ciz();
}

function dosyalariTemizle() {
  dosyalar = [];
  hedef = null;
  bildir("");
  ilerleme.gizle();
  ciz();
}

/* ------------------------------ arayüz ------------------------------ */

function gizlilikRozeti() {
  const det = el("details", { class: "dn-gizlilik ui-cekmece", role: "note" },
    el("summary", {}, el("span", { "aria-hidden": "true", text: "🔒 " }), el("b", { text: "Dosyaların cihazından çıkmaz." })),
    el("div", { class: "ui-cekmece-icerik" }, el("p", { class: "dn-muted", text: "İşlem tarayıcında yapılır. Tek istisna: “Sunucuda” yöntemini sen seçersen dosya yalnızca o işlem için gönderilir, saklanmaz." })));
  return det;
}

function dropzone() {
  const dz = el("div", { class: "dn-dropzone", role: "button", tabindex: "0", "aria-label": "Dosya seçmek için tıkla ya da dosyaları buraya bırak" },
    el("span", { class: "dn-dropzone-ikon", "aria-hidden": "true", text: "📂" }),
    el("strong", { text: "Dosyanı buraya bırak ya da seçmek için dokun" }),
    el("span", { class: "dn-muted", text: "PDF, Word, Markdown, metin/kod, EPUB, HTML, görsel (JPG, PNG, WebP, AVIF, SVG, BMP, ICO, GIF, HEIC), CSV, JSON, XML" }));
  dz.addEventListener("click", () => { ustUyandir.uyandir?.(); girdi.click(); });   // dosya seçici açılırken sunucu arka planda uyanır
  dz.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); girdi.click(); } });
  for (const o of ["dragenter", "dragover"]) dz.addEventListener(o, (e) => { e.preventDefault(); dz.classList.add("dn-surukle"); });
  for (const o of ["dragleave", "drop"]) dz.addEventListener(o, (e) => { e.preventDefault(); dz.classList.remove("dn-surukle"); });
  dz.addEventListener("drop", (e) => { if (e.dataTransfer?.files?.length) dosyalariAl([...e.dataTransfer.files]); });
  return dz;
}
girdi.addEventListener("change", () => { ustUyandir.uyandir?.(); dosyalariAl([...girdi.files]); girdi.value = ""; });

function dosyaListesiCiz() {
  bos(liste);
  dosyalar.forEach((d, i) => {
    const sil = dugme({ ikon: "✕", kucuk: true, tur: "hayalet", "aria-label": `${d.file.name} dosyasını kaldır`, title: "Kaldır" });
    sil.addEventListener("click", () => { dosyalar.splice(i, 1); hedef = null; delete SECENEK.sunucu; ciz(); });
    const adDegis = dugme({ ikon: "✎", kucuk: true, tur: "hayalet", "aria-label": `${d.file.name} dosyasının adını değiştir`, title: "Adı değiştir" });
    adDegis.addEventListener("click", async () => {
      const v = await formIste({ baslik: "Dosya adını değiştir", aciklama: `Uzantı (.${uzantiAl(d.file.name) || d.uzanti || ""}) korunur.`, alanlar: [{ ad: "ad", etiket: "Yeni ad", tur: "text", deger: adsizAl(d.file.name) }], tamam: "Kaydet" });
      if (!v) return;
      const taban = dosyaAdiTemizle(v.ad, adsizAl(d.file.name));
      const uz = uzantiAl(d.file.name);
      d.file = new File([d.file], uz ? `${taban}.${uz}` : taban, { type: d.file.type, lastModified: d.file.lastModified });
      ciz();
    });
    liste.append(el("li", { class: "dn-dosya" }, el("span", { class: "dn-rozet", text: FORMATLAR[d.tur].ad }), el("span", { class: "dn-dosya-ad", title: d.file.name, text: d.file.name }), el("span", { class: "dn-dosya-meta", text: bayt(d.file.size) }), adDegis, sil));
  });
}

async function hedefSecenekleri(turler) {
  const adaylar = turler;
  const sonuc = [];
  for (const h of adaylar) {
    if (h === "webp" && !(await cikisDestekleniyor("image/webp"))) continue;
    if (h === "avif" && !(await cikisDestekleniyor("image/avif"))) continue;
    sonuc.push(h);
  }
  return sonuc;
}

let kontrolTur = 0;
async function kontrolCiz() {
  // YARIŞ DÜZELTMESİ: hedefSecenekleri() await ettiği için art arda çağrılar (hızlı tıklama, dosya ekleme) aynı kontrolAlani'na
  // iki kez çizim yapıp arayüzü çoğaltıyordu. Yalnızca EN SON çağrı çizer; eskiler await sonrası sessizce çıkar.
  const tur = ++kontrolTur;
  bos(kontrolAlani);
  if (!dosyalar.length) return;
  const turler = dosyalar.map((d) => d.tur);
  let hedefListesi;
  let uyum;
  if (dosyalar.length === 1) { hedefListesi = hedefler(turler[0]); uyum = { uygun: true }; }
  else {
    uyum = cokluDegerlendir(turler);
    hedefListesi = uyum.uygun ? uyum.hedefler : [];
  }
  const edTur = dosyalar.length === 1 ? duzenleyiciTuru(turler[0]) : (uyum.aile === "pdf" ? "pdf" : null);

  const modKart = el("div", { class: "dn-kart" }, el("h2", { text: "Ne yapmak istersin?" }));
  const modlar = el("div", { class: "dn-modlar" });
  const hizli = dugme({ tur: "ikincil", class: "dn-mod", "aria-pressed": "true" });
  hizli.append(el("strong", { text: "⚡ Hızlı Dönüştür" }), el("small", { text: "Hedef biçimi seç, tek tıkla dönüştür ve indir." }));
  const duzenle = dugme({ tur: "ikincil", class: "dn-mod", disabled: !edTur });
  duzenle.append(el("strong", { text: "✏️ Aç ve Düzenle" }), el("small", { text: edTur ? "Tarayıcı içi düzenleyicide aç, düzenle, istediğin biçimde kaydet." : "Bu dosya türü/kombinasyonu için düzenleyici yok." }));
  duzenle.addEventListener("click", () => duzenleyiciAc());
  modlar.append(hizli, duzenle);
  modKart.append(modlar);
  kontrolAlani.append(modKart);

  if (dosyalar.length > 1 && !uyum.uygun) { kontrolAlani.append(el("div", { class: "dn-uyari", role: "alert", text: uyum.mesaj || "Bu dosya kombinasyonu desteklenmiyor." })); return; }
  // ---- YÖNTEM: Tarayıcıda (cihazdan çıkmaz) ↔ Sunucuda (LibreOffice, birebir). Kullanıcı AÇIKÇA seçer. ----
  const yerelVar = hedefListesi.length > 0;
  const sunucuH = dosyalar.length === 1 ? sunucuHedefleri(turler[0]) : sunucuOrtakHedefler(turler);
  const sunucuVar = sunucuH.length > 0;
  if (!yerelVar && !sunucuVar) { kontrolAlani.append(el("div", { class: "dn-uyari", text: "Bu dosya için dönüştürme hedefi yok." })); return; }
  let yontem = "tarayici";
  if (!yerelVar) yontem = "sunucu";
  else if (sunucuVar && (SECENEK.sunucu === "1" || (SECENEK.sunucu == null && turler.includes("ppt")))) yontem = "sunucu";
  SECENEK.sunucu = yontem === "sunucu" ? "1" : "0";

  if (yerelVar && sunucuVar) {
    const yk = el("div", { class: "dn-kart dn-yontem-kart" }, el("h2", { text: "Dönüştürme yöntemi" }));
    const sat = el("div", { class: "dn-modlar", role: "group", "aria-label": "Dönüştürme yöntemi" });
    const yb = (anahtar, baslik, alt) => {
      const b = dugme({ tur: "ikincil", class: "dn-mod", "aria-pressed": String(yontem === anahtar) });
      b.append(el("strong", { text: `${yontem === anahtar ? "✓ " : ""}${baslik}` }), el("small", { text: alt }));
      b.addEventListener("click", () => { SECENEK.sunucu = anahtar === "sunucu" ? "1" : "0"; hedef = null; kontrolCiz(); });
      return b;
    };
    sat.append(
      yb("tarayici", "💻 Tarayıcıda", "Dosya cihazından HİÇ çıkmaz. Hızlı; ama düzen birebir olmayabilir (özellikle eski .ppt, PDF→Word)."),
      yb("sunucu", "🖥️ Sunucuda (LibreOffice)", "Word, Excel, PowerPoint, PDF, ODF, RTF… arasında en sadık dönüşüm. Dosya yalnızca bu işlem için gönderilir, saklanmaz; günlük kotan düşer."));
    yk.append(sat);
    kontrolAlani.append(yk);
  } else if (!yerelVar) {
    kontrolAlani.append(el("div", { class: "dn-uyari", role: "note", text: "🖥️ Bu tür sunucuda dönüştürülür; dosya saklanmaz, günlük kotan düşer." }));
  }

  const hamListe = yontem === "sunucu" ? sunucuH : hedefListesi.filter((h) => h !== "pdf-birlestir");
  const suzulmus = yontem === "sunucu" ? hamListe : await hedefSecenekleri(hamListe);
  if (tur !== kontrolTur) return; // daha yeni bir çizim başladı
  const tumHedefler = yontem !== "sunucu" && hedefListesi.includes("pdf-birlestir") ? ["pdf-birlestir", ...suzulmus] : suzulmus;
  if (!tumHedefler.includes(hedef)) hedef = null;

  const hedefAdi = (h) => (h === "pdf-birlestir" ? "PDF'leri birleştir" : (h === "pdf" && uyum.aile === "gorsel" && dosyalar.length > 1 ? "Tek PDF (birleştir)" : FORMATLAR[h]?.ad || h));
  const kart = el("div", { class: "dn-kart" }, el("h2", { text: "Hangi biçime dönüşsün?" }));
  const hedefSatiri = el("div", { class: "dn-hedefler", role: "group", "aria-label": "Hedef biçim" });
  for (const h of tumHedefler) {
    const d = dugme({ metin: `${h === hedef ? "✓ " : ""}${hedefAdi(h)}`, "aria-pressed": String(h === hedef) });
    d.addEventListener("click", () => { hedef = h; kontrolCiz(); });
    hedefSatiri.append(d);
  }
  kart.append(hedefSatiri);

  // Seçimin ÖZETİ: kullanıcı neyin neye, hangi yöntemle ve yaklaşık ne kadar sürede dönüşeceğinden emin olsun.
  const toplamBayt = dosyalar.reduce((a, d) => a + d.file.size, 0);
  const tahmin = !hedef ? 0 : yontem === "sunucu" ? dosyalar.reduce((a, d) => a + sunucuTahminSn(d.file.size), 0) : dosyalar.reduce((a, d) => a + yerelTahminSn(d.file.size, d.tur, hedef), 0);
  const kaynakAd = dosyalar.length === 1 ? FORMATLAR[turler[0]].ad : `${dosyalar.length} dosya`;
  kart.append(el("p", { class: `dn-ozet${hedef ? " dn-ozet--secili" : ""}`, role: "status", text: hedef
    ? `Seçimin: ${kaynakAd} → ${hedefAdi(hedef)} · ${yontem === "sunucu" ? "🖥️ Sunucuda" : "💻 Tarayıcıda"} · tahmini süre ≈ ${tahmin < 60 ? `${Math.max(tahmin, 3)} sn` : `${Math.round(tahmin / 60)} dk`} (${bayt(toplamBayt)})${yontem === "sunucu" ? `. ${SUNUCU_UYKU_NOTU}` : ""}`
    : "Önce yukarıdan hedef biçimi seç; seçimin burada görünür." }));

  const secenek = secenekCiz(turler, hedef, uyum);
  if (secenek) kart.append(secenek);

  const git = dugme({ metin: hedef ? `${hedefAdi(hedef)} olarak dönüştür ve indir` : "Önce hedef biçimi seç", ikon: "⬇", tur: "birincil", disabled: !hedef || !!calisiyor });
  const iptal = dugme({ metin: "İptal", hidden: !calisiyor });
  git.addEventListener("click", () => hizliDonustur(git, iptal, tahmin));
  iptal.addEventListener("click", () => calisiyor?.iptal());
  kart.append(el("div", { class: "dn-eylemler" }, git, iptal), ilerleme.el);
  if (turler.includes("pdf") && hedef && yontem !== "sunucu" && !["png", "jpg", "webp", "pdf-birlestir"].includes(hedef)) kart.append(el("p", { class: "dn-muted", text: "Not: Tarayıcıda düzen birebir korunmaz; daha sadık sonuç için “Sunucuda” yöntemini dene. Taranmış PDF'de OCR yok." }));
  kontrolAlani.append(kart);
}

const SECENEK = {};
function secenekCiz(turler, h, uyum) {
  if (!h) return null;
  const alanlar = [];
  const sec = (ad, etiket, secenekler, varsayilan) => {
    const s = el("select", { class: "dn-select", "aria-label": etiket }, ...secenekler.map(([d, e]) => el("option", { value: d, text: e })));
    s.value = SECENEK[ad] ?? varsayilan;
    s.addEventListener("change", () => { SECENEK[ad] = s.value; });
    return el("label", {}, etiket, s);
  };
  const gorselKaynak = (uyum.aile === "gorsel") || FORMATLAR[turler[0]]?.aile === "gorsel";
  if (gorselKaynak && ["jpg", "webp", "avif"].includes(h)) {
    const r = el("input", { type: "range", min: 40, max: 100, step: 1, value: SECENEK.kalite ?? 92, "aria-label": "Kalite" });
    const v = el("span", { text: `%${r.value}` });
    r.addEventListener("input", () => { SECENEK.kalite = r.value; v.textContent = `%${r.value}`; });
    alanlar.push(el("label", {}, "Kalite", r, v));
  }
  if (gorselKaynak && h === "ico") alanlar.push(sec("ico", "Simge boyutları", [["coklu", "Çoklu (16–256 px)"], ["32", "Yalnız 32 px"], ["64", "Yalnız 64 px"], ["256", "Yalnız 256 px"]], "coklu"));
  if (gorselKaynak && h === "pdf") alanlar.push(sec("sayfa", "Sayfa boyutu", [["gorsel", "Görselin boyutu"], ["a4", "A4'e sığdır"]], "gorsel"));
  if (turler.includes("pdf") && ["png", "jpg", "webp"].includes(h)) alanlar.push(sec("olcek", "Çözünürlük", [["1", "Düşük (1×)"], ["1.5", "Orta (1,5×)"], ["2", "Yüksek (2×)"], ["3", "Çok yüksek (3×)"]], "2"));
  if (FORMATLAR[turler[0]]?.aile === "veri") {
    alanlar.push(sec("ayirac", "CSV ayracı", [["", "Otomatik / virgül"], [",", "Virgül ( , )"], [";", "Noktalı virgül ( ; )"], ["\t", "Sekme"], ["|", "Dikey çizgi ( | )"]], ""));
    if (h === "csv") alanlar.push(sec("bom", "UTF-8 BOM (Excel'de Türkçe karakterler)", [["1", "Ekle (önerilir)"], ["0", "Ekleme"]], "1"));
  }
  return alanlar.length ? el("div", { class: "dn-secenekler" }, ...alanlar) : null;
}

function ctxOlustur(uyarilar, isCtx) {
  const s = SECENEK;
  return {
    ilerle: (o, m) => ilerleme.ayarla(o, m),
    iptalKontrol: () => isCtx.kontrol(),
    uyarilar,
    kalite: s.kalite ? Number(s.kalite) / 100 : undefined,
    sayfaBoyutu: s.sayfa || "gorsel",
    icoBoyutlari: s.ico && s.ico !== "coklu" ? [Number(s.ico)] : undefined,
    olcek: s.olcek ? Number(s.olcek) : 2,
    ayirac: s.ayirac || undefined,
    bom: s.bom !== "0",
    sunucu: s.sunucu === "1",
    parola: async (yanlis) => { const v = await formIste({ baslik: "PDF parola korumalı", aciklama: yanlis ? "Parola yanlış, tekrar dene." : "Bu PDF'i okumak için parola gerekli (parola cihazından çıkmaz).", alanlar: [{ ad: "p", etiket: "Parola", tur: "password" }], tamam: "Aç" }); return v ? v.p : null; },
  };
}

async function hizliDonustur(git, iptal, tahmin = 0) {
  if (!hedef || calisiyor) return;
  bildir("");
  const uyarilar = [];
  calisiyor = isBaglami((o, m) => ilerleme.ayarla(o, m));
  git.disabled = true; iptal.hidden = false;
  ilerleme.goster("Başlıyor…", tahmin);
  try {
    const ctx = ctxOlustur(uyarilar, calisiyor);
    const toplam = dosyalar.length;
    let ciktilar = [];
    if (hedef === "pdf-birlestir") {
      ciktilar = [{ blob: await pdfBirlestir(dosyalar.map((d) => d.file), { ilerle: ctx.ilerle }), ad: `birlesik-${new Date().toISOString().slice(0, 10)}.pdf` }];
    } else if (toplam > 1 && hedef === "pdf" && dosyalar.every((d) => FORMATLAR[d.tur].aile === "gorsel")) {
      const { gorsellerdenPdf } = await import("./motor-gorsel.js");
      ciktilar = [{ blob: await gorsellerdenPdf(dosyalar.map((d) => ({ blob: d.file, ad: d.file.name })), { sayfaBoyutu: ctx.sayfaBoyutu, ilerle: ctx.ilerle, uyarilar }), ad: `gorseller-${new Date().toISOString().slice(0, 10)}.pdf` }];
    } else {
      for (let i = 0; i < toplam; i++) {
        calisiyor.kontrol();
        const d = dosyalar[i];
        const alt = { ...ctx, ilerle: (o, m) => ilerleme.ayarla((i + o) / toplam, toplam > 1 ? `${i + 1}/${toplam} · ${d.file.name}${m ? ` — ${m}` : ""}` : m) };
        ciktilar.push(...(await donustur(d.file, d.tur, hedef, alt)));
      }
    }
    ilerleme.ayarla(0.95, "İndirmeye hazırlanıyor…");
    if (ciktilar.length === 1) indir(ciktilar[0].blob, ciktilar[0].ad);
    else {
      const adi = dosyalar.length === 1 ? adsizAl(dosyalar[0].file.name) : "donusturulen";
      indir(await zipPaketle(ciktilar), `${dosyaAdiTemizle(adi)}-${hedef}.zip`);
    }
    ilerleme.ayarla(1, "Tamamlandı");
    bildir(`${ciktilar.length === 1 ? ciktilar[0].ad : `${ciktilar.length} dosya (ZIP)`} indirildi.${uyarilar.length ? `\n${[...new Set(uyarilar)].join("\n")}` : ""}`, uyarilar.length ? "info" : "success");
    setTimeout(() => ilerleme.gizle(), 1500);
  } catch (h) {
    ilerleme.gizle();
    bildir(h instanceof IptalHatasi ? "İşlem iptal edildi." : `Dönüştürülemedi: ${hataMetni(h)}`, h instanceof IptalHatasi ? "info" : "error");
  } finally {
    calisiyor = null;
    kontrolCiz();
  }
}

/* ------------------------------ düzenleyici çalışma alanı ------------------------------ */

function kirliBekciKur() {
  kirliBekci = (e) => { if (duzenleyici?.nesne?.kirli?.()) { e.preventDefault(); e.returnValue = ""; } };
  window.addEventListener("beforeunload", kirliBekci);
}

async function duzenleyiciKapat(sor = true) {
  if (!duzenleyici) return;
  if (sor && duzenleyici.nesne.kirli?.()) {
    const ok = await onayIste({ baslik: "Kaydedilmemiş değişiklikler", metin: "Düzenleyiciyi kapatırsan değişiklikler kaybolur (hiçbir şey sunucuda saklanmıyor). Kapatılsın mı?", tamam: "Kapat", tehlike: true });
    if (!ok) return;
  }
  try { duzenleyici.nesne.yokEt(); } catch { /* yok say */ }
  if (kirliBekci) { window.removeEventListener("beforeunload", kirliBekci); kirliBekci = null; }
  duzenleyici = null;
  bos(calismaAlani);
  calismaAlani.hidden = true;
  ana.hidden = false;
  tumUrlleriSerbestBirak(); // bellek temizliği
  bildir("");
}

const EK_AD = { doc: "Word 97-2003 (.doc)", odt: "OpenDocument Metin (.odt)", rtf: "Zengin Metin (.rtf)", odp: "OpenDocument Sunum (.odp)", ods: "OpenDocument Tablo (.ods)", xls: "Excel 97-2003 (.xls)", ppt: "PowerPoint 97-2003 (.ppt)", html: "HTML", txt: "Düz metin", pdf: "PDF", docx: "Word (.docx)", pptx: "PowerPoint (.pptx)", xlsx: "Excel (.xlsx)", csv: "CSV" };
const sunucuAd = (h) => EK_AD[h] || FORMATLAR[h]?.ad || h;
const DISA_BELGE = ["docx", "pdf", "pptx", "md", "html", "txt", "epub"];

async function duzenleyiciAc() {
  if (!dosyalar.length) return;
  const edTur = dosyalar.length === 1 ? duzenleyiciTuru(dosyalar[0].tur) : "pdf";
  if (!edTur) return;
  bildir("");
  ilerleme.goster("Düzenleyici hazırlanıyor…");
  ilerleme.ayarla(null, "Düzenleyici hazırlanıyor…");
  const kap = el("div", { class: "dn-editor-kap" });
  const d0 = dosyalar[0];
  const dosyaAdi = adsizAl(d0.file.name);
  try {
    let nesne;
    let hedefListesi;
    if (edTur === "pdf") {
      const { pdfDuzenleyiciKur } = await import("./pdf-duzenleyici.js");
      nesne = await pdfDuzenleyiciKur(kap, { dosyalar: dosyalar.map((d) => d.file), mesaj: bildir });
      hedefListesi = [["pdf", "PDF (düzenlenmiş)"], ["png-zip", "Sayfa görselleri (ZIP)"], ["docx", "Word (.docx)"], ["pptx", "PowerPoint (.pptx)"], ["md", "Markdown"], ["txt", "Düz metin"], ["html", "HTML"], ["epub", "EPUB"]];
    } else if (edTur === "zengin") {
      const { zenginDuzenleyiciKur } = await import("./zengin-duzenleyici.js");
      const b = await belgeHtmlAl(d0.file, d0.tur, { parola: null });
      nesne = zenginDuzenleyiciKur(kap, { html: b.html });
      hedefListesi = DISA_BELGE.map((h) => [h, FORMATLAR[h].ad]);
    } else {
      const { metinDuzenleyiciKur } = await import("./metin-duzenleyici.js");
      const metin = await metinOku(d0.file);
      nesne = metinDuzenleyiciKur(kap, { metin, tur: d0.tur, dil: vurguDili(d0.tur, d0.uzanti) });
      const veri = FORMATLAR[d0.tur].aile === "veri";
      hedefListesi = veri
        ? [[d0.tur, `${FORMATLAR[d0.tur].ad} (kaydet)`], ...hedefler(d0.tur).map((h) => [h, FORMATLAR[h].ad])]
        : [[d0.tur === "md" ? "md" : "txt", d0.tur === "md" ? "Markdown (kaydet)" : `Metin (.${d0.uzanti || "txt"}) (kaydet)`], ...DISA_BELGE.filter((h) => h !== (d0.tur === "md" ? "md" : "txt")).map((h) => [h, FORMATLAR[h].ad])];
    }
    // Sunucu (LibreOffice) yöntemi için kaynak türü: PDF → pdf; zengin → html; metin → txt (veri ise csv). Desteklenmiyorsa seçenek hiç çıkmaz.
    const sunucuKaynakTur = edTur === "pdf" ? "pdf" : edTur === "zengin" ? "html" : (FORMATLAR[d0.tur]?.aile === "veri" ? (d0.tur === "csv" ? "csv" : null) : "txt");
    const sunucuH = sunucuKaynakTur ? sunucuHedefleri(sunucuKaynakTur) : [];
    const yerelListe = hedefListesi;
    let yontem = "tarayici";
    duzenleyici = { tur: edTur, nesne, dosyaAdi, kaynak: d0 };
    bellekKaydet(nesne, (n) => n.yokEt?.());
    kirliBekciKur();

    const secici = el("select", { class: "dn-select", "aria-label": "Kayıt biçimi" });
    const seciciDoldur = () => {
      const eski = secici.value;
      const liste = yontem === "sunucu" ? sunucuH.map((h) => [h, sunucuAd(h)]) : yerelListe;
      secici.replaceChildren(...liste.map(([d, e]) => el("option", { value: d, text: e })));
      if (liste.some(([d]) => d === eski)) secici.value = eski;
    };
    seciciDoldur();
    const yontemBtnleri = {};
    const yontemKutusu = sunucuH.length ? el("div", { class: "dn-yontem-seg", role: "group", "aria-label": "Kaydetme yöntemi" }) : null;
    const yontemCiz = () => {
      for (const [k, b] of Object.entries(yontemBtnleri)) { b.setAttribute("aria-pressed", String(k === yontem)); b.classList.toggle("dn-yontem-secili", k === yontem); }
      yontemNot.textContent = yontem === "sunucu"
        ? "🖥️ Sunucuda: düzenlediğin dosya yalnızca bu işlem için LibreOffice sunucusuna gönderilir, saklanmaz; günlük kotan düşer. Daha çok biçim (ODT, RTF, ODP…) ve daha sadık düzen sunar."
        : "💻 Tarayıcıda: dosya cihazından hiç çıkmaz. Hızlıdır; düzen birebir olmayabilir.";
    };
    const yontemNot = el("p", { class: "dn-yontem-not dn-muted", role: "note" });
    if (yontemKutusu) {
      for (const [k, ad, alt] of [["tarayici", "💻 Tarayıcıda", "Cihazdan çıkmaz"], ["sunucu", "🖥️ Sunucuda", "Daha çok biçim, sadık düzen"]]) {
        const b = el("button", { type: "button", class: "dn-yontem-btn", "aria-pressed": String(k === yontem) }, el("strong", { text: ad }), el("small", { text: alt }));
        b.addEventListener("click", () => { yontem = k; seciciDoldur(); yontemCiz(); });
        yontemBtnleri[k] = b; yontemKutusu.append(b);
      }
      yontemCiz();
    }
    const adGirdi = el("input", { type: "text", class: "dn-ad-girdi", value: `${dosyaAdi}-duzenlendi`, maxlength: "120", "aria-label": "Kaydedilecek dosya adı (uzantısız)", autocomplete: "off" });
    adGirdi.addEventListener("input", () => { if (duzenleyici) duzenleyici.dosyaAdi = dosyaAdiTemizle(adGirdi.value, dosyaAdi); });
    if (duzenleyici) duzenleyici.dosyaAdi = dosyaAdiTemizle(adGirdi.value, dosyaAdi);
    const kaydetBtn = dugme({ metin: "Kaydet / indir", ikon: "⬇", tur: "birincil" });
    const kapat = dugme({ metin: "Kapat", ikon: "✕" });
    const durum = ilerlemeCubugu();
    kaydetBtn.addEventListener("click", async () => {
      kaydetBtn.disabled = true;
      durum.goster("Hazırlanıyor…"); durum.ayarla(null, "Hazırlanıyor…");
      try { await duzenleyiciKaydet(secici.value, durum, yontem); } catch (h) { bildir(`Kaydedilemedi: ${hataMetni(h)}`, "error"); } finally { kaydetBtn.disabled = false; setTimeout(() => durum.gizle(), 1200); }
    });
    kapat.addEventListener("click", () => duzenleyiciKapat(true));

    bos(calismaAlani);
    calismaAlani.append(
      el("div", { class: "dn-editor-ust-kart" },
        el("div", { class: "dn-editor-ust" }, el("h2", { text: `✏️ ${d0.file.name}${dosyalar.length > 1 ? ` (+${dosyalar.length - 1})` : ""}` })),
        sunucuUyandirKutusu({ hedef: "belge" }),
        yontemKutusu, yontemKutusu ? yontemNot : null,
        el("div", { class: "dn-ust-eylem" },
          el("label", { class: "dn-alan-etiket dn-alan-ad" }, "Dosya adı", adGirdi),
          el("label", { class: "dn-alan-etiket" }, "Kayıt biçimi", secici),
          el("div", { class: "dn-eylemler dn-eylemler--editor" }, kaydetBtn, kapat, sifirlaDugmesi(), tamEkranDugmesi()))),
      durum.el, kap);
    ana.hidden = true;
    calismaAlani.hidden = false;
    ilerleme.gizle();
    nesne.sigdir?.()?.catch?.(() => {}); // gizliyken ölçülemeyen genişlik: artık görünür → sığdır (%30 hatası)
    nesne.odak?.();
    calismaAlani.scrollIntoView?.({ block: "start" });
  } catch (h) {
    ilerleme.gizle();
    bildir(`Düzenleyici açılamadı: ${hataMetni(h)}`, "error");
  }
}

async function duzenleyiciKaydet(hedefTur, durum, yontem = "tarayici") {
  const ed = duzenleyici;
  const ad = ed.dosyaAdi;
  const ctx = { ilerle: (o, m) => durum.ayarla(o, m), uyarilar: [], parola: null };
  let ciktilar;
  if (yontem === "sunucu") {
    // Düzenlenmiş içerik tarayıcıda dosyaya çevrilir, ardından LibreOffice sunucusunda hedef biçime dönüştürülür.
    let kaynakDosya;
    if (ed.tur === "pdf") kaynakDosya = new File([await ed.nesne.pdfAl((o, m) => durum.ayarla(o * 0.5, m))], `${ad}.pdf`, { type: "application/pdf" });
    else if (ed.tur === "zengin") { const h = await htmldenCikti(await ed.nesne.htmlAl(), "html", { baslik: ad, ctx }); kaynakDosya = new File([h[0].blob], `${ad}.html`, { type: "text/html" }); }
    else { const k = ed.kaynak; const veri = FORMATLAR[k.tur].aile === "veri"; kaynakDosya = new File([ed.nesne.metinAl()], `${ad}.${veri ? "csv" : "txt"}`, { type: veri ? "text/csv" : "text/plain" }); }
    const sonuc = await sunucudaDonustur(kaynakDosya, hedefTur, { ilerle: (o, m) => durum.ayarla(0.5 + o * 0.5, m) });
    ciktilar = [{ blob: sonuc, ad: `${ad}.${hedefTur}` }];
  } else if (ed.tur === "pdf") {
    const blob = await ed.nesne.pdfAl((o, m) => durum.ayarla(o * 0.8, m));
    const duzenlenmis = new File([blob], `${ad}.pdf`, { type: "application/pdf" });
    if (hedefTur === "pdf") ciktilar = [{ blob, ad: `${ad}.pdf` }];
    else if (hedefTur === "png-zip") ciktilar = await pdfSayfaGorselleri(duzenlenmis, "png", ctx);
    else ciktilar = await donustur(duzenlenmis, "pdf", hedefTur, ctx);
  } else if (ed.tur === "zengin") {
    const html = await ed.nesne.htmlAl();
    ciktilar = await htmldenCikti(html, hedefTur, { baslik: ad, ctx });
  } else {
    const metin = ed.nesne.metinAl();
    const k = ed.kaynak;
    const veri = FORMATLAR[k.tur].aile === "veri";
    if (hedefTur === k.tur || (k.tur === "txt" && hedefTur === "txt")) {
      ciktilar = [{ blob: new Blob([metin], { type: `${FORMATLAR[k.tur].mime};charset=utf-8` }), ad: `${ad}.${k.uzanti || FORMATLAR[k.tur].uzanti}` }];
    } else if (veri) {
      const s = veriDonustur(k.tur, hedefTur, metin, { bom: true });
      ciktilar = [{ blob: new Blob([s.metin], { type: `${s.mime};charset=utf-8` }), ad: `${ad}.${s.uzanti}` }];
    } else {
      const html = await ed.nesne.htmlAl();
      ciktilar = await htmldenCikti(html, hedefTur, { baslik: ad, ctx });
    }
  }
  if (ciktilar.length === 1) indir(ciktilar[0].blob, ciktilar[0].ad);
  else indir(await zipPaketle(ciktilar), `${dosyaAdiTemizle(ad)}-${hedefTur}.zip`);
  durum.ayarla(1, "İndirildi");
  const u = [...new Set(ctx.uyarilar)];
  bildir(`${ciktilar.length === 1 ? ciktilar[0].ad : "ZIP"} indirildi.${u.length ? `\n${u.join("\n")}` : ""}`, "success");
}

/* ------------------------------ ana çizim ------------------------------ */

async function ciz() {
  dosyaListesiCiz();
  const temizle = dugme({ metin: "Hepsini temizle", kucuk: true, tur: "hayalet", hidden: !dosyalar.length });
  temizle.addEventListener("click", dosyalariTemizle);
  bos(ana);
  // DÜZELTME ("null" yazısı): yerel Node.append(null) ekrana "null" METNİ basar; boş değerler dışarıda bırakılır.
  const parcalar = [ustUyandir, dropzone()];
  if (dosyalar.length) parcalar.push(el("div", { class: "dn-kart" }, el("div", { class: "dn-editor-ust" }, el("h2", { text: `Seçilen dosyalar (${dosyalar.length})` }), temizle), liste));
  parcalar.push(kontrolAlani);
  ana.append(...parcalar);
  await kontrolCiz();
}

function kutuphaneKarti() {
  const d = el("details", { class: "dn-kart" }, el("summary", { text: "Kullanılan açık kaynak kütüphaneler" }));
  const ul = el("ul", { class: "dn-muted" });
  for (const k of [{ ad: "pdfjs-dist", surum: "5.6.205", lisans: "Apache-2.0", amac: "PDF gösterimi / metin çıkarma" }, { ad: "pdf-lib", surum: "1.17.1", lisans: "MIT", amac: "PDF sayfa işlemleri ve kayıt" }, ...kutuphaneListesi()]) {
    ul.append(el("li", { text: `${k.ad} ${k.surum} (${k.lisans}) — ${k.amac}` }));
  }
  d.append(ul, el("p", { class: "dn-muted", text: "Hepsi sürüme sabitlenmiş jsDelivr/unpkg adreslerinden yüklenir; dosyanız bu kütüphanelere gönderilmez." }));
  return d;
}

/**
 * Erişim ayarları TEK yerdedir: Sistem & Güvenlik → Yetki Ayarları ("Dönüştürücü, Belge Tarayıcı & Sıkıştırma" satırı).
 * (Önceden bu araçta ikinci bir "Erişim yönetimi" paneli vardı; iki yerde ayar kafa karıştırıyordu ve oradaki
 * "Adminler de yönetebilsin" anahtarı migration 0079'dan beri hiçbir şeyi etkilemiyordu → kaldırıldı.)
 * Yalnızca yönetebilen kişiye (owner / yetkili admin) yönlendirme notu gösterilir; yetki kararı veritabanındadır.
 */
async function yonetimNotu() {
  const { data } = await supabase.rpc("donusturucu_yonetim_yetkisi_var_mi");
  if (data !== true) return null;
  const a = el("a", { href: "#sys-yetki", text: "Sistem & Güvenlik → Yetki Ayarları" });
  return el("p", { class: "dn-muted" }, "Bu aracın (ve Belge Tarayıcı'nın) kimler tarafından kullanılabileceği tek yerden yönetilir: ", a, ".");
}

/* ------------------------------ bellek güvenliği ------------------------------ */

const bellekteVeriVar = () => dosyalar.length > 0 || !!duzenleyici || !!calisiyor;

/** Hiçbir soru sormadan: çalışan işi iptal et, düzenleyiciyi yok et, dosya referanslarını bırak, tuvalleri/URL'leri temizle. */
function oturumuSifirla() {
  try { calisiyor?.iptal(); } catch { /* yok say */ }
  if (duzenleyici) {
    try { duzenleyici.nesne.yokEt(); } catch { /* yok say */ }
    if (kirliBekci) { window.removeEventListener("beforeunload", kirliBekci); kirliBekci = null; }
    duzenleyici = null;
  }
  dosyalar = [];
  hedef = null;
  try { girdi.value = ""; } catch { /* yok say */ }
  for (const k of Object.keys(SECENEK)) delete SECENEK[k];
  bellekSifirla({ ekstraDugumler: [dugumKaydet(calismaAlani), dugumKaydet(kontrolAlani), dugumKaydet(liste)] });
  ilerleme.gizle();
  calismaAlani.hidden = true;
  ana.hidden = false;
  document.documentElement.classList.remove("dn-tam-ekran-acik");
}

/** Mobilde önizleme küçük kalmasın: editörü tüm ekrana yayar (Esc / aynı düğme ile geri). */
function tamEkranDugmesi() {
  const b = dugme({ metin: "Tam ekran", ikon: "⛶", "aria-pressed": "false" });
  const ac = (v) => {
    const e = calismaAlani.querySelector(".dn-editor");
    if (!e) return;
    e.classList.toggle("dn-tam", v);
    e.querySelector(".dn-tam-cik")?.remove();
    if (v) {
      const cik = dugme({ metin: "Tam ekrandan çık", ikon: "✕", class: "dn-tam-cik" });
      cik.addEventListener("click", () => ac(false));
      e.prepend(cik);
    }
    document.documentElement.classList.toggle("dn-tam-ekran-acik", v);
    b.setAttribute("aria-pressed", String(v));
    b.querySelector(".dn-btn-metin").textContent = v ? "Tam ekrandan çık" : "Tam ekran";
    duzenleyici?.nesne?.sigdir?.()?.catch?.(() => {});
  };
  b.addEventListener("click", () => ac(b.getAttribute("aria-pressed") !== "true"));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && b.getAttribute("aria-pressed") === "true") ac(false); });
  return b;
}

function sifirlaDugmesi() {
  const b = dugme({ metin: "Belleği ve Sunucuyu Sıfırla", ikon: "🧹", class: "dn-sifirla", title: "Açık dosyaları, düzenleyiciyi ve önizlemeleri tarayıcı belleğinden siler; sunucudaki (LibreOffice) geçici klasörleri de hemen sildirir", "aria-label": "Belleği ve sunucuyu sıfırla, belgeleri güvenli sil" });
  b.addEventListener("click", async () => {
    const kirli = duzenleyici?.nesne?.kirli?.();
    const ok = await onayIste({ baslik: "Bellek ve sunucu sıfırlansın mı?", metin: `${kirli ? "Kaydedilmemiş değişiklikler VAR ve kaybolacak. " : ""}Açık belgeler tarayıcı belleğinden silinecek ve sunucudaki geçici dönüştürme klasörleri hemen temizlenecek (sunucu zaten işlem bitince siler; bu, ek güvence).`, tamam: "Sıfırla ve sil", tehlike: true });
    if (!ok) return;
    b.disabled = true;
    oturumuSifirla();
    await ciz();
    const r = await sunucuyuTemizle();
    b.disabled = false;
    bildir(`Tarayıcı belleği temizlendi. ${r.mesaj}`, r.ok ? "success" : "info");
  });
  return b;
}

/** Sekmeden ayrılırken: "Açık belgeniz bellekten silinsin mi?" — Sil ve ayrıl | Sakla ve ayrıl | Vazgeç. */
function ayrilirkenSor() {
  if (!bellekteVeriVar()) return Promise.resolve(true);
  return new Promise((coz) => {
    const d = el("dialog", { class: "dn-dialog" });
    const sil = dugme({ metin: "Sil ve ayrıl", tur: "birincil" });
    const sakla = dugme({ metin: "Sakla ve ayrıl" });
    const kal = dugme({ metin: "Vazgeç (burada kal)" });
    const kirli = duzenleyici?.nesne?.kirli?.();
    d.append(el("form", { method: "dialog", class: "dn-dialog-govde" },
      el("h3", { text: "Açık belgeniz bellekten silinsin mi?" }),
      el("p", { class: "dn-muted", text: kirli ? "Kaydedilmemiş değişiklikler var. “Sakla” dersen belge bu sekmenin belleğinde kalır (ortak cihazda önerilmez); “Sil” dersen değişiklikler kaybolur." : "Belge yalnızca bu sekmenin belleğinde duruyor. Ortak cihazdaysan silmeni öneririz." }),
      el("div", { class: "dn-eylemler" }, kal, sakla, sil)));
    let sonuc = false;
    sil.addEventListener("click", (e) => { e.preventDefault(); oturumuSifirla(); ciz(); sonuc = true; d.close(); });
    sakla.addEventListener("click", (e) => { e.preventDefault(); sonuc = true; d.close(); });
    kal.addEventListener("click", (e) => { e.preventDefault(); sonuc = false; d.close(); });
    d.addEventListener("cancel", () => { sonuc = false; });
    d.addEventListener("close", () => { d.remove(); coz(sonuc); });
    document.body.append(d);
    if (typeof d.showModal === "function") d.showModal(); else { d.remove(); coz(window.confirm("Açık belgeniz bellekten silinsin mi? (Tamam = sil ve ayrıl)") ? (oturumuSifirla(), true) : false); }
  });
}

async function kur() {
  if (!kok) return;
  // GUARD (derinlemesine savunma): yetki yoksa hiçbir arayüz/kütüphane yüklenmez.
  const { data: yetkili, error } = await supabase.rpc("donusturucu_yetkisi_var_mi");
  if (error) { kok.replaceChildren(el("p", { class: "auth-message error", text: hataMetni(error) })); return; }
  if (yetkili !== true) {
    kok.replaceChildren(el("div", { class: "dn-kart", role: "alert" }, el("h2", { text: "🚫 Erişim yok" }), el("p", { class: "dn-muted", text: "Bu araca erişim yetkin bulunmuyor. Gerekirse site sahibinden talep et." })));
    return;
  }
  kok.classList.add("dn-kok");
  const yonetim = await yonetimNotu().catch(() => null);
  kok.replaceChildren(gizlilikRozeti(), el("div", { class: "dn-guvenli-serit" }, sifirlaDugmesi(), el("span", { class: "dn-muted", text: "Ortak cihazdaysan işin bitince belleği temizle." })), ana, calismaAlani, girdi, ...(yonetim ? [yonetim] : []), kutuphaneKarti());
  await ciz();
  window.addEventListener("pagehide", () => { try { oturumuSifirla(); } catch { /* yok say */ } });
  // Panel sekmesinden ayrılma kalkanı (dashboard.js showView → gezinme-kilidi)
  ayrilmaKancasiKaydet("tool-donusturucu", ayrilirkenSor);
  // Sekme değişince seçili dosyalar/düzenleyici sıfırlanır (bkz. gezinme-kilidi.js › sekmeSifirla).
  sekmeSifirlamaKaydet("tool-donusturucu", () => { oturumuSifirla(); bildir(""); ilerleme.gizle(); ciz(); });
}

kur().catch((h) => {
  console.error("donusturucu/donusturucu.js:", h);
  bildir(`Araç yüklenemedi: ${trHata(h)}`, "error");
});
