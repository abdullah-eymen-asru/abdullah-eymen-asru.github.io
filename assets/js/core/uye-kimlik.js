/**
 * Aynı adlı üyeleri ayırmak için değişmez "üye kodu". Hesap kimliğinden (uuid) türetilir:
 * ayrı bir sütun ya da eşitleme gerektirmez, ad ya da e-posta değişse de aynı kalır.
 * E-posta adresleri ekranda gösterilmez; arama için kullanılabilir.
 */
export const uyeKodu = (id) => (id ? "#" + String(id).replaceAll("-", "").slice(0, 8).toUpperCase() : "");
export const uyeEtiketi = (ad, id) => [ad || "Adsız üye", uyeKodu(id)].filter(Boolean).join(" · ");
export const maskele = (eposta) => String(eposta || "").replace(/^(.)[^@]*(@.*)$/, "$1•••$2");
