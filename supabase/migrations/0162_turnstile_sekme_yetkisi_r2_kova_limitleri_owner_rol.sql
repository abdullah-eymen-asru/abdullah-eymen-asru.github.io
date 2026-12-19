-- ============================================================================
-- 0162_turnstile_sekme_yetkisi_r2_kova_limitleri_owner_rol.sql
-- Gereksinim: 0048, 0079, 0108, 0142, 0157–0161. Tekrar çalıştırmak güvenlidir (idempotent).
--
--  1) Yetki Ayarları › "Turnstile Güvenliği Sekmesi (Admin Erişimi)" anahtarı ('turnstile_sekmesi', yalnızca Yönetici sütunu).
--     Site Sahibi HER ZAMAN erişir; Yönetici yalnızca anahtar AÇIKSA (ve askıda değilse). Önceki davranış korunsun diye varsayılan AÇIK tohumlanır;
--     Site Sahibi kapatabilir. Turnstile RPC'leri ve RLS politikaları bu kapıya bağlanır (arayüzü atlayan doğrudan çağrılar da reddedilir).
--  2) R2 kova limitleri: r2_kova_limitleri tablosu + oku/kaydet RPC'leri — YALNIZCA Site Sahibi ve Yönetici (askıda olmayan).
--  3) admin_set_user_role: Site Sahibi askıdaki hedefin rolünü de değiştirebilir (kısıt yalnızca sıradan Yönetici içindir).
-- ============================================================================

-- ---------------------------------------------------------------------------- 1) Turnstile sekmesi anahtarı
do $$
begin
  alter table public.ozellik_varsayilan_kapali drop constraint if exists ozellik_varsayilan_kapali_anahtar_chk;
  alter table public.ozellik_varsayilan_kapali
    add constraint ozellik_varsayilan_kapali_anahtar_chk check (ozellik_anahtari in (
      'hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
      'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
      'turnstile_sekmesi'));
end $$;

create or replace function public.owner_kapali_ozellik_ayarla(p_ozellik text, p_rol text, p_acik boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.'; end if;
  if p_ozellik is null or p_ozellik not in ('hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
       'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota', 'turnstile_sekmesi') then
    raise exception 'Geçersiz özellik anahtarı.';
  end if;
  if p_rol is null or p_rol not in ('admin', 'manager', 'editor', 'special_user', 'user') then raise exception 'Geçersiz rol.'; end if;
  if p_ozellik in ('hesap_silme_onayi', 'yetki_ayarlari') and p_rol in ('special_user', 'user') then raise exception 'Bu özellik üye rolleri için tanımlı değil.'; end if;
  if p_ozellik in ('havastil_groq_kota', 'izleme_okuma_yonetimi', 'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'yonetim_medya_kota', 'turnstile_sekmesi') and p_rol <> 'admin' then
    raise exception 'Bu özellik yalnızca Yönetici (admin) rolü için tanımlıdır.';
  end if;
  insert into public.ozellik_varsayilan_kapali as o (ozellik_anahtari, rol, acik, guncelleyen_id)
  values (p_ozellik, p_rol, coalesce(p_acik, false), auth.uid())
  on conflict (ozellik_anahtari, rol) do update
    set acik = excluded.acik, guncelleyen_id = excluded.guncelleyen_id, updated_at = now();
end $$;
revoke all on function public.owner_kapali_ozellik_ayarla(text, text, boolean) from public, anon;
grant execute on function public.owner_kapali_ozellik_ayarla(text, text, boolean) to authenticated;

-- Varsayılan AÇIK (mevcut davranış bozulmasın): yalnızca satır yoksa eklenir; Site Sahibi'nin sonraki kararı ezilmez.
insert into public.ozellik_varsayilan_kapali (ozellik_anahtari, rol, acik)
values ('turnstile_sekmesi', 'admin', true)
on conflict (ozellik_anahtari, rol) do nothing;

create or replace function public.turnstile_sekmesi_yetkili()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.role = 'owner'
                      or (p.role = 'admin' and not coalesce(p.is_suspended, false)
                          and exists (select 1 from public.ozellik_varsayilan_kapali o
                                      where o.ozellik_anahtari = 'turnstile_sekmesi' and o.rol = 'admin' and o.acik))
                     from public.profiles p where p.id = auth.uid()), false);
$$;
revoke all on function public.turnstile_sekmesi_yetkili() from public, anon;
grant execute on function public.turnstile_sekmesi_yetkili() to authenticated;

-- Turnstile RPC'lerindeki "(is_owner() or is_admin())" denetimini yeni kapıyla değiştir (okuma/kaydetme/özet/geçmiş).
-- Silme/temizleme zaten yalnızca owner'dır. İkinci çalıştırmada eşleşme kalmaz → değişiklik olmaz.
do $$
declare r record; tanim text;
begin
  for r in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('turnstile_ayar_getir', 'turnstile_ayar_kaydet', 'turnstile_ozet', 'turnstile_gecmis_listele')
  loop
    tanim := pg_get_functiondef(r.oid);
    if position('(public.is_owner() or public.is_admin())' in tanim) > 0 then
      execute replace(tanim, '(public.is_owner() or public.is_admin())', 'public.turnstile_sekmesi_yetkili()');
    end if;
  end loop;
end $$;

do $$
begin
  if to_regclass('public.turnstile_ayarlari') is not null then
    drop policy if exists turnstile_ayarlari_yonetici_okur on public.turnstile_ayarlari;
    create policy turnstile_ayarlari_yonetici_okur on public.turnstile_ayarlari for select to authenticated
      using (public.turnstile_sekmesi_yetkili());
  end if;
  if to_regclass('public.turnstile_istatistik') is not null then
    drop policy if exists turnstile_istatistik_yonetici_okur on public.turnstile_istatistik;
    create policy turnstile_istatistik_yonetici_okur on public.turnstile_istatistik for select to authenticated
      using (public.turnstile_sekmesi_yetkili());
  end if;
end $$;

-- ---------------------------------------------------------------------------- 2) R2 kova limitleri
create table if not exists public.r2_kova_limitleri (
  kova          text primary key check (length(kova) between 1 and 80),
  etiket        text,
  kapasite_gb   numeric(12,3) not null default 10 check (kapasite_gb >= 0),
  aylik_a       bigint not null default 1000000  check (aylik_a >= 0),
  aylik_b       bigint not null default 10000000 check (aylik_b >= 0),
  guncelleyen_id uuid,
  updated_at    timestamptz not null default now()
);
alter table public.r2_kova_limitleri enable row level security;
revoke all on public.r2_kova_limitleri from public, anon, authenticated;

-- Yönetim kapısı: Site Sahibi her zaman; Yönetici askıda değilse.
create or replace function public.r2_kova_yonetim_yetkili()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.role = 'owner' or (p.role = 'admin' and not coalesce(p.is_suspended, false))
                     from public.profiles p where p.id = auth.uid()), false);
$$;
revoke all on function public.r2_kova_yonetim_yetkili() from public, anon;
grant execute on function public.r2_kova_yonetim_yetkili() to authenticated;

create or replace function public.r2_kova_limitleri_getir()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.r2_kova_yonetim_yetkili() then raise exception 'Bu işlem için yetkin yok.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('kova', kova, 'etiket', etiket, 'kapasite_gb', kapasite_gb,
                    'aylik_a', aylik_a, 'aylik_b', aylik_b, 'updated_at', updated_at) order by kova)
                   from public.r2_kova_limitleri), '[]'::jsonb);
end $$;
revoke all on function public.r2_kova_limitleri_getir() from public, anon;
grant execute on function public.r2_kova_limitleri_getir() to authenticated;

create or replace function public.r2_kova_limiti_kaydet(p_kova text, p_etiket text, p_kapasite_gb numeric, p_aylik_a bigint, p_aylik_b bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.r2_kova_yonetim_yetkili() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi ve Yönetici.' using errcode = '42501'; end if;
  if p_kova is null or btrim(p_kova) = '' or length(p_kova) > 80 then raise exception 'Geçersiz kova adı.'; end if;
  if p_kapasite_gb is null or p_kapasite_gb < 0 or p_kapasite_gb > 100000 then raise exception 'Kapasite (GB) 0–100000 arasında olmalı.'; end if;
  if p_aylik_a is null or p_aylik_a < 0 or p_aylik_b is null or p_aylik_b < 0 then raise exception 'Aylık işlem limitleri negatif olamaz.'; end if;
  insert into public.r2_kova_limitleri as k (kova, etiket, kapasite_gb, aylik_a, aylik_b, guncelleyen_id, updated_at)
  values (btrim(p_kova), nullif(btrim(coalesce(p_etiket, '')), ''), p_kapasite_gb, p_aylik_a, p_aylik_b, auth.uid(), now())
  on conflict (kova) do update
    set etiket = excluded.etiket, kapasite_gb = excluded.kapasite_gb, aylik_a = excluded.aylik_a, aylik_b = excluded.aylik_b,
        guncelleyen_id = excluded.guncelleyen_id, updated_at = now();
end $$;
revoke all on function public.r2_kova_limiti_kaydet(text, text, numeric, bigint, bigint) from public, anon;
grant execute on function public.r2_kova_limiti_kaydet(text, text, numeric, bigint, bigint) to authenticated;

-- ---------------------------------------------------------------------------- 3) Site Sahibi rol değiştirme
create or replace function public.admin_set_user_role(p_user_id uuid, p_new_role text)
returns void language plpgsql security definer set search_path = public as $$
declare hedef_mevcut_rol text;
begin
  if not (public.is_owner() or public.is_admin()) then
    raise exception 'Yetkisiz işlem: yalnızca Site Sahibi ya da Yönetici rol değiştirebilir.';
  end if;
  if p_new_role not in ('user', 'special_user', 'admin', 'editor', 'manager') then
    raise exception 'Geçersiz rol: % (owner rolü sadece owner_rolu_ver() ile verilebilir)', p_new_role;
  end if;
  select role into hedef_mevcut_rol from public.profiles where id = p_user_id;
  if hedef_mevcut_rol is null then raise exception 'Hedef kullanıcı bulunamadı.'; end if;
  if hedef_mevcut_rol = 'owner' then raise exception 'Owner rolü bu fonksiyonla değiştirilemez.'; end if;
  -- Askıdaki hedef: yalnızca Site Sahibi müdahale edebilir (sıradan Yönetici vaka sonuçlanana kadar bekler).
  if exists (select 1 from public.profiles where id = p_user_id and is_suspended) and not public.is_owner() then
    raise exception 'Bu kullanıcı şu anda askıda — önce ilgili denetim vakası sonuçlanmalı (admin_denetim tablosu).';
  end if;
  if p_new_role = 'admin' and hedef_mevcut_rol <> 'admin' and not public.is_owner() then
    raise exception 'Yetkisiz işlem: sadece Site Sahibi (owner) bir üyeyi Yönetici (admin) yapabilir.';
  end if;
  if hedef_mevcut_rol = 'admin' and p_new_role <> 'admin' and not public.is_owner() then
    raise exception 'Yetkisiz işlem: bir admin başka bir admin''in rolünü doğrudan değiştiremez. "Admin Güvenliği" sayfasından askıya alma/oylama sürecini başlat.';
  end if;
  update public.profiles set role = p_new_role where id = p_user_id;
end $$;
revoke all on function public.admin_set_user_role(uuid, text) from public, anon;
grant execute on function public.admin_set_user_role(uuid, text) to authenticated;
