/*
 * assets/js/hesap-sorgu/hesap-sorgu-paneli.js — "Veri Sorgu Makbuzları" sekmesi (migration 0186 + 0187). Silme Makbuzları paneliyle AYNI mantık/tasarım:
 * sunucu tarafı sayfalama ("Daha fazla yükle"), arama + sonuç + tarih aralığı + sıralama, tümünü seç, tekil/toplu silme (onay penceresi),
 * detay penceresi, her sorgu için TEK TEK ve TOPLU dışa aktarma (PDF/TXT/CSV/JSON — sorgu-belge.js), saklama süresi (gün/ay/yıl) + otomatik silme,
 * spam sınırları (e-posta/IP/genel günlük; doğrulama kodu YOK) ve süresi dolanların listelenip silinmesi.
 * Yalnızca Site Sahibi + yetkisi açık Yönetici (hesap_sorgu_yetkili; gerçek yetki SQL'de). Makbuzda yalnızca MASKELİ e-posta vardır.
 * CSP: innerHTML / inline stil / inline betik YOK.
 */
import { supabase } from "../core/supabase-client.js";
import { hata as trHata } from "../core/hata-metni.js";
import { sorguAlanlari, sorguDisaAktar, sorguMetni, SONUC_ETIKET } from "./sorgu-belge.js";

const SAYFA = 100;
const TOPLU_TAVAN = 5000;
const sayi = (n) => Number(n || 0).toLocaleString("tr-TR");
function el(t, o = {}, ...c) {
  const e = document.createElement(t);
  for (const [k, v] of Object.entries(o)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v; else if (k === "text") e.textContent = v; else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const x of c.flat()) if (x != null && x !== false) e.append(x);
  return e;
}
const zamanTr = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", dateStyle: "medium", timeStyle: "medium" }).format(d) + " (UTC+3)"; };
const eksikMi = (h) => /does not exist|PGRST202|42883|42P01|PGRST205|schema cache/i.test(String(h?.message || ""));
const BIRIM = { gun: "gün", ay: "ay", yil: "yıl" };

function tarihAraligi(secim, ob, oe) {
  const s = new Date(); const g0 = new Date(s.getFullYear(), s.getMonth(), s.getDate());
  const gun = (n) => new Date(g0.getTime() - n * 86400000).toISOString();
  if (secim === "bugun") return { bas: g0.toISOString(), bit: null };
  if (secim === "7" || secim === "30" || secim === "365") return { bas: gun(Number(secim)), bit: null };
  if (secim === "ozel") {
    const b = ob ? new Date(`${ob}T00:00:00`) : null, e = oe ? new Date(new Date(`${oe}T00:00:00`).getTime() + 86400000) : null;
    return { bas: b && !Number.isNaN(b.getTime()) ? b.toISOString() : null, bit: e && !Number.isNaN(e.getTime()) ? e.toISOString() : null };
  }
  return { bas: null, bit: null };
}

export async function hesapSorguPaneliKur(kok) {
  if (!kok) return false;
  let yetkili = false;
  try { const r = await supabase.rpc("hesap_sorgu_yetkili"); yetkili = !r.error && r.data === true; } catch { yetkili = false; }
  if (!yetkili) { kok.replaceChildren(); return false; }     // fail-closed: yetki yoksa hiçbir şey çizilmez

  const durum = { satirlar: [], toplam: 0, secili: new Set(), sira: 0, dolanModu: false, ayar: null };
  const mesaj = el("div", { class: "auth-message", role: "status", hidden: true });
  const bildir = (t, tip = "info") => { mesaj.textContent = t; mesaj.className = `auth-message auth-message--${tip} ${tip}`; mesaj.hidden = !t; };

  // ── Aç/kapa ───────────────────────────────────────────────────
  const girdi = el("input", { type: "checkbox", id: "hs-acik", class: "ui-surgu", "data-ui-sessiz": true, role: "switch" });
  const anahtar = el("label", { class: "ts-surgu-satir", for: "hs-acik" },
    el("span", { class: "ts-surgu-metin" }, el("strong", { text: "“Hesabım ve verilerim var mı?” sorgusu açık" }),
      el("small", { class: "muted", text: "Kapalıyken kullanıcılar yeni sorgu yapamaz, giriş ekranındaki bağlantı pasifleşir ve sunucu hiçbir sorguyu kabul edip e-posta göndermez." })), girdi);
  try { const { data } = await supabase.rpc("hesap_sorgu_durum"); girdi.checked = data?.acik !== false; } catch { girdi.checked = true; }
  girdi.addEventListener("change", async () => {
    girdi.disabled = true; bildir("");
    try {
      const { data, error } = await supabase.rpc("hesap_sorgu_ac_kapa", { p_acik: girdi.checked });
      if (error) throw error;
      girdi.checked = data?.acik !== false;
      bildir(girdi.checked ? "Sorgu özelliği AÇILDI." : "Sorgu özelliği KAPATILDI; yeni sorgu kabul edilmeyecek.", "success");
    } catch (h) { girdi.checked = !girdi.checked; bildir(eksikMi(h) ? "Önce 0186 ve 0187 migration dosyalarını Supabase'de çalıştır." : trHata(h, "Kaydedilemedi."), "error"); }
    finally { girdi.disabled = false; }
  });

  // ── Filtreler ─────────────────────────────────────────────────
  const arama = el("input", { type: "search", class: "mk-girdi mk-arama", placeholder: "Tam e-posta adresi, Referans No ya da maskeli adres ara…", "aria-label": "Veri sorgu makbuzlarında ara", autocomplete: "off" });
  const sec = (etiket, secenekler) => {
    const s = el("select", { class: "mk-girdi", "aria-label": etiket }, secenekler.map(([v, t]) => el("option", { value: v, text: t })));
    return { kok: el("label", { class: "mk-alan" }, el("span", { text: etiket }), s), s };
  };
  const sonucL = sec("Sonuç", [["tumu", "Tümü"], ["bulundu", "Hesap bulundu"], ["bulunamadi", "Kayıt bulunamadı"], ["engellendi", "Sınır aşıldı (mail yok)"]]);
  const tarihL = sec("Tarih aralığı", [["tumu", "Tümü"], ["bugun", "Bugün"], ["7", "Son 7 Gün"], ["30", "Son 30 Gün"], ["365", "Son 1 Yıl"], ["ozel", "Özel aralık"]]);
  const siraL = sec("Sıralama", [["yeni", "En Yeni"], ["eski", "En Eski"]]);
  const ozelBas = el("input", { type: "date", class: "mk-girdi", "aria-label": "Başlangıç tarihi" });
  const ozelBit = el("input", { type: "date", class: "mk-girdi", "aria-label": "Bitiş tarihi" });
  const ozelKab = el("div", { class: "mk-ozel", hidden: true }, ozelBas, el("span", { text: "–" }), ozelBit);
  const dolanKutu = el("input", { type: "checkbox", id: "hs-dolan" });
  const dolanL = el("label", { class: "mk-hepsi" }, dolanKutu, el("span", { text: "Yalnızca süresi dolanlar" }));

  // ── Toplu işlem çubuğu ────────────────────────────────────────
  const hepsi = el("input", { type: "checkbox", id: "hs-hepsi" });
  const hepsiL = el("label", { class: "mk-hepsi" }, hepsi, el("span", { text: "Tümünü Seç" }));
  const sayac = el("span", { class: "muted mk-sayac", role: "status", "aria-live": "polite" });
  const topluSil = el("button", { type: "button", class: "so-btn so-btn-tehlike", text: "Seçilenleri Toplu Sil" });
  const menuYap = (etiket, tetikle) => {
    const s = el("select", { class: "mk-format", "aria-label": etiket }, [["pdf", "PDF / Makbuz"], ["txt", "TXT (Metin)"], ["csv", "CSV (Excel)"], ["json", "JSON (Denetim Verisi)"]].map(([v, t]) => el("option", { value: v, text: t })));
    const b = el("button", { type: "button", class: "so-btn mk-indir", text: "İndir" });
    b.addEventListener("click", () => tetikle(s.value));
    return el("div", { class: "mk-indir-grup", role: "group", "aria-label": etiket }, s, b);
  };
  const topluMenu = menuYap("Toplu makbuz indir", (b) => topluIndir(b, durum.secili.size > 0 ? "secili" : "filtre"));
  const liste = el("div", { class: "mk-liste", role: "list", tabindex: "0", "aria-label": "Veri sorgu makbuzları listesi" });
  const dahaFazla = el("button", { type: "button", class: "so-btn", text: "Daha fazla yükle", hidden: true });

  // ── Ayarlar: saklama süresi + spam sınırları ──────────────────
  const sakDeger = el("input", { type: "number", class: "mk-girdi mk-gun", min: "1", max: "36500", step: "1", "aria-label": "Saklama süresi değeri" });
  const sakBirim = el("select", { class: "mk-girdi", "aria-label": "Saklama süresi birimi" }, Object.entries(BIRIM).map(([v, t]) => el("option", { value: v, text: t })));
  const otoSil = el("input", { type: "checkbox", id: "hs-oto", class: "ui-surgu", "data-ui-sessiz": true, role: "switch" });
  const epG = el("input", { type: "number", class: "mk-girdi mk-gun", min: "1", max: "50", step: "1", "aria-label": "E-posta başına günlük sınır" });
  const ipG = el("input", { type: "number", class: "mk-girdi mk-gun", min: "1", max: "1000", step: "1", "aria-label": "IP başına günlük sınır" });
  const glG = el("input", { type: "number", class: "mk-girdi mk-gun", min: "1", max: "100000", step: "1", "aria-label": "Genel günlük sınır" });
  const ayarKaydet = el("button", { type: "button", class: "so-btn so-btn-birincil", text: "Ayarları Kaydet" });
  const dolanSil = el("button", { type: "button", class: "so-btn so-btn-tehlike", text: "Süresi dolanların tümünü sil" });
  const ayarNot = el("p", { class: "muted mk-not", role: "status" });
  const kayitDurum = el("span", { class: "mk-kayit-durum", role: "status", "aria-live": "polite" });
  const alanlar = () => JSON.stringify([Number(sakDeger.value), sakBirim.value, otoSil.checked, Number(epG.value), Number(ipG.value), Number(glG.value)]);
  let kayitliHal = "";
  const degisti = () => {
    if (!kayitliHal) return;
    const kirli = alanlar() !== kayitliHal;
    kayitDurum.textContent = kirli ? "● Kaydedilmemiş değişiklik var" : kayitDurum.dataset.son || "";
    kayitDurum.className = "mk-kayit-durum" + (kirli ? " mk-kayit-durum--kirli" : kayitDurum.dataset.son ? " mk-kayit-durum--ok" : "");
    ayarKaydet.classList.toggle("mk-kirli", kirli);
  };
  const alan = (etiket, ...k) => el("label", { class: "mk-alan" }, el("span", { text: etiket }), ...k);
  const ayarKutu = el("details", { class: "mk-ayar" },
    el("summary", { text: "Saklama süresi ve spam koruması" }),
    el("p", { class: "muted", text: "Saklama süresi yasal bir sabit değildir; amacınıza göre siz belirlersiniz (KVKK: amaç için gerektiği kadar). Süre dolunca kayıtlar listede “süresi doldu” olarak işaretlenir; “Otomatik sil” açıksa her gece ve her yeni sorguda kendiliğinden silinir, kapalıysa yalnızca sizin onayınızla silinir." }),
    el("div", { class: "mk-ayar-izgara" },
      alan("Saklama süresi", el("div", { class: "mk-ayar-satir" }, sakDeger, sakBirim)),
      el("label", { class: "ts-surgu-satir", for: "hs-oto" },
        el("span", { class: "ts-surgu-metin" }, el("strong", { text: "Süresi dolanları otomatik sil" }), el("small", { class: "muted", text: "Açık: saklama süresi dolan makbuzlar kendiliğinden silinir. Kapalı: yalnızca “silinmesi önerilir” diye işaretlenir, silme sende." })), otoSil)),
    el("p", { class: "muted", text: "Spam koruması (doğrulama kodu YOK): her sınır son 24 saat içindir; aşılınca kullanıcıya hangi sınıra takıldığı ve ne kadar beklemesi gerektiği NET söylenir ve e-posta GÖNDERİLMEZ (sayaçlar hesabın var olup olmadığını ifşa etmez)." }),
    el("div", { class: "mk-ayar-izgara" }, alan("Aynı e-postaya günlük en çok", epG), alan("Aynı IP'den günlük en çok", ipG), alan("Tüm sitede günlük en çok", glG)),
    el("div", { class: "mk-ayar-satir" }, ayarKaydet, kayitDurum, dolanSil), ayarNot);


  // ── CANLI durum kartı (0189): bugünkü sayaçlar, limit doluluğu, engellenen denemeler; 30 sn'de bir yenilenir, sekme gizliyken durur ──
  const canliKok = el("section", { class: "hs-canli", "aria-label": "Canlı durum" });
  const canliZaman = el("span", { class: "muted hs-canli-zaman", role: "status" });
  const canliYenile = el("button", { type: "button", class: "so-btn", text: "↻ Yenile" });
  const canliGovde = el("div", { class: "hs-canli-govde" }, el("p", { class: "muted", text: "Canlı durum yükleniyor…" }));
  canliKok.append(el("div", { class: "hs-canli-ust" }, el("h3", { text: "📡 Canlı durum (son 24 saat)" }), canliZaman, canliYenile), canliGovde);
  const NEDEN = { eposta: "Aynı e-posta sınırı", ip: "Aynı IP sınırı", global: "Genel site sınırı", genel: "Günlük sınır", diger: "Günlük sınır" };
  const cubuk = (ad, kul, lim) => {
    const oran = lim > 0 ? Math.min(1, kul / lim) : 0, c = el("div", { class: "hs-cubuk" + (oran >= 1 ? " hs-dolu" : oran >= 0.8 ? " hs-yuksek" : ""), role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(lim), "aria-valuenow": String(kul), "aria-label": ad }, el("span"));
    c.firstChild.style.width = `${Math.round(oran * 100)}%`;      // DOM API ile genişlik (CSP: style özniteliği değil, CSSOM)
    return el("div", { class: "hs-limit" }, el("div", { class: "hs-limit-ust" }, el("strong", { text: ad }), el("span", { text: `${sayi(kul)} / ${sayi(lim)}${oran >= 1 ? " · DOLDU" : ""}` })), c);
  };
  const sayacKutu = (deger, etiket, uyari = false) => el("div", { class: "hs-sayac" + (uyari ? " hs-sayac--uyari" : "") }, el("strong", { text: sayi(deger) }), el("small", { text: etiket }));
  let canliSira = 0;
  async function canliYukle() {
    const no = ++canliSira;
    const { data, error } = await supabase.rpc("hesap_sorgu_canli_durum");
    if (no !== canliSira) return;
    if (error || !data) { canliGovde.replaceChildren(el("p", { class: "muted", text: eksikMi(error) ? "Canlı durum için 0189 migration'ı çalıştırılmalı." : "Canlı durum okunamadı." })); return; }
    canliGovde.replaceChildren(
      el("div", { class: "hs-sayaclar" },
        sayacKutu(data.bugun_toplam, "toplam sorgu"), sayacKutu(data.bugun_bulundu, "hesap bulundu"), sayacKutu(data.bugun_bulunamadi, "kayıt bulunamadı"),
        sayacKutu(data.bugun_gonderilen, "mail gönderildi"), sayacKutu(data.bugun_eposta_hatasi, "mail hatası", data.bugun_eposta_hatasi > 0), sayacKutu(data.bugun_engellenen, "sınıra takılan", data.bugun_engellenen > 0)),
      el("div", { class: "hs-limitler" },
        cubuk("Aynı e-posta (en yoğun)", data.en_yuksek_eposta, data.eposta_limit), cubuk("Aynı IP (en yoğun)", data.en_yuksek_ip, data.ip_limit), cubuk("Tüm site", data.global_kullanilan, data.global_limit)),
      data.son_engeller?.length
        ? el("div", {}, el("strong", { text: "Son engellenen denemeler" }), el("ul", { class: "hs-engeller" }, ...data.son_engeller.map((x) => el("li", {}, el("span", { class: "mk-rozet mk-rozet--uyari", text: NEDEN[x.neden] || "Günlük sınır" }), el("span", { text: x.eposta_maske || "" }), el("span", { class: "muted", text: zamanTr(x.zaman) })))))
        : el("p", { class: "muted", text: "Son 24 saatte sınıra takılan deneme yok." }));
    canliZaman.textContent = `Güncellendi: ${new Intl.DateTimeFormat("tr-TR", { timeStyle: "medium" }).format(new Date())}${data.acik === false ? " · özellik KAPALI" : ""}`;
  }
  canliYenile.addEventListener("click", () => canliYukle().catch(() => {}));
  let canliZm = null;
  const canliDongu = () => {
    clearInterval(canliZm);
    canliZm = setInterval(() => { if (!kok.isConnected) { clearInterval(canliZm); return; } if (document.hidden || kok.offsetParent === null) return; canliYukle().catch(() => {}); }, 30000);
  };
  document.addEventListener("visibilitychange", () => { if (!document.hidden && kok.isConnected && kok.offsetParent !== null) canliYukle().catch(() => {}); });

  const baslikEl = el("h2", { class: "mk-baslik", text: "Veri Sorgu Makbuzları" });
  kok.replaceChildren(
    baslikEl,
    el("p", { class: "muted", text: "“Hesabım ve verilerim var mı?” sayfasındaki her sorgu için Referans No, maskelenmiş e-posta, sonuç ve UTC zamanı. Her sorgu için ayrı PDF/TXT/CSV/JSON makbuzu indirip sorguyu yapan kişiye iletebilirsin. Tam e-posta saklanmaz." }),
    anahtar, canliKok, ayarKutu, mesaj, arama,
    el("div", { class: "mk-filtre" }, sonucL.kok, tarihL.kok, siraL.kok, dolanL), ozelKab,
    el("div", { class: "mk-arac" }, hepsiL, topluSil, topluMenu, sayac),
    liste, dahaFazla);

  // ── Veri ──────────────────────────────────────────────────────
  const parametreler = (ofset, limit) => {
    const { bas, bit } = tarihAraligi(tarihL.s.value, ozelBas.value, ozelBit.value);
    return { p_arama: arama.value.trim() || null, p_sonuc: sonucL.s.value, p_baslangic: bas, p_bitis: bit, p_sira: siraL.s.value, p_limit: limit, p_ofset: ofset, p_sadece_dolan: dolanKutu.checked };
  };
  async function yukle(ekle = false) {
    const no = ++durum.sira;
    if (!ekle) { durum.satirlar = []; liste.replaceChildren(el("p", { class: "muted", text: "Yükleniyor..." })); }
    const { data, error } = await supabase.rpc("hesap_sorgu_makbuzlari_listele", parametreler(ekle ? durum.satirlar.length : 0, SAYFA));
    if (no !== durum.sira) return;
    if (error) {
      console.error("hesap_sorgu_makbuzlari_listele:", error);
      liste.replaceChildren(el("p", { class: "auth-message error", text: eksikMi(error) ? "Gerekli migration (0187) henüz çalıştırılmamış." : trHata(error, "Makbuzlar okunamadı.") }));
      return;
    }
    durum.toplam = Number(data?.toplam || 0); durum.aramaTuru = data?.arama_turu || "";
    durum.satirlar = ekle ? durum.satirlar.concat(data?.satirlar || []) : (data?.satirlar || []);
    for (const id of [...durum.secili]) if (!durum.satirlar.some((s) => s.id === id)) durum.secili.delete(id);
    ciz();
  }
  function ciz() {
    const epostaIpucu = durum.aramaTuru === "eposta" ? " · Tam e-posta, sunucuda tuzlu özete çevrilerek arandı (adres saklanmadı; 0191 öncesi makbuzlar özetsizdir)." : "";
    sayac.textContent = (durum.toplam ? `${sayi(durum.satirlar.length)} / ${sayi(durum.toplam)} kayıt gösteriliyor · ${sayi(durum.secili.size)} seçili` : "0 kayıt") + epostaIpucu;
    hepsi.checked = durum.satirlar.length > 0 && durum.satirlar.every((s) => durum.secili.has(s.id));
    topluSil.disabled = durum.secili.size === 0;
    dahaFazla.hidden = durum.satirlar.length >= durum.toplam;
    liste.replaceChildren(...(durum.satirlar.length ? durum.satirlar.map(satirCiz) : [el("p", { class: "muted", text: durum.dolanModu || dolanKutu.checked ? "Süresi dolan veri sorgu makbuzu yok." : "Bu filtreyle eşleşen veri sorgu makbuzu yok." })]));
  }
  function satirCiz(m) {
    const kutu = el("input", { type: "checkbox", "aria-label": `${m.referans} seç` }); kutu.checked = durum.secili.has(m.id);
    kutu.addEventListener("change", () => { if (kutu.checked) durum.secili.add(m.id); else durum.secili.delete(m.id); ciz(); });
    const detay = el("button", { type: "button", class: "so-btn", text: "Detay" }); detay.addEventListener("click", () => detayAc(m));
    const sil = el("button", { type: "button", class: "so-btn so-btn-tehlike", text: "Sil" }); sil.addEventListener("click", () => silOnay([m]));
    const satir = el("div", { class: "mk-satir" + (durum.secili.has(m.id) ? " secili" : ""), role: "listitem" },
      el("label", { class: "mk-sec" }, kutu),
      el("div", { class: "mk-bilgi" },
        el("strong", { class: "mk-no", text: m.referans }),
        el("span", { class: "mk-rozet" + (m.sonuc === "bulundu" ? " mk-rozet--var" : ""), text: m.sonuc === "bulundu" ? "Hesap bulundu" : m.sonuc === "engellendi" ? "Sınır aşıldı" : "Kayıt bulunamadı" }),
        m.eposta_durum === "gonderildi" ? el("span", { class: "mk-rozet mk-rozet--var", text: "✉ Mail gönderildi" }) : m.eposta_durum === "hata" ? el("span", { class: "mk-rozet mk-rozet--uyari", title: m.eposta_hata || "", text: "✉ Mail gönderilemedi" }) : m.sonuc === "engellendi" ? el("span", { class: "mk-rozet mk-rozet-2", text: "✉ Mail gönderilmedi" }) : null,
        el("span", { class: "mk-rozet mk-rozet-2", text: m.eposta_maske }),
        m.suresi_doldu ? el("span", { class: "mk-rozet mk-rozet--uyari", text: "Süresi doldu · silinmesi önerilir" }) : null,
        el("span", { class: "muted", text: zamanTr(m.zaman) })),
      el("div", { class: "mk-eylem" }, detay, menuYap("Makbuz indir", (b) => disaAktar([m], b)), sil));
    satir.addEventListener("click", (e) => {
      if (e.target.closest("button, select, a, input, label, option, textarea")) return;
      if (String(window.getSelection?.() || "").length > 0) return;
      kutu.checked = !kutu.checked; kutu.dispatchEvent(new Event("change"));
    });
    return satir;
  }

  // ── Modal ─────────────────────────────────────────────────────
  function modalAc(baslik, ...icerik) {
    const onceki = document.activeElement;
    const kapat = () => { arka.remove(); document.removeEventListener("keydown", tus); onceki?.focus?.(); };
    const tus = (e) => { if (e.key === "Escape") kapat(); };
    const x = el("button", { type: "button", class: "so-btn", text: "Kapat" }); x.addEventListener("click", kapat);
    const govde = el("div", { class: "mk-modal", role: "dialog", "aria-modal": "true", "aria-label": baslik }, el("h3", { text: baslik }), el("div", { class: "mk-modal-govde" }, ...icerik), el("div", { class: "mk-modal-alt" }, x));
    const arka = el("div", { class: "mk-modal-arka" }, govde);
    arka.addEventListener("click", (e) => { if (e.target === arka) kapat(); });
    document.addEventListener("keydown", tus); document.body.append(arka); x.focus();
    return { kapat, alt: govde.querySelector(".mk-modal-alt") };
  }
  function detayAc(m) {
    const dl = el("dl", { class: "mk-detay" });
    for (const [e, v] of sorguAlanlari(m)) dl.append(el("div", {}, el("dt", { text: e }), el("dd", { text: String(v ?? "—") })));
    const md = modalAc(`Veri Sorgu Makbuzu ${m.referans}`, dl);
    const kopya = el("button", { type: "button", class: "so-btn", text: "Metni Kopyala" });
    kopya.addEventListener("click", async () => { try { await navigator.clipboard.writeText(sorguMetni([m])); kopya.textContent = "Kopyalandı ✓"; } catch { kopya.textContent = "Kopyalanamadı"; } });
    md.alt.prepend(kopya); md.alt.prepend(menuYap("Makbuz indir", (b) => disaAktar([m], b)));
  }
  function silOnay(kayitlar) {
    if (!kayitlar.length) return;
    const ok = el("button", { type: "button", class: "so-btn so-btn-tehlike", text: `${sayi(kayitlar.length)} kaydı kalıcı sil` });
    const md = modalAc("Silmeyi onayla", el("p", { text: `${sayi(kayitlar.length)} veri sorgu makbuzu kalıcı olarak silinecek ve geri alınamaz. Silmeden önce makbuzu indirmek istersen pencereyi kapatıp “İndir”i kullan.` }));
    md.alt.prepend(ok);
    ok.addEventListener("click", async () => {
      ok.disabled = true;
      const { data, error } = await supabase.rpc("hesap_sorgu_makbuzlari_sil", { p_ids: kayitlar.map((k) => k.id) });
      md.kapat();
      if (error) return bildir(trHata(error), "error");
      kayitlar.forEach((k) => durum.secili.delete(k.id));
      bildir(`${sayi(data)} makbuz silindi.`, "success"); yukle(); ayarYukle();
    });
  }
  async function disaAktar(kayitlar, bicim) {
    if (!kayitlar.length) return bildir("Dışa aktarılacak kayıt yok.", "error");
    try { await sorguDisaAktar(kayitlar, bicim); bildir(`${sayi(kayitlar.length)} makbuz ${bicim.toUpperCase()} olarak hazırlandı.`, "success"); }
    catch (h) { bildir(trHata(h), "error"); }
  }
  async function topluIndir(bicim, kapsam) {
    if (kapsam === "secili") return disaAktar(durum.satirlar.filter((s) => durum.secili.has(s.id)), bicim);
    bildir("Filtrelenen kayıtlar hazırlanıyor…", "info");
    const hepsiSatir = [];
    while (hepsiSatir.length < Math.min(durum.toplam, TOPLU_TAVAN)) {
      const { data, error } = await supabase.rpc("hesap_sorgu_makbuzlari_listele", parametreler(hepsiSatir.length, 500));
      if (error) return bildir(trHata(error), "error");
      const s = data?.satirlar || []; if (!s.length) break; hepsiSatir.push(...s);
    }
    await disaAktar(hepsiSatir, bicim);
  }

  // ── Ayarlar ───────────────────────────────────────────────────
  async function ayarYukle() {
    const { data, error } = await supabase.rpc("hesap_sorgu_ayarlari_oku");
    if (error) { ayarNot.textContent = eksikMi(error) ? "Ayarlar için 0187 migration'ı çalıştırılmalı." : ""; return; }
    durum.ayar = data;
    sakDeger.value = String(data.saklama_deger); sakBirim.value = data.saklama_birim; otoSil.checked = data.otomatik_sil === true;
    epG.value = String(data.eposta_gunluk); ipG.value = String(data.ip_gunluk); glG.value = String(data.global_gunluk);
    kayitliHal = alanlar(); degisti();
    dolanSil.disabled = !data.suresi_dolan; dolanSil.textContent = data.suresi_dolan ? `Süresi dolan ${sayi(data.suresi_dolan)} kaydı sil` : "Süresi dolan kayıt yok";
    ayarNot.textContent = `Şu an: saklama ${data.saklama_deger} ${BIRIM[data.saklama_birim]} · otomatik silme ${data.otomatik_sil ? "AÇIK" : "KAPALI"} · toplam ${sayi(data.toplam)} makbuz, ${sayi(data.suresi_dolan)} tanesinin süresi dolmuş · son 24 saatte kabul edilen sorgu: ${sayi(data.bugun_istek)} / ${sayi(data.global_gunluk)} · sınıra takılıp mail GÖNDERİLMEYEN: ${sayi(data.engellenen_24s)} · mail gönderimi HATALI: ${sayi(data.mail_hatali_24s)}`;
  }
  ayarKaydet.addEventListener("click", async () => {
    ayarKaydet.disabled = true; ayarKaydet.textContent = "Kaydediliyor…";
    const { error } = await supabase.rpc("hesap_sorgu_ayarlari_kaydet", { p_saklama_deger: Number(sakDeger.value), p_saklama_birim: sakBirim.value, p_otomatik_sil: otoSil.checked, p_eposta_gunluk: Number(epG.value), p_ip_gunluk: Number(ipG.value), p_global_gunluk: Number(glG.value) });
    ayarKaydet.disabled = false; ayarKaydet.textContent = "Ayarları Kaydet";
    if (error) { kayitDurum.dataset.son = ""; kayitDurum.textContent = "✕ Kaydedilemedi"; kayitDurum.className = "mk-kayit-durum mk-kayit-durum--hata"; return bildir(trHata(error, "Ayarlar kaydedilemedi."), "error"); }
    kayitDurum.dataset.son = `✓ Kaydedildi · ${new Intl.DateTimeFormat("tr-TR", { timeStyle: "medium" }).format(new Date())}`;
    bildir("Ayarlar kaydedildi.", "success"); await ayarYukle(); yukle(); canliYukle().catch(() => {});
  });
  for (const x of [sakDeger, sakBirim, otoSil, epG, ipG, glG]) { x.addEventListener("input", degisti); x.addEventListener("change", degisti); }
  dolanSil.addEventListener("click", () => {
    const ok = el("button", { type: "button", class: "so-btn so-btn-tehlike", text: "Evet, süresi dolanları sil" });
    const md = modalAc("Süresi dolanları sil", el("p", { text: `Saklama süresi dolmuş ${sayi(durum.ayar?.suresi_dolan)} veri sorgu makbuzu kalıcı silinecek. Geri alınamaz.` }));
    md.alt.prepend(ok);
    ok.addEventListener("click", async () => {
      ok.disabled = true;
      const { data, error } = await supabase.rpc("hesap_sorgu_dolanlari_sil"); md.kapat();
      if (error) return bildir(trHata(error), "error");
      bildir(`${sayi(data)} süresi dolan makbuz silindi.`, "success"); await ayarYukle(); yukle();
    });
  });

  // ── Olaylar ───────────────────────────────────────────────────
  let zm = null;
  arama.addEventListener("input", () => { clearTimeout(zm); zm = setTimeout(() => yukle(), 250); });
  for (const s of [sonucL.s, siraL.s, ozelBas, ozelBit, dolanKutu]) s.addEventListener("change", () => yukle());
  tarihL.s.addEventListener("change", () => { ozelKab.hidden = tarihL.s.value !== "ozel"; yukle(); });
  hepsi.addEventListener("change", () => { durum.satirlar.forEach((s) => (hepsi.checked ? durum.secili.add(s.id) : durum.secili.delete(s.id))); ciz(); });
  topluSil.addEventListener("click", () => silOnay(durum.satirlar.filter((s) => durum.secili.has(s.id))));
  dahaFazla.addEventListener("click", () => yukle(true));

  canliYukle().catch(() => {}); canliDongu();
  await ayarYukle();      // panel açılırken ayarlar okunur (otomatik silme sunucuda zaten her sorguda + gecelik çalışır)
  await yukle();
  return true;
}
