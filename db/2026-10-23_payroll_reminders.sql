-- =============================================================
-- ⏰ 급여 알림 (2026-10-23) — 2026-10-23_payroll_v2.sql 다음에 실행
--
-- 매일 아침 9시(한국 시간)에 한 번 돌면서 푸시 알림을 보낸다. 같은 알림은 두 번 보내지 않는다.
--  직원:   27일 "오늘 급여 마감" / 28일과 말일 "아직 제출 안 함" / 5월 1일 프리랜서 종합소득세 안내
--  원장님: 말일 "확정, 지급 안 한 직원" / 2일 "지난달 지급 처리 안 됨" / 8일 원천세 신고
--          1월 15일 연말정산, 3월 2일 보수총액 신고 / 수습 종료 7일 전과 당일 / 계약 만료 30일, 7일 전
--          서류 만료 30일 전 / 휴가 승인 대기
-- 보내는 길: send-push 엣지 함수 (pg_net 으로 호출)
--
-- Supabase SQL Editor 에서 실행. (재실행 안전)
-- 확장이 안 켜지면: Dashboard → Database → Extensions 에서 pg_cron, pg_net 을 켠 뒤 다시 실행.
-- =============================================================

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;

create table if not exists public.payroll_reminder_log (
  key text primary key,
  sent_at timestamptz not null default now()
);
alter table public.payroll_reminder_log enable row level security;   -- 정책 없음: 아래 함수만 쓴다

-- 한 명에게 한 번만 보내기
create or replace function public.payroll_push(p_user uuid, p_title text, p_body text, p_key text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_user is null then return; end if;
  insert into public.payroll_reminder_log (key) values (p_key) on conflict (key) do nothing;
  if not found then return; end if;
  perform net.http_post(
    url := 'https://xxrrcdfgwstrtknucxsl.supabase.co/functions/v1/send-push',
    body := jsonb_build_object('title', p_title, 'body', p_body, 'url', '/salary', 'targetUserId', p_user),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
end;
$$;
revoke execute on function public.payroll_push(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.payroll_daily_reminders()
returns void language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  d int := extract(day from (now() at time zone 'Asia/Seoul'))::int;
  last_day date := (date_trunc('month', (now() at time zone 'Asia/Seoul')) + interval '1 month - 1 day')::date;
  cur_month text := to_char(today, 'YYYY-MM');                         -- 이번 달 급여 (전달 28일 ~ 이번 달 27일)
  prev_month text := to_char(today - interval '1 month', 'YYYY-MM');
  m_label text := extract(month from today)::int || '월';
  p_label text := extract(month from today - interval '1 month')::int || '월';
  r record;
  o record;
  n_open int;
  n_unpaid int;
  n_pending int;
begin
  -- ── 직원 ──
  if d = 27 or d = 28 or today = last_day then
    for r in
      select e.id, e.user_id from payroll_employees e
       where e.status = 'active' and e.user_id is not null
         and not exists (select 1 from payroll_months m where m.employee_id = e.id and m.month = cur_month and m.status <> 'draft')
    loop
      if d = 27 then
        perform payroll_push(r.user_id, '오늘 급여 마감', format('오늘(27일)이 %s 급여 마감일입니다. 시술 내역을 확인하고 제출해 주세요.', m_label), format('deadline:%s:%s', cur_month, r.id));
      else
        perform payroll_push(r.user_id, '급여 제출', format('%s 급여를 아직 제출하지 않았습니다. 앱에서 확인하고 제출해 주세요.', m_label), format('late:%s:%s:%s', cur_month, r.id, d));
      end if;
    end loop;
  end if;
  if to_char(today, 'MM-DD') = '05-01' then
    for r in select e.id, e.user_id from payroll_employees e where e.employment_type = 'freelancer' and e.user_id is not null loop
      perform payroll_push(r.user_id, '종합소득세 신고 기간', '5월은 종합소득세 신고 기간입니다. 내 급여 화면에서 작년 지급 내역을 받을 수 있습니다.', format('income-tax:%s:%s', extract(year from today), r.id));
    end loop;
  end if;

  -- ── 원장님 ──
  for o in select id from profiles where role = 'admin' loop
    if today = last_day then
      select count(*) filter (where coalesce(m.status, 'draft') <> 'confirmed'),
             count(*) filter (where m.status = 'confirmed' and m.paid_at is null)
        into n_open, n_unpaid
        from payroll_employees e
        left join payroll_months m on m.employee_id = e.id and m.month = cur_month
       where e.status = 'active';
      if n_open + n_unpaid > 0 then
        perform payroll_push(o.id, '오늘 급여 지급일', format('%s 급여: 확정 안 한 직원 %s명, 지급 처리 안 한 직원 %s명이 있습니다.', m_label, n_open, n_unpaid), format('payday:%s:%s', cur_month, o.id));
      end if;
    end if;
    if d = 2 then
      select count(*) into n_unpaid
        from payroll_employees e
        left join payroll_months m on m.employee_id = e.id and m.month = prev_month
       where (e.status = 'active' or e.resign_date >= (date_trunc('month', today - interval '1 month') - interval '4 days')::date)
         and (m.id is null or m.paid_at is null)
         and (e.hire_date is null or e.hire_date <= (date_trunc('month', today) - interval '5 days')::date);
      if n_unpaid > 0 then
        perform payroll_push(o.id, '지급 처리 확인', format('%s 급여 중 지급 완료로 처리되지 않은 직원이 %s명 있습니다.', p_label, n_unpaid), format('unpaid:%s:%s', prev_month, o.id));
      end if;
    end if;
    if d = 8 then
      perform payroll_push(o.id, '원천세 신고', format('10일까지 %s에 지급한 급여의 원천세를 신고, 납부해야 합니다. 급여 관리에서 세무사용 급여대장을 받을 수 있습니다.', p_label), format('withholding:%s:%s', cur_month, o.id));
    end if;
    if to_char(today, 'MM-DD') = '01-15' then
      perform payroll_push(o.id, '연말정산 준비', '정규직 직원 연말정산은 2월 급여에서 정산합니다. 세무사에게 자료를 보낼 준비를 해 주세요.', format('year-end:%s:%s', extract(year from today), o.id));
    end if;
    if to_char(today, 'MM-DD') = '03-02' then
      perform payroll_push(o.id, '보수총액 신고', '건강보험 보수총액 신고는 3월 10일, 고용, 산재보험은 3월 15일까지입니다.', format('wage-total:%s:%s', extract(year from today), o.id));
    end if;

    for r in select id, name, probation_end from payroll_employees
              where status = 'active' and probation_end in (today + 7, today) loop
      perform payroll_push(o.id, '수습 종료 예정', format('%s님 수습이 %s에 끝납니다. 정식 전환 여부를 정해 주세요.', r.name, to_char(r.probation_end, 'MM/DD')), format('probation:%s:%s:%s', r.id, r.probation_end, r.probation_end - today));
    end loop;
    for r in select id, name, contract_end from payroll_employees
              where status = 'active' and contract_end in (today + 30, today + 7) loop
      perform payroll_push(o.id, '계약 만료 예정', format('%s님 계약이 %s에 끝납니다. 재계약 여부를 정해 주세요.', r.name, to_char(r.contract_end, 'MM/DD')), format('contract:%s:%s:%s', r.id, r.contract_end, r.contract_end - today));
    end loop;
    for r in select d2.id, d2.kind, d2.expires_on, e.name from payroll_documents d2
               left join payroll_employees e on e.id = d2.employee_id
              where d2.expires_on = today + 30 loop
      perform payroll_push(o.id, '서류 만료 예정', format('%s %s 서류가 %s에 만료됩니다.', coalesce(r.name, '회사'), r.kind, to_char(r.expires_on, 'MM/DD')), format('doc:%s:%s', r.id, r.expires_on));
    end loop;
    select count(*) into n_pending from payroll_leaves where status = 'pending';
    if n_pending > 0 then
      perform payroll_push(o.id, '휴가 승인 대기', format('승인을 기다리는 휴가 신청이 %s건 있습니다.', n_pending), format('leaves:%s:%s', today, o.id));
    end if;
  end loop;
end;
$$;
revoke execute on function public.payroll_daily_reminders() from public, anon, authenticated;

-- 매일 00:00 UTC = 한국 시간 09:00
do $$ begin
  if exists (select 1 from cron.job where jobname = 'payroll-daily-reminders') then
    perform cron.unschedule('payroll-daily-reminders');
  end if;
end $$;
select cron.schedule('payroll-daily-reminders', '0 0 * * *', 'select public.payroll_daily_reminders()');
