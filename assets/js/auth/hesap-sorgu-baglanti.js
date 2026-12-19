/*
 * assets/js/auth/hesap-sorgu-baglanti.js — Giriş sayfasındaki "Hesabım ve verilerim var mı?" bağlantısı: özellik KAPALIYSA bağlantı pasifleşir.
 * CSP: innerHTML yok; yalnızca DOM API + textContent.
 */
import { hesapSorguAcikMi, KAPALI_METNI } from "./hesap-sorgu-durum.js";

(async () => {
  const a = document.querySelector('a[href$="/hesap/hesabim-var-mi.html"], a[data-hesap-sorgu]');
  if (!a) return;
  if (await hesapSorguAcikMi()) return;
  const s = document.createElement("span");
  s.className = `${a.className} auth-kucuk-link--pasif`; s.textContent = a.textContent; s.setAttribute("aria-disabled", "true"); s.title = KAPALI_METNI;
  a.replaceWith(s);
})();
