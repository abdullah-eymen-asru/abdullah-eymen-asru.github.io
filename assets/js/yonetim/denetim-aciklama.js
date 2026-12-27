/** Denetim kaydı satırını (yontem + hedef_yol) anlaşılır Türkçeye çevirir. Saf işlev. */
const YOLLAR = [
  [/^_data\/sosyal\.yml$/, "Sosyal bağlantılar"],
  [/^_data\/(.+)\.(yml|yaml|json)$/, "Site veri dosyası"],
  [/^_posts(\/|$)/, "Blog yazısı"],
  [/^_projects(\/|$)/, "Proje sayfası"],
  [/^_includes\/hakkimda-(icerik|kutusu)\.md$/, "Hakkımda bölümü"],
  [/^_includes\//, "Sayfa parçası (şablon)"],
  [/^_layouts\//, "Sayfa düzeni"],
  [/^assets\/cv(\/|$)/, "CV dosyası"],
  [/^assets\/(img|images|gorsel)/, "Görsel"],
  [/^assets\/css\//, "Stil dosyası"],
  [/^assets\/js\//, "Site kodu (JavaScript)"],
  [/^assets\//, "Site dosyası"],
  [/^_config.*\.yml$/, "Site ayarları"],
  [/\.(md|html)$/, "Sayfa"],
];
const FIIL = { PUT: "eklendi veya güncellendi", POST: "oluşturuldu", PATCH: "güncellendi", DELETE: "silindi", SIL: "silindi", GET: "okundu" };
const DENEME = { PUT: "ekleme/güncelleme", POST: "oluşturma", PATCH: "güncelleme", DELETE: "silme", SIL: "silme", GET: "okuma" };

export function denetimAciklamasi(k) {
  const red = k?.sonuc !== "izin_verildi";
  const yontem = String(k?.yontem || "").toUpperCase();
  const ham = String(k?.hedef_yol || "");
  // Yetki/güvenlik olayları zaten cümle olarak yazılır.
  if (yontem === "YETKI" || !ham.startsWith("/") && !/^[\w.-]+(\/|\.[a-z0-9]+$)/i.test(ham)) {
    return { tur: "Güvenlik ve yetki", baslik: red ? `Reddedildi: ${ham}` : ham, dosya: "" };
  }
  let yol = ham.replace(/^\/+/, "");
  const icerik = /(^|\/)contents\//.exec(yol);
  if (icerik) yol = yol.slice(icerik.index + icerik[0].length);
  try { yol = decodeURIComponent(yol); } catch { /* ham hali gösterilir */ }
  const tur = YOLLAR.find(([d]) => d.test(yol))?.[1] || (icerik ? "Depo dosyası" : "Sunucu isteği");
  const ad = yol.split("/").filter(Boolean).pop() || yol;
  const baslik = red
    ? `${tur} için ${DENEME[yontem] || yontem} denemesi reddedildi: ${ad}`
    : `${tur} ${FIIL[yontem] || "işlendi"}: ${ad}`;
  return { tur, baslik, dosya: yol };
}
