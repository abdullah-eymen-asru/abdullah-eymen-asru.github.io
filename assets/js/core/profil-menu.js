/*
 * assets/js/core/profil-menu.js — "Profil" menü bağlantısı + anasayfadaki "CV Görüntüle" düğmesi: ikisi de Supabase'e göre DİNAMİK gösterilir
 * (GitHub'a/derlemeye bağlı değil → panelden değişince anında yansır). Hata/ağ yoksa gizli kalır. 45 sn oturum önbelleği (panelden açıp kapatınca anahtar silinir).
 */
import { supabase } from "./supabase-client.js";
async function profilAcikMi() {
  try { const k = JSON.parse(sessionStorage.getItem("aea_profil_menu") || "null"); if (k && Date.now() - k.t < 45000) return k.v; } catch { /* yok say */ }
  let v = false;
  try { const { data } = await supabase.from("profil_ayar").select("sayfa_acik").eq("id", 1).maybeSingle(); v = data?.sayfa_acik === true; } catch { v = false; }
  try { sessionStorage.setItem("aea_profil_menu", JSON.stringify({ t: Date.now(), v })); } catch { /* yok say */ }
  return v;
}
(async () => {
  const menuler = document.querySelectorAll("[data-profil-menu]");
  if (menuler.length && (await profilAcikMi())) menuler.forEach((m) => m.removeAttribute("hidden"));
  const cvKap = document.querySelector("[data-cv-buton]");
  if (cvKap) {
    try { const { cvDurumu } = await import("./cv-durum.js"); const d = await cvDurumu(); if (d.var && d.buton) cvKap.removeAttribute("hidden"); } catch { /* gizli kalır */ }
  }
})();
