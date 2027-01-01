/* Sitedeki D1 veritabanları (tek kaynak): Sistem Durumu, Sistem Yedeği ve depolama gezgini buradan okur. */
export const D1_LISTESI = [
  { id: "izleme", ad: "İzlediklerim / Okuduklarım", worker: "izleme-okuma-yonetim-worker", baglanti: "IZLEME_DB" },
  { id: "icerik", ad: "HavaStil, anahtar kasası, Gündem 360, Akademik, Profil, Bağlantılar", worker: "veri-api-worker", baglanti: "ICERIK_DB", sorgu: "vt=icerik", tablolar: ["gundem_kullanici", "havastil_konumlari", "havastil_tercihleri", "havastil_ai_kasasi"] },
  { id: "notlar", ad: "Notlarım", worker: "veri-api-worker", baglanti: "NOTLAR_DB", sorgu: "vt=notlar", tablolar: ["not_kasasi", "notlar", "not_ek_kayitlari"] },
];
