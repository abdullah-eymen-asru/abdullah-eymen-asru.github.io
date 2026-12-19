/** Rol anahtarı (owner, admin…) → kullanıcıya gösterilecek Türkçe ad. Ham kod adı arayüzde GÖSTERİLMEZ. */
export const ROL_ADLARI = { owner: "Site Sahibi", admin: "Yönetici", manager: "İçerik Sorumlusu", editor: "Yazar", special_user: "Özel Üye", user: "Üye", demo: "Demo Üye" };
/** parantezli: "Yönetici (admin)" gibi — teknik adı da bilmesi gereken yönetim ekranları için. */
export const rolAdi = (rol, kod = false) => { const ad = ROL_ADLARI[rol] || "Üye"; return kod && ROL_ADLARI[rol] ? `${ad} (${rol})` : ad; };
