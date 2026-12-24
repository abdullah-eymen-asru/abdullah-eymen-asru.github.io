/*
 * assets/js/profil/gorunum.js — Profil sekmesinin ORTAK görünümü: kartlar + "ayrıntı" penceresi (sol: dosya önizlemesi, sağ: bilgiler).
 * Herkese açık sayfa (sayfa.js) ve yönetim paneli önizlemesi (yonetim.js) AYNI kodu kullanır → panelde gördüğün tam olarak sitede görünen şeydir.
 * Önizleme tıklamadan görünür: görsel doğrudan, PDF pdf.js okuyucusuyla (olmazsa tarayıcının kendi okuyucusuyla). Büyük yer kaplamaz: kart küçük kapak, ayrıntı yarı genişlik.
 * CSP: innerHTML yok, satır içi stil/olay yok (görünüm assets/css/profil.css).
 */
import { belgeIndirDialogu } from "./belge-disa-aktar.js";
import { el, BELGE_TURLERI, tarihYaz, boyutYaz, guvenliUrl, alanAdi, dosyaTuru, dosyaIkon, acikDosyaUrl, dosyaUrlCoz, mdYerlestir, medyaDurumu, imzaliGerekli, R2_WORKER } from "./ortak.js";

/* ------------------------------ kapak (kart küçük resmi) ------------------------------ */
const KAPAK_ONBELLEK = "pf_kapak:";
async function pdfKapakUret(url, anahtar) {
  try { const k = sessionStorage.getItem(KAPAK_ONBELLEK + anahtar); if (k) return k; } catch { /* yoksay */ }
  const { pdfBelgesiAc } = await import("../pdf-okuyucu/evrensel-pdf.js");
  const r = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
  if (!r.ok) throw new Error("PDF alınamadı");
  const boy = Number(r.headers.get("Content-Length") || 0);
  if (boy > 12 * 1048576) throw new Error("PDF kapak için çok büyük");           // kota/bant koruması: kapak yalnızca makul boyutta
  const { pdf, gorev } = await pdfBelgesiAc(new Uint8Array(await r.arrayBuffer()));
  try {
    const sayfa = await pdf.getPage(1);
    const v0 = sayfa.getViewport({ scale: 1 }), olcek = Math.min(2, 560 / v0.width), vp = sayfa.getViewport({ scale: olcek });
    const tuval = document.createElement("canvas"); tuval.width = Math.floor(vp.width); tuval.height = Math.floor(vp.height);
    await sayfa.render({ canvasContext: tuval.getContext("2d"), viewport: vp }).promise;
    const veri = tuval.toDataURL("image/jpeg", 0.72);
    try { sessionStorage.setItem(KAPAK_ONBELLEK + anahtar, veri); } catch { /* doluysa yoksay */ }
    return veri;
  } finally { try { await gorev?.destroy?.(); } catch { /* yoksay */ } }
}

const gozlemci = typeof IntersectionObserver === "function"
  ? new IntersectionObserver((girdiler) => { for (const g of girdiler) if (g.isIntersecting) { gozlemci.unobserve(g.target); g.target.__yukle?.(); } }, { rootMargin: "200px" })
  : null;

function kapakKur(kap, oge) {
  const dosyalar = oge.dosyalar || [];
  const gorsel = dosyalar.find((d) => dosyaTuru(d) === "gorsel"), pdf = dosyalar.find((d) => dosyaTuru(d) === "pdf"), ilk = gorsel || pdf || dosyalar[0];
  const ikon = el("span", { class: "pf-kapak-ikon", "aria-hidden": "true", text: ilk ? dosyaIkon(ilk) : (BELGE_TURLERI[oge.tur]?.ikon || "📎") });
  kap.replaceChildren(ikon);
  if (!ilk || (!gorsel && !pdf)) return;
  kap.__yukle = async () => {
    try {
      const medya = await medyaDurumu();
      if (medya.acik === false || medya.gorsel_otomatik === false) return;      // site sahibi medyayı kapattıysa: yalnızca ikon, R2'ye istek yok
      if (gorsel) {
        const img = el("img", { class: "pf-kapak-img", alt: "", decoding: "async", referrerpolicy: "no-referrer" });
        img.src = await dosyaUrlCoz(oge, gorsel, { satirIci: true });
        img.addEventListener("load", () => kap.replaceChildren(img), { once: true });
      } else if (pdf) {
        const veri = await pdfKapakUret(await dosyaUrlCoz(oge, pdf, { satirIci: true }), `${oge.id}/${pdf.ad}`);
        const img = el("img", { class: "pf-kapak-img", alt: "", src: veri }); kap.replaceChildren(img);
      }
    } catch { /* kapak yoksa ikon kalır */ }
  };
  if (gozlemci) gozlemci.observe(kap); else kap.__yukle();
}

/* ------------------------------ kartlar ------------------------------ */
const rozet = (metin, sinif) => el("span", { class: `pf-rozet ${sinif || ""}`.trim(), text: metin });
function tarihSatiri(o) {
  const bas = o.tarih ? tarihYaz(o.tarih) : "", bit = o.sure_dolmaz ? "Süresi dolmaz" : o.bitis ? `Bitiş: ${tarihYaz(o.bitis)}` : "";
  const etiket = o.tur === "etkinlik" || o.tur === "katilim" ? "Tarih" : "Veriliş";
  return [bas ? `${etiket}: ${bas}` : "", bit].filter(Boolean).join(" · ");
}

/** Belge/etkinlik kartı. ctx: { klasorAd(id), ac(oge), eylemler?: (oge)=>Node[] (panelde ek düğmeler) } */
export function belgeKarti(oge, ctx) {
  const kap = el("div", { class: "pf-kapak" });
  kapakKur(kap, oge);
  const tur = BELGE_TURLERI[oge.tur] || BELGE_TURLERI.diger, klasor = ctx.klasorAd?.(oge.klasor) || "";
  const dosya = (oge.dosyalar || []).length, baglanti = guvenliUrl(oge.baglanti);
  const govde = el("div", { class: "pf-kart-govde" },
    el("div", { class: "pf-rozetler" }, rozet(`${tur.ikon} ${tur.ad}`), klasor ? rozet(`📁 ${klasor}`, "pf-rozet-soluk") : null, oge.gizli ? rozet("🔒 Gizli — yalnızca sen", "pf-rozet-gizli") : null),
    el("h3", { class: "pf-baslik", text: oge.baslik || "Başlıksız kayıt" }),
    oge.kurum ? el("p", { class: "pf-kurum", text: oge.kurum }) : null,
    tarihSatiri(oge) ? el("p", { class: "pf-tarih", text: tarihSatiri(oge) }) : null,
    oge.kisa ? el("p", { class: "pf-kisa", text: oge.kisa }) : null,
    (oge.kimlikler || []).length ? el("p", { class: "pf-kimlik-ozet", text: (oge.kimlikler || []).slice(0, 2).map((k) => [k.ad, k.deger].filter(Boolean).join(": ")).filter(Boolean).join(" · ") }) : null,
  );
  const eylem = el("div", { class: "pf-kart-eylem" },
    el("button", { type: "button", class: "pf-btn pf-btn-birincil", text: "Ayrıntı", onclick: () => ctx.ac(oge) }),
    baglanti ? el("a", { class: "pf-btn", href: baglanti, target: "_blank", rel: "noopener noreferrer nofollow", text: oge.baglanti_ad || "Doğrula ↗" }) : null,
    el("button", { type: "button", class: "pf-btn", text: "⬇ İndir", title: "İnecekleri seçip onaylarsın", onclick: () => belgeIndirDialogu(oge, ctx) }),
    ...(ctx.eylemler?.(oge) || []),
  );
  const kart = el("article", { class: `pf-kart${oge.gizli ? " pf-gizli" : ""}`, "data-id": oge.id }, kap, govde, eylem);
  kap.addEventListener("click", () => ctx.ac(oge));
  return kart;
}

/** Bağlantı kartı: tek tıkla dış adres. Favicon servisine istek ATILMAZ (gizlilik); alan adından monogram çizilir. */
export function baglantiKarti(oge, ctx) {
  const url = guvenliUrl(oge.url), klasor = ctx.klasorAd?.(oge.klasor) || "";
  const harf = (oge.ikon || alanAdi(url) || oge.baslik || "?").slice(0, oge.ikon ? 2 : 1).toLocaleUpperCase("tr");
  const icerik = [
    el("span", { class: "pf-link-ikon", "aria-hidden": "true", text: harf }),
    el("span", { class: "pf-link-govde" },
      el("span", { class: "pf-link-baslik", text: oge.baslik || alanAdi(url) || "Bağlantı" }),
      el("small", { class: "pf-link-alan", text: alanAdi(url) || url }),
      oge.kisa ? el("span", { class: "pf-link-kisa", text: oge.kisa }) : null,
      el("span", { class: "pf-rozetler" }, klasor ? rozet(`📁 ${klasor}`, "pf-rozet-soluk") : null, oge.gizli ? rozet("🔒 Gizli — yalnızca sen", "pf-rozet-gizli") : null)),
    el("span", { class: "pf-link-ok", "aria-hidden": "true", text: "↗" }),
  ];
  const kok = el("div", { class: `pf-link-kart${oge.gizli ? " pf-gizli" : ""}`, "data-id": oge.id });
  if (url) kok.append(el("a", { class: "pf-link-ana", href: url, target: "_blank", rel: "noopener noreferrer nofollow", "aria-label": `${oge.baslik || url} (yeni sekmede açılır)` }, ...icerik));
  else kok.append(el("div", { class: "pf-link-ana" }, ...icerik));
  const ek = ctx.eylemler?.(oge) || [];
  if (ek.length) kok.append(el("div", { class: "pf-kart-eylem" }, ...ek));
  return kok;
}

/* ------------------------------ ayrıntı penceresi ------------------------------ */
let acikPencere = null;
export function ayrintiKapat() { acikPencere?.kapat(); }

async function onizlemeKur(alan, oge, dosya) {
  alan.replaceChildren(el("p", { class: "pf-yukleniyor", role: "status", text: "Önizleme hazırlanıyor…" }));
  const tur = dosyaTuru(dosya);
  try {
    const medya = await medyaDurumu();
    if (medya.acik === false) { alan.replaceChildren(el("p", { class: "pf-not", text: "Medya şu an kapalı; dosya önizlenemiyor." })); return; }
    const url = await dosyaUrlCoz(oge, dosya, { satirIci: true });
    if (tur === "gorsel") {
      const img = el("img", { class: "pf-onizleme-img", alt: dosya.orijinal || dosya.ad, referrerpolicy: "no-referrer" });
      img.addEventListener("error", () => alan.replaceChildren(el("p", { class: "pf-not", text: "Görsel yüklenemedi. Dosya R2'de bulunamıyor olabilir; kaydı düzenleyip dosyayı yeniden yükle." })), { once: true });
      img.src = url; alan.replaceChildren(img);
    } else if (tur === "pdf") {
      const cerceve = () => alan.replaceChildren(el("iframe", { class: "pf-onizleme-pdf", src: url, title: dosya.orijinal || dosya.ad, loading: "lazy", referrerpolicy: "no-referrer" }));
      if (imzaliGerekli(oge)) { cerceve(); return; }                                    // imzalı adres CORS ile okunamayabilir → tarayıcının kendi okuyucusu
      try {
        const kapsayici = el("div", { class: "pf-pdf-okuyucu" }); alan.replaceChildren(kapsayici);
        if (!document.querySelector("link[data-eo-css]")) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = new URL("../../css/pdf-okuyucu.css", import.meta.url).href; l.setAttribute("data-eo-css", "1"); document.head.append(l); }
        const m = await import("../pdf-okuyucu/evrensel-pdf.js");
        await m.evrenselPdfGoster(kapsayici, { url: `${acikDosyaUrl(oge, dosya)}`, yerlesikUrl: url }, { baslik: dosya.orijinal || dosya.ad, indirUrl: acikDosyaUrl(oge, dosya, { indir: true }), yukseklik: 560 });
      } catch { cerceve(); }
    } else if (tur === "video") {
      alan.replaceChildren(el("video", { class: "pf-onizleme-video", src: url, controls: true, preload: "metadata", playsinline: true }));
    } else if (tur === "ses") {
      alan.replaceChildren(el("div", { class: "pf-dosya-kart" }, el("span", { class: "pf-dosya-ikon", "aria-hidden": "true", text: "🎧" }), el("strong", { text: dosya.orijinal || dosya.ad }), el("audio", { class: "pf-onizleme-ses", src: url, controls: true, preload: "metadata" })));
    } else if (tur === "metin") {
      const r = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
      if (!r.ok) throw new Error(`Dosya okunamadı (${r.status})`);
      const t = await r.text(), kisa = t.length > 200000;
      alan.replaceChildren(el("pre", { class: "pf-onizleme-metin", text: kisa ? `${t.slice(0, 200000)}\n\n… (ilk 200.000 karakter; tamamı için indir)` : t }));
    } else {
      alan.replaceChildren(el("div", { class: "pf-dosya-kart" }, el("span", { class: "pf-dosya-ikon", "aria-hidden": "true", text: "📄" }), el("strong", { text: dosya.orijinal || dosya.ad }), el("small", { text: boyutYaz(dosya.boyut) }), el("p", { class: "pf-not", text: "Bu dosya türü tarayıcıda önizlenmez; sağdaki düğmeyle orijinal hâliyle indirebilirsin." })));
    }
  } catch (h) {
    alan.replaceChildren(el("p", { class: "pf-not", text: `Önizleme açılamadı: ${h?.message || h}` }));
  }
}

async function kopyala(metin, dugme) {
  let ok = false; try { await navigator.clipboard.writeText(metin); ok = true; } catch { ok = false; }
  const eski = dugme.textContent; dugme.textContent = ok ? "✔ Kopyalandı" : "Kopyalanamadı"; setTimeout(() => { dugme.textContent = eski; }, 1400);
}

/** Ayrıntı penceresi (Esc / dışarı tıkla / ✕ ile kapanır). Sol yarı: dosya önizlemesi (birden çok dosya varsa sekmeler) · sağ yarı: bilgiler. Mobilde alt alta. */
export function ayrintiAc(oge, ctx) {
  ayrintiKapat();
  const onceki = document.activeElement, dosyalar = oge.dosyalar || [], tur = BELGE_TURLERI[oge.tur] || BELGE_TURLERI.diger;
  const baglanti = guvenliUrl(oge.baglanti), klasor = ctx.klasorAd?.(oge.klasor) || "";
  const sol = el("div", { class: "pf-onizleme" }), onizAlan = el("div", { class: "pf-onizleme-alan" });
  if (dosyalar.length > 1) {
    const sekmeler = el("div", { class: "pf-dosya-sekmeleri", role: "tablist", "aria-label": "Dosyalar" });
    dosyalar.forEach((d, i) => {
      const s = el("button", { type: "button", role: "tab", class: "pf-dosya-sekme", "aria-selected": i === 0 ? "true" : "false", text: `${dosyaIkon(d)} ${d.orijinal || d.ad}` });
      s.addEventListener("click", () => { sekmeler.querySelectorAll("button").forEach((x) => x.setAttribute("aria-selected", x === s ? "true" : "false")); onizlemeKur(onizAlan, oge, d); });
      sekmeler.append(s);
    });
    sol.append(sekmeler);
  }
  sol.append(onizAlan);
  if (dosyalar.length) onizlemeKur(onizAlan, oge, dosyalar[0]);
  else if (baglanti) onizAlan.replaceChildren(el("div", { class: "pf-dosya-kart" }, el("span", { class: "pf-dosya-ikon", "aria-hidden": "true", text: "🔗" }), el("strong", { text: alanAdi(baglanti) }), el("p", { class: "pf-not", text: "Bu kayıt bir dosya değil, dış bir bağlantıdır." }), el("a", { class: "pf-btn pf-btn-birincil", href: baglanti, target: "_blank", rel: "noopener noreferrer nofollow", text: `${oge.baglanti_ad || "Bağlantıya git"} ↗` })));
  else onizAlan.replaceChildren(el("div", { class: "pf-dosya-kart" }, el("span", { class: "pf-dosya-ikon", "aria-hidden": "true", text: tur.ikon }), el("p", { class: "pf-not", text: "Bu kayda dosya eklenmemiş." })));

  const kapat = el("button", { type: "button", class: "pf-kapat", "aria-label": "Kapat", text: "✕" });
  const dl = el("dl", { class: "pf-meta" });
  const satir = (k, v) => { if (v) dl.append(el("dt", { text: k }), el("dd", { text: v })); };
  satir("Veren kurum", oge.kurum); satir(oge.tur === "etkinlik" || oge.tur === "katilim" ? "Tarih" : "Veriliş tarihi", oge.tarih ? tarihYaz(oge.tarih) : "");
  satir("Bitiş tarihi", oge.sure_dolmaz ? "Süresi dolmaz" : oge.bitis ? tarihYaz(oge.bitis) : ""); satir("Yer", oge.yer); satir("Rol", oge.rol); satir("Klasör", klasor);

  const kimlikler = (oge.kimlikler || []).filter((k) => k.ad || k.deger || k.url).map((k) => {
    const url = guvenliUrl(k.url), kopya = k.deger ? el("button", { type: "button", class: "pf-mini", text: "Kopyala" }) : null;
    kopya?.addEventListener("click", () => kopyala(k.deger, kopya));
    return el("li", { class: "pf-kimlik" }, el("span", { class: "pf-kimlik-ad", text: k.ad || "Kimlik" }), k.deger ? el("code", { class: "pf-kimlik-deger", text: k.deger }) : null, kopya,
      url ? el("a", { class: "pf-mini", href: url, target: "_blank", rel: "noopener noreferrer nofollow", text: "Doğrula ↗" }) : null);
  });
  const detay = el("div", { class: "pf-detay" }); if (oge.detay) mdYerlestir(detay, oge.detay);
  const sag = el("div", { class: "pf-bilgi" },
    kapat,
    el("div", { class: "pf-rozetler" }, rozet(`${tur.ikon} ${tur.ad}`), oge.gizli ? rozet("🔒 Gizli — yalnızca sen", "pf-rozet-gizli") : null),
    el("h2", { class: "pf-ayrinti-baslik", id: "pf-ayrinti-baslik", text: oge.baslik || "Başlıksız kayıt" }),
    dl.children.length ? dl : null,
    oge.kisa ? el("p", { class: "pf-ayrinti-kisa", text: oge.kisa }) : null,
    kimlikler.length ? el("section", { class: "pf-bolum" }, el("h3", { text: "Kimlik / doğrulama" }), el("ul", { class: "pf-kimlikler" }, kimlikler)) : null,
    oge.detay ? el("section", { class: "pf-bolum" }, el("h3", { text: "Ayrıntılı açıklama" }), detay) : null,
    (oge.etiketler || []).length ? el("p", { class: "pf-etiketler" }, (oge.etiketler || []).map((e) => el("span", { class: "pf-etiket", text: `#${e}` }))) : null,
    el("div", { class: "pf-ayrinti-eylem" },
      el("button", { type: "button", class: "pf-btn pf-btn-birincil", text: `⬇ İndir${dosyalar.length ? ` (${dosyalar.length} dosya + bilgi formu)` : " (bilgi formu)"}`, onclick: () => belgeIndirDialogu(oge, ctx) }),
      baglanti ? el("a", { class: "pf-btn", href: baglanti, target: "_blank", rel: "noopener noreferrer nofollow", text: `${oge.baglanti_ad || "Doğrula"} ↗` }) : null),
  );
  const kutu = el("div", { class: "pf-modal-kutu", role: "dialog", "aria-modal": "true", "aria-labelledby": "pf-ayrinti-baslik" }, sol, sag);
  const kaplama = el("div", { class: "pf-modal" }, kutu);

  const tus = (e) => { if (e.key === "Escape") kapatFn(); else if (e.key === "Tab") { const f = [...kutu.querySelectorAll("a[href],button:not([disabled]),iframe,[tabindex]")].filter((x) => x.offsetParent !== null); if (!f.length) return; const ilk = f[0], son = f[f.length - 1]; if (e.shiftKey && document.activeElement === ilk) { e.preventDefault(); son.focus(); } else if (!e.shiftKey && document.activeElement === son) { e.preventDefault(); ilk.focus(); } } };
  function kapatFn() {
    document.removeEventListener("keydown", tus); kaplama.remove(); document.documentElement.classList.remove("pf-modal-acik"); acikPencere = null;
    try { onceki?.focus?.(); } catch { /* yoksay */ }
  }
  kapat.addEventListener("click", kapatFn);
  kaplama.addEventListener("mousedown", (e) => { if (e.target === kaplama) kapatFn(); });
  document.addEventListener("keydown", tus);
  document.documentElement.classList.add("pf-modal-acik");
  document.body.append(kaplama); kapat.focus();
  acikPencere = { kapat: kapatFn };
}

export { R2_WORKER };
