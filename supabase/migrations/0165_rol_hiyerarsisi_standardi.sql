-- ============================================================================
-- 0165 — TEK STANDART ROL HİYERARŞİSİ (tekrar çalıştırılabilir / idempotent)
-- ============================================================================
-- Sütun anahtarları (profiles.role) KORUNUR; arayüz etiketleri bunlara eşlenir:
--   owner (Site Sahibi) > admin (Yönetici) > manager (İçerik Sorumlusu) > editor (Editör)
--   > special_user (Özel Üye) > user (Üye) > demo (Demo)
-- Düzeltilen hata: "Rol değiştirilemedi: Geçersiz rol: editor / manager" — Eski bir admin_set_user_role()
-- sürümü (0001/0014/0016) canlı veritabanında kalmışsa editor/manager reddediliyordu. Bu dosya fonksiyonu,
-- CHECK kısıtını ve yan fonksiyonları tek kuralla yeniden tanımlar; kaç kez çalıştırılırsa çalıştırılsın aynı sonucu verir.
-- Kurallar:
--   * Site Sahibi: owner dışındaki herkesin rolünü değiştirir (admin yapar/alır); başka birini owner yapabilir (owner_rolu_ver).
--   * Site Sahibi KENDİ rolünü düşüremez (owner_kendi_rolunu_dusur artık her zaman reddeder; başkasını owner yapmak da onu etkilemez).
--   * Yönetici yalnızca KENDİSİNDEN ALT rolleri (manager → demo) yönetir; owner/admin'e dokunamaz, kimseyi admin/owner yapamaz.
-- ============================================================================

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check
  check (role in ('owner', 'admin', 'manager', 'editor', 'special_user', 'user', 'demo'));

create or replace function public.rol_seviyesi(p_rol text)
returns int language sql immutable set search_path = public as $$
  select case p_rol
    when 'owner' then 7 when 'admin' then 6 when 'manager' then 5 when 'editor' then 4
    when 'special_user' then 3 when 'user' then 2 when 'demo' then 1 else 0 end
$$;
grant execute on function public.rol_seviyesi(text) to authenticated;

create or replace function public.admin_set_user_role(p_user_id uuid, p_new_role text)
returns void language plpgsql security definer set search_path = public as $$
declare
  ben text; hedef text; ben_sv int; hedef_sv int; yeni_sv int;
begin
  select role into ben from public.profiles where id = auth.uid();
  if ben is null or ben not in ('owner', 'admin') or (ben = 'admin' and public.is_admin() is not true) then
    raise exception 'Yetkisiz işlem: yalnızca Site Sahibi ya da Yönetici rol değiştirebilir.' using errcode = '42501';
  end if;
  yeni_sv := public.rol_seviyesi(p_new_role);
  if yeni_sv = 0 then
    raise exception 'Geçersiz rol: % (geçerli: admin, manager, editor, special_user, user, demo)', p_new_role;
  end if;
  if p_new_role = 'owner' then
    raise exception 'Site Sahibi rolü yalnızca owner_rolu_ver() ile verilir.';
  end if;
  select role into hedef from public.profiles where id = p_user_id;
  if hedef is null then raise exception 'Hedef kullanıcı bulunamadı.'; end if;
  if hedef = 'owner' then raise exception 'Site Sahibi''nin rolü bu yoldan değiştirilemez.'; end if;
  if p_user_id = auth.uid() then raise exception 'Kendi rolünü bu yoldan değiştiremezsin.'; end if;
  ben_sv := public.rol_seviyesi(ben); hedef_sv := public.rol_seviyesi(hedef);
  if ben = 'admin' then
    if hedef_sv >= ben_sv then
      raise exception 'Yetkisiz işlem: Yönetici yalnızca kendinden alt rolleri yönetebilir (başka bir Yönetici''ye müdahale için "Admin Güvenliği").' using errcode = '42501';
    end if;
    if yeni_sv >= ben_sv then
      raise exception 'Yetkisiz işlem: yalnızca Site Sahibi bir üyeyi Yönetici yapabilir.' using errcode = '42501';
    end if;
  end if;
  if exists (select 1 from public.profiles where id = p_user_id and coalesce(is_suspended, false)) and ben <> 'owner' then
    raise exception 'Bu kullanıcı askıda — yalnızca Site Sahibi müdahale edebilir.';
  end if;
  update public.profiles set role = p_new_role where id = p_user_id;
end $$;
revoke all on function public.admin_set_user_role(uuid, text) from public, anon;
grant execute on function public.admin_set_user_role(uuid, text) to authenticated;

-- Site Sahibi kendi yetkisini düşüremez (arayüz butonu kaldırıldı; sunucu da reddeder).
create or replace function public.owner_kendi_rolunu_dusur(p_yeni_rol text)
returns void language plpgsql security definer set search_path = public as $$
begin
  raise exception 'Site Sahibi kendi yetkisini düşüremez. Başka birini Site Sahibi yapsan bile mevcut yetkin korunur.' using errcode = '42501';
end $$;
grant execute on function public.owner_kendi_rolunu_dusur(text) to authenticated;

-- Başka birini Site Sahibi yapar; çağıran owner'ın kendi rolü ASLA değişmez.
create or replace function public.owner_rolu_ver(p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then
    raise exception 'Yetkisiz işlem: yalnızca mevcut Site Sahibi yeni Site Sahibi atayabilir.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then raise exception 'Hedef kullanıcı bulunamadı.'; end if;
  update public.profiles set role = 'owner', is_suspended = false where id = p_user_id;
  insert into public.admin_denetim_log (denetim_id, olay, aktor_id, detay)
  values (null, 'owner_atandi', auth.uid(), jsonb_build_object('hedef_id', p_user_id));
end $$;
grant execute on function public.owner_rolu_ver(uuid) to authenticated;

-- Demo → normal rol: Site Sahibi admin'e kadar, Yönetici manager'a kadar atayabilir (owner için owner_rolu_ver).
create or replace function public.admin_demo_cikar(p_user_id uuid, p_yeni_rol text default 'user')
returns void language plpgsql security definer set search_path = public as $$
declare ben text;
begin
  select role into ben from public.profiles where id = auth.uid();
  if ben is null or ben not in ('owner', 'admin') then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if public.rol_seviyesi(p_yeni_rol) < 2 or p_yeni_rol = 'owner' then
    raise exception 'Geçersiz rol: % (geçerli: admin, manager, editor, special_user, user)', p_yeni_rol;
  end if;
  if ben = 'admin' and public.rol_seviyesi(p_yeni_rol) >= 6 then
    raise exception 'Yetkisiz işlem: yalnızca Site Sahibi Yönetici yapabilir.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id and role = 'demo') then raise exception 'Bu kullanıcı demo değil.'; end if;
  update public.profiles set role = p_yeni_rol where id = p_user_id and role = 'demo';
end $$;
grant execute on function public.admin_demo_cikar(uuid, text) to authenticated;

-- Rol → arayüz etiketi (tek kaynak; JS tarafı bu haritayı kullanır).
create or replace function public.rol_etiketi(p_rol text)
returns text language sql immutable set search_path = public as $$
  select case p_rol when 'owner' then 'Site Sahibi' when 'admin' then 'Yönetici' when 'manager' then 'İçerik Sorumlusu'
    when 'editor' then 'Editör' when 'special_user' then 'Özel Üye' when 'user' then 'Üye' when 'demo' then 'Demo' else p_rol end
$$;
grant execute on function public.rol_etiketi(text) to authenticated;
