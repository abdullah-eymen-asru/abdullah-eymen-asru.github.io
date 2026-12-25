/**
 * assets/js/notlar/tek-sifre.js — TEK ŞİFRE (Google/OAuth hesapları için).
 * Kasa kurulumunda seçilen parola, Supabase Auth şifresi olarak da ayarlanır (updateUser({ password })):
 * hesap girişi + Notlarım + Mesajlar kasası TEK parola ile çalışır. Sistemin mevcut katı şifre kuralları (core/supabase-client.js
 * SIFRE_KURALLARI: 12+ karakter, küçük/büyük harf, rakam, özel karakter, zayıf-şifre engeli) aynen uygulanır.
 * Kurtarma Kodu kurulumda her zaman üretilir (kasa anahtarı parola ve kodla AYRI AYRI sarılır — kit.js).
 */
import { supabase, sifreKuraliHatasi, turkceSifreHatasi, zayifSifreBayragiTemizle } from "../core/supabase-client.js";
import { d1 } from "../core/d1-veri.js";
import * as Kasa from "./kasa.js";

export const TEK_SIFRE_NOTU =
  "Bu parola artık hem site girişin hem de Notlarım + Mesajlar kasan için TEK şifredir. " +
  "Kasa anahtarı ayrıca üretilecek Kurtarma Koduyla da sarılır; parolanı unutursan yalnızca o kodla açabilirsin.";

/** Parolayı doğrular (katı kurallar), Supabase giriş şifresi yapar, kasayı 'giris' türünde kurar. Hata fırlatır. */
export async function tekSifreyleKur(session, parola) {
  const kural = sifreKuraliHatasi(parola);
  if (kural) throw new Error(kural);
  if (parola.length < Kasa.KASA_PAROLASI_MIN) throw new Error(`Parola en az ${Kasa.KASA_PAROLASI_MIN} karakter olmalı.`);
  const { error } = await supabase.auth.updateUser({ password: parola });
  if (error) throw new Error(turkceSifreHatasi(error));
  await zayifSifreBayragiTemizle();
  try { await supabase.rpc("kullanici_email_identity_ekle"); } catch { /* şifre yine de değişti; kimlik tamamlama en iyi çabayla */ }
  // Kurtarma Kodu HER ZAMAN istenir (kitOner → arayüz kod üretim penceresini açar).
  return Kasa.kasaParolasiIleKur(session, parola, true, "giris");
}

/** Kurtarma kodu sonrası / eski bağımsız kasadan geçişte: şifreyi doğrular (katı kurallar) → Supabase giriş şifresi yapar. Hata fırlatmaz → {ok, mesaj}. */
export async function girisSifresiniAyarla(parola) {
  const kural = sifreKuraliHatasi(parola);
  if (kural) return { ok: false, mesaj: kural };
  const { error } = await supabase.auth.updateUser({ password: parola });
  if (error) return { ok: false, mesaj: turkceSifreHatasi(error) };
  await zayifSifreBayragiTemizle();
  try { await supabase.rpc("kullanici_email_identity_ekle"); } catch { /* yoksay */ }
  return { ok: true };
}

/** "Şifremi de kodumu da kaybettim": notlar + kasa satırı silinir, kasa yeniden (boş) kurulabilir. Geri alınamaz. Ekler R2'de yetim kalır (sistem temizliği siler). */
export async function bosKasaBaslat() {
  const { data } = await supabase.auth.getSession();
  const uid = data?.session?.user?.id;
  if (!uid) throw new Error("Oturum gerekli.");
  for (const tablo of ["not_ek_kayitlari", "notlar", "not_kasasi"]) {
    // Not metinleri ve kasa D1'de; ek dosya kayıtları Supabase'te (R2 temizliği ve kota oradan okur).
    const istemci = tablo === "not_ek_kayitlari" ? supabase : d1;
    const { error } = await istemci.from(tablo).delete().eq("user_id", uid);
    if (error) throw new Error(`Kasa sıfırlanamadı (${tablo}): ${error.message}`);
  }
  await Kasa.tumAnahtarlariTemizle();
}

export const KURTARMA_SONRASI_NOT =
  "Kasa Kurtarma Koduyla açıldı. Giriş şifren ve kasa şifren artık AYNI yeni şifredir. İleride değiştirmek için Panelim › Hesap / Şifre Değiştir bölümünü kullan: kasa otomatik güncellenir.";
