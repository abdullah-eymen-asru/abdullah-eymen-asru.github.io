/**
 * assets/js/gundem/depo.js — Gündem 360 · KULLANICI VERİSİ (Cloudflare D1 `icerik`, veri-api-worker üzerinden)
 * ---------------------------------------------------------------------------------------------------------------------
 * Tarayıcıda HİÇBİR ŞEY saklanmaz (IndexedDB/localStorage/sessionStorage/çerez yok). Veriler veritabanındadır:
 *   gundem_ogeler · gundem_tercih  tercih · özel kaynaklar · okunanlar · yer imleri (küçük künyeler; haber içeriği değil)
 *   gundem_akis                    SON ÇEKİM kopyası → başka cihazdan girince Worker kotası harcanmadan gösterilir
 * Eski Supabase kayıtları ilk erişimde Worker tarafından bir kez kopyalanır.
 * KOTA: site sahibi genel veya kullanıcı bazlı kota koyabilir / kaydetmeyi kapatabilir (migration 0177). Kurallar Supabase'te durur,
 * Worker uygular; bu modül gundem_kotam() ile etkin kuralı okuyup arayüzü ona uydurur (0 = sınırsız).
 * Silme: süre içinde (varsayılan 5 dk) geri alınabilir.
 * Yazma: değişen liste ~1,2 sn sonra tek istekte; sekme gizlenince hemen. Yedeğe dahildir (son çekim kopyası hariç).
 */
import { gundemIstek } from "../core/gundem-d1.js";

const dk = () => Math.floor(Date.now() / 60000);
const kes = (m, n) => String(m ?? "").slice(0, n);
const SAGLAM_TAVAN = 100000;                 // 0 (sınırsız) iken bile tek bir dizinin makul teknik üst sınırı (tarayıcı belleği)
const KURAL_HATASI = /GUNDEM_KAYIT_KAPALI|GUNDEM_KOTA/;

export async function depoAc(supabase, uid) {
  const durum = { tercih: {}, ozel: [], okunan: [], yerimi: [], hata: null, kayitli: true, kota: { sahip: false, kayit_acik: true, okunan_azami: 0, yerimi_azami: 0, ozel_azami: 0, okunan_gun: 0, geri_al_dk: 5 }, kotaBilinmiyor: false, salt: false };
  const bekleyen = new Set();
  let zaman = null, yazanVar = false;

  /* ---- yükleme ---- */
  async function yukle() {
    try {
      const data = await gundemIstek("/gundem/oku", {});
      durum.tercih = data?.tercih && typeof data.tercih === "object" ? data.tercih : {};
      durum.ozel = Array.isArray(data?.ozel_kaynaklar) ? data.ozel_kaynaklar : [];
      durum.okunan = Array.isArray(data?.okunanlar) ? data.okunanlar : [];
      durum.yerimi = Array.isArray(data?.yer_imleri) ? data.yer_imleri : [];
    } catch (h) {
      durum.kayitli = false;
      durum.hata = `Kayıtlı veriler okunamadı (değişiklikler kaydedilmeyecek): ${String(h?.message || h).slice(0, 140)}`;
    }
  }
  async function kotaYukle() {
    try {
      const { data, error } = await supabase.rpc("gundem_kotam");
      if (error) throw error;
      if (data && typeof data === "object") { durum.kota = { ...durum.kota, ...data }; durum.kotaBilinmiyor = false; }
    } catch { durum.kotaBilinmiyor = true; }   // 0177 henüz çalışmadıysa: sınırsız, kural yok
  }
  await yukle();
  await kotaYukle();

  const okunanSet = new Set(), yerimiSet = new Set();
  const kumeleriKur = () => { okunanSet.clear(); for (const o of durum.okunan) okunanSet.add(o.h); yerimiSet.clear(); for (const o of durum.yerimi) yerimiSet.add(o.h); };

  /* ---- yazma ---- */
  const SUTUN = { tercih: () => durum.tercih, ozel_kaynaklar: () => durum.ozel, okunanlar: () => durum.okunan, yer_imleri: () => durum.yerimi };
  async function bosalt() {
    clearTimeout(zaman); zaman = null;
    if (!durum.kayitli || durum.salt || !bekleyen.size || yazanVar) return;
    yazanVar = true;
    const sutunlar = [...bekleyen]; bekleyen.clear();
    const govde = {};
    for (const s of sutunlar) govde[s] = SUTUN[s]();
    try {
      await gundemIstek("/gundem/yaz", govde);
      durum.hata = null;
    } catch (h) {
      const m = String(h?.message || h);
      if (KURAL_HATASI.test(m)) {                    // site sahibinin kuralı: yeniden denemek anlamsız
        durum.hata = m.replace(/^.*?(GUNDEM_KAYIT_KAPALI|GUNDEM_KOTA):\s*/, "").slice(0, 200);
        if (/GUNDEM_KAYIT_KAPALI/.test(m)) durum.salt = true;
      } else {
        for (const s of sutunlar) bekleyen.add(s);    // bir sonraki denemede yeniden gönderilir
        durum.hata = `Kaydedilemedi: ${m.slice(0, 140)}`;
      }
    } finally { yazanVar = false; if (bekleyen.size && !zaman && !durum.salt) zaman = setTimeout(bosalt, 5000); }
  }
  function planla(sutun) { bekleyen.add(sutun); clearTimeout(zaman); zaman = setTimeout(bosalt, 1200); }
  const gorunurluk = () => { if (document.visibilityState === "hidden") bosalt(); };
  document.addEventListener("visibilitychange", gorunurluk);
  window.addEventListener("pagehide", bosalt);

  /* ---- kota yardımcıları ---- */
  const tavan = (n) => (n > 0 ? n : SAGLAM_TAVAN);
  function okunanBudaya() {
    const gun = durum.kota.okunan_gun | 0;
    if (gun > 0) { const sinir = dk() - gun * 1440; durum.okunan = durum.okunan.filter((o) => o.z >= sinir); }
    durum.okunan.sort((a, b) => b.z - a.z);
    const t = tavan(durum.kota.okunan_azami | 0);
    if (durum.okunan.length > t) durum.okunan = durum.okunan.slice(0, t);   // en eskiler düşer (kota kadar kayan pencere)
    kumeleriKur();
  }
  kumeleriKur();
  okunanBudaya();

  const bosHal = (kapsam) => {
    if (kapsam === "okunanlar" || kapsam === "tumu") durum.okunan = [];
    if (kapsam === "yer_imleri" || kapsam === "tumu") durum.yerimi = [];
    if (kapsam === "ozel_kaynaklar" || kapsam === "tumu") durum.ozel = [];
    if (kapsam === "tercih" || kapsam === "tumu") durum.tercih = {};
    kumeleriKur();
  };

  return {
    durum,
    get kota() { return durum.kota; },
    get tercih() { return durum.tercih; },
    tercihYaz(parca) { durum.tercih = { ...durum.tercih, ...parca }; planla("tercih"); },

    get ozel() { return durum.ozel; },
    ozelYaz(liste) {
      const t = tavan(durum.kota.ozel_azami | 0);
      durum.ozel = liste.slice(0, t).map((k) => ({ id: kes(k.id, 64), ad: kes(k.ad, 60), rss: k.rss ? kes(k.rss, 400) : null, site: kes(k.site, 120), dil: kes(k.dil || "en", 5) }));
      planla("ozel_kaynaklar");
    },
    /** Yeni özel kaynak eklenebilir mi? (kota doluysa false) */
    ozelEklenebilir() { const q = durum.kota.ozel_azami | 0; return q === 0 || durum.ozel.length < q; },

    get okunanlar() { return durum.okunan; },
    okunduMu: (h) => okunanSet.has(h),
    okunduAyarla(h, baslik, kaynakId, okundu) {
      if (okundu) {
        if (okunanSet.has(h)) return;
        durum.okunan.unshift({ h, b: kes(baslik, 100), k: kes(kaynakId, 24), z: dk() });
        okunanBudaya();
      } else { durum.okunan = durum.okunan.filter((o) => o.h !== h); okunanSet.delete(h); }
      planla("okunanlar");
    },
    okunanlariSil(h) { durum.okunan = durum.okunan.filter((o) => o.h !== h); okunanSet.delete(h); planla("okunanlar"); },

    get yerimleri() { return durum.yerimi; },
    yerimiMi: (h) => yerimiSet.has(h),
    /** @returns {boolean} false = kota dolu, eklenmedi */
    yerimiAyarla(h, oge, ekle) {
      if (ekle) {
        if (yerimiSet.has(h)) return true;
        const q = durum.kota.yerimi_azami | 0;
        if ((q > 0 && durum.yerimi.length >= q) || durum.yerimi.length >= SAGLAM_TAVAN) return false;
        durum.yerimi.unshift({ h, b: kes(oge.baslik, 140), u: kes(oge.link, 400), k: kes(oge.kaynakId, 24), s: kes(oge.kaynakAd, 50), z: dk() });
        yerimiSet.add(h);
      } else { durum.yerimi = durum.yerimi.filter((o) => o.h !== h); yerimiSet.delete(h); }
      planla("yer_imleri");
      return true;
    },
    yerimleriniSil(h) { durum.yerimi = durum.yerimi.filter((o) => o.h !== h); yerimiSet.delete(h); planla("yer_imleri"); },

    /**
     * TOPLU silme (anlık kopya alınır → geri alınabilir). kapsam: okunanlar | yer_imleri | ozel_kaynaklar | tercih | tumu.
     * @returns {Promise<number|null>} geri alma kimliği
     */
    async sil(kapsam) {
      clearTimeout(zaman); bekleyen.clear();
      await bosalt();                                  // varsa bekleyen yazımı önce gönder: anlık kopya güncel olsun
      if (!durum.kayitli) { bosHal(kapsam); return null; }
      const data = await gundemIstek("/gundem/sil", { kapsam });
      bosHal(kapsam);
      return data?.id ?? null;
    },
    async geriAl(id) {
      await gundemIstek("/gundem/geri-al", { id });
      await yukle(); okunanBudaya();
    },
    /** Kendi geri alınabilir silmelerim (site sahibi için hepsi). */
    async silinenler() {
      const data = await gundemIstek("/gundem/silinenler", {});
      return Array.isArray(data?.liste) ? data.liste : [];
    },
    async kotaYenile() { await kotaYukle(); okunanBudaya(); return durum.kota; },

    /* ---- son çekim kopyası (cihazlar arası) ---- */
    async akisOku() {
      try {
        const data = await gundemIstek("/gundem/akis-oku", {});
        return data?.kaynaklar ? { sonCekim: Number(data.sonCekim) || 0, kaynaklar: data.kaynaklar } : null;
      } catch { return null; }                         // okunamazsa: kopya yok, her cihaz kendi çeker
    },
    async akisYaz(sonCekim, kaynaklar) {
      try {
        await gundemIstek("/gundem/akis-yaz", { sonCekim, kaynaklar });
        return true;
      } catch { return false; }
    },

    bosalt,
    /** Kaydedilmemiş (ya da yazılmakta olan) değişiklik var mı? */
    get bekliyor() { return bekleyen.size > 0 || yazanVar; },
    /** "Kaydet" düğmesi: bekleyen yazmayı hemen yapar; {ok, hata} döner. */
    async hemenKaydet() {
      for (let i = 0; i < 40 && yazanVar; i++) await new Promise((c) => setTimeout(c, 100));
      await bosalt();
      for (let i = 0; i < 40 && yazanVar; i++) await new Promise((c) => setTimeout(c, 100));
      return { ok: !bekleyen.size && !durum.hata, hata: durum.hata || null };
    },
    kapat() { document.removeEventListener("visibilitychange", gorunurluk); window.removeEventListener("pagehide", bosalt); return bosalt(); },
  };
}
