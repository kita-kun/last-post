-- =====================================================================
-- LAST POST  脱落判定 ＋ 勝敗判定
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
-- 勝敗ルール（docs/DECISIONS.md）
--   ・生存者1人 → その人の勝ち
--   ・生存者複数 → 残り時間が最も多い人の勝ち。同率なら全員勝者
--   ・生存者0人 → DRAW
--   ・試合時間の終了前でも、生存者が1人以下になったらその時点で決着
--
-- 試合を終わらせる係について
--   サーバーには「時間が来たら自動で動く」仕組みがないため、
--   アプリが finalize_match を呼ぶ（時間切れ・自分の脱落・定期的な確認のとき）。
--   本当に終わらせてよいかは関数の中でサーバーが判定するので、
--   アプリが早まって呼んでも、何度呼んでも、結果は変わらない。
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. 結果のテーブル（同じルームの参加者なら誰でも読める）
-- ---------------------------------------------------------------------
create table public.match_results (
  room_id    uuid primary key references public.rooms (id) on delete cascade,
  outcome    text not null check (outcome in ('win', 'draw')),
  reason     text not null check (reason in ('time_up', 'last_survivor', 'all_dead')),
  winner_ids uuid[] not null default '{}',   -- 勝者は複数になることがある
  decided_at timestamptz not null
);

create table public.match_result_players (
  room_id         uuid not null references public.rooms (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  nickname        text not null,
  survived        boolean not null,
  final_remaining numeric not null,   -- 決着時点の残り時間（ゲーム内の分）。脱落者は0
  rank            int not null,       -- 順位（同率あり）。将来のレート計算で使う
  is_winner       boolean not null,
  primary key (room_id, user_id)
);

revoke all on public.match_results, public.match_result_players from anon, authenticated;
grant select on public.match_results, public.match_result_players to authenticated;

alter table public.match_results        enable row level security;
alter table public.match_result_players enable row level security;

create policy "match_results: members read" on public.match_results
  for select to authenticated using (public.is_room_member(room_id));

create policy "match_result_players: members read" on public.match_result_players
  for select to authenticated using (public.is_room_member(room_id));


-- ---------------------------------------------------------------------
-- 2. 決着の判定と記録
-- ---------------------------------------------------------------------
create function public.finalize_match(p_room_id uuid)
returns boolean   -- true = この呼び出しで決着した／すでに決着済み
language plpgsql security definer set search_path = ''
as $$
declare
  v_room   public.rooms%rowtype;
  v_ref    timestamptz;   -- どの時点の状態で判定するか
  v_alive  int;
  v_reason text;
  v_best   timestamptz;
  v_win    uuid[];
begin
  if not public.is_room_member(p_room_id) then
    raise exception 'このルームに参加していません';
  end if;

  -- ルームをロック：複数の端末が同時に呼んでも、決着の処理は1回だけ
  select * into v_room from public.rooms where id = p_room_id for update;
  if v_room.status = 'finished' then
    return true;
  end if;
  if v_room.status <> 'playing' then
    return false;
  end if;

  if now() >= v_room.ends_at then
    -- 時間切れ：終了時刻の時点で判定する（呼ばれるのが遅れても結果が変わらないように）
    v_ref := v_room.ends_at;
  else
    -- 試合時間内：生存者が1人以下になっていれば決着
    select count(*) into v_alive from public.player_clocks
    where room_id = p_room_id and dies_at > now();
    if v_alive > 1 then
      return false;   -- まだ決着していない
    end if;
    v_ref := now();
  end if;

  select count(*), max(dies_at) into v_alive, v_best
  from public.player_clocks
  where room_id = p_room_id and dies_at > v_ref;

  if v_alive = 0 then
    v_reason := 'all_dead';
    v_win := '{}';
  else
    v_reason := case when v_ref = v_room.ends_at then 'time_up' else 'last_survivor' end;
    -- 残り時間が最も多い人（同率なら全員）
    select array_agg(user_id) into v_win
    from public.player_clocks
    where room_id = p_room_id and dies_at = v_best;
  end if;

  insert into public.match_results (room_id, outcome, reason, winner_ids, decided_at)
  values (p_room_id, case when v_alive = 0 then 'draw' else 'win' end, v_reason, v_win, v_ref);

  -- 全員の最終結果と順位（生存者は残り時間の多い順、脱落者は脱落が遅い順）
  insert into public.match_result_players
    (room_id, user_id, nickname, survived, final_remaining, rank, is_winner)
  select
    c.room_id, c.user_id, m.nickname,
    c.dies_at > v_ref,
    greatest(0, round((extract(epoch from (c.dies_at - v_ref)) / v_room.seconds_per_game_minute)::numeric, 1)),
    rank() over (order by (c.dies_at > v_ref) desc, c.dies_at desc),
    c.user_id = any (v_win)
  from public.player_clocks c
  join public.room_members m on m.room_id = c.room_id and m.user_id = c.user_id
  where c.room_id = p_room_id;

  -- 最後に状態を「終了」に。これがリアルタイムで全員に届き、各端末が結果を読みに行く
  update public.rooms set status = 'finished' where id = p_room_id;
  return true;
end;
$$;

revoke execute on function public.finalize_match(uuid) from public, anon;
grant execute on function public.finalize_match(uuid) to authenticated;
