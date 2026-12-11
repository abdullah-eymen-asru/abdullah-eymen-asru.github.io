-- ============================================================================
-- 0180 — GÜNDEM 360: (1) kullanıcının kendi günlük kotası: hangi kural geçerli + KALAN, (2) Site Sahibi için TÜM kullanıcıların günlük kota listesi
-- Önkoşul: 0179. Tekrar çalıştırılabilir (idempotent). "Gün" = UTC günü (00:00 UTC = TR 03:00).
--
-- gundem_istek_durumum() → { gun, kullanilan, sinir, kalan, kaynak }
--   kaynak: 'sahip' (site sahibi: sayılır, sınırlanmaz) | 'kisi' (kişiye özel kural) | 'genel' (genel günlük kota) | 'yok' (sınırsız)
--   kalan : sınır > 0 ise sinir - kullanilan (en az 0); sınırsızsa null.
-- gundem_gunluk_kota_listesi(p_q) → TÜM hesaplar (veri olsun olmasın): { id, eposta, ad, rol, sahip, erisim, gunluk:{sinir, bugun} } — yalnızca Site Sahibi.
-- ============================================================================

create or replace function public.gundem_istek_durumum()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_gun date := (now() at time zone 'utc')::date;
  v_sahip boolean; v_kisi integer; v_genel integer := 0; v_sinir integer := 0; v_kaynak text := 'yok'; v_adet integer := 0;
begin
  if v_uid is null then return null; end if;
  v_sahip := exists (select 1 from public.profiles where id = v_uid and role = 'owner');
  select s.sinir into v_kisi from public.gundem_gunluk_sinir s where s.user_id = v_uid;
  select coalesce(k.gunluk_istek, 0) into v_genel from public.gundem_kota k where k.id;
  select coalesce(c.adet, 0) into v_adet from public.gundem_istek_sayac c where c.user_id = v_uid and c.gun = v_gun;
  v_adet := coalesce(v_adet, 0);
  if v_sahip then v_kaynak := 'sahip'; v_sinir := 0;
  elsif v_kisi is not null then v_kaynak := case when v_kisi > 0 then 'kisi' else 'yok' end; v_sinir := v_kisi;
  elsif coalesce(v_genel, 0) > 0 then v_kaynak := 'genel'; v_sinir := v_genel;
  end if;
  return jsonb_build_object('gun', v_gun, 'kullanilan', v_adet, 'sinir', v_sinir, 'kaynak', v_kaynak,
                            'kalan', case when v_sinir > 0 then greatest(v_sinir - v_adet, 0) else null end);
end $$;
revoke all on function public.gundem_istek_durumum() from public, anon;
grant execute on function public.gundem_istek_durumum() to authenticated;

create or replace function public.gundem_gunluk_kota_listesi(p_q text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := lower(btrim(coalesce(p_q, '')));
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'utc_gun', (now() at time zone 'utc')::date,
    'genel', coalesce((select k.gunluk_istek from public.gundem_kota k where k.id), 0),
    'toplam', (select count(*) from public.profiles),
    'kullanicilar', coalesce((select jsonb_agg(x order by lower(coalesce(x->>'ad', x->>'eposta'))) from (
        select jsonb_build_object('id', p.id, 'eposta', p.email, 'ad', p.full_name, 'rol', p.role, 'sahip', p.role = 'owner',
               'erisim', public.gundem_erisim_modu(p.id),
               'gunluk', jsonb_build_object('sinir', gs.sinir, 'bugun', coalesce(sc.adet, 0))) as x
          from public.profiles p
          left join public.gundem_gunluk_sinir gs on gs.user_id = p.id
          left join public.gundem_istek_sayac sc on sc.user_id = p.id and sc.gun = (now() at time zone 'utc')::date
         where v_q = '' or position(v_q in lower(coalesce(p.email, '') || ' ' || coalesce(p.full_name, ''))) > 0
         order by (gs.user_id is not null) desc, coalesce(sc.adet, 0) desc, lower(coalesce(p.full_name, p.email))
         limit 500) t), '[]'::jsonb));
end $$;
revoke all on function public.gundem_gunluk_kota_listesi(text) from public, anon;
grant execute on function public.gundem_gunluk_kota_listesi(text) to authenticated;
