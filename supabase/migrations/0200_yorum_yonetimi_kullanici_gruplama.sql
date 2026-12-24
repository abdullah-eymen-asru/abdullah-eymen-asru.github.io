-- =====================================================================================================
-- 0200 · Yorum yönetimi: kullanıcı bazlı gruplama
-- yorum_yonetim_listele artık "yazar" (kullanıcının geri döndürülemez kısa özeti) döndürür: aynı adlı iki üye
-- karışmaz, takma ad değiştiren üye tek grupta kalır. Yetki ve süzme kuralları 0138 ile AYNIDIR.
-- Tekrar çalıştırmak güvenlidir.
-- =====================================================================================================
drop function if exists public.yorum_yonetim_listele(text, text[]);
create or replace function public.yorum_yonetim_listele(p_ara text default null, p_anahtarlar text[] default null)
returns table (id uuid, icerik_anahtari text, ad text, metin text, tarih date, gizli boolean, anonim boolean, rumuz boolean, ust_id uuid, yazar text)
language plpgsql stable security definer set search_path = public as $$
declare v_kalip text := nullif(btrim(coalesce(p_ara, '')), '');
begin
  if auth.uid() is null or not public._yorum_moderator() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if v_kalip is not null then v_kalip := '%' || replace(replace(replace(public._ara_norm(v_kalip), '\', '\\'), '%', '\%'), '_', '\_') || '%'; end if;
  return query select y.id, y.icerik_anahtari, coalesce(nullif(btrim(y.gorunen_ad), ''), 'Üye')::text, y.metin, (y.created_at at time zone 'Europe/Istanbul')::date, y.gizli, y.anonim, y.rumuz, y.ust_id,
      left(md5(coalesce(y.user_id::text, y.author_signature_hash, y.gorunen_ad, y.id::text)), 12)
    from public.yorumlar y
   where (y.user_id is null or not public.uye_gizli_mi(y.user_id) or public.gizli_goruntulenebilir_mi())
     and (v_kalip is null or public._ara_norm(y.metin) like v_kalip escape '\' or public._ara_norm(y.gorunen_ad) like v_kalip escape '\' or public._ara_norm(y.icerik_anahtari) like v_kalip escape '\'
          or y.icerik_anahtari = any (coalesce(p_anahtarlar, '{}'::text[])))
   order by y.created_at desc limit 1000;
end $$;
revoke all on function public.yorum_yonetim_listele(text, text[]) from public, anon;
grant execute on function public.yorum_yonetim_listele(text, text[]) to authenticated;
