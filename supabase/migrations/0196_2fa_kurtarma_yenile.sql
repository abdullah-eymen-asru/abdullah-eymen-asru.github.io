-- 0196: 2FA yedek kodları 80 bit → 128 bit (32 hane, 8×4 blok). Mevcut imza (returns text[]) AYNEN korunur; 0171 gövdesinin tek farkı kod uzunluğudur.
-- Doğrulama kodu uzunluktan bağımsız normalize eder; eski 80 bit kodlar kullanıcı "yeni kod üret" diyene kadar çalışmaya devam eder.
-- Veritabanındaki mevcut sürümün dönüş tipi farklı olabilir (42P13) → önce güvenle düşürülür; aşağıda aynı imzayla yeniden oluşturulup yetkiler verilir.
drop function if exists public.yedek_kodlar_olustur();
create function public.yedek_kodlar_olustur()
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
    v_ham := upper(encode(gen_random_bytes(16), 'hex'));   -- 128 bit
    v_kod := substr(v_ham, 1, 4) || '-' || substr(v_ham, 5, 4) || '-' || substr(v_ham, 9, 4) || '-' || substr(v_ham, 13, 4) || '-'
          || substr(v_ham, 17, 4) || '-' || substr(v_ham, 21, 4) || '-' || substr(v_ham, 25, 4) || '-' || substr(v_ham, 29, 4);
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
