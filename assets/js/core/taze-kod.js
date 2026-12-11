/*
 * assets/js/core/taze-kod.js — "SERT YENİLEME" ETKİSİ (tüm tarayıcılar: Chrome, Edge, Firefox, Safari, mobil dahil)
 * -----------------------------------------------------------------------------------------------------------------
 * Önbellek silindiğinde Ctrl+Shift+R / gizli sekme gibi davranmak için tarayıcının HTTP önbelleğindeki TÜM site kodunu
 * (sayfa, JS modülleri, CSS) sunucudan cache:"reload" ile yeniden indirip eski kopyaların yerine koyar. Sayfanın henüz
 * yüklemediği tembel modüller de dahildir: liste /onbellek-listesi.json'dan (Jekyll her derlemede üretir) gelir.
 * Bağımlılık yok (döngüsel içe aktarma olmasın). Hiçbir veri/oturum silmez; yalnızca koda dokunur.
 */
export async function tarayiciKopyalariniYenile(ilerleme, { tamListe = true, sadeceKod = false } = {}) {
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
  let liste = [...adresler];
  if (sadeceKod) liste = liste.filter((u) => { const p = new URL(u).pathname; return /\.(m?js|css)$/.test(p) || p === "/surum.json" || !/\.[a-z0-9]{2,5}$/i.test(p); }).slice(0, 150);
  liste = liste.slice(0, 1500);
  let i = 0, biten = 0;
  const isci = async () => {
    while (i < liste.length) {
      const u = liste[i++];
      try { const r = await fetch(u, { cache: "reload", credentials: "same-origin" }); await r.arrayBuffer(); } catch { /* tek dosya alınamadı: devam */ }
      biten += 1; try { ilerleme?.(biten, liste.length); } catch { /* yok say */ }
    }
  };
  await Promise.all(Array.from({ length: 10 }, isci));
}

/** Cache Storage + Service Worker kaydı + HTTP önbelleğindeki kod: üçü birden (oturum/veri silinmez). */
export async function kodOnbelleginiSifirla(ilerleme) {
  try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* Cache API yok */ }
  try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch { /* SW yok */ }
  await tarayiciKopyalariniYenile(ilerleme);
}

/**
 * "Siteyi tam yenile" (PWA / tarayıcı çubuğu olmayan pencereler için): bağlantıyı yeniden girmiş gibi. HIZLI olmalı (en çok ~4 sn):
 * Service Worker güncellemesi istenir, açık sayfanın yüklediği JS/CSS/HTML dosyaları sunucudan taze çekilir (en fazla 4 sn beklenir),
 * sonra sayfa yenilenir. Oturum, tercih ve veri SİLİNMEZ. Adresin #bölümü olsa bile (panel sayfaları) gerçek yenileme yapılır:
 * location.replace(aynı adres) # varken yalnızca kaydırma sayılıp hiçbir şey yapmaz — bu yüzden location.reload() kullanılır.
 * Yenileme 5 sn içinde başlamazsa (ör. beforeunload engeli) adres cache-bust ile açılır; kullanıcıya her zaman durum yazılır.
 */
export async function siteyiTamYenile(yazdir) {
  const bitir = Date.now() + 4000;
  const kalan = () => Math.max(0, bitir - Date.now());
  const sinir = (p) => Promise.race([p, new Promise((c) => setTimeout(c, kalan()))]);
  yazdir?.("Yenileniyor…");
  try { const k = (await navigator.serviceWorker?.getRegistrations?.()) || []; await sinir(Promise.all(k.map((r) => r.update().catch(() => {})))); } catch { /* SW yok */ }
  try { await sinir(tarayiciKopyalariniYenile(null, { tamListe: false, sadeceKod: true })); } catch { /* yok say */ }
  try { sessionStorage.setItem("aea-yenilendi", String(Date.now())); } catch { /* depolama yok */ }
  const yedek = setTimeout(() => {
    try { const u = new URL(location.href); u.searchParams.set("_y", String(Date.now())); location.replace(u.href); } catch { location.reload(); }
  }, 5000);
  window.addEventListener("pagehide", () => clearTimeout(yedek), { once: true });
  location.reload();
}

/** Yenilemeden sonra "✓ Site yenilendi" bilgisini bir kez göstermek için bayrağı okur (10 sn içinde ise true). */
export function yenilendiBilgisiAl() {
  try { const t = Number(sessionStorage.getItem("aea-yenilendi")); sessionStorage.removeItem("aea-yenilendi"); return !!t && Date.now() - t < 10000; } catch { return false; }
}
