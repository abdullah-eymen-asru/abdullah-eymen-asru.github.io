// Yetki Ayarları sayfasının EN ÜSTÜ (YALNIZCA Site Sahibi): TEK "Yönetim modu" seçici (migration 0195).
//   Normal  → herkes Yetki Ayarları'ndaki ayarlarına göre çalışır
//   Yöneticiler kapalı → yalnızca Yöneticiler normal üye gibi olur (ana şalter)
//   ACİL KİLİT → Site Sahibi dışındaki HERKES kilitlenir
// Seçenek tek seferde seçilir; birbirini gizlice geçersiz kılan 2-3 ayrı düğme yoktur.
// Alt ayar: «Yöneticiler Yetki Ayarları sayfasını görsün» yalnızca Normal modda anlamlıdır.
import { onayIste } from "./onay-penceresi.js";

const el = (t, oz = {}, ...c) => { const n = document.createElement(t); for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : v); } n.append(...c.filter((x) => x != null)); return n; };
const ROLLER = ["admin", "manager", "editor", "special_user", "user"];

const MODLAR = [
  { id: "normal", ad: "Normal", ozet: "Herkes Yetki Ayarları'ndaki ayarlarına göre çalışır.", ton: "ok" },
  { id: "yonetici", ad: "Yöneticiler kapalı", ozet: "Yalnızca Yöneticiler normal üye gibi olur; diğer roller etkilenmez.", ton: "uyari" },
  { id: "acil", ad: "ACİL KİLİT", ozet: "Site Sahibi dışındaki HERKES (Yönetici dahil) kilitlenir; yalnızca Ana Ekran, Panelim, Yedekleme, Yorumlarım kalır.", ton: "tehlike" },
];
const modOku = (d) => (d.acil ? "acil" : d.admin ? "normal" : "yonetici");

export async function sistemKilitleriKur(hedef, { supabase, katalog, bildir, adminYetkiAyari = false }) {
  hedef.querySelectorAll("#ya-ek-ayar").forEach((n) => n.remove());   // eski sürümden kalan, ikinci ve karışık düğme
  hedef.querySelectorAll(".sk-kutu").forEach((n) => n.remove());
  const kutu = el("section", { class: "sk-kutu", "aria-label": "Yönetim modu (yalnızca Site Sahibi)" },
    el("div", { class: "sk-baslik" }, el("h3", { text: "Yönetim modu" }), el("span", { class: "sk-rozet", text: "Yalnızca Site Sahibi" })));
  hedef.prepend(kutu);
  const { data, error } = await supabase.rpc("sistem_kilit_durumu");
  if (error) { kutu.append(el("p", { class: "muted", text: `Kilit durumu okunamadı (0195 migration çalıştı mı?): ${error.message}` })); return; }
  const durum = { acil: data?.acil_kilit === true, admin: data?.admin_sistem_erisimi !== false, yetki: !!adminYetkiAyari };

  const secici = el("div", { class: "sk-modlar", role: "radiogroup", "aria-label": "Yönetim modu" });
  const radyolar = {};
  for (const m of MODLAR) {
    const r = el("input", { type: "radio", name: "sk-mod", value: m.id, id: `sk-mod-${m.id}`, class: "sk-radyo" });
    radyolar[m.id] = r;
    secici.append(el("label", { class: `sk-mod sk-${m.ton}`, for: `sk-mod-${m.id}` }, r, el("span", { class: "sk-mod-ad", text: m.ad }), el("span", { class: "sk-mod-ozet muted", text: m.ozet })));
  }
  const yetkiGirdi = el("input", { type: "checkbox", class: "ui-surgu", id: "sk-yetki" });
  yetkiGirdi.checked = durum.yetki;
  const yetkiKutu = el("div", { class: "sk-alt" }, yetkiGirdi, el("label", { for: "sk-yetki", class: "sk-metin" },
    el("strong", { text: "Yöneticiler bu Yetki Ayarları sayfasını da görsün" }),
    el("span", { class: "muted", text: "Açıkken Yöneticiler bu tabloyu görür ve Yönetici DIŞI roller için özellik açıp kapatabilir. Kapalıyken bu sayfayı hiç göremezler. Yalnızca «Normal» modda geçerlidir." })));
  const sonuc = el("p", { class: "muted sk-sonuc", role: "status", "aria-live": "polite" });
  kutu.append(secici, yetkiKutu, sonuc);

  const goster = () => {
    const mod = modOku(durum);
    for (const m of MODLAR) { radyolar[m.id].checked = m.id === mod; radyolar[m.id].closest("label").classList.toggle("sk-secili", m.id === mod); }
    yetkiGirdi.disabled = mod !== "normal";
    yetkiKutu.classList.toggle("sk-pasif", mod !== "normal");
    yetkiKutu.title = mod !== "normal" ? "Yalnızca «Normal» modda geçerlidir." : "";
  };
  goster();

  async function dogrula() {
    const anahtarlar = [...new Set(katalog.map((o) => o.anahtar))];
    let acikKalan = 0, toplam = 0;
    for (const rol of ROLLER) {
      const yanitlar = await Promise.all(anahtarlar.map((a) => supabase.rpc("ozellik_erisimi_var_mi", { p_ozellik: a, p_rol: rol }).then((r) => (r.error ? null : r.data)).catch(() => null)));
      for (const y of yanitlar) { if (y === null) continue; toplam++; if (y === true) acikKalan++; }
    }
    return { acikKalan, toplam };
  }

  const ONAYLAR = {
    acil: { baslik: "ACİL KİLİT açılsın mı?", tehlikeli: true, onayMetin: "Evet, herkesi kilitle", ozet: ["− Site Sahibi dışındaki TÜM roller (Yönetici dahil) hemen yetkisiz kalır", "~ Giriş yapmış kullanıcılar bir sonraki sorguda / yenilemede etkilenir", "+ Ayarlar silinmez; kilidi buradan istediğin an kaldırırsın"] },
    yonetici: { baslik: "Yöneticiler kapatılsın mı?", tehlikeli: true, onayMetin: "Evet, yöneticileri üye yap", ozet: ["− Tüm Yöneticiler normal üye gibi davranır (menü + sunucu yetkileri)", "+ Diğer roller ve tüm ayarlar etkilenmez, hiçbir şey silinmez"] },
    normal: { baslik: "Normal moda dönülsün mü?", onayMetin: "Evet, normale dön", ozet: ["+ Kilit / yönetici kısıtı kalkar", "+ Herkes kendi Yetki Ayarları'ndaki yetkilerine döner"] },
  };

  async function modDegistir(yeni) {
    const eski = modOku(durum);
    if (yeni === eski) return;
    goster();   // onaya kadar eski seçim görünür
    if (!(await onayIste(ONAYLAR[yeni]))) return;
    Object.values(radyolar).forEach((r) => { r.disabled = true; });
    try {
      const istek = yeni === "acil"
        ? [["owner_acil_kilit_ayarla", { p_acik: true }]]
        : [["owner_acil_kilit_ayarla", { p_acik: false }], ["owner_admin_sistem_erisimi_ayarla", { p_acik: yeni === "normal" }]];
      for (const [fn, arg] of istek) { const { error: e } = await supabase.rpc(fn, arg); if (e) throw e; }
      durum.acil = yeni === "acil"; if (yeni !== "acil") durum.admin = yeni === "normal";
    } catch (e) { bildir?.(`Kaydedilemedi: ${e.message || e}`, "error"); Object.values(radyolar).forEach((r) => { r.disabled = false; }); goster(); return; }
    Object.values(radyolar).forEach((r) => { r.disabled = false; });
    goster();
    sonuc.textContent = "Doğrulanıyor…";
    const d = await dogrula();
    sonuc.textContent = yeni === "acil"
      ? (d.acikKalan === 0 ? `✅ ACİL KİLİT AÇIK — ${d.toplam} özellik×rol denetlendi; Site Sahibi dışında hiçbir rolde açık özellik yok.` : `⚠ ${d.acikKalan}/${d.toplam} denetimde hâlâ açık görünüyor; sayfayı yenileyip tekrar dene.`)
      : yeni === "yonetici" ? "Yöneticiler artık normal üye gibi." : "Normal mod: herkes kendi ayarlarıyla çalışıyor.";
    bildir?.(`Yönetim modu: ${MODLAR.find((m) => m.id === yeni).ad}.`, yeni === "acil" ? "warning" : "success");
  }
  for (const m of MODLAR) radyolar[m.id].addEventListener("change", () => modDegistir(m.id));

  yetkiGirdi.addEventListener("change", async () => {
    const hedefDurum = yetkiGirdi.checked; yetkiGirdi.disabled = true;
    const { error: e } = await supabase.rpc("owner_kapali_ozellik_ayarla", { p_ozellik: "yetki_ayarlari", p_rol: "admin", p_acik: hedefDurum });
    yetkiGirdi.disabled = false;
    if (e) { yetkiGirdi.checked = !hedefDurum; bildir?.(`Kaydedilemedi: ${e.message}`, "error"); return; }
    durum.yetki = hedefDurum;
    sonuc.textContent = `Yöneticilerin Yetki Ayarları sayfası: ${hedefDurum ? "AÇIK" : "kapalı"}.`;
  });
}
