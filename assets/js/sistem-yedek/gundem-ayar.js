/**
 * assets/js/sistem-yedek/gundem-ayar.js — "Gündem 360 Worker ayarları" kartı (Sistem Yedeği › Depolama Durumu)
 * -----------------------------------------------------------------------------------------------------------------------
 * Gündem 360 tüm seçili kaynakları TEK Worker isteğiyle çeker; bu yüzden "istek başına kaynak" ayarı yoktur.
 * Burada yalnızca gerçekten etkili 3 ayar + açma/kapama vardır (migration 0176):
 *   • Önbellek süresi — dakika / saat / gün seçilebilir. 0 = önbellek yok (her seferinde kaynağa gider). En çok 30 gün.
 *   • Hız sınırı — IP başına dakikada istek. 0 = sınırsız. (Worker kotası zaten genel Worker anahtarları kartındaki günlük sınırla korunur.)
 *   • Google News yedeği — orijinal RSS alınamazsa site:alanadi aramasına düş.
 * Ayarlar public.gundem_ayarlari (yalnızca sayılar). Yazma yetkisi RPC'dedir (gundem_ayar_kaydet). innerHTML YOK, inline stil YOK.
 */
import { supabase } from "../core/supabase-client.js";
import { el, dugme, hataMetni } from "./ortak.js";

const BIRIMLER = [
  { k: "dk", ad: "dakika", kat: 1 },
  { k: "saat", ad: "saat", kat: 60 },
  { k: "gun", ad: "gün", kat: 1440 },
];
const TTL_MAX_DK = 43200; // 30 gün
const HIZ_MAX = 100000;

/** dakika → okunaklı metin ("0" = önbelleksiz). */
function sureMetni(dk) {
  if (!dk) return "önbelleksiz";
  if (dk % 1440 === 0) return `${dk / 1440} gün`;
  if (dk % 60 === 0) return `${dk / 60} saat`;
  return `${dk} dk`;
}
/** dakika → en uygun (değer, birim) çifti. */
function enUygunBirim(dk) {
  if (dk > 0 && dk % 1440 === 0) return { deger: dk / 1440, birim: "gun" };
  if (dk > 0 && dk % 60 === 0) return { deger: dk / 60, birim: "saat" };
  return { deger: dk, birim: "dk" };
}

export function gundemAyarKarti() {
  const govde = el("div", {}, el("p", { class: "muted", text: "Ayarlar okunuyor…" }));
  const ozetRozet = el("span", { class: "muted sy-wk-sayac", text: "" });
  const kapsayici = el("details", { class: "sy-wk-kapsayici" },
    el("summary", { class: "sy-wk-ozet" }, el("h3", { text: "🧭 Gündem 360 Worker ayarları" }), ozetRozet), govde);
  const kart = el("article", { class: "sy-kart sy-kota sy-wk-kart" }, kapsayici);

  let durum = null;

  async function yukle(mesaj) {
    govde.replaceChildren(el("p", { class: "muted", text: "Ayarlar okunuyor…" }));
    try {
      const { data, error } = await supabase.rpc("gundem_calisma_durumu");
      if (error) throw error;
      durum = data;
      if (!durum) throw new Error("Ayar satırı bulunamadı (migration 0175/0176 çalıştırıldı mı?)");
      ciz(mesaj);
    } catch (h) {
      govde.replaceChildren(el("p", { class: "auth-message error", text: `Gündem 360 ayarları okunamadı: ${hataMetni(h)}. Migration 0175 ve 0176'nın çalıştırıldığından emin ol.` }));
      ozetRozet.textContent = "okunamadı";
    }
  }

  function ciz(mesaj) {
    ozetRozet.textContent = `${durum.acik ? "açık" : "KAPALI"} · önbellek ${sureMetni(durum.ttl_dk)} · hız ${durum.hiz_dk ? `${durum.hiz_dk}/dk` : "sınırsız"}`;

    const acKapa = el("input", { type: "checkbox", class: "ui-surgu", "aria-label": "Gündem 360 Worker'ını aç/kapat" });
    acKapa.checked = durum.acik === true;
    acKapa.addEventListener("change", async () => {
      const yeni = acKapa.checked;
      acKapa.disabled = true;
      try {
        const { error } = await supabase.rpc("worker_anahtari_ayarla", { p_ad: "gundem-360-worker", p_acik: yeni });
        if (error) throw error;
        try { localStorage.removeItem("wk-anahtar-onbellek"); } catch { /* yok say */ }
        await yukle(yeni ? "Worker açıldı. (En geç ~60 sn içinde uygulanır.)" : "Worker kapatıldı: Gündem 360 istekleri 503 alır, kota harcanmaz. (En geç ~60 sn)");
      } catch (h) { acKapa.checked = !yeni; acKapa.disabled = false; govde.prepend(el("p", { class: "auth-message error", text: `Değiştirilemedi: ${hataMetni(h)}` })); }
    });

    // Önbellek süresi: değer + birim
    const u = enUygunBirim(Number(durum.ttl_dk) || 0);
    const ttlDeger = el("input", { type: "number", class: "sy-girdi", min: "0", step: "1", inputmode: "numeric", "aria-label": "Önbellek süresi değeri" });
    ttlDeger.value = String(u.deger);
    const ttlBirim = el("select", { class: "sy-girdi", "aria-label": "Önbellek süresi birimi" },
      ...BIRIMLER.map((b) => el("option", { value: b.k, text: b.ad })));
    ttlBirim.value = u.birim;

    const hiz = el("input", { type: "number", class: "sy-girdi", min: "0", max: String(HIZ_MAX), step: "1", inputmode: "numeric", "aria-label": "Hız sınırı" });
    hiz.value = String(durum.hiz_dk ?? 0);

    const yedek = el("input", { type: "checkbox", class: "ui-surgu", "aria-label": "Google News yedeğini aç/kapat" });
    yedek.checked = durum.google_yedek !== false;

    const sonuc = el("p", { class: "muted", role: "status", "aria-live": "polite", text: mesaj || "" });
    const kaydet = dugme({ metin: "Ayarları kaydet", ikonAdi: "tik", tur: "birincil", kucuk: true });
    kaydet.addEventListener("click", async () => {
      const hata = (t) => { sonuc.className = "auth-message error"; sonuc.textContent = t; };
      const kat = BIRIMLER.find((b) => b.k === ttlBirim.value)?.kat || 1;
      const ttlDk = Math.trunc(Number(ttlDeger.value)) * kat;
      const hizDeger = Math.trunc(Number(hiz.value));
      if (!Number.isFinite(ttlDk) || ttlDk < 0 || ttlDk > TTL_MAX_DK) return hata("Önbellek süresi 0 (önbelleksiz) ile 30 gün arasında olmalı.");
      if (!Number.isFinite(hizDeger) || hizDeger < 0 || hizDeger > HIZ_MAX) return hata(`Hız sınırı 0 (sınırsız) ile ${HIZ_MAX} arasında olmalı.`);
      kaydet.disabled = true;
      try {
        const { error } = await supabase.rpc("gundem_ayar_kaydet", { p_ttl_dk: ttlDk, p_hiz_dk: hizDeger, p_google_yedek: yedek.checked });
        if (error) throw error;
        await yukle("Kaydedildi ✓ — Worker yeni ayarları en geç ~60 sn içinde alır.");
      } catch (h) { hata(`Kaydedilemedi: ${hataMetni(h)}`); kaydet.disabled = false; }
    });
    const yenile = dugme({ metin: "Ayarları yeniden oku", ikonAdi: "yenile", tur: "ikincil", kucuk: true });
    yenile.addEventListener("click", () => yukle());

    govde.replaceChildren(
      el("p", { class: "muted sy-not", text: "Gündem 360, seçili tüm kaynakları TEK bir Worker isteğiyle çeker (ücretsiz plan sınırı nedeniyle çok nadiren bir ek istek). Hiçbir şey tarayıcıda saklanmaz; kişisel tercihler/okuma listesi Supabase'dedir ve sistem yedeğine dahildir. Haber içeriği saklanmaz." }),
      el("label", { class: "sy-wk-alan sy-wk-alan--yatay" }, acKapa, el("span", {}, el("strong", { text: "Worker açık" }), el("small", { class: "muted", text: " Kapalıyken tüm istekler 503 alır (kota harcanmaz). Sert kapatma ve günlük sınır için yukarıdaki “Worker anahtarları” kartını kullan." }))),
      el("div", { class: "sy-wk-alan" }, el("strong", { text: "Önbellek süresi" }),
        el("div", { class: "sy-eylemler" }, ttlDeger, ttlBirim),
        el("small", { class: "muted", text: "0 = önbellek yok (her yenilemede kaynağa gider, kota/gecikme artar). Worker aynı kaynağı bu süre boyunca Cloudflare Edge Cache'ten verir. Önerilen 15–60 dk." })),
      el("label", { class: "sy-wk-alan" }, el("strong", { text: "Hız sınırı (IP başına dakikada istek)" }), hiz,
        el("small", { class: "muted", text: "0 = sınırsız. Aşılırsa 429 döner. Gündem 360 bir yenilemede yalnızca 1 istek attığı için 10–30 çoğu zaman yeterlidir." })),
      el("label", { class: "sy-wk-alan sy-wk-alan--yatay" }, yedek, el("span", {}, el("strong", { text: "Google News yedeği" }), el("small", { class: "muted", text: " Orijinal RSS alınamazsa Google News (site:alanadi) üzerinden çekmeyi dener. Kapatırsan yalnızca orijinal RSS çalışır." }))),
      el("div", { class: "sy-eylemler" }, kaydet, yenile),
      sonuc);
  }

  kapsayici.addEventListener("toggle", () => { if (kapsayici.open && !durum) yukle(); }, { once: true });
  return kart;
}
