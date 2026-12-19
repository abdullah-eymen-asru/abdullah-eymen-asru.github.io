---
layout: default
title: "CV"
permalink: "/cv/"
---
{% comment %}
  /cv/ KALICI adrestir: CV'nin gerçek konumu (Cloudflare R2 ya da dış bağlantı) Supabase cv_ayar'dan çalışma zamanında okunur; panelden değişince
  GitHub'a commit/derleme gerekmez. Satır hiç yoksa eski _config.yml › cv_url (meta aea-cv-legacy) kullanılır → mevcut CV kaybolmaz.
  Ayarlar (panel › Hakkımda & Sosyal Linkler › CV): açılış (sekmede aç / indir), sayfa başlığı/açıklaması, düğme görünürlüğü.
  Kaynak yoksa "CV henüz eklenmedi". JS kapalıysa aşağıdaki bağlantılar çalışmaz; ana sayfaya dön bağlantısı kalır.
{% endcomment %}
<article class="project-detail" id="cv-kok">
  <h1 id="cv-baslik">CV</h1>
  <p id="cv-aciklama" class="muted" hidden></p>
  <p id="cv-durum" class="muted" role="status">Yükleniyor…</p>
  <p><a id="cv-link" href="#" rel="noopener noreferrer" hidden>CV’yi aç</a></p>
  <p><a href="{{ '/' | relative_url }}">Anasayfaya dön</a></p>
</article>
<script type="module" src="{{ '/assets/js/core/cv-sayfa.js' | relative_url }}?v={{ site.time | date: '%Y%m%d%H%M%S' }}"></script>
