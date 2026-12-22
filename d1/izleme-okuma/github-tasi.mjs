#!/usr/bin/env node
// TEK SEFERLİK GEÇİŞ: GitHub Issues + Projects → D1 için SQL üretir (GitHub'da hiçbir şey değiştirmez).
//   GITHUB_TOKEN=ghp_xxx node github-tasi.mjs            → veri.sql ve ham-yedek.json yazar
//   npx wrangler d1 execute izleme-okuma-db --remote --file=schema.sql
//   npx wrangler d1 execute izleme-okuma-db --remote --file=veri.sql
// Token: classic PAT, 'repo' + 'read:project'. Eksik okuma olursa betik HATA verip durur (yarım veri üretmez).
import { writeFileSync } from "node:fs";

const SAHIP = "abdullah-eymen-asru", REPO = "izleme-okuma-listem";
const KONULAR = {
  izleme: { no: 2, etiket: /^izle/i, sira: ["Durum", "Tür", "Puan", "Sezon/Bölüm", "Başlama Tarihi", "Bitiş Tarihi"] },
  okuma: { no: 3, etiket: /^oku/i, sira: ["Yazar", "Okuma Durumu", "Tür", "Puan", "Sayfa Sayısı", "Başlama Tarihi", "Bitiş Tarihi"] },
};
const YERLESIK = new Set(["Title", "Status"]);
const TIPLER = new Set(["TEXT", "NUMBER", "DATE", "SINGLE_SELECT"]);
const token = process.env.GITHUB_TOKEN;
if (!token) { console.error("GITHUB_TOKEN ortam değişkeni gerekli."); process.exit(1); }
const API = process.env.GITHUB_API || "https://api.github.com";
const basliklar = { Authorization: `Bearer ${token}`, "User-Agent": "d1-gecis", Accept: "application/vnd.github+json", "Content-Type": "application/json" };

async function istek(yol, secenek) {
  const r = await fetch(API + yol, { ...secenek, headers: basliklar });
  if (!r.ok) throw new Error(`GitHub ${r.status} ${yol}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
async function graphql(query, variables) {
  const j = await istek("/graphql", { method: "POST", body: JSON.stringify({ query, variables }) });
  if (j.errors) throw new Error("GraphQL: " + JSON.stringify(j.errors).slice(0, 400));
  return j.data;
}
async function sayfali(yol) {
  const hepsi = [];
  for (let s = 1; ; s++) {
    const d = await istek(`${yol}${yol.includes("?") ? "&" : "?"}per_page=100&page=${s}`);
    hepsi.push(...d);
    if (d.length < 100) return hepsi;
  }
}

const SORGU = `query($login:String!,$number:Int!,$cursor:String){user(login:$login){projectV2(number:$number){
 fields(first:50){nodes{...on ProjectV2FieldCommon{name dataType}...on ProjectV2SingleSelectField{options{name}}}}
 items(first:100,after:$cursor){pageInfo{hasNextPage endCursor} nodes{
  content{...on DraftIssue{title body createdAt updatedAt}...on Issue{number title url body state createdAt updatedAt repository{name} comments{totalCount}}}
  fieldValues(first:30){nodes{
   ...on ProjectV2ItemFieldTextValue{text field{...on ProjectV2FieldCommon{name}}}
   ...on ProjectV2ItemFieldNumberValue{number field{...on ProjectV2FieldCommon{name}}}
   ...on ProjectV2ItemFieldDateValue{date field{...on ProjectV2FieldCommon{name}}}
   ...on ProjectV2ItemFieldSingleSelectValue{name field{...on ProjectV2FieldCommon{name}}}}}}}}}}`;

async function pano(cfg) {
  let cursor = null, alanlar = null; const items = [];
  do {
    const p = (await graphql(SORGU, { login: SAHIP, number: cfg.no, cursor })).user?.projectV2;
    if (!p) throw new Error(`Pano bulunamadı: ${cfg.no}`);
    alanlar ??= p.fields.nodes.filter((f) => f?.name && !YERLESIK.has(f.name) && TIPLER.has(f.dataType));
    items.push(...p.items.nodes.filter((n) => n.content));
    cursor = p.items.pageInfo.hasNextPage ? p.items.pageInfo.endCursor : null;
  } while (cursor);
  return { alanlar, items };
}

const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
const tarih = (t) => (t ? t.replace("T", " ").replace("Z", "") : null);

const issuelar = (await sayfali(`/repos/${SAHIP}/${REPO}/issues?state=all&sort=created&direction=asc`)).filter((i) => !i.pull_request);
const yorumlar = new Map();
for (const i of issuelar.filter((x) => x.comments > 0)) yorumlar.set(i.number, (await sayfali(`/repos/${SAHIP}/${REPO}/issues/${i.number}/comments`)).map((c) => c.body).filter(Boolean));

const sql = [], ham = {};
let sonrakiNo = Math.max(0, ...issuelar.map((i) => i.number)) + 1;
for (const [konu, cfg] of Object.entries(KONULAR)) {
  const { alanlar, items } = await pano(cfg);
  const adlar = [...cfg.sira.filter((a) => alanlar.some((f) => f.name === a)), ...alanlar.map((f) => f.name).filter((a) => !cfg.sira.includes(a))];
  adlar.forEach((ad, i) => {
    const f = alanlar.find((x) => x.name === ad);
    sql.push(`INSERT OR REPLACE INTO ${konu}_alanlar (ad,tip,secenekler,sira) VALUES (${q(ad)},${q(f.dataType)},${q(JSON.stringify((f.options || []).map((o) => o.name)))},${i});`);
  });
  const kayitlar = new Map();
  items.forEach((n, sira) => {
    const c = n.content;
    const degerler = {};
    for (const v of n.fieldValues.nodes) {
      const ad = v?.field?.name;
      if (ad && adlar.includes(ad)) degerler[ad] = v.text ?? v.number ?? v.date ?? v.name;
    }
    const bizim = c.number && c.repository?.name === REPO;
    const no = bizim ? c.number : sonrakiNo++;
    kayitlar.set(no, { no, baslik: c.title || "(başlıksız)", govde: c.body || "", degerler, durum: c.state || "OPEN", sira, url: c.url || null, ot: c.createdAt, gt: c.updatedAt });
  });
  // Panoya eklenmemiş ama etiketli issue'lar da kayıttır (eski yönetim paneli onları da listeliyordu).
  let ek = items.length;
  for (const i of issuelar) {
    if (kayitlar.has(i.number) || !i.labels.some((l) => cfg.etiket.test(l.name || l))) continue;
    kayitlar.set(i.number, { no: i.number, baslik: i.title, govde: i.body || "", degerler: {}, durum: i.state.toUpperCase(), sira: ek++, url: i.html_url, ot: i.created_at, gt: i.updated_at });
  }
  for (const k of kayitlar.values()) {
    const aciklama = [k.govde, ...(yorumlar.get(k.no) || [])].filter(Boolean).join("\n\n---\n\n");
    sql.push(`INSERT OR REPLACE INTO ${konu}_kayitlari (numara,baslik,aciklama,alanlar,durum,sira,eski_url,olusturma,guncelleme) VALUES (${k.no},${q(k.baslik)},${q(aciklama)},${q(JSON.stringify(k.degerler))},${q(k.durum)},${k.sira},${q(k.url)},COALESCE(${q(tarih(k.ot))},datetime('now')),COALESCE(${q(tarih(k.gt))},datetime('now')));`);
  }
  sql.push(`UPDATE ${konu}_surum SET surum = surum + 1 WHERE id = 1;`);
  ham[konu] = { alanlar, items };
  console.log(`${konu}: ${kayitlar.size} kayıt (${items.length} pano öğesi), ${adlar.length} alan`);
}
const atlanan = issuelar.filter((i) => !sql.some((s) => s.includes(q(i.html_url))));
if (atlanan.length) console.warn(`UYARI: panoda olmayan ve izleme/okuma etiketi taşımayan ${atlanan.length} issue aktarılmadı: ${atlanan.map((i) => "#" + i.number).join(", ")}`);
writeFileSync("veri.sql", sql.join("\n") + "\n");
writeFileSync("ham-yedek.json", JSON.stringify({ tarih: new Date().toISOString(), issuelar, yorumlar: Object.fromEntries(yorumlar), panolar: ham }, null, 2));
console.log("veri.sql ve ham-yedek.json yazıldı.");
