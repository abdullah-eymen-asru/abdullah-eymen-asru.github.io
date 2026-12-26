/*
 * assets/js/listeler/metin-editoru.js — Panelin TEK Markdown editörü (araç çubuğu + önizleme).
 * İçerik Yönetimi (yazı/proje), özel makaleler ve İzlediklerim/Okuduklarım açıklaması hep bunu kullanır;
 * buraya eklenen düğme hepsinde görünür. Kaydedilen şey düz Markdown'dır; gösterici: core/metin-bicimi.js.
 * innerHTML / inline stil yok (CSP).
 */
import { bicimle } from "../core/metin-bicimi.js";

const el = (t, c, m) => { const e = document.createElement(t); if (c) e.className = c; if (m != null) e.textContent = m; return e; };

/* [data-md, görünen, ipucu] — null = grup ayracı */
const DUGMELER = [
  ["bold", "K", "Kalın (**metin**)"], ["italic", "İ", "İtalik (*metin*)"], ["strikethrough", "Ü", "Üstü çizili (~~metin~~)"], ["inline-code", "</>", "Satır içi kod (`kod`)"], null,
  ["h2", "H2", "Başlık (## metin)"], ["h3", "H3", "Alt başlık (### metin)"], ["h4", "H4", "Alt-alt başlık (#### metin)"], null,
  ["list", "≡", "Madde işaretli liste (- madde)"], ["ordered-list", "1.", "Numaralı liste (1. madde)"], ["task-list", "☑", "Yapılacaklar listesi (- [ ] madde)"], null,
  ["quote", "❝", "Alıntı (> metin)"], ["code-block", "{ }", "Kod bloğu (```)"], ["hr", "―", "Yatay çizgi (---)"], ["table", "▦", "Tablo şablonu (2 sütun)"], null,
  ["link", "🔗", "Bağlantı ([metin](url))"], ["image", "🖼️", "Görsel — dış adres ile (![açıklama](url))"], null,
  ["indent", "→", "Girintiyi artır"], ["outdent", "←", "Girintiyi azalt"], null,
  ["footnote", "¹", "Dipnot ekle ([^1] / [^1]: açıklama)"],
];

/** Editörün ürettiği R2 HTML blokları önizlemede ham kod yerine kısa bir yer tutucu olarak görünür. */
const onizlemeMetni = (m) => String(m || "")
  .replace(/<figure\b[^>]*data-r2="([^"]*)"[\s\S]*?<\/figure>/gi, "📎 Görsel: $1")
  .replace(/<div\b[^>]*data-r2="([^"]*)"[^>]*>\s*<\/div>/gi, "📎 Dosya: $1");

export function editorKur(t) {
  if (!t) return null;
  if (t.dataset.editor) return t.previousElementSibling;
  t.dataset.editor = "1"; if (t.rows < 14) t.rows = 14; t.classList.add("me-alan");
  const cubuk = el("div", "gy-editor-toolbar"); cubuk.setAttribute("role", "toolbar"); cubuk.setAttribute("aria-label", "Markdown biçimlendirme");
  const onizleme = el("div", "kayit-aciklama me-onizleme"); onizleme.hidden = true;
  let grup = el("span", "gy-editor-grup"); cubuk.append(grup);
  for (const d of DUGMELER) {
    if (!d) { const a = el("span", "gy-editor-ayrac"); a.setAttribute("aria-hidden", "true"); grup = el("span", "gy-editor-grup"); cubuk.append(a, grup); continue; }
    const [tur, ad, ipucu] = d;
    const b = el("button", "", ad); b.type = "button"; b.title = ipucu; b.setAttribute("aria-label", ipucu); b.dataset.md = tur;
    b.addEventListener("click", () => {
      if (t.hidden) goster(false);
      markdownUygula(t, tur); t.focus(); t.dispatchEvent(new Event("input", { bubbles: true }));
    });
    grup.append(b);
  }
  const gor = el("button", "me-gor", "👁 Önizle"); gor.type = "button"; gor.setAttribute("aria-pressed", "false");
  function goster(acik) {
    onizleme.hidden = !acik; t.hidden = acik; gor.textContent = acik ? "✏️ Yazmaya dön" : "👁 Önizle"; gor.setAttribute("aria-pressed", String(acik));
    if (acik) onizleme.replaceChildren(bicimle(onizlemeMetni(t.value)));
  }
  gor.addEventListener("click", () => goster(onizleme.hidden));
  t.form?.addEventListener("reset", () => goster(false));
  cubuk.append(gor);
  t.before(cubuk); t.after(onizleme);
  return cubuk;
}

/** Seçili satırları (seçim yoksa imlecin satırını) dönüştürür. */
function satirlaraUygula(ta, donustur) {
  const bas = ta.value.lastIndexOf("\n", ta.selectionStart - 1) + 1;
  let son = ta.value.indexOf("\n", ta.selectionEnd); if (son < 0) son = ta.value.length;
  ta.setRangeText(ta.value.slice(bas, son).split("\n").map(donustur).join("\n"), bas, son, "end");
}

/**
 * Seçili metni (varsa) bir "sarmalayıcı" (wrapper) ile sarar — örn. **metin**.
 * Seçim yoksa yer tutucu metinle birlikte wrapper eklenir ve o yer tutucu
 * seçili bırakılır ki kullanıcı hemen üzerine yazabilsin.
 */
function satirIciUygula(ta, start, end, secili, onEk, sonEk, yerTutucu) {
  const govde = secili || yerTutucu;
  const yeni = `${onEk}${govde}${sonEk}`;
  ta.setRangeText(yeni, start, end, "select");
  if (!secili) {
    // Yer tutucu metni seçili bırak (onEk uzunluğu kadar içeriden başlar).
    ta.setSelectionRange(start + onEk.length, start + onEk.length + yerTutucu.length);
  }
}

/** Seçili metnin HER SATIRINI bir önekle başlatır (liste, alıntı, başlık gibi bloklar için). */
function satirBasinaUygula(ta, start, end, secili, onEkUretici, yerTutucu) {
  const govde = secili || yerTutucu;
  const satirlar = govde.split("\n");
  const yeni = satirlar.map((s, i) => `${onEkUretici(i)}${s}`).join("\n");
  ta.setRangeText(yeni, start, end, "end");
}

/** İmlecin bulunduğu satırın başında mı sonunda mı olduğuna bakmadan, blok öncesi/sonrası için gereken boş satırları ekler. */
function blokIcinBosSatirGerekliMi(ta, start) {
  if (start === 0) return { once: "", sonra: "\n" };
  const oncekiKarakter = ta.value[start - 1];
  return { once: oncekiKarakter === "\n" ? "" : "\n", sonra: "\n" };
}

function markdownUygula(ta, tur) {
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const secili = ta.value.slice(start, end);

  switch (tur) {
    case "indent": satirlaraUygula(ta, (s) => `    ${s}`); return;
    case "outdent": satirlaraUygula(ta, (s) => s.replace(/^ {1,4}/, "")); return;
    /* --- satır içi biçimlendirme --- */
    case "bold":
      satirIciUygula(ta, start, end, secili, "**", "**", "kalın metin");
      return;
    case "italic":
      satirIciUygula(ta, start, end, secili, "*", "*", "italik metin");
      return;
    case "strikethrough":
      satirIciUygula(ta, start, end, secili, "~~", "~~", "üstü çizili metin");
      return;
    case "inline-code":
      satirIciUygula(ta, start, end, secili, "`", "`", "kod");
      return;

    /* --- başlıklar (satır başına ##/###/#### eklenir) --- */
    case "h2":
    case "h3":
    case "h4": {
      const { once, sonra } = blokIcinBosSatirGerekliMi(ta, start);
      const onek = tur === "h2" ? "## " : tur === "h3" ? "### " : "#### ";
      const yeni = `${once}${onek}${secili || "Başlık"}${sonra}`;
      ta.setRangeText(yeni, start, end, "end");
      return;
    }

    /* --- liste türleri (satır başına eklenir) --- */
    case "list":
      satirBasinaUygula(ta, start, end, secili, () => "- ", "liste maddesi");
      return;
    case "ordered-list":
      satirBasinaUygula(ta, start, end, secili, (i) => `${i + 1}. `, "liste maddesi");
      return;
    case "task-list":
      satirBasinaUygula(ta, start, end, secili, () => "- [ ] ", "yapılacak");
      return;

    /* --- alıntı --- */
    case "quote":
      satirBasinaUygula(ta, start, end, secili, () => "> ", "alıntı metni");
      return;

    /* --- kod bloğu (dil isteğe bağlı sorulur) --- */
    case "code-block": {
      const dil = window.prompt(
        "Kod bloğunun dili (opsiyonel, boş bırakabilirsin — örn. js, python, bash):",
        ""
      );
      if (dil === null) return; // vazgeçildi
      const { once, sonra } = blokIcinBosSatirGerekliMi(ta, start);
      const govde = secili || "kod buraya";
      const yeni = `${once}\`\`\`${dil.trim()}\n${govde}\n\`\`\`${sonra}`;
      ta.setRangeText(yeni, start, end, "end");
      return;
    }

    /* --- yatay çizgi --- */
    case "hr": {
      const { once, sonra } = blokIcinBosSatirGerekliMi(ta, start);
      const yeni = `${once}---${sonra}`;
      ta.setRangeText(yeni, start, end, "end");
      return;
    }

    /* --- bağlantı --- */
    case "link": {
      const url = window.prompt("Bağlantı URL'si:", "https://");
      if (!url) return;
      satirIciUygula(ta, start, end, secili, "[", `](${url})`, "bağlantı metni");
      return;
    }

    /* --- görsel (SADECE dış URL — GitHub'a dosya yüklemez) --- */
    case "image": {
      const url = window.prompt("Görselin URL'si (dış bağlantı, örn. https://... .jpg/.png):", "https://");
      if (!url) return;
      const altMetin = window.prompt(
        "Görsel için kısa açıklama (alt metin — erişilebilirlik ve SEO için önerilir):",
        secili || ""
      );
      const { once, sonra } = blokIcinBosSatirGerekliMi(ta, start);
      const yeni = `${once}![${(altMetin || "").trim()}](${url.trim()})${sonra}`;
      ta.setRangeText(yeni, start, end, "end");
      return;
    }

    /* --- tablo şablonu (2 sütun, 2 satırlık iskelet — kullanıcı doldurur) --- */
    case "table": {
      const { once, sonra } = blokIcinBosSatirGerekliMi(ta, start);
      const yeni =
        `${once}| Başlık 1 | Başlık 2 |\n` + `| --- | --- |\n` + `| Hücre 1 | Hücre 2 |\n` + `| Hücre 3 | Hücre 4 |${sonra}`;
      ta.setRangeText(yeni, start, end, "end");
      return;
    }

    /* --- dipnot (footnote) ---
     * Kramdown'ın YERLEŞİK "[^etiket]" / "[^etiket]: açıklama" söz
     * dizimine TAM UYUMLU — burada BAŞKA bir işaretleme icat edilmiyor,
     * GitHub'a commit edilen gerçek Markdown, kramdown tarafından zaten
     * kendi haliyle doğru şekilde işlenir. Bu buton sadece elle yazma
     * zahmetini azaltıp SIRALI bir numara öneriyor:
     *   1) İmlecin/seçimin YERİNE "[^N]" işareti yazılır (seçili metni
     *      SARMAZ — dipnot işareti kramdown'da bağımsız bir satır-içi
     *      öğedir, metni değiştirmez).
     *   2) Metnin SONUNA (kendi paragrafında) "[^N]: " taslağı eklenir
     *      ve imleç hemen oraya, açıklamayı yazmaya hazır şekilde
     *      bırakılır. Kramdown, dipnot TANIMININ belgede NEREDE
     *      durduğuna bakmaz (numaraya göre eşleştirir), bu yüzden
     *      hepsini sona toplamak hem güvenli hem düzenli.
     *   3) "N" numarası, mevcut metindeki "[^sayı]" işaretlerinin
     *      EN BÜYÜĞÜNE bakılarak otomatik hesaplanır — kullanıcı aynı
     *      butona tekrar tekrar bassa bile numaralar asla çakışmaz.
     */
    case "footnote": {
      const kullanilanNumaralar = [...ta.value.matchAll(/\[\^(\d+)\]/g)].map((m) => parseInt(m[1], 10));
      const sonrakiNo = kullanilanNumaralar.length ? Math.max(...kullanilanNumaralar) + 1 : 1;
      const isaret = `[^${sonrakiNo}]`;

      // İmlecin/seçimin yerine işareti yaz.
      ta.setRangeText(isaret, start, end, "end");

      // Tanım taslağını metnin (artık işaret eklenmiş hâlinin) SONUNA ekle.
      const sonNokta = ta.value.length;
      const sonKarakter = ta.value[sonNokta - 1];
      const bosluk = sonKarakter === undefined || sonKarakter === "\n" ? "\n" : "\n\n";
      ta.setRangeText(`${bosluk}${isaret}: `, sonNokta, sonNokta, "end");
      return;
    }

    default:
      return;
  }
}
