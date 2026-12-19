-- ============================================================================
-- 0194 — PROFİL + CV: GitHub'a SIFIR yazım. Metin/ayar = Supabase, dosya = Cloudflare R2 (mevcut kova + r2-arsiv-worker).
-- Önkoşul: 0193 (profil_kayitlari, profil_yetkili, profil_rol_acik), 0049 (is_owner/ozellik_erisimi_var_mi). Tekrar çalıştırılabilir.
--
--  • Profil sayfası görünürlüğü + bölüm görünürlüğü + başlıklar → public.profil_ayar (tek satır). Satır yoksa sayfa KAPALI sayılır.
--  • Kayıtlar (herkese açık/gizli) → public.profil_kayitlari.is_public. Anon yalnızca "sayfa açık + bölüm açık + klasör açık + is_public" olanı okur.
--  • CV → public.cv_ayar (tek satır): kaynak yok | r2 | dis. Supabase Storage (cv-dosyalari) KULLANILMAZ.
--  • R2 anahtarları: public/profil/<kayit>/<ad> · private/profil/<kayit>/<ad> · public/cv/<ad> · private/cv/<ad>. Worker, her herkese açık istekte
--    bu tablolardan sayfa/bölüm/kayıt durumunu doğrular (profil_dosya_coz / cv_dosya_coz).
-- ============================================================================

-- ---------- 1) Ayar tabloları ----------
create table if not exists public.profil_ayar (
  id smallint primary key default 1 check (id = 1),
  sayfa_acik boolean not null default false,
  belgeler_acik boolean not null default true,
  baglantilar_acik boolean not null default true,
  baslik text not null default 'Profil' check (char_length(baslik) <= 80),
  aciklama text not null default '' check (char_length(aciklama) <= 400),
  belgeler_baslik text not null default 'Belgeler & Etkinlikler' check (char_length(belgeler_baslik) <= 80),
  baglantilar_baslik text not null default 'Bağlantılar' check (char_length(baglantilar_baslik) <= 80),
  belgeler_siralama text not null default 'tarih' check (belgeler_siralama in ('tarih','tarih-eski','manuel','ad')),
  baglantilar_siralama text not null default 'manuel' check (baglantilar_siralama in ('manuel','ad')),
  cv_goster boolean not null default true,
  updated_at timestamptz not null default now()
);
create table if not exists public.cv_ayar (
  id smallint primary key default 1 check (id = 1),
  kaynak text not null default 'yok' check (kaynak in ('yok','r2','dis')),
  dis_url text not null default '' check (char_length(dis_url) <= 600),
  r2_ad text not null default '' check (char_length(r2_ad) <= 160),
  r2_boyut bigint not null default 0,
  r2_durum text not null default 'yok' check (r2_durum in ('yok','public','private')),
  buton_gorunur boolean not null default true,
  acilis text not null default 'sekme' check (acilis in ('sekme','indir')),
  sayfa_baslik text not null default '' check (char_length(sayfa_baslik) <= 120),
  sayfa_aciklama text not null default '' check (char_length(sayfa_aciklama) <= 400),
  updated_at timestamptz not null default now()
);
alter table public.profil_kayitlari add column if not exists is_public boolean not null default false;
create index if not exists profil_kayitlari_public_idx on public.profil_kayitlari (is_public, bolum);

drop trigger if exists trg_profil_ayar_updated_at on public.profil_ayar;
create trigger trg_profil_ayar_updated_at before update on public.profil_ayar for each row execute function public.set_updated_at();
drop trigger if exists trg_cv_ayar_updated_at on public.cv_ayar;
create trigger trg_cv_ayar_updated_at before update on public.cv_ayar for each row execute function public.set_updated_at();

-- ---------- 2) Yetki işlevleri ----------
create or replace function public.cv_yetkili()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.is_owner() or (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin' and not coalesce(p.is_suspended, false))
    and public.ozellik_erisimi_var_mi('cv_yonetimi', 'admin')), false);
$$;
revoke all on function public.cv_yetkili() from public, anon;
grant execute on function public.cv_yetkili() to authenticated;

-- Worker (service_role): kullanıcı kimliğiyle yetki sorusu.
create or replace function public.profil_yetkili_uid(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select public.profil_rol_acik(p.role) and not coalesce(p.is_suspended, false) from public.profiles p where p.id = p_uid), false);
$$;
create or replace function public.cv_yetkili_uid(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select (p.role = 'owner' or (p.role = 'admin' and public.ozellik_erisimi_var_mi('cv_yonetimi', 'admin'))) and not coalesce(p.is_suspended, false)
                     from public.profiles p where p.id = p_uid), false);
$$;
revoke all on function public.profil_yetkili_uid(uuid), public.cv_yetkili_uid(uuid) from public, anon, authenticated;
grant execute on function public.profil_yetkili_uid(uuid), public.cv_yetkili_uid(uuid) to service_role;

-- ---------- 3) Görünürlük yardımcıları (RLS özyinelemesi olmasın diye security definer) ----------
create or replace function public.profil_bolum_acik(p_bolum text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select a.sayfa_acik and (case p_bolum when 'belgeler' then a.belgeler_acik when 'baglantilar' then a.baglantilar_acik else false end)
                     from public.profil_ayar a where a.id = 1), false);
$$;
create or replace function public.profil_klasor_acik(p_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_id, '') = '' or coalesce((select k.is_public from public.profil_kayitlari k where k.id = p_id and k.tur = 'klasor'), false);
$$;
revoke all on function public.profil_bolum_acik(text), public.profil_klasor_acik(text) from public;
grant execute on function public.profil_bolum_acik(text), public.profil_klasor_acik(text) to anon, authenticated, service_role;

-- ---------- 4) RLS ----------
alter table public.profil_ayar enable row level security;
alter table public.cv_ayar enable row level security;
revoke all on public.profil_ayar, public.cv_ayar from public, anon, authenticated;
grant select on public.profil_ayar, public.cv_ayar to anon, authenticated;
grant insert, update on public.profil_ayar, public.cv_ayar to authenticated;

drop policy if exists profil_ayar_oku on public.profil_ayar;
create policy profil_ayar_oku on public.profil_ayar for select to anon, authenticated using (true);
drop policy if exists profil_ayar_ekle on public.profil_ayar;
create policy profil_ayar_ekle on public.profil_ayar for insert to authenticated with check (public.profil_yetkili());
drop policy if exists profil_ayar_guncelle on public.profil_ayar;
create policy profil_ayar_guncelle on public.profil_ayar for update to authenticated using (public.profil_yetkili()) with check (public.profil_yetkili());

drop policy if exists cv_ayar_oku on public.cv_ayar;
create policy cv_ayar_oku on public.cv_ayar for select to anon, authenticated using (true);
drop policy if exists cv_ayar_ekle on public.cv_ayar;
create policy cv_ayar_ekle on public.cv_ayar for insert to authenticated with check (public.cv_yetkili());
drop policy if exists cv_ayar_guncelle on public.cv_ayar;
create policy cv_ayar_guncelle on public.cv_ayar for update to authenticated using (public.cv_yetkili()) with check (public.cv_yetkili());

grant select on public.profil_kayitlari to anon;
drop policy if exists profil_kayitlari_herkese on public.profil_kayitlari;
create policy profil_kayitlari_herkese on public.profil_kayitlari for select to anon, authenticated
  using (is_public and public.profil_bolum_acik(bolum) and (tur = 'klasor' or public.profil_klasor_acik(veri->>'klasor')));

-- ---------- 5) Worker çözümleyicileri ----------
create or replace function public.profil_dosya_coz(p_kayit text, p_ad text)
returns text language sql stable security definer set search_path = public as $$
  select 'public/profil/' || k.id || '/' || p_ad
    from public.profil_kayitlari k
   where k.id = p_kayit and k.tur = 'oge' and k.bolum = 'belgeler' and k.is_public
     and public.profil_bolum_acik(k.bolum) and public.profil_klasor_acik(k.veri->>'klasor')
     and exists (select 1 from jsonb_array_elements(coalesce(k.veri->'dosyalar', '[]'::jsonb)) d where d->>'ad' = p_ad)
   limit 1;
$$;
create or replace function public.cv_dosya_coz()
returns table (anahtar text, ad text) language sql stable security definer set search_path = public as $$
  select 'public/cv/' || c.r2_ad, c.r2_ad from public.cv_ayar c where c.id = 1 and c.kaynak = 'r2' and c.r2_durum = 'public' and c.r2_ad <> '';
$$;
revoke all on function public.profil_dosya_coz(text, text), public.cv_dosya_coz() from public, anon, authenticated;
grant execute on function public.profil_dosya_coz(text, text), public.cv_dosya_coz() to service_role;
