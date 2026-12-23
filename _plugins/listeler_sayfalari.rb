# frozen_string_literal: true
# Her İzlediklerim/Okuduklarım kaydına kendi STATİK sayfasını üretir (/kayit/<konu>/<no>/): arama motorları içeriği JavaScript'siz görür,
# jekyll-sitemap adresleri kendiliğinden ekler. Veri derleme anında herkese açık API'den okunur; API'ye ulaşılamazsa derleme BOZULMAZ
# (yeni/eksik sayfaları 404.html + assets/js/listeler/kayit.js gösterir). Güncel kalması için Pages iş akışı günde birkaç kez derler.
require "net/http"
require "json"
require "cgi"

module AsruListeler
  class Uretici < Jekyll::Generator
    safe true
    priority :low   # jekyll-sitemap'ten (:lowest) önce

    AD = { "izleme" => "İzlediklerim", "okuma" => "Okuduklarım" }.freeze
    HARIC = %w[id title url state _not].freeze

    def generate(site)
      api = site.config["cloudflare_worker_url"].to_s
      return if api.empty?
      veri = indir("#{api}?project=hepsi")
      AD.each_key do |konu|
        bolum = veri[konu] || {}
        Array(bolum["items"]).each { |k| site.pages << sayfa(site, konu, k, Array(bolum["fieldOrder"])) }
      end
    rescue StandardError => e
      Jekyll.logger.warn "Listeler:", "kayıt sayfaları üretilemedi (#{e.class}: #{e.message})"
    end

    private

    def indir(adres)
      u = URI(adres)
      r = Net::HTTP.start(u.host, u.port, use_ssl: u.scheme == "https", open_timeout: 10, read_timeout: 20) { |h| h.get(u.request_uri) }
      raise "HTTP #{r.code}" unless r.is_a?(Net::HTTPSuccess)
      JSON.parse(r.body.force_encoding("UTF-8"))
    end

    def h(metin) = CGI.escapeHTML(metin.to_s)

    def satir_ici(metin)
      metin.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/).map do |p|
        if p =~ /\A\*\*([^*]+)\*\*\z/ then "<strong>#{h(Regexp.last_match(1))}</strong>"
        elsif p =~ /\A`([^`]+)`\z/ then "<code>#{h(Regexp.last_match(1))}</code>"
        elsif p =~ /\A\*([^*]+)\*\z/ then "<em>#{h(Regexp.last_match(1))}</em>"
        elsif p =~ /\A\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)\z/ then %(<a href="#{h(Regexp.last_match(2))}" rel="noopener nofollow">#{h(Regexp.last_match(1))}</a>)
        else h(p)
        end
      end.join
    end

    def bicimle(metin)
      html = +""
      tur = nil
      kapat = lambda do
        html << { p: "</p>", ul: "</ul>", ol: "</ol>", alinti: "</blockquote>" }.fetch(tur, "")
        tur = nil
      end
      ac = lambda do |yeni, etiket|
        next false if tur == yeni
        kapat.call
        tur = yeni
        html << "<#{etiket}>"
        true
      end
      metin.to_s.gsub(/\r\n?/, "\n").split("\n").each do |s|
        if s.strip.empty? then kapat.call
        elsif s =~ /\A(\#{1,3})\s+(.*)\z/
          n = Regexp.last_match(1).length + 1
          icerik = Regexp.last_match(2)
          kapat.call
          html << "<h#{n}>#{satir_ici(icerik)}</h#{n}>"
        elsif s =~ /\A\s*---+\s*\z/ then kapat.call; html << "<hr>"
        elsif s =~ /\A\s*[-*]\s+(.*)\z/ then x = Regexp.last_match(1); ac.call(:ul, "ul"); html << "<li>#{satir_ici(x)}</li>"
        elsif s =~ /\A\s*\d+[.)]\s+(.*)\z/ then x = Regexp.last_match(1); ac.call(:ol, "ol"); html << "<li>#{satir_ici(x)}</li>"
        elsif s =~ /\A>\s?(.*)\z/ then x = Regexp.last_match(1); html << "<br>" unless ac.call(:alinti, "blockquote"); html << satir_ici(x)
        else html << "<br>" unless ac.call(:p, "p"); html << satir_ici(s)
        end
      end
      kapat.call
      html
    end

    def tarih(v) = v =~ /\A\d{4}-\d{2}-\d{2}\z/ ? v.split("-").reverse.join(".") : v

    def sayfa(site, konu, k, sira)
      yol = "/kayit/#{konu}/#{k['id'].to_i}/"
      s = Jekyll::PageWithoutAFile.new(site, site.source, yol, "index.html")
      alanlar = sira.reject { |a| HARIC.include?(a) || k[a].to_s.empty? }
      ozet = k["_not"].to_s.gsub(/[#*>`\[\]]/, "").gsub(/\s+/, " ").strip
      ozet = alanlar.map { |a| "#{a}: #{k[a]}" }.join(" · ") if ozet.empty?
      s.data.merge!("layout" => "default", "title" => k["title"].to_s, "summary" => ozet[0, 160], "render_with_liquid" => false)
      bilgi = alanlar.map { |a| "<div><dt>#{h(a)}</dt><dd>#{h(tarih(k[a].to_s))}</dd></div>" }.join
      not_html = k["_not"].to_s.empty? ? '<p class="muted">Bu kayıt için henüz bir açıklama yazılmadı.</p>' : bicimle(k["_not"])
      liste = konu == "izleme" ? "izlediklerim" : "okuduklarim"
      taban = site.config["baseurl"].to_s
      s.content = <<~HTML
        <link rel="stylesheet" href="#{taban}/assets/css/listeler-kayit.css">
        <link rel="stylesheet" href="#{taban}/assets/css/yorumlar.css">
        <article class="kayit-sayfa" id="kayit-kok">
          <a class="kayit-geri" href="#{taban}/icerik/#{liste}.html">← #{AD[konu]}</a>
          <h1>#{h(k['title'])}</h1>
          <dl class="kayit-bilgi">#{bilgi}</dl>
          <div class="kayit-aciklama">#{not_html}</div>
        </article>
        <div class="comments-section" id="yorumlar-kok" data-anahtar="#{yol}"><h2>Yorumlar</h2></div>
        <script type="module" src="#{taban}/assets/js/listeler/kayit.js"></script>
      HTML
      s
    end
  end
end
