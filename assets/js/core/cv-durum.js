/*
 * assets/js/core/cv-durum.js — CV'nin NEREDE olduğunu bulur (anasayfa düğmesi, /cv/ sayfası, Profil sayfası ortak kullanır).
 * 1) Önce Supabase cv_ayar (0194): kaynak 'r2' (Cloudflare R2, herkese açık ise) | 'dis' (dış bağlantı) | 'yok' (gizli).
 * 2) Satır HİÇ yoksa (yeni sisteme henüz geçilmemiş): eski _config.yml › cv_url (sayfadaki <meta name="aea-cv-legacy">) → mevcut CV kaybolmaz.
 * Dönen: { var, url, acilis: 'sekme'|'indir', buton, baslik, aciklama, kaynak }
 */
import { supabase } from "./supabase-client.js";
const R2 = "https://r2-arsiv-worker.aeymena.workers.dev";
const onbellek = { t: 0, v: null };
export async function cvDurumu() {
  if (onbellek.v && Date.now() - onbellek.t < 60000) return onbellek.v;
  const eski = document.querySelector('meta[name="aea-cv-legacy"]')?.content?.trim() || "";
  let sonuc = { var: false, url: "", acilis: "sekme", buton: true, baslik: "", aciklama: "", kaynak: "yok" };
  try {
    const { data, error } = await supabase.from("cv_ayar").select("*").eq("id", 1).maybeSingle();
    if (error) throw error;
    if (!data) { if (eski) sonuc = { ...sonuc, var: true, url: eski, kaynak: "eski" }; }
    else {
      sonuc = { ...sonuc, acilis: data.acilis, buton: data.buton_gorunur !== false, baslik: data.sayfa_baslik || "", aciklama: data.sayfa_aciklama || "", kaynak: data.kaynak };
      if (data.kaynak === "dis" && /^https:\/\//i.test(data.dis_url)) { sonuc.var = true; sonuc.url = data.dis_url; }
      else if (data.kaynak === "r2" && data.r2_durum === "public" && data.r2_ad) { sonuc.var = true; sonuc.url = `${R2}/cv${data.acilis === "indir" ? "?indir=1" : ""}`; }
    }
  } catch { if (eski) sonuc = { ...sonuc, var: true, url: eski, kaynak: "eski" }; }
  onbellek.t = Date.now(); onbellek.v = sonuc;
  return sonuc;
}
