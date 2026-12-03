-- 급여 관리(원장님 권한)를 원장님 + 매출 보기 권한자(sales_viewers, 예: 최용덕)에게.
--   급여의 모든 원장님 권한 확인(정책·트리거)은 payroll_is_owner() 하나를 거치므로 이것만 바꾼다.
--   can_view_sales() 는 hssup-web/db/2026-12-03_sales_viewers.sql 에서 만든다.
create or replace function public.payroll_is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select public.can_view_sales();
$$;

-- 되돌리기: select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
