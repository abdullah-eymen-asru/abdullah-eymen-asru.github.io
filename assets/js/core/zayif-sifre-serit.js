/*
 * assets/js/core/zayif-sifre-serit.js — Panel > Ana Ekran'daki SARI "şifren güncel kurallara uymuyor" şeridi.
 *
 * Önceki sorun: şerit yalnızca "Hesabım > Şifre" bölümü açılınca (panel.js) kuruluyordu ve bayrak yalnızca sessionStorage'daydı;
 * bu yüzden yeni sekmede / yenilemeden sonra / Ana Ekran ilk açıldığında şerit görünmüyordu.
 * Şimdi: dashboard.js oturum açılır açılmaz bunu çağırır; bayrak sessionStorage + localStorage + hesabın user_metadata.sifre_zayif
 * alanından okunur (bkz. core/supabase-client.js). Şerit idempotenttir (iki kez eklenmez) ve şifre değişince kalkar.
 * CSP: yalnızca createElement + addEventListener, satır içi script/stil yok.
 */
import { supabase, SIFRE_KURALI_OZET, zayifSifreBayragiVarMi } from "./supabase-client.js";

export const SERIT_ID = "zayif-sifre-serit";

export async function zayifSifreSeridiKur(kullanici) {
  try {
    let user = kullanici;
    if (!user) user = (await supabase.auth.getUser())?.data?.user;
    const hub = document.getElementById("view-me-hub");
    if (!hub) return;
    const var_ = zayifSifreBayragiVarMi(user);
    const mevcut = document.getElementById(SERIT_ID);
    if (!var_) { mevcut?.remove(); return; }
    if (mevcut) return;
    const serit = document.createElement("div");
    serit.id = SERIT_ID;
    serit.className = "auth-message auth-message--warning";
    serit.setAttribute("role", "status");
    const yazi = document.createElement("span");
    yazi.textContent = "Şifren güncel güvenlik kurallarına uymuyor. " + SIFRE_KURALI_OZET + " Hesabın çalışmaya devam ediyor; lütfen şifreni değiştir. ";
    const baglanti = document.createElement("a");
    baglanti.href = "#me-panel";
    baglanti.dataset.dashGit = "me-panel";
    baglanti.textContent = "Şifreyi şimdi değiştir";
    serit.append(yazi, baglanti);
    // Başlığın (h1) hemen altına: Ana Ekran'ın ilk gördüğü şey olsun
    const h1 = hub.querySelector("h1");
    if (h1 && h1.parentNode === hub) h1.insertAdjacentElement("afterend", serit); else hub.prepend(serit);
  } catch (h) { console.warn("Şifre uyarı şeridi kurulamadı:", h); }
}
