-- 0196: 2FA yedek kodları 128 bit'e yükseltilir (eski: 80 bit). Idempotent; mevcut tablo/RPC imzaları değişmez.
-- Doğrulama (yedek_kod_ile_2fa_kaldir) kodu uzunluktan bağımsız normalize ettiği için eski kodlar çalışmaya devam eder
-- ta ki kullanıcı "yeni kod üret" diyene kadar (üretimde eskiler silinir).
create or replace function public.yedek_kodlar_olustur()
returns setof text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_ham text; v_kod text; v_tuz text; i int;
begin
  if v_uid is null then raise exception 'Oturum gerekli' using errcode = '28000'; end if;
  delete from public.mfa_yedek_kodlar where user_id = v_uid;
  update public.profiles set yedek_kod_basarisiz_sayisi = 0, yedek_kod_kilit_bitis = null where id = v_uid;
  for i in 1..8 loop
    v_ham := encode(extensions.gen_random_bytes(16), 'hex');           -- 128 bit
    v_tuz := encode(extensions.gen_random_bytes(16), 'hex');
    v_kod := upper(regexp_replace(v_ham, '(.{4})', '\1-', 'g'));
    v_kod := rtrim(v_kod, '-');
    insert into public.mfa_yedek_kodlar (user_id, kod_hash, hash_alg, kod_tuz, kullanildi_mi)
      values (v_uid, encode(extensions.digest(v_tuz || upper(v_ham), 'sha384'), 'hex'), 'sha384', v_tuz, false);
    return next v_kod;
  end loop;
end $$;
revoke all on function public.yedek_kodlar_olustur() from public, anon;
grant execute on function public.yedek_kodlar_olustur() to authenticated;
