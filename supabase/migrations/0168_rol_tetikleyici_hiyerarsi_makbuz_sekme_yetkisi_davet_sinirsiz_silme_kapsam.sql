-- ============================================================================
-- 0168_rol_tetikleyici_hiyerarsi_makbuz_sekme_yetkisi_davet_sinirsiz_silme_kapsam.sql
-- Gereksinim: 0021 (is_admin/is_owner), 0048 (ozellik_erisimi_var_mi), 0078 (_hs_say), 0153 (davet_ayarlari), 0162, 0164, 0165, 0166.
-- Tekrar çalıştırmak güvenlidir (idempotent).
--
--  1) GÜVENLİK AÇIĞI KAPATILIR: profiles.role tetikleyicisi (prevent_role_self_escalation) yalnızca "çağıran admin/owner mı?" diye bakıyordu.
--     RLS politikası (profiles_update_own_or_admin) kişinin KENDİ satırına her güncellemeyi, admin'e de owner olmayan satırlara güncelleme izni
--     verdiği için, bir admin REST üzerinden doğrudan `PATCH /profiles` ile (RPC'yi atlayarak) kendi rolünü owner yapabilir, başka
--     admin'in rolünü değiştirebilir ya da birini admin yapabilirdi. Hiyerarşi artık TETİKLEYİCİDE de zorlanır (tek doğruluk kaynağı):
--       owner > admin > manager > editor > special_user > user > demo
--       - Kimse kendi rolünü değiştiremez.   - Owner'ın rolü bu yoldan değişmez (owner_rolu_ver başkasını yükseltir).
--       - Admin yalnızca ALT rollerdeki (manager/editor/special_user/user/demo) kişilerin rolünü, yine ALT rollerden birine çevirir;
--         admin/owner rolü veremez, admin/owner'a dokunamaz.   - Owner başkalarına her rolü (owner dahil) verebilir.
--       - JWT'siz güvenilir yollar (SQL Editor / service_role) engellenmez.
--  2) Yetki Ayarları › Özellikler: "Silme Makbuzları Sekmesi (Admin Erişimi)" anahtarı (yalnızca admin; Site Sahibi her zaman). Varsayılan AÇIK.
--  3) Davet günlük sınırı: 500 tavanı kaldırıldı (boş = gerçekten sınırsız); sınır koymak isteğe bağlıdır.
--  4) Silme makbuzları yedeği: sistem_makbuz_yedegi_oku() — Sistem Yedeği'nde görünür "Silme Makbuzları (KVKK)" bileşeni + makbuz panelinde yedek indir/içe aktar.
--  5) Veri silme: hesap_silme_kapsam_taramasi() — ÜYE BAZLI kapsam taraması (rol + Yetki Ayarları anahtarları + hesabın gerçek kayıt sayıları).
-- ============================================================================

-- ---------------------------------------------------------------------------- 1) Rol tetikleyicisi (hiyerarşi)
create or replace function public._rol_sirasi(p_rol text)
returns int language sql immutable set search_path = public as $$
  select case p_rol when 'owner' then 7 when 'admin' then 6 when 'manager' then 5 when 'editor' then 4
                    when 'special_user' then 3 when 'user' then 2 when 'demo' then 1 else 0 end;
$$;
revoke all on function public._rol_sirasi(text) from public, anon, authenticated;

create or replace function public.prevent_role_self_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_role text;
  c_sira int; eski_sira int; yeni_sira int;
begin
  if new.role is not distinct from old.role then
    return new;
  end if;

  if auth.uid() is null then
    -- JWT'siz çağrı: yalnızca güvenilir sunucu yolları (SQL Editor / service_role). İstemci rolleri (anon/authenticated) reddedilir.
    if coalesce(nullif(current_setting('role', true), ''), 'none') in ('none', 'postgres', 'service_role', 'supabase_admin') then
      return new;
    end if;
    raise exception 'Rol değişikliği için oturum gerekir.' using errcode = '42501';
  end if;

  select role into caller_role from public.profiles where id = auth.uid();
  if caller_role is null or caller_role not in ('admin', 'owner') then
    raise exception 'Rol değişikliği sadece admin/owner (Site Sahibi) tarafından yapılabilir.' using errcode = '42501';
  end if;

  if auth.uid() = old.id then
    raise exception 'Kendi rolünü değiştiremezsin.' using errcode = '42501';
  end if;
  if old.role = 'owner' then
    raise exception 'Site Sahibi''nin rolü bu yoldan değiştirilemez.' using errcode = '42501';
  end if;

  c_sira := public._rol_sirasi(caller_role);
  eski_sira := public._rol_sirasi(old.role);
  yeni_sira := public._rol_sirasi(new.role);

  if caller_role = 'admin' then
    if eski_sira >= c_sira then
      raise exception 'Bir Yönetici, başka bir Yönetici''nin ya da Site Sahibi''nin rolünü değiştiremez.' using errcode = '42501';
    end if;
    if yeni_sira >= c_sira then
      raise exception 'Yönetici ve Site Sahibi rolünü yalnızca Site Sahibi verebilir.' using errcode = '42501';
    end if;
  end if;
  -- owner: başkalarına her rolü verebilir (owner dahil)
  return new;
end;
$$;
revoke execute on function public.prevent_role_self_escalation() from public, anon, authenticated;

drop trigger if exists trg_prevent_role_escalation on public.profiles;
create trigger trg_prevent_role_escalation
  before update on public.profiles
  for each row execute function public.prevent_role_self_escalation();

-- ---------------------------------------------------------------------------- 2) Silme makbuzları sekmesi yetkisi
do $$
begin
  alter table public.ozellik_varsayilan_kapali drop constraint if exists ozellik_varsayilan_kapali_anahtar_chk;
  alter table public.ozellik_varsayilan_kapali
    add constraint ozellik_varsayilan_kapali_anahtar_chk check (ozellik_anahtari in (
      'hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
      'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
      'turnstile_sekmesi', 'silme_makbuzlari_sekmesi'));
end $$;

create or replace function public.owner_kapali_ozellik_ayarla(p_ozellik text, p_rol text, p_acik boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.'; end if;
  if p_ozellik is null or p_ozellik not in ('hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
       'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
       'turnstile_sekmesi', 'silme_makbuzlari_sekmesi') then
    raise exception 'Geçersiz özellik anahtarı.';
  end if;
  if p_rol is null or p_rol not in ('admin', 'manager', 'editor', 'special_user', 'user') then raise exception 'Geçersiz rol.'; end if;
  if p_ozellik in ('hesap_silme_onayi', 'yetki_ayarlari') and p_rol in ('special_user', 'user') then raise exception 'Bu özellik üye rolleri için tanımlı değil.'; end if;
  if p_ozellik in ('havastil_groq_kota', 'izleme_okuma_yonetimi', 'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'yonetim_medya_kota', 'turnstile_sekmesi', 'silme_makbuzlari_sekmesi') and p_rol <> 'admin' then
    raise exception 'Bu özellik yalnızca Yönetici (admin) rolü için tanımlıdır.';
  end if;
  insert into public.ozellik_varsayilan_kapali as o (ozellik_anahtari, rol, acik, guncelleyen_id)
  values (p_ozellik, p_rol, coalesce(p_acik, false), auth.uid())
  on conflict (ozellik_anahtari, rol) do update
    set acik = excluded.acik, guncelleyen_id = excluded.guncelleyen_id, updated_at = now();
end $$;
revoke all on function public.owner_kapali_ozellik_ayarla(text, text, boolean) from public, anon;
grant execute on function public.owner_kapali_ozellik_ayarla(text, text, boolean) to authenticated;

-- Varsayılan AÇIK (mevcut davranış bozulmasın): satır yoksa eklenir; Site Sahibi'nin sonraki kararı ezilmez.
insert into public.ozellik_varsayilan_kapali (ozellik_anahtari, rol, acik)
values ('silme_makbuzlari_sekmesi', 'admin', true)
on conflict (ozellik_anahtari, rol) do nothing;

create or replace function public.silme_makbuzlari_yetkili()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.role = 'owner'
                      or (p.role = 'admin' and not coalesce(p.is_suspended, false)
                          and coalesce((select o.acik from public.ozellik_varsayilan_kapali o
                                         where o.ozellik_anahtari = 'silme_makbuzlari_sekmesi' and o.rol = 'admin'), true))
                     from public.profiles p where p.id = auth.uid()), false);
$$;
revoke all on function public.silme_makbuzlari_yetkili() from public, anon;
grant execute on function public.silme_makbuzlari_yetkili() to authenticated;

-- RLS: makbuz okuma/silme yeni kapıdan geçer (ekleme zaten yalnızca sunucu yolundan gelir; is_admin kalır).
drop policy if exists silme_makbuzlari_oku on public.silme_makbuzlari;
create policy silme_makbuzlari_oku on public.silme_makbuzlari for select to authenticated using (public.silme_makbuzlari_yetkili());
drop policy if exists silme_makbuzlari_sil on public.silme_makbuzlari;
create policy silme_makbuzlari_sil on public.silme_makbuzlari for delete to authenticated using (public.silme_makbuzlari_yetkili());

-- Makbuz RPC'lerindeki "not public.is_admin()" denetimini yeni kapıyla değiştir. İkinci çalıştırmada eşleşme kalmaz → değişiklik olmaz.
do $$
declare r record; tanim text;
begin
  for r in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('silme_makbuzlari_listele', 'silme_makbuzlari_sil', 'silme_makbuzu_dogrula',
                         'veri_saklama_ayar_getir', 'veri_saklama_ayar_kaydet', 'guvenlik_loglari_simdi_temizle')
  loop
    tanim := pg_get_functiondef(r.oid);
    if position('not public.is_admin()' in tanim) > 0 then
      execute replace(tanim, 'not public.is_admin()', 'not public.silme_makbuzlari_yetkili()');
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------- 3) Davet günlük sınırı: tavan yok (boş = sınırsız)
do $$
begin
  alter table public.davet_ayarlari drop constraint if exists davet_ayarlari_gunluk_limit_check;
  alter table public.davet_ayarlari drop constraint if exists davet_ayarlari_gunluk_pozitif;
  alter table public.davet_ayarlari add constraint davet_ayarlari_gunluk_pozitif check (gunluk_limit is null or gunluk_limit > 0);
end $$;

create or replace function public.owner_davet_ayarlari_kaydet(
  p_acik boolean, p_baslangic timestamptz, p_bitis timestamptz, p_toplam int, p_gunluk int)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then
    raise exception 'Davet ayarlarını yalnızca Site Sahibi (owner) değiştirebilir.';
  end if;
  if p_baslangic is not null and p_bitis is not null and p_bitis <= p_baslangic then
    raise exception 'Bitiş tarihi başlangıçtan sonra olmalı.';
  end if;
  if p_toplam is not null and p_toplam <= 0 then raise exception 'Toplam davet sınırı 1 veya daha büyük olmalı (boş = sınırsız).'; end if;
  if p_gunluk is not null and p_gunluk <= 0 then raise exception 'Günlük sınır 1 veya daha büyük olmalı (boş = sınırsız).'; end if;
  update public.davet_ayarlari
     set davetler_acik = coalesce(p_acik, true), baslangic = p_baslangic, bitis = p_bitis,
         toplam_limit = p_toplam, gunluk_limit = p_gunluk, guncelleyen = auth.uid(), guncelleme = now()
   where id = 1;
end;
$$;
revoke execute on function public.owner_davet_ayarlari_kaydet(boolean, timestamptz, timestamptz, int, int) from public, anon;
grant execute on function public.owner_davet_ayarlari_kaydet(boolean, timestamptz, timestamptz, int, int) to authenticated;

-- ---------------------------------------------------------------------------- 4) Üye bazlı silme kapsam taraması
-- Çağıranın KENDİ hesabı için: rolü, Yetki Ayarları'ndaki özellik durumu ve gerçek kayıt sayılarıyla hangi veri kategorilerinin
-- (kısmi silmede ve tam silmede) silineceğini döndürür. Form bunu açılır "ne silinir?" kutularında gösterir.
-- Çift kontrol: (a) rolün ilgili özelliğe Yetki Ayarları'ndan erişimi (ozellik_erisimi_var_mi) ve (b) tabloda gerçekten kayıt var mı.
-- Özelliği KAPALI ve kaydı OLMAYAN öğe gizlenir; özelliği kapalı ama kaydı OLAN öğe "özellik kapalı, kayıt var" notuyla yine silinir.
create or replace function public.hesap_silme_kapsam_taramasi()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  rol text;
  sonuc jsonb := '[]'::jsonb;
  g record; o record;
  ogeler jsonb; adet bigint; acik boolean; toplam bigint;
begin
  if uid is null then raise exception 'Oturum gerekli.' using errcode = '42501'; end if;
  select p.role into rol from public.profiles p where p.id = uid;
  if rol is null then raise exception 'Profil bulunamadı.'; end if;

  for g in
    select * from (values
      (1, 'listeler',        'Listelerim ve erişim/indirme kayıtlarım', 'Okuma/izleme listelerin, içeriklere erişim ve indirme geçmişin ile akademik koleksiyonların.', false),
      (2, 'yorumlar_notlar', 'Yorumlarım ve notlarım',                  'Yaptığın yorumlar, Notlarım, akademik notlar ve not ekleri.', false),
      (3, 'r2_dosyalari',    'Yüklediğim dosyalar ve akademik PDF''lerim', 'Cloudflare R2 nesne depolamasındaki dosyaların ve kütüphanendeki PDF''ler.', false),
      (4, 'tam_ek',          'Yalnızca tam hesap silmede ayrıca silinenler', 'Hesabı tamamen kapatırsan yukarıdakilere ek olarak bunlar da silinir.', true)
    ) as t(sira, anahtar, ad, aciklama, yalniz_tam) order by sira
  loop
    ogeler := '[]'::jsonb; toplam := 0;
    for o in
      select * from (values
        -- grup, ad, tablo, kolon, ek_kosul, özellik anahtarı, roller (null = herkes), açıklama
        ('listeler', 'Erişim kayıtları (okuma/izleme)', 'content_access', 'user_id', '', null::text, null::text[], 'Hangi içeriklere erişim/okundu bilgin.'),
        ('listeler', 'İndirme kayıtları', 'indirme_loglari', 'user_id', '', null, null, 'İndirdiğin dosyaların günlüğü.'),
        ('listeler', 'Akademik koleksiyon öğeleri', 'akademik_koleksiyon_ogeleri', 'user_id', '', 'akademik_kutuphane', null, 'Koleksiyonlara eklediğin kaynaklar.'),
        ('listeler', 'Akademik koleksiyonlar / klasörler', 'akademik_koleksiyonlar', 'user_id', '', 'akademik_kutuphane', null, 'Kütüphanende oluşturduğun klasör ve koleksiyonlar.'),
        ('listeler', 'Akademik paylaşım bağlantıları', 'akademik_paylasimlari', 'user_id', '', 'akademik_kutuphane', null, 'Başkalarıyla paylaştığın kütüphane bağlantıları.'),
        ('yorumlar_notlar', 'Yorumlar', 'yorumlar', 'user_id', '', null, null, 'Yazı ve projelere yaptığın yorumlar.'),
        ('yorumlar_notlar', 'Akademik notlar', 'akademik_notlar', 'user_id', '', 'akademik_kutuphane', null, 'PDF vurguların ve kaynak notların.'),
        ('yorumlar_notlar', 'Notlarım', 'notlar', 'user_id', '', null, null, 'Notlarım bölümündeki notların (şifreli olanlar dahil).'),
        ('yorumlar_notlar', 'Not ekleri', 'not_ek_kayitlari', 'user_id', '', null, null, 'Notlarına eklediğin dosyaların kayıtları (R2 nesneleri de silinir).'),
        ('r2_dosyalari', 'R2 arşiv dosyaları', 'r2_arsiv', 'sahip_id', '', null, null, 'Cloudflare R2''ye yüklediğin dosyaların kayıtları ve nesneleri.'),
        ('r2_dosyalari', 'Akademik PDF dosyaları', 'akademik_kaynaklar', 'user_id', 'and pdf_r2_yolu is not null', 'akademik_kutuphane', null, 'Kaynaklarına yüklediğin PDF''ler (kaynak kaydı kalır, dosya silinir).'),
        ('tam_ek', 'Akademik kaynak kayıtların (kaynakça)', 'akademik_kaynaklar', 'user_id', '', 'akademik_kutuphane', null, 'Kütüphanendeki tüm kaynak kayıtları.'),
        ('tam_ek', 'Taslak içerikler', 'taslak_icerikler', 'created_by', '', null, array['editor','manager','admin','owner'], 'İçerik rolüyle hazırladığın taslaklar.'),
        ('tam_ek', 'Özel içerikler', 'special_content', 'author_id', '', 'ozel_icerik_yonetimi', array['manager','admin','owner'], 'Yazar olarak eklediğin özel içerikler.'),
        ('tam_ek', 'Yazı medyası', 'yazi_medya', 'olusturan', '', null, array['editor','manager','admin','owner'], 'Yazılarına yüklediğin görsel/medya kayıtları.')
      ) as x(grup, ad, tablo, kolon, ek, ozellik, roller, aciklama)
      where x.grup = g.anahtar
    loop
      adet := public._hs_say(o.tablo, o.kolon, uid, o.ek);
      acik := case when o.ozellik is null then null else coalesce(public.ozellik_erisimi_var_mi(o.ozellik, rol), true) end;
      -- Rol bu öğe türünü hiç kullanamıyorsa (rol listesi dışında) ve kayıt da yoksa gösterme.
      if adet = 0 and o.roller is not null and not (rol = any (o.roller)) then continue; end if;
      -- Özelliği KAPALI ve kaydı yoksa gösterme.
      if adet = 0 and acik is false then continue; end if;
      ogeler := ogeler || jsonb_build_array(jsonb_build_object(
        'ad', o.ad, 'aciklama', o.aciklama, 'tablo', o.tablo, 'adet', adet, 'ozellik', o.ozellik,
        'ozellik_acik', acik,
        'not', case when acik is false and adet > 0 then 'Bu özellik rolün için şu an kapalı, ama hesabında kayıt görünüyor; silinir.' else null end));
      toplam := toplam + adet;
    end loop;

    if g.yalniz_tam then
      -- Sabit (sayaç gerektirmeyen) tam-silme öğeleri
      ogeler := ogeler || jsonb_build_array(
        jsonb_build_object('ad', 'Hesap profilin ve kimlik kaydın', 'aciklama', 'Ad, e-posta, rol ve tercihlerin; giriş yöntemlerin (e-posta/Google).', 'tablo', 'profiles', 'adet', 1, 'ozellik', null, 'ozellik_acik', null, 'not', null),
        jsonb_build_object('ad', 'Aktif oturumların (tüm cihazlar)', 'aciklama', 'Hesap askıya alınınca tüm cihazlardan çıkış yapılır.', 'tablo', 'auth.sessions', 'adet', null, 'ozellik', null, 'ozellik_acik', null, 'not', null),
        jsonb_build_object('ad', 'Güvenlik günlükleri (anonimleştirilir)', 'aciklama', 'Silinmez ama kimliğinle bağı koparılır; maskeli IP ile, saklama süresi dolunca otomatik silinir.', 'tablo', 'turnstile_olay_gecmisi', 'adet', null, 'ozellik', null, 'ozellik_acik', null, 'not', null));
    end if;

    sonuc := sonuc || jsonb_build_array(jsonb_build_object(
      'anahtar', g.anahtar, 'ad', g.ad, 'aciklama', g.aciklama, 'yalniz_tam', g.yalniz_tam,
      'toplam', toplam, 'ogeler', ogeler));
  end loop;

  return jsonb_build_object('rol', rol, 'gruplar', sonuc);
end $$;
revoke all on function public.hesap_silme_kapsam_taramasi() from public, anon;
grant execute on function public.hesap_silme_kapsam_taramasi() to authenticated;

-- ---------------------------------------------------------------------------- 5) Silme makbuzları yedeği (yalnızca Site Sahibi)
-- Yedek ZIP'ine (veritabani/json/<tablo>.json) ve makbuz panelindeki "Makbuz yedeği indir" dosyasına yazılacak satırları sayfa sayfa verir.
-- Geri yükleme mevcut sistem_geri_yukle_tablo() ile yapılır ('eksikleri': mevcut makbuz ezilmez; mühür belge_sha256_hash yeniden hesaplandığında
-- aynı alanlardan aynı değeri üretir, yani doğrulanabilirlik korunur). silme_makbuzu_tuzu korumalıdır: mevcut tuzun üzerine yazılmaz.
create or replace function public.sistem_makbuz_yedegi_oku(p_tablo text, p_ofset int default 0, p_adet int default 500)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare sonuc jsonb;
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.' using errcode = '42501'; end if;
  if p_tablo is null or p_tablo not in ('silme_makbuzlari', 'silme_makbuzu_silme_gunlugu', 'veri_saklama_ayarlari', 'silme_makbuzu_tuzu') then
    raise exception 'Geçersiz makbuz yedeği tablosu.';
  end if;
  if to_regclass('public.' || p_tablo) is null then return '[]'::jsonb; end if;
  execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from (select * from public.%I order by 1 offset %s limit %s) t',
                 p_tablo, greatest(coalesce(p_ofset, 0), 0), least(greatest(coalesce(p_adet, 500), 1), 1000)) into sonuc;
  return sonuc;
end $$;
revoke all on function public.sistem_makbuz_yedegi_oku(text, int, int) from public, anon;
grant execute on function public.sistem_makbuz_yedegi_oku(text, int, int) to authenticated;

-- ============================================================================
-- Üye verisi indirme izni: hedef rol listesi güncel hiyerarşiyle uyumlu (demo eklendi)
-- ============================================================================
do $$
declare v_ad text;
begin
  if to_regclass('public.uye_aktarim_yetkileri') is null then return; end if;
  select conname into v_ad from pg_constraint
   where conrelid = 'public.uye_aktarim_yetkileri'::regclass and contype = 'c'
     and pg_get_constraintdef(oid) ilike '%hedef_roller%';
  if v_ad is not null then
    execute format('alter table public.uye_aktarim_yetkileri drop constraint %I', v_ad);
  end if;
  alter table public.uye_aktarim_yetkileri
    add constraint uye_aktarim_hedef_roller_gecerli
    check (hedef_roller <@ array['user','special_user','editor','manager','admin','demo']::text[]);
exception when duplicate_object then null;
end $$;
