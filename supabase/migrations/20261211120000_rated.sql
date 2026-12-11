-- =====================================================================
-- LAST POST  レート対戦（自動マッチング・OpenSkill によるレート計算）
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
--   参加条件：メールアドレスを紐付けたアカウント（匿名アカウントは不可）
--   マッチング：8人そろったら即開始。60秒待って4人以上いれば開始
--              8人以上待っているときは、最も長く待っている人とレートの近い人を集める
--   切断：試合中に3分以上アプリからの合図（15秒ごと）が途切れた人は、最下位として計算
--   レート：OpenSkill（Bradley-Terry Full）。表示値 = 1000 + 40 ×（μ − 3σ）、初期値 1000
--   NPCは入らない（NPCが入った試合はレート対象外）
--
--   サーバーには時間で自動実行する仕組みがないため、待っている人のアプリが
--   3秒ごとに poll_rated_queue を呼び、マッチングをサーバーに頼む
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. テーブル
-- ---------------------------------------------------------------------
alter table public.rooms add column is_rated boolean not null default false;

-- レート（全員が読める＝ランキング用）
create table public.player_ratings (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  mu         double precision not null default 25,
  sigma      double precision not null default 8.333333333333334,
  rating     int not null default 1000,   -- 表示用 = 1000 + 40 × (mu - 3 × sigma)
  games      int not null default 0,
  wins       int not null default 0,
  updated_at timestamptz not null default now()
);

-- 試合ごとのレートの変化（本人と同じ試合の参加者が読める）
create table public.rating_history (
  room_id       uuid not null references public.rooms (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  rating_before int not null,
  rating_after  int not null,
  rank_used     int not null,           -- 計算に使った順位（切断者は最下位）
  disconnected  boolean not null,
  primary key (room_id, user_id)
);

-- 待ち行列（本人の行だけ読める）
create table public.rated_queue (
  user_id   uuid primary key references public.profiles (id) on delete cascade,
  rating    int not null,
  joined_at timestamptz not null default now(),
  room_id   uuid references public.rooms (id) on delete set null   -- マッチングが決まったら入る
);

-- 試合中の接続の記録（アプリが15秒ごとに合図を送る。切断の判定に使う）
create table public.player_presence (
  room_id   uuid not null references public.rooms (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  last_seen timestamptz not null,
  max_gap   interval not null default '0 seconds',   -- 合図が途切れた最長の時間
  primary key (room_id, user_id)
);

revoke all on public.player_ratings, public.rating_history, public.rated_queue, public.player_presence from anon, authenticated;
grant select on public.player_ratings, public.rating_history, public.rated_queue to authenticated;

alter table public.player_ratings  enable row level security;
alter table public.rating_history  enable row level security;
alter table public.rated_queue     enable row level security;
alter table public.player_presence enable row level security;

create policy "player_ratings: read" on public.player_ratings for select to authenticated using (true);
create policy "rating_history: members read" on public.rating_history
  for select to authenticated using (public.is_room_member(room_id));
create policy "rated_queue: own" on public.rated_queue for select to authenticated using (user_id = auth.uid());


-- ---------------------------------------------------------------------
-- 2. 補助関数
-- ---------------------------------------------------------------------

-- メールアドレスを紐付けたアカウントか（匿名アカウントではないか）
create function public.is_permanent_account()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select not coalesce(u.is_anonymous, false) from auth.users u where u.id = auth.uid()), false);
$$;
grant execute on function public.is_permanent_account() to authenticated;

-- 自分のレートの行（なければ作る）
create function public._ensure_rating(p_user uuid)
returns public.player_ratings
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.player_ratings%rowtype;
begin
  insert into public.player_ratings (user_id) values (p_user) on conflict do nothing;
  select * into v_row from public.player_ratings where user_id = p_user;
  return v_row;
end;
$$;

-- 接続の合図（試合中のアプリが15秒ごとに呼ぶ）
create function public.heartbeat(p_room_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_room public.rooms%rowtype;
begin
  select * into v_room from public.rooms where id = p_room_id;
  if not found or v_room.status <> 'playing' or not public.is_room_member(p_room_id) then
    return;
  end if;
  insert into public.player_presence (room_id, user_id, last_seen, max_gap)
  values (p_room_id, auth.uid(), now(), now() - v_room.started_at)
  on conflict (room_id, user_id) do update
    set max_gap = greatest(public.player_presence.max_gap, now() - public.player_presence.last_seen),
        last_seen = now();
end;
$$;
grant execute on function public.heartbeat(uuid) to authenticated;


-- ---------------------------------------------------------------------
-- 3. レート計算（OpenSkill：Bradley-Terry Full）
--    各プレイヤーを、他の全員と1対1で比べた結果の合計でレートを動かす
--    順位が上の相手に勝つと大きく上がり、下の相手に負けると大きく下がる
-- ---------------------------------------------------------------------
create function public._apply_ratings(p_room_id uuid, p_ref timestamptz)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c_beta_sq constant double precision := (25.0 / 6) ^ 2;   -- 試合ごとのばらつき
  c_kappa   constant double precision := 0.0001;           -- σ が 0 にならないための下限
  v_n       int;
  r         record;
  q         record;
  v_omega   double precision;
  v_delta   double precision;
  v_c       double precision;
  v_p       double precision;
  v_s       double precision;
  v_mu      double precision;
  v_sigma   double precision;
begin
  -- 計算に使う順位：3分以上切断した人は最下位
  create temp table _rt on commit drop as
  select p.user_id, pr.mu, pr.sigma, pr.rating, p.is_winner,
         coalesce(pp.max_gap, p_ref - o.started_at) >= interval '3 minutes'
           or coalesce(p_ref - pp.last_seen, p_ref - o.started_at) >= interval '3 minutes' as disconnected,
         p.rank
  from public.match_result_players p
  join public.rooms o on o.id = p.room_id
  cross join lateral public._ensure_rating(p.user_id) pr
  left join public.player_presence pp on pp.room_id = p.room_id and pp.user_id = p.user_id
  where p.room_id = p_room_id;

  select count(*) into v_n from _rt;
  update _rt set rank = v_n where disconnected;

  for r in select * from _rt loop
    v_omega := 0;
    v_delta := 0;
    for q in select * from _rt where user_id <> r.user_id loop
      v_c := sqrt(r.sigma ^ 2 + q.sigma ^ 2 + 2 * c_beta_sq);
      v_p := 1 / (1 + exp((q.mu - r.mu) / v_c));                 -- r が q に勝つ予想の確率
      v_s := case when r.rank < q.rank then 1 when r.rank = q.rank then 0.5 else 0 end;  -- 実際の結果
      v_omega := v_omega + (r.sigma ^ 2 / v_c) * (v_s - v_p);
      v_delta := v_delta + (r.sigma / v_c) * (r.sigma ^ 2 / v_c ^ 2) * v_p * (1 - v_p);
    end loop;
    v_mu := r.mu + v_omega;
    v_sigma := r.sigma * sqrt(greatest(1 - v_delta, c_kappa));

    update public.player_ratings
       set mu = v_mu,
           sigma = v_sigma,
           rating = round(1000 + 40 * (v_mu - 3 * v_sigma)),
           games = games + 1,
           wins = wins + case when r.is_winner and not r.disconnected then 1 else 0 end,
           updated_at = now()
     where user_id = r.user_id;

    insert into public.rating_history (room_id, user_id, rating_before, rating_after, rank_used, disconnected)
    values (p_room_id, r.user_id, r.rating, round(1000 + 40 * (v_mu - 3 * v_sigma)), r.rank, r.disconnected);
  end loop;
end;
$$;

revoke execute on function public._apply_ratings(uuid, timestamptz), public._ensure_rating(uuid) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 4. 決着の処理を、レート更新つきの版に置き換える
-- ---------------------------------------------------------------------
create or replace function public.finalize_match(p_room_id uuid)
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

  -- レート対戦なら、レートを更新する（切断した人は最下位として計算）
  if v_room.is_rated then
    perform public._apply_ratings(p_room_id, v_ref);
  end if;

  -- 最後に状態を「終了」に。これがリアルタイムで全員に届き、各端末が結果を読みに行く
  update public.rooms set status = 'finished' where id = p_room_id;
  return true;
end;
$$;



-- ---------------------------------------------------------------------
-- 5. 待ち行列とマッチング
-- ---------------------------------------------------------------------

-- 内部用：条件がそろっていればルームを作って試合を始める
create function public._try_matchmake()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c_full    constant int := 8;
  c_min     constant int := 4;
  c_wait    constant interval := '60 seconds';
  v_waiting int;
  v_oldest  public.rated_queue%rowtype;
  v_picked  uuid[];
  v_room    uuid;
  v_code    text;
  v_caller  text := current_setting('request.jwt.claim.sub', true);
begin
  -- 同時に何人が呼んでも、マッチングの処理は1つずつ（二重にルームを作らない）
  perform pg_advisory_xact_lock(hashtext('last_post_matchmaking'));

  select count(*) into v_waiting from public.rated_queue where room_id is null;
  select * into v_oldest from public.rated_queue where room_id is null order by joined_at limit 1;
  if v_waiting = 0 then
    return;
  end if;

  if v_waiting >= c_full then
    -- 最も長く待っている人と、レートの近い7人
    select array_agg(user_id) into v_picked from (
      select user_id from public.rated_queue where room_id is null
      order by (user_id = v_oldest.user_id) desc, abs(rating - v_oldest.rating), joined_at
      limit c_full
    ) x;
  elsif v_waiting >= c_min and now() - v_oldest.joined_at >= c_wait then
    select array_agg(user_id order by joined_at) into v_picked from public.rated_queue where room_id is null;
  else
    return;   -- まだ集まっていない
  end if;

  loop
    v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from public.rooms r where r.code = v_code);
  end loop;

  insert into public.rooms (code, host_id, is_rated) values (v_code, v_picked[1], true)
  returning id into v_room;

  insert into public.room_members (room_id, user_id, nickname)
  select v_room, p.id, p.nickname from public.profiles p where p.id = any (v_picked);

  update public.rated_queue set room_id = v_room where user_id = any (v_picked);

  -- 最初の人をホストとして試合を開始（開始の処理は通常の試合と同じ）
  perform set_config('request.jwt.claim.sub', v_picked[1]::text, true);
  perform public.start_match(v_room);
  perform set_config('request.jwt.claim.sub', coalesce(v_caller, ''), true);
end;
$$;
revoke execute on function public._try_matchmake() from public, anon, authenticated;

-- 待ち行列に入る
create function public.join_rated_queue()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_rating public.player_ratings%rowtype;
begin
  if not public.is_permanent_account() then
    raise exception 'レート対戦には、メールアドレスを紐付けたアカウントが必要です';
  end if;
  if not exists (select 1 from public.profiles where id = auth.uid()) then
    raise exception '先にニックネームを登録してください';
  end if;
  -- 前の試合の行が残っていれば消してから入り直す
  delete from public.rated_queue where user_id = auth.uid() and room_id is not null;
  if exists (select 1 from public.rated_queue where user_id = auth.uid()) then
    return;   -- すでに待っている
  end if;
  v_rating := public._ensure_rating(auth.uid());
  insert into public.rated_queue (user_id, rating) values (auth.uid(), v_rating.rating);
  perform public._try_matchmake();
end;
$$;

-- 待ち行列から抜ける（マッチング前のみ）
create function public.leave_rated_queue()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.rated_queue where user_id = auth.uid() and room_id is null;
end;
$$;

-- 待っている人のアプリが3秒ごとに呼ぶ：マッチングを試し、今の状況を返す
create function public.poll_rated_queue()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_me public.rated_queue%rowtype;
begin
  perform public._try_matchmake();
  select * into v_me from public.rated_queue where user_id = auth.uid();
  if not found then
    return jsonb_build_object('status', 'none');
  end if;
  if v_me.room_id is not null then
    return jsonb_build_object('status', 'matched', 'room_id', v_me.room_id);
  end if;
  return jsonb_build_object(
    'status', 'waiting',
    'waiting', (select count(*) from public.rated_queue where room_id is null),
    'waited_seconds', floor(extract(epoch from (now() - v_me.joined_at)))
  );
end;
$$;

revoke execute on function public.join_rated_queue(), public.leave_rated_queue(), public.poll_rated_queue() from public, anon;
grant execute on function public.join_rated_queue(), public.leave_rated_queue(), public.poll_rated_queue() to authenticated;
