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
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { destekTarihleri } from "./destek.mjs";

const DURUM = "assets/data/bakim-durumu.json";
const EN_AZ_GUN = 14;
const JSD = "https://cdn.jsdelivr.net/npm";

const AKADEMIK = "assets/js/akademik/ortak.js";
const DONUSTURUCU = "assets/js/donusturucu/pdf-yukle.js";

/* Her kayıt: hangi dosyalarda hangi desenle sabitlendiği ve tarayıcıda nasıl sınanacağı.
   "yamaOnly": işlevsel sınaması yalnızca "yükleniyor mu" düzeyinde olan büyük kütüphanelerde yalnızca hata düzeltme sürümleri alınır. */
export const KUTUPHANELER = [
  {
    ad: "PDF.js (PDF okuyucu motoru, yedek sürüm)", nerede: "Akademik Kütüphane okuyucusu, dönüştürücü (PDF açma)", npm: "pdfjs-dist",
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
    ad: "pdf-lib (PDF yazma)", nerede: "Açıklamalı PDF indirme, PDF birleştirme/bölme", npm: "pdf-lib",
    yerler: [[AKADEMIK, /(pdflib: ")(\d+\.\d+\.\d+)(")/g], [DONUSTURUCU, /(pdflib: ")(\d+\.\d+\.\d+)(")/g]],
    sina: async (v) => {
      await new Promise((coz, red) => { const s = document.createElement("script"); s.src = `https://cdn.jsdelivr.net/npm/pdf-lib@${v}/dist/pdf-lib.min.js`; s.onload = coz; s.onerror = red; document.head.append(s); });
      const d = await window.PDFLib.PDFDocument.create(); d.addPage();
      const bayt = await d.save();
      return (await window.PDFLib.PDFDocument.load(bayt)).getPageCount() === 1;
    },
  },
  {
    ad: "QR kod üretici (iki aşamalı giriş)", nerede: "Hesabım › iki aşamalı giriş kurulumu", npm: "qrcode-generator",
    yerler: [["assets/js/auth/mfa-panel.js", /(qrcode-generator@)(\d+\.\d+\.\d+)()/g]],
    sina: async (v) => {
      const m = await import(`https://cdn.jsdelivr.net/npm/qrcode-generator@${v}/+esm`);
      const q = (m.default || m)(0, "M"); q.addData("deneme"); q.make();
      return q.getModuleCount() > 20;
    },
  },
  {
    ad: "Leaflet (HavaStil haritası)", nerede: "Araçlar › HavaStil yağış haritası", npm: "leaflet", cdnjs: "leaflet",
    yerler: [["assets/js/havastil/ui-radar.js", /(const LEAFLET_SURUM = ")(\d+\.\d+\.\d+)(")/g]],
    sina: async (v) => {
      await new Promise((coz, red) => { const s = document.createElement("script"); s.src = `https://cdnjs.cloudflare.com/ajax/libs/leaflet/${v}/leaflet.min.js`; s.onload = coz; s.onerror = red; document.head.append(s); });
      const kutu = document.createElement("div"); kutu.style.cssText = "width:200px;height:200px"; document.body.append(kutu);
      return !!window.L.map(kutu).setView([39, 35], 5).getZoom();
    },
  },
  {
    ad: "Mediabunny (transkript ses okuma)", nerede: "Araçlar › Transkript: ses/video dosyasını okuma", npm: "mediabunny",
    yerler: [["assets/js/medya-transkript/ses-akis.js", /(mediabunny@)(\d+\.\d+\.\d+)()/g]],
    sina: async (v) => {
      const m = await import(`https://cdn.jsdelivr.net/npm/mediabunny@${v}/dist/bundles/mediabunny.min.mjs`);
      // 1 saniyelik sessiz WAV dosyasını gerçekten okut: süre 1 saniye çıkmalı.
      const n = 8000, b = new DataView(new ArrayBuffer(44 + n * 2)), yaz = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
      yaz(0, "RIFF"); b.setUint32(4, 36 + n * 2, true); yaz(8, "WAVEfmt "); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, n, true); b.setUint32(28, n * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); yaz(36, "data"); b.setUint32(40, n * 2, true);
      const girdi = new m.Input({ source: new m.BlobSource(new Blob([b.buffer])), formats: m.ALL_FORMATS });
      return Math.abs((await girdi.computeDuration()) - 1) < 0.05 && typeof m.AudioSampleSink === "function";
    },
  },
  {
    ad: "Transformers.js (cihazda yazıya dökme)", nerede: "Araçlar › Transkript: cihazda Whisper", npm: "@huggingface/transformers", yamaOnly: true,
    yerler: [["assets/js/medya-transkript/yerel-whisper.js", /(@huggingface\/transformers@)(\d+\.\d+\.\d+)()/g]],
    sina: async (v) => {
      const m = await import(`https://cdn.jsdelivr.net/npm/@huggingface/transformers@${v}/+esm`);
      return typeof m.pipeline === "function";
    },
  },
  {
    ad: "lamejs (MP3 kodlama)", nerede: "Araçlar › Medya dönüştürücü: MP3 çıktısı", npm: "lamejs",
    yerler: [["assets/js/medya-donustur/ses-ortak.js", /(lamejs@)(\d+\.\d+\.\d+)()/g]],
    sina: async (v) => {
      await new Promise((coz, red) => { const s = document.createElement("script"); s.src = `https://cdn.jsdelivr.net/npm/lamejs@${v}/lame.min.js`; s.onload = coz; s.onerror = red; document.head.append(s); });
      const k = new window.lamejs.Mp3Encoder(1, 44100, 128);
      return k.encodeBuffer(new Int16Array(4608)).length + k.flush().length > 0;
    },
  },
];

/* ------------------------------ dönüştürücü kütüphaneleri (bütünlük özetli) ------------------------------ */
const DN = "assets/js/donusturucu/cdn.js";
/** Liste cdn.js'ten OKUNUR: oraya eklenen her yeni kütüphane kendiliğinden denetime girer. */
export function dnListesi(metin = existsSync(DN) ? readFileSync(DN, "utf8") : "") {
  return [...metin.matchAll(/^  (\w+): \{\n([\s\S]*?)\n  \},/gm)].map(([blok, anahtar, ic]) => {
    const al = (a) => ic.match(new RegExp(`\\b${a}: "([^"]*)"`))?.[1] || "";
    const ek = [...(ic.match(/\bek: \[([^\]]*)\]/)?.[1] || "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    return { anahtar, blok, npm: al("paket"), surum: al("surum"), dosya: al("dosya"), global: al("global"), sri: al("sri"), amac: al("amac"), ek };
  }).filter((k) => k.npm && k.surum);
}
async function indir(npm, v, dosya) {
  const yerel = process.env.BAKIM_YEREL;
  if (yerel) return readFileSync(`${yerel}/${npm}@${v}/${dosya}`);
  const r = await fetch(`${JSD}/${npm}@${v}/${dosya}`, { signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`${npm}@${v}/${dosya} → ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
const ozet = (bayt) => `sha384-${createHash("sha384").update(bayt).digest("base64")}`;
const dnSina = (k) => `async (a) => {
  const yukle = (src, sri) => new Promise((c, h) => { const s = document.createElement("script"); s.src = src; if (sri) { s.integrity = sri; s.crossOrigin = "anonymous"; } s.onload = c; s.onerror = () => h(new Error("yüklenemedi ya da bütünlük uyuşmadı")); document.head.append(s); });
  await yukle("${JSD}/${k.npm}@" + a.v + "/${k.dosya}", a.sri);
  for (const e of ${JSON.stringify(k.ek)}) await yukle("${JSD}/${k.npm}@" + a.v + "/" + e);
  return !!window[${JSON.stringify(k.global)}];
}`;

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

/* ------------------------------ yeni eklenen ama izlenmeyen kütüphaneler ------------------------------ */
function dosyalar(kok, uzanti) {
  if (!existsSync(kok)) return [];
  return readdirSync(kok, { withFileTypes: true }).flatMap((d) => {
    const yol = `${kok}/${d.name}`;
    if (d.isDirectory()) return ["node_modules", "vendor"].includes(d.name) ? [] : dosyalar(yol, uzanti);
    return uzanti.test(d.name) ? [yol] : [];
  });
}
export function izlenmeyenler(bilinen) {
  const bulunan = new Map();
  for (const yol of ["assets/js", "_includes", "_layouts", "panel"].flatMap((k) => dosyalar(k, /\.(js|mjs|html)$/))) {
    const metin = readFileSync(yol, "utf8");
    for (const m of metin.matchAll(/(?:cdn\.jsdelivr\.net\/npm|unpkg\.com|esm\.sh)\/((?:@[\w.-]+\/)?[\w.-]+)@([\w.-]+)/g)) {
      if (!bilinen.has(m[1])) bulunan.set(m[1], { npm: m[1], surum: m[2], dosya: yol });
    }
  }
  return [...bulunan.values()];
}

/* ------------------------------ kod, canlı site, Worker denetimleri ------------------------------ */
export function kodDenetimi() {
  const liste = ["assets/js", "cloudflare worker", "functions", "scripts"].flatMap((k) => dosyalar(k, /\.(js|mjs)$/));
  const hatalar = [];
  for (const yol of liste) {
    const metin = readFileSync(yol);
    const dene = (tur) => { try { execFileSync(process.execPath, [`--input-type=${tur}`, "--check"], { input: metin, stdio: ["pipe", "ignore", "pipe"] }); return null; } catch (h) { return String(h.stderr).match(/\w*Error: .*/)?.[0] || "sözdizimi hatası"; } };
    const h = dene("module");
    if (h && dene("commonjs")) hatalar.push({ yol, hata: h });
  }
  // Davranış testleri (ağ gerekmez): scripts/test/*-testi.js içinden tarayıcıda gerçek çıktıyı denetleyenler.
  const testler = ["scripts/test/liste-siralama-testi.js"].filter(existsSync).map((yol) => {
    try { execFileSync(process.execPath, [yol], { stdio: "pipe", timeout: 120000 }); return { ad: yol, gecti: true }; }
    catch (h) { hatalar.push({ yol, hata: String(h.stderr || h.message).trim().slice(0, 300) }); return { ad: yol, gecti: false }; }
  });
  return { dosya: liste.length, hatalar, testler };
}

async function siteDenetimi(br, taban) {
  let adresler = ["/"];
  try {
    const x = await (await fetch(`${taban}/sitemap.xml`, { signal: AbortSignal.timeout(30000) })).text();
    adresler = [...new Set(["/", ...[...x.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname).filter((y) => !/\.(pdf|xml|png|jpg)$/i.test(y))])];
  } catch { /* site haritası yoksa yalnız ana sayfa */ }
  // Önce ana bölümler (kısa adresler), en çok 30 sayfa; panel ayrıca.
  adresler = [...adresler.sort((a, b) => a.split("/").length - b.split("/").length).slice(0, 30), "/panel/dashboard.html"];
  const sorunlar = [], uyarilar = [];
  for (const yol of adresler) {
    const p = await br.newPage({ viewport: { width: 390, height: 800 } });
    const hatalar = [];
    p.on("pageerror", (h) => { if (!/adsbygoogle|googlesyndication/i.test(h.message)) hatalar.push(`betik hatası: ${h.message.slice(0, 160)}`); });
    p.on("response", (r) => { if (r.status() >= 400 && r.url().startsWith(taban)) hatalar.push(`${r.status()}: ${r.url().slice(taban.length)}`); });
    try {
      await p.goto(taban + yol, { waitUntil: "load", timeout: 45000 });
      await p.waitForTimeout(2500);
      const tasma = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (tasma > 4) uyarilar.push({ yol, hata: `telefonda yana taşıyor (${tasma}px)` });
    } catch (h) { hatalar.push(`açılamadı: ${String(h.message).split("\n")[0].slice(0, 160)}`); }
    for (const hata of [...new Set(hatalar)].slice(0, 4)) sorunlar.push({ yol, hata });
    await p.close();
  }
  return { sayfa: adresler.length, sorunlar, uyarilar };
}

async function workerDenetimi() {
  const { WORKERLAR, WORKERS_DEV } = await import(new URL("../../assets/js/core/worker-envanteri.js", import.meta.url));
  return Promise.all(WORKERLAR.filter((w) => w.tur === "worker").map(async (w) => {
    const yol = String(w.saglik?.[0] || "/").replace(/^!/, "");
    try {
      const r = await fetch(`https://${w.ad}.${WORKERS_DEV}${yol}`, { signal: AbortSignal.timeout(30000) });
      return { ad: w.etiket, worker: w.ad, ayakta: r.status < 500 && r.status !== 404, kod: r.status };
    } catch { return { ad: w.etiket, worker: w.ad, ayakta: false, kod: 0 }; }
  }));
}

/* ------------------------------ GitHub Actions adımları ------------------------------ */
/* İş akışı dosyalarını değiştirmek için GitHub ek yetki ister (BAKIM_TOKEN). Yoksa yalnızca bildirilir. */
export async function aksiyonlar(uygula) {
  const akislar = dosyalar(".github/workflows", /\.ya?ml$/), sonuc = new Map();
  for (const yol of akislar) for (const m of readFileSync(yol, "utf8").matchAll(/uses:\s*([\w.-]+\/[\w.-]+)@v(\d+)\b/g)) sonuc.set(m[1], { ad: m[1], surum: Number(m[2]) });
  for (const k of sonuc.values()) {
    try {
      const basliklar = { "user-agent": "site-bakim", ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) };
      const r = await (await fetch(`https://api.github.com/repos/${k.ad}/releases/latest`, { headers: basliklar, signal: AbortSignal.timeout(30000) })).json();
      const yeni = Number(String(r.tag_name || "").match(/^v(\d+)/)?.[1]);
      k.en_yeni = yeni || null;
      if (yeni > k.surum && Date.now() - Date.parse(r.published_at) > EN_AZ_GUN * 86400000) {
        if (uygula) {
          for (const yol of akislar) writeFileSync(yol, readFileSync(yol, "utf8").replace(new RegExp(`(uses:\\s*${k.ad}@v)${k.surum}\\b`, "g"), `$1${yeni}`));
          k.sonuc = `güncellendi: v${k.surum} → v${yeni}`; k.surum = yeni;
        } else k.sonuc = `v${yeni} var; kendiliğinden geçmesi için BAKIM_TOKEN gerekli`;
      } else k.sonuc = yeni ? "güncel" : "denetlenemedi";
    } catch { k.sonuc = "denetlenemedi"; }
  }
  return [...sonuc.values()];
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
    const dn = g.sri && dnListesi().find((x) => x.npm === g.npm && x.surum === g.yeni);
    if (dn) {
      writeFileSync(DN, readFileSync(DN, "utf8").replace(dn.blok, () => dn.blok.replace(`surum: "${g.yeni}"`, `surum: "${g.eski}"`).replace(dn.sri, g.sri)));
      (d.engelli[g.npm] ||= []).push(g.yeni);
      continue;
    }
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
      const s = { ad: k.ad, npm: k.npm, nerede: k.nerede, kural: k.yamaOnly ? "yalnız hata düzeltmeleri" : "küçük sürümler de" };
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
    for (const k of dnListesi()) {
      const s = { ad: k.npm, npm: k.npm, nerede: `Araçlar › Dönüştürücü: ${k.amac}`, kural: "küçük sürümler de", surum: k.surum };
      kutuphaneler.push(s);
      try {
        const simdiki = await tarayici.sina({ sina: dnSina(k) }, { v: k.surum, sri: k.sri });
        if (!simdiki.tamam) { bozuk++; s.sonuc = `UYARI: kullanılan sürüm yüklenemiyor (${simdiki.hata})`; }
        const kayit = await json(`https://registry.npmjs.org/${k.npm}`);
        const enYeni = (s.en_yeni = kayit["dist-tags"]?.latest || null);
        s.ana_surum_bekliyor = !!enYeni && !uyumlu(k.surum, enYeni) && karsilastir(enYeni, k.surum) > 0;
        const aday = adaySec(kayit, k.surum, false, onceki.engelli?.[k.npm]);
        if (!aday) { s.sonuc ||= "güncel"; continue; }
        const sri = ozet(await indir(k.npm, aday, k.dosya));
        const sonuc = await tarayici.sina({ sina: dnSina(k) }, { v: aday, sri });
        if (!sonuc.tamam) { s.sonuc = `${aday} denemeyi geçemedi, uygulanmadı (${sonuc.hata})`; continue; }
        const metin = readFileSync(DN, "utf8"), guncel = dnListesi(metin).find((x) => x.anahtar === k.anahtar);
        writeFileSync(DN, metin.replace(guncel.blok, () => guncel.blok.replace(`surum: "${k.surum}"`, `surum: "${aday}"`).replace(k.sri, sri)));
        yapilan.push({ npm: k.npm, eski: k.surum, yeni: aday, sri: k.sri });
        s.surum = aday; s.sonuc = `güncellendi: ${k.surum} → ${aday}`;
      } catch (h) { s.sonuc = `denetlenemedi: ${String(h.message || h).slice(0, 200)}`; }
      finally { console.log(`${k.npm}: ${s.sonuc}`); }
    }
  } finally { await tarayici.kapat(); }
  const bilinen = new Set([...KUTUPHANELER, ...dnListesi()].map((k) => k.npm));
  const izlenmeyen = izlenmeyenler(bilinen);
  const kod = kodDenetimi();
  const taban = process.env.BAKIM_SITE ?? "https://abdullah-eymen-asru.github.io";
  let site = null, workerlar = [];
  if (taban) {
    const { chromium } = createRequire(import.meta.url)("playwright");
    const br = await chromium.launch();
    try { site = await siteDenetimi(br, taban); } finally { await br.close(); }
    workerlar = await workerDenetimi().catch(() => []);
  }
  const actions = await aksiyonlar(!!process.env.BAKIM_TOKEN);
  const sorunVar = bozuk || kod.hatalar.length || site?.sorunlar.length || workerlar.some((w) => !w.ayakta);
  const supabaseSurum = readFileSync("assets/js/vendor/supabase.js", "utf8").match(/"(2\.\d+\.\d+)"/)?.[1] || "2.65.0";
  const destek = await destekTarihleri([
    ...kutuphaneler.map((k) => ({ npm: k.npm, surum: k.surum, nerede: k.nerede })),
    { npm: "@supabase/supabase-js", surum: supabaseSurum, nerede: "Giriş, veritabanı: sitenin her yeri (elle güncellenir)" },
  ]).catch(() => onceki.destek || []);
  durumYaz({
    destek,
    izlenmeyen, kod, site, workerlar, actions, token: !!process.env.BAKIM_TOKEN,
    denetim: new Date().toISOString(),
    saglik: sorunVar ? "sorun var" : "iyi",
    bozuk_kutuphane: bozuk,
    kutuphaneler,
    son_guncelleme: yapilan.length ? yapilan : onceki.son_guncelleme || [],
    engelli: onceki.engelli || {},
    zotero_son_surum: (await zoteroSurumu()) || onceki.zotero_son_surum || null,
  });
}

if (process.argv[1]?.endsWith("guncelle.mjs")) await (process.argv.includes("--geri-al") ? geriAl() : guncelle());
