/**
 * assets/js/sistem-durumu/rehber-akordeon.js — "▸ Neden oldu & Nasıl çözülür? (Tüm Olasılıklar)" açılır/kapanır rehberi
 * ---------------------------------------------------------------------------------------------------------------------
 * Sistem Durumu'ndaki HER bileşen kartında (Worker, Secret, Turnstile, Render, Supabase, GitHub, CSP…) kullanılır. Kart kalabalıklaşmasın diye
 * yerel <details> öğesi kullanılır (JS'siz de açılır; CSP uyumlu, olay bağlama gerekmez). İçerik her seferinde üç bölümdür:
 *   1) Tam menü yolu (nereden yapılacak?) · 2) Hangi koşullarda tetiklenir? · 3) Tüm olasılıklar (sıralı kontrol listesi) + başarı ölçütü.
 * Tek bir tahmine bağlı kalınmaz: 1. Olasılık → 2. Olasılık → 3. Olasılık. Bilgi bu dosyada merkezidir; kartlar yalnızca bir "anahtar" verir.
 * innerHTML YOK.
 */
import { workerSecretYolu, workerKayitYolu, workerKayitlariYolu, workerBul, SECRETLAR } from "../core/worker-envanteri.js";

const el = (t, oz = {}, ...c) => { const n = document.createElement(t); for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = (v === "null" || v === "undefined" || v === "NaN" ? "—" : v); else n.setAttribute(k, v === true ? "" : v); } for (const x of c.flat()) if (x != null && x !== false) n.append(x.nodeType ? x : document.createTextNode(String(x))); return n; };

const DEPLOY = "Değişiklikten sonra Worker'ı yeniden dağıt (Deploy) — Secret yalnızca yeni sürümde geçerli olur.";

/** Worker teşhis koduna göre genel rehber (hangi Worker olduğu baglam.ad ile gelir). */
function workerRehberi(kod, b) {
  const ad = b.ad || "<worker-adı>";
  const kayit = workerKayitYolu(ad);
  const ortak = { yol: [kayit, workerSecretYolu(ad)] };
  switch (kod) {
    case "cors": return { ...ortak,
      kosullar: ["Worker koduna bu sitenin alan adı (github.io / pages.dev) CORS izni olarak eklenmediğinde.", "Worker yanıtına `Access-Control-Allow-Origin` başlığı hiç eklenmiyorsa (özellikle 404/403 yanıtlarında).", "Worker'ın kök adresi dışında bir yolu CORS'suz sunuluyorsa."],
      olasiliklar: [`1. Olasılık — Worker eski sürümde: cloudflare worker/${b.klasor || "…"}/worker.js dosyasını yeniden dağıt (güncel sürümde /saglik ve CORS vardır).`, "2. Olasılık — izinli alan adı listesi: Worker'daki IZINLI_ORIGINLER / WK_IZINLI_ORIGIN değerinde bu sitenin adresi (https://abdullah-eymen-asru.github.io ve https://abdullah-eymen-asru.pages.dev) var mı?", "3. Olasılık — Worker adresi yanlış bir Worker'a gidiyor: Cloudflare'deki gerçek adla envanterdeki ad (assets/js/core/worker-envanteri.js) aynı mı?"],
      dogrulama: "Başarı ölçütü: ↻ Sına yeşil döner; tarayıcı konsolunda CORS hatası kalmaz." };
    case "csp": return { yol: ["Depoda _layouts/default.html › <meta http-equiv=\"Content-Security-Policy\"> › connect-src", "Depoda _headers › Content-Security-Policy › connect-src"],
      kosullar: ["connect-src listesi bu Worker/servis adresini kapsamadığında tarayıcı isteği hiç göndermez.", "Reklam/gizlilik engelleyici eklentisi istekleri bloklarsa aynı belirti oluşur."],
      olasiliklar: ["1. Olasılık — connect-src içinde `https:` ve `https://*.workers.dev https://*.onrender.com https://*.hf.space https://*.supabase.co` bulunmalı.", "2. Olasılık — _headers ile meta CSP birbirinden farklıysa İKİSİ de uygulanır; en kısıtlayıcı kazanır: ikisini eşitle.", "3. Olasılık — engelleyici eklentiyi bu site için kapatıp sayfayı sert yenile."],
      dogrulama: "Başarı ölçütü: konsolda 'Refused to connect' satırı kalmaz; sınama yeşil döner." };
    case "dns_ag": return { ...ortak,
      kosullar: ["Worker silinmiş ya da adı değiştirilmişse (workers.dev alt alanı artık yoktur).", "workers.dev adresi sert kapatılmışsa (Settings › Domains & Routes › workers.dev KAPALI; Yedekleme paneli 'Sert Kapat').", "Cloudflare kesintisi, DNS ya da TLS hatası; internet bağlantısı yoksa.", "Günlük istek sınırı dolup cron adresi kapattıysa."],
      olasiliklar: [`1. Olasılık — Cloudflare Dashboard › Workers & Pages listesinde "${ad}" var mı? Yoksa yeniden dağıt ya da envanterdeki adı düzelt.`, "2. Olasılık — Worker › Settings › Domains & Routes › workers.dev AÇIK mı? Değilse aç; Yedeklerim ve Verilerim › Worker Anahtarları'nda sert kapatılmış mı bak.", "3. Olasılık — cloudflarestatus.com'da Workers kesintisi var mı?", "4. Olasılık — tarayıcıda adresi doğrudan aç: https://" + ad + ".<hesap>.workers.dev/saglik (Cloudflare 1042/1101 hata sayfası mı, yoksa JSON mu?)."],
      dogrulama: "Başarı ölçütü: adres doğrudan açıldığında JSON döner ve ↻ Sına yeşil olur." };
    case "zaman_asimi": return { ...ortak,
      kosullar: ["Worker arkasındaki ücretsiz Render servisi uykudaysa ilk istek 30–60 sn sürer.", "Cloudflare ya da Supabase yavaşsa / kesintideyse.", "Worker sonsuz bekleyen bir alt isteğe takılıyorsa (log'da 'exceeded CPU/wall time')."],
      olasiliklar: ["1. Olasılık — Render servisiyse bir kez daha dene; ilk uyandırma zaman aşımına uğrayabilir.", "2. Olasılık — Cloudflare › Workers › " + ad + " › Logs (Real-time) ile isteği izle.", "3. Olasılık — status.supabase.com ve cloudflarestatus.com'a bak."],
      dogrulama: "Başarı ölçütü: ikinci denemede < 3 sn içinde yanıt." };
    case "http_401": return { yol: ["Panel › çıkış yap › yeniden giriş", "Supabase › Authentication › Users (oturum geçerli mi?)"],
      kosullar: ["Oturum (JWT) süresi dolduğunda.", "Başka cihazdan 'tüm oturumları kapat' yapıldığında.", "Hesap askıya alındığında."],
      olasiliklar: ["1. Olasılık — Çıkış yapıp yeniden gir.", "2. Olasılık — Açık Oturumlar'da bu cihaz sonlandırılmış mı?", "3. Olasılık — Worker'daki SUPABASE_URL / SUPABASE_ANON_KEY başka bir projeyi gösteriyor olabilir (" + workerSecretYolu(ad) + ")."],
      dogrulama: "Başarı ölçütü: yeniden girişten sonra sınama yeşil." };
    case "http_403": return { ...ortak,
      kosullar: ["Worker'ın izinli alan adı listesinde bu sayfanın adresi yoksa (github.io / pages.dev).", "Yönetici gerektiren uca yetkisiz hesapla gelindiğinde."],
      olasiliklar: ["1. Olasılık — Site Sahibi/Admin hesabıyla dene.", "2. Olasılık — Worker'daki izinli origin listesine ve (varsa) *_ORIGINLERI değişkenine bu sitenin adresini ekle.", "3. Olasılık — adres çubuğundaki alan adı github.io ya da pages.dev dışında bir önizleme adresi mi?"],
      dogrulama: "Başarı ölçütü: HTTP 200 + JSON." };
    case "http_404": case "saglik_ucu_yok_ama_ayakta": return { ...ortak,
      kosullar: ["Worker'da /saglik ucu hiç tanımlı değilse (eski sürüm).", "Worker adı değiştiyse ya da silindiyse workers.dev adresi 404 döner.", "Worker gizli yol (ör. GIZLI_YOL) arkasında çalışıyor ve diğer yolları 404 veriyorsa."],
      olasiliklar: [`1. Olasılık — cloudflare worker/${b.klasor || "…"}/worker.js güncel sürümünü yeniden dağıt (sağlık ucu eklendi).`, "2. Olasılık — Cloudflare'de Worker'ın gerçek adı envanterdekiyle aynı mı? (assets/js/core/worker-envanteri.js › ad)", "3. Olasılık — Worker panelden KAPATILMIŞ olabilir: Yedeklerim ve Verilerim › Worker Anahtarları."],
      dogrulama: "Başarı ölçütü: /saglik HTTP 200 + {\"ok\":true,…} döner." };
    case "http_429": case "kapali": return { yol: ["Yedeklerim ve Verilerim › Worker Anahtarları (Kota Koruması)", kayit],
      kosullar: ["Worker panelden kapatıldığında (standart kapatma 503 döner).", "Günlük istek sınırı dolduğunda (UTC 00:00'da yeniden açılır).", "Cloudflare ücretsiz 100.000 istek/gün kotası dolduğunda."],
      olasiliklar: ["1. Olasılık — Worker Anahtarları'nda bu Worker 'Kapalı' mı? Aç.", "2. Olasılık — Günlük sınır doluysa sınırı yükselt ya da kaldır (1 dk içinde açılır).", "3. Olasılık — Cloudflare › Workers › Metrics: kota dolmuşsa UTC 00:00'ı bekle."],
      dogrulama: "Başarı ölçütü: ↻ Sına yeşil; Worker Anahtarları'nda 'Açık'." };
    case "sunucu_hatasi": return { ...ortak,
      kosullar: ["Worker kodu işlenmeyen bir hata fırlattığında (HTTP 500/502).", "Gerekli bir Secret eksik/yanlış olduğunda alt istekler başarısız olur.", "Yeni dağıtımdan sonra kod hatası."],
      olasiliklar: ["1. Olasılık — Cloudflare › Workers › " + ad + " › Logs › Real-time ile hatayı oku.", "2. Olasılık — Secret'lar eksik mi? (Anahtarlar ve bağlantılar kartlarına bak.)", "3. Olasılık — Yakın zamanda dağıttıysan Deployments › önceki sürüme Rollback."],
      dogrulama: "Başarı ölçütü: HTTP 200." };
    case "secret_eksik": return { yol: [workerSecretYolu(ad)],
      kosullar: ["Worker yeni dağıtıldığında ve Secret'lar girilmediğinde.", "Secret adı yanlış yazıldığında (büyük/küçük harf duyarlı).", "Worker silinip yeniden oluşturulduğunda Secret'lar da silinir."],
      olasiliklar: ["1. Olasılık — Kartta adı geçen Secret'ı Variables and Secrets'a Type: Secret olarak ekle.", "2. Olasılık — Ad birebir aynı mı? (ör. GITHUB_TOKEN, GITHUB_Token değil).", "3. Olasılık — Secret 'Variable' (düz metin) olarak değil 'Secret' olarak girilmeli; ikisi aynı adla çakışmasın.", DEPLOY],
      dogrulama: "Başarı ölçütü: /saglik yanıtında ilgili alan true; kart yeşil." };
    case "kimlik_gerekli": return { yol: ["Panel › Sistem Durumu"], kosullar: ["Worker sağlık ayrıntısını yalnızca giriş yapmış Admin/Site Sahibi'ne verir."], olasiliklar: ["1. Olasılık — Site Sahibi/Admin olarak giriş yaptığından emin ol.", "2. Olasılık — Oturum süresi dolduysa yeniden giriş yap."], dogrulama: "Başarı ölçütü: ayrıntılı sağlık bilgisi görünür." };
    default: return { ...ortak,
      kosullar: ["Beklenmeyen yanıt: Worker'ın dağıtımı, adı ya da yapılandırması değişmiş olabilir."],
      olasiliklar: ["1. Olasılık — ↻ Sına ile yeniden dene.", "2. Olasılık — Cloudflare › Workers › " + ad + " › Logs'a bak.", "3. Olasılık — Worker'ı yeniden dağıt."],
      dogrulama: "Başarı ölçütü: ↻ Sına yeşil." };
  }
}

/** Bir Secret / anahtar kartı için rehber (kimlik: Secret adı). */
function secretRehberi(kod, b) {
  const ad = b.secretAd || "SECRET";
  const bilgi = SECRETLAR[ad] || {};
  const w = b.workerAd || (b.workerlar && b.workerlar[0] && b.workerlar[0].ad) || "<worker-adı>";
  const yol = [];
  if (bilgi.nereden) yol.push(`Değeri üret/kopyala: ${bilgi.nereden}`);
  (b.workerlar?.length ? b.workerlar : [{ ad: w }]).slice(0, 4).forEach((x) => yol.push(`Worker'a gir: ${workerSecretYolu(x.ad)} › ${ad}`));
  return { yol,
    kosullar: ["Secret hiç tanımlanmamışsa (Worker yeni dağıtıldı).", "Token süresi dolduğunda ya da iptal edildiğinde (GitHub/Supabase/Groq panelinden silindi).", "Token'ın yetki kapsamı (scope) eksik olduğunda (ör. GitHub'da repo/project).", "Secret'ı güncelledin ama Worker'ı yeniden dağıtmadıysan."],
    olasiliklar: ["1. Olasılık — Secret tanımlı mı? Variables and Secrets listesinde adı birebir görünmeli.", "2. Olasılık — Değer geçerli mi? Kaynak panelde (" + (bilgi.nereden || "ilgili servisin paneli") + ") token'ın süresi dolmuş/iptal edilmiş mi? Yeni üretip Secret'ı güncelle.", "3. Olasılık — Yetki kapsamı yeterli mi? Gerekirse token'ı doğru kapsamlarla yeniden üret.", "4. Olasılık — " + DEPLOY],
    dogrulama: "Başarı ölçütü: ilgili Worker /saglik yanıtında Secret true; kart yeşil ve 'Denetle' sonrası uyarı kalmaz." };
}

/** Sabit (Worker olmayan) bileşenler için rehberler. */
const SABIT = {
  github_token: () => ({
    yol: ["GitHub › Settings › Developer settings › Personal access tokens › Tokens (classic / fine-grained) › Generate new token", workerSecretYolu("izleme-okuma-api") + " › GITHUB_TOKEN"],
    kosullar: ["Token'ın süresi dolduğunda (Expiration) ya da iptal edildiğinde.", "Kapsam eksikse (classic: `repo` + `project`/`read:project`; fine-grained: Metadata Read + Contents Read + Issues Read — Projects v2 için classic gerekir). Yalnızca `project` yetmez: repo izni yoksa GitHub issue/pano isteğine 404 döner.", "Token'ı üreten hesap Projects panosunun sahibi/üyesi değilse.", "Token'ı Secret'a girdin ama Worker yeniden dağıtılmadıysa."],
    olasiliklar: ["1. Olasılık — Token süresi dolmuş: GitHub › Settings › Developer settings'te token listesinde 'Expired' yazıyor mu? Yeni token üret.", "2. Olasılık — Kapsam eksik: classic token'da `repo` ve `project` (okuma için `read:project`) birlikte işaretli mi? Yalnızca `project` yetmez; classic'te ayrı \"issue read\" kapsamı yoktur, `repo` gerekir. Fine-grained kullanıyorsan Issues + Contents + Metadata izinleri Read olmalı ve repo seçili olmalı (GitHub, izinsiz token'a 404 der).", "3. Olasılık — Secret güncellenmedi: " + workerSecretYolu("izleme-okuma-api") + " içinde GITHUB_TOKEN değerini yeni token ile değiştir.", "4. Olasılık — " + DEPLOY, "5. Olasılık — GitHub API istek sınırı: 1 saat bekle (github.com/settings/tokens sayfasında token'ın son kullanımı görünür)."],
    dogrulama: "Başarı ölçütü: 'Denetle' → 'GitHub anahtarı çalışıyor; N kayıt okundu'; Listelerim sayfası yüklenir." }),
  supabase_yonetim: () => ({
    yol: ["supabase.com › Account (sağ üst avatar) › Access Tokens › Generate new token", workerSecretYolu("turnstile-dogrulama-worker") + " › SUPABASE_MANAGEMENT_TOKEN"],
    kosullar: ["Token iptal edildiğinde ya da süresi dolduğunda.", "SUPABASE_PROJECT_REF yanlışsa (Project Settings › General › Reference ID).", "Token'ı üreten hesap bu projenin sahibi/üyesi değilse."],
    olasiliklar: ["1. Olasılık — Access Tokens listesinde token duruyor mu? Yoksa yenisini üret (sbp_…).", "2. Olasılık — SUPABASE_PROJECT_REF değerini Project Settings › General › Reference ID ile karşılaştır.", "3. Olasılık — Yeni token'ı Secret olarak gir ve " + DEPLOY, "4. Olasılık — Turnstile Güvenliği › 'Şimdi Eşitle' ile dene."],
    dogrulama: "Başarı ölçütü: 'Management token GEÇERLİ ve Supabase'e erişiliyor' + captcha durumu eşleşiyor." }),
  supabase_anahtar: () => ({
    yol: ["Supabase › Project Settings › API › anon public", "Depoda assets/js/core/supabase-client.js › SUPABASE_URL / SUPABASE_ANON_KEY"],
    kosullar: ["Anahtar yenilendiğinde (JWT secret değiştirildi) eski anahtar reddedilir.", "Yanlış projenin anahtarı yapıştırıldığında.", "Proje 'Paused' ise API 5xx döner."],
    olasiliklar: ["1. Olasılık — Project Settings › API'den güncel anon anahtarını kopyala; supabase-client.js'e yapıştır ve yayınla.", "2. Olasılık — Proje 'Paused' mı? Dashboard › Restore project.", "3. Olasılık — status.supabase.com'da kesinti var mı?"],
    dogrulama: "Başarı ölçütü: 'Anahtar geçerli ve Supabase kabul ediyor'." }),
  supabase_servis: () => ({
    yol: ["status.supabase.com", "Supabase Dashboard › Project Settings › General (Paused?) · Logs › API / Auth"],
    kosullar: ["Ücretsiz plan 7 gün hareketsizlikte projeyi duraklatır (Paused).", "Supabase platform kesintisi.", "Veritabanı kotası / bağlantı sınırı dolduğunda."],
    olasiliklar: ["1. Olasılık — Resmî kesinti varsa bekle; site okuma önbelleğiyle çalışır.", "2. Olasılık — Proje 'Paused' ise Restore project.", "3. Olasılık — Logs › API'de 401/42501 (RLS/yetki) var mı?", "4. Olasılık — Oturum hatalıysa çıkış yapıp yeniden gir."],
    dogrulama: "Başarı ölçütü: Auth ve REST kartları yeşil, < 2,5 sn." }),
  site: () => ({
    yol: ["github.com/abdullah-eymen-asru/abdullah-eymen-asru.github.io › Actions › 'GitHub Pages Build ve Deploy'", "Depo › Settings › Pages › Source = GitHub Actions"],
    kosullar: ["Son yayın (Actions) başarısız olduğunda site eski haliyle kalır.", "GitHub Pages kesintisi.", "Özel alan adı doğrulaması bozulduğunda."],
    olasiliklar: ["1. Olasılık — githubstatus.com'da Pages bileşeni sorunlu mu?", "2. Olasılık — Actions'ta son çalışma kırmızıysa log'u oku; gerekirse Re-run all jobs.", "3. Olasılık — Son commit'i geri al (git revert) ve gönder.", "4. Olasılık — Settings › Pages › Custom domain doğrulamasını kontrol et."],
    dogrulama: "Başarı ölçütü: /surum.json açılır; Actions son çalışma yeşil." }),
  github_durum: () => ({ yol: ["githubstatus.com", "Depo › Actions"], kosullar: ["GitHub Pages/Actions/API bileşenlerinde kesinti.", "Reklam engelleyici durum sayfasını engelliyorsa kart 'ulaşılamadı' der (kesinti DEĞİL)."], olasiliklar: ["1. Olasılık — Resmî sayfayı aç; bileşen 'Operational' mı?", "2. Olasılık — Kesinti varsa bekle; acil değişiklik için Actions'ı Re-run et.", "3. Olasılık — Engelleyiciyi bu site için kapat."], dogrulama: "Başarı ölçütü: bileşenler 'Operational'." }),
  cloudflare_durum: () => ({ yol: ["cloudflarestatus.com", "Cloudflare Dashboard › Workers & Pages › Metrics"], kosullar: ["Workers/R2/Pages/DNS bileşenlerinde kesinti.", "Günlük 100.000 istek kotası dolduğunda Worker'lar hata verir."], olasiliklar: ["1. Olasılık — Resmî sayfada olay var mı?", "2. Olasılık — Metrics'te kota dolmuş mu? UTC 00:00'da sıfırlanır.", "3. Olasılık — Yedeklerim ve Verilerim › Worker Anahtarları'ndan gereksiz Worker'ları geçici kapat."], dogrulama: "Başarı ölçütü: Worker kartları yeşil." }),
  render_platform: () => ({ yol: ["status.render.com", "dashboard.render.com › servis › Events / Logs"], kosullar: ["Render platform kesintisi.", "Durum sayfası tarayıcıdan okunamıyorsa (engelleyici/CORS) bu Render'ın çöktüğü anlamına gelmez."], olasiliklar: ["1. Olasılık — Resmî sayfada olay var mı?", "2. Olasılık — Aşağıdaki 'Render.com — benim servislerim' sınamasını çalıştır: asıl önemli olan senin servislerindir."], dogrulama: "Başarı ölçütü: kendi servislerin yanıt veriyor." }),
  csp: () => ({ yol: ["Depo › Settings › Pages › Source = GitHub Actions", "Depo › Actions › 'GitHub Pages Build ve Deploy' (csp_hash_enjekte.rb eklentisi burada çalışır)"], kosullar: ["Site doğrudan dal derlemesiyle yayınlanırsa Jekyll eklentisi çalışmaz ve CSP gevşek 'unsafe-inline' yedeğiyle açılır.", "Satır içi betik eklendiyse hash listesi yeniden üretilmelidir."], olasiliklar: ["1. Olasılık — Settings › Pages › Source'u 'GitHub Actions' yap.", "2. Olasılık — Actions'ta workflow'u çalıştır ve yeşil bitmesini bekle.", "3. Olasılık — Yeni satır içi <script> eklediysen ya harici .js'e taşı ya da build'in hash'i yeniden üretmesini bekle."], dogrulama: "Başarı ölçütü: 'satır içi betikler hash'le korunuyor (sıkı CSP)'." }),
  oturum: () => ({ yol: ["Panelim › Açık Oturumlar", "Giriş sayfası"], kosullar: ["Başka cihazdan 'tüm oturumları kapat' yapıldığında.", "Hareketsizlik zaman aşımı oturumu kapattıysa.", "Refresh token yeniden kullanıldığında (güvenlik nedeniyle iptal)."], olasiliklar: ["1. Olasılık — Çıkış yap, yeniden gir.", "2. Olasılık — Açık Oturumlar'da bu cihaz sonlandırılmış mı?", "3. Olasılık — Tarayıcı çerez/depolama temizlenmiş olabilir."], dogrulama: "Başarı ölçütü: 'Oturum belirteci sunucuda doğrulandı'." }),
  github_depo: () => ({ yol: ["github.com/abdullah-eymen-asru/abdullah-eymen-asru.github.io › Settings › General", "Depo › Actions"], kosullar: ["Depo özel yapılırsa / silinirse / adı değişirse herkese açık API 404 verir.", "Anonim GitHub API sınırı dolduğunda (saatte 60 istek) kontrol yapılamaz."], olasiliklar: ["1. Olasılık — Depoyu tarayıcıda aç; görünürlük ve ad doğru mu?", "2. Olasılık — Son Actions çalışması kırmızıysa log'u oku.", "3. Olasılık — 1 saat sonra tekrar dene (istek sınırı)."], dogrulama: "Başarı ölçütü: 'depo erişilebilir · son iş akışı success'." }),
  turnstile_db: () => ({ yol: ["Supabase › SQL Editor › New query (0157, 0159, 0160, 0161 sırasıyla)", "Panel › Sistem & Güvenlik › Turnstile Güvenliği"], kosullar: ["0157_turnstile_merkezi_yonetim.sql henüz çalıştırılmadıysa tablo/RPC yoktur (42883/PGRST202).", "Yetkisiz hesap (yalnızca Site Sahibi/Admin okur).", "Supabase proje 'Paused'."], olasiliklar: ["1. Olasılık — SQL dosyalarını sırayla çalıştır: 0157 → 0159 → 0160 → 0161 (hepsi tekrar çalıştırılabilir).", "2. Olasılık — Supabase › Settings › API › 'Reload schema' (PostgREST şema önbelleği).", "3. Olasılık — Site Sahibi/Admin hesabıyla dene."], dogrulama: "Başarı ölçütü: 'Ayar tablosu okundu ve durum RPC'si yanıt verdi'." }),
  turnstile_worker: () => ({ yol: [workerKayitYolu("turnstile-dogrulama-worker"), workerSecretYolu("turnstile-dogrulama-worker") + " › TURNSTILE_SECRET", "Depoda _config.yml › turnstile_worker_url"], kosullar: ["turnstile_worker_url boşsa ya da yanlış adrese gidiyorsa.", "TURNSTILE_SECRET tanımlı değilse /saglik 'secret_tanimli:false' döner.", "Worker dağıtılmamışsa ya da workers.dev kapalıysa."], olasiliklar: ["1. Olasılık — _config.yml › turnstile_worker_url = https://turnstile-dogrulama-worker." + "aeymena.workers.dev (sonunda / yok).", "2. Olasılık — Worker'ı dağıt (cloudflare worker/turnstile_dogrulama_worker/worker.js).", "3. Olasılık — TURNSTILE_SECRET'ı Turnstile › widget › Secret key'den kopyalayıp Secret olarak gir; " + DEPLOY], dogrulama: "Başarı ölçütü: 'Worker ayakta ve TURNSTILE_SECRET tanımlı'." }),
  turnstile_istemci: () => ({ yol: ["Cloudflare Dashboard › Turnstile › widget › Settings › Hostname Management", "Depoda _config.yml › turnstile_sitekey", "Depoda _headers / _layouts/default.html › CSP (script-src, frame-src, connect-src: https://challenges.cloudflare.com)"], kosullar: ["Site Key yanlış ya da silinmişse (kod 1100/1101).", "Alan adı widget'ın Hostname listesinde yoksa (kod 110200).", "CSP challenges.cloudflare.com'u engelliyorsa.", "Reklam engelleyici betiği yüklemiyorsa.", "Aynı sayfada çakışan başka bir Turnstile widget'ı varsa aralıklı hata verir (test, izole kapsayıcıda yapılır)."], olasiliklar: ["1. Olasılık — Turnstile › widget › Hostname Management'a abdullah-eymen-asru.github.io ve abdullah-eymen-asru.pages.dev ekle.", "2. Olasılık — Site Key'i widget'tan kopyalayıp _config.yml › turnstile_sitekey'e yaz (Secret key DEĞİL).", "3. Olasılık — CSP'de https://challenges.cloudflare.com script-src + frame-src + connect-src'de olmalı.", "4. Olasılık — Engelleyici eklentiyi kapat; sayfayı sert yenile ve tekrar sına.", "5. Olasılık — Aralıklı hata: art arda iki kez ↻ Sına'ya basma; 5 sn bekle (her sınama kendi izole kapsayıcısını ve turnstile.remove() temizliğini kullanır)."], dogrulama: "Başarı ölçütü: 'Betik CSP'ye takılmadan yüklendi; Site Key geçerli ve bu alan adı için izinli'." }),
  render_servis: (b) => ({ yol: ["dashboard.render.com › " + (b.etiket || "servis") + " › Events (Deploy durumu) ve Logs", "dashboard.render.com › " + (b.etiket || "servis") + " › Environment (API_KEY, PORT)", b.secretlar ? "Worker tarafı: " + b.secretlar.map((s) => `${workerSecretYolu(b.workerAd || "<worker>")} › ${s}`).join("  |  ") : ""].filter(Boolean),
    kosullar: ["Ücretsiz Render servisi 15 dk hareketsizlikte uykuya geçer; ilk istek 30–60 sn sürer (kesinti DEĞİLDİR).", "Servis 'Failed' / 'Suspended' ise (aylık 750 ücretsiz saat bitti ya da derleme başarısız).", "Worker'daki *_API_URL yanlışsa (ör. sonunda yol var, http:// ya da farklı servis adresi) bağlantı anında reddedilir.", "Sağlık ucu /saglik yerine /health ya da / ise tek uca bakan sınama yanlış alarm verir."],
    olasiliklar: ["1. Olasılık — Uyku: sınamayı bir kez daha çalıştır; ilk deneme uyandırır (≤ 60 sn).", "2. Olasılık — Adres: Render servis adresi ile Worker Secret'ındaki " + (b.secretlar?.[0] || "*_API_URL") + " AYNI mı? (https://, yol yok).", "3. Olasılık — Sağlık ucu: bu motor /saglik → /health → /healthz → / sırasıyla dener; kartta hangi uçların hangi kodu verdiği yazar.", "4. Olasılık — Servis 'Failed/Suspended': Render › Events'te derleme hatasına bak; Manual Deploy › 'Clear build cache & deploy'.", "5. Olasılık — API_KEY uyuşmazlığı (HTTP 401/403): Render Environment API_KEY ile Worker Secret'ındaki anahtar aynı olmalı.", "6. Olasılık — Worker'lar yeni sürümde mi? (denemeler ayrıntısı eski Worker'da görünmez; yeniden dağıt.)"],
    dogrulama: "Başarı ölçütü: kartta 'yanıt veriyor · N ms' ve çalışan uç yazar; deno/ffmpeg/LibreOffice ✓." }),
};

/** Ana işlev: bir rehber nesnesi üretir. anahtar: "worker:<kod>" | "secret:<kod>" | sabit anahtar. */
export function rehberVerisi(anahtar, baglam = {}) {
  const w = baglam.ad ? workerBul(baglam.ad) : null;
  const b = { ...baglam, klasor: baglam.klasor || w?.klasor };
  if (anahtar.startsWith("worker:")) return workerRehberi(anahtar.slice(7), b);
  if (anahtar.startsWith("secret:")) return secretRehberi(anahtar.slice(7), b);
  const f = SABIT[anahtar];
  return f ? f(b) : workerRehberi("varsayilan", b);
}

/** <details> akordeonu. Başlık sabit; içerik rehberVerisi'nden. */
export function rehberAkordeon(anahtar, baglam = {}, { baslik = "Detaylı Çözüm Rehberi" } = {}) {
  const v = rehberVerisi(anahtar, baglam);
  const liste = (cinsi, dizi, ek = "") => el(cinsi, { class: `sd-rehber-liste ${ek}`.trim() }, ...dizi.map((x) => el("li", { text: x })));
  return el("details", { class: "sd-rehber sd-rehber-ac" },
    el("summary", { text: baslik }),
    el("div", { class: "sd-rehber-govde" },
      v.yol?.length ? el("section", {}, el("h5", { text: "1) Tam menü yolu — nereden yapılacak?" }), liste("ul", v.yol)) : null,
      v.kosullar?.length ? el("section", {}, el("h5", { text: "2) Hangi koşullarda tetiklenir?" }), liste("ul", v.kosullar)) : null,
      v.olasiliklar?.length ? el("section", {}, el("h5", { text: "3) Tüm olasılıklar — sırayla dene" }), liste("ul", v.olasiliklar, "sd-rehber-numarali")) : null,
      v.dogrulama ? el("p", { class: "sd-rehber-dogrulama", text: v.dogrulama }) : null));
}

export { workerKayitlariYolu };
