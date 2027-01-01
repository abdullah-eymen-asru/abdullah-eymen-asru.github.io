/**
 * assets/js/sistem-yedek/gundem-yonetim.js — "Gündem 360 kullanıcı verileri" yönetim kartı (YALNIZCA Site Sahibi; Sistem Yedeği › Depolama Durumu)
 * -----------------------------------------------------------------------------------------------------------------------
 *   • Genel kural: kaydetme açık/kapalı, okundu/okuma listesi/özel kaynak kotası (0 = sınırsız), okundu saklama günü, geri alma süresi.
 *   • TEK HESAP LİSTESİ (8. tur): TÜM hesaplar (verisi olsun olmasın) tek listede, tek arama kutusuyla. Her hesabın satırında: bugünkü çekim/kalan hak,
 *     veri özeti, erişim (rol ayarını izle / özel izinle aç / kapat), günlük çekim hakkı (boş = genel kural), gelişmiş kota/not ve "Verileri yönet" (silme).
 *   • Sayı alanları yalnızca rakam kabul eder (boş = genel/sınırsız); not gibi metin alanları serbesttir.
 *   • Silme: kullanıcının okundu / okuma listesi / özel kaynak / tercih / tüm verisini siler. Silmeler geri alma süresi (varsayılan 5 dk) içinde
 *     "Geri alınabilir silmeler" listesinden eski haline getirilebilir (hatalı silmeye karşı).
 * Kurallar veritabanında (tetikleyici) uygulanır — migration 0177. Liste kendi içinde kayar; arama vardır. innerHTML YOK, inline stil YOK.
 */
import { uyeKodu, uyeEtiketi } from "../core/uye-kimlik.js";
import { supabase } from "../core/supabase-client.js";
import { gundemIstek } from "../core/gundem-d1.js";
import { el, dugme, hataMetni } from "./ortak.js";

const KB = (n) => (Number(n) >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(Number(n || 0) / 1024))} KB`);
const sinir = (n) => (n > 0 ? String(n) : "sınırsız");
const sure = (sn) => `${Math.floor(sn / 60)}:${String(sn % 60).padStart(2, "0")}`;
const KAPSAMLAR = [["okunanlar", "Okundu işaretleri"], ["yer_imleri", "Okuma listesi"], ["ozel_kaynaklar", "Özel kaynaklar"], ["tercih", "Tercihler"], ["tumu", "Tüm Gündem 360 verisi"]];

const KB_ = KB;
const rakam = (g) => g.addEventListener("input", () => { const t = g.value.replace(/\D+/g, ""); if (t !== g.value) g.value = t; });
/** Yalnızca rakam kabul eden alan (boş olabilir). */
const sayiGirdi = (deger, ipucu = "") => {
  const g = el("input", { type: "text", inputmode: "numeric", pattern: "[0-9]*", autocomplete: "off", class: "sy-girdi sy-gy-sayi" });
  g.value = deger == null ? "" : String(deger); if (ipucu) g.placeholder = ipucu; rakam(g); return g;
};
/** Boş → bosDeger; aksi halde sıfır ya da pozitif tam sayı. */
const sayiOku = (g, bosDeger = 0) => { const v = g.value.trim(); return v === "" ? bosDeger : Math.trunc(Number(v)); };

export function gundemYonetimKarti() {
  const govde = el("div", {}, el("p", { class: "muted", text: "Okunuyor…" }));
  const rozet = el("span", { class: "muted sy-wk-sayac", text: "" });
  const kapsayici = el("details", { class: "sy-wk-kapsayici" }, el("summary", { class: "sy-wk-ozet" }, el("h3", { text: "👥 Gündem 360 kullanıcı verileri" }), rozet), govde);
  const kart = el("article", { class: "sy-kart sy-kota sy-wk-kart sy-gy-kart" }, kapsayici);
  let ozet = null, kotaListe = null, kotaHata = "", ara = "", mesaj = "", silinenler = [], sayac = null;

  /** "Listeyi yenile" = her şeyi yeniden oku: özet + silinenler + TÜM hesapların güncel günlük kullanımı. */
  async function yukle() {
    try {
      // Kurallar Supabase'te, veri sayıları D1'de: ikisi birleştirilir.
      const [o, d, s] = await Promise.all([supabase.rpc("gundem_yonetim_ozet"), gundemIstek("/gundem/ozet"), gundemIstek("/gundem/silinenler")]);
      if (o.error) throw o.error;
      const veri = new Map((d.kullanicilar || []).map((u) => [u.id, u]));
      const bos = { okunan: 0, yerimi: 0, ozel: 0, bayt: 0, guncelleme: null };
      const kurallilar = (o.data.kullanicilar || []).map((u) => ({ ...u, ...bos, ...veri.get(u.id) }));
      const bilinen = new Set(kurallilar.map((u) => u.id));
      ozet = { ...o.data, toplam: d.toplam, kullanicilar: [...kurallilar, ...[...veri.values()].filter((u) => !bilinen.has(u.id))] };
      silinenler = Array.isArray(s.liste) ? s.liste : [];
      await kotaYukle();
      ciz();
    } catch (h) {
      govde.replaceChildren(el("p", { class: "auth-message error", text: `Okunamadı: ${hataMetni(h)}. Migration 0177'nin çalıştığından, veri-api-worker'ın güncel olduğundan ve site sahibi olarak girdiğinden emin ol.` }));
      rozet.textContent = "okunamadı";
    }
  }
  /** Tüm hesaplar (0180): veri olsun olmasın HERKES listelenir. */
  async function kotaYukle() {
    try {
      const { data, error } = await supabase.rpc("gundem_gunluk_kota_listesi", { p_q: null });
      if (error) throw error;
      kotaListe = data && Array.isArray(data.kullanicilar) ? data : null; kotaHata = kotaListe ? "" : "Hesap listesi boş döndü.";
    } catch (h) { kotaListe = null; kotaHata = `Tüm hesaplar okunamadı (${hataMetni(h)}). Yalnızca verisi olan hesaplar gösteriliyor; migration 0180'i çalıştır.`; }
  }
  const dene = async (is, tamam) => {
    try { await is(); mesaj = tamam; } catch (h) { mesaj = `Hata: ${hataMetni(h)}`; }
    await yukle();
  };
  const genelGunluk = () => Number(kotaListe?.genel ?? ozet?.kota?.gunluk_istek) || 0;
  const etiket = (ad, g, ipucu) => el("label", { class: "sy-gy-alan" }, el("span", { class: "sy-gy-etiket", text: ad }), g, ipucu ? el("small", { class: "muted", text: ipucu }) : null);

  /** Tüm hesaplar tek biçimde: kimlik + erişim + günlük kullanım + veri özeti (+ kural). */
  function hesaplar() {
    const veri = new Map((ozet?.kullanicilar || []).map((u) => [u.id, u]));
    const kaynak = kotaListe ? kotaListe.kullanicilar : (ozet?.kullanicilar || []);
    return kaynak.map((u) => {
      const v = veri.get(u.id) || {};
      return { id: u.id, ad: u.ad, eposta: u.eposta, rol: u.rol, sahip: Boolean(u.sahip || u.rol === "owner"), erisim: u.erisim || v.erisim || "rol", gunluk: u.gunluk || v.gunluk || { sinir: null, bugun: 0 },
        okunan: v.okunan || 0, yerimi: v.yerimi || 0, ozel: v.ozel || 0, bayt: v.bayt || 0, kural: v.kural || null };
    });
  }

  function genelKural() {
    const k = ozet.kota;
    const acik = el("input", { type: "checkbox", class: "ui-surgu", "aria-label": "Tüm kullanıcılar için kaydetme açık" }); acik.checked = k.kayit_acik !== false;
    const gunluk = sayiGirdi(genelGunluk() || "", "sınırsız"), okunan = sayiGirdi(k.okunan_azami || "", "sınırsız"), yerimi = sayiGirdi(k.yerimi_azami || "", "sınırsız"), ozel = sayiGirdi(k.ozel_azami || "", "sınırsız"), gun = sayiGirdi(k.okunan_gun || "", "süresiz"), geri = sayiGirdi(k.geri_al_dk || 5, "5");
    const kaydet = dugme({ metin: "Genel kuralı kaydet", ikonAdi: "tik", tur: "birincil", kucuk: true });
    kaydet.addEventListener("click", () => {
      const v = [okunan, yerimi, ozel, gun].map((g) => sayiOku(g, 0)), gdk = Math.min(120, Math.max(1, sayiOku(geri, 5))), gn = sayiOku(gunluk, 0);
      kaydet.disabled = true;
      dene(async () => {
        const a1 = await supabase.rpc("gundem_kota_kaydet", { p_kayit_acik: acik.checked, p_okunan: v[0], p_yerimi: v[1], p_ozel: v[2], p_okunan_gun: v[3], p_geri_al_dk: gdk }); if (a1.error) throw a1.error;
        const a2 = await supabase.rpc("gundem_genel_gunluk_sinir_ayarla", { p_sinir: gn }); if (a2.error) throw a2.error;
      }, "Genel kural kaydedildi ✓");
    });
    return el("section", { class: "sy-gy-bolum" },
      el("h4", { text: "Genel kural (herkes için varsayılan)" }),
      el("p", { class: "muted sy-not", text: "Boş bıraktığın sayı alanı “sınırsız” demektir. Site Sahibi hiçbir kurala takılmaz. Kurallar veritabanında uygulanır: kota dolan kullanıcı yeni kayıt ekleyemez ama silebilir." }),
      el("label", { class: "sy-gy-anahtar" }, acik, el("span", {}, el("strong", { text: "Kaydetme açık" }), el("small", { class: "muted", text: "Kapatırsan hiçbir kullanıcı (sen hariç) yeni okundu / okuma listesi / tercih kaydedemez; silebilir." }))),
      el("div", { class: "sy-gy-izgara" },
        etiket("Günlük çekim hakkı", gunluk, `Hesap başına, günde kaç kez “Haberleri getir”. Gün UTC'ye göre (TR 03:00'te yenilenir). Şu an UTC günü: ${ozet.utc_gun || "—"}.`),
        etiket("Okundu kotası", okunan, "Dolunca en eskiler düşer."),
        etiket("Okuma listesi kotası", yerimi, "En çok kaç haber kaydedilebilir."),
        etiket("Özel kaynak kotası", ozel, "En çok kaç özel kaynak eklenebilir."),
        etiket("Okundu saklama (gün)", gun, "Boş = süresiz."),
        etiket("Silmeyi geri alma (dk)", geri, "1–120 arası; varsayılan 5.")),
      el("div", { class: "sy-eylemler" }, kaydet));
  }

  /** Kullanım özeti — sade cümle. */
  function kullanimMetni(h) {
    const bugun = h.gunluk?.bugun || 0;
    if (h.sahip) return { metin: `Bugün ${bugun} çekim · Site Sahibi: sınırsız`, uyari: false };
    const sinir = h.gunluk?.sinir, etkin = sinir ?? genelGunluk();
    if (!(etkin > 0)) return { metin: `Bugün ${bugun} çekim · sınırsız`, uyari: false };
    const kalan = Math.max(etkin - bugun, 0);
    return { metin: `Bugün ${bugun} çekim · kalan ${kalan} / ${etkin} (${sinir != null ? "bu kişiye özel" : "genel kural"})`, uyari: kalan === 0 };
  }

  function hesapSatiri(h) {
    const kul = kullanimMetni(h), kural = h.kural, kapali = kural?.kayit_acik === false;
    const ad = h.ad || "Adsız üye";
    const ust = el("div", { class: "sy-gy-ust" },
      el("div", { class: "sy-gy-kimlik" }, el("strong", { text: ad }), el("small", { class: "muted", text: `${uyeKodu(h.id)} · ${h.rol}` })),
      el("div", { class: "sy-gy-rozetler" },
        h.sahip ? el("span", { class: "sy-rozet sy-rozet--iyi", text: "Site Sahibi" }) : null,
        h.erisim === "ac" ? el("span", { class: "sy-rozet sy-rozet--iyi", text: "özel izinle AÇIK" }) : null,
        h.erisim === "kapat" ? el("span", { class: "sy-rozet sy-rozet--kritik", text: "erişimi KAPALI" }) : null,
        kural ? el("span", { class: `sy-rozet ${kapali ? "sy-rozet--kritik" : "sy-rozet--uyari"}`, text: kapali ? "kayıt kapalı" : "özel kota/kural var" }) : null));
    const ozetSatiri = el("div", { class: "sy-gy-ozet" },
      el("span", { class: `sy-gy-kullanim${kul.uyari ? " sy-gy-kullanim--dolu" : ""}`, text: kul.metin }),
      el("span", { class: "muted", text: `Veri: ${h.okunan} okundu · ${h.yerimi} liste · ${h.ozel} özel kaynak · ${KB_(h.bayt)}` }));
    const satir = el("li", { class: "sy-gy-satir" }, ust, ozetSatiri);
    if (!h.sahip) satir.append(ayarFormu(h));
    satir.append(veriYonet(h));
    return satir;
  }

  /** Bir hesabın tüm ayarları TEK formda, tek "Kaydet" düğmesiyle (yalnızca değişenler gönderilir). */
  function ayarFormu(h) {
    const ad = h.ad || h.eposta;
    const erisim = el("select", { class: "sy-girdi", "aria-label": "Gündem 360 erişimi" },
      el("option", { value: "rol", text: "Rol ayarını izle (Yetki Ayarları)" }), el("option", { value: "ac", text: "Özel izinle AÇ (rol kapalı olsa da)" }), el("option", { value: "kapat", text: "KAPAT (rol açık olsa da)" }));
    erisim.value = h.erisim || "rol";
    const gunluk = sayiGirdi(h.gunluk?.sinir, genelGunluk() > 0 ? `genel (${genelGunluk()})` : "genel (sınırsız)"); gunluk.setAttribute("aria-label", "Günlük çekim hakkı");
    const k = h.kural || {};
    const durum = el("select", { class: "sy-girdi", "aria-label": "Kaydetme durumu" }, el("option", { value: "", text: "Genel kuralı izle" }), el("option", { value: "ac", text: "Kaydetme AÇIK" }), el("option", { value: "kapat", text: "Kaydetme KAPALI" }));
    durum.value = k.kayit_acik === true ? "ac" : k.kayit_acik === false ? "kapat" : "";
    const okunan = sayiGirdi(k.okunan_azami, "genel"), yerimi = sayiGirdi(k.yerimi_azami, "genel"), ozel = sayiGirdi(k.ozel_azami, "genel");
    const not = el("input", { type: "text", class: "sy-girdi", maxlength: "300", placeholder: "Kullanıcıya gösterilecek not (isteğe bağlı)", "aria-label": "Not" }); not.value = k.aciklama || "";
    const ilk = { erisim: erisim.value, gunluk: gunluk.value, kural: [durum.value, okunan.value, yerimi.value, ozel.value, not.value].join("|") };
    const kaydet = dugme({ metin: "Bu hesabın ayarlarını kaydet", ikonAdi: "tik", tur: "birincil", kucuk: true });
    kaydet.addEventListener("click", () => {
      const yapilacak = [];
      if (erisim.value !== ilk.erisim) yapilacak.push(async () => { const r = await supabase.rpc("gundem_erisim_ayarla", { p_user: h.id, p_mod: erisim.value }); if (r.error) throw r.error; });
      if (gunluk.value !== ilk.gunluk) yapilacak.push(async () => { const r = await supabase.rpc("gundem_gunluk_sinir_ayarla", { p_user: h.id, p_sinir: gunluk.value.trim() === "" ? null : sayiOku(gunluk) }); if (r.error) throw r.error; });
      if ([durum.value, okunan.value, yerimi.value, ozel.value, not.value].join("|") !== ilk.kural) yapilacak.push(async () => {
        const r = await supabase.rpc("gundem_kullanici_kural_kaydet", { p_user: h.id, p_kayit_acik: durum.value === "" ? null : durum.value === "ac",
          p_okunan: okunan.value.trim() === "" ? null : sayiOku(okunan), p_yerimi: yerimi.value.trim() === "" ? null : sayiOku(yerimi), p_ozel: ozel.value.trim() === "" ? null : sayiOku(ozel), p_aciklama: not.value }); if (r.error) throw r.error; });
      if (!yapilacak.length) { mesaj = `${ad}: değişiklik yok.`; ciz(); return; }
      kaydet.disabled = true;
      dene(async () => { for (const is of yapilacak) await is(); }, `${ad}: ayarlar kaydedildi ✓ (erişim değiştiyse kullanıcı sayfayı yenileyince menüde görür/kaybolur).`);
    });
    const gelismis = el("details", { class: "sy-gy-gelismis" }, el("summary", { text: "Kişiye özel kota ve not (isteğe bağlı)" }),
      el("div", { class: "sy-gy-izgara" },
        etiket("Kaydetme", durum), etiket("Okundu kotası", okunan, "Boş = genel kural"), etiket("Okuma listesi kotası", yerimi, "Boş = genel kural"), etiket("Özel kaynak kotası", ozel, "Boş = genel kural")),
      etiket("Not", not));
    return el("div", { class: "sy-gy-form" },
      el("div", { class: "sy-gy-izgara" },
        etiket("Gündem 360 erişimi", erisim),
        etiket("Günlük çekim hakkı", gunluk, "Boş = genel kural · 0 = bu kişiye sınırsız")),
      gelismis, el("div", { class: "sy-eylemler" }, kaydet));
  }

  /** Silme ayrı bir düğme gibi durmasın: hesabın içinde, hangi hesabın verisi olduğu belli bir bölümde. */
  function veriYonet(h) {
    const ad = h.ad || h.eposta;
    const kapsam = el("select", { class: "sy-girdi", "aria-label": `${ad} için silinecek veri` }, ...KAPSAMLAR.map(([k, a]) => el("option", { value: k, text: a })));
    const sil = dugme({ metin: "Seçili veriyi sil", ikonAdi: "cop", tur: "tehlike", kucuk: true });
    sil.addEventListener("click", () => {
      const a = KAPSAMLAR.find(([k]) => k === kapsam.value)?.[1];
      if (!window.confirm(`${ad} hesabının “${a}” verisi silinsin mi?\n(${ozet.kota.geri_al_dk} dakika içinde geri alabilirsin.)`)) return;
      sil.disabled = true;
      dene(() => gundemIstek("/gundem/sil", { kapsam: kapsam.value, hedef: h.id }), `${ad}: “${a}” silindi — ${ozet.kota.geri_al_dk} dk içinde geri alınabilir.`);
    });
    return el("details", { class: "sy-gy-gelismis" }, el("summary", { text: `${ad} — verilerini yönet / sil` }),
      el("div", { class: "sy-gy-silme" }, etiket("Silinecek veri", kapsam, "Silinen veri belirlenen süre içinde “Geri alınabilir silmeler”den geri alınabilir."), sil));
  }

  function hesapBolumu() {
    const tum = hesaplar(), q = ara.trim().toLocaleLowerCase("tr");
    const liste = tum.filter((h) => !q || `${h.ad || ""} ${uyeKodu(h.id)} ${h.eposta || ""} ${h.rol}`.toLocaleLowerCase("tr").includes(q));
    const arama = el("input", { type: "search", class: "sy-girdi", placeholder: "Hesap ara (ad, e-posta, rol)…", "aria-label": "Hesap ara" }); arama.value = ara;
    arama.addEventListener("input", () => { ara = arama.value; const imlec = arama.selectionStart; ciz(); const y = govde.querySelector('input[aria-label="Hesap ara"]'); y?.focus(); y?.setSelectionRange(imlec, imlec); });
    return el("section", { class: "sy-gy-bolum" },
      el("h4", { text: `Hesaplar (${liste.length}/${tum.length})` }),
      el("p", { class: "muted sy-not", text: "Sitedeki tüm hesaplar burada: Gündem 360 erişimi, günlük çekim hakkı ve verileri. “Çekim” = kullanıcının “Haberleri getir” ile haberleri yenilemesi (kişi başına günde en çok bu kadar; her çekim 1 hak harcar)." }),
      kotaHata ? el("p", { class: "auth-message error", text: kotaHata }) : null,
      arama,
      el("ul", { class: "sy-gy-liste" }, liste.length ? liste.map(hesapSatiri) : [el("li", { class: "muted sy-not", text: "Eşleşen hesap yok." })]));
  }

  function silinenBolumu() {
    clearInterval(sayac);
    const adlar = new Map(hesaplar().map((h) => [h.id, h.ad]));
    if (!silinenler.length) return el("section", { class: "sy-gy-bolum" }, el("h4", { text: "Geri alınabilir silmeler" }), el("p", { class: "muted sy-not", text: "Şu an geri alınabilecek silme yok." }));
    const alt = silinenler.map((s) => ({ s, kalan: s.kalan_sn, zaman: el("strong", { text: sure(s.kalan_sn) }) }));
    sayac = setInterval(() => { if (!kart.isConnected) { clearInterval(sayac); return; } let bitti = false; for (const a of alt) { a.kalan -= 1; a.zaman.textContent = sure(Math.max(0, a.kalan)); if (a.kalan <= 0) bitti = true; } if (bitti) { clearInterval(sayac); yukle(); } }, 1000);
    return el("section", { class: "sy-gy-bolum" },
      el("h4", { text: `Geri alınabilir silmeler (${silinenler.length})` }),
      el("ul", { class: "sy-gy-liste sy-gy-liste--kisa" }, alt.map(({ s, zaman }) => {
        const geri = dugme({ metin: "↩ Geri al", tur: "birincil", kucuk: true });
        geri.addEventListener("click", () => { geri.disabled = true; dene(() => gundemIstek("/gundem/geri-al", { id: s.id }), "Silme geri alındı ✓"); });
        return el("li", { class: "sy-gy-satir" }, el("div", { class: "sy-gy-ust" },
          el("div", { class: "sy-gy-kimlik" }, el("strong", { text: `${uyeEtiketi(adlar.get(s.hedef_id), s.hedef_id)} — ${KAPSAMLAR.find(([k]) => k === s.kapsam)?.[1] || s.kapsam}` }), el("small", { class: "muted", text: `${s.okunan} okundu · ${s.yerimi} liste · ${s.ozel} özel kaynak` })),
          el("span", { class: "muted" }, "kalan ", zaman), geri));
      })));
  }

  function ciz() {
    const tum = hesaplar();
    rozet.textContent = `${tum.length} hesap · ${ozet.toplam.kullanici} hesabın verisi var · ${KB(ozet.toplam.bayt)}${ozet.kota.kayit_acik === false ? " · kayıt KAPALI" : ""}`;
    const yenile = dugme({ metin: "Listeyi yenile", ikonAdi: "yenile", tur: "ikincil", kucuk: true });
    yenile.title = "Tüm hesapları, bugünkü çekim sayılarını, kuralları ve silinenleri yeniden okur.";
    yenile.addEventListener("click", () => { yenile.disabled = true; mesaj = ""; yukle(); });
    const parcalar = [
      el("p", { class: "muted sy-not", text: `${tum.length} hesap · ${ozet.toplam.kullanici} hesabın Gündem 360 verisi var (${KB(ozet.toplam.bayt)}) · son çekim kopyaları ${KB(ozet.toplam.akis_bayt)}. Son çekim kopyaları yedeğe girmez; kullanıcı verisi ve kurallar yedeğe girer.` }),
      mesaj ? el("p", { class: mesaj.startsWith("Hata") ? "auth-message error" : "muted", role: "status", text: mesaj }) : null,
      genelKural(), hesapBolumu(), silinenBolumu(), el("div", { class: "sy-eylemler" }, yenile)];
    govde.replaceChildren(...parcalar.filter(Boolean));
  }

  kapsayici.addEventListener("toggle", () => { if (kapsayici.open && !ozet) yukle(); }, { once: true });
  return kart;
}
