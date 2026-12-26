"""
Medya çözümleyici (yt-dlp + ffmpeg) + Belge dönüştürücü (LibreOffice) — açık kaynak, KAYIT TUTMAZ (günlük/depolama yok).
Çalışır: Render.com (ücretsiz Docker Web Service) ya da Hugging Face Space (Docker). Port: ortam değişkeni PORT (yoksa 7860).
Sözleşme (Worker ile):  POST /  {url, mod:"video"|"ses", kalite:"2160"|"1080"|"720", ses_bicimi:"mp3"|"m4a", ses_kbps:"320"|"128"}
   Authorization: Bearer <API_KEY>  →  200 {url, dosya_adi} | 4xx {hata}
   url, bu servisin imzalı ve kısa ömürlü /akis adresidir (medya bu servis üzerinden akar; YouTube adresleri IP'ye bağlı olduğu için doğrudan verilemez).
Secret: API_KEY (zorunlu; Worker'daki YTDLP_API_KEY ile aynı). İsteğe bağlı: IZINLI_ORIGIN (yoksa CORS kapalı).
"""
import asyncio, base64, hashlib, hmac, json, os, re, shutil, subprocess, tempfile, time, uuid
from urllib.parse import urlparse
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from starlette.background import BackgroundTask
import yt_dlp
import pikepdf
import meta_derin

API_KEY = os.environ.get("API_KEY", "")
ULTIMATE = 20 * 60              # imzalı adresin geçerlilik süresi (sn)
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

def hata(kod, m): return JSONResponse({"hata": m}, status_code=kod)

def temel_adres(istek: Request) -> str:
    """Render/HF ters vekilin ardında istek.base_url http görünür; karışık içerik olmasın diye yerel dışında HER ZAMAN https."""
    host = (istek.headers.get("x-forwarded-host") or istek.headers.get("host") or "").split(",")[0].strip()
    yerel = host.startswith(("localhost", "127.", "0.0.0.0"))
    return f"{'http' if yerel else 'https'}://{host}"

def url_gecerli(u: str) -> bool:
    try: p = urlparse(u)
    except Exception: return False
    h = (p.hostname or "").lower()
    return p.scheme in ("http", "https") and "." in h and not re.fullmatch(r"[\d.]+", h) and h not in ("localhost",) and not h.endswith((".local", ".internal")) and ":" not in h

def imza(veri: str) -> str:
    return hmac.new(API_KEY.encode(), veri.encode(), hashlib.sha256).hexdigest()

def guvenli_ad(t: str, uzanti: str) -> str:
    t = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', " ", t or "medya").strip()[:90] or "medya"
    return f"{t}.{uzanti}"

def secici(mod, kalite, bicim):
    if mod == "ses": return "bestaudio[ext=m4a]/bestaudio/best"
    k = int(kalite) if kalite in ("2160", "1080", "720") else 1080
    return f"bv*[ext=mp4][height<={k}]+ba[ext=m4a]/b[ext=mp4][height<={k}]/bv*[height<={k}]+ba/b[height<={k}]/b"

def cozumle(url, mod, kalite, bicim):
    opts = {"quiet": True, "no_warnings": True, "noplaylist": True, "skip_download": True, "format": secici(mod, kalite, bicim), "socket_timeout": 20}
    with yt_dlp.YoutubeDL(opts) as y:
        return y.extract_info(url, download=False)

@app.post("/")
async def kok(istek: Request):
    if not API_KEY: return hata(500, "API_KEY tanımlı değil.")
    if not hmac.compare_digest(istek.headers.get("authorization", ""), f"Bearer {API_KEY}"): return hata(401, "Yetkisiz.")
    try: g = await istek.json()
    except Exception: return hata(400, "Geçersiz gövde.")
    url = str(g.get("url", ""))
    if not url_gecerli(url): return hata(400, "Geçersiz bağlantı.")
    mod = "ses" if g.get("mod") == "ses" else "video"
    kalite = str(g.get("kalite", "1080")); bicim = "m4a" if g.get("ses_bicimi") == "m4a" else "mp3"; kbps = "128" if str(g.get("ses_kbps")) == "128" else "320"
    try: bilgi = cozumle(url, mod, kalite, bicim)
    except Exception as e:
        m = str(e)
        if re.search(r"not a bot|confirm you.re not|bot", m, re.I) and re.search(r"sign in|confirm", m, re.I): return hata(422, "YouTube bu sunucunun IP adresini robot şüphesiyle engelledi (ücretsiz bulut sunucularında sık olur). Birkaç dakika sonra yeniden dene; sürerse yt-dlp sürümünü güncelle (Render: Clear build cache & deploy) ya da kendi çözümleyicini kullan.")
        if re.search(r"confirm your age|age[- ]restrict|age-gate|inappropriate for some users", m, re.I): return hata(422, "Bu içerik yaş kısıtlı; oturum açılmadan indirilemez.")
        if re.search(r"private video|this video is private", m, re.I): return hata(422, "İçerik özel; herkese açık değil.")
        if re.search(r"members-only|join this channel", m, re.I): return hata(422, "İçerik yalnızca kanal üyelerine açık.")
        if re.search(r"not available in your country|geo|region", m, re.I): return hata(422, "İçerik bu bölgede kullanılamıyor.")
        if re.search(r"login|sign in|authentication|cookies", m, re.I): return hata(422, "İçerik oturum gerektiriyor; indirilemez.")
        if re.search(r"unsupported url", m, re.I): return hata(422, "Bu site desteklenmiyor.")
        if re.search(r"video unavailable|removed|does not exist|404", m, re.I): return hata(422, "İçerik bulunamadı ya da kaldırılmış.")
        if re.search(r"live event|is live|premiere", m, re.I): return hata(422, "Canlı yayınlar/prömiyerler indirilemez.")
        return hata(422, "İçerik çözülemedi.")
    uzanti = "mp3" if (mod == "ses" and bicim == "mp3") else ("m4a" if mod == "ses" else "mp4")
    ad = guvenli_ad(bilgi.get("title"), uzanti)
    bitis = int(time.time()) + ULTIMATE
    yuk = base64.urlsafe_b64encode(json.dumps({"u": url, "m": mod, "k": kalite, "b": bicim, "r": kbps, "e": bitis, "a": ad}, ensure_ascii=False).encode()).decode()
    return {"url": f"{temel_adres(istek)}/akis?p={yuk}&s={imza(yuk)}", "dosya_adi": ad}

def basliklar(f):
    h = f.get("http_headers") or {}
    return "".join(f"{k}: {v}\r\n" for k, v in h.items() if k.lower() in ("user-agent", "referer", "origin", "accept", "cookie"))

@app.get("/akis")
def akis(p: str = "", s: str = ""):
    if not API_KEY or not hmac.compare_digest(imza(p), s): return hata(403, "İmza geçersiz.")
    try: v = json.loads(base64.urlsafe_b64decode(p.encode()))
    except Exception: return hata(400, "Geçersiz yük.")
    if int(v.get("e", 0)) < time.time(): return hata(410, "Bağlantının süresi doldu; yeniden hazırla.")
    if not url_gecerli(v["u"]): return hata(400, "Geçersiz bağlantı.")
    try: bilgi = cozumle(v["u"], v["m"], v["k"], v["b"])
    except Exception: return hata(422, "İçerik çözülemedi.")
    kaynaklar = bilgi.get("requested_formats") or [bilgi]
    girdiler = []
    for f in kaynaklar:
        girdiler += ["-headers", basliklar(f), "-i", f["url"]] if basliklar(f) else ["-i", f["url"]]
    cmd = ["ffmpeg", "-nostdin", "-loglevel", "error"] + girdiler
    if v["m"] == "ses":
        cmd += ["-vn"] + (["-c:a", "libmp3lame", "-b:a", f"{v['r']}k", "-f", "mp3"] if v["b"] == "mp3" else ["-c:a", "copy", "-movflags", "frag_keyframe+empty_moov", "-f", "ipod"]) + ["pipe:1"]
        tip = "audio/mpeg" if v["b"] == "mp3" else "audio/mp4"
    else:
        cmd += ["-c", "copy", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1"]; tip = "video/mp4"
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    def uret():
        try:
            while (b := proc.stdout.read(65536)): yield b
        finally:
            proc.kill()
    ad = v.get("a") or "medya"
    return StreamingResponse(uret(), media_type=tip, headers={"Content-Disposition": "attachment; filename*=UTF-8''" + __import__("urllib.parse").parse.quote(ad), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                                                         "Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "Content-Disposition"})

@app.get("/")
def saglik(): return {"durum": "hazir"}


# ----------------------------------------------------------------------------------------------------------------
# BELGE DÖNÜŞTÜRÜCÜ (LibreOffice, açık kaynak): Word / Excel / PowerPoint / OpenDocument / RTF / HTML / TXT / CSV / PDF arasında dönüşüm
# POST /belge?hedef=<biçim>&ad=dosya.docx    gövde = ham dosya baytları    Authorization: Bearer <API_KEY>
# POST /temizle  (Bearer)  → bu servisin geçici klasörlerini HEMEN siler.   GET /saglik → sürüm/özellik bilgisi (gizli değer yok)
# Dosya YALNIZCA istek süresince geçici klasörde tutulur ve yanıt bitince SİLİNİR (ayrıca 10 dk'dan eski artıklar temizlenir); günlük/depolama yoktur.
# ----------------------------------------------------------------------------------------------------------------
YAZI = {"doc", "docx", "odt", "rtf", "txt", "html", "htm"}
TABLO = {"xls", "xlsx", "ods", "csv"}
SUNUM = {"ppt", "pps", "pot", "pptx", "ppsx", "potx", "odp"}
HEDEFLER = {
    "yazi":  {"pdf", "docx", "doc", "odt", "rtf", "txt", "html"},
    "tablo": {"pdf", "xlsx", "xls", "ods", "csv", "html"},
    "sunum": {"pdf", "pptx", "ppt", "odp"},
    "pdf":   {"docx", "odt", "rtf", "html", "pptx", "odp"}   # pdf→txt LibreOffice'te boş çıkar; tarayıcı yöntemi (PDF.js) kullanılır,
}
MIME = {"pdf": "application/pdf", "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "doc": "application/msword", "odt": "application/vnd.oasis.opendocument.text",
        "rtf": "application/rtf", "txt": "text/plain; charset=utf-8", "html": "text/html; charset=utf-8", "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "xls": "application/vnd.ms-excel", "ods": "application/vnd.oasis.opendocument.spreadsheet", "csv": "text/csv; charset=utf-8",
        "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation", "ppt": "application/vnd.ms-powerpoint", "odp": "application/vnd.oasis.opendocument.presentation"}
FILTRE = {
    ("yazi", "pdf"): "pdf:writer_pdf_Export", ("yazi", "docx"): "docx:MS Word 2007 XML", ("yazi", "doc"): "doc:MS Word 97", ("yazi", "odt"): "odt:writer8", ("yazi", "rtf"): "rtf:Rich Text Format",
    ("yazi", "txt"): "txt:Text (encoded):UTF8", ("yazi", "html"): "html:HTML (StarWriter)",
    ("tablo", "pdf"): "pdf:calc_pdf_Export", ("tablo", "xlsx"): "xlsx:Calc MS Excel 2007 XML", ("tablo", "xls"): "xls:MS Excel 97", ("tablo", "ods"): "ods:calc8",
    ("tablo", "csv"): "csv:Text - txt - csv (StarCalc):44,34,76,1", ("tablo", "html"): "html:HTML (StarCalc)",
    ("sunum", "pdf"): "pdf:impress_pdf_Export", ("sunum", "pptx"): "pptx:Impress MS PowerPoint 2007 XML", ("sunum", "ppt"): "ppt:MS PowerPoint 97", ("sunum", "odp"): "odp:impress8",
    ("pdf", "docx"): "docx:MS Word 2007 XML", ("pdf", "odt"): "odt:writer8", ("pdf", "rtf"): "rtf:Rich Text Format", ("pdf", "txt"): "txt:Text (encoded):UTF8", ("pdf", "html"): "html:HTML (StarWriter)",
    ("pdf", "pptx"): "pptx:Impress MS PowerPoint 2007 XML", ("pdf", "odp"): "odp:impress8",
}
GIRIS_FILTRE = {("pdf", "docx"): "writer_pdf_import", ("pdf", "odt"): "writer_pdf_import", ("pdf", "rtf"): "writer_pdf_import", ("pdf", "txt"): "writer_pdf_import", ("pdf", "html"): "writer_pdf_import",
                ("pdf", "pptx"): "impress_pdf_import", ("pdf", "odp"): "impress_pdf_import"}

# ── SES DÖNÜŞTÜR / KES (ffmpeg): her ses/video girişi → seçilen ses biçimi. Worker'daki SES_HEDEFLERI ve arayüzdeki liste ile AYNI olmalı. ──
SES_MAX = int(os.environ.get("SES_MAX_MB", "150")) * 1024 * 1024
SES_KODEK = {   # hedef: (ffmpeg kodek argümanları, kap/format argümanı, MIME, kayıplı mı)
    "mp3": (["-c:a", "libmp3lame"], [], "audio/mpeg", True), "mp2": (["-c:a", "mp2"], ["-f", "mp2"], "audio/mpeg", True),
    "m4a": (["-c:a", "aac"], ["-f", "ipod"], "audio/mp4", True), "aac": (["-c:a", "aac"], ["-f", "adts"], "audio/aac", True),
    "ogg": (["-c:a", "libvorbis"], ["-f", "ogg"], "audio/ogg", True), "opus": (["-c:a", "libopus"], ["-f", "ogg"], "audio/ogg", True),
    "webm": (["-c:a", "libopus"], ["-f", "webm"], "audio/webm", True), "flac": (["-c:a", "flac"], [], "audio/flac", False),
    "wav": (["-c:a", "pcm_s16le"], [], "audio/wav", False), "aiff": (["-c:a", "pcm_s16be"], ["-f", "aiff"], "audio/aiff", False),
    "wma": (["-c:a", "wmav2"], ["-f", "asf"], "audio/x-ms-wma", True), "ac3": (["-c:a", "ac3"], ["-f", "ac3"], "audio/ac3", True),
    "amr": (["-c:a", "libopencore_amrnb", "-ar", "8000", "-ac", "1"], ["-f", "amr"], "audio/amr", True), "mka": (["-c:a", "libopus"], ["-f", "matroska"], "audio/x-matroska", True),
    "caf": (["-c:a", "pcm_s16le"], ["-f", "caf"], "audio/x-caf", False), "au": (["-c:a", "pcm_s16be"], ["-f", "au"], "audio/basic", False),
}
SIL_RE = re.compile(r"\d+(\.\d+)?-\d+(\.\d+)?(,\d+(\.\d+)?-\d+(\.\d+)?){0,300}")

# Düzenleme listesi (EDL): parçalar "t~a~b~g~fi~fo" ve virgülle birleşir. t: s=kaynaktan parça (a→b sn) / z=sessizlik (b sn); g=kazanç (çarpan); fi/fo=yumuşak giriş/çıkış (sn).
# En çok 80 parça (her biri ayrı -ss/-t girişidir → bellekte ara depolama yok; ücretsiz sunucu için güvenli).
_P = r"[sz]~\d{1,6}(?:\.\d{1,3})?~\d{1,6}(?:\.\d{1,3})?~\d{1,3}(?:\.\d{1,4})?~\d{1,4}(?:\.\d{1,3})?~\d{1,4}(?:\.\d{1,3})?"
EDL_RE = re.compile(rf"{_P}(?:,{_P}){{0,79}}")

def ses_komut_edl(girdi, cikti, hedef, kbps, hz, kanal, edl, norm):
    codec, kap, _m, kayipli = SES_KODEK[hedef]
    sr = hz if (hz and 8000 <= hz <= 192000) else 44100
    ch = 1 if kanal == 1 else 2
    if hedef == "amr": sr, ch = 8000, 1
    cl = "mono" if ch == 1 else "stereo"
    cmd = ["ffmpeg", "-nostdin", "-loglevel", "error", "-y"]
    zincir, etiket, n = [], [], 0
    yuksek = False
    for p in edl.split(","):
        t, a, b, g, fi, fo = p.split("~"); a, b, g, fi, fo = float(a), float(b), float(g), float(fi), float(fo)
        d = (b - a) if t == "s" else b
        if d < 0.002: continue
        if t == "s" and g > 1.0001: yuksek = True
        if t == "s": cmd += ["-ss", f"{a:.3f}", "-t", f"{d:.3f}", "-i", girdi]
        else: cmd += ["-f", "lavfi", "-t", f"{d:.3f}", "-i", f"anullsrc=r={sr}:cl={cl}"]
        f = f"[{n}:a]aresample={sr},aformat=sample_fmts=fltp:channel_layouts={cl}"
        if t == "s" and abs(g - 1) > 1e-6: f += f",volume={g:.4f}"
        if t == "s" and fi > 0: f += f",afade=t=in:st=0:d={min(fi, d):.3f}"
        if t == "s" and fo > 0: f += f",afade=t=out:st={max(0.0, d - fo):.3f}:d={min(fo, d):.3f}"
        zincir.append(f + f"[p{n}]"); etiket.append(f"[p{n}]"); n += 1
    if not n: return None
    son = "".join(etiket) + f"concat=n={n}:v=0:a=1"
    if yuksek: son += ",alimiter=limit=0.97:level=0"      # >0 dB kazanç varsa patlamayı sınırla (otomatik seviye kapalı)
    zincir.append(son + ("[c];[c]loudnorm=I=-16:TP=-1.5:LRA=11[o]" if norm == "1" else "[o]"))
    cmd += ["-filter_complex", ";".join(zincir), "-map", "[o]", "-map_metadata", "-1"] + codec
    if kayipli and 16 <= kbps <= 512 and hedef != "amr": cmd += ["-b:a", f"{kbps}k"]
    if hedef != "amr": cmd += ["-ar", str(sr), "-ac", str(ch)]
    return cmd + kap + [cikti]

def ses_komut(girdi, cikti, hedef, kbps, hz, kanal, sil, norm):
    codec, kap, _m, kayipli = SES_KODEK[hedef]
    cmd = ["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", girdi, "-vn", "-map_metadata", "-1"]
    filt = []
    if sil:   # silinecek aralıklar (sn): "a-b,c-d" → kalan sesi sürekli yap
        ifade = "+".join(f"between(t,{a},{b})" for a, b in (r.split("-") for r in sil.split(",")))
        filt.append(f"aselect='not({ifade})',asetpts=N/SR/TB")
    if norm == "1": filt.append("loudnorm=I=-16:TP=-1.5:LRA=11")
    if filt: cmd += ["-af", ",".join(filt)]
    cmd += codec
    if kayipli and 16 <= kbps <= 512 and hedef not in ("amr",): cmd += ["-b:a", f"{kbps}k"]
    if hz and hedef != "amr" and 8000 <= hz <= 192000: cmd += ["-ar", str(hz)]
    if kanal in (1, 2) and hedef != "amr": cmd += ["-ac", str(kanal)]
    return cmd + kap + [cikti]
BELGE_MAX = 60 * 1024 * 1024
META_MAX = int(os.environ.get("META_MAX_MB", "100")) * 1024 * 1024   # derin metadata temizliği: ücretsiz sunucu belleğine göre ayarlanır
BELGE_SIRA = asyncio.Semaphore(1)          # ücretsiz 512 MB sunucuda aynı anda 1 dönüştürme (bellek koruması)
TEMP_ONEK = "belge_"

def aile(uz: str):
    return "yazi" if uz in YAZI else "tablo" if uz in TABLO else "sunum" if uz in SUNUM else "pdf" if uz == "pdf" else None

def eski_temizle(yas_sn=600):
    n = 0
    for d in os.listdir(tempfile.gettempdir()):
        if d.startswith(TEMP_ONEK):
            yol = os.path.join(tempfile.gettempdir(), d)
            try:
                if yas_sn <= 0 or time.time() - os.path.getmtime(yol) > yas_sn: shutil.rmtree(yol, ignore_errors=True); n += 1
            except OSError: pass
    return n

def _lo_calistir(girdi: str, klasor: str, filtre: str, giris_filtre: str | None):
    profil = os.path.join(klasor, "profil")
    cmd = ["soffice", f"-env:UserInstallation=file://{profil}", "--headless", "--norestore", "--nologo", "--nodefault"]
    if giris_filtre: cmd += [f"--infilter={giris_filtre}"]
    cmd += ["--convert-to", filtre, "--outdir", klasor, girdi]
    return subprocess.run(cmd, capture_output=True, timeout=170, cwd=klasor)


GORSEL_MAX = 60 * 1024 * 1024
try:
    import pillow_heif; pillow_heif.register_heif_opener()
except Exception: pass
from PIL import Image, ImageOps
Image.MAX_IMAGE_PIXELS = 200_000_000   # patlama (decompression bomb) koruması

def gorsel_donustur(girdi, cikti, hedef, klasor):
    """Önce Pillow(+HEIF); olmazsa ImageMagick (RAW/PSD/JP2…). Dönen: Content-Type."""
    try:
        im = Image.open(girdi); im = ImageOps.exif_transpose(im)
    except Exception:
        ara = os.path.join(klasor, "ara.png")
        subprocess.run(["convert", girdi + "[0]", ara], check=True, timeout=120, capture_output=True)
        im = Image.open(ara)
    if hedef == "jpg":
        im.convert("RGB").save(cikti, "JPEG", quality=95, subsampling=0); return "image/jpeg"
    if hedef == "webp":
        im.save(cikti, "WEBP", quality=92); return "image/webp"
    im.save(cikti, "PNG"); return "image/png"

@app.get("/saglik")
def saglik():
    ver = getattr(yt_dlp.version, "__version__", None)
    return {"ok": True, "yt_dlp": ver, "deno": bool(shutil.which("deno")), "ffmpeg": bool(shutil.which("ffmpeg")), "soffice": bool(shutil.which("soffice")), "api_key": bool(API_KEY)}

@app.post("/temizle")
async def temizle(istek: Request):
    if not API_KEY: return hata(500, "API_KEY tanımlı değil.")
    if not hmac.compare_digest(istek.headers.get("authorization", ""), f"Bearer {API_KEY}"): return hata(401, "Yetkisiz.")
    return {"silinen": eski_temizle(0)}

@app.post("/belge")
async def belge(istek: Request, hedef: str = "pdf", ad: str = "belge.docx", islem: str = "", duzey: str = "kitap", sayfalar: str = "", ekdosya: str = "", kbps: int = 0, hz: int = 0, kanal: int = 0, sil: str = "", edl: str = "", norm: str = ""):
    if not API_KEY: return hata(500, "API_KEY tanımlı değil.")
    if not hmac.compare_digest(istek.headers.get("authorization", ""), f"Bearer {API_KEY}"): return hata(401, "Yetkisiz.")
    uz = (ad.rsplit(".", 1)[-1] if "." in ad else "").lower(); hedef = hedef.lower()
    fam = aile(uz)
    ses = islem == "ses"
    if ses:
        if not shutil.which("ffmpeg"): return hata(400, "Sunucuda ses dönüştürme kullanılamıyor (ffmpeg yok).")
        if hedef not in SES_KODEK: return hata(400, "Desteklenmeyen ses biçimi.")
        if not re.fullmatch(r"[a-z0-9]{1,6}", uz or "x"): uz = "bin"
        if sil and not SIL_RE.fullmatch(sil): return hata(400, "Silinecek aralıklar geçersiz.")
        if edl and not EDL_RE.fullmatch(edl): return hata(400, "Düzenleme listesi geçersiz ya da çok uzun (en çok 80 parça).")
        try:
            if int(istek.headers.get("content-length", "0")) > SES_MAX: return hata(413, f"Dosya çok büyük (en fazla {SES_MAX // (1024 * 1024)} MB).")
        except ValueError: return hata(400, "Geçersiz istek.")
        eski_temizle(); klasor = tempfile.mkdtemp(prefix=TEMP_ONEK); temizle_fn = lambda: shutil.rmtree(klasor, ignore_errors=True)
        try:
            girdi = os.path.join(klasor, f"{uuid.uuid4().hex}.{uz}"); boyut = 0
            with open(girdi, "wb") as f:
                async for parca in istek.stream():
                    boyut += len(parca)
                    if boyut > SES_MAX: temizle_fn(); return hata(413, f"Dosya çok büyük (en fazla {SES_MAX // (1024 * 1024)} MB).")
                    f.write(parca)
            if boyut < 16: temizle_fn(); return hata(400, "Dosya boş ya da bozuk.")
            cikti = os.path.join(klasor, f"cikti.{hedef}")
            async with BELGE_SIRA:
                try:
                    komut = ses_komut_edl(girdi, cikti, hedef, kbps, hz, kanal, edl, norm) if edl else ses_komut(girdi, cikti, hedef, kbps, hz, kanal, sil, norm)
                    if komut is None: temizle_fn(); return hata(400, "Düzenleme listesi boş.")
                    r = await asyncio.to_thread(lambda: subprocess.run(komut, capture_output=True, timeout=600, cwd=klasor))
                except subprocess.TimeoutExpired: temizle_fn(); return hata(504, "Ses işleme zaman aşımına uğradı (kayıt çok uzun olabilir).")
            if r.returncode != 0 or not os.path.exists(cikti) or os.path.getsize(cikti) < 16: temizle_fn(); return hata(422, "Ses dosyası işlenemedi (bozuk ya da desteklenmeyen biçim olabilir).")
            return FileResponse(cikti, media_type=SES_KODEK[hedef][2], background=BackgroundTask(temizle_fn), headers={"Cache-Control": "no-store"})
        except Exception:
            temizle_fn(); return hata(500, "Ses işlenirken hata oluştu.")
    gorsel = islem == "gorsel"
    if gorsel:
        # HEIC/HEIF, TIFF, AVIF, BMP, ICO, PSD, RAW… → png | jpg | webp. Dosya yalnızca geçici klasörde tutulur; iş bitince (başarılı ya da hatalı) SİLİNİR.
        if hedef not in ("png", "jpg", "webp"): return hata(400, "Hedef png, jpg ya da webp olmalı.")
        if not re.fullmatch(r"[a-z0-9]{1,6}", uz or "x"): uz = "bin"
        try:
            if int(istek.headers.get("content-length", "0")) > GORSEL_MAX: return hata(413, f"Dosya çok büyük (en fazla {GORSEL_MAX // (1024 * 1024)} MB).")
        except ValueError: return hata(400, "Geçersiz istek.")
        eski_temizle(); klasor = tempfile.mkdtemp(prefix=TEMP_ONEK); temizle_fn = lambda: shutil.rmtree(klasor, ignore_errors=True)
        try:
            girdi = os.path.join(klasor, f"{uuid.uuid4().hex}.{uz}"); boyut = 0
            with open(girdi, "wb") as f:
                async for parca in istek.stream():
                    boyut += len(parca)
                    if boyut > GORSEL_MAX: temizle_fn(); return hata(413, f"Dosya çok büyük (en fazla {GORSEL_MAX // (1024 * 1024)} MB).")
                    f.write(parca)
            if boyut < 16: temizle_fn(); return hata(400, "Dosya boş ya da bozuk.")
            cikti = os.path.join(klasor, f"cikti.{'jpg' if hedef == 'jpg' else hedef}")
            async with BELGE_SIRA:
                try: tur = await asyncio.to_thread(gorsel_donustur, girdi, cikti, hedef, klasor)
                except subprocess.TimeoutExpired: temizle_fn(); return hata(504, "Görsel dönüştürme zaman aşımına uğradı.")
                except Exception: temizle_fn(); return hata(422, "Görsel dönüştürülemedi (bozuk ya da desteklenmeyen biçim olabilir).")
            if not os.path.exists(cikti) or os.path.getsize(cikti) < 16: temizle_fn(); return hata(422, "Görsel dönüştürülemedi.")
            return FileResponse(cikti, media_type=tur, background=BackgroundTask(temizle_fn), headers={"Cache-Control": "no-store"})
        except Exception:
            temizle_fn(); return hata(500, "Görsel işlenirken hata oluştu.")
    sikistir = islem == "sikistir"
    bol = islem == "bol"
    meta = islem == "metadata"
    if meta:
        if uz not in ("pdf", "zip", "docx", "xlsx", "pptx", "dotx", "xltx", "potx", "docm", "xlsm", "pptm", "odt", "ods", "odp", "odg", "ott", "ots"): return hata(400, "Sunucuda derin temizlik yalnızca PDF, Office, ODF ve ZIP için.")
    elif bol:
        if uz != "pdf" or not shutil.which("gs"): return hata(400, "Sunucuda PDF bölme kullanılamıyor (Ghostscript yok).")
        if not re.fullmatch(r"\d{1,5}(-\d{1,5})?(,\d{1,5}(-\d{1,5})?){0,60}", sayfalar or ""): return hata(400, "Sayfa aralığı geçersiz.")
    elif sikistir:
        if uz != "pdf" or not shutil.which("gs"): return hata(400, "Sunucuda PDF sıkıştırma kullanılamıyor (Ghostscript yok).")
        if duzey not in ("ekran", "kitap", "baski"): duzey = "kitap"
    elif not fam or hedef not in HEDEFLER[fam] or hedef == uz: return hata(400, "Desteklenmeyen dönüşüm.")
    sinir = META_MAX if meta else BELGE_MAX
    try:
        if int(istek.headers.get("content-length", "0")) > sinir: return hata(413, f"Dosya çok büyük (en fazla {sinir // (1024 * 1024)} MB).")
    except ValueError: return hata(400, "Geçersiz istek.")
    eski_temizle()
    klasor = tempfile.mkdtemp(prefix=TEMP_ONEK)
    temizle_fn = lambda: shutil.rmtree(klasor, ignore_errors=True)
    try:
        girdi = os.path.join(klasor, f"{uuid.uuid4().hex}.{uz}"); boyut = 0
        with open(girdi, "wb") as f:
            async for parca in istek.stream():
                boyut += len(parca)
                if boyut > sinir: temizle_fn(); return hata(413, f"Dosya çok büyük (en fazla {sinir // (1024 * 1024)} MB).")
                f.write(parca)
        if boyut < 16: temizle_fn(); return hata(400, "Dosya boş ya da bozuk.")
        if meta:
            cikti = os.path.join(klasor, f"temiz.{uz}")
            async with BELGE_SIRA:
                try:
                    if uz == "pdf": rapor = await asyncio.to_thread(meta_derin.pdf_derin, girdi, cikti, ekdosya == "1")
                    else: rapor = await asyncio.to_thread(meta_derin.zip_dosya, girdi, cikti, ad)
                except pikepdf.PasswordError: temizle_fn(); return hata(422, "PDF parola korumalı: temizlenemedi.")
                except Exception: temizle_fn(); return hata(422, "Dosya temizlenemedi (bozuk, şifreli ya da desteklenmeyen yapı).")
            if not os.path.exists(cikti) or os.path.getsize(cikti) < 20: temizle_fn(); return hata(422, "Dosya temizlenemedi.")
            return FileResponse(cikti, media_type="application/pdf" if uz == "pdf" else "application/octet-stream", background=BackgroundTask(temizle_fn),
                                headers={"Cache-Control": "no-store", "X-Meta-Rapor": base64.b64encode(json.dumps(rapor).encode()).decode()})
        if bol:
            cikti = os.path.join(klasor, "parca.pdf")
            cmd = ["gs", "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.6", "-dNOPAUSE", "-dQUIET", "-dBATCH", "-dPassThroughJPEGImages=true", f"-sPageList={sayfalar}", f"-sOutputFile={cikti}", girdi]
            async with BELGE_SIRA:
                try: await asyncio.to_thread(lambda: subprocess.run(cmd, capture_output=True, timeout=170, cwd=klasor))
                except subprocess.TimeoutExpired: temizle_fn(); return hata(504, "Bölme zaman aşımına uğradı.")
            if not os.path.exists(cikti) or os.path.getsize(cikti) < 20: temizle_fn(); return hata(422, "PDF bölünemedi (bozuk ya da parola korumalı olabilir).")
            return FileResponse(cikti, media_type="application/pdf", background=BackgroundTask(temizle_fn), headers={"Cache-Control": "no-store"})
        if sikistir:
            cikti = os.path.join(klasor, "kucuk.pdf")
            ayar = {"ekran": "/screen", "kitap": "/ebook", "baski": "/printer"}[duzey]
            cmd = ["gs", "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.6", f"-dPDFSETTINGS={ayar}", "-dNOPAUSE", "-dQUIET", "-dBATCH", "-dDetectDuplicateImages=true", "-dCompressFonts=true", f"-sOutputFile={cikti}", girdi]
            async with BELGE_SIRA:
                try: await asyncio.to_thread(lambda: subprocess.run(cmd, capture_output=True, timeout=170, cwd=klasor))
                except subprocess.TimeoutExpired: temizle_fn(); return hata(504, "Sıkıştırma zaman aşımına uğradı.")
            if not os.path.exists(cikti) or os.path.getsize(cikti) < 20: temizle_fn(); return hata(422, "PDF sıkıştırılamadı (bozuk ya da parola korumalı olabilir).")
            return FileResponse(cikti, media_type="application/pdf", background=BackgroundTask(temizle_fn), headers={"Cache-Control": "no-store"})
        filtre = FILTRE[(fam, hedef)]
        async with BELGE_SIRA:
            try: await asyncio.to_thread(_lo_calistir, girdi, klasor, filtre, GIRIS_FILTRE.get((fam, hedef)))
            except subprocess.TimeoutExpired: temizle_fn(); return hata(504, "Dönüştürme zaman aşımına uğradı (dosya çok karmaşık olabilir).")
        cikti = os.path.splitext(girdi)[0] + "." + hedef
        if not os.path.exists(cikti) or os.path.getsize(cikti) < 20: temizle_fn(); return hata(422, "Dosya dönüştürülemedi (bozuk ya da parola korumalı olabilir).")
        return FileResponse(cikti, media_type=MIME.get(hedef, "application/octet-stream"), background=BackgroundTask(temizle_fn), headers={"Cache-Control": "no-store"})
    except Exception:
        temizle_fn(); return hata(500, "Dönüştürme sırasında hata oluştu.")
