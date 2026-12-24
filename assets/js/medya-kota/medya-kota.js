/*
 * assets/js/medya-kota/medya-kota.js — Medya araçları ORTAK PARÇALARI (Transkript + Medya İndirici)
 *  • kotaPaneli(arac)   : bugünkü kullanıcı + genel (site) kota çubukları; Site Sahibi için limit ayarları ve kullanım özeti.
 *  • kaynakSecici(arac) : "Sistem anahtarı (kotaya sayılır)" ↔ "Kendi anahtarım (kotadan düşmez)". Kendi anahtar HavaStil ile AYNI şifreli kasada
 *                         (D1 havastil_ai_kasasi; istemcide AES-GCM, sunucu/Worker/yedek asla düz anahtarı görmez) saklanır; isteğe bağlı yalnızca oturum belleğinde tutulur.
 * CSP: inline stil/olay yok. Güvenlik sınırı Worker + RPC'lerdedir (migration 0140); bu dosya yalnızca arayüzdür.
 */
import { sureGirdi } from "../core/sure-girdi.js";
import { supabase } from "../core/supabase-client.js";
import { el, hataMetni } from "../donusturucu/ortak.js";
import * as Kasa from "../havastil/ai-kasa.js";
import { d1 } from "../core/d1-veri.js";
import { hata as trHata } from "../core/hata-metni.js";
import { dosyaSiniriAyarKutusu } from "../core/dosya-siniri.js";

export const ARACLAR = {
  transkript: { saglayici: "groq", birim: "saniye", ad: "Transkript", sistemAd: "Sistem Groq anahtarı", kendiAd: "Kendi Groq anahtarım" },
  belge_donustur: { saglayici: null, birim: "adet", ad: "Belge Dönüştürücü (sunucu)", sistemAd: "Sunucu", kendiAd: "—" },
  medya_indir: { saglayici: "cozumleyici", birim: "adet", ad: "Medya İndirici", sistemAd: "Sistem çözümleyicisi", kendiAd: "Kendi çözümleyicim" },
};

/** Kota neleri kapsar — kullanıcıya açıkça gösterilir (kota panelinde "Bu kota neleri kapsar?"). */
const KAPSAM = {
  belge_donustur: {
    sayar: ["“Birebir dönüştür (sunucuda)” seçeneğiyle yapılan her sunum dönüştürmesi 1 adet sayılır (ppt/pptx → pptx/pdf, LibreOffice).", "Yalnızca başarıyla biten dönüştürmeler düşer."],
    saymaz: ["Tarayıcıda yapılan tüm yerel dönüştürmeler (sunucu seçeneği işaretli değilse).", "PDF/DOCX/görsel dönüştürmeleri."],
    sinir: "Sınırsız DEĞİL: ücretsiz Hugging Face Space üzerinde çalışır; uyku moduna girebilir, dosya başına en fazla 55 MB ve ~3 dk işlem süresi vardır.",
  },
  transkript: {
    sayar: ["Transkriptini çıkardığın ses/video SÜRESİ (dakika) sayılır — dosya boyutu değil.", "Çeviri modu (Türkçe/İngilizce'ye çevirerek) da aynı süreyi sayar.", "Yalnızca sistem Groq anahtarıyla yapılan ve BAŞARIYLA biten işlemler düşer; hata/iptal olan işlem düşmez."],
    saymaz: ["Kendi Groq anahtarınla yaptığın işlemler (yalnızca bilgi amaçlı ayrıca gösterilir).", "Ses & Video Dönüştürücü (tarayıcında çalışır, sunucu kullanmaz).", "Hazır transkripti düzenleme, arama, SRT/DOCX/PDF dışa aktarma."],
    sinir: "Sınırsız DEĞİL (sistem anahtarı): tüm üyeler Groq'un ÜCRETSİZ katmanını ORTAK paylaşır (kişi başı değil, site geneli) — saatte 30 dk, günde 2 saat ses; dakikada 10 / günde 100 istek (güncel değerler: console.groq.com/settings/limits). Kotasız yollar: (1) “Bu cihazda (kotasız)” motoru — yazıya dökme tarayıcında çalışır, hiçbir kotaya takılmaz; (2) kendi Groq anahtarın — o zaman limit senin Groq hesabına işler, başkalarıyla paylaşılmaz.",
  },
  medya_indir: {
    sayar: ["Başarıyla başlatılan her indirme 1 adet sayılır (bir link = bir adet).", "Yalnızca sistem çözümleyicisiyle (Cobalt / yt-dlp servisi) yapılanlar düşer; başarısız olan düşmez."],
    saymaz: ["Kendi çözümleyicinle yaptığın indirmeler.", "Doğrudan dosya bağlantıları ve tarayıcında yapılan işlemler."],
    sinir: "Sınırsız DEĞİL: ücretsiz Cloudflare Workers (günde 100.000 istek) ve ücretsiz çözümleyici servisleri üzerinde çalışır; çözümleyici uyku moduna girebilir, bazı siteler bulut IP'lerini engelleyebilir. Sınırsız kullanım için kendi çözümleyicini (ücretsiz Hugging Face Space) ekleyebilirsin.",
  },
};
const kapsamKutusu = (arac) => {
  const k = KAPSAM[arac], liste = (a) => el("ul", { class: "mkt-liste" }, ...a.map((x) => el("li", { text: x })));
  return el("details", { class: "mk-kapsam" }, el("summary", { text: "ℹ️ Bu kota neleri kapsar? Sınırsız mıyım?" }),
    el("strong", { text: "Kotadan düşenler" }), liste(k.sayar), el("strong", { text: "Kotadan düşmeyenler" }), liste(k.saymaz),
    el("p", { class: "md-soluk", text: k.sinir }), el("p", { class: "md-soluk", text: "Kota her gün gece yarısı (Türkiye saati) sıfırlanır. Site Sahibi kotayı açıp kapatabilir ya da limitleri değiştirebilir." }));
};

export function sureYazi(sn) {
  sn = Math.max(0, Math.round(Number(sn) || 0));
  const s = Math.floor(sn / 3600), d = Math.floor((sn % 3600) / 60), k = sn % 60;
  return s ? `${s} sa ${d} dk` : d ? `${d} dk${k && d < 10 ? ` ${k} sn` : ""}` : `${k} sn`;
}
/** Bir sonraki gece yarısı (Türkiye saati, UTC+3) ve kalan süre. */
export function kotaSifirlanma() {
  const simdi = Date.now(), TR = 3 * 3600 * 1000, sonraki = Math.floor((simdi + TR) / 86400000 + 1) * 86400000 - TR, kalan = Math.round((sonraki - simdi) / 1000);
  return { kalanSn: kalan, metin: `Yarın 00:00 (Türkiye saati) — ${sureYazi(kalan)} sonra` };
}
const deger = (birim, n) => (n == null ? "sınırsız" : birim === "saniye" ? sureYazi(n) : `${Number(n).toLocaleString("tr-TR")} adet`);

function cubuk(baslik, kul, lim, birim) {
  const p = document.createElement("progress"); p.className = "mk-cubuk"; p.max = lim || 1; p.value = lim ? Math.min(kul, lim) : 0;
  if (lim != null && kul >= lim) p.classList.add("mk-dolu");
  const yuzde = lim ? Math.round((Math.min(kul, lim) / lim) * 100) : null;
  return el("div", { class: "mk-satir" },
    el("div", { class: "mk-ust" }, el("strong", { text: baslik }), el("span", { class: "md-soluk", text: lim == null ? `${deger(birim, kul)} kullanıldı · sınırsız` : `${deger(birim, kul)} / ${deger(birim, lim)}${yuzde != null ? ` · %${yuzde}` : ""}` })),
    lim == null ? null : p);
}

/** Kota paneli. durum() son okunan kota nesnesini döner; yenile(kota?) çubukları günceller (Worker yanıtındaki kota verilebilir). */
export function kotaPaneli(arac) {
  const t = ARACLAR[arac], kok = el("section", { class: "md-kart mk-kota" }), govde = el("div", { class: "mk-govde" }), ayarYeri = el("div", {});
  let son = null;
  const ciz = (k) => {
    son = k; if (!k) { govde.replaceChildren(el("p", { class: "md-soluk", text: "Kota bilgisi alınamadı." })); return; }
    const kalanKul = k.kullanici?.kalan;
    govde.replaceChildren(
      cubuk("👤 Senin bugünkü kullanımın", k.kullanici?.kullanilan || 0, k.kullanici?.limit, t.birim),
      cubuk("🌍 Tüm site (ortak) bugünkü kullanım", k.genel?.kullanilan || 0, k.genel?.limit, t.birim),
      el("p", { class: "md-soluk", text: `${kalanKul == null ? (k.kota_aktif === false ? "Günlük kota Site Sahibi tarafından şu an kapalı (sınırsız; yine de ücretsiz servis sınırları geçerli)" : "Bu araç için günlük sınır tanımlı değil") : `Bugün kalan hakkın: ${deger(t.birim, kalanKul)}`}. Site kotası sıfırlanma: ${kotaSifirlanma().metin}.${k.kendi_anahtarla_kullanilan ? ` Kendi anahtarınla bugün ${deger(t.birim, k.kendi_anahtarla_kullanilan)} kullandın (sistem kotasına sayılmaz).` : ""}${k.sistem_anahtari_acik === false ? " ⚠ Sistem anahtarı şu an kapalı: yalnızca kendi anahtarınla kullanabilirsin." : ""}` }));
  };
  const yenile = async (k) => {
    if (k && typeof k === "object" && k.kullanici) return ciz(k);
    const { data, error } = await supabase.rpc("medya_kota_durumu", { p_arac: arac });
    if (error) { govde.replaceChildren(el("p", { class: "md-soluk", text: `Kota okunamadı: ${hataMetni(error)}` })); return; }
    ciz(data);
  };
  kok.append(el("h2", { text: "📊 Kota durumu (bugün)" }), govde, kapsamKutusu(arac), ayarYeri);
  yenile();
  supabase.rpc("medya_kota_yonetim_yetkili").then(({ data }) => { if (data === true) ayarYeri.append(ownerAyar(arac, t, () => yenile())); }).catch(() => {});
  return { kok, yenile, durum: () => son };
}

export function ownerAyar(arac, t = ARACLAR[arac], bitti = () => {}, acik = false) {
  const dak = t.birim === "saniye";
  /* Dakika birimli kotalarda (Transkript): "Sınırsız" sürgüsü + sayı + birim (dakika/saat/gün). Adet birimli kotalarda düz sayı kutusu. */
  const limitAlani = (ad) => {
    const sinirsiz = el("input", { type: "checkbox", class: "ui-surgu", "data-ui-sessiz": "", role: "switch", "aria-label": `${ad}: sınırsız` });
    const sg = sureGirdi({ etiket: ad, deger: 60, min: 1, max: 43200, girdiSinif: "md-girdi" });
    let pasif = false;
    const boya = () => { const kapali = pasif || sinirsiz.checked; sg.girdi.disabled = sg.birim.disabled = kapali; sg.kok.classList.toggle("pasif", kapali); };
    sinirsiz.addEventListener("change", boya);
    return { kok: el("div", { class: "mk-limit" }, el("label", { class: "mk-limit-sinirsiz" }, sinirsiz, el("span", { text: "Sınırsız" })), sg.kok),
      get value() { return sinirsiz.checked ? "" : String(sg.deger()); },
      set value(v) { if (v === "" || v == null) sinirsiz.checked = true; else { sinirsiz.checked = false; sg.ayarla(Number(v)); } boya(); },
      set disabled(v) { pasif = !!v; boya(); } };
  };
  const kul = dak ? limitAlani("Kullanıcı başına günlük limit") : el("input", { class: "md-girdi", type: "number", min: "0", inputmode: "numeric", "aria-label": "Kullanıcı başına günlük limit" });
  const gen = dak ? limitAlani("Genel günlük limit") : el("input", { class: "md-girdi", type: "number", min: "0", inputmode: "numeric", "aria-label": "Genel günlük limit" });
  const kendiIzin = el("input", { type: "checkbox", class: "ui-surgu", "data-ui-sessiz": "", role: "switch" }), sistemAcik = el("input", { type: "checkbox", class: "ui-surgu", "data-ui-sessiz": "", role: "switch" }), kotaAktif = el("input", { type: "checkbox", class: "ui-surgu", "data-ui-sessiz": "", role: "switch" });
  /* Yetki ayarlarındaki gibi KAYDIRMALI anahtar (kırmızı = kapalı, yeşil = açık). Stil: medya-transkript.css › .mk-anahtar */
  const anahtarSatiri = (girdi, baslik, ipucu) => el("label", { class: "mk-anahtar" }, girdi, el("span", { class: "mk-anahtar-iz", "aria-hidden": "true" }), el("span", { class: "mk-anahtar-metin" }, el("strong", { text: baslik }), el("small", { class: "md-soluk", text: ipucu })));
  kotaAktif.addEventListener("change", () => { kul.disabled = gen.disabled = !kotaAktif.checked; });
  const msg = el("p", { class: "md-mesaj", role: "status" });
  /* "Bugün en çok kullananlar": açılır-kapanır, sabit yükseklikte kaydırmalı, arama kutulu (e-posta ile de aranır ama ekrana yazılmaz). */
  let kullanimSatirlari = [];
  const aramaKutu = el("input", { class: "md-girdi mk-ara", type: "search", placeholder: "Kullanıcı ara (ad veya e-posta)…", "aria-label": "Kullanıcı ara", autocomplete: "off" });
  const ozetBaslik = el("span", { text: "👥 Bugün en çok kullananlar" }), ozetListe = el("div", { class: "mk-ozet-liste", tabindex: "0", role: "list" });
  const ozet = el("details", { class: "mk-ozet" }, el("summary", {}, ozetBaslik), aramaKutu, ozetListe);
  function ozetCiz() {
    const q = aramaKutu.value.trim().toLocaleLowerCase("tr").replace(/\s+/g, " ");
    const norm = (x) => String(x || "").toLocaleLowerCase("tr");
    const liste = kullanimSatirlari.filter((x) => !q || norm(x.ara).includes(q) || norm(x.ad).includes(q));
    ozetBaslik.textContent = `👥 Bugün en çok kullananlar (${q ? `${liste.length}/` : ""}${kullanimSatirlari.length})`;
    ozetListe.replaceChildren(...(liste.length ? liste.map((x) => el("div", { class: "mk-ozet-satir", role: "listitem" }, el("span", { class: "mk-ozet-ad", text: x.ad }), el("span", { class: "md-soluk", text: `sistem: ${deger(t.birim, x.site || 0)} · kendi anahtar: ${deger(t.birim, x.kendi || 0)} · ${x.istek} istek` }))) : [el("p", { class: "md-soluk", text: kullanimSatirlari.length ? "Aramaya uyan kullanıcı yok." : "Bugün kullanım yok." })]));
  }
  aramaKutu.addEventListener("input", ozetCiz);
  const kaydet = el("button", { type: "button", class: "md-btn md-birincil", text: "Kaydet" });
  const birimYazi = dak ? "dakika" : "adet";
  const alan = (et, girdi, ipucu) => el(dak ? "div" : "label", { class: "mi-etiket" }, et, girdi.kok || girdi, el("small", { class: "md-soluk", text: ipucu }));
  async function yukle() {
    const { data } = await supabase.rpc("medya_kota_ayarlari"); const a = (data || []).find((x) => x.arac === arac); if (!a) return;
    kul.value = a.kullanici_gunluk == null ? "" : String(dak ? Math.round(a.kullanici_gunluk / 60) : a.kullanici_gunluk);
    gen.value = a.genel_gunluk == null ? "" : String(dak ? Math.round(a.genel_gunluk / 60) : a.genel_gunluk);
    kendiIzin.checked = a.kendi_anahtar_izni; sistemAcik.checked = a.sistem_anahtari_acik; kotaAktif.checked = a.kota_aktif !== false; kul.disabled = gen.disabled = !kotaAktif.checked;
    const { data: oz } = await supabase.rpc("owner_medya_kota_ozeti");
    kullanimSatirlari = (oz || []).filter((x) => x.arac === arac); ozetCiz();
  }
  kaydet.addEventListener("click", async () => {
    const sayi = (v) => (v.trim() === "" ? null : Math.max(0, Math.round(Number(v) * (dak ? 60 : 1))));
    kaydet.disabled = true; msg.textContent = "";
    const { error } = await supabase.rpc("owner_medya_kota_ayarla", { p_arac: arac, p_kullanici: sayi(kul.value), p_genel: sayi(gen.value), p_kendi_izni: kendiIzin.checked, p_sistem_acik: sistemAcik.checked, p_kota_aktif: kotaAktif.checked });
    kaydet.disabled = false; msg.textContent = error ? `Kaydedilemedi: ${hataMetni(error)}` : "✔ Kaydedildi."; if (!error) bitti();
  });
  const d = el("details", { class: "mk-ayar" }, el("summary", { text: "⚙️ Kota ayarları (Site Sahibi / yetkili Yönetici)" }),
    el("div", { class: "mi-satir" }, alan(`Kullanıcı başına günlük limit (${birimYazi})`, kul, "Boş = sınırsız"), alan(`Tüm site günlük limit (${birimYazi})`, gen, dak ? "Groq ücretsiz katmanı günde 2 saat (120 dk) ses verir ve tüm üyeler bu havuzu paylaşır; “Tüm site” limitini 120 dk'nın altında tut." : "Boş = sınırsız")),
    anahtarSatiri(kotaAktif, "Günlük kota uygulansın", "Kapatılırsa bu araç için limit yoktur; kullanım yine de sayılır."),
    t.saglayici ? anahtarSatiri(kendiIzin, "Üyeler kendi anahtarını/çözümleyicisini kullanabilsin", "Kendi anahtarla yapılan işler sistem kotasına sayılmaz.") : null,
    t.saglayici ? anahtarSatiri(sistemAcik, "Sistem anahtarı açık", "Kapatılırsa herkes (Site Sahibi dâhil) yalnızca kendi anahtarıyla kullanır; sistem anahtarı hiçbir uçta kullanılmaz.") : null,
    el("div", { class: "md-eylem" }, kaydet), msg, arac === "transkript" ? dosyaSiniriAyarKutusu() : null, ozet);
  d.addEventListener("toggle", () => { if (d.open) yukle(); });
  if (acik) { d.open = true; yukle(); }
  return d;
}

/** Kaynak seçici. hazirla() → { basliklar, kendi } ; kendi anahtar eksikse Error fırlatır. */
export function kaynakSecici(arac) {
  const t = ARACLAR[arac], SEC = `medya_kaynak_${arac}`, cozumleyici = t.saglayici === "cozumleyici";
  let bellek = null, kasaAcik = false, kayitli = false, izin = true;
  const oku = () => { try { return localStorage.getItem(SEC) === "kendi" ? "kendi" : "site"; } catch { return "site"; } };
  const yaz = (v) => { try { localStorage.setItem(SEC, v); } catch { /* depo kapalı */ } };
  /* Sistem ↔ kendi anahtar seçimi tek SÜRGÜ: kapalı = site anahtarı (kotaya sayılır), açık = kendi anahtarım (kotadan düşmez). */
  const r2 = el("input", { type: "checkbox", class: "ui-surgu", "data-ui-sessiz": "", role: "switch", "aria-label": `${t.kendiAd} kullan` });
  const r1 = { get checked() { return !r2.checked; }, set checked(v) { r2.checked = !v; }, addEventListener() {}, disabled: false };
  const adres = el("input", { class: "md-girdi", type: "url", placeholder: "https://kullanici-space.hf.space/", autocomplete: "off", spellcheck: "false", "aria-label": "Çözümleyici adresi" });
  const tur = el("select", { class: "md-girdi", "aria-label": "Çözümleyici türü" }, el("option", { value: "ytdlp", text: "yt-dlp servisi (Hugging Face Space vb.)" }), el("option", { value: "cobalt", text: "Cobalt API" }));
  const anahtar = el("input", { class: "md-girdi", type: "password", "data-surgu-goster": "1", autocomplete: "off", spellcheck: "false", placeholder: cozumleyici ? "API anahtarı (varsa)" : "gsk_…", "aria-label": cozumleyici ? "Çözümleyici anahtarı" : "Groq API anahtarı" });
  const sakla = el("input", { type: "checkbox", class: "ui-surgu", "data-ui-sessiz": "", checked: true }), durum = el("p", { class: "md-soluk mk-durum" });
  const kayitSatiri = el("p", { class: "mk-kayit", role: "status" });
  const maske = (v) => (v && v.length > 8 ? `${v.slice(0, 4)}••••••••${v.slice(-4)}` : v ? "••••" : "");
  const kaydetBtn = el("button", { type: "button", class: "md-btn", text: "✔ Anahtarı kullan" }), silBtn = el("button", { type: "button", class: "md-btn", text: "🗑 Kayıtlı anahtarı sil", hidden: true });
  const kendiKutu = el("div", { class: "mk-kendi", hidden: true },
    cozumleyici ? el("p", { class: "md-soluk", text: "Kendi çözümleyicinin adresi (+ isteğe bağlı anahtar). Sistem kotasına sayılmaz." }) : el("p", { class: "md-soluk", text: "Ücretsiz Groq anahtarını console.groq.com/keys adresinden al. Sistem kotasına sayılmaz." }),
    cozumleyici ? el("div", { class: "mi-satir" }, el("label", { class: "mi-etiket" }, "Adres", adres), el("label", { class: "mi-etiket" }, "Tür", tur)) : null,
    kayitSatiri,
    el("label", { class: "mi-etiket" }, cozumleyici ? "Anahtar (isteğe bağlı)" : "Groq API anahtarı", anahtar),
    el("label", { class: "mk-anahtar" }, sakla, el("span", { class: "mk-anahtar-iz", "aria-hidden": "true" }), el("span", { class: "mk-anahtar-metin" }, el("strong", { text: "Hesabımda şifreli sakla" }),
      el("small", { class: "md-soluk", text: "Açıkken: anahtar hesabına ŞİFRELİ yazılır (HavaStil ile ortak anahtar kasası; hesap parolana bağlıdır, Site Sahibi dâhil kimse okuyamaz) ve tüm cihazlarında hazır olur. Kapalıyken: yalnızca bu sekmenin belleğinde durur, sekme kapanınca silinir." }))),
    el("div", { class: "md-eylem" }, kaydetBtn, silBtn), durum);
  const secimNot = el("small", { class: "md-soluk" });
  const kok = el("fieldset", { class: "md-kart mk-kaynak" }, el("legend", { text: "🔑 Hangi anahtarla çalışsın?" }),
    el("label", { class: "mk-anahtar mk-kaynak-surgu" }, r2, el("span", { class: "mk-anahtar-iz", "aria-hidden": "true" }), el("span", { class: "mk-anahtar-metin" }, el("strong", { text: `Kendi anahtarımı kullan` }), secimNot)),
    kendiKutu);
  const uygula = () => { const kendi = r2.checked; kendiKutu.hidden = !kendi; secimNot.textContent = kendi ? `Şu an: ${t.kendiAd} — kotadan düşmez. Anahtarın şifreli saklanır; Site Sahibi dâhil kimse göremez.` : `Şu an: ${t.sistemAd} — günlük kotaya sayılır. Ek bir şey girmen gerekmez.`; yaz(kendi ? "kendi" : "site"); silBtn.hidden = !kayitli; };
  r1.addEventListener("change", uygula); r2.addEventListener("change", uygula);
  (oku() === "kendi" ? r2 : r1).checked = true;

  const paketle = () => (cozumleyici ? `${adres.value.trim()}|${tur.value}|${anahtar.value.trim()}` : anahtar.value.trim());
  const coz = (s) => { if (!cozumleyici) return { anahtar: s }; const [a, ty, ...k] = s.split("|"); return { adres: a, tur: ty === "cobalt" ? "cobalt" : "ytdlp", anahtar: k.join("|") }; };
  async function kasaHazirla() {
    try { kasaAcik = await Kasa.otomatikAc(); } catch { kasaAcik = false; }
    if (!kasaAcik) { durum.textContent = "Şifreli kasa şu an açılamadı (Notlarım kasasını bir kez aç ya da yeniden giriş yap). Anahtarı yine de bu oturumda kullanabilirsin."; return; }
    const kayit = Kasa.anahtarAl(t.saglayici); kayitli = !!kayit;
    if (kayit) { const c = coz(kayit); if (cozumleyici) { adres.value = c.adres || ""; tur.value = c.tur; } anahtar.value = c.anahtar || ""; bellek = kayit; durum.textContent = "✔ Şifreli kasada kayıtlı anahtarın hazır."; kayitSatiri.textContent = `🔑 Kayıtlı: ${cozumleyici ? `${c.adres || "—"} · ` : ""}${maske(c.anahtar) || "anahtarsız"} (yalnızca sen görebilirsin; “Anahtarı göster” ile tamamını gör).`; }
    uygula();
  }
  kaydetBtn.addEventListener("click", async () => {
    const v = paketle();
    if (cozumleyici ? !/^https:\/\/[^\s|]+\.[^\s|]+/.test(adres.value.trim()) : !/^gsk_[A-Za-z0-9]{20,120}$/.test(v)) { durum.textContent = cozumleyici ? "Adres https:// ile başlamalı." : "Groq anahtarı gsk_ ile başlar ve boşluk içermez."; return; }
    bellek = v;
    if (sakla.checked && kasaAcik) { try { await Kasa.anahtarKaydet(t.saglayici, v, null); kayitli = true; durum.textContent = "✔ Şifreli kasaya kaydedildi ve kullanılacak."; } catch (h) { durum.textContent = `Kasaya yazılamadı (${trHata(h)}); bu oturumda kullanılacak.`; } }
    else durum.textContent = "✔ Bu oturum için ayarlandı (kasaya kaydedilmedi).";
    uygula();
  });
  silBtn.addEventListener("click", async () => { try { await Kasa.anahtarSil(t.saglayici); } catch (h) { durum.textContent = trHata(h); return; } kayitli = false; bellek = null; anahtar.value = ""; adres.value = ""; durum.textContent = "Kayıtlı anahtar silindi."; uygula(); });
  supabase.rpc("medya_kota_ayarlari").then(({ data }) => {
    const a = (data || []).find((x) => x.arac === arac); izin = a ? a.kendi_anahtar_izni : true;
    if (!izin) { r2.disabled = true; r1.checked = true; kendiKutu.hidden = true; yaz("site"); durum.textContent = "Kendi anahtarla kullanım Site Sahibi tarafından kapatılmış."; }
  }).catch(() => {});
  d1.from("havastil_ai_kasasi").select("saglayici, guncelleme").order("saglayici").then(({ data: tumu }) => {
      const data = (tumu || []).filter((r) => r.saglayici === "groq" || r.saglayici === "cozumleyici");
    const k = (data || []).find((x) => x.saglayici === t.saglayici);
    if (k && !kayitSatiri.textContent) { kayitli = true; kayitSatiri.textContent = `🔑 Hesabında kayıtlı ${cozumleyici ? "çözümleyicin" : "Groq anahtarın"} var (son güncelleme: ${new Date(k.guncelleme).toLocaleString("tr-TR")}). İçeriği yalnızca şifreli kasan açıkken görünür.`; uygula(); }
  }).catch(() => {});
  kasaHazirla(); uygula();

  return {
    kok,
    kendiMi: () => r2.checked,
    hazirla() {
      if (!r2.checked) return { basliklar: {}, kendi: false };
      const v = bellek || (anahtar.value.trim() ? paketle() : "");
      if (!v) throw new Error(cozumleyici ? "Kendi çözümleyici adresini gir ve “Kullan” de." : "Kendi Groq anahtarını gir ve “Kullan” de (ya da sistem anahtarını seç).");
      const c = coz(v);
      return { kendi: true, basliklar: cozumleyici ? { "X-Cozumleyici-Adresi": c.adres, "X-Cozumleyici-Turu": c.tur, ...(c.anahtar ? { "X-Cozumleyici-Anahtari": c.anahtar } : {}) } : { "X-Groq-Anahtari": c.anahtar } };
    },
    sifirla() { anahtar.value = anahtar.value; },
  };
}

/** Aracın güncel kota/anahtar durumu (oturum gerekir). Hata olursa null → çağıran engellemez; asıl denetimi Worker yapar. */
export async function kotaDurumuOku(arac) {
  try { const { data, error } = await supabase.rpc("medya_kota_durumu", { p_arac: arac }); return error ? null : data; } catch { return null; }
}
