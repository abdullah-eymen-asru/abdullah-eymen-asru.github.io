#!/usr/bin/env node
/*
 * Otomatik bakım: sitenin internetten yüklediği kütüphaneleri güvenli biçimde günceller.
 * (.github/workflows/otomatik-bakim.yml haftada bir çalıştırır.)
 *
 * Kurallar: yalnızca kararlı sürüm, aynı ana sürüm, en az 14 gündür yayında, kullanımdan kaldırılmamış.
 * Her kütüphane TEK TEK gerçek bir tarayıcıda denenir; denemeyi geçemeyen güncelleme uygulanmaz.
 * Sonuç assets/data/bakim-durumu.json dosyasına yazılır (panel buradan okur).
 *
 *   node scripts/bakim/guncelle.mjs              → denetle ve güncelle
 *   node scripts/bakim/guncelle.mjs --geri-al    → son güncellemeyi geri al ve o sürümleri engelle
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const DURUM = "assets/data/bakim-durumu.json";
const EN_AZ_GUN = 14;
const JSD = "https://cdn.jsdelivr.net/npm";

const AKADEMIK = "assets/js/akademik/ortak.js";
const DONUSTURUCU = "assets/js/donusturucu/pdf-yukle.js";

/* Her kayıt: hangi dosyalarda hangi desenle sabitlendiği ve tarayıcıda nasıl sınanacağı.
   "yamaOnly": işlevsel sınaması yalnızca "yükleniyor mu" düzeyinde olan büyük kütüphanelerde yalnızca hata düzeltme sürümleri alınır. */
export const KUTUPHANELER = [
  {
    ad: "PDF.js (PDF okuyucu motoru, yedek sürüm)", npm: "pdfjs-dist",
    yerler: [[AKADEMIK, /(pdfjs: ")(\d+\.\d+\.\d+)(")/g], [DONUSTURUCU, /(pdfjs: ")(\d+\.\d+\.\d+)(")/g]],
    sina: async (v) => {
      const m = await import(`https://cdn.jsdelivr.net/npm/pdfjs-dist@${v}/legacy/build/pdf.min.mjs`);
      await import(`https://cdn.jsdelivr.net/npm/pdfjs-dist@${v}/legacy/build/pdf.worker.min.mjs`);
      // Boş, elle yazılmış en küçük PDF'i aç: sayfa sayısı 1 olmalı.
      const pdf = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF";
      const b = await m.getDocument({ data: new TextEncoder().encode(pdf) }).promise;
      return b.numPages === 1 && typeof m.TextLayer === "function";
    },
  },
  {
    ad: "pdf-lib (PDF yazma)", npm: "pdf-lib",
    yerler: [[AKADEMIK, /(pdflib: ")(\d+\.\d+\.\d+)(")/g], [DONUSTURUCU, /(pdflib: ")(\d+\.\d+\.\d+)(")/g]],
    sina: async (v) => {
      await new Promise((coz, red) => { const s = document.createElement("script"); s.src = `https://cdn.jsdelivr.net/npm/pdf-lib@${v}/dist/pdf-lib.min.js`; s.onload = coz; s.onerror = red; document.head.append(s); });
      const d = await window.PDFLib.PDFDocument.create(); d.addPage();
      const bayt = await d.save();
      return (await window.PDFLib.PDFDocument.load(bayt)).getPageCount() === 1;
    },
  },
  {
    ad: "QR kod üretici (iki aşamalı giriş)", npm: "qrcode-generator",
    yerler: [["assets/js/auth/mfa-panel.js", /(qrcode-generator@)(\d+\.\d+\.\d+)()/g]],
    sina: async (v) => {
      const m = await import(`https://cdn.jsdelivr.net/npm/qrcode-generator@${v}/+esm`);
      const q = (m.default || m)(0, "M"); q.addData("deneme"); q.make();
      return q.getModuleCount() > 20;
    },
  },
  {
    ad: "Leaflet (HavaStil haritası)", npm: "leaflet", cdnjs: "leaflet",
    yerler: [["assets/js/havastil/ui-radar.js", /(const LEAFLET_SURUM = ")(\d+\.\d+\.\d+)(")/g]],
    sina: async (v) => {
      await new Promise((coz, red) => { const s = document.createElement("script"); s.src = `https://cdnjs.cloudflare.com/ajax/libs/leaflet/${v}/leaflet.min.js`; s.onload = coz; s.onerror = red; document.head.append(s); });
      const kutu = document.createElement("div"); kutu.style.cssText = "width:200px;height:200px"; document.body.append(kutu);
      return !!window.L.map(kutu).setView([39, 35], 5).getZoom();
    },
  },
  {
    ad: "Mediabunny (transkript ses okuma)", npm: "mediabunny", yamaOnly: true,
    yerler: [["assets/js/medya-transkript/ses-akis.js", /(mediabunny@)(\d+\.\d+\.\d+)()/g]],
    sina: async (v) => {
      const m = await import(`https://cdn.jsdelivr.net/npm/mediabunny@${v}/dist/bundles/mediabunny.min.mjs`);
      return typeof m.Input === "function" && typeof m.BlobSource === "function";
    },
  },
  {
    ad: "Transformers.js (cihazda yazıya dökme)", npm: "@huggingface/transformers", yamaOnly: true,
    yerler: [["assets/js/medya-transkript/yerel-whisper.js", /(@huggingface\/transformers@)(\d+\.\d+\.\d+)()/g]],
    sina: async (v) => {
      const m = await import(`https://cdn.jsdelivr.net/npm/@huggingface/transformers@${v}/+esm`);
      return typeof m.pipeline === "function";
    },
  },
  {
    ad: "lamejs (MP3 kodlama)", npm: "lamejs",
    yerler: [["assets/js/medya-donustur/ses-ortak.js", /(lamejs@)(\d+\.\d+\.\d+)()/g]],
    sina: async (v) => {
      await new Promise((coz, red) => { const s = document.createElement("script"); s.src = `https://cdn.jsdelivr.net/npm/lamejs@${v}/lame.min.js`; s.onload = coz; s.onerror = red; document.head.append(s); });
      const k = new window.lamejs.Mp3Encoder(1, 44100, 128);
      return k.encodeBuffer(new Int16Array(4608)).length + k.flush().length > 0;
    },
  },
];

/* ------------------------------ sürüm kuralları ------------------------------ */
const parca = (v) => v.split(".").map(Number);
export const karsilastir = (a, b) => { const x = parca(a), y = parca(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
/** 0.x sürümlerinde ikinci sayı kırıcı sayılır. */
const uyumlu = (eski, yeni, yamaOnly) => {
  const [a, b] = parca(eski), [c, d] = parca(yeni);
  return a === c && ((a === 0 || yamaOnly) ? b === d : true);
};
export function adaySec(kayit, mevcut, yamaOnly, engelli = [], simdi = Date.now()) {
  const sinir = simdi - EN_AZ_GUN * 86400000;
  return Object.keys(kayit.versions || {})
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v) && !kayit.versions[v].deprecated && !engelli.includes(v))
    .filter((v) => uyumlu(mevcut, v, yamaOnly) && karsilastir(v, mevcut) > 0 && Date.parse(kayit.time?.[v]) <= sinir)
    .sort(karsilastir).pop() || null;
}

/* ------------------------------ dosyalar ------------------------------ */
function mevcutSurum(k) {
  const [yol, desen] = k.yerler[0];
  const m = new RegExp(desen.source).exec(readFileSync(yol, "utf8"));
  if (!m) throw new Error(`${k.npm}: sürüm ${yol} içinde bulunamadı`);
  return m[2];
}
function surumYaz(k, v) {
  const yedek = [];
  for (const [yol, desen] of k.yerler) {
    const eski = readFileSync(yol, "utf8");
    yedek.push([yol, eski]);
    writeFileSync(yol, eski.replace(desen, `$1${v}$3`));
  }
  return () => { for (const [yol, icerik] of yedek.reverse()) writeFileSync(yol, icerik); };
}

/* ------------------------------ tarayıcıda sınama ------------------------------ */
async function tarayiciAc() {
  const { chromium } = createRequire(import.meta.url)("playwright");
  const sunucu = createServer((_, r) => { r.setHeader("content-type", "text/html"); r.end("<!doctype html><meta charset=utf-8><body></body>"); });
  await new Promise((c) => sunucu.listen(0, c));
  const br = await chromium.launch();
  return {
    async sina(k, v) {
      const p = await br.newPage();
      try {
        // Yalnızca geliştirme sınaması: CDN istekleri yerel bir klasörden karşılanır.
        const yerel = process.env.BAKIM_YEREL;
        if (yerel) await p.route(/cdn\.jsdelivr\.net\/npm\/|cdnjs\.cloudflare\.com/, (rt) => {
          const u = rt.request().url();
          const m = u.match(/npm\/(.+?)@([\d.]+)\/(.+)$/) || u.match(/libs\/(.+?)\/([\d.]+)\/(.+)$/);
          const f = m && [`${yerel}/${m[1]}@${m[2]}/${m[3]}`, `${yerel}/${m[1]}@${m[2]}/dist/${m[3]}`].find(existsSync);
          return f ? rt.fulfill({ body: readFileSync(f), contentType: "text/javascript", headers: { "access-control-allow-origin": "*" } }) : rt.fulfill({ status: 404, body: "" });
        });
        await p.goto(`http://localhost:${sunucu.address().port}/`);
        const sonuc = await Promise.race([
          p.evaluate(`(${k.sina.toString()})(${JSON.stringify(v)})`),
          new Promise((_, red) => setTimeout(() => red(new Error("zaman aşımı")), 90000)),
        ]);
        return sonuc === true ? { tamam: true } : { tamam: false, hata: "beklenen sonuç alınamadı" };
      } catch (h) { return { tamam: false, hata: String(h.message || h).slice(0, 200) }; }
      finally { await p.close(); }
    },
    async kapat() { await br.close(); sunucu.close(); },
  };
}

const json = async (url) => {
  const r = await fetch(url, { headers: { "user-agent": "site-bakim" }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.json();
};

async function zoteroSurumu() {
  try {
    const t = await json("https://api.github.com/repos/zotero/zotero/tags?per_page=100");
    return t.map((x) => x.name).filter((n) => /^\d+\.\d+(\.\d+)?$/.test(n))
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true })).pop() || null;
  } catch { return null; }
}

const durumOku = () => (existsSync(DURUM) ? JSON.parse(readFileSync(DURUM, "utf8")) : {});
const durumYaz = (d) => writeFileSync(DURUM, `${JSON.stringify(d, null, 2)}\n`);

/* ------------------------------ ana akış ------------------------------ */
async function geriAl() {
  const d = durumOku();
  const son = d.son_guncelleme || [];
  if (!son.length) { console.log("Geri alınacak güncelleme yok."); return; }
  d.engelli ||= {};
  for (const g of son) {
    const k = KUTUPHANELER.find((x) => x.npm === g.npm);
    if (!k || mevcutSurum(k) !== g.yeni) continue;
    surumYaz(k, g.eski);
    (d.engelli[g.npm] ||= []).push(g.yeni);
    console.log(`${g.npm}: ${g.yeni} → ${g.eski} (bu sürüm engellendi)`);
  }
  for (const s of d.kutuphaneler || []) { const k = KUTUPHANELER.find((x) => x.npm === s.npm); if (k) s.surum = mevcutSurum(k); s.sonuc = "geri alındı ya da değişmedi"; }
  d.son_guncelleme = [];
  d.denetim = new Date().toISOString();
  durumYaz(d);
}

async function guncelle() {
  const onceki = durumOku();
  const tarayici = await tarayiciAc();
  const kutuphaneler = [], yapilan = [];
  let bozuk = 0;
  try {
    for (const k of KUTUPHANELER) {
      const s = { ad: k.ad, npm: k.npm };
      kutuphaneler.push(s);
      try {
        const mevcut = (s.surum = mevcutSurum(k));
        const simdiki = await tarayici.sina(k, mevcut);
        if (!simdiki.tamam) { bozuk++; s.sonuc = `UYARI: kullanılan sürüm yüklenemiyor (${simdiki.hata})`; }
        const kayit = await json(`https://registry.npmjs.org/${k.npm.replace("/", "%2F")}`);
        const enYeni = (s.en_yeni = kayit["dist-tags"]?.latest || null);
        s.ana_surum_bekliyor = !!enYeni && !uyumlu(mevcut, enYeni, !!k.yamaOnly) && karsilastir(enYeni, mevcut) > 0;
        const aday = adaySec(kayit, mevcut, !!k.yamaOnly, onceki.engelli?.[k.npm]);
        if (!aday) { s.sonuc ||= "güncel (güvenli aralıkta yeni sürüm yok)"; continue; }
        const sonuc = await tarayici.sina(k, aday);
        if (!sonuc.tamam) { s.sonuc = `${aday} denemeyi geçemedi, uygulanmadı (${sonuc.hata})`; continue; }
        const geri = surumYaz(k, aday);
        try { for (const [yol] of k.yerler) execFileSync(process.execPath, ["--input-type=module", "--check"], { input: readFileSync(yol) }); }
        catch (h) { geri(); throw h; }
        yapilan.push({ npm: k.npm, eski: mevcut, yeni: aday });
        s.surum = aday;
        s.sonuc = `güncellendi: ${mevcut} → ${aday}`;
      } catch (h) { s.sonuc = `denetlenemedi: ${String(h.message || h).slice(0, 200)}`; }
      finally { console.log(`${k.npm}: ${s.sonuc}`); }
    }
  } finally { await tarayici.kapat(); }
  durumYaz({
    denetim: new Date().toISOString(),
    saglik: bozuk ? "sorun var" : "iyi",
    kutuphaneler,
    son_guncelleme: yapilan.length ? yapilan : onceki.son_guncelleme || [],
    engelli: onceki.engelli || {},
    zotero_son_surum: (await zoteroSurumu()) || onceki.zotero_son_surum || null,
  });
}

if (process.argv[1]?.endsWith("guncelle.mjs")) await (process.argv.includes("--geri-al") ? geriAl() : guncelle());
