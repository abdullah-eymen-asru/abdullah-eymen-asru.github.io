// Yetki Ayarları › Özellikler altına (YALNIZCA Site Sahibi): ACİL KİLİT + YÖNETİCİ SİSTEM ERİŞİMİ ana şalteri (migration 0195).
// - ACİL KİLİT açıkken Site Sahibi DIŞINDAKİ tüm roller (gelecekte eklenecek özellikler dahil) sunucuda ve menüde yetkisiz kalır.
// - Yönetici ana şalteri kapalıyken Yönetici, normal üye gibi davranır.
// Her iki yönde onay penceresi; kilit açıldığında "herkes gerçekten kapandı mı" doğrulaması yapılır.
import { onayIste } from "./onay-penceresi.js";

const el = (t, oz = {}, ...c) => { const n = document.createElement(t); for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : v); } n.append(...c.filter((x) => x != null)); return n; };
const ROLLER = ["admin", "manager", "editor", "special_user", "user"];

function surguSatiri(kimlik, baslik, aciklama, acik) {
  const girdi = el("input", { type: "checkbox", class: "ui-surgu", id: kimlik });
  girdi.checked = !!acik;
  return { girdi, satir: el("div", { class: "sk-satir" }, girdi, el("label", { for: kimlik, class: "sk-metin" }, el("strong", { text: baslik }), el("span", { class: "muted", text: aciklama }))) };
}

export async function sistemKilitleriKur(hedef, { supabase, katalog, bildir }) {
  const kutu = el("section", { class: "sk-kutu", "aria-label": "Sistem kilitleri (yalnızca Site Sahibi)" }, el("h3", { text: "🔒 Sistem kilitleri (yalnızca Site Sahibi)" }));
  hedef.append(kutu);
  const { data, error } = await supabase.rpc("sistem_kilit_durumu");
  if (error) { kutu.append(el("p", { class: "muted", text: `Kilit durumu okunamadı (0195 migration çalıştı mı?): ${error.message}` })); return; }
  let durum = { acil: data?.acil_kilit === true, admin: data?.admin_sistem_erisimi !== false };

  const acil = surguSatiri("sk-acil", "ACİL KİLİT", "Açılınca Site Sahibi dışındaki herkes (Yönetici dahil) tüm özelliklerini kaybeder; ileride eklenen özellikler de kapalı gelir. Yalnızca Ana Ekran, Panelim, Yedekleme ve Yorumlarım kalır. Site Sahibi hiçbir şey kaybetmez.", durum.acil);
  const yonetici = surguSatiri("sk-yonetici", "Yönetici sistem erişimi (ana şalter)", "Kapatılırsa tüm Yöneticiler normal üye gibi davranır (menü ve sunucu yetkileri). Tek hamlede açılıp kapanır.", durum.admin);
  const sonuc = el("p", { class: "muted sk-sonuc", role: "status", "aria-live": "polite" });
  kutu.append(acil.satir, yonetici.satir, sonuc);

  async function dogrula(beklenenKapali) {
    // Katalogdaki her özellik × her rol için sunucunun "erişim var mı" cevabını sorar; kilitliyken hepsi false olmalı.
    const anahtarlar = [...new Set(katalog.map((o) => o.anahtar))];
    let acikKalan = 0, toplam = 0;
    for (const rol of ROLLER) {
      const yanitlar = await Promise.all(anahtarlar.map((a) => supabase.rpc("ozellik_erisimi_var_mi", { p_ozellik: a, p_rol: rol }).then((r) => (r.error ? null : r.data)).catch(() => null)));
      for (const y of yanitlar) { if (y === null) continue; toplam++; if (y === true) acikKalan++; }
    }
    return beklenenKapali ? { tamam: acikKalan === 0, acikKalan, toplam } : { tamam: true, acikKalan, toplam };
  }

  acil.girdi.addEventListener("change", async () => {
    const hedefDurum = acil.girdi.checked;
    acil.girdi.checked = !hedefDurum;   // onaya kadar eski konum
    const ok = await onayIste(hedefDurum
      ? { baslik: "ACİL KİLİT açılsın mı?", tehlikeli: true, onayMetin: "Evet, herkesi kilitle", ozet: "Site Sahibi dışındaki TÜM roller (Yönetici dahil) hemen yetkisiz kalır. Giriş yapmış kullanıcılar bir sonraki sorguda ve sayfa yenilemesinde etkilenir.", not: "Kilidi istediğin an buradan kapatabilirsin." }
      : { baslik: "ACİL KİLİT kapatılsın mı?", onayMetin: "Evet, kilidi kaldır", ozet: "Roller kendi Yetki Ayarları'ndaki önceki yetkilerine döner (kilit sırasında ayarlar silinmez)." });
    if (!ok) return;
    acil.girdi.disabled = true;
    const { error: e } = await supabase.rpc("owner_acil_kilit_ayarla", { p_acik: hedefDurum });
    acil.girdi.disabled = false;
    if (e) { bildir?.(`Kaydedilemedi: ${e.message}`, "error"); return; }
    acil.girdi.checked = hedefDurum; durum.acil = hedefDurum;
    sonuc.textContent = "Doğrulanıyor…";
    const d = await dogrula(hedefDurum);
    sonuc.textContent = hedefDurum
      ? (d.tamam ? `✅ Doğrulandı: ${d.toplam} özellik×rol denetlendi; Site Sahibi dışında hiçbir rolde açık özellik yok.` : `⚠ ${d.acikKalan}/${d.toplam} denetimde hâlâ açık görünüyor; sayfayı yenileyip tekrar dene.`)
      : `Kilit kaldırıldı (${d.toplam} özellik×rol denetlendi).`;
    bildir?.(hedefDurum ? "Acil kilit AÇIK." : "Acil kilit kapatıldı.", hedefDurum ? "warning" : "success");
  });

  yonetici.girdi.addEventListener("change", async () => {
    const hedefDurum = yonetici.girdi.checked;
    yonetici.girdi.checked = !hedefDurum;
    const ok = await onayIste(hedefDurum
      ? { baslik: "Yönetici sistem erişimi AÇILSIN mı?", onayMetin: "Evet, aç", ozet: "Yöneticiler Yetki Ayarları'nda kendilerine tanınan yetkilere yeniden kavuşur." }
      : { baslik: "Yönetici sistem erişimi KAPATILSIN mı?", tehlikeli: true, onayMetin: "Evet, yöneticileri üye yap", ozet: "Tüm Yöneticiler normal üye gibi davranır; yönetim sekmeleri ve sunucu yetkileri kapanır. Ayarları silinmez." });
    if (!ok) return;
    yonetici.girdi.disabled = true;
    const { error: e } = await supabase.rpc("owner_admin_sistem_erisimi_ayarla", { p_acik: hedefDurum });
    yonetici.girdi.disabled = false;
    if (e) { bildir?.(`Kaydedilemedi: ${e.message}`, "error"); return; }
    yonetici.girdi.checked = hedefDurum;
    sonuc.textContent = hedefDurum ? "Yönetici erişimi AÇIK." : "Yönetici erişimi KAPALI — yöneticiler normal üye gibi.";
  });
}
