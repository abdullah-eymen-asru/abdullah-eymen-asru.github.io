/**
 * assets/js/gundem/depo.js — Gündem 360 · KULLANICI VERİSİ (Supabase: public.gundem_kullanici, kullanıcı başına TEK satır)
 * ---------------------------------------------------------------------------------------------------------------------
 * Tarayıcıda HİÇBİR ŞEY saklanmaz (IndexedDB/localStorage/sessionStorage/çerez yok): tercihler, özel kaynaklar, okundu işaretleri ve
 * okuma listesi veritabanındadır. Haber içeriği DEĞİL, yalnızca küçük künyeler tutulur (satır boyutu veritabanı kısıtıyla sınırlı):
 *   tercih          { secili:[kaynakId], sekme, aralik, gorunum, bolge, gizle }
 *   ozel_kaynaklar  [{ id, ad, rss, site, dil }]                         (en çok 40)
 *   okunanlar       [{ h, b, k, z }]  h=bağlantı özeti · b=başlık · k=kaynak · z=okunma zamanı (dk)   (en çok 500, 90 gün)
 *   yer_imleri      [{ h, b, u, k, s, z }]  u=adres · s=kaynak adı                                    (en çok 200)
 * Yazma: değişen sütun ~1,2 sn sonra tek upsert ile gönderilir; sekme gizlenince/kapanınca hemen gönderilir.
 * Silme: tek tek ya da toplu (arayüzde "Verilerim"); hesap silinince satır zincirleme silinir. Yedeğe dahildir (0176).
 */
export const OKUNAN_AZAMI = 500;
export const OKUNAN_GUN = 90;
export const YERIMI_AZAMI = 200;
export const OZEL_AZAMI = 40;

const dk = () => Math.floor(Date.now() / 60000);
const kes = (m, n) => String(m ?? "").slice(0, n);

export async function depoAc(supabase, uid) {
  const durum = { tercih: {}, ozel: [], okunan: [], yerimi: [], hata: null, kayitli: true };
  const bekleyen = new Set();
  let zaman = null, yazanVar = false;

  /* ---- yükleme ---- */
  try {
    const { data, error } = await supabase.from("gundem_kullanici").select("tercih, ozel_kaynaklar, okunanlar, yer_imleri").eq("user_id", uid).maybeSingle();
    if (error) throw error;
    if (data) {
      durum.tercih = data.tercih && typeof data.tercih === "object" ? data.tercih : {};
      durum.ozel = Array.isArray(data.ozel_kaynaklar) ? data.ozel_kaynaklar : [];
      durum.okunan = Array.isArray(data.okunanlar) ? data.okunanlar : [];
      durum.yerimi = Array.isArray(data.yer_imleri) ? data.yer_imleri : [];
    }
  } catch (h) {
    durum.kayitli = false;
    durum.hata = /relation .*gundem_kullanici|does not exist|42P01|PGRST205/i.test(String(h?.message || h) + String(h?.code || ""))
      ? "Veritabanı tablosu yok: Supabase'de 0176_gundem_kullanici_verisi_ve_yedek.sql migration'ını çalıştır. Şimdilik değişiklikler kaydedilmez."
      : `Kayıtlı veriler okunamadı: ${String(h?.message || h).slice(0, 140)}`;
  }

  const okunanSet = new Set(durum.okunan.map((o) => o.h));
  const yerimiSet = new Set(durum.yerimi.map((o) => o.h));

  /* ---- yazma ---- */
  const SUTUN = { tercih: () => durum.tercih, ozel_kaynaklar: () => durum.ozel, okunanlar: () => durum.okunan, yer_imleri: () => durum.yerimi };
  async function bosalt() {
    clearTimeout(zaman); zaman = null;
    if (!durum.kayitli || !bekleyen.size || yazanVar) return;
    yazanVar = true;
    const sutunlar = [...bekleyen]; bekleyen.clear();
    const govde = { user_id: uid, guncelleme: new Date().toISOString() };
    for (const s of sutunlar) govde[s] = SUTUN[s]();
    try {
      const { error } = await supabase.from("gundem_kullanici").upsert(govde, { onConflict: "user_id" });
      if (error) throw error;
      durum.hata = null;
    } catch (h) {
      for (const s of sutunlar) bekleyen.add(s);     // bir sonraki denemede yeniden gönderilir
      durum.hata = `Kaydedilemedi: ${String(h?.message || h).slice(0, 140)}`;
    } finally { yazanVar = false; if (bekleyen.size && !zaman) zaman = setTimeout(bosalt, 5000); }
  }
  function planla(sutun) { bekleyen.add(sutun); clearTimeout(zaman); zaman = setTimeout(bosalt, 1200); }
  const gorunurluk = () => { if (document.visibilityState === "hidden") bosalt(); };
  document.addEventListener("visibilitychange", gorunurluk);
  window.addEventListener("pagehide", bosalt);

  /* ---- erişim ---- */
  function okunanBudaya() {
    const sinir = dk() - OKUNAN_GUN * 1440;
    durum.okunan = durum.okunan.filter((o) => o.z >= sinir).sort((a, b) => b.z - a.z).slice(0, OKUNAN_AZAMI);
    okunanSet.clear(); for (const o of durum.okunan) okunanSet.add(o.h);
  }
  okunanBudaya();

  return {
    durum,
    get tercih() { return durum.tercih; },
    tercihYaz(parca) { durum.tercih = { ...durum.tercih, ...parca }; planla("tercih"); },

    get ozel() { return durum.ozel; },
    ozelYaz(liste) { durum.ozel = liste.slice(0, OZEL_AZAMI).map((k) => ({ id: kes(k.id, 64), ad: kes(k.ad, 60), rss: k.rss ? kes(k.rss, 400) : null, site: kes(k.site, 120), dil: kes(k.dil || "en", 5) })); planla("ozel_kaynaklar"); },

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
    okunanlariSil(h = null) { if (h) { durum.okunan = durum.okunan.filter((o) => o.h !== h); okunanSet.delete(h); } else { durum.okunan = []; okunanSet.clear(); } planla("okunanlar"); },

    get yerimleri() { return durum.yerimi; },
    yerimiMi: (h) => yerimiSet.has(h),
    /** @returns {boolean} false = sınır dolu, eklenmedi */
    yerimiAyarla(h, oge, ekle) {
      if (ekle) {
        if (yerimiSet.has(h)) return true;
        if (durum.yerimi.length >= YERIMI_AZAMI) return false;
        durum.yerimi.unshift({ h, b: kes(oge.baslik, 140), u: kes(oge.link, 400), k: kes(oge.kaynakId, 24), s: kes(oge.kaynakAd, 50), z: dk() });
        yerimiSet.add(h);
      } else { durum.yerimi = durum.yerimi.filter((o) => o.h !== h); yerimiSet.delete(h); }
      planla("yer_imleri");
      return true;
    },
    yerimleriniSil(h = null) { if (h) { durum.yerimi = durum.yerimi.filter((o) => o.h !== h); yerimiSet.delete(h); } else { durum.yerimi = []; yerimiSet.clear(); } planla("yer_imleri"); },

    /** Tüm Gündem 360 verisini (satırı) siler. */
    async hepsiniSil() {
      clearTimeout(zaman); bekleyen.clear();
      durum.tercih = {}; durum.ozel = []; durum.okunan = []; durum.yerimi = []; okunanSet.clear(); yerimiSet.clear();
      if (!durum.kayitli) return;
      const { error } = await supabase.from("gundem_kullanici").delete().eq("user_id", uid);
      if (error) throw error;
    },
    bosalt,
    kapat() { document.removeEventListener("visibilitychange", gorunurluk); window.removeEventListener("pagehide", bosalt); return bosalt(); },
  };
}
