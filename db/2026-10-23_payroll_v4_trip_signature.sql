-- =============================================================
-- ✍️ 출장 결재 + 결재 서명 (2026-10-23) — 2026-10-23_payroll_v3_approvals.sql 다음에 실행
--
--  - 결재 문서에 '출장' 추가 (기간, 장소, 예상 비용)
--  - 서명: 각자 자기 서명을 한 번 등록해 둔다 (payroll_signatures, 본인만 읽고 고침, 원장님은 모두 읽음)
--    결재를 올릴 때 기안자 서명, 승인, 반려할 때 결재자 서명을 그 문서에 함께 남긴다.
--    나중에 서명을 바꿔도 예전 문서에 찍힌 서명은 그대로다.
--
-- Supabase SQL Editor 에서 실행. (재실행 안전)
-- =============================================================

alter table public.payroll_approvals drop constraint if exists payroll_approvals_kind_chk;
alter table public.payroll_approvals add constraint payroll_approvals_kind_chk
  check (kind in ('expense', 'purchase', 'general', 'trip'));
alter table public.payroll_approvals add column if not exists end_date date;        -- 출장 끝나는 날 (시작은 needed_date)
alter table public.payroll_approvals add column if not exists place text;           -- 출장지
alter table public.payroll_approvals add column if not exists request_signature text;   -- 기안자 서명 (그림, data URL)
alter table public.payroll_approvals add column if not exists decided_signature text;   -- 결재자 서명
alter table public.payroll_leaves add column if not exists request_signature text;
alter table public.payroll_leaves add column if not exists decided_signature text;

create table if not exists public.payroll_signatures (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  image text not null,                -- PNG data URL (작게 줄여서 저장)
  updated_at timestamptz not null default now()
);
alter table public.payroll_signatures enable row level security;
drop policy if exists "payroll_signatures_self" on public.payroll_signatures;
create policy "payroll_signatures_self" on public.payroll_signatures
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "payroll_signatures_owner_read" on public.payroll_signatures;
create policy "payroll_signatures_owner_read" on public.payroll_signatures
  for select using (public.payroll_is_owner());

-- '긴 점심' → '점심연장' 이름 바꾸기 (v3 에서 만든 횟수 제한 함수의 안내 문구)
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
    raise exception '이번 달 점심연장 %번을 모두 썼습니다', coalesce(quota, 4);
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';
