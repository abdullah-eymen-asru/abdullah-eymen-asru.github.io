-- ============================================================================
-- 0166 — 30 GÜNLÜK ASKIYA ALMA (KVKK Md.13 azami süre) + MAKBUZ ARAMA (e-posta → kimlik_hash) — idempotent
-- ============================================================================
--  • Üye kendi hesabını silmek istediğinde hesap ANINDA askıya alınır (oturumlar Edge Function'da kapatılır, kimliği siteden gizlenir:
--    mevcut gizli_uyeler mekanizması, gizleyen = NULL) ve 30 günlük otomatik kalıcı silme geri sayımı başlar. Üye 30 gün içinde giriş yapıp
--    "Silme Talebini İptal Et" diyebilir. Süre dolunca zamanlanmış çağrı (Worker cron → delete-account mod:"otomatik") kalıcı siler.
--  • Makbuz araması: yönetici arama kutusuna e-posta yazarsa sunucu AYNI gizli tuzla SHA-256 üretir ve kimlik_hash ile eşleştirir (e-posta
--    hiçbir yere kaydedilmez). Makbuz no / kimlik_hash / belge_sha256_hash doğrudan yapıştırılabilir; üçü de indekslidir.
-- Gereksinim: 0078, 0080, 0136, 0164. Tekrar çalıştırmak güvenlidir.
-- ============================================================================

-- ── 1) Makbuz doğrulama yöntemi: otomatik (30 gün sonunda sistem) eklendi ──────────────────────────────
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.silme_makbuzlari'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%dogrulama_yontemi%'
  loop execute format('alter table public.silme_makbuzlari drop constraint %I', c.conname); end loop;
  alter table public.silme_makbuzlari add constraint silme_makbuzlari_dogrulama_yontemi_check
    check (dogrulama_yontemi in ('parola', 'eposta_otp', 'google_oauth', 'onay_metni', 'yonetici', 'otomatik_30_gun', 'bilinmiyor'));
end $$;

-- ── 2) Üç özet türü de indeksli: makbuz_no (unique), kimlik_hash, belge_sha256_hash ───────────────────
create index if not exists silme_makbuzlari_kimlik_hash_idx on public.silme_makbuzlari (kimlik_hash);
create index if not exists silme_makbuzlari_belge_hash_idx on public.silme_makbuzlari (belge_sha256_hash);

-- ── 3) Arama: e-posta → kimlik_hash (sunucu tarafı), makbuz no, kimlik_hash, belge hash, serbest metin ────
create or replace function public.silme_makbuzlari_listele(
  p_arama text default null, p_kaynak text default null, p_tur text default null,
  p_baslangic timestamptz default null, p_bitis timestamptz default null,
  p_sira text default 'yeni', p_limit integer default 100, p_ofset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_q text := nullif(btrim(coalesce(p_arama, '')), ''); v_kalip text; v_toplam bigint; v_satirlar jsonb;
  v_hash text; v_tur text := 'metin';
  v_lim integer := greatest(1, least(coalesce(p_limit, 100), 1000)); v_ofs integer := greatest(0, coalesce(p_ofset, 0));
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Yetkisiz işlem: yalnızca Site Sahibi ve Yönetici.' using errcode = '42501';
  end if;
  if v_q is null then v_tur := 'yok';
  elsif v_q ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    v_hash := public._silme_kimlik_hash(v_q, null);   -- e-posta HİÇBİR YERE yazılmaz; yalnızca tuzlu özeti hesaplanır
    v_tur := 'eposta';
  elsif lower(v_q) ~ '^[0-9a-f]{64}$' then v_tur := 'hash_tam';
  elsif upper(v_q) like 'KVKK-IMHA-%' then v_tur := 'makbuz_no';
  end if;
  v_kalip := case when v_q is null then null else '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  select count(*) into v_toplam from public.silme_makbuzlari m
   where (v_q is null
          or (v_tur = 'eposta' and m.kimlik_hash = v_hash)
          or (v_tur = 'hash_tam' and (m.kimlik_hash = lower(v_q) or m.belge_sha256_hash = lower(v_q)))
          or (v_tur in ('makbuz_no', 'metin') and (m.makbuz_no ilike v_kalip or m.kimlik_hash ilike v_kalip or m.belge_sha256_hash ilike v_kalip
              or coalesce(m.neden, '') ilike v_kalip or m.islem_rolu ilike v_kalip)))
     and (p_kaynak is null or p_kaynak = '' or p_kaynak = 'tumu' or m.silme_kaynagi = p_kaynak)
     and (p_tur is null or p_tur = '' or p_tur = 'tumu' or m.silme_turu = p_tur)
     and (p_baslangic is null or m.islem_zamani >= p_baslangic)
     and (p_bitis is null or m.islem_zamani < p_bitis);

  select coalesce(jsonb_agg(public._silme_makbuzu_json(x.rec) || jsonb_build_object('kac_gun_once', greatest(0, floor(extract(epoch from (now() - (x.rec).islem_zamani)) / 86400)::int))
                           order by x.sira_no), '[]'::jsonb)
    into v_satirlar
    from (select m as rec, row_number() over (order by case when p_sira = 'eski' then m.islem_zamani end asc, case when coalesce(p_sira, 'yeni') <> 'eski' then m.islem_zamani end desc) as sira_no
            from public.silme_makbuzlari m
           where (v_q is null
                  or (v_tur = 'eposta' and m.kimlik_hash = v_hash)
                  or (v_tur = 'hash_tam' and (m.kimlik_hash = lower(v_q) or m.belge_sha256_hash = lower(v_q)))
                  or (v_tur in ('makbuz_no', 'metin') and (m.makbuz_no ilike v_kalip or m.kimlik_hash ilike v_kalip or m.belge_sha256_hash ilike v_kalip
                      or coalesce(m.neden, '') ilike v_kalip or m.islem_rolu ilike v_kalip)))
             and (p_kaynak is null or p_kaynak = '' or p_kaynak = 'tumu' or m.silme_kaynagi = p_kaynak)
             and (p_tur is null or p_tur = '' or p_tur = 'tumu' or m.silme_turu = p_tur)
             and (p_baslangic is null or m.islem_zamani >= p_baslangic)
             and (p_bitis is null or m.islem_zamani < p_bitis)
           order by case when p_sira = 'eski' then m.islem_zamani end asc, case when coalesce(p_sira, 'yeni') <> 'eski' then m.islem_zamani end desc
           limit v_lim offset v_ofs) x;

  return jsonb_build_object('toplam', v_toplam, 'satirlar', v_satirlar, 'sunucu_utc', now(), 'arama_turu', v_tur);
end $$;
revoke all on function public.silme_makbuzlari_listele(text, text, text, timestamptz, timestamptz, text, integer, integer) from public, anon;
grant execute on function public.silme_makbuzlari_listele(text, text, text, timestamptz, timestamptz, text, integer, integer) to authenticated;

-- ── 4) 30 günlük askıya alma ─────────────────────────────────────────────────────────────────────────
alter table public.hesap_silme_talepleri add column if not exists otomatik_silme_tarihi timestamptz;
alter table public.hesap_silme_talepleri add column if not exists kaynak text;
alter table public.hesap_silme_talepleri add column if not exists yontem text;

-- service_role (Edge Function): hesabı askıya alır, siteden gizler, geri sayımı başlatır. Hesap SİLİNMEZ.
create or replace function public.hesap_silme_askiya_al(p_user uuid, p_kaynak text default 'kullanici_paneli', p_yontem text default 'bilinmiyor', p_gun integer default 30)
returns timestamptz language plpgsql volatile security definer set search_path = public as $$
declare v_son timestamptz := now() + make_interval(days => greatest(1, least(coalesce(p_gun, 30), 30)));
        v_ad text; v_eposta text; v_rol text;
begin
  select p.full_name, p.email, p.role into v_ad, v_eposta, v_rol from public.profiles p where p.id = p_user;
  if not found then raise exception 'Üye bulunamadı.'; end if;
  insert into public.hesap_silme_talepleri as t (user_id, ad, eposta, rol, talep_turu, ozet, otomatik_silme_tarihi, kaynak, yontem)
  values (p_user, v_ad, v_eposta, v_rol, 'kendisi', public._hs_ozet(p_user), v_son, p_kaynak, p_yontem)
  on conflict (user_id) do update
    set otomatik_silme_tarihi = coalesce(t.otomatik_silme_tarihi, excluded.otomatik_silme_tarihi),
        kaynak = coalesce(t.kaynak, excluded.kaynak), yontem = coalesce(t.yontem, excluded.yontem), ozet = excluded.ozet
  returning t.otomatik_silme_tarihi into v_son;
  update public.profiles set silme_bekliyor_at = coalesce(silme_bekliyor_at, now()) where id = p_user;
  if to_regclass('public.gizli_uyeler') is not null then
    insert into public.gizli_uyeler (user_id, gizleyen) values (p_user, null) on conflict (user_id) do nothing;
  end if;
  return v_son;
end $$;
revoke all on function public.hesap_silme_askiya_al(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.hesap_silme_askiya_al(uuid, text, text, integer) to service_role;

-- Üyenin kendi durumu (giriş sonrası "silme bekliyor" ekranı için).
create or replace function public.hesap_silme_durumum()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t public.hesap_silme_talepleri;
begin
  if auth.uid() is null then return jsonb_build_object('bekliyor', false); end if;
  select * into t from public.hesap_silme_talepleri where user_id = auth.uid();
  if not found then return jsonb_build_object('bekliyor', false); end if;
  return jsonb_build_object('bekliyor', true, 'kendi_talebi', t.talep_turu = 'kendisi', 'otomatik_silme_tarihi', t.otomatik_silme_tarihi,
    'kalan_gun', case when t.otomatik_silme_tarihi is null then null else greatest(0, ceil(extract(epoch from (t.otomatik_silme_tarihi - now())) / 86400)::int) end);
end $$;
revoke all on function public.hesap_silme_durumum() from public, anon;
grant execute on function public.hesap_silme_durumum() to authenticated;

-- Üye kendi talebini iptal eder (yalnızca kendi başlattığı talep; Site Sahibi'nin başlattığı talebi üye iptal edemez).
create or replace function public.hesap_silme_talebimi_iptal_et()
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare v_n integer;
begin
  if auth.uid() is null then raise exception 'Oturum gerekli.' using errcode = '42501'; end if;
  delete from public.hesap_silme_talepleri where user_id = auth.uid() and talep_turu = 'kendisi';
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'İptal edilecek bir silme talebin yok.'; end if;
  update public.profiles set silme_bekliyor_at = null where id = auth.uid();
  if to_regclass('public.gizli_uyeler') is not null then
    delete from public.gizli_uyeler where user_id = auth.uid() and gizleyen is null;   -- Site Sahibi'nin elle gizledikleri korunur
  end if;
  return jsonb_build_object('iptal', true);
end $$;
revoke all on function public.hesap_silme_talebimi_iptal_et() from public, anon;
grant execute on function public.hesap_silme_talebimi_iptal_et() to authenticated;

-- Süresi dolan KENDİ taleplerini listeler (Worker cron → Edge Function otomatik kalıcı silme).
create or replace function public.hesap_silme_suresi_dolanlar()
returns table (user_id uuid, kaynak text, yontem text) language sql stable security definer set search_path = public as $$
  select t.user_id, t.kaynak, t.yontem from public.hesap_silme_talepleri t
   where t.talep_turu = 'kendisi' and t.otomatik_silme_tarihi is not null and t.otomatik_silme_tarihi <= now()
   order by t.otomatik_silme_tarihi limit 200;
$$;
revoke all on function public.hesap_silme_suresi_dolanlar() from public, anon, authenticated;
grant execute on function public.hesap_silme_suresi_dolanlar() to service_role;
