/*
 * assets/js/core/taze-kod.js — "SERT YENİLEME" ETKİSİ (tüm tarayıcılar: Chrome, Edge, Firefox, Safari, mobil dahil)
 * -----------------------------------------------------------------------------------------------------------------
 * Önbellek silindiğinde Ctrl+Shift+R / gizli sekme gibi davranmak için tarayıcının HTTP önbelleğindeki TÜM site kodunu
 * (sayfa, JS modülleri, CSS) sunucudan cache:"reload" ile yeniden indirip eski kopyaların yerine koyar. Sayfanın henüz
 * yüklemediği tembel modüller de dahildir: liste /onbellek-listesi.json'dan (Jekyll her derlemede üretir) gelir.
 * Bağımlılık yok (döngüsel içe aktarma olmasın). Hiçbir veri/oturum silmez; yalnızca koda dokunur.
 */
export async function tarayiciKopyalariniYenile(ilerleme, { tamListe = true } = {}) {
  const adresler = new Set([location.href.split("#")[0]]);
  const ekle = (h) => { try { const u = new URL(h, location.href); if (u.origin === location.origin) adresler.add(u.href); } catch { /* geçersiz adres */ } };
  try { for (const e of performance.getEntriesByType("resource")) ekle(e.name); } catch { /* Performance API yok */ }
  for (const sel of ["script[src]", 'link[rel="stylesheet"][href]', 'link[rel="modulepreload"][href]', 'link[rel="manifest"][href]', 'link[rel="icon"][href]']) {
    for (const n of document.querySelectorAll(sel)) ekle(n.getAttribute("src") || n.getAttribute("href"));
  }
  ekle("/surum.json"); ekle("/sw-bildirim.js");
  // Tembel yüklenen modüller de: derleme listesi (yoksa yukarıdaki liste yeter).
  if (tamListe) try {
    const r = await fetch("/onbellek-listesi.json", { cache: "reload", credentials: "omit" });
    if (r.ok) { const j = await r.json(); if (Array.isArray(j.dosyalar)) for (const p of j.dosyalar) if (typeof p === "string" && p.startsWith("/")) ekle(p); }
  } catch { /* liste alınamadı: sayfanın yüklediği dosyalar yine yenilenir */ }
  const liste = [...adresler].slice(0, 1500);
  let i = 0, biten = 0;
  const isci = async () => {
    while (i < liste.length) {
      const u = liste[i++];
      try { const r = await fetch(u, { cache: "reload", credentials: "same-origin" }); await r.arrayBuffer(); } catch { /* tek dosya alınamadı: devam */ }
      biten += 1; try { ilerleme?.(biten, liste.length); } catch { /* yok say */ }
    }
  };
  await Promise.all(Array.from({ length: 6 }, isci));
}

/** Cache Storage + Service Worker kaydı + HTTP önbelleğindeki kod: üçü birden (oturum/veri silinmez). */
export async function kodOnbelleginiSifirla(ilerleme) {
  try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* Cache API yok */ }
  try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch { /* SW yok */ }
  await tarayiciKopyalariniYenile(ilerleme);
}

/**
 * "Siteyi tam yenile" (PWA / tarayıcı çubuğu olmayan pencereler için): bağlantıyı yeniden girmiş gibi. Service Worker güncellemesi
 * istenir, sayfanın yüklediği tüm dosyalar sunucudan taze çekilir, sonra sayfa yeniden açılır. Oturum, tercih ve veri SİLİNMEZ.
 */
export async function siteyiTamYenile(yazdir) {
  try { const kayitlar = await navigator.serviceWorker?.getRegistrations?.(); for (const k of kayitlar || []) { try { await k.update(); } catch { /* yok say */ } } } catch { /* SW yok */ }
  try { await Promise.race([tarayiciKopyalariniYenile((b, t) => yazdir?.(b, t), { tamListe: false }), new Promise((c) => setTimeout(c, 12000))]); } catch { /* yok say */ }
  location.replace(location.href);
}
