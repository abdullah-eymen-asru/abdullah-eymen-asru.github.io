/**
 * assets/js/gundem/panel.js — Yönetim panelindeki "Gündem 360" sekmesinin girişi (Araçlar › 🧭 Gündem 360).
 * GUARD: arayüzü kurmadan ÖNCE gundem_yetkisi_var_mi() RPC'si sorulur (menü gizleme + hash yönlendirme dashboard.js'te; bu ikinci,
 * derinlemesine savunma katmanıdır). Gerçek sınır: gundem-360-worker her isteği aynı RPC ile (kullanıcının kendi JWT'siyle) doğrular.
 * HABER İÇERİĞİ hiçbir yerde saklanmaz; kullanıcı tercihleri/okundu/okuma listesi Cloudflare D1 (veri-api-worker) üzerindedir, tarayıcıda hiçbir şey tutulmaz.
 */
import { supabase } from "../core/supabase-client.js";
import { demoModuAktifMi } from "../demo/demo-durum.js";

const kok = document.getElementById("g360-kok");

function mesaj(metin) {
  const p = document.createElement("p");
  p.className = "muted";
  p.textContent = metin;
  kok.replaceChildren(p);
}

const hazirla = async () => {
  if (!kok) return;
  if (demoModuAktifMi()) { mesaj("Gündem 360 vitrin (demo) modunda kullanılamaz."); return; }
  const oturum = (await supabase.auth.getSession()).data?.session;
  if (!oturum) { mesaj("Gündem 360 için oturum açman gerekir."); return; }
  let yetkili = false;
  try { const { data, error } = await supabase.rpc("gundem_yetkisi_var_mi"); yetkili = !error && data === true; } catch { yetkili = false; }
  if (!yetkili) { mesaj("Gündem 360 bu hesap için açık değil. Site Sahibi, Yetki Ayarları › Özellikler tablosundan rolün için açabilir."); return; }
  const { gundemKur } = await import("./arayuz.js");
  await gundemKur(kok, { supabase, oturum });
};

hazirla().catch((h) => {
  console.warn("Gündem 360 yüklenemedi:", h);
  if (kok) mesaj("Gündem 360 yüklenemedi. Sayfayı yenile.");
});
