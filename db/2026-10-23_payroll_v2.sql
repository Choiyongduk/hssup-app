-- =============================================================
-- 💰 급여 관리 v2 (2026-10-23) — 2026-10-23_payroll.sql 다음에 실행
--
--  - 정규직 4대보험(신고 보수월액, 입사 달 국민연금), 소득세(자녀 수, 80/100/120%), 근무 요일과 시간
--  - 명세서 열람 기록, 지급 완료 단계, 현금 수납(전달, 현금영수증), 업무비, 비용 영수증 사진
--  - 반복 비용, 학원 기타 매출(현장 수강료, 정부지원금), 서류함, 근무와 휴가, 회사 정보와 운영 기준
--  - 오래된 고객 이름 가리기(보존 기간), 비공개 저장소 payroll-files
--  - 고친 것: 원장님이 확정값을 먼저 넣으면 직원이 제출을 못 하던 문제 / 원장님 메모를 직원도 볼 수 있던 문제
--
-- Supabase SQL Editor 에서 실행. (재실행 안전)
-- =============================================================

-- ── 직원: 4대보험, 소득세, 근무 정보 ──────────────────
alter table public.payroll_employees add column if not exists insured_wage integer;                          -- 공단에 신고한 보수월액 (비우면 실제 과세 급여로 계산)
alter table public.payroll_employees add column if not exists pension_first_month boolean not null default false; -- 입사한 달 국민연금 납부 희망
alter table public.payroll_employees add column if not exists children integer not null default 0;            -- 8~20세 자녀 수 (간이세액표 자녀 공제)
alter table public.payroll_employees add column if not exists tax_rate_choice integer not null default 100;   -- 소득세 원천징수 비율 80 / 100 / 120
alter table public.payroll_employees add column if not exists birth_date date;                                -- 증명서, 임금명세서 식별용 (선택)
alter table public.payroll_employees add column if not exists job_desc text;                                  -- 종사 업무 (임금대장)
alter table public.payroll_employees add column if not exists contract_end date;                              -- 계약 만료일
alter table public.payroll_employees add column if not exists work_days smallint[] not null default '{1,2,3,4,5}'; -- 근무 요일 (0 일요일 ~ 6 토요일)
alter table public.payroll_employees add column if not exists daily_hours numeric not null default 8;         -- 하루 소정 근로시간
do $$ begin
  alter table public.payroll_employees add constraint payroll_employees_tax_ratio_chk check (tax_rate_choice in (80, 100, 120));
exception when duplicate_object then null; end $$;

-- ── 원장님 메모는 따로 (직원은 자기 직원 줄을 읽을 수 있어서 같은 줄에 두면 보인다) ──
create table if not exists public.payroll_employee_private (
  employee_id bigint primary key references public.payroll_employees(id) on delete cascade,
  memo text,
  updated_at timestamptz not null default now()
);
insert into public.payroll_employee_private (employee_id, memo)
  select id, memo from public.payroll_employees where coalesce(memo, '') <> ''
  on conflict (employee_id) do update set memo = excluded.memo;
update public.payroll_employees set memo = null where memo is not null;

-- ── 달 상태: 지급 완료, 명세서 열람 ───────────────────
alter table public.payroll_months add column if not exists paid_at date;
alter table public.payroll_months add column if not exists paid_method text;     -- 계좌이체 / 현금 / 기타
alter table public.payroll_months add column if not exists paid_note text;
alter table public.payroll_months add column if not exists viewed_at timestamptz; -- 직원이 확정 명세서를 처음 연 시각 (교부 증빙)

-- ── 시술: 현금 수납 ───────────────────────────────────
alter table public.payroll_entries add column if not exists cash_receipt boolean;                       -- 현금영수증 발행 (현금 결제일 때)
alter table public.payroll_entries add column if not exists cash_handed boolean not null default false; -- 원장님께 전달함

-- ── 업무비 영수증 사진 ────────────────────────────────
alter table public.payroll_extras add column if not exists receipt_path text;

-- ── 학원 비용: 날짜, 영수증, 반복 비용 ─────────────────
create table if not exists public.payroll_recurring_costs (
  id bigint generated always as identity primary key,
  category text not null,
  description text,
  amount integer not null default 0,
  start_month text not null,          -- 'YYYY-MM' 부터
  end_month text,                     -- 비어 있으면 계속
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.payroll_costs add column if not exists date date;
alter table public.payroll_costs add column if not exists receipt_path text;
alter table public.payroll_costs add column if not exists recurring_id bigint;
do $$ begin
  alter table public.payroll_costs add constraint payroll_costs_recurring_fk
    foreign key (recurring_id) references public.payroll_recurring_costs(id) on delete set null;
exception when duplicate_object then null; end $$;
create unique index if not exists payroll_costs_recurring_month on public.payroll_costs(recurring_id, month) where recurring_id is not null;

-- ── 학원 기타 매출 (앱 결제 말고: 현장 결제 수강료, 정부지원금 등) ──
create table if not exists public.payroll_revenues (
  id bigint generated always as identity primary key,
  month text not null,
  date date,
  category text not null,             -- 교육 / 재료 / 정부지원금 / 기타
  description text,
  amount integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists payroll_revenues_month on public.payroll_revenues(month);

-- ── 서류함 (파일은 비공개 저장소 payroll-files) ────────
create table if not exists public.payroll_documents (
  id bigint generated always as identity primary key,
  employee_id bigint references public.payroll_employees(id) on delete cascade,  -- 비어 있으면 회사 서류 (급여대장, 고지서, 백업)
  kind text not null,
  title text,
  path text not null,
  mime text,
  size integer,
  month text,                         -- 회사 서류의 해당 달
  expires_on date,                    -- 만료일 (보건증 등) → 30일 전 알림
  shared boolean not null default true,  -- 직원 본인에게 보이는지
  note text,
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists payroll_documents_emp on public.payroll_documents(employee_id);

-- ── 근무, 휴가 ─────────────────────────────────────────
create table if not exists public.payroll_leaves (
  id bigint generated always as identity primary key,
  employee_id bigint not null references public.payroll_employees(id) on delete cascade,
  kind text not null,                 -- annual 연차 / half 반차 / family 경조사 / sick 병가 / unpaid 무급휴가 / absence 결근 / overtime 추가근무 / other
  start_date date not null,
  end_date date,
  days numeric,                       -- 연차에서 빠지는 일수 (근무 요일만 센 값)
  hours numeric,                      -- 추가근무 시간
  paid boolean,                       -- 비어 있으면 종류 기본값 (병가, 무급휴가, 결근은 무급)
  reason text,
  status text not null default 'pending',
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payroll_leaves_kind_chk check (kind in ('annual', 'half', 'family', 'sick', 'unpaid', 'absence', 'overtime', 'other')),
  constraint payroll_leaves_status_chk check (status in ('pending', 'approved', 'rejected'))
);
create index if not exists payroll_leaves_emp_date on public.payroll_leaves(employee_id, start_date);

-- ── 설정: 회사 정보(증명서), 운영 기준 ─────────────────
alter table public.payroll_settings add column if not exists company jsonb not null default '{}'::jsonb;  -- {name, owner, biz_no, address, phone}
alter table public.payroll_settings add column if not exists policy jsonb not null default '{}'::jsonb;   -- {prorate_freelancer, annual_leave, overtime_rate, customer_years}
-- 예전 기본값 그대로 저장돼 있던 국민연금 상한, 하한은 지운다 (이제 앱이 7월마다 바뀌는 값을 쓴다)
update public.payroll_settings set insurance = insurance - 'pension_min' - 'pension_max'
  where insurance->>'pension_min' = '400000' and insurance->>'pension_max' = '6370000';

-- =============================================================
-- 권한
-- =============================================================
-- 재직 중인 본인 직원 줄인가
create or replace function public.payroll_self_active(p_employee bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.payroll_employees where id = p_employee and user_id = auth.uid() and status = 'active');
$$;

alter table public.payroll_employee_private enable row level security;
alter table public.payroll_recurring_costs enable row level security;
alter table public.payroll_revenues enable row level security;
alter table public.payroll_documents enable row level security;
alter table public.payroll_leaves enable row level security;

drop policy if exists "payroll_employee_private_owner" on public.payroll_employee_private;
create policy "payroll_employee_private_owner" on public.payroll_employee_private
  for all using (public.payroll_is_owner()) with check (public.payroll_is_owner());
drop policy if exists "payroll_recurring_costs_owner" on public.payroll_recurring_costs;
create policy "payroll_recurring_costs_owner" on public.payroll_recurring_costs
  for all using (public.payroll_is_owner()) with check (public.payroll_is_owner());
drop policy if exists "payroll_revenues_owner" on public.payroll_revenues;
create policy "payroll_revenues_owner" on public.payroll_revenues
  for all using (public.payroll_is_owner()) with check (public.payroll_is_owner());

-- 서류: 원장님 전부 / 직원은 공개된 자기 서류 읽기, 자기가 올린 서류 추가, 삭제
drop policy if exists "payroll_documents_owner" on public.payroll_documents;
create policy "payroll_documents_owner" on public.payroll_documents
  for all using (public.payroll_is_owner()) with check (public.payroll_is_owner());
drop policy if exists "payroll_documents_self_select" on public.payroll_documents;
create policy "payroll_documents_self_select" on public.payroll_documents
  for select using (employee_id = public.payroll_my_employee_id() and shared);
drop policy if exists "payroll_documents_self_insert" on public.payroll_documents;
create policy "payroll_documents_self_insert" on public.payroll_documents
  for insert with check (public.payroll_self_active(employee_id) and uploaded_by = auth.uid() and shared);
drop policy if exists "payroll_documents_self_delete" on public.payroll_documents;
create policy "payroll_documents_self_delete" on public.payroll_documents
  for delete using (employee_id = public.payroll_my_employee_id() and uploaded_by = auth.uid());

-- 휴가: 원장님 전부 / 직원은 자기 것 읽기, '승인 대기'로 신청, 승인 대기일 때만 고치기, 취소 (결근은 원장님만 기록)
drop policy if exists "payroll_leaves_owner" on public.payroll_leaves;
create policy "payroll_leaves_owner" on public.payroll_leaves
  for all using (public.payroll_is_owner()) with check (public.payroll_is_owner());
drop policy if exists "payroll_leaves_self_select" on public.payroll_leaves;
create policy "payroll_leaves_self_select" on public.payroll_leaves
  for select using (employee_id = public.payroll_my_employee_id());
drop policy if exists "payroll_leaves_self_insert" on public.payroll_leaves;
create policy "payroll_leaves_self_insert" on public.payroll_leaves
  for insert with check (public.payroll_self_active(employee_id) and status = 'pending' and kind <> 'absence' and decided_by is null);
drop policy if exists "payroll_leaves_self_update" on public.payroll_leaves;
create policy "payroll_leaves_self_update" on public.payroll_leaves
  for update using (employee_id = public.payroll_my_employee_id() and status = 'pending')
  with check (public.payroll_self_active(employee_id) and status = 'pending' and kind <> 'absence' and decided_by is null);
drop policy if exists "payroll_leaves_self_delete" on public.payroll_leaves;
create policy "payroll_leaves_self_delete" on public.payroll_leaves
  for delete using (employee_id = public.payroll_my_employee_id() and status = 'pending');

-- ── 달 상태: 직원이 바꿀 수 있는 칸을 트리거로 제한 ──
--   (v1 은 정책에서 tax_override 가 비어 있어야 한다고 걸어서, 원장님이 확정값을 먼저 넣으면 직원이 제출을 못 했다)
create or replace function public.payroll_months_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  keep text[] := array['status', 'goal', 'submitted_at', 'return_note', 'updated_at'];
begin
  if public.payroll_is_owner() then return new; end if;
  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'submitted') or new.confirmed_at is not null or new.confirmed_by is not null
       or new.result is not null or new.tax_override is not null or new.paid_at is not null or new.viewed_at is not null then
      raise exception '직원은 작성 중이나 제출 상태로만 만들 수 있습니다';
    end if;
    return new;
  end if;
  if old.status = 'confirmed' then
    -- 확정된 달은 명세서 열람 기록만 남길 수 있다
    if old.viewed_at is null and (to_jsonb(new) - 'viewed_at' - 'updated_at') = (to_jsonb(old) - 'viewed_at' - 'updated_at') then
      return new;
    end if;
    raise exception '확정된 달은 고칠 수 없습니다';
  end if;
  if new.status not in ('draft', 'submitted') then
    raise exception '직원은 확정할 수 없습니다';
  end if;
  if (to_jsonb(new) - keep) <> (to_jsonb(old) - keep) then
    raise exception '직원이 바꿀 수 없는 항목입니다';
  end if;
  if new.return_note is not null and new.return_note is distinct from old.return_note then
    raise exception '돌려보낸 말은 원장님만 쓸 수 있습니다';
  end if;
  return new;
end;
$$;
drop trigger if exists payroll_months_guard on public.payroll_months;
create trigger payroll_months_guard before insert or update on public.payroll_months
  for each row execute function public.payroll_months_guard();

drop policy if exists "payroll_months_self_insert" on public.payroll_months;
create policy "payroll_months_self_insert" on public.payroll_months
  for insert with check (public.payroll_self_can_edit(employee_id, month) and status in ('draft', 'submitted'));
drop policy if exists "payroll_months_self_update" on public.payroll_months;
create policy "payroll_months_self_update" on public.payroll_months
  for update using (public.payroll_self_can_edit(employee_id, month))
  with check (employee_id = public.payroll_my_employee_id() and status in ('draft', 'submitted'));

-- 직원이 확정 명세서를 열면 그 시각을 남긴다 (임금명세서 교부 증빙)
create or replace function public.payroll_mark_viewed(p_month_id bigint)
returns void language sql security definer set search_path = public as $$
  update public.payroll_months set viewed_at = now()
  where id = p_month_id and employee_id = public.payroll_my_employee_id() and status = 'confirmed' and viewed_at is null;
$$;

-- =============================================================
-- 수정 기록: 새 표에도 남긴다. 고객 이름 가리기 중에는 남기지 않는다.
-- =============================================================
create or replace function public.payroll_audit_fn()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_name text;
begin
  if coalesce(current_setting('payroll.skip_audit', true), '') = 'on' then
    return null;
  end if;
  if tg_op = 'INSERT' and coalesce((v_new->>'legacy')::boolean, false) then
    return null;
  end if;
  if tg_op = 'UPDATE' and (v_old - 'updated_at') = (v_new - 'updated_at') then
    return null;
  end if;
  select name into v_name from public.profiles where id = auth.uid();
  insert into public.payroll_audit (employee_id, month, table_name, row_id, action, before, after, actor, actor_name)
  values (
    case when tg_table_name = 'payroll_employees' then (v_row->>'id')::bigint else (v_row->>'employee_id')::bigint end,
    v_row->>'month',
    tg_table_name,
    (v_row->>'id')::bigint,
    lower(tg_op),
    v_old,
    v_new,
    auth.uid(),
    v_name
  );
  return null;   -- after 트리거라 반환값은 쓰이지 않는다
end;
$$;

drop trigger if exists payroll_leaves_audit on public.payroll_leaves;
create trigger payroll_leaves_audit after insert or update or delete on public.payroll_leaves
  for each row execute function public.payroll_audit_fn();
drop trigger if exists payroll_documents_audit on public.payroll_documents;
create trigger payroll_documents_audit after insert or update or delete on public.payroll_documents
  for each row execute function public.payroll_audit_fn();
drop trigger if exists payroll_costs_audit on public.payroll_costs;
create trigger payroll_costs_audit after insert or update or delete on public.payroll_costs
  for each row execute function public.payroll_audit_fn();
drop trigger if exists payroll_revenues_audit on public.payroll_revenues;
create trigger payroll_revenues_audit after insert or update or delete on public.payroll_revenues
  for each row execute function public.payroll_audit_fn();

-- ── 보존 기간이 지난 고객 이름 가리기 (김민지 → 김**) ──
--   시술 내역과 수정 기록에 남은 이름을 함께 가린다. 매출 금액은 그대로 둔다.
create or replace function public.payroll_mask_old_customers(p_before_month text)
returns integer language plpgsql security definer set search_path = public as $$
declare
  n integer;
begin
  if not public.payroll_is_owner() then
    raise exception '원장님만 할 수 있습니다';
  end if;
  if p_before_month !~ '^\d{4}-\d{2}$' then
    raise exception '달 형식이 잘못됐습니다';
  end if;
  perform set_config('payroll.skip_audit', 'on', true);
  update public.payroll_entries
     set customer = left(customer, 1) || '**'
   where month < p_before_month and coalesce(customer, '') <> '' and customer !~ '\*\*$';
  get diagnostics n = row_count;
  update public.payroll_audit
     set before = case when coalesce(before->>'customer', '') <> '' then jsonb_set(before, '{customer}', to_jsonb(left(before->>'customer', 1) || '**')) else before end,
         after  = case when coalesce(after->>'customer', '') <> '' then jsonb_set(after, '{customer}', to_jsonb(left(after->>'customer', 1) || '**')) else after end
   where table_name = 'payroll_entries' and month < p_before_month;
  perform set_config('payroll.skip_audit', 'off', true);
  insert into public.payroll_audit (table_name, action, after, actor, actor_name)
  values ('payroll_entries', 'mask', jsonb_build_object('before_month', p_before_month, 'count', n),
          auth.uid(), (select name from public.profiles where id = auth.uid()));
  return n;
end;
$$;

-- =============================================================
-- 비공개 저장소 payroll-files
--   receipts/<직원번호>/...  업무비 영수증 (직원 본인 올리기, 읽기)
--   docs/<직원번호>/...      직원 서류 (직원 본인 읽기, 올리기)
--   company/<달>/...         세무사 급여대장, 4대보험 고지서 (원장님만)
--   costs/<달>/...           학원 비용 영수증 (원장님만)
--   backup/<달>/...          확정할 때 남기는 백업 (원장님만)
-- =============================================================
insert into storage.buckets (id, name, public) values ('payroll-files', 'payroll-files', false)
  on conflict (id) do nothing;

drop policy if exists "payroll_files_owner" on storage.objects;
create policy "payroll_files_owner" on storage.objects
  for all to authenticated
  using (bucket_id = 'payroll-files' and public.payroll_is_owner())
  with check (bucket_id = 'payroll-files' and public.payroll_is_owner());
drop policy if exists "payroll_files_self_read" on storage.objects;
create policy "payroll_files_self_read" on storage.objects
  for select to authenticated
  using (bucket_id = 'payroll-files'
         and (storage.foldername(name))[1] in ('receipts', 'docs')
         and (storage.foldername(name))[2] = public.payroll_my_employee_id()::text);
drop policy if exists "payroll_files_self_write" on storage.objects;
create policy "payroll_files_self_write" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'payroll-files'
              and (storage.foldername(name))[1] in ('receipts', 'docs')
              and (storage.foldername(name))[2] = public.payroll_my_employee_id()::text);
drop policy if exists "payroll_files_self_delete" on storage.objects;
create policy "payroll_files_self_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'payroll-files'
         and (storage.foldername(name))[1] = 'receipts'
         and (storage.foldername(name))[2] = public.payroll_my_employee_id()::text);

notify pgrst, 'reload schema';
