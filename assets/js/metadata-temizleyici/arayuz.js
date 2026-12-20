/*
 * assets/js/metadata-temizleyici/arayuz.js — "🧼 Evrensel Metadata Temizleyici" kartı (Araçlar › Metadata Temizleyici; giriş: metadata-temizleyici.js).
 * Akış: Dosya ekle (sürükle-bırak/seç) → "Temizle ve doğrula" → bağımsız yeniden tarama + bütünlük kontrolü → dürüst yüzde + ayrıntılı rapor → indir (tek tek / ZIP) + PDF/CSV rapor.
 * Orijinal dosyaya DOKUNULMAZ; temiz kopya üretilir. Hiçbir dosya sunucuya gönderilmez. Desteklenmeyen biçimde başarı İDDİA EDİLMEZ.
 * Yetki: Dönüştürücü ile aynı tek yetki satırı (giriş dosyasında). CSP: innerHTML yok; yalnızca el() + textContent.
 */
import { META_ACIKLAMA, META_GRUPLARI } from "../core/metadata-secenekleri.js";
import { el, dugme, bayt, indir, hataMetni } from "../donusturucu/ortak.js";
import { pdfLibAl } from "../donusturucu/pdf-yukle.js";
import { sifirla as bellekSifirla } from "../donusturucu/bellek.js";
import { ilerlemeEta } from "../core/ilerleme-eta.js";
import { ciktiPaneli } from "../core/cikti-indirme.js";
import { ZipYazici } from "../notlar/disa-aktar/zip.js";
import { CLI_YONERGESI } from "./motor.js";
import { temizleVeDogrula, topluOrtalama, durumAdi } from "./dogrula.js";
import { DPI_SECENEKLERI } from "./derin.js";
import { sunucuUyandirKutusu, uyandirmaYetkisi } from "../core/sunucu-uyandir.js";
import { csvRaporu, pdfRaporu } from "./rapor.js";

const yz = (y) => (y === null || y === undefined ? "—" : `%${String(y).replace(".", ",")}`);
const ROZET = { Silindi: "mt-r--ok", Kaldı: "mt-r--kotu", Bulunamadı: "mt-r--not", Doğrulanamadı: "mt-r--uyari" };
const BICIMLER = ["JPEG/JPG", "PNG", "HEIC", "TIFF", "WEBP", "GIF", "PDF", "DOCX", "PPTX", "XLSX", "ODT", "ODP", "ZIP", "MP4/MOV", "MP3", "FLAC"];

function tablo(liste, onek = "") {
  const satir = [];
  for (const s of liste.satirlar) {
    if (s.durum === "Bulunamadı") continue;
    satir.push(el("tr", {}, el("td", { text: `${onek}${s.katman}` }), el("td", { text: s.ad }), el("td", {}, el("span", { class: `mt-rozet ${ROZET[s.durum]}`, text: durumAdi(s) })),
      el("td", { class: "mt-deger", text: s.eski || "—" }), el("td", { class: "mt-deger", text: s.yeni || (s.durum === "Silindi" ? "(silindi)" : "—") }), el("td", { class: "dn-muted", text: s.neden })));
  }
  for (const g of liste.gomulu || []) satir.push(...tablo(g, `${onek}${g.ad} › `));
  return satir;
}

function rapor(r) {
  if (r.desteklenmiyor) return el("p", { class: "auth-message error", text: r.mesaj });
  const bul = r.satirlar.filter((x) => x.durum === "Bulunamadı").map((x) => x.katman);
  const govde = tablo(r);
  return el("div", { class: "mt-rapor" },
    el("div", { class: "mt-grid2" },
      el("div", {}, el("h4", { text: "Uygulanan işlemler" }), el("ul", { class: "mt-ozet" }, ...(r.islemler.length ? r.islemler : ["Silinecek üst veri bulunmadı"]).map((s) => el("li", { text: s })))),
      el("div", {}, el("h4", { text: "Bütünlük / açılabilirlik kontrolü" }), el("ul", { class: "mt-ozet" }, ...r.kontroller.map((c) => el("li", {}, el("span", { class: `mt-rozet ${c.durum === "Başarılı" ? "mt-r--ok" : c.durum === "Başarısız" ? "mt-r--kotu" : "mt-r--uyari"}`, text: c.durum }), ` ${c.ad}${c.detay ? ` — ${c.detay}` : ""}`))))),
    el("h4", { text: `Alan alan envanter (${r.sayilar.bulunan} alan bulundu) — eski → yeni` }),
    govde.length ? el("div", { class: "mt-tablo-kap" }, el("table", { class: "mt-tablo" }, el("thead", {}, el("tr", {}, ...["Katman", "Alan", "Durum", "Eski değer", "Yeni değer", "Açıklama"].map((h) => el("th", { scope: "col", text: h })))), el("tbody", {}, ...govde)))
      : el("p", { class: "dn-muted", text: "Taranan katmanların hiçbirinde üst veri alanı bulunamadı." }),
    bul.length ? el("p", { class: "dn-muted", text: `Taranıp BULUNAMAYAN katmanlar: ${bul.join(", ")}.` }) : null,
    el("h4", { text: "Kalan riskler ve sınırlar" }), el("ul", { class: "mt-ozet" }, ...r.riskler.map((s) => el("li", { text: s }))),
    el("p", { class: "dn-muted", text: `Yüzde nasıl hesaplandı: Silindi (${r.sayilar.silinen}) ÷ [Bulunan (${r.sayilar.bulunan}) + Doğrulanamayan (${r.sayilar.dogrulanamayan})]. Doğrulanamayanlar silinmiş sayılmaz. İşlem süresi ${r.sureMs} ms.` }));
}

export function metadataKartiYap() {
  let kayitlar = [];                                  // { dosya, durum, mesaj, rapor, sonuc }
  /* Safari/iOS dostu seçici: input display:none/hidden DEĞİL (görsel olarak gizli, klavyeyle odaklanır); bırakma alanı gerçek <label> olduğundan tıklama tarayıcıca doğrudan seçiciyi açar. */
  const girdi = el("input", { type: "file", multiple: true, class: "mt-girdi-gizli", "aria-label": "Metadata temizlenecek dosyalar" });
  const secDugme = el("button", { type: "button", class: "md-btn mt-sec-dugme", text: "Dosya seç" });
  secDugme.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); girdi.click(); });   // etiket bağlantısı bozulsa bile (Safari dâhil) seçici HER ZAMAN açılır
  const birak = el("label", { class: "dn-dropzone mt-birak" }, girdi,
    el("span", { class: "mt-birak-ikon", "aria-hidden": "true", text: "📥" }),
    el("strong", { text: "Dosyaları buraya sürükle ya da dokunup seç" }),
    el("span", { class: "dn-muted", text: "ZIP dâhil her tür dosya, birden çok dosya aynı anda eklenebilir. Dosyalar cihazından çıkmaz; orijinaller değişmez." }),
    secDugme);
  /* ---- Temizlik modu: standart (tarayıcı) | sunucuda derin (yetkili) | rasterize PDF (sıfır sunucu) ---- */
  let mod = "otomatik", ekdosya = false, dpi = 150, sunucuYetkili = false;
  const gizlilik = el("p", { class: "mt-gizlilik", role: "status" });
  const anaGizlilik = el("p", { class: "mt-gizlilik mt-gizlilik--ana", role: "status" });
  const modAciklama = {
    otomatik: "🔒 Dosyanız cihazınızdan çıkmaz: görsel, Office ve arşiv dosyaları tarayıcıda derin temizlenir.",
    standart: "🔒 Dosyanız cihazınızdan çıkmaz. Tarayıcı içi standart temizlik (JPEG olmayan PDF görsellerinin içi ve 2 kattan derin arşivler taranamayabilir).",
    sunucu: "☁️ Dosyanız yalnızca işlem süresince şifreli olarak sunucuya iletilir ve işlem anında silinir (kalıcı depolama yok). 150 MB'a kadar; PDF, Office, ODF ve ZIP.",
    rasterize: "🔒 Dosyanız cihazınızdan çıkmaz. UYARI: Bu mod tüm gizli katmanları kesin olarak yok eder ancak PDF içindeki yazılar artık metin olarak seçilemez ve dosya boyutu artabilir. Yalnızca PDF için; diğer dosyalar standart modla temizlenir.",
  };
  const modGrup = "mt-mod-" + Math.random().toString(36).slice(2, 7);
  const modSatir = (id, ad, ac, ek) => { const g = el("input", { type: "radio", name: modGrup, value: id, checked: id === "otomatik" }); g.addEventListener("change", () => { mod = id; guncelleMod(); }); return el("label", { class: "mt-mod", for: `${modGrup}-${id}` }, Object.assign(g, { id: `${modGrup}-${id}` }), el("span", {}, el("strong", { text: ad }), el("span", { class: "dn-muted", text: ac }), ek || null)); };
  const ekSec = el("input", { type: "checkbox" }); ekSec.addEventListener("change", () => { ekdosya = ekSec.checked; });
  const ekSatir = el("label", { class: "mt-ek-onay" }, ekSec, el("span", { text: "PDF içindeki gömülü ek dosyaları (EmbeddedFiles) da tamamen kaldır" }));
  const dpiSec = el("select", { "aria-label": "Çözünürlük" }, ...DPI_SECENEKLERI.map((d) => el("option", { value: String(d.id), text: d.ad })));
  dpiSec.addEventListener("change", () => { dpi = Number(dpiSec.value) || 150; });
  const dpiSatir = el("label", { class: "mt-ek-onay" }, el("span", { text: "Kalite:" }), dpiSec);
  const sunucuKutu = sunucuUyandirKutusu({ hedef: "belge" });
  const sunucuModu = modSatir("sunucu", "Sunucuda derin temizlik", "Kayıpsız · metin seçilebilir kalır · tarayıcı sınırlarını kaldırır", el("div", { class: "mt-mod-ek" }, ekSatir, sunucuKutu));
  sunucuModu.hidden = true;
  uyandirmaYetkisi().then((v) => { sunucuYetkili = !!v; sunucuModu.hidden = !v; guncelleMod(); }).catch(() => {});
  const rasterModu = modSatir("rasterize", "Görselleştirerek yeniden oluştur (PDF)", "Tüm gizli katmanları kesin yok eder · yazılar seçilemez · boyut artabilir", el("div", { class: "mt-mod-ek" }, dpiSatir));
  const modPanel = el("fieldset", { class: "mt-modlar" }, el("legend", { text: "Temizlik modu" }), modSatir("otomatik", "Otomatik (önerilen)", "PDF: sunucu yetkin varsa derin temizlik, yoksa standart · görsel/Office/arşiv: tarayıcıda derin temizlik"), modSatir("standart", "Standart (tarayıcıda)", "Hızlı, dosya cihazdan çıkmaz"), sunucuModu, rasterModu, gizlilik);
  function guncelleMod() {
    let t = modAciklama[mod];
    if (mod === "otomatik" && sunucuYetkili) t += " PDF dosyaları yalnızca işlem süresince şifreli olarak sunucuya iletilir ve işlem anında silinir (kalıcı depolama yok).";
    gizlilik.textContent = t; anaGizlilik.textContent = t; gizlilik.classList.toggle("mt-gizlilik--sunucu", mod === "sunucu" || (mod === "otomatik" && sunucuYetkili));
  }
  guncelleMod();
  const bicimler = el("ul", { class: "mt-bicimler", "aria-label": "Desteklenen biçimler" }, ...BICIMLER.map((b) => el("li", { text: b })));
  const liste = el("ul", { class: "mt-liste" });
  const ozetKutu = el("details", { class: "mt-ozet-kutu mt-gelismis", hidden: true });
  const durum = el("p", { class: "dn-muted", role: "status", "aria-live": "polite" });
  const ip = ilerlemeEta();
  const panel = ciktiPaneli(() => kayitlar.filter((k) => k.sonuc).map((k) => ({ ad: k.sonuc.ad, blob: k.sonuc.blob })), { baslik: "Temizlenen dosyaları indir", zipAdi: "temizlenen-dosyalar" });
  const hepsi = dugme({ metin: "Metadata Temizle ve İndir", ikon: "🧼", tur: "birincil", disabled: true });
  const pdfBtn = dugme({ metin: "PDF rapor", ikon: "📄", title: "Tüm dosyaların ayrıntılı raporu (PDF)", disabled: true });
  const csvBtn = dugme({ metin: "CSV rapor", ikon: "📊", title: "Alan alan döküm (Excel'de açılır)", disabled: true });
  const sifirla = dugme({ metin: "Belleği Güvenli Sıfırla", ikon: "🧹", title: "Listeyi, çıktı dosyalarını ve nesne URL'lerini bellekten bırakır" });
  sifirla.setAttribute("data-sifirla", "1");
  const raporlar = () => kayitlar.filter((k) => k.rapor).map((k) => k.rapor);

  function ozetCiz() {
    const r = raporlar(); ozetKutu.hidden = r.length === 0; if (!r.length) { ozetKutu.replaceChildren(); return; }
    const t = topluOrtalama(r);
    const kart = (b, d, sinif = "") => el("div", { class: `mt-kartcik ${sinif}` }, el("strong", { text: String(d) }), el("span", { text: b }));
    ozetKutu.replaceChildren(
      el("summary", { text: "Teknik doğrulama özeti (toplu)" }), kart("Toplu ortalama temizlik", yz(t.ortalama), "mt-kartcik--ana"), kart("Bulunan alan", t.toplam.bulunan), kart("Silindi", t.toplam.silinen, "mt-kartcik--ok"),
      kart("Kaldı", t.toplam.kalan, t.toplam.kalan ? "mt-kartcik--kotu" : ""), kart("Doğrulanamadı", t.toplam.dogrulanamayan, t.toplam.dogrulanamayan ? "mt-kartcik--uyari" : ""),
      el("p", { class: "dn-muted mt-aciklama", text: `${t.yuzdeliDosya}/${t.dosya} dosya hesaba katıldı${t.desteklenmeyen ? ` · ${t.desteklenmeyen} desteklenmeyen dosya TEMİZLENMEDİ` : ""}. Yüzde = Silindi ÷ (Bulunan + Doğrulanamayan); yalnızca taranan alan/katmanlar içindir, gizlilik GARANTİSİ değildir.` }));
  }

  /** Sade sonuç: dürüst yüzde. %100 → tam temiz; altındaysa nedenini gösteren uyarı (silinmeyen/doğrulanamayan alan var). */
  function sade(k) {
    const r = k.rapor; if (!r || r.desteklenmiyor || k.durum !== "bitti") return null;
    const tam = r.yuzde === 100 || r.yuzde === null;
    const yontem = { sunucu: "Sunucuda derin temizlik", rasterize: "Görselleştirerek yeniden oluşturma", standart: "Tarayıcıda derin temizlik" }[r.mod] || "Tarayıcıda temizlik";
    return el("p", { class: tam ? "mt-sade mt-sade--ok" : "mt-sade mt-sade--uyari", role: "status" },
      el("strong", { text: r.yuzde === null ? "✔ Silinecek üst veri bulunmadı" : tam ? "✔ Temizlendi · %100" : `⚠ %${String(r.yuzde).replace(".", ",")} temizlendi` }),
      el("span", { class: "dn-muted", text: ` · ${yontem}${tam ? "" : " — bazı alanlar silinemedi/doğrulanamadı; ayrıntı için “Teknik doğrulama detayı”na bak"}` }));
  }

  function ciz() {
    liste.replaceChildren(...kayitlar.map((k, i) => {
      const r = k.rapor;
      const islem = k.sonuc ? dugme({ metin: "İndir", ikon: "⬇️", tur: "birincil", kucuk: true }) : null;
      islem?.addEventListener("click", () => indir(k.sonuc.blob, k.sonuc.ad));
      const kaldir = dugme({ metin: "Kaldır", ikon: "✕", tur: "ikincil", kucuk: true, "aria-label": `${k.dosya.name} dosyasını listeden kaldır` });
      kaldir.addEventListener("click", () => { kayitlar.splice(i, 1); ciz(); });
      const sayac = r && !r.desteklenmiyor ? el("div", { class: "mt-sayaclar" },
        el("span", { class: "mt-rozet mt-r--ok", text: `Silindi ${r.sayilar.silinen}` }), el("span", { class: "mt-rozet mt-r--kotu", text: `Kaldı ${r.sayilar.kalan}` }),
        el("span", { class: "mt-rozet mt-r--uyari", text: `Doğrulanamadı ${r.sayilar.dogrulanamayan}` }), el("span", { class: "mt-rozet mt-r--not", text: `Bulunamadı ${r.sayilar.bulunamadi} katman` })) : null;
      const yuzde = r && !r.desteklenmiyor ? el("div", { class: "mt-yuzde" },
        el("progress", { max: "100", value: String(r.yuzde ?? 0), "aria-label": "Temizlik yüzdesi" }),
        el("strong", { text: r.yuzde === null ? "Üst veri bulunamadı" : yz(r.yuzde) })) : null;
      return el("li", { class: `mt-satir mt-satir--${k.durum}` },
        el("div", { class: "mt-ust" },
          el("div", { class: "mt-bilgi" }, el("strong", { class: "mt-ad", text: k.dosya.name }),
            el("span", { class: "dn-muted", text: `${bayt(k.dosya.size)}${r?.tur ? ` · ${r.tur.toUpperCase()}` : ""} · ${k.durum === "hazir" ? "sırada (otomatik başlayacak)" : k.durum === "calisiyor" ? "temizleniyor ve doğrulanıyor…" : k.durum === "bitti" ? `temiz kopya hazır (${bayt(r?.cikanBoyut || 0)})` : r?.desteklenmiyor ? "desteklenmiyor" : "hata"}` })),
          el("div", { class: "mt-eylem" }, islem, kaldir)),
        k.mesaj ? el("p", { class: k.durum === "hata" ? "auth-message error" : "dn-muted", text: k.mesaj }) : null,
        sade(k),
        r ? el("details", { class: "mt-detay" }, el("summary", { text: "Teknik doğrulama detayı" }), yuzde, sayac, rapor(r)) : null);
    }));
    hepsi.disabled = !kayitlar.some((k) => k.durum === "hazir" || k.durum === "hata" || k.durum === "bitti");
    pdfBtn.disabled = csvBtn.disabled = raporlar().length === 0;
    ozetCiz(); panel.guncelle();
  }

  async function calistir(i) {
    const k = kayitlar[i]; if (!k || k.durum === "calisiyor") return;
    k.durum = "calisiyor"; k.mesaj = ""; ciz();
    try {
      const lib = await pdfLibAl().catch(() => null);
      const uz = (k.dosya.name.split(".").pop() || "").toLowerCase();
      const SUNUCU_UZ = ["pdf", "zip", "docx", "xlsx", "pptx", "dotx", "xltx", "potx", "docm", "xlsm", "pptm", "odt", "ods", "odp", "odg", "ott", "ots"];
      let modu = "standart";
      if (mod === "otomatik") modu = uz === "pdf" && sunucuYetkili ? "sunucu" : "standart";
      else modu = mod === "sunucu" && SUNUCU_UZ.includes(uz) ? "sunucu" : mod === "rasterize" && uz === "pdf" ? "rasterize" : "standart";
      const ayar = { PDFLib: lib, ekdosya, dpi, ilerle: (o, m) => { k.mesaj = m || ""; durum.textContent = `${k.dosya.name}: ${m || ""} ${Math.round((o || 0) * 100)}%`; } };
      let r;
      try { r = await temizleVeDogrula(k.dosya, { ...ayar, mod: modu }); }
      catch (h) {
        if (mod !== "otomatik" || modu !== "sunucu") throw h;                       // yalnız otomatikte sessiz geri dönüş: sunucu yoksa güvenli standart mod
        r = await temizleVeDogrula(k.dosya, { ...ayar, mod: "standart" });
        r.riskler.unshift("Sunucu şu an yanıt vermedi; dosya sunucuya gönderilmeden tarayıcıda standart modla temizlendi.");
      }
      if (mod !== "otomatik" && mod !== modu) r.riskler.unshift("Seçilen mod bu dosya türünde kullanılamadığı için standart modla temizlendi.");
      k.rapor = r;
      if (r.desteklenmiyor) { k.durum = "hata"; k.mesaj = r.mesaj; }
      else { k.sonuc = { ad: k.dosya.name, blob: r.blob }; k.durum = "bitti"; }   // dosya KENDİ ADIYLA iner; orijinal ayrı kalır
    } catch (h) { k.durum = "hata"; k.mesaj = `${hataMetni(h)}`; }
    durum.textContent = ""; ciz();
  }

  function ekle(dosyalar) {
    for (const f of dosyalar) kayitlar.push({ dosya: f, durum: f.size === 0 ? "hata" : "hazir", mesaj: f.size === 0 ? "Boş dosya." : "", rapor: null, sonuc: null });
    durum.textContent = ""; ciz(); kuyrukBaslat();
  }
  /* Otomatik kuyruk: eklenen dosyalar sırayla (aynı anda tek dosya, RAM) kendiliğinden temizlenir; "Metadata Temizle ve İndir" sonuçları indirir. */
  let kuyruk = null;
  function kuyrukBaslat() {
    if (kuyruk) return kuyruk;
    kuyruk = (async () => {
      try {
        for (;;) {
          const i = kayitlar.findIndex((k) => k.durum === "hazir"); if (i < 0) break;
          const bekleyen = kayitlar.filter((k) => k.durum === "hazir").length;
          ip.baslat(`Temizleniyor… (${bekleyen} dosya sırada)`);
          await calistir(i);
        }
      } finally { ip.bitir("Temizleme bitti"); kuyruk = null; ciz(); }
    })();
    return kuyruk;
  }
  for (const o of ["dragover", "dragenter"]) birak.addEventListener(o, (e) => { e.preventDefault(); birak.classList.add("dn-surukle"); });
  for (const o of ["dragleave", "drop"]) birak.addEventListener(o, (e) => { e.preventDefault(); birak.classList.remove("dn-surukle"); });
  birak.addEventListener("drop", (e) => { if (e.dataTransfer?.files?.length) ekle([...e.dataTransfer.files]); });
  girdi.addEventListener("change", () => { const l = [...girdi.files]; girdi.value = ""; ekle(l); });
  hepsi.addEventListener("click", async () => {
    hepsi.disabled = true;
    for (const k of kayitlar) if (k.durum === "hata" && k.dosya.size > 0 && !k.rapor?.desteklenmiyor) k.durum = "hazir";   // başarısızları yeniden dene
    ciz(); kuyrukBaslat(); await kuyruk;
    const bitenler = kayitlar.filter((k) => k && k.sonuc && k.durum === "bitti");
    try {
      if (bitenler.length === 1) indir(bitenler[0].sonuc.blob, bitenler[0].sonuc.ad);
      else if (bitenler.length > 1) {                     // birden çok dosya: tek ZIP (tarayıcı çoklu indirme izni istemesin)
        const z = new ZipYazici(), gorulen = new Map();
        for (const k of bitenler) {
          const ad = k.sonuc.ad, n = (gorulen.get(ad.toLowerCase()) || 0) + 1; gorulen.set(ad.toLowerCase(), n);
          const m = /^(.*?)(\.[^.]+)?$/.exec(ad);
          await z.dosyaEkle(n === 1 ? ad : `${m[1]} (${n})${m[2] || ""}`, new Uint8Array(await k.sonuc.blob.arrayBuffer()));
        }
        indir(z.bitir(), "temizlenen-dosyalar.zip");
      }
      if (bitenler.length) durum.textContent = bitenler.length === 1 ? "Temiz dosya indirildi." : `${bitenler.length} temiz dosya ZIP olarak indirildi.`;
    } catch (h) { durum.textContent = `İndirme hazırlanamadı: ${hataMetni(h)} (Gelişmiş Seçenekler › indirme seçeneklerini kullanabilirsin.)`; }
    ciz();
  });
  pdfBtn.addEventListener("click", async () => {
    pdfBtn.disabled = true; durum.textContent = "PDF rapor hazırlanıyor…";
    try { indir(await pdfRaporu(raporlar(), await pdfLibAl()), "metadata-temizleme-raporu.pdf"); durum.textContent = "PDF rapor indirildi."; } catch (h) { durum.textContent = hataMetni(h); }
    pdfBtn.disabled = raporlar().length === 0;
  });
  csvBtn.addEventListener("click", () => { indir(csvRaporu(raporlar()), "metadata-temizleme-raporu.csv"); durum.textContent = "CSV rapor indirildi."; });
  sifirla.addEventListener("click", () => {
    kayitlar = []; try { bellekSifirla(); } catch { /* yok say */ }
    ciz(); durum.textContent = "Bellek sıfırlandı: liste, çıktı dosyaları ve nesne URL'leri bırakıldı. (En kesin temizlik sayfayı yenilemektir.)";
  });

  ciz();
  const adim = (n, b, a) => el("li", {}, el("span", { class: "mt-adim-no", text: String(n) }), el("div", {}, el("strong", { text: b }), el("span", { class: "dn-muted", text: a })));
  const gelismis = el("details", { class: "mt-gelismis" },
    el("summary", { text: "Gelişmiş seçenekler" }),
    el("div", { class: "mt-gelismis-govde" }, modPanel,
      el("p", { class: "dn-muted", text: "Desteklenen biçimler:" }), bicimler,
      el("div", { class: "mt-araclar" }, pdfBtn, csvBtn, sifirla), panel.kok));
  return el("section", { class: "dn-kart mt-kart", "aria-label": "Evrensel Metadata Temizleyici" },
    el("h2", { text: "🧼 Evrensel Metadata Temizleyici" }),
    el("p", { class: "dn-muted", text: "Konum (GPS), cihaz modeli, yazar, yazılım, tarih, yorum ve gizli katmanları siler; temiz dosyayı bağımsız olarak yeniden tarayıp gerçek sonucu gösterir. Orijinal dosyaya dokunulmaz." }),
    birak,
    el("div", { class: "mt-araclar mt-ana-eylem" }, hepsi), anaGizlilik, durum, ip.kok, liste, ozetKutu, gelismis,
    el("details", { class: "dn-muted mt-bilgi-kutu" }, el("summary", { text: "Metadata nedir? Ne siler, neyi silmez, yüzde ne demek?" }), el("p", { text: META_ACIKLAMA }),
      el("ul", {}, ...META_GRUPLARI.map((g) => el("li", {}, el("strong", { text: `${g.ad}: ` }), `${g.siler} Vazgeçtiğin şey: ${g.feragat}`))),
      el("p", { text: "Durumlar: Silindi = temiz dosyanın yeniden taramasında yok · Kaldı = hâlâ görülüyor ya da bu araç o katmanı değiştirmez (yorum, izleme geçmişi vb.) · Bulunamadı = katman tarandı, içinde bir şey çıkmadı · Doğrulanamadı = katman okunamadı, durumu bilinmiyor (asla 'silindi' sayılmaz)." }),
      el("p", { text: "Gömülü dosyalar (DOCX/PPTX/XLSX/ODF/ZIP içindeki görseller, belgeler; PDF içindeki JPEG görseller) ayrı taranır ve kendi üst verileri de temizlenir. Görünen içerik (yüz, plaka, metin, QR) değiştirilmez." })),
    el("details", { class: "mt-cli dn-muted" }, el("summary", { text: "Çok büyük dosya mı? Yerel komut satırı yönergesi" }), el("p", { text: CLI_YONERGESI.medya }), el("p", { text: CLI_YONERGESI.belge })));
}
