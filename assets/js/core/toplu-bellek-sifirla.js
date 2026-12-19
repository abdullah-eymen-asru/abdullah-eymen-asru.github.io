/*
 * assets/js/core/toplu-bellek-sifirla.js — "BELLEĞİ GÜVENLE SIFIRLA" (toplu kart + her araçtaki düğmenin ortak davranışı).
 *
 * İKİ PARÇA:
 *  1) topluSifirlaKarti({hatirlatma}) → Ana Ekran ve Panelim'de gösterilen kart: tüm araçların (PDF/Belge ve Medya) dosya, sonuç, önizleme ve
 *     bellek kayıtlarını TEK düğmeyle siler; sayfa sıfırdan kurulur (sanki hiç dosya eklenmemiş, hiçbir işlem yapılmamış gibi).
 *  2) Her araçtaki "Belleği … sıfırla/temizle" düğmesi: kullanıcı tıklayınca önce açık bir onay sorulur; onaydan sonra aracın kendi temizliği (sunucudaki
 *     geçici klasörler dâhil) çalışır, ardından — başka bir araçta iş sürmüyorsa — sayfa aynı sekmeyle SIFIRDAN yüklenir. Böylece ekranda eski işlemden
 *     sonuç, mesaj ya da seçim kalmaz. Başka araçta iş sürüyorsa o iş bozulmasın diye yalnızca bu aracın temizliği yapılır (sayfa yenilenmez).
 * Yerel kayıtlı geçmiş (IndexedDB) ve ayarlar silinmez. Oturum korunur. CSP: innerHTML yok.
 */
import { el } from "../donusturucu/ortak.js";
import { tamSayfaSifirla, tumunuSifirla } from "./gezinme-kilidi.js";
import { calisanSayisi, bekleyenIndirme, aracCalisiyor, baskaAraccaCalisan, bilgiToast } from "./arka-plan-is.js";

/* Sıfırlamadan sonra yeni sayfada kısa onay bildirimi */
try {
  const t = Number(sessionStorage.getItem("aea:bellek-sifirlandi") || 0);
  if (t) { sessionStorage.removeItem("aea:bellek-sifirlandi"); if (Date.now() - t < 20000) setTimeout(() => bilgiToast("✔ Bellek güvenle sıfırlandı: dosyalar, sonuçlar ve önizlemeler silindi; sayfa sıfırdan kuruldu."), 600); }
} catch { /* yok say */ }

/** Onay penceresi (Promise<boolean>). */
function onayIste({ baslik, metin, tamam = "Sıfırla ve sil" }) {
  return new Promise((coz) => {
    const d = el("dialog", { class: "aea-onay" });
    const iptal = el("button", { type: "button", class: "btn-secondary", text: "Vazgeç" }), ok = el("button", { type: "button", class: "btn-primary", text: tamam });
    let bitti = false; const bit = (v) => { if (bitti) return; bitti = true; try { d.close(); } catch { /* kapalı */ } d.remove(); coz(v); };
    iptal.addEventListener("click", () => bit(false)); ok.addEventListener("click", () => bit(true));
    d.addEventListener("cancel", (e) => { e.preventDefault(); bit(false); });
    d.append(el("div", { class: "aea-onay-ic" }, el("h3", { text: baslik }), ...[].concat(metin).map((m) => el("p", { text: m })), el("div", { class: "aea-is-eylem" }, ok, iptal)));
    document.body.append(d); d.showModal(); iptal.focus();
  });
}

function uyariMetinleri(aracId = null) {
  const m = [];
  const calisan = aracId ? aracCalisiyor(aracId) : calisanSayisi() > 0;
  if (calisan) m.push("⚠ Bu alanda şu an çalışan bir işlem var; sıfırlarsan İPTAL OLUR.");
  if (bekleyenIndirme() > 0) m.push(`⚠ İndirilmemiş ${bekleyenIndirme()} sonuç var; sıfırlarsan kaybolur. Önce indirmeyi unutma.`);
  return m;
}

export function topluSifirlaKarti({ hatirlatma = false } = {}) {
  const durum = el("p", { class: "aea-sifirla-durum", role: "status", "aria-live": "polite" });
  const dugme = el("button", { type: "button", class: "btn-secondary csp-w-auto", text: "Tümünü sıfırla" });
  const yaz = () => { const c = calisanSayisi(), b = bekleyenIndirme(); durum.textContent = c || b ? `${c ? `⏳ ${c} işlem arka planda sürüyor. ` : ""}${b ? `⬇ ${b} sonuç indirilmeyi bekliyor.` : ""}` : "✔ Bellekte bekleyen iş ya da indirilmemiş sonuç yok."; };
  yaz();
  const z = setInterval(() => { if (!durum.isConnected) { clearInterval(z); return; } yaz(); }, 2000);
  dugme.addEventListener("click", async () => {
    const ok = await onayIste({ baslik: "Tüm araç belleği sıfırlansın mı?", metin: ["PDF & Belge ve Medya araçlarındaki tüm dosyalar, hazırlanan sonuçlar, önizlemeler ve ekrandaki eski işlem bilgileri silinecek; sayfa sıfırdan kurulacak. Yerel kayıtlı transkript geçmişin ve ayarların silinmez.", ...uyariMetinleri()] });
    if (!ok) return;
    dugme.disabled = true; durum.textContent = "Sıfırlanıyor…";
    try { await tamSayfaSifirla(); } catch { await tumunuSifirla(); dugme.disabled = false; yaz(); }
  });
  /* Kompakt tek satır: başlık + ipucu (ince) · canlı durum · düğme. Amaç: hem hatırlatıcı hem tek düğmeyle tüm araç belleğini sıfırlamak. */
  return el("section", { class: "aea-sifirla-kart aea-kompakt", "aria-label": "Belleği güvenle sıfırla" },
    el("div", { class: "aea-sifirla-metin" }, el("strong", { text: "🧹 Belleği güvenle sıfırla" }),
      el("span", { class: "aea-sifirla-ipucu", text: hatirlatma ? " — ortak cihazdaysan, işin bitince araç belleğini sil." : " — araçlarda açtığın dosya ve sonuçları tek düğmeyle sil." }), durum),
    dugme);
}

/* ---- Araç içindeki "Belleği … sıfırla/temizle" düğmeleri (gerçek kullanıcı tıklaması) ---- */
const SIFIRLA_YAZI = /belleği.*(sıfırla|temizle)/i;
document.addEventListener("click", async (o) => {
  if (!o.isTrusted) return;                                  // araçların kendi iç çağrıları (sekme değişimi kancaları) etkilenmez
  const b = o.target.closest?.("button");
  if (!b || b.hasAttribute("data-aea-atla") || b.classList.contains("dn-sifirla") || !SIFIRLA_YAZI.test(b.textContent || "")) return;
  const pane = b.closest("[data-ca-pane]"); if (!pane) return;
  const arac = pane.getAttribute("data-ca-pane");
  o.preventDefault(); o.stopImmediatePropagation();
  const ok = await onayIste({ baslik: "Bu alanın belleği sıfırlansın mı?", metin: ["Buradaki dosyalar, sonuçlar, önizlemeler ve ekrandaki eski işlem bilgileri silinecek. Sunucuya geçici kopya gönderdiysen o da temizlenir.", ...uyariMetinleri(arac)] });
  if (!ok) return;
  b.click();                                                 // aracın kendi temizliği (güvenilmez tıklama → bu dinleyici atlar)
  for (let i = 0; i < 20 && b.disabled; i++) await new Promise((r) => setTimeout(r, 250));   // sunucu temizliği bitsin (en çok ~5 sn)
  await new Promise((r) => setTimeout(r, 250));
  if (baskaAraccaCalisan(arac)) { bilgiToast("✔ Bu alan sıfırlandı. Başka bir araçta işlem sürdüğü için sayfa yenilenmedi."); return; }
  try { await tamSayfaSifirla(); } catch { /* sayfa zaten temizlendi */ }
}, true);
