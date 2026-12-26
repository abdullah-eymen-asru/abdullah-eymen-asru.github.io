# Space (ytdlp-hf-space/app.py) — `islem=gorsel` eki (HEIC/TIFF/PSD/RAW → PNG/JPG/WebP)

Worker (`belge-donusturucu-worker`) artık `POST /donustur?islem=gorsel&hedef=png|jpg|webp&ad=foto.heic` isteğini doğrular
(oturum + dönüştürücü yetkisi + günlük kota) ve Space'e `POST /belge?islem=gorsel&hedef=…&ad=…` olarak iletir.
Space'teki `/belge` işleyicisine aşağıdaki dalı ekle (Space deposu bu repoda değildir; bu yüzden ayrı not):

```python
# requirements.txt: pillow, pillow-heif   (RAW/PSD için sistemde imagemagick + libraw önerilir)
import io, os, shutil, subprocess, tempfile
from PIL import Image, ImageOps
import pillow_heif
pillow_heif.register_heif_opener()

def gorsel_donustur(veri: bytes, ad: str, hedef: str) -> tuple[bytes, str]:
    gecici = tempfile.mkdtemp(prefix="gorsel_")          # işlem biter bitmez AŞAĞIDA silinir
    try:
        try:
            im = Image.open(io.BytesIO(veri)); im = ImageOps.exif_transpose(im)
        except Exception:                                  # RAW/PSD/JP2 vb.: ImageMagick'e düş
            kaynak = os.path.join(gecici, "girdi." + (ad.rsplit(".", 1)[-1] if "." in ad else "bin"))
            open(kaynak, "wb").write(veri)
            cikti = os.path.join(gecici, "cikti.png")
            subprocess.run(["convert", kaynak + "[0]", cikti], check=True, timeout=120)
            im = Image.open(cikti)
        tampon = io.BytesIO()
        if hedef == "jpg":
            im.convert("RGB").save(tampon, "JPEG", quality=95, subsampling=0); tur = "image/jpeg"
        elif hedef == "webp":
            im.save(tampon, "WEBP", quality=92); tur = "image/webp"
        else:
            im.save(tampon, "PNG"); tur = "image/png"
        return tampon.getvalue(), tur
    finally:
        shutil.rmtree(gecici, ignore_errors=True)         # sunucuda hiçbir veri kalmaz
```

`islem == "gorsel"` ise gövdeyi oku → `gorsel_donustur` → baytları `Content-Type` ile döndür (dosyayı diske kalıcı yazma).
İstemci ayrıca iş bitince `POST /temizle` çağırır (mevcut "Belleği ve sunucuyu sıfırla" ucu).
