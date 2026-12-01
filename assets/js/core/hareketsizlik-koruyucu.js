/**
 * assets/js/core/hareketsizlik-koruyucu.js — Cihaz bazlı hareketsizlik zaman aşımı + akıllı risk tabanlı çıkış
 * ---------------------------------------------------------------------------------------------------------------------
 * HAREKETSİZLİK: her cihaz/tarayıcı KENDİ son etkinliğini (localStorage "aea_son_etkinlik") tutar. Eşik (varsayılan 14 gün; panelden
 *   7 / 14 / 30 gün ya da Kapalı) aşılırsa YALNIZCA bu cihazda: signOut({scope:"local"}) + tüm önbellek temizliği + sert yenileme.
 *   Diğer cihazların oturumu etkilenmez (scope:"local" sunucudaki öteki oturumları iptal etmez).
 * AKILLI RİSK ALGISI (anında çıkış + önbellek sıfırlama):
 *   • Tarayıcı / işletim sistemi İMZASI kayması (oturum açılırken kaydedilen imza ≠ şimdiki imza)
 *   • Geçersiz ya da tekrar kullanılmış refresh token (refresh_token_already_used / refresh_token_not_found)
 *   • Açık Oturumlar'dan uzaktan sonlandırma (session_not_found)
 *   • Ardışık yetkisiz (401/403) API patlaması — çıkıştan önce sunucuda oturum DOĞRULANIR (uyku sonrası süresi dolmuş token yanlış alarm vermesin)
 *   VPN / IP değişimi bilinçli olarak HİÇBİR çıkışa yol açmaz (IP hiç kullanılmaz).
 * CSP uyumlu: inline betik/olay yok.
 */
const ETKINLIK = "aea_son_etkinlik", ESIK = "aea_hareketsizlik_gun", ESIK_ZAMAN = "aea_hareketsizlik_gun_t", IMZA = "aea_imza_v1", RISK_BEKLEYEN = "aea_risk_bekleyen", CIHAZ = "aea_cihaz_id";
const GUN_MS = 24 * 3600 * 1000, YAZ_ARALIK_MS = 30 * 1000, DENETIM_MS = 60 * 1000;
const GECERLI_GUNLER = [0, 7, 14, 30];

const oku = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const yaz = (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* depo kapalı */ } };

export function hareketsizlikGunu() { const n = Number(oku(ESIK)); return GECERLI_GUNLER.includes(n) && oku(ESIK) !== null ? n : 14; }
/** Panel ayarı değişince yerel önbelleği günceller (0 = kapalı). */
export function hareketsizlikGunuYaz(gun) { if (GECERLI_GUNLER.includes(Number(gun))) { yaz(ESIK, Number(gun)); yaz(ESIK_ZAMAN, Date.now()); } }

/** Tarayıcı + işletim sistemi ailesi (sürüm numarası YOK: tarayıcı güncellenince yanlış alarm vermesin). */
export function tarayiciImzasi() {
  const u = (navigator.userAgent || "").toLowerCase();
  const t = /edg\/|edga\/|edgios\//.test(u) ? "edge" : /opr\/|opera/.test(u) ? "opera" : /firefox\/|fxios\//.test(u) ? "firefox" : /chrome\/|crios\//.test(u) ? "chrome" : /safari\//.test(u) ? "safari" : "diger";
  const o = /windows/.test(u) ? "windows" : /android/.test(u) ? "android" : /iphone|ipad|ios/.test(u) ? "ios" : /mac os|macintosh/.test(u) ? "macos" : /cros/.test(u) ? "chromeos" : /linux/.test(u) ? "linux" : "diger";
  return `${t}|${o}`;
}

const idbSil = (ad) => new Promise((coz) => { try { const r = indexedDB.deleteDatabase(ad); r.onsuccess = r.onerror = r.onblocked = () => coz(); } catch { coz(); } });

/** Komple temizlik (ayrı bir modüle bağımlı değil: döngüsel içe aktarma olmasın). */
async function tumOnbellekleriTemizle() {
  try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* Cache API yok */ }
  try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch { /* SW yok */ }
  const tut = new Set(["cerez_tercihleri", "theme", RISK_BEKLEYEN]);   // çerez onayı ve tema korunur (kişisel veri değil, tercih)
  try { for (const k of Object.keys(localStorage)) if (!tut.has(k)) localStorage.removeItem(k); } catch { /* yok say */ }
  try { sessionStorage.clear(); } catch { /* yok say */ }
  await Promise.all([idbSil("aea-oturum"), idbSil("aea-kesinti")]);
}

export function hareketsizlikKoruyucuKur(supabase, supabaseUrl) {
  if (typeof window === "undefined" || window.__aeaHareketsizlik || !supabase?.auth) return;
  window.__aeaHareketsizlik = true;
  const sbHost = (() => { try { return new URL(supabaseUrl).hostname; } catch { return ""; } })();
  let cikiyor = false, oturumVar = false;

  const riskGonder = async (tur) => { try { await supabase.rpc("oturum_risk_kaydet", { p_tur: tur, p_cihaz: oku(CIHAZ) || null }); return true; } catch { return false; } };

  /** Bu cihazda çıkış + temizlik + sert yenileme. `sunucuOturumuVar`: RPC için geçerli oturum varsa önce risk olayı iletilir. */
  async function cikisYap(tur, { sunucuOturumuVar = true } = {}) {
    if (cikiyor) return; cikiyor = true;
    try {
      if (sunucuOturumuVar) await Promise.race([riskGonder(tur), new Promise((c) => setTimeout(c, 2500))]);
      else yaz(RISK_BEKLEYEN, JSON.stringify({ tur, t: Date.now() }));                 // sonraki girişte iletilir
      try { await supabase.auth.signOut({ scope: "local" }); } catch { /* ağ hatası: yerel kayıt aşağıda silinir */ }
      await tumOnbellekleriTemizle();
      yaz(RISK_BEKLEYEN, JSON.stringify({ tur, t: Date.now(), gonderildi: sunucuOturumuVar }));
    } finally { location.reload(); }
  }

  // ── 1) Hareketsizlik ───────────────────────────────────────────────────────────────────────────────────────────────
  let sonYazim = 0;
  const etkinlikYaz = () => { const s = Date.now(); if (s - sonYazim < YAZ_ARALIK_MS) return; sonYazim = s; yaz(ETKINLIK, s); };
  for (const o of ["pointerdown", "keydown", "scroll", "touchstart"]) window.addEventListener(o, etkinlikYaz, { passive: true, capture: true });

  async function esikAyariniTazele() {
    const t = Number(oku(ESIK_ZAMAN) || 0);
    if (Date.now() - t < 3600 * 1000) return;                                         // saatte en çok 1 okuma
    try { const { data, error } = await supabase.rpc("guvenlik_ayar_getir"); if (!error && data && GECERLI_GUNLER.includes(Number(data.hareketsizlik_gun))) hareketsizlikGunuYaz(data.hareketsizlik_gun); } catch { /* 0161 yoksa varsayılan */ }
  }
  async function hareketsizlikDenetle() {
    if (!oturumVar || cikiyor) return;
    const gun = hareketsizlikGunu(); if (gun === 0) return;
    const son = Number(oku(ETKINLIK) || 0);
    if (!son) { yaz(ETKINLIK, Date.now()); return; }                                  // ilk kez: sayaç şimdi başlar
    if (Date.now() - son > gun * GUN_MS) await cikisYap("hareketsizlik");
  }

  // ── 2) İmza kayması ────────────────────────────────────────────────────────────────────────────────────────────────
  async function imzaDenetle() {
    if (!oturumVar || cikiyor) return;
    const simdi = tarayiciImzasi(), kayitli = oku(IMZA);
    if (!kayitli) { yaz(IMZA, simdi); return; }
    if (kayitli !== simdi) await cikisYap("imza_kaymasi");
  }

  // ── 3) fetch gözlemcisi: refresh token yeniden kullanımı, uzaktan sonlandırma, 401/403 patlaması ──────────────────────
  const patlama = []; let dogrulaniyor = false;
  async function patlamayiDogrula() {
    if (dogrulaniyor || cikiyor || !oturumVar) return; dogrulaniyor = true;
    try {
      const { error } = await supabase.auth.getUser();                                // sunucu oturumu doğrular
      if (error && (error.status === 401 || error.status === 403 || /session|jwt|token/i.test(error.message || ""))) await cikisYap("yetkisiz_patlama", { sunucuOturumuVar: false });
      else patlama.length = 0;
    } catch { patlama.length = 0; } finally { dogrulaniyor = false; }
  }
  const asilFetch = window.fetch.bind(window);
  window.fetch = async function (girdi, secenek) {
    const yanit = await asilFetch(girdi, secenek);
    try {
      if (!oturumVar || cikiyor || yanit.ok) return yanit;
      const url = typeof girdi === "string" ? girdi : girdi?.url || "";
      let host = ""; try { host = new URL(url, location.href).hostname; } catch { return yanit; }
      if (host === sbHost && /\/auth\/v1\/(token|user)/.test(url) && (yanit.status === 400 || yanit.status === 401 || yanit.status === 403 || yanit.status === 404)) {
        yanit.clone().json().then((j) => {
          const kod = String(j?.error_code || j?.code || j?.error || j?.msg || j?.message || "");
          if (/refresh_token_already_used|already_used|refresh_token_not_found|invalid refresh token|refresh token not found/i.test(kod)) cikisYap("token_gecersiz", { sunucuOturumuVar: false });
          else if (/session_not_found|session.*not.*exist/i.test(kod)) cikisYap("uzaktan_sonlandirma", { sunucuOturumuVar: false });
        }).catch(() => {});
      } else if ((yanit.status === 401 && (host === sbHost || host.endsWith(".workers.dev"))) || (yanit.status === 403 && host.endsWith(".workers.dev"))) {
        const s = Date.now(); patlama.push(s); while (patlama.length && s - patlama[0] > 20000) patlama.shift();
        if (patlama.length >= 8) patlamayiDogrula();
      }
    } catch { /* gözlemci asla isteği bozmaz */ }
    return yanit;
  };

  // ── 4) Oturum olayları ─────────────────────────────────────────────────────────────────────────────────────────────
  supabase.auth.onAuthStateChange((olay, oturum) => {
    oturumVar = !!oturum;
    if (!oturum) return;
    if (olay === "SIGNED_IN" || olay === "INITIAL_SESSION") {
      setTimeout(async () => {
        if (olay === "SIGNED_IN") { yaz(IMZA, tarayiciImzasi()); yaz(ETKINLIK, Date.now()); }   // yeni giriş: imza ve sayaç sıfırlanır
        const b = (() => { try { return JSON.parse(oku(RISK_BEKLEYEN) || "null"); } catch { return null; } })();
        if (b?.tur && !b.gonderildi && await riskGonder(b.tur)) { try { localStorage.removeItem(RISK_BEKLEYEN); } catch { /* yok say */ } }
        else if (b?.gonderildi) { try { localStorage.removeItem(RISK_BEKLEYEN); } catch { /* yok say */ } }
        esikAyariniTazele(); hareketsizlikDenetle(); imzaDenetle();
      }, 0);
    }
  });
  const dene = () => { hareketsizlikDenetle(); imzaDenetle(); };
  setInterval(dene, DENETIM_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) dene(); });
}
