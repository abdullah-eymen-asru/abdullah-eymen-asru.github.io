-- 0215: Akademik Kütüphane Cloudflare D1'e taşındı. Kurallar (kim yetkili, kilit, 2FA…) Supabase'te kalır;
-- Worker hepsini TEK istekte, kullanıcının KENDİ oturumuyla buradan sorar. Tekrar çalıştırmak güvenlidir.
create or replace function public.akademik_bayraklar()
returns jsonb language sql stable set search_path = 'public'
as $$
  select jsonb_build_object(
    'sahip', coalesce(public.is_owner(), false), 'yetkili', coalesce(public.akademik_kutuphane_yetkili(), false),
    'ekip', coalesce(public.akademik_ekip_uyesi_mi(), false), 'eklenti', coalesce(public.akademik_eklenti_yetkili(), false),
    'gor', coalesce(public.gizli_goruntulenebilir_mi(), false), 'ikiAdim', public.aea_2fa_yeterli(),
    'demo', coalesce(public.is_demo(), false), 'kilit', coalesce(public.kilit_engeli('kutuphane'), false));
$$;
revoke all on function public.akademik_bayraklar() from public, anon;
grant execute on function public.akademik_bayraklar() to authenticated, service_role;
notify pgrst, 'reload schema';
