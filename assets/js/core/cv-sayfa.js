/* assets/js/core/cv-sayfa.js — /cv/ sayfası: cv-durum.js'ten adresi bulur, yönlendirir (CSP uyumlu, innerHTML yok). */
import { cvDurumu } from "./cv-durum.js";
const $ = (id) => document.getElementById(id);
(async () => {
  const d = await cvDurumu().catch(() => ({ var: false }));
  if (d.baslik) $("cv-baslik").textContent = d.baslik;
  if (d.aciklama) { $("cv-aciklama").textContent = d.aciklama; $("cv-aciklama").hidden = false; }
  if (!d.var) { $("cv-baslik").textContent = "CV Henüz Eklenmedi"; $("cv-durum").textContent = "Bu sayfa, site sahibi CV’sini eklediğinde otomatik olarak aktif olur."; return; }
  const a = $("cv-link"); a.href = d.url; a.hidden = false; $("cv-durum").textContent = "CV’ye yönlendiriliyorsunuz… Yönlendirilmezseniz aşağıdaki bağlantıyı kullanın.";
  setTimeout(() => location.replace(d.url), 400);
})();
