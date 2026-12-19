/**
 * assets/js/gundem/katalog.js — GÜNDEM 360 · KÜRESEL KAYNAK KATALOĞU (saf veri; DOM'a/ağa dokunmaz)
 * ---------------------------------------------------------------------------------------------------------------------
 * Her kaynak:
 *   id      kalıcı kimlik (tarayıcıdaki seçimler/önbellek bu kimliğe bağlıdır — mevcut kimlikleri DEĞİŞTİRME)
 *   ad      panelde görünen ad
 *   kat     genel | ekonomi | teknoloji | siyaset | thinktank
 *   bolge   kuzey_amerika | avrupa | turkiye_avrasya | ortadogu | asya_pasifik | latin_afrika | kuresel
 *   dil     tr | en | de | fr | ja | es | ru … (Google News yedek sorgusunun hl/gl/ceid değerini belirler; varsayılan en)
 *   rss     Kaynağın KENDİ orijinal RSS/Atom adresi. null → resmî akış yok: doğrudan Google News yedeği (site:…) kullanılır.
 *   site    Google News yedeği için alan adı (site:ornek.com). Yol içerebilir (ör. academic.oup.com/ia).
 *   vars    true → "Önerilen başlangıç" listesinde varsayılan olarak açık gelir
 *
 * ÖNEMLİ — DÜRÜST NOT: Bir RSS adresi yayıncı tarafından her an değiştirilebilir/kapatılabilir. Bu yüzden sistem hiçbir adrese
 * "güvenmez": orijinal akış yanıt vermezse Worker otomatik olarak Google News yedeğine geçer ve kartta "Google News Yedek"
 * rozeti görünür (kendi kendini onarır). UYARI: RSS adresleri 11 Aralık 2026'da WebFetch ile sınandı: ölü/yanlış çıkanlar (Carnegie ×3, Brookings, ISS Africa, MEI, e-ir.info, INSS, IFRI, ORSAM) rss:null
 * yapıldı (doğrudan Google News yedeği), Chatham House adresi düzeltildi. Bot/robots engeli yüzünden sınanamayanlar (BBC, DW, NHK, FT, Guardian…) olduğu gibi bırakıldı. Çalışmayan adres sorun çıkarmaz (yedeğe düşer) ama
 * kaynağı yavaşlatır; Sistem Durumu/arayüzdeki rozetlerden bozuk olanı görüp o satırı düzelt ya da rss:null yap.
 * Yeni kaynak eklemek: aşağıdaki listeye TEK satır ekle. Başka dosyada kaynak adı/adresi KODLAMA.
 */

export const KATEGORILER = Object.freeze({
  genel: "Genel Haber & Ajanslar",
  ekonomi: "Ekonomi & Finans",
  teknoloji: "Teknoloji & Yapay Zekâ",
  siyaset: "Siyaset Bilimi & Uluslararası İlişkiler",
  thinktank: "Think-Tank Kuruluşları",
});

export const BOLGELER = Object.freeze({
  kuresel: "Küresel",
  kuzey_amerika: "Kuzey Amerika",
  avrupa: "Avrupa & Birleşik Krallık",
  turkiye_avrasya: "Türkiye & Avrasya",
  ortadogu: "Orta Doğu & Kuzey Afrika",
  asya_pasifik: "Asya-Pasifik",
  latin_afrika: "Latin Amerika & Afrika",
});

/** Sekme → hangi kategoriler. "ozet" tüm açık kaynaklardan; "ozel" yalnızca kullanıcının eklediği kaynaklardan beslenir. */
export const SEKMELER = Object.freeze([
  { id: "ozet", ad: "Günün Özeti", ikon: "☀️", kategoriler: null },
  { id: "ekonomi", ad: "Ekonomi", ikon: "📈", kategoriler: ["ekonomi"] },
  { id: "teknoloji", ad: "Teknoloji", ikon: "🧠", kategoriler: ["teknoloji"] },
  { id: "dunya", ad: "Dünya & Jeopolitik", ikon: "🌍", kategoriler: ["genel", "siyaset"] },
  { id: "thinktank", ad: "Think-Tank Raporları", ikon: "🏛️", kategoriler: ["thinktank"] },
  { id: "ozel", ad: "Özel Listem", ikon: "⭐", kategoriler: ["ozel"] },
]);

const K = (id, ad, kat, bolge, dil, rss, site, vars = false) => Object.freeze({ id, ad, kat, bolge, dil, rss, site, vars });

export const KATALOG = Object.freeze([
  /* ------------------------------------------------------------- GENEL HABER & AJANSLAR */
  K("reuters", "Reuters", "genel", "kuresel", "en", null, "reuters.com", true),
  K("ap", "Associated Press (AP)", "genel", "kuzey_amerika", "en", null, "apnews.com", true),
  K("bbc-dunya", "BBC News — World", "genel", "avrupa", "en", "https://feeds.bbci.co.uk/news/world/rss.xml", "bbc.com", true),
  K("aljazeera", "Al Jazeera English", "genel", "ortadogu", "en", "https://www.aljazeera.com/xml/rss/all.xml", "aljazeera.com", true),
  K("al-monitor", "Al-Monitor", "genel", "ortadogu", "en", "https://www.al-monitor.com/rss", "al-monitor.com", true),
  K("dw", "Deutsche Welle (DW)", "genel", "avrupa", "en", "https://rss.dw.com/rdf/rss-en-all", "dw.com", true),
  K("france24", "France 24", "genel", "avrupa", "en", "https://www.france24.com/en/rss", "france24.com", true),
  K("euronews", "Euronews", "genel", "avrupa", "en", "https://www.euronews.com/rss?format=mrss", "euronews.com"),
  K("nhk", "NHK World-Japan", "genel", "asya_pasifik", "en", "https://www3.nhk.or.jp/nhkworld/en/news/feeds/", "www3.nhk.or.jp/nhkworld"),
  K("aa-tr", "Anadolu Ajansı (Türkçe)", "genel", "turkiye_avrasya", "tr", "https://www.aa.com.tr/tr/rss/default?cat=guncel", "aa.com.tr/tr", true),
  K("aa-en", "Anadolu Agency (English)", "genel", "turkiye_avrasya", "en", "https://www.aa.com.tr/en/rss/default?cat=world", "aa.com.tr/en"),
  K("trt-world", "TRT World", "genel", "turkiye_avrasya", "en", "https://www.trtworld.com/rss", "trtworld.com"),
  K("guardian-dunya", "The Guardian — World", "genel", "avrupa", "en", "https://www.theguardian.com/world/rss", "theguardian.com", true),
  K("npr-dunya", "NPR — World", "genel", "kuzey_amerika", "en", "https://feeds.npr.org/1004/rss.xml", "npr.org"),

  /* ------------------------------------------------------------- EKONOMİ & FİNANS */
  K("ft", "Financial Times", "ekonomi", "avrupa", "en", "https://www.ft.com/rss/home", "ft.com", true),
  K("bloomberg", "Bloomberg — Markets", "ekonomi", "kuzey_amerika", "en", "https://feeds.bloomberg.com/markets/news.rss", "bloomberg.com", true),
  K("economist", "The Economist — Finance & Economics", "ekonomi", "avrupa", "en", "https://www.economist.com/finance-and-economics/rss.xml", "economist.com", true),
  K("wsj", "The Wall Street Journal — Markets", "ekonomi", "kuzey_amerika", "en", "https://feeds.content.dowjones.io/public/rss/RSSMarketsMain", "wsj.com"),
  K("cnbc", "CNBC — Top News", "ekonomi", "kuzey_amerika", "en", "https://www.cnbc.com/id/100003114/device/rss/rss.html", "cnbc.com", true),
  K("imf-blog", "IMF Blog", "ekonomi", "kuresel", "en", "https://www.imf.org/en/Blogs/rss", "imf.org/en/Blogs"),
  K("worldbank", "World Bank — Blogs", "ekonomi", "kuresel", "en", "https://blogs.worldbank.org/en/rss.xml", "blogs.worldbank.org"),
  K("bis", "BIS — Bank for International Settlements", "ekonomi", "kuresel", "en", "https://www.bis.org/doclist/all_pressrels.rss", "bis.org"),
  K("project-syndicate", "Project Syndicate", "ekonomi", "kuresel", "en", "https://www.project-syndicate.org/rss", "project-syndicate.org"),
  K("marketwatch", "MarketWatch — Top Stories", "ekonomi", "kuzey_amerika", "en", "https://feeds.content.dowjones.io/public/rss/mw_topstories", "marketwatch.com"),
  K("bloomberght", "Bloomberg HT", "ekonomi", "turkiye_avrasya", "tr", "https://www.bloomberght.com/rss", "bloomberght.com"),
  K("dunya-gazetesi", "Dünya Gazetesi", "ekonomi", "turkiye_avrasya", "tr", "https://www.dunya.com/rss", "dunya.com"),

  /* ------------------------------------------------------------- TEKNOLOJİ & YAPAY ZEKÂ */
  K("mit-tr", "MIT Technology Review", "teknoloji", "kuzey_amerika", "en", "https://www.technologyreview.com/feed/", "technologyreview.com", true),
  K("ars", "Ars Technica", "teknoloji", "kuzey_amerika", "en", "https://feeds.arstechnica.com/arstechnica/index", "arstechnica.com", true),
  K("wired", "WIRED", "teknoloji", "kuzey_amerika", "en", "https://www.wired.com/feed/rss", "wired.com", true),
  K("techcrunch", "TechCrunch", "teknoloji", "kuzey_amerika", "en", "https://techcrunch.com/feed/", "techcrunch.com"),
  K("verge", "The Verge", "teknoloji", "kuzey_amerika", "en", "https://www.theverge.com/rss/index.xml", "theverge.com", true),
  K("ieee-spectrum", "IEEE Spectrum", "teknoloji", "kuzey_amerika", "en", "https://spectrum.ieee.org/feeds/feed.rss", "spectrum.ieee.org", true),
  K("hn", "Hacker News — Ön Sayfa", "teknoloji", "kuresel", "en", "https://hnrss.org/frontpage", "news.ycombinator.com"),
  K("mit-news-ai", "MIT News — Yapay Zekâ", "teknoloji", "kuzey_amerika", "en", "https://news.mit.edu/rss/topic/artificial-intelligence2", "news.mit.edu"),
  K("google-ai", "Google — AI Blog", "teknoloji", "kuzey_amerika", "en", "https://blog.google/technology/ai/rss/", "blog.google"),

  /* ------------------------------------------------------------- SİYASET BİLİMİ & ULUSLARARASI İLİŞKİLER */
  K("foreign-affairs", "Foreign Affairs", "siyaset", "kuzey_amerika", "en", "https://www.foreignaffairs.com/rss.xml", "foreignaffairs.com", true),
  K("foreign-policy", "Foreign Policy", "siyaset", "kuzey_amerika", "en", "https://foreignpolicy.com/feed/", "foreignpolicy.com", true),
  K("war-on-the-rocks", "War on the Rocks", "siyaset", "kuzey_amerika", "en", "https://warontherocks.com/feed/", "warontherocks.com", true),
  K("lawfare", "Lawfare", "siyaset", "kuzey_amerika", "en", "https://www.lawfaremedia.org/feeds/rss", "lawfaremedia.org"),
  K("e-ir", "E-International Relations", "siyaset", "kuresel", "en", null, "e-ir.info", true),
  K("international-affairs", "International Affairs (Chatham House dergisi)", "siyaset", "avrupa", "en", null, "academic.oup.com/ia"),
  K("ejir", "European Journal of International Relations", "siyaset", "avrupa", "en", "https://journals.sagepub.com/action/showFeed?ui=0&mi=ehikzz&ai=2b4&jc=ejt&type=etoc&feed=rss", "journals.sagepub.com/home/ejt"),
  K("the-diplomat", "The Diplomat", "siyaset", "asya_pasifik", "en", "https://thediplomat.com/feed/", "thediplomat.com"),
  K("responsible-statecraft", "Responsible Statecraft", "siyaset", "kuzey_amerika", "en", "https://responsiblestatecraft.org/feed/", "responsiblestatecraft.org"),

  /* ------------------------------------------------------------- THINK-TANK · KUZEY AMERİKA */
  K("cfr", "CFR — Council on Foreign Relations", "thinktank", "kuzey_amerika", "en", "https://www.cfr.org/rss.xml", "cfr.org", true),
  K("brookings", "Brookings Institution", "thinktank", "kuzey_amerika", "en", null, "brookings.edu", true),
  K("csis", "CSIS", "thinktank", "kuzey_amerika", "en", "https://www.csis.org/rss.xml", "csis.org"),
  K("carnegie", "Carnegie Endowment for International Peace", "thinktank", "kuzey_amerika", "en", null, "carnegieendowment.org", true),
  K("rand", "RAND Corporation", "thinktank", "kuzey_amerika", "en", "https://www.rand.org/pubs/new.xml", "rand.org"),
  K("atlantic-council", "Atlantic Council", "thinktank", "kuzey_amerika", "en", "https://www.atlanticcouncil.org/feed/", "atlanticcouncil.org", true),
  K("hudson", "Hudson Institute", "thinktank", "kuzey_amerika", "en", "https://www.hudson.org/rss.xml", "hudson.org"),
  K("cato", "Cato Institute", "thinktank", "kuzey_amerika", "en", "https://www.cato.org/rss/recent-opeds", "cato.org"),
  K("crisis-group", "International Crisis Group", "thinktank", "kuresel", "en", "https://www.crisisgroup.org/rss", "crisisgroup.org", true),

  /* ------------------------------------------------------------- THINK-TANK · AVRUPA & BİRLEŞİK KRALLIK */
  K("chatham-house", "Chatham House", "thinktank", "avrupa", "en", "https://www.chathamhouse.org/path/whatsnew.xml", "chathamhouse.org", true),
  K("iiss", "IISS", "thinktank", "avrupa", "en", "https://www.iiss.org/rss/", "iiss.org"),
  K("ecfr", "ECFR — European Council on Foreign Relations", "thinktank", "avrupa", "en", "https://ecfr.eu/feed/", "ecfr.eu", true),
  K("bruegel", "Bruegel", "thinktank", "avrupa", "en", "https://www.bruegel.org/rss.xml", "bruegel.org"),
  K("swp", "SWP — Stiftung Wissenschaft und Politik", "thinktank", "avrupa", "en", "https://www.swp-berlin.org/en/rss/publications", "swp-berlin.org"),
  K("ifri", "IFRI", "thinktank", "avrupa", "en", null, "ifri.org"),
  K("rusi", "RUSI", "thinktank", "avrupa", "en", "https://www.rusi.org/rss/latest-commentary.xml", "rusi.org"),
  K("sipri", "SIPRI", "thinktank", "avrupa", "en", "https://www.sipri.org/rss/combined.xml", "sipri.org"),

  /* ------------------------------------------------------------- THINK-TANK · TÜRKİYE & AVRASYA */
  K("seta", "SETA", "thinktank", "turkiye_avrasya", "tr", "https://www.setav.org/feed/", "setav.org", true),
  K("orsam", "ORSAM", "thinktank", "turkiye_avrasya", "tr", null, "orsam.org.tr"),
  K("tepav", "TEPAV", "thinktank", "turkiye_avrasya", "tr", "https://www.tepav.org.tr/rss", "tepav.org.tr"),
  K("edam", "EDAM", "thinktank", "turkiye_avrasya", "tr", "https://edam.org.tr/feed/", "edam.org.tr"),
  K("iram", "İRAM", "thinktank", "turkiye_avrasya", "tr", "https://iramcenter.org/feed/", "iramcenter.org"),
  K("bilgesam", "BİLGESAM", "thinktank", "turkiye_avrasya", "tr", "https://bilgesam.org/feed/", "bilgesam.org"),
  K("tav", "Türkiye Araştırmaları Vakfı (TAV)", "thinktank", "turkiye_avrasya", "tr", "https://www.turkiyearastirmalari.org/feed/", "turkiyearastirmalari.org", true),
  K("kume", "KÜME — Kültür ve Medeniyet Vakfı", "thinktank", "turkiye_avrasya", "tr", null, "kumevakfi.org", true),
  K("carnegie-rusya", "Carnegie Russia Eurasia", "thinktank", "turkiye_avrasya", "en", null, "carnegieendowment.org/russia-eurasia"),
  K("valdai", "Valdai Discussion Club", "thinktank", "turkiye_avrasya", "en", "https://valdaiclub.com/rss/news/", "valdaiclub.com"),

  /* ------------------------------------------------------------- THINK-TANK · ORTA DOĞU & KUZEY AFRİKA */
  K("mei", "Middle East Institute (MEI)", "thinktank", "ortadogu", "en", null, "mei.edu", true),
  K("carnegie-mec", "Malcolm H. Kerr Carnegie Middle East Center", "thinktank", "ortadogu", "en", null, "carnegie-mec.org"),
  K("ajcs", "Al Jazeera Centre for Studies", "thinktank", "ortadogu", "en", "https://studies.aljazeera.net/en/rss", "studies.aljazeera.net"),
  K("inss", "INSS (İsrail)", "thinktank", "ortadogu", "en", null, "inss.org.il"),
  K("dayan", "Moshe Dayan Center", "thinktank", "ortadogu", "en", "https://dayan.org/rss.xml", "dayan.org"),

  /* ------------------------------------------------------------- THINK-TANK · ASYA-PASİFİK */
  K("lowy", "Lowy Institute — The Interpreter", "thinktank", "asya_pasifik", "en", "https://www.lowyinstitute.org/the-interpreter/rss.xml", "lowyinstitute.org"),
  K("aspi", "ASPI — The Strategist", "thinktank", "asya_pasifik", "en", "https://www.aspistrategist.org.au/feed/", "aspistrategist.org.au"),
  K("rsis", "RSIS (Singapur)", "thinktank", "asya_pasifik", "en", "https://rsis.edu.sg/rsis-publication/feed/", "rsis.edu.sg"),
  K("orf", "Observer Research Foundation (ORF · Hindistan)", "thinktank", "asya_pasifik", "en", "https://www.orfonline.org/feed/", "orfonline.org"),
  K("jiia", "JIIA — Japan Institute of International Affairs", "thinktank", "asya_pasifik", "en", null, "jiia.or.jp"),

  /* ------------------------------------------------------------- THINK-TANK · LATİN AMERİKA & AFRİKA */
  K("iss-africa", "ISS Africa", "thinktank", "latin_afrika", "en", null, "issafrica.org"),
  K("saiia", "SAIIA (Güney Afrika)", "thinktank", "latin_afrika", "en", "https://saiia.org.za/feed/", "saiia.org.za"),
  K("cippec", "CIPPEC (Arjantin)", "thinktank", "latin_afrika", "es", "https://www.cippec.org/feed/", "cippec.org"),
  K("wilson-latam", "Wilson Center — Latin America", "thinktank", "latin_afrika", "en", "https://www.wilsoncenter.org/rss.xml", "wilsoncenter.org"),
]);

const HARITA = new Map(KATALOG.map((k) => [k.id, k]));
export const kaynakBul = (id) => HARITA.get(id) || null;
export const varsayilanKaynaklar = () => KATALOG.filter((k) => k.vars).map((k) => k.id);

/** Google News yedek sorgusunda kullanılan dil/ülke eşlemesi (Worker aynı tabloyu kullanır; burada yalnızca bilgi amaçlı). */
export const GOOGLE_DIL = Object.freeze({
  tr: { hl: "tr", gl: "TR", ceid: "TR:tr" }, en: { hl: "en-US", gl: "US", ceid: "US:en" }, de: { hl: "de", gl: "DE", ceid: "DE:de" },
  fr: { hl: "fr", gl: "FR", ceid: "FR:fr" }, es: { hl: "es-419", gl: "US", ceid: "US:es-419" }, ja: { hl: "ja", gl: "JP", ceid: "JP:ja" },
  ru: { hl: "ru", gl: "RU", ceid: "RU:ru" },
});
