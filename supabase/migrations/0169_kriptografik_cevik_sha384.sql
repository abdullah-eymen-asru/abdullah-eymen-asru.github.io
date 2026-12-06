-- ============================================================================
-- 0169 — KRİPTOGRAFİK ÇEVİKLİK (PQC hazırlığı): yeni özetler SHA-384, eski kayıtlar SHA-256 olarak DOĞRULANMAYA devam eder
-- ============================================================================
-- Neden SHA-384? Grover algoritması bir n-bit özetin ön-görüntü direncini ~n/2 bite düşürür (SHA-256 → ~128 bit, SHA-384 → ~192 bit).
-- SHA-256 bugün kırık DEĞİLDİR; amaç, uzun ömürlü ispat kayıtlarında (silme makbuzu mührü) ve gizli-özet saklayan alanlarda
-- kuantum sonrası güvenlik payını artırmak ve algoritmayı KAYIT BAŞINA etiketleyerek ileride (SHA-512 / SHA3 / ML-DSA imza) geçişi kolaylaştırmaktır.
--
-- GERİYE DÖNÜK UYUMLULUK (hiçbir mevcut kayıt yeniden yazılmaz, hiçbir eski özet geçersiz olmaz):
--   • silme_makbuzlari.belge_hash_alg  : mevcut satırlar 'sha256' kalır (ADD COLUMN ... DEFAULT 'sha256'), yeni satırlar 'sha384' alır.
--                                        Kolon adı (belge_sha256_hash) uyumluluk için değişmez; içerdiği özetin türü belge_hash_alg ile belirtilir.
--                                        kimlik_hash (tuzlu SHA-256, e-posta ile aranabilir) bilerek DEĞİŞTİRİLMEDİ: tuz sabit ve aranabilirlik gerekir.
--   • mfa_yedek_kodlar.hash_alg / kod_tuz: mevcut kodlar 'sha256' (tuzsuz) kalır; yeni kodlar satır-tuzlu SHA-384 ile saklanır.
--   • havastil_groq_ayar.sir_ozeti     : eski 64-hex SHA-256 değeri geçerli kalır; yeni değerler 'sha384:<hex>' önekiyle yazılır.
-- Migration IDEMPOTENT'tir (tekrar çalıştırılabilir).
-- ============================================================================
create extension if not exists pgcrypto;

-- 1) Silme makbuzu mührü --------------------------------------------------------------------------------------------
alter table public.silme_makbuzlari add column if not exists belge_hash_alg text not null default 'sha256';
alter table public.silme_makbuzlari alter column belge_hash_alg set default 'sha384';   -- yalnızca YENİ satırlar için
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'silme_makbuzlari_belge_hash_alg_chk' and conrelid = 'public.silme_makbuzlari'::regclass) then
    alter table public.silme_makbuzlari add constraint silme_makbuzlari_belge_hash_alg_chk check (belge_hash_alg in ('sha256', 'sha384'));
  end if;
end $$;

create or replace function public._silme_makbuzu_hash(m public.silme_makbuzlari)
returns text language sql immutable set search_path = public as $$
  select encode(
    case when m.belge_hash_alg = 'sha384' then sha384(convert_to(x.metin, 'UTF8')) else sha256(convert_to(x.metin, 'UTF8')) end,
    'hex')
  from (select array_to_string(array[
    m.makbuz_no, m.kimlik_hash, m.silme_kaynagi, m.silme_turu, m.dogrulama_yontemi, m.islem_rolu,
    m.silinen_kategoriler::text, m.sistem_katmanlari::text, m.islem_zamani_utc, m.islem_zamani_tr
  ], '|') as metin) x;
$$;
revoke all on function public._silme_makbuzu_hash(public.silme_makbuzlari) from public, anon, authenticated;
create or replace function public._silme_makbuzu_ekle_tetik()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.makbuz_no is null or btrim(new.makbuz_no) = '' then new.makbuz_no := public._silme_makbuzu_no_uret(); end if;
  new.islem_zamani      := coalesce(new.islem_zamani, clock_timestamp());
  new.islem_zamani_utc  := coalesce(new.islem_zamani_utc, to_char(new.islem_zamani at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  new.islem_zamani_tr   := coalesce(new.islem_zamani_tr, to_char(new.islem_zamani at time zone 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI:SS.MS') || ' (UTC+3)');
  new.saklama_bitis     := coalesce(new.saklama_bitis, new.islem_zamani + make_interval(years => public.silme_makbuzu_saklama_yili()));
  new.belge_hash_alg    := coalesce(nullif(new.belge_hash_alg, ''), 'sha384');
  new.belge_sha256_hash := public._silme_makbuzu_hash(new);   -- kolon adı eski; özet türü belge_hash_alg'dedir
  return new;
end $$;
revoke all on function public._silme_makbuzu_ekle_tetik() from public, anon, authenticated;

create or replace function public._silme_makbuzu_degistirme_engelle()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'Silme makbuzları değiştirilemez (yasal ispat kaydı). Yalnızca silinebilir.' using errcode = '42501';
end $$;
revoke all on function public._silme_makbuzu_degistirme_engelle() from public, anon, authenticated;

drop trigger if exists silme_makbuzu_ekle on public.silme_makbuzlari;
create trigger silme_makbuzu_ekle before insert on public.silme_makbuzlari
  for each row execute function public._silme_makbuzu_ekle_tetik();
drop trigger if exists silme_makbuzu_degistirme_engeli on public.silme_makbuzlari;
create trigger silme_makbuzu_degistirme_engeli before update on public.silme_makbuzlari
  for each row execute function public._silme_makbuzu_degistirme_engelle();

-- RLS: yalnızca owner + admin (is_admin() owner'ı kapsar, askıdaki admin'i dışlar). Güncelleme politikası/yetkisi YOK.
revoke all on public.silme_makbuzlari from anon, authenticated;
revoke all on public.silme_makbuzu_silme_gunlugu from anon, authenticated;
grant select, insert, delete on public.silme_makbuzlari to authenticated;
grant select on public.silme_makbuzu_silme_gunlugu to authenticated;

drop policy if exists silme_makbuzlari_oku on public.silme_makbuzlari;
create policy silme_makbuzlari_oku on public.silme_makbuzlari for select to authenticated using (public.is_admin());
drop policy if exists silme_makbuzlari_ekle on public.silme_makbuzlari;
create policy silme_makbuzlari_ekle on public.silme_makbuzlari for insert to authenticated with check (public.is_admin());
drop policy if exists silme_makbuzlari_sil on public.silme_makbuzlari;
create policy silme_makbuzlari_sil on public.silme_makbuzlari for delete to authenticated using (public.is_admin());
drop policy if exists silme_makbuzu_silme_gunlugu_oku on public.silme_makbuzu_silme_gunlugu;
create policy silme_makbuzu_silme_gunlugu_oku on public.silme_makbuzu_silme_gunlugu for select to authenticated using (public.is_admin());

-- ─── C) Makbuz üretimi (YALNIZCA service_role / Edge Function) ───────────────────────────────────────────────────────────
-- Kimlik özeti: SHA-256(tuz ':kimlik:' küçük-harf-e-posta). E-posta yoksa kullanıcı kimliği (uuid) kullanılır.
create or replace function public._silme_kimlik_hash(p_eposta text, p_user uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare t text; k text := lower(btrim(coalesce(nullif(btrim(p_eposta), ''), p_user::text, '')));
begin
  select tuz into t from public.silme_makbuzu_tuzu where id;
  return encode(sha256(convert_to(coalesce(t, '') || ':kimlik:' || k, 'UTF8')), 'hex');
end $$;
revoke all on function public._silme_kimlik_hash(text, uuid) from public, anon, authenticated;

-- Makbuzun dışarı verilen (kişisel veri içermeyen) JSON biçimi.
create or replace function public._silme_makbuzu_json(m public.silme_makbuzlari)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', m.id,
    'makbuz_no', m.makbuz_no,
    'kimlik_hash', m.kimlik_hash,
    'silme_kaynagi', m.silme_kaynagi,
    'silme_turu', m.silme_turu,
    'dogrulama_yontemi', m.dogrulama_yontemi,
    'islem_rolu', m.islem_rolu,
    'silinen_kategoriler', m.silinen_kategoriler,
    'sistem_katmanlari', m.sistem_katmanlari,
    'silinen_ozet', m.silinen_ozet,
    'neden', m.neden,
    'islem_zamani', m.islem_zamani,
    'islem_zamani_utc', m.islem_zamani_utc,
    'islem_zamani_tr', m.islem_zamani_tr,
    'saklama_bitis', m.saklama_bitis,
    'belge_sha256_hash', m.belge_sha256_hash,
    'butunluk_ok', (m.belge_sha256_hash = public._silme_makbuzu_hash(m))
  );
$$;
revoke all on function public._silme_makbuzu_ekle_tetik() from public, anon, authenticated;
create or replace function public._silme_makbuzu_json(m public.silme_makbuzlari)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', m.id,
    'makbuz_no', m.makbuz_no,
    'kimlik_hash', m.kimlik_hash,
    'silme_kaynagi', m.silme_kaynagi,
    'silme_turu', m.silme_turu,
    'dogrulama_yontemi', m.dogrulama_yontemi,
    'islem_rolu', m.islem_rolu,
    'silinen_kategoriler', m.silinen_kategoriler,
    'sistem_katmanlari', m.sistem_katmanlari,
    'silinen_ozet', m.silinen_ozet,
    'neden', m.neden,
    'islem_zamani', m.islem_zamani,
    'islem_zamani_utc', m.islem_zamani_utc,
    'islem_zamani_tr', m.islem_zamani_tr,
    'saklama_bitis', m.saklama_bitis,
    'belge_sha256_hash', m.belge_sha256_hash,
    'belge_hash_alg', m.belge_hash_alg,
    'butunluk_ok', (m.belge_sha256_hash = public._silme_makbuzu_hash(m))
  );
$$;
revoke all on function public._silme_makbuzu_json(public.silme_makbuzlari) from public, anon, authenticated;

-- 2) 2FA yedek kodları ----------------------------------------------------------------------------------------------
alter table public.mfa_yedek_kodlar add column if not exists hash_alg text not null default 'sha256';
alter table public.mfa_yedek_kodlar add column if not exists kod_tuz  text;
alter table public.mfa_yedek_kodlar alter column hash_alg set default 'sha384';   -- yalnızca YENİ satırlar için
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'mfa_yedek_kodlar_hash_alg_chk' and conrelid = 'public.mfa_yedek_kodlar'::regclass) then
    alter table public.mfa_yedek_kodlar add constraint mfa_yedek_kodlar_hash_alg_chk check (hash_alg in ('sha256', 'sha384'));
  end if;
end $$;
create or replace function public.yedek_kod_ile_2fa_kaldir(p_kod text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions, auth
as $$
declare
  v_normalized text;
  v_hash       text;   -- eski (SHA-256, tuzsuz) kodlar için
  v_id         uuid;
  v_kilit_bitis timestamptz;
  v_basarisiz  int;
begin
  if auth.uid() is null then
    raise exception 'Bu işlem için giriş yapmış olman gerekiyor.';
  end if;

  -- YENİ: art arda çok fazla başarısız denemeden sonra geçici kilit.
  select yedek_kod_kilit_bitis into v_kilit_bitis
  from public.profiles where id = auth.uid();

  if v_kilit_bitis is not null and v_kilit_bitis > now() then
    raise exception 'Çok fazla hatalı deneme. Lütfen % dakika sonra tekrar dene.',
      ceil(extract(epoch from (v_kilit_bitis - now())) / 60);
  end if;

  -- "XXXXX-XXXXX" biçiminde gösterilir ama kullanıcı boşluklu/tiresiz de
  -- yapıştırabilir -> harf/rakam dışındaki her şeyi at, büyük harfe çevir.
  v_normalized := upper(regexp_replace(coalesce(p_kod, ''), '[^a-zA-Z0-9]', '', 'g'));
  if v_normalized = '' then
    raise exception 'Geçersiz kod.';
  end if;

  v_hash := encode(digest(v_normalized, 'sha256'), 'hex');

  -- Eski satırlar: SHA-256(kod). Yeni satırlar: SHA-384(kod_tuz || ':' || kod). Her kullanıcıda en çok 8 satır olduğundan tarama ucuzdur.
  select id into v_id
  from public.mfa_yedek_kodlar
  where user_id = auth.uid() and kullanildi_mi = false
    and ((hash_alg = 'sha256' and kod_hash = v_hash)
      or (hash_alg = 'sha384' and kod_hash = encode(digest(coalesce(kod_tuz, '') || ':' || v_normalized, 'sha384'), 'hex')))
  limit 1;

  if v_id is null then
    -- YENİ: başarısız deneme sayacını artır, eşiğe ulaştıysa kilitle.
    update public.profiles
    set yedek_kod_basarisiz_sayisi = yedek_kod_basarisiz_sayisi + 1,
        yedek_kod_kilit_bitis = case
          when yedek_kod_basarisiz_sayisi + 1 >= 10 then now() + interval '15 minutes'
          else yedek_kod_kilit_bitis
        end
    where id = auth.uid()
    returning yedek_kod_basarisiz_sayisi into v_basarisiz;

    if v_basarisiz >= 10 then
      raise exception 'Çok fazla hatalı deneme. Lütfen 15 dakika sonra tekrar dene.';
    end if;
    raise exception 'Kod geçersiz ya da daha önce kullanılmış.';
  end if;

  -- Doğru kod: sayaç/kilit sıfırlanır.
  update public.profiles
  set yedek_kod_basarisiz_sayisi = 0, yedek_kod_kilit_bitis = null
  where id = auth.uid();

  update public.mfa_yedek_kodlar
  set kullanildi_mi = true, kullanilma_tarihi = now()
  where id = v_id;

  -- Kurtarma senaryosu: authenticator'a erişim yok -> TOTP faktörünü
  -- kaldır ki oturum AAL2 beklemeden devam edebilsin (bkz. dosya başındaki
  -- açıklama). mfa_challenges FK cascade ile zaten temizlenir ama
  -- savunma amaçlı burada da açıkça siliniyor.
  delete from auth.mfa_challenges where factor_id in (
    select id from auth.mfa_factors where user_id = auth.uid() and factor_type = 'totp'
  );
  delete from auth.mfa_factors where user_id = auth.uid() and factor_type = 'totp';

  -- 2FA zaten kapandığı için kalan kodların artık bir anlamı yok.
  delete from public.mfa_yedek_kodlar where user_id = auth.uid();

  return true;
end;
$$;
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

  -- Yeni set eskisinin YERİNE geçer: unutulmuş/ekran görüntüsü alınmış
  -- eski kodların süresiz geçerli kalmaması için hepsi silinir.
  delete from public.mfa_yedek_kodlar where user_id = auth.uid();

  -- YENİ (bkz. migration 0035): yeni set üretilince deneme sayacı/kilit de sıfırlanır.
  update public.profiles
  set yedek_kod_basarisiz_sayisi = 0, yedek_kod_kilit_bitis = null
  where id = auth.uid();

  for i in 1..8 loop
    -- 5 byte (40 bit) rastgelelik, okunabilirlik için "XXXXX-XXXXX" biçimi.
    v_ham := upper(encode(gen_random_bytes(5), 'hex'));
    v_kod := substr(v_ham, 1, 5) || '-' || substr(v_ham, 6, 5);
    v_kodlar := array_append(v_kodlar, v_kod);

    v_tuz := encode(gen_random_bytes(16), 'hex');
    insert into public.mfa_yedek_kodlar (user_id, kod_hash, hash_alg, kod_tuz)
    values (auth.uid(), encode(digest(v_tuz || ':' || v_ham, 'sha384'), 'hex'), 'sha384', v_tuz);
  end loop;

  return v_kodlar;
end;
$$;

-- 3) Havastil sayaç sırrı özeti -------------------------------------------------------------------------------------
create or replace function public.havastil_groq_say(
  p_model text, p_basari boolean, p_token_giris integer default 0, p_token_cikis integer default 0,
  p_limit_istek integer default null, p_kalan_istek integer default null, p_limit_token integer default null, p_kalan_token integer default null,
  p_sir text default null)
returns void language plpgsql security definer set search_path = public as $$
declare ozet text; gun_ date := (now() at time zone 'utc')::date;
begin
  if not public.havastil_yetkisi_var_mi() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  select a.sir_ozeti into ozet from public.havastil_groq_ayar a where a.id = 1;
  -- 'sha384:<hex>' = yeni biçim; öneksiz 64-hex = eski SHA-256 (geriye dönük uyumlu).
  if ozet is not null and (p_sir is null or
       (case when ozet like 'sha384:%' then 'sha384:' || encode(sha384(convert_to(p_sir, 'utf8')), 'hex')
             else encode(sha256(convert_to(p_sir, 'utf8')), 'hex') end) <> ozet) then
    raise exception 'Sayaç anahtarı geçersiz.' using errcode = '42501';
  end if;
  if p_model is null or char_length(btrim(p_model)) = 0 then return; end if;
  insert into public.havastil_groq_sayac as s (gun, model, istek, basarili, hatali, token_giris, token_cikis)
  values (gun_, left(btrim(p_model), 60), 1, case when p_basari then 1 else 0 end, case when p_basari then 0 else 1 end,
          greatest(0, least(coalesce(p_token_giris, 0), 1000000)), greatest(0, least(coalesce(p_token_cikis, 0), 1000000)))
  on conflict (gun, model) do update set
    istek = s.istek + 1, basarili = s.basarili + excluded.basarili, hatali = s.hatali + excluded.hatali,
    token_giris = s.token_giris + excluded.token_giris, token_cikis = s.token_cikis + excluded.token_cikis;
  if p_limit_istek is not null or p_kalan_istek is not null or p_limit_token is not null or p_kalan_token is not null then
    update public.havastil_groq_ayar set son_limit = jsonb_build_object('zaman', now(), 'limit_istek', p_limit_istek, 'kalan_istek', p_kalan_istek, 'limit_token', p_limit_token, 'kalan_token', p_kalan_token) where id = 1;
  end if;
  delete from public.havastil_groq_sayac where gun < gun_ - 400;   -- tablo şişmesin
end $$;
create or replace function public.owner_havastil_groq_sayac_sir_ayarla(p_sir text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.' using errcode = '42501'; end if;
  update public.havastil_groq_ayar set sir_ozeti = case when p_sir is null or btrim(p_sir) = '' then null else 'sha384:' || encode(sha384(convert_to(btrim(p_sir), 'utf8')), 'hex') end where id = 1;
end $$;

-- Doğrulama:  select belge_hash_alg, count(*) from public.silme_makbuzlari group by 1;  select hash_alg, count(*) from public.mfa_yedek_kodlar group by 1;
