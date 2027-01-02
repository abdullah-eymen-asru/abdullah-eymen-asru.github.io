/**
 * github-icerik-worker — Cloudflare Worker (Dashboard "Quick Edit" ile uyumlu)
 * -----------------------------------------------------------------------
 * `/panel/github-yonetim.html` mini CMS'i için GitHub REST Contents API'sine
 * (repos/{owner}/{repo}/contents/{path}) VEKİL (proxy) görevi görür.
 *
 * NEDEN BU WORKER VAR — MİMARİ DEĞİŞİKLİK:
 *   Eskiden `assets/js/github-yonetim.js`, kullanıcının panelde YAPIŞTIRDIĞI
 *   bir GitHub Personal Access Token'ı (PAT) tarayıcı BELLEĞİNDE tutup GitHub
 *   API'sine DOĞRUDAN istek atıyordu. Bu, localStorage'a yazmadığı için
 *   "kötü" değildi ama iki gerçek zayıflığı vardı: (1) PAT bir XSS açığında
 *   ya da kötü niyetli bir tarayıcı uzantısında çalışan JS tarafından
 *   sekme açıkken okunabilirdi; (2) editor/manager rolüne (bkz. aşağıdaki
 *   ROL KISITLARI) yazma izinli bir PAT verirsen, bu kişi panelin DIŞINDA da
 *   GitHub API'sine doğrudan commit atabilirdi — yani panel gerçek bir
 *   yetki sınırı değil, sadece bir kolaylık katmanıydı (bkz.
 *   github-yonetim.js dosya başındaki eski "DÜRÜSTLÜK PAYI" notu).
 *
 *   Artık PAT hiç tarayıcıya GİRMİYOR — SADECE bu Worker'ın secret'ı olarak
 *   duruyor. Panel, GitHub'a değil bu Worker'a istek atıyor; kimlik
 *   doğrulaması için kullanıcının zaten sahip olduğu Supabase oturum
 *   token'ını (`Authorization: Bearer <access_token>`) gönderiyor. Bu
 *   Worker o token'ı doğrulayıp kullanıcının Supabase'teki ROLÜNÜ okuyor ve
 *   İKİ katmanlı bir yetki kontrolü uyguluyor:
 *     1) KİMLİK: Geçerli bir Supabase oturumu var mı?
 *     2) YETKİ: Bu kullanıcının rolü, istenen YOLA (path) erişebilir mi?
 *        - `_posts/` ve `_projects/` altındaki her şey → editor, manager,
 *          admin (requireAuth({role:['editor','manager']}) ile AYNI kural,
 *          admin her zaman geçer).
 *        - `assets/` altı, `_config.yml` (profil fotoğrafı + site
 *          yapılandırması) VE `_includes/hakkimda-icerik.md` +
 *          `_includes/hakkimda-kutusu.md` (anasayfadaki EN/TR "Hakkımda"
 *          metni + isim/unvan) → SADECE admin (github-yonetim.js'teki
 *          `GIRIS_YAPAN_PROFIL?.role !== "admin"` ön kontrolüyle AYNI kural,
 *          burada ayrıca SUNUCU tarafında da zorunlu kılınıyor).
 *        - Başka HERHANGİ bir yol → HERKESE reddedilir (repoda bu Worker
 *          üzerinden SADECE bu alanlar değiştirilebilir).
 *   Bu iki kontrol sayesinde panel artık GERÇEK bir güvenlik sınırı — bir
 *   editor/manager, panelin dışından bu Worker'a istek atsa bile aynı yol/
 *   rol kısıtlarına tabidir; PAT'a hiçbir zaman erişemez.
 *
 * NASIL ÇALIŞIR (İSTEK BİÇİMİ):
 *   `assets/js/github-yonetim.js`'teki `ghRequest(path, options)` fonksiyonu
 *   artık `https://api.github.com/repos/{owner}/{repo}${path}` yerine
 *   `${WORKER_URL}${path}` adresine istek atıyor — yani `path` argümanı
 *   AYNI kalıyor (`""` → repo bilgisi/bağlantı testi, `/contents/<yol>` →
 *   dosya/klasör oku-yaz-sil). Bu Worker bu path'i olduğu gibi devralıp
 *   `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}${path}`
 *   adresine, kendi PAT'ıyla yönlendiriyor (transparent proxy) — GitHub'ın
 *   döndürdüğü JSON gövde ve HTTP durum kodu DEĞİŞTİRİLMEDEN client'a
 *   dönüyor, böylece `github-yonetim.js`'in geri kalanı (ghGetContents/
 *   ghPutFile/ghDeleteFile ve üstündeki TÜM iş mantığı) HİÇ değişmeden
 *   çalışmaya devam ediyor.
 *
 * Gerekli ortam değişkenleri (Cloudflare Dashboard > Worker > Settings
 * > Variables and Secrets):
 *   GITHUB_OWNER                GitHub kullanıcı adın (ör. abdullah-eymen-asru)
 *   GITHUB_REPO                 Repo adı (ör. abdullah-eymen-asru.github.io)
 *   GITHUB_PAT                  Fine-grained PAT, SADECE bu repo için
 *                                "Contents: Read and write" izniyle   (Encrypt/Secret)
 *   SUPABASE_URL                ör. https://eahvcirspmvntffzphye.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY   Supabase Secret key (sb_secret_…; eski adı service_role)          (Encrypt/Secret)
 *
 * Bu Worker'ın R2 binding'i YOK, sadece GitHub REST API'sine ve Supabase'e
 * düz HTTP istekleri atıyor (npm bağımlılığı yok, r2_storage_worker'daki
 * gibi Dashboard'un "Quick Edit" düzenleyicisine yapıştırıp
 * çalıştırabilirsin).
 *
 * YETKİ AYARLARI (migration 0048) — owner panelden ("🔐 Yetki Ayarları"
 * sekmesi) bazı admin-only özellikleri (CV, Hakkımda, Profil Fotoğrafı)
 * admin için AYRICA kapatabilir; bu Worker bunu SUPABASE_URL/
 * SUPABASE_SERVICE_ROLE_KEY'i (yukarıdaki ikisi, YENİ bir değişken GEREKMEZ)
 * kullanarak public.ozellik_erisimi_var_mi RPC'sine sorup uygular (bkz.
 * aşağıdaki ozellikErisimVarMi() ve "yalnizAdminYolu" bloğu).
 *
 * YETKİ AYARLARI — YAZI EKLEME/DÜZENLEME/SİLME (migration 0053) — AYNI
 * mekanizmanın "yazi_ekleme"/"yazi_duzenleme"/"yazi_silme" anahtarlarıyla
 * _posts/_projects'e (icerikYolu) uygulanan hâli; owner artık "editor
 * düzenleyebilsin ama SİLEMESİN" gibi düzenleme/silmeyi birbirinden BAĞIMSIZ
 * kısıtlayabiliyor (bkz. "icerikYolu" bloğunun başındaki 4.0 kontrolü).
 *
 * YETKİ AYARLARI — KLASÖR YÖNETİMİ (migration 0053'ün EKİ) — AYNI 4.0
 * kontrolü, .gitkeep dosyaları (yani "boş klasör oluştur/sil") için de
 * "klasor_yonetimi" anahtarıyla çalışır; yazi_* anahtarlarından TAMAMEN
 * BAĞIMSIZDIR (bir rol yazı ekleyebilir ama yeni klasör açamaz olabilir).
 */

/* Supabase anahtarı: eski (eyJ…, JWT) anahtar Authorization başlığında da gönderilir; yeni (sb_publishable_/sb_secret_) anahtar YALNIZ apikey ile gider. */
const sbYetki = (k) => (String(k || "").startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {});
const GITHUB_API = "https://api.github.com";

/**
 * PROFİL YETKİSİ (migration 0193) — Yetki Ayarları › "profil_belgeler" sürgüsü. Satır yoksa KAPALI (fail-closed): RPC/ağ hatasında false.
 */
async function profilRolAcikMi(env, rol) {
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/profil_rol_acik`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY), "Content-Type": "application/json" },
      body: JSON.stringify({ p_rol: rol }),
    });
    if (!res.ok) return false;
    return (await res.json()) === true;
  } catch (_err) {
    return false;
  }
}

/**
 * SİSTEM KİLİDİ (migration 0195): ACİL KİLİT açıksa owner dışı herkes, "yönetici sistem erişimi" kapalıysa admin reddedilir.
 * Fail-closed DEĞİL, bilinçli fail-open: RPC yoksa/hata verirse (0195 henüz çalışmadıysa) eski davranış korunur; asıl kapı Supabase'tedir.
 */
async function rolKilitliMi(env, rol) {
  if (!rol || rol === "owner") return false;
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/rol_kilitli`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY), "Content-Type": "application/json" },
      body: JSON.stringify({ p_rol: rol }),
    });
    if (!res.ok) return false;
    return (await res.json()) === true;
  } catch (_err) {
    return false;
  }
}

/**
 * DENETİM KAYDI (Audit Log) — migration 0052'deki public.denetim_kayitlari
 * tablosuna service_role ile TEK bir satır ekler. Bilerek "fire and forget"
 * DEĞİL — ama başarısız olsa bile (ör. migration henüz çalıştırılmadıysa,
 * tablo yoksa) asıl isteği ASLA engellemez: audit log bir GÜVENLİK KONTROLÜ
 * değil, sadece bir İZ'dir; loglama başarısız oldu diye meşru bir isteği
 * reddetmek ya da yetkisiz birine yanlışlıkla izin vermek yanlış olur. Bu
 * yüzden her çağrı kendi try/catch'i içinde, sonucu ne olursa olsun akışın
 * geri kalanını etkilemez (bkz. çağrı noktalarındaki "await ... catch(() => {})").
 */
async function denetimKaydiYaz(env, { userId, kullaniciEmail, rol, yontem, hedefYol, sonuc, retNedeni, istek }) {
  try {
    // IP + tarayıcı (migration 0068): Cloudflare gerçek istemci IP'sini CF-Connecting-IP ile verir.
    const ip = istek?.headers?.get("CF-Connecting-IP") || null;
    const userAgent = (istek?.headers?.get("User-Agent") || "").slice(0, 300) || null;
    await fetch(`${env.SUPABASE_URL}/rest/v1/denetim_kayitlari`, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY),
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        aktor_id: userId || null,
        aktor_email: kullaniciEmail || null,
        aktor_rol: rol || null,
        yontem,
        hedef_yol: hedefYol,
        sonuc,
        ret_nedeni: sonuc === "reddedildi" ? retNedeni || null : null,
        ip,
        user_agent: userAgent,
      }),
    });
  } catch (_err) {
    // Bilerek yutuluyor — bkz. fonksiyon başı notu.
  }
}

/**
 * KİLİT MODU (Panic Button) — migration 0052'deki site_settings.kilit_modu
 * bayrağını okur. true dönerse, çağıran taraf owner DIŞINDAKİ hiçbir role
 * PUT/DELETE için izin vermemelidir (GET/okuma bundan ETKİLENMEZ). Ağ hatası
 * ya da migration henüz çalıştırılmamışsa (kolon yok) GÜVENLİ TARAFTA KAL:
 * false döner, yani kilit AKTİF DEĞİLMİŞ gibi davranılır — bu bilinçli bir
 * tercih: bir ağ hatası yüzünden owner'ın kendisi de dahil TÜM siteyi
 * kilitlemek istemeyiz; kilit modu sadece AÇIKÇA true okunduğunda devreye girer.
 */
async function kilitModuAktifMi(env) {
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/site_settings?id=eq.1&select=kilit_modu`, {
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY),
      },
    });
    if (!res.ok) return false;
    const data = await res.json();
    return !!data?.[0]?.kilit_modu;
  } catch (_err) {
    return false;
  }
}

/**
 * Verilen yoldaki dosyanın GERÇEK (UTF-8) içeriğini GitHub'dan okuyup düz
 * metin olarak döner — dosya yoksa (404) veya herhangi bir sebeple
 * okunamazsa null döner (bu durumda çağıran, "dosya henüz yok, yeni
 * oluşturuluyor" varsayar ve sahiplik kontrolünü atlar). SADECE § 4.1'deki
 * editor sahiplik kontrolü için kullanılır — Worker'ın PUT/DELETE'i asıl
 * GitHub'a yönlendirme mantığını (aşağıdaki "5." adım) ETKİLEMEZ, o adım
 * kendi isteğini ayrıca atar.
 */
async function githubDosyaOku(env, yol) {
  try {
    const res = await fetch(
      `${GITHUB_API}/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/contents/${yol
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`,
      {
        headers: {
          Authorization: `token ${env.GITHUB_PAT}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "abdullah-eymen-asru-github-icerik-worker",
        },
        cf: { cacheTtl: 0, cacheEverything: false },
      }
    );
    if (!res.ok) return null;
    const veri = await res.json();
    if (typeof veri.content !== "string") return null;
    // GitHub base64 içeriği 60 karakterde bir satır sonu ekler.
    const temizB64 = veri.content.replace(/\n/g, "");
    // atob + UTF-8 çözümleme — assets/js/github-yonetim.js'teki b64Decode
    // ile AYNI teknik (Worker ortamında da atob global olarak mevcut).
    const binary = atob(temizB64);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8").decode(bytes);
  } catch (_err) {
    return null;
  }
}

/**
 * BUG FİX (migration 0053 4.0/4.1 kontrolleri) — githubDosyaOku() yukarıda
 * "dosya yok" (404) İLE "GitHub'a hiç ulaşılamadı / geçici bir hata oldu"
 * durumlarının İKİSİNDE DE aynı şekilde null döndürüyor; bu iki durum
 * BİRBİRİNDEN TAMAMEN FARKLI anlamlara gelir ve "yazi_ekleme"/
 * "yazi_duzenleme" ayrımını yapan koda göre KRİTİK bir fark yaratır:
 *
 *   - Dosya GERÇEKTEN yoksa (404) -> bu bir "yazi_ekleme" (yeni içerik).
 *   - Dosya VARDIR ama GitHub'a geçici bir ağ/rate-limit hatası yüzünden
 *     ULAŞILAMADIYSA -> bu aslında bir "yazi_duzenleme" (mevcut dosyanın
 *     üzerine yazılıyor) ama githubDosyaOku'nun null dönmesi yüzünden
 *     YANLIŞLIKLA "yazi_ekleme" sayılabilir. Bunun İKİ SONUCU olur:
 *     (a) owner "yazi_ekleme=true, yazi_duzenleme=false" ayarlamışsa,
 *         normalde reddedilmesi gereken bir DÜZENLEME isteği YANLIŞLIKLA
 *         KABUL EDİLİR (yetki atlatma);
 *     (b) 4.1'deki SAHİPLİK kontrolü de aynı mevcutDosyaOn'a bakıyor —
 *         "dosya yok" sanıldığı için sahiplik kontrolü de HİÇ ÇALIŞMAZ,
 *         yani bir editor başkasının yazısının üzerine sahiplik
 *         kontrolünden geçmeden yazabilir.
 *
 * Bu yüzden 4.0/4.1'de artık githubDosyaOku YERİNE bu fonksiyon
 * kullanılıyor: GitHub'a gerçekten ULAŞILAMADIYSA (ağ hatası, 5xx, vb.)
 * HATA FIRLATIR (belirsizlik varken "dosya yok" varsaymak yerine isteği
 * güvenli tarafta - yani reddederek - durdurmak için) — SADECE GitHub
 * kesin ve net bir şekilde 404 dönerse "dosya yok" (null) sonucunu verir.
 * Diğer çağrı noktası (CONFIG_YOLU_SABIT okuması, satır ~1104) bu
 * belirsizlikten ETKİLENMİYOR (orada "yoksa boş string" davranışı zaten
 * doğru ve kasıtlı), o yüzden ORADA hâlâ eski githubDosyaOku kullanılıyor.
 */
async function githubDosyaVarMiKesin(env, yol) {
  const res = await fetch(
    `${GITHUB_API}/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/contents/${yol
      .split("/")
      .map(encodeURIComponent)
      .join("/")}`,
    {
      headers: {
        Authorization: `token ${env.GITHUB_PAT}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "abdullah-eymen-asru-github-icerik-worker",
      },
      cf: { cacheTtl: 0, cacheEverything: false },
    }
  );
  if (res.status === 404) return null; // GERÇEKTEN yok — güvenle "yazi_ekleme" denebilir.
  if (!res.ok) {
    // 404 DIŞINDA bir hata (403 rate limit, 5xx, vb.) — dosyanın var olup
    // olmadığı BELİRSİZ. "Yok" varsaymak (yazi_ekleme'ye düşürmek) yetki
    // atlatmaya açık olduğu için, burada isteği tamamen durduruyoruz.
    throw new Error(`GitHub'a ulaşılamadı (HTTP ${res.status}) — dosyanın var olup olmadığı doğrulanamadı.`);
  }
  const veri = await res.json();
  if (typeof veri.content !== "string") return null;
  const temizB64 = veri.content.replace(/\n/g, "");
  const binary = atob(temizB64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8").decode(bytes);
}

/**
 * Basit front-matter alan okuyucu — assets/js/github-yonetim.js'teki
 * frontMatterOku'nun SADE bir alt kümesi, burada sadece sahiplik kontrolü
 * için gereken birkaç alana (olusturan_id, yazar_id, author) ihtiyaç var.
 */
function frontMatterAlanlariniOku(ham) {
  const eslesme = ham.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  const alanlar = {};
  if (!eslesme) return alanlar;
  eslesme[1].split(/\r?\n/).forEach((satir) => {
    const m = satir.match(/^([a-zA-Z_]+):\s?(.*)$/);
    if (!m) return;
    let deger = m[2].trim();
    if (deger.startsWith('"') && deger.endsWith('"') && deger.length >= 2) {
      deger = deger.slice(1, -1).replace(/\\"/g, '"');
    }
    alanlar[m[1]] = deger;
  });
  return alanlar;
}

/**
 * .gitkeep dosyalarının (front-matter TAŞIMAYAN, düz metin) içeriğinden
 * "olusturan_id" satırını okur — bkz. assets/js/github-yonetim.js
 * gitkeepIcerigiOlustur/gitkeepSahibiId (AYNI format, iki tarafta da
 * bağımsız olarak okunuyor).
 */
function gitkeepSahipIdOku(ham) {
  const m = ham.match(/^olusturan_id:\s*(.+)$/m);
  return m ? m[1].trim() : null;
}

/**
 * BUG FİX (bkz. "site sahibi adına onaysız yayın" raporu): front-matter'daki
 * yazar_id (görünen yazar) bir OWNER'a (Site Sahibi) ya da ADMIN'e aitse ve
 * bu isteği GERÇEKTEN gönderen (userId, giriş yapan kişi) o kişinin
 * KENDİSİ DEĞİLSE, PUT/DELETE burada reddedilir — GitHub'a hiç gidilmez.
 *
 * NEDEN GEREKLİ: "Admin/Site Sahibi adına yayınla (onay gerekir)" onay
 * süreci (migration 0016/0023, taslak_admin_onay_koru tetikleyicisi) SADECE
 * Supabase'teki taslak_icerikler tablosuna yazarken devreye giriyordu. Ama
 * "Doğrudan GitHub'a Aktar ve Yayınla" (Seçenek A) ve Seçenek B'nin GitHub
 * commit adımı Supabase'e HİÇ dokunmadan doğrudan bu Worker'a (dolayısıyla
 * GitHub'a) yazıyordu — yani bir admin, panelde "yazar" olarak Site
 * Sahibi'ni (ya da başka bir admin'i) seçip normal "Yayınla" butonuna
 * bastığında içerik ONAY SÜRECİNE HİÇ GİRMEDEN doğrudan GERÇEKTEN yayına
 * (GitHub'a) alınabiliyordu — panel arayüzünde "Yayında" anahtarı gösteriyor
 * olsa bile fiilen hiçbir onay yoktu. Bu, GERÇEK yetki sınırının (PAT'a tek
 * erişimi olan bu Worker) atlanabildiği anlamına geliyordu.
 *
 * KURAL: sadece bir owner, owner adına (veya herhangi biri adına) doğrudan
 * GitHub'a yazabilir. Bir admin YALNIZCA KENDİ adına doğrudan GitHub'a
 * yazabilir — başka bir admin ya da owner adına yazmak istiyorsa bu Worker
 * bunu reddeder; o talep yalnızca Supabase'teki onay akışından (bkz.
 * taslak_admin_onay_koru + admin_taslak_onayla/sahip_taslak_onayla RPC'leri)
 * geçip onaylandıktan SONRA, onaylanmış içerik "Yayınla" akışıyla GitHub'a
 * taşınabilir; o noktada da yazar_id zaten owner/admin'in kendisi kalır ama
 * gönderen KİŞİ (userId) hedefin kendisi ya da bir owner olmalıdır (aşağıya
 * bkz. — onaylanmış bir taslağı GitHub'a taşımak hedefin ya da owner'ın
 * işidir, bu da doğal olarak aynı kurala uyar).
 */
async function yazarHedefiOwnerVeyaAdminMi(env, yazarId) {
  if (!yazarId) return null;
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${yazarId}&select=role`, {
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY),
      },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.[0]?.role || null;
  } catch (_err) {
    return null;
  }
}

/**
 * migration 0048 (owner'ın panelden — "🔐 Yetki Ayarları" — kod yazmadan
 * rol bazlı özellik erişimi kısıtlayabildiği sistem) için Worker tarafı
 * kapı. public.ozellik_erisimi_var_mi(p_ozellik, p_rol) RPC'sini
 * service_role ile çağırır. Ağ hatası ya da RPC bulunamazsa (ör. migration
 * henüz uygulanmadıysa) GÜVENLİ TARAFTA DEĞİL, ESKİ DAVRANIŞTA kalınır —
 * yani true (izinli) döner: bu fonksiyon SADECE owner'ın AÇIKÇA bir
 * kısıtlama TANIMLADIĞI durumları sıkılaştırmak içindir, veritabanı
 * ulaşılamaz olduğunda mevcut admin/owner işlevselliğini KIRMAMALIDIR
 * (bkz. dosya başındaki "yalnizAdminYolu" kontrolü zaten asıl güvenlik
 * sınırını — rolün admin/owner olup olmadığını — sağlıyor; bu fonksiyon
 * onun ÜZERİNE, isteğe bağlı bir ek kısıt).
 */
async function ozellikErisimVarMi(env, rol, ozellikAnahtari) {
  try {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/ozellik_erisimi_var_mi`, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_ozellik: ozellikAnahtari, p_rol: rol }),
    });
    if (!res.ok) return true; // RPC yoksa/hata verirse eski davranışta kal
    const sonuc = await res.json();
    return sonuc !== false; // sadece açıkça false ise kısıtla
  } catch (_err) {
    return true;
  }
}

/** hedefYol "assets/cv/..." altında bir dosya mı? (bkz. github-yonetim.js
 * cvPdfYukle — CV her zaman bu klasöre yüklenir.) */
function cvYoluMu(hedefYol) {
  return hedefYol === "assets/cv" || hedefYol.startsWith("assets/cv/");
}

/**
 * _config.yml içeriğinden tek satırlık (`anahtar: değer`) bir alanı okur —
 * yalnizAdminYolu bloğunda profile_image/cv_url alanlarından HANGİSİNİN
 * gerçekten değiştiğini tespit etmek için kullanılır (bkz. o bloktaki
 * güvenlik açığı notu). frontMatterAlanlariniOku'dan farklı olarak
 * `---` sınırlayıcı ARAMAZ — _config.yml düz bir YAML dosyası, front-matter
 * bloğu değil.
 */
function configAlaniniOku(icerik, anahtar) {
  const m = icerik.match(new RegExp(`^${anahtar}:\\s*(.*)$`, "m"));
  if (!m) return null;
  let deger = m[1].trim();
  if (deger.startsWith('"') && deger.endsWith('"') && deger.length >= 2) {
    deger = deger.slice(1, -1).replace(/\\"/g, '"');
  }
  return deger;
}

/**
 * _config.yml içinden ÇOK SATIRLI bir YAML bloğunu (ör. "social:" — bkz.
 * github-yonetim.js SOCIAL_BLOK_REGEX ile AYNI desen) HAM METİN olarak
 * çıkarır — configAlaniniOku'nun tersine tek bir değer değil, "anahtar:"
 * satırından bir SONRAKİ girintisiz satıra kadar olan TÜM gövdeyi döner.
 * Bu fonksiyon bloğu ayrıştırmaz (parse etmez), sadece HAM METNİ verir —
 * amaç TEK bir şey: eski/yeni içerik için bu ham metni karşılaştırıp
 * "bu blok gerçekten değişti mi?" sorusuna cevap vermek (bkz. aşağıdaki
 * "_config.yml" dalındaki "social" kontrolü). Bloğun içeriğini ANLAMAMIZA
 * gerek yok, sadece bayt bazında aynı mı farklı mı olduğunu bilmemiz
 * yeterli — bu yüzden github-yonetim.js'teki tam ayrıştırma mantığını
 * (key/label/url çıkarma) burada TEKRARLAMIYORUZ, gereksiz karmaşıklık
 * ve iki dosya arasında ayrışma (drift) riski olurdu.
 */
function configBlokunuOku(icerik, anahtar) {
  const m = icerik.match(new RegExp(`^${anahtar}:[ \\t]*\\r?\\n((?:[ \\t]+.*(?:\\r?\\n|$))*)`, "m"));
  return m ? m[0] : null;
}

/**
 * Mevcut bir dosyanın front-matter'ı, kendisini düzenlemeye/silmeye
 * çalışan editor'e mi ait? Önce (varsa) GÜVENİLİR yazar_id alanı karşılaştırılır.
 * yazar_id hiç yoksa (bu alan eklenmeden ÖNCE yazılmış, çok eski bir dosya)
 * isim/e-posta eşleşmesine düşülür — bu SADECE editor'ün KENDİ eski
 * içeriğini erişilemez hâle getirmemek içindir, güvenlik AÇISINDAN daha
 * zayıf bir kontroldür ama front-matter'daki "author" alanı zaten panel
 * tarafından dolduruluyor olduğundan (editor kendi adı dışında bir şey
 * yazamaz, bkz. wireYazarAlani) pratikte güvenilirdir.
 */
function editorSahibiMi(frontMatterAlanlari, userId, kullaniciAdi, kullaniciEmail) {
  // ÖNCELİK: olusturan_id — içeriği GERÇEKTEN oluşturan kişinin id'si.
  // "Admin adına yayınla" akışında yazar_id (görünen yazar) hedef admin'i
  // taşır, GERÇEK oluşturan (editor) DEĞİL — bu yüzden sahiplik/düzenleme
  // hakkı önce buna bakmalı (bkz. github-yonetim.js icerikKendisineMiAit
  // ve dosyaIcerigiOlustur). Bu alan hiç yoksa (bu değişiklikten önce
  // yazılmış eski dosyalar) yazar_id'ye düşülür.
  if (frontMatterAlanlari.olusturan_id) return frontMatterAlanlari.olusturan_id === userId;
  if (frontMatterAlanlari.yazar_id) return frontMatterAlanlari.yazar_id === userId;
  const yazar = (frontMatterAlanlari.author || "").trim().toLocaleLowerCase("tr");
  if (!yazar) return false;
  const adaylar = [kullaniciAdi, kullaniciEmail]
    .filter(Boolean)
    .map((s) => s.trim().toLocaleLowerCase("tr"));
  return adaylar.includes(yazar);
}

/**
 * TUR 16 — ROL HİYERARŞİSİ (güvenlik): bir kullanıcı, KENDİ yazısı dışında, yetki sırası kendisine EŞİT ya da ÜST olan birinin
 * (oluşturan veya görünen yazar) içeriğini düzenleyemez/silemez. Sıra: owner > admin > manager > editor > special_user > user.
 * Örnek: admin başka bir admin'in ya da Site Sahibi'nin yazısına, manager bir admin'in/owner'ın yazısına dokunamaz.
 * Hesabı silinmiş/bulunamayan yazar kısıt oluşturmaz. owner bu kontrole hiç girmez.
 */
const ROL_SIRASI = { owner: 5, admin: 4, manager: 3, editor: 2, special_user: 1, user: 0 };
async function hiyerarsiIzinVerirMi(env, rol, userId, frontMatterAlanlari) {
  const adaylar = new Set([frontMatterAlanlari.olusturan_id, frontMatterAlanlari.yazar_id].filter(Boolean));
  for (const id of adaylar) {
    if (id === userId) continue;
    const hedefRol = await yazarHedefiOwnerVeyaAdminMi(env, id);
    if (!hedefRol) continue;
    if ((ROL_SIRASI[hedefRol] ?? 0) >= (ROL_SIRASI[rol] ?? 0)) return false;
  }
  return true;
}

/**
 * MİGRATION 0028 § C ("admin olan kişi owner adına içerik yayınlayınca ya
 * da diğer herhangi bir admin adına içerik talebinde bulununca diğer
 * hiçbir admin bu yazıları düzenleme/silme/yayınlama haklarına sahip
 * olmasın"): bir admin (owner DEĞİL — owner bu kontrole hiç girmez, bkz.
 * çağıran yer), _posts//_projects altında MEVCUT bir dosyayı (PUT/DELETE)
 * değiştirmeye çalışıyorsa ve o dosya "admin adına" ya da "Site Sahibi
 * adına" yayınlanmış bir içerikse, SADECE içeriği GERÇEKTEN oluşturan kişi
 * (olusturan_id) ya da içeriğin adına yazıldığı hedef kişinin (yazar_id)
 * kendisi bu dosyayı düzenleyebilir/silebilir.
 *
 * TESPİT YÖNTEMİ: front-matter'da ayrıca "admin_adina_talep"/
 * "sahip_adina_talep" bayrağı TUTULMUYOR (bunlar sadece Supabase
 * taslak_icerikler tablosunda var, bkz. dosyaIcerigiOlustur içindeki not) —
 * ama "admin adına DEĞİLSE (normal durum) olusturan_id HER ZAMAN yazar_id
 * ile aynıdır" kuralı (bkz. assets/js/github-yonetim.js dosyaIcerigiOlustur
 * yorumu) güvenilir bir dolaylı sinyal sağlıyor: olusturan_id !== yazar_id
 * İSE bu içerik birinin (editor/manager/başka bir admin) BAŞKA birinin
 * (hedef admin/owner) adına yayınladığı içeriktir. Bu durumda olmayan
 * (normal, kendi adına yazılmış) içerikte davranış HİÇ DEĞİŞMEZ — herhangi
 * bir admin eskisi gibi düzenleyip silebilir.
 *
 * Bu, Supabase tarafındaki AYNI korumanın (migration 0028 § C,
 * _taslak_admin_erisimi_var_mi + taslak_update_own_or_admin/
 * taslak_delete_own_or_admin RLS politikaları) GitHub'a ZATEN commit
 * edilmiş dosyalar için sunucu taraflı karşılığıdır — o politikalar sadece
 * taslak_icerikler tablosuna uygulanır, bu tabloya hiç uğramayan (Seçenek
 * A ile doğrudan commit edilmiş ya da onaylanıp GitHub'a taşınmış) dosyalar
 * için tek gerçek sınır burasıdır.
 */
function adminBuIcerigeErisebilirMi(frontMatterAlanlari, userId) {
  const olusturanId = frontMatterAlanlari.olusturan_id || null;
  const yazarId = frontMatterAlanlari.yazar_id || null;
  // Alanlardan biri eksikse (çok eski dosya) ya da ikisi eşitse (normal,
  // "admin adına" OLMAYAN durum) hiçbir kısıt yok.
  if (!olusturanId || !yazarId || olusturanId === yazarId) return true;
  return userId === olusturanId || userId === yazarId;
}

/**
 * TEK İSTEKLİ PANEL BAŞLANGIÇ UÇ NOKTASI — GET /panel-init
 * -----------------------------------------------------------------------
 * NEDEN (client tarafı): Panel (assets/js/github-yonetim/github-yonetim.js)
 * açılışta ayrı ayrı "bağlantı testi", "klasör listesi", "her klasörün
 * içeriği", "her yazının/projenin front-matter'ı", "profil fotoğrafı
 * durumu" için GitHub Contents API'sine DÜZİNELERCE ayrı istek atıyordu —
 * bunların HER BİRİ bu Worker'a ayrı bir client isteği demekti, yani
 * Cloudflare Workers'ın günlük istek kotasını (Free plan: 100.000/gün)
 * sayfa her açıldığında/yenilendiğinde hızla tüketiyordu. Bu uç nokta aynı
 * veriyi TEK bir client isteğinde toplar — client artık sayfa açılışında
 * SADECE bu uç noktayı çağırıyor (bkz. github-yonetim.js panelVerisiniYukle),
 * Worker kota tüketimi kullanıcı başına, sayfa/yenileme başına 1 isteğe iner.
 *
 * NEDEN (GitHub tarafı — GIT TREES API'YE GEÇİŞ): Worker'ın kendisi de
 * kotasız DEĞİL — bu istek içinde GitHub'a attığı alt-istekler GitHub'ın
 * KENDİ hız sınırlarına (özellikle Secondary Rate Limit'e) tabi. Eski
 * sürüm burada "_posts"/"_projects" kökünü, sonra HER alt klasörü (yıl
 * klasörleri vb.), sonra da HER TEK .md dosyasının içeriğini AYRI birer
 * `/contents/...` isteğiyle okuyordu — içerik sayısı arttıkça bu, tek bir
 * panel açılışında onlarca-yüzlerce paralel GitHub isteğine dönüşüyordu.
 * Artık bunun yerine tüm repo ağacı TEK bir istekle çekiliyor:
 *   GET /repos/{owner}/{repo}/git/trees/{branch}?recursive=1
 * Bu uç nokta, verilen dal (branch) üzerindeki TÜM dosya/klasör yollarını
 * (ve blob'lar için `sha`/`size`'ı) TEK bir yanıtta, git'in kendi iç ağaç
 * yapısından (recursive=1 ile alt klasörler DAHİL) döner. `_posts`/
 * `_projects` altındaki `.md` yollarını bu ağaçtan FİLTRELEYEREK hem
 * "klasör listesi" hem "içerik listesi" (path/ad/sha/tip/yıl/boyut) HİÇ
 * EK GitHub isteği ATMADAN çıkarılıyor — GitHub'a giden istek sayısı,
 * içerik sayısından BAĞIMSIZ, sabit (repo bilgisi + ağaç + sadece
 * gerçekten BOŞ klasörlerin .gitkeep sahibi + admin'de config/profil foto)
 * kalıyor. Böylece Secondary Rate Limit riski içerik sayısı büyüdükçe
 * ARTMIYOR.
 *
 * ÖNEMLİ — İÇERİK (content) ARTIK BURADA YOK: Bu uç nokta artık dosyaların
 * GERÇEK içeriğini (front-matter/gövde) döndürmüyor, SADECE hafif bir
 * envanter (path, name, sha, tip, yil, boyut) veriyor. Tam dosya içeriği,
 * client'ta SADECE gerçekten gerekli olduğunda (listede görünür bir
 * sayfadaki kartları zenginleştirmek ya da "Düzenle" ile açmak için)
 * mevcut `/contents/<path>` uç noktasıyla TEK dosyalık okunuyor — bkz.
 * github-yonetim.js icerikOzetleriniCikar/icerikIcerigiZenginlestir ve
 * icerikDuzenlemeyeYukle. Bu, hem GitHub isteklerini hem Worker/GitHub
 * yanıt gövdesinin boyutunu (yüzlerce dosyanın base64 içeriğini taşımak
 * yerine sadece birkaç KB'lık bir liste) büyük ölçüde azaltıyor.
 *
 * GÜVENLİK: Bu uç nokta da diğerleri gibi kimlik+rol kontrolünden SONRA
 * çalışır (çağıran fetch() içindeki 1-3. adımlar). assets//_config.yml
 * (profil fotoğrafı + site yapılandırması) SADECE admin'e döner — editor/
 * manager için `config` ve `profilFoto` alanları hep `null`'dur, tıpkı bu
 * yolların /contents/ uç noktasında admin dışına tamamen kapalı olması
 * gibi (bkz. yukarıdaki "yalnizAdminYolu" kontrolü) — sadece burada SUNUCU
 * o veriyi hiç ÇEKMEDİĞİ için (client'a hiç gitmediği için) aynı sınır
 * korunmuş oluyor. Ağaç filtrelemesi de AYNI kural setine (`_posts`/
 * `_projects`) uygulanıyor; başka HİÇBİR yol client'a sızmıyor.
 */
async function panelBaslangicVerisiGetir(env, branch, rol) {
  const ghBasligi = {
    Authorization: `token ${env.GITHUB_PAT}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "abdullah-eymen-asru-github-icerik-worker",
  };
  const cfSecenek = { cf: { cacheTtl: 0, cacheEverything: false } };
  const ghYolu = (yol, q = "") =>
    `${GITHUB_API}/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}${yol}${q}`;
  /** GET atar; 404'ü de "hata değil, veri yok" (data: null) olarak döner —
   * tek bir eksik dosya/klasör TÜM toplu isteği çökertmesin diye. */
  const ghAl = async (yol) => {
    try {
      const q = branch ? `?ref=${encodeURIComponent(branch)}` : "";
      const res = await fetch(ghYolu(yol, q), { headers: ghBasligi, ...cfSecenek });
      if (res.status === 404) return null;
      if (!res.ok) return null;
      return await res.json();
    } catch (_err) {
      return null;
    }
  };
  const yolKodla = (yol) => yol.split("/").map(encodeURIComponent).join("/");

  // 1) Repo bilgisi — hem client'a dönen `repo` alanı için hem de (branch
  //    parametresi boşsa) ağaç isteğinde kullanılacak varsayılan dalı
  //    öğrenmek için gerekli, bu yüzden ağaçtan ÖNCE, tek başına çekiliyor.
  const repo = await ghAl("");
  const agacDali = branch || repo?.default_branch || "";

  // 2) TEK istek: reponun TÜM ağacı (recursive=1) — bkz. dosya başı GIT
  //    TREES API notu. `agac` boş kalırsa (istek başarısızsa ya da dal
  //    bulunamadıysa) aşağıdaki filtrelemeler doğal olarak boş liste
  //    üretir, panel çöküp kalmak yerine "içerik yok" gösterir.
  let agac = [];
  let agacKesildi = false;
  if (agacDali) {
    try {
      const res = await fetch(
        ghYolu(`/git/trees/${encodeURIComponent(agacDali)}`, "?recursive=1"),
        { headers: ghBasligi, ...cfSecenek }
      );
      if (res.ok) {
        const veri = await res.json();
        agac = Array.isArray(veri.tree) ? veri.tree : [];
        // GitHub çok büyük ağaçlarda (bu depo ölçeğinde pratikte
        // beklenmez) sonucu kesip `truncated:true` döner — bu durumda
        // client'ı uyarabilmek için bayrağı taşıyoruz, istek yine de
        // (eksik de olsa) kullanılabilir kalır.
        agacKesildi = veri.truncated === true;
      }
    } catch (_err) {
      // agac boş kalır — koleksiyonlar aşağıda doğal olarak {klasorler:[],dosyalar:[]} döner.
    }
  }

  /** Verilen kök koleksiyonu ("_posts" ya da "_projects") için, HİÇBİR EK
   * GitHub isteği ATMADAN, yukarıda tek seferde çekilmiş `agac`'tan:
   *  - klasör listesini (ad, yol, doğrudan içindeki .md sayısı),
   *  - hafif dosya listesini (path, name, sha, tip, yil, boyut — İÇERİK
   *    YOK, bkz. dosya başı notu)
   * çıkarır. Eski sürümdeki gibi yalnızca TEK seviye alt klasör (ör. yıl
   * klasörü) varsayımı korunuyor — daha derin iç içe klasörler kök
   * koleksiyon dosyası olarak sayılmaz (eski davranışla AYNI).
   */
  const koleksiyonuAgactanCikar = (kokKlasor) => {
    const onEk = kokKlasor + "/";
    const girdiler = agac.filter((g) => g.path === kokKlasor || g.path.startsWith(onEk));
    const mdDosyalari = girdiler.filter((g) => g.type === "blob" && g.path.endsWith(".md"));

    const altKlasorAdlari = new Set();
    mdDosyalari.forEach((g) => {
      const parcalar = g.path.slice(onEk.length).split("/");
      if (parcalar.length >= 2) altKlasorAdlari.add(parcalar[0]);
    });

    const dosyalar = mdDosyalari.map((g) => {
      const goreli = g.path.slice(onEk.length);
      const parcalar = goreli.split("/");
      const name = parcalar[parcalar.length - 1];
      const tarihEslesme = name.match(/^(\d{4})-\d{2}-\d{2}-/);
      const yil = tarihEslesme ? tarihEslesme[1] : /^\d{4}$/.test(parcalar[0] || "") ? parcalar[0] : null;
      return {
        path: g.path,
        name,
        sha: g.sha,
        boyut: typeof g.size === "number" ? g.size : null,
        yil,
        tip: kokKlasor === "_posts" ? "blog" : "proje",
      };
    });

    const klasorler = [...altKlasorAdlari].map((ad) => {
      const klasorOnEk = onEk + ad + "/";
      const dosyaSayisi = mdDosyalari.filter(
        (g) => g.path.startsWith(klasorOnEk) && !g.path.slice(klasorOnEk.length).includes("/")
      ).length;
      return { name: ad, path: kokKlasor + "/" + ad, dosyaSayisi, sahipId: null, _bosMu: dosyaSayisi === 0 };
    });

    return { klasorler, dosyalar };
  };

  const posts = koleksiyonuAgactanCikar("_posts");
  const projects = koleksiyonuAgactanCikar("_projects");

  // Sadece GERÇEKTEN boş klasörler için .gitkeep içeriğini ayrıca oku (kim
  // oluşturmuş — editor'ün kendi silme yetkisi için, bkz. dosya başı ve
  // gitkeepSahipIdOku). Bu, ağaçtaki bir .gitkeep girdisinden SADECE `sha`
  // gelir, İÇERİK gelmez — bu yüzden az sayıdaki boş klasör için (genelde
  // 0-birkaç tane) hâlâ ayrı birer istek gerekiyor, ama bu artık İÇERİK
  // SAYISINDAN bağımsız, sabit ve küçük bir maliyet.
  const bosKlasorler = [...posts.klasorler, ...projects.klasorler].filter((k) => k._bosMu);
  const gitkeepIcerikleri = await Promise.all(bosKlasorler.map((k) => ghAl(`/contents/${yolKodla(k.path)}/.gitkeep`)));
  bosKlasorler.forEach((k, i) => {
    const veri = gitkeepIcerikleri[i];
    if (veri && typeof veri.content === "string") {
      k.sahipId = gitkeepSahipIdOku(atob(veri.content.replace(/\n/g, "")));
    }
  });
  [...posts.klasorler, ...projects.klasorler].forEach((k) => delete k._bosMu);

  // assets/ ve _config.yml SADECE admin/owner'a — bkz. dosya başı GÜVENLİK
  // notu. owner (Site Sahibi, migration 0021) admin'in tüm yetkilerini
  // kapsar — BUG FİX: burada owner unutulmuştu, sadece "admin" kontrol
  // ediliyordu.
  let config = null;
  let profilFoto = null;
  if (rol === "admin" || rol === "owner") {
    const configVerisi = await ghAl(`/contents/${CONFIG_YOLU_SABIT}`);
    if (configVerisi && typeof configVerisi.content === "string") {
      config = { path: CONFIG_YOLU_SABIT, sha: configVerisi.sha, content: configVerisi.content };
      const configIcerik = new TextDecoder("utf-8").decode(
        Uint8Array.from(atob(configVerisi.content.replace(/\n/g, "")), (c) => c.charCodeAt(0))
      );
      const eslesme = configIcerik.match(PROFIL_IMAGE_SATIR_REGEX_WORKER);
      let yol = null;
      if (eslesme) {
        const deger = (eslesme[1] || "").trim().replace(/^["']|["']$/g, "").trim();
        if (deger) yol = deger.replace(/^\/+/, "");
      }
      if (yol) {
        const fotoVerisi = await ghAl(`/contents/${yolKodla(yol)}`);
        profilFoto = fotoVerisi
          ? { path: yol, sha: fotoVerisi.sha, content: fotoVerisi.content, download_url: fotoVerisi.download_url || null }
          : { path: yol, sha: null, content: null, download_url: null };
      }
    }
  }

  return {
    repo: repo ? { full_name: repo.full_name, default_branch: repo.default_branch, permissions: repo.permissions } : null,
    config,
    profilFoto,
    koleksiyonlar: { _posts: posts, _projects: projects },
    agacKesildi,
  };
}

// github-yonetim.js'teki PROFIL_IMAGE_SATIR_REGEX ile AYNI — sadece _config.yml
// içindeki profile_image satırını bulmak için, panelBaslangicVerisiGetir'de kullanılır.
const PROFIL_IMAGE_SATIR_REGEX_WORKER = /^profile_image:[ \t]*("[^"]*"|'[^']*'|[^#\r\n]*?)?[ \t]*(#.*)?$/m;
const CONFIG_YOLU_SABIT = "_config.yml";

/* 2FA sunucuda da zorunlu: doğrulanmış uygulaması olan hesap, kodu girmeden (AAL2 olmadan) işlem yapamaz.
   Jeton bu çağrıdan önce Supabase Auth'a doğrulatılmıştır; burada yalnızca içindeki "aal" alanı okunur. */
function aal2Eksik(kullanici, jeton) {
  if (!(kullanici?.factors || []).some((f) => f.status === "verified")) return false;
  try { return JSON.parse(atob(String(jeton).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal !== "aal2"; } catch { return true; }
}

const ASIL_ISLEYICI = {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || request.headers.get("Referer") || "";

    // 1. Domain / Referer Kısıtlaması (İzin verilen Origin'ler) — r2_storage_worker
    //    ile AYNI liste, bu proje her iki adresten de (GitHub Pages + Cloudflare
    //    Pages) yayında olduğu için.
    const allowedOrigins = [
      "https://abdullah-eymen-asru.github.io",
      "https://abdullah-eymen-asru.pages.dev",
      "http://localhost:4000",
      "http://127.0.0.1:5500",
    ];

    // GÜVENLİK DÜZELTMESİ — r2_storage_worker/worker.js'teki AYNI kontrolle
    // birebir aynı iki açığı taşıyordu: `startsWith` bir ÖNEK eşleşmesi
    // olduğu için "https://abdullah-eymen-asru.github.io.evil.com" gibi bir
    // origin'i de kabul ediyordu, `.includes(".pages.dev")` ise Cloudflare
    // Pages herkese açık bir servis olduğundan saldırganın kendi
    // "*.pages.dev" sitesini bu kontrolden geçirmesine izin veriyordu. Bu
    // Worker GET/PUT/DELETE ile GERÇEK GitHub içerik yazma/silme yetkisi
    // verdiği için (r2 worker'dan bile daha hassas) burada TAM (===)
    // eşleşme şart. Ayrıntılı gerekçe için bkz. r2_storage_worker/worker.js.
    const isAllowedOrigin = allowedOrigins.includes(origin);
    const corsOrigin = isAllowedOrigin ? origin : "https://abdullah-eymen-asru.github.io";

    const corsHeaders = {
      "Access-Control-Allow-Origin": corsOrigin,
      "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      Vary: "Origin",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    const jsonHata = (mesaj, status) =>
      new Response(JSON.stringify({ message: mesaj }), {
        status,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });

    if (!["GET", "PUT", "DELETE"].includes(request.method)) {
      return jsonHata("Sadece GET, PUT, DELETE destekleniyor.", 405);
    }

    if (!isAllowedOrigin && origin !== "") {
      // NOT (hata ayıklama kolaylığı): bkz. r2_storage_worker'daki aynı notun
      // GEREKÇESİ — mesaja hangi origin/referer'ın reddedildiğini de ekliyoruz.
      return new Response(
        JSON.stringify({ message: "Erişim reddedildi: Yetkisiz Origin.", alinanOriginVeyaReferer: origin }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 2. Supabase JWT Doğrulaması (Kullanıcı Girişi Kontrolü) — r2_storage_worker
    //    ile AYNI teknik: Supabase Auth API'sine token'ı gönderip kimliği
    //    doğruluyoruz (service_role anahtarını `apikey` olarak kullanmak,
    //    projede zaten "disable signup"/rate-limit gibi anon-key kısıtlarını
    //    atlamak için r2_storage_worker'da da aynı şekilde tercih edilmiş).
    const authHeader = request.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonHata("Bu işlem için giriş yapmalısın.", 401);
    }
    const token = authHeader.split(" ")[1];
    let userId = null;

    try {
      const userRes = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
        headers: { Authorization: `Bearer ${token}`, apikey: env.SUPABASE_SERVICE_ROLE_KEY },
      });
      if (!userRes.ok) throw new Error("Geçersiz veya süresi dolmuş oturum.");
      const userData = await userRes.json();
      if (aal2Eksik(userData, token)) return jsonHata("İki aşamalı doğrulama kodunu girerek oturumu tamamla.", 403);
      userId = userData.id;
    } catch (err) {
      console.error("Oturum doğrulama hatası:", err);
      return jsonHata("Oturum doğrulanamadı. Lütfen yeniden giriş yapın.", 401);
    }

    // 3. ROL KONTROLÜ — panel/admin.md'deki requireAuth kurallarının AYNISI,
    //    burada sunucu tarafında (bkz. dosya başındaki mimari notu).
    //    full_name/email de burada okunuyor — SADECE § 4.1'deki "editor
    //    sahiplik kontrolü" için (front-matter'da yazar_id bulunmayan ÇOK
    //    ESKİ dosyalarda isimle eşleştirme yapabilmek adına, bkz. orada).
    let rol = null;
    let kullaniciAdi = null;
    let kullaniciEmail = null;
    let askidaMi = false;
    try {
      const profilRes = await fetch(
        `${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}&select=role,full_name,email,is_suspended`,
        {
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY),
          },
        }
      );
      const profilData = profilRes.ok ? await profilRes.json() : [];
      rol = profilData?.[0]?.role || null;
      kullaniciAdi = profilData?.[0]?.full_name || null;
      kullaniciEmail = profilData?.[0]?.email || null;
      askidaMi = !!profilData?.[0]?.is_suspended;
    } catch (_err) {
      return jsonHata("Rol bilgisi okunamadı.", 500);
    }

    // GÜVENLİK AÇIĞI DÜZELTMESİ (kritik): bu kontrol ÖNCEDEN yoktu.
    // migration 0021 § 2, is_admin()'i (ve ona bağlı TÜM RLS/RPC'leri)
    // "askıya alınan admin ANINDA yetkisiz kalsın" garantisiyle tek bir
    // yerde tanımlıyor — ama bu Worker Supabase RLS'i hiç kullanmıyor,
    // kendi role='admin'/'editor'/'manager'/'owner' kontrolünü doğrudan
    // service_role ile yapıyor, yani is_suspended'a hiç bakmıyordu. Sonuç:
    // askıya alınmış bir admin, panel içindeki her yerde (RLS sayesinde)
    // yetkisiz kalırken, bu Worker'a DOĞRUDAN istek atarak (panel hâlâ
    // eski JWT'siyle) blog/proje içeriğini yazmaya/silmeye/yönetmeye devam
    // edebiliyordu — migration 0021'in "askıya almak TÜM admin yetkili
    // noktaları anında kapatır" garantisini bu TEK Worker baştan aşıyordu.
    if (await rolKilitliMi(env, rol)) {
      return jsonHata("Sistem kilitli: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", 403);
    }
    if (askidaMi && rol === "admin") {
      return jsonHata("Hesabın askıya alındı, bu işlemi yapamazsın.", 403);
    }

    // BUG FİX: 'owner' (Site Sahibi, migration 0021) burada eksikti — owner
    // panelin dışından bu Worker'a doğrudan istek attığında (her PUT/DELETE/
    // GET burada geçer) "Bu işlem için yetkin yok" hatası alıyordu, çünkü bu
    // kontrol Supabase RLS'den TAMAMEN bağımsız, Worker'ın kendi rol listesi.
    const icerikYoneticisiMi = rol === "editor" || rol === "manager" || rol === "admin" || rol === "owner";
    if (!icerikYoneticisiMi) {
      return jsonHata("Bu işlem için yetkin yok.", 403);
    }

    // 3.4 KİLİT MODU (Panic Button, migration 0052) — owner DIŞINDA hiçbir
    //     rolün YAZMA (PUT/DELETE) yapmasına izin verilmez. Sadece bu ikisini
    //     durduruyoruz; GET (panelin açılıp içeriğin görüntülenmesi) her
    //     zaman çalışmaya devam eder, böylece kilit modundayken bile owner
    //     dışındaki kullanıcılar en azından mevcut durumu görebilir, sadece
    //     değiştiremez. owner bu kontrole hiç girmez (aşağıdaki koşulun
    //     dışında kalır) — bir hesap ele geçirme şüphesinde owner kilidi
    //     kendisi açtığı için, kendi erişimini kesmemesi gerekir.
    if (rol !== "owner" && (request.method === "PUT" || request.method === "DELETE")) {
      if (await kilitModuAktifMi(env)) {
        const kilitMesaji =
          "Site şu anda kilit modunda — Site Sahibi (owner) dışında kimse içerik ekleyemez/düzenleyemez/silemez. Bu geçicidir, Site Sahibi kilidi kaldırana kadar sürer.";
        await denetimKaydiYaz(env, {
          userId,
          istek: request,
          kullaniciEmail,
          rol,
          yontem: request.method,
          hedefYol: new URL(request.url).pathname,
          sonuc: "reddedildi",
          retNedeni: kilitMesaji,
        });
        return jsonHata(kilitMesaji, 503);
      }
    }

    // 3.5 TEK İSTEKLİ TOPLU UÇ NOKTA — bkz. panelBaslangicVerisiGetir başındaki
    //     mimari notu. Diğer /contents/... akışından TAMAMEN ayrı: GitHub'a
    //     kendi içinde birden çok paralel istek atıp SONUCU TEK bir JSON'da
    //     birleştirerek döner, böylece client sayfa açılışında/yenilemede bu
    //     Worker'a sadece BİR istek atmış olur.
    const urlOnKontrol = new URL(request.url);
    if (urlOnKontrol.pathname === "/panel-init") {
      if (request.method !== "GET") return jsonHata("Bu uç nokta sadece GET destekler.", 405);
      try {
        const branch = urlOnKontrol.searchParams.get("ref") || "";
        const veri = await panelBaslangicVerisiGetir(env, branch, rol);
        return new Response(JSON.stringify(veri), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      } catch (err) {
        console.error("Panel verisi hatası:", err);
        return jsonHata("Panel verisi alınamadı. Lütfen tekrar deneyin.", 502);
      }
    }

    // 4. YOL (PATH) KISITLARI — bkz. dosya başındaki mimari notu. `path`,
    //    client'ın `ghRequest(path, ...)` çağrısında verdiği DEĞERİN AYNISI
    //    (URL'nin pathname + search kısmı).
    const url = new URL(request.url);
    const path = url.pathname + url.search;
    let hedefUrl;

    if (url.pathname === "/" || url.pathname === "") {
      // Bağlantı testi / repo bilgisi (bkz. wireBaglantiDogrula) — sadece
      // GET, herhangi bir dosya içeriği döndürmediği için tüm içerik
      // yöneticisi rollerine (editor/manager/admin) açık.
      if (request.method !== "GET") return jsonHata("Bu uç nokta sadece GET destekler.", 405);
      hedefUrl = `${GITHUB_API}/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}`;
    } else if (url.pathname.startsWith("/contents/")) {
      const hedefYol = decodeURIComponent(url.pathname.slice("/contents/".length));

      if (hedefYol.includes("..")) {
        return jsonHata("Geçersiz yol.", 400);
      }

      // NOT: "_posts"/"_projects" KÖK klasörünün KENDİSİ de listelenebiliyor
      // olmalı (ör. klasorListesiYukle() -> ghGetContents("_posts")) — bu
      // durumda hedefYol'un SONUNDA "/" yok, sadece "_posts/2026" gibi ALT
      // yollarda var. Sadece startsWith("_posts/") kontrolü kök klasörün
      // TAM ADINI (trailing slash'sız) reddediyordu, bu da "Klasörler" ve
      // "Mevcut İçerikler" listelerinin sessizce boş görünmesine yol
      // açıyordu (client'taki .catch(() => []) hatayı yutuyor) — düzeltildi.
      const icerikYolu =
        hedefYol === "_posts" ||
        hedefYol.startsWith("_posts/") ||
        hedefYol === "_projects" ||
        hedefYol.startsWith("_projects/");
      // "Hakkımda" içeriği (anasayfadaki İngilizce/Türkçe hakkımda kutusu +
      // isim/unvan başlığı) — sadece bu iki dosyaya izin verilir, TÜM
      // _includes/ klasörüne değil (diğer include'lar şablon/mantık
      // dosyalarıdır, panelden düzenlenmesi amaçlanmaz). SADECE admin/owner
      // (bkz. github-yonetim.js wireHakkimda — aynı kural client tarafında
      // da ön kontrol olarak var, asıl sınır burası).
      const hakkimdaYolu = hedefYol === "_includes/hakkimda-icerik.md" || hedefYol === "_includes/hakkimda-kutusu.md";
      // NOT — CV özelliği (bkz. github-yonetim.js wireCv): CV dosyası
      // GitHub'a yüklenirse "assets/cv/..." altına gider (zaten aşağıdaki
      // "assets/" kuralıyla kapsanır), CV'nin linki ise "_config.yml" içindeki
      // "cv_url" alanında tutulur (zaten aşağıdaki "_config.yml" kuralıyla
      // kapsanır) — bu ikisi için AYRICA bir yol izni eklemeye gerek YOK.
      // Sosyal/akademik bağlantılar _config.yml'den buraya taşındı (config şişmesin diye) — "baglanti_yonetimi" özelliğine bağlı, admin/owner.
      const sosyalYolu = hedefYol === "_data/sosyal.yml";
      const yalnizAdminYolu =
        hedefYol === "assets" ||
        hedefYol.startsWith("assets/") ||
        hedefYol === "_config.yml" ||
        sosyalYolu ||
        hakkimdaYolu;
      // PROFİL SEKMESİ (migration 0193): herkese açık belge/bağlantı verisi _data/profil/*.json içinde durur.
      // Yalnızca Site Sahibi; Yönetici ise yalnızca Yetki Ayarları › "profil_belgeler" sürgüsü AÇIKSA (varsayılan KAPALI, fail-closed).
      // GİZLİ kayıtlar hiçbir koşulda bu yola yazılmaz (yalnızca Supabase'te durur) — bu Worker onları hiç görmez.
      const profilYolu = hedefYol === "_data/profil" || hedefYol.startsWith("_data/profil/");

      if (icerikYolu) {
        // editor/manager/admin — zaten icerikYoneticisiMi ile yukarıda kontrol edildi.
        //
        // 4.0) YAZI EKLEME/DÜZENLEME/SİLME + KLASÖR YÖNETİMİ YETKİ AYARLARI
        //      (migration 0053) — owner panelden ("🔐 Yetki Ayarları"
        //      sekmesi) bir rolün _posts/_projects üzerindeki YENİ YAZI
        //      EKLEME, MEVCUT YAZI DÜZENLEME, SİLME ve (AYRICA) BOŞ KLASÖR
        //      OLUŞTURMA/SİLME yetkilerini birbirinden BAĞIMSIZ olarak
        //      kapatabilir (ör. "editor düzenleyebilsin ama SİLEMESİN", ya
        //      da "editor yazı ekleyebilsin ama yeni klasör AÇAMASIN").
        //      Bu kontrol aşağıdaki 4.1 SAHİPLİK kontrolünden ÖNCE çalışır —
        //      yani bir rolün bu özelliği tamamen kapalıysa, sahiplik hiç
        //      önemli değildir (kendi yazısı/klasörü olsa bile giremez).
        //      owner bu bloğa hiç girmez (aşağıdaki "rol !== 'owner'"
        //      koşulu), her zaman kısıtsızdır.
        //
        //      GET isteklerine (panelin içerik listelemesi/okuması)
        //      UYGULANMAZ — sadece PUT (ekleme/düzenleme) ve DELETE (silme)
        //      için.
        //
        //      .GITKEEP DOSYALARI (klasör oluşturma/silme) — bu migration
        //      İLK yazıldığında bilerek KAPSAM DIŞI bırakılmıştı ("editor'ın
        //      organizasyon amaçlı boş klasör açıp kapatması ayrı bir
        //      haktır" notuyla). Artık AYRI bir "klasor_yonetimi" anahtarıyla
        //      kapsama dahil edildi — çünkü owner'ın "editor'lar yeni yazı
        //      ekleyebilsin ama site yapısını (klasör ağacını) DEĞİŞTİREMESİN"
        //      diyebilmesi de makul bir ihtiyaç. Not: "Klasörü Yeniden
        //      Adlandır" özelliği içeride hem .gitkeep hem GERÇEK yazı/proje
        //      dosyalarını taşıdığı için, o işlem sırasında GERÇEK dosyalar
        //      hâlâ yazi_ekleme/yazi_duzenleme/yazi_silme'ye, .gitkeep'in
        //      kendisi ise klasor_yonetimi'ne tabidir — ikisi ayrı ayrı
        //      değerlendirilir (aşağıdaki yaziOzelligi seçimi buna göre
        //      dallanıyor).
        const gitkeepDosyasiMiOn = hedefYol === ".gitkeep" || hedefYol.endsWith("/.gitkeep");
        let mevcutDosyaOn; // undefined = henüz sorulmadı, null = KESİN olarak dosya yok, obje = sorgulandı ve dosya var
        if (rol !== "owner" && (request.method === "PUT" || request.method === "DELETE")) {
          try {
            mevcutDosyaOn = await githubDosyaVarMiKesin(env, hedefYol);
          } catch (err) {
            // bkz. githubDosyaVarMiKesin başındaki BUG FİX notu — dosyanın
            // var olup olmadığı belirsizken (GitHub'a ulaşılamadı) sessizce
            // "yok" varsayıp yazi_ekleme'ye düşürmek yerine isteği burada
            // güvenli tarafta durduruyoruz.
            console.error("GitHub erişim hatası:", err);
            return jsonHata("GitHub'a ulaşılamadı. Lütfen tekrar deneyin.", 502);
          }
          const yaziOzelligi = gitkeepDosyasiMiOn
            ? "klasor_yonetimi"
            : request.method === "DELETE"
            ? "yazi_silme"
            : mevcutDosyaOn
            ? "yazi_duzenleme"
            : "yazi_ekleme";
          const yaziIzinli = await ozellikErisimVarMi(env, rol, yaziOzelligi);
          if (!yaziIzinli) {
            const yaziRetMesaji =
              yaziOzelligi === "yazi_ekleme"
                ? "Site Sahibi, rolünün yeni yazı/proje ekleme yetkisini kapatmış."
                : yaziOzelligi === "yazi_duzenleme"
                ? "Site Sahibi, rolünün mevcut yazı/proje düzenleme yetkisini kapatmış."
                : yaziOzelligi === "klasor_yonetimi"
                ? "Site Sahibi, rolünün klasör oluşturma/silme (yeniden adlandırma dahil) yetkisini kapatmış."
                : "Site Sahibi, rolünün yazı/proje silme yetkisini kapatmış — düzenleme yetkin olsa bile silemezsin.";
            await denetimKaydiYaz(env, {
              userId,
              istek: request,
              kullaniciEmail,
              rol,
              yontem: request.method,
              hedefYol,
              sonuc: "reddedildi",
              retNedeni: yaziRetMesaji,
            });
            return jsonHata(yaziRetMesaji, 403);
          }
        }
        //
        // 4.1) SAHİPLİK KONTROLÜ — role='editor' İÇİN TAM (manager'a bu
        //      kısıt HİÇ uygulanmaz, migration 0016'daki gibi "editor ile
        //      aynı yazma yetkisi" onda hâlâ TÜM içeriği kapsıyor);
        //      role='admin' İÇİN İSE SADECE "admin adına"/"Site Sahibi
        //      adına" yayınlanmış içerikte (bkz. migration 0028 § C ve
        //      adminBuIcerigeErisebilirMi yukarıda) — sıradan (kendi adına
        //      yazılmış) içerikte bir admin'e HİÇBİR kısıt uygulanmaz,
        //      TÜM içeriği eskisi gibi düzenleyip silebilir. owner ise bu
        //      bloğa hiç girmez (rol === "editor" || rol === "admin"
        //      koşulunun dışında kalır), her zaman kısıtsızdır.
        //      Bir editor, _posts//_projects altında MEVCUT bir
        //      dosyayı (PUT ile üzerine yazarak düzenleme/yeniden adlandırma
        //      YA DA DELETE ile silme) değiştirmeye çalışıyorsa, o dosyanın
        //      front-matter'ındaki yazar_id kendisine ait DEĞİLSE; bir admin
        //      ise (owner hariç) o dosya "admin adına"/"Site Sahibi adına"
        //      yayınlanmış VE kendisi ne oluşturan ne hedef DEĞİLSE, istek
        //      burada, GitHub'a hiç gitmeden reddedilir. Bu, panelin kendi
        //      buton gizleme kontrolünün (bkz. github-yonetim.js
        //      icerikKendisineMiAit/editorKisitliMi/digerAdminErisimEngelliMi)
        //      GERÇEK sunucu taraflı karşılığıdır — o istemci kontrolü
        //      sadece bir kolaylık, ASIL yetki sınırı burasıdır (Worker'ın
        //      PAT'a tek erişimi olan taraf olması gibi, bkz. dosya başı
        //      notu). YENİ bir dosya oluşturuluyorsa (henüz GitHub'da
        //      yoksa) bu kontrol uygulanmaz — yeni içerik zaten
        //      oluşturanın kendisine ait olacaktır.
        // .gitkeep dosyaları (bkz. klasordekiGitkeepiTemizle/klasorBosaldiysaGitkeepEkle
        // ve klasorOlustur/klasorSil içinde github-yonetim.js) içerik front-matter'ı
        // TAŞIMAZ — bir yazının/projenin sahipliği yerine bir KLASÖRÜN sahipliğini
        // (kim oluşturdu) gösterir ve düz metinde "olusturan_id: <uuid>" satırı
        // olarak tutulur (bkz. gitkeepIcerigiOlustur). Bu yüzden ayrı bir okuyucuyla
        // (gitkeepSahipIdOku) kontrol ediliyor.
        const gitkeepDosyasiMi = gitkeepDosyasiMiOn;
        // MİGRATION 0028 § C: eskiden bu blok SADECE rol === "editor" için
        // çalışıyordu ("manager ve admin'e bu kısıt HİÇ uygulanmaz" —
        // yorum aşağıda buna göre güncellendi). Artık rol === "admin" da
        // (owner HARİÇ, o bu kontrole hiç girmiyor) "admin adına"/"Site
        // Sahibi adına" yayınlanmış dosyalarda (bkz. adminBuIcerigeErisebilirMi)
        // AYNI şekilde sınırlanıyor — manager'a hâlâ HİÇBİR kısıt
        // uygulanmıyor (migration 0016'daki "editor ile aynı yazma yetkisi,
        // ama TÜM içeriği kapsar" tasarımı manager için değişmedi, bu
        // istek sadece "diğer adminler" ile ilgili).
        if ((rol === "editor" || rol === "admin" || rol === "manager") && (request.method === "PUT" || request.method === "DELETE")) {
          // KÜÇÜK OPTİMİZASYON: 4.0 bloğu (yukarıda) artık gitkeep DAHİL
          // owner-olmayan her PUT/DELETE için githubDosyaVarMiKesin çağırıp
          // mevcutDosyaOn'a koyuyor — burada AYNI dosyayı ikinci kez
          // GitHub'a sormaya gerek yok. mevcutDosyaOn === undefined SADECE
          // rol === "owner" iken kalır (4.0 hiç çalışmadı), ama owner zaten
          // bu bloğa (rol === "editor" || "admin" koşulu) hiç girmiyor —
          // yani pratikte bu dal artık hiç tetiklenmez, sadece gelecekte
          // 4.0'ın koşulu değişirse diye güvenlik amaçlı bırakıldı.
          let mevcutDosya;
          if (mevcutDosyaOn === undefined) {
            try {
              mevcutDosya = await githubDosyaVarMiKesin(env, hedefYol);
            } catch (err) {
              console.error("GitHub erişim hatası:", err);
            return jsonHata("GitHub'a ulaşılamadı. Lütfen tekrar deneyin.", 502);
            }
          } else {
            mevcutDosya = mevcutDosyaOn;
          }
          if (mevcutDosya) {
            let sahipUyusuyorMu;
            if (rol === "editor") {
              sahipUyusuyorMu = gitkeepDosyasiMi
                ? gitkeepSahipIdOku(mevcutDosya) === userId
                : editorSahibiMi(frontMatterAlanlariniOku(mevcutDosya), userId, kullaniciAdi, kullaniciEmail);
            } else {
              // rol === "admin" — .gitkeep'in "admin adına" kavramı yok
              // (klasör sahipliği farklı bir konudur, bkz. gitkeepSahipIdOku),
              // bu yüzden gitkeep'lerde admin hâlâ kısıtsız.
              const fmAlan = gitkeepDosyasiMi ? {} : frontMatterAlanlariniOku(mevcutDosya);
              sahipUyusuyorMu = gitkeepDosyasiMi
                ? true
                : (rol !== "admin" || adminBuIcerigeErisebilirMi(fmAlan, userId)) && (await hiyerarsiIzinVerirMi(env, rol, userId, fmAlan));
            }
            if (!sahipUyusuyorMu) {
              const sahiplikRetMesaji = gitkeepDosyasiMi
                ? "Bu klasörü sadece oluşturan kişi silebilir."
                : rol === "admin" || rol === "manager"
                ? "Bu içerik eşit ya da daha üst yetkideki bir kullanıcıya (yönetici/Site Sahibi) ait — yalnızca sahibi ya da Site Sahibi düzenleyebilir/silebilir."
                : "Bu içeriği düzenleme/silme yetkin yok — başka bir yazara ait.";
              await denetimKaydiYaz(env, {
                userId,
                istek: request,
                kullaniciEmail,
                rol,
                yontem: request.method,
                hedefYol,
                sonuc: "reddedildi",
                retNedeni: sahiplikRetMesaji,
              });
              return jsonHata(sahiplikRetMesaji, 403);
            }
          }
        }

        // 4.2) BUG FİX — "SİTE SAHİBİ/BAŞKA BİR ADMİN ADINA ONAYSIZ DOĞRUDAN
        //      YAYIN" KISITI (bkz. yazarHedefiOwnerVeyaAdminMi başındaki not).
        //      role='admin'/'manager' (owner HARİÇ — owner'a hiçbir kısıt
        //      uygulanmaz, o zaten en üst yetkilidir) bir PUT ile _posts/
        //      veya _projects/ altına yeni front-matter YAZIYORSA (gitkeep
        //      hariç — gitkeep'in yazar_id kavramı yok), gönderilen İÇERİĞİN
        //      front-matter'ındaki yazar_id, GÖNDEREN KİŞİNİN (userId)
        //      KENDİSİ DEĞİLSE, bu Worker o hedefin rolüne bakar: hedef bir
        //      owner ya da (gönderenden farklı) bir admin ise istek burada
        //      reddedilir. Bu içerik SADECE Supabase taslak akışından
        //      (onay süreci) geçip GitHub'a öyle taşınabilir.
        if (
          rol !== "owner" &&
          !gitkeepDosyasiMi &&
          (icerikYolu) &&
          request.method === "PUT"
        ) {
          try {
            const govdeKopyasi = request.clone();
            const istekGovdesi = await govdeKopyasi.json();
            const b64Icerik = istekGovdesi?.content;
            if (typeof b64Icerik === "string") {
              const binary = atob(b64Icerik.replace(/\n/g, ""));
              const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
              const yeniIcerik = new TextDecoder("utf-8").decode(bytes);
              const yeniAlanlar = frontMatterAlanlariniOku(yeniIcerik);
              const hedefYazarId = yeniAlanlar.yazar_id || null;
              if (hedefYazarId && hedefYazarId !== userId) {
                const hedefRol = await yazarHedefiOwnerVeyaAdminMi(env, hedefYazarId);
                if (hedefRol === "owner" || hedefRol === "admin") {
                  return jsonHata(
                    "Bu içerik Site Sahibi ya da başka bir Yönetici adına doğrudan GitHub'a yayınlanamaz — önce Supabase'teki onay sürecinden (\"Admin/Site Sahibi adına yayınla\") geçmesi gerekir.",
                    403
                  );
                }
              }
            }
          } catch (_err) {
            // Front-matter ayrıştırılamadıysa (beklenmeyen bir gövde biçimi)
            // güvenli tarafta kal: isteği burada REDDETMİYORUZ (bu blok bir
            // ekstra kısıt katmanıdır, ana akışı bozmamalı) — ama bu durumda
            // dahi rol kontrolü (icerikYoneticisiMi) ve editor sahiplik
            // kontrolü zaten üstte uygulanmış durumda.
          }
        }
      } else if (yalnizAdminYolu) {
        if (rol !== "admin" && rol !== "owner") {
          const yalnizAdminRetMesaji = "Bu dosya sadece admin tarafından değiştirilebilir.";
          await denetimKaydiYaz(env, {
            userId,
            istek: request,
            kullaniciEmail,
            rol,
            yontem: request.method,
            hedefYol,
            sonuc: "reddedildi",
            retNedeni: yalnizAdminRetMesaji,
          });
          return jsonHata(yalnizAdminRetMesaji, 403);
        }
        // EK KISIT KATMANI (migration 0048) — owner panelden ("🔐 Yetki
        // Ayarları" sekmesi) admin'in BU özelliğe erişimini KISMIŞ olabilir
        // (ör. "CV yükleme sadece owner'da olsun"). owner bu kontrole hiç
        // girmez (yukarıdaki if zaten geçirdi) — ozellikErisimVarMi'ye
        // owner için hiç SORMUYORUZ bile, gereksiz bir ağ isteğinden
        // kaçınmak için erkenden atlıyoruz (veritabanı tarafında da owner
        // için sonuç zaten her zaman true, bkz. migration 0048).
        if (rol === "admin") {
          let ozellikAnahtarlari = [];
          if (hakkimdaYolu) {
            ozellikAnahtarlari = ["hakkimda_duzenleme"];
          } else if (sosyalYolu) {
            ozellikAnahtarlari = ["baglanti_yonetimi"];
          } else if (cvYoluMu(hedefYol)) {
            ozellikAnahtarlari = ["cv_yonetimi"];
          } else if (hedefYol.startsWith("assets/")) {
            // GÜVENLİK AÇIĞI DÜZELTMESİ — eski desen sadece "assets/profil"
            // ile BAŞLAYAN dosya adlarını yakalıyordu. Ama panel JS'i
            // (github-yonetim.js profilFotoYukle()) yüklenen dosyanın
            // ORİJİNAL adını (sadece sanitize edilmiş) kullanıyor —
            // "profil.jpg" gibi SABİT bir isme hiç ZORLAMIYOR
            // (profilDosyaAdiTemizle bkz.). Yani admin "tatil-fotografi.png"
            // gibi farklı adlı bir görsel yüklerse hedefYol
            // "assets/tatil-fotografi.png" olur ve ESKİ desenle HİÇ
            // eşleşmezdi — owner "profil_fotografi"yi kapatmış olsa bile
            // kontrol sessizce hiç UYGULANMAZDI (kötü niyet gerekmiyordu,
            // sadece dosya adı seçimine bağlıydı — normal kullanımda bile
            // açık kalıyordu). Bu panelde "assets/" altına CV
            // (assets/cv/*, yukarıdaki cvYoluMu dalıyla zaten elendi)
            // DIŞINDA BAŞKA HİÇBİR ŞEY yazılmıyor (github-yonetim.js'te
            // "assets/" yazımı SADECE profilFotoYukle() ve cvPdfYukle()'de
            // var, bkz. o dosyadaki grep) — bu yüzden buraya ulaşan (cv
            // dalına girmemiş) HER "assets/" yolu güvenle
            // "profil_fotografi" kapsamında sayılabilir.
            ozellikAnahtarlari = ["profil_fotografi"];
          } else if (hedefYol === CONFIG_YOLU_SABIT) {
            // GÜVENLİK AÇIĞI DÜZELTMESİ — _config.yml hem "profile_image"
            // (profil_fotografi özelliği) hem "cv_url" (cv_yonetimi
            // özelliği) hem de "social:" (baglanti_yonetimi özelliği —
            // bkz. github-yonetim.js "BAĞLANTILAR" bölümü) alanlarını
            // tutuyor. Yukarıdaki iki dal sadece GERÇEK DOSYA yollarını
            // (assets/profil*, assets/cv/*) kontrol ediyordu — bu ORTAK
            // ayar dosyasının KENDİSİ hiç kontrol edilmiyordu. Sonuç: owner
            // "cv_yonetimi"ni admin için kapatsa bile, admin hiç PDF
            // yüklemeden (assets/cv/* yoluna dokunmadan), SADECE
            // _config.yml'deki cv_url satırını (dış bağlantı) doğrudan
            // değiştirerek kısıtlamayı tamamen atlatabiliyordu — aynı açık
            // profile_image ve (yeni eklenen) social için de geçerli.
            // Çözüm: PUT gövdesini oku, mevcut dosyayla karşılaştır,
            // SADECE GERÇEKTEN DEĞİŞEN alan(lar) için ilgili özelliği
            // kontrol listesine ekle (değişmeyen alanı gereksiz kısıtlama).
            if (request.method === "PUT") {
              try {
                const govdeKopyasi = request.clone();
                const istekGovdesi = await govdeKopyasi.json();
                const b64Icerik = istekGovdesi?.content;
                if (typeof b64Icerik === "string") {
                  const binary = atob(b64Icerik.replace(/\n/g, ""));
                  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
                  const yeniIcerik = new TextDecoder("utf-8").decode(bytes);
                  const eskiIcerik = (await githubDosyaOku(env, CONFIG_YOLU_SABIT)) || "";
                  if (configAlaniniOku(yeniIcerik, "profile_image") !== configAlaniniOku(eskiIcerik, "profile_image")) {
                    ozellikAnahtarlari.push("profil_fotografi");
                  }
                  if (configAlaniniOku(yeniIcerik, "cv_url") !== configAlaniniOku(eskiIcerik, "cv_url")
                      || configAlaniniOku(yeniIcerik, "cv_kaynak") !== configAlaniniOku(eskiIcerik, "cv_kaynak")
                      || configAlaniniOku(yeniIcerik, "cv_dis_url") !== configAlaniniOku(eskiIcerik, "cv_dis_url")) {
                    ozellikAnahtarlari.push("cv_yonetimi");
                  }
                  // "social:" çok satırlı bir blok olduğu için tek satırlık
                  // configAlaniniOku ile KARŞILAŞTIRILAMAZ (sadece "social:"
                  // satırının kendisini, boş bir satırı okurdu) — bu yüzden
                  // configBlokunuOku ile TÜM bloğun ham metnini alıp
                  // karşılaştırıyoruz (bkz. o fonksiyonun yorum notu).
                  // "social_categories:" (anasayfa bağlantı kategorileri) da AYNI özelliğe bağlıdır: ayrı blok olduğu için ayrıca karşılaştırılır,
                  // aksi hâlde baglanti_yonetimi kapalı bir admin kategori adlarını/silmeyi bu yoldan değiştirebilirdi.
                  if (configBlokunuOku(yeniIcerik, "social") !== configBlokunuOku(eskiIcerik, "social")
                      || configBlokunuOku(yeniIcerik, "social_categories") !== configBlokunuOku(eskiIcerik, "social_categories")) {
                    ozellikAnahtarlari.push("baglanti_yonetimi");
                  }
                }
              } catch (_err) {
                // Gövde ayrıştırılamadıysa güvenli tarafta kal: HANGİ alanın
                // değiştiğini bilemediğimiz için ÜÇÜNÜ DE kontrol listesine
                // ekliyoruz (aksi hâlde açığı kapatmamış oluruz).
                ozellikAnahtarlari = ["profil_fotografi", "cv_yonetimi", "baglanti_yonetimi"];
              }
            } else {
              // _config.yml için DELETE (normalde hiç kullanılmaz — site
              // yapılandırma dosyası silinmez) — hangi alanın etkilendiği
              // belirsiz, güvenli tarafta kalıp üçünü de kontrol et.
              ozellikAnahtarlari = ["profil_fotografi", "cv_yonetimi", "baglanti_yonetimi"];
            }
          }
          for (const ozellikAnahtari of ozellikAnahtarlari) {
            const izinli = await ozellikErisimVarMi(env, "admin", ozellikAnahtari);
            if (!izinli) {
              const ozellikRetMesaji =
                "Site Sahibi, bu özelliğe erişimini kısıtlamış — bu işlemi sadece Site Sahibi (owner) yapabilir.";
              await denetimKaydiYaz(env, {
                userId,
                istek: request,
                kullaniciEmail,
                rol,
                yontem: request.method,
                hedefYol,
                sonuc: "reddedildi",
                retNedeni: ozellikRetMesaji,
              });
              return jsonHata(ozellikRetMesaji, 403);
            }
          }
        }
      } else if (profilYolu) {
        // owner her zaman; admin yalnızca sürgü açıksa. editor/manager asla (sahiplik/öncelik kuralı yok: tek kişilik özel alan).
        let profilIzinli = rol === "owner";
        if (!profilIzinli && rol === "admin") profilIzinli = await profilRolAcikMi(env, "admin");
        if (!profilIzinli) {
          const profilRet = "Profil (belge/bağlantı) yönetimi yalnızca Site Sahibi'ne açıktır; Yönetici için Yetki Ayarları'ndan açılmalıdır.";
          await denetimKaydiYaz(env, { userId, istek: request, kullaniciEmail, rol, yontem: request.method, hedefYol, sonuc: "reddedildi", retNedeni: profilRet });
          return jsonHata(profilRet, 403);
        }
      } else {
        return jsonHata("Bu yola bu Worker üzerinden erişilemez.", 403);
      }

      hedefUrl = `${GITHUB_API}/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}${path}`;
    } else {
      return jsonHata("Bilinmeyen uç nokta.", 404);
    }

    // 5. GitHub'a, WORKER'IN KENDİ PAT'IYLA (kullanıcı hiçbir zaman görmez/göndermez) yönlendir.
    try {
      const ghHeaders = {
        Authorization: `token ${env.GITHUB_PAT}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "abdullah-eymen-asru-github-icerik-worker",
      };
      const ghOptions = {
        method: request.method,
        headers: ghHeaders,
        // GitHub Contents API her zaman canlı veri bekler/döndürür; ara
        // katmanlarda önbelleklenmesi panel/admin.md'deki aynı sorunu
        // yaratır (bkz. github-yonetim.js ghRequest'teki "no-store" notu).
        cf: { cacheTtl: 0, cacheEverything: false },
      };
      if (request.method === "PUT" || request.method === "DELETE") {
        ghHeaders["Content-Type"] = "application/json";
        ghOptions.body = await request.text();
      }

      const ghRes = await fetch(hedefUrl, ghOptions);

      // DENETİM KAYDI (migration 0052) — buraya kadar gelmiş bir PUT/DELETE,
      // yukarıdaki TÜM rol/yol/sahiplik/kilit-modu kontrollerini geçmiş
      // demektir; yani GitHub'a fiilen gönderilmiştir. ghRes.ok ise
      // "izin_verildi", değilse (GitHub'ın kendi reddi — ör. dosya
      // bulunamadı, sha uyuşmazlığı) "reddedildi" olarak, GitHub'ın döndüğü
      // durumu ret_nedeni'ne yazarak logluyoruz. GET (salt okuma) bilerek
      // LOGLANMIYOR — audit log'un amacı yazma/silme denemelerini izlemek,
      // her sayfa görüntülemeyi kaydedip tabloyu şişirmek değil.
      if (request.method === "PUT" || request.method === "DELETE") {
        await denetimKaydiYaz(env, {
          userId,
          istek: request,
          kullaniciEmail,
          rol,
          yontem: request.method,
          hedefYol: url.pathname,
          sonuc: ghRes.ok ? "izin_verildi" : "reddedildi",
          retNedeni: ghRes.ok ? null : `GitHub HTTP ${ghRes.status}`,
        });
      }

      return new Response(ghRes.body, {
        status: ghRes.status,
        headers: { ...corsHeaders, "Content-Type": ghRes.headers.get("Content-Type") || "application/json" },
      });
    } catch (err) {
      console.error("GitHub erişim hatası:", err);
      return jsonHata("GitHub'a ulaşılamadı. Lütfen tekrar deneyin.", 502);
    }
  },
};

/* ============================================================================
 * KOTA KORUMASI (migration 0088 · public.worker_anahtarlari) — Site Sahibi/yetkili yönetici bu servisi panelden
 * (Yedekleme & Verilerim › Worker anahtarları) KAPATTIYSA istek, asıl kod çalışmadan 503 ile reddedilir.
 * Durum Worker örneğinde 30 sn bellekte tutulur (en çok 30 sn'de bir 1 Supabase isteği). Okunamazsa servis AÇIK kabul
 * edilir (fail-open): bu koruma kendi başına bir kesinti sebebi olmamalı. Değerler herkese açıktır (Publishable/anon anahtar gizli değildir).
 * DÜRÜST NOT: reddedilen istek de Cloudflare'de 1 istek sayılır; kazanç CPU/alt-istektir. İstekleri kaynağında kesen
 * katman istemci kapısıdır (assets/js/core/worker-kapi.js); workers.dev'i tamamen kapatmak isteğe bağlı "sert kapatma"dır.
 * ========================================================================== */
const WK_AD = "github-icerik-yonetim";
const WK_SB_URL = "https://eahvcirspmvntffzphye.supabase.co";
const WK_SB_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhaHZjaXJzcG12bnRmZnpwaHllIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxOTgxODMsImV4cCI6MjEwMTc3NDE4M30._f-GKSsffxFo66w3g0NJfmOWEhlsjU4Y6mlcTlcPJ2E";
const WK_TTL_MS = 30000;
let wkDurum = { t: 0, kapali: false };
async function wkKapaliMi(env) {
  if (Date.now() - wkDurum.t < WK_TTL_MS) return wkDurum.kapali;
  try {
    const kontrol = new AbortController();
    const zamanAsimi = setTimeout(() => kontrol.abort(), 1500);
    const r = await fetch(`${WK_SB_URL}/rest/v1/worker_anahtarlari?ad=eq.${WK_AD}&select=acik`, {
      headers: { apikey: env?.SUPABASE_ANON_KEY || WK_SB_ANON, ...sbYetki(env?.SUPABASE_ANON_KEY || WK_SB_ANON) },
      signal: kontrol.signal,
    });
    clearTimeout(zamanAsimi);
    if (r.ok) {
      const satirlar = await r.json();
      wkDurum = { t: Date.now(), kapali: Array.isArray(satirlar) && satirlar.length === 1 && satirlar[0].acik === false };
    } else {
      wkDurum = { t: Date.now() - WK_TTL_MS + 5000, kapali: wkDurum.kapali }; // hata: bilinen son durumla 5 sn daha dayan
    }
  } catch {
    wkDurum = { t: Date.now() - WK_TTL_MS + 5000, kapali: wkDurum.kapali };
  }
  return wkDurum.kapali;
}
const WK_IZINLI_ORIGIN = /^(https:\/\/(abdullah-eymen-asru\.(github\.io|pages\.dev))|http:\/\/localhost(:\d+)?)$/;
// GÜVENLİK: IP başına hız sınırı (en iyi çaba). Aynı IP'den dakikada WK_HIZ_LIMIT'ten
// fazla istek gelirse 429 döner; bot ve kota tüketme saldırılarının ilk savunması.
// Bellek içi tutulur (her Worker örneği için ayrı) — kalıcı/küresel sınır için
// Cloudflare "Rate Limiting Rules" kuralını panelden ayrıca açman önerilir.
const WK_HIZ_LIMIT = 90;
const WK_HIZ_PENCERE_MS = 60000;
const wkHizKayit = new Map();
function wkHizAsildiMi(istek) {
  if (istek.method === "OPTIONS") return false;
  const ip = istek.headers.get("CF-Connecting-IP") || "bilinmiyor";
  const simdi = Date.now();
  if (wkHizKayit.size > 5000) {
    for (const [k, v] of wkHizKayit) if (simdi - v.t > WK_HIZ_PENCERE_MS) wkHizKayit.delete(k);
    if (wkHizKayit.size > 5000) wkHizKayit.clear();
  }
  const k = wkHizKayit.get(ip);
  if (!k || simdi - k.t > WK_HIZ_PENCERE_MS) { wkHizKayit.set(ip, { t: simdi, n: 1 }); return false; }
  k.n += 1;
  return k.n > WK_HIZ_LIMIT;
}
// GÜVENLİK (derinlemesine savunma): iç işleyicinin döndürdüğü HER yanıta nosniff + Referrer-Policy ekler (zaten varsa dokunmaz).
// WebSocket (101) yanıtları olduğu gibi geçer; gövde akışı korunur.
function wkGuvenlikBasliklari(r) {
  if (!r || r.status === 101 || r.webSocket) return r;
  const n = new Response(r.body, r);
  if (!n.headers.has("X-Content-Type-Options")) n.headers.set("X-Content-Type-Options", "nosniff");
  if (!n.headers.has("Referrer-Policy")) n.headers.set("Referrer-Policy", "no-referrer");
  return n;
}

export default {
  async fetch(istek, env, ctx) {
    if (wkHizAsildiMi(istek)) {
      const origin = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ error: "Çok fazla istek gönderdin. Bir dakika bekleyip tekrar dene." }), {
        status: 429,
        headers: {
          "Content-Type": "application/json",
          "Retry-After": "60",
          "Cache-Control": "no-store",
          ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
        },
      });
    }
    // GET /saglik: gizli değer DÖNDÜRMEZ (yalnızca Secret'ın tanımlı olup olmadığı: true/false). Sistem Durumu sınaması için; kapalı Worker'da bile yanıt verir (kapali alanı).
    if (istek.method === "GET" && new URL(istek.url).pathname.replace(/\/+$/, "") === "/saglik") {
      const origin = istek.headers.get("Origin") || "";
      const secretlar = {};
      for (const ad of ['GITHUB_PAT', 'GITHUB_OWNER', 'GITHUB_REPO', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) secretlar[ad] = !!env[ad];
      return new Response(JSON.stringify({ ok: true, ad: "github-icerik-yonetim", kapali: await wkKapaliMi(env), secretlar }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}) },
      });
    }
    if (istek.method !== "OPTIONS" && (await wkKapaliMi(env))) {
      const origin = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ error: "Bu servis geçici olarak kapatıldı.", kapali: true }), {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "Retry-After": "300",
          "Cache-Control": "no-store",
          ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
        },
      });
    }
    return wkGuvenlikBasliklari(await ASIL_ISLEYICI.fetch(istek, env, ctx));
  },
};
