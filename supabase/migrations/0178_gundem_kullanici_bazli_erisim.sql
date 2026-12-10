-- ============================================================================
-- 0178 — GÜNDEM 360: KULLANICI BAZLI ERİŞİM (Site Sahibi)
-- Önkoşul: 0175, 0177 (+ 0059/0060 özellik tabloları). Tekrar çalıştırılabilir (idempotent).
--
-- Rol için "Gündem 360" kapalı olsa bile Site Sahibi tek bir kullanıcıya ÖZEL İZİN verebilir; rol için açık olsa bile tek bir kullanıcıyı
-- KAPATABİLİR. Mevcut, kanıtlanmış tablolar kullanılır (yeni sistem yok):
--   ozellik_kullanici_izinleri  (satır = bu kullanıcı için ÖZEL AÇIK)       ozellik_kullanici_kisitlari (satır = bu kullanıcı için KAPALI)
-- Karar sırası: owner → (rol satırı) · diğerleri → demo/askıda ise HAYIR · kullanıcı kısıtı varsa HAYIR · özel izin varsa EVET · rol açıksa EVET.
-- Hem panel hem Worker bu TEK işlevi (gundem_yetkisi_var_mi) çağırdığı için iki yerde de aynen uygulanır.
-- ============================================================================

create or replace function public.gundem_yetkisi_var_mi()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
             when p.role = 'owner' then coalesce((select o.acik from public.ozellik_varsayilan_kapali o
                                                   where o.ozellik_anahtari = 'gundem_360' and o.rol = 'owner'), true)
             else (p.role <> 'demo'
                   and not coalesce(p.is_suspended, false)
                   and not exists (select 1 from public.ozellik_kullanici_kisitlari k
                                    where k.ozellik_anahtari = 'gundem_360' and k.user_id = p.id)
                   and (exists (select 1 from public.ozellik_kullanici_izinleri i
                                 where i.ozellik_anahtari = 'gundem_360' and i.user_id = p.id)
                        or exists (select 1 from public.ozellik_varsayilan_kapali o
                                    where o.ozellik_anahtari = 'gundem_360' and o.rol = p.role and o.acik)))
           end
    from public.profiles p where p.id = auth.uid()
  ), false);
$$;
revoke all on function public.gundem_yetkisi_var_mi() from public, anon;
grant execute on function public.gundem_yetkisi_var_mi() to authenticated;

-- Bir kullanıcının Gündem 360 erişim biçimi: 'rol' (rol ayarını izler) | 'ac' (özel izin) | 'kapat' (kullanıcı kapalı)
create or replace function public.gundem_erisim_modu(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from public.ozellik_kullanici_kisitlari k where k.ozellik_anahtari = 'gundem_360' and k.user_id = p_user) then 'kapat'
    when exists (select 1 from public.ozellik_kullanici_izinleri i where i.ozellik_anahtari = 'gundem_360' and i.user_id = p_user) then 'ac'
    else 'rol' end;
$$;
revoke all on function public.gundem_erisim_modu(uuid) from public, anon, authenticated;

create or replace function public.gundem_erisim_ayarla(p_user uuid, p_mod text)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if p_mod is null or p_mod not in ('rol', 'ac', 'kapat') then raise exception 'Geçersiz mod.'; end if;
  if p_user is null or not exists (select 1 from public.profiles where id = p_user) then raise exception 'Kullanıcı bulunamadı.'; end if;
  if public.gundem_sahip_mi(p_user) then raise exception 'Site Sahibi için kullanıcı bazlı ayar yok (Yetki Ayarları › Özellikler).'; end if;
  delete from public.ozellik_kullanici_izinleri  where ozellik_anahtari = 'gundem_360' and user_id = p_user;
  delete from public.ozellik_kullanici_kisitlari where ozellik_anahtari = 'gundem_360' and user_id = p_user;
  if p_mod = 'ac' then
    insert into public.ozellik_kullanici_izinleri (ozellik_anahtari, user_id, guncelleyen_id) values ('gundem_360', p_user, auth.uid());
  elsif p_mod = 'kapat' then
    insert into public.ozellik_kullanici_kisitlari (ozellik_anahtari, user_id, guncelleyen_id) values ('gundem_360', p_user, auth.uid());
  end if;
end $$;
revoke all on function public.gundem_erisim_ayarla(uuid, text) from public, anon;
grant execute on function public.gundem_erisim_ayarla(uuid, text) to authenticated;

-- Kullanıcı arama (yalnızca Site Sahibi): erişim/kural vermek için herhangi bir hesabı bulur.
create or replace function public.gundem_kullanici_ara(p_q text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := btrim(coalesce(p_q, ''));
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if char_length(v_q) < 2 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'eposta', p.email, 'ad', p.full_name, 'rol', p.role,
                      'erisim', public.gundem_erisim_modu(p.id), 'sahip', p.role = 'owner') order by p.full_name nulls last, p.email)
                   from (select * from public.profiles
                          where position(lower(replace(replace(v_q, '%', ''), '_', '')) in lower(coalesce(email, '') || ' ' || coalesce(full_name, ''))) > 0
                          limit 20) p), '[]'::jsonb);
end $$;
revoke all on function public.gundem_kullanici_ara(text) from public, anon;
grant execute on function public.gundem_kullanici_ara(text) to authenticated;

-- Yönetim özeti: kullanıcı satırlarına 'erisim' ekler; yalnızca veri/kural değil özel izin/kapatma olan hesaplar da listelenir.
create or replace function public.gundem_yonetim_ozet()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'kota', (select to_jsonb(k) - 'id' - 'guncelleyen_id' from public.gundem_kota k where k.id),
    'toplam', jsonb_build_object('kullanici', (select count(*) from public.gundem_kullanici), 'bayt', (select coalesce(sum(pg_column_size(g)), 0) from public.gundem_kullanici g),
                                 'akis_bayt', (select coalesce(sum(pg_column_size(a)), 0) from public.gundem_akis a)),
    'kullanicilar', coalesce((select jsonb_agg(x order by (x->>'bayt')::bigint desc) from (
        select jsonb_build_object('id', p.id, 'eposta', p.email, 'ad', p.full_name, 'rol', p.role,
          'okunan', coalesce(jsonb_array_length(gk.okunanlar), 0), 'yerimi', coalesce(jsonb_array_length(gk.yer_imleri), 0),
          'ozel', coalesce(jsonb_array_length(gk.ozel_kaynaklar), 0), 'bayt', coalesce(pg_column_size(gk), 0), 'guncelleme', gk.guncelleme,
          'erisim', public.gundem_erisim_modu(p.id),
          'kural', case when k.user_id is null then null else jsonb_build_object('kayit_acik', k.kayit_acik, 'okunan_azami', k.okunan_azami,
                   'yerimi_azami', k.yerimi_azami, 'ozel_azami', k.ozel_azami, 'aciklama', k.aciklama) end) as x
        from public.profiles p
        left join public.gundem_kullanici gk on gk.user_id = p.id
        left join public.gundem_kullanici_kural k on k.user_id = p.id
        where gk.user_id is not null or k.user_id is not null or public.gundem_erisim_modu(p.id) <> 'rol'
        limit 1000) t), '[]'::jsonb));
end $$;
revoke all on function public.gundem_yonetim_ozet() from public, anon;
grant execute on function public.gundem_yonetim_ozet() to authenticated;
