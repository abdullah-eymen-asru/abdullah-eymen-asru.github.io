/*
 * assets/js/core/null-koruma.js — "null" / "undefined" yazılarının KÖK NEDENİ düzeltmesi.
 * DOM'un append / prepend / before / after / replaceChildren yöntemleri null ya da undefined verilince bunu
 * "null" / "undefined" METNİ olarak ekler (ör. el.replaceChildren(a, koşul ? b : null) → ekranda "null").
 * Bu küçük yama, bu yöntemlere gelen null / undefined / false argümanları atlar. Sitedeki tüm sayfalarda ilk iş yüklenir.
 */
(function () {
  "use strict";
  var hedefler = [Element.prototype, Document.prototype, DocumentFragment.prototype];
  var yontemler = ["append", "prepend", "before", "after", "replaceChildren", "replaceWith"];
  function temiz(args) {
    var o = [];
    for (var i = 0; i < args.length; i++) { var a = args[i]; if (a !== null && a !== undefined && a !== false) o.push(a); }
    return o;
  }
  hedefler.forEach(function (p) {
    yontemler.forEach(function (ad) {
      var asil = p[ad];
      if (typeof asil !== "function" || asil.__nullKoruma) return;
      var yeni = function () { return asil.apply(this, temiz(arguments)); };
      yeni.__nullKoruma = true;
      try { Object.defineProperty(p, ad, { value: yeni, writable: true, configurable: true }); } catch (e) { /* yok say */ }
    });
  });
  // ChildNode yöntemleri Element dışında (ör. CharacterData, DocumentType) da bulunur: gerek yok.
})();
