/* Panel › Otomatik Bakım: haftalık bakım işinin sonucunu gösterir (assets/data/bakim-durumu.json).
   İşi GitHub Actions çalıştırır: .github/workflows/otomatik-bakim.yml · kurallar: scripts/bakim/guncelle.mjs ve destek.mjs */
const DEPO = "https://github.com/abdullah-eymen-asru/abdullah-eymen-asru.github.io";
const kok = document.getElementById("bakim-kok");
const GUN = 86400000;

const el = (etiket, ozellikler = {}, ...cocuklar) => {
  const n = Object.assign(document.createElement(etiket), ozellikler);
  n.append(...cocuklar.filter((c) => c !== null && c !== undefined && c !== false));
  return n;
};
const dis = (metin, href, sinif = "bk-kaynak") => (/^https:\/\//.test(href || "") ? el("a", { className: sinif, href, target: "_blank", rel: "noopener noreferrer", textContent: metin }) : el("span", { textContent: metin }));
const baglanti = (metin, yol) => dis(metin, `${DEPO}${yol}`, "bk-baglanti");
const tarih = (t) => (t ? new Date(t).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" }) : "–");
const rozet = (metin, tur) => el("span", { className: `bk-rozet bk-rozet--${tur}`, textContent: metin });

// Türkçe-İngilizce uyumlu sıralama/arama anahtarı: İ/ı/I aynı, aksanlar yok sayılır (listeler sayfasıyla aynı kural).
const anahtar = (m) => String(m ?? "").replace(/[İI]/g, "i").toLowerCase().replace(/ı/g, "i").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/^[^a-z0-9]+/, "");
const karsilastir = (a, b) => anahtar(a).localeCompare(anahtar(b), "en", { numeric: true });

/** Ad + altında "nerede kullanılır". */
const bilesen = (ad, alt) => el("td", {}, el("strong", { textContent: ad }), alt ? el("small", { textContent: alt }) : null);
function tablo(basliklar, satirlar) {
  if (!satirlar.length) return null;
  // Telefonda her satır karta dönüşür; hücre başlığı data-baslik ile yazılır.
  satirlar.forEach((tr) => [...tr.children].forEach((td, i) => { td.dataset.baslik = basliklar[i]; }));
  satirlar.sort((a, b) => karsilastir(a.textContent, b.textContent));
  return el("div", { className: "bk-tablo" }, el("table", {},
    el("thead", {}, el("tr", {}, ...basliklar.map((t) => el("th", { textContent: t })))),
    el("tbody", {}, ...satirlar)));
}
const tr = (...h) => el("tr", {}, ...h);
const td = (...c) => el("td", {}, ...c);
/** Açılır bölüm; içinde satır/madde varsa kendi arama kutusu olur. */
function bolum(baslik, ozet, tur, acik, ...icerik) {
  const govde = el("div", {}, ...icerik);
  const kalemler = [...govde.querySelectorAll("tbody tr, li")];
  let arama = null;
  if (kalemler.length > 1) {
    const sayac = el("small", { className: "bk-sayac", role: "status" });
    const girdi = el("input", { type: "search", className: "bk-ara", placeholder: `${baslik} içinde ara…`, autocomplete: "off" });
    girdi.setAttribute("aria-label", `${baslik} içinde ara`);
    girdi.addEventListener("input", () => {
      const q = anahtar(girdi.value);
      let n = 0;
      for (const k of kalemler) { const uyar = !q || anahtar(k.textContent).includes(q); k.hidden = !uyar; if (uyar) n++; }
      sayac.textContent = q ? (n ? `${n} sonuç` : "Eşleşen yok") : "";
    });
    arama = el("div", { className: "bk-arama" }, girdi, sayac);
  }
  return el("details", { className: "bk-bolum", open: acik },
    el("summary", {}, el("span", { textContent: baslik }), rozet(ozet, tur)), arama, govde);
}

const YAPILAMAYAN = [
  ["Büyük sürüm geçişi (ör. PDF.js 5 → 6)", "Kodun da değişmesi gerekir; yanlış geçiş bir aracı sessizce bozar.", "Tabloda “büyük sürüm” yazanı Claude’a ver."],
  ["Supabase şeması (SQL dosyaları)", "Bakım işinin veritabanı yetkisi yok; verilmesi güvenli değil.", "Yeni .sql dosyasını Supabase › SQL Editor’de çalıştır."],
  ["Cloudflare Worker yayımlama", "Cloudflare hesap anahtarı GitHub’a verilmedi.", "Cloudflare panelinde Worker’ı güncelle."],
  ["Medya sunucusu (Space) dosyaları", "Space ayrı bir depo; bu işin erişimi yok.", "app.py ya da Dockerfile değişirse Space’e yükle."],
  ["Supabase istemci dosyası (assets/js/vendor/supabase.js)", "Tek parça elle paketlenmiş dosya; giriş sistemi buna bağlı.", "Tabloda çok geride görünürse Claude’a ver."],
  ["Süresi dolan anahtar ve token’lar", "Yenisini yalnız hesap sahibi üretebilir.", "İlgili serviste yenisini üret, secret alanına yaz."],
  ["Giriş, ödeme, e-posta gibi oturum isteyen işlevlerin sınanması", "Bakım işinin hesabı yok; sayfaların açılışı ve betik hataları sınanır.", "Büyük bir değişiklikten sonra bir kez elle giriş yap."],
];

/** Bir yıldan az süresi kalan ya da uyarılı kalem. */
const acil = (s) => ((s.bitis && Date.parse(s.bitis) - Date.now() < 365 * GUN) || s.dikkat ? 1 : 0);

/** Sahibin yapması gereken somut işler. */
function beklenenler(d, gun) {
  const is = [];
  if (gun === null) is.push("Bakım henüz çalışmadı: “Şimdi çalıştır” bağlantısından başlat.");
  else if (gun > 10) is.push(`Bakım ${gun} gündür çalışmamış: GitHub › Actions’ta “Otomatik bakım” iş akışının açık olduğunu kontrol et.`);
  for (const k of d.kutuphaneler || []) if (/^UYARI/.test(k.sonuc || "")) is.push(`${k.ad}: ${k.sonuc}`);
  for (const h of d.kod?.hatalar || []) is.push(`Kod hatası — ${h.yol}: ${h.hata}`);
  for (const s of d.site?.sorunlar || []) is.push(`Canlı sitede ${s.yol} — ${s.hata}`);
  for (const w of d.workerlar || []) if (!w.ayakta) is.push(`Worker yanıt vermiyor: ${w.ad} (${w.worker}, kod ${w.kod || "bağlanamadı"}). Cloudflare panelinden kontrol et.`);
  for (const s of d.destek || []) {
    if (s.bitis && Date.parse(s.bitis) - Date.now() < 365 * GUN) is.push(`${s.ad} ${s.surum}: destek ${tarih(s.bitis)} günü bitiyor (${s.nerede}).`);
    else if (!s.bitis && /eski tip anahtar/.test(s.ad)) is.push(`${s.ad}: ${s.tahmin} ${s.not}`);
  }
  return is;
}

function destekSatiri(s) {
  const kalan = s.bitis ? Math.ceil((Date.parse(s.bitis) - Date.now()) / GUN) : null;
  const durum = kalan === null
    ? td(el("span", { textContent: s.tahmin || "–" }), s.not ? el("small", { className: "bk-not", textContent: s.not }) : null)
    : td(el("span", { textContent: `${tarih(s.bitis)} ` }), rozet(kalan < 0 ? "bitti" : kalan < 365 ? `${kalan} gün kaldı` : `${(kalan / 365).toFixed(1)} yıl kaldı`, kalan < 365 ? "uyari" : "iyi"));
  return tr(bilesen(s.ad, s.nerede), td(el("span", { textContent: s.surum || "–" })), durum,
    td(dis(s.kaynak_ad || "kaynak", s.kaynak), el("small", { textContent: s.veri === "canlı" ? "bu denetimde okundu" : s.veri || "" })));
}

function kutuphaneSatiri(k) {
  let ek = "";
  if (k.ana_surum_bekliyor && k.en_yeni && k.surum) ek = k.en_yeni.split(".")[0] !== k.surum.split(".")[0] ? "büyük sürüm: elle" : "yeni ara sürüm: elle";
  const uyari = /^UYARI|geçemedi|denetlenemedi/.test(k.sonuc || "");
  return tr(bilesen(k.ad, k.nerede), td(el("span", { textContent: k.surum || "–" })),
    td(el("span", { textContent: k.en_yeni || "–" }), ek ? el("small", { textContent: ek }) : null),
    td(el("span", { className: uyari ? "bk-kirmizi" : "", textContent: k.sonuc || "–" }), k.kural ? el("small", { textContent: `alınan: ${k.kural}` }) : null));
}

async function ciz() {
  if (!kok) return;
  let d;
  try {
    const r = await fetch("/assets/data/bakim-durumu.json", { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    d = await r.json();
  } catch {
    kok.replaceChildren(el("p", { className: "muted", textContent: "Bakım durumu okunamadı. Sayfayı yenileyip tekrar dene." }));
    return;
  }
  const gun = d.denetim ? Math.floor((Date.now() - Date.parse(d.denetim)) / GUN) : null;
  const isler = beklenenler(d, gun).sort(karsilastir);
  const iyi = d.saglik === "iyi" && gun !== null && gun <= 10;
  const lib = d.kutuphaneler || [], destek = d.destek || [];
  const bozukLib = lib.filter((k) => /^UYARI|geçemedi|denetlenemedi/.test(k.sonuc || "")).length;
  const kodHata = d.kod?.hatalar?.length || 0, siteHata = d.site?.sorunlar?.length || 0;
  const kapali = (d.workerlar || []).filter((w) => !w.ayakta).length;
  const yakin = destek.filter(acil).length;
  const sonra = "Bir sonraki denetimden sonra görünür.";

  kok.replaceChildren(
    el("div", { className: `bk-ozet ${iyi ? "bk-iyi" : "bk-uyari"}` },
      el("strong", { textContent: iyi ? "Her şey yolunda." : gun === null ? "Henüz denetim yapılmadı." : "Dikkat isteyen bir durum var." }),
      el("span", { textContent: d.denetim ? `Son denetim: ${new Date(d.denetim).toLocaleString("tr-TR")} · her pazartesi kendiliğinden çalışır` : "" })),
    el("div", { className: "bk-dugmeler" },
      baglanti("▶ Şimdi çalıştır / geri al", "/actions/workflows/otomatik-bakim.yml"),
      baglanti("Yayın durumu", "/actions/workflows/github-pages-deploy.yml")),
    isler.length ? el("div", { className: "bk-isler" }, el("h2", { textContent: `Senden beklenen (${isler.length})` }), el("ul", {}, ...isler.map((i) => el("li", { textContent: i })))) : null,

    ...[bolum("Kütüphaneler", lib.length ? `${lib.length} izleniyor${bozukLib ? ` · ${bozukLib} sorunlu` : ""}` : "veri yok", bozukLib ? "uyari" : "iyi", true,
      tablo(["Bileşen ve kullanıldığı yer", "Kullanılan", "En yeni", "Son sonuç"], lib.map(kutuphaneSatiri)),
      d.izlenmeyen?.length ? el("div", {}, el("p", { textContent: "Koda eklenmiş ama güncelleme listesinde olmayan adresler:" }), el("ul", {}, ...[...d.izlenmeyen].sort((a, b) => karsilastir(a.npm, b.npm)).map((x) => el("li", { textContent: `${x.npm}@${x.surum} — ${x.dosya}` })))) : null,
      d.zotero_son_surum ? el("p", { className: "muted", textContent: `Zotero deposundaki en yüksek sürüm etiketi: ${d.zotero_son_surum} (yalnız bilgi; Zotero özellikleri siteye kendiliğinden eklenmez).` }) : null),

    bolum("Destek bitiş tarihleri", destek.length ? `${destek.length} kalem${yakin ? ` · ${yakin} dikkat` : ""}` : "veri yok", yakin ? "uyari" : "iyi", false,
      destek.length ? el("p", { className: "muted", textContent: "Kesin tarih yayımlanmayanlarda (tarayıcı ve sunucu paketleri) son sürüm tarihi ve ortalama sürüm aralığı ölçülür; kanıtı kaynak bağlantısıdır. Bu ortalama bir destek sözü değildir." }) : el("p", { className: "muted", textContent: sonra }),
      tablo(["Bileşen ve kullanıldığı yer", "Sürüm", "Destek bitişi", "Kaynak"], destek.map(destekSatiri))),

    bolum("Canlı site ve Worker’lar", !d.site ? "veri yok" : siteHata + kapali ? `${siteHata + kapali} sorun` : `${d.site.sayfa} sayfa · ${(d.workerlar || []).length} Worker`, siteHata + kapali ? "uyari" : "iyi", siteHata + kapali > 0,
      d.site ? null : el("p", { className: "muted", textContent: sonra }),
      tablo(["Sayfa", "Sorun"], [...(d.site?.sorunlar || []), ...(d.site?.uyarilar || [])].map((s) => tr(td(el("span", { textContent: s.yol })), td(el("span", { textContent: s.hata }))))),
      tablo(["Worker", "Durum"], (d.workerlar || []).map((w) => tr(bilesen(w.ad, w.worker), td(rozet(w.ayakta ? "yanıt veriyor" : "yanıt yok", w.ayakta ? "iyi" : "uyari")))))),

    bolum("Kod denetimi ve GitHub adımları", !d.kod ? "veri yok" : kodHata ? `${kodHata} hata` : `${d.kod.dosya} dosya temiz`, kodHata ? "uyari" : "iyi", kodHata > 0,
      el("p", { textContent: d.kod ? `${d.kod.dosya} betik dosyası sözdizimi açısından denetlendi; yeni eklenen dosyalar kendiliğinden kapsama girer.` : sonra }),
      tablo(["Davranış testi", "Sonuç"], (d.kod?.testler || []).map((t) => tr(td(el("span", { textContent: t.ad })), td(rozet(t.gecti ? "geçti" : "kaldı", t.gecti ? "iyi" : "uyari"))))),
      tablo(["GitHub Actions adımı", "Sürüm", "Sonuç"], (d.actions || []).map((a) => tr(td(el("span", { textContent: a.ad })), td(el("span", { textContent: `v${a.surum}` })), td(el("span", { textContent: a.sonuc || "–" }))))),
      d.token === false ? el("p", { className: "muted", textContent: "BAKIM_TOKEN tanımlı değil: GitHub Actions adımlarının büyük sürümleri yalnız bildirilir (isteğe bağlı; rehber 01’de anlatılıyor)." }) : null),

    bolum("Kendiliğinden yapılamayanlar", `${YAPILAMAYAN.length} konu`, "bilgi", false,
      tablo(["Ne", "Neden", "Senin adımın"], YAPILAMAYAN.map((s) => tr(...s.map((m) => td(el("span", { textContent: m }))))))),

    ].sort((a, b) => karsilastir(a.querySelector("summary span").textContent, b.querySelector("summary span").textContent)),

    el("p", { className: "muted", textContent: "Geri almak için “Şimdi çalıştır” sayfasında Run workflow → “Son güncellemeyi geri al” kutusunu işaretle. Tamamen durdurmak için aynı sayfada ··· → Disable workflow." }));
}
ciz();
