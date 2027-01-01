/*
 * assets/js/core/bot-kalkani.js — "Bot Kalkanı": sayfa içeriği ve veri istekleri başlamadan önce tam ekran Turnstile doğrulaması.
 * KLASİK (modül değil) betik; <head>'de, ilk sırada, küçük ve engelleyici olarak yüklenir. Durum Kontrol Merkezi'nden (migration 0157) gelir.
 *
 * VARSAYILAN KAPALI + KOTA DOSTU:
 *   • Kalkan kapalıyken ve önbellek tazeyken HİÇBİR ağ isteği yapılmaz (durum localStorage'da, en çok 5 dk).
 *   • Önbellek bayatsa tek, küçük bir Supabase RPC'si (turnstile_durum_getir) arka planda yenilenir — Worker'a istek GİTMEZ.
 *   • Worker'a (doğrulama) yalnızca kalkan AÇIKKEN ve ziyaretçinin geçerli bir geçiş kaydı yoksa gidilir.
 * KALKAN AÇIKKEN: içerik gizlenir, Turnstile geçilene kadar Supabase/Worker istekleri (fetch) BEKLETİLİR.
 * DÜRÜST SINIR: Statik sitede bu bir tarayıcı-tarafı kapıdır; JS çalıştırmayan botları ya da doğrudan dosya/API isteklerini durdurmaz.
 *   Önbellek yüzünden kalkanı yeni açmanız ziyaretçilere en çok 5 dk içinde yansır.
 * İKİ KADEMELİ MOD (migration 0160 · Kontrol Merkezi › Bot Kalkanı):
 *   • "akilli" (Standart, önerilen): ziyaretçi bir kez doğrulanır; panelde seçilen süre (dogrulama_dk) boyunca tarayıcıda hatırlanır, sayfalar
 *     arasında tekrar sorulmaz. Mod/süre/açık-kapalı değişince (kalkan_surum artar) eski kayıtlar geçersiz olur.
 *   • "sert" (Acil / Saldırı Kalkanı): HİÇBİR şey hatırlanmaz; her sayfa açılışında ve (panel gibi tek sayfalık uygulamalarda) her bölüm
 *     geçişinde (hashchange) doğrulama yeniden istenir. Worker'a sayfa görüntüleme başına bir istek gider → yalnızca saldırı anında aç.
 *   İki modda da doğrulama bitene kadar sayfa içeriği gizli kalır ve Supabase/Worker istekleri bekletilir.
 * Hata modu (Kontrol Merkezi): "acik" (fail-open) = Cloudflare/Worker'a ulaşılamazsa geçişe izin ver; "kapali" = engelle + "Yeniden dene".
 */
(function () {
  "use strict";
  var DURUM_ANAHTAR = "aea_ts_durum_v1", GECIS_ANAHTAR = "aea_bk_gecis_v1", EN_FAZLA_MS = 300000;
  var html = document.documentElement;
  function meta(ad) { try { var e = document.querySelector('meta[name="' + ad + '"]'); return e && e.content ? e.content.trim() : ""; } catch (x) { return ""; } }
  function oku(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (x) { return null; } }
  function yaz(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (x) { /* özel pencere */ } }

  var siteKey = meta("turnstile-sitekey"), workerUrl = meta("turnstile-worker");
  var sbUrl = meta("aea-sb-url"), sbKey = meta("aea-sb-key");
  function anahtarBasliklari(ek) { var h = ek || {}; h.apikey = sbKey; if (sbKey.indexOf("eyJ") === 0) h.Authorization = "Bearer " + sbKey; return h; }
  if (!siteKey || !sbUrl || !sbKey) return;                       // yapılandırma yok → özellik tamamen pasif

  // --- DOMAIN BAZLI KALKAN (migration 0161 · kalkan_hedef_alan: tumu | sadece_github | sadece_pages): seçili olmayan alan adında kalkan HİÇ tetiklenmez,
  //     Turnstile betiği yüklenmez, Worker'a istek gitmez (kota harcanmaz). Alan bilinmiyorsa ("tumu"/boş) eski davranış.
  function hedefUygun(v) {
    var h = v && v.kalkan_hedef_alan; if (!h || h === "tumu") return true;
    var host = String(location.hostname || "").toLowerCase();
    if (h === "sadece_github") return /(^|\.)github\.io$/.test(host);
    if (h === "sadece_pages") return /(^|\.)pages\.dev$/.test(host);
    return true;
  }
  // --- KOTA KORUMASI: turnstile-dogrulama-worker panelden KAPATILDIYSA (worker_anahtarlari) kalkan pasif olur ve Worker'a 0 istek gider.
  //     Kapalı listesi worker-kapi.js ile ORTAK önbellekte (aea_wk_v1). Okunamazsa AÇIK kabul edilir (fail-open).
  var WORKER_AD = "turnstile-dogrulama-worker", WK_ANAHTAR = "aea_wk_v1";
  function workerKapaliOnbellek(omurMs) { var k = oku(WK_ANAHTAR); return k && k.kapali && Date.now() - k.t < omurMs ? k : null; }
  function workerKapaliMi() { var k = workerKapaliOnbellek(600000); return !!(k && k.kapali.indexOf(WORKER_AD) >= 0); }
  function workerKapaliOku(sonra) {
    var k = workerKapaliOnbellek(60000); if (k) { sonra(k.kapali.indexOf(WORKER_AD) >= 0); return; }
    var kd = typeof AbortController === "function" ? new AbortController() : null, z = setTimeout(function () { if (kd) kd.abort(); }, 2500);
    fetch(sbUrl + "/rest/v1/worker_anahtarlari?acik=eq.false&select=ad", { headers: anahtarBasliklari(), signal: kd ? kd.signal : undefined })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (l) { clearTimeout(z); if (!Array.isArray(l)) { sonra(false); return; } var ad = l.map(function (x) { return x.ad; }); yaz(WK_ANAHTAR, { t: Date.now(), kapali: ad }); sonra(ad.indexOf(WORKER_AD) >= 0); })
      .catch(function () { clearTimeout(z); sonra(false); });
  }
  function duzelt(v) {
    if (!v || v.kalkan !== true) return v;
    if (hedefUygun(v) && !workerKapaliMi()) return v;
    var c = {}; for (var a in v) if (Object.prototype.hasOwnProperty.call(v, a)) c[a] = v[a];
    c.kalkan = false; return c;                                       // bu alan adında / Worker kapalıyken kalkan pasif
  }

  var onbellek = oku(DURUM_ANAHTAR);
  var gecis = oku(GECIS_ANAHTAR);
  var durum = duzelt(onbellek && onbellek.v ? onbellek.v : null);
  // Geçiş kaydı: "sert" modda ASLA geçerli sayılmaz; "akilli" modda süresi dolmamış VE kalkan_surum'u güncel olmalı.
  function gecisGecerliMi(d) {
    if (d && d.kalkan_modu === "sert") return false;
    if (!(gecis && gecis.exp && gecis.exp > Date.now())) return false;
    return !d || (Number(gecis.s) || 1) === (Number(d.kalkan_surum) || 1);
  }
  var gecisGecerli = gecisGecerliMi(durum);
  var taze = !!(onbellek && Date.now() - onbellek.t < Math.min(EN_FAZLA_MS, Math.max(1, Number(durum && durum.gecerlilik_sn) || 60) * 1000));

  var serbest, kapiAktif = false;
  var hazir = new Promise(function (c) { serbest = c; });
  var serbestMi = false;
  function ac() { if (serbestMi) return; serbestMi = true; kapiAktif = false; widgetId = null; html.classList.remove("bk-bekle", "bk-aktif"); var k = document.getElementById("bk-kalkan"); if (k && k.parentNode) k.parentNode.removeChild(k); serbest(); }
  window.__botKalkani = { hazir: hazir };

  // --- Bekleyen istekleri (Supabase/Worker) kapı açılana dek tut; durum/doğrulama uçları serbest
  var fetchSarildi = false;
  function fetchSar() {
    var orijinal = window.fetch;
    if (fetchSarildi || typeof orijinal !== "function") return;
    fetchSarildi = true;
    window.fetch = function (girdi, init) {
      var u = ""; try { u = typeof girdi === "string" ? girdi : (girdi && girdi.url) || String(girdi); } catch (x) { /* yok say */ }
      var serbestUc = u.indexOf("/rpc/turnstile_") !== -1 || (workerUrl && u.indexOf(workerUrl) === 0) || u.indexOf("challenges.cloudflare.com") !== -1;
      if (serbestMi || serbestUc) return orijinal.call(this, girdi, init);
      var self = this;
      return hazir.then(function () { return orijinal.call(self, girdi, init); });
    };
  }

  function rpc(ad, govde) {
    return fetch(sbUrl + "/rest/v1/rpc/" + ad, { method: "POST", keepalive: true, headers: anahtarBasliklari({ "Content-Type": "application/json" }), body: JSON.stringify(govde || {}) });
  }
  // Olay kaydı (kişisel veri yok). `neden` kısa koddur; 0160 çalıştırılmadıysa (404) nedensiz bir kez daha denenir.
  function olay(sonuc, neden, ayrinti) {
    try {
      var temel = { p_tur: "kalkan", p_sonuc: sonuc };
      var orta = neden ? { p_tur: "kalkan", p_sonuc: sonuc, p_neden: neden } : temel;
      var tam = ayrinti ? { p_tur: "kalkan", p_sonuc: sonuc, p_neden: neden || null, p_ayrinti: ayrinti } : orta;
      // 0161 (ayrıntı) → 0160 (neden) → 0157 (yalnızca sayaç): eski veritabanında 404 gelirse bir alt sürümle yeniden dener
      rpc("turnstile_olay_kaydet", tam)
        .then(function (r) { if (r && r.status === 404 && tam !== orta) return rpc("turnstile_olay_kaydet", orta).then(function (r2) { if (r2 && r2.status === 404 && orta !== temel) return rpc("turnstile_olay_kaydet", temel); }); })
        .catch(function () {});
    } catch (x) { /* sayaç kritik değil */ }
  }

  function durumYenile(sonra) {
    var kd = typeof AbortController === "function" ? new AbortController() : null;
    var z = setTimeout(function () { if (kd) kd.abort(); }, 3000);
    return rpc("turnstile_durum_getir", {}).then(function (r) { if (!r.ok) throw new Error("durum"); return r.json(); }).then(function (v) {
      clearTimeout(z);
      if (!v || !v.moduller) throw new Error("biçim");
      yaz(DURUM_ANAHTAR, { t: Date.now(), v: v });
      return duzelt(v);
    }).catch(function () { clearTimeout(z); return null; }).then(sonra);
  }

  // --- Kapı arayüzü (yalnızca DOM API; satır içi stil/betik YOK)
  var hataSay = 0, widgetId = null, hataModu = "acik", dogrulamaDk = 30, kalkanModu = "akilli", kalkanSurum = 1, sertAktif = false;
  function kalkanEkle() {
    var k = document.getElementById("bk-kalkan");
    if (k) return k;
    k = document.createElement("div"); k.id = "bk-kalkan"; k.setAttribute("role", "alertdialog"); k.setAttribute("aria-label", "Güvenlik doğrulaması");
    var b = document.createElement("h1"); b.textContent = "Güvenlik doğrulaması";
    var p = document.createElement("p"); p.id = "bk-mesaj";
    p.textContent = kalkanModu === "sert" ? "Yoğun trafik koruması açık: her sayfada kısa bir doğrulama yapılıyor…" : "Siteye girmeden önce kısa bir doğrulama yapılıyor…";
    var kutu = document.createElement("div"); kutu.id = "bk-kutu";
    k.appendChild(b); k.appendChild(p); k.appendChild(kutu);
    (document.body || html).appendChild(k);
    return k;
  }
  function mesaj(m, yenidenDene) {
    var p = document.getElementById("bk-mesaj"); if (p) p.textContent = m;
    var eski = document.getElementById("bk-yeniden"); if (eski && eski.parentNode) eski.parentNode.removeChild(eski);
    if (yenidenDene) {
      var d = document.createElement("button"); d.type = "button"; d.id = "bk-yeniden"; d.textContent = "Yeniden dene";
      d.addEventListener("click", function () { try { if (widgetId !== null && window.turnstile) window.turnstile.reset(widgetId); else widgetCiz(); } catch (x) { widgetCiz(); } mesaj("Doğrulama yapılıyor…", false); });
      var k = document.getElementById("bk-kalkan"); if (k) k.appendChild(d);
    }
  }
  var NEDEN_IZINLI = { sure_doldu: 1, dogrulanamadi: 1, host: 1, yapilandirma: 1, cok_istek: 1, ulasilamadi: 1 };
  function hataYonet(sinif, kod) {
    // Ulaşılamama (Cloudflare/Worker) → hata moduna göre; "doğrulanamadı" → her zaman engel + yeniden dene.
    if (sinif === "ulasilamadi") {
      olay("hata", kod || "ulasilamadi");
      if (hataModu === "acik") { ac(); return; }
      mesaj("Doğrulama servisine ulaşılamadı. İnternetini kontrol edip tekrar dene.", true); return;
    }
    olay("engellendi", kod || "dogrulanamadi");
    mesaj("Doğrulama başarısız oldu. Lütfen tekrar dene.", true);
  }
  function dogrula(token) {
    if (!workerUrl) { console.warn("Bot Kalkanı: turnstile_worker_url tanımlı değil."); hataYonet("ulasilamadi", "worker_url_yok"); return; }
    workerKapaliOku(function (kapali) { if (kapali) { ac(); return; } workerIstegi(token); });   // Worker kapalıysa istek HİÇ gönderilmez
  }
  function workerIstegi(token) {
    var kd = typeof AbortController === "function" ? new AbortController() : null;
    var z = setTimeout(function () { if (kd) kd.abort(); }, 10000);
    fetch(workerUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: token }), signal: kd ? kd.signal : undefined })
      .then(function (r) { return r.json().then(function (j) { return { s: r.status, j: j }; }); })
      .then(function (o) {
        clearTimeout(z);
        if (o.j && o.j.ok === true) {
          // "akilli": süre boyunca hatırla · "sert": hiçbir şey saklanmaz
          if (kalkanModu !== "sert") yaz(GECIS_ANAHTAR, { exp: Date.now() + Math.max(1, dogrulamaDk) * 60000, s: kalkanSurum });
          olay("gecti", null, { action: o.j.action, challenge_ts: o.j.challenge_ts, isp: o.j.isp, asn: o.j.asn }); ac();
          return;
        }
        var h = o.j && o.j.hata, kod = NEDEN_IZINLI[h] ? h : (o.s >= 500 ? "ulasilamadi" : "dogrulanamadi");
        if (o.s >= 500 || h === "ulasilamadi" || h === "yapilandirma") hataYonet("ulasilamadi", kod);
        else hataYonet("dogrulanamadi", kod);
      }).catch(function () { clearTimeout(z); hataYonet("ulasilamadi", "ulasilamadi"); });
  }
  function widgetCiz() {
    var kutu = document.getElementById("bk-kutu"); if (!kutu || !window.turnstile) return;
    try { if (widgetId !== null) window.turnstile.remove(widgetId); } catch (x) { /* yok say */ }
    widgetId = window.turnstile.render(kutu, {
      sitekey: siteKey, language: "tr", appearance: "always", retry: "auto", "retry-interval": 6000, size: "normal", "refresh-expired": "auto",
      theme: html.getAttribute("data-theme") === "dark" ? "dark" : "auto",
      callback: function (t) { hataSay = 0; dogrula(t); },
      "error-callback": function () { hataSay++; if (hataSay < 3) { mesaj("Doğrulama yeniden deneniyor…"); return true; } hataSay = 0; hataYonet("ulasilamadi", "kutu_hatasi"); return true; },
      "timeout-callback": function () { olay("hata", "sure_doldu"); mesaj("Doğrulama zaman aşımına uğradı.", true); },
    });
  }
  function turnstileYukle() {
    if (window.turnstile) { widgetCiz(); return; }
    var s = document.createElement("script"); s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; s.async = true; s.defer = true;
    var zaman = setTimeout(function () { hataYonet("ulasilamadi", "betik_yuklenemedi"); }, 15000);
    s.onload = function () { clearTimeout(zaman); widgetCiz(); };
    s.onerror = function () { clearTimeout(zaman); hataYonet("ulasilamadi", "betik_yuklenemedi"); };
    document.head.appendChild(s);
  }
  function modAyarla(v) {
    hataModu = v.hata_modu === "kapali" ? "kapali" : "acik"; dogrulamaDk = Number(v.dogrulama_dk) || 30;
    kalkanModu = v.kalkan_modu === "sert" ? "sert" : "akilli"; kalkanSurum = Number(v.kalkan_surum) || 1;
    sertAktif = v.kalkan === true && kalkanModu === "sert";
  }
  function kapiyiAc(v) {
    modAyarla(v);
    if (kapiAktif) return; kapiAktif = true;
    html.classList.remove("bk-bekle"); html.classList.add("bk-aktif");
    var kur = function () { kalkanEkle(); turnstileYukle(); };
    if (document.body) kur(); else document.addEventListener("DOMContentLoaded", kur, { once: true });
  }
  function karar(v) {
    if (!v) { ac(); return; }                       // durum okunamadı → site açık (erişilebilirlik öncelikli)
    if (v.kalkan === true && !gecisGecerliMi(v)) kapiyiAc(v); else ac();
  }

  if (durum && durum.kalkan === true && !gecisGecerli) {
    // Önbellek "kalkan AÇIK" diyor → hemen kapı; arka planda durumu doğrula (kapatıldıysa kapı açılır).
    fetchSar(); kapiyiAc(durum);
    if (!taze) durumYenile(function (v) { if (v && v.kalkan !== true) { sertAktif = false; ac(); } else if (v) modAyarla(v); });
  } else if (durum) {
    // Önbellek "kapalı" (ya da geçiş kaydı var): sayfa HEMEN görünür, istek bekletilmez.
    serbestMi = true; serbest();
    if (!taze) durumYenile(function (v) { if (v && v.kalkan === true && !gecisGecerliMi(v)) { serbestMi = false; hazirYenile(); fetchSar(); kapiyiAc(v); } });
  } else {
    // İlk ziyaret: durum bilinmiyor → kısa süre (en çok ~3 sn) içerik gizli + istekler beklemede, sonra karar.
    html.classList.add("bk-bekle"); fetchSar();
    durumYenile(function (v) { html.classList.remove("bk-bekle"); karar(v); });
  }
  // "Çok sert" mod: tek sayfalık uygulamalarda (panel) bölüm geçişi sayfa yenilemesi olmaz → hashchange'de kapı yeniden kapanır.
  window.addEventListener("hashchange", function () {
    if (!sertAktif || !serbestMi) return;
    serbestMi = false; kapiAktif = false; hazirYenile(); fetchSar();
    html.classList.remove("bk-bekle");
    kapiyiAc({ kalkan: true, kalkan_modu: "sert", kalkan_surum: kalkanSurum, hata_modu: hataModu, dogrulama_dk: dogrulamaDk });
  });
  function hazirYenile() { hazir = new Promise(function (c) { serbest = c; }); window.__botKalkani.hazir = hazir; }
})();
