---
layout: default
title: "Hesap ve Veri Silme"
description: "Hesabını ve kişisel verilerini kalıcı olarak sil: Google veya e-posta ile kimliğini doğrula, tüm hesabını (30 günlük askı sonrası) ya da yalnızca seçtiğin verileri hemen sil, KVKK silme makbuzunu indir. Google Play Hesap Silme URL'si."
permalink: "/hesap/veri-silme.html"
yayinda: true
auth_css: true
turnstile_onyukle: true
hesap_silme_css: true
gizli_sayfa: false
sitemap: true
---

<div class="auth-box auth-kart veri-silme-sayfa" id="veri-silme-kok">
  <h1>Hesap ve Veri Silme</h1>
  <p class="veri-silme-giris">
    Bu sayfadan, uygulamayı veya siteyi kullanıyor olsan da olmasan da, hesabını ve kişisel verilerini
    <strong>kalıcı olarak</strong> silebilirsin. Önce kim olduğunu doğrularız (Google ile ya da e-postana gönderilen kodla), sonra
    ister <strong>tüm hesabını</strong>, ister hesabını kapatmadan <strong>yalnızca seçtiğin verileri</strong> (listeler, yorum/notlar, R2 dosyaları) silersin.
    İşlem bitince kişisel veri içermeyen <strong>KVKK Veri İmha &amp; Silme Makbuzu</strong>nu hemen indirebilirsin.
  </p>

  {% include veri-isleme-karti.html kimlik="sayfa" %}

  <div id="veri-silme-icerik" aria-live="polite">
    <p class="veri-silme-yukleniyor">Yükleniyor…</p>
  </div>

  <noscript>
    <p class="auth-message auth-message--warning">Bu sayfa JavaScript gerektirir. Tarayıcında JavaScript'i etkinleştir ya da hesabının silinmesi için site yönetimine
    <a href="{{ '/iletisim/' | relative_url }}">İletişim</a> sayfasından yaz; talebin yasal süre içinde yerine getirilir.</p>
  </noscript>
</div>

<script type="module" src="{{ '/assets/js/hesap-silme/veri-silme-sayfa.js' | relative_url }}"></script>
