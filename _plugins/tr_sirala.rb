# frozen_string_literal: true
# _plugins/tr_sirala.rb — Liquid süzgeci: Türkçe/İngilizce uyumlu ALFABETİK sıralama.
# Liquid'in yerleşik `sort` süzgeci ASCII sırasıyla çalışır (Ç, Ğ, İ, Ö, Ş, Ü yanlış yere düşer). Bu süzgeç
#   {% assign sirali = site.data.sosyal.social | tr_hash_sirala: "label" %}   → [[anahtar, değer], ...]
# biçiminde, değerdeki "label" alanına (alan boşsa değerin kendisine) göre sıralanmış çiftler döndürür.
# Alfabe: 0-9, a b c ç d e f g ğ h ı i j k l m n o ö p q r s ş t u ü v w x y z  (İngilizce q/w/x dahil → TR+EN uyumlu).
module Jekyll
  module TrSirala
    ALFABE = "0123456789abcçdefgğhıijklmnoöpqrsştuüvwxyz".chars.each_with_index.to_h.freeze

    def self.anahtar(metin)
      metin.to_s.strip.tr("Iİ", "ıi").downcase.chars.map do |c|
        ALFABE[c] || (c.match?(/[[:alpha:]]/) ? ALFABE.size + c.ord : -1) # harf olmayanlar (boşluk, noktalama) en başa
      end
    end

    def tr_hash_sirala(girdi, alan = nil)
      return [] if girdi.nil?
      cift = girdi.respond_to?(:to_a) ? girdi.to_a : []
      cift.sort_by do |k, v|
        deger = if alan && !alan.to_s.empty? && v.respond_to?(:[]) && !v.is_a?(String) then v[alan] else v end
        deger = k if deger.nil? || deger.to_s.strip.empty?
        [TrSirala.anahtar(deger), k.to_s]
      end
    end
  end
end
Liquid::Template.register_filter(Jekyll::TrSirala)
