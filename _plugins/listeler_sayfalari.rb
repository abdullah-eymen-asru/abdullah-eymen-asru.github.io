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
    HARIC = %w[id title url state _not _adres].freeze

    def generate(site)
      api = site.config["cloudflare_worker_url"].to_s
      return if api.empty?
      veri = indir("#{api}?project=hepsi")
      AD.each_key do |konu|
        bolum = veri[konu] || {}
        kayitlar = Array(bolum["items"])
        kayitlar.each { |k| site.pages << sayfa(site, konu, k, Array(bolum["fieldOrder"])) }
        yonlendirmeler(site, konu, kayitlar, bolum["eskiAdresler"] || {})
      end
    rescue StandardError => e
      Jekyll.logger.warn "Listeler:", "kayıt sayfaları üretilemedi (#{e.class}: #{e.message})"
    end

    private

    # API'nin verdiği adres yalnızca beklenen biçimdeyse kullanılır (dosya yolu olarak da yazıldığı için).
    def adres_of(konu, k)
      a = k["_adres"].to_s
      a.match?(%r{\A/icerik/(izlediklerim|okuduklarim)/[a-z0-9-]+/\z}) ? a : "/kayit/#{konu}/#{k['id'].to_i}/"
    end

    # Numaralı eski adres ve adı değişen kayıtların eski adresleri, güncel adrese yönlendirilir.
    def yonlendirmeler(site, konu, kayitlar, eski)
      hedefler = kayitlar.to_h { |k| [k["id"].to_i, k] }
      kok = konu == "izleme" ? "/icerik/izlediklerim/" : "/icerik/okuduklarim/"
      kaynaklar = kayitlar.map { |k| ["/kayit/#{konu}/#{k['id'].to_i}/", k] }
      eski.each { |parca, no| kaynaklar << ["#{kok}#{parca}/", hedefler[no.to_i]] if parca.match?(/\A[a-z0-9-]+\z/) && hedefler[no.to_i] }
      kaynaklar.each do |yol, k|
        hedef = adres_of(konu, k)
        next if hedef == yol
        s = Jekyll::PageWithoutAFile.new(site, site.source, yol, "index.html")
        s.data.merge!("layout" => nil, "sitemap" => false, "render_with_liquid" => false)
        goreli = h("#{site.config['baseurl']}#{hedef}")
        tam = h("#{site.config['url']}#{site.config['baseurl']}#{hedef}")
        s.content = <<~HTML
          <!doctype html>
          <html lang="tr"><head><meta charset="utf-8">
          <meta http-equiv="refresh" content="0; url=#{goreli}">
          <link rel="canonical" href="#{tam}">
          <title>#{h(k['title'])}</title></head>
          <body><p><a href="#{goreli}">#{h(k['title'])}</a> sayfasına yönlendiriliyorsun…</p></body></html>
        HTML
        site.pages << s
      end
    end

    def indir(adres)
      u = URI(adres)
      r = Net::HTTP.start(u.host, u.port, use_ssl: u.scheme == "https", open_timeout: 10, read_timeout: 20) { |h| h.get(u.request_uri) }
      raise "HTTP #{r.code}" unless r.is_a?(Net::HTTPSuccess)
      JSON.parse(r.body.force_encoding("UTF-8"))
    end

    def h(metin) = CGI.escapeHTML(metin.to_s)

    R2_WORKER = "https://r2-arsiv-worker.aeymena.workers.dev"
    ADRES = '(?:https?:\/\/[^\s)]+|\/m\/[a-z0-9][a-z0-9-]*\/[A-Za-z0-9][A-Za-z0-9._-]*)'
    SATIR_ICI = Regexp.new('(!\[[^\]\n]*\]\(' + ADRES + '\)|\[\^\d+\]|\[[^\]\n]+\]\(' + ADRES + '\)|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|`[^`\n]+`)')
    GORSEL = Regexp.new('\A!\[([^\]\n]*)\]\((' + ADRES + ')\)\z')
    BAGLANTI = Regexp.new('\A\[([^\]\n]+)\]\((' + ADRES + ')\)\z')

    def tam_adres(u) = u.start_with?("/m/") ? R2_WORKER + u : u

    def satir_ici(metin)
      metin.split(SATIR_ICI).map do |p|
        if (m = p.match(GORSEL)) then %(<img src="#{h(tam_adres(m[2]))}" alt="#{h(m[1])}" loading="lazy" referrerpolicy="no-referrer">)
        elsif (m = p.match(/\A\[\^(\d+)\]\z/)) then %(<sup class="md-dipnot">#{m[1]}</sup>)
        elsif (m = p.match(BAGLANTI)) then %(<a href="#{h(tam_adres(m[2]))}" rel="noopener nofollow">#{satir_ici(m[1])}</a>)
        elsif (m = p.match(/\A\*\*([^*]+)\*\*\z/)) then "<strong>#{satir_ici(m[1])}</strong>"
        elsif (m = p.match(/\A~~([^~]+)~~\z/)) then "<del>#{satir_ici(m[1])}</del>"
        elsif (m = p.match(/\A`([^`]+)`\z/)) then "<code>#{h(m[1])}</code>"
        elsif (m = p.match(/\A\*([^*]+)\*\z/)) then "<em>#{satir_ici(m[1])}</em>"
        else h(p)
        end
      end.join
    end

    def hucreler(s) = s.strip.sub(/\A\|/, "").sub(/\|\z/, "").split("|", -1).map(&:strip)

    def bicimle(metin)
      html = +""
      tur = nil
      dipnotlar = []
      kapat = lambda do
        html << { p: "</p>", ul: "</ul>", gorev: "</ul>", ol: "</ol>", alinti: "</blockquote>" }.fetch(tur, "")
        tur = nil
      end
      ac = lambda do |yeni, etiket|
        next false if tur == yeni
        kapat.call
        tur = yeni
        html << "<#{etiket}>"
        true
      end
      satirlar = metin.to_s.gsub(/\r\n?/, "\n").split("\n")
      ayrac = /\A\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*\z/
      i = 0
      while i < satirlar.length
        s = satirlar[i]
        if s =~ /\A\s*```/
          kod = []
          i += 1
          while i < satirlar.length && satirlar[i] !~ /\A\s*```/
            kod << satirlar[i]
            i += 1
          end
          kapat.call
          html << "<pre><code>#{h(kod.join("\n"))}</code></pre>"
        elsif s.strip.empty? then kapat.call
        elsif (m = s.match(/\A\[\^(\d+)\]:\s*(.*)\z/)) then kapat.call; dipnotlar << [m[1], m[2]]
        elsif s.include?("|") && satirlar[i + 1].to_s.include?("|") && satirlar[i + 1].to_s =~ ayrac
          kapat.call
          html << '<div class="md-tablo"><table><thead><tr>' << hucreler(s).map { |c| "<th>#{satir_ici(c)}</th>" }.join << "</tr></thead><tbody>"
          i += 2
          while i < satirlar.length && satirlar[i].include?("|")
            html << "<tr>" << hucreler(satirlar[i]).map { |c| "<td>#{satir_ici(c)}</td>" }.join << "</tr>"
            i += 1
          end
          html << "</tbody></table></div>"
          i -= 1
        elsif (m = s.match(/\A(\#{1,4})\s+(.*)\z/))
          n = [2, m[1].length].max
          kapat.call
          html << "<h#{n}>#{satir_ici(m[2])}</h#{n}>"
        elsif s =~ /\A\s*---+\s*\z/ then kapat.call; html << "<hr>"
        elsif (m = s.match(/\A\s*[-*]\s+\[([ xX])\]\s+(.*)\z/))
          ac.call(:gorev, 'ul class="md-gorev"')
          html << %(<li><input type="checkbox" disabled#{" checked" if m[1] != " "}> #{satir_ici(m[2])}</li>)
        elsif (m = s.match(/\A\s*[-*]\s+(.*)\z/)) then ac.call(:ul, "ul"); html << "<li>#{satir_ici(m[1])}</li>"
        elsif (m = s.match(/\A\s*\d+[.)]\s+(.*)\z/)) then ac.call(:ol, "ol"); html << "<li>#{satir_ici(m[1])}</li>"
        elsif (m = s.match(/\A>\s?(.*)\z/)) then html << "<br>" unless ac.call(:alinti, "blockquote"); html << satir_ici(m[1])
        else html << "<br>" unless ac.call(:p, "p"); html << satir_ici(s)
        end
        i += 1
      end
      kapat.call
      unless dipnotlar.empty?
        html << '<hr><ol class="md-dipnotlar">' << dipnotlar.map { |no, t| %(<li value="#{no.to_i}">#{satir_ici(t)}</li>) }.join << "</ol>"
      end
      html
    end

    def tarih(v) = v =~ /\A\d{4}-\d{2}-\d{2}\z/ ? v.split("-").reverse.join(".") : v

    def sayfa(site, konu, k, sira)
      anahtar = "/kayit/#{konu}/#{k['id'].to_i}/"   # yorum anahtarı ada bağlı değildir: ad değişince yorumlar kalır
      s = Jekyll::PageWithoutAFile.new(site, site.source, adres_of(konu, k), "index.html")
      sutunlar = sira.reject { |a| HARIC.include?(a) }
      alanlar = sutunlar.reject { |a| k[a].to_s.strip.empty? }
      ozet = k["_not"].to_s.gsub(/!\[[^\]]*\]\([^)]*\)|\]\([^)]*\)/, "").gsub(/[#*>`~|\[\]^]/, "").gsub(/\s+/, " ").strip
      ozet = alanlar.map { |a| "#{a}: #{k[a]}" }.join(" · ") if ozet.empty?
      s.data.merge!("layout" => "default", "title" => k["title"].to_s, "summary" => ozet[0, 160], "render_with_liquid" => false)
      bilgi = sutunlar.map do |a|   # boş sütun da görünür
        k[a].to_s.strip.empty? ? "<div><dt>#{h(a)}</dt><dd class=\"bos-deger\">—</dd></div>" : "<div><dt>#{h(a)}</dt><dd>#{h(tarih(k[a].to_s))}</dd></div>"
      end.join
      not_html = k["_not"].to_s.empty? ? '<p class="muted">Bu kayıt için henüz bir açıklama yazılmadı.</p>' : bicimle(k["_not"])
      liste = konu == "izleme" ? "izlediklerim" : "okuduklarim"
      taban = site.config["baseurl"].to_s
      s.content = <<~HTML
        <link rel="stylesheet" href="#{taban}/assets/css/listeler-kayit.css">
        <link rel="stylesheet" href="#{taban}/assets/css/yorumlar.css">
        <article class="kayit-sayfa" id="kayit-kok" data-konu="#{konu}" data-no="#{k['id'].to_i}">
          <a class="kayit-geri" href="#{taban}/icerik/#{liste}.html">← #{AD[konu]}</a>
          <h1>#{h(k['title'])}</h1>
          <dl class="kayit-bilgi">#{bilgi}</dl>
          <div class="kayit-aciklama">#{not_html}</div>
        </article>
        <div class="comments-section" id="yorumlar-kok" data-anahtar="#{anahtar}"><h2>Yorumlar</h2></div>
        <script type="module" src="#{taban}/assets/js/listeler/kayit.js"></script>
      HTML
      s
    end
  end
end
