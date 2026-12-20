/*
 * assets/js/mesajlasma/kasa-seridi.js — Sohbet & Mesajlar için TEK KASA denetimi.
 *  • kasaSeridiKur: "🔓 Kasa açık / 🔒 Kasa kilitli" durumu + "Kasayı Kilitle / Kilidi Aç" düğmesi (Notlar'daki kasayla AYNI kasa).
 *    Kilitle → Kasa.kilitle() → "aea:kasa-kilitlendi" olayı: Notlar + Mesajlar RAM anahtarları birlikte silinir.
 *  • kasaKurulumKartiMi / kasaKurulumKarti: Google (parolasız) hesap ilk kez girince basit "Kasa Parolası belirle" kartı
 *    (güçlü parola + Yedek Kurtarma Kodu). Parola sunucuya GİTMEZ; yalnızca tarayıcıda anahtara çevrilir.
 * innerHTML yok, satır içi stil/olay yok (CSP).
 */
import { h } from "./dom.js";
import * as Kasa from "../notlar/kasa.js";
import { supabase } from "../core/supabase-client.js";
import { hata as trHata } from "../core/hata-metni.js";
import { kitKartiAc } from "./kurtarma.js";
import { tekSifreyleKur, TEK_SIFRE_NOTU } from "../notlar/tek-sifre.js";
import { sifreKuraliHatasi, sifreKuraliKutusuEkle } from "../core/supabase-client.js";

/** { el, guncelle } — kilitliMi(): arayüzün kilit ekranında olup olmadığı; kilitle(): kilit sonrası ekran; ac(): kilit panelini göster/odakla. */
export function kasaSeridiKur({ kilitliMi, kilitle, ac }) {
  const durumEl = h("span", { class: "msj-kasa-durum", role: "status" });
  const btn = h("button", { type: "button", class: "msj-btn msj-btn--ikincil msj-kasa-btn" });
  const el = h("div", { class: "msj-kasa-serit" }, durumEl, btn);
  const acikMi = () => Kasa.kasaAcikMi() && !kilitliMi();
  function guncelle() {
    const acik = acikMi();
    el.dataset.durum = acik ? "acik" : "kilitli";
    durumEl.textContent = acik ? "🔓 Kasa açık — Notlarım ve Mesajlar birlikte açık" : "🔒 Kasa kilitli — Notlarım ve Mesajlar birlikte kilitli";
    btn.textContent = acik ? "🔒 Kasayı Kilitle" : "🔓 Kilidi Aç";
    btn.title = acik ? "Bellekteki anahtarı siler; hem Notlarım hem Mesajlar kilitlenir." : "Tek Kasa parolanla ikisini birlikte açarsın.";
  }
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try { if (acikMi()) { await Kasa.kilitle(); await kilitle(); } else await ac(); }
    finally { btn.disabled = false; guncelle(); }
  });
  guncelle();
  return { el, guncelle };
}

const guclu = (p) => {
  const sinif = [/[a-zçğıöşü]/, /[A-ZÇĞİÖŞÜ]/, /\d/, /[^A-Za-z0-9çğıöşüÇĞİÖŞÜ]/].filter((r) => r.test(p)).length;
  return p.length >= Kasa.KASA_PAROLASI_MIN && (sinif >= 3 || p.length >= 16);
};

/** Google ile girmiş, henüz Kasası olmayan ve Kasa açık olmayan kullanıcı mı? */
export async function kasaKurulumuGerekliMi() {
  try {
    const { data } = await supabase.auth.getSession(); const s = data?.session;
    if (!s || !Kasa.oauthMu(s) || Kasa.kasaAcikMi()) return false;
    return !(await Kasa.kasaOzeti(s.user.id)).kasaVar;
  } catch { return false; }
}

/** Basit kurulum kartı. onBitti(): kasa kuruldu ya da "şimdi değil". Dönen: kart elemanı. */
export function kasaKurulumKarti({ duyur, onBitti }) {
  const hata = h("p", { class: "msj-kilit-hata", role: "alert", hidden: true });
  const yeni = h("input", { type: "password", class: "msj-kilit-girdi", autocomplete: "new-password", "aria-label": "Kasa Parolası", placeholder: `Kasa Parolası (en az ${Kasa.KASA_PAROLASI_MIN} karakter)` });
  const tekrar = h("input", { type: "password", class: "msj-kilit-girdi", autocomplete: "new-password", "aria-label": "Kasa Parolası (tekrar)", placeholder: "Tekrar yaz" });
  const olcer = h("p", { class: "msj-kasa-olcer", role: "status" });
  const kurtarma = h("input", { type: "checkbox", class: "ui-surgu", checked: true, disabled: true });
  const tamam = h("button", { type: "submit", class: "msj-btn msj-btn--birincil msj-kilit-ana", text: "Kasa Parolasını belirle" });
  const sonra = h("button", { type: "button", class: "msj-btn msj-btn--ikincil", text: "Şimdi değil" });
  yeni.addEventListener("input", () => { olcer.textContent = !yeni.value ? "" : guclu(yeni.value) ? "✔ Güçlü parola" : "Daha güçlü yap: büyük/küçük harf, rakam ve işaret karıştır ya da 16+ karakter kullan."; });
  const form = h("form", { class: "msj-kilit-form", novalidate: true },
    h("label", { class: "msj-kilit-alan" }, h("span", { text: "Kasa Parolası" }), yeni), olcer,
    h("label", { class: "msj-kilit-alan" }, h("span", { text: "Tekrar" }), tekrar),
    h("label", { class: "msj-kilit-alan" }, kurtarma, h("span", { text: " Yedek Kurtarma Kodu oluşturulacak (zorunlu; parolayı unutursan tek çare — indir ya da kopyala)" })),
    hata, h("div", { class: "msj-modal-eylem" }, sonra, tamam));
  sifreKuraliKutusuEkle(yeni);   // "Şifre şunları içermeli:" canlı kural listesi (Panelim ile aynı)
  const yaz = (m) => { hata.textContent = m; hata.hidden = !m; };
  sonra.addEventListener("click", () => onBitti(false));
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); yaz("");
    const kural = sifreKuraliHatasi(yeni.value);       // [0194] tek şifre: sitenin katı kuralları
    if (kural) return yaz(kural);
    if (yeni.value !== tekrar.value) return yaz("Parolalar eşleşmiyor.");
    tamam.disabled = true; tamam.textContent = "Hazırlanıyor…";
    try {
      const { data } = await supabase.auth.getSession();
      const r = await tekSifreyleKur(data.session, yeni.value);
      yeni.value = tekrar.value = "";
      duyur("Kasa kuruldu: Notlarım ve Mesajlar bu parolayla birlikte açılıp kilitlenir.");
      if (r?.kitOner) { try { await kitKartiAc(duyur); } catch { /* kullanıcı sonra da indirebilir */ } }
      onBitti(true);
    } catch (er) { yaz(trHata(er)); tamam.disabled = false; tamam.textContent = "Kasa Parolasını belirle"; }
  });
  return h("div", { class: "msj-kilit msj-kasa-kurulum" },
    h("h3", { text: "Tek şifre belirle (giriş + kasa)" }),
    h("p", { class: "msj-modal-metin", text: "Google hesabınla giriş yaptığın için henüz bir şifren yok. " + TEK_SIFRE_NOTU + " Kurallar: en az 12 karakter, büyük + küçük harf, rakam ve özel karakter." }),
    form);
}
