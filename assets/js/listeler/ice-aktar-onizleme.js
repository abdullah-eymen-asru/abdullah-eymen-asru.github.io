/*
 * İzlediklerim/Okuduklarım yedeğini geri yükleme ÖNİZLEMESİ: neyin ekleneceği, güncelleneceği, atlanacağı tek tek görülür.
 * Sınıflandırma ve yazma Worker'da yapılır (/ice-aktar-onizle, /ice-aktar); burası yalnızca seçimleri toplar. innerHTML yok.
 */
const el = (t, c, m) => { const e = document.createElement(t); if (c) e.className = c; if (m != null) e.textContent = m; return e; };
const AD = { izleme: "İzlediklerim", okuma: "Okuduklarım" };
const TURLER = [
  ["yeni", "Yeni kayıtlar"], ["bicim", "Yalnızca satır/boşluk farkı (onarım)"], ["farkli", "Aynı ad, farklı içerik"],
  ["numara", "Aynı numara, farklı ad"], ["ayni", "Birebir aynı (eklenmez)"],
];
const KARAR = { ekle: "Ekle", guncelle: "Mevcudu güncelle", atla: "Atla" };
const SECENEK = { yeni: ["ekle", "atla"], bicim: ["guncelle", "atla"], farkli: ["atla", "guncelle", "ekle"], numara: ["atla", "guncelle", "ekle"], ayni: [] };
const kisa = (m) => { const s = String(m ?? "").replace(/\n/g, " ⏎ "); return s ? (s.length > 90 ? `${s.slice(0, 90)}…` : s) : "(boş)"; };

/**
 * @param istek (yol, govde) => Promise  · @param benzerBul (baslik, konu) => mevcut benzer kayıt | null
 */
export async function onizlemeKur(kok, paket, { istek, benzerBul, bitti }) {
  const sutunlar = {}, kararlar = {};
  let sonuc;
  const getir = async () => { sonuc = await istek("/ice-aktar-onizle", { paket, sutunlar: Object.keys(sutunlar).length ? sutunlar : undefined }); };
  await getir();
  for (const [konu, k] of Object.entries(sonuc.konular)) sutunlar[konu] = k.yeniSutunlar.filter((s) => s.secili).map((s) => s.ad);

  function ciz() {
    const parcalar = [];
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
        const satirlar = k.satirlar.filter((x) => x.tur === tur);
        if (!satirlar.length) continue;
        const d = el("details", "io-grup"); d.open = tur === "farkli" || tur === "numara";
        d.append(el("summary", null, `${baslik} (${satirlar.length})`));
        if (SECENEK[tur].length) {
          const toplu = el("div", "io-toplu"); toplu.append(el("span", "muted", "Hepsine uygula:"));
          for (const s of SECENEK[tur]) { const b = el("button", "me-btn", KARAR[s]); b.type = "button"; b.addEventListener("click", () => { for (const x of satirlar) kararlar[konu][x.sira] = s; ciz(); }); toplu.append(b); }
          d.append(toplu);
        }
        const liste = el("ul", "io-liste");
        // Birebir aynılar yalnızca sayı olarak yeter; yüzlerce satır çizilmez.
        for (const x of tur === "ayni" ? satirlar.slice(0, 20) : satirlar) {
          const benzer = tur === "yeni" ? benzerBul?.(x.baslik, konu) : null;
          if (kararlar[konu][x.sira] === undefined) kararlar[konu][x.sira] = benzer ? "atla" : x.karar;
          const li = el("li"), ust = el("div", "io-ust");
          ust.append(el("strong", null, x.baslik));
          if (SECENEK[tur].length) {
            const sec = el("select", "io-sec"); sec.setAttribute("aria-label", `${x.baslik}: ne yapılsın`);
            for (const s of SECENEK[tur]) { const o = el("option", null, KARAR[s]); o.value = s; sec.append(o); }
            sec.value = kararlar[konu][x.sira];
            sec.addEventListener("change", () => { kararlar[konu][x.sira] = sec.value; ozetle(); });
            ust.append(sec);
          }
          li.append(ust);
          if (benzer) li.append(el("p", "io-uyari", `⚠️ Listede çok benzeyen bir kayıt var: #${benzer.number} ${benzer.title}. Farklıysa "Ekle"yi seç.`));
          else if (x.neden) li.append(el("p", "muted", x.neden));
          for (const f of x.farklar) li.append(el("p", "io-fark", `${f.alan}: ${kisa(f.eski)} → ${kisa(f.yeni)}`));
          liste.append(li);
        }
        if (tur === "ayni" && satirlar.length > 20) liste.append(el("li", "muted", `… ve ${satirlar.length - 20} kayıt daha.`));
        d.append(liste); bolum.append(d);
      }
      parcalar.push(bolum);
    }
    const ozet = el("p", "io-ozet"); ozet.setAttribute("role", "status");
    const uygula = el("button", "btn-primary csp-w-auto", "✅ Seçilenleri uygula"), vazgec = el("button", "btn-secondary csp-w-auto", "Vazgeç");
    uygula.type = vazgec.type = "button";
    const say = () => Object.values(kararlar).flatMap((k) => Object.values(k)).reduce((m, v) => ((m[v] = (m[v] || 0) + 1), m), {});
    ozetle = () => { const s = say(); ozet.textContent = `Eklenecek ${s.ekle || 0} · güncellenecek ${s.guncelle || 0} · diğerleri atlanacak. Boş alanlar mevcut veriyi silmez.`; uygula.disabled = !(s.ekle || s.guncelle || Object.values(sutunlar).some((x) => x.length)); };
    uygula.addEventListener("click", async () => {
      uygula.disabled = true; ozet.textContent = "Yükleniyor…";
      try {
        const r = await istek("/ice-aktar", { paket, kararlar, sutunlar });
        kok.replaceChildren();
        bitti(`Bitti: ${Object.entries(r.sayilar).map(([k, n]) => `${AD[k]} — ${n.eklendi} eklendi, ${n.guncellendi} güncellendi, ${n.atlandi} atlandı`).join(" · ")}`);
      } catch (h) { ozet.textContent = `Yüklenemedi: ${h.message}`; uygula.disabled = false; }
    });
    vazgec.addEventListener("click", () => { kok.replaceChildren(); bitti("Vazgeçildi; hiçbir şey değiştirilmedi."); });
    const eylem = el("div", "csp-flex-gap10-wrap"); eylem.append(uygula, vazgec);
    kok.replaceChildren(...parcalar, ozet, eylem);
    ozetle();
  }
  let ozetle = () => {};
  ciz();
}
