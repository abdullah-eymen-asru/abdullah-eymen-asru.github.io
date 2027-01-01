-- 0212: R2 Dosya Yöneticisi'nde üyeye özel klasörler.
-- Yükleme yetkisi olan her üyenin "Üyeler/<Ad Soyad>/" klasörü kendiliğinden açılır. Ad değişince klasör adı da değişir;
-- üye silinince (dosyaları hesap silme akışıyla temizlendikten sonra) boş klasörü kaldırılır, dosya bırakıldıysa klasör anonimleşir.
-- R2'deki nesne anahtarları değişmez (klasörler yalnızca veritabanındadır; taşıma ücreti yoktur). Tekrar çalıştırmak güvenlidir.

alter table public.r2_arsiv add column if not exists uye_klasoru uuid;
create unique index if not exists r2_arsiv_uye_klasoru_uq on public.r2_arsiv (uye_klasoru) where uye_klasoru is not null;

-- Klasör adı olarak güvenli ve o klasörde benzersiz ad üretir
create or replace function public.r2_arsiv_bos_ad(p_yol text, p_istek text, p_haric uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare v_kok text; v_ad text; n int := 1;
begin
  v_kok := left(btrim(regexp_replace(coalesce(p_istek, ''), '[/\\[:cntrl:]]', ' ', 'g')), 120);
  if v_kok in ('', '.', '..') or lower(v_kok) = '.ozel' then v_kok := 'Üye'; end if;
  v_ad := v_kok;
  while exists (select 1 from public.r2_arsiv where klasor_yolu = p_yol and lower(ad) = lower(v_ad) and id is distinct from p_haric) loop
    n := n + 1; v_ad := v_kok || ' (' || n || ')';
  end loop;
  return v_ad;
end $$;
revoke all on function public.r2_arsiv_bos_ad(text, text, uuid) from public, anon, authenticated;

-- Çağıranın klasör yolunu döndürür; yoksa açar. Yükleme yetkisi yoksa null.
create or replace function public.r2_arsiv_klasorum()
returns text language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v record; v_kok record; v_kok_yolu text; v_ad text;
begin
  if v_uid is null or not public.r2_arsiv_yetkim('yukle') then return null; end if;
  select klasor_yolu, ad into v from public.r2_arsiv where uye_klasoru = v_uid;
  if found then return v.klasor_yolu || v.ad || '/'; end if;

  perform pg_advisory_xact_lock(hashtext('r2_uye_klasoru'));
  select klasor_yolu, ad into v from public.r2_arsiv where uye_klasoru = v_uid;
  if found then return v.klasor_yolu || v.ad || '/'; end if;

  select tur, ad into v_kok from public.r2_arsiv where klasor_yolu = '' and lower(ad) = lower('Üyeler');
  if not found then
    insert into public.r2_arsiv (tur, ad, klasor_yolu) values ('klasor', 'Üyeler', '');
    v_kok_yolu := 'Üyeler/';
  elsif v_kok.tur = 'klasor' then
    v_kok_yolu := v_kok.ad || '/';
  else
    return null;   -- kökte "Üyeler" adlı bir DOSYA var: klasör açılamaz
  end if;

  v_ad := public.r2_arsiv_bos_ad(v_kok_yolu, (select full_name from public.profiles where id = v_uid));
  insert into public.r2_arsiv (tur, ad, klasor_yolu, sahip_id, uye_klasoru) values ('klasor', v_ad, v_kok_yolu, v_uid, v_uid);
  return v_kok_yolu || v_ad || '/';
end $$;
revoke all on function public.r2_arsiv_klasorum() from public, anon;
grant execute on function public.r2_arsiv_klasorum() to authenticated;

-- Bir klasörü (ve altındaki yolları) yeni ada taşır
create or replace function public.r2_arsiv_uye_klasor_adla(p_uid uuid, p_istek text, p_birak boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare v record; v_ad text; v_eski text; v_yeni text;
begin
  select id, ad, klasor_yolu into v from public.r2_arsiv where uye_klasoru = p_uid for update;
  if not found then return; end if;
  v_ad := public.r2_arsiv_bos_ad(v.klasor_yolu, p_istek, v.id);
  v_eski := v.klasor_yolu || v.ad || '/';
  v_yeni := v.klasor_yolu || v_ad || '/';
  update public.r2_arsiv set ad = v_ad, uye_klasoru = case when p_birak then null else uye_klasoru end where id = v.id;
  if v_eski <> v_yeni then
    update public.r2_arsiv set klasor_yolu = v_yeni || substr(klasor_yolu, length(v_eski) + 1) where starts_with(klasor_yolu, v_eski);
  end if;
end $$;
revoke all on function public.r2_arsiv_uye_klasor_adla(uuid, text, boolean) from public, anon, authenticated;

create or replace function public.r2_arsiv_uye_adi_degisti()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.r2_arsiv_uye_klasor_adla(new.id, new.full_name);
  return new;
end $$;
drop trigger if exists trg_r2_uye_klasoru_ad on public.profiles;
-- full_name türetilmiş sütun olabileceği için "update of full_name" yerine her güncellemede WHEN koşulu kullanılır
create trigger trg_r2_uye_klasoru_ad after update on public.profiles
  for each row when (old.full_name is distinct from new.full_name) execute function public.r2_arsiv_uye_adi_degisti();

create or replace function public.r2_arsiv_uye_silindi()
returns trigger language plpgsql security definer set search_path = public as $$
declare v record; v_yol text;
begin
  select id, ad, klasor_yolu into v from public.r2_arsiv where uye_klasoru = old.id;
  if not found then return old; end if;
  v_yol := v.klasor_yolu || v.ad || '/';
  if not exists (select 1 from public.r2_arsiv where tur = 'dosya' and starts_with(klasor_yolu, v_yol)) then
    delete from public.r2_arsiv where starts_with(klasor_yolu, v_yol);
    delete from public.r2_arsiv where id = v.id;
  else
    perform public.r2_arsiv_uye_klasor_adla(old.id, 'Silinmiş üye ' || left(old.id::text, 8), true);
  end if;
  return old;
end $$;
drop trigger if exists trg_r2_uye_klasoru_sil on public.profiles;
create trigger trg_r2_uye_klasoru_sil before delete on public.profiles
  for each row execute function public.r2_arsiv_uye_silindi();
revoke all on function public.r2_arsiv_uye_adi_degisti(), public.r2_arsiv_uye_silindi() from public, anon, authenticated;

notify pgrst, 'reload schema';
