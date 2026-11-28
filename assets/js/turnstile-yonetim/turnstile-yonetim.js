/*
 * assets/js/turnstile-yonetim/turnstile-yonetim.js — Kontrol Merkezi › "Turnstile Güvenliği" (yalnızca Site Sahibi + Admin görür).
 * Veri: public.turnstile_ayarlari (0157) + public.turnstile_olay_gecmisi (0159). Okuma/yazma YALNIZCA RPC'lerle yapılır;
 * yetki veritabanında doğrulanır (ayar: owner/admin · geçmişi SİLME: yalnızca owner). Bu dosya yalnızca arayüzdür.
 * Zamanlama UTC'dir; yanında yerel karşılığı gösterilir. innerHTML YOK, satır içi stil YOK (CSP).
 */
import { supabase } from "../core/supabase-client.js";
import { hata as trHata } from "../core/hata-metni.js";

const KOK_ID = "ts-yonetim-kok";
const MODULLER = [
  ["mod_giris", "Giriş yap"],
  ["mod_kayit", "Kayıt ol"],
  ["mod_sifre_sifirlama", "Şifre sıfırlama"],
  ["mod_dogrulama", "Doğrulama kodu / maili"],
  ["mod_diger", "Diğer (ör. Notlar parolası)"],
];
const ALAN_ADI = { kalkan: "Bot Kalkanı", giris: "Giriş", kayit: "Kayıt", sifre_sifirlama: "Şifre sıfırlama", dogrulama: "Doğrulama", diger: "Diğer" };
const SONUC_ADI = { gecti: "geçti", engellendi: "engellendi", hata: "hata" };
const pad = (n) => String(n).padStart(2, "0");

function el(t, o = {}, ...cocuklar) {
  const e = document.createElement(t);
  for (const [k, v] of Object.entries(o)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v; else if (k === "text") e.textContent = v; else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of cocuklar) if (c != null) e.append(c);
  return e;
}
/** Sürgülü anahtar satırı: solda ad (+ kısa not), sağda sürgü. */
function surgu(id, etiket, aciklama) {
  const girdi = el("input", { type: "checkbox", id, class: "ui-surgu", "data-ui-sessiz": true, role: "switch" });
  const satir = el("label", { class: "ts-surgu-satir", for: id }, el("span", { class: "ts-surgu-metin" }, el("strong", { text: etiket }), aciklama ? el("small", { class: "muted", text: aciklama }) : null), girdi);
  return { girdi, satir };
}
/** Hap (pill) seçici: gerçek radyo düğmeleri (klavye/ekran okuyucu uyumlu), görünüm kart/hap. */
function hapSecici(ad, secenekler, deger, degisti) {
  const kap = el("div", { class: "ts-hap-grup", role: "radiogroup" });
  const girdiler = {};
  for (const [v, metin, not] of secenekler) {
    const g = el("input", { type: "radio", name: ad, id: `${ad}-${v}`, value: v, class: "ts-hap-girdi" });
    g.checked = v === deger;
    g.addEventListener("change", () => degisti && degisti(v));
    girdiler[v] = g;
    kap.append(el("label", { class: "ts-hap", for: `${ad}-${v}` }, g, el("span", { class: "ts-hap-metin" }, el("strong", { text: metin }), not ? el("small", { text: not }) : null)));
  }
  return { kap, deger: () => Object.keys(girdiler).find((k) => girdiler[k].checked), ayarla: (v) => { if (girdiler[v]) girdiler[v].checked = true; }, kilitle: (k) => { for (const g of Object.values(girdiler)) g.disabled = k; kap.classList.toggle("ts-kilitli", k); } };
}
/** ISO (UTC) → <input type=datetime-local> değeri (UTC bileşenleriyle; tarayıcı saat dilimi UYGULANMAZ). */
function utcYerel(iso) { if (!iso) return ""; const d = new Date(iso); if (Number.isNaN(d.getTime())) return ""; return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; }
function utcIso(v) { return v ? `${v}:00Z` : null; }
/** Geçersiz/boş tarihte hata fırlatmaz. */
function utcMetin(iso) { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "—" : d.toISOString().slice(0, 16).replace("T", " "); }
function saniyeli(ms) { const d = new Date(ms); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`; }
function yerelKarsilik(iso) { try { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "short" }); } catch { return ""; } }
function yerelSaniyeli(ms) { try { return new Date(ms).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }); } catch { return ""; } }
/** "HH:MM" (UTC) → bugünün yerel saat karşılığı. */
function saatYerel(hhmm) { if (!/^\d{2}:\d{2}/.test(hhmm || "")) return ""; const [h, m] = hhmm.split(":").map(Number); const d = new Date(); d.setUTCHours(h, m, 0, 0); return d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }); }

async function benimRolum() {
  try {
    const uid = (await supabase.auth.getSession()).data?.session?.user?.id;
    if (!uid) return null;
    return (await supabase.from("profiles").select("role").eq("id", uid).maybeSingle()).data?.role || null;
  } catch { return null; }
}

async function kur() {
  const kok = document.getElementById(KOK_ID);
  if (!kok || kok.dataset.kuruldu) return;
  kok.dataset.kuruldu = "1";
  kok.replaceChildren(el("p", { class: "muted", text: "Yükleniyor…" }));

  let a;
  try {
    const { data, error } = await supabase.rpc("turnstile_ayar_getir");
    if (error) throw error;
    a = data;
  } catch (h) {
    const yok = /does not exist|42883|PGRST202|schema cache/i.test(String(h?.message || "") + String(h?.code || ""));
    kok.replaceChildren(el("p", { class: "auth-message error", text: yok ? "Bu özellik henüz kurulmamış. Veritabanı güncellemesini (0157) çalıştır." : trHata(h, "Ayarlar okunamadı.") }));
    return;
  }
  const sahipMi = (await benimRolum()) === "owner";   // yalnızca arayüz; silme yetkisini asıl veritabanı denetler

  const durum = el("div", { class: "auth-message", role: "status", hidden: true });
  const bildir = (m, hataMi = false) => { durum.textContent = m; durum.hidden = !m; durum.className = `auth-message${hataMi ? " error" : ""}`; };

  // --- Üst özet
  const ozetKutu = el("p", { class: "ts-ozet-satir", role: "status" });
  const ozetGuncelle = (x) => { ozetKutu.textContent = `Koruma şu an ${x.etkin_simdi ? "AKTİF" : "PASİF"} · Bot Kalkanı ${x.kalkan_acik ? "AÇIK" : "kapalı"}`; };
  ozetGuncelle(a);

  // --- Genel
  const ana = surgu("ts-acik", "Turnstile koruması", "Kapalıysa hiçbir yerde doğrulama istenmez.");
  ana.girdi.checked = !!a.acik;
  const modulSurgu = {};
  const modulKutu = el("div", { class: "ts-moduller" });
  for (const [k, ad] of MODULLER) { const s = surgu(`ts-${k}`, ad); s.girdi.checked = !!a[k]; modulSurgu[k] = s.girdi; modulKutu.append(s.satir); }
  const modulGuncelle = () => { for (const g of Object.values(modulSurgu)) g.disabled = !ana.girdi.checked; modulKutu.classList.toggle("ts-kilitli", !ana.girdi.checked); };
  ana.girdi.addEventListener("change", modulGuncelle); modulGuncelle();

  // --- Zamanlama: sunucu UTC saati + yenile
  let fark = new Date(a.sunucu_utc).getTime() - Date.now();
  if (Number.isNaN(fark)) fark = 0;
  const saatDeger = el("strong", { class: "ts-saat-deger", id: "ts-sunucu-saat", text: "—" });
  const saatYerelEl = el("span", { class: "ts-saat-yerel muted", id: "ts-yerel-saat" });
  const saatDurum = el("span", { class: "ts-saat-durum muted", role: "status" });
  const saatCiz = () => { const t = Date.now() + fark; saatDeger.textContent = `${saniyeli(t)} UTC`; saatYerelEl.textContent = `Senin saatin: ${yerelSaniyeli(t)}`; };
  saatCiz();
  const zamanlayici = setInterval(() => { if (!kok.isConnected) { clearInterval(zamanlayici); return; } saatCiz(); }, 1000);
  const saatYenile = el("button", { type: "button", id: "ts-saat-yenile", class: "ts-ikincil-btn", text: "Saati Yenile" });
  saatYenile.addEventListener("click", async () => {
    saatYenile.disabled = true; saatYenile.classList.add("ui-yukleniyor"); saatDurum.textContent = "";
    try {
      const { data, error } = await supabase.rpc("turnstile_durum_getir");   // herkese açık hafif RPC; sunucu saatini döndürür
      if (error) throw error;
      const t = new Date(data?.sunucu_utc).getTime();
      if (Number.isNaN(t)) throw new Error("Sunucu saati okunamadı.");
      fark = t - Date.now(); saatCiz(); saatDurum.textContent = "Güncellendi ✓";
    } catch (h) { saatDurum.textContent = trHata(h, "Saat yenilenemedi."); }
    finally { saatYenile.disabled = false; saatYenile.classList.remove("ui-yukleniyor"); }
  });
  const saatKutu = el("div", { class: "ts-saat" },
    el("div", { class: "ts-saat-ust" }, el("span", { class: "ts-saat-etiket", text: "Sunucu saati" }), saatDeger, saatYerelEl),
    el("div", { class: "ts-saat-alt" }, saatYenile, saatDurum));
  const utcAciklama = el("p", { class: "ts-yardim", text: "UTC, dünya standart saatidir. Türkiye saati (UTC+3) bundan 3 saat ileridedir; örneğin UTC 12:00 = TR 15:00." });

  // --- Zamanlama: plan
  const bas = el("input", { type: "datetime-local", id: "ts-plan-bas", class: "ts-girdi", value: utcYerel(a.plan_baslangic) });
  const bit = el("input", { type: "datetime-local", id: "ts-plan-bit", class: "ts-girdi", value: utcYerel(a.plan_bitis) });
  const gBas = el("input", { type: "time", id: "ts-gun-bas", class: "ts-girdi", value: (a.gunluk_baslangic || "").slice(0, 5) });
  const gBit = el("input", { type: "time", id: "ts-gun-bit", class: "ts-girdi", value: (a.gunluk_bitis || "").slice(0, 5) });
  const basYerel = el("small", { class: "muted" }), bitYerel = el("small", { class: "muted" }), gBasYerel = el("small", { class: "muted" }), gBitYerel = el("small", { class: "muted" });
  const alan = (etiket, girdi, yerel) => el("div", { class: "ts-alan" }, el("label", { for: girdi.id, text: etiket }), girdi, yerel);
  const aralikKutu = el("div", { class: "ts-plan-alan" }, alan("Başlangıç (UTC)", bas, basYerel), alan("Bitiş (UTC)", bit, bitYerel));
  const gunlukKutu = el("div", { class: "ts-plan-alan" }, alan("Başlangıç saati (UTC)", gBas, gBasYerel), alan("Bitiş saati (UTC)", gBit, gBitYerel));
  const etkiBaslik = el("p", { class: "ts-alt-baslik", text: "Bu zaman diliminde koruma:" });
  const planGuncelle = () => {
    const t = plan.deger();
    aralikKutu.hidden = t !== "aralik"; gunlukKutu.hidden = t !== "gunluk"; etki.kap.hidden = etkiBaslik.hidden = t === "surekli";
    basYerel.textContent = bas.value ? `= Senin saatin: ${yerelKarsilik(utcIso(bas.value))}` : "";
    bitYerel.textContent = bit.value ? `= Senin saatin: ${yerelKarsilik(utcIso(bit.value))}` : "";
    gBasYerel.textContent = gBas.value ? `= Senin saatin: ${saatYerel(gBas.value)}` : "";
    gBitYerel.textContent = gBit.value ? `= Senin saatin: ${saatYerel(gBit.value)}` : "";
  };
  const plan = hapSecici("ts-plan-tur", [["surekli", "Süresiz", "Hep böyle kalsın"], ["aralik", "Tarih aralığı", "Belirli iki tarih arası"], ["gunluk", "Her gün", "Belirli saatler arası"]], a.plan_tur, planGuncelle);
  const etki = hapSecici("ts-plan-etki", [["aktif", "Açık olsun", "Dışında kapalı"], ["pasif", "Kapalı olsun", "Dışında açık"]], a.plan_etki, planGuncelle);
  for (const g of [bas, bit, gBas, gBit]) g.addEventListener("input", planGuncelle);
  planGuncelle();

  // --- Ek güvenlik
  const hata = hapSecici("ts-hata-modu", [["acik", "Siteye izin ver", "Cloudflare'e ulaşılamazsa"], ["kapali", "Engelle", "Cloudflare'e ulaşılamazsa"]], a.hata_modu);
  const sure = el("input", { type: "number", id: "ts-dogrulama-dk", class: "ts-girdi ts-sayi", min: "1", max: "1440", step: "1", value: String(a.dogrulama_dk) });

  // --- Bot Kalkanı
  const kalkan = surgu("ts-kalkan", "Bot Kalkanı", "Herkese önce doğrulama ekranı gösterir. Normalde kapalı kalsın.");
  kalkan.girdi.checked = !!a.kalkan_acik;

  // --- Kaydet (büyük birincil buton)
  const kaydet = el("button", { type: "button", id: "ts-kaydet", class: "ts-kaydet", text: "Kaydet" });
  kaydet.addEventListener("click", async () => {
    if (kalkan.girdi.checked && !a.kalkan_acik && !window.confirm("Bot Kalkanı açılınca tüm ziyaretçiler önce doğrulama ekranını görür. Açılsın mı?")) return;
    const dk = Number(sure.value);
    if (!Number.isInteger(dk) || dk < 1 || dk > 1440) { bildir("Süre 1 ile 1440 dakika arasında olmalı.", true); return; }
    const t = plan.deger();
    if (t === "aralik" && (!bas.value || !bit.value)) { bildir("Başlangıç ve bitiş tarihini seç.", true); return; }
    if (t === "aralik" && bit.value <= bas.value) { bildir("Bitiş, başlangıçtan sonra olmalı.", true); return; }
    if (t === "gunluk" && (!gBas.value || !gBit.value || gBas.value === gBit.value)) { bildir("Farklı bir başlangıç ve bitiş saati seç.", true); return; }
    const p = {
      acik: ana.girdi.checked, plan_tur: t, plan_etki: etki.deger(),
      plan_baslangic: utcIso(bas.value), plan_bitis: utcIso(bit.value), gunluk_baslangic: gBas.value || null, gunluk_bitis: gBit.value || null,
      hata_modu: hata.deger(), dogrulama_dk: dk, kalkan_acik: kalkan.girdi.checked,
    };
    for (const [k, g] of Object.entries(modulSurgu)) p[k] = g.checked;
    kaydet.disabled = true; kaydet.classList.add("ui-yukleniyor"); bildir("");
    try {
      const { data, error } = await supabase.rpc("turnstile_ayar_kaydet", { p });
      if (error) throw error;
      a = data; ozetGuncelle(a);
      try { localStorage.removeItem("aea_ts_durum_v1"); } catch { /* yok say */ }   // bu tarayıcının önbelleğini hemen tazele
      bildir("Kaydedildi. Ziyaretçilere en geç 5 dakikada yansır.");
    } catch (h) { bildir(trHata(h, "Kaydedilemedi."), true); }
    finally { kaydet.disabled = false; kaydet.classList.remove("ui-yukleniyor"); }
  });

  // --- Son durum / olay geçmişi
  const ozetListe = el("div", { class: "ts-ozet" });
  const gecmisKutu = el("div", { class: "ts-gecmis" });
  const gecmisDurum = el("p", { class: "muted", role: "status" });
  let satirlar = [];
  const secimler = new Map();   // id → checkbox
  const tumunuSec = el("input", { type: "checkbox", id: "ts-gecmis-tumu", class: "ts-kutu" });
  const silSecili = el("button", { type: "button", id: "ts-gecmis-sil", class: "ts-tehlike-btn", text: "Seçilenleri Sil" });
  const silHepsi = el("button", { type: "button", id: "ts-gecmis-temizle", class: "ts-tehlike-btn ts-tehlike-dolu", text: "Tüm Geçmişi Temizle" });
  const secilenIdler = () => [...secimler.entries()].filter(([, k]) => k.checked).map(([id]) => id);
  const secimGuncelle = () => { const n = secilenIdler().length; silSecili.disabled = n === 0; silSecili.textContent = n ? `Seçilenleri Sil (${n})` : "Seçilenleri Sil"; tumunuSec.checked = satirlar.length > 0 && n === satirlar.length; tumunuSec.indeterminate = n > 0 && n < satirlar.length; };
  tumunuSec.addEventListener("change", () => { for (const k of secimler.values()) k.checked = tumunuSec.checked; secimGuncelle(); });

  function gecmisCiz(veri) {
    satirlar = veri?.satirlar || []; secimler.clear();
    if (!satirlar.length) { gecmisKutu.replaceChildren(el("p", { class: "muted", text: "Kayıtlı olay yok." })); silSecili.hidden = silHepsi.hidden = true; return; }
    const liste = el("ul", { class: "ts-gecmis-liste" });
    for (const s of satirlar) {
      const k = el("input", { type: "checkbox", class: "ts-kutu", "aria-label": "Bu kaydı seç", "data-id": s.id });
      k.addEventListener("change", secimGuncelle); secimler.set(s.id, k);
      const rozet = el("span", { class: `ts-rozet ts-rozet-${s.sonuc}`, text: SONUC_ADI[s.sonuc] || s.sonuc });
      liste.append(el("li", { class: "ts-gecmis-satir" }, sahipMi ? k : null, el("span", { class: "ts-gecmis-zaman", text: yerelKarsilik(s.zaman) }), el("span", { class: "ts-gecmis-tur", text: ALAN_ADI[s.tur] || s.tur }), rozet));
    }
    const ust = sahipMi ? el("label", { class: "ts-tumu", for: "ts-gecmis-tumu" }, tumunuSec, el("span", { text: "Tümünü Seç" })) : null;
    gecmisKutu.replaceChildren(...[ust, liste, veri.toplam > satirlar.length ? el("p", { class: "muted", text: `Son ${satirlar.length} kayıt gösteriliyor (toplam ${veri.toplam}).` }) : null].filter(Boolean));
    silSecili.hidden = silHepsi.hidden = !sahipMi; secimGuncelle();
  }

  async function ozetYukle() {
    try {
      const [oz, gc] = await Promise.all([supabase.rpc("turnstile_ozet"), supabase.rpc("turnstile_gecmis_listele", { p_limit: 100 })]);
      if (oz.error) throw oz.error;
      const data = oz.data || {};
      const ozetSatir = (data.son7gun || []).map((x) => el("li", { text: `${ALAN_ADI[x.tur] || x.tur}: ${x.adet} ${SONUC_ADI[x.sonuc] || x.sonuc}` }));
      ozetListe.replaceChildren(
        el("p", { text: data.son_olay_zamani ? `Son olay: ${yerelKarsilik(data.son_olay_zamani)} (${ALAN_ADI[String(data.son_olay_turu || "").split(":")[0]] || data.son_olay_turu || "?"})` : "Henüz kayıtlı olay yok." }),
        ozetSatir.length ? el("ul", {}, ...ozetSatir) : el("p", { class: "muted", text: "Son 7 günde olay yok." }));
      if (gc.error) {
        const yok = /does not exist|42883|PGRST202|schema cache/i.test(String(gc.error.message || "") + String(gc.error.code || ""));
        gecmisKutu.replaceChildren(el("p", { class: "muted", text: yok ? "Olay geçmişi için veritabanı güncellemesini (0159) çalıştır." : trHata(gc.error, "Geçmiş okunamadı.") }));
        silSecili.hidden = silHepsi.hidden = true;
      } else gecmisCiz(gc.data);
    } catch (h) { ozetListe.replaceChildren(el("p", { class: "muted", text: trHata(h, "Özet okunamadı.") })); }
  }
  async function sil(rpc, arg, onay) {
    if (!sahipMi) return;
    if (!window.confirm(onay)) return;
    silSecili.disabled = silHepsi.disabled = true; gecmisDurum.textContent = "";
    try {
      const { data, error } = await supabase.rpc(rpc, arg);
      if (error) throw error;
      gecmisDurum.textContent = `${Number(data) || 0} kayıt silindi.`;
      await ozetYukle();
    } catch (h) { gecmisDurum.textContent = trHata(h, "Silinemedi."); }
    finally { silHepsi.disabled = false; secimGuncelle(); }
  }
  silSecili.addEventListener("click", () => { const idler = secilenIdler(); if (idler.length) sil("turnstile_gecmis_sil", { p_idler: idler }, `${idler.length} kayıt silinsin mi? Geri alınamaz.`); });
  silHepsi.addEventListener("click", () => sil("turnstile_gecmis_temizle", undefined, "Tüm geçmiş ve sayaçlar silinsin mi? Geri alınamaz."));
  const yenile = el("button", { type: "button", class: "ts-ikincil-btn", text: "Yenile" });
  yenile.addEventListener("click", ozetYukle);
  silSecili.hidden = silHepsi.hidden = true;

  const bolum = (baslik, ...icerik) => el("details", { class: "ui-cekmece", open: baslik === "Genel" || baslik === "Zamanlama" }, el("summary", { text: baslik }), el("div", { class: "ui-cekmece-icerik" }, ...icerik));
  kok.replaceChildren(
    ozetKutu,
    el("p", { class: "ts-yardim", text: "Not: Giriş ve kayıt doğrulamasını Supabase yapar. Tam kapatmak için Supabase › Authentication › Attack Protection'da Captcha'yı da kapat." }),
    bolum("Genel", ana.satir, modulKutu),
    bolum("Zamanlama", saatKutu, utcAciklama, el("p", { class: "ts-alt-baslik", text: "Koruma ne zaman çalışsın?" }), plan.kap, etkiBaslik, etki.kap, aralikKutu, gunlukKutu),
    bolum("Ek güvenlik", el("p", { class: "ts-alt-baslik", text: "Cloudflare'e ulaşılamazsa ne olsun?" }), hata.kap,
      el("p", { class: "ts-alt-baslik" }, el("label", { for: "ts-dogrulama-dk", text: "Doğrulanan kişiye kaç dakika tekrar sorulmasın?" })), el("div", { class: "ts-sure" }, sure, el("span", { class: "muted", text: "dakika" }))),
    bolum("Bot Kalkanı", kalkan.satir, el("p", { class: "ts-yardim", text: "Çalışması için _config.yml içinde turnstile_worker_url dolu olmalı." })),
    bolum("Son durum ve geçmiş", ozetListe, gecmisKutu, el("div", { class: "ts-gecmis-aksiyon" }, silSecili, silHepsi, yenile),
      gecmisDurum, sahipMi ? null : el("p", { class: "ts-yardim", text: "Geçmişi yalnızca Site Sahibi silebilir." })),
    el("div", { class: "ts-aksiyon" }, kaydet), durum);
  ozetYukle();
}

kur().catch((h) => console.error("Turnstile paneli kurulamadı:", h));
