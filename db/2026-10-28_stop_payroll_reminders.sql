-- =============================================================
-- ⏹️ 급여 매일 알림 끄기 (2026-10-28)
--
-- 2026-10-23_payroll_reminders.sql 을 실행해 둔 채로 파일만 지워서(6762c2d),
-- pg_cron 'payroll-daily-reminders' 가 매일 0시 UTC(한국 9시)에 계속 돌며 푸시를 보내고 있었다.
-- 예약을 지우고 함수도 없앤다.
--
-- Supabase SQL Editor 에서 실행. (재실행 안전)
-- =============================================================

do $$
begin
  if exists (select 1 from cron.job where jobname = 'payroll-daily-reminders') then
    perform cron.unschedule('payroll-daily-reminders');
  end if;
end $$;

drop function if exists public.payroll_daily_reminders();

-- 확인: 아무 줄도 안 나오면 끝
select jobid, jobname, schedule from cron.job where jobname like 'payroll%';
