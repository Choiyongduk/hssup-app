-- =============================================================
-- 📝 결재 + 긴 점심 (2026-10-23) — 2026-10-23_payroll_v2.sql 다음에 실행
--
--  - 긴 점심: 복지. 한 달(달력 기준)에 4번, 점심시간 1시간 30분. 직원이 신청하고 원장님이 결재한다.
--    횟수는 설정(payroll_settings.policy.lunch_per_month)을 따르고, 넘으면 DB가 막는다. 원장님이 직접 넣는 건 예외.
--  - 결재 문서: 지출 결의 / 구매 요청 / 일반 품의. 직원이 올리고 원장님이 승인, 반려한다.
--    (휴가, 긴 점심은 payroll_leaves, 나머지 문서는 payroll_approvals)
--
-- Supabase SQL Editor 에서 실행. (재실행 안전)
-- =============================================================

-- ── 긴 점심을 휴가, 근무 기록의 한 종류로 ──
alter table public.payroll_leaves drop constraint if exists payroll_leaves_kind_chk;
alter table public.payroll_leaves add constraint payroll_leaves_kind_chk
  check (kind in ('annual', 'half', 'family', 'sick', 'unpaid', 'absence', 'overtime', 'other', 'lunch'));

-- 한 달 횟수 제한 (승인 + 대기만 센다. 반려는 빼고)
create or replace function public.payroll_lunch_quota()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  quota int;
  used int;
begin
  if new.kind <> 'lunch' or new.status = 'rejected' or public.payroll_is_owner() then
    return new;
  end if;
  select coalesce((policy->>'lunch_per_month')::int, 4) into quota from public.payroll_settings where id = 1;
  select count(*) into used from public.payroll_leaves
   where employee_id = new.employee_id and kind = 'lunch' and status <> 'rejected'
     and date_trunc('month', start_date) = date_trunc('month', new.start_date)
     and id is distinct from new.id;
  if used >= coalesce(quota, 4) then
    raise exception '이번 달 긴 점심 %번을 모두 썼습니다', coalesce(quota, 4);
  end if;
  return new;
end;
$$;
drop trigger if exists payroll_lunch_quota on public.payroll_leaves;
create trigger payroll_lunch_quota before insert or update of start_date, kind, status on public.payroll_leaves
  for each row execute function public.payroll_lunch_quota();

-- ── 결재 문서 ──
create table if not exists public.payroll_approvals (
  id bigint generated always as identity primary key,
  employee_id bigint not null references public.payroll_employees(id) on delete cascade,
  kind text not null,                 -- expense 지출 결의 / purchase 구매 요청 / general 일반 품의
  title text not null,
  body text,
  amount integer,
  needed_date date,                   -- 쓴 날, 필요한 날
  attachment_path text,               -- 영수증, 견적서 (비공개 저장소 receipts/<직원번호>/...)
  status text not null default 'pending',
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  extra_id bigint,                    -- 승인하면서 업무비로 넣은 payroll_extras 줄
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payroll_approvals_kind_chk check (kind in ('expense', 'purchase', 'general')),
  constraint payroll_approvals_status_chk check (status in ('pending', 'approved', 'rejected', 'canceled'))
);
create index if not exists payroll_approvals_emp on public.payroll_approvals(employee_id, created_at desc);
create index if not exists payroll_approvals_status on public.payroll_approvals(status);

alter table public.payroll_approvals enable row level security;
drop policy if exists "payroll_approvals_owner" on public.payroll_approvals;
create policy "payroll_approvals_owner" on public.payroll_approvals
  for all using (public.payroll_is_owner()) with check (public.payroll_is_owner());
drop policy if exists "payroll_approvals_self_select" on public.payroll_approvals;
create policy "payroll_approvals_self_select" on public.payroll_approvals
  for select using (employee_id = public.payroll_my_employee_id());
drop policy if exists "payroll_approvals_self_insert" on public.payroll_approvals;
create policy "payroll_approvals_self_insert" on public.payroll_approvals
  for insert with check (public.payroll_self_active(employee_id) and status = 'pending' and decided_by is null and extra_id is null);
-- 직원은 결재 대기 중인 자기 문서만 고치거나 취소할 수 있다
drop policy if exists "payroll_approvals_self_update" on public.payroll_approvals;
create policy "payroll_approvals_self_update" on public.payroll_approvals
  for update using (employee_id = public.payroll_my_employee_id() and status = 'pending')
  with check (employee_id = public.payroll_my_employee_id() and status in ('pending', 'canceled') and decided_by is null and extra_id is null);

drop trigger if exists payroll_approvals_audit on public.payroll_approvals;
create trigger payroll_approvals_audit after insert or update or delete on public.payroll_approvals
  for each row execute function public.payroll_audit_fn();

notify pgrst, 'reload schema';
