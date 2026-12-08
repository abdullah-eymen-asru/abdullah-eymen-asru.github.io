/**
 * assets/js/core/sure-girdi.js — Panel genelinde ORTAK süre girişi: sayı + birim (dakika · saat · gün).
 * Neden: "saat" ya da "dakika" yazan alanlar kullanıcıyı tek birime zorluyordu ve ne işe yaradıklarını anlatmıyordu. Bu bileşen:
 *   • değeri her zaman DAKİKA olarak saklar/bildirir (saat dilimine bağlı değildir: süre, olayın kendi zamanından itibaren geçen süredir;
 *     takvim saati/UTC kaymasından etkilenmez — bkz. yardım metni),
 *   • izin verilen aralığı yazar, aralık dışını reddedip sınıra çeker ve nedenini söyler,
 *   • "= 2 saat 30 dakika" gibi okunaklı özet gösterir,
 *   • değişiklikte onDegis(dk) çağrılır (söz dönebilir; reddedilirse eski değer geri gelir).
 * CSP: inline stil/işleyici yok; görünüm dashboard.css (.sg-*).
 */
import { el } from "../donusturucu/ortak.js";

const BIRIM = { dk: { ad: "dakika", dk: 1 }, sa: { ad: "saat", dk: 60 }, gun: { ad: "gün", dk: 1440 } };
const SAYI = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 });

/** 150 → "2 saat 30 dakika"; 1440 → "1 gün"; 45 → "45 dakika". */
export function sureYaz(dk) {
  dk = Math.round(Number(dk));
  if (!Number.isFinite(dk) || dk < 0) return "—";
  if (dk === 0) return "0 dakika";
  const g = Math.floor(dk / 1440), s = Math.floor((dk % 1440) / 60), m = dk % 60;
  return [g && `${g} gün`, s && `${s} saat`, m && `${m} dakika`].filter(Boolean).join(" ");
}

function enUygunBirim(dk, birimler) {
  for (const id of [...birimler].reverse()) if (dk >= BIRIM[id].dk && dk % BIRIM[id].dk === 0) return id;
  return birimler[0];
}

/**
 * sureGirdi({ deger (dk), min (dk), max (dk), birimler, etiket, aciklama, girdiSinif, onDegis })
 * → { kok, girdi, birim, deger(), ayarla(dk) }
 */
export function sureGirdi({ deger, min = 1, max = 10080, birimler = ["dk", "sa", "gun"], etiket = "Süre", aciklama = "", oneri = "", ornek = null, girdiSinif = "", onDegis = null } = {}) {
  const gecerli = birimler.filter((b) => BIRIM[b] && BIRIM[b].dk <= max);
  const kullanilan = gecerli.length ? gecerli : ["dk"];
  let son = Math.min(max, Math.max(min, Math.round(Number(deger)) || min));
  const sayi = el("input", { type: "number", class: `sg-sayi ${girdiSinif}`.trim(), inputmode: "decimal", step: "any", "aria-label": `${etiket}: değer` });
  const birim = el("select", { class: `sg-birim ${girdiSinif}`.trim(), "aria-label": `${etiket}: birim` }, ...kullanilan.map((b) => el("option", { value: b, text: BIRIM[b].ad })));
  const ozet = el("small", { class: "sg-ozet", "aria-live": "polite" });
  const aralik = alanBilgi({ ne: aciklama, girilebilir: `en az ${sureYaz(min)}, en çok ${sureYaz(max)} (dakika, saat ya da gün seçebilirsin)`, oneri, ornek });
  const boya = () => {
    const b = enUygunBirim(son, kullanilan);
    birim.value = b; sayi.value = String(Number((son / BIRIM[b].dk).toFixed(2)));
    sayi.min = String(min / BIRIM[birim.value].dk); sayi.max = String(max / BIRIM[birim.value].dk);
    ozet.textContent = `= ${sureYaz(son)} (${SAYI.format(son)} dakika)`; ozet.classList.remove("hata");
  };
  boya();
  const uygula = async (birimDegisti) => {
    const ham = Number(String(sayi.value).replace(",", "."));
    if (!Number.isFinite(ham) || ham <= 0) { boya(); return; }
    let dk = Math.round(ham * BIRIM[birim.value].dk), uyari = "";
    if (dk < min) { dk = min; uyari = `En az ${sureYaz(min)} olabilir; ${sureYaz(min)} yapıldı.`; }
    if (dk > max) { dk = max; uyari = `En çok ${sureYaz(max)} olabilir; ${sureYaz(max)} yapıldı.`; }
    if (dk === son && !uyari) { if (birimDegisti) boya(); return; }
    const eski = son; son = dk;
    boya(); if (uyari) { ozet.textContent = uyari; ozet.classList.add("hata"); }
    if (!onDegis) return;
    sayi.disabled = birim.disabled = true;
    try { await onDegis(dk); } catch { son = eski; boya(); } finally { sayi.disabled = birim.disabled = false; }
  };
  sayi.addEventListener("change", () => uygula(false));
  birim.addEventListener("change", () => {
    // Birim değişince SAYI aynı kalır, süre değişir (3 saat → 3 gün); kullanıcı ne yazdıysa onu anlatır.
    uygula(true);
  });
  const kok = el("div", { class: "sg-kok" },
    el("div", { class: "sg-satir" }, sayi, birim),
    ozet, aralik);
  return { kok, girdi: sayi, birim, deger: () => son, ayarla: (dk) => { son = Math.min(max, Math.max(min, Math.round(Number(dk)) || min)); boya(); } };
}

/**
 * alanBilgi({ ne, girilebilir, oneri }) — her ayar alanının altında AYNI üç net cümle:
 *   Ne işe yarar · Girebileceğin değer · Önerilen. (boş olan satır yazılmaz)
 */
export function alanBilgi({ ne = "", girilebilir = "", oneri = "", ornek = null } = {}) {
  const satir = (b, m) => m ? el("li", {}, el("strong", { text: `${b}: ` }), el("span", { text: m })) : null;
  const liste = el("ul", { class: "sg-bilgi" }, satir("Ne işe yarar", ne), satir("Girebileceğin değer", girilebilir), satir("Önerilen", oneri));
  if (!ornek || !ornek.length) return liste;
  // Kısa, açılır-kapanır örnekler (<details>): varsayılan KAPALI, klavye ve ekran okuyucu uyumlu.
  const kutu = el("details", { class: "sg-ornek" }, el("summary", { text: "Örnekle anlat" }),
    el("ul", {}, ...ornek.map((o) => el("li", {}, o.baslik ? el("strong", { text: `${o.baslik}: ` }) : null, el("span", { text: o.metin })))));
  return el("div", { class: "sg-bilgi-kap" }, liste, kutu);
}
