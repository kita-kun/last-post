-- =====================================================================
-- LAST POST  時間強奪（推理方式）＋ 個人あての通知
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
-- ルール（docs/DECISIONS.md）
--   ・相手の「能力」を4択で当てる
--   ・相手の能力について書かれた秘密情報を持っているときだけ挑戦できる
--   ・同じ相手には1試合1回だけ
--   ・コスト2分。成功：相手 -5分、自分 +3分。失敗：コストを失うだけ
--   ・成功 → 被害者には「誰かに奪われた」（攻撃者は匿名）
--     失敗 → 被害者に攻撃者の名前つきで通知
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. テーブル
-- ---------------------------------------------------------------------

-- 強奪の記録（自分が攻撃した分だけ読める＝誰に挑戦済みかが分かる）
create table public.steal_attempts (
  id              bigint generated always as identity primary key,
  room_id         uuid not null references public.rooms (id) on delete cascade,
  attacker_id     uuid not null references public.profiles (id) on delete cascade,
  target_id       uuid not null references public.profiles (id) on delete cascade,
  guessed_ability text not null,
  success         boolean not null,
  created_at      timestamptz not null default now(),
  unique (room_id, attacker_id, target_id)   -- 同じ相手には1試合1回
);

-- 個人あての通知（本人だけが読める）
create table public.player_notices (
  id         bigint generated always as identity primary key,
  room_id    uuid not null references public.rooms (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null,
  message    text not null,
  created_at timestamptz not null default now()
);

create index player_notices_user_idx on public.player_notices (room_id, user_id);

revoke all on public.steal_attempts, public.player_notices from anon, authenticated;
grant select on public.steal_attempts, public.player_notices to authenticated;

alter table public.steal_attempts enable row level security;
alter table public.player_notices enable row level security;

create policy "steal_attempts: own attacks" on public.steal_attempts
  for select to authenticated using (attacker_id = auth.uid());

create policy "player_notices: own" on public.player_notices
  for select to authenticated using (user_id = auth.uid());

alter publication supabase_realtime add table public.player_notices;


-- ---------------------------------------------------------------------
-- 2. 時間強奪
-- ---------------------------------------------------------------------
create function public.steal_time(p_room_id uuid, p_target uuid, p_guess text)
returns boolean   -- true = 成功
language plpgsql security definer set search_path = ''
as $$
declare
  -- 調整値（プレイテストで変えるときはここ）
  c_damage constant numeric := 5;   -- 成功時に相手から減らす分
  c_reward constant numeric := 3;   -- 成功時に自分に入る分
  v_me      uuid := auth.uid();
  v_cost    numeric := public.action_cost('steal');
  v_mine    public.player_clocks%rowtype;
  v_actual  text;
  v_success boolean;
  v_myname  text;
begin
  if p_target = v_me then
    raise exception '自分は攻撃できません';
  end if;
  if p_guess not in ('hacker', 'detective', 'influencer', 'trickster') then
    raise exception '能力の指定が正しくありません';
  end if;

  -- 2人分の時計をユーザーIDの小さい順にロック（デッドロック防止）。生存チェックも兼ねる
  if v_me < p_target then
    v_mine := public._lock_alive_clock(p_room_id, v_me);
    perform public._lock_alive_clock(p_room_id, p_target);
  else
    perform public._lock_alive_clock(p_room_id, p_target);
    v_mine := public._lock_alive_clock(p_room_id, v_me);
  end if;

  -- 挑戦の条件：相手の能力について書かれた秘密情報を持っていること
  if not exists (
    select 1 from public.player_secrets
    where room_id = p_room_id and owner_id = v_me
      and kind = 'ability' and subject_user_id = p_target
  ) then
    raise exception 'この相手の能力についての秘密情報を持っていません';
  end if;

  -- 同じ相手には1試合1回
  if exists (
    select 1 from public.steal_attempts
    where room_id = p_room_id and attacker_id = v_me and target_id = p_target
  ) then
    raise exception 'この相手にはすでに挑戦しています';
  end if;

  -- コストの支払い（払うと0以下になるなら拒否）
  if public._remaining_minutes(p_room_id, v_mine.dies_at) <= v_cost then
    raise exception '時間が足りません（時間強奪には%分必要です）', v_cost;
  end if;
  perform public._adjust_time(p_room_id, v_me, -v_cost, 'steal_cost');

  -- 判定：正解はサーバーだけが知っている
  select ability into v_actual from public.player_roles
  where room_id = p_room_id and user_id = p_target;
  v_success := (v_actual = p_guess);

  insert into public.steal_attempts (room_id, attacker_id, target_id, guessed_ability, success)
  values (p_room_id, v_me, p_target, p_guess, v_success);

  if v_success then
    perform public._adjust_time(p_room_id, p_target, -c_damage, 'stolen');
    perform public._adjust_time(p_room_id, v_me, c_reward, 'steal_reward');
    insert into public.player_notices (room_id, user_id, kind, message)
    values (p_room_id, p_target, 'stolen',
            format('誰かに時間を%s分奪われた', c_damage));
  else
    select nickname into v_myname from public.room_members
    where room_id = p_room_id and user_id = v_me;
    insert into public.player_notices (room_id, user_id, kind, message)
    values (p_room_id, p_target, 'steal_failed',
            format('%s があなたの時間を奪おうとして失敗した', v_myname));
  end if;

  return v_success;
end;
$$;

revoke execute on function public.steal_time(uuid, uuid, text) from public, anon;
grant execute on function public.steal_time(uuid, uuid, text) to authenticated;
