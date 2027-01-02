---
layout: default
title: KVKK Aydınlatma Metni
permalink: "/kurumsal/kvkk-aydinlatma-metni.html"
---

<div data-hukuki-tur="kvkk">
<h1>KVKK Aydınlatma Metni</h1>
<p class="meta">Son güncelleme: {{ site.data.hukuki.guncelleme }} · Sürüm: <span data-hukuki-surum="kvkk">v2.0</span></p>

<div class="project-body">
<p>
  Bu metin, 6698 sayılı KVKK m.10 kapsamındaki <strong>aydınlatma yükümlülüğü</strong> içindir. Yurt dışına aktarım için
  alınan <a href="{{ '/kurumsal/acik-riza-metni.html' | relative_url }}">Açık Rıza Metni</a> ve çerez / istatistik / altyapı
  bilgileri için <a href="{{ '/kurumsal/gizlilik-politikasi.html' | relative_url }}">Gizlilik Politikası</a> ayrı belgelerdir.
  Hangi sürümü ne zaman onayladığınız hesabınıza bağlı olarak kayıt altına alınır (Panelim &gt; Onay geçmişim).
</p>

<h2>1. Veri Sorumlusu</h2>
<p>
  6698 sayılı Kişisel Verilerin Korunması Kanunu ("<strong>KVKK</strong>")
  uyarınca, bu kişisel web sitesinin sahibi ve işleteni olan
  <strong>Abdullah Eymen Asru</strong>, bireysel kapasitesiyle veri
  sorumlusu sıfatıyla hareket etmektedir. Site, ticari bir kuruluş
  bünyesinde değil, şahsıma ait bir web sitesi olarak işletilmektedir.
  Kişisel verilerinize ilişkin sorularınız için
  <a href="{{ '/kurumsal/iletisim.html' | relative_url }}">iletişim sayfası</a>
  üzerinden bana ulaşabilirsiniz.
</p>
<p>
  Veri sorumlusu, çalışan sayısı ve yıllık mali bilanço eşiklerinin altında kalan ve ana faaliyet konusu özel nitelikli kişisel veri
  işlemek olmayan bir gerçek kişi olduğundan <strong>Veri Sorumluları Sicili (VERBİS)</strong> kayıt yükümlülüğünden muaftır. Muafiyet;
  aydınlatma, veri güvenliği, başvuruları yanıtlama ve yurt dışına aktarım kurallarına uyma yükümlülüklerini kaldırmaz.
</p>
<p>
  <strong>Kimler üye olabilir:</strong> üyelik yalnızca <strong>18 yaşını doldurmuş</strong> kişilere açıktır. 18 yaşından küçüklere ait
  olduğu anlaşılan hesaplar kapatılır ve verileri silinir.
</p>

<h2>2. Üyelik Sistemi Kapsamında İşlenen Kişisel Veriler</h2>
<p>
  Bu site, üyelik ve giriş sistemi için <strong>Supabase</strong> (veritabanı
  ve kimlik doğrulama) altyapısını kullanır. Bir hesap oluşturduğunuzda
  (e-posta/şifre ile veya Google ile) aşağıdaki veriler işlenir:
</p>
<ul>
  <li><strong>Kimlik ve iletişim verisi:</strong> ad soyad, e-posta adresi.</li>
  <li><strong>Kimlik doğrulama verisi:</strong> şifreniz hiçbir zaman açık
    (okunabilir) biçimde saklanmaz; Supabase Auth altyapısı tarafından
    tuzlanarak (salted), <strong>tek yönlü bcrypt</strong> özet (hash)
    fonksiyonuyla geri döndürülemez şekilde saklanır. Google ile giriş
    yaptıysanız ayrıca Google'ın sağladığı temel profil bilgisi (ad,
    e-posta) işlenir.</li>
  <li><strong>Hesap işlem ve giriş kayıtları (log):</strong> hesabınıza
    giriş ve çıkış zaman damgaları, e-posta doğrulama ve şifre sıfırlama
    işlemlerinin zaman damgaları, açık rıza/onay kayıtlarının (bkz. § 3 ve Açık Rıza Metni) verildiği tarih ve onaylanan metin sürümü.</li>
  <li><strong>Yasal onay defteri:</strong> onayladığınız ya da okuduğunuzu beyan ettiğiniz metnin adı, sürümü ve özeti (SHA-256), işlem zamanı,
    IP adresinizin tek yönlü özeti ve tarayıcı bilgisi; ispat yükümlülüğü için tutulur. Hesabınız silindiğinde kayıt anonimleştirilir
    (kimlik, IP özeti ve tarayıcı bilgisi silinir).</li>
  <li><strong>Bilgilendirme e-postaları:</strong> onay makbuzu, metin güncelleme bildirimi ve silme makbuzu, e-posta adresinize bir e-posta
    gönderim sağlayıcısı aracılığıyla iletilir.</li>
  <li><strong>IP adresi:</strong> hesap güvenliğinin sağlanması (yetkisiz
    erişim ve kötüye kullanım tespiti) amacıyla, kimlik doğrulama
    altyapısı (Supabase Auth) tarafından işlem bazında otomatik olarak
    işlenir.</li>
  <li><strong>Bot koruması (Cloudflare Turnstile) doğrulama verisi:</strong> giriş, kayıt ve şifre
    sıfırlama sırasında formun bir insan tarafından kullanıldığını doğrulamak için IP adresiniz ve
    tarayıcı/cihazın teknik sinyalleri, tek kullanımlık bir doğrulama jetonu üretmek üzere
    Cloudflare tarafından işlenir; jeton, kimlik doğrulama altyapısı (Supabase Auth) tarafından
    kontrol edilir. Amaç yalnızca hesap güvenliğidir (hukuki sebep: veri sorumlusunun meşru menfaati,
    KVKK m. 5/2-f); veri bu amaç dışında kullanılmaz.</li>
  <li><strong>Yetkilendirme verisi:</strong> hesabınızın rolü (Üye, Özel
    Üye, Editör, İçerik Sorumlusu, Yönetici veya Site Sahibi) ve size
    atanmış özel içeriklere erişim kayıtları (hangi içeriğe ne zaman erişim
    verildiği, içeriği okuyup okumadığınız ve varsa erişiminizin sona
    ereceği tarih).</li>
  <li><strong>İki faktörlü doğrulama (2FA) verisi:</strong> bu özelliği
    kendi isteğinizle etkinleştirirseniz, Supabase Auth tarafından
    yönetilen bir TOTP (Authenticator uygulaması) gizli anahtarı ve
    yedek kodlar saklanır. Bu anahtar tarafımdan görüntülenemez.</li>
  <li><strong>Yorum verisi:</strong> blog/proje sayfalarına yazdığınız yorumların metni, yazıldığı
    sayfa, oluşturma/düzenleme tarihi, görünen adınız ya da seçtiğiniz takma ad ve e-posta adresinizden
    türetilen tek yönlü <em>yazar imzası</em> (özet) saklanır. Anonim yorumda sayfada ad gösterilmez; hesabınızla ilişkisi
    yalnızca site sahibi tarafından görülebilir. Yorumlarınızı istediğiniz zaman düzenleyip silebilir,
    Yedekleme &amp; Verilerim › Kişisel verilerim bölümünden yedekleyebilir ve yedekten geri yükleyebilirsiniz.</li>
  <li><strong>Mesajlaşma verisi:</strong> panelin Sohbet/Mesajlar
    özelliğini kullanırsanız, sohbetin katılımcıları, zaman damgaları ve
    <strong>uçtan uca şifrelenmiş</strong> mesaj içeriği ile konu başlığı
    saklanır. Mesajlar tarayıcınızda şifrelenir; veritabanına açık metin
    yazılmaz (bkz. § 6 ve § 7).</li>
  <li><strong>Not ve dosya verisi:</strong> yetkili olduğunuz modüllerde
    (not defteri, dosya arşivi) oluşturduğunuz notlar ve yüklediğiniz
    dosyalar, tarayıcınızda şifrelenmiş biçimde saklanır; dosya
    ekleri Cloudflare R2 üzerinde yalnızca şifrelenmiş (okunamaz) halde
    tutulur.</li>
  <li><strong>Liste ve profil içeriği:</strong> İzlediklerim / Okuduklarım listeleri, not bağlantıları, Akademik Kütüphane kayıtları (kaynak künyeleri, okuma notları, klasörler, paylaşımlar), oluşturduğunuz dosya paylaşım bağlantıları, görünen adınız ve profil bilgileriniz
    (Cloudflare D1 ve/veya Supabase); yüklediğiniz dosyalar (Cloudflare R2).</li>
  <li><strong>Yazı verisi (yazar rolleri):</strong> taslaklar, onay durumu, inceleme notları ve yayımlanan yazılardaki yazar adı. Silinen yazıların
    kopyası, yanlışlıkla ya da kötüye kullanımla veri kaybını önlemek için "Silinenler" alanında tutulur.</li>
  <li><strong>2FA uygulama adları:</strong> doğrulama uygulamalarınıza verdiğiniz ad ve not (gizli anahtar değildir).</li>
  <li><strong>Araçlara gönderdiğiniz içerik:</strong> belge dönüştürme, medya indirme, yazıya dökme ve yapay zekâ araçlarına gönderdiğiniz dosya,
    bağlantı ya da metin; yalnızca istediğiniz işlemi yapmak için ilgili sağlayıcıya iletilir (bkz. § 6/A). Kendi yapay zekâ anahtarınızı
    kaydederseniz şifrelenmiş olarak saklanır.</li>
  <li><strong>Teknik kayıt verisi:</strong> hesabın oluşturulma tarihi,
    profil güncelleme tarihi, güvenlik ve erişim kayıtları (maskelenmiş IP / tek yönlü özet).</li>
</ul>


<h2>3. İşleme Amaçları, Hukuki Sebepler ve Toplama Yöntemi</h2>
<p>Veriler; kayıt ve giriş formları, Google ile giriş, panel ekranları, yüklediğiniz dosyalar ve sitenin teknik kayıtları yoluyla
  <strong>elektronik ortamda, kısmen otomatik yollarla</strong> toplanır.</p>
<div class="tablo-kaydir">
<table>
  <thead><tr><th>Amaç</th><th>KVKK hukuki sebebi</th><th>GDPR karşılığı</th></tr></thead>
  <tbody>
    <tr><td>Üyelik hesabının açılması, giriş, yetkili olduğunuz özellik ve içeriklerin sunulması</td><td>m.5/2-c (sözleşmenin kurulması ve ifası)</td><td>Art. 6(1)(b)</td></tr>
    <tr><td>Güvenlik: bot koruması, kötüye kullanım tespiti, 2FA, yedekleme</td><td>m.5/2-f (meşru menfaat) ve m.5/2-ç (hukuki yükümlülük)</td><td>Art. 6(1)(f), 6(1)(c)</td></tr>
    <tr><td>Yasal saklama, resmî mercilerin talepleri, silme işleminin ispatı</td><td>m.5/2-ç ve m.5/2-e</td><td>Art. 6(1)(c)</td></tr>
    <tr><td>Analitik ve reklam çerezleri, konum eşitleme, bülten</td><td>m.5/1 (açık rıza)</td><td>Art. 6(1)(a)</td></tr>
  </tbody>
</table>
</div>
<p>
  Verileriniz satılmaz. Aktarım yalnızca hizmeti sunmak için çalışılan sağlayıcılara (§ 6/A) ve yasal olarak yetkili kamu kurumlarına,
  talebin hukuka uygunluğu incelendikten sonra yapılır. <strong>Yurt dışına aktarım</strong> genel işleme amaçlarından ayrıdır ve
  <a href="{{ '/kurumsal/acik-riza-metni.html' | relative_url }}">Açık Rıza Metni</a>'nde açıklanır. Sitede, hakkınızda hukuki sonuç doğuran
  otomatik karar verme ya da profil çıkarma yapılmaz.
</p>


<h2>4. Veri Güvenliği</h2>
<p>
  Hesap verileriniz, satır bazlı erişim kontrolü (Row Level Security)
  ile korunur: her kullanıcı yalnızca kendi verisini görebilir ve
  düzenleyebilir; yöneticiler dışında hiç kimse başka bir üyenin profiline
  veya rolüne müdahale edemez. Özel içeriklere erişim, yalnızca yönetici
  tarafından açıkça yetkilendirilmiş kullanıcılarla sınırlıdır ve bu yetki,
  yönetici tarafından belirlenen bir tarihte otomatik olarak sona
  erdirilebilir. Hesabınızı isterseniz iki faktörlü doğrulama (2FA) ile ek
  olarak koruma altına alabilirsiniz (bkz. Panelim &gt; İki Faktörlü
  Doğrulama).
</p>
<p>
  <strong>Veri ihlali bildirimi:</strong> Kişisel verilerinizin hukuka
  aykırı olarak üçüncü kişilerce ele geçirilmesi durumunda, durumu
  öğrendiğim andan itibaren en kısa sürede ve KVKK m.12/5 uyarınca en geç
  72 saat içinde Kişisel Verileri Koruma Kurulu'na, ayrıca etkilenen
  üyelere kayıtlı e-posta adresleri üzerinden bildirim yaparım.
</p>


<h2>5. Haklarınız (KVKK Madde 11)</h2>
<p>KVKK'nın 11. maddesi uyarınca aşağıdaki haklara sahipsiniz:</p>
<ul>
  <li>Kişisel verilerinizin işlenip işlenmediğini öğrenme,</li>
  <li>İşlenmişse buna ilişkin bilgi talep etme,</li>
  <li>İşlenme amacını ve amacına uygun kullanılıp kullanılmadığını öğrenme,</li>
  <li>Yurt içinde veya yurt dışında aktarıldığı üçüncü kişileri bilme,</li>
  <li>Eksik veya yanlış işlenmişse düzeltilmesini isteme,</li>
  <li>KVKK'da öngörülen şartlar çerçevesinde silinmesini veya yok edilmesini isteme,</li>
  <li>Düzeltme, silme ve yok etme işlemlerinin aktarılan üçüncü kişilere bildirilmesini isteme,</li>
  <li>İşlenen verilerin münhasıran otomatik sistemlerle analiz edilmesi
    suretiyle aleyhinize bir sonucun ortaya çıkmasına itiraz etme,</li>
  <li>Kanuna aykırı işleme nedeniyle zarara uğramanız hâlinde zararın
    giderilmesini talep etme.</li>
</ul>
<p>
  Bu haklarınızı kullanmak için
  <a href="{{ '/kurumsal/iletisim.html' | relative_url }}">iletişim sayfası</a>
  üzerinden (adınız, kayıtlı e-postanız ve talebinizi yazarak; kimliğinizin doğrulanması gerekebilir) başvurabilir ya da <strong>Panelim</strong> sayfasındaki
  <strong>"Hesabımı Kalıcı Olarak Sil"</strong> seçeneğiyle hesabınızı ve
  tüm ilişkili verilerinizi doğrudan silebilirsiniz: hesabınız hemen askıya alınır ve 30 gün içinde iptal etmezseniz
  kalıcı olarak silinir (KVKK md. 13). Bu işlem süre sonunda geri alınamaz; profil bilgileriniz ve özel
  içerik erişim kayıtlarınız dahil tüm verileriniz otomatik olarak yok
  edilir.
</p>


<h2>6. Saklama ve Silme</h2>
<ul>
  <li><strong>Hesap ve profil verileri:</strong> hesabınız açık olduğu
    sürece saklanır; "Hesabımı Kalıcı Olarak Sil" ile hemen askıya alınır, 30 gün içinde iptal edilmezse geri
    alınamaz şekilde silinir (bkz. § 5).</li>
  <li><strong>Mesajlar:</strong> “Sadece benden sil” yalnızca kendi görünümünüzden
    kaldırır; “Herkesten sil” (yalnızca kendi mesajınız için) mesajı tüm taraflar
    için veritabanından siler. Bir sohbeti kapattığınızda önce çöp kutusuna taşınır;
    çöp kutusundan “kalıcı sil” dediğinizde şifre anahtarınız yok edilir. Sohbetin
    tüm tarafları kalıcı sildiğinde mesajlar, anahtar zarfları ve ilişkili izler
    veritabanından tamamen silinir; tüm tarafların çöpe attığı sohbetler en geç
    yaklaşık 30 gün sonra otomatik olarak silinir.</li>
  <li><strong>Notlar ve dosyalar:</strong> siz sildiğinizde ya da hesabınızı
    sildiğinizde kaldırılır.</li>
  <li><strong>İletişim formu yanıtları:</strong> talebiniz hâlinde silinir.</li>
  <li><strong>Silinen yazı kopyaları:</strong> Site Sahibi kalıcı olarak silene kadar "Silinenler" alanında tutulur; kişisel veriniz için silme
    talebinde bulunursanız yasal yükümlülükler saklı kalmak üzere bu kopyalar da silinir.</li>
  <li><strong>Güvenlik ve erişim kayıtları:</strong> {{ site.veri_saklama.guvenlik_log_gun | default: 180 }} gün. <strong>Anonim silme makbuzu:</strong> {{ site.veri_saklama.makbuz_yil | default: 10 }} yıl.</li>
  <li><strong>Araçlara gönderilen dosya ve bağlantılar:</strong> yalnızca işlem için kullanılır; kalıcı arşiv oluşturulmaz. Siz “arşive kaydet”
    derseniz dosya kendi alanınızda saklanır.</li>
  <li><strong>Üçüncü taraf kayıtları:</strong> ilgili sağlayıcının kendi saklama politikasına da tabidir.</li>
</ul>


<h2>6/A. Hizmet Sağlayıcılar ve Yurt Dışına Aktarım</h2>
{% include hukuki-saglayicilar.html %}
<p>Sağlayıcı veya sunucu ülkesi değişirse bu tablo güncellenir, metnin sürümü yükseltilir ve üyelerden gerekli onaylar yeniden istenir.</p>


<h2>7. Mesajlaşma Modülünün Amacı, Hukuki Sebebi ve Yedekleme</h2>
<p>
  Sohbet/Mesajlar modülü; <strong>teknik destek, operasyonel iletişim, sorun çözümü
  ve yönetim–üye koordinasyonu</strong> amacıyla sunulur; genel amaçlı bir sosyal
  mesajlaşma hizmeti değildir. Mesajlar uçtan uca şifrelidir: içerik, sohbete erişimi olan
  taraflarca çözülebilecek şekilde tarayıcıda şifrelenir ve sunucuda yalnızca şifreli
  biçimde (okunamaz halde) tutulur.
</p>
<ul>
  <li><strong>Hukuki sebep:</strong> sistem güvenliğinin sağlanması ve olası
    uyuşmazlıkların çözümü bakımından veri sorumlusunun
    <strong>meşru menfaati (KVKK m.5/2-f)</strong> ile bir hakkın tesisi, kullanılması
    veya korunması için veri işlemenin zorunlu olması
    (<strong>KVKK m.5/2-e</strong>); hizmetin sunulması için gerektiği ölçüde sözleşmenin
    ifası (m.5/2-c).</li>
  <li><strong>Yedekleme:</strong> ilgili mesajlaşmalar; sistem güvenliği, uyuşmazlık
    çözümü ve periyodik <strong>sistem felaket yedeklemeleri</strong> sırasında
    <strong>şifreli/güvenli biçimde</strong> yedek kapsamına alınabilir. Yedekte mesaj
    içeriği şifreli kalır; yedeği alan kişi şifreli paketi çözemez.</li>
  <li><strong>Erişim:</strong> bir sohbete yalnızca o sohbetin tarafları ve hedef yönetici
    seçilmediyse yetkili yöneticiler/site sahibi erişebilir. Özel nitelikli kişisel veri
    ve gereksiz bilgi paylaşmamanızı öneririz.</li>
  <li><strong>Haklarınız:</strong> § 5'teki haklarınızı bu veriler bakımından da
    kullanabilirsiniz; silme talepleriniz yasal saklama yükümlülükleri ve haklı
    menfaatler saklı kalmak üzere değerlendirilir.</li>
</ul>


<h2 id="havastil">7/A. HavaStil Modülü (İsteğe Bağlı Hava Durumu ve Giyim Danışmanı)</h2>
<p>
  HavaStil; hava durumu verisini ve günlük <strong>CLO (giysi yalıtımı)</strong> hesabını kullanarak bugün ne giyilmesi
  gerektiği konusunda öneri sunan, <strong>yetkisi açılan üyelere özel ve isteğe bağlı</strong> bir modüldür. Amacı, hava ve giyim
  kararına yardımcı olmaktır; <strong>konum verisi toplamak amaç değildir</strong>. Aşağıdaki tüm konumla ilgili özellikler isteğe bağlıdır;
  hiçbirini kullanmadan, yalnızca şehir adı yazarak modülden yararlanabilirsiniz.
</p>
<ul>
  <li><strong>Cihaz konumu (isteğe bağlı):</strong> yalnızca “Bulunduğum yer”e dokunur ve tarayıcınıza izin verirseniz kullanılır.
    Koordinatlar tarayıcınızdan doğrudan hava durumu servisine (Open-Meteo) iletilir; bu sitenin sunucularında veya hesabınızda
    <strong>kaydedilmez</strong>.</li>
  <li><strong>Yer araması:</strong> yazdığınız metin, öneri listesi için Open-Meteo Geocoding servisine (ve yalnızca sokak/adres
    araması isterseniz OpenStreetMap Nominatim servisine) gönderilir; kaydedilmez.</li>
  <li><strong>Kayıtlı konumlar (isteğe bağlı):</strong> ⭐ ile kaydettiğiniz konumlar, ilk kullanımda sorulan
    <strong>“tüm cihazlarımda eşitle”</strong> seçeneğini <em>kendiniz onaylarsanız</em> hesabınıza bağlı olarak saklanır (onaylamazsanız
    yalnızca cihazınızın yerel depolamasında kalır). Saklanan veriler: konum adı, simge, il/ilçe/ülke adı, tarafınızdan kaydedilen noktanın
    koordinatı ve tercihleriniz. Anlık cihaz konumunuz ve arama metinleriniz hiçbir zaman saklanmaz. Dilediğiniz an Ayarlar’dan eşitlemeyi kapatıp bu
    verileri sildirebilirsiniz; hesabınız silindiğinde de silinir. <em>Hukuki sebep: açık rızanız (KVKK m.5/1).</em></li>
  <li><strong>Haber doğrulama (isteğe bağlı):</strong> bugünü ilgilendiren hava uyarıları için herkese aynı haber havuzu çekilir;
    konumunuz sunucuya gönderilmez, eşleştirme cihazınızda yapılır.</li>
  <li><strong>Yapay zekâ yorumu (isteğe bağlı, varsayılan kapalı):</strong> açarsanız yalnızca sıcaklık/rüzgâr gibi sayılar, kıyafet bilgisi ve
    varsa bir haber başlığı hizmet sağlayıcıya (Groq) aktarılır; konumunuz ve kimliğiniz aktarılmaz. Bu aktarım yurt dışındaki bir
    hizmet sağlayıcıya yapılır ve yalnızca bu seçeneği açtığınızda gerçekleşir.</li>
  <li><strong>Bildirim saatleri:</strong> belirlediğiniz uyarı saatleri yalnızca cihazınızda tutulur.</li>
</ul>

<h2>8. İletişim Formları ve İletişim Talepleri</h2>
<p>
  Sitede yer alan iletişim formu veya harici form servisleri (örn. Google Formlar) üzerinden tarafıma ilettiğiniz ad, soyad, e-posta adresi ve mesaj içeriği verileriniz; ilettiğiniz talep, soru ve önerilerin değerlendirilmesi, tarafınıza geri dönüş yapılması ve iletişim süreçlerinin yürütülmesi amacıyla, KVKK m.5/2-c (<em>"bir sözleşmenin kurulması veya ifası"</em>) ve m.5/2-f (<em>"veri sorumlusunun meşru menfaati"</em>) hukuki sebeplerine dayanarak işlenir.
</p>
<ul>
  <li><strong>Ticari Elektronik İleti ve Bülten Onayı (İsteğe Bağlı):</strong> İletişim formunda yer alan pazarlama onay kutusunu kendi isteğinizle işaretlemeniz halinde (açık rıza - KVKK m.5/1); e-posta adresiniz tarafınıza yeni gelişmeler, e-bülten, duyuru ve bilgilendirmeler gönderilmesi amacıyla işlenebilir. Bu izin, formu doldurmanın zorunlu bir şartı değildir. Pazarlama izninizi, gelen iletilerdeki ayrılma bağlantısını kullanarak veya tarafımızla iletişime geçerek dilediğiniz zaman geri alabilirsiniz.</li>
  <li><strong>Saklama Süresi:</strong> İletişim formu üzerinden gelen mesajlar ve yanıt verileri talebiniz üzerine silinir. Pazarlama/bülten onayınız ise siz izninizi geri çekene kadar saklanır.</li>
</ul>

<h2 id="yurt-disi-kullanici">8/A. Türkiye Dışındaki Kullanıcılar (AB/AEA, Birleşik Krallık ve diğerleri)</h2>
<p>GDPR ya da benzeri bir yasanın size uygulandığı durumlarda, § 5'teki haklara ek olarak; verilerinize <strong>erişme</strong>, düzeltme, silme,
  <strong>işlemeyi kısıtlama</strong>, <strong>veri taşınabilirliği</strong> (Yedekleme &amp; Verilerim’den indirebilirsiniz), meşru menfaate dayalı
  işlemeye <strong>itiraz etme</strong>, verdiğiniz rızayı her an geri çekme ve yaşadığınız ülkenin veri koruma otoritesine <strong>şikâyet</strong>
  haklarınız vardır. Başvurular en geç 30 gün içinde yanıtlanır. Verileriniz satılmaz ya da davranışsal reklam için "paylaşılmaz";
  reklam çerezleri yalnızca onay verirseniz çalışır.</p>

<h2>9. Başvuru Usulü ve Kurul'a Şikâyet</h2>
<p>
  KVKK m.11 kapsamındaki taleplerinizi
  <a href="{{ '/kurumsal/iletisim.html' | relative_url }}">iletişim sayfası</a>
  üzerinden iletebilirsiniz. Başvurunuz, talebin niteliğine göre en kısa
  sürede ve en geç <strong>30 gün</strong> içinde sonuçlandırılır. Başvurunuza
  verilen yanıtı yetersiz bulursanız ya da süresinde yanıt alamazsanız,
  KVKK m.14 uyarınca
  <a href="https://www.kvkk.gov.tr" target="_blank" rel="noopener noreferrer">Kişisel Verileri Koruma Kurulu</a>'na
  şikâyette bulunma hakkınız saklıdır.
</p>


<h2>Diğer Metinler</h2>
<p>
  <a href="{{ '/kurumsal/acik-riza-metni.html' | relative_url }}">Açık Rıza Metni</a> ·
  <a href="{{ '/kurumsal/gizlilik-politikasi.html' | relative_url }}">Gizlilik ve Çerez Politikası</a> ·
  <a href="{{ '/kurumsal/kullanim-kosullari.html' | relative_url }}">Kullanım Koşulları</a> ·
  <a href="{{ '/kurumsal/iletisim.html' | relative_url }}">İletişim</a>
</p>


<h2>Hesap Silme ve Veri Saklama Özeti</h2>
{% include veri-isleme-karti.html kimlik="kvkk" %}
<p><a href="{{ '/hesap/veri-silme.html' | relative_url }}">Hesabımı / verilerimi şimdi sil →</a></p>
</div>

<script type="module" src="{{ '/assets/js/kurumsal/hukuki-surum.js' | relative_url }}"></script>
</div>
<link rel="stylesheet" href="{{ '/assets/css/hukuki.css' | relative_url }}">
<script type="module" src="{{ '/assets/js/hukuki/sayfa.js' | relative_url }}"></script>
