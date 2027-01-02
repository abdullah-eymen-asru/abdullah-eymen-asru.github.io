/* Doğrulama sayfası: (1) silme makbuzu JSON paketinin bütünlüğü (cihazda hesaplanır), (2) onay kodu / metin özeti sorgusu. */
import { hukukiDogrula, trTarih, trZaman } from "./hukuki-api.js";

const $ = (i) => document.getElementById(i);
const satirlar = (kutu, baslik, sinif, liste) => {
  const h = document.createElement("p"); h.className = `auth-message auth-message--${sinif}`; h.textContent = baslik;
  const dl = document.createElement("dl"); dl.className = "hk-dl";
  for (const [a, b] of liste) { const t = document.createElement("dt"), d = document.createElement("dd"); t.textContent = a; d.textContent = b; dl.append(t, d); }
  kutu.replaceChildren(h, dl);
};
const sha = async (alg, m) => [...new Uint8Array(await crypto.subtle.digest(alg, new TextEncoder().encode(m)))].map((b) => b.toString(16).padStart(2, "0")).join("");

for (const b of document.querySelectorAll("[data-sekme]")) b.addEventListener("click", () => {
  for (const x of document.querySelectorAll("[data-sekme]")) { const s = x === b; x.setAttribute("aria-selected", String(s)); $(`sekme-${x.dataset.sekme}`).hidden = !s; }
});
async function sorgula() {
  const k = $("hk-k").value.trim(), kutu = $("hk-sonuc");
  if (!k) return;
  kutu.textContent = "Sorgulanıyor…";
  try {
    const s = await hukukiDogrula(k);
    if (!s.bulundu) return satirlar(kutu, "Bu kod ya da özetle eşleşen kayıt yok.", "error", []);
    if (s.tip === "metin") return satirlar(kutu, "Bu özet yayımlanmış bir metne ait.", "success", s.surumler.flatMap((v) => [["Belge", v.baslik], ["Sürüm", v.surum], ["Yürürlük", trTarih(v.yururluk)], ["SHA-256", v.hash]]));
    const o = s.kayit;
    satirlar(kutu, s.metinDegismemis === false ? "DİKKAT: Arşivdeki metin bu onaydan sonra DEĞİŞMİŞ görünüyor." : s.metinDegismemis ? "Kayıt doğrulandı: metin değiştirilmemiş." : "Kayıt bulundu (yeni sistemden önceki onay; metin özeti yok).", s.metinDegismemis === false ? "error" : "success",
      [["Onay kodu", o.kod], ["Belge", o.baslik || o.tur], ["Sürüm", o.surum || "-"], ["İşlem", o.islem === "onay" ? "Onay" : "Rıza geri çekildi"], ["Tarih", trZaman(o.zaman)], ["SHA-256", o.hash || "-"]]);
  } catch (h) { satirlar(kutu, h.message, "error", []); }
}
$("hk-form").addEventListener("submit", (e) => { e.preventDefault(); sorgula(); });
$("mk-dosya").addEventListener("change", async (e) => {
  const kutu = $("mk-sonuc"), f = e.target.files?.[0];
  if (!f) return;
  try {
    const p = JSON.parse(await f.text());
    if (p.paket_turu !== "kvkk_silme_imha_denetim_paketi" || !Array.isArray(p.kayitlar)) throw new Error("Bu dosya bir silme makbuzu JSON paketi değil.");
    const tamam = (await sha("SHA-256", JSON.stringify(p.kayitlar))) === p.paket_sha256;
    satirlar(kutu, tamam ? "Paket özeti tutuyor: kayıtlar değiştirilmemiş." : "Paket özeti TUTMUYOR: dosya değiştirilmiş.", tamam ? "success" : "error",
      p.kayitlar.slice(0, 20).flatMap((k) => [["Makbuz no", k.makbuz_no], ["İşlem zamanı", k.islem_zamani_tr || k.islem_zamani_utc || "-"]]));
  } catch (h) { satirlar(kutu, h.message, "error", []); }
});
const k = new URLSearchParams(location.search).get("k");
if (k) { $("hk-k").value = k; document.querySelector('[data-sekme="onay"]').click(); sorgula(); }
