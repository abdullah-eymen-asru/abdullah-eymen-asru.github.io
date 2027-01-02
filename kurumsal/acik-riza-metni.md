---
layout: default
title: Açık Rıza Metni (Yurt Dışına Aktarım)
permalink: "/kurumsal/acik-riza-metni.html"
---

<div data-hukuki-tur="riza">
<h1>Açık Rıza Metni — Yurt Dışına Veri Aktarımı</h1>
<p class="meta">Son güncelleme: {{ site.data.hukuki.guncelleme }} · Sürüm: <span data-hukuki-surum="riza">v2.0</span></p>

<div class="project-body">
<p>
  Bu belge, <a href="{{ '/kurumsal/kvkk-aydinlatma-metni.html' | relative_url }}">KVKK Aydınlatma Metni</a>'nden <strong>ayrıdır</strong> ve yalnızca
  kişisel verilerinizin Türkiye dışındaki sunuculara aktarılmasına ilişkindir.
</p>

<h2>1. Neye rıza veriyorsunuz?</h2>
<p>
  Üyelik hizmetini sunmak için verileriniz aşağıdaki sağlayıcıların Türkiye dışındaki sunucularında işlenir. Ana veritabanı
  <strong data-hukuki-konum>{{ site.data.hukuki.veritabani_konumu }}</strong> konumundadır. Tabloda "Ne zaman" sütunu, aktarımın hangi durumda gerçekleştiğini gösterir;
  isteğe bağlı araçlar kullanılmadıkça o sağlayıcıya veri gönderilmez.
</p>
{% include hukuki-saglayicilar.html %}

<h2>2. Olası riskler (KVKK m.9 kapsamında bilgilendirme)</h2>
<ul>
  <li>Aktarımın yapıldığı ülkeler için Kişisel Verileri Koruma Kurulu'nun bir <strong>yeterlilik kararı bulunmayabilir</strong>.</li>
  <li>Bir sağlayıcı için tabloda "Henüz yok" yazıyorsa, Kurul'un ilan ettiği <strong>standart sözleşme henüz imzalanmamıştır</strong>. Sağlayıcıların
    kendi veri işleme sözleşmeleri (ör. AB Standart Sözleşme Hükümleri) KVKK standart sözleşmesinin yerine geçmez.</li>
  <li>Bu ülkelerde kişisel veriler Türkiye'dekiyle aynı düzeyde korunmayabilir; yerel kamu makamları verilere erişim talep edebilir ve
    haklarınızı o ülkede kullanmanız daha zor olabilir.</li>
  <li>Üyelik sürdükçe aktarım tekrar tekrar gerçekleşir.</li>
</ul>

<h2>3. Riskleri azaltmak için alınan önlemler</h2>
<ul>
  <li>Tüm bağlantılar şifrelidir (HTTPS/TLS); veritabanında satır bazlı erişim denetimi uygulanır.</li>
  <li>Şifreniz yalnızca tek yönlü özet olarak; mesajlar ve kişisel notlar tarayıcınızda şifrelenmiş olarak saklanır.</li>
  <li>Gereksiz veri toplanmaz; isteğe bağlı sağlayıcılara yalnızca siz özelliği çalıştırınca veri gider.</li>
  <li>Hesabınızı ve verilerinizi istediğiniz an silebilirsiniz.</li>
</ul>

<h2>4. Rızanın verilmesi, geri çekilmesi ve kaydı</h2>
<ul>
  <li>Kayıt formunda, diğer onaylardan <strong>ayrı</strong> ve <strong>önceden işaretlenmemiş</strong> bir kutuyla alınır.</li>
  <li>Üyelik altyapısı yalnızca yurt dışındaki bu sunucularla çalıştığı için, rıza vermezseniz <strong>hesap açılamaz</strong>. Sitenin herkese
    açık bölümlerini üye olmadan okuyabilirsiniz.</li>
  <li>Rızanızı <strong>Panelim</strong> sayfasından her zaman geri çekebilirsiniz; geri çekme ileriye dönüktür. Aktarımın tamamen durmasını
    istiyorsanız hesabınızı silmeniz gerekir.</li>
  <li>Metnin sürümü değiştiğinde onay yeniden istenir. Her onay ve geri çekme, sürüm ve zaman bilgisiyle kaydedilir (Panelim › Onay geçmişim).</li>
  <li>Sorularınız için <a href="{{ '/kurumsal/iletisim.html' | relative_url }}">iletişim sayfasını</a> kullanabilirsiniz.</li>
</ul>
</div>

<script type="module" src="{{ '/assets/js/kurumsal/hukuki-surum.js' | relative_url }}"></script>
</div>
<link rel="stylesheet" href="{{ '/assets/css/hukuki.css' | relative_url }}">
<script type="module" src="{{ '/assets/js/hukuki/sayfa.js' | relative_url }}"></script>
