-- ============================================================================
-- 0175 — GÜNDEM 360 & KÜRESEL STRATEJİ İSTİHBARAT PANELİ
-- Önkoşullar: 0078/0099/0174 (ozellik_varsayilan_kapali, owner_kapali_ozellik_ayarla), 0088 (worker_anahtarlari), 0074 (sistem_export_yetkisi_var_mi).
-- Tekrar çalıştırılabilir (idempotent): kısıtlar DO bloğuyla, işlevler "create or replace", tablolar/tohumlar "if not exists / on conflict".
--
-- SIFIR DEPOLAMA: haber/makale içeriği için HİÇBİR tablo yoktur. Bu migration yalnızca (1) erişim anahtarını, (2) Worker kontrol
-- ayarlarını (4 sayı + 1 anahtar) ve (3) Worker aç/kapa satırını ekler. Okuma listesi, okundu işaretleri, kaynak seçimleri tarayıcıdadır.
--
-- 1) 'gundem_360' özelliği — Yetki Ayarları › Özellikler. VARSAYILAN KAPALI (satır yok = kapalı, fail-closed).
--    Tüm roller için ayrı sürgü: owner, admin, manager, editor, special_user, user. owner için satır YOKSA AÇIK sayılır
--    (tohum açık satırı ekler); Site Sahibi isterse kendi sürgüsünü de kapatabilir (yalnızca bu özelliğin kendisi; yönetim paneli kilitlenmez).
-- 2) gundem_ayarlari — tek satırlık Worker ayarı: ttl_dk (edge önbellek süresi), batch_max (batch başına kaynak), hiz_dk (IP başına dk'da istek),
--    google_yedek (Google News yedeği aç/kapa). Yazma: yalnızca sistem yedekleme yetkisi olan roller (gundem_ayar_kaydet RPC).
-- 3) worker_anahtarlari('gundem-360-worker') — Worker'ı tek tuşla aç/kapa (Sistem Yedeği › Worker anahtarları) + günlük sınır.
-- ============================================================================

-- ---------- 1) Özellik anahtarı ----------
do $$
begin
  alter table public.ozellik_varsayilan_kapali drop constraint if exists ozellik_varsayilan_kapali_anahtar_chk;
  alter table public.ozellik_varsayilan_kapali
    add constraint ozellik_varsayilan_kapali_anahtar_chk check (ozellik_anahtari in (
      'hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
      'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
      'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'arac_sunucu_uyandir', 'gundem_360'));

  alter table public.ozellik_varsayilan_kapali drop constraint if exists ozellik_varsayilan_kapali_rol_chk;
  alter table public.ozellik_varsayilan_kapali
    add constraint ozellik_varsayilan_kapali_rol_chk check (rol in ('owner', 'admin', 'manager', 'editor', 'special_user', 'user'));
end $$;

create or replace function public.owner_kapali_ozellik_ayarla(p_ozellik text, p_rol text, p_acik boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.'; end if;
  if p_ozellik is null or p_ozellik not in ('hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
       'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
       'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'arac_sunucu_uyandir', 'gundem_360') then
    raise exception 'Geçersiz özellik anahtarı.';
  end if;
  if p_rol is null or p_rol not in ('owner', 'admin', 'manager', 'editor', 'special_user', 'user') then raise exception 'Geçersiz rol.'; end if;
  -- Site Sahibi sürgüsü yalnızca Gündem 360 için tanımlıdır (diğer özelliklerde owner zaten her zaman yetkilidir).
  if p_rol = 'owner' and p_ozellik <> 'gundem_360' then raise exception 'Site Sahibi için bu özellik sürgüsü tanımlı değil.'; end if;
  if p_ozellik in ('hesap_silme_onayi', 'yetki_ayarlari') and p_rol in ('special_user', 'user') then raise exception 'Bu özellik üye rolleri için tanımlı değil.'; end if;
  if p_ozellik in ('havastil_groq_kota', 'izleme_okuma_yonetimi', 'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'yonetim_medya_kota', 'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi') and p_rol <> 'admin' then
    raise exception 'Bu özellik yalnızca Yönetici (admin) rolü için tanımlıdır.';
  end if;
  insert into public.ozellik_varsayilan_kapali as o (ozellik_anahtari, rol, acik, guncelleyen_id)
  values (p_ozellik, p_rol, coalesce(p_acik, false), auth.uid())
  on conflict (ozellik_anahtari, rol) do update
    set acik = excluded.acik, guncelleyen_id = excluded.guncelleyen_id, updated_at = now();
end $$;
revoke all on function public.owner_kapali_ozellik_ayarla(text, text, boolean) from public, anon;
grant execute on function public.owner_kapali_ozellik_ayarla(text, text, boolean) to authenticated;

-- Tohum: Site Sahibi için sürgü AÇIK başlar (yalnızca satır yoksa; sonradan kapatılmışsa dokunulmaz).
insert into public.ozellik_varsayilan_kapali (ozellik_anahtari, rol, acik)
values ('gundem_360', 'owner', true)
on conflict (ozellik_anahtari, rol) do nothing;

-- Erişim kararı: oturum + rol + askıya alınmamış + (owner: açıkça kapatılmadıysa açık | diğerleri: satır açıksa). Demo rolü asla.
-- Hem istemci (panel) hem Worker (kullanıcının kendi JWT'siyle) bu TEK işlevi çağırır.
create or replace function public.gundem_yetkisi_var_mi()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
             when p.role = 'owner' then coalesce((select o.acik from public.ozellik_varsayilan_kapali o
                                                   where o.ozellik_anahtari = 'gundem_360' and o.rol = 'owner'), true)
             else (p.role <> 'demo'
                   and not coalesce(p.is_suspended, false)
                   and exists (select 1 from public.ozellik_varsayilan_kapali o
                                where o.ozellik_anahtari = 'gundem_360' and o.rol = p.role and o.acik))
           end
    from public.profiles p where p.id = auth.uid()
  ), false);
$$;
revoke all on function public.gundem_yetkisi_var_mi() from public, anon;
grant execute on function public.gundem_yetkisi_var_mi() to authenticated;

-- ---------- 2) Worker ayarları (tek satır) ----------
create table if not exists public.gundem_ayarlari (
  id             boolean primary key default true check (id),
  ttl_dk         integer not null default 45 check (ttl_dk between 5 and 240),
  batch_max      integer not null default 8  check (batch_max between 1 and 20),
  hiz_dk         integer not null default 20 check (hiz_dk between 1 and 120),
  google_yedek   boolean not null default true,
  guncelleyen_id uuid references public.profiles(id) on delete set null,
  guncelleme     timestamptz not null default now()
);
comment on table public.gundem_ayarlari is
  'Gündem 360 Worker ayarları (tek satır, yalnızca sayılar/anahtar; içerik DEĞİL). Okuma: gundem_calisma_durumu(); yazma: gundem_ayar_kaydet().';
alter table public.gundem_ayarlari enable row level security;
revoke all on public.gundem_ayarlari from public, anon, authenticated;
insert into public.gundem_ayarlari (id) values (true) on conflict (id) do nothing;

-- Worker'ın (anon anahtarla) ve yönetim arayüzünün okuduğu özet: yalnızca sayılar + Worker açık mı. Gizli bilgi içermez.
create or replace function public.gundem_calisma_durumu()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'acik', coalesce((select w.acik from public.worker_anahtarlari w where w.ad = 'gundem-360-worker'), true),
    'ttl_dk', a.ttl_dk, 'batch_max', a.batch_max, 'hiz_dk', a.hiz_dk, 'google_yedek', a.google_yedek,
    'guncelleme', a.guncelleme)
  from public.gundem_ayarlari a where a.id;
$$;
revoke all on function public.gundem_calisma_durumu() from public;
grant execute on function public.gundem_calisma_durumu() to anon, authenticated;

create or replace function public.gundem_ayar_kaydet(p_ttl_dk integer, p_batch_max integer, p_hiz_dk integer, p_google_yedek boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.sistem_export_yetkisi_var_mi(), false) then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if p_ttl_dk is null or p_ttl_dk not between 5 and 240 then raise exception 'Önbellek süresi 5–240 dakika olmalı.'; end if;
  if p_batch_max is null or p_batch_max not between 1 and 20 then raise exception 'Batch boyutu 1–20 olmalı.'; end if;
  if p_hiz_dk is null or p_hiz_dk not between 1 and 120 then raise exception 'Hız sınırı 1–120 olmalı.'; end if;
  update public.gundem_ayarlari
     set ttl_dk = p_ttl_dk, batch_max = p_batch_max, hiz_dk = p_hiz_dk, google_yedek = coalesce(p_google_yedek, true),
         guncelleyen_id = auth.uid(), guncelleme = now()
   where id;
end $$;
revoke all on function public.gundem_ayar_kaydet(integer, integer, integer, boolean) from public, anon;
grant execute on function public.gundem_ayar_kaydet(integer, integer, integer, boolean) to authenticated;

-- ---------- 3) Worker aç/kapa satırı (Sistem Yedeği › Worker anahtarları; günlük sınır alanı mevcut sistemden gelir) ----------
insert into public.worker_anahtarlari (ad, etiket, tur, korumali)
values ('gundem-360-worker', 'Gündem 360 — RSS toplu geçit', 'worker', false)
on conflict (ad) do nothing;
