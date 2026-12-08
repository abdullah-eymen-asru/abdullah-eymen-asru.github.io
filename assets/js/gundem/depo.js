/**
 * assets/js/gundem/depo.js — Gündem 360: TARAYICI DEPOSU (Katman 1 önbellek + kişisel veriler). Sunucuya HİÇBİR şey yazılmaz.
 * • IndexedDB (kullanıcıya özel veritabanı): akis (kaynak başına çekilmiş öğeler + TTL), okundu, yerimi (okuma listesi).
 * • localStorage: tercihler (seçili kaynaklar, özel kaynaklar, sekme/aralık) ve CORS keşif notları.
 * • IndexedDB yoksa/engellenmişse (gizli sekme vb.) aynı arayüz bellek + localStorage ile çalışır; hata ASLA arayüzü bozmaz.
 * Anahtarlar kullanıcı kimliğine (uid) bağlıdır: ortak bilgisayarda bir kullanıcının listesi diğerine görünmez.
 */

const SURUM = 1;
const AKIS_OMRU_MS = 3 * 24 * 3600 * 1000;       // akış kayıtları en çok 3 gün tutulur (TTL ayrıca okuma anında denetlenir)
const OKUNDU_AZAMI = 5000;
const YERIMI_AZAMI = 400;

const guvenli = (fn, yedek) => { try { return fn(); } catch { return yedek; } };
const lsOku = (k, yedek) => guvenli(() => { const v = localStorage.getItem(k); return v == null ? yedek : JSON.parse(v); }, yedek);
const lsYaz = (k, v) => guvenli(() => localStorage.setItem(k, JSON.stringify(v)));

function idbAc(ad) {
  return new Promise((coz, red) => {
    if (typeof indexedDB === "undefined") return red(new Error("indexedDB yok"));
    let ist;
    try { ist = indexedDB.open(ad, SURUM); } catch (h) { return red(h); }
    ist.onupgradeneeded = () => {
      const db = ist.result;
      if (!db.objectStoreNames.contains("akis")) db.createObjectStore("akis", { keyPath: "k" });
      if (!db.objectStoreNames.contains("okundu")) db.createObjectStore("okundu", { keyPath: "id" });
      if (!db.objectStoreNames.contains("yerimi")) db.createObjectStore("yerimi", { keyPath: "id" });
    };
    ist.onsuccess = () => coz(ist.result);
    ist.onerror = () => red(ist.error || new Error("indexedDB açılamadı"));
    ist.onblocked = () => red(new Error("indexedDB engellendi"));
  });
}
const istek = (r) => new Promise((coz, red) => { r.onsuccess = () => coz(r.result); r.onerror = () => red(r.error); });

/** localStorage/bellek yedeği (IndexedDB yokken). */
function yedekMagaza(oneki, depoAdi) {
  const anahtar = `${oneki}:${depoAdi}`;
  const bellek = new Map(Object.entries(lsOku(anahtar, {})));
  const kaydet = () => lsYaz(anahtar, Object.fromEntries(bellek));
  const kp = depoAdi === "akis" ? "k" : "id";
  return {
    async al(k) { return bellek.get(k) || null; },
    async koy(kayit) { bellek.set(kayit[kp], kayit); if (depoAdi !== "akis") kaydet(); },       // akış kayıtları yalnızca bellekte (kota)
    async sil(k) { bellek.delete(k); if (depoAdi !== "akis") kaydet(); },
    async hepsi() { return [...bellek.values()]; },
    async temizle() { bellek.clear(); kaydet(); },
  };
}

function idbMagaza(db, depoAdi) {
  const tx = (mod) => db.transaction(depoAdi, mod).objectStore(depoAdi);
  return {
    al: (k) => istek(tx("readonly").get(k)).then((v) => v || null),
    koy: (kayit) => istek(tx("readwrite").put(kayit)),
    sil: (k) => istek(tx("readwrite").delete(k)),
    hepsi: () => istek(tx("readonly").getAll()),
    temizle: () => istek(tx("readwrite").clear()),
  };
}

/**
 * @param {string} uid Supabase kullanıcı kimliği
 */
export async function depoAc(uid) {
  const oneki = `g360:${String(uid || "anon").slice(0, 40)}`;
  let magazalar, kalici = true;
  try {
    const db = await idbAc(`gundem360-${String(uid || "anon").slice(0, 40)}`);
    magazalar = { akis: idbMagaza(db, "akis"), okundu: idbMagaza(db, "okundu"), yerimi: idbMagaza(db, "yerimi") };
  } catch {
    kalici = false;
    magazalar = { akis: yedekMagaza(oneki, "akis"), okundu: yedekMagaza(oneki, "okundu"), yerimi: yedekMagaza(oneki, "yerimi") };
  }
  const sar = (fn, yedek) => fn().catch(() => yedek);   // hiçbir depo hatası dışarı sızmaz

  const okunduKume = new Set((await sar(() => magazalar.okundu.hepsi(), [])).map((x) => x.id));
  const yerimiHaritasi = new Map((await sar(() => magazalar.yerimi.hepsi(), [])).map((x) => [x.id, x]));

  // Eski akış kayıtlarını temizle (arka planda; hata yok sayılır)
  sar(async () => {
    const simdi = Date.now();
    for (const k of await magazalar.akis.hepsi()) if (simdi - (k.t || 0) > AKIS_OMRU_MS) await magazalar.akis.sil(k.k);
  }, null);

  return {
    kalici,
    /* ---- Katman 1: akış önbelleği ---- */
    akisOku: (kaynakId) => sar(() => magazalar.akis.al(kaynakId), null),
    akisYaz: (kayit) => sar(() => magazalar.akis.koy(kayit), null),
    akisTemizle: () => sar(() => magazalar.akis.temizle(), null),
    /* ---- okundu ---- */
    okunduMu: (id) => okunduKume.has(id),
    okunduAyarla(id, deger) {
      if (deger) { okunduKume.add(id); sar(() => magazalar.okundu.koy({ id, t: Date.now() }), null); }
      else { okunduKume.delete(id); sar(() => magazalar.okundu.sil(id), null); }
      if (okunduKume.size > OKUNDU_AZAMI + 1000) this._okunduBudamaYap();
    },
    async _okunduBudamaYap() {
      const tum = await sar(() => magazalar.okundu.hepsi(), []);
      tum.sort((a, b) => (a.t || 0) - (b.t || 0));
      for (const x of tum.slice(0, Math.max(0, tum.length - OKUNDU_AZAMI))) { okunduKume.delete(x.id); await sar(() => magazalar.okundu.sil(x.id), null); }
    },
    okunduSayisi: () => okunduKume.size,
    /* ---- okuma listesi (yer imi): öğenin kendisi saklanır (kaynak akıştan düşse de listede kalır) ---- */
    yerimiMi: (id) => yerimiHaritasi.has(id),
    yerimleri: () => [...yerimiHaritasi.values()].sort((a, b) => (b.eklendi || 0) - (a.eklendi || 0)),
    yerimiAyarla(oge, deger) {
      if (deger) {
        if (yerimiHaritasi.size >= YERIMI_AZAMI) return false;
        const kayit = { id: oge.id, baslik: oge.baslik, link: oge.link, ozet: oge.ozet, tarih: oge.tarih, kaynakId: oge.kaynakId, kaynakAd: oge.kaynakAd, bolge: oge.bolge, kat: oge.kat, dk: oge.dk, kesin: oge.kesin, eklendi: Date.now() };
        yerimiHaritasi.set(oge.id, kayit); sar(() => magazalar.yerimi.koy(kayit), null);
      } else { yerimiHaritasi.delete(oge.id); sar(() => magazalar.yerimi.sil(oge.id), null); }
      return true;
    },
    yerimiAzami: YERIMI_AZAMI,
    /* ---- tercihler (localStorage) ---- */
    tercihOku: (varsayilan) => ({ ...varsayilan, ...lsOku(`${oneki}:tercih`, {}) }),
    tercihYaz: (t) => lsYaz(`${oneki}:tercih`, t),
    corsOku: () => lsOku(`${oneki}:cors`, {}),
    corsYaz: (h) => lsYaz(`${oneki}:cors`, h),
    /* ---- tam temizlik (kullanıcı isterse) ---- */
    async hepsiniSil() {
      okunduKume.clear(); yerimiHaritasi.clear();
      await Promise.all([sar(() => magazalar.akis.temizle(), null), sar(() => magazalar.okundu.temizle(), null), sar(() => magazalar.yerimi.temizle(), null)]);
      guvenli(() => { localStorage.removeItem(`${oneki}:tercih`); localStorage.removeItem(`${oneki}:cors`); });
    },
  };
}
