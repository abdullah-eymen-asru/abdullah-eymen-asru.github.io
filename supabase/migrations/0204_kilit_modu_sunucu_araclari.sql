-- 0204: Kilit Modu açıkken sunucu araçları ("Sunucuyu uyandır", sunucuda dönüştürme/indirme/transkript)
-- Site Sahibi dışındakilere kapalıdır. 0203'ten sonra çalıştır. Tekrar çalıştırılabilir.
-- Bu alan ('araclar') istisna listesinde yoktur: kilit sırasında açılamaz.
create or replace function public.arac_yetkisi_var_mi(p_arac text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select p.role = 'owner'
        or (p_arac in ('transkript', 'medya_donustur', 'medya_indir', 'sunucu_uyandir')
            and p.role <> 'demo'
            and not coalesce(p.is_suspended, false)
            and not public.kilit_engeli('araclar')
            and exists (select 1 from public.ozellik_varsayilan_kapali o
                         where o.ozellik_anahtari = 'arac_' || p_arac and o.rol = p.role and o.acik))
    from public.profiles p where p.id = auth.uid()
  ), false);
$$;
revoke all on function public.arac_yetkisi_var_mi(text) from public, anon;
grant execute on function public.arac_yetkisi_var_mi(text) to authenticated;
notify pgrst, 'reload schema';
