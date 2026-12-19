-- ============================================================================
-- 0181 — GÜNDEM 360: "BİR ÇEKİM = 1 KOTA" (çekim oturumu)
-- Önkoşul: 0179, 0180. Tekrar çalıştırılabilir (idempotent).
--
-- Sorun: ücretsiz Cloudflare planında bir Worker çağrısı en çok ~50 alt-istek yapabildiği için çok kaynaklı bir çekim birkaç Worker çağrısına
-- bölünür (paralel parçalar + yedek turları). 0179'da her çağrı günlük kotadan 1 düşüyordu → tek "Yeni haberleri getir" 4–8 kota harcıyordu.
-- Çözüm: tarayıcı her çekim için rastgele bir "oturum" kimliği üretir ve tüm çağrılarda gönderir. Oturumun İLK çağrısı kotadan 1 düşer;
-- aynı oturumun sonraki çağrıları (en çok 20 devam, en çok 5 dk içinde) kotadan DÜŞMEZ. Süre/devam sınırı aşılırsa yeni oturum sayılır
-- (kimlik tekrar kullanılarak kota atlatılamaz). Sınır aşıldıysa (asildi) oturum kaydı silinir → devam çağrıları da reddedilir.
-- ============================================================================

create table if not exists public.gundem_cekim_oturum (
  user_id uuid not null references auth.users(id) on delete cascade,
  oturum text not null check (oturum ~ '^[A-Za-z0-9_-]{8,48}$'),
  ilk timestamptz not null default now(),
  devam integer not null default 0,
  primary key (user_id, oturum)
);
alter table public.gundem_cekim_oturum enable row level security;
revoke all on public.gundem_cekim_oturum from public, anon, authenticated;

drop function if exists public.gundem_istek_kullan();   -- aynı addaki parametresiz sürüm PostgREST'te belirsizlik yaratır

create or replace function public.gundem_istek_kullan(p_oturum text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_gun date := (now() at time zone 'utc')::date;
  v_sinir integer := 0; v_adet integer; v_sahip boolean; v_ilk boolean := false; v_devam integer;
  v_oturum text := case when p_oturum ~ '^[A-Za-z0-9_-]{8,48}$' then p_oturum else null end;
begin
  if v_uid is null or not public.gundem_yetkisi_var_mi() then
    return jsonb_build_object('izin', false);
  end if;
  v_sahip := exists (select 1 from public.profiles where id = v_uid and role = 'owner');
  if not v_sahip then
    select coalesce((select s.sinir from public.gundem_gunluk_sinir s where s.user_id = v_uid),
                    (select k.gunluk_istek from public.gundem_kota k where k.id), 0) into v_sinir;
  end if;

  -- Çekim oturumu: aynı oturumun devam çağrıları kotadan düşmez (süre + devam sayısı sınırlı).
  if v_oturum is not null then
    insert into public.gundem_cekim_oturum (user_id, oturum) values (v_uid, v_oturum) on conflict do nothing;
    get diagnostics v_devam = row_count;
    if v_devam = 1 then
      v_ilk := true;                                             -- oturumun ilk çağrısı: sayılır
    else
      update public.gundem_cekim_oturum set devam = devam + 1
       where user_id = v_uid and oturum = v_oturum and ilk > now() - interval '5 minutes' and devam < 20
       returning devam into v_devam;
      if v_devam is not null then
        select adet into v_adet from public.gundem_istek_sayac where user_id = v_uid and gun = v_gun;
        return jsonb_build_object('izin', true, 'asildi', false, 'kullanilan', coalesce(v_adet, 0), 'sinir', v_sinir, 'gun', v_gun, 'devam', true);
      end if;
      -- süre/devam sınırı aşıldı: oturum yeniden başlar ve sayılır
      update public.gundem_cekim_oturum set ilk = now(), devam = 0 where user_id = v_uid and oturum = v_oturum;
      v_ilk := true;
    end if;
  end if;

  insert into public.gundem_istek_sayac (user_id, gun, adet) values (v_uid, v_gun, 0) on conflict do nothing;
  update public.gundem_istek_sayac set adet = adet + 1
   where user_id = v_uid and gun = v_gun and (v_sinir = 0 or adet < v_sinir) returning adet into v_adet;
  if v_adet is null then
    if v_oturum is not null then delete from public.gundem_cekim_oturum where user_id = v_uid and oturum = v_oturum; end if;   -- sınır aşıldı: devam çağrıları da geçmesin
    select adet into v_adet from public.gundem_istek_sayac where user_id = v_uid and gun = v_gun;
    return jsonb_build_object('izin', true, 'asildi', true, 'kullanilan', v_adet, 'sinir', v_sinir, 'gun', v_gun);
  end if;
  if random() < 0.01 then
    delete from public.gundem_istek_sayac where gun < v_gun - 7;
    delete from public.gundem_cekim_oturum where ilk < now() - interval '1 day';
  end if;
  return jsonb_build_object('izin', true, 'asildi', false, 'kullanilan', v_adet, 'sinir', v_sinir, 'gun', v_gun, 'devam', false);
end $$;
revoke all on function public.gundem_istek_kullan(text) from public, anon;
grant execute on function public.gundem_istek_kullan(text) to authenticated;
