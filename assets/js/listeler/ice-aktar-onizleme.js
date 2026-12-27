/*
 * İzlediklerim/Okuduklarım içe aktarma ÖNİZLEMESİ: neyin ekleneceği, güncelleneceği, atlanacağı tek tek görülür; arama yapılabilir,
 * liste Türkçe/İngilizce alfabetik sıradadır ve HİÇBİR satır gizlenmez. Aynı adlı ama farklı içerikli kayıtta her alan ayrı ayrı onaylanabilir.
 * Sınıflandırma ve yazma Worker'da yapılır (/ice-aktar-onizle, /ice-aktar); burası yalnızca seçimleri toplar. innerHTML yok.
 */
const el = (t, c, m) => { const e = document.createElement(t); if (c) e.className = c; if (m != null) e.textContent = m; return e; };
const AD = { izleme: "İzlediklerim", okuma: "Okuduklarım" };
const TURLER = [
  ["yeni", "Yeni kayıtlar"], ["farkli", "Aynı ad, farklı içerik"], ["numara", "Aynı numara, farklı ad"],
  ["bicim", "Yalnızca satır/boşluk farkı (onarım)"], ["ayni", "Birebir aynı (eklenmez)"],
];
const KARAR = { ekle: "Yeni kayıt olarak ekle", guncelle: "Mevcudu güncelle", atla: "Reddet (dokunma)" };
const SECENEK = { yeni: ["ekle", "atla"], bicim: ["guncelle", "atla"], farkli: ["atla", "guncelle", "ekle"], numara: ["atla", "guncelle", "ekle"], ayni: [] };
const sirala = new Intl.Collator(["tr", "en"], { sensitivity: "base", numeric: true });
const katla = (m) => String(m ?? "").toLocaleLowerCase("tr").replaceAll("ı", "i").normalize("NFD").replace(/\p{M}/gu, "");

/**
 * @param istek (yol, govde) => Promise  · @param benzerBul (baslik, konu) => mevcut benzer kayıt | null
 */
export async function onizlemeKur(kok, paket, { istek, benzerBul, bitti }) {
  const sutunlar = {}, kararlar = {}, alanSecimi = {}, acik = new Set(["yeni", "farkli", "numara"]);
  let sonuc, arama = "";
  const getir = async () => { sonuc = await istek("/ice-aktar-onizle", { paket, sutunlar: Object.keys(sutunlar).length ? sutunlar : undefined }); };
  await getir();
  for (const [konu, k] of Object.entries(sonuc.konular)) sutunlar[konu] = k.yeniSutunlar.filter((s) => s.secili).map((s) => s.ad);

  const ozet = el("p", "io-ozet"); ozet.setAttribute("role", "status");
  const uygula = el("button", "btn-primary csp-w-auto", "✅ Seçilenleri uygula"), vazgec = el("button", "btn-secondary csp-w-auto", "Vazgeç");
  uygula.type = vazgec.type = "button";
  const govde = el("div");
  const aramaKutusu = el("input", "io-ara"); aramaKutusu.type = "search"; aramaKutusu.placeholder = "Başlıkta ya da farklarda ara…"; aramaKutusu.setAttribute("aria-label", "Karşılaştırma listesinde ara");
  const aramaSayisi = el("span", "muted");
  let satirDugumleri = [];                                    // { li, metin, grup }

  const ozetle = () => {
    const s = Object.values(kararlar).flatMap((k) => Object.values(k)).reduce((m, v) => ((m[v] = (m[v] || 0) + 1), m), {});
    ozet.textContent = `Eklenecek ${s.ekle || 0} · güncellenecek ${s.guncelle || 0} · diğerleri olduğu gibi kalacak. Boş alanlar mevcut veriyi silmez.`;
    uygula.disabled = !(s.ekle || s.guncelle || Object.values(sutunlar).some((x) => x.length));
  };
  const suz = () => {
    const q = katla(arama.trim());
    const sayac = new Map();
    for (const d of satirDugumleri) { d.li.hidden = !!q && !d.metin.includes(q); if (!d.li.hidden) sayac.set(d.grup, (sayac.get(d.grup) || 0) + 1); }
    for (const grup of new Set(satirDugumleri.map((d) => d.grup))) grup.hidden = !!q && !sayac.get(grup);
    aramaSayisi.textContent = q ? `${[...sayac.values()].reduce((a, b) => a + b, 0)} / ${satirDugumleri.length} kayıt` : `${satirDugumleri.length} kayıt`;
  };
  aramaKutusu.addEventListener("input", () => { arama = aramaKutusu.value; suz(); });

  function satir(konu, tur, x) {
    const anahtar = `${konu}:${x.sira}`;
    const benzer = tur === "yeni" ? benzerBul?.(x.baslik, konu) : null;
    if (SECENEK[tur].length && kararlar[konu][x.sira] === undefined) kararlar[konu][x.sira] = benzer ? "atla" : x.karar;
    const li = el("li"), ust = el("div", "io-ust");
    ust.append(el("strong", null, x.baslik));
    let detay = null;
    if (SECENEK[tur].length) {
      const sec = el("select", "io-sec"); sec.setAttribute("aria-label", `${x.baslik}: ne yapılsın`);
      for (const s of SECENEK[tur]) { const o = el("option", null, KARAR[s]); o.value = s; sec.append(o); }
      sec.value = kararlar[konu][x.sira];
      sec.addEventListener("change", () => { kararlar[konu][x.sira] = sec.value; if (detay) detay.classList.toggle("pasif", sec.value !== "guncelle"); ozetle(); });
      ust.append(sec);
    }
    li.append(ust);
    if (benzer) li.append(el("p", "io-uyari", `⚠️ Listede çok benzeyen bir kayıt var: #${benzer.no ?? benzer.number} ${benzer.title}. Farklıysa “${KARAR.ekle}” seç.`));
    else if (x.neden) li.append(el("p", "muted", x.neden));
    if (x.farklar.length) {
      alanSecimi[anahtar] ||= new Set(x.farklar.map((f) => f.alan));
      detay = el("details", `io-detay${kararlar[konu][x.sira] !== "guncelle" ? " pasif" : ""}`);
      detay.append(el("summary", null, `Ayrıntılar: ${x.farklar.length} alan farklı (${x.farklar.map((f) => f.alan).join(", ")})`),
        el("p", "muted", "İşaretli alanlar dosyadaki değerle değişir. “Mevcudu güncelle” seçili değilse hiçbiri yazılmaz."));
      for (const f of x.farklar) {
        const l = el("label", "io-alan"), g = el("input"); g.type = "checkbox"; g.checked = alanSecimi[anahtar].has(f.alan);
        g.addEventListener("change", () => {
          alanSecimi[anahtar][g.checked ? "add" : "delete"](f.alan);
          const sec = li.querySelector("select");
          if (g.checked && sec && sec.value !== "guncelle") { sec.value = "guncelle"; sec.dispatchEvent(new Event("change")); }
        });
        const karsi = el("span", "io-karsi");
        karsi.append(el("span", "io-eski", `Şu an: ${String(f.eski ?? "") || "(boş)"}`), el("span", "io-yeni", `Dosyada: ${String(f.yeni ?? "") || "(boş)"}`));
        l.append(g, el("strong", null, f.alan), karsi);
        detay.append(l);
      }
      li.append(detay);
    }
    return li;
  }

  function ciz() {
    const parcalar = [];
    satirDugumleri = [];
    for (const [konu, k] of Object.entries(sonuc.konular)) {
      const bolum = el("section", "io-bolum"); bolum.append(el("h3", null, AD[konu]));
      kararlar[konu] ||= {};
      if (k.yeniSutunlar.length) {
        const s = el("div", "io-sutunlar"); s.append(el("strong", null, "Dosyada olup listede olmayan sütunlar (işaretlemediklerin alınmaz):"));
        for (const sutun of k.yeniSutunlar) {
          const l = el("label", "io-onay"), g = el("input"); g.type = "checkbox"; g.checked = sutunlar[konu].includes(sutun.ad);
          g.addEventListener("change", async () => {
            sutunlar[konu] = g.checked ? [...sutunlar[konu], sutun.ad] : sutunlar[konu].filter((x) => x !== sutun.ad);
            await getir(); ciz();
          });
          l.append(g, `${sutun.ad} (${sutun.dolu} kayıtta dolu)`); s.append(l);
        }
        bolum.append(s);
      }
      for (const [tur, baslik] of TURLER) {
        const satirlar = k.satirlar.filter((x) => x.tur === tur).sort((a, b) => sirala.compare(a.baslik, b.baslik));
        if (!satirlar.length) continue;
        const d = el("details", "io-grup"); d.open = acik.has(tur);
        d.addEventListener("toggle", () => acik[d.open ? "add" : "delete"](tur));
        d.append(el("summary", null, `${baslik} (${satirlar.length})`));
        if (SECENEK[tur].length) {
          const toplu = el("div", "io-toplu"); toplu.append(el("span", "muted", "Görünenlerin hepsine:"));
          for (const s of SECENEK[tur]) {
            const b = el("button", "me-btn", KARAR[s]); b.type = "button";
            // Arama açıkken yalnızca süzülen satırlar etkilenir.
            b.addEventListener("click", () => { d.querySelectorAll("li:not([hidden]) select").forEach((sec) => { sec.value = s; sec.dispatchEvent(new Event("change")); }); });
            toplu.append(b);
          }
          d.append(toplu);
        }
        const liste = el("ul", "io-liste");
        for (const x of satirlar) {
          const li = satir(konu, tur, x);
          satirDugumleri.push({ li, grup: d, metin: katla([x.baslik, ...x.farklar.flatMap((f) => [f.alan, f.eski, f.yeni])].join(" ")) });
          liste.append(li);
        }
        d.append(liste); bolum.append(d);
      }
      parcalar.push(bolum);
    }
    govde.replaceChildren(...parcalar);
    ozetle(); suz();
  }

  uygula.addEventListener("click", async () => {
    uygula.disabled = true; ozet.textContent = "Yükleniyor…";
    const secim = {};
    for (const [anahtar, kume] of Object.entries(alanSecimi)) { const [konu, sira] = anahtar.split(":"); (secim[konu] ||= {})[sira] = [...kume]; }
    try {
      const r = await istek("/ice-aktar", { paket, kararlar, sutunlar, alanSecimi: secim });
      kok.replaceChildren();
      bitti(`Bitti: ${Object.entries(r.sayilar).map(([k, n]) => `${AD[k]} — ${n.eklendi} eklendi, ${n.guncellendi} güncellendi, ${n.atlandi} atlandı`).join(" · ")}`);
    } catch (h) { ozet.textContent = `Yüklenemedi: ${h.message}`; uygula.disabled = false; }
  });
  vazgec.addEventListener("click", () => { kok.replaceChildren(); bitti("Vazgeçildi; hiçbir şey değiştirilmedi."); });

  const aramaSatiri = el("div", "io-ara-satiri"); aramaSatiri.append(aramaKutusu, aramaSayisi);
  const eylem = el("div", "csp-flex-gap10-wrap"); eylem.append(uygula, vazgec);
  ciz();
  kok.replaceChildren(aramaSatiri, govde, ozet, eylem);
}
