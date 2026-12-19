/*
 * assets/js/core/dosya-siniri.js — Medya araçlarında DOSYA BOYUTU SINIRI (Site Sahibi / yetkili Yönetici ayarlar; varsayılan SINIRSIZ).
 * Eskiden sabit 400 MB vardı. Ses/video işlemi tarayıcıda parça parça yapıldığı için boyut tek başına sorun değildir; sınır yalnızca
 * cihaz belleğini korumak isteyen yönetici için isteğe bağlı bir emniyet supapıdır. Veri: public.medya_dosya_siniri (migration 0190).
 * Okuma başarısız olursa (migration henüz çalışmadıysa, ağ yok) SINIRSIZ kabul edilir — kullanıcı engellenmez.
 */
import { supabase } from "./supabase-client.js";
import { el } from "../donusturucu/ortak.js";

let onbellek = null, zaman = 0;
export async function dosyaSiniriOku(zorla = false) {
  if (!zorla && onbellek && Date.now() - zaman < 60000) return onbellek;
  try { const { data, error } = await supabase.rpc("medya_dosya_siniri_oku"); onbellek = error || !data || typeof data !== "object" ? {} : data; }
  catch { onbellek = {}; }
  zaman = Date.now(); return onbellek;
}
/** arac: "ses_donustur" | "transkript". Dönüş: bayt (sınırsızsa Infinity). */
export async function dosyaSiniriBayt(arac) { const v = Number((await dosyaSiniriOku())[arac]); return Number.isFinite(v) && v > 0 ? v * 1024 * 1024 : Infinity; }
export const BELLEK_UYARI_BAYT = 1.5 * 1024 * 1024 * 1024;   // sınır değil: bu boyutun üstünde tarayıcı belleği yetmeyebilir diye bilgi verilir

const ADLAR = [["transkript", "Transkript Stüdyosu"], ["ses_donustur", "Ses & Video Dönüştürücü"]];
/** Site Sahibi / yetkili Yönetici için "Dosya boyutu sınırı" ayar kutusu. */
export function dosyaSiniriAyarKutusu() {
  const msg = el("p", { class: "md-mesaj", role: "status" }), kaydet = el("button", { type: "button", class: "md-btn md-birincil", text: "Sınırları kaydet" });
  const girdiler = new Map(ADLAR.map(([k, ad]) => [k, el("input", { class: "md-girdi", type: "number", min: "1", inputmode: "numeric", placeholder: "boş = sınırsız", "aria-label": `${ad}: en büyük dosya boyutu (MB)` })]));
  supabase.rpc("medya_dosya_siniri_oku").then(({ data }) => { for (const [k, g] of girdiler) { const v = data?.[k]; g.value = v == null ? "" : String(v); } }).catch(() => {});
  kaydet.addEventListener("click", async () => {
    kaydet.disabled = true; msg.textContent = "";
    try {
      for (const [k, g] of girdiler) { const t = g.value.trim(); const { error } = await supabase.rpc("owner_medya_dosya_siniri_ayarla", { p_arac: k, p_mb: t === "" ? null : Math.max(1, Math.round(Number(t))) }); if (error) throw error; }
      onbellek = null; msg.textContent = "✔ Kaydedildi.";
    } catch (h) { msg.textContent = `Kaydedilemedi: ${h?.message || "hata"} (Migration 0190 çalıştırıldı mı?)`; }
    kaydet.disabled = false;
  });
  return el("div", { class: "mk-dosya-siniri" }, el("strong", { text: "📦 En büyük dosya boyutu (MB)" }),
    el("small", { class: "md-soluk", text: "Boş bırakırsan SINIRSIZDIR (varsayılan). İşlem tarayıcıda parça parça yapılır; sınırı yalnızca cihaz belleğini korumak istersen koy." }),
    ...ADLAR.map(([k, ad]) => el("label", { class: "mi-etiket" }, ad, girdiler.get(k))), el("div", { class: "md-eylem" }, kaydet), msg);
}
