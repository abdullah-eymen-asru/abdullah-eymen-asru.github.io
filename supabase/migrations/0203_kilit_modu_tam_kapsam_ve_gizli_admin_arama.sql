-- 0203: Kilit Modu tüm yazmaları kapsar (Site Sahibi hariç) + e-posta göstermeyen admin araması.
-- Tekrar çalıştırılabilir. Sırası: 0202'den sonra.

alter table public.site_settings
  add column if not exists kilit_acik_alanlar text[] not null default '{}';

-- true = çağıran kişi için bu alan şu an kilitli.
-- Oturumsuz bağlam (service_role, zamanlanmış görev, kayıt tetikleyicisi, anon) etkilenmez.
create or replace function public.kilit_engeli(p_alan text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select auth.uid() is not null
     and exists (select 1 from public.site_settings s
                  where s.id = 1 and s.kilit_modu
                    and not (coalesce(p_alan, '') = any (s.kilit_acik_alanlar)))
     and not public.is_owner();
$$;
revoke all on function public.kilit_engeli(text) from public;
grant execute on function public.kilit_engeli(text) to authenticated, anon;

create or replace function public.kilit_koru()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if public.kilit_engeli(tg_argv[0]) then
    raise exception 'Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.'
      using errcode = '42501';
  end if;
  return null;
end;
$$;

-- profiles: girişte gereken alanlar (rıza, sözleşme sürümü, deneme sayacı, silme talebi)
-- kendi satırında açık kalır. Başkasının satırı her zaman, kendi adı/fotoğrafı ise
-- "hesap" alanı açık değilse kilitlidir.
create or replace function public.kilit_koru_profil()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_satir jsonb := to_jsonb(coalesce(new, old));
  v_fark boolean := false;
begin
  if tg_op = 'UPDATE' then
    v_fark := (to_jsonb(new) -> 'full_name') is distinct from (to_jsonb(old) -> 'full_name')
           or (to_jsonb(new) -> 'avatar_url') is distinct from (to_jsonb(old) -> 'avatar_url');
  end if;
  if ((v_satir ->> 'id') is distinct from auth.uid()::text and public.kilit_engeli('yonetim'))
     or (v_fark and public.kilit_engeli('hesap')) then
    raise exception 'Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.'
      using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

-- Tetikleyicileri bağla. Listede olmayan her tablo KİLİTLİ ('yonetim') sayılır.
-- İleride yeni tablo eklenirse bu dosyayı yeniden çalıştırmak yeterlidir.
do $$
declare
  t text;
  v_alan text;
  -- Hayati: oturum güvenliği, KVKK/hesap silme, denetim izi ve sayaçlar.
  v_haric text[] := array[
    'denetim_kayitlari','oturum_bilgileri','oturum_risk_olaylari','mfa_yedek_kodlar',
    'kullanici_guvenlik_ayar','hesap_silme_talepleri','bekleyen_silmeler','silme_makbuzlari',
    'silme_makbuzu_tuzu','silme_makbuzu_silme_gunlugu','silinen_eposta_engeli','onay_gecmisi',
    'gundem_istek_sayac','gundem_gunluk_sinir','gundem_cekim_oturum','openmeteo_kullanim',
    'havastil_groq_sayac','r2_islem_sayaci','indirme_loglari','medya_kota_kullanim',
    'turnstile_istatistik','turnstile_olay_gecmisi','hesap_sorgu_makbuzlari',
    'hesap_var_mi_istekleri','sistem_islem_loglari','worker_kota_gecmis','_tek_seferlik_islemler'];
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('drop trigger if exists trg_kilit_koru on public.%I', t);
    continue when t = any (v_haric);
    if t = 'profiles' then
      execute 'create trigger trg_kilit_koru before insert or update or delete on public.profiles
               for each row execute function public.kilit_koru_profil()';
      continue;
    end if;
    v_alan := case
      when t like 'yorum%' and t not in ('yorum_ayarlari','yorum_engelli','yorum_kapali_sayfalar') then 'yorum'
      when t in ('messages','conversations','konusma_durumlari','konusma_gizlemeleri','konusma_uyeleri',
                 'konusma_zarflari','mesaj_gizlemeleri','mesaj_sabitleri','mesaj_yildizlari') then 'mesajlasma'
      when t in ('notlar','not_kasasi','not_ek_kayitlari','e2ee_kullanici_anahtarlari') then 'notlar'
      when t in ('akademik_koleksiyon_ogeleri','akademik_koleksiyonlar','akademik_notlar',
                 'akademik_okuyucu_ayarlari','akademik_paylasimlari') then 'kutuphane'
      when t in ('push_abonelikleri','guvenlik_bildirim_ayarlari','havastil_tercihleri',
                 'havastil_konumlari','site_duyuru_okumalari','gundem_kullanici','gundem_silinen') then 'hesap'
      else 'yonetim'
    end;
    execute format('create trigger trg_kilit_koru before insert or update or delete on public.%I
                    for each statement execute function public.kilit_koru(%L)', t, v_alan);
  end loop;
end;
$$;

-- Aç/kapat ve istisna seçimi: yalnızca Site Sahibi; ikisi de denetim kaydına yazılır.
create or replace function public.owner_kilit_modu_ayarla(p_aktif boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_owner() then
    raise exception 'Yetkisiz işlem: kilit modunu açma/kapatma sadece Site Sahibi''ne (owner) açıktır.';
  end if;
  update public.site_settings set kilit_modu = p_aktif where id = 1;
  insert into public.denetim_kayitlari (aktor_id, aktor_email, aktor_rol, yontem, hedef_yol, sonuc, kaynak)
  select p.id, p.email, p.role, 'YETKI',
         case when p_aktif then 'Kilit Modu AÇILDI' else 'Kilit Modu KAPATILDI' end,
         'izin_verildi', 'yetki_ayarlari'
    from public.profiles p where p.id = auth.uid();
end;
$$;

create or replace function public.owner_kilit_alanlari_ayarla(p_alanlar text[])
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_temiz text[];
begin
  if not public.is_owner() then
    raise exception 'Yetkisiz işlem: kilit istisnalarını yalnızca Site Sahibi değiştirebilir.';
  end if;
  select coalesce(array_agg(a order by a), '{}') into v_temiz
    from unnest(coalesce(p_alanlar, '{}')) a
   where a in ('yorum','mesajlasma','notlar','kutuphane','hesap','dosyalar');
  update public.site_settings set kilit_acik_alanlar = v_temiz where id = 1;
  insert into public.denetim_kayitlari (aktor_id, aktor_email, aktor_rol, yontem, hedef_yol, sonuc, kaynak)
  select p.id, p.email, p.role, 'YETKI',
         'Kilit Modunda açık kalacak alanlar: ' || coalesce(nullif(array_to_string(v_temiz, ', '), ''), 'hiçbiri'),
         'izin_verildi', 'yetki_ayarlari'
    from public.profiles p where p.id = auth.uid();
end;
$$;
revoke all on function public.owner_kilit_alanlari_ayarla(text[]) from public, anon;
grant execute on function public.owner_kilit_alanlari_ayarla(text[]) to authenticated;

-- Güvenlik ekranındaki admin listesi artık e-posta DÖNDÜRMEZ.
create or replace function public.guvenlik_admin_listesi_getir()
returns table (id uuid, full_name text, email text, role text, is_suspended boolean)
language sql stable security definer set search_path = public
as $$
  select p.id, p.full_name, null::text, p.role, p.is_suspended
  from public.profiles p
  where p.role in ('admin', 'owner') and public.is_admin_or_owner_gorebilir()
  order by p.role desc, p.full_name nulls last;
$$;

-- E-posta ile arama: yalnızca TAM adres eşleşir (harf harf tahmin edilemesin),
-- yanıt yalnızca kimlik numarasıdır.
create or replace function public.guvenlik_admin_eposta_ara(p_eposta text)
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select p.id from public.profiles p
  where public.is_admin_or_owner_gorebilir()
    and p.role in ('admin', 'owner')
    and lower(p.email) = lower(btrim(p_eposta));
$$;
revoke all on function public.guvenlik_admin_eposta_ara(text) from public, anon;
grant execute on function public.guvenlik_admin_eposta_ara(text) to authenticated;

-- Denetim kaydı kapsamı: askıya alma/geri açma, rol değişikliği ve üyelik kaydı aç/kapat da yazılır.
create or replace function public.denetim_guvenlik_olayi()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_metin text[] := '{}';
  v_yeni jsonb := to_jsonb(new);
  v_eski jsonb := to_jsonb(old);
  v_kim text;
  m text;
begin
  if tg_table_name = 'profiles' then
    v_kim := coalesce(nullif(v_yeni ->> 'full_name', ''), 'adsız üye');
    if (v_yeni ->> 'is_suspended') is distinct from (v_eski ->> 'is_suspended') then
      v_metin := v_metin || (case when (v_yeni ->> 'is_suspended') = 'true' then 'Hesap askıya alındı: ' else 'Hesabın askısı kaldırıldı: ' end || v_kim);
    end if;
    if (v_yeni ->> 'role') is distinct from (v_eski ->> 'role') then
      v_metin := v_metin || format('Rol değiştirildi: %s · %s → %s', v_kim, v_eski ->> 'role', v_yeni ->> 'role');
    end if;
  elsif (v_yeni ->> 'kayitlar_acik') is distinct from (v_eski ->> 'kayitlar_acik') then
    v_metin := v_metin || (case when (v_yeni ->> 'kayitlar_acik') = 'true' then 'Üyelik kayıtları AÇILDI' else 'Üyelik kayıtları KAPATILDI' end)::text;
  end if;
  foreach m in array v_metin loop
    begin
      insert into public.denetim_kayitlari (aktor_id, aktor_email, aktor_rol, yontem, hedef_yol, sonuc, kaynak)
      select auth.uid(), p.email, p.role, 'YETKI', left(m, 500), 'izin_verildi', 'yetki_ayarlari'
        from (select 1) x left join public.profiles p on p.id = auth.uid();
    exception when others then
      raise warning 'denetim kaydı yazılamadı: %', sqlerrm;  -- kayıt, asıl işlemi engellemez
    end;
  end loop;
  return null;
end;
$$;
drop trigger if exists trg_denetim_guvenlik_olayi on public.profiles;
create trigger trg_denetim_guvenlik_olayi after update on public.profiles
  for each row execute function public.denetim_guvenlik_olayi();
drop trigger if exists trg_denetim_guvenlik_olayi on public.site_settings;
create trigger trg_denetim_guvenlik_olayi after update on public.site_settings
  for each row execute function public.denetim_guvenlik_olayi();

notify pgrst, 'reload schema';
