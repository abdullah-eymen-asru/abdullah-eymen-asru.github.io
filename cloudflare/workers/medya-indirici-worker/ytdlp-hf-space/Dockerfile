# Medya çözümleyici (yt-dlp + ffmpeg + deno) + Belge dönüştürücü (LibreOffice) — açık kaynak.
# Çalışır: Render.com (ücretsiz Docker Web Service) ya da Hugging Face Space (SDK: Docker). Bulutta derlenir; bilgisayarına Docker kurmana gerek yok.
FROM python:3.12-slim
RUN apt-get update && apt-get upgrade -y --no-install-recommends && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl unzip ghostscript libopenjp2-7 imagemagick libheif1 \
      libreoffice-writer libreoffice-calc libreoffice-impress \
      fonts-crosextra-carlito fonts-crosextra-caladea fonts-liberation fonts-dejavu fonts-noto-core \
    && rm -rf /var/lib/apt/lists/*
# YouTube için yt-dlp'nin JavaScript çalışma zamanı (deno) gerekir; yoksa YouTube indirmeleri sessizce başarısız olur.
ENV DENO_INSTALL=/usr/local
RUN curl -fsSL https://deno.land/install.sh | sh -s -- -y && deno --version
# Güvenlik (Render "Ruby2Shell" duyurusu, GHSA-34m4-m9fh-gqp5): bu imaj Ruby İÇERMEZ ve içermemelidir. Yanlışlıkla Ruby gelirse (ör. apt bağımlılığı) derleme DURUR;
# böylece Ruby yamasız (4.0.10 / 3.4.13 / 3.3.14 öncesi) bir sürümle sessizce yayına girmez.
RUN if command -v ruby >/dev/null 2>&1 || command -v irb >/dev/null 2>&1; then echo "HATA: imajda Ruby bulundu; kaldırın ya da yamalı sürüme geçin." >&2; exit 1; fi
RUN useradd -m -u 1000 kullanici
USER kullanici
WORKDIR /home/kullanici/uygulama
COPY --chown=kullanici requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY --chown=kullanici app.py meta_derin.py ./
# Render'da ortam değişkeni PORT verilir (kendi komutunu yazarsan --port 7860 + PORT=7860 değişkeni); Hugging Face'te 7860.
ENV PORT=7860
EXPOSE 7860
CMD ["sh", "-c", "python3 -m uvicorn app:app --host 0.0.0.0 --port ${PORT:-7860}"]
