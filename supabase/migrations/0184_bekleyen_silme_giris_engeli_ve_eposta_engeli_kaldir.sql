-- ============================================================================
-- 0184 — (1) E-POSTA ENGELİNİ KALDIR (silinen kişi yeniden kayıt olabilir, sıfırdan başlar)
--        (2) BEKLEYEN SİLMEDE HESAP GİRİŞE KAPALI (bekliyor / onay_bekliyor iken giriş yapılamaz) — idempotent
-- ----------------------------------------------------------------------------
-- • Eski 0183'teki "silinen e-posta yeniden hesap açamaz" engeli tamamen kaldırılır (tetikleyici, fonksiyonlar, tablo).
-- • Site sahibi/yönetici silme başlatınca (bekleyen_silmeler satırı açılınca) hesap GİRİŞE KAPATILIR (auth.users.banned_until);
--   silme geri alınır/reddedilirse giriş yeniden açılır. Süre dolunca hesap zaten kalıcı silinir (silme makbuzu yalnızca o zaman üretilir).
-- • Üyenin KENDİ hesabını silmesi (30 gün, giriş yapınca iptal) bu dosyadan etkilenmez.
-- Gereksinim: 0183. Tekrar çalıştırmak güvenlidir.
-- ============================================================================
drop trigger if exists engelli_eposta_kontrol on auth.users;
drop function if exists public._engelli_eposta_kontrol();
drop function if exists public.hesap_engel_durumu(text);
drop function if exists public.silinen_eposta_engelle(text, text);
drop table if exists public.silinen_eposta_engeli;

create or replace function public._bekleyen_silme_giris_engeli() returns trigger language plpgsql security definer set search_path = public, auth as $$
begin
  if tg_op = 'INSERT' then
    if new.durum in ('bekliyor', 'onay_bekliyor') then
      update auth.users set banned_until = now() + interval '100 years' where id = new.hedef;
    end if;
    return new;
  end if;
  -- UPDATE: bekleme sona erdi ve silme UYGULANMADI (geri alındı / reddedildi / hata) → girişi yeniden aç
  if old.durum in ('bekliyor', 'onay_bekliyor') and new.durum in ('geri_alindi', 'reddedildi', 'hata') then
    if not exists (select 1 from public.bekleyen_silmeler b where b.hedef = new.hedef and b.id <> new.id and b.durum in ('bekliyor', 'onay_bekliyor'))
       and not exists (select 1 from public.hesap_silme_talepleri t where t.user_id = new.hedef and t.talep_turu = 'owner') then
      update auth.users set banned_until = null where id = new.hedef;
    end if;
  end if;
  return new;
end $$;
revoke all on function public._bekleyen_silme_giris_engeli() from public, anon, authenticated;

drop trigger if exists bekleyen_silme_giris_engeli_ekle on public.bekleyen_silmeler;
create trigger bekleyen_silme_giris_engeli_ekle after insert on public.bekleyen_silmeler for each row execute function public._bekleyen_silme_giris_engeli();
drop trigger if exists bekleyen_silme_giris_engeli_guncelle on public.bekleyen_silmeler;
create trigger bekleyen_silme_giris_engeli_guncelle after update of durum on public.bekleyen_silmeler for each row execute function public._bekleyen_silme_giris_engeli();

-- Zaten bekleyen kayıtlar için (0183 çalıştırıldıktan sonra açılmış olanlar) girişi şimdi kapat
update auth.users u set banned_until = now() + interval '100 years'
 where u.id in (select hedef from public.bekleyen_silmeler where durum in ('bekliyor', 'onay_bekliyor'));
