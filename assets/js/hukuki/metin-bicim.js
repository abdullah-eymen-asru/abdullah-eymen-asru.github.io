/* Hukuki metin biçimi (sade Markdown): ## başlık, paragraf, "- " / "1. " liste, | tablo |, **kalın**, [bağlantı](adres).
 * domdanMetne: yayındaki sayfayı bu biçime çevirir (özet bunun üzerinden hesaplanır). metindenDom: innerHTML KULLANMADAN çizer. */
const SATIR = (s) => s.replace(/\s+/g, " ").trim();
function satirici(n) {
  if (n.nodeType === 3) return n.textContent.replace(/\s+/g, " ");
  if (n.nodeType !== 1) return "";
  const ic = [...n.childNodes].map(satirici).join("");
  if (n.tagName === "A" && n.getAttribute("href")) return `[${SATIR(ic)}](${n.getAttribute("href")})`;
  if (/^(STRONG|B)$/.test(n.tagName)) return SATIR(ic) ? `**${SATIR(ic)}**` : "";
  if (n.tagName === "BR") return " ";
  return ic;
}
export function domdanMetne(kok) {
  const b = [];
  const gez = (n) => {
    for (const c of n.children) {
      const t = c.tagName;
      if (/^H[1-6]$/.test(t)) b.push(`${t <= "H2" ? "##" : "###"} ${SATIR(satirici(c))}`);
      else if (t === "P") b.push(SATIR(satirici(c)));
      else if (t === "UL" || t === "OL") b.push([...c.children].map((li, i) => `${t === "OL" ? `${i + 1}.` : "-"} ${SATIR(satirici(li))}`).join("\n"));
      else if (t === "TABLE") b.push([...c.querySelectorAll("tr")].map((tr, i) => { const h = [...tr.children].map((d) => SATIR(satirici(d)).replace(/\|/g, "/")); return `| ${h.join(" | ")} |${i === 0 ? `\n|${h.map(() => "---").join("|")}|` : ""}`; }).join("\n"));
      else if (c.children.length) gez(c);
      else if (SATIR(c.textContent)) b.push(SATIR(satirici(c)));
    }
  };
  gez(kok);
  return b.filter(Boolean).join("\n\n") + "\n";
}
const GUVENLI = /^(https?:\/\/|mailto:|\/(?!\/)|#)/i;
function icerik(el, s) {
  const re = /\*\*(.+?)\*\*|\[([^\]]*)\]\(([^)\s]+)\)/g;
  let son = 0, m;
  while ((m = re.exec(s))) {
    el.append(s.slice(son, m.index));
    if (m[1]) { const k = document.createElement("strong"); icerik(k, m[1]); el.append(k); }
    else if (GUVENLI.test(m[3])) { const a = document.createElement("a"); a.href = m[3]; if (/^https?:/i.test(m[3])) { a.target = "_blank"; a.rel = "noopener noreferrer"; } icerik(a, m[2]); el.append(a); }
    else el.append(m[2]);
    son = re.lastIndex;
  }
  el.append(s.slice(son));
  return el;
}
const yap = (t, s) => icerik(document.createElement(t), s);
export function metindenDom(md) {
  const parca = document.createDocumentFragment();
  for (const blok of String(md).split(/\n{2,}/)) {
    const satirlar = blok.split("\n").filter((x) => x.trim());
    if (!satirlar.length) continue;
    const ilk = satirlar[0];
    let m;
    if ((m = /^(#{2,3}) (.*)/.exec(ilk))) { parca.append(yap(m[1].length === 2 ? "h2" : "h3", m[2])); if (satirlar.length > 1) parca.append(yap("p", satirlar.slice(1).join(" "))); }
    else if (ilk.startsWith("|")) {
      const kap = document.createElement("div"); kap.className = "tablo-kaydir";
      const tablo = document.createElement("table");
      satirlar.filter((x) => !/^\|[-| ]+\|$/.test(x)).forEach((x, i) => { const tr = document.createElement("tr"); x.replace(/^\||\|$/g, "").split("|").forEach((h) => tr.append(yap(i ? "td" : "th", h.trim()))); tablo.append(tr); });
      kap.append(tablo); parca.append(kap);
    } else if (/^(-|\d+\.) /.test(ilk)) {
      const l = document.createElement(ilk.startsWith("-") ? "ul" : "ol");
      for (const x of satirlar) l.append(yap("li", x.replace(/^(-|\d+\.) /, "")));
      parca.append(l);
    } else parca.append(yap("p", satirlar.join(" ")));
  }
  return parca;
}
/** Panelden verilen sağlayıcı/konum bilgisini sayfadaki işaretli yerlere uygular (sayfa ve kayıt formu aynı değeri gösterir). */
export function ayarUygula(kok, ayar) {
  if (ayar?.veritabani_konumu) for (const e of kok.querySelectorAll("[data-hukuki-konum]")) e.textContent = ayar.veritabani_konumu;
  for (const e of kok.querySelectorAll("[data-hukuki-sozlesme]")) {
    const s = ayar?.saglayicilar?.[e.getAttribute("data-hukuki-sozlesme")];
    if (s) e.textContent = s.standart_sozlesme ? `İmzalandı, ${s.bildirim_tarihi} tarihinde Kurum'a bildirildi` : "Henüz yok";
  }
}
