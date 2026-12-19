// Cloudflare Worker — İzlediklerim/Okuduklarım panosuna YAZMA (yeni kayıt
// ekleme, arama, güncelleme) yetkisi verir. `izleme_okuma_worker/worker.js`
// ile KARIŞTIRMA: o Worker sadece OKUR (herkese açık, siteyi besler) ve
// GITHUB_TOKEN'ı "project" okuma izniyle yeterlidir. BU Worker ise GERÇEK
// bir yazma işlemi yapar (yeni issue açar, panoya ekler, alanlarını
// doldurur, mevcut kayıtları arayıp günceller), bu yüzden:
//
//   1) SADECE 'owner' (Site Sahibi) rolüne izin verir — editor/manager/admin
//      bile DAHİL DEĞİLDİR (github_icerik_yonetim_worker'daki gibi geniş bir
//      "içerik yöneticisi" kümesi burada BİLİNÇLİ OLARAK kullanılmıyor,
//      çünkü bu panonun içeriği site sahibinin KİŞİSEL izleme/okuma
//      kaydıdır, bir editöre devredilebilecek bir "site içeriği" değildir).
//   2) GITHUB_TOKEN'ın bu repo için "Issues: Read and write" ve
//      "Projects: Read and write" (Classic PAT ise "repo" + "project")
//      izinlerine ihtiyacı vardır — izleme_okuma_worker'ınkinden DAHA
//      GENİŞ bir izin seti. Bu yüzden İKİ Worker'ın secret'ını AYNI PAT
//      olarak paylaşmak yerine ayrı bir PAT kullanman önerilir (en az
//      ayrıcalık ilkesi — okuma Worker'ı asla yazma yapamamalı).
//
// Nasıl çalışır (bkz. panel/izleme-okuma-yonetim.md +
// assets/js/izleme-okuma-yonetim/izleme-okuma-yonetim.js):
//   1. Owner, panelde formu doldurup gönderir.
//   2. Sayfa bu Worker'a kendi Supabase oturum token'ını Authorization
//      header'ında göndererek POST atar.
//   3. Worker: (a) token'ı Supabase'te doğrular, (b) rolün 'owner' olduğunu
//      kontrol eder, (c) GitHub'da yeni bir Issue açar (başlık + açıklama),
//      (d) o Issue'yu ilgili Projects panosuna (izleme=2, okuma=3) ekler,
//      (e) formda doldurulan alanları (Durum, Tür, Puan, ... ) panodaki
//      ilgili custom field'lara yazar.
//   4. Sonuç JSON olarak panele döner; PAT hiçbir zaman tarayıcıya gitmez.
//
// UÇ NOKTALAR:
//   GET  /alanlar?project=izleme|okuma        -> panodaki field tanımları
//   GET  /liste?project=...&q=...&sayfa=1     -> mevcut issue'ları ara/listele
//   GET  /kayit/:number?project=...           -> tek bir kaydın güncel alan değerleri
//   POST /kayit-ekle                          -> yeni issue aç + panoya ekle + alan doldur
//   POST /kayit-guncelle                      -> mevcut issue'nun başlık/açıklama/alanlarını güncelle

const GITHUB_LOGIN = "abdullah-eymen-asru";
const REPO_OWNER = "abdullah-eymen-asru";
const REPO_NAME = "izleme-okuma-listem";

// İki proje + her birine atanan label. Kullanıcı bu repoda issue'ları
// "izleme" ve "okuma" diye iki ayrı label ile ayırıp yönetiyor — bu Worker
// da yeni issue'yu AÇARKEN aynı label'ı otomatik ekler, panel tarafında
// ayrıca elle işaretlemeye gerek kalmaz.
const PROJECTS = {
  izleme: { number: 2, label: "izleme" },
  okuma: { number: 3, label: "okuma" },
};

// Panelin yazabildiği/gösterebildiği TEK field tipleri bunlar. GitHub'ın
// "yerleşik" (built-in) alanları — Assignees, Labels, Reviewers, Milestone,
// Repository, Linked pull requests, Parent issue, Sub-issues progress,
// Created/Updated/Closed (tarih meta verisi), Title vb. — updateProjectV2ItemFieldValue
// mutasyonu ile YAZILAMAZ (GitHub bunları "currently not supported"
// hatasıyla reddeder) ve/veya tamamen farklı bir API gerektirir (ör.
// Assignees issue'nun kendisine, addAssigneesToAssignable ile atanır). Bu
// yüzden hem form kurulumunda (/alanlar) hem de değer yazarken
// (alanlariDoldur) SADECE bu 4 dataType'a izin veriyoruz — isim bazlı bir
// kara liste tutmak yerine (kırılgan: kullanıcı özel bir alana "Milestone"
// adını verirse ya da GitHub yeni bir yerleşik tip eklerse çalışmaz), TİP
// bazlı bir beyaz liste kullanmak GitHub'ın API'sinin kendi
// sınıflandırmasına dayandığı için çok daha güvenilir.
const YAZILABILIR_DATATYPE_SETI = new Set(["TEXT", "NUMBER", "DATE", "SINGLE_SELECT"]);

const corsHeadersOlustur = (origin) => {
  const allowedOrigins = [
    "https://abdullah-eymen-asru.github.io",
    "https://abdullah-eymen-asru.pages.dev",
    "http://localhost:4000",
    "http://127.0.0.1:5500",
  ];
  // GÜVENLİK: github_icerik_yonetim_worker'daki AYNI kural — TAM (===)
  // eşleşme şart, startsWith/includes ile önek/parça eşleşmesi YOK. Bu
  // Worker da gerçek bir GitHub yazma yetkisi verdiği için aynı titizlik
  // gerekiyor.
  const isAllowed = allowedOrigins.includes(origin);
  return {
    headers: {
      "Access-Control-Allow-Origin": isAllowed ? origin : allowedOrigins[0],
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      Vary: "Origin",
    },
    isAllowed,
  };
};

function jsonYanit(body, status, corsHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

// GitHub GraphQL, ağır/yoğun anlarda "Something went wrong while executing your query on <zaman>. Please include `<id>`
// when reporting this issue." (veya 502/503/504, secondary rate limit) gibi GEÇİCİ sunucu hataları döndürür; aynı istek
// birkaç yüz ms sonra genellikle geçer. Bu yüzden geçici hatalarda 3 denemeye kadar artan bekleyişle tekrar denenir.
// Kalıcı hatalar (geçersiz girdi, yetki, bulunamadı) HEMEN fırlatılır. Mutasyonlar bu tür hatada çoğunlukla işlenmemiştir;
// tekrar edilmeleri idempotent'tir (aynı alan değerini yeniden yazmak/aynı issue'yu aynı başlığa güncellemek zararsız).
// GitHub'dan gelen GERÇEK hatayı kullanıcıya (Site Sahibi) anlaşılır Türkçe ipucu + ham ayrıntıyla döndürür.
// Eskiden tüm hatalar "Kayıt eklenemedi. Lütfen tekrar deneyin." olarak yutuluyordu; token yetkisi/proje erişimi gibi KALICI
// sorunlar bu yüzden teşhis edilemiyordu. Token değeri hiçbir zaman buraya girmez (yalnızca GitHub'ın hata metni).
function hataYaniti(baslik, err, ekBilgi) {
  const ham = String(err?.message || err || "bilinmeyen hata").replace(/ghp_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+/g, "[gizlendi]");
  let ipucu = "";
  if (/Resource not accessible by (personal access token|integration)|insufficient.?scopes|FORBIDDEN/i.test(ham)) {
    ipucu = "GITHUB_TOKEN bu işlem için yetkisiz. Classic PAT'ta 'repo' + 'project' (tam project, yalnızca read:project değil) işaretli olmalı; fine-grained PAT'ta Issues = Read and write, Projects = Read and write (kullanıcı projeleri için hesap düzeyi 'Projects' izni) gerekir.";
  } else if (/Bad credentials|\b401\b/i.test(ham)) {
    ipucu = "GITHUB_TOKEN geçersiz ya da süresi dolmuş. Yeni bir PAT üretip Worker secret'ını (GITHUB_TOKEN) güncelle.";
  } else if (/Could not resolve to a (User|Repository)|Repo bulunamadı/i.test(ham)) {
    ipucu = `Repo/kullanıcı bulunamadı ya da token göremiyor: ${REPO_OWNER}/${REPO_NAME}. Repo adı ve token'ın bu repoya erişimi kontrol edilmeli.`;
  } else if (/Proje bulunamadı/i.test(ham)) {
    ipucu = "GitHub Projects panosu bulunamadı: proje numaraları (izleme = 2, okuma = 3) ya da token'ın proje erişimi yanlış. /tani uç noktası ayrıntı verir.";
  } else if (/geçici olarak yanıt veremedi|ağ hatası|rate limit|secondary/i.test(ham)) {
    ipucu = "GitHub geçici olarak yanıt vermiyor; bir dakika sonra tekrar dene.";
  }
  const durum = Number(err?.durum) || (/HTTP (\d{3})/.exec(ham)?.[1] ? Number(/HTTP (\d{3})/.exec(ham)[1]) : undefined);
  return { message: `${baslik}: ${ipucu || ham.slice(0, 240)}`, ipucu: ipucu || undefined, durum, detay: ham.slice(0, 800), ...(ekBilgi || {}) };
}

/**
 * Yazma işlemi 404/403 ile reddedilince NEDENİ ayırt eder (GitHub, erişimi olmayan token'a "Not Found" der; yani 404 çoğunlukla "yetki yok"tur).
 * Token DEĞERİ hiçbir yere yazılmaz. Ek 2 istek yalnızca hata anında harcanır.
 */
async function hataYanitiTeshisli(token, baslik, err, ekBilgi) {
  const y = hataYaniti(baslik, err, ekBilgi);
  if (err?.durum !== 404 && err?.durum !== 403) return y;
  let ipucu = "";
  try {
    const rp = await githubRest(token, `/repos/${REPO_OWNER}/${REPO_NAME}`);
    if (rp.has_issues === false) ipucu = `${REPO_OWNER}/${REPO_NAME} reposunda Issues kapalı: GitHub › repo Settings › General › Features › Issues'u işaretle.`;
    else if (rp.permissions && rp.permissions.push === false) ipucu = `GITHUB_TOKEN ${REPO_OWNER}/${REPO_NAME} reposunu OKUYABİLİYOR ama YAZAMIYOR. Fine-grained token'da bu repo için Issues = Read and write (ve Metadata = Read) ver; classic token'da 'repo' işaretli olsun.`;
    else ipucu = `Repo okunabiliyor ve yazma izni görünüyor; yine de issue açılamadı (${String(err.message).slice(0, 120)}). Token'ın bu repoya 'Issues: Read and write' verdiğini ve organizasyon/SSO onayı gerekmediğini kontrol et.`;
  } catch (e2) {
    ipucu = e2?.durum === 404
      ? `GITHUB_TOKEN ${REPO_OWNER}/${REPO_NAME} reposunu GÖREMİYOR (GitHub bunu 404 Not Found diye bildirir). Yeni token oluştururken "Repository access" bölümünde bu reposu seçmelisin (fine-grained) ya da classic token'da 'repo' işaretlemelisin; ardından BU Worker'ın (izleme-okuma-yonetim-worker) GITHUB_TOKEN secret'ını güncelle — izleme-okuma-api'deki secret ayrıdır. Repo adı değiştiyse worker.js başındaki REPO_NAME'i düzelt.`
      : `GitHub'a ulaşılamadı: ${String(e2?.message || e2).slice(0, 140)}`;
  }
  return { ...y, message: `${baslik}: ${ipucu}`, ipucu };
}

// ── Issue tabanlı listeleme (Projects V2'den BAĞIMSIZ) ──
// Panodaki kayıtlar GitHub Issues'tur. Projects V2 (token izni, node ID, pano numarası) bozuk olsa bile kayıtlar listelenebilsin diye
// ana kaynak repo issue'larıdır (açık + kapalı, PR'lar hariç); Projects V2 yalnızca alan değerlerini (puan, tarih vb.) ekler.
const KATEGORI_ETIKETLERI = {
  izleme: [/^izle/i, /^izled/i],
  okuma: [/^oku/i, /^okud/i],
};
const etiketNormal = (ad) => String(ad || "").toLocaleLowerCase("tr").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g").trim();
function issueKategorileri(issue) {
  const sonuc = new Set();
  for (const l of issue.labels || []) {
    const ad = etiketNormal(typeof l === "string" ? l : l.name);
    for (const [anahtar, desenler] of Object.entries(KATEGORI_ETIKETLERI)) if (desenler.some((d) => d.test(ad))) sonuc.add(anahtar);
  }
  return sonuc;
}
async function tumIssuelariGetir(token) {
  const hepsi = [];
  for (let sayfa = 1; sayfa <= 10; sayfa++) {
    const dizi = await githubRest(token, `/repos/${REPO_OWNER}/${REPO_NAME}/issues?state=all&per_page=100&sort=created&direction=desc&page=${sayfa}`);
    if (!Array.isArray(dizi) || !dizi.length) break;
    hepsi.push(...dizi.filter((i) => !i.pull_request));
    if (dizi.length < 100) break;
  }
  return hepsi;
}

const GECICI_HATA_RE = /something went wrong while executing|timeout|timed out|rate limit|abuse|temporar|try again|502|503|504/i;
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));

async function githubGraphql(token, query, variables, deneme = 1) {
  const MAKS_DENEME = 3;
  let res;
  try {
    res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/vnd.github+json",
        "User-Agent": "portfolyo-site-izleme-okuma-yonetim-worker",
      },
      body: JSON.stringify({ query, variables }),
    });
  } catch (ag) {
    if (deneme < MAKS_DENEME) {
      await bekle(500 * deneme);
      return githubGraphql(token, query, variables, deneme + 1);
    }
    throw new Error("GitHub'a ulaşılamadı (ağ hatası). Biraz sonra tekrar dene.");
  }
  if (!res.ok) {
    if ([502, 503, 504].includes(res.status) && deneme < MAKS_DENEME) {
      await bekle(600 * deneme);
      return githubGraphql(token, query, variables, deneme + 1);
    }
    let govde = "";
    try { govde = (JSON.parse(await res.text())?.message || "").slice(0, 300); } catch (_e) { /* gövde yok */ }
    const e = new Error(`GitHub GraphQL HTTP ${res.status} ${res.statusText}${govde ? " — " + govde : ""}`);
    e.durum = res.status;
    throw e;
  }
  const json = await res.json();
  if (json.errors) {
    const metin = JSON.stringify(json.errors);
    if (GECICI_HATA_RE.test(metin) && deneme < MAKS_DENEME) {
      await bekle(700 * deneme);
      return githubGraphql(token, query, variables, deneme + 1);
    }
    if (GECICI_HATA_RE.test(metin)) {
      // İstek kimliği (örn. 270D:343C…) GitHub destek kaydı için faydalı; ham JSON'u kullanıcıya dökmeyiz.
      const kimlik = /`([0-9A-F:]{10,})`/i.exec(metin)?.[1];
      throw new Error(
        "GitHub geçici olarak yanıt veremedi (birkaç deneme yapıldı). Bir dakika sonra tekrar dene." +
          (kimlik ? ` [GitHub istek kimliği: ${kimlik}]` : "")
      );
    }
    throw new Error("GraphQL hatası: " + metin);
  }
  return json.data;
}

async function githubRest(token, path, options = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "portfolyo-site-izleme-okuma-yonetim-worker",
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const bodyText = await res.text();
  const body = bodyText ? JSON.parse(bodyText) : null;
  if (!res.ok) {
    const mesaj = body?.message || `GitHub REST hatası`;
    const e = new Error(`GitHub REST HTTP ${res.status} — ${mesaj}`);
    e.durum = res.status;
    throw e;
  }
  return body;
}

// Bir repoda verilen isimde bir label var mı diye bakar, yoksa oluşturur.
// Kullanıcı zaten "izleme"/"okuma" adında iki label'ı elle oluşturmuş
// olabilir — bu durumda var olanı bozmadan sadece kullanır. Yoksa (ör.
// repo daha yeni kurulduysa) makul bir renkle otomatik oluşturur.
async function labelGarantiEt(token, labelAdi) {
  try {
    await githubRest(token, `/repos/${REPO_OWNER}/${REPO_NAME}/labels/${encodeURIComponent(labelAdi)}`);
    return; // zaten var
  } catch (_err) {
    // yok say, aşağıda oluşturmayı dene
  }
  try {
    await githubRest(token, `/repos/${REPO_OWNER}/${REPO_NAME}/labels`, {
      method: "POST",
      body: JSON.stringify({
        name: labelAdi,
        color: labelAdi === "izleme" ? "1f6feb" : "8250df",
        description: labelAdi === "izleme" ? "İzlediklerim panosu kaydı" : "Okuduklarım panosu kaydı",
      }),
    });
  } catch (_err) {
    // Yarış durumu (aynı anda oluşturulmuş olabilir) ya da izin sorunu —
    // issue açma işlemini bu yüzden durdurmuyoruz, label olmadan da issue
    // açılabilir; sadece etiketlenmemiş kalır.
  }
}

// Projenin node ID'sini + tüm field'larını (id, ad, tip, single-select
// seçenekleri) tek sorguda getirir. Bu bilgi olmadan updateProjectV2ItemFieldValue
// çağrısı yapılamaz — GraphQL, field'ı isimle değil ID ile ister.
const PROJE_FIELDS_QUERY = `
query($login: String!, $number: Int!) {
  user(login: $login) {
    projectV2(number: $number) {
      id
      fields(first: 50) {
        nodes {
          ... on ProjectV2FieldCommon { id name dataType }
          ... on ProjectV2SingleSelectField {
            id name dataType
            options { id name }
          }
        }
      }
    }
  }
}
`;

// Kullanıcı projesi (user.projectV2) okunamazsa (fine-grained token'da sık görülür) repoya bağlı projeyi (repository.projectV2) dener.
function repoSorgusu(sorgu) {
  return sorgu
    .replace("query($login: String!, $number: Int!", "query($owner: String!, $name: String!, $number: Int!")
    .replace("user(login: $login)", "repository(owner: $owner, name: $name)");
}
async function projeSorgusuCalistir(token, sorgu, number, ekDegiskenler = {}) {
  let ilkHata = null;
  try {
    const d = await githubGraphql(token, sorgu, { login: GITHUB_LOGIN, number, ...ekDegiskenler });
    if (d?.user?.projectV2) return d.user.projectV2;
  } catch (e) { ilkHata = e; }
  try {
    const d = await githubGraphql(token, repoSorgusu(sorgu), { owner: REPO_OWNER, name: REPO_NAME, number, ...ekDegiskenler });
    if (d?.repository?.projectV2) return d.repository.projectV2;
  } catch (e) { ilkHata = ilkHata || e; }
  if (ilkHata) throw ilkHata;
  throw new Error(`Proje bulunamadı: number=${number}`);
}

async function projeBilgisiGetir(token, projectNumber) {
  return projeSorgusuCalistir(token, PROJE_FIELDS_QUERY, projectNumber);
}

const CREATE_ISSUE_MUTATION = `
mutation($repositoryId: ID!, $title: String!, $body: String, $labelIds: [ID!]) {
  createIssue(input: { repositoryId: $repositoryId, title: $title, body: $body, labelIds: $labelIds }) {
    issue { id number url }
  }
}
`;

const ADD_ITEM_MUTATION = `
mutation($projectId: ID!, $contentId: ID!) {
  addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) {
    item { id }
  }
}
`;

const SET_TEXT_MUTATION = `
mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $text: String!) {
  updateProjectV2ItemFieldValue(input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: { text: $text } }) {
    projectV2Item { id }
  }
}
`;

const SET_NUMBER_MUTATION = `
mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $number: Float!) {
  updateProjectV2ItemFieldValue(input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: { number: $number } }) {
    projectV2Item { id }
  }
}
`;

const SET_DATE_MUTATION = `
mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $date: Date!) {
  updateProjectV2ItemFieldValue(input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: { date: $date } }) {
    projectV2Item { id }
  }
}
`;

const SET_SINGLE_SELECT_MUTATION = `
mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
  updateProjectV2ItemFieldValue(input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: { singleSelectOptionId: $optionId } }) {
    projectV2Item { id }
  }
}
`;

// Bir single-select alana YENİ bir seçenek ekler. GitHub'ın API'si
// (updateProjectV2SingleSelectField) bir "ekle" mutasyonu SUNMUYOR —
// alanın TÜM seçenek listesini olduğu gibi geri gönderip sonuna yeni
// seçeneği eklemen gerekiyor, yoksa var olan seçenekler silinir. Bu
// yüzden `mevcutSecenekler`i (id+name+color) olduğu gibi koruyup sadece
// sona bir tane daha ekliyoruz. Renk için basit, döngüsel bir palet
// kullanılıyor — GitHub'ın renk zorunluluğu var ama hangi renk olduğu
// önemli değil, panelin kendisi renk göstermiyor.
const RENK_PALETI = ["GRAY", "BLUE", "GREEN", "YELLOW", "ORANGE", "RED", "PINK", "PURPLE"];

const ADD_SINGLE_SELECT_OPTION_MUTATION = `
mutation($projectId: ID!, $fieldId: ID!, $options: [ProjectV2SingleSelectFieldOptionInput!]!) {
  updateProjectV2SingleSelectField(input: { projectId: $projectId, fieldId: $fieldId, options: $options }) {
    projectV2SingleSelectField { id name options { id name } }
  }
}
`;

async function tekSecimAlaninaYeniSecenekEkle(token, projectDbId, field, yeniSecenekAdi) {
  const mevcutSecenekler = (field.options || []).map((o, i) => ({
    name: o.name,
    color: RENK_PALETI[i % RENK_PALETI.length],
    description: "",
  }));
  // Yarış/tekrar durumunda aynı isimde ikinci bir seçenek oluşturmayalım.
  const zatenVarMi = mevcutSecenekler.find((o) => o.name === yeniSecenekAdi);
  if (zatenVarMi) return field.options.find((o) => o.name === yeniSecenekAdi);

  const guncelListe = [
    ...mevcutSecenekler,
    { name: yeniSecenekAdi, color: RENK_PALETI[mevcutSecenekler.length % RENK_PALETI.length], description: "" },
  ];
  const data = await githubGraphql(token, ADD_SINGLE_SELECT_OPTION_MUTATION, {
    projectId: projectDbId,
    fieldId: field.id,
    options: guncelListe,
  });
  const guncelField = data.updateProjectV2SingleSelectField.projectV2SingleSelectField;
  // field.options'ı da bellekte güncelle ki aynı istekte aynı alana ikinci
  // bir yeni seçenek daha eklenirse (teoride olası değil ama savunma
  // amaçlı) tekrar API'ye gitmeden bulunabilsin.
  field.options = guncelField.options;
  return guncelField.options.find((o) => o.name === yeniSecenekAdi);
}

// `alanlar`: panelden gelen { "Durum": "İzleniyor", "Puan": 7, ... } gibi
// düz bir obje. Her anahtar projedeki field adıyla BİREBİR eşleşmeli
// (panel formu bu adları projeBilgisiGetir() sonucundan zaten dinamik
// olarak üretiyor, bkz. ilgili JS). Tip (text/number/date/singleSelect)
// projenin kendi field tanımından okunuyor — panel tarafında ayrıca tip
// belirtmeye gerek yok. Single-select bir alan için değer "__yeni__:<isim>"
// formatındaysa (bkz. panelin "+ Yeni seçenek ekle" seçeneği), önce panoya
// yeni bir seçenek eklenir, sonra o seçenek kayda uygulanır.
async function alanlariDoldur(token, project, projectDbId, itemId, alanlar) {
  const sonuclar = [];
  for (const [alanAdi, ham] of Object.entries(alanlar)) {
    if (ham === undefined || ham === null || ham === "") continue;
    const field = project.fields.nodes.find((f) => f && f.name === alanAdi);
    if (!field) {
      sonuclar.push({ alan: alanAdi, basarili: false, hata: "Panoda bu isimde bir alan yok." });
      continue;
    }
    if (!YAZILABILIR_DATATYPE_SETI.has(field.dataType)) {
      // Savunma amaçlı ikinci kontrol — /alanlar zaten bu tipleri forma
      // hiç koymuyor, ama panelin gönderdiği isteğe güvenmek yerine burada
      // da doğruluyoruz (bkz. YAZILABILIR_DATATYPE_SETI tanımındaki not).
      sonuclar.push({ alan: alanAdi, basarili: false, hata: "Bu alan türü (" + field.dataType + ") panel üzerinden yazılamıyor." });
      continue;
    }
    try {
      if (field.dataType === "SINGLE_SELECT") {
        const YENI_SECENEK_ONEKI = "__yeni__:";
        let secenek;
        if (typeof ham === "string" && ham.startsWith(YENI_SECENEK_ONEKI)) {
          const yeniAd = ham.slice(YENI_SECENEK_ONEKI.length).trim();
          if (!yeniAd) {
            sonuclar.push({ alan: alanAdi, basarili: false, hata: "Yeni seçenek adı boş olamaz." });
            continue;
          }
          secenek = await tekSecimAlaninaYeniSecenekEkle(token, projectDbId, field, yeniAd);
        } else {
          secenek = field.options?.find((o) => o.name === ham);
        }
        if (!secenek) {
          sonuclar.push({ alan: alanAdi, basarili: false, hata: `"${ham}" seçeneği panoda tanımlı değil.` });
          continue;
        }
        await githubGraphql(token, SET_SINGLE_SELECT_MUTATION, {
          projectId: projectDbId,
          itemId,
          fieldId: field.id,
          optionId: secenek.id,
        });
      } else if (field.dataType === "NUMBER") {
        await githubGraphql(token, SET_NUMBER_MUTATION, {
          projectId: projectDbId,
          itemId,
          fieldId: field.id,
          number: Number(ham),
        });
      } else if (field.dataType === "DATE") {
        await githubGraphql(token, SET_DATE_MUTATION, {
          projectId: projectDbId,
          itemId,
          fieldId: field.id,
          date: ham,
        });
      } else {
        await githubGraphql(token, SET_TEXT_MUTATION, {
          projectId: projectDbId,
          itemId,
          fieldId: field.id,
          text: String(ham),
        });
      }
      sonuclar.push({ alan: alanAdi, basarili: true });
    } catch (err) {
      console.error("Alan yazma hatası:", alanAdi, err);
      sonuclar.push({ alan: alanAdi, basarili: false, hata: "İşlem tamamlanamadı." });
    }
  }
  return sonuclar;
}

// ---- ARAMA / LİSTELEME / TEKİL KAYIT OKUMA ----
//
// Not: Bu Worker'ın OKUMA amacıyla `izleme_okuma_worker/worker.js`'i
// (herkese açık, salt okuma) TEKRAR KULLANMASI yerine burada AYRI, kendi
// GraphQL sorgusu var — çünkü panelin ihtiyacı FARKLI: (a) issue'nun kendi
// numarası + açıklaması (body) da lazım (herkese açık Worker'da bu YOK,
// çünkü site sadece "Title"ı gösteriyor), (b) sonucun panoda GÖRÜNMEYEN
// (henüz projeye eklenmemiş) issue'ları da kapsaması gerekebilir — ama bu
// ilk sürümde basitlik için SADECE panoya eklenmiş item'lar listeleniyor,
// tıpkı herkese açık tabloda olduğu gibi.
const PROJE_ITEMS_QUERY = `
query($login: String!, $number: Int!, $cursor: String) {
  user(login: $login) {
    projectV2(number: $number) {
      items(first: 50, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id
          content {
            ... on Issue { number title url body state }
          }
          fieldValues(first: 20) {
            nodes {
              ... on ProjectV2ItemFieldTextValue { text field { ... on ProjectV2FieldCommon { name } } }
              ... on ProjectV2ItemFieldNumberValue { number field { ... on ProjectV2FieldCommon { name } } }
              ... on ProjectV2ItemFieldDateValue { date field { ... on ProjectV2FieldCommon { name } } }
              ... on ProjectV2ItemFieldSingleSelectValue { name field { ... on ProjectV2FieldCommon { name } } }
            }
          }
        }
      }
    }
  }
}
`;

function fieldValuesToObject(fieldValues) {
  const obj = {};
  for (const fv of fieldValues.nodes) {
    if (!fv || !fv.field || !fv.field.name) continue;
    const key = fv.field.name;
    if (fv.text !== undefined) obj[key] = fv.text;
    else if (fv.number !== undefined) obj[key] = fv.number;
    else if (fv.date !== undefined) obj[key] = fv.date;
    else if (fv.name !== undefined) obj[key] = fv.name;
  }
  return obj;
}

// Projedeki TÜM item'ları (issue + alan değerleri) çeker — sayfalama
// dahil. Küçük/orta ölçekli bir kişisel koleksiyon için (yüzlerce kayıt)
// bu maliyetsiz; binlerce kayda çıkarsa ileride sunucu taraflı arama
// (GitHub'ın `search` sorgusu) tercih edilebilir.
async function projeItemleriGetir(token, projectNumber) {
  let items = [];
  let cursor = null;
  let hasNextPage = true;
  while (hasNextPage) {
    const project = await projeSorgusuCalistir(token, PROJE_ITEMS_QUERY, projectNumber, { cursor });
    const sayfaItems = project.items.nodes
      .filter((node) => node.content)
      .map((node) => ({
        itemId: node.id,
        number: node.content.number,
        title: node.content.title,
        url: node.content.url,
        body: node.content.body || "",
        state: node.content.state,
        alanlar: fieldValuesToObject(node.fieldValues),
      }));
    items = items.concat(sayfaItems);
    hasNextPage = project.items.pageInfo.hasNextPage;
    cursor = project.items.pageInfo.endCursor;
  }
  return items;
}

// Güncelleme için TEK bir issue'nun proje-item kimliğini hafif bir sorguyla bulur (tüm panoyu — 100'lük sayfalar ×
// alan değerleri — çekmek GitHub'da "Something went wrong" zaman aşımlarının ana sebebiydi).
const ISSUE_PROJE_ITEMI_QUERY = `
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      id number title url
      projectItems(first: 20) { nodes { id project { number } } }
    }
  }
}
`;

const UPDATE_ISSUE_MUTATION = `
mutation($issueId: ID!, $title: String, $body: String) {
  updateIssue(input: { id: $issueId, title: $title, body: $body }) {
    issue { id number title body url }
  }
}
`;

const ASIL_ISLEYICI = {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    const { headers: corsHeaders, isAllowed } = corsHeadersOlustur(origin);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    if (!isAllowed && origin !== "") {
      return jsonYanit(
        { message: "Erişim reddedildi: Yetkisiz Origin.", alinanOrigin: origin },
        403,
        corsHeaders
      );
    }

    if (!env.GITHUB_TOKEN) {
      return jsonYanit({ message: "Sunucu yapılandırma hatası: GITHUB_TOKEN tanımlı değil." }, 500, corsHeaders);
    }
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return jsonYanit({ message: "Sunucu yapılandırma hatası: Supabase ortam değişkenleri eksik." }, 500, corsHeaders);
    }

    // 1) Supabase JWT doğrulama — github_icerik_yonetim_worker ile AYNI teknik.
    const authHeader = request.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonYanit({ message: "Bu işlem için giriş yapmalısın." }, 401, corsHeaders);
    }
    const token = authHeader.split(" ")[1];
    let userId = null;
    try {
      const userRes = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
        headers: { Authorization: `Bearer ${token}`, apikey: env.SUPABASE_SERVICE_ROLE_KEY },
      });
      if (!userRes.ok) throw new Error("Geçersiz veya süresi dolmuş oturum.");
      const userData = await userRes.json();
      userId = userData.id;
    } catch (err) {
      console.error("Oturum doğrulama hatası:", err);
      return jsonYanit({ message: "Oturum doğrulanamadı. Lütfen yeniden giriş yapın." }, 401, corsHeaders);
    }

    // 2) ROL KONTROLÜ — SADECE 'owner'. Dosya başındaki mimari notuna bak:
    //    bu, github_icerik_yonetim_worker'dan FARKLI ve KASITLI olarak dar
    //    bir kural — editor/manager/admin bu Worker'a hiç giremez.
    let rol = null;
    try {
      const profilRes = await fetch(`${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}&select=role`, {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        },
      });
      const profilData = profilRes.ok ? await profilRes.json() : [];
      rol = profilData?.[0]?.role || null;
    } catch (_err) {
      return jsonYanit({ message: "Rol bilgisi okunamadı." }, 500, corsHeaders);
    }
    if (rol !== "owner") {
      // Yönetici: yalnızca askıda DEĞİLSE ve Yetki Ayarları › "izleme_okuma_yonetimi" (rol=admin) anahtarı AÇIKSA (migration 0108).
      let izinli = false;
      if (rol === "admin") {
        try {
          const basliklar = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` };
          const [pr, ay] = await Promise.all([
            fetch(`${env.SUPABASE_URL}/rest/v1/profiles?id=eq.${userId}&select=is_suspended`, { headers: basliklar }),
            fetch(`${env.SUPABASE_URL}/rest/v1/ozellik_varsayilan_kapali?ozellik_anahtari=eq.izleme_okuma_yonetimi&rol=eq.admin&select=acik`, { headers: basliklar }),
          ]);
          const askida = pr.ok ? (await pr.json())?.[0]?.is_suspended === true : true;
          const acik = ay.ok ? (await ay.json())?.[0]?.acik === true : false;
          izinli = !askida && acik;
        } catch (_err) { izinli = false; }
      }
      if (!izinli) {
        return jsonYanit({ message: "Bu işlem Site Sahibi (ya da yetkisi açılmış Yönetici) tarafından yapılabilir." }, 403, corsHeaders);
      }
    }

    const url = new URL(request.url);

    // GET /tani — Site Sahibi/yetkili yönetici için GitHub bağlantı tanısı (token DEĞERİ dönmez): token kimliği, scope'lar,
    // repo erişimi ve iki panonun okunabilirliği. "Kayıt eklenemedi / liste boş" sorunlarının kök nedenini tek istekte gösterir.
    if (request.method === "GET" && url.pathname === "/tani") {
      const rapor = { token: {}, repo: {}, issues: {}, projeler: {} };
      try {
        const r = await fetch("https://api.github.com/user", { headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "portfolyo-site-izleme-okuma-yonetim-worker" } });
        rapor.token = { gecerli: r.ok, durum: r.status, kullanici: r.ok ? (await r.json()).login : undefined, scopes: r.headers.get("x-oauth-scopes") || "(fine-grained token: scope başlığı yok)" };
      } catch (e) { rapor.token = { gecerli: false, hata: String(e.message || e) }; }
      try {
        const rp = await githubRest(env.GITHUB_TOKEN, `/repos/${REPO_OWNER}/${REPO_NAME}`);
        rapor.repo = { erisilebilir: true, ad: rp.full_name, ozel: rp.private, issuesAcik: rp.has_issues, yazmaIzni: rp.permissions?.push ?? null };
      } catch (e) { rapor.repo = { erisilebilir: false, hata: String(e.message || e).slice(0, 300) }; }
      try {
        const is = await tumIssuelariGetir(env.GITHUB_TOKEN);
        const sayac = { izleme: 0, okuma: 0, kategorisiz: 0 };
        const etiketler = new Set();
        for (const i of is) {
          (i.labels || []).forEach((l) => etiketler.add(typeof l === "string" ? l : l.name));
          const k = issueKategorileri(i);
          if (k.size === 0) sayac.kategorisiz++;
          for (const a of k) sayac[a]++;
        }
        rapor.issues = { okunabilir: true, toplam: is.length, izleme: sayac.izleme, okuma: sayac.okuma, etiketsiz: sayac.kategorisiz, etiketler: [...etiketler].slice(0, 30) };
      } catch (e) { rapor.issues = { okunabilir: false, ...hataYaniti("Issue listesi okunamadı", e) }; }
      for (const [anahtar, cfg] of Object.entries(PROJECTS)) {
        try {
          const pr = await projeBilgisiGetir(env.GITHUB_TOKEN, cfg.number);
          rapor.projeler[anahtar] = { okunabilir: true, numara: cfg.number, alanSayisi: pr.fields?.nodes?.length ?? 0 };
          try { rapor.projeler[anahtar].kayitSayisi = (await projeItemleriGetir(env.GITHUB_TOKEN, cfg.number)).length; } catch (e) { rapor.projeler[anahtar].kayitHatasi = String(e.message || e).slice(0, 300); }
        } catch (e) { rapor.projeler[anahtar] = { okunabilir: false, numara: cfg.number, ...hataYaniti("Proje okunamadı", e) }; }
      }
      return jsonYanit({ tani: rapor }, 200, corsHeaders);
    }

    // GET /alanlar?project=izleme|okuma — panelin formu dinamik olarak
    // kurabilmesi için projedeki field adlarını/tiplerini/seçeneklerini
    // döner (yazma yapmaz, sadece okur). SADECE panelin yazabildiği 4
    // dataType (TEXT/NUMBER/DATE/SINGLE_SELECT) döner — Assignees, Labels,
    // Reviewers, Milestone, Repository gibi GitHub'ın yerleşik alanları
    // (updateProjectV2ItemFieldValue ile yazılamadıkları için) forma hiç
    // girmez, bkz. YAZILABILIR_DATATYPE_SETI tanımının üstündeki not.
    if (request.method === "GET" && url.pathname === "/alanlar") {
      const projectKey = url.searchParams.get("project");
      const projectConfig = PROJECTS[projectKey];
      if (!projectConfig) return jsonYanit({ message: "Geçersiz 'project' parametresi." }, 400, corsHeaders);
      try {
        const project = await projeBilgisiGetir(env.GITHUB_TOKEN, projectConfig.number);
        const fields = project.fields.nodes
          .filter((f) => f && f.name && f.name !== "Title" && YAZILABILIR_DATATYPE_SETI.has(f.dataType))
          .map((f) => ({
            name: f.name,
            dataType: f.dataType,
            options: f.dataType === "SINGLE_SELECT" ? (f.options || []).map((o) => o.name) : undefined,
          }));
        return jsonYanit({ fields }, 200, corsHeaders);
      } catch (err) {
        console.error("Worker hatası (/alanlar):", err);
        return jsonYanit(hataYaniti("Alan bilgisi alınamadı", err), 502, corsHeaders);
      }
    }

    // POST /kayit-ekle — asıl işlem: issue oluştur + panoya ekle + alanları doldur.
    if (request.method === "POST" && url.pathname === "/kayit-ekle") {
      let body;
      try {
        body = await request.json();
      } catch (_err) {
        return jsonYanit({ message: "Geçersiz istek gövdesi (JSON bekleniyor)." }, 400, corsHeaders);
      }

      const { project: projectKey, title, aciklama, alanlar } = body || {};
      const projectConfig = PROJECTS[projectKey];
      if (!projectConfig) {
        return jsonYanit({ message: "Geçersiz 'project' değeri (izleme|okuma bekleniyor)." }, 400, corsHeaders);
      }
      if (!title || typeof title !== "string" || !title.trim()) {
        return jsonYanit({ message: "Başlık zorunludur." }, 400, corsHeaders);
      }

      let olusanIssue = null;
      try {
        // a) Label'ın var olduğundan emin ol (başarısızsa issue yine açılır).
        await labelGarantiEt(env.GITHUB_TOKEN, projectConfig.label);

        // b) Issue'yu REST ile oluştur: POST /repos/{owner}/{repo}/issues — Projects V2 sorunlarından BAĞIMSIZ.
        const issue = await githubRest(env.GITHUB_TOKEN, `/repos/${REPO_OWNER}/${REPO_NAME}/issues`, {
          method: "POST",
          body: JSON.stringify({
            title: title.trim(),
            body: typeof aciklama === "string" && aciklama.trim() ? aciklama : undefined,
            labels: [projectConfig.label],
          }),
        });
        olusanIssue = { number: issue.number, url: issue.html_url, nodeId: issue.node_id };

        // c) Panoya ekleme + alan doldurma AYRI bir adımdır: burada hata olursa issue zaten oluşmuştur → hata DEĞİL, bilgi uyarısı döner.
        let alanSonuclari = [];
        let projeUyarisi = null;
        try {
          const project = await projeBilgisiGetir(env.GITHUB_TOKEN, projectConfig.number);
          const addData = await githubGraphql(env.GITHUB_TOKEN, ADD_ITEM_MUTATION, { projectId: project.id, contentId: issue.node_id });
          const itemId = addData.addProjectV2ItemById.item.id;
          alanSonuclari = alanlar && typeof alanlar === "object" ? await alanlariDoldur(env.GITHUB_TOKEN, project, project.id, itemId, alanlar) : [];
        } catch (pErr) {
          console.error("Worker uyarısı (/kayit-ekle › Projects V2):", pErr);
          const y = hataYaniti("Issue oluşturuldu ama GitHub Projects panosuna eklenemedi", pErr);
          projeUyarisi = { message: y.message, ipucu: y.ipucu, durum: y.durum, detay: y.detay };
        }

        return jsonYanit(
          { basarili: true, issue: { number: issue.number, url: issue.html_url }, alanSonuclari, projeUyarisi },
          200,
          corsHeaders
        );
      } catch (err) {
        console.error("Worker hatası (/kayit-ekle):", err);
        return jsonYanit(await hataYanitiTeshisli(env.GITHUB_TOKEN, olusanIssue ? `Issue #${olusanIssue.number} açıldı ama işlem tamamlanamadı` : "Issue oluşturulamadı", err, olusanIssue ? { issue: olusanIssue } : {}), 502, corsHeaders);
      }
    }

    // GET /liste?project=izleme|okuma&q=arama-metni — mevcut kayıtları
    // arayıp listeler (issue numarası, başlık, açıklama, alan değerleri).
    // "q" verilmezse projedeki TÜM kayıtları döner; verilirse başlık VEYA
    // açıklama VEYA herhangi bir alan değeri içinde (büyük/küçük harf
    // duyarsız) arama yapar — panelin arama kutusu tam olarak bunu
    // kullanıyor (bkz. ilgili JS).
    if (request.method === "GET" && url.pathname === "/liste") {
      const projectKey = url.searchParams.get("project");
      const projectConfig = PROJECTS[projectKey];
      if (!projectConfig) return jsonYanit({ message: "Geçersiz 'project' parametresi." }, 400, corsHeaders);

      const q = (url.searchParams.get("q") || "").trim().toLocaleLowerCase("tr");

      try {
        // 1) ANA KAYNAK: repo issue'ları (açık + kapalı). Başarısızsa gerçek HTTP durum kodu/mesajı ekrana gider.
        const issuelar = await tumIssuelariGetir(env.GITHUB_TOKEN);

        // 2) EK KAYNAK (başarısız olsa da liste bozulmaz): Projects V2 üyeliği + alan değerleri.
        let projeItemleri = [];
        let projeUyarisi = null;
        try {
          projeItemleri = await projeItemleriGetir(env.GITHUB_TOKEN, projectConfig.number);
        } catch (pErr) {
          console.error("Worker uyarısı (/liste › Projects V2):", pErr);
          const y = hataYaniti("GitHub Projects panosu okunamadı (kayıtlar yine de issue olarak listelendi)", pErr);
          projeUyarisi = { message: y.message, ipucu: y.ipucu, durum: y.durum, detay: y.detay };
        }
        const projeSayisi = new Map(projeItemleri.map((it) => [it.number, it]));

        // 3) Kategorilendirme: etiket (izleme*/izled* ya da okuma*/okud*) VEYA bu panonun Projects üyeliği.
        let kategorisiz = 0;
        let items = [];
        for (const is of issuelar) {
          const pit = projeSayisi.get(is.number);
          const kat = issueKategorileri(is);
          if (!(kat.has(projectKey) || pit)) {
            if (kat.size === 0) kategorisiz++;
            continue;
          }
          items.push({
            itemId: pit?.itemId || null,
            number: is.number,
            title: is.title,
            url: is.html_url,
            body: is.body || "",
            state: String(is.state || "").toUpperCase(),
            etiketler: (is.labels || []).map((l) => (typeof l === "string" ? l : l.name)),
            alanlar: pit?.alanlar || {},
          });
        }
        if (q) {
          items = items.filter((it) => [it.title, it.body, ...Object.values(it.alanlar || {})].filter((v) => v != null).join(" ").toLocaleLowerCase("tr").includes(q));
        }
        items.sort((a, b) => (b.number || 0) - (a.number || 0));

        return jsonYanit({ count: items.length, items, toplamIssue: issuelar.length, kategorisiz, projeUyarisi }, 200, corsHeaders);
      } catch (err) {
        console.error("Worker hatası (/liste):", err);
        return jsonYanit(hataYaniti("Issue listesi alınamadı", err), 502, corsHeaders);
      }
    }

    // POST /kayit-guncelle — mevcut bir issue'nun başlığını/açıklamasını
    // ve/veya panodaki alan değerlerini günceller. `number` GitHub issue
    // numarasıdır (panelin "Mevcut Kayıtlar" listesinden seçilir).
    if (request.method === "POST" && url.pathname === "/kayit-guncelle") {
      let body;
      try {
        body = await request.json();
      } catch (_err) {
        return jsonYanit({ message: "Geçersiz istek gövdesi (JSON bekleniyor)." }, 400, corsHeaders);
      }

      const { project: projectKey, number, title, aciklama, alanlar } = body || {};
      const projectConfig = PROJECTS[projectKey];
      if (!projectConfig) {
        return jsonYanit({ message: "Geçersiz 'project' değeri (izleme|okuma bekleniyor)." }, 400, corsHeaders);
      }
      if (!number || typeof number !== "number") {
        return jsonYanit({ message: "Güncellenecek kaydın issue numarası ('number') zorunludur." }, 400, corsHeaders);
      }

      try {
        // a) Issue'nun node ID'sini VE bu panodaki item kimliğini tek hafif sorguda bul.
        const issueData = await githubGraphql(env.GITHUB_TOKEN, ISSUE_PROJE_ITEMI_QUERY, {
          owner: REPO_OWNER,
          name: REPO_NAME,
          number,
        });
        const issueDugumu = issueData.repository?.issue;
        const issueId = issueDugumu?.id;
        if (!issueId) throw new Error(`#${number} numaralı issue bulunamadı.`);
        const hafifItem = issueDugumu.projectItems?.nodes?.find((n) => n?.project?.number === projectConfig.number);

        // b) Başlık ve/veya açıklama verildiyse güncelle (ikisi de opsiyonel
        //    — sadece alan değerlerini güncellemek isteyen bir istek de
        //    geçerlidir, bu durumda updateIssue'ya hiç gitmeyiz).
        let guncelIssue = null;
        const yeniBaslik = typeof title === "string" && title.trim() ? title.trim() : undefined;
        const yeniAciklama = typeof aciklama === "string" ? aciklama : undefined;
        if (yeniBaslik !== undefined || yeniAciklama !== undefined) {
          const updateData = await githubGraphql(env.GITHUB_TOKEN, UPDATE_ISSUE_MUTATION, {
            issueId,
            title: yeniBaslik,
            body: yeniAciklama,
          });
          guncelIssue = updateData.updateIssue.issue;
        }

        // c) Alan değerleri istenmediyse Projects V2'ye HİÇ dokunulmaz (issue güncellemesi bağımsızdır).
        let alanSonuclari = [];
        let projeUyarisi = null;
        let hedefItem = hafifItem ? { itemId: hafifItem.id, url: issueDugumu.url, title: issueDugumu.title } : null;
        const alanIstendi = alanlar && typeof alanlar === "object" && Object.keys(alanlar).length > 0;
        if (alanIstendi || guncelIssue === null) {
          try {
            const project = await projeBilgisiGetir(env.GITHUB_TOKEN, projectConfig.number);
            if (!hedefItem) {
              const tumItems = await projeItemleriGetir(env.GITHUB_TOKEN, projectConfig.number);
              hedefItem = tumItems.find((it) => it.number === number) || null;
            }
            if (!hedefItem) throw new Error(`#${number} numaralı kayıt bu panoda bulunamadı (panoya eklenmemiş olabilir).`);
            if (alanIstendi) alanSonuclari = await alanlariDoldur(env.GITHUB_TOKEN, project, project.id, hedefItem.itemId, alanlar);
          } catch (pErr) {
            if (guncelIssue === null) throw pErr; // yalnızca alan güncellemesi istenmişti → gerçek hata
            const y = hataYaniti("Başlık/açıklama güncellendi ama Projects panosu alanları güncellenemedi", pErr);
            projeUyarisi = { message: y.message, ipucu: y.ipucu, durum: y.durum, detay: y.detay };
          }
        }
        hedefItem = hedefItem || { url: issueDugumu.url, title: issueDugumu.title };

        return jsonYanit(
          {
            basarili: true,
            issue: {
              number,
              url: guncelIssue?.url || hedefItem.url,
              title: guncelIssue?.title || hedefItem.title,
            },
            alanSonuclari,
            projeUyarisi,
          },
          200,
          corsHeaders
        );
      } catch (err) {
        console.error("Worker hatası (/kayit-guncelle):", err);
        return jsonYanit(await hataYanitiTeshisli(env.GITHUB_TOKEN, "Kayıt güncellenemedi", err), 502, corsHeaders);
      }
    }

    return jsonYanit({ message: "Bilinmeyen uç nokta." }, 404, corsHeaders);
  },
};

/* ============================================================================
 * KOTA KORUMASI (migration 0088 · public.worker_anahtarlari) — Site Sahibi/yetkili yönetici bu servisi panelden
 * (Yedekleme & Verilerim › Worker anahtarları) KAPATTIYSA istek, asıl kod çalışmadan 503 ile reddedilir.
 * Durum Worker örneğinde 30 sn bellekte tutulur (en çok 30 sn'de bir 1 Supabase isteği). Okunamazsa servis AÇIK kabul
 * edilir (fail-open): bu koruma kendi başına bir kesinti sebebi olmamalı. Değerler herkese açıktır (anon anahtar gizli değildir).
 * DÜRÜST NOT: reddedilen istek de Cloudflare'de 1 istek sayılır; kazanç CPU/alt-istektir. İstekleri kaynağında kesen
 * katman istemci kapısıdır (assets/js/core/worker-kapi.js); workers.dev'i tamamen kapatmak isteğe bağlı "sert kapatma"dır.
 * ========================================================================== */
const WK_AD = "izleme-okuma-yonetim-worker";
const WK_SB_URL = "https://eahvcirspmvntffzphye.supabase.co";
const WK_SB_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhaHZjaXJzcG12bnRmZnpwaHllIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxOTgxODMsImV4cCI6MjEwMTc3NDE4M30._f-GKSsffxFo66w3g0NJfmOWEhlsjU4Y6mlcTlcPJ2E";
const WK_TTL_MS = 30000;
let wkDurum = { t: 0, kapali: false };
async function wkKapaliMi() {
  if (Date.now() - wkDurum.t < WK_TTL_MS) return wkDurum.kapali;
  try {
    const kontrol = new AbortController();
    const zamanAsimi = setTimeout(() => kontrol.abort(), 1500);
    const r = await fetch(`${WK_SB_URL}/rest/v1/worker_anahtarlari?ad=eq.${WK_AD}&select=acik`, {
      headers: { apikey: WK_SB_ANON, Authorization: `Bearer ${WK_SB_ANON}` },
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
const WK_HIZ_LIMIT = 120;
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
      for (const ad of ['GITHUB_TOKEN', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) secretlar[ad] = !!env[ad];
      return new Response(JSON.stringify({ ok: true, ad: "izleme-okuma-yonetim-worker", kapali: await wkKapaliMi(), secretlar }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}) },
      });
    }
    if (istek.method !== "OPTIONS" && (await wkKapaliMi())) {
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
