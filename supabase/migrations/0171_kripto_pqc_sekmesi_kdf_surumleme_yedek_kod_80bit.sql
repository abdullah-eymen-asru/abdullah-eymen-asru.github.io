-- ============================================================================
-- 0171 — KRİPTOGRAFİ & PQC SEKMESİ YETKİSİ • ZARF KDF SÜRÜMLEME (SHA-384) • 80-BİT 2FA YEDEK KODLARI
-- ============================================================================
-- 1) Özellik anahtarı 'kripto_pqc_sekmesi': VARSAYILAN KAPALI. Yalnızca Site Sahibi (owner) görür; Yetki Ayarları › Özellikler'den
--    owner, Yönetici (admin) rolüne açabilir. Satır yoksa = kapalı (fail-closed).
-- 2) Sunucuda saklanan zarflar KDF algoritma etiketi taşır:
--      not_kasasi.kdf_alg                    : 'PBKDF2-SHA256' (eski) | 'PBKDF2-SHA384' (yeni)  — mevcut CHECK genişletilir
--      e2ee_kullanici_anahtarlari.kit_kdf_alg: NULL/'PBKDF2-SHA256' (eski) | 'PBKDF2-SHA384' (yeni)
--    Eski kayıtlar OLDUĞU GİBİ açılır (etiket yok ⇒ SHA-256). İstemci, parola/kod doğrulandığı anda zarfı SHA-384'e taşır;
--    taşıma ATOMİKTİR: not_kasasi için `rev` + `kdf_alg` koşullu UPDATE, kit için karşılaştır-ve-değiştir (eski tuz+IV) RPC'si.
-- 3) 2FA yedek kodları 80 bit: 20 onaltılık hane, XXXX-XXXX-XXXX-XXXX-XXXX. Eski 10 haneli (40 bit) kodlar doğrulanmaya devam eder
--    (doğrulama fonksiyonu zaten tüm harf/rakam dışı karakterleri atıp özetler; uzunluk kısıtı yoktur).
-- Migration IDEMPOTENT'tir (tekrar çalıştırılabilir).
-- ============================================================================
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------- 1) Özellik anahtarı: kripto_pqc_sekmesi
do $$
begin
  alter table public.ozellik_varsayilan_kapali drop constraint if exists ozellik_varsayilan_kapali_anahtar_chk;
  alter table public.ozellik_varsayilan_kapali
    add constraint ozellik_varsayilan_kapali_anahtar_chk check (ozellik_anahtari in (
      'hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
      'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
      'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi'));
end $$;

create or replace function public.owner_kapali_ozellik_ayarla(p_ozellik text, p_rol text, p_acik boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.'; end if;
  if p_ozellik is null or p_ozellik not in ('hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
       'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
       'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi') then
    raise exception 'Geçersiz özellik anahtarı.';
  end if;
  if p_rol is null or p_rol not in ('admin', 'manager', 'editor', 'special_user', 'user') then raise exception 'Geçersiz rol.'; end if;
  if p_ozellik in ('hesap_silme_onayi', 'yetki_ayarlari') and p_rol in ('special_user', 'user') then raise exception 'Bu özellik üye rolleri için tanımlı değil.'; end if;
  if p_ozellik in ('havastil_groq_kota', 'izleme_okuma_yonetimi', 'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'yonetim_medya_kota', 'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi') and p_rol <> 'admin' then
    raise exception 'Bu özellik yalnızca Yönetici (admin) rolü için tanımlıdır.';
  end if;
  insert into public.ozellik_varsayilan_kapali as o (ozellik_anahtari, rol, acik, guncelleyen_id)
  values (p_ozellik, p_rol, coalesce(p_acik, false), auth.uid())
  on conflict (ozellik_anahtari, rol) do update
    set acik = excluded.acik, guncelleyen_id = excluded.guncelleyen_id, updated_at = now();
end $$;
revoke all on function public.owner_kapali_ozellik_ayarla(text, text, boolean) from public, anon;
grant execute on function public.owner_kapali_ozellik_ayarla(text, text, boolean) to authenticated;

-- Varsayılan KAPALI: satır eklenmez (yoksa kapalı sayılır). Owner açarsa satır oluşur.
create or replace function public.kripto_pqc_yetkili()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.role = 'owner'
                      or (p.role = 'admin' and not coalesce(p.is_suspended, false)
                          and coalesce((select o.acik from public.ozellik_varsayilan_kapali o
                                         where o.ozellik_anahtari = 'kripto_pqc_sekmesi' and o.rol = 'admin'), false))
                     from public.profiles p where p.id = auth.uid()), false);
$$;
revoke all on function public.kripto_pqc_yetkili() from public, anon;
grant execute on function public.kripto_pqc_yetkili() to authenticated;

-- ---------------------------------------------------------------------------- 2a) Not kasası: kdf_alg genişletilir
do $$
declare c record;
begin
  -- Eski CHECK (kdf_alg = 'PBKDF2-SHA256') adı otomatik üretilmişti; adına güvenmeden kdf_alg'i kısıtlayan tüm CHECK'leri bul.
  for c in
    select con.conname
      from pg_constraint con
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any (con.conkey)
     where con.conrelid = 'public.not_kasasi'::regclass and con.contype = 'c' and a.attname = 'kdf_alg'
       and con.conname <> 'not_kasasi_kdf_alg_chk'
  loop
    execute format('alter table public.not_kasasi drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conname = 'not_kasasi_kdf_alg_chk' and conrelid = 'public.not_kasasi'::regclass) then
    alter table public.not_kasasi add constraint not_kasasi_kdf_alg_chk check (kdf_alg in ('PBKDF2-SHA256', 'PBKDF2-SHA384'));
  end if;
end $$;

-- ---------------------------------------------------------------------------- 2b) Kurtarma kiti: kit_kdf_alg + atomik yükseltme
alter table public.e2ee_kullanici_anahtarlari add column if not exists kit_kdf_alg text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'e2ee_kit_kdf_alg_chk' and conrelid = 'public.e2ee_kullanici_anahtarlari'::regclass) then
    alter table public.e2ee_kullanici_anahtarlari add constraint e2ee_kit_kdf_alg_chk check (kit_kdf_alg is null or kit_kdf_alg in ('PBKDF2-SHA256', 'PBKDF2-SHA384'));
  end if;
end $$;

-- Eski 4 parametreli sürüm kaldırılır (aynı adla iki aşırı yükleme çağrıyı belirsizleştirirdi); yenisi p_alg alır.
drop function if exists public.e2ee_kit_kaydet(text, text, text, integer);
create or replace function public.e2ee_kit_kaydet(p_sarili text, p_iv text, p_tuz text, p_tur integer, p_alg text default 'PBKDF2-SHA256')
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Oturum bulunamadı.'; end if;
  if public.is_demo() then raise exception 'Demo hesabı bu işlemi yapamaz.'; end if;
  if p_sarili is null or p_sarili !~ '^[A-Za-z0-9+/=]+$' or char_length(p_sarili) < 100 or char_length(p_sarili) > 8000 then raise exception 'Kit verisi geçerli değil.'; end if;
  if p_iv  is null or p_iv  !~ '^[A-Za-z0-9+/=]+$' or char_length(p_iv)  <> 16 then raise exception 'IV geçerli değil.'; end if;
  if p_tuz is null or p_tuz !~ '^[A-Za-z0-9+/=]+$' or char_length(p_tuz) < 16 or char_length(p_tuz) > 64 then raise exception 'Tuz geçerli değil.'; end if;
  if p_tur is null or p_tur < 200000 or p_tur > 5000000 then raise exception 'KDF turu geçerli değil.'; end if;
  if p_alg is null or p_alg not in ('PBKDF2-SHA256', 'PBKDF2-SHA384') then raise exception 'KDF algoritması geçerli değil.'; end if;
  update public.e2ee_kullanici_anahtarlari
     set kit_sarili = p_sarili, kit_iv = p_iv, kit_tuz = p_tuz, kit_kdf_tur = p_tur, kit_kdf_alg = p_alg, kit_surum = 1, kit_at = now()
   where kullanici_id = auth.uid();
  if not found then raise exception 'Önce şifreleme anahtarın oluşturulmalı; sayfayı yenileyip tekrar dene.'; end if;
end;
$$;
revoke all on function public.e2ee_kit_kaydet(text, text, text, integer, text) from public, anon;
grant execute on function public.e2ee_kit_kaydet(text, text, text, integer, text) to authenticated;

-- ATOMİK yükseltme (karşılaştır-ve-değiştir): yalnızca satır hâlâ istemcinin OKUDUĞU eski tuz+IV'de ve eski algoritmadaysa yazılır.
-- İki cihaz aynı anda yükseltmeye kalkarsa tek UPDATE kazanır (satır kilidi); kaybeden false alır ve hiçbir şey değişmez.
-- kit_at DEĞİŞMEZ: içerik aynı, yalnızca sarma değişti (kullanıcıya "yeni kod üretildi" izlenimi verilmez).
create or replace function public.e2ee_kit_kdf_yukselt(p_eski_tuz text, p_eski_iv text, p_sarili text, p_iv text, p_tuz text, p_tur integer, p_alg text)
returns boolean language plpgsql volatile security definer set search_path = public as $$
declare v_n integer;
begin
  if auth.uid() is null then raise exception 'Oturum bulunamadı.'; end if;
  if public.is_demo() then return false; end if;
  if p_sarili is null or p_sarili !~ '^[A-Za-z0-9+/=]+$' or char_length(p_sarili) < 100 or char_length(p_sarili) > 8000 then raise exception 'Kit verisi geçerli değil.'; end if;
  if p_iv  is null or p_iv  !~ '^[A-Za-z0-9+/=]+$' or char_length(p_iv)  <> 16 then raise exception 'IV geçerli değil.'; end if;
  if p_tuz is null or p_tuz !~ '^[A-Za-z0-9+/=]+$' or char_length(p_tuz) < 16 or char_length(p_tuz) > 64 then raise exception 'Tuz geçerli değil.'; end if;
  if p_eski_tuz is null or p_eski_iv is null then raise exception 'Eski kit bilgisi eksik.'; end if;
  if p_tur is null or p_tur < 200000 or p_tur > 5000000 then raise exception 'KDF turu geçerli değil.'; end if;
  if p_alg is distinct from 'PBKDF2-SHA384' then raise exception 'KDF algoritması geçerli değil.'; end if;
  update public.e2ee_kullanici_anahtarlari
     set kit_sarili = p_sarili, kit_iv = p_iv, kit_tuz = p_tuz, kit_kdf_tur = p_tur, kit_kdf_alg = p_alg
   where kullanici_id = auth.uid()
     and kit_tuz = p_eski_tuz and kit_iv = p_eski_iv
     and coalesce(kit_kdf_alg, 'PBKDF2-SHA256') = 'PBKDF2-SHA256';
  get diagnostics v_n = row_count;
  return v_n = 1;
end;
$$;
revoke all on function public.e2ee_kit_kdf_yukselt(text, text, text, text, text, integer, text) from public, anon;
grant execute on function public.e2ee_kit_kdf_yukselt(text, text, text, text, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------------- 3) 2FA yedek kodları: 80 bit (20 hex), XXXX-XXXX-XXXX-XXXX-XXXX
-- Doğrulama (yedek_kod_ile_2fa_kaldir) DEĞİŞMEZ: harf/rakam dışını atıp büyütür, sha256 (eski) / sha384+tuz (yeni) satırlarına bakar.
create or replace function public.yedek_kodlar_olustur()
returns text[]
language plpgsql
security definer
set search_path = public, extensions, auth
as $$
declare
  v_kodlar text[] := '{}';
  v_kod    text;
  v_ham    text;
  v_tuz    text;
  i        int;
begin
  if auth.uid() is null then
    raise exception 'Bu işlem için giriş yapmış olman gerekiyor.';
  end if;

  if not exists (
    select 1 from auth.mfa_factors
    where user_id = auth.uid() and factor_type = 'totp' and status = 'verified'
  ) then
    raise exception 'Yedek kod oluşturmak için önce 2FA''yı etkinleştirmelisin.';
  end if;

  delete from public.mfa_yedek_kodlar where user_id = auth.uid();

  update public.profiles
  set yedek_kod_basarisiz_sayisi = 0, yedek_kod_kilit_bitis = null
  where id = auth.uid();

  for i in 1..8 loop
    -- 10 bayt (80 bit) rastgelelik → 20 onaltılık hane; okunabilirlik için 4'lü bloklar.
    v_ham := upper(encode(gen_random_bytes(10), 'hex'));
    v_kod := substr(v_ham, 1, 4) || '-' || substr(v_ham, 5, 4) || '-' || substr(v_ham, 9, 4) || '-' || substr(v_ham, 13, 4) || '-' || substr(v_ham, 17, 4);
    v_kodlar := array_append(v_kodlar, v_kod);

    v_tuz := encode(gen_random_bytes(16), 'hex');
    insert into public.mfa_yedek_kodlar (user_id, kod_hash, hash_alg, kod_tuz)
    values (auth.uid(), encode(digest(v_tuz || ':' || v_ham, 'sha384'), 'hex'), 'sha384', v_tuz);
  end loop;

  return v_kodlar;
end;
$$;
revoke all on function public.yedek_kodlar_olustur() from public, anon;
grant execute on function public.yedek_kodlar_olustur() to authenticated;

-- ---------------------------------------------------------------------------- 4) Geçiş durumu sayaçları (yalnızca sayı; hiçbir anahtar/özet/kimlik döndürülmez)
create or replace function public.kripto_gecis_durumu()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.kripto_pqc_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'not_kasasi', coalesce((select jsonb_object_agg(a, n) from (select kdf_alg as a, count(*) as n from public.not_kasasi group by 1) t), '{}'::jsonb),
    'kurtarma_kiti', coalesce((select jsonb_object_agg(a, n) from (select coalesce(kit_kdf_alg, 'PBKDF2-SHA256') as a, count(*) as n
                                                                   from public.e2ee_kullanici_anahtarlari where kit_sarili is not null group by 1) t), '{}'::jsonb),
    'yedek_kodlari', coalesce((select jsonb_object_agg(a, n) from (select hash_alg as a, count(*) as n from public.mfa_yedek_kodlar group by 1) t), '{}'::jsonb),
    'silme_makbuzlari', coalesce((select jsonb_object_agg(a, n) from (select belge_hash_alg as a, count(*) as n from public.silme_makbuzlari group by 1) t), '{}'::jsonb),
    'olcum_zamani', now()
  );
end $$;
revoke all on function public.kripto_gecis_durumu() from public, anon;
grant execute on function public.kripto_gecis_durumu() to authenticated;

-- Doğrulama:
--   select kdf_alg, count(*) from public.not_kasasi group by 1;
--   select coalesce(kit_kdf_alg,'PBKDF2-SHA256'), count(*) from public.e2ee_kullanici_anahtarlari where kit_sarili is not null group by 1;
