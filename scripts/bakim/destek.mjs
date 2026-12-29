/*
 * Destek bitiş tarihleri: sitenin dayandığı her şeyin (çalışma ortamları, veritabanı, paketler) ne zaman
 * destekten çıkacağını resmi/açık kaynaklardan okur. Sürümler depodaki dosyalardan OKUNUR (elle liste tutulmaz).
 * Kesin tarih yayımlanmamışsa bunu açıkça söyler ve sürüm sıklığından ölçülen ortalamayı kanıt bağlantısıyla verir.
 */
import { readFileSync, existsSync } from "node:fs";

const oku = (yol) => (existsSync(yol) ? readFileSync(yol, "utf8") : "");
const getirJson = async (url) => {
  const r = await fetch(url, { headers: { "user-agent": "site-bakim" }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.json();
};

/* Kaynağa ulaşılamazsa kullanılan, elle doğrulanmış değerler. Panelde "kayıtlı değer" diye işaretlenir. */
export const KAYITLI_TARIH = "2026-12-29";
const KAYITLI = {
  nodejs: { 22: "2027-04-30", 24: "2028-04-30", 26: "2029-04-30" },
  ruby: { 3.3: "2027-03-31", 3.4: "2028-03-31", "4.0": "2029-03-31" },
  python: { 3.12: "2028-10-31", 3.13: "2029-10-31" },
  postgresql: { 15: "2027-11-11", 17: "2029-11-08" },
  ubuntu: { "24.04": "2029-05-31", 26.04: "2031-05-29" },
  debian: { 13: "2030-06-30", 12: "2028-06-30" },
};

async function calismaOrtami(getir, urun, surum) {
  try {
    if (urun === "nodejs") {
      const t = await getir("https://raw.githubusercontent.com/nodejs/Release/main/schedule.json");
      if (t[`v${surum}`]?.end) return { bitis: t[`v${surum}`].end, veri: "canlı" };
    } else {
      const k = (await getir(`https://endoflife.date/api/${urun}.json`)).find((x) => String(x.cycle) === String(surum));
      if (typeof k?.eol === "string") return { bitis: k.eol, veri: "canlı" };
    }
  } catch { /* aşağıda kayıtlı değere düşülür */ }
  return { bitis: KAYITLI[urun]?.[surum] || null, veri: `kayıtlı değer (${KAYITLI_TARIH})` };
}

const RESMI = {
  nodejs: ["Node.js sürüm takvimi (resmi)", "https://github.com/nodejs/Release#release-schedule"],
  ruby: ["Ruby bakım dalları (resmi)", "https://www.ruby-lang.org/en/downloads/branches/"],
  python: ["Python sürüm durumu (resmi)", "https://devguide.python.org/versions/"],
  postgresql: ["PostgreSQL sürüm politikası (resmi)", "https://www.postgresql.org/support/versioning/"],
  ubuntu: ["Ubuntu sürüm döngüsü (resmi)", "https://ubuntu.com/about/release-cycle"],
  debian: ["Debian sürümleri (resmi)", "https://www.debian.org/releases/"],
};

/** Depodan okunan çalışma ortamı sürümleri. */
export function ortamSurumleri() {
  const akis = ["github-pages-deploy", "otomatik-bakim"].map((a) => oku(`.github/workflows/${a}.yml`)).join("\n");
  const docker = oku("cloudflare worker/medya-indirici-worker/ytdlp-hf-space/Dockerfile");
  const liste = [];
  const ekle = (urun, ad, surum, nerede) => { if (surum && !liste.some((x) => x.urun === urun && x.surum === surum)) liste.push({ urun, ad, surum, nerede }); };
  for (const m of akis.matchAll(/node-version:\s*["']?(\d+)/g)) ekle("nodejs", "Node.js", m[1], "Otomatik bakım işi (GitHub Actions)");
  for (const m of akis.matchAll(/ruby-version:\s*["']?(\d+\.\d+)/g)) ekle("ruby", "Ruby", m[1], "Sitenin derlenmesi (GitHub Pages yayını)");
  const py = docker.match(/FROM python:(\d+\.\d+)/)?.[1];
  ekle("python", "Python", py, "Medya indirme ve belge dönüştürme sunucusu (Space)");
  if (py) ekle("debian", "Debian (sunucu imajının tabanı)", "13", "Medya sunucusunun işletim sistemi (python slim imajı)");
  if (/ubuntu-latest/.test(akis)) ekle("ubuntu", "Ubuntu (GitHub çalıştırıcısı, ubuntu-latest)", "24.04", "Tüm GitHub Actions işleri; GitHub yeni sürüme kendisi geçirir");
  ekle("postgresql", "PostgreSQL", "15", "Supabase veritabanı (projen bu sürümdeyse)");
  ekle("postgresql", "PostgreSQL", "17", "Supabase veritabanı (projen bu sürümdeyse)");
  return liste;
}

const GUN = 86400000;
/** Yayın zamanlarından: son sürümün yaşı ve son 3 yılda iki kararlı sürüm arası ortalama gün. */
export function siklik(zamanlar, simdi = Date.now()) {
  const t = zamanlar.map((z) => Date.parse(z)).filter((z) => z && z <= simdi).sort((a, b) => a - b);
  if (!t.length) return null;
  const son3 = t.filter((z) => simdi - z <= 1095 * GUN);
  return {
    son_tarih: new Date(t.at(-1)).toISOString().slice(0, 10),
    son_gun_once: Math.floor((simdi - t.at(-1)) / GUN),
    ortalama_gun: son3.length > 1 ? Math.round((son3.at(-1) - son3[0]) / GUN / (son3.length - 1)) : null,
  };
}
function siklikMetni(s) {
  if (!s) return "Sürüm geçmişi okunamadı.";
  const ort = s.ortalama_gun === null ? "son 3 yılda ikiden az sürüm" : `son 3 yılda ortalama ${s.ortalama_gun} günde bir kararlı sürüm`;
  return `Son sürüm ${s.son_tarih} (${s.son_gun_once} gün önce); ${ort}.`;
}
const durgun = (s) => (s && s.son_gun_once > 730 ? "2 yıldan uzun süredir sürüm yok: bakımı yavaşlamış, ileride başka kütüphane gerekebilir." : "");

async function npmSatiri(getir, p) {
  const s = { grup: "Tarayıcı kütüphanesi", ad: p.npm, surum: p.surum, nerede: p.nerede, bitis: null, kaynak_ad: "npm sürüm geçmişi", kaynak: `https://www.npmjs.com/package/${p.npm}?activeTab=versions` };
  try {
    const k = await getir(`https://registry.npmjs.org/${p.npm.replace("/", "%2F")}`);
    const sk = siklik(Object.entries(k.time || {}).filter(([v]) => /^\d+\.\d+\.\d+$/.test(v)).map(([, z]) => z));
    const uyari = k.versions?.[p.surum]?.deprecated;
    s.tahmin = `Yayımlanmış bitiş tarihi yok. ${siklikMetni(sk)}`;
    s.not = uyari ? `Kullanılan sürüm yayıncısı tarafından kullanımdan kaldırıldı: ${String(uyari).slice(0, 160)}` : durgun(sk);
    s.dikkat = !!s.not;
    s.veri = "canlı";
  } catch { s.tahmin = "npm kayıtlarına ulaşılamadı."; s.veri = "okunamadı"; }
  return s;
}

async function pypiSatiri(getir, ad, kural) {
  const s = { grup: "Sunucu paketi (Python)", ad, surum: kural || "en son", nerede: "Medya/belge sunucusu (Space)", bitis: null, kaynak_ad: "PyPI sürüm geçmişi", kaynak: `https://pypi.org/project/${ad}/#history` };
  try {
    const k = await getir(`https://pypi.org/pypi/${ad}/json`);
    const sk = siklik(Object.entries(k.releases || {}).filter(([v]) => /^\d+(\.\d+)+$/.test(v)).map(([, d]) => d[0]?.upload_time_iso_8601));
    s.tahmin = `Yayımlanmış bitiş tarihi yok. ${siklikMetni(sk)}`;
    s.not = durgun(sk); s.dikkat = !!s.not; s.veri = "canlı";
  } catch { s.tahmin = "PyPI kayıtlarına ulaşılamadı."; s.veri = "okunamadı"; }
  return s;
}

/** Tüm satırlar. npmPaketleri: [{npm, surum, nerede}] */
export async function destekTarihleri(npmPaketleri, getir = getirJson) {
  const satirlar = [];
  for (const o of ortamSurumleri()) {
    const r = await calismaOrtami(getir, o.urun, o.surum);
    const [kaynak_ad, kaynak] = RESMI[o.urun];
    satirlar.push({ grup: o.urun === "postgresql" ? "Veritabanı" : "Çalışma ortamı", ad: o.ad, surum: o.surum, nerede: o.nerede, ...r, kaynak_ad, kaynak, ...(r.bitis ? {} : { tahmin: "Bu sürüm için tarih okunamadı; kaynaktan bak." }) });
  }
  if (/supabase_anon_key:\s*["']?eyJ/.test(oku("_config.yml"))) satirlar.push({
    grup: "Veritabanı", ad: "Supabase eski tip anahtarlar (anon / service_role)", surum: "kullanılıyor", nerede: "Sitenin ve Worker'ların Supabase'e bağlandığı her yer",
    bitis: null, tahmin: "Supabase “2027 başında” kullanımdan kaldıracağını duyurdu; kesin gün açıklamadı.", dikkat: true,
    not: "Yeni “publishable / secret” anahtarlara geçiş gerekiyor. Kendiliğinden yapılamaz.",
    kaynak_ad: "Supabase geçiş rehberi (resmi)", kaynak: "https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys", veri: `kayıtlı değer (${KAYITLI_TARIH})`,
  });
  satirlar.push({ grup: "Çalışma ortamı", ad: "Cloudflare Workers uyumluluk tarihi", surum: "her Worker'da sabit", nerede: "Tüm Worker'lar", bitis: null, tahmin: "Süresi dolmaz: Cloudflare eski uyumluluk tarihlerini desteklemeyi sürdürür.", kaynak_ad: "Cloudflare belgesi (resmi)", kaynak: "https://developers.cloudflare.com/workers/configuration/compatibility-dates/", veri: `kayıtlı değer (${KAYITLI_TARIH})` });
  for (const p of npmPaketleri) satirlar.push(await npmSatiri(getir, p));
  for (const m of oku("cloudflare worker/medya-indirici-worker/ytdlp-hf-space/requirements.txt").matchAll(/^([A-Za-z0-9_.-]+)(?:\[[^\]]*\])?\s*([<>=~!][^#\n]*)?$/gm))
    satirlar.push(await pypiSatiri(getir, m[1], m[2]?.trim()));
  return satirlar;
}
