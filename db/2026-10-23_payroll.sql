-- =============================================================
-- 💰 급여 관리 payroll (2026-10-23)
--
-- salary.hssup.co.kr(Firebase, 비밀번호 평문·문서 하나 통째 저장)을 앱으로 옮긴다.
--  - 직원 = payroll_employees. 앱 계정(profiles)과 user_id 로 연결. 앱 역할(role)과는 별개다.
--  - 원장님(role='admin')만 전 직원을 본다. 운영진(staff)도 남의 급여는 못 본다.
--  - 직원은 자기 것만. 시술 내역은 '작성 중' 달에만 고칠 수 있고, 제출하면 잠긴다.
--  - 확정된 달은 원장님도 '확정 취소' 전에는 못 고친다.
--  - 시술·업무비·달 상태·직원 정보가 바뀔 때마다 payroll_audit 에 남는다.
--  - 퇴사 처리는 payroll_resignations 에 쌓인다 (재입사해도 기록은 남는다).
--
-- Supabase SQL Editor 에서 실행. (재실행 안전)
-- =============================================================

-- ── 직원 ────────────────────────────────────────────────
create table if not exists public.payroll_employees (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete set null,
  name text not null,
  title text,                                         -- 직급 (표시용)
  employment_type text not null default 'freelancer', -- freelancer 프리랜서(3.3%) / regular 정규직(4대보험)
  base_pay integer not null default 0,                -- 프리랜서: 지원금 / 정규직: 월 기본급
  meal_allowance integer not null default 0,          -- 정규직 식대 (월 20만 원까지 비과세)
  incentive_type text not null default 'tier',        -- tier 매출 구간 / custom 고정 % / none 없음
  incentive_rate numeric,                             -- custom 일 때 %
  dependents integer not null default 1,              -- 정규직 소득세: 본인 포함 공제대상 가족 수
  hire_date date,
  probation_end date,                                 -- 수습 마지막 날 (비어 있으면 수습 없음)
  probation_rate numeric not null default 100,        -- 수습 중 지급률 %
  probation_scope text not null default 'base',       -- base 지원금·기본급만 / all 인센티브까지
  resign_date date,
  status text not null default 'active',              -- active 재직 / resigned 퇴사
  legacy_key text,                                    -- 옛 급여 사이트의 이름 키 (데이터 가져오기용)
  memo text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payroll_employees_type_chk check (employment_type in ('freelancer', 'regular')),
  constraint payroll_employees_inc_chk check (incentive_type in ('tier', 'custom', 'none')),
  constraint payroll_employees_scope_chk check (probation_scope in ('base', 'all')),
  constraint payroll_employees_status_chk check (status in ('active', 'resigned'))
);
create unique index if not exists payroll_employees_user_key on public.payroll_employees(user_id) where user_id is not null;
create unique index if not exists payroll_employees_legacy_key on public.payroll_employees(legacy_key) where legacy_key is not null;

-- ── 달별 상태 (작성 중 → 제출 → 확정) ───────────────────
create table if not exists public.payroll_months (
  id bigint generated always as identity primary key,
  employee_id bigint not null references public.payroll_employees(id) on delete cascade,
  month text not null,                                -- 'YYYY-MM'
  status text not null default 'draft',               -- draft 작성 중 / submitted 제출 / confirmed 확정
  goal integer,                                       -- 이번 달 매출 목표 (원)
  submitted_at timestamptz,
  confirmed_at timestamptz,
  confirmed_by uuid references public.profiles(id) on delete set null,
  return_note text,                                   -- 원장님이 돌려보낼 때 남긴 말
  tax_override jsonb,                                 -- 정규직 확정값 (세무사 급여대장): {pension, health, care, employment, income_tax, local_tax}
  result jsonb,                                       -- 확정 순간의 계산 결과 (명세서는 이걸 보여준다)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payroll_months_status_chk check (status in ('draft', 'submitted', 'confirmed')),
  constraint payroll_months_month_chk check (month ~ '^\d{4}-\d{2}$'),
  unique (employee_id, month)
);

-- ── 시술 내역 (한 건 = 한 줄) ───────────────────────────
create table if not exists public.payroll_entries (
  id bigint generated always as identity primary key,
  employee_id bigint not null references public.payroll_employees(id) on delete cascade,
  month text not null,
  date date,
  customer text,
  pay_method text,                                    -- 이체 / 카드 / 현금
  visit_type text,                                    -- 신 / 재
  service text,
  sales integer not null default 0,                   -- 시술 금액
  product_name text,
  product integer not null default 0,                 -- 점판 금액
  discount_note text,
  discount integer not null default 0,
  route text,                                         -- 방문 경로
  keyword text,
  legacy boolean not null default false,              -- 옛 사이트에서 가져온 줄
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payroll_entries_emp_month on public.payroll_entries(employee_id, month);

-- ── 업무비·추가 보너스·공제 ─────────────────────────────
create table if not exists public.payroll_extras (
  id bigint generated always as identity primary key,
  employee_id bigint not null references public.payroll_employees(id) on delete cascade,
  month text not null,
  kind text not null,                                 -- expense 업무비 / bonus 추가 보너스(정규직은 성과급) / deduction 공제(원장님만)
  date date,
  description text,
  amount integer not null default 0,
  legacy boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payroll_extras_kind_chk check (kind in ('expense', 'bonus', 'deduction'))
);
create index if not exists payroll_extras_emp_month on public.payroll_extras(employee_id, month);

-- ── 학원 비용 (손익표용, 원장님만) ──────────────────────
create table if not exists public.payroll_costs (
  id bigint generated always as identity primary key,
  month text not null,
  category text not null,                             -- 재료비 / 임대료 / 광고비 / 공과금 / 기타
  description text,
  amount integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists payroll_costs_month on public.payroll_costs(month);

-- ── 퇴사 처리 기록 ──────────────────────────────────────
create table if not exists public.payroll_resignations (
  id bigint generated always as identity primary key,
  employee_id bigint not null references public.payroll_employees(id) on delete cascade,
  employee_name text not null,
  employment_type text not null,
  hire_date date,
  resign_date date not null,
  worked_days integer,
  reason text,                                        -- 자진 퇴사 / 계약 만료 / 권고사직 / 해고 / 기타
  reason_detail text,
  severance_eligible boolean not null default false,  -- 퇴직금 대상 (정규직, 1년 이상)
  severance_amount integer,                           -- 퇴직금 (예상 또는 확정)
  checklist jsonb not null default '{}'::jsonb,       -- {final_pay, insurance_loss, severance_paid, account_unlinked, documents}
  notes text,
  snapshot jsonb,                                     -- 퇴사 순간의 직원 정보
  processed_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payroll_resignations_emp on public.payroll_resignations(employee_id);

-- ── 설정 (한 줄) ────────────────────────────────────────
create table if not exists public.payroll_settings (
  id integer primary key default 1,
  tiers jsonb not null default '[{"threshold":0,"rate":30},{"threshold":5000000,"rate":40},{"threshold":10000000,"rate":50}]'::jsonb,
  product_rate numeric not null default 20,           -- 점판 수당 %
  freelancer_tax_rate numeric not null default 3.3,
  services jsonb not null default '[]'::jsonb,
  routes jsonb not null default '[]'::jsonb,
  insurance jsonb not null default '{}'::jsonb,       -- 4대보험 요율 (src/lib/payroll.js 의 DEFAULT_INSURANCE 위에 덮어씀)
  updated_at timestamptz not null default now(),
  constraint payroll_settings_one_row check (id = 1)
);
insert into public.payroll_settings (id) values (1) on conflict (id) do nothing;

-- ── 수정 기록 ───────────────────────────────────────────
create table if not exists public.payroll_audit (
  id bigint generated always as identity primary key,
  employee_id bigint,
  month text,
  table_name text not null,
  row_id bigint,
  action text not null,                               -- insert / update / delete
  before jsonb,
  after jsonb,
  actor uuid,
  actor_name text,
  at timestamptz not null default now()
);
create index if not exists payroll_audit_emp_month on public.payroll_audit(employee_id, month);
create index if not exists payroll_audit_at on public.payroll_audit(at desc);

-- =============================================================
-- 권한 헬퍼
-- =============================================================
create or replace function public.payroll_is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- 내 직원 번호 (재직 중이 아니어도 지난 명세서는 볼 수 있게 상태는 보지 않는다)
create or replace function public.payroll_my_employee_id()
returns bigint language sql stable security definer set search_path = public as $$
  select id from public.payroll_employees where user_id = auth.uid() limit 1;
$$;

-- 직원 본인이 이 달을 고칠 수 있나: 재직 중 + 그 달이 '작성 중'(또는 아직 줄이 없음)
create or replace function public.payroll_self_can_edit(p_employee bigint, p_month text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
      select 1 from public.payroll_employees e
      where e.id = p_employee and e.user_id = auth.uid() and e.status = 'active'
    )
    and not exists (
      select 1 from public.payroll_months m
      where m.employee_id = p_employee and m.month = p_month and m.status <> 'draft'
    );
$$;

-- 원장님이 이 달을 고칠 수 있나: 확정 전
create or replace function public.payroll_owner_can_edit(p_employee bigint, p_month text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.payroll_is_owner()
    and not exists (
      select 1 from public.payroll_months m
      where m.employee_id = p_employee and m.month = p_month and m.status = 'confirmed'
    );
$$;

-- =============================================================
-- RLS
-- =============================================================
alter table public.payroll_employees enable row level security;
alter table public.payroll_months enable row level security;
alter table public.payroll_entries enable row level security;
alter table public.payroll_extras enable row level security;
alter table public.payroll_costs enable row level security;
alter table public.payroll_resignations enable row level security;
alter table public.payroll_settings enable row level security;
alter table public.payroll_audit enable row level security;

-- 직원: 원장님 전부, 본인은 자기 줄 읽기만
drop policy if exists "payroll_employees_select" on public.payroll_employees;
create policy "payroll_employees_select" on public.payroll_employees
  for select using (public.payroll_is_owner() or user_id = auth.uid());
drop policy if exists "payroll_employees_owner" on public.payroll_employees;
create policy "payroll_employees_owner" on public.payroll_employees
  for all using (public.payroll_is_owner()) with check (public.payroll_is_owner());

-- 달 상태
drop policy if exists "payroll_months_select" on public.payroll_months;
create policy "payroll_months_select" on public.payroll_months
  for select using (public.payroll_is_owner() or employee_id = public.payroll_my_employee_id());
drop policy if exists "payroll_months_owner" on public.payroll_months;
create policy "payroll_months_owner" on public.payroll_months
  for all using (public.payroll_is_owner()) with check (public.payroll_is_owner());
-- 직원은 '작성 중' 줄을 만들거나(목표 저장), 작성 중 → 제출로만 바꿀 수 있다
drop policy if exists "payroll_months_self_insert" on public.payroll_months;
create policy "payroll_months_self_insert" on public.payroll_months
  for insert with check (
    public.payroll_self_can_edit(employee_id, month)
    and status in ('draft', 'submitted') and confirmed_at is null and result is null and tax_override is null
  );
drop policy if exists "payroll_months_self_update" on public.payroll_months;
create policy "payroll_months_self_update" on public.payroll_months
  for update using (public.payroll_self_can_edit(employee_id, month))
  with check (
    employee_id = public.payroll_my_employee_id()
    and status in ('draft', 'submitted') and confirmed_at is null and result is null and tax_override is null
  );

-- 시술 내역
drop policy if exists "payroll_entries_select" on public.payroll_entries;
create policy "payroll_entries_select" on public.payroll_entries
  for select using (public.payroll_is_owner() or employee_id = public.payroll_my_employee_id());
drop policy if exists "payroll_entries_insert" on public.payroll_entries;
create policy "payroll_entries_insert" on public.payroll_entries
  for insert with check (public.payroll_owner_can_edit(employee_id, month) or public.payroll_self_can_edit(employee_id, month));
drop policy if exists "payroll_entries_update" on public.payroll_entries;
create policy "payroll_entries_update" on public.payroll_entries
  for update using (public.payroll_owner_can_edit(employee_id, month) or public.payroll_self_can_edit(employee_id, month))
  with check (public.payroll_owner_can_edit(employee_id, month) or public.payroll_self_can_edit(employee_id, month));
drop policy if exists "payroll_entries_delete" on public.payroll_entries;
create policy "payroll_entries_delete" on public.payroll_entries
  for delete using (public.payroll_owner_can_edit(employee_id, month) or public.payroll_self_can_edit(employee_id, month));

-- 업무비·보너스·공제 (공제는 원장님만)
drop policy if exists "payroll_extras_select" on public.payroll_extras;
create policy "payroll_extras_select" on public.payroll_extras
  for select using (public.payroll_is_owner() or employee_id = public.payroll_my_employee_id());
drop policy if exists "payroll_extras_insert" on public.payroll_extras;
create policy "payroll_extras_insert" on public.payroll_extras
  for insert with check (
    public.payroll_owner_can_edit(employee_id, month)
    or (kind <> 'deduction' and public.payroll_self_can_edit(employee_id, month))
  );
drop policy if exists "payroll_extras_update" on public.payroll_extras;
create policy "payroll_extras_update" on public.payroll_extras
  for update using (
    public.payroll_owner_can_edit(employee_id, month)
    or (kind <> 'deduction' and public.payroll_self_can_edit(employee_id, month))
  ) with check (
    public.payroll_owner_can_edit(employee_id, month)
    or (kind <> 'deduction' and public.payroll_self_can_edit(employee_id, month))
  );
drop policy if exists "payroll_extras_delete" on public.payroll_extras;
create policy "payroll_extras_delete" on public.payroll_extras
  for delete using (
    public.payroll_owner_can_edit(employee_id, month)
    or (kind <> 'deduction' and public.payroll_self_can_edit(employee_id, month))
  );

-- 비용·퇴사 기록·수정 기록: 원장님만
drop policy if exists "payroll_costs_owner" on public.payroll_costs;
create policy "payroll_costs_owner" on public.payroll_costs
  for all using (public.payroll_is_owner()) with check (public.payroll_is_owner());
drop policy if exists "payroll_resignations_owner" on public.payroll_resignations;
create policy "payroll_resignations_owner" on public.payroll_resignations
  for all using (public.payroll_is_owner()) with check (public.payroll_is_owner());
drop policy if exists "payroll_audit_select" on public.payroll_audit;
create policy "payroll_audit_select" on public.payroll_audit
  for select using (public.payroll_is_owner());

-- 설정: 직원도 구간·시술 목록을 읽어야 한다. 고치는 건 원장님만.
drop policy if exists "payroll_settings_select" on public.payroll_settings;
create policy "payroll_settings_select" on public.payroll_settings
  for select using (auth.uid() is not null);
drop policy if exists "payroll_settings_owner" on public.payroll_settings;
create policy "payroll_settings_owner" on public.payroll_settings
  for update using (public.payroll_is_owner()) with check (public.payroll_is_owner());

-- =============================================================
-- 수정 기록 트리거
--  - 옛 사이트에서 가져온 줄(legacy)을 넣을 때는 기록하지 않는다 (수천 줄이 쌓인다)
--  - updated_at 만 바뀐 경우도 기록하지 않는다
-- =============================================================
create or replace function public.payroll_audit_fn()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_name text;
begin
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

drop trigger if exists payroll_entries_audit on public.payroll_entries;
create trigger payroll_entries_audit after insert or update or delete on public.payroll_entries
  for each row execute function public.payroll_audit_fn();
drop trigger if exists payroll_extras_audit on public.payroll_extras;
create trigger payroll_extras_audit after insert or update or delete on public.payroll_extras
  for each row execute function public.payroll_audit_fn();
drop trigger if exists payroll_months_audit on public.payroll_months;
create trigger payroll_months_audit after insert or update or delete on public.payroll_months
  for each row execute function public.payroll_audit_fn();
drop trigger if exists payroll_employees_audit on public.payroll_employees;
create trigger payroll_employees_audit after insert or update or delete on public.payroll_employees
  for each row execute function public.payroll_audit_fn();
