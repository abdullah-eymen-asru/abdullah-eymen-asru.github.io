/*
 * assets/js/core/sunucu-uyandir.js — "Sunucuyu uyandır" düğmesi (medya araçları + PDF/Belge düzenleme).
 * Ücretsiz sunucu (Render) boşta uyur; ilk istek 30-60 sn bekler. Düğme sunucuyu ARKA PLANDA önceden ısıtır.
 * YETKİ: düğme yalnızca Yetki Ayarları › Özellikler'de "Sunucuyu Uyandır" açık rollere görünür (RPC arac_yetkisi_var_mi('sunucu_uyandir'));
 * asıl engel Worker'dadır (oturum + aynı RPC), yani gizli düğmeyi zorlayan biri de 403 alır.
 * CSP: innerHTML / inline stil / inline olay YOK.
 */
import { supabase } from "./supabase-client.js";
import { el } from "../donusturucu/ortak.js";

const ADRES = {
  belge: "https://belge-donusturucu-worker.aeymena.workers.dev/uyandir",
  medya: "https://medya-indirici-worker.aeymena.workers.dev/uyandir",
};
let yetkiOnbellek = null;   // oturum boyunca tek sorgu

export async function uyandirmaYetkisi() {
  if (yetkiOnbellek) return yetkiOnbellek;
  yetkiOnbellek = supabase.rpc("arac_yetkisi_var_mi", { p_arac: "sunucu_uyandir" }).then((r) => !r.error && r.data === true).catch(() => false);
  return yetkiOnbellek;
}

/** Sunucuyu uyandırır → {ok, hazir, ms, mesaj}. Hata fırlatmaz. */
export async function sunucuyuUyandir(hedef = "belge") {
  try {
    const jwt = (await supabase.auth.getSession()).data?.session?.access_token;
    if (!jwt) return { ok: false, mesaj: "Oturum gerekli; yeniden giriş yap." };
    const r = await fetch(ADRES[hedef] || ADRES.belge, { method: "POST", aeaSessiz: true, headers: { Authorization: `Bearer ${jwt}` }, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(70000) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 403) return { ok: false, mesaj: j.hata || "Sunucuyu uyandırma yetkin yok." };
    if (!r.ok) return { ok: false, mesaj: j.hata || `Sunucu yanıtı ${r.status}.` };
    if (!j.hazir) return { ok: true, hazir: false, ms: j.ms, mesaj: "Sunucu henüz yanıt vermedi (uyanıyor olabilir). Bir dakika sonra yeniden dene." };
    return { ok: true, hazir: true, ms: j.ms, mesaj: j.ms > 3000 ? `Sunucu uyandı (${Math.round(j.ms / 1000)} sn sürdü). Artık hızlı çalışır.` : "Sunucu zaten uyanıktı; işlemlerin hızlı çalışır." };
  } catch (e) { return { ok: false, mesaj: e?.name === "TimeoutError" ? "Sunucu 70 sn içinde yanıt vermedi; bir süre sonra tekrar dene." : "Sunucuya ulaşılamadı." }; }
}

/**
 * Hazır düğme kutusu: yetki yoksa HİÇ görünmez. hedef: "belge" | "medya". otomatik: true ise yetkili kullanıcı için kutu açılırken sessizce uyandırır.
 */
export function sunucuUyandirKutusu({ hedef = "belge", otomatik = false } = {}) {
  const durum = el("span", { class: "su-durum", role: "status", "aria-live": "polite", text: "Ücretsiz sunucu boşta uyur; ilk işlem 30-60 sn sürebilir. Önceden uyandırırsan beklemezsin." });
  const dugme = el("button", { type: "button", class: "su-dugme" }, el("span", { class: "su-ikon", "aria-hidden": "true", text: "⚡" }), el("span", { text: "Sunucuyu uyandır" }));
  const kok = el("div", { class: "su-kutu", hidden: true }, dugme, durum);
  let calisiyor = false;
  let sonUyanma = 0;
  const calistir = async (sessiz) => {
    if (calisiyor) return;
    if (sessiz && Date.now() - sonUyanma < 600000) return;   // sessiz tetikleme: 10 dk içinde tekrar yoklama
    calisiyor = true; dugme.disabled = true; kok.classList.add("su-bekle");
    durum.textContent = "Sunucu uyandırılıyor… (30-60 sn sürebilir; sayfada çalışmaya devam edebilirsin)";
    const s = await sunucuyuUyandir(hedef);
    if (s.ok && s.hazir) sonUyanma = Date.now();
    calisiyor = false; dugme.disabled = false; kok.classList.remove("su-bekle");
    kok.classList.toggle("su-hazir", !!s.hazir); kok.classList.toggle("su-hata", !s.ok || !s.hazir);
    if (!(sessiz && s.ok && s.hazir)) durum.textContent = s.mesaj; else durum.textContent = "Sunucu hazır.";
  };
  dugme.addEventListener("click", () => calistir(false));
  // Dışarıdan sessiz tetikleme (ör. dosya seçilirken): yetki yoksa hiçbir şey yapmaz.
  kok.uyandir = () => { if (!kok.hidden) return calistir(true); };
  uyandirmaYetkisi().then((v) => { if (!v) return; kok.hidden = false; if (otomatik) calistir(true); });
  return kok;
}
