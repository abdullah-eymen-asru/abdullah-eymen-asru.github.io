// Yetki Ayarları sayfasının EN ÜSTÜNDE (YALNIZCA Site Sahibi): 3 kademeli şalter kartı (migration 0195):
//   1) ACİL KİLİT  2) Yöneticiler (ana şalter)  3) └ Yetki Ayarları sayfası (yalnızca 2. açıkken anlamlı; eski «Adminler Yetki Ayarları'na erişebilsin» ayarı).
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

export async function sistemKilitleriKur(hedef, { supabase, katalog, bildir, adminYetkiAyari = false }) {
  const kutu = el("section", { class: "sk-kutu", "aria-label": "Yönetim şalterleri (yalnızca Site Sahibi)" },
    el("div", { class: "sk-baslik" }, el("h3", { text: "Yönetim şalterleri" }), el("span", { class: "sk-rozet", text: "Yalnızca Site Sahibi" })),
    el("p", { class: "muted sk-giris", text: "Yukarıdan aşağıya doğru daralan 3 kademe: acil kilit herkesi, ana şalter yalnızca Yöneticileri, alt ayar ise Yöneticilerin yalnızca bu sayfayı kullanmasını yönetir." }));
  hedef.prepend(kutu);
  const { data, error } = await supabase.rpc("sistem_kilit_durumu");
  if (error) { kutu.append(el("p", { class: "muted", text: `Kilit durumu okunamadı (0195 migration çalıştı mı?): ${error.message}` })); return; }
  let durum = { acil: data?.acil_kilit === true, admin: data?.admin_sistem_erisimi !== false, yetki: !!adminYetkiAyari };

  const acil = surguSatiri("sk-acil", "1 · ACİL KİLİT", "Açılınca Site Sahibi dışındaki herkes (Yönetici dahil) tüm özelliklerini kaybeder; yeni eklenen özellikler de kapalı gelir. Yalnızca Ana Ekran, Panelim, Yedekleme ve Yorumlarım kalır. Ayarlar silinmez, kapatınca geri gelir.", durum.acil);
  acil.satir.classList.add("sk-tehlike");
  const yonetici = surguSatiri("sk-yonetici", "2 · Yöneticiler (ana şalter)", "Kapalıyken tüm Yöneticiler normal üye gibi davranır (menü ve sunucu yetkileri). Açıkken Yöneticiler Yetki Ayarları'nda kendilerine tanınan yetkileri kullanır.", durum.admin);
  const yetki = surguSatiri("sk-yetki", "Yetki Ayarları sayfasını kullanabilsinler", "Yalnızca bu sayfa: açıkken Yöneticiler tablodaki yetkileri (Yönetici dışı roller için) açıp kapatabilir. Kapalıyken Yöneticiler bu sayfayı hiç göremez; kendi yetkileri değişmez. Ana şalter kapalıyken etkisizdir.", durum.yetki);
  yetki.satir.classList.add("sk-alt");
  const sonuc = el("p", { class: "muted sk-sonuc", role: "status", "aria-live": "polite" });
  kutu.append(acil.satir, yonetici.satir, yetki.satir, sonuc);
  const altGuncelle = () => { const pasif = durum.acil || !durum.admin; yetki.satir.classList.toggle("sk-pasif", pasif); yetki.satir.title = pasif ? "Ana şalter kapalı ya da acil kilit açık: bu ayar şu an etkisiz." : ""; };
  altGuncelle();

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
      ? { baslik: "ACİL KİLİT açılsın mı?", tehlikeli: true, onayMetin: "Evet, herkesi kilitle", ozet: ["Site Sahibi dışındaki TÜM roller (Yönetici dahil) hemen yetkisiz kalır. Giriş yapmış kullanıcılar bir sonraki sorguda ve sayfa yenilemesinde etkilenir."], not: "Kilidi istediğin an buradan kapatabilirsin." }
      : { baslik: "ACİL KİLİT kapatılsın mı?", onayMetin: "Evet, kilidi kaldır", ozet: ["Roller kendi Yetki Ayarları'ndaki önceki yetkilerine döner (kilit sırasında ayarlar silinmez)."] });
    if (!ok) return;
    acil.girdi.disabled = true;
    const { error: e } = await supabase.rpc("owner_acil_kilit_ayarla", { p_acik: hedefDurum });
    acil.girdi.disabled = false;
    if (e) { bildir?.(`Kaydedilemedi: ${e.message}`, "error"); return; }
    acil.girdi.checked = hedefDurum; durum.acil = hedefDurum; altGuncelle();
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
      ? { baslik: "Yönetici sistem erişimi AÇILSIN mı?", onayMetin: "Evet, aç", ozet: ["Yöneticiler Yetki Ayarları'nda kendilerine tanınan yetkilere yeniden kavuşur."] }
      : { baslik: "Yönetici sistem erişimi KAPATILSIN mı?", tehlikeli: true, onayMetin: "Evet, yöneticileri üye yap", ozet: ["Tüm Yöneticiler normal üye gibi davranır; yönetim sekmeleri ve sunucu yetkileri kapanır. Ayarları silinmez."] });
    if (!ok) return;
    yonetici.girdi.disabled = true;
    const { error: e } = await supabase.rpc("owner_admin_sistem_erisimi_ayarla", { p_acik: hedefDurum });
    yonetici.girdi.disabled = false;
    if (e) { bildir?.(`Kaydedilemedi: ${e.message}`, "error"); return; }
    yonetici.girdi.checked = hedefDurum; durum.admin = hedefDurum; altGuncelle();
    sonuc.textContent = hedefDurum ? "Yönetici erişimi AÇIK." : "Yönetici erişimi KAPALI — yöneticiler normal üye gibi.";
  });

  yetki.girdi.addEventListener("change", async () => {
    const k = yetki.girdi, hedefDurum = k.checked; k.disabled = true;
    const { error: e } = await supabase.rpc("owner_kapali_ozellik_ayarla", { p_ozellik: "yetki_ayarlari", p_rol: "admin", p_acik: hedefDurum });
    k.disabled = false;
    if (e) { k.checked = !hedefDurum; bildir?.(`Kaydedilemedi: ${e.message}`, "error"); return; }
    durum.yetki = hedefDurum;
    sonuc.textContent = `Yöneticilerin Yetki Ayarları sayfası: ${hedefDurum ? "AÇIK" : "kapalı"}.`;
    bildir?.(`Adminlerin Yetki Ayarları'na erişimi: ${hedefDurum ? "AÇIK" : "kapalı"}.`, "success");
  });
}
