-- =============================================================
-- 🌐 홈페이지(hssup.co.kr) 재료 판매 + 비회원 주문 + 상담 요청 (2026-12-02)
--
-- 아임웹 홈페이지를 자체 홈페이지(hssup-web)로 옮기면서, 홈페이지도 앱과 같은 주문표(orders, order_items)와
-- 같은 나이스페이 결제(nicepay-return)를 쓴다. 홈페이지 주문도 앱의 '주문 관리'에 그대로 뜬다.
--
--  1) orders.channel   : 주문이 들어온 곳. 'app'(앱) / 'web'(홈페이지). 기존 주문은 모두 'app'.
--  2) orders.user_id   : 비워둘 수 있게. 홈페이지 비회원 주문은 회원 없이 주문자 이름, 연락처로만 관리한다.
--                        비회원 주문은 브라우저가 아니라 서버 함수(web-shop, 서비스 키)가 만든다.
--                        회원이 DB에 직접 넣을 때의 잠금(guard_orders_write)은 그대로 둔다.
--  3) products.web_sale: 홈페이지에 보여주고 팔지. 기본은 판매. 마취 크림류는 처음에 숨겨 둔다(앱 재료샵은 그대로).
--     products.web     : 홈페이지에서만 쓰는 정보(프루피팝 컬러 코드, 라인, 상세 이미지 등). 앱은 쓰지 않는다.
--  4) 프루피팝 색소 6종 + 세트 3종을 재료샵 상품으로 추가 (아임웹에서 팔던 가격 그대로, 재고는 우선 100)
--  5) site_inquiries   : 홈페이지 '상담/예약' 요청. 서버 함수가 넣고, 원장님과 운영진만 보고 고친다.
--
-- Supabase SQL Editor 에서 실행. (재실행 안전)
-- =============================================================

-- ---------- 1, 2) 주문 ----------
alter table public.orders add column if not exists channel text not null default 'app';
alter table public.orders drop constraint if exists orders_channel_check;
alter table public.orders add constraint orders_channel_check check (channel in ('app', 'web'));
alter table public.orders alter column user_id drop not null;
create index if not exists orders_channel_created_idx on public.orders (channel, created_at desc);

-- ---------- 3) 상품의 홈페이지 판매 여부 ----------
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'products' and column_name = 'web_sale'
  ) then
    alter table public.products add column web_sale boolean not null default true;
    -- 처음 한 번만: 마취 크림류는 누구나 사는 홈페이지에서는 숨긴다. 앱 '재료샵 관리'에서 언제든 다시 켤 수 있다.
    update public.products set web_sale = false where category = '마취제' or name in ('1차 크림', '2차 크림');
  end if;
end $$;
alter table public.products add column if not exists web jsonb;

-- ---------- 4) 프루피팝 상품 ----------
-- 사진은 홈페이지(www.hssup.co.kr/media/fruppypop/...)에 올라가 있다. 앱에서 사진을 바꾸면 그 사진이 쓰인다.
-- 같은 이름이 이미 있으면 넣지 않는다.
with fp(name, price, original_price, stock, image_url, description, web) as (
  values
  ('FRUPPYPOP MAPLE 메이플 - 10ml', 45000, null::int, 100, 'https://www.hssup.co.kr/media/fruppypop/b01-maple.webp',
   '프루피팝 브라운 라인 B01. 자연스러운 웜 브라운.',
   '{"brand":"FRUPPYPOP","code":"B01","en":"MAPLE","ko":"메이플","line":"brown","volume":"10ml","sort":1,"imweb":175,"detail":["common","b01"]}'::jsonb),
  ('FRUPPYPOP DARK CHOCO 다크브라운 - 10ml', 45000, null, 100, 'https://www.hssup.co.kr/media/fruppypop/b02-dark-choco.webp',
   '프루피팝 브라운 라인 B02. 깊고 진한 다크 브라운.',
   '{"brand":"FRUPPYPOP","code":"B02","en":"DARK CHOCO","ko":"다크브라운","line":"brown","volume":"10ml","sort":2,"imweb":174,"detail":["common","b02"]}'),
  ('FRUPPYPOP GREEN APPLE 풋사과 - 5ml', 39000, null, 100, 'https://www.hssup.co.kr/media/fruppypop/r01-green-apple.webp',
   '프루피팝 컬러 컨트롤(중화) 라인 R01.',
   '{"brand":"FRUPPYPOP","code":"R01","en":"GREEN APPLE","ko":"풋사과","line":"control","volume":"5ml","sort":3,"imweb":179,"detail":["common","r01"]}'),
  ('FRUPPYPOP LEMON 레몬 - 5ml', 39000, null, 100, 'https://www.hssup.co.kr/media/fruppypop/r02-lemon.webp',
   '프루피팝 컬러 컨트롤(중화) 라인 R02.',
   '{"brand":"FRUPPYPOP","code":"R02","en":"LEMON","ko":"레몬","line":"control","volume":"5ml","sort":4,"imweb":178,"detail":["common","r02"]}'),
  ('FRUPPYPOP ORANGE 오렌지 - 5ml', 39000, null, 100, 'https://www.hssup.co.kr/media/fruppypop/r03-orange.webp',
   '프루피팝 컬러 컨트롤(중화) 라인 R03.',
   '{"brand":"FRUPPYPOP","code":"R03","en":"ORANGE","ko":"오렌지","line":"control","volume":"5ml","sort":5,"imweb":176,"detail":["common","r03"]}'),
  ('FRUPPYPOP MELLOW 멜로우(배) - 5ml', 39000, null, 100, 'https://www.hssup.co.kr/media/fruppypop/r04-mellow.webp',
   '프루피팝 컬러 컨트롤(중화) 라인 R04.',
   '{"brand":"FRUPPYPOP","code":"R04","en":"MELLOW","ko":"멜로우 (배)","line":"control","volume":"5ml","sort":6,"imweb":177,"detail":["common","r04"]}'),
  ('FRUPPYPOP 브라운 라인 세트 (MAPLE + DARK CHOCO)', 85000, 90000, 100, 'https://www.hssup.co.kr/media/fruppypop/set-brown.webp',
   '브라운 라인 2종 세트: MAPLE 10ml + DARK CHOCO 10ml',
   '{"brand":"FRUPPYPOP","set":"brown","title":"브라운 라인","items":["B01","B02"],"sort":7}'),
  ('FRUPPYPOP 컬러 컨트롤 라인 세트 (4종)', 145000, 156000, 100, 'https://www.hssup.co.kr/media/fruppypop/set-control.webp',
   '컬러 컨트롤(중화) 라인 4종 세트: GREEN APPLE, LEMON, ORANGE, MELLOW 각 5ml',
   '{"brand":"FRUPPYPOP","set":"control","title":"컬러 컨트롤 라인","items":["R01","R02","R03","R04"],"sort":8}'),
  ('FRUPPYPOP 6 COLORS 전체구성', 220000, 246000, 100, 'https://www.hssup.co.kr/media/fruppypop/set-all.webp',
   '프루피팝 6가지 컬러 전체 구성 (26,000원 할인)',
   '{"brand":"FRUPPYPOP","set":"all","title":"6 COLORS 전체구성","items":["B01","B02","R01","R02","R03","R04"],"sort":9}')
)
insert into public.products (name, brand, category, price, original_price, stock, is_active, web_sale, image_url, image_urls, description, web)
select fp.name, 'FRUPPYPOP', '색소', fp.price, fp.original_price, fp.stock, true, true,
       fp.image_url, jsonb_build_array(fp.image_url), fp.description, fp.web
from fp
where not exists (select 1 from public.products p where p.name = fp.name);

-- ---------- 5) 홈페이지 상담/예약 요청 ----------
create table if not exists public.site_inquiries (
  id uuid primary key default gen_random_uuid(),
  kind text not null default '상담',            -- 상담 / 예약 / 시술·수강
  name text not null,
  phone text not null,
  email text,
  preferred_date date,
  preferred_time text,
  message text not null,
  user_id uuid references public.profiles(id) on delete set null,   -- 로그인하고 보냈으면 회원
  status text not null default 'new',          -- new(새 요청) / contacted(연락함) / done(완료)
  admin_memo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.site_inquiries drop constraint if exists site_inquiries_status_check;
alter table public.site_inquiries add constraint site_inquiries_status_check check (status in ('new', 'contacted', 'done'));
create index if not exists site_inquiries_created_idx on public.site_inquiries (created_at desc);

alter table public.site_inquiries enable row level security;

-- 넣기는 서버 함수(서비스 키)만 한다. 브라우저에서 직접 넣는 정책은 만들지 않는다.
drop policy if exists "site_inquiries_staff_select" on public.site_inquiries;
create policy "site_inquiries_staff_select" on public.site_inquiries for select
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'staff')));
drop policy if exists "site_inquiries_staff_update" on public.site_inquiries;
create policy "site_inquiries_staff_update" on public.site_inquiries for update
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'staff')))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'staff')));
drop policy if exists "site_inquiries_staff_delete" on public.site_inquiries;
create policy "site_inquiries_staff_delete" on public.site_inquiries for delete
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'staff')));

notify pgrst, 'reload schema';

-- 되돌리기 (문제가 생기면 필요한 줄만 주석을 풀어 실행)
-- drop table if exists public.site_inquiries;
-- delete from public.products where brand = 'FRUPPYPOP' and web ? 'brand';
-- alter table public.products drop column if exists web, drop column if exists web_sale;
-- (orders.channel, user_id 는 비회원 주문이 생긴 뒤에는 되돌리지 말 것)
