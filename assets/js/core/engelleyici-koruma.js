/*
 * assets/js/core/engelleyici-koruma.js — Reklam/izleyici engelleyici eklentilere karşı dayanıklılık (yalnızca ANASAYFA bağlantıları).
 * Anasayfadaki profil bağlantı düğmeleri (.profil-baglanti-dugme) düz <a href target=_blank rel="noopener noreferrer"> öğeleridir.
 * Bir eklenti bunları gizlerse (display:none, visibility:hidden, offsetParent===null, yükseklik 0 ya da DOM'dan silinme)
 * yükleme anında ve 1,5 sn sonra algılanır; yedek "Açık Adresler" paneli gösterilir (platform adı + tam URL + kopyala).
 * Normalde HİÇBİR ŞEY eklenmez. Harici bağımlılık yok; innerHTML/inline stil/inline betik yok (CSP).
 */
(function () {
  "use strict";
  var KOK = document.querySelector("[data-baglanti-kok]") || document.querySelector(".baglanti-gruplar");
  if (!KOK) return;
  // Sunucudan gelen asıl bağlantılar (Liquid) — eklenti DOM'dan silse bile adresler burada kalır.
  var KAYIT = [];
  Array.prototype.forEach.call(KOK.querySelectorAll("a.profil-baglanti-dugme"), function (a) {
    KAYIT.push({ ad: a.getAttribute("data-baglanti-adi") || a.textContent.trim(), url: a.getAttribute("href") || "" });
  });
  if (!KAYIT.length) return;
  var yer = KOK.parentNode, sonraki = KOK.nextSibling;

  function gizliMi(a) {
    if (!a || !a.isConnected) return true;
    var cs = window.getComputedStyle(a);
    if (cs.display === "none" || cs.visibility === "hidden") return true;
    if (a.offsetParent === null && cs.position !== "fixed") return true;
    return a.getBoundingClientRect().height === 0;
  }
  function kapsayiciGizliMi() {
    return !KOK.isConnected || KOK.getBoundingClientRect().height === 0;
  }
  function engellendiMi() {
    if (kapsayiciGizliMi()) return true;
    var liste = KOK.querySelectorAll("a.profil-baglanti-dugme");
    if (liste.length < KAYIT.length) return true; // silinmiş
    for (var i = 0; i < liste.length; i++) if (gizliMi(liste[i])) return true;
    return false;
  }

  var panel = null;
  function kopyala(metin, dugme) {
    function bitti(ok) {
      var onceki = dugme.getAttribute("data-etiket") || dugme.textContent;
      dugme.setAttribute("data-etiket", onceki);
      dugme.textContent = ok ? "Kopyalandı ✓" : "Kopyalanamadı";
      setTimeout(function () { dugme.textContent = onceki; }, 1600);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(metin).then(function () { bitti(true); }, function () { bitti(false); });
      return;
    }
    var t = document.createElement("textarea");
    t.value = metin; t.setAttribute("readonly", ""); t.className = "eng-koruma-gecici";
    document.body.appendChild(t); t.select();
    var ok = false; try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    t.remove(); bitti(ok);
  }
  function panelKur() {
    var kutu = document.createElement("section");
    kutu.className = "eng-koruma-panel";
    kutu.setAttribute("role", "region");
    kutu.setAttribute("aria-label", "Bağlantılar");
    var b = document.createElement("h2"); b.className = "eng-koruma-baslik"; b.textContent = "Bağlantılar tarayıcı eklentisi tarafından gizlendi — Açık Adresler";
    var a = document.createElement("p"); a.className = "eng-koruma-not";
    a.textContent = "Bir reklam/izleyici engelleyici eklenti profil bağlantılarını gizlemiş olabilir. Adresleri aşağıdan kopyalayabilir ya da eklentiyi bu site için kapatabilirsin.";
    var ul = document.createElement("ul"); ul.className = "eng-koruma-liste";
    KAYIT.forEach(function (k) {
      var li = document.createElement("li"); li.className = "eng-koruma-oge";
      var ad = document.createElement("strong"); ad.className = "eng-koruma-ad"; ad.textContent = k.ad;
      var url = document.createElement("code"); url.className = "eng-koruma-url"; url.textContent = k.url;
      var d = document.createElement("button"); d.type = "button"; d.className = "eng-koruma-kopya"; d.textContent = "Kopyala";
      d.addEventListener("click", function () { kopyala(k.url, d); });
      li.appendChild(ad); li.appendChild(url); li.appendChild(d); ul.appendChild(li);
    });
    kutu.appendChild(b); kutu.appendChild(a); kutu.appendChild(ul);
    return kutu;
  }
  function kontrol() {
    var engel = engellendiMi();
    if (engel && !panel) {
      panel = panelKur();
      if (yer && yer.isConnected) yer.insertBefore(panel, sonraki && sonraki.parentNode === yer ? sonraki : null);
      else document.body.appendChild(panel);
    } else if (!engel && panel) { panel.remove(); panel = null; }
  }
  function basla() { kontrol(); setTimeout(kontrol, 1500); }
  if (document.readyState === "complete") basla(); else window.addEventListener("load", basla);
})();
