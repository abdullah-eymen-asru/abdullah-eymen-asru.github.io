-- 0216: Akademik kayıtlar Cloudflare D1'de olduğundan, silme kuyruğundaki üyenin akademik PDF izni artık Supabase tablosuna değil
-- dosya yoluna bakar (yalnız Site Sahibi + üye kuyrukta + dosya o üyenin klasöründe). Tekrar çalıştırmak güvenlidir.
create or replace function public.hesap_silme_dosya_izinli_mi(p_user uuid, p_kaynak text, p_anahtar text)
returns boolean language plpgsql stable security definer set search_path to 'public'
as $$
begin
  if not public.is_owner() then return false; end if;
  if not exists (select 1 from public.hesap_silme_talepleri where user_id = p_user) then return false; end if;
  if p_kaynak = 'arsiv' then
    return exists (select 1 from public.r2_arsiv r where r.sahip_id = p_user and r.r2_key = p_anahtar);
  elsif p_kaynak = 'notek' then
    return exists (select 1 from public.not_ek_kayitlari n where n.user_id = p_user and n.r2_key = p_anahtar);
  elsif p_kaynak = 'akademik' then
    return starts_with(p_anahtar, 'akademik-kutuphane/users/' || p_user::text || '/') and position('..' in p_anahtar) = 0;
  end if;
  return false;
end;
$$;
notify pgrst, 'reload schema';
