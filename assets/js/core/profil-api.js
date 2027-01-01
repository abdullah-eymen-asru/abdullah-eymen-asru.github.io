/*
 * assets/js/core/profil-api.js — Profil sayfası ayarı, belge/bağlantı kayıtları ve CV ayarı: Cloudflare D1 (veri-api-worker).
 * Okuma ziyaretçiye de açıktır (yalnızca herkese açık veri döner); yazma için yetkili oturum gerekir. Kuralları Worker uygular.
 */
import { supabase } from "./supabase-client.js";
import { isDemoMode } from "../demo/demo-durum.js";
import { workerUrl } from "./worker-envanteri.js";

/** → { ayar, cv, kayitlar, yetkili }. hafif: kayıt listesi istenmez. anonim: oturum gönderilmez (menü ve CV düğmesi). */
export async function profilOku({ hafif = false, anonim = false } = {}) {
  if (isDemoMode) return demoOku(hafif);
  const jeton = anonim ? "" : (await supabase.auth.getSession()).data?.session?.access_token || "";
  const r = await fetch(`${workerUrl("veri-api-worker")}/profil/oku${hafif ? "?hafif=1" : ""}`, { cache: "no-store", headers: jeton ? { Authorization: `Bearer ${jeton}` } : {} });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error(j?.message || "Profil bilgisi şu an alınamıyor.");
  return j;
}

/** govde: { ayar } | { yaz: [satır], sil: [kimlik] } */
export async function profilYaz(govde) {
  if (isDemoMode) return demoYaz(govde);
  const { d1Istek } = await import("./d1-veri.js");
  return d1Istek("/profil/yaz", govde);
}
export async function cvYaz(yama) {
  if (isDemoMode) { const { error } = await supabase.from("cv_ayar").upsert({ ...yama, id: 1 }, { onConflict: "id" }); hata(error); return demoOku(true); }
  const { d1Istek } = await import("./d1-veri.js");
  return d1Istek("/profil/cv-yaz", { yama });
}

/* ---------- demo: sahte Supabase istemcisi ---------- */
const hata = (e) => { if (e) throw new Error(e.message || "Veritabanı hatası."); };
async function demoOku(hafif) {
  const [a, c, k] = await Promise.all([
    supabase.from("profil_ayar").select("*").eq("id", 1).maybeSingle(),
    supabase.from("cv_ayar").select("*").eq("id", 1).maybeSingle(),
    hafif ? { data: [] } : supabase.from("profil_kayitlari").select("id,bolum,tur,veri,is_public").limit(5000),
  ]);
  hata(a.error); hata(c.error); hata(k.error);
  return { ayar: a.data, cv: c.data, kayitlar: k.data || [], yetkili: false };
}
async function demoYaz({ ayar, yaz, sil }) {
  if (ayar) hata((await supabase.from("profil_ayar").upsert({ ...ayar, id: 1 }, { onConflict: "id" })).error);
  if (yaz?.length) hata((await supabase.from("profil_kayitlari").upsert(yaz, { onConflict: "id" })).error);
  if (sil?.length) hata((await supabase.from("profil_kayitlari").delete().in("id", sil)).error);
  return {};
}
