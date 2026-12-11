-- =====================================================================
-- LAST POST  データの掃除を毎日自動で動かす（Supabase Cron / pg_cron・無料）
-- ---------------------------------------------------------------------
-- 使い方：20261211130000_housekeeping.sql を実行したあとに、SQL Editor で Run
--   毎日 日本時間の朝4時（UTC 19時）に cleanup_old_data() を実行する
--   止めたいとき：select cron.unschedule('last-post-cleanup');
--   実行の記録：select * from cron.job_run_details order by start_time desc limit 10;
-- =====================================================================

create extension if not exists pg_cron with schema pg_catalog;

select cron.schedule(
  'last-post-cleanup',
  '0 19 * * *',
  $$select public.cleanup_old_data()$$
);
