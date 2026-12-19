-- ============================================================================
-- 0186 — "HESABIM VAR MI?" (Veri Sorgu) YÖNETİMİ — idempotent
-- ----------------------------------------------------------------------------
-- 1) Veri Sorgu Makbuzları: hesap-var-mi Edge Function her yanıtladığı sorguyu kaydeder (Referans No, MASKELİ e-posta, sonuç, UTC zaman).
--    Tam e-posta saklanmaz. Yalnızca yetkili roller (Site Sahibi + yetkisi AÇIK Yönetici) okuyabilir/silebilir.
-- 2) Özelliği aç/kapa anahtarı (hesap_sorgu_ayarlari.acik): kapalıyken Edge Function sorgu KABUL ETMEZ ve e-posta göndermez.
-- 3) Yetki anahtarı 'hesap_sorgu_yonetimi' (Yetki Ayarları › Özellikler): Yönetici için makbuzları görme + aç/kapa yetkisi. VARSAYILAN KAPALI (fail-closed).
-- 4) Turnstile modülü 'hesap_sorgu': Turnstile Güvenliği paneline eklenir; alan adı (github/pages) bazlı da kapatılabilir.
--    Genel Turnstile kapalıysa / modül kapalıysa Edge Function belirteç İSTEMEZ; açıksa ZORUNLU doğrular.
-- Gereksinim: 0157, 0162, 0175, 0182, 0185. Tekrar çalıştırmak güvenlidir.
-- ============================================================================

-- ---------------------------------------------------------------- 1) Tablolar
create table if not exists public.hesap_sorgu_ayarlari (
  id boolean primary key default true check (id),
  acik boolean not null default true,        -- özellik açık mı (kapalıyken sorgu kabul edilmez, e-posta gitmez)
  turnstile boolean not null default true,   -- Turnstile modülü (genel ayar ve alan adı ayarıyla birlikte değerlendirilir)
  guncelleyen uuid,
  guncelleme timestamptz not null default now()
);
insert into public.hesap_sorgu_ayarlari (id) values (true) on conflict (id) do nothing;
alter table public.hesap_sorgu_ayarlari enable row level security;
revoke all on public.hesap_sorgu_ayarlari from anon, authenticated;

create table if not exists public.hesap_sorgu_makbuzlari (
  id bigint generated always as identity primary key,
  referans text not null,
  eposta_maske text not null,
  sonuc text not null check (sonuc in ('bulundu', 'bulunamadi')),
  zaman timestamptz not null default now()
);
create index if not exists hesap_sorgu_makbuzlari_zaman on public.hesap_sorgu_makbuzlari (zaman desc);
create index if not exists hesap_sorgu_makbuzlari_referans on public.hesap_sorgu_makbuzlari (referans);
alter table public.hesap_sorgu_makbuzlari enable row level security;
revoke all on public.hesap_sorgu_makbuzlari from anon, authenticated;

-- ---------------------------------------------------------------- 2) Yetki anahtarı
do $$
begin
  alter table public.ozellik_varsayilan_kapali drop constraint if exists ozellik_varsayilan_kapali_anahtar_chk;
  alter table public.ozellik_varsayilan_kapali
    add constraint ozellik_varsayilan_kapali_anahtar_chk check (ozellik_anahtari in (
      'hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
      'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
      'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'arac_sunucu_uyandir', 'gundem_360', 'hesap_sorgu_yonetimi'));
end $$;

create or replace function public.owner_kapali_ozellik_ayarla(p_ozellik text, p_rol text, p_acik boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.'; end if;
  if p_ozellik is null or p_ozellik not in ('hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
       'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
       'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'arac_sunucu_uyandir', 'gundem_360', 'hesap_sorgu_yonetimi') then
    raise exception 'Geçersiz özellik anahtarı.';
  end if;
  if p_rol is null or p_rol not in ('owner', 'admin', 'manager', 'editor', 'special_user', 'user') then raise exception 'Geçersiz rol.'; end if;
  if p_rol = 'owner' and p_ozellik <> 'gundem_360' then raise exception 'Site Sahibi için bu özellik sürgüsü tanımlı değil.'; end if;
  if p_ozellik in ('hesap_silme_onayi', 'yetki_ayarlari') and p_rol in ('special_user', 'user') then raise exception 'Bu özellik üye rolleri için tanımlı değil.'; end if;
  if p_ozellik in ('havastil_groq_kota', 'izleme_okuma_yonetimi', 'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'yonetim_medya_kota', 'turnstile_sekmesi',
                   'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'hesap_sorgu_yonetimi') and p_rol <> 'admin' then
    raise exception 'Bu özellik yalnızca Yönetici (admin) rolü için tanımlıdır.';
  end if;
  insert into public.ozellik_varsayilan_kapali as o (ozellik_anahtari, rol, acik, guncelleyen_id)
  values (p_ozellik, p_rol, coalesce(p_acik, false), auth.uid())
  on conflict (ozellik_anahtari, rol) do update
    set acik = excluded.acik, guncelleyen_id = excluded.guncelleyen_id, updated_at = now();
end $$;
revoke all on function public.owner_kapali_ozellik_ayarla(text, text, boolean) from public, anon;
grant execute on function public.owner_kapali_ozellik_ayarla(text, text, boolean) to authenticated;

-- Karar: Site Sahibi her zaman; Yönetici yalnızca anahtar AÇIKSA (satır yok = KAPALI) ve askıda değilse.
create or replace function public.hesap_sorgu_yetkili()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.role = 'owner'
                      or (p.role = 'admin' and not coalesce(p.is_suspended, false)
                          and coalesce((select o.acik from public.ozellik_varsayilan_kapali o
                                         where o.ozellik_anahtari = 'hesap_sorgu_yonetimi' and o.rol = 'admin'), false))
                     from public.profiles p where p.id = auth.uid()), false);
$$;
revoke all on function public.hesap_sorgu_yetkili() from public, anon;
grant execute on function public.hesap_sorgu_yetkili() to authenticated;

-- ---------------------------------------------------------------- 3) RLS: makbuz okuma/silme yalnızca yetkili
drop policy if exists hesap_sorgu_makbuzlari_oku on public.hesap_sorgu_makbuzlari;
create policy hesap_sorgu_makbuzlari_oku on public.hesap_sorgu_makbuzlari for select to authenticated using (public.hesap_sorgu_yetkili());
drop policy if exists hesap_sorgu_makbuzlari_sil on public.hesap_sorgu_makbuzlari;
create policy hesap_sorgu_makbuzlari_sil on public.hesap_sorgu_makbuzlari for delete to authenticated using (public.hesap_sorgu_yetkili());
grant select, delete on public.hesap_sorgu_makbuzlari to authenticated;

-- ---------------------------------------------------------------- 4) Aç/kapa (herkese açık durum + yetkili değiştirme)
create or replace function public.hesap_sorgu_durum()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('acik', coalesce((select acik from public.hesap_sorgu_ayarlari where id), true));
$$;
revoke all on function public.hesap_sorgu_durum() from public;
grant execute on function public.hesap_sorgu_durum() to anon, authenticated, service_role;

create or replace function public.hesap_sorgu_ac_kapa(p_acik boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.hesap_sorgu_yetkili() then raise exception 'Bu işlem için yetkin yok.' using errcode = '42501'; end if;
  update public.hesap_sorgu_ayarlari set acik = coalesce(p_acik, true), guncelleyen = auth.uid(), guncelleme = now() where id;
  return public.hesap_sorgu_durum();
end $$;
revoke all on function public.hesap_sorgu_ac_kapa(boolean) from public, anon;
grant execute on function public.hesap_sorgu_ac_kapa(boolean) to authenticated;

-- Turnstile modülü anahtarı: Turnstile Güvenliği paneliyle AYNI yetki (Site Sahibi, ya da Turnstile sekmesi yetkisi olan Yönetici).
create or replace function public.hesap_sorgu_turnstile_ayarla(p_acik boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not (public.is_owner() or (public.is_admin() and public.turnstile_sekmesi_yetkili())) then
    raise exception 'Bu işlem için yetkin yok.' using errcode = '42501';
  end if;
  update public.hesap_sorgu_ayarlari set turnstile = coalesce(p_acik, true), guncelleyen = auth.uid(), guncelleme = now() where id;
  return jsonb_build_object('turnstile', coalesce(p_acik, true));
end $$;
revoke all on function public.hesap_sorgu_turnstile_ayarla(boolean) from public, anon;
grant execute on function public.hesap_sorgu_turnstile_ayarla(boolean) to authenticated;

-- ---------------------------------------------------------------- 5) Turnstile durumu: 'hesap_sorgu' modülü eklendi (0182'nin aynısı + modül)
create or replace function public.turnstile_durum_getir()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.turnstile_ayarlari; t timestamptz := now(); e boolean; aa jsonb; hs boolean;
begin
  select ayar into aa from public.turnstile_alan_ayarlari where id;
  aa := coalesce(aa, '{}'::jsonb);
  select turnstile into hs from public.hesap_sorgu_ayarlari where id;
  hs := coalesce(hs, true);
  select * into a from public.turnstile_ayarlari where id;
  if not found then
    return jsonb_build_object('etkin', true, 'moduller', jsonb_build_object('giris', true, 'kayit', true, 'sifre_sifirlama', true, 'dogrulama', true, 'diger', true, 'hesap_sorgu', hs),
      'kalkan', false, 'kalkan_modu', 'akilli', 'kalkan_surum', 1, 'kalkan_hedef_alan', 'tumu', 'hata_modu', 'acik', 'dogrulama_dk', 720, 'gecerlilik_sn', 60,
      'hesap_sorgu_ham', hs, 'alan_ayar', aa, 'sunucu_utc', t);
  end if;
  e := public.turnstile_etkin_mi(a, t);
  return jsonb_build_object(
    'etkin', e,
    'moduller', jsonb_build_object('giris', e and a.mod_giris, 'kayit', e and a.mod_kayit, 'sifre_sifirlama', e and a.mod_sifre_sifirlama,
                                   'dogrulama', e and a.mod_dogrulama, 'diger', e and a.mod_diger, 'hesap_sorgu', e and hs),
    'kalkan', a.kalkan_acik, 'kalkan_modu', a.kalkan_modu, 'kalkan_surum', a.kalkan_surum, 'kalkan_hedef_alan', a.kalkan_hedef_alan,
    'hata_modu', a.hata_modu, 'dogrulama_dk', a.dogrulama_dk,
    'gecerlilik_sn', public.turnstile_sonraki_degisim_sn(a, t),
    'hesap_sorgu_ham', hs, 'alan_ayar', aa, 'sunucu_utc', t);
end $$;
revoke all on function public.turnstile_durum_getir() from public;
grant execute on function public.turnstile_durum_getir() to anon, authenticated, service_role;

-- Alan adı ayarı kaydı: 'hesap_sorgu' modülü de kabul edilir.
create or replace function public.turnstile_alan_ayar_kaydet(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sonuc jsonb := '{}'::jsonb; s text; m text; g jsonb; mod_ jsonb;
begin
  if auth.uid() is null or not (public.is_owner() or public.is_admin()) then
    raise exception 'Bu işlem için yetkin yok.' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Geçersiz istek.'; end if;
  foreach s in array array['github', 'pages'] loop
    g := p -> s;
    if g is null or jsonb_typeof(g) <> 'object' then continue; end if;
    mod_ := '{}'::jsonb;
    foreach m in array array['giris', 'kayit', 'sifre_sifirlama', 'dogrulama', 'diger', 'hesap_sorgu'] loop
      mod_ := mod_ || jsonb_build_object(m, coalesce((g -> 'moduller' ->> m)::boolean, true));
    end loop;
    sonuc := sonuc || jsonb_build_object(s, jsonb_build_object('acik', coalesce((g ->> 'acik')::boolean, true), 'moduller', mod_));
  end loop;
  update public.turnstile_alan_ayarlari set ayar = sonuc, guncelleyen = auth.uid(), guncelleme = now() where id;
  return sonuc;
end $$;
revoke all on function public.turnstile_alan_ayar_kaydet(jsonb) from public, anon;
grant execute on function public.turnstile_alan_ayar_kaydet(jsonb) to authenticated;

-- ---------------------------------------------------------------- 6) Edge Function (service_role) yardımcıları
-- Koşullar: özellik açık mı + bu istek için Turnstile ZORUNLU mu (genel ayar + modül + alan adı). p_alan: 'github' | 'pages' | başka.
create or replace function public.hesap_sorgu_kosullar(p_alan text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d jsonb; acik boolean; gerekli boolean; e jsonb;
begin
  select a.acik into acik from public.hesap_sorgu_ayarlari a where a.id;
  acik := coalesce(acik, true);
  d := public.turnstile_durum_getir();
  gerekli := coalesce((d ->> 'etkin')::boolean, true) and coalesce((d -> 'moduller' ->> 'hesap_sorgu')::boolean, true);
  if gerekli and p_alan in ('github', 'pages') then
    e := d -> 'alan_ayar' -> p_alan;
    if e is not null and jsonb_typeof(e) = 'object' then
      if (e ->> 'acik') = 'false' or (e -> 'moduller' ->> 'hesap_sorgu') = 'false' then gerekli := false; end if;
    end if;
  end if;
  return jsonb_build_object('acik', acik, 'turnstile_gerekli', gerekli);
end $$;
revoke all on function public.hesap_sorgu_kosullar(text) from public, anon, authenticated;
grant execute on function public.hesap_sorgu_kosullar(text) to service_role;

-- Makbuz yaz: e-posta burada MASKELENİR (ab***@gmail.com); tam adres saklanmaz. 400 günden eski kayıtlar silinir.
create or replace function public.hesap_sorgu_makbuz_yaz(p_referans text, p_eposta text, p_bulundu boolean, p_zaman timestamptz default now())
returns void language plpgsql security definer set search_path = public as $$
declare yerel text; alan text; maske text;
begin
  yerel := split_part(btrim(p_eposta), '@', 1); alan := split_part(btrim(p_eposta), '@', 2);
  maske := case when length(yerel) <= 2 then left(yerel, 1) else left(yerel, 2) end || '***@' || alan;
  delete from public.hesap_sorgu_makbuzlari where zaman < now() - interval '400 days';
  insert into public.hesap_sorgu_makbuzlari (referans, eposta_maske, sonuc, zaman)
  values (left(coalesce(p_referans, ''), 32), left(maske, 120), case when p_bulundu then 'bulundu' else 'bulunamadi' end, coalesce(p_zaman, now()));
end $$;
revoke all on function public.hesap_sorgu_makbuz_yaz(text, text, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.hesap_sorgu_makbuz_yaz(text, text, boolean, timestamptz) to service_role;
