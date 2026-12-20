/*
 * /sw-bildirim.js — Mesaj bildirimleri + "HER SEFERİNDE GÜNCEL KOD" için hafif Service Worker.
 * ÖNBELLEK YOK (Cache API kullanılmaz). Tek ağ davranışı: aynı kaynaklı sayfa/JS/CSS/JSON GET isteklerini tarayıcı önbelleğini
 * ATLAYARAK sunucuyla doğrulatmak (cache:"no-cache" → ETag/If-None-Match; değişmediyse 304). GitHub Pages'in sabit 10 dk
 * önbelleği yüzünden eski kodun gelmesi böylece biter. Hata olursa istek olduğu gibi (SW yokmuş gibi) tarayıcıya bırakılır.
 * Bildirime tıklayınca ilgili sohbeti açar. (İçerik şifreli olduğu için bildirimde mesaj metni ASLA yoktur.)
 * Web Push (uygulama kapalıyken) için push olayı da dinlenir; gönderici sunucu kurulmadıkça tetiklenmez.
 */
// SÜRÜM: bu dosya her değiştiğinde tarayıcı Service Worker'ı yeniler (skipWaiting + clients.claim → bir sonraki sayfa açılışında yeni kural devrede).
const SW_SURUM = "2026-12-tur8";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// GÜNCEL KOD: yalnızca aynı kaynaklı GET; HavaStil kendi SW'sini (daha dar kapsam) kullanır; Range/akış istekleri ve diğer kaynaklar dokunulmaz.
const DOGRULA = /\.(?:js|mjs|css|json|html|webmanifest)$/i;
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET" || r.headers.has("range")) return;
  let u; try { u = new URL(r.url); } catch { return; }
  if (u.origin !== self.location.origin) return;
  if (u.pathname.startsWith("/panel/havastil")) return;
  if (u.pathname === "/surum.json" || u.pathname === "/sw-bildirim.js") return;       // kendi no-store / tarayıcının SW güncelleme denetimi
  const sayfa = r.mode === "navigate";
  const varlik = DOGRULA.test(u.pathname) || u.pathname.endsWith("/");
  if (!sayfa && !varlik) return;                                                      // görsel/yazı tipi/medya: normal önbellek
  if (r.cache === "no-store" || r.cache === "reload" || r.cache === "no-cache") return; // zaten taze isteniyor
  e.respondWith((async () => {
    const navigasyon = r.mode === "navigate";
    // 1) Sunucuyla doğrula (ETag → değişmediyse 304). 2) Geçici ağ hatasında (ör. Safari'de eşzamanlı çok sayıda modül isteği)
    // bir kez daha, bu kez önbelleği tümden atlayarak dene. 3) Son çare: isteği olduğu gibi gönder. Başarısız modül yanıtı
    // "Bu bölüm yüklenemedi" hatasının tipik nedeniydi; bu yüzden sessizce Response.error() dönmeden önce iki kez daha denenir.
    const denemeler = [
      () => fetch(navigasyon ? r : new Request(r, { cache: "no-cache" }), navigasyon ? { cache: "no-cache" } : undefined),
      () => fetch(navigasyon ? r : new Request(r, { cache: "reload" }), navigasyon ? { cache: "reload" } : undefined),
      () => fetch(r),
    ];
    // TAKILMA KORUMASI: yanıtı hiç gelmeyen tek bir istek tüm modül zincirini (ve sayfayı) sonsuza dek bekletmesin → deneme başına 12 sn.
    const zamanli = (dene) => Promise.race([dene(), new Promise((_, red) => setTimeout(() => red(new Error("sw zaman asimi")), 12000))]);
    let son;
    for (const dene of denemeler) {
      try { return await zamanli(dene); } catch (h) { son = h; await new Promise((c) => setTimeout(c, 120)); }
    }
    void son;
    return Response.error();
  })());
});

self.addEventListener("push", (e) => {
  let v = {};
  try { v = e.data ? e.data.json() : {}; } catch { /* metin olmayan yük */ }
  e.waitUntil(self.registration.showNotification(v.baslik || "Yeni mesaj", {
    body: v.govde || "Yeni bir mesajın var.", tag: v.sohbet ? `sohbet-${v.sohbet}` : "mesaj", renotify: true,
    data: { sohbet: v.sohbet || null },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const sohbet = e.notification.data?.sohbet || null;
  const hedef = `/panel/dashboard.html${sohbet ? `?sohbet=${encodeURIComponent(sohbet)}` : ""}#users-mesajlar`;
  e.waitUntil((async () => {
    const liste = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of liste) {
      if (c.url.includes("/panel/dashboard")) { await c.focus(); c.postMessage({ tip: "sohbet-ac", sohbet }); return; }
    }
    await self.clients.openWindow(hedef);
  })());
});
