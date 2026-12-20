/**
 * assets/js/havastil/panel.js — Yönetim panelindeki "HavaStil" sekmesinin girişi (Araçlar › 🌦️ HavaStil).
 * GUARD: arayüzü kurmadan ÖNCE havastil_yetkisi_var_mi() RPC'si sorulur (menü gizleme + hash yönlendirme dashboard.js'te;
 * bu ikinci, derinlemesine savunma katmanıdır). Gerçek sınır: RLS + havastil-worker (ikisi de aynı fonksiyonu sorar).
 */
import { supabase } from "../core/supabase-client.js";
import { demoModuAktifMi } from "../demo/demo-durum.js";

const kok = document.getElementById("hv-kok");
/* Siyah ekran olmasın: arayüz modülleri (≈50 dosya) inerken anında iskelet + zaman aşımı + "Tekrar Dene". */
const iskeletGoster = (metin) => {
  const sar = document.createElement("div");
  sar.className = "hv-yukleme-iskelet";
  sar.setAttribute("role", "status");
  const d = document.createElement("span"); d.className = "hv-yukleme-halka"; d.setAttribute("aria-hidden", "true");
  const t = document.createElement("span"); t.textContent = metin || "HavaStil yükleniyor…";
  sar.append(d, t);
  kok.replaceChildren(sar);
};
const hataGoster = (metin) => {
  const sar = document.createElement("div");
  sar.className = "hv-yukleme-iskelet";
  const t = document.createElement("p"); t.className = "muted"; t.textContent = metin;
  const b = document.createElement("button"); b.type = "button"; b.className = "hv-btn"; b.textContent = "Tekrar Dene";
  b.addEventListener("click", () => { baslat(); });
  sar.append(t, b);
  kok.replaceChildren(sar);
};
const zamanAsimi = (p, ms) => new Promise((coz, red) => {
  const z = setTimeout(() => red(new Error("zaman asimi")), ms);
  p.then((v) => { clearTimeout(z); coz(v); }, (h) => { clearTimeout(z); red(h); });
});
let arayuzSozu = null;
const arayuzYukle = () => {
  if (!arayuzSozu) arayuzSozu = import("./arayuz.js").catch((h) => { arayuzSozu = null; throw h; });
  return arayuzSozu;
};
const hazirla = async () => {
  if (!kok) return;
  iskeletGoster();
  const yuk = arayuzYukle();
  yuk.catch(() => {});
  const { havastilKur } = await zamanAsimi(yuk, 30000);
  // VİTRİN (demo/misafir): RPC sorulmaz (demo rolü zaten yetkisizdir); İstanbul vitrini, kayıt ve Mod B kapalı.
  if (demoModuAktifMi()) { await havastilKur(kok, { vitrin: true }); return; }
  let yetkili = false;
  try { const { data, error } = await supabase.rpc("havastil_yetkisi_var_mi"); yetkili = !error && data === true; } catch { yetkili = false; }
  if (!yetkili) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "HavaStil bu hesap için açık değil. Site Sahibi, Yetki Ayarları › Özellikler tablosundan rolün için açabilir.";
    kok.replaceChildren(p);
    return;
  }
  const ac = document.createElement("a");
  ac.className = "hv-btn hv-btn-ince hv-uygulama-baglanti";
  ac.href = "/panel/havastil/";
  ac.textContent = "📱 Uygulama olarak aç (telefona kurulabilir)";
  await havastilKur(kok);
  kok.prepend(ac);
};
const baslat = () => hazirla().catch((h) => {
  console.warn("HavaStil yüklenemedi:", h);
  if (kok) hataGoster("HavaStil yüklenemedi (ağ yavaş olabilir).");
});
baslat();
