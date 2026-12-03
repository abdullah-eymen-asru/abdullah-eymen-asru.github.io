// ============================================================================
// supabase/functions/delete-account/index.ts
//
// NEDEN BİR EDGE FUNCTION GEREKİYOR?
// Supabase'te bir kullanıcının auth.users tablosundaki KENDİ (veya başka
// birinin) satırını silebilmesi için "service_role" yetkisi gerekir; normal
// (anon/authenticated) istemci anahtarı bunu YAPAMAZ (bilinçli bir güvenlik
// kısıtı, yoksa herkes başkasının hesabını silebilirdi). Bu yüzden:
//   1) Kullanıcı (veya owner) kendi tarayıcısından bu fonksiyonu KENDİ
//      oturum token'ıyla çağırır ("Authorization: Bearer <access_token>").
//   2) Fonksiyon önce bu token'ın GERÇEKTEN kime ait olduğunu doğrular.
//   3) İstek gövdesinde "hedef_kullanici_id" YOKSA -> çağıran kendi hesabını
//      (ya da kendi verilerinin bir kısmını) siler. HERKES kendi hesabını silebilir (kişisel hak, rol farketmez).
//      "hedef_kullanici_id" VARSA VE kendi id'sinden FARKLIYSA -> yani
//      BAŞKA birini silmeye çalışıyorsa, SADECE çağıran Site Sahibi
//      (owner) ise izin verilir (bkz. migration 0027 § B).
//
// MİGRATION 0164 İLE DEĞİŞTİ — ÜÇ KATMANLI YASAL SİLME (KVKK + 5651):
//   KATMAN 1 — ANINDA: Üye KENDİ hesabını (ya da kendi verilerinin bir kısmını) silerse işlem BEKLEMEZ:
//     R2 nesneleri + Storage + veritabanı satırları + auth hesabı + tüm oturumlar saniyeler içinde, geri döndürülemez silinir.
//     (Eski "kuyruğa al, Site Sahibi onaylasın" akışı yalnızca Site Sahibi'nin BAŞKASINI silmesinde kalır.)
//   KATMAN 2 — GÜVENLİK LOGLARI: maskeli IP + ip_hash ile 180 gün (veri_saklama_ayarlari) tutulur; hesap silinince kullanıcı bağı koparılır.
//   KATMAN 3 — ANONİM SİLME MAKBUZU: işlem bitince silme_makbuzlari'na kişisel veri İÇERMEYEN (tuzlanmış SHA-256 kimlik özeti, kaynak,
//     kategoriler, UTC+TR damgası, bütünlük mührü) bir kayıt düşer ve yanıtta `makbuz` olarak kullanıcıya döner (10 yıl saklanır).
//
// KİMLİK DOĞRULAMA (yalnızca KENDİ hesabını silerken):
//   • "Taze giriş": auth.users.last_sign_in_at son 10 dakika içindeyse (parola ile yeniden giriş, e-posta OTP/bağlantı ya da
//     Google OAuth ile yeniden doğrulama bunu günceller) → kabul.
//   • Yalnızca Google ile (parolasız) kayıtlı hesap: gövdede dogrulama.onay_metni = "HESABIMI SİL" → kabul (tek adım).
//   • Aksi halde 403 + { yeniden_dogrula: true }.
//   İstisna: KVKK onayı hiç verilmemiş boş hesap (Google ile gelip vazgeçen) doğrulamasız silinir (makbuz üretilmez).
//
// İSTEK GÖVDESİ (hepsi isteğe bağlı):
//   { hedef_kullanici_id?, mod?: "talep"|"kalici"|"geri_al"|"kismi",
//     secimler?: { arsiv, icerik }                                  // owner: başkasını kalıcı silerken eski seçimler
//     kapsam?: { listeler, r2_dosyalari, yorumlar_notlar }          // mod:"kismi" (hesap KAPANMAZ)
//     dogrulama?: { onay_metni?, yontem?: "parola"|"eposta_otp"|"google_oauth"|"onay_metni" },
//     kaynak?: "kullanici_paneli"|"google_play_web"|"google_oauth" }
//
// R2 nesneleri sistem-yedek-worker'ın /uye-temizle ucuyla silinir. Üye kendi hesabını sildiği için çağrı artık üye JWT'siyle değil,
// Edge Function ↔ Worker ORTAK GİZLİ ANAHTARIYLA (Secret: HESAP_SILME_ANAHTARI, iki tarafta AYNI değer) yapılır.
// Anahtar yoksa eski davranış: çağıranın JWT'si (yalnızca owner) kullanılır. Worker tanımlı değilse ve silinecek R2 verisi varsa
// İŞLEM DURDURULUR (veri kaybı/iz kalması yerine açık hata).
//
// Deploy:  supabase functions deploy delete-account
// Secrets: SUPABASE_URL ve SUPABASE_SERVICE_ROLE_KEY, Supabase projelerinde Edge Function ortamına otomatik enjekte edilir.
//          Elle eklenecekler: SISTEM_YEDEK_WORKER_URL, HESAP_SILME_ANAHTARI (bkz. rehber/02-supabase-sistemi.md › Adım 5).
//          SERVICE_ROLE_KEY'i ASLA frontend koduna KOYMA.
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const WORKER_URL = (Deno.env.get("SISTEM_YEDEK_WORKER_URL") ?? "").replace(/\/+$/, "");
const WORKER_ANAHTARI = Deno.env.get("HESAP_SILME_ANAHTARI") ?? "";

const TAZE_GIRIS_MS = 10 * 60 * 1000;

// CORS: sadece kendi sitenin domainlerinden çağrılabilsin.
// admin-change-email/index.ts ile AYNI listeyi kullan — domain
// değiştirirsen ikisini birlikte güncellemeyi unutma.
//
// ÖNEMLİ: Buradaki listede OLMAYAN bir adresten (ör. kendi özel domainin,
// "www." önekli/eksiz farklı bir varyant, ya da Cloudflare Pages'in
// otomatik ürettiği bir preview URL'i) siteyi açıp bu fonksiyonu
// çağırırsan, tarayıcıda "Load failed" / "Failed to fetch" hatası alırsın
// — fonksiyon çalışır ama tarayıcı yanıtı CORS nedeniyle bloklar. Siteni
// hangi adres(ler)den yayınlıyorsan HEPSİNİ buraya ekle.
const ALLOWED_ORIGINS = [
  "https://abdullah-eymen-asru.pages.dev",
  "https://abdullah-eymen-asru.github.io",
  "http://localhost:4000", // yerel Jekyll geliştirme
  // "https://kendi-domainim.com",   // özel domain kullanıyorsan yorumdan çıkar
  // "https://www.kendi-domainim.com",
];

function corsHeaders(origin: string | null) {
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    };
  }
  // İzin verilmeyen bir origin'den geldiyse Access-Control-Allow-Origin
  // header'ını HİÇ döndürmüyoruz — tarayıcı bu durumda yanıtı otomatik
  // olarak engeller. Gerçek yetki kontrolü zaten aşağıda token doğrulamasıyla yapılıyor.
  return {
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

/** "hesabımı sil" / "HESABIMI SİL" / "HESABIMI SIL" → hepsi "HESABIMI SIL" (Türkçe İ/I farkından bağımsız). */
function onayMetniNormal(s: unknown): string {
  return String(s ?? "").trim().toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/\s+/g, " ");
}

const KAYNAKLAR = ["kullanici_paneli", "google_play_web", "google_oauth"];
const YONTEMLER = ["parola", "eposta_otp", "google_oauth", "onay_metni"];

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  const headers = { ...corsHeaders(origin), "Content-Type": "application/json" };

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Sadece POST." }), { status: 405, headers });
  }

  const authHeader = req.headers.get("authorization") ?? "";
  const accessToken = authHeader.replace(/^Bearer\s+/i, "");
  if (!accessToken) {
    return new Response(JSON.stringify({ error: "Oturum token'ı eksik." }), { status: 401, headers });
  }

  // İsteğe bağlı gövde. Boş/geçersiz JSON gövde de kabul edilir (eski istemciler hiç gövde göndermiyordu).
  let hedefKullaniciId: string | null = null;
  let secimler: { arsiv: boolean; icerik: boolean } = { arsiv: true, icerik: true };
  let kaliciIstendi = false;
  let geriAlIstendi = false;
  let kismiIstendi = false;
  let kapsam = { listeler: false, r2_dosyalari: false, yorumlar_notlar: false };
  let onayMetni = "";
  let istenenYontem = "";
  let istenenKaynak = "";
  try {
    const body = await req.json();
    kaliciIstendi = body?.mod === "kalici";
    geriAlIstendi = body?.mod === "geri_al";
    kismiIstendi = body?.mod === "kismi";
    if (body && typeof body.secimler === "object" && body.secimler) {
      secimler = { arsiv: body.secimler.arsiv !== false, icerik: body.secimler.icerik !== false };
    }
    if (body && typeof body.kapsam === "object" && body.kapsam) {
      kapsam = {
        listeler: body.kapsam.listeler === true,
        r2_dosyalari: body.kapsam.r2_dosyalari === true,
        yorumlar_notlar: body.kapsam.yorumlar_notlar === true,
      };
    }
    if (body && typeof body.hedef_kullanici_id === "string" && body.hedef_kullanici_id.trim()) {
      hedefKullaniciId = body.hedef_kullanici_id.trim();
    }
    if (body && typeof body.dogrulama === "object" && body.dogrulama) {
      onayMetni = String(body.dogrulama.onay_metni ?? "");
      istenenYontem = String(body.dogrulama.yontem ?? "");
    }
    istenenKaynak = String(body?.kaynak ?? "");
  } catch {
    // Gövde yok veya JSON değil -> sorun değil.
  }

  // service_role client: yönetimsel işlemler için (auth.admin.*)
  const adminClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 1) Token gerçekten kime ait? (service_role client ile token doğrulama)
  const { data: userData, error: userErr } = await adminClient.auth.getUser(accessToken);
  if (userErr || !userData?.user) {
    return new Response(JSON.stringify({ error: "Geçersiz veya süresi dolmuş oturum." }), {
      status: 401,
      headers,
    });
  }
  const callerId = userData.user.id;

  const json = (govde: unknown, status = 200) => new Response(JSON.stringify(govde), { status, headers });

  // 2) Silinecek hedef kimliği belirle + yetki kontrolü.
  let targetId = callerId;
  let callerRol = "uye";
  {
    const { data: callerProfile, error: profileErr } = await adminClient
      .from("profiles")
      .select("role")
      .eq("id", callerId)
      .maybeSingle();
    if (profileErr) return json({ error: "Profil okunamadı." }, 500);
    callerRol = callerProfile?.role === "owner" ? "owner" : callerProfile?.role === "admin" ? "admin" : "uye";

    if (hedefKullaniciId && hedefKullaniciId !== callerId) {
      // Başkasını silmeye çalışıyor -> çağıran GERÇEKTEN Site Sahibi (owner) mi? (MİGRATION 0027 § B: admin başkasını silemez.)
      if (callerProfile?.role !== "owner") {
        return json({ error: "Yetkisiz işlem: başka bir kullanıcıyı sadece Site Sahibi (owner) silebilir." }, 403);
      }
      targetId = hedefKullaniciId;
    }
  }

  try {
    const kendiHesabi = targetId === callerId;

    // Hedefin rolü + KVKK durumu (service_role ile okunur; istemci beyanına güvenilmez).
    const { data: hedefProfil } = await adminClient.from("profiles").select("*").eq("id", targetId).maybeSingle();
    const hedefOwner = hedefProfil?.role === "owner";
    const bosHesap = hedefProfil?.kvkk_onay_verildi === false; // hiç kayıt/onay olmamış (ör. Google ile gelip vazgeçen)

    // Makbuz için kimlik özeti girdisi (hesap silinmeden ÖNCE okunur; makbuza e-posta YAZILMAZ, yalnızca tuzlanmış hash üretilir).
    let hedefEposta: string | null = kendiHesabi ? (userData.user.email ?? null) : null;
    if (!kendiHesabi) {
      const { data: hu } = await adminClient.auth.admin.getUserById(targetId);
      hedefEposta = hu?.user?.email ?? hedefProfil?.email ?? null;
    }

    // GERİ ALMA: yalnızca owner (hedef başkası olduğu için yukarıda owner doğrulandı); kendi kendine geri alma yok.
    if (geriAlIstendi) {
      if (kendiHesabi) return json({ error: "Silme talebini yalnızca Site Sahibi geri alabilir." }, 403);
      const { data: iptal, error: iptalErr } = await adminClient.rpc("hesap_silme_talebi_iptal", { p_user: targetId });
      if (iptalErr) throw iptalErr;
      if (!iptal) return json({ error: "Bu üye için bekleyen silme talebi yok." }, 404);
      const { error: banKaldirErr } = await adminClient.auth.admin.updateUserById(targetId, { ban_duration: "none" });
      if (banKaldirErr) throw banKaldirErr;
      return json({ success: true, geri_alindi: true, kullanici_id: targetId });
    }

    // ---- KENDİ HESABI: kimlik doğrulama (boş hesap hariç) ----
    let dogrulamaYontemi = "bilinmiyor";
    if (kendiHesabi && !bosHesap) {
      const sonGiris = userData.user.last_sign_in_at ? Date.parse(userData.user.last_sign_in_at) : 0;
      const taze = Number.isFinite(sonGiris) && Date.now() - sonGiris <= TAZE_GIRIS_MS;
      const saglayicilar = ((userData.user.identities ?? []) as Array<{ provider?: string }>).map((i) => i.provider ?? "");
      const googleVar = saglayicilar.includes("google") || userData.user.app_metadata?.provider === "google";
      const parolaVar = saglayicilar.includes("email");
      const sadeceOAuth = saglayicilar.length > 0 && !parolaVar;
      const onayTamam = onayMetniNormal(onayMetni) === "HESABIMI SIL";

      if (taze) {
        dogrulamaYontemi = YONTEMLER.includes(istenenYontem) && istenenYontem !== "onay_metni" ? istenenYontem : "bilinmiyor";
        if (dogrulamaYontemi === "google_oauth" && !googleVar) dogrulamaYontemi = "bilinmiyor";
        if (dogrulamaYontemi === "parola" && !parolaVar) dogrulamaYontemi = "bilinmiyor";
      } else if (sadeceOAuth && onayTamam) {
        dogrulamaYontemi = "onay_metni";
      } else {
        return json(
          {
            error: sadeceOAuth
              ? "Kimlik doğrulaması gerekli: Google ile yeniden doğrula ya da \"HESABIMI SİL\" yaz."
              : "Kimlik doğrulaması gerekli: parolanla (ya da e-postana gelen kodla) yeniden doğrulayıp tekrar dene.",
            yeniden_dogrula: true,
            saglayici: sadeceOAuth ? "google" : "eposta",
          },
          403
        );
      }
    }

    // ---- OWNER → BAŞKASI: varsayılan KUYRUK (veriler indirilebilsin); kalıcı yalnızca mod:"kalici" ----
    if (!kendiHesabi && hedefProfil && !hedefOwner && !bosHesap && !kaliciIstendi) {
      const { error: talepErr } = await adminClient.rpc("hesap_silme_talebi_olustur", { p_user: targetId, p_tur: "owner" });
      if (talepErr) throw talepErr;
      const { error: banErr } = await adminClient.auth.admin.updateUserById(targetId, { ban_duration: "876000h" });
      if (banErr) throw banErr;
      return json({ success: true, bekliyor: true, silinen_id: targetId });
    }

    // ---- KALICI / ANINDA SİLME ----
    const kismi = kendiHesabi && kismiIstendi && !bosHesap;
    if (kismi && !(kapsam.listeler || kapsam.r2_dosyalari || kapsam.yorumlar_notlar)) {
      return json({ error: "Silinecek en az bir veri grubu seç." }, 400);
    }
    const ownerSecimli = !kendiHesabi && kaliciIstendi; // eski "Silinen Hesap Verileri" sekmesi: arşiv/içerik seçimi

    // 3) Depolama envanteri + R2 temizliği (DB satırları silinmeden ÖNCE: anahtarlar buradan okunur).
    const { data: yollar, error: yolErr } = await adminClient.rpc("hesap_silme_depolama_yollari", { p_user: targetId });
    if (yolErr) throw yolErr;
    const ozet = yollar?.ozet ?? {};
    const arsivDahil = kismi ? kapsam.r2_dosyalari : (ownerSecimli ? secimler.arsiv : true);
    const notekDahil = kismi ? kapsam.yorumlar_notlar : true;
    const akademikDahil = kismi ? kapsam.r2_dosyalari : true;
    const storageDahil = kismi ? false : (ownerSecimli ? secimler.icerik : true);
    const arsivAnahtarlari: string[] = arsivDahil ? (yollar?.arsiv_anahtarlari ?? []) : [];
    const ozelDosyalar: string[] = storageDahil ? (yollar?.ozel_dosya_yollari ?? []) : [];
    const r2Beklenen =
      arsivAnahtarlari.length + (notekDahil ? Number(ozet.not_ek ?? 0) : 0) + (akademikDahil ? Number(ozet.akademik_pdf ?? 0) : 0);

    let r2Silinen: Record<string, number> = {};
    if (r2Beklenen > 0) {
      if (!WORKER_URL) {
        return json({ error: "Bu üyenin R2 dosyaları var ama SISTEM_YEDEK_WORKER_URL tanımlı değil; hiçbir şey silinmedi. Edge Function Secret'ını ekleyip tekrar dene." }, 500);
      }
      const workerBasliklari: Record<string, string> = { "Content-Type": "application/json" };
      if (WORKER_ANAHTARI) workerBasliklari["X-Hesap-Silme-Anahtari"] = WORKER_ANAHTARI;
      else workerBasliklari["Authorization"] = `Bearer ${accessToken}`; // eski yol: yalnızca owner JWT'si Worker'da kabul edilir
      const wr = await fetch(`${WORKER_URL}/uye-temizle`, {
        method: "POST",
        headers: workerBasliklari,
        body: JSON.stringify({
          hedef: targetId,
          arsiv_anahtarlari: arsivAnahtarlari,
          kapsam: { arsiv: arsivDahil, notek: notekDahil, akademik: akademikDahil },
        }),
      });
      const wj = await wr.json().catch(() => ({}));
      if (!wr.ok) return json({ error: `R2 temizliği başarısız (${wr.status}): ${wj?.error ?? "bilinmeyen"}. Hiçbir veri satırı silinmedi.` }, 502);
      r2Silinen = wj?.silinen ?? {};
      const bagsiz: string[] = wj?.bagsiz ?? [];
      if (
        (bagsiz.includes("notek") && notekDahil && Number(ozet.not_ek ?? 0) > 0) ||
        (bagsiz.includes("akademik") && akademikDahil && Number(ozet.akademik_pdf ?? 0) > 0) ||
        (bagsiz.includes("arsiv") && arsivAnahtarlari.length > 0)
      ) {
        return json({ error: `Worker'da şu R2 kovası bağlı değil: ${bagsiz.join(", ")}. Hiçbir veri satırı silinmedi.` }, 501);
      }
    }

    // 4) Supabase Storage ('ozel-dosyalar') — özel içeriğe eklenmiş dosyalar.
    if (ozelDosyalar.length) {
      const { error: stErr } = await adminClient.storage.from("ozel-dosyalar").remove(ozelDosyalar);
      if (stErr) console.warn("Storage temizliği uyarısı:", stErr);
    }

    // 5) Hesapla birlikte gitmeyen satırlar.
    let temizlik: unknown;
    if (ownerSecimli) {
      const { data, error } = await adminClient.rpc("hesap_silme_kalici_temizle", { p_user: targetId, p_secimler: secimler });
      if (error) throw error;
      temizlik = data;
    } else {
      const { data, error } = await adminClient.rpc("hesap_silme_anlik_temizle", {
        p_user: targetId,
        p_kapsam: kismi ? kapsam : { tam: true },
      });
      if (error) throw error;
      temizlik = data;
    }

    // 6) KISMİ silmede hesap kalır; TAM silmede ilişkili veriler + auth hesabı (FK cascade kalan her şeyi götürür).
    if (!kismi) {
      try {
        const { error: rpcErr } = await adminClient.rpc("admin_delete_user_data", { p_user_id: targetId });
        if (rpcErr) console.warn("admin_delete_user_data RPC uyarısı (cascade zaten halledecek):", rpcErr);
      } catch (e) {
        console.warn("admin_delete_user_data RPC uyarısı (cascade zaten halledecek):", e);
      }
      const { error: delErr } = await adminClient.auth.admin.deleteUser(targetId);
      if (delErr) throw delErr;
    }

    // 7) KATMAN 3 — Anonim Silme Makbuzu (boş hesap temizliği hariç). Hata olsa bile silme geri alınamaz: kullanıcıya haber verilir.
    let makbuz: unknown = null;
    let makbuzHata: string | null = null;
    if (!bosHesap) {
      const kategoriler: string[] = [];
      const katmanlar: string[] = [];
      if (!kismi) {
        kategoriler.push("Hesap profili ve kimlik kaydı", "Okuma/izleme ve erişim listeleri", "Yorum ve not kayıtları", "Yüklenen dosyalar ve ekler", "Özel içerik ve taslaklar", "Mesajlaşma kayıtları", "Aktif oturumlar (tüm cihazlar)");
        katmanlar.push("Supabase Auth", "Supabase Veritabanı", "Cloudflare R2 Nesne Depolama", "Yerel Oturumlar");
      } else {
        if (kapsam.listeler) kategoriler.push("Okuma/izleme ve erişim listeleri");
        if (kapsam.yorumlar_notlar) kategoriler.push("Yorum ve not kayıtları");
        if (kapsam.r2_dosyalari) kategoriler.push("Yüklenen dosyalar ve ekler");
        katmanlar.push("Supabase Veritabanı");
        if (kapsam.r2_dosyalari || kapsam.yorumlar_notlar) katmanlar.push("Cloudflare R2 Nesne Depolama");
      }
      const kaynak = kendiHesabi
        ? (KAYNAKLAR.includes(istenenKaynak) && !(istenenKaynak === "google_oauth" && dogrulamaYontemi !== "google_oauth") ? istenenKaynak : "kullanici_paneli")
        : "yonetici";
      const sayilar: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(ozet ?? {})) if (typeof v === "number") sayilar[k] = v;
      const rpcGovde = {
        p_eposta: hedefEposta,
        p_user: targetId,
        p_kaynak: kaynak,
        p_tur: kismi ? "kismi_veri" : "tam_hesap",
        p_yontem: kendiHesabi ? dogrulamaYontemi : "yonetici",
        p_rol: kendiHesabi ? "uye" : callerRol,
        p_kategoriler: kategoriler,
        p_katmanlar: katmanlar,
        p_ozet: { silinmeden_onceki_sayilar: sayilar, r2_silinen: r2Silinen, temizlik },
        p_neden: kendiHesabi ? (kismi ? "Kullanıcı talebiyle kısmi veri silme" : "Kullanıcı talebiyle hesap silme") : "Site Sahibi işlemiyle hesap silme",
      };
      for (let deneme = 0; deneme < 2 && !makbuz; deneme++) {
        const { data, error } = await adminClient.rpc("silme_makbuzu_olustur", rpcGovde);
        if (error) makbuzHata = String(error.message ?? error).slice(0, 200);
        else { makbuz = data; makbuzHata = null; }
      }
    }

    return json({ success: true, bekliyor: false, kismi, silinen_id: targetId, temizlik, makbuz, makbuz_hatasi: makbuzHata });
  } catch (err: any) {
    console.error("delete-account error:", err);
    return json({ error: "Hesap silinirken bir hata oluştu: " + (err?.message ?? String(err)) }, 500);
  }
});
