/*
 * assets/js/auth/hesap-var-mi.js — "Hesabım ve verilerim var mı?" sayfası (KVKK/GDPR). Edge Function: hesap-var-mi (migration 0185).
 * Özellik yönetici tarafından KAPATILMIŞSA form devre dışı kalır. Turnstile: Kontrol Merkezi'nde bu sayfa (alan adı bazlı da) kapalıysa widget gizlenir, belirteç istenmez.
 * Ekran HER ZAMAN aynı nötr cevabı verir; gerçek sonuç yalnızca o e-posta adresine gönderilen e-postada yazar. Hesap oluşturulmaz.
 */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../core/supabase-client.js";
import { captchaTokenAl, captchaSayfaHazirla } from "./turnstile.js";
import { turnstileDurum } from "./turnstile-merkez.js";
import { hesapSorguAcikMi, KAPALI_METNI } from "./hesap-sorgu-durum.js";

const $ = (id) => document.getElementById(id);
const gecerli = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

/** Süreyi okunur yaz: 5400 sn → "yaklaşık 1 saat 30 dakika". */
function beklemeYazi(sn) {
  const n = Math.max(1, Math.round(Number(sn) / 60) || 60), s = Math.floor(n / 60), d = n % 60;
  return s ? `yaklaşık ${s} saat${d ? ` ${d} dakika` : ""}` : `yaklaşık ${n} dakika`;
}
/* Limit mesajı yalnızca SAYAÇLARA dayanır (kaç sorgu yapıldı); e-postanın bir hesabı olup olmadığını ifşa etmez. */
function limitMetni(limit, bekleSn) {
  const sure = beklemeYazi(bekleSn);
  if (limit === "eposta") return `Bu e-posta adresi için günlük sorgu sınırına ulaşıldı; yeni e-posta GÖNDERİLMEDİ. ${sure} sonra tekrar deneyebilirsin. Daha önce yaptığın sorgunun sonucu e-postana gelmiş olabilir: gelen kutunu ve spam klasörünü kontrol et.`;
  if (limit === "ip") return `Bu internet bağlantısından kısa sürede çok fazla sorgu yapıldı; güvenlik için günlük sınıra ulaşıldı ve e-posta GÖNDERİLMEDİ. ${sure} sonra tekrar dene.`;
  if (limit === "global") return `Bu hizmet bugün çok fazla sorgu aldı ve günlük genel sınır doldu; e-posta GÖNDERİLMEDİ. ${sure} sonra tekrar dene.`;
  return `Günlük sorgu sınırına ulaşıldı; e-posta GÖNDERİLMEDİ. ${sure} sonra tekrar dene.`;
}

function goster(kutu, metin, tip) { kutu.textContent = metin; kutu.className = `auth-message auth-message--${tip}`; kutu.hidden = false; }

function basla() {
  const form = $("hesap-var-mi-form"); if (!form) return;
  const msg = $("auth-message"); const btn = form.querySelector("button[type=submit]");
  const kapat = () => { goster(msg, KAPALI_METNI, "error"); btn.disabled = true; form.elements.email.disabled = true; form.querySelector("#turnstile-kutu")?.setAttribute("hidden", ""); };
  hesapSorguAcikMi().then((acik) => { if (!acik) kapat(); });
  captchaSayfaHazirla();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const eposta = String(form.elements.email.value || "").trim();
    if (!gecerli(eposta)) return goster(msg, "Geçerli bir e-posta adresi gir.", "error");
    btn.disabled = true; msg.hidden = true;
    try {
      // Turnstile bu sayfa için kapalıysa (genel ayar, modül ya da alan adı) belirteç istenmez; sunucu da aynı kararı verir.
      const d = await turnstileDurum();
      const belirtec = d.etkin !== false && d.moduller?.hesap_sorgu !== false ? await captchaTokenAl() : "";
      const r = await fetch(`${SUPABASE_URL}/functions/v1/hesap-var-mi`, {
        method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
        body: JSON.stringify({ eposta, belirtec: belirtec || "" }),
      });
      if (r.status === 429) { let j = {}; try { j = await r.clone().json(); } catch { /* yok say */ } return goster(msg, limitMetni(j?.limit, j?.bekle_sn || Number(r.headers.get("Retry-After")) || 3600), "error"); }
      if (r.status === 403) { let k = ""; try { k = (await r.clone().json())?.error || ""; } catch { /* yok say */ } if (k === "kapali") return kapat(); }
      if (r.status === 503) { let k = ""; try { k = (await r.clone().json())?.error || ""; } catch { /* yok say */ } if (k === "turnstile_yapilandirma") return goster(msg, "Güvenlik doğrulaması sunucuda yapılandırılmamış. Site yönetimiyle iletişime geç.", "error"); }
      if (r.status === 503) return goster(msg, "Bu özellik henüz yapılandırılmamış (e-posta servisi kurulmamış). Site yönetimiyle iletişime geç.", "error");
      if (r.status === 403) return goster(msg, "Güvenlik doğrulaması tamamlanamadı. Sayfayı yenileyip tekrar dene.", "error");
      if (!r.ok) return goster(msg, "İstek gönderilemedi. Biraz sonra tekrar dene.", "error");
      goster(msg, "Sorgun alındı. Sonucu (hesap var ya da yok) yalnızca yazdığın e-posta adresine gönderdik; birkaç dakika içinde gelen kutunu ve spam klasörünü kontrol et. Güvenliğin için sonuç bu ekranda gösterilmez.", "success");
    } catch { goster(msg, "Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.", "error"); }
    finally { btn.disabled = false; }
  });
}
basla();
