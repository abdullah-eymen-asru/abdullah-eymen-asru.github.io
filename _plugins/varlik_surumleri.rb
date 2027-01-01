# Dağıtım sonrası "eski JS + yeni JS" karışmasını kalıcı olarak önler.
#
# SORUN: GitHub Pages dosyaları 10 dk tarayıcıda tutturur; Safari bu süre içinde eski bir modülü yeni modülle birlikte
# çalıştırabiliyor ("Importing binding name ... is not found", sekmelerin yanlış içerik göstermesi vb.).
# ÇÖZÜM: her JS/CSS adresine İÇERİK ÖZETİ eklenir (?v=abc123). Dosya değişirse adresi de değişir; değişmeyen dosya
# önbellekten gelmeye devam eder. ES modül içe aktarımları (import "./x.js") tek tek yeniden yazılmaz; sayfaya bir
# "import map" eklenir. CSP özeti csp_hash_enjekte.rb (priority :low) tarafından bundan SONRA hesaplanır.
require "digest"
require "json"

module VarlikSurumleri
  def self.ozetler(dest)
    Dir.glob(File.join(dest, "assets", "**", "*.{js,mjs,css}")).each_with_object({}) do |yol, h|
      h[yol.delete_prefix(dest)] = Digest::SHA256.file(yol).hexdigest[0, 10]
    end
  end

  # PANEL HIZI: modüller birbirini zincirleme içe aktardığı için tarayıcı her kademeyi ayrı gidiş-dönüşle öğreniyordu.
  # Sayfanın modül betiklerinin STATİK bağımlılıkları derlemede hesaplanıp "modulepreload" olarak eklenir; hepsi aynı anda iner.
  ICE_AKTARIM = /^[ \t]*(?:import|export)\s+(?:[\w*{}\s,$]+?\s+from\s+)?["'](\.{1,2}\/[^"'?#]+|\/assets\/[^"'?#]+)["']/.freeze

  def self.bagimliliklar(dest, giris, onbellek)
    gorulen = { giris => true }
    sira = [giris]
    until sira.empty?
      yol = sira.shift
      liste = onbellek[yol] ||= begin
        metin = File.read(File.join(dest, yol), encoding: "UTF-8").gsub(%r{^[ \t]*/\*.*?\*/}m, "")
        metin.scan(ICE_AKTARIM).map { |(i)| i.start_with?("/") ? i : File.expand_path(i, File.dirname(yol)) }
      end
      liste.each do |alt|
        next if gorulen[alt] || !File.file?(File.join(dest, alt))
        gorulen[alt] = true
        sira << alt
      end
    end
    gorulen.keys - [giris]
  end

  def self.onyukle(html, dest, ozet, taban, onbellek)
    return html if html.include?('rel="modulepreload" data-ov')
    girisler = html.scan(/<script\b[^>]*type="module"[^>]*\bsrc="#{Regexp.escape(taban)}(\/assets\/[^"?#]+\.m?js)/).flatten
    yollar = girisler.select { |g| File.file?(File.join(dest, g)) }.flat_map { |g| bagimliliklar(dest, g, onbellek) }.uniq - girisler
    harita_sonu = html.index("</script>", html.index('type="importmap"') || html.length)
    return html if yollar.empty? || !harita_sonu
    etiketler = yollar.map { |y| "\n  <link rel=\"modulepreload\" data-ov href=\"#{taban}#{y}?v=#{ozet[y]}\">" }.join
    html.dup.insert(harita_sonu + "</script>".length, etiketler)
  end

  def self.isle(html, ozet, taban, harita)
    # <script src> ve <link href> içindeki yerel varlıklar
    html = html.gsub(/((?:<script|<link)\b[^>]*?\b(?:src|href)=")#{Regexp.escape(taban)}(\/assets\/[^"?#]+\.(?:m?js|css))(?:\?v=[^"#]*)?"/) do
      on, yol = Regexp.last_match(1), Regexp.last_match(2)
      ozet[yol] ? "#{on}#{taban}#{yol}?v=#{ozet[yol]}\"" : Regexp.last_match(0)
    end
    return html if html.include?('type="importmap"')
    # Harita, ilk <script>'ten önce gelmeli (CSP meta etiketinden sonra).
    i = html.index(/<script\b/i)
    return html unless i && html[0...i].include?("<head")
    html.dup.insert(i, "<script type=\"importmap\">#{harita}</script>\n  ")
  end
end

Jekyll::Hooks.register :site, :post_write, priority: :normal do |site|
  dest = site.dest
  taban = site.config["baseurl"].to_s.chomp("/")
  ozet = VarlikSurumleri.ozetler(dest)
  imports = ozet.keys.grep(/\.m?js\z/).reject { |y| y.include?("/vendor/") }.sort
    .to_h { |y| ["#{taban}#{y}", "#{taban}#{y}?v=#{ozet[y]}"] }
  harita = JSON.generate("imports" => imports)
  onbellek = {}
  Dir.glob(File.join(dest, "**", "*.html")).each do |f|
    eski = File.read(f, encoding: "UTF-8")
    next unless eski.include?("/assets/")
    yeni = VarlikSurumleri.onyukle(VarlikSurumleri.isle(eski, ozet, taban, harita), dest, ozet, taban, onbellek)
    File.write(f, yeni, encoding: "UTF-8") if yeni != eski
  end
  Jekyll.logger.info "Varlık sürümleri:", "#{ozet.size} dosya özetlendi"
end
