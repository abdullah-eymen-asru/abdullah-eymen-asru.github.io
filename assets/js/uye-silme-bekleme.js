/*
 * assets/js/uye-silme-bekleme.js — Üye Ayarları › "Bekleyen silmeler" paneli (migration 0183).
 * ---------------------------------------------------------------------------------------------
 *  • Site sahibi üye silince: hesap + veriler "geri alma süresi" boyunca AYNEN kalır → süre dolunca otomatik kalıcı silinir (+ makbuz).
 *  • Yönetici silme TALEBİ açınca: site sahibi onaylar/reddeder; hiçbir şey yapmazsa N gün sonra otomatik silinir (+ makbuz).
 *  • Süreler (saniye/dakika/saat/gün) burada ayarlanır (yalnızca site sahibi).
 *  • Süreye az kalınca bildirim görünür; "Kapat" bildirimi yalnızca o kişi için gizler.
 * CSP-uyumlu: innerHTML yok; metinler textContent ile yazılır.
 */
import { maskele } from "./core/uye-kimlik.js";
import { supabase } from "./core/supabase-client.js";
import { el } from "./donusturucu/ortak.js";
import { hata as trHata } from "./core/hata-metni.js";

const EDGE = "https://eahvcirspmvntffzphye.supabase.co/functions/v1/delete-account";
const BIRIMLER = [["sn", "saniye", 1], ["dk", "dakika", 60], ["sa", "saat", 3600], ["gun", "gün", 86400]];

export function sureYaz(sn) {
  sn = Math.max(0, Math.round(sn));
  if (sn < 60) return `${sn} sn`;
  if (sn < 3600) return `${Math.floor(sn / 60)} dk ${sn % 60} sn`;
  if (sn < 86400) return `${Math.floor(sn / 3600)} sa ${Math.floor((sn % 3600) / 60)} dk`;
  return `${Math.floor(sn / 86400)} gün ${Math.floor((sn % 86400) / 3600)} sa`;
}
function enUygunBirim(sn) { for (const b of [...BIRIMLER].reverse()) if (sn >= b[2] && sn % b[2] === 0) return b; return BIRIMLER[0]; }

/** Süre giriş satırı (sayı + birim). deger(): saniye. */
function sureAlani(baslik, aciklama, ilkSn, enAz = 0) {
  const [kisa, , carpan] = enUygunBirim(ilkSn || 0);
  const sayi = el("input", { type: "number", min: "0", step: "1", value: String(Math.round((ilkSn || 0) / carpan)), class: "sb-sayi", "aria-label": baslik });
  const birim = el("select", { class: "sb-birim", "aria-label": `${baslik} birimi` }, ...BIRIMLER.map(([k, ad]) => { const o = el("option", { value: k, text: ad }); if (k === kisa) o.selected = true; return o; }));
  const satir = el("div", { class: "sb-alan" }, el("label", { class: "sb-baslik", text: baslik }), el("div", { class: "sb-giris" }, sayi, birim), el("small", { class: "muted", text: aciklama }));
  return { satir, deger: () => Math.max(enAz, Math.round(Number(sayi.value || 0) * (BIRIMLER.find((b) => b[0] === birim.value)?.[2] || 1))) };
}

export async function silmeBeklemeKur(kok, { owner = false, yenile } = {}) {
  let liste = [], ayar = null, ucTarih = 0, zamanlayici = null, mesgul = false, sonTetik = 0;
  const durum = el("p", { class: "muted", role: "status", "aria-live": "polite" });
  const bildirimKutu = el("div", { class: "sb-bildirimler" });
  const listeKutu = el("div", { class: "sb-liste" });
  const ayarKutu = el("div", { class: "sb-ayar" });
  const baslik = el("h3", { text: "Bekleyen üye silmeleri" });
  const aciklama = el("p", { class: "muted", text: owner
    ? "Sildiğin üyeler hemen yok olmaz: geri alma süresi boyunca hesap ve tüm veriler aynen kalır. Süre dolunca hesap kalıcı silinir ve otomatik bir silme makbuzu oluşur. Yöneticilerin silme talepleri senin onayına düşer."
    : "Silme talebin site sahibinin onayına gider. Onaylanırsa ya da süre dolarsa hesap kalıcı silinir (silme makbuzu otomatik oluşur). Talebini süre dolmadan geri çekebilirsin." });
  const bilgiSeridi = el("ul", { class: "sb-bilgi-seridi" },
    el("li", {}, el("b", { text: "⏳ Beklemede = silinmiş DEĞİL. " }), "Süre dolana kadar hesap ve veriler aynen durur; silme makbuzu henüz oluşmaz."),
    el("li", {}, el("b", { text: "🔒 Bu sırada giriş kapalı. " }), "Bekleyen üye hesabına giremez; silme geri alınırsa ya da reddedilirse giriş yeniden açılır."),
    el("li", {}, el("b", { text: "🧾 Makbuz yalnızca kalıcı silmede. " }), "Hesap gerçekten silindiği anda otomatik oluşur. Silinen kişi isterse aynı e-postayla yeniden, sıfırdan kayıt olabilir."),
    el("li", {}, el("b", { text: "👤 Üyenin kendi silmesi ayrı. " }), "Üye kendi hesabını silerse 30 gün içinde giriş yaparak iptal edebilir; bu panel onu etkilemez."));
  const kapsayici = el("section", { class: "sb-kok", "aria-label": "Bekleyen üye silmeleri" }, baslik, aciklama, bilgiSeridi, bildirimKutu, listeKutu, ayarKutu, durum);
  kok.replaceChildren(kapsayici);

  const jwt = async () => (await supabase.auth.getSession()).data?.session?.access_token;
  async function uygulaTetikle() {
    try { const t = await jwt(); if (!t || !owner) return; await fetch(EDGE, { method: "POST", headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" }, body: JSON.stringify({ mod: "bekleyen_uygula" }), cache: "no-store" }); } catch { /* zamanlanmış iş zaten uygular */ }
  }
  async function getir() {
    const { data, error } = await supabase.rpc("bekleyen_silmeler_getir");
    if (error) { if (/does not exist|PGRST202|42883|schema cache/i.test(String(error.message || ""))) { kapsayici.hidden = true; return false; } throw error; }
    liste = Array.isArray(data) ? data : []; ucTarih = Date.now(); return true;
  }
  const kalanSn = (b) => Math.max(0, b.kalan_sn - (Date.now() - ucTarih) / 1000);
  const uyariEsigi = (b) => Math.min(ayar?.uyari_sn ?? 86400, Math.max(60, b.toplam_sn * 0.5));

  async function karar(b, k, soru) {
    if (mesgul || !window.confirm(soru)) return;
    mesgul = true; durum.textContent = "İşleniyor…";
    try {
      const { error } = await supabase.rpc("bekleyen_silme_karar", { p_id: b.id, p_karar: k });
      if (error) throw error;
      if (k === "onayla") { durum.textContent = "Onaylandı; hesap siliniyor…"; await uygulaTetikle(); }
      durum.textContent = k === "geri_al" ? "Silme geri alındı; üye aynen devam ediyor." : k === "reddet" ? "Talep reddedildi." : "Silme onaylandı ve uygulandı (makbuz oluştu).";
      await tazele(); yenile?.();
    } catch (h) { durum.textContent = trHata(h, "İşlem yapılamadı."); } finally { mesgul = false; }
  }
  function ciz() {
    kapsayici.hidden = !(liste.length || owner);
    // Bildirimler: süresi dolmaya az kalanlar (kişiye özel kapatılabilir)
    bildirimKutu.replaceChildren(...liste.filter((b) => !b.bildirim_kapali && kalanSn(b) <= uyariEsigi(b)).map((b) => {
      const kapat = el("button", { type: "button", class: "btn-secondary sb-kapat", text: "Kapat" });
      kapat.addEventListener("click", async () => { b.bildirim_kapali = true; ciz(); try { await supabase.rpc("bekleyen_silme_bildirim_kapat", { p_id: b.id }); } catch { /* yok say */ } });
      const sure = el("strong", { class: "sb-sure", "data-id": b.id, text: sureYaz(kalanSn(b)) });
      return el("div", { class: "sb-bildirim", role: "alert" }, el("span", {}, "⏳ ", el("strong", { text: b.ad || maskele(b.eposta) || "Üye" }), b.durum === "onay_bekliyor" ? " için silme talebi onay bekliyor; süre dolunca otomatik silinecek. Kalan: " : " hesabı kalıcı silinmek üzere. Geri almak için kalan: ", sure), kapat);
    }));
    listeKutu.replaceChildren(...(liste.length ? liste.map((b) => {
      const onayBekler = b.durum === "onay_bekliyor";
      const butonlar = [];
      if (owner || b.benim_talebim) { const g = el("button", { type: "button", class: "btn-secondary", text: onayBekler && !owner ? "Talebi geri çek" : "Geri al" }); g.addEventListener("click", () => karar(b, "geri_al", `${b.ad || maskele(b.eposta) || "Üye"} için silme iptal edilsin mi? Üye aynen devam eder.`)); butonlar.push(g); }
      if (owner && onayBekler) {
        const o = el("button", { type: "button", class: "btn-danger", text: "Onayla ve sil" }); o.addEventListener("click", () => karar(b, "onayla", `${b.ad || maskele(b.eposta) || "Üye"} hesabı HEMEN kalıcı silinsin mi? Bu işlem geri alınamaz.`));
        const r = el("button", { type: "button", class: "btn-secondary", text: "Reddet" }); r.addEventListener("click", () => karar(b, "reddet", `${b.ad || maskele(b.eposta) || "Üye"} için yönetici talebi reddedilsin mi?`)); butonlar.push(o, r);
      }
      return el("div", { class: "sb-satir" },
        el("div", { class: "sb-bilgi" }, el("strong", { text: b.ad || maskele(b.eposta) || "Üye" }), b.ad && b.eposta ? el("span", { class: "muted", text: ` · ${maskele(b.eposta)}` }) : null,
          el("small", { class: "muted", text: onayBekler ? `Yönetici talebi — site sahibi onayı bekliyor; onaylanmazsa süre dolunca otomatik silinir.` : b.talep_eden_rol === "owner" ? "Site sahibi sildi — geri alma süresi işliyor; dolunca kalıcı silinir." : "Onaylandı — siliniyor." })),
        el("progress", { class: "sb-ilerleme", "data-id": b.id, max: String(Math.max(1, b.toplam_sn)), value: String(Math.max(0, b.toplam_sn - kalanSn(b))), "aria-label": "Geçen süre" }),
        el("div", { class: "sb-sag" }, el("span", { class: "sb-sure", "data-id": b.id, text: `Kalan: ${sureYaz(kalanSn(b))}` }), ...butonlar));
    }) : [el("p", { class: "muted", text: "Şu an bekleyen silme yok." })]));
  }
  function ayarCiz() {
    if (!owner || !ayar) { ayarKutu.replaceChildren(); return; }
    const a = sureAlani("Geri alma süresi (site sahibi silince)", "Sildikten sonra bu süre boyunca geri alabilirsin. 0 = bekleme yok, hemen kalıcı silinir.", ayar.owner_geri_alma_sn, 0);
    const y = sureAlani("Yönetici talebi onay süresi", "Site sahibi bu süre içinde onaylamazsa/reddetmezse talep otomatik uygulanır (üye silinir).", ayar.yonetici_onay_sn, 60);
    const u = sureAlani("Bildirim zamanı", "Silmeye bu kadar süre kalınca (kısa süreli beklemelerde yarısı kalınca) panelde bildirim görünür.", ayar.uyari_sn, 0);
    const kaydet = el("button", { type: "button", class: "btn-primary", text: "💾 Süreleri kaydet" });
    kaydet.addEventListener("click", async () => {
      kaydet.disabled = true; durum.textContent = "";
      try { const { data, error } = await supabase.rpc("silme_bekleme_ayar_kaydet", { p_owner_sn: a.deger(), p_yonetici_sn: y.deger(), p_uyari_sn: u.deger() }); if (error) throw error; ayar = data; durum.textContent = "Süreler kaydedildi ✓ (yalnızca bundan sonraki silmelere uygulanır)."; }
      catch (h) { durum.textContent = trHata(h, "Kaydedilemedi."); } finally { kaydet.disabled = false; }
    });
    ayarKutu.replaceChildren(el("details", {}, el("summary", { text: "Süre ayarları (site sahibi)" }), a.satir, y.satir, u.satir, kaydet));
  }
  async function tazele() { try { if (await getir()) { ciz(); } } catch (h) { durum.textContent = trHata(h, "Bekleyen silmeler okunamadı."); } }

  if (owner || true) { try { const { data } = await supabase.rpc("silme_bekleme_ayar_getir"); ayar = data || null; } catch { /* 0183 yoksa gizlenir */ } }
  kok.addEventListener("sb:tazele", () => tazele());
  ayarCiz(); await tazele();
  // Geri sayım her saniye; sunucudan tazeleme 20 sn'de bir (sekme açıkken). Panel DOM'dan kalkınca durur.
  let say = 0;
  zamanlayici = setInterval(() => {
    if (!kok.isConnected) { clearInterval(zamanlayici); return; }
    if (document.hidden || !liste.length) { if (++say % 20 === 0 && !document.hidden) tazele(); return; }
    for (const pr of kapsayici.querySelectorAll("progress.sb-ilerleme")) { const b = liste.find((x) => x.id === pr.dataset.id); if (b) pr.value = Math.max(0, b.toplam_sn - kalanSn(b)); }
    for (const s of kapsayici.querySelectorAll(".sb-sure")) { const b = liste.find((x) => x.id === s.dataset.id); if (b) s.textContent = s.parentElement?.classList.contains("sb-sag") ? `Kalan: ${sureYaz(kalanSn(b))}` : sureYaz(kalanSn(b)); }
    if (++say % 20 === 0) tazele();
    if (liste.some((b) => kalanSn(b) <= 0) && Date.now() - sonTetik > 10000) { sonTetik = Date.now(); if (owner) uygulaTetikle().then(() => tazele().then(() => yenile?.())); else tazele().then(() => yenile?.()); }
  }, 1000);
}
