-- 0197: Profil dosya yolu yeni R2 düzenine geçer: public|private/profil/belgeler/<kayit>/<ad>
-- (r2-arsiv-worker bu yolu üretir; eski profil/<kayit>/<ad> düzeni worker'da okuma yedeği olarak kalır). Idempotent.
create or replace function public.profil_dosya_coz(p_kayit text, p_ad text)
returns text language sql stable security definer set search_path = public as $$
  select 'public/profil/belgeler/' || k.id || '/' || p_ad
    from public.profil_kayitlari k
   where k.id = p_kayit and k.tur = 'oge' and k.bolum = 'belgeler' and k.is_public
     and public.profil_bolum_acik(k.bolum) and public.profil_klasor_acik(k.veri->>'klasor')
     and exists (select 1 from jsonb_array_elements(coalesce(k.veri->'dosyalar', '[]'::jsonb)) d where d->>'ad' = p_ad)
   limit 1;
$$;
revoke all on function public.profil_dosya_coz(text, text) from public, anon, authenticated;
grant execute on function public.profil_dosya_coz(text, text) to service_role;
