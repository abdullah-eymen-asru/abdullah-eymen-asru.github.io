/*
 * assets/js/core/site-adresleri.js — Site adreslerinin TEK okuma noktası (istemci).
 * Kaynak: _config.yml → url (ana site, github.io) ve mirror_site_url (yedek, pages.dev). Jekyll bunları <head> içine
 * <meta name="aea-site-url"> / <meta name="aea-mirror-url"> olarak yazar; panelden bu adresler değişince bütün istemci kodu otomatik uyar.
 * Meta yoksa (ör. bağımsız sayfa) mevcut origin'e düşer; sabit alan adı KOD İÇİNDE tutulmaz.
 */
const oku = (ad) => { try { return (document.querySelector(`meta[name="${ad}"]`)?.content || "").trim().replace(/\/+$/, ""); } catch { return ""; } };
export const anaSiteUrl = () => oku("aea-site-url") || location.origin;
export const yedekSiteUrl = () => oku("aea-mirror-url");
