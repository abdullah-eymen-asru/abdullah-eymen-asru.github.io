// Cloudflare Worker — İzlediklerim / Okuduklarım YÖNETİM servisi (yazma). Kaynak: D1 (binding: IZLEME_DB).
// Yalnızca Site Sahibi (ya da Yetki Ayarları'ndan açılmış Yönetici). Her yazma ilgili konunun sürüm numarasını artırır;
// okuma Worker'ı (izleme_okuma_api) önbelleğini buna göre yeniler.
//
// UÇ NOKTALAR: GET /tani · GET /alanlar?project= · GET /liste?project=&q= · GET /disa-aktar?bolum=izleme|okuma|hepsi
//              POST /kayit-ekle · /kayit-guncelle · /kayit-sil · /alan-ekle · /alan-sil · /ice-aktar-onizle · /ice-aktar

/* Supabase anahtarı: eski (eyJ…, JWT) anahtar Authorization başlığında da gönderilir; yeni (sb_publishable_/sb_secret_) anahtar YALNIZ apikey ile gider. */
const sbYetki = (k) => (String(k || "").startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {});
const KONULAR = ["izleme", "okuma"];
const YENI_SECENEK_ONEKI = "__yeni__:";

const corsHeadersOlustur = (origin) => {
  const allowedOrigins = [
    "https://abdullah-eymen-asru.github.io",
    "https://abdullah-eymen-asru.pages.dev",
    "http://localhost:4000",
    "http://127.0.0.1:5500",
  ];
  // GÜVENLİK: github_icerik_yonetim_worker'daki AYNI kural — TAM (===)
  // eşleşme şart, startsWith/includes ile önek/parça eşleşmesi YOK. Bu
  // Worker da gerçek bir GitHub yazma yetkisi verdiği için aynı titizlik
  // gerekiyor.
  const isAllowed = allowedOrigins.includes(origin);
  return {
    headers: {
      "Access-Control-Allow-Origin": isAllowed ? origin : allowedOrigins[0],
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      Vary: "Origin",
    },
    isAllowed,
  };
};

function jsonYanit(body, status, corsHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

// D1 bağlantısını bulur: beklenen ad IZLEME_DB. Ad farklı yazıldıysa ve Worker'da TEK bir D1 bağlantısı varsa o kullanılır.
const d1Adlari = (env) => Object.keys(env || {}).filter((ad) => typeof env[ad]?.prepare === "function" && typeof env[ad]?.batch === "function");
function d1Bul(env) {
  if (env.IZLEME_DB) return env.IZLEME_DB;
  const adlar = d1Adlari(env);
  return adlar.length === 1 ? env[adlar[0]] : null;
}

// Tablolar yoksa kendiliğinden kurulur (d1/izleme-okuma/schema.sql ile aynı): SQL'i elle çalıştırmak gerekmez.
const SEMA = KONULAR.flatMap((k) => [
  `CREATE TABLE IF NOT EXISTS ${k}_kayitlari (numara INTEGER PRIMARY KEY AUTOINCREMENT, baslik TEXT NOT NULL, aciklama TEXT NOT NULL DEFAULT '', alanlar TEXT NOT NULL DEFAULT '{}', durum TEXT NOT NULL DEFAULT 'OPEN', sira INTEGER NOT NULL DEFAULT 0, eski_url TEXT, olusturma TEXT NOT NULL DEFAULT (datetime('now')), guncelleme TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE INDEX IF NOT EXISTS ${k}_kayitlari_sira ON ${k}_kayitlari (sira, numara)`,
  `CREATE TABLE IF NOT EXISTS ${k}_alanlar (ad TEXT PRIMARY KEY, tip TEXT NOT NULL CHECK (tip IN ('TEXT','NUMBER','DATE','SINGLE_SELECT')), secenekler TEXT NOT NULL DEFAULT '[]', sira INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS ${k}_surum (id INTEGER PRIMARY KEY CHECK (id = 1), surum INTEGER NOT NULL DEFAULT 1)`,
  `INSERT OR IGNORE INTO ${k}_surum (id, surum) VALUES (1, 1)`,
  // Ad değişince eski ad saklanır: kayda özel adres ada göre üretildiği için eski bağlantılar yenisine yönlendirilir.
  `CREATE TABLE IF NOT EXISTS ${k}_eski_adlar (numara INTEGER NOT NULL, ad TEXT NOT NULL, PRIMARY KEY (numara, ad))`,
  `CREATE TRIGGER IF NOT EXISTS ${k}_ad_gecmisi AFTER UPDATE OF baslik ON ${k}_kayitlari WHEN OLD.baslik <> NEW.baslik BEGIN INSERT OR IGNORE INTO ${k}_eski_adlar (numara, ad) VALUES (NEW.numara, OLD.baslik); END`,
  `CREATE TRIGGER IF NOT EXISTS ${k}_ad_gecmisi_sil AFTER DELETE ON ${k}_kayitlari BEGIN DELETE FROM ${k}_eski_adlar WHERE numara = OLD.numara; END`,
]);
const kurulanlar = new WeakSet();
async function semayiKur(db) {
  if (kurulanlar.has(db)) return;
  await db.batch(SEMA.map((s) => db.prepare(s)));
  kurulanlar.add(db);
}

const ALAN_TIPLERI = ["TEXT", "NUMBER", "DATE", "SINGLE_SELECT"];
const AYRILMIS_ADLAR = ["id", "title", "url", "state", "_not", "__proto__", "constructor", "prototype", "#", "başlık"];
const kucuk = (s) => String(s).toLocaleLowerCase("tr");

async function alanEkle(db, konu, body) {
  const ad = String(body.ad || "").replace(/\s+/g, " ").trim();
  if (!ad || ad.length > 40 || /[\u0000-\u001f<>]/.test(ad)) throw istekHatasi("Sütun adı 1-40 karakter olmalı ve < > içermemeli.");
  if (AYRILMIS_ADLAR.includes(kucuk(ad))) throw istekHatasi(`"${ad}" adı sistem tarafından kullanılıyor; başka bir ad seç.`);
  if (!ALAN_TIPLERI.includes(body.tip)) throw istekHatasi("Geçersiz sütun tipi.");
  const tanimlar = await alanlariOku(db, konu);
  if (tanimlar.length >= 30) throw istekHatasi("En fazla 30 sütun tanımlanabilir.");
  if (tanimlar.some((t) => kucuk(t.name) === kucuk(ad))) throw istekHatasi(`"${ad}" adında bir sütun zaten var.`, 409);
  const secenekler = body.tip === "SINGLE_SELECT" ? [...new Set((Array.isArray(body.secenekler) ? body.secenekler : []).map((x) => String(x).trim()).filter(Boolean))].slice(0, 100) : [];
  const sira = tanimlar.reduce((m, t) => Math.max(m, t.sira + 1), 0);
  await db.batch([
    db.prepare(`INSERT INTO ${konu}_alanlar (ad, tip, secenekler, sira) VALUES (?,?,?,?)`).bind(ad, body.tip, JSON.stringify(secenekler), sira),
    surumArtir(db, konu),
  ]);
  return { basarili: true, ad };
}

/** Yalnızca hiçbir kayıtta değeri olmayan sütun silinir: veri kaybı olmaz. */
async function alanSil(db, konu, body) {
  const ad = String(body.ad || "");
  const tanimlar = await alanlariOku(db, konu);
  if (!tanimlar.some((t) => t.name === ad)) throw istekHatasi("Böyle bir sütun yok.", 404);
  const { results } = await db.prepare(`SELECT alanlar FROM ${konu}_kayitlari`).all();
  const dolu = results.filter((r) => { const d = coz(r.alanlar, {})[ad]; return d !== undefined && d !== ""; }).length;
  if (dolu) throw istekHatasi(`Bu sütun ${dolu} kayıtta dolu olduğu için silinmedi.`, 409);
  await db.batch([db.prepare(`DELETE FROM ${konu}_alanlar WHERE ad = ?`).bind(ad), surumArtir(db, konu)]);
  return { basarili: true };
}

const coz = (metin, yedek) => { try { return JSON.parse(metin) ?? yedek; } catch { return yedek; } };
const surumArtir = (db, konu) => db.prepare(`UPDATE ${konu}_surum SET surum = surum + 1 WHERE id = 1`);
const istekHatasi = (mesaj, status = 400) => Object.assign(new Error(mesaj), { status });

async function alanlariOku(db, konu) {
  const { results } = await db.prepare(`SELECT ad, tip, secenekler, sira FROM ${konu}_alanlar ORDER BY sira, ad`).all();
  return results.map((a) => ({ name: a.ad, dataType: a.tip, options: coz(a.secenekler, []), sira: a.sira }));
}

/** Panelden gelen değerleri alan tanımlarına göre doğrular. Geçersiz alan kaydı bozmaz, sonuçta raporlanır. */
function alanlariDogrula(tanimlar, gelen, mevcut) {
  const degerler = { ...mevcut };
  const sonuclar = [];
  const yeniSecenekler = [];
  for (const [ad, ham] of Object.entries(gelen && typeof gelen === "object" ? gelen : {})) {
    if (ham === undefined) continue;
    const tanim = tanimlar.find((t) => t.name === ad);
    const red = (hata) => sonuclar.push({ alan: ad, basarili: false, hata });
    if (!tanim) { red("Bu isimde bir alan yok."); continue; }
    // Boş değer = alanı BOŞALT (eskisi korunmaz). Gönderilmeyen alan ise olduğu gibi kalır.
    if (ham === null || String(ham).trim() === "") { delete degerler[ad]; sonuclar.push({ alan: ad, basarili: true }); continue; }
    let deger = String(ham);
    if (tanim.dataType === "NUMBER") {
      deger = Number(ham);
      if (!Number.isFinite(deger)) { red("Sayı bekleniyor."); continue; }
    } else if (tanim.dataType === "DATE") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(deger)) { red("Tarih YYYY-AA-GG biçiminde olmalı."); continue; }
    } else if (tanim.dataType === "SINGLE_SELECT") {
      if (deger.startsWith(YENI_SECENEK_ONEKI)) {
        deger = deger.slice(YENI_SECENEK_ONEKI.length).trim();
        if (!deger) { red("Yeni seçenek adı boş olamaz."); continue; }
        if (!tanim.options.includes(deger)) { tanim.options.push(deger); yeniSecenekler.push(tanim); }
      } else if (!tanim.options.includes(deger)) { red(`"${deger}" seçeneği tanımlı değil.`); continue; }
    }
    degerler[ad] = deger;
    sonuclar.push({ alan: ad, basarili: true });
  }
  return { degerler, sonuclar, yeniSecenekler };
}

const secenekSorgulari = (db, konu, tanimlar) => tanimlar.map((t) => db.prepare(`UPDATE ${konu}_alanlar SET secenekler = ? WHERE ad = ?`).bind(JSON.stringify(t.options), t.name));

/* AÇIKLAMA TEMİZLEME (iki izleme/okuma Worker'ında AYNI): GitHub'dan taşınan "Tür: …/Puan: …" şablon satırları sütunları
 * yineler; not sayılmaz. Eskiden şablondan başka bir şey yoksa TÜM metin gizleniyordu — bir şablon satırının sonuna yazılan
 * not da kayboluyordu. Artık yalnızca şablon kısmı ayıklanır, sonradan yazılan her şey korunur. */
const SABLON_DEGERI = [/^[?\d]{1,4}[-./][?\d]{1,2}[-./][?\d]{1,4}/, /^[?\d]+(?:[.,]\d+)?\s*\/\s*10/];
function sablonArtigi(deger, ad, alanDegeri) {
  const v = String(alanDegeri ?? "").trim();
  const adaylar = v ? [v] : [];
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) adaylar.push(v.split("-").reverse().join("-"), v.split("-").reverse().join("."));
  const sinirda = (n) => !/[\p{L}\p{N}]/u.test(deger.charAt(n));
  let n = adaylar.find((a) => deger.startsWith(a) && sinirda(a.length))?.length || 0;
  if (!n) n = SABLON_DEGERI.map((r) => deger.match(r)?.[0].length || 0).find(Boolean) || 0;
  if (!n && /Sayfa|Bölüm|Sezon/.test(ad)) n = deger.match(/^[?\d]+(?![\p{L}\p{N}])/u)?.[0].length || 0;
  if (!n) return deger.split(/\s+/).length > 4 ? deger : ""; // sütunun eski değeri (kısa) atılır; uzun cümle nottur
  return deger.slice(n).replace(/^[\s,;.:–—-]+/, "").trim();
}
function notMetni(metin, adlar, degerler = {}) {
  let t = String(metin || "").replace(/\r\n?/g, "\n");
  if (!t.trim()) return "";
  const basi = (s) => adlar.find((ad) => s.startsWith(`${ad}:`));
  // D1 konsolundan yüklenen verilerde satır sonları boşluğa dönebiliyor: tek satırlık "Tür: … Puan: …" yığınını satırlara ayır.
  if (!t.trim().includes("\n") && basi(t.trim()) && adlar.filter((ad) => t.includes(`${ad}:`)).length >= 3) {
    const kacis = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    t = t.trim().replace(new RegExp(`\\s+(?=(?:${adlar.map(kacis).join("|")}):)`, "g"), "\n");
  }
  const satirlar = t.split("\n");
  const kalan = [];
  let i = 0, sablon = 0;
  for (; i < satirlar.length; i++) {
    const s = satirlar[i].trim();
    if (!s) continue;
    const ad = basi(s);
    if (!ad) break;
    sablon++;
    const artik = sablonArtigi(s.slice(ad.length + 1).trim(), ad, degerler[ad]);
    if (artik) kalan.push(artik);
  }
  const govde = satirlar.slice(i).join("\n").trim();
  if (!sablon || (sablon === 1 && (kalan.length || govde))) return String(metin); // tek "Ad: …" satırı gerçek notun başlangıcı olabilir
  return [kalan.join("\n"), govde].filter(Boolean).join("\n\n");
}

async function listeOku(db, konu) {
  const { results } = await db.prepare(`SELECT numara, baslik, aciklama, alanlar, durum, sira, eski_url, olusturma, guncelleme, ROW_NUMBER() OVER (ORDER BY numara) AS no FROM ${konu}_kayitlari ORDER BY numara DESC`).all();
  return results.map((k) => ({ number: k.numara, no: k.no, title: k.baslik, url: null, body: k.aciklama, state: k.durum, alanlar: coz(k.alanlar, {}), sira: k.sira, eskiUrl: k.eski_url, olusturma: k.olusturma, guncelleme: k.guncelleme }));
}

/* ---------------- İÇE AKTARMA: çakışma denetimli (hiçbir şey körlemesine üzerine yazılmaz) ----------------
 * Kimlik = sadeleştirilmiş başlık; Yazar / Tür / Sezon-Bölüm ikisinde de dolu ve farklıysa AYRI kayıt sayılır.
 *  ayni    : içerik birebir aynı → asla eklenmez/yazılmaz.
 *  bicim   : yalnızca boşluk/satır sonu farkı → dosyada satır sayısı fazlaysa varsayılan "güncelle" (kaybolan paragrafları onarır).
 *  farkli  : aynı kayıt, içerik farklı → varsayılan "atla"; istenirse "güncelle" ya da "yeni olarak ekle".
 *  numara  : aynı numara, farklı başlık → varsayılan "atla" (yeniden adlandırılmış olabilir).
 *  yeni    : eşleşme yok → varsayılan "ekle" (numara boşsa korunur: sayfa adresi ve yorumlar bozulmaz).
 */
const AYIRICI_ALANLAR = ["Yazar", "Tür", "Sezon/Bölüm"];
const sade = (m) => String(m ?? "").normalize("NFC").toLocaleLowerCase("tr").replaceAll("ı", "i").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const bosluksuz = (m) => String(m ?? "").replace(/\s+/g, " ").trim();
const satirSayisi = (m) => (String(m ?? "").trim().match(/\n/g) || []).length;
const ayriKayitMi = (a, b) => AYIRICI_ALANLAR.some((ad) => sade(a[ad]) && sade(b[ad]) && sade(a[ad]) !== sade(b[ad]));

function farklar(eski, yeni, sutunlar) {
  const liste = [];
  if (bosluksuz(eski.title) !== bosluksuz(yeni.title)) liste.push({ alan: "Başlık", eski: eski.title, yeni: yeni.title });
  if (bosluksuz(eski.body) !== bosluksuz(yeni.body)) liste.push({ alan: "Açıklama", eski: eski.body, yeni: yeni.body });
  for (const ad of sutunlar) {
    const x = String(eski.alanlar[ad] ?? ""), y = String(yeni.alanlar[ad] ?? "");
    if (x.trim() !== y.trim()) liste.push({ alan: ad, eski: x, yeni: y });
  }
  return liste;
}

async function planla(db, konu, paket, secilenSutunlar) {
  const tanimlar = await alanlariOku(db, konu);
  const mevcut = await listeOku(db, konu);
  const bilinen = new Set(tanimlar.map((t) => t.name));
  const gelenTanimlar = (paket.alanTanimlari || []).filter((a) => a && ALAN_TIPLERI.includes(a.dataType) && !bilinen.has(String(a.name)));
  // Seçim belirtilmediyse: boş veritabanına geri yüklemede (felaket kurtarma) tüm sütunlar kurulur; dolu veritabanına kendiliğinden sütun EKLENMEZ.
  const eklenecekTanimlar = gelenTanimlar.filter((a) => (Array.isArray(secilenSutunlar) ? secilenSutunlar.includes(a.name) : !mevcut.length));
  const sutunlar = [...bilinen, ...eklenecekTanimlar.map((a) => a.name)];
  const numaraya = new Map(mevcut.map((k) => [k.number, k]));
  const basliga = new Map();
  for (const k of mevcut) { const a = sade(k.title); if (!basliga.has(a)) basliga.set(a, []); basliga.get(a).push(k); }
  const dosyadaGorulen = new Set();

  const satirlar = (paket.kayitlar || []).map((ham, sira) => {
    if (!String(ham?.title || "").trim()) throw istekHatasi(`Başlıksız kayıt: ${JSON.stringify(ham).slice(0, 120)}`);
    const alanlar = {};
    for (const [ad, v] of Object.entries(ham.alanlar || {})) if (sutunlar.includes(ad) && v !== "" && v !== null) alanlar[ad] = v;
    const k = { ...ham, title: String(ham.title).trim(), body: String(ham.body || ""), alanlar };
    const imza = JSON.stringify([sade(k.title), bosluksuz(k.body), sutunlar.map((a) => String(alanlar[a] ?? "").trim())]);
    if (dosyadaGorulen.has(imza)) return { sira, k, tur: "ayni", neden: "Dosyada iki kez var.", eslesen: null, farklar: [] };
    dosyadaGorulen.add(imza);

    const adaylar = (basliga.get(sade(k.title)) || []).filter((m) => !ayriKayitMi(m.alanlar, alanlar));
    const birebir = adaylar.find((m) => !farklar(m, k, sutunlar).length);
    const eslesen = birebir || adaylar.find((m) => m.number === k.number) || adaylar[0];
    if (eslesen) {
      // Dosyadaki BOŞ alanlar mevcut veriyi silmez: fark sayılmaz.
      const hepsi = farklar(eslesen, k, sutunlar);
      const fark = hepsi.filter((f) => String(f.yeni ?? "").trim() !== "");
      const bicim = !fark.length && satirSayisi(k.body) > satirSayisi(eslesen.body) && bosluksuz(k.body) === bosluksuz(eslesen.body);
      if (bicim) return { sira, k, tur: "bicim", neden: "Satır sonları geri gelecek.", eslesen, farklar: [] };
      if (!fark.length) return { sira, k, tur: "ayni", neden: "Zaten var.", eslesen, farklar: [] };
      return { sira, k, tur: "farkli", neden: `#${eslesen.no} ile aynı ad.`, eslesen, farklar: fark };
    }
    const ayniNumara = numaraya.get(k.number);
    if (ayniNumara && sade(ayniNumara.title) !== sade(k.title)) {
      return { sira, k, tur: "numara", neden: `Aynı arka plan numarası şu anda #${ayniNumara.no} "${ayniNumara.title}".`, eslesen: ayniNumara, farklar: farklar(ayniNumara, k, sutunlar).filter((f) => String(f.yeni ?? "").trim() !== "") };
    }
    return { sira, k, tur: "yeni", neden: "", eslesen: null, farklar: [] };
  });
  return { satirlar, yeniSutunlar: gelenTanimlar, eklenecekTanimlar, tanimlar, mevcut };
}

const VARSAYILAN_KARAR = { yeni: "ekle", bicim: "guncelle", farkli: "atla", numara: "atla", ayni: "atla" };
const IZINLI_KARAR = { yeni: ["ekle", "atla"], bicim: ["guncelle", "atla"], farkli: ["atla", "guncelle", "ekle"], numara: ["atla", "guncelle", "ekle"], ayni: ["atla"] };

async function onizle(db, konu, paket, secilenSutunlar) {
  const p = await planla(db, konu, paket, secilenSutunlar);
  return {
    yeniSutunlar: p.yeniSutunlar.map((a) => ({ ad: a.name, tip: a.dataType, secili: p.eklenecekTanimlar.includes(a), dolu: (paket.kayitlar || []).filter((k) => String(k?.alanlar?.[a.name] ?? "").trim()).length })),
    satirlar: p.satirlar.map((s) => ({ sira: s.sira, tur: s.tur, neden: s.neden, numara: s.k.number, baslik: s.k.title, eslesen: s.eslesen?.number ?? null, farklar: s.farklar, karar: VARSAYILAN_KARAR[s.tur] })),
  };
}

async function iceAktar(db, konu, paket, kararlar = {}, secilenSutunlar, alanSecimi = {}) {
  const p = await planla(db, konu, paket, secilenSutunlar);
  const sorgular = [];
  const sayi = { eklendi: 0, guncellendi: 0, atlandi: 0 };
  const dolu = new Set(p.mevcut.map((k) => k.number));
  let sira = p.tanimlar.reduce((m, t) => Math.max(m, t.sira + 1), 0);
  for (const a of p.eklenecekTanimlar) {
    sorgular.push(db.prepare(`INSERT OR IGNORE INTO ${konu}_alanlar (ad, tip, secenekler, sira) VALUES (?,?,?,?)`).bind(String(a.name).slice(0, 40), a.dataType, JSON.stringify(a.options || []), sira++));
  }
  const tumTanimlar = [...p.tanimlar, ...p.eklenecekTanimlar.map((a) => ({ name: a.name, dataType: a.dataType, options: [...(a.options || [])] }))];
  const secenekDegisen = new Set();
  const secenekEkle = (alanlar) => {
    for (const t of tumTanimlar) {
      const v = alanlar[t.name];
      if (t.dataType === "SINGLE_SELECT" && v && !t.options.includes(String(v))) { t.options.push(String(v)); secenekDegisen.add(t); }
    }
  };
  const numarasiz = [];
  for (const s of p.satirlar) {
    const karar = IZINLI_KARAR[s.tur].includes(kararlar[s.sira]) ? kararlar[s.sira] : VARSAYILAN_KARAR[s.tur];
    const k = s.k;
    if (karar === "atla") { sayi.atlandi++; continue; }
    secenekEkle(k.alanlar);
    if (karar === "guncelle") {
      const e = s.eslesen;
      // Alan seçimi gönderildiyse yalnızca işaretlenen alanlar değişir; gönderilmediyse dosyadaki dolu alanların tümü.
      const secili = Array.isArray(alanSecimi?.[s.sira]) ? new Set(alanSecimi[s.sira]) : null;
      const al = (ad) => !secili || secili.has(ad);
      sorgular.push(db.prepare(`UPDATE ${konu}_kayitlari SET baslik = ?, aciklama = ?, alanlar = ?, guncelleme = datetime('now') WHERE numara = ?`)
        .bind(al("Başlık") ? k.title : e.title, al("Açıklama") && k.body.trim() ? k.body : e.body, JSON.stringify({ ...e.alanlar, ...Object.fromEntries(Object.entries(k.alanlar).filter(([ad]) => al(ad))) }), e.number));
      sayi.guncellendi++;
      continue;
    }
    const numara = Number.isInteger(k.number) && k.number > 0 && !dolu.has(k.number) ? k.number : null;
    const sorgu = db.prepare(`INSERT INTO ${konu}_kayitlari (numara, baslik, aciklama, alanlar, durum, sira, eski_url, olusturma, guncelleme) VALUES (?,?,?,?,?,?,?,COALESCE(?,datetime('now')),COALESCE(?,datetime('now')))`)
      .bind(numara, k.title, k.body, JSON.stringify(k.alanlar), k.state || "OPEN", Number(k.sira) || 0, k.eskiUrl || null, k.olusturma || null, k.guncelleme || null);
    if (numara) { dolu.add(numara); sorgular.push(sorgu); } else numarasiz.push(sorgu);   // önce numaralılar: otomatik numara onları ezmesin
    sayi.eklendi++;
  }
  sorgular.push(...numarasiz, ...secenekSorgulari(db, konu, [...secenekDegisen]));
  // D1 batch tek işlemdir: ya hepsi yazılır ya hiçbiri.
  if (sorgular.length) await db.batch([...sorgular, surumArtir(db, konu)]);
  return sayi;
}

// ---- D1 sağlık sınaması ve düzenlenebilir kota sınırları (Sistem Durumu › D1 Veritabanı) ----
// Varsayılanlar Workers Free planıdır; panelden değiştirilen değer veritabanında saklanır ve koddakinin yerine geçer.
const D1_SINIR_VARSAYILAN = { okuma_gun: 5000000, yazma_gun: 100000, depo_toplam_bayt: 5 * 1024 ** 3, vt_bayt: 500 * 1024 ** 2 };
const D1_DESTEK_SEMASI = ["CREATE TABLE IF NOT EXISTS sistem_limitleri (anahtar TEXT PRIMARY KEY, deger INTEGER NOT NULL)", "CREATE TABLE IF NOT EXISTS sistem_saglik (id INTEGER PRIMARY KEY, zaman TEXT NOT NULL)"];

async function d1Sinirlar(db) {
  const { results } = await db.prepare("SELECT anahtar, deger FROM sistem_limitleri").all();
  return { ...D1_SINIR_VARSAYILAN, ...Object.fromEntries((results || []).filter((r) => r.anahtar in D1_SINIR_VARSAYILAN).map((r) => [r.anahtar, r.deger])) };
}

async function d1Durum(db, env) {
  await db.batch(D1_DESTEK_SEMASI.map((q) => db.prepare(q)));
  const saglik = {};
  const olc = async (ad, fn) => { const t = Date.now(); try { const ek = await fn(); saglik[ad] = { ok: true, ms: Date.now() - t, ...ek }; } catch (h) { saglik[ad] = { ok: false, ms: Date.now() - t, hata: String(h?.message || h).slice(0, 200) }; } };
  const imza = new Date().toISOString();
  let boyut = null;
  await olc("yazma", async () => { const r = await db.prepare("INSERT OR REPLACE INTO sistem_saglik (id, zaman) VALUES (1, ?)").bind(imza).run(); boyut = r.meta?.size_after ?? null; });
  await olc("okuma", async () => { const r = await db.prepare("SELECT zaman FROM sistem_saglik WHERE id = 1").first(); if (r?.zaman !== imza) throw new Error("Yazılan değer geri okunamadı."); });
  const { results: adlar } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf%' ESCAPE '\\' ORDER BY name").all();
  const tablolar = [];
  for (const { name } of adlar || []) {
    if (!/^[a-z0-9_]+$/i.test(name)) continue;
    tablolar.push({ ad: name, satir: (await db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).first()).n });
  }
  return { saglik, boyut_bayt: boyut, tablolar, sinirlar: await d1Sinirlar(db), varsayilan: D1_SINIR_VARSAYILAN, vt_id: env.D1_KIMLIK || null, zaman: imza };
}

/** Depolama Gezgini: bir tablonun satırları (yalnızca okuma, sayfalı). Tablo adı şemada doğrulanır. */
async function d1Satirlar(db, url) {
  const tablo = url.searchParams.get("tablo") || "";
  const ofset = Math.max(0, Number.parseInt(url.searchParams.get("ofset") || "0", 10) || 0);
  const var_ = /^[a-z0-9_]+$/i.test(tablo) && !tablo.startsWith("_") && (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").bind(tablo).first());
  if (!var_) throw istekHatasi("Tablo bulunamadı.", 404);
  const { results } = await db.prepare(`SELECT * FROM "${tablo}" LIMIT 20 OFFSET ?`).bind(ofset).all();
  return { satirlar: results || [] };
}

async function d1SinirKaydet(db, body) {
  await db.batch(D1_DESTEK_SEMASI.map((q) => db.prepare(q)));
  const sorgular = [];
  for (const [ad, v] of Object.entries(body || {})) {
    if (!(ad in D1_SINIR_VARSAYILAN)) continue;
    if (v === null) sorgular.push(db.prepare("DELETE FROM sistem_limitleri WHERE anahtar = ?").bind(ad));
    else if (Number.isInteger(v) && v > 0 && v <= Number.MAX_SAFE_INTEGER) sorgular.push(db.prepare("INSERT OR REPLACE INTO sistem_limitleri (anahtar, deger) VALUES (?, ?)").bind(ad, v));
    else throw istekHatasi(`Geçersiz sınır değeri: ${ad}`);
  }
  if (!sorgular.length) throw istekHatasi("Kaydedilecek sınır yok.");
  await db.batch(sorgular);
  return { basarili: true, sinirlar: await d1Sinirlar(db) };
}

async function yonlendir(request, env, url) {
  const db = d1Bul(env);
  await semayiKur(db);
  const yol = url.pathname;
  const konuDogrula = (k) => { if (!KONULAR.includes(k)) throw istekHatasi("Geçersiz 'project' değeri (izleme|okuma)."); return k; };

  if (request.method === "GET") {
    if (yol === "/alanlar") {
      const fields = await alanlariOku(db, konuDogrula(url.searchParams.get("project")));
      return { fields };
    }
    if (yol === "/liste") {
      const konu = konuDogrula(url.searchParams.get("project"));
      const q = (url.searchParams.get("q") || "").trim().toLocaleLowerCase("tr");
      let items = await listeOku(db, konu);
      // Editörde görülen = herkese görünen: şablon satırları açıklamadan ayıklanır (yedek/dışa aktarma ham metni korur).
      const adlar = (await alanlariOku(db, konu)).map((t) => t.name);
      items = items.map((it) => ({ ...it, body: notMetni(it.body, adlar, it.alanlar) }));
      const surum = (await db.prepare(`SELECT surum FROM ${konu}_surum WHERE id = 1`).first())?.surum ?? 0;
      if (q) items = items.filter((it) => [it.title, it.body, ...Object.values(it.alanlar)].join(" ").toLocaleLowerCase("tr").includes(q));
      return { count: items.length, items, surum, sutunlar: adlar };
    }
    if (yol === "/disa-aktar") {
      const bolum = url.searchParams.get("bolum") || "hepsi";
      const konular = bolum === "hepsi" ? KONULAR : [konuDogrula(bolum)];
      const paket = { bicim: "izleme-okuma-yedek", surum: 1, tarih: new Date().toISOString() };
      for (const k of konular) paket[k] = { alanTanimlari: await alanlariOku(db, k), kayitlar: await listeOku(db, k) };
      return paket;
    }
    if (yol === "/d1-durum") return await d1Durum(db, env);
    if (yol === "/d1-satirlar") return await d1Satirlar(db, url);
    if (yol === "/tani") {
      const tani = {};
      for (const k of KONULAR) tani[k] = await db.prepare(`SELECT (SELECT COUNT(*) FROM ${k}_kayitlari) AS kayit, (SELECT COUNT(*) FROM ${k}_alanlar) AS alan, (SELECT surum FROM ${k}_surum WHERE id = 1) AS surum`).first();
      return { tani };
    }
  }

  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { throw istekHatasi("Geçersiz istek gövdesi (JSON bekleniyor)."); }

    if (yol === "/d1-limit") return await d1SinirKaydet(db, body);

    if (yol === "/ice-aktar" || yol === "/ice-aktar-onizle") {
      const paket = body?.paket || body;
      if (paket?.bicim !== "izleme-okuma-yedek") throw istekHatasi("Bu dosya bir İzleme/Okuma yedeği değil.");
      const sonuc = {};
      for (const k of KONULAR) {
        if (!paket[k]) continue;
        sonuc[k] = yol === "/ice-aktar"
          ? await iceAktar(db, k, paket[k], body.kararlar?.[k], body.sutunlar?.[k], body.alanSecimi?.[k])
          : await onizle(db, k, paket[k], body.sutunlar?.[k]);
      }
      return yol === "/ice-aktar" ? { basarili: true, sayilar: sonuc } : { konular: sonuc };
    }

    const konu = konuDogrula(body?.project);
    if (yol === "/alan-ekle") return alanEkle(db, konu, body);
    if (yol === "/alan-sil") return alanSil(db, konu, body);
    const baslik = typeof body.title === "string" ? body.title.trim() : "";

    if (yol === "/kayit-ekle") {
      if (!baslik) throw istekHatasi("Başlık zorunludur.");
      const tanimlar = await alanlariOku(db, konu);
      const { degerler, sonuclar, yeniSecenekler } = alanlariDogrula(tanimlar, body.alanlar, {});
      if (!body.zorla) {
        const aday = { title: baslik, body: String(body.aciklama || ""), alanlar: degerler };
        const adlar = tanimlar.map((t) => t.name);
        const ayni = (await listeOku(db, konu)).find((m) => sade(m.title) === sade(baslik) && !farklar(m, aday, adlar).some((f) => f.alan !== "Başlık"));
        if (ayni) throw istekHatasi(`Bu kayıt birebir aynı hâliyle zaten var (#${ayni.number}).`, 409);
      }
      const [ekle] = await db.batch([
        db.prepare(`INSERT INTO ${konu}_kayitlari (baslik, aciklama, alanlar, sira) SELECT ?, ?, ?, COALESCE(MAX(sira), 0) + 1 FROM ${konu}_kayitlari RETURNING numara`).bind(baslik, String(body.aciklama || ""), JSON.stringify(degerler)),
        ...secenekSorgulari(db, konu, yeniSecenekler),
        surumArtir(db, konu),
      ]);
      return { basarili: true, issue: { number: ekle.results[0].numara, no: (await db.prepare(`SELECT COUNT(*) AS n FROM ${konu}_kayitlari WHERE numara <= ?`).bind(ekle.results[0].numara).first()).n, url: null }, alanSonuclari: sonuclar };
    }

    if (!Number.isInteger(body.number)) throw istekHatasi("Kayıt numarası ('number') zorunludur.");
    const kayit = await db.prepare(`SELECT baslik, aciklama, alanlar FROM ${konu}_kayitlari WHERE numara = ?`).bind(body.number).first();
    if (!kayit) throw istekHatasi(`#${body.number} numaralı kayıt bulunamadı.`, 404);

    if (yol === "/kayit-guncelle") {
      const tanimlar = await alanlariOku(db, konu);
      const { degerler, sonuclar, yeniSecenekler } = alanlariDogrula(tanimlar, body.alanlar, coz(kayit.alanlar, {}));
      const yeniBaslik = baslik || kayit.baslik;
      await db.batch([
        db.prepare(`UPDATE ${konu}_kayitlari SET baslik = ?, aciklama = ?, alanlar = ?, guncelleme = datetime('now') WHERE numara = ?`)
          .bind(yeniBaslik, typeof body.aciklama === "string" ? body.aciklama : kayit.aciklama, JSON.stringify(degerler), body.number),
        ...secenekSorgulari(db, konu, yeniSecenekler),
        surumArtir(db, konu),
      ]);
      return { basarili: true, issue: { number: body.number, url: null, title: yeniBaslik }, alanSonuclari: sonuclar };
    }
    if (yol === "/kayit-sil") {
      await db.batch([db.prepare(`DELETE FROM ${konu}_kayitlari WHERE numara = ?`).bind(body.number), surumArtir(db, konu)]);
      return { basarili: true };
    }
  }
  throw istekHatasi("Bilinmeyen uç nokta.", 404);
}

/* 2FA sunucuda da zorunlu: doğrulanmış uygulaması olan hesap, kodu girmeden (AAL2 olmadan) işlem yapamaz.
   Jeton bu çağrıdan önce Supabase Auth'a doğrulatılmıştır; burada yalnızca içindeki "aal" alanı okunur. */
function aal2Eksik(kullanici, jeton) {
  if (!(kullanici?.factors || []).some((f) => f.status === "verified")) return false;
  try { return JSON.parse(atob(String(jeton).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal !== "aal2"; } catch { return true; }
}

const ASIL_ISLEYICI = {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const { headers: corsHeaders, isAllowed } = corsHeadersOlustur(origin);
    if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
    if (!isAllowed && origin !== "") return jsonYanit({ message: "Erişim reddedildi: Yetkisiz Origin." }, 403, corsHeaders);
    if (!d1Bul(env)) return jsonYanit({ message: `D1 bağlantısı yok. Bu Worker'da (izleme-okuma-yonetim-worker) Settings › Bindings › D1 database, ad IZLEME_DB ekleyip Deploy et. Şu an görülen D1 bağlantıları: ${d1Adlari(env).join(", ") || "yok"}.` }, 500, corsHeaders);
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return jsonYanit({ message: "Sunucu yapılandırma hatası: Supabase ortam değişkenleri eksik." }, 500, corsHeaders);

    // 1) Supabase JWT doğrulama — github_icerik_yonetim_worker ile AYNI teknik.
    const authHeader = request.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonYanit({ message: "Bu işlem için giriş yapmalısın." }, 401, corsHeaders);
    }
    const token = authHeader.split(" ")[1];
    let userId = null;
    try {
      const userRes = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
        headers: { Authorization: `Bearer ${token}`, apikey: env.SUPABASE_SERVICE_ROLE_KEY },
      });
      if (!userRes.ok) throw new Error("Geçersiz veya süresi dolmuş oturum.");
      const userData = await userRes.json();
      if (aal2Eksik(userData, token)) return jsonYanit({ message: "İki aşamalı doğrulama kodunu girerek oturumu tamamla." }, 403, corsHeaders);
      userId = userData.id;
    } catch (err) {
      console.error("Oturum doğrulama hatası:", err);
      return jsonYanit({ message: "Oturum doğrulanamadı. Lütfen yeniden giriş yapın." }, 401, corsHeaders);
    }

    // 2) ROL KONTROLÜ — SADECE 'owner'. Dosya başındaki mimari notuna bak:
    //    bu, github_icerik_yonetim_worker'dan FARKLI ve KASITLI olarak dar
    //    bir kural — editor/manager/admin bu Worker'a hiç giremez.
    let rol = null;
    try {
      const profilRes = await fetch(`${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}&select=role`, {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY),
        },
      });
      const profilData = profilRes.ok ? await profilRes.json() : [];
      rol = profilData?.[0]?.role || null;
    } catch (_err) {
      return jsonYanit({ message: "Rol bilgisi okunamadı." }, 500, corsHeaders);
    }
    if (rol !== "owner") {
      // Yönetici: yalnızca askıda DEĞİLSE ve Yetki Ayarları › "izleme_okuma_yonetimi" (rol=admin) anahtarı AÇIKSA (migration 0108).
      let izinli = false;
      if (rol === "admin") {
        try {
          const basliklar = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY) };
          const [pr, ay] = await Promise.all([
            fetch(`${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}&select=is_suspended`, { headers: basliklar }),
            fetch(`${env.SUPABASE_URL}/rest/v1/ozellik_varsayilan_kapali?ozellik_anahtari=eq.izleme_okuma_yonetimi&rol=eq.admin&select=acik`, { headers: basliklar }),
          ]);
          const askida = pr.ok ? (await pr.json())?.[0]?.is_suspended === true : true;
          const acik = ay.ok ? (await ay.json())?.[0]?.acik === true : false;
          izinli = !askida && acik;
        } catch (_err) { izinli = false; }
      }
      if (!izinli) {
        return jsonYanit({ message: "Bu işlem Site Sahibi (ya da yetkisi açılmış Yönetici) tarafından yapılabilir." }, 403, corsHeaders);
      }
    }

    try {
      return jsonYanit(await yonlendir(request, env, new URL(request.url)), 200, { ...corsHeaders, "Cache-Control": "no-store" });
    } catch (err) {
      if (!err.status) console.error("Worker hatası:", err);
      return jsonYanit({ message: err.status ? err.message : "Veritabanı işlemi başarısız oldu." }, err.status || 500, corsHeaders);
    }
  },
};

/* ============================================================================
 * KOTA KORUMASI (migration 0088 · public.worker_anahtarlari) — Site Sahibi/yetkili yönetici bu servisi panelden
 * (Yedekleme & Verilerim › Worker anahtarları) KAPATTIYSA istek, asıl kod çalışmadan 503 ile reddedilir.
 * Durum Worker örneğinde 30 sn bellekte tutulur (en çok 30 sn'de bir 1 Supabase isteği). Okunamazsa servis AÇIK kabul
 * edilir (fail-open): bu koruma kendi başına bir kesinti sebebi olmamalı. Değerler herkese açıktır (Publishable/anon anahtar gizli değildir).
 * DÜRÜST NOT: reddedilen istek de Cloudflare'de 1 istek sayılır; kazanç CPU/alt-istektir. İstekleri kaynağında kesen
 * katman istemci kapısıdır (assets/js/core/worker-kapi.js); workers.dev'i tamamen kapatmak isteğe bağlı "sert kapatma"dır.
 * ========================================================================== */
const WK_AD = "izleme-okuma-yonetim-worker";
const WK_SB_URL = "https://eahvcirspmvntffzphye.supabase.co";
const WK_SB_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhaHZjaXJzcG12bnRmZnpwaHllIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxOTgxODMsImV4cCI6MjEwMTc3NDE4M30._f-GKSsffxFo66w3g0NJfmOWEhlsjU4Y6mlcTlcPJ2E";
const WK_TTL_MS = 30000;
let wkDurum = { t: 0, kapali: false };
async function wkKapaliMi(env) {
  if (Date.now() - wkDurum.t < WK_TTL_MS) return wkDurum.kapali;
  try {
    const kontrol = new AbortController();
    const zamanAsimi = setTimeout(() => kontrol.abort(), 1500);
    const r = await fetch(`${WK_SB_URL}/rest/v1/worker_anahtarlari?ad=eq.${WK_AD}&select=acik`, {
      headers: { apikey: env?.SUPABASE_ANON_KEY || WK_SB_ANON, ...sbYetki(env?.SUPABASE_ANON_KEY || WK_SB_ANON) },
      signal: kontrol.signal,
    });
    clearTimeout(zamanAsimi);
    if (r.ok) {
      const satirlar = await r.json();
      wkDurum = { t: Date.now(), kapali: Array.isArray(satirlar) && satirlar.length === 1 && satirlar[0].acik === false };
    } else {
      wkDurum = { t: Date.now() - WK_TTL_MS + 5000, kapali: wkDurum.kapali }; // hata: bilinen son durumla 5 sn daha dayan
    }
  } catch {
    wkDurum = { t: Date.now() - WK_TTL_MS + 5000, kapali: wkDurum.kapali };
  }
  return wkDurum.kapali;
}
const WK_IZINLI_ORIGIN = /^(https:\/\/(abdullah-eymen-asru\.(github\.io|pages\.dev))|http:\/\/localhost(:\d+)?)$/;
// GÜVENLİK: IP başına hız sınırı (en iyi çaba). Aynı IP'den dakikada WK_HIZ_LIMIT'ten
// fazla istek gelirse 429 döner; bot ve kota tüketme saldırılarının ilk savunması.
// Bellek içi tutulur (her Worker örneği için ayrı) — kalıcı/küresel sınır için
// Cloudflare "Rate Limiting Rules" kuralını panelden ayrıca açman önerilir.
const WK_HIZ_LIMIT = 120;
const WK_HIZ_PENCERE_MS = 60000;
const wkHizKayit = new Map();
function wkHizAsildiMi(istek) {
  if (istek.method === "OPTIONS") return false;
  const ip = istek.headers.get("CF-Connecting-IP") || "bilinmiyor";
  const simdi = Date.now();
  if (wkHizKayit.size > 5000) {
    for (const [k, v] of wkHizKayit) if (simdi - v.t > WK_HIZ_PENCERE_MS) wkHizKayit.delete(k);
    if (wkHizKayit.size > 5000) wkHizKayit.clear();
  }
  const k = wkHizKayit.get(ip);
  if (!k || simdi - k.t > WK_HIZ_PENCERE_MS) { wkHizKayit.set(ip, { t: simdi, n: 1 }); return false; }
  k.n += 1;
  return k.n > WK_HIZ_LIMIT;
}
// GÜVENLİK (derinlemesine savunma): iç işleyicinin döndürdüğü HER yanıta nosniff + Referrer-Policy ekler (zaten varsa dokunmaz).
// WebSocket (101) yanıtları olduğu gibi geçer; gövde akışı korunur.
function wkGuvenlikBasliklari(r) {
  if (!r || r.status === 101 || r.webSocket) return r;
  const n = new Response(r.body, r);
  if (!n.headers.has("X-Content-Type-Options")) n.headers.set("X-Content-Type-Options", "nosniff");
  if (!n.headers.has("Referrer-Policy")) n.headers.set("Referrer-Policy", "no-referrer");
  return n;
}

const kmYol = (istek) => new URL(istek.url).pathname.replace(/\/+$/, "");
async function kmAlan(istek) {
  return istek.method === "POST" && kmYol(istek) !== "/ice-aktar-onizle" ? "yonetim" : null;
}
// KİLİT MODU (migration 0203): yazma isteklerinde Supabase'e "bu kullanıcı için kilitli mi?" diye sorulur.
// Site Sahibi hiçbir zaman engellenmez. İşlev yoksa/ulaşılamazsa istek normal yetki denetimine bırakılır.
async function kmEngelli(istek, env) {
  const auth = istek.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const alan = await kmAlan(istek);
  if (!alan) return false;
  try {
    const anahtar = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY;
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/kilit_engeli`, {
      method: "POST",
      headers: { apikey: anahtar, Authorization: auth, "Content-Type": "application/json" },
      body: JSON.stringify({ p_alan: alan }),
    });
    return r.ok && (await r.json()) === true;
  } catch {
    return false;
  }
}
export default {
  async fetch(istek, env, ctx) {
    if (wkHizAsildiMi(istek)) {
      const origin = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ error: "Çok fazla istek gönderdin. Bir dakika bekleyip tekrar dene." }), {
        status: 429,
        headers: {
          "Content-Type": "application/json",
          "Retry-After": "60",
          "Cache-Control": "no-store",
          ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
        },
      });
    }
    // GET /saglik: gizli değer DÖNDÜRMEZ (yalnızca Secret'ın tanımlı olup olmadığı: true/false). Sistem Durumu sınaması için; kapalı Worker'da bile yanıt verir (kapali alanı).
    if (istek.method === "GET" && new URL(istek.url).pathname.replace(/\/+$/, "") === "/saglik") {
      const origin = istek.headers.get("Origin") || "";
      const secretlar = {};
      for (const ad of ['IZLEME_DB', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) secretlar[ad] = ad === 'IZLEME_DB' ? !!d1Bul(env) : !!env[ad];
      return new Response(JSON.stringify({ ok: true, ad: "izleme-okuma-yonetim-worker", kapali: await wkKapaliMi(env), secretlar, d1_baglantilari: d1Adlari(env) }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}) },
      });
    }
    if (istek.method !== "OPTIONS" && (await wkKapaliMi(env))) {
      const origin = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ error: "Bu servis geçici olarak kapatıldı.", kapali: true }), {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "Retry-After": "300",
          "Cache-Control": "no-store",
          ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
        },
      });
    }
    if (await kmEngelli(istek, env)) {
      const o = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ error: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", message: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", code: "42501", kilit: true }), {
        status: 503,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(/^(https:\/\/abdullah-eymen-asru\.(github\.io|pages\.dev)|http:\/\/localhost(:\d+)?)$/.test(o) ? { "Access-Control-Allow-Origin": o, Vary: "Origin" } : {}) },
      });
    }
    return wkGuvenlikBasliklari(await ASIL_ISLEYICI.fetch(istek, env, ctx));
  },
};
