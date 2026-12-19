/*
 * assets/js/medya-donustur/ses-duzenle-sayfa.js — Medya Araçları › ✂️ Ses Kesici sekmesinin açılış modülü.
 * Yetki: medya_donustur (Ses & Video Dönüştürücü ile aynı). Arayüz: ses-duzenle.js. Her şey tarayıcıda; isteğe bağlı sunucu modu ffmpeg kullanır.
 */
import { supabase } from "../core/supabase-client.js";
import { el, hataMetni } from "../donusturucu/ortak.js";
import { sekmeSifirlamaKaydet } from "../core/gezinme-kilidi.js";
import { ilerlemeKur } from "./ses-ortak.js";
import { sesDuzenleyiciKur } from "./ses-duzenle.js";
import { hata as trHata } from "../core/hata-metni.js";

const kok = document.getElementById("ses-kesici-kok");

async function kur() {
  if (!kok) return;
  const { data: yetkili, error } = await supabase.rpc("arac_yetkisi_var_mi", { p_arac: "medya_donustur" });
  if (error) { kok.replaceChildren(el("p", { class: "auth-message error", text: hataMetni(error) })); return; }
  if (yetkili !== true) { kok.replaceChildren(el("div", { class: "md-kart", role: "alert" }, el("h2", { text: "🚫 Erişim yok" }), el("p", { class: "md-soluk", text: "Bu araca erişim yetkin bulunmuyor. Site Sahibi, Yetki Ayarları › Özellikler bölümünden “Ses & Video Dönüştürücü” yetkisini verebilir." }))); return; }
  const mesaj = el("p", { class: "md-mesaj", role: "status", "aria-live": "polite" }), bildir = (m, h = false) => { mesaj.textContent = m || ""; mesaj.classList.toggle("md-hata", !!h); };
  const { ilr, cubuk, sureYazi } = ilerlemeKur(bildir);
  const duz = sesDuzenleyiciKur({ bildir, ilr });
  const temizle = el("button", { type: "button", class: "md-btn", text: "🧹 Belleği temizle" });
  temizle.addEventListener("click", () => { duz.sifirla(); ilr.bitir("", false); bildir("🧹 Bellek temizlendi."); });
  sekmeSifirlamaKaydet("tool-medya-duzenle", () => temizle.click());
  kok.classList.add("md-kok");
  kok.replaceChildren(el("p", { class: "md-soluk", text: "🔒 Tarayıcı modunda dosyan cihazından çıkmaz. Sunucu modu (isteğe bağlı) yalnız sen açarsan çalışır; dosya işlem süresince geçici tutulur ve silinir." }), duz, temizle, cubuk, sureYazi, mesaj);
}
kur().catch((h) => { console.error("ses-duzenle-sayfa.js:", h); if (kok) kok.replaceChildren(el("p", { class: "auth-message error", text: `Araç yüklenemedi: ${trHata(h)}` })); });
