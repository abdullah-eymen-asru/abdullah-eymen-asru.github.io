"""Metadata DERİN temizlik (sunucu modu) — Metadata Temizleyici › "Sunucuda Derin Temizlik".
Yalnızca /belge?islem=metadata uç noktası çağırır (app.py). Dosya yalnızca işlem süresince geçici klasörde durur ve hemen silinir.
PDF  : pikepdf (qpdf). Info + XMP + nesne XMP + PieceInfo/Thumb/LastModified + açıklama yazar/tarih alanları silinir; JPEG olmayan (Flate/JPX/CCITT…)
       görseller dahil TÜM görsellerin /Metadata'sı silinir; ICC renk profilleri cihaz renk uzayına (DeviceGray/RGB/CMYK) çevrilir; JPEG görsellerin EXIF/XMP/IPTC/ICC'si atılır.
       Sayfa içeriği yeniden çizilmez → METİNLER SEÇİLEBİLİR KALIR. Seçenek: gömülü ek dosyalar (EmbeddedFiles, FileAttachment) kaldırılır.
Office/ODF/ZIP : özyinelemeli yeniden paketleme (iç içe en fazla 8 kat); core/app/custom/meta boşaltılır, küçük resimler atılır, tarihler 1980'e sabitlenir,
       gömülü JPEG/PNG/PDF/ZIP'ler kendi kurallarıyla temizlenir.
JPX (JPEG 2000) görseller Pillow/OpenJPEG ile ham piksellere açılıp KAYIPSIZ yeniden kodlanır (kutu üst verisi + renk profili sıfırlanır); işaretleme/yorum açıklamaları kaldırılır.
Dürüst sınır: CCITT/JBIG2 görsel verisi yeniden kodlanmaz (üst veri taşımaz); alfa/İndeksli JPX atlanır ('jpx_atlandi'); görsel içeriği (yüz/plaka) değiştirilmez; yer imleri ve form alanı değerleri içeriktir, silinmez.
"""
import io, os, re, struct, zipfile

import pikepdf
from PIL import Image
from pikepdf import Array, Dictionary, Name

TEMIZ_ANAHTAR = ("/Metadata", "/PieceInfo", "/Thumb", "/LastModified")
ANNOT_ANAHTAR = ("/T", "/M", "/CreationDate", "/NM", "/RC", "/Popup")
SIFIR_ZAMAN = (1980, 1, 1, 0, 0, 0)
OOXML_CORE = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></cp:coreProperties>'
OOXML_APP = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"></Properties>'
OOXML_CUSTOM = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>'
ODF_META = '<?xml version="1.0" encoding="UTF-8"?>\n<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" office:version="1.2"><office:meta/></office:document-meta>'


def jpeg_temizle(b: bytes) -> bytes:
    """EXIF/XMP/IPTC/ICC/yorum bölümlerini atar (APP0 JFIF ve Adobe APP14 kalır); piksel verisi aynen."""
    if b[:2] != b"\xff\xd8":
        return b
    cik, o = [b[:2]], 2
    while o + 4 <= len(b) and b[o] == 0xFF:
        m = b[o + 1]
        if m == 0xFF: o += 1; continue
        if m == 0xDA: break
        if m == 0xD8 or m == 0x01 or 0xD0 <= m <= 0xD7: cik.append(b[o:o + 2]); o += 2; continue
        uz = (b[o + 2] << 8) | b[o + 3]
        if uz < 2 or o + 2 + uz > len(b): return b
        if m in (0xE0, 0xEE) or not (0xE1 <= m <= 0xEF or m == 0xFE): cik.append(b[o:o + 2 + uz])
        o += 2 + uz
    cik.append(b[o:])
    return b"".join(cik)


def png_temizle(b: bytes) -> bytes:
    if b[:8] != b"\x89PNG\r\n\x1a\n":
        return b
    at = {b"tEXt", b"zTXt", b"iTXt", b"eXIf", b"tIME", b"tXMP", b"dSIG", b"iCCP"}
    cik, o = [b[:8]], 8
    while o + 12 <= len(b):
        n = struct.unpack(">I", b[o:o + 4])[0]; tip = b[o + 4:o + 8]
        if o + 12 + n > len(b): return b
        if tip not in at: cik.append(b[o:o + 12 + n])
        o += 12 + n
    return b"".join(cik)


def _cihaz_renk(n) -> Name:
    return Name.DeviceGray if int(n) == 1 else Name.DeviceCMYK if int(n) == 4 else Name.DeviceRGB


IMKB_ISARET = ("/Text", "/Highlight", "/Underline", "/StrikeOut", "/Squiggly", "/FreeText", "/Stamp", "/Caret", "/Ink", "/Line", "/Square", "/Circle", "/Polygon", "/PolyLine", "/Popup", "/Sound", "/Redact")


def _j2k_com_at(kod: bytes) -> bytes:
    """J2K kod akımının ana başlığındaki COM (0xFF64) yorum işaretçilerini atar (kodlayıcı imzası vb.). Hatada olduğu gibi döner."""
    if kod[:2] != b"\xff\x4f": return kod
    i, cikti = 2, bytearray(b"\xff\x4f")
    while i + 4 <= len(kod):
        if kod[i] != 0xFF: return kod
        m = kod[i + 1]
        if m == 0x90: cikti += kod[i:]; return bytes(cikti)      # SOT: tile verisi başlıyor
        uz = struct.unpack(">H", kod[i + 2:i + 4])[0]
        if m != 0x64: cikti += kod[i:i + 2 + uz]
        i += 2 + uz
    return kod


def jp2_com_temizle(b: bytes) -> bytes:
    """JP2 kutularını gezer; jp2c (kod akımı) kutusundaki COM işaretçilerini atar ve kutu uzunluğunu günceller."""
    cikti, i = bytearray(), 0
    while i + 8 <= len(b):
        uz = struct.unpack(">I", b[i:i + 4])[0]; tip = b[i + 4:i + 8]; bas = 8
        if uz == 1: uz = struct.unpack(">Q", b[i + 8:i + 16])[0]; bas = 16
        elif uz == 0: uz = len(b) - i
        if uz < bas or i + uz > len(b): return b
        if tip == b"jp2c":
            kod = _j2k_com_at(b[i + bas:i + uz]); cikti += struct.pack(">I", len(kod) + 8) + b"jp2c" + kod
        else: cikti += b[i:i + uz]
        i += uz
    return bytes(cikti) if i == len(b) else b


def jpx_yeniden(ham: bytes):
    """JPEG 2000 (JPXDecode) görseli ham piksellere açıp KAYIPSIZ yeniden kodlar → kutulardaki (XMP/EXIF/IPTC/ICC/UUID) üst veriler ve renk profili sıfırlanır.
    Desteklenmeyen mod/çözüm hatasında None (görsel olduğu gibi kalır ve 'doğrulanamadı' sayılır)."""
    try:
        im = Image.open(io.BytesIO(ham)); im.load()
        if im.mode not in ("L", "RGB", "CMYK", "LA", "RGBA"): return None
        if im.mode in ("LA", "RGBA"): return None              # PDF'te alfa SMask ile ayrı akışta tutulur; gömülü alfa dokunulmadan bırakılır
        temiz = Image.new(im.mode, im.size); temiz.putdata(list(im.getdata())) if im.size[0] * im.size[1] <= 4_000_000 else temiz.paste(im)
        cikti = io.BytesIO()
        temiz.save(cikti, format="JPEG2000", irreversible=False, no_jp2=False)   # profil/üst veri geçirilmez; lossless 5-3 dalgacık
        yeni = jp2_com_temizle(cikti.getvalue())
        k = Image.open(io.BytesIO(yeni)); k.load()
        if k.size != im.size or k.mode != im.mode: return None  # boyut/mod değiştiyse güvenli tarafta kal
        return yeni
    except Exception:
        return None


def pdf_derin(girdi: str, cikti: str, ek_dosya_sil: bool = False) -> dict:
    r = {"info": 0, "xmp": 0, "nesne_meta": 0, "icc": 0, "gorsel": 0, "jpeg_gorsel": 0, "diger_gorsel": 0, "jpx_gorsel": 0, "jpx_atlandi": 0, "aciklama": 0, "ek_dosya": 0, "js": 0}
    pdf = pikepdf.open(girdi)                                   # parola korumalıysa PasswordError → app.py 422 döner
    try:
        if "/Info" in pdf.trailer: del pdf.trailer["/Info"]; r["info"] = 1
        if "/Metadata" in pdf.Root: del pdf.Root["/Metadata"]; r["xmp"] = 1
        for nesne in list(pdf.objects):
            try:
                if not isinstance(nesne, (Dictionary, pikepdf.Stream)): continue
                d = nesne
                for k in TEMIZ_ANAHTAR:
                    if k in d: del d[k]; r["nesne_meta"] += 1
                for k in list(d.keys()):                         # ICC → cihaz renk uzayı (koşullu: yalnızca [/ICCBased akış] dizileri)
                    v = d.get(k)
                    if isinstance(v, Array) and len(v) == 2 and str(v[0]) == "/ICCBased":
                        d[k] = _cihaz_renk(v[1].get("/N", 3)); r["icc"] += 1
                if str(d.get("/Subtype", "")) == "/Image" and isinstance(nesne, pikepdf.Stream):
                    r["gorsel"] += 1
                    f = d.get("/Filter")
                    adlar = [str(x) for x in f] if isinstance(f, Array) else [str(f)] if f is not None else []
                    if adlar and adlar[-1] == "/DCTDecode" and len(adlar) == 1:
                        ham = nesne.read_raw_bytes(); yeni = jpeg_temizle(ham); r["jpeg_gorsel"] += 1
                        if len(yeni) < len(ham): nesne.write(yeni, filter=Name.DCTDecode, decode_parms=d.get("/DecodeParms"))
                    elif adlar and adlar[-1] == "/JPXDecode" and len(adlar) == 1:
                        yeni = jpx_yeniden(nesne.read_raw_bytes())
                        if yeni is not None: nesne.write(yeni, filter=Name.JPXDecode); r["jpx_gorsel"] += 1
                        else: r["jpx_atlandi"] += 1
                    else: r["diger_gorsel"] += 1
                if str(d.get("/Type", "")) == "/Annot" or "/Subtype" in d and "/Rect" in d:
                    for k in ANNOT_ANAHTAR:
                        if k in d: del d[k]; r["aciklama"] += 1
            except Exception:                                    # tek nesnede hata tüm işlemi durdurmasın
                continue
        # Açıklama/yorum katmanı: işaretleme (markup) açıklamaları kaldırılır; bağlantı (Link) ve form alanları (Widget) korunur
        for sayfa in pdf.pages:
            a = sayfa.obj.get("/Annots")
            if a is None: continue
            kalan = [x for x in a if str(x.get("/Subtype", "")) not in IMKB_ISARET]
            if len(kalan) != len(a): r["yorum_katmani"] = r.get("yorum_katmani", 0) + len(a) - len(kalan); sayfa.obj["/Annots"] = pikepdf.Array(kalan)
        # Açıklamalar: ek dosya
        names = pdf.Root.get("/Names")
        if names is not None:
            if "/JavaScript" in names: del names["/JavaScript"]; r["js"] = 1
            if ek_dosya_sil and "/EmbeddedFiles" in names: del names["/EmbeddedFiles"]; r["ek_dosya"] += 1
        if ek_dosya_sil and "/AF" in pdf.Root: del pdf.Root["/AF"]; r["ek_dosya"] += 1
        if ek_dosya_sil:
            for sayfa in pdf.pages:
                a = sayfa.obj.get("/Annots")
                if a is None: continue
                kalan = [x for x in a if str(x.get("/Subtype", "")) != "/FileAttachment"]
                if len(kalan) != len(a): r["ek_dosya"] += len(a) - len(kalan); sayfa.obj["/Annots"] = pikepdf.Array(kalan)
        pdf.save(cikti, compress_streams=True, object_stream_mode=pikepdf.ObjectStreamMode.generate, deterministic_id=True)
    finally:
        pdf.close()
    return r


def _zip_girdi(ad: str, veri: bytes, tur: str, derinlik: int, rapor: dict):
    """(None → girdiyi at) | bytes"""
    if tur == "ooxml":
        if ad == "docProps/core.xml": rapor["belge_ozellik"] += 1; return OOXML_CORE.encode()
        if ad == "docProps/app.xml": rapor["belge_ozellik"] += 1; return OOXML_APP.encode()
        if ad == "docProps/custom.xml": rapor["belge_ozellik"] += 1; return OOXML_CUSTOM.encode()
        if re.match(r"docProps/thumbnail\.", ad, re.I): rapor["kucuk_resim"] += 1; return None
        if ad == "_rels/.rels": return re.sub(rb"<Relationship\b[^>]*thumbnail[^>]*/>", b"", veri, flags=re.I)
    elif tur == "odf":
        if ad == "meta.xml": rapor["belge_ozellik"] += 1; return ODF_META.encode()
        if re.match(r"Thumbnails/", ad, re.I): rapor["kucuk_resim"] += 1; return None
        if ad == "META-INF/manifest.xml": return re.sub(rb"<manifest:file-entry\b[^>]*Thumbnails/[^>]*/>", b"", veri)
    kucuk = ad.lower()
    if kucuk.endswith((".jpg", ".jpeg")): rapor["gomulu"] += 1; return jpeg_temizle(veri)
    if kucuk.endswith(".png"): rapor["gomulu"] += 1; return png_temizle(veri)
    if derinlik < 8 and kucuk.endswith((".zip", ".docx", ".xlsx", ".pptx", ".odt", ".ods", ".odp")):
        try: rapor["gomulu"] += 1; return zip_temizle(veri, ad, derinlik + 1, rapor)
        except Exception: rapor["atlanan"] += 1; return veri
    return veri


def zip_temizle(veri: bytes, ad: str, derinlik: int, rapor: dict) -> bytes:
    uz = ad.lower().rsplit(".", 1)[-1] if "." in ad else ""
    tur = "ooxml" if uz in ("docx", "xlsx", "pptx", "dotx", "xltx", "potx", "docm", "xlsm", "pptm") else "odf" if uz in ("odt", "ods", "odp", "odg", "ott", "ots") else "zip"
    cikis = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(veri)) as kaynak, zipfile.ZipFile(cikis, "w", zipfile.ZIP_DEFLATED) as hedef:
        for bilgi in kaynak.infolist():
            if bilgi.is_dir(): continue
            ham = kaynak.read(bilgi)                              # sıfır: şifreli girdi RuntimeError → üst düzeyde 422
            yeni = _zip_girdi(bilgi.filename, ham, tur, derinlik, rapor)
            if yeni is None: continue
            zi = zipfile.ZipInfo(bilgi.filename, date_time=SIFIR_ZAMAN); zi.external_attr = bilgi.external_attr; zi.create_system = 3
            zi.compress_type = zipfile.ZIP_STORED if bilgi.filename == "mimetype" else zipfile.ZIP_DEFLATED
            hedef.writestr(zi, yeni)
    return cikis.getvalue()


def zip_dosya(girdi: str, cikti: str, ad: str) -> dict:
    rapor = {"belge_ozellik": 0, "kucuk_resim": 0, "gomulu": 0, "atlanan": 0}
    with open(girdi, "rb") as f: veri = f.read()
    with open(cikti, "wb") as f: f.write(zip_temizle(veri, ad, 0, rapor))
    return rapor
