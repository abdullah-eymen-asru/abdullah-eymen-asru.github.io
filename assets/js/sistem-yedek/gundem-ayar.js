/**
 * assets/js/sistem-yedek/gundem-ayar.js — "Gündem 360 Worker ayarları" kartı (Sistem Yedeği › Depolama Durumu, Worker anahtarlarının yanında)
 * -----------------------------------------------------------------------------------------------------------------------
 * Gündem 360'ın Cloudflare Worker'ı (gundem-360-worker) için KOTA KORUMA kontrolleri (migration 0175):
 *   • Worker'ı tek tuşla AÇ/KAPA (worker_anahtari_ayarla — genel "Worker anahtarları" kartındaki aynı anahtar; burada kısayol).
 *   • Önbellek süresi (TTL, dk) · batch boyutu (istek başına kaynak) · hız sınırı (IP başına dakikada istek) · Google News yedeği aç/kapa.
 * Ayarlar public.gundem_ayarlari tablosunda (yalnızca sayılar); Worker bunları gundem_calisma_durumu() ile okur, 60 sn bellekte tutar.
 * Yazma yetkisi RPC'dedir (gundem_ayar_kaydet → sistem_export_yetkisi_var_mi). Sert kapatma ve günlük sınır için genel Worker anahtarları kartı.
 * innerHTML YOK, inline stil YOK (CSP).
 */
import { supabase } from "../core/supabase-client.js";
import { el, dugme, hataMetni } from "./ortak.js";

const ALANLAR = [
  { k: "ttl_dk", ad: "Önbellek süresi (dakika)", min: 5, max: 240, ipucu: "Worker aynı kaynağı bu süre boyunca Cloudflare Edge Cache'ten verir (kaynağa gitmez). Önerilen 30–60. Uzatmak kotayı korur, haberi geciktirir." },
  { k: "batch_max", ad: "Batch boyutu (istek başına kaynak)", min: 1, max: 20, ipucu: "Tarayıcı tek istekte en çok bu kadar kaynak ister. Küçük değer = daha çok istek; büyük değer = ücretsiz planın 50 alt-istek sınırına yaklaşır (Worker kendi bütçesini ayrıca korur). Önerilen 6–10." },
  { k: "hiz_dk", ad: "Hız sınırı (IP başına dakikada istek)", min: 1, max: 120, ipucu: "Aynı IP'den dakikada bu sayıyı aşan istekler 429 alır. Önerilen 10–30." },
];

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
      if (!durum) throw new Error("Ayar satırı bulunamadı (migration 0175 çalıştırıldı mı?)");
      ciz(mesaj);
    } catch (h) {
      govde.replaceChildren(el("p", { class: "auth-message error", text: `Gündem 360 ayarları okunamadı: ${hataMetni(h)}. Migration 0175'in çalıştırıldığından emin ol.` }));
      ozetRozet.textContent = "okunamadı";
    }
  }

  function ciz(mesaj) {
    ozetRozet.textContent = `${durum.acik ? "açık" : "KAPALI"} · TTL ${durum.ttl_dk} dk · parti ${durum.batch_max}`;

    const acKapa = el("input", { type: "checkbox", class: "ui-surgu", "aria-label": "Gündem 360 Worker'ını aç/kapat" });
    acKapa.checked = durum.acik === true;
    acKapa.addEventListener("change", async () => {
      const yeni = acKapa.checked;
      acKapa.disabled = true;
      try {
        const { error } = await supabase.rpc("worker_anahtari_ayarla", { p_ad: "gundem-360-worker", p_acik: yeni });
        if (error) throw error;
        try { localStorage.removeItem("wk-anahtar-onbellek"); } catch { /* yok say */ }
        await yukle(yeni ? "Worker açıldı. (Worker ayarı en geç ~60 sn içinde uygular.)" : "Worker kapatıldı: istekler 503 ile reddedilir; CORS izinli kaynaklar tarayıcıdan yüklenmeye devam eder. (en geç ~60 sn)");
      } catch (h) { acKapa.checked = !yeni; acKapa.disabled = false; govde.prepend(el("p", { class: "auth-message error", text: `Değiştirilemedi: ${hataMetni(h)}` })); }
    });

    const girdiler = new Map();
    const alanSatirlari = ALANLAR.map((a) => {
      const g = el("input", { type: "number", class: "sy-girdi", min: String(a.min), max: String(a.max), step: "1", inputmode: "numeric", "aria-label": a.ad });
      g.value = String(durum[a.k]);
      girdiler.set(a.k, g);
      return el("label", { class: "sy-wk-alan" }, el("strong", { text: a.ad }), g, el("small", { class: "muted", text: `${a.min}–${a.max} · ${a.ipucu}` }));
    });
    const yedek = el("input", { type: "checkbox", class: "ui-surgu", "aria-label": "Google News yedeğini aç/kapat" });
    yedek.checked = durum.google_yedek !== false;

    const sonuc = el("p", { class: mesaj ? "muted" : "muted", role: "status", "aria-live": "polite", text: mesaj || "" });
    const kaydet = dugme({ metin: "Ayarları kaydet", ikonAdi: "kaydet", tur: "birincil", kucuk: true });
    kaydet.addEventListener("click", async () => {
      const deger = (k) => Math.trunc(Number(girdiler.get(k).value));
      for (const a of ALANLAR) {
        const v = deger(a.k);
        if (!Number.isFinite(v) || v < a.min || v > a.max) { sonuc.className = "auth-message error"; sonuc.textContent = `${a.ad} ${a.min}–${a.max} arasında olmalı.`; return; }
      }
      kaydet.disabled = true;
      try {
        const { error } = await supabase.rpc("gundem_ayar_kaydet", { p_ttl_dk: deger("ttl_dk"), p_batch_max: deger("batch_max"), p_hiz_dk: deger("hiz_dk"), p_google_yedek: yedek.checked });
        if (error) throw error;
        await yukle("Kaydedildi ✓ — Worker yeni ayarları en geç ~60 sn içinde alır.");
      } catch (h) { sonuc.className = "auth-message error"; sonuc.textContent = `Kaydedilemedi: ${hataMetni(h)}`; kaydet.disabled = false; }
    });
    const yenile = dugme({ metin: "Yenile", ikonAdi: "yenile", tur: "ikincil", kucuk: true });
    yenile.addEventListener("click", () => yukle());

    govde.replaceChildren(
      el("p", { class: "muted sy-not", text: "Gündem 360, CORS izni vermeyen RSS kaynakları için TEK bir Worker'dan toplu (batch) geçiş kullanır; CORS izinli kaynaklar Worker'a hiç uğramaz, çekilen akışlar kullanıcının tarayıcısında (IndexedDB) saklanır ve Worker yanıtları Cloudflare Edge Cache'te tutulur. İçerik sunucuda/veritabanında SAKLANMAZ." }),
      el("label", { class: "sy-wk-alan sy-wk-alan--yatay" }, acKapa, el("span", {}, el("strong", { text: "Worker açık" }), el("small", { class: "muted", text: " Kapalıyken tüm istekler 503 alır (kota harcanmaz). Sert kapatma ve günlük istek sınırı için yukarıdaki “Worker anahtarları” kartını kullan." }))),
      ...alanSatirlari,
      el("label", { class: "sy-wk-alan sy-wk-alan--yatay" }, yedek, el("span", {}, el("strong", { text: "Google News yedeği" }), el("small", { class: "muted", text: " Orijinal RSS yoksa/yanıt vermiyorsa Google News (site:alanadi) üzerinden çekmeyi dener. Kapatırsan yalnızca orijinal RSS'i olan kaynaklar çalışır." }))),
      el("div", { class: "sy-eylemler" }, kaydet, yenile),
      sonuc);
  }

  kapsayici.addEventListener("toggle", () => { if (kapsayici.open && !durum) yukle(); }, { once: true });
  return kart;
}
