/* Yükleme bekçisi: ağ kopması ya da yayın sırasında yarım kalan bir dosya yüzünden sayfa boş / "Yükleniyor" kalmasın.
 * 1) Sitenin bir betiği indirilemezse sayfa en çok BİR kez kendiliğinden yenilenir; yine olmazsa "Yeniden dene" çubuğu çıkar.
 * 2) Giriş korumalı sayfa 25 sn sonra hâlâ "Yükleniyor" ise aynı çubuk çıkar. */
(function () {
  "use strict";
  var ANAHTAR = "aea_bekci_yenileme";
  function cubuk() {
    if (!document.body) return document.addEventListener("DOMContentLoaded", cubuk);
    if (document.getElementById("aea-bekci")) return;
    var k = document.createElement("div"); k.id = "aea-bekci"; k.setAttribute("role", "alert"); k.className = "aea-bekci";
    var y = document.createElement("button"); y.type = "button"; y.textContent = "Yeniden dene";
    y.addEventListener("click", function () { location.reload(); });
    k.append("Sayfanın bir parçası indirilemedi. İnternet bağlantını kontrol et. ", y);
    document.body.appendChild(k);
  }
  function indirilemedi() {
    try {
      var son = Number(sessionStorage.getItem(ANAHTAR) || 0);
      if (Date.now() - son > 60000 && navigator.onLine !== false) { sessionStorage.setItem(ANAHTAR, String(Date.now())); location.reload(); return; }
    } catch (e) { /* depo kapalı: yalnız çubuk */ }
    cubuk();
  }
  window.addEventListener("error", function (o) {
    var h = o.target;
    if (h && h.tagName === "SCRIPT" && h.src && h.src.indexOf(location.origin + "/") === 0) indirilemedi();
  }, true);
  window.addEventListener("unhandledrejection", function (o) {
    if (/dynamically imported module|Importing a module script failed|error loading dynamically/i.test(String((o.reason && o.reason.message) || o.reason))) indirilemedi();
  });
  setTimeout(function () {
    var y = document.getElementById("loading");
    if (y && !y.hidden && y.offsetParent !== null && !y.querySelector("button")) cubuk();
  }, 25000);
})();
