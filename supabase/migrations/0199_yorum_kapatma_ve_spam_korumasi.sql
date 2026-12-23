-- ============================================================================
-- 0199 — Yorum kapatma anahtarları (Blog / Akademik projeler / Listelerim / ACİL tümü) ve spam koruması.
-- Denetim SUNUCUDA yapılır: yorum_ekle ve yorum_duzenle sarmalanır; arayüz atlansa da kapalı alana yorum yazılamaz.
-- Kapalıyken mevcut yorumlar görünmeye devam eder; gizleme/silme ve yedek geri yükleme etkilenmez.
-- Liste kayıtlarının yorum anahtarı: /kayit/izleme/<no>/ ve /kayit/okuma/<no>/ (ayrı tablo gerekmez).
-- Gereksinim: 0137, 0138, 0150. Tekrar çalıştırmak güvenlidir.
-- ============================================================================
create table if not exists public.yorum_ayarlari (
  id integer primary key default 1 check (id = 1),
  blog_acik boolean not null default true,
  proje_acik boolean not null default true,
  liste_acik boolean not null default true,
  acil_kapali boolean not null default false,
  dakika10_siniri integer not null default 5 check (dakika10_siniri between 0 and 100),   -- 0 = sınırsız
  baglanti_siniri integer not null default 2 check (baglanti_siniri between 0 and 20),     -- bir yorumdaki en çok bağlantı
  uzunluk_siniri integer not null default 5000 check (uzunluk_siniri between 100 and 20000),
  hesap_yasi_dakika integer not null default 0 check (hesap_yasi_dakika between 0 and 43200),
  guncelleme timestamptz not null default now()
);
insert into public.yorum_ayarlari (id) values (1) on conflict (id) do nothing;
alter table public.yorum_ayarlari enable row level security;
revoke all on public.yorum_ayarlari from anon, authenticated;

create or replace function public._yorum_alani(p_anahtar text)
returns text language sql immutable set search_path = public as $$
  select case when p_anahtar like '/kayit/%' then 'liste' when p_anahtar ~ '^/projects?/' then 'proje' else 'blog' end;
$$;

-- Herkese açık: bu sayfada yeni yorum yazılabilir mi?
create or replace function public.yorum_durumu(p_anahtar text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'acik', not a.acil_kapali and case public._yorum_alani(p_anahtar) when 'liste' then a.liste_acik when 'proje' then a.proje_acik else a.blog_acik end,
    'acil', a.acil_kapali, 'uzunluk', a.uzunluk_siniri)
  from public.yorum_ayarlari a where a.id = 1;
$$;
revoke all on function public.yorum_durumu(text) from public;
grant execute on function public.yorum_durumu(text) to anon, authenticated;

create or replace function public.yorum_ayarlarini_getir()
returns public.yorum_ayarlari language plpgsql stable security definer set search_path = public as $$
declare r public.yorum_ayarlari;
begin
  if not coalesce(public.is_owner(), false) then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  select * into r from public.yorum_ayarlari where id = 1;
  return r;
end $$;

create or replace function public.yorum_ayarlarini_kaydet(p jsonb)
returns public.yorum_ayarlari language plpgsql security definer set search_path = public as $$
declare r public.yorum_ayarlari;
begin
  if not coalesce(public.is_owner(), false) then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  update public.yorum_ayarlari set
    blog_acik = coalesce((p->>'blog_acik')::boolean, blog_acik),
    proje_acik = coalesce((p->>'proje_acik')::boolean, proje_acik),
    liste_acik = coalesce((p->>'liste_acik')::boolean, liste_acik),
    acil_kapali = coalesce((p->>'acil_kapali')::boolean, acil_kapali),
    dakika10_siniri = coalesce((p->>'dakika10_siniri')::int, dakika10_siniri),
    baglanti_siniri = coalesce((p->>'baglanti_siniri')::int, baglanti_siniri),
    uzunluk_siniri = coalesce((p->>'uzunluk_siniri')::int, uzunluk_siniri),
    hesap_yasi_dakika = coalesce((p->>'hesap_yasi_dakika')::int, hesap_yasi_dakika),
    guncelleme = now()
  where id = 1 returning * into r;
  return r;
end $$;
revoke all on function public.yorum_ayarlarini_getir(), public.yorum_ayarlarini_kaydet(jsonb) from public, anon;
grant execute on function public.yorum_ayarlarini_getir(), public.yorum_ayarlarini_kaydet(jsonb) to authenticated;

-- Ortak denetim. Site Sahibi hız/bağlantı/yaş sınırlarından muaftır; KAPATMA anahtarları herkese uygulanır.
create or replace function public._yorum_denetle(p_anahtar text, p_metin text, p_yeni boolean)
returns void language plpgsql security definer set search_path = public as $$
declare a public.yorum_ayarlari; sahip boolean := coalesce(public.is_owner(), false); n integer;
begin
  select * into a from public.yorum_ayarlari where id = 1;
  if a.id is null then return; end if;
  if a.acil_kapali then raise exception 'Yorumlar geçici olarak tüm sitede kapatıldı.' using errcode = '42501'; end if;
  if p_yeni and not (case public._yorum_alani(p_anahtar) when 'liste' then a.liste_acik when 'proje' then a.proje_acik else a.blog_acik end) then
    raise exception 'Bu bölümde yorumlar kapalı.' using errcode = '42501';
  end if;
  if char_length(p_metin) > a.uzunluk_siniri then raise exception 'Yorum en fazla % karakter olabilir.', a.uzunluk_siniri using errcode = '22023'; end if;
  if sahip then return; end if;
  select count(*) into n from regexp_matches(coalesce(p_metin, ''), '(https?://|www\.)', 'gi');
  if n > a.baglanti_siniri then raise exception 'Bir yorumda en fazla % bağlantı olabilir.', a.baglanti_siniri using errcode = '22023'; end if;
  if not p_yeni then return; end if;
  if a.hesap_yasi_dakika > 0 and exists (select 1 from auth.users u where u.id = auth.uid() and u.created_at > now() - make_interval(mins => a.hesap_yasi_dakika)) then
    raise exception 'Yeni hesaplar bir süre yorum yazamaz. Biraz sonra tekrar dene.' using errcode = '42501';
  end if;
  if a.dakika10_siniri > 0 then
    select count(*) into n from public.yorumlar y where y.user_id = auth.uid() and y.created_at > now() - interval '10 minutes';
    if n >= a.dakika10_siniri then raise exception 'Çok sık yorum yazdın. Birkaç dakika sonra tekrar dene.' using errcode = '54000'; end if;
  end if;
  if exists (select 1 from public.yorumlar y where y.user_id = auth.uid() and y.icerik_anahtari = p_anahtar and y.metin = btrim(p_metin) and y.created_at > now() - interval '1 day') then
    raise exception 'Bu yorumu az önce zaten yazdın.' using errcode = '23505';
  end if;
end $$;
revoke all on function public._yorum_denetle(text, text, boolean) from public, anon, authenticated;

-- Sarmalayıcılar: asıl işlevlerin gövdesi korunur (0150'deki demo değişikliği dahil), yalnızca önüne denetim eklenir.
do $$
begin
  if to_regprocedure('public._yorum_ekle_ic(text,uuid,text,boolean,text)') is null then
    alter function public.yorum_ekle(text, uuid, text, boolean, text) rename to _yorum_ekle_ic;
    revoke all on function public._yorum_ekle_ic(text, uuid, text, boolean, text) from public, anon, authenticated;
  end if;
  if to_regprocedure('public._yorum_duzenle_ic(uuid,text)') is null then
    alter function public.yorum_duzenle(uuid, text) rename to _yorum_duzenle_ic;
    revoke all on function public._yorum_duzenle_ic(uuid, text) from public, anon, authenticated;
  end if;
end $$;

create or replace function public.yorum_ekle(p_anahtar text, p_ust_id uuid, p_metin text, p_anonim boolean default false, p_takma_ad text default null)
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Yorum yazmak için giriş yapmalısın.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('yorum:' || auth.uid()::text));   -- eşzamanlı isteklerle hız sınırı aşılamasın
  perform public._yorum_denetle(p_anahtar, coalesce(p_metin, ''), true);
  return public._yorum_ekle_ic(p_anahtar, p_ust_id, p_metin, p_anonim, p_takma_ad);
end $$;

create or replace function public.yorum_duzenle(p_id uuid, p_metin text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._yorum_denetle((select icerik_anahtari from public.yorumlar where id = p_id and user_id = auth.uid()), coalesce(p_metin, ''), false);
  perform public._yorum_duzenle_ic(p_id, p_metin);
end $$;
revoke all on function public.yorum_ekle(text, uuid, text, boolean, text), public.yorum_duzenle(uuid, text) from public, anon;
grant execute on function public.yorum_ekle(text, uuid, text, boolean, text), public.yorum_duzenle(uuid, text) to authenticated;
-- Yedek geri yükleme yolu da kapatma anahtarlarına uyar (uydurma bir yedek dosyasıyla kapalı alana yorum sokulamaz). Site Sahibi/servis geri yüklemesi etkilenmez.
create or replace function public._yorum_kapali_koruma()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or coalesce(public.is_owner(), false) then return new; end if;
  if not coalesce((public.yorum_durumu(new.icerik_anahtari)->>'acik')::boolean, true) then return null; end if;
  return new;
end $$;
revoke all on function public._yorum_kapali_koruma() from public, anon, authenticated;
drop trigger if exists yorum_kapali_koruma on public.yorumlar;
create trigger yorum_kapali_koruma before insert on public.yorumlar for each row execute function public._yorum_kapali_koruma();
notify pgrst, 'reload schema';
