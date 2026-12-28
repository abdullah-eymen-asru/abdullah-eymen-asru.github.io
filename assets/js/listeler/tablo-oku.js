/*
 * assets/js/listeler/tablo-oku.js — İçe aktarılacak dosyaları okuyan saf ayrıştırıcılar (DOM ve ağ yok; node ile sınanabilir).
 * Biçimler: JSON (yedek paketi ya da kayıt dizisi), CSV, TSV, noktalı virgüllü CSV, Markdown tablosu, Excel (.xlsx) ve bunları içeren ZIP.
 */
export const KABUL = ".json,.csv,.tsv,.txt,.md,.markdown,.xlsx,.zip";
const ADLAR = { izleme: "İzlediklerim", okuma: "Okuduklarım" };

/** RFC 4180 (virgül, noktalı virgül ya da sekme; tırnak içinde satır sonu korunur). */
export function csvAyristir(metin) {
  const m = String(metin).replace(/^\uFEFF/, "");
  const ilk = m.split(/\r?\n/)[0].replace(/"[^"]*"/g, "");                  // tırnak içindeki ayraçlar sayılmaz
  const say = (a) => ilk.split(a).length - 1;
  const ayrac = say("\t") ? "\t" : say(";") > say(",") ? ";" : ",";
  const satirlar = []; let satir = [], h = "", tirnak = false;
  for (let i = 0; i < m.length; i++) {
    const c = m[i];
    if (tirnak) { if (c === '"') { if (m[i + 1] === '"') { h += '"'; i++; } else tirnak = false; } else h += c; }
    else if (c === '"' && h === "") tirnak = true;
    else if (c === ayrac) { satir.push(h); h = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && m[i + 1] === "\n") i++; satir.push(h); satirlar.push(satir); satir = []; h = ""; }
    else h += c;
  }
  if (h !== "" || satir.length) { satir.push(h); satirlar.push(satir); }
  return satirlar.filter((r) => r.some((x) => x.trim()));
}

/** Markdown içindeki boru tabloları. Dönüş: [{ baslik: en yakın # başlığı, satirlar: [[hücre]] }] */
export function mdTablolari(metin) {
  const sonuc = []; let baslik = "", tablo = null;
  const hucreler = (s) => s.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((x) => x.trim().replaceAll("\\|", "|").replace(/<br\s*\/?>/gi, "\n"));
  for (const s of String(metin).replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (/^\s*\|/.test(s)) {
      if (/^\s*\|?[\s:|-]+\|?\s*$/.test(s) && s.includes("-")) continue;    // ayraç satırı
      if (!tablo) { tablo = { baslik, satirlar: [] }; sonuc.push(tablo); }
      tablo.satirlar.push(hucreler(s));
    } else {
      tablo = null;
      const m = s.match(/^#{1,6}\s+(.*)/); if (m) baslik = m[1];
    }
  }
  return sonuc;
}

const xmlCoz = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, k) => (k[0] === "#" ? String.fromCodePoint(k[1].toLowerCase() === "x" ? parseInt(k.slice(2), 16) : Number(k.slice(1))) : { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }[k.toLowerCase()]));
const metinler = (xml) => [...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => xmlCoz(m[1])).join("");

/** Excel çalışma kitabı: her sayfa bir tablo. `oku(ad)` ZIP içindeki girişi metin olarak döndürür (yoksa null). Tarih biçimli sayılar GG tarihine çevrilir. */
export async function xlsxTablolari(oku) {
  const kitap = await oku("xl/workbook.xml");
  if (!kitap) throw new Error("Geçerli bir Excel (.xlsx) dosyası değil.");
  const bag = new Map([...((await oku("xl/_rels/workbook.xml.rels")) || "").matchAll(/<Relationship\b[^>]*>/g)].map((m) => [m[0].match(/\bId="([^"]+)"/)?.[1], m[0].match(/\bTarget="([^"]+)"/)?.[1]]));
  const ortak = [...((await oku("xl/sharedStrings.xml")) || "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => metinler(m[1]));
  const stil = (await oku("xl/styles.xml")) || "";
  const ozel = new Map([...stil.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)].map((m) => [Number(m[1]), xmlCoz(m[2])]));
  const tarihMi = (id) => (id >= 14 && id <= 17) || id === 22 || /[yd]/i.test((ozel.get(id) || "").replace(/"[^"]*"|\[[^\]]*\]/g, ""));
  const tarihStil = [...(stil.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/)?.[0] || "").matchAll(/<xf\b[^>]*>/g)].map((m) => tarihMi(Number(m[0].match(/numFmtId="(\d+)"/)?.[1] || 0)));
  const sonuc = [];
  for (const m of kitap.matchAll(/<sheet\b[^>]*>/g)) {
    const ad = xmlCoz(m[0].match(/\bname="([^"]*)"/)?.[1] || "");
    const hedef = (bag.get(m[0].match(/\br:id="([^"]+)"/)?.[1]) || "").replace(/^\/?(xl\/)?/, "");
    const xml = hedef ? await oku(`xl/${hedef}`) : null;
    if (!xml) continue;
    const satirlar = [];
    for (const r of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const satir = [];
      for (const c of (r[1] || "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const harf = c[1].match(/\br="([A-Z]+)\d+"/)?.[1];
        const sutun = harf ? [...harf].reduce((n, h) => n * 26 + h.charCodeAt(0) - 64, 0) - 1 : satir.length;
        const tip = c[1].match(/\bt="(\w+)"/)?.[1], ic = c[2] || "";
        const v = ic.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let deger = "";
        if (tip === "inlineStr") deger = metinler(ic);
        else if (v != null) {
          if (tip === "s") deger = ortak[Number(v)] ?? "";
          else if (tip === "str" || tip === "e") deger = xmlCoz(v);
          else if (tip === "b") deger = v === "1" ? "Evet" : "Hayır";
          else if (tarihStil[Number(c[1].match(/\bs="(\d+)"/)?.[1] || 0)]) deger = new Date(Math.round((Number(v) - 25569) * 864e5)).toISOString().slice(0, 10);
          else deger = String(Number(v));
        }
        while (satir.length < sutun) satir.push("");
        satir[sutun] = deger;
      }
      if (satir.some((x) => String(x ?? "").trim())) satirlar.push(satir);
    }
    if (satirlar.length) sonuc.push({ baslik: ad, satirlar });
  }
  return sonuc;
}

export const konuBul = (ad, varsayilan) => { const a = String(ad || "").toLocaleLowerCase("tr"); return /okuma|okudu/.test(a) ? "okuma" : /izle/.test(a) ? "izleme" : varsayilan; };

/** Başlık satırlı tablo → { alanTanimlari, kayitlar }. "Sıra" sütunu yalnızca görüntü numarasıdır, alınmaz. */
export function tablodanBolum(satirlar) {
  const [baslik, ...govde] = satirlar;
  const ad = (baslik || []).map((x) => String(x ?? "").trim());
  const kucuk = ad.map((x) => x.toLocaleLowerCase("tr"));
  const sira = (...adaylar) => kucuk.findIndex((x) => adaylar.includes(x));
  const iB = sira("başlık", "baslik", "title", "tıtle", "ad"), iA = sira("açıklama", "aciklama", "not", "body"), iN = sira("numara", "#", "no");
  if (iB < 0) throw new Error('Tabloda "Başlık" sütunu yok. İlk satır sütun adları olmalı.');
  const atla = new Set([iB, iA, iN, sira("sıra", "sira")]);
  const diger = ad.map((_, i) => i).filter((i) => !atla.has(i) && ad[i]);
  const coz = (v) => String(v ?? "").replace(/^'(?=[=+\-@\t\r])/, "");   // dışa aktarımda eklenen formül koruması
  const kayitlar = govde.filter((r) => coz(r[iB]).trim()).map((r) => ({
    ...(iN >= 0 && Number.isInteger(Number(r[iN])) && Number(r[iN]) > 0 ? { number: Number(r[iN]) } : {}),
    title: coz(r[iB]).trim(), body: iA >= 0 ? coz(r[iA]) : "",
    alanlar: Object.fromEntries(diger.map((i) => [ad[i], coz(r[i]).trim()]).filter(([, v]) => v && v !== "—")),
  }));
  return { alanTanimlari: diger.map((i) => ({ name: ad[i], dataType: "TEXT", options: [] })), kayitlar };
}

/** JSON nesne dizisi → tablo satırları. */
export function nesnelerdenTablo(dizi) {
  const duz = dizi.filter((x) => x && typeof x === "object").map(({ alanlar, ...x }) => ({ ...x, ...(alanlar || {}) }));
  const anahtarlar = [...new Set(duz.flatMap((x) => Object.keys(x)))];
  return [anahtarlar.map((a) => (a === "number" ? "numara" : a)), ...duz.map((x) => anahtarlar.map((a) => x[a] ?? ""))];
}

/** Metin içeriği → [{ konu, alanTanimlari, kayitlar }] ; yedek paketiyse olduğu gibi döner. */
/** Tabloda "Liste" sütunu varsa satırlar listesine göre ayrılır; yoksa tablo tek konudur. */
export function konuyaGoreBol(satirlar, varsayilan) {
  const i = (satirlar[0] || []).findIndex((h) => String(h).trim().toLocaleLowerCase("tr") === "liste");
  if (i < 0) return [{ konu: varsayilan, ...tablodanBolum(satirlar) }];
  const gruplar = new Map();
  for (const r of satirlar.slice(1)) {
    const k = konuBul(r[i], varsayilan);
    if (!gruplar.has(k)) gruplar.set(k, [satirlar[0].filter((_, n) => n !== i)]);
    gruplar.get(k).push(r.filter((_, n) => n !== i));
  }
  return [...gruplar].map(([konu, t]) => ({ konu, ...tablodanBolum(t) }));
}

export function metindenBolumler(ad, metin, varsayilanKonu) {
  const uzanti = ad.split(".").pop().toLowerCase();
  if (uzanti === "json") {
    const p = JSON.parse(metin.replace(/^\uFEFF/, ""));
    if (p?.bicim === "izleme-okuma-yedek") return Object.keys(ADLAR).filter((k) => p[k]).map((k) => ({ konu: k, ...p[k] }));
    const dizi = Array.isArray(p) ? p : p?.kayitlar;
    if (!Array.isArray(dizi)) throw new Error("JSON bir İzleme/Okuma yedeği ya da kayıt listesi değil.");
    return [{ konu: konuBul(ad, varsayilanKonu), ...tablodanBolum(nesnelerdenTablo(dizi)) }];
  }
  if (uzanti === "md" || uzanti === "markdown") {
    const tablolar = mdTablolari(metin);
    if (!tablolar.length) throw new Error("Markdown dosyasında tablo yok.");
    return tablolar.map((t) => ({ konu: konuBul(t.baslik, konuBul(ad, varsayilanKonu)), ...tablodanBolum(t.satirlar) }));
  }
  return konuyaGoreBol(csvAyristir(metin), konuBul(ad, varsayilanKonu));
}

/** Bölümleri tek yedek paketinde birleştirir. */
export function paketle(bolumler) {
  const paket = { bicim: "izleme-okuma-yedek" };
  for (const { konu, alanTanimlari = [], kayitlar = [] } of bolumler) {
    const h = (paket[konu] ||= { alanTanimlari: [], kayitlar: [] });
    for (const a of alanTanimlari) if (!h.alanTanimlari.some((x) => x.name === a.name)) h.alanTanimlari.push(a);
    h.kayitlar.push(...kayitlar);
  }
  if (!Object.keys(ADLAR).some((k) => paket[k]?.kayitlar.length)) throw new Error("Dosyada aktarılacak kayıt yok.");
  return paket;
}

/**
 * Dosya (File/Blob + name) → yedek paketi. `zipAc(blob)` → { girisler:[{ad}], oku(ad)→metin|null, blob(ad)→Blob }.
 * ZIP'te JSON yedeği varsa yalnızca o kullanılır (aynı kayıtların CSV/MD kopyaları iki kez okunmasın).
 */
export async function dosyadanPaket(dosya, varsayilanKonu, zipAc) {
  const ad = dosya.name;
  if (/\.xlsx$/i.test(ad)) {
    const z = await zipAc(dosya);
    return paketle((await xlsxTablolari(z.oku)).flatMap((t) => konuyaGoreBol(t.satirlar, konuBul(t.baslik, konuBul(ad, varsayilanKonu)))));
  }
  if (/\.zip$/i.test(ad)) {
    const z = await zipAc(dosya);
    const adaylar = z.girisler.map((g) => g.ad).filter((x) => /\.(json|csv|tsv|md|markdown|xlsx)$/i.test(x) && !x.startsWith("__MACOSX/"));
    const yedekler = [];
    for (const x of adaylar.filter((x) => /\.json$/i.test(x))) {
      const m = await z.oku(x);
      if (m?.includes('"izleme-okuma-yedek"')) yedekler.push({ ad: x, bolumler: metindenBolumler(x, m, varsayilanKonu) });
    }
    if (yedekler.length) {
      // Aynı konu birden çok dosyada (birleşik + tekil) olabilir: her konu için ilk (en çok bölüm içeren) dosya alınır.
      yedekler.sort((a, b) => b.bolumler.length - a.bolumler.length);
      const secilen = new Map();
      for (const y of yedekler) for (const b of y.bolumler) if (!secilen.has(b.konu)) secilen.set(b.konu, b);
      return paketle([...secilen.values()]);
    }
    const tur = [/\.csv$|\.tsv$/i, /\.xlsx$/i, /\.md$|\.markdown$/i].find((r) => adaylar.some((x) => r.test(x)));
    if (!tur) throw new Error("ZIP içinde tanınan bir İzleme/Okuma dosyası yok.");
    const bolumler = [];
    for (const x of adaylar.filter((x) => tur.test(x))) {
      const ic = /\.xlsx$/i.test(x) ? await dosyadanPaket(Object.assign(await z.blob(x), { name: x }), varsayilanKonu, zipAc) : paketle(metindenBolumler(x, await z.oku(x), varsayilanKonu));
      for (const k of Object.keys(ADLAR)) if (ic[k]) bolumler.push({ konu: k, ...ic[k] });
    }
    return paketle(bolumler);
  }
  return paketle(metindenBolumler(ad, await dosya.text(), varsayilanKonu));
}
