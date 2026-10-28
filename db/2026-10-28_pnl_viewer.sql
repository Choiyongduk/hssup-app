-- =============================================================
-- 📊 손익표 보기 권한: 원가 담당(inventory_managers)도 손익표를 읽을 수 있게 (2026-10-28)
--   db/2026-10-28_inventory_v2_access.sql 다음에 실행.
--   읽기만 연다. 넣고 고치고 지우는 건 그대로 원장님만.
--   손익표는 인건비를 계산하려고 직원, 시술 내역, 급여 달, 추가 항목, 휴가를 읽는다.
--   그래서 이 계정은 급여 데이터도 읽을 수 있게 된다 (화면은 손익표만 보여준다).
--
-- Supabase SQL Editor 에서 실행. (재실행 안전)
-- =============================================================

create or replace function public.payroll_can_view_pnl()
returns boolean language sql stable security definer set search_path = public as $$
  select public.payroll_is_owner()
      or exists (select 1 from public.inventory_managers where user_id = auth.uid());
$$;
grant execute on function public.payroll_can_view_pnl() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['payroll_employees', 'payroll_months', 'payroll_entries', 'payroll_extras',
                           'payroll_costs', 'payroll_revenues', 'payroll_recurring_costs', 'payroll_leaves', 'orders']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_select_pnl', t);
    execute format('create policy %I on public.%I for select using (public.payroll_can_view_pnl())', t || '_select_pnl', t);
  end loop;
end $$;

-- 학원 비용 영수증 사진 보기
drop policy if exists "payroll_files_pnl_read" on storage.objects;
create policy "payroll_files_pnl_read" on storage.objects
  for select to authenticated
  using (bucket_id = 'payroll-files' and (storage.foldername(name))[1] = 'costs' and public.payroll_can_view_pnl());

notify pgrst, 'reload schema';
