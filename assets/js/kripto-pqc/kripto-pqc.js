/*
 * assets/js/kripto-pqc/kripto-pqc.js — Panel › Sistem & Güvenlik › "Kriptografi & PQC" (varsayılan YALNIZCA Site Sahibi; Yönetici yalnızca owner anahtarıyla).
 * İçerik: (1) özet, (2) algoritma envanteri (kuantum durumu + rehber bağlantısı), (3) veri geçiş sayaçları (kaç kayıt hangi algoritmada; RPC kripto_gecis_durumu),
 * (4) bu tarayıcının Web Crypto canlı sınaması, (5) TLS/PQC dış doğrulama, (6) RSA → hibrit ML-KEM yol haritası özeti.
 * Hiçbir anahtar/özet/kimlik okunmaz; yalnızca sayaçlar gelir. Yetki sunucudadır (kripto_pqc_yetkili); bu dosya yalnızca arayüzdür.
 * CSP: innerHTML YOK, satır içi stil/olay YOK. Ayrıntı: /rehber/10-kriptografi-pqc.html
 * DÜRÜSTLÜK: TLS el sıkışmasını tarayıcı JS'i göremez → ilgili satır "dışarıdan doğrula" olarak işaretlidir; sahte ✓ gösterilmez.
 */
import { supabase } from "../core/supabase-client.js";

const KOK_ID = "kripto-pqc-kok";
const REHBER = "/rehber/10-kriptografi-pqc.html";
const el = (t, oz = {}, ...c) => {
  const n = document.createElement(t);
  for (const [k, v] of Object.entries(oz)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : String(v));
  }
  for (const x of c.flat()) if (x != null && x !== false) n.append(x);
  return n;
};
const rehberLink = (bolum, metin = "Rehberde ayrıntı ↗") => el("a", { href: `${REHBER}#${bolum}`, target: "_blank", rel: "noopener noreferrer", text: metin });

/* s: ok = yeterli · uyari = Shor'a açık (geçiş planı) · bilgi = dışarıdan doğrulanır */
const ENVANTER = [
  { s: "ok", ad: "AES-256-GCM", yer: "E2EE notlar/mesajlar/dosyalar, kasa, yedekler", not: "Grover ile ~128 bit etkin güvenlik: PQ açısından yeterli.", b: "envanter" },
  { s: "ok", ad: "PBKDF2-SHA384 (600.000 tur)", yer: "Yeni Not Kasası ve Kurtarma Kiti zarfları, yeni yedek dosyaları", not: "Eski zarflar kilit açıldığında atomik olarak buna taşınır (sayaçlara bak).", b: "kdf-gecisi" },
  { s: "ok", ad: "PBKDF2-SHA256 (eski zarflar)", yer: "Henüz taşınmamış Not Kasası / Kurtarma Kiti zarfları", not: "Kırık değil; algoritma etiketi (kdf_alg) sayesinde açılmaya devam eder.", b: "kdf-gecisi" },
  { s: "ok", ad: "SHA-384 (yeni özetler)", yer: "Silme makbuzu mührü, 2FA yedek kodları (satır tuzlu), Havastil sayaç sırrı", not: "Ön-görüntü Grover ile ~192 bit.", b: "cio" },
  { s: "ok", ad: "2FA yedek kodları — 80 bit", yer: "XXXX-XXXX-XXXX-XXXX-XXXX", not: "Eski 10 haneli (40 bit) kodlar yenilenene dek geçerli; yenilenmesi önerilir.", b: "yedek-kod" },
  { s: "ok", ad: "HMAC-SHA-384 / HKDF-SHA-384", yer: "Gatekeeper çerezi (v2), Havastil site anahtarı şifreleme (v2)", not: "Eski v1 biçimleri yalnızca okunur / kısa ömürlüdür.", b: "envanter" },
  { s: "ok", ad: "SHA-256 (eski kayıtlar, AWS SigV4, CSP)", yer: "Eski makbuzlar/yedek kodları, R2 imzaları, CSP özetleri", not: "Geriye dönük doğrulama için korunur; SigV4/CSP protokol gereği SHA-256.", b: "cio" },
  { s: "uyari", ad: "RSA-OAEP-2048 (SHA-256)", yer: "E2EE sohbet/dosya anahtar zarflama", not: "Shor algoritmasına AÇIK ('şimdi topla, sonra çöz' riski). Hibrit RSA + ML-KEM yol haritada; şimdilik uygulanmadı.", b: "yol-haritasi" },
  { s: "bilgi", ad: "TLS 1.3 + X25519MLKEM768", yer: "Tarayıcı ⇄ Cloudflare edge", not: "Cloudflare yönetir; tarayıcı JS'i el sıkışmayı göremez. Aşağıdaki bağlantıyla dışarıdan doğrula.", b: "envanter" },
];

const SONDALAR = [
  ["SHA-384 özet", () => crypto.subtle.digest("SHA-384", new Uint8Array([1]))],
  ["HMAC-SHA-384", () => crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-384" }, false, ["sign"])],
  ["PBKDF2-SHA384", async () => { const k = await crypto.subtle.importKey("raw", new Uint8Array([1, 2, 3]), "PBKDF2", false, ["deriveBits"]); return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-384", salt: new Uint8Array(16), iterations: 1000 }, k, 256); }],
  ["HKDF-SHA384", async () => { const k = await crypto.subtle.importKey("raw", new Uint8Array(32), "HKDF", false, ["deriveBits"]); return crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-384", salt: new Uint8Array(16), info: new Uint8Array(1) }, k, 256); }],
  ["AES-256-GCM", () => crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt"])],
  ["X25519", () => crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"])],
  ["ML-KEM-768 (PQC)", () => crypto.subtle.generateKey({ name: "ML-KEM-768" }, false, ["encapsulateBits", "decapsulateBits"])],
  ["ML-DSA-65 (PQC imza)", () => crypto.subtle.generateKey({ name: "ML-DSA-65" }, false, ["sign", "verify"])],
];

const ROZET = { ok: ["sd-rozet-m sd-rozet-ok", "✓"], uyari: ["sd-rozet-m sd-rozet-uyari", "!"], bilgi: ["sd-rozet-m sd-rozet-uyari", "i"], hata: ["sd-rozet-m sd-rozet-hata", "✕"] };
const ETIKET = { ok: "Yeterli", uyari: "Geçiş planı gerekli", bilgi: "Dışarıdan doğrula", hata: "Sorun" };
const rozet = (s) => el("span", { class: ROZET[s][0], "aria-hidden": "true", text: ROZET[s][1] });
const kart = (baslik, ...c) => el("section", { class: "sd-kart" }, el("h3", { text: baslik }), ...c);

const SAYAC_KARTLARI = [
  ["not_kasasi", "Notlar Kasası zarfları", { "PBKDF2-SHA384": "yeni (SHA-384)", "PBKDF2-SHA256": "eski (SHA-256) — kilit açılınca taşınır" }],
  ["kurtarma_kiti", "Kurtarma kiti zarfları", { "PBKDF2-SHA384": "yeni (SHA-384)", "PBKDF2-SHA256": "eski (SHA-256) — kod kullanılınca taşınır" }],
  ["yedek_kodlari", "2FA yedek kodları (satır)", { sha384: "yeni (tuzlu SHA-384)", sha256: "eski (SHA-256) — kullanıcı yenileyince değişir" }],
  ["silme_makbuzlari", "Silme makbuzları", { sha384: "yeni (SHA-384)", sha256: "eski (SHA-256) — değişmez, doğrulanır" }],
];

function sayacKutusu(durum) {
  const kutu = kart("Veri geçiş durumu");
  kutu.append(el("p", { class: "muted", text: "Hangi kayıt hangi algoritmayla saklı? Yalnızca sayıdır; anahtar, özet veya kullanıcı kimliği gösterilmez." }));
  const liste = el("ul", { class: "sd-liste sd-kimlik-liste" });
  kutu.append(liste);
  supabase.rpc("kripto_gecis_durumu").then(({ data, error }) => {
    if (error || !data) {
      durum.textContent = "Geçiş sayaçları okunamadı (migration 0171 uygulanmamış ya da yetki yok).";
      return;
    }
    for (const [anahtar, ad, etiketler] of SAYAC_KARTLARI) {
      const sat = data[anahtar] || {};
      const alt = Object.keys(sat);
      if (!alt.length) { liste.append(el("li", {}, el("strong", { text: ad }), el("span", { class: "muted", text: " — kayıt yok" }))); continue; }
      for (const k of alt) liste.append(el("li", {}, el("strong", { text: ad }), el("span", { class: "muted", text: ` — ${etiketler[k] || k}: ` }), el("strong", { text: String(sat[k]) })));
    }
    const z = data.olcum_zamani ? new Date(data.olcum_zamani) : null;
    durum.textContent = z && !Number.isNaN(+z) ? `Ölçüm: ${z.toLocaleString("tr-TR")}` : "";
  }).catch(() => { durum.textContent = "Geçiş sayaçları okunamadı."; });
  return kutu;
}

function sondaKutusu() {
  const kutu = kart("Bu tarayıcıdaki Web Crypto desteği (canlı sınama)");
  const liste = el("ul", { class: "sd-liste sd-kimlik-liste" });
  const ozet = el("p", { class: "muted", role: "status", "aria-live": "polite", text: "Sınanıyor…" });
  kutu.append(liste, ozet);
  (async () => {
    if (!globalThis.crypto?.subtle || !globalThis.isSecureContext) { ozet.textContent = "Web Crypto bu bağlamda yok (HTTPS gerekir)."; return; }
    let destek = 0;
    for (const [ad, fn] of SONDALAR) {
      let var_ = false;
      try { await fn(); var_ = true; } catch { var_ = false; }
      if (var_) destek++;
      const pqc = /ML-/.test(ad);
      const s = var_ ? "ok" : pqc ? "bilgi" : "hata";
      liste.append(el("li", {}, rozet(s), " ", el("strong", { text: ad }), el("span", { class: "muted", text: var_ ? " — destekleniyor" : pqc ? " — bu tarayıcıda henüz yok (beklenen; hibrit zarf geçişi ertelenir)" : " — DESTEKLENMİYOR" })));
    }
    ozet.textContent = `${destek}/${SONDALAR.length} ilkel destekleniyor.`;
  })().catch((h) => { ozet.textContent = `Sınama tamamlanamadı: ${String(h?.message || "hata").slice(0, 100)}`; });
  return kutu;
}

async function kur() {
  const kok = document.getElementById(KOK_ID);
  if (!kok) return;
  kok.replaceChildren();
  const sayacDurum = el("p", { class: "muted", role: "status", "aria-live": "polite", text: "Okunuyor…" });

  const envanter = kart("Algoritma envanteri ve kuantum durumu");
  envanter.append(el("p", { class: "muted" }, "Yeni özetler SHA-384'tür; eski kayıtlar kendi algoritma etiketiyle doğrulanmaya devam eder. ", rehberLink("envanter", "Tam envanter ve gerekçeler ↗")));
  const liste = el("ul", { class: "sd-liste sd-kimlik-liste" });
  for (const o of ENVANTER) {
    liste.append(el("li", {}, rozet(o.s), " ", el("strong", { text: o.ad }), el("span", { class: "muted", text: ` — ${o.yer}. ${o.not} [${ETIKET[o.s]}] ` }), rehberLink(o.b, "Rehber ↗")));
  }
  envanter.append(liste);

  const yol = kart("Yol haritası: RSA-OAEP → hibrit ML-KEM",
    el("p", { class: "muted", text: "E2EE anahtar zarflama bugün RSA-OAEP-2048'dir ve kuantum bilgisayara (Shor) açıktır. Plan: her zarfı RSA + ML-KEM-768 anahtar anlaşmasının HKDF-SHA-384 ile birleşimiyle korumak; eski zarflar okunmaya devam eder. Harici kütüphane/paket yükü nedeniyle şimdilik UYGULANMADI; tarayıcıda WebCrypto ML-KEM görününce (aşağıdaki sınama) uygulanabilir." }),
    el("p", { class: "muted" }, rehberLink("yol-haritasi", "Adım adım plan ↗"), " · ", rehberLink("yayin-sirasi", "Yayın sırası ↗")));

  const tls = kart("TLS / PQC anahtar anlaşması (dışarıdan doğrula)",
    el("p", { class: "muted" }, "Tarayıcı ⇄ Cloudflare el sıkışmasını JavaScript göremez. ",
      el("a", { href: "https://pq.cloudflareresearch.com/", target: "_blank", rel: "noopener noreferrer", text: "Cloudflare PQ sınaması ↗" }),
      " ile tarayıcının X25519MLKEM768 sunup sunmadığına bak. Cloudflare Dashboard › SSL/TLS › Edge Certificates: TLS 1.3 = On, Minimum TLS ≥ 1.2."));

  kok.append(
    el("p", { class: "muted" }, "Sitenin kriptografik durumu. Hiçbir anahtar okunmaz. ", rehberLink("tehdit", "Kuantum tehdidi nedir? ↗")),
    el("div", { class: "sd-izgara-kutu" }, envanter, sayacKutusu(sayacDurum), sayacDurum, sondaKutusu(), tls, yol),
  );
}

kur().catch((h) => console.error("Kriptografi & PQC sekmesi kurulamadı:", h));
