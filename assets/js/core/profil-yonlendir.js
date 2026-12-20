/** /profil/ kısa adresi → /icerik/profil.html (sayfa kapalıysa orası ziyaretçiyi ana sayfaya yönlendirir; /profil/ hiçbir veri içermez, noindex). */
const hedef = document.querySelector('a[href*="profil.html"]')?.getAttribute("href");
if (hedef) location.replace(hedef);
