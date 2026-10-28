-- =============================================================
-- 📦 재고, 원가 (2026-10-28)
--
-- 품목(inventory_items)은 구분(kind)이 둘이다.
--   sale   = 판매 상품 (재료샵에서 파는 것, 재료샵 상품과 연결 가능)
--   supply = 소모품   (시술, 수업에 쓰는 것)
-- 재고가 바뀌는 일은 모두 inventory_moves 에 한 줄씩 남는다.
--   들어옴: opening 기초 재고 / purchase 입고 / app_return 앱 결제 취소
--   나감:   app_sale 앱 판매 / shop_sale 현장 판매 / use 내부 사용 / loss 폐기, 분실
--   adjust 실사 맞추기(+/-), cost_fix 원가 고치기(수량 0)
-- 원가는 평균 원가: 들어올 때 (기존 수량 x 평균 + 들어온 수량 x 단가) / 합계 수량, 나갈 때는 그때 평균으로 원가를 잡는다.
-- 손익표의 재료 원가 = 나간 것의 원가. 입고(구매) 자체는 비용이 아니라 재고가 된다.
--
-- 앱 결제: orders.status 가 paid 로 바뀌면 연결된 품목에서 자동으로 빼고, paid 에서 cancelled 로 바뀌면 되돌린다.
--   결제 처리 코드(nicepay-return)는 건드리지 않는다. 이 트리거가 실패해도 결제는 그대로 진행된다(경고만 남김).
-- 재료샵 상품과 연결된 품목은 재고 수량을 products.stock 에도 맞춰 넣는다(품절 표시가 자동으로 맞게).
--
-- 원장님 전용. Supabase SQL Editor 에서 실행. (재실행 안전)
-- =============================================================

create table if not exists public.inventory_items (
  id bigserial primary key,
  kind text not null check (kind in ('sale', 'supply')),
  category text not null,
  name text not null,
  unit text not null default '개',
  product_id bigint unique references public.products(id) on delete set null,
  stock_qty numeric not null default 0,
  avg_cost numeric not null default 0,
  safety_stock numeric not null default 0,
  active boolean not null default true,
  memo text,
  created_at timestamptz not null default now()
);

create table if not exists public.inventory_moves (
  id bigserial primary key,
  item_id bigint not null references public.inventory_items(id) on delete cascade,
  type text not null check (type in ('opening', 'purchase', 'app_return', 'app_sale', 'shop_sale', 'use', 'loss', 'adjust', 'cost_fix')),
  qty numeric not null,                     -- 들어오면 +, 나가면 -
  unit_cost numeric not null default 0,     -- 들어옴: 산 단가 / 나감: 그때 평균 원가
  amount numeric not null default 0,        -- qty x unit_cost (부호 포함)
  sale_amount numeric,                      -- 판매일 때 받은 금액 (상품별 마진용)
  stock_after numeric,
  avg_after numeric,
  order_id text,
  moved_on date not null default ((now() at time zone 'Asia/Seoul')::date),
  memo text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists inventory_moves_item_idx on public.inventory_moves (item_id, moved_on);
create index if not exists inventory_moves_date_idx on public.inventory_moves (moved_on);
-- 같은 주문을 두 번 빼거나 두 번 되돌리지 않게
create unique index if not exists inventory_moves_order_once on public.inventory_moves (order_id, item_id, type) where order_id is not null;

-- 재료샵 상품 화면에서 "재고는 재고 관리에서" 를 알 수 있게 (운영진도 볼 수 있는 표시)
alter table public.products add column if not exists stock_managed boolean not null default false;

-- =============================================================
-- 권한: 원장님만
-- =============================================================
alter table public.inventory_items enable row level security;
alter table public.inventory_moves enable row level security;

drop policy if exists "inventory_items_owner" on public.inventory_items;
create policy "inventory_items_owner" on public.inventory_items
  for all using (public.payroll_is_owner()) with check (public.payroll_is_owner());

drop policy if exists "inventory_moves_select_owner" on public.inventory_moves;
create policy "inventory_moves_select_owner" on public.inventory_moves
  for select using (public.payroll_is_owner());
-- 이동 기록은 아래 함수로만 쓴다 (수량과 평균 원가가 어긋나지 않게)

-- =============================================================
-- 재고 이동 한 건 처리 (내부용, 권한 확인 없음)
--   p_qty: 나감/들어옴은 양수로 넣는다. adjust 만 +/- 로 넣는다.
-- =============================================================
create or replace function public.inventory_apply(
  p_item bigint, p_type text, p_qty numeric, p_unit_cost numeric,
  p_moved_on date, p_memo text, p_order_id text, p_sale_amount numeric
) returns public.inventory_moves
language plpgsql security definer set search_path = public as $$
declare
  it public.inventory_items;
  signed numeric;
  cost numeric;
  new_stock numeric;
  new_avg numeric;
  mv public.inventory_moves;
begin
  select * into it from public.inventory_items where id = p_item for update;
  if not found then raise exception '품목을 찾을 수 없습니다'; end if;

  if p_type in ('opening', 'purchase', 'app_return') then
    if coalesce(p_qty, 0) <= 0 then raise exception '수량을 확인해 주세요'; end if;
    signed := p_qty;
    cost := greatest(coalesce(p_unit_cost, 0), 0);
    new_stock := it.stock_qty + signed;
    new_avg := case when it.stock_qty <= 0 then cost
                    else (it.stock_qty * it.avg_cost + signed * cost) / new_stock end;
  elsif p_type in ('app_sale', 'shop_sale', 'use', 'loss') then
    if coalesce(p_qty, 0) <= 0 then raise exception '수량을 확인해 주세요'; end if;
    signed := -p_qty;
    cost := it.avg_cost;
    new_stock := it.stock_qty + signed;
    new_avg := it.avg_cost;
  elsif p_type = 'adjust' then
    if coalesce(p_qty, 0) = 0 then raise exception '바뀐 수량이 없습니다'; end if;
    signed := p_qty;
    cost := it.avg_cost;
    new_stock := it.stock_qty + signed;
    new_avg := it.avg_cost;
  elsif p_type = 'cost_fix' then
    signed := 0;
    cost := greatest(coalesce(p_unit_cost, 0), 0);
    new_stock := it.stock_qty;
    new_avg := cost;
  else
    raise exception '알 수 없는 종류: %', p_type;
  end if;

  insert into public.inventory_moves (item_id, type, qty, unit_cost, amount, sale_amount, stock_after, avg_after, order_id, moved_on, memo)
  values (p_item, p_type, signed, cost, signed * cost, p_sale_amount, new_stock, round(new_avg, 2), p_order_id,
          coalesce(p_moved_on, (now() at time zone 'Asia/Seoul')::date), nullif(trim(coalesce(p_memo, '')), ''))
  returning * into mv;

  update public.inventory_items set stock_qty = new_stock, avg_cost = round(new_avg, 2) where id = p_item;
  if it.product_id is not null then
    update public.products set stock = greatest(0, floor(new_stock))::int where id = it.product_id;
  end if;
  return mv;
end $$;
revoke all on function public.inventory_apply(bigint, text, numeric, numeric, date, text, text, numeric) from public, anon, authenticated;

-- 화면에서 부르는 함수 (원장님만)
create or replace function public.inventory_move(
  p_item bigint, p_type text, p_qty numeric, p_unit_cost numeric default null,
  p_moved_on date default null, p_memo text default null, p_sale_amount numeric default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare mv public.inventory_moves;
begin
  if not public.payroll_is_owner() then
    return jsonb_build_object('success', false, 'error', '원장님만 할 수 있습니다');
  end if;
  if p_type in ('app_sale', 'app_return') then
    return jsonb_build_object('success', false, 'error', '앱 결제 기록은 자동으로만 남습니다');
  end if;
  mv := public.inventory_apply(p_item, p_type, p_qty, p_unit_cost, p_moved_on, p_memo, null, p_sale_amount);
  return jsonb_build_object('success', true, 'stock', mv.stock_after, 'avg', mv.avg_after);
exception when others then
  return jsonb_build_object('success', false, 'error', sqlerrm);
end $$;
grant execute on function public.inventory_move(bigint, text, numeric, numeric, date, text, numeric) to authenticated;

-- =============================================================
-- 재료샵 상품 연결 표시 맞추기
-- =============================================================
create or replace function public.inventory_sync_product_link() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.product_id is not null
     and (tg_op = 'DELETE' or old.product_id is distinct from new.product_id) then
    update public.products set stock_managed = false where id = old.product_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.product_id is not null then
    update public.products set stock_managed = true, stock = greatest(0, floor(new.stock_qty))::int where id = new.product_id;
  end if;
  return null;
end $$;

drop trigger if exists inventory_items_product_link on public.inventory_items;
create trigger inventory_items_product_link
  after insert or delete or update of product_id on public.inventory_items
  for each row execute function public.inventory_sync_product_link();

-- =============================================================
-- 앱 결제 → 재고 자동 차감 / 취소 → 되돌림
-- =============================================================
create or replace function public.inventory_on_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r record;
  m record;
  iid bigint;
  was_paid boolean := tg_op = 'UPDATE' and old.status = 'paid';
  today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if coalesce(new.item_type, '') <> 'product' then return null; end if;
  begin
    if new.status = 'paid' and not was_paid then
      for r in
        select oi.product_id as pid, sum(oi.quantity) as q, sum(oi.quantity * oi.unit_price) as paid_sum
          from public.order_items oi where oi.order_id = new.order_id and oi.product_id is not null
          group by oi.product_id
        union all
        select new.product_id, 1, new.amount
          where new.product_id is not null
            and not exists (select 1 from public.order_items oi where oi.order_id = new.order_id)
      loop
        select id into iid from public.inventory_items where product_id = r.pid;
        if iid is not null and not exists (
          select 1 from public.inventory_moves where order_id = new.order_id and item_id = iid and type = 'app_sale'
        ) then
          perform public.inventory_apply(iid, 'app_sale', r.q, null,
            (coalesce(new.paid_at, now()) at time zone 'Asia/Seoul')::date, '앱 결제', new.order_id, r.paid_sum);
        end if;
      end loop;
    elsif was_paid and new.status = 'cancelled' then
      for m in select * from public.inventory_moves mv where mv.order_id = new.order_id and mv.type = 'app_sale' loop
        if not exists (
          select 1 from public.inventory_moves where order_id = new.order_id and item_id = m.item_id and type = 'app_return'
        ) then
          perform public.inventory_apply(m.item_id, 'app_return', -m.qty, m.unit_cost, today, '앱 결제 취소', new.order_id,
            case when m.sale_amount is null then null else -m.sale_amount end);
        end if;
      end loop;
    end if;
  exception when others then
    -- 재고 처리가 실패해도 결제(주문 상태 변경)는 그대로 둔다
    raise warning 'inventory_on_order failed for %: %', new.order_id, sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists orders_inventory on public.orders;
create trigger orders_inventory
  after insert or update of status on public.orders
  for each row execute function public.inventory_on_order();

notify pgrst, 'reload schema';
