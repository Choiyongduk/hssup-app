-- =============================================================
-- 👥 직원 구분(정규직/프리랜서) 바꾸기: 원장님 + 원가 담당(inventory_managers) (2026-11-01)
--   + 급여 관리에서 빼기 칸(payroll_excluded), 임규영님 제외
--   db/2026-10-28_inventory_v2_access.sql 다음에 실행 (inventory_managers 표가 필요).
--   원장님은 지금도 직원 관리에서 바꿀 수 있다. 원가 담당 계정은 직원 표 전체를 고칠 수 없으니
--   구분 한 칸만 바꾸는 함수를 따로 연다.
--   앱 화면: 정규직은 내 업무 탭을 모두, 프리랜서는 정산 탭만 쓴다.
--
-- Supabase SQL Editor 에서 실행. (재실행 안전)
-- =============================================================

create or replace function public.payroll_can_set_type()
returns boolean language sql stable security definer set search_path = public as $$
  select public.payroll_is_owner()
      or exists (select 1 from public.inventory_managers where user_id = auth.uid());
$$;
grant execute on function public.payroll_can_set_type() to authenticated;

-- 구분을 바꿀 직원 목록 (이름, 직함, 구분, 상태만)
create or replace function public.payroll_list_employee_types()
returns table (id bigint, name text, title text, employment_type text, status text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.payroll_can_set_type() then raise exception '권한이 없습니다'; end if;
  return query
    select e.id::bigint, e.name, e.title, e.employment_type, e.status
    from public.payroll_employees e
    order by (e.status = 'active') desc, e.name;
end $$;
grant execute on function public.payroll_list_employee_types() to authenticated;

create or replace function public.payroll_set_employment_type(p_employee bigint, p_type text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.payroll_can_set_type() then raise exception '권한이 없습니다'; end if;
  if p_type not in ('regular', 'freelancer') then raise exception '구분 값이 잘못되었습니다'; end if;
  update public.payroll_employees set employment_type = p_type, updated_at = now() where id = p_employee;
  if not found then raise exception '직원을 찾을 수 없습니다'; end if;
end $$;
grant execute on function public.payroll_set_employment_type(bigint, text) to authenticated;

-- 급여 관리에서 빼기: 지원사업 등으로 따로 처리하는 직원은 급여 목록과 손익표 인건비에서 뺀다
alter table public.payroll_employees add column if not exists payroll_excluded boolean not null default false;
-- 임규영님 (2026-10-31 퇴사, 지원사업으로 따로 처리) — 원장님 요청
update public.payroll_employees set payroll_excluded = true, updated_at = now() where name = '임규영';

notify pgrst, 'reload schema';
