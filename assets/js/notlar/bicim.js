/*
 * assets/js/notlar/bicim.js
 * -----------------------------------------------------------------------
 * Not editörünün "biçim" katmanı — DOM dışında hiçbir şeye bağlı olmayan yardımcılar.
 *
 *  - guvenliKur / htmlKur / duzenleyiciHtml : HTML'i BEYAZ LİSTEYLE yeniden kurar.
 *    Not içeriği güvenilmeyen girdi sayılır: ham HTML hiçbir zaman innerHTML ile basılmaz;
 *    DOMParser ile (script çalıştırmayan, kapalı bir belgede) ayrıştırılır, izinli etiketler
 *    createElement ile yeniden üretilir. Satır içi style / on* öznitelikleri taşınmaz
 *    (sitenin CSP'si de style="" özniteliğini engelliyor).
 *  - htmlMarkdown : yayın hattı ("Yazıya dönüştür") ve okunur yedek için Markdown üretir.
 *  - markdownKur  : eski (Markdown gövdeli) notları editörde açabilmek için.
 *  - duzMetinHtml : arama ve özet için düz metin.
 * -----------------------------------------------------------------------
 */

const SATIR_ICI = new Set(["strong", "em", "u", "s", "mark", "br", "img", "a"]);
const BLOK_SECICI = "p,div,ul,ol,li,h1,h2,h3,h4,h5,h6,blockquote,hr";
const BLOK_AD = new Set(BLOK_SECICI.split(","));

const ETIKET = {
  b: "strong", strong: "strong", i: "em", em: "em", u: "u", s: "s", strike: "s", del: "s", mark: "mark",
  br: "br", hr: "hr", h1: "h2", h2: "h2", h3: "h3", h4: "h3", h5: "h3", h6: "h3",
  p: "p", div: "p", ul: "ul", ol: "ol", li: "li", blockquote: "blockquote", img: "img", a: "a",
};

/**
 * Bağlantı adresi doğrulama (tek kapı): yalnızca http(s), mailto, tel. javascript:, data:, vbscript:, göreli adresler REDDEDİLİR.
 * "ornek.com/yol" ve "www.x.org" gibi şemasız yazımlar https:// ile tamamlanır; "ad@site.com" mailto: olur. Geçersizse null.
 */
export function guvenliUrl(ham) {
  let u = String(ham ?? "").replace(/[\u0000-\u001f\u007f\s]+/g, "").slice(0, 2048);
  if (!u) return null;
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(u)) u = `mailto:${u}`;
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) { if (!/^(www\.)?[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+([/?#].*)?$/u.test(u)) return null; u = `https://${u}`; }
  if (/^https?:\/\//i.test(u)) { try { const x = new URL(u); return x.hostname ? x.href : null; } catch { return null; } }
  if (/^mailto:[^\s<>"]+$/i.test(u) || /^tel:[+\d()-]{3,}$/i.test(u)) return u;
  return null;
}
const ATLA = new Set(["script", "style", "iframe", "object", "embed", "template", "noscript", "svg", "math", "head", "title", "link", "meta"]);

const yap = (ad) => document.createElement(ad);

/* ------------------------------------------------------------------ */
/* 1) Güvenli yeniden kurma                                            */
/* ------------------------------------------------------------------ */

export function guvenliKur(kaynak, hedef) {
  for (const d of [...kaynak.childNodes]) dugumuKur(d, hedef);
}

function dugumuKur(d, hedef) {
  if (d.nodeType === 3) {
    if (d.nodeValue) hedef.append(d.nodeValue);
    return;
  }
  if (d.nodeType !== 1) return;
  const ad = d.localName;
  if (ATLA.has(ad)) return;
  const yeni = ETIKET[ad];
  if (!yeni) return void guvenliKur(d, hedef); // bilinmeyen etiket: sarmalayıcıyı at, içeriği koru

  if (yeni === "br" || yeni === "hr") return void hedef.append(yap(yeni));

  if (yeni === "img") {
    const id = (d.getAttribute("data-ek") || "").slice(0, 64);
    if (!id) return; // yalnızca nota eklenmiş (şifreli) görseller
    const i = yap("img");
    i.setAttribute("data-ek", id);
    i.setAttribute("alt", (d.getAttribute("alt") || "").slice(0, 200));
    return void hedef.append(i);
  }

  // Satır içi sarmalayıcıda blok varsa sarmalayıcıyı at (yapı bozulmasın)
  if (SATIR_ICI.has(yeni) && d.querySelector(BLOK_SECICI)) return void guvenliKur(d, hedef);
  // div/p içinde başka blok varsa (ör. <div><p>…</p></div>) sarmalayıcıyı at
  if (yeni === "p" && d.querySelector(BLOK_SECICI)) return void guvenliKur(d, hedef);

  // BAŞLIK İÇİNDE BLOK (ör. <h3><ul><li>…</li></ul></h3>; listeye sonradan başlık biçimi verilince oluşur):
  // başlığın içine liste/paragraf konmaz; satır içi kısım başlık olarak kalır, bloklar kardeş olarak çıkar.
  // Böylece içerik ne editörde, ne dışa aktarmada, ne de Markdown'da kaybolur ya da tek satıra yapışır.
  if ((yeni === "h2" || yeni === "h3") && d.querySelector(BLOK_SECICI)) {
    const blokDugumu = (c) => c.nodeType === 1 && (BLOK_AD.has(c.localName) || c.querySelector?.(BLOK_SECICI));
    let baslik = null;
    for (const c of [...d.childNodes]) {
      if (blokDugumu(c)) {
        baslik = null;
        dugumuKur(c, hedef);
      } else {
        if (!baslik) {
          baslik = yap(yeni);
          hedef.append(baslik);
        }
        dugumuKur(c, baslik);
      }
    }
    for (const h of hedef.querySelectorAll(":scope > h2, :scope > h3")) if (!h.textContent.trim() && !h.querySelector("img")) h.remove();
    return;
  }

  if (yeni === "li") {
    const li = yap("li");
    if (d.hasAttribute("data-yapildi")) li.setAttribute("data-yapildi", "1");
    guvenliKur(d, li);
    return void hedef.append(li);
  }

  if (yeni === "ul" || yeni === "ol") {
    const liste = yap(yeni);
    if (yeni === "ul" && d.classList.contains("nt-gorev")) liste.className = "nt-gorev";
    for (const c of [...d.childNodes]) {
      if (c.nodeType === 1 && c.localName === "li") {
        dugumuKur(c, liste);
      } else if (c.nodeType === 1 && (c.localName === "ul" || c.localName === "ol")) {
        // iç içe liste <li> dışına yazılmışsa son maddenin içine al
        let son = liste.lastElementChild;
        if (!son) {
          son = yap("li");
          liste.append(son);
        }
        dugumuKur(c, son);
      } else if (c.nodeType === 3 ? c.nodeValue.trim() : c.nodeType === 1) {
        const li = yap("li");
        dugumuKur(c, li);
        if (li.childNodes.length) liste.append(li);
      }
    }
    return void hedef.append(liste);
  }

  if (yeni === "a") {
    // Bağlantı: adres doğrulanır; içte başka bağlantı olamaz; boş/geçersizse yalnızca içerik korunur.
    const adres = guvenliUrl(d.getAttribute("href"));
    if (!adres || hedef.closest?.("a")) return void guvenliKur(d, hedef);
    const a = yap("a");
    a.setAttribute("href", adres);
    a.setAttribute("rel", "noopener noreferrer nofollow");
    a.setAttribute("target", "_blank");
    guvenliKur(d, a);
    if (a.textContent.trim()) hedef.append(a);
    return;
  }

  const k = yap(yeni);
  guvenliKur(d, k);
  hedef.append(k);
}

const satirIciMi = (n) => n.nodeType === 3 || (n.nodeType === 1 && SATIR_ICI.has(n.localName));

/** Kökte dolaşan çıplak metin / satır içi öğeleri <p> içine toplar. */
export function kokuDuzenle(kap) {
  let grup = null;
  for (const n of [...kap.childNodes]) {
    if (satirIciMi(n)) {
      if (n.nodeType === 3 && !n.nodeValue.trim() && !grup) {
        n.remove();
        continue;
      }
      if (!grup) {
        grup = yap("p");
        kap.insertBefore(grup, n);
      }
      grup.append(n);
    } else {
      grup = null;
    }
  }
}

const bosParagrafMi = (n) => n.localName === "p" && !n.textContent.trim() && !n.querySelector("img");

function sondakiBoslariAt(kap) {
  while (kap.lastElementChild && bosParagrafMi(kap.lastElementChild)) kap.lastElementChild.remove();
}

/** HTML metnini (kayıtlı not) hedef kapsayıcıya GÜVENLİ biçimde kurar. */
export function htmlKur(htmlMetni, hedef) {
  const belge = new DOMParser().parseFromString(String(htmlMetni || ""), "text/html");
  hedef.replaceChildren();
  guvenliKur(belge.body, hedef);
  kokuDuzenle(hedef);
}

/** Editör (contenteditable) → temiz, kaydedilecek HTML metni. */
export function duzenleyiciHtml(kok) {
  const gecici = yap("div");
  guvenliKur(kok, gecici);
  kokuDuzenle(gecici);
  sondakiBoslariAt(gecici);
  return gecici.innerHTML; // yalnızca OKUMA: içerik az önce beyaz listeyle kurulan ağaçtan geliyor
}

/* ------------------------------------------------------------------ */
/* 2) Düz metin (arama, özet)                                          */
/* ------------------------------------------------------------------ */

export function duzMetinHtml(htmlMetni) {
  const belge = new DOMParser().parseFromString(String(htmlMetni || ""), "text/html");
  let s = "";
  const gez = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) s += c.nodeValue;
      else if (c.nodeType === 1) {
        if (c.localName === "img") continue;
        if (c.localName === "br") s += "\n";
        gez(c);
        if (/^(p|h2|h3|li|blockquote|hr)$/.test(c.localName)) s += "\n";
      }
    }
  };
  gez(belge.body);
  return s.replace(/\s+/g, " ").trim();
}

/* ------------------------------------------------------------------ */
/* 3) HTML → Markdown (yayın hattı / okunur yedek)                     */
/* ------------------------------------------------------------------ */

const kacis = (s) => s.replace(/\\/g, "\\\\").replace(/([*_`~])/g, "\\$1").replace(/\[(?=[^\]\n]*\]\()/g, "\\[").replace(/</g, "&lt;");
/** Paragraf başındaki "# ", "- ", "1. ", ">" gibi metinler Markdown'da yapı sanılmasın. */
const satirBasiKacis = (t) => t.replace(/^(\s*)(\d+)([.)])(?=\s)/, "$1$2\\$3").replace(/^(\s*)(#{1,6}(?=\s)|[-+>]|---+\s*$)/, "$1\\$2");

function satirDugum(n) {
  if (n.nodeType === 3) return kacis(n.nodeValue.replace(/\s+/g, " "));
  if (n.nodeType !== 1) return "";
  const a = n.localName;
  if (a === "br") return "  \n";
  if (a === "img") return `![${(n.getAttribute("alt") || "").replace(/[[\]]/g, "")}](ek:${n.getAttribute("data-ek")})`;
  const ic = satirIci(n);
  const [, bas, orta, son] = ic.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!orta) return ic;
  if (a === "a") {
    const adres = guvenliUrl(n.getAttribute("href"));
    return adres ? `${bas}[${orta.replace(/[[\]]/g, "")}](${adres.replace(/\)/g, "%29")})${son}` : ic;
  }
  const sar = { strong: "**", em: "*", s: "~~" }[a];
  if (sar) return `${bas}${sar}${orta}${sar}${son}`;
  if (a === "u" || a === "mark") return `${bas}<${a}>${orta}</${a}>${son}`;
  return ic;
}
const satirIci = (kap) => [...kap.childNodes].map(satirDugum).join("");

const blokVarMi = (n) => !!n.querySelector(":scope > p, :scope > ul, :scope > ol, :scope > h2, :scope > h3, :scope > blockquote");
const icerik = (n) => (blokVarMi(n) ? bloklar(n) : satirIci(n));

function liste(kap, d) {
  const sirali = kap.localName === "ol";
  const gorev = kap.classList.contains("nt-gorev");
  let sira = 1;
  let s = "";
  for (const li of kap.children) {
    if (li.localName !== "li") continue;
    let metin = "";
    let alt = "";
    for (const c of li.childNodes) {
      if (c.nodeType === 1 && (c.localName === "ul" || c.localName === "ol")) alt += liste(c, d + 1);
      else if (c.nodeType === 1 && c.localName === "p") metin += satirIci(c) + " ";
      else metin += satirDugum(c);
    }
    const isaret = gorev ? (li.hasAttribute("data-yapildi") ? "- ☑ " : "- ☐ ") : sirali ? `${sira++}. ` : "- ";
    s += `${"    ".repeat(d)}${isaret}${metin.trim()}\n${alt}`;
  }
  return s;
}

function bloklar(kap) {
  let cikti = "";
  for (const n of kap.childNodes) {
    if (n.nodeType === 3) {
      if (n.nodeValue.trim()) cikti += satirBasiKacis(kacis(n.nodeValue.trim())) + "\n\n";
      continue;
    }
    if (n.nodeType !== 1) continue;
    const a = n.localName;
    if (a === "p") {
      const t = satirBasiKacis(satirIci(n).trim());
      if (t) cikti += t + "\n\n";
    } else if (a === "h2" || a === "h3") {
      const t = satirIci(n).trim();
      if (t) cikti += `${a === "h2" ? "##" : "###"} ${t}\n\n`;
    } else if (a === "hr") {
      cikti += "---\n\n";
    } else if (a === "blockquote") {
      const t = icerik(n).trim();
      if (t) cikti += t.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n") + "\n\n";
    } else if (a === "ul" || a === "ol") {
      cikti += liste(n, 0) + "\n";
    } else if (SATIR_ICI.has(a)) {
      cikti += satirDugum(n);
    }
  }
  return cikti;
}

export function htmlMarkdown(htmlMetni) {
  const belge = new DOMParser().parseFromString(String(htmlMetni || ""), "text/html");
  const md = bloklar(belge.body).replace(/\n{3,}/g, "\n\n").trim();
  return md ? md + "\n" : "";
}

/* ------------------------------------------------------------------ */
/* 4) Markdown → DOM (eski notları editörde açmak için)                */
/* ------------------------------------------------------------------ */

const INLINE_RE = /\\([\\`*_{}[\]()#+\-.!|<>~&])|&lt;|!\[([^\]]*)\]\(ek:([^)]+)\)|\*\*\*([^*]+?)\*\*\*|\*\*(.+?)\*\*|~~(.+?)~~|<(u|mark)>(.+?)<\/\7>|\*([^*\n]+)\*|\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:|tel:)[^)\s]+)\)/g;

/** Satır içi Markdown → DOM. İç içe biçimler (kalın içinde altı çizili vb.) özyinelemeli kurulur. */
function satirIciKur(s, hedef) {
  const re = new RegExp(INLINE_RE.source, "g");
  let son = 0;
  let m;
  const sar = (ad, ic) => {
    const e = yap(ad);
    satirIciKur(ic, e);
    hedef.append(e);
  };
  while ((m = re.exec(s))) {
    if (m.index > son) hedef.append(s.slice(son, m.index));
    if (m[0] === "&lt;") hedef.append("<");
    else if (m[0][0] === "\\") hedef.append(m[1]);
    else if (m[3] !== undefined) {
      const i = yap("img");
      i.setAttribute("data-ek", m[3].slice(0, 64));
      i.setAttribute("alt", m[2].slice(0, 200));
      hedef.append(i);
    } else if (m[10] !== undefined) {
      const adres = guvenliUrl(m[11]);
      if (adres && !hedef.closest?.("a")) {
        const a = yap("a");
        a.setAttribute("href", adres);
        a.setAttribute("rel", "noopener noreferrer nofollow");
        a.setAttribute("target", "_blank");
        satirIciKur(m[10], a);
        hedef.append(a);
      } else hedef.append(m[10]);
    } else if (m[4] !== undefined) {
      const b = yap("strong");
      const e = yap("em");
      satirIciKur(m[4], e);
      b.append(e);
      hedef.append(b);
    } else if (m[5] !== undefined) sar("strong", m[5]);
    else if (m[6] !== undefined) sar("s", m[6]);
    else if (m[7] !== undefined) sar(m[7], m[8]);
    else sar("em", m[9]);
    son = m.index + m[0].length;
  }
  if (son < s.length) hedef.append(s.slice(son));
}

const GIRINTI = (g) => g.replace(/\t/g, "    ").length;

export function markdownKur(md, hedef) {
  hedef.replaceChildren();
  let para = [];
  let yigin = []; // iç içe listeler: {el, tur, girinti}
  let alintiSatirlari = null;
  let sonLi = null;

  const bosalt = () => {
    if (!para.length) return;
    const p = yap("p");
    para.forEach((s, k) => {
      if (k) p.append(yap("br"));
      satirIciKur(s, p);
    });
    hedef.append(p);
    para = [];
  };
  const alintiBitir = () => {
    if (!alintiSatirlari) return;
    const parcalar = [[]];
    for (const s of alintiSatirlari) {
      if (!s.trim()) parcalar.push([]);
      else parcalar[parcalar.length - 1].push(s);
    }
    const dolu = parcalar.filter((x) => x.length);
    const q = yap("blockquote");
    dolu.forEach((satirlar) => {
      const kap = dolu.length > 1 ? yap("p") : q;
      satirlar.forEach((x, k) => {
        if (k) kap.append(yap("br"));
        satirIciKur(x, kap);
      });
      if (kap !== q) q.append(kap);
    });
    hedef.append(q);
    alintiSatirlari = null;
  };
  const sifirla = () => {
    alintiBitir();
    yigin = [];
    sonLi = null;
  };

  for (const ham of String(md || "").replace(/\r\n?/g, "\n").split("\n")) {
    const satir = ham.replace(/\s+$/, "");
    let m;
    if (!satir.trim()) {
      // alıntı içindeki boş satır paragraf ayracıdır ama alıntıyı bitirmez (">" satırı boş gelir)
      bosalt();
      sifirla();
    } else if ((m = satir.match(/^(#{1,6})\s+(.*)$/))) {
      bosalt();
      sifirla();
      const h = yap(m[1].length <= 2 ? "h2" : "h3");
      satirIciKur(m[2], h);
      hedef.append(h);
    } else if (/^\s*([-*_])\1{2,}\s*$/.test(satir)) {
      bosalt();
      sifirla();
      hedef.append(yap("hr"));
    } else if ((m = satir.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/))) {
      bosalt();
      alintiBitir();
      const girinti = GIRINTI(m[1]);
      const tur = /\d/.test(m[2]) ? "ol" : "ul";
      while (yigin.length && girinti < yigin[yigin.length - 1].girinti) yigin.pop();
      let ust = yigin[yigin.length - 1];
      if (ust && girinti === ust.girinti && ust.tur !== tur) {
        yigin.pop();
        ust = yigin[yigin.length - 1];
      }
      if (!ust || girinti > ust.girinti) {
        const liste = yap(tur);
        (ust && sonLi ? sonLi : hedef).append(liste);
        ust = { el: liste, tur, girinti };
        yigin.push(ust);
      } else if (ust.tur !== tur) {
        const liste = yap(tur);
        hedef.append(liste);
        ust = { el: liste, tur, girinti };
        yigin[yigin.length - 1] = ust;
      }
      const li = yap("li");
      let metin = m[3];
      const g = metin.match(/^([☐☑])\s+(.*)$/);
      if (g) {
        ust.el.classList.add("nt-gorev");
        if (g[1] === "☑") li.setAttribute("data-yapildi", "1");
        metin = g[2];
      }
      satirIciKur(metin, li);
      ust.el.append(li);
      sonLi = li;
    } else if ((m = satir.match(/^>\s?(.*)$/))) {
      bosalt();
      yigin = [];
      sonLi = null;
      (alintiSatirlari ||= []).push(m[1]);
    } else if (sonLi && !alintiSatirlari) {
      // liste maddesinin devamı (satır sonu boşluklu satır kırılması ya da girintili devam satırı)
      sonLi.append(yap("br"));
      satirIciKur(satir.trim(), sonLi);
    } else if (alintiSatirlari) {
      alintiSatirlari.push(satir); // tembel devam (aynı alıntı paragrafı)
    } else {
      sifirla();
      para.push(satir.trimStart() === satir ? satir : satir.trim());
    }
  }
  bosalt();
  sifirla();
}

/* ------------------------------------------------------------------ */
/* 5) Hazır iskeletler (isteğe bağlı; klasör/başlık adı DAYATMAZ)      */
/* ------------------------------------------------------------------ */

export const SABLONLAR = {
  ders: { ad: "Ders notu", tur: "ders", parcalar: [["h3", "Konu"], ["p", ""], ["h3", "Anahtar kavramlar"], ["ul", ["", ""]], ["h3", "Notlar"], ["p", ""], ["h3", "Anlamadıklarım"], ["ul", [""]], ["h3", "Kısa özet"], ["p", ""]] },
  sunum: { ad: "Sunum", tur: "sunum", parcalar: [["h3", "Amaç ve dinleyici"], ["p", ""], ["h3", "Akış"], ["ol", ["", "", ""]], ["h3", "Ana mesajlar"], ["ul", ["", ""]], ["h3", "Konuşma notları"], ["p", ""], ["h3", "Kaynaklar"], ["ul", [""]], ["h3", "Hazırlık"], ["gorev", ["Slaytları bitir", "Prova yap"]]] },
  proje: { ad: "Proje", tur: "proje", parcalar: [["h3", "Özet"], ["p", ""], ["h3", "Hedefler"], ["ul", ["", ""]], ["h3", "Aşamalar"], ["gorev", ["", ""]], ["h3", "Kaynaklar ve literatür"], ["ul", [""]], ["h3", "Açık sorular"], ["ul", [""]], ["h3", "Kararlar"], ["ul", [""]]] },
  etkinlik: { ad: "Panel / etkinlik", tur: "etkinlik", parcalar: [["h3", "Konuşmacı ve konu"], ["p", ""], ["h3", "Öne çıkanlar"], ["ul", ["", ""]], ["h3", "Not alınacak cümleler"], ["quote", ""], ["h3", "Takip"], ["gorev", [""]]] },
  toplanti: { ad: "Toplantı", tur: "toplanti", parcalar: [["h3", "Katılımcılar"], ["p", ""], ["h3", "Konuşulanlar"], ["ul", [""]], ["h3", "Kararlar"], ["ul", [""]], ["h3", "Yapılacaklar"], ["gorev", [""]]] },
  kaynak: { ad: "Kitap / makale", tur: "kaynak", parcalar: [["h3", "Künye"], ["p", ""], ["h3", "Ana argüman"], ["p", ""], ["h3", "Önemli alıntılar"], ["quote", ""], ["h3", "Kendi yorumum"], ["p", ""]] },
  fikir: { ad: "Fikir", tur: "fikir", parcalar: [["h3", "Fikir"], ["p", ""], ["h3", "Neden önemli?"], ["p", ""], ["h3", "Dayanak ve kaynaklar"], ["ul", [""]], ["h3", "Sonraki adım"], ["gorev", [""]]] },
};

export function sablonDugumleri(anahtar) {
  const s = SABLONLAR[anahtar];
  if (!s) return [];
  return s.parcalar.map(([tur, icerikDegeri]) => {
    if (tur === "ul" || tur === "ol" || tur === "gorev") {
      const u = yap(tur === "ol" ? "ol" : "ul");
      if (tur === "gorev") u.className = "nt-gorev";
      for (const m of icerikDegeri) {
        const li = yap("li");
        li.append(m || yap("br"));
        u.append(li);
      }
      return u;
    }
    const e = yap(tur === "quote" ? "blockquote" : tur);
    if (icerikDegeri) e.textContent = icerikDegeri;
    else e.append(yap("br"));
    return e;
  });
}
