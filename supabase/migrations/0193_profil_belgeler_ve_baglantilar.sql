-- ============================================================================
-- 0193 — PROFİL SEKMESİ: BELGELER (lisans · sertifika · katılım · etkinlik) ve BAĞLANTILAR
-- Önkoşullar: 0078/0099 (ozellik_varsayilan_kapali), 0021 (is_owner), 0128 (yazi_medya), 0057 (r2_arsiv).
-- Tekrar çalıştırılabilir (idempotent).
--
-- GİZLİLİK MİMARİSİ (neden bu tablo var):
--   • HERKESE AÇIK kayıtlar GitHub'daki _data/profil/*.json dosyalarında durur (statik, hızlı, indekslenebilir, Supabase kotası harcamaz).
--   • GİZLİ kayıtların (başlık, kurum, açıklama, kimlik numarası, dosya adı...) HİÇBİR KOPYASI GitHub'a gitmez; yalnızca bu tabloda durur.
--     Tablo RLS ile yalnızca Site Sahibi'ne (ve Yetki Ayarları'ndan açılırsa Yönetici'ye) açıktır; anon HİÇBİR şey okuyamaz.
--   • Bir kayıt "gizle" denince GitHub'dan silinip buraya taşınır; "herkese aç" denince buradan GitHub'a taşınır (tek yönlü gerçek).
--   • Bir bölüm/sayfa tamamen kapatılınca açık kayıtlar da buraya taşınır (onceki_gorunurluk='herkes') → yeniden açılınca geri yayınlanabilir.
--   Dosya baytları R2'dedir (mevcut Arşiv); görünürlük yazi_medya eşlemesiyle belirlenir (eşleme yoksa /m/ adresi hiçbir şey vermez).
--
-- 'profil_belgeler' özelliği — Yetki Ayarları › Özellikler. VARSAYILAN KAPALI: yalnızca Site Sahibi; Yönetici için sürgü ile açılır.
-- ============================================================================

-- ---------- 1) Özellik anahtarı ----------
do $$
begin
  alter table public.ozellik_varsayilan_kapali drop constraint if exists ozellik_varsayilan_kapali_anahtar_chk;
  alter table public.ozellik_varsayilan_kapali
    add constraint ozellik_varsayilan_kapali_anahtar_chk check (ozellik_anahtari in (
      'hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
      'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
      'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'arac_sunucu_uyandir', 'gundem_360', 'hesap_sorgu_yonetimi',
      'profil_belgeler'));
end $$;

create or replace function public.owner_kapali_ozellik_ayarla(p_ozellik text, p_rol text, p_acik boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.'; end if;
  if p_ozellik is null or p_ozellik not in ('hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
       'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
       'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'arac_sunucu_uyandir', 'gundem_360', 'hesap_sorgu_yonetimi',
       'profil_belgeler') then
    raise exception 'Geçersiz özellik anahtarı.';
  end if;
  if p_rol is null or p_rol not in ('owner', 'admin', 'manager', 'editor', 'special_user', 'user') then raise exception 'Geçersiz rol.'; end if;
  if p_rol = 'owner' and p_ozellik <> 'gundem_360' then raise exception 'Site Sahibi için bu özellik sürgüsü tanımlı değil.'; end if;
  if p_ozellik in ('hesap_silme_onayi', 'yetki_ayarlari') and p_rol in ('special_user', 'user') then raise exception 'Bu özellik üye rolleri için tanımlı değil.'; end if;
  if p_ozellik in ('havastil_groq_kota', 'izleme_okuma_yonetimi', 'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'yonetim_medya_kota', 'turnstile_sekmesi',
                   'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'hesap_sorgu_yonetimi', 'profil_belgeler') and p_rol <> 'admin' then
    raise exception 'Bu özellik yalnızca Yönetici (admin) rolü için tanımlıdır.';
  end if;
  insert into public.ozellik_varsayilan_kapali as o (ozellik_anahtari, rol, acik, guncelleyen_id)
  values (p_ozellik, p_rol, coalesce(p_acik, false), auth.uid())
  on conflict (ozellik_anahtari, rol) do update
    set acik = excluded.acik, guncelleyen_id = excluded.guncelleyen_id, updated_at = now();
end $$;
revoke all on function public.owner_kapali_ozellik_ayarla(text, text, boolean) from public, anon;
grant execute on function public.owner_kapali_ozellik_ayarla(text, text, boolean) to authenticated;

-- Karar: Site Sahibi her zaman; Yönetici yalnızca anahtar AÇIKSA (satır yok = KAPALI, fail-closed) ve askıda değilse. Demo/diğer roller asla.
create or replace function public.profil_yetkili()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.role = 'owner'
                      or (p.role = 'admin' and not coalesce(p.is_suspended, false)
                          and coalesce((select o.acik from public.ozellik_varsayilan_kapali o
                                         where o.ozellik_anahtari = 'profil_belgeler' and o.rol = 'admin'), false))
                     from public.profiles p where p.id = auth.uid()), false);
$$;
revoke all on function public.profil_yetkili() from public, anon;
grant execute on function public.profil_yetkili() to authenticated;

-- Worker (service_role) için: "bu rol Profil yönetimine yetkili mi?" (kullanıcının askı durumunu Worker zaten ayrıca doğrular).
create or replace function public.profil_rol_acik(p_rol text)
returns boolean language sql stable security definer set search_path = public as $$
  select case when p_rol = 'owner' then true
              when p_rol = 'admin' then coalesce((select o.acik from public.ozellik_varsayilan_kapali o
                                                   where o.ozellik_anahtari = 'profil_belgeler' and o.rol = 'admin'), false)
              else false end;
$$;
revoke all on function public.profil_rol_acik(text) from public, anon, authenticated;
grant execute on function public.profil_rol_acik(text) to service_role;

-- ---------- 2) Gizli kayıtlar ----------
create table if not exists public.profil_kayitlari (
  id                 text primary key check (id ~ '^[a-z0-9]{6,40}$'),
  bolum              text not null check (bolum in ('belgeler', 'baglantilar')),
  tur                text not null check (tur in ('oge', 'klasor')),
  veri               jsonb not null default '{}'::jsonb check (pg_column_size(veri) < 120000),
  onceki_gorunurluk  text check (onceki_gorunurluk in ('herkes', 'gizli')),
  olusturan          uuid references auth.users(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
comment on table public.profil_kayitlari is
  'Profil sekmesinin GİZLİ belge/bağlantı/klasör kayıtları (herkese açık olanlar GitHub _data/profil/*.json içindedir). RLS: yalnızca profil_yetkili().';
create index if not exists profil_kayitlari_bolum_idx on public.profil_kayitlari (bolum, tur);

drop trigger if exists trg_profil_kayitlari_updated_at on public.profil_kayitlari;
create trigger trg_profil_kayitlari_updated_at
  before update on public.profil_kayitlari
  for each row execute function public.set_updated_at();

alter table public.profil_kayitlari enable row level security;
revoke all on public.profil_kayitlari from public, anon, authenticated;
grant select, insert, update, delete on public.profil_kayitlari to authenticated;

drop policy if exists profil_kayitlari_oku on public.profil_kayitlari;
create policy profil_kayitlari_oku on public.profil_kayitlari for select to authenticated using (public.profil_yetkili());
drop policy if exists profil_kayitlari_ekle on public.profil_kayitlari;
create policy profil_kayitlari_ekle on public.profil_kayitlari for insert to authenticated with check (public.profil_yetkili());
drop policy if exists profil_kayitlari_guncelle on public.profil_kayitlari;
create policy profil_kayitlari_guncelle on public.profil_kayitlari for update to authenticated using (public.profil_yetkili()) with check (public.profil_yetkili());
drop policy if exists profil_kayitlari_sil on public.profil_kayitlari;
create policy profil_kayitlari_sil on public.profil_kayitlari for delete to authenticated using (public.profil_yetkili());
