<div align="center">

# 🌐 Abdullah Eymen Asru — Kişisel Web Sitesi

**Jekyll · Ruby · Cloudflare · Supabase · API Entegrasyonları**

<p>
  <img src="https://img.shields.io/badge/Jekyll-4.4-CC0000?style=for-the-badge&logo=jekyll&logoColor=white" alt="Jekyll">
  <img src="https://img.shields.io/badge/Ruby-CC342D?style=for-the-badge&logo=ruby&logoColor=white" alt="Ruby">
  <img src="https://img.shields.io/badge/GitHub%20Pages-222222?style=for-the-badge&logo=github&logoColor=white" alt="GitHub Pages">
  <img src="https://img.shields.io/badge/Cloudflare%20Pages-F38020?style=for-the-badge&logo=cloudflare&logoColor=white" alt="Cloudflare Pages">
  <img src="https://img.shields.io/badge/Cloudflare%20Workers-F38020?style=for-the-badge&logo=cloudflare&logoColor=white" alt="Cloudflare Workers">
  <img src="https://img.shields.io/badge/Cloudflare%20R2-F38020?style=for-the-badge&logo=cloudflare&logoColor=white" alt="Cloudflare R2">
</p>

<p>
  <img src="https://img.shields.io/badge/Cloudflare%20Turnstile-F38020?style=for-the-badge&logo=cloudflare&logoColor=white" alt="Cloudflare Turnstile">
  <img src="https://img.shields.io/badge/Supabase-3FCF8E?style=for-the-badge&logo=supabase&logoColor=white" alt="Supabase">
  <img src="https://img.shields.io/badge/Render-46E3B7?style=for-the-badge&logo=render&logoColor=black" alt="Render">
</p>

<p>
  <img src="https://img.shields.io/badge/Open--Meteo-00AEEF?style=for-the-badge" alt="Open Meteo">
  <img src="https://img.shields.io/badge/RainViewer-4169E1?style=for-the-badge" alt="RainViewer">
  <img src="https://img.shields.io/badge/METAR- Aviation%20Weather-005288?style=for-the-badge" alt="METAR">
  <img src="https://img.shields.io/badge/OpenAQ-Air%20Quality-00AEEF?style=for-the-badge" alt="OpenAQ">
  <img src="https://img.shields.io/badge/MGM.gov.tr-Meteoroloji-1565C0?style=for-the-badge" alt="MGM">
  <img src="https://img.shields.io/badge/Copernicus-Earth%20Observation-003399?style=for-the-badge" alt="Copernicus">
</p>

<p>
  <img src="https://img.shields.io/badge/Groq%20API-F55036?style=for-the-badge&logo=groq&logoColor=white" alt="Groq API">
  <img src="https://img.shields.io/badge/Gemini%20API-4285F4?style=for-the-badge&logo=google&logoColor=white" alt="Gemini API">
</p>

<p>
  <img src="https://img.shields.io/badge/GitHub%20Actions-2088FF?style=for-the-badge&logo=githubactions&logoColor=white" alt="GitHub Actions">
  <img src="https://img.shields.io/badge/AI%20Assisted-8A2BE2?style=for-the-badge&logo=openai&logoColor=white" alt="AI Assisted">
</p>

</div>

---

> 🤖 **Not:** Bu projenin kodu büyük ölçüde **yapay zeka** yardımıyla üretilmiş/geliştirilmiştir. Mimari kararlar ve yapılandırma insan gözetiminde yapılsa da, kaynak kodun tamamını kullanmadan/gözden geçirmeden production ortamına almanız önerilmez.

> 📌 Aşağıdaki dört bölüm artık ayrı sekme dosyaları halinde — sekme adına tıklayınca ilgili rehbere geçersin (GitHub üzerinde gerçek/canlı sekme desteği olmadığı için bu, dosya bağlantılarıyla simüle edilen bir sekme şeridi).

| [📖 Site Rehberi](rehber/01-site-rehberi.md) | [🔐 Supabase Sistemi](rehber/02-supabase-sistemi.md) | [🍴 Fork Kurulumu](rehber/03-fork-kurulumu.md) | [☁️ Cloudflare Secret & Ayarlar](rehber/04-cloudflare-secretlar.md) |
|---|---|---|---|
| Hangi dosya ne işe yarar, neyi nerede değiştiririm? Tema, yorumlar, izlediklerim/okuduklarım tablosu, hesabım menüsü ve güvenlik notları da bu sekmede. | Supabase kurulum adımları, RLS, sorun giderme, e-posta/2FA/dosya paylaşımı akışları, yetki kuralları. | Bu depoyu fork edip kendi sitene uyarlamak istersen atman gereken adımlar. | Hangi Cloudflare Worker'a hangi secret/değişken girilir, değer nereden bulunur; Pages build ve `LANG` ayarları. |

> 🧰 Ek rehberler: [🔄 Dönüştürücü & Belge Düzenleyici](rehber/05-donusturucu.md) · [📑 Belge Tarayıcı & Sıkıştırma](rehber/06-belge-tarayici.md) · [🌦️ HavaStil](rehber/07-havastil.md) · [🧭 Gündem 360](rehber/11-gundem-360.md) · [🚀 Bu güncellemeyi yayımlama](rehber/13-yayimlama-listesi.md)

## Bu depo hakkında kısa özet

- **Jekyll** ile üretilen, **Cloudflare Pages** ve **GitHub Pages**'te aynı anda barınabilen kişisel bir site.
- Blog, akademik projeler, izlediklerim/okuduklarım (Cloudflare Worker + D1; bkz. rehber/05-d1-gecisi.md), iletişim formu ve **Supabase tabanlı** üyelik/panel/admin sistemi içerir.
- Detaylı dokümantasyon uzun olduğu için üstteki sekmelere (4 ana + 2 ek rehber, `rehber/` klasörü) bölündü — bu sayede README kısa kalıyor, her konu kendi dosyasında.

---
