/*
 * assets/js/sistem-durumu/kripto-durumu.js — "Kriptografi / PQC durumu" kartı (Sistem Durumu › Anahtarlar & Bağlantılar; yalnızca Site Sahibi / Admin)
 * AMAÇ: Sitenin kullandığı kriptografik ilkellerin kuantum sonrası (PQC) durumunu SADE bir özet olarak göstermek ve bu tarayıcının Web Crypto desteğini
 *   canlı sınamak. Hiçbir anahtar/sır okunmaz; ağ isteği yapılmaz. innerHTML / inline stil / inline olay YOK.
 * DÜRÜSTLÜK NOTU: TLS el sıkışması (X25519MLKEM768) tarayıcı ile Cloudflare edge arasında gerçekleşir; JavaScript bu bilgiyi OKUYAMAZ. Bu yüzden o satır
 *   "doğrulanamaz — şu bağlantıyla dışarıdan sına" olarak işaretlidir; sahte bir ✓ gösterilmez.
 * ENVANTER, depodaki gerçek kullanımı yansıtır (güncel tutmak için DEGISIKLIK_OZETI.md "Kripto envanteri" bölümüne bak).
 */
const el = (t, oz = {}, ...c) => {
  const n = document.createElement(t);
  for (const [k, v] of Object.entries(oz)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : String(v));
  }
  for (const x of c.flat()) if (x != null && x !== false) n.append(x);
  return n;
};

/* Kuantum durumu: ok = Grover payı yeterli / simetrik; uyari = Shor'a açık (geçiş planı gerekir); bilgi = dışarıdan doğrulanır */
const ENVANTER = [
  { s: "ok", ad: "AES-256-GCM", yer: "E2EE notlar/mesajlar/dosyalar, kasa, yedekler", not: "Grover ile ~128 bit etkin güvenlik: PQ açısından yeterli." },
  { s: "ok", ad: "SHA-384 (yeni özetler)", yer: "Silme makbuzu mührü, 2FA yedek kodları, Havastil sayaç sırrı, makbuz belgeleri", not: "Çarpışma ~192 bit, ön-görüntü Grover ile ~192 bit." },
  { s: "ok", ad: "HMAC-SHA-384", yer: "Gatekeeper çerezi (v2)", not: "Eski v1 (HMAC-SHA-256) çerezleri en çok 120 dk geçerli olduğundan kendiliğinden biter." },
  { s: "ok", ad: "HKDF-SHA-384", yer: "Havastil site anahtarı şifreleme (v2)", not: "v1 (SHA-256 türevi) yalnızca okunur; yeni yazımlar v2." },
  { s: "ok", ad: "PBKDF2-SHA384 (600.000 tur)", yer: "Yeni mesaj yedek dosyaları", not: "Dosya kendini tanımlar (kdf.ad); eski dosyalar PBKDF2-SHA256 olarak açılır." },
  { s: "ok", ad: "PBKDF2-SHA256 (600.000 tur)", yer: "Notlar kasası, kurtarma kiti, E2EE kurtarma (sunucuda saklı zarflar)", not: "Kırık değil; zarflar kdf adı taşımadığından geçiş ayrı bir veri taşıması gerektirir (bkz. DEGISIKLIK_OZETI.md)." },
  { s: "ok", ad: "SHA-256 (eski kayıtlar, AWS SigV4, CSP hash)", yer: "Eski makbuzlar/yedek kodları, R2 imzaları, CSP", not: "Geriye dönük doğrulama için korunur; SigV4/CSP protokol gereği SHA-256." },
  { s: "uyari", ad: "RSA-OAEP-2048 (SHA-256)", yer: "E2EE sohbet/dosya anahtar zarflama (r2-arsiv/e2ee.js)", not: "Shor algoritmasına AÇIK. Tarayıcılar ML-KEM'i Web Crypto'ya eklediğinde hibrit (RSA + ML-KEM) zarfa geçilmeli; 'şimdi topla, sonra çöz' riski bu katmandadır." },
  { s: "bilgi", ad: "TLS 1.3 + X25519MLKEM768", yer: "Tarayıcı ⇄ Cloudflare edge", not: "Cloudflare tarafından yönetilir; tarayıcı JS'i el sıkışmayı göremez. Dışarıdan doğrula (aşağıdaki bağlantı)." },
];

const SONDALAR = [
  ["SHA-384 özet", () => crypto.subtle.digest("SHA-384", new Uint8Array([1]))],
  ["HMAC-SHA-384", () => crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-384" }, false, ["sign"])],
  ["PBKDF2-SHA384", async () => { const k = await crypto.subtle.importKey("raw", new Uint8Array([1, 2, 3]), "PBKDF2", false, ["deriveBits"]); return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-384", salt: new Uint8Array(16), iterations: 1000 }, k, 256); }],
  ["HKDF-SHA384", async () => { const k = await crypto.subtle.importKey("raw", new Uint8Array(32), "HKDF", false, ["deriveBits"]); return crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-384", salt: new Uint8Array(16), info: new Uint8Array(1) }, k, 256); }],
  ["AES-256-GCM", () => crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt"])],
  ["X25519 (tarayıcıda)", () => crypto.subtle.generateKey({ name: "X25519" }, false, ["deriveBits"])],
  ["ML-KEM-768 (PQC, tarayıcıda)", () => crypto.subtle.generateKey({ name: "ML-KEM-768" }, false, ["encapsulateBits", "decapsulateBits"])],
  ["ML-DSA-65 (PQC imza, tarayıcıda)", () => crypto.subtle.generateKey({ name: "ML-DSA-65" }, false, ["sign", "verify"])],
];

const ROZET = { ok: ["sd-rozet-m sd-rozet-ok", "✓"], uyari: ["sd-rozet-m sd-rozet-uyari", "!"], bilgi: ["sd-rozet-m sd-rozet-uyari", "i"], hata: ["sd-rozet-m sd-rozet-hata", "✕"] };
const rozet = (s) => el("span", { class: ROZET[s][0], "aria-hidden": "true", text: ROZET[s][1] });
const SEVIYE_ETIKET = { ok: "Yeterli", uyari: "Geçiş planı gerekli", bilgi: "Dışarıdan doğrula", hata: "Sorun" };

export function kriptoDurumuKutusu() {
  const kok = el("section", { class: "sd-kart", id: "sd-kripto" });
  kok.append(
    el("h3", { text: "Kriptografi / PQC durumu" }),
    el("p", { class: "muted", text: "Sitenin kullandığı algoritmaların kuantum sonrası durumu. Yeni özetler SHA-384'tür; eski kayıtlar kendi algoritma etiketiyle (SHA-256) doğrulanmaya devam eder. Hiçbir anahtar okunmaz." }),
  );

  const liste = el("ul", { class: "sd-liste sd-kimlik-liste" });
  for (const o of ENVANTER) {
    liste.append(el("li", {}, rozet(o.s), " ", el("strong", { text: o.ad }), el("span", { class: "muted", text: ` — ${o.yer}. ${o.not}` }), el("span", { class: "muted", text: ` [${SEVIYE_ETIKET[o.s]}]` })));
  }
  kok.append(liste);

  const sondaBaslik = el("h4", { text: "Bu tarayıcıdaki Web Crypto desteği (canlı sınama)" });
  const sondaListe = el("ul", { class: "sd-liste sd-kimlik-liste" });
  const durum = el("p", { class: "muted", role: "status", "aria-live": "polite", text: "Sınanıyor…" });
  kok.append(sondaBaslik, sondaListe, durum);

  (async () => {
    if (!globalThis.crypto?.subtle || !globalThis.isSecureContext) {
      durum.textContent = "Web Crypto bu bağlamda yok (HTTPS gerekir).";
      return;
    }
    let destek = 0;
    for (const [ad, fn] of SONDALAR) {
      let var_ = false;
      try { await fn(); var_ = true; } catch { var_ = false; }
      if (var_) destek++;
      const pqc = /ML-/.test(ad);
      // PQC ilkelleri henüz yaygın değil: yok = hata değil, "henüz yok" (bilgi). Diğerleri zorunlu: yok = sorun.
      const s = var_ ? "ok" : pqc ? "bilgi" : "hata";
      sondaListe.append(el("li", {}, rozet(s), " ", el("strong", { text: ad }), el("span", { class: "muted", text: var_ ? " — destekleniyor" : pqc ? " — bu tarayıcıda henüz yok (beklenen; hibrit zarf geçişi ertelenir)" : " — DESTEKLENMİYOR" })));
    }
    durum.textContent = `${destek}/${SONDALAR.length} ilkel destekleniyor.`;
  })().catch((h) => { durum.textContent = `Sınama tamamlanamadı: ${String(h?.message || "hata").slice(0, 100)}`; });

  kok.append(el("p", { class: "muted" },
    "TLS/PQC anahtar anlaşmasını dışarıdan görmek için: ",
    el("a", { href: "https://pq.cloudflareresearch.com/", target: "_blank", rel: "noopener noreferrer", text: "Cloudflare PQ sınaması ↗" }),
    " (tarayıcın X25519MLKEM768 sunuyor mu). Cloudflare Dashboard › SSL/TLS › Edge Certificates: TLS 1.3 = On, Minimum TLS ≥ 1.2.",
  ));
  return kok;
}
