---
layout: default
title: "Doğrulama: Silme Makbuzu ve Yasal Onay"
permalink: "/hukuki/dogrula/"
auth_css: true
yayinda: true
sitemap: false
---

<link rel="stylesheet" href="{{ '/assets/css/hukuki.css' | relative_url }}">
<div class="auth-box auth-kart">
  <h1>Doğrulama</h1>
  <div class="hk-sekmeler" role="tablist">
    <button type="button" role="tab" data-sekme="makbuz" aria-selected="true">Silme Makbuzu</button>
    <button type="button" role="tab" data-sekme="onay" aria-selected="false">Yasal Onay &amp; Hash</button>
  </div>
  <div id="sekme-makbuz">
    <p>İndirdiğin makbuzun <strong>JSON</strong> dosyasını seç. Dosya cihazından dışarı gönderilmez.</p>
    <input id="mk-dosya" type="file" accept=".json,application/json" aria-label="Makbuz JSON dosyası">
    <div id="mk-sonuc" aria-live="polite"></div>
  </div>
  <div id="sekme-onay" hidden>
    <form id="hk-form">
      <div class="form-field"><label for="hk-k">Onay kodu (ONY-…) ya da SHA-256 özeti</label><input id="hk-k" type="text" autocomplete="off" spellcheck="false" maxlength="64"></div>
      <button type="submit" class="btn-primary">Doğrula</button>
    </form>
    <div id="hk-sonuc" aria-live="polite"></div>
  </div>
</div>
<script type="module" src="{{ '/assets/js/hukuki/dogrula.js' | relative_url }}"></script>
