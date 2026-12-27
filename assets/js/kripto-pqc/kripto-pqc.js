/*
 * assets/js/kripto-pqc/kripto-pqc.js — Panel › Sistem & Güvenlik › "Kriptografi & PQC" (varsayılan YALNIZCA Site Sahibi; Yönetici yalnızca owner anahtarıyla).
 * Sekmeler: Özellikler (özellik bazlı canlı envanter) · Geçiş (veri sayaçları) · Tarayıcı (Web Crypto sınaması) · Denetim (kayıt eksikleri) · Rehber (gömülü).
 * VERİ KAYNAKLARI: kripto-kayit.js (özellik kaydı — yeni özellik buraya eklenir), kripto-rehber.js (rehber metni), RPC kripto_gecis_durumu (yalnızca sayaçlar).
 * Hiçbir anahtar/özet/kimlik okunmaz. Yetki sunucudadır (kripto_pqc_yetkili); bu dosya yalnızca arayüzdür.
 * CSP: innerHTML YOK, satır içi stil/olay YOK. DÜRÜSTLÜK: TLS el sıkışmasını tarayıcı JS'i göremez → "dışarıdan doğrula" olarak işaretlidir.
 */
import { supabase } from "../core/supabase-client.js";
import { d1Istek } from "../core/d1-veri.js";
import { isDemoMode } from "../demo/demo-durum.js";
import { OZELLIKLER, KRIPTOSUZ } from "./kripto-kayit.js";
import { REHBER } from "./kripto-rehber.js";
import { sayiKisa, sayiTam } from "../core/sayi-bicim.js";

const KOK_ID = "kripto-pqc-kok";
const el = (t, oz = {}, ...c) => {
  const n = document.createElement(t);
  for (const [k, v] of Object.entries(oz)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v; else if (k === "text") n.textContent = (v === "null" || v === "undefined" || v === "NaN" ? "—" : v); else n.setAttribute(k, v === true ? "" : String(v));
  }
  for (const x of c.flat()) if (x != null && x !== false) n.append(x);
  return n;
};

/* Tarayıcıda canlı sınanan ilkeller. pqc: true → yokluğu hata değil "henüz yok" (bilgi). */
const SONDALAR = {
  "sha384": { ad: "SHA-384 özet", dene: () => crypto.subtle.digest("SHA-384", new Uint8Array([1])) },
  "hmac-384": { ad: "HMAC-SHA-384", dene: () => crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-384" }, false, ["sign"]) },
  "pbkdf2-384": { ad: "PBKDF2-SHA384", dene: async () => { const k = await crypto.subtle.importKey("raw", new Uint8Array([1, 2, 3]), "PBKDF2", false, ["deriveBits"]); return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-384", salt: new Uint8Array(16), iterations: 1000 }, k, 256); } },
  "hkdf-384": { ad: "HKDF-SHA384", dene: async () => { const k = await crypto.subtle.importKey("raw", new Uint8Array(32), "HKDF", false, ["deriveBits"]); return crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-384", salt: new Uint8Array(16), info: new Uint8Array(1) }, k, 256); } },
  "aes-gcm": { ad: "AES-256-GCM", dene: () => crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt"]) },
  "rsa-oaep": { ad: "RSA-OAEP-2048", dene: () => crypto.subtle.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, false, ["encrypt", "decrypt"]) },
  "x25519": { ad: "X25519", dene: () => crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"]) },
  "ml-kem": { ad: "ML-KEM-768 (PQC)", pqc: true, dene: () => crypto.subtle.generateKey({ name: "ML-KEM-768" }, false, ["encapsulateBits", "decapsulateBits"]) },
  "ml-dsa": { ad: "ML-DSA-65 (PQC imza)", pqc: true, dene: () => crypto.subtle.generateKey({ name: "ML-DSA-65" }, false, ["sign", "verify"]) },
};

const DURUM = {
  ok: { etiket: "Kuantuma dayanıklı", simge: "✓" },
  gecis: { etiket: "Geçişte", simge: "↻" },
  uyari: { etiket: "Hibrit PQC gerekli", simge: "!" },
  bilgi: { etiket: "Dışarıdan doğrula", simge: "i" },
  hata: { etiket: "Bu tarayıcıda çalışmaz", simge: "✕" },
};
const KUANTUM_ETIKET = { ok: "Yeterli", uyari: "Shor'a açık", bilgi: "Bilgi" };

/* Canlı durum (yenilenebilir) */
const durum = { sondalar: {}, sayac: null, sayacHata: "", zaman: null, sekme: "ozellikler", filtre: "hepsi", ara: "", yukleniyor: false };

function sayacOrani(ozellik) {
  const t = ozellik.sayac; const veri = durum.sayac?.[t?.anahtar];
  if (!t || !veri) return null;
  const topla = (a) => a.reduce((n, k) => n + (Number(veri[k]) || 0), 0);
  const yeni = topla(t.yeni), eski = topla(t.eski), toplam = yeni + eski;
  return { yeni, eski, toplam };
}

/** Bir özelliğin canlı durumu: tarayıcıda gerekli ilkel yok → hata; Shor'a açık ilkel → uyarı; eski kayıt kaldıysa → geçişte; yalnızca dış doğrulama → bilgi; değilse ok. */
function ozellikDurumu(o) {
  for (const i of o.ilkeller) {
    if (i.sonda && durum.sondalar[i.sonda] === false && !SONDALAR[i.sonda]?.pqc && i.kuantum !== "bilgi") return "hata";
  }
  if (o.ilkeller.some((i) => i.kuantum === "uyari")) return "uyari";
  const s = sayacOrani(o);
  if (s && s.eski > 0 && !o.sayac.degismez) return "gecis";
  if (o.ilkeller.every((i) => i.kuantum === "bilgi")) return "bilgi";
  return "ok";
}

function sondaCanli(anahtar) {
  const s = SONDALAR[anahtar]; const d = durum.sondalar[anahtar];
  if (d === undefined) return el("span", { class: "kp-canli bekle", text: "sınanıyor…" });
  if (d) return el("span", { class: "kp-canli var", text: "bu tarayıcıda ✓" });
  return s?.pqc ? el("span", { class: "kp-canli henuz", text: "henüz yok" }) : el("span", { class: "kp-canli yok", text: "yok ✕" });
}

/** Geçiş sayacı bloğu: ne sayılıyor (birim) + yeni/eski sayıları (kısaltılmış, tam değer title'da) + oran çubuğu. kompakt: kartlarda açıklamayı gizler. */
function sayacBlok(o, kompakt) {
  const t = o.sayac; const s = sayacOrani(o);
  const kutu = el("div", { class: "kp-sayac" });
  if (!s) { kutu.append(el("p", { class: "kp-korur", text: durum.sayac?.[`${t.anahtar}_hata`] ? "Sayaç okunamadı: kayıtlar D1'de ve veri-api-worker yanıt vermiyor. Worker'ın güncel sürümünü yayınla." : "Sayaç okunamadı (migration yok ya da yetki yok)." })); return kutu; }
  if (!s.toplam) { kutu.append(el("p", { class: "kp-korur", text: `${t.kapsam}: henüz kayıt yok.` })); return kutu; }
  const yuzde = Math.round((s.yeni / s.toplam) * 100);
  kutu.append(el("p", { class: "kp-sayac-baslik" }, el("strong", { text: t.kapsam }), ` — toplam `, el("b", { class: "kp-sayi", title: sayiTam(s.toplam), text: `${sayiKisa(s.toplam)} ${t.birim}` })));
  const chip = (sinif, ad, say, alg) => el("div", { class: `kp-sayi-chip ${sinif}` },
    el("span", { class: "kp-sayi-ad", text: ad }),
    el("b", { class: "kp-sayi", title: sayiTam(say), text: `${sayiKisa(say)} ${t.birim}` }),
    el("small", { text: `${alg} · %${s.toplam ? Math.round((say / s.toplam) * 100) : 0}` }));
  kutu.append(el("div", { class: "kp-sayi-ikili" }, chip("yeni", "Yeni algoritma", s.yeni, t.yeni.join(", ")), chip("eski", t.degismez ? "Eski (değişmez kayıt)" : "Eski algoritma", s.eski, t.eski.join(", "))));
  const cubuk = el("div", { class: "kp-cubuk", role: "img", "aria-label": `%${yuzde} yeni algoritmada` }, el("i", { class: "yeni" }), el("i", { class: "eski" }));
  cubuk.children[0].style.width = `${yuzde}%`; cubuk.children[1].style.width = `${100 - yuzde}%`;
  kutu.append(cubuk);
  if (t.tasima && !(kompakt && s.eski === 0)) kutu.append(el("p", { class: "kp-ipucu", text: t.tasima }));
  return kutu;
}

function ozellikKarti(o) {
  const d = ozellikDurumu(o);
  const kart = el("article", { class: `kp-kart ${d}`, "data-durum": d });
  kart.append(el("div", { class: "kp-kart-bas" },
    el("div", { class: "kp-ikon", "aria-hidden": "true", text: o.ikon || "🔐" }),
    el("div", { class: "kp-baslik" }, el("h4", { text: o.ad }), el("small", { text: o.grup || "" })),
    el("span", { class: `kp-rozet ${d}` }, `${DURUM[d].simge} ${DURUM[d].etiket}`),
  ));
  kart.append(el("p", { class: "kp-korur", text: o.korur }));
  const liste = el("ul", { class: "kp-ilkeller" });
  for (const i of o.ilkeller) {
    liste.append(el("li", { class: `kp-ilkel ${i.kuantum}` },
      el("div", {}, el("span", { text: `${i.rol} · ${KUANTUM_ETIKET[i.kuantum] || ""}` }), el("br"), el("strong", { text: i.alg })),
      i.sonda ? sondaCanli(i.sonda) : null,
      i.not ? el("em", { text: i.not }) : null,
    ));
  }
  kart.append(liste);
  if (o.sayac) kart.append(sayacBlok(o, true));
  const det = el("details", {}, el("summary", { text: "Ayrıntı" }));
  const dg = el("div", { class: "kp-detay" });
  if (o.eskiUyum) dg.append(el("p", {}, el("strong", { text: "Eski kayıtlar: " }), o.eskiUyum));
  if (o.risk) dg.append(el("p", {}, el("strong", { text: "Risk / plan: " }), o.risk));
  if (o.panel?.length) dg.append(el("p", {}, el("strong", { text: "Panel: " }), o.panel.join(", ")));
  if (o.dosyalar?.length) dg.append(el("div", { class: "kp-dosyalar" }, o.dosyalar.map((f) => el("code", { text: f }))));
  det.append(dg); kart.append(det);
  return kart;
}

function ozetKutulari() {
  const durumlar = OZELLIKLER.map(ozellikDurumu);
  const say = (d) => durumlar.filter((x) => x === d).length;
  let yeni = 0, toplam = 0;
  for (const o of OZELLIKLER) { const s = sayacOrani(o); if (s) { yeni += s.yeni; toplam += s.toplam; } }
  const kutu = (sinif, sayi, etiket) => el("div", { class: `kp-kutu ${sinif}` }, el("b", { text: String(sayi) }), el("span", { text: etiket }));
  return el("div", { class: "kp-ozet" },
    kutu("bilgi", OZELLIKLER.length, "kayıtlı özellik"),
    kutu("ok", say("ok"), "kuantuma dayanıklı"),
    kutu("uyari", say("uyari"), "hibrit PQC gerekli"),
    kutu("gecis", say("gecis"), "geçişte"),
    kutu(say("hata") ? "hata" : "ok", say("hata"), "bu tarayıcıda çalışmaz"),
    kutu("gecis", toplam ? `%${Math.round((yeni / toplam) * 100)}` : "—", "kayıtların yeni algoritmadaki payı"),
  );
}

function ozelliklerPaneli() {
  const kok = el("div", { class: "kp" });
  const arac = el("div", { class: "kp-arac" });
  const ara = el("input", { class: "kp-ara", type: "search", placeholder: "Özellik, algoritma veya dosya ara…", "aria-label": "Özellik ara", value: durum.ara });
  const izgara = el("div", { class: "kp-izgara", role: "list" });
  const ciz = () => {
    izgara.replaceChildren();
    const q = durum.ara.trim().toLocaleLowerCase("tr");
    const liste = OZELLIKLER.filter((o) => {
      const d = ozellikDurumu(o);
      if (durum.filtre !== "hepsi" && d !== durum.filtre) return false;
      if (!q) return true;
      return [o.ad, o.grup, o.korur, ...(o.dosyalar || []), ...o.ilkeller.map((i) => `${i.rol} ${i.alg}`)].join(" ").toLocaleLowerCase("tr").includes(q);
    });
    if (!liste.length) izgara.append(el("div", { class: "kp-bos", text: "Eşleşen özellik yok." }));
    for (const o of liste) { const k = ozellikKarti(o); k.setAttribute("role", "listitem"); izgara.append(k); }
  };
  ara.addEventListener("input", () => { durum.ara = ara.value; ciz(); });
  arac.append(ara);
  for (const [anahtar, etiket] of [["hepsi", "Tümü"], ["ok", "Dayanıklı"], ["gecis", "Geçişte"], ["uyari", "Plan gerekli"], ["bilgi", "Dış doğrulama"], ["hata", "Sorunlu"]]) {
    const chip = el("button", { type: "button", class: "kp-chip", "aria-pressed": String(durum.filtre === anahtar), text: etiket });
    chip.addEventListener("click", () => { durum.filtre = anahtar; for (const c of arac.querySelectorAll(".kp-chip")) c.setAttribute("aria-pressed", String(c === chip)); ciz(); });
    arac.append(chip);
  }
  kok.append(ozetKutulari(), arac, izgara);
  ciz();
  return kok;
}

function gecisPaneli() {
  const kok = el("div", { class: "kp" });
  const kutu = el("section", { class: "kp-bolum" }, el("h3", { text: "Veri geçiş durumu" }),
    el("div", { class: "kp-aciklama" },
      el("p", {}, el("strong", { text: "Bu sayılar ne? " }), "Sitenin trafiği ya da toplam üye sayısı değil; kayıtlı verilerin HANGİ ALGORİTMAYLA saklandığının dökümüdür. Her kartta neyin sayıldığı (kullanıcı ya da makbuz) yazar."),
      el("p", {}, el("strong", { text: "Yeni / Eski: " }), "Yeni = SHA-384 tabanlı güncel algoritma. Eski = önceki SHA-256 tabanlı kayıt; bozuk değildir, kullanıcı etkileşiminde otomatik yeni algoritmaya taşınır. Eskilerin sıfıra inmesi zorunlu değildir; pasif kullanıcıların kayıtları eski kalabilir.")));
  if (!durum.sayac) {
    kutu.append(el("div", { class: "kp-uyari-kutu" }, el("strong", { text: "Sayaçlar okunamadı" }), el("span", { text: durum.sayacHata || "Migration uygulanmamış ya da bu rolün yetkisi yok." })));
  } else {
    const toplamUye = Number(durum.sayac.kullanici_toplam);
    if (Number.isFinite(toplamUye)) kutu.append(el("div", { class: "kp-sayi-chip bilgi kp-bagil" }, el("span", { class: "kp-sayi-ad", text: "Bağlam: kayıtlı üye" }), el("b", { class: "kp-sayi", title: sayiTam(toplamUye), text: sayiKisa(toplamUye) }), el("small", { text: "Kullanıcı birimli sayaçların kıyas tabanı" })));
    const izgara = el("div", { class: "kp-izgara" });
    for (const o of OZELLIKLER.filter((x) => x.sayac)) {
      const kart = el("article", { class: "kp-kart gecis" }, el("div", { class: "kp-kart-bas" }, el("div", { class: "kp-ikon", "aria-hidden": "true", text: o.ikon }), el("div", { class: "kp-baslik" }, el("h4", { text: o.ad }), el("small", { text: `Birim: ${o.sayac.birim}` }))));
      kart.append(sayacBlok(o, false));
      const s = sayacOrani(o);
      if (s && Number.isFinite(toplamUye) && toplamUye > 0 && o.sayac.birim === "kullanıcı") kart.append(el("p", { class: "kp-ipucu", text: `Üyelerin %${Math.min(100, Math.round((s.toplam / toplamUye) * 100))}'i bu özelliği kullanıyor (${sayiKisa(s.toplam)} / ${sayiKisa(toplamUye)}).` }));
      izgara.append(kart);
    }
    kutu.append(izgara);
  }
  kok.append(kutu);
  return kok;
}

function tarayiciPaneli() {
  const kok = el("div", { class: "kp" });
  const bolum = el("section", { class: "kp-bolum" }, el("h3", { text: "Bu tarayıcıdaki Web Crypto desteği (canlı sınama)" }),
    el("p", { text: "Özellik kartlarındaki “bu tarayıcıda ✓” göstergeleri bu sınamadan gelir. PQC ilkellerinin (ML-KEM, ML-DSA) yokluğu hata değildir; hibrit zarf geçişi bunlar yaygınlaşınca yapılacaktır." }));
  const izgara = el("div", { class: "kp-sondalar" });
  let destek = 0;
  for (const [anahtar, s] of Object.entries(SONDALAR)) {
    if (durum.sondalar[anahtar]) destek++;
    izgara.append(el("div", { class: "kp-sonda" }, el("b", { text: s.ad }), sondaCanli(anahtar)));
  }
  bolum.append(izgara, el("p", { text: `${destek}/${Object.keys(SONDALAR).length} ilkel destekleniyor.` }));
  const tls = el("section", { class: "kp-bolum" }, el("h3", { text: "TLS / PQC anahtar anlaşması (dışarıdan doğrula)" }),
    el("p", {}, "Tarayıcı ⇄ Cloudflare el sıkışmasını JavaScript göremez. ",
      el("a", { href: "https://pq.cloudflareresearch.com/", target: "_blank", rel: "noopener noreferrer", text: "Cloudflare PQ sınaması ↗" }),
      " ile tarayıcının X25519MLKEM768 sunup sunmadığına bak. Cloudflare Dashboard › SSL/TLS › Edge Certificates: TLS 1.3 = On, Minimum TLS ≥ 1.2."));
  kok.append(bolum, tls);
  return kok;
}

/** Kayıt denetimi: menüdeki her sekme ya bir özellik kaydına ya da KRIPTOSUZ listesine bağlı olmalı; kayıtlar eksiksiz olmalı. */
function denetimPaneli() {
  const kok = el("div", { class: "kp" });
  const menu = [...document.querySelectorAll("#dash-nav a[data-view-id]")].map((a) => ({ id: a.dataset.viewId, ad: a.textContent.trim() }));
  const kayitli = new Set(OZELLIKLER.flatMap((o) => o.panel || []));
  const eksik = menu.filter((m) => !kayitli.has(m.id) && !(m.id in KRIPTOSUZ));
  const sorunlar = [];
  for (const o of OZELLIKLER) {
    for (const alan of ["id", "ad", "korur"]) if (!o[alan]) sorunlar.push(`${o.id || "?"}: “${alan}” alanı boş.`);
    if (!Array.isArray(o.ilkeller) || !o.ilkeller.length) sorunlar.push(`${o.id}: ilkel listesi boş.`);
    for (const i of o.ilkeller || []) {
      if (!i.alg || !i.rol) sorunlar.push(`${o.id}: ilkelde rol/alg eksik.`);
      if (!["ok", "uyari", "bilgi"].includes(i.kuantum)) sorunlar.push(`${o.id}: geçersiz kuantum durumu (${i.kuantum}).`);
      if (i.sonda && !SONDALAR[i.sonda]) sorunlar.push(`${o.id}: bilinmeyen sonda “${i.sonda}”.`);
    }
    if (o.sayac && durum.sayac && !(o.sayac.anahtar in durum.sayac) && !durum.sayac[`${o.sayac.anahtar}_hata`]) sorunlar.push(`${o.id}: sayaç anahtarı “${o.sayac.anahtar}” RPC çıktısında yok.`);
  }
  const bolum = el("section", { class: "kp-bolum" }, el("h3", { text: "Kriptografi bildirimi denetimi" }),
    el("p", { text: `Sol menüde görünen ${menu.length} sekme tarandı. Yeni bir özellik eklediğinde kripto-kayit.js dosyasına kayıt (OZELLIKLER) ya da gerekçe (KRIPTOSUZ) eklenmezse burada listelenir.` }));
  if (!eksik.length) bolum.append(el("div", { class: "kp-uyari-kutu ok" }, el("strong", { text: "✓ Bildirimi eksik sekme yok" })));
  else {
    bolum.append(el("div", { class: "kp-uyari-kutu" }, el("strong", { text: `${eksik.length} sekmenin kriptografi bildirimi eksik` }),
      el("ul", { class: "kp-liste" }, eksik.map((m) => el("li", {}, el("strong", { text: m.ad }), ` (${m.id})`)))));
  }
  if (sorunlar.length) bolum.append(el("div", { class: "kp-uyari-kutu" }, el("strong", { text: "Kayıt sorunları" }), el("ul", { class: "kp-liste" }, sorunlar.map((s) => el("li", { text: s })))));
  else bolum.append(el("div", { class: "kp-uyari-kutu ok" }, el("strong", { text: "✓ Özellik kayıtları eksiksiz" })));
  kok.append(bolum);
  return kok;
}

function tabloCiz(t) {
  const tablo = el("table", { class: "kp-tablo" }, el("thead", {}, el("tr", {}, t.b.map((h) => el("th", { text: h })))), el("tbody", {}, t.s.map((r) => el("tr", {}, r.map((h) => el("td", { text: h }))))));
  return el("div", { class: "kp-tablo-kap" }, tablo);
}

function rehberPaneli() {
  const kok = el("div", { class: "kp" });
  const kap = el("div", { class: "kp-rehber" });
  REHBER.forEach((b, i) => {
    const d = el("details", { id: `kp-r-${b.id}` }, el("summary", { text: b.baslik }));
    if (i === 0) d.setAttribute("open", "");
    const ic = el("div", { class: "kp-detay" });
    for (const p of b.p || []) ic.append(el("p", { text: p }));
    if (b.tablo) ic.append(tabloCiz(b.tablo));
    if (b.kod) ic.append(el("pre", { class: "kp-kod", text: b.kod }));
    if (b.liste) ic.append(el("ul", { class: "kp-liste" }, b.liste.map((m) => el("li", { text: m }))));
    d.append(ic); kap.append(d);
  });
  kok.append(el("p", { class: "kp-korur", text: "Bu rehber sekmenin içinde okunur. Depodaki karşılığı: rehber/10-kriptografi-pqc.md (GitHub'da)." }), kap);
  return kok;
}

const SEKMELER = [
  ["ozellikler", "Özellikler", ozelliklerPaneli],
  ["gecis", "Geçiş", gecisPaneli],
  ["tarayici", "Tarayıcı", tarayiciPaneli],
  ["denetim", "Denetim", denetimPaneli],
  ["rehber", "Rehber", rehberPaneli],
];

async function sondalariCalistir() {
  if (!globalThis.crypto?.subtle || !globalThis.isSecureContext) { for (const k of Object.keys(SONDALAR)) durum.sondalar[k] = false; return; }
  await Promise.all(Object.entries(SONDALAR).map(async ([k, s]) => {
    try { await s.dene(); durum.sondalar[k] = true; } catch { durum.sondalar[k] = false; }
  }));
}

async function sayaclariOku() {
  try {
    const { data, error } = await supabase.rpc("kripto_gecis_durumu");
    if (error || !data) { durum.sayac = null; durum.sayacHata = "Migration 0171 uygulanmamış ya da yetki yok."; return; }
    // Not kasası D1'de durur: Supabase sayacı orayı göremez, bu yüzden kasa dağılımı Worker'dan alınır.
    if (!isDemoMode) {
      try { data.not_kasasi = (await d1Istek("/kripto-sayac")).not_kasasi; }
      catch { delete data.not_kasasi; data.not_kasasi_hata = true; }
    }
    durum.sayac = data; durum.sayacHata = "";
  } catch { durum.sayac = null; durum.sayacHata = "Sayaçlar okunamadı (ağ hatası)."; }
}

let kok = null, icerik = null, zamanEl = null, yenileBtn = null, sekmeBar = null;

function icerikCiz() {
  const bul = SEKMELER.find((s) => s[0] === durum.sekme) || SEKMELER[0];
  icerik.replaceChildren(bul[2]());
  for (const b of sekmeBar.querySelectorAll(".kp-sekme")) b.setAttribute("aria-selected", String(b.dataset.sekme === durum.sekme));
  zamanEl.textContent = durum.zaman ? `Son güncelleme: ${durum.zaman.toLocaleString("tr-TR")}` : "Henüz ölçülmedi.";
}

async function yenile() {
  if (durum.yukleniyor) return;
  durum.yukleniyor = true; yenileBtn.disabled = true; yenileBtn.lastChild.textContent = " Yenileniyor…";
  durum.sondalar = {}; icerikCiz();
  try { await Promise.all([sondalariCalistir(), sayaclariOku()]); } finally {
    durum.zaman = new Date(); durum.yukleniyor = false; yenileBtn.disabled = false; yenileBtn.lastChild.textContent = " Yenile"; icerikCiz();
  }
}

function kur() {
  kok = document.getElementById(KOK_ID);
  if (!kok) return;
  kok.replaceChildren();
  zamanEl = el("p", { role: "status", "aria-live": "polite", text: "Ölçülüyor…" });
  yenileBtn = el("button", { type: "button", class: "kp-btn", "aria-label": "Kriptografi durumunu yeniden ölç" }, el("span", { class: "kp-donen", "aria-hidden": "true" }), " Yenile");
  yenileBtn.addEventListener("click", yenile);
  sekmeBar = el("div", { class: "kp-sekmeler", role: "tablist", "aria-label": "Kriptografi bölümleri" });
  for (const [id, ad] of SEKMELER) {
    const b = el("button", { type: "button", class: "kp-sekme", role: "tab", "data-sekme": id, "aria-selected": String(id === durum.sekme), text: ad });
    b.addEventListener("click", () => { durum.sekme = id; icerikCiz(); });
    sekmeBar.append(b);
  }
  icerik = el("div", { role: "tabpanel" });
  kok.append(el("div", { class: "kp" },
    el("div", { class: "kp-ust" }, el("div", { class: "kp-ust-sol" }, zamanEl), yenileBtn),
    sekmeBar, icerik));
  icerikCiz();
  yenile();
}

kur();
