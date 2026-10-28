-- =============================================================
-- 📦 재고, 원가 v2: 재고 담당과 원가 담당 나누기 (2026-10-28)
--   db/2026-10-28_inventory.sql 다음에 실행.
--
-- 원가 담당 = 원장님(role admin) + inventory_managers 에 넣은 계정
--   품목 추가, 고치기 / 원가, 마진 / 입고 단가 / 원가 고치기
-- 재고 담당 = 원가 담당 + 운영진(role staff) + 재직 중인 직원(payroll_employees)
--   수량만: 입고(단가 없이), 사용, 폐기, 실사 맞추기, 현장 판매
--   원가와 금액은 보이지 않는다 (아래 함수가 빈 값으로 돌려준다)
-- 재고 담당이 단가 없이 입고하면 그때 평균 원가로 넣고 "원가 확인 필요"로 표시한다.
--   원가 담당이 실제 단가를 넣으면 평균 원가를 다시 맞춘다 (inventory_fix_pending).
--
-- Supabase SQL Editor 에서 실행. (재실행 안전)
-- =============================================================

create table if not exists public.inventory_managers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.inventory_managers enable row level security;
drop policy if exists "inventory_managers_owner" on public.inventory_managers;
create policy "inventory_managers_owner" on public.inventory_managers
  for all using (public.payroll_is_owner()) with check (public.payroll_is_owner());

-- 원가 담당 추가 (계정이 없으면 아무 일도 없다)
insert into public.inventory_managers (user_id)
  select id from auth.users where lower(email) = 'cyd8964@gmail.com'
  on conflict do nothing;

alter table public.inventory_moves add column if not exists cost_pending boolean not null default false;

-- =============================================================
-- 권한 헬퍼
-- =============================================================
create or replace function public.inventory_can_cost()
returns boolean language sql stable security definer set search_path = public as $$
  select public.payroll_is_owner()
      or exists (select 1 from public.inventory_managers where user_id = auth.uid());
$$;

create or replace function public.inventory_can_stock()
returns boolean language sql stable security definer set search_path = public as $$
  select public.inventory_can_cost()
      or exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'staff'))
      or exists (select 1 from public.payroll_employees where user_id = auth.uid() and status = 'active');
$$;

create or replace function public.inventory_my_access()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('stock', public.inventory_can_stock(), 'cost', public.inventory_can_cost());
$$;
grant execute on function public.inventory_can_cost() to authenticated;
grant execute on function public.inventory_can_stock() to authenticated;
grant execute on function public.inventory_my_access() to authenticated;

-- 표를 직접 읽고 쓰는 건 원가 담당만 (재고 담당은 아래 함수로)
drop policy if exists "inventory_items_owner" on public.inventory_items;
drop policy if exists "inventory_items_cost" on public.inventory_items;
create policy "inventory_items_cost" on public.inventory_items
  for all using (public.inventory_can_cost()) with check (public.inventory_can_cost());

drop policy if exists "inventory_moves_select_owner" on public.inventory_moves;
drop policy if exists "inventory_moves_select_cost" on public.inventory_moves;
create policy "inventory_moves_select_cost" on public.inventory_moves
  for select using (public.inventory_can_cost());

-- =============================================================
-- 재고 이동 한 건 처리 (내부용) — 단가 없는 입고는 평균 원가로 넣고 cost_pending 표시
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
  pending boolean := false;
  mv public.inventory_moves;
begin
  select * into it from public.inventory_items where id = p_item for update;
  if not found then raise exception '품목을 찾을 수 없습니다'; end if;

  if p_type in ('opening', 'purchase', 'app_return') then
    if coalesce(p_qty, 0) <= 0 then raise exception '수량을 확인해 주세요'; end if;
    signed := p_qty;
    if p_type = 'purchase' and p_unit_cost is null then
      cost := it.avg_cost;
      pending := true;
    else
      cost := greatest(coalesce(p_unit_cost, 0), 0);
    end if;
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

  insert into public.inventory_moves (item_id, type, qty, unit_cost, amount, sale_amount, stock_after, avg_after, order_id, moved_on, memo, cost_pending)
  values (p_item, p_type, signed, cost, signed * cost, p_sale_amount, new_stock, round(new_avg, 2), p_order_id,
          coalesce(p_moved_on, (now() at time zone 'Asia/Seoul')::date), nullif(trim(coalesce(p_memo, '')), ''), pending)
  returning * into mv;

  update public.inventory_items set stock_qty = new_stock, avg_cost = round(new_avg, 2) where id = p_item;
  if it.product_id is not null then
    update public.products set stock = greatest(0, floor(new_stock))::int where id = it.product_id;
  end if;
  return mv;
end $$;
revoke all on function public.inventory_apply(bigint, text, numeric, numeric, date, text, text, numeric) from public, anon, authenticated;

-- 화면에서 부르는 함수
--   재고 담당: 입고(단가는 무시), 사용, 폐기, 실사, 현장 판매
--   원가 담당: 위 + 기초 재고, 원가 고치기, 입고 단가
create or replace function public.inventory_move(
  p_item bigint, p_type text, p_qty numeric, p_unit_cost numeric default null,
  p_moved_on date default null, p_memo text default null, p_sale_amount numeric default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  mv public.inventory_moves;
  can_cost boolean := public.inventory_can_cost();
begin
  if not public.inventory_can_stock() then
    return jsonb_build_object('success', false, 'error', '재고를 기록할 권한이 없습니다');
  end if;
  if p_type in ('app_sale', 'app_return') then
    return jsonb_build_object('success', false, 'error', '앱 결제 기록은 자동으로만 남습니다');
  end if;
  if not can_cost and p_type in ('opening', 'cost_fix') then
    return jsonb_build_object('success', false, 'error', '원가 담당만 할 수 있습니다');
  end if;
  mv := public.inventory_apply(p_item, p_type, p_qty, case when can_cost then p_unit_cost end,
                               p_moved_on, p_memo, null, p_sale_amount);
  return jsonb_build_object('success', true, 'stock', mv.stock_after,
                            'avg', case when can_cost then mv.avg_after end, 'pending', mv.cost_pending);
exception when others then
  return jsonb_build_object('success', false, 'error', sqlerrm);
end $$;
grant execute on function public.inventory_move(bigint, text, numeric, numeric, date, text, numeric) to authenticated;

-- 원가 확인 필요 입고에 실제 단가 넣기: 평균 원가를 차액만큼 다시 맞춘다
--   그 사이 이미 나간 것의 원가는 그대로 둔다 (남은 재고에 차액을 싣는다)
create or replace function public.inventory_fix_pending(p_move bigint, p_unit_cost numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  mv public.inventory_moves;
  it public.inventory_items;
  cost numeric := greatest(coalesce(p_unit_cost, 0), 0);
  new_avg numeric;
begin
  if not public.inventory_can_cost() then
    return jsonb_build_object('success', false, 'error', '원가 담당만 할 수 있습니다');
  end if;
  select * into mv from public.inventory_moves where id = p_move and cost_pending for update;
  if not found then return jsonb_build_object('success', false, 'error', '이미 처리된 입고입니다'); end if;
  select * into it from public.inventory_items where id = mv.item_id for update;

  new_avg := case when it.stock_qty > 0
                  then greatest(0, (it.stock_qty * it.avg_cost + mv.qty * (cost - mv.unit_cost)) / it.stock_qty)
                  else cost end;
  update public.inventory_moves set unit_cost = cost, amount = qty * cost, cost_pending = false where id = p_move;
  update public.inventory_items set avg_cost = round(new_avg, 2) where id = it.id;
  return jsonb_build_object('success', true, 'avg', round(new_avg, 2));
exception when others then
  return jsonb_build_object('success', false, 'error', sqlerrm);
end $$;
grant execute on function public.inventory_fix_pending(bigint, numeric) to authenticated;

-- =============================================================
-- 재고 담당이 읽는 목록 (원가 담당이 아니면 원가는 빈 값)
-- =============================================================
drop function if exists public.inventory_list_items();
create function public.inventory_list_items()
returns table (
  id bigint, kind text, category text, name text, unit text, product_id bigint,
  stock_qty numeric, avg_cost numeric, safety_stock numeric, active boolean, memo text, pending_count int
) language plpgsql stable security definer set search_path = public as $$
declare can_cost boolean := public.inventory_can_cost();
begin
  if not public.inventory_can_stock() then return; end if;
  return query
    select i.id, i.kind, i.category, i.name, i.unit, i.product_id, i.stock_qty,
           case when can_cost then i.avg_cost end, i.safety_stock, i.active, i.memo,
           (select count(*)::int from public.inventory_moves m where m.item_id = i.id and m.cost_pending)
      from public.inventory_items i
     order by i.name;
end $$;
grant execute on function public.inventory_list_items() to authenticated;

drop function if exists public.inventory_list_moves(bigint, int);
create function public.inventory_list_moves(p_item bigint, p_limit int default 60)
returns table (
  id bigint, type text, qty numeric, unit_cost numeric, stock_after numeric, moved_on date,
  memo text, cost_pending boolean, by_name text
) language plpgsql stable security definer set search_path = public as $$
declare can_cost boolean := public.inventory_can_cost();
begin
  if not public.inventory_can_stock() then return; end if;
  return query
    select m.id, m.type, m.qty, case when can_cost then m.unit_cost end, m.stock_after, m.moved_on,
           m.memo, m.cost_pending, p.name
      from public.inventory_moves m
      left join public.profiles p on p.id = m.created_by
     where m.item_id = p_item
     order by m.moved_on desc, m.id desc
     limit least(greatest(coalesce(p_limit, 60), 1), 200);
end $$;
grant execute on function public.inventory_list_moves(bigint, int) to authenticated;

notify pgrst, 'reload schema';
