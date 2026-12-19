---
layout: default
title: "Hesabım ve Verilerim Var mı?"
yayinda: true
auth_css: true
turnstile_onyukle: true
permalink: "/hesap/hesabim-var-mi.html"
---

<div class="auth-box auth-kart">
  <a class="auth-geri" href="{{ '/hesap/giris.html' | relative_url }}">← Girişe dön</a>

  <h1>Hesabım ve verilerim var mı?</h1>
  <p class="auth-alt-baslik">E-posta adresini yaz; bu adrese kayıtlı bir hesap (Google ile açılanlar dahil) ve veri olup olmadığını <strong>yalnızca o adrese e-postayla</strong> bildirelim. Hesap açılmaz; sonuç ekranda gösterilmez, böylece başkası senin adına öğrenemez.</p>

  <div id="auth-message" class="auth-message" hidden></div>

  <form id="hesap-var-mi-form" novalidate>
    <div class="form-field">
      <label for="email">E-posta</label>
      <input id="email" name="email" type="email" autocomplete="email" inputmode="email" required>
    </div>
    <div id="turnstile-kutu" class="auth-turnstile"></div>
    <p id="turnstile-durum" class="auth-turnstile-durum" role="status" hidden></p>
    <button type="submit" class="btn-primary">Sonucu e-postama gönder</button>
  </form>
  <p class="auth-alt-baslik">Hesap yoksa da "bu adrese kayıtlı hesap ve veri bulunamadı" diye bir e-posta gelir (KVKK/GDPR kanıtı olarak saklayabilirsin).</p>
</div>

<script type="module" src="{{ '/assets/js/auth/hesap-var-mi.js' | relative_url }}"></script>
