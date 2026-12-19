---
layout: default
title: "Profil"
permalink: "/icerik/profil.html"
sitemap: false
gizli_sayfa: true
---
{% comment %}
  PROFİL SAYFASI (0194): lisans · sertifika · katılım belgesi · etkinlik + bağlantılar.
  TÜM VERİ Supabase'ten (profil_ayar, profil_kayitlari) ve PDF'ler Cloudflare R2'den (r2-arsiv-worker /p/…) çalışma zamanında çekilir.
  GitHub deposunda bu sayfaya ait HİÇBİR veri/ayar tutulmaz. Sayfa "Kapalı" ise ziyaretçi veri alamaz ve ana sayfaya yönlendirilir.
  Sayfa her zaman noindex,nofollow + sitemap dışıdır (içerik dinamik olduğu için arama motoruna kapalı tutulur).
  Yönetim: Panel › İçerik Yönetimi › Profil. Görünüm: assets/js/profil/sayfa.js + gorunum.js. CSS: assets/css/profil.css.
{% endcomment %}
<link rel="stylesheet" href="{{ '/assets/css/profil.css' | relative_url }}">

<div class="profil-sayfa">
  <header class="pf-ust">
    <h1>Profil</h1>
  </header>

  <div id="profil-uygulama" data-cv="{{ '/cv/' | relative_url }}" data-ana="{{ '/' | relative_url }}"><p class="loading">Yükleniyor…</p></div>

  <p id="profil-kapali" class="pf-bos" hidden>Bu sayfa şu an yayında değil. Ana sayfaya yönlendiriliyorsunuz…</p>
  <noscript><p>Bu sayfa JavaScript gerektirir.</p></noscript>
</div>

<script type="module" src="{{ '/assets/js/profil/sayfa.js' | relative_url }}?v={{ site.time | date: '%Y%m%d%H%M%S' }}"></script>
