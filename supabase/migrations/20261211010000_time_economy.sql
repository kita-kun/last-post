-- =====================================================================
-- LAST POST  時間経済（Phase 4 の土台）
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
-- できること
--   1. 行動の時間コストをサーバー側で支払う仕組み（action_cost / _adjust_time）
--   2. 匿名投稿（コスト1分・試合中のみ）
--   3. プレイヤー同士の時間譲渡（transfer_time）
--   4. すべての時間の増減を time_ledger に記録（試合後の暴露システムで使う）
--
-- 時間の増減は「脱落予定時刻 dies_at をずらす」ことで表す。
--   +3分 → dies_at を 3 × 倍率 秒だけ後ろへ / -2分 → 前へ
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. 行動ごとの時間コスト（ゲーム内の分）
--    企画書の初期案。プレイテストで調整するときはここだけ変える
-- ---------------------------------------------------------------------
create function public.action_cost(p_action text)
returns numeric
language sql immutable
as $$
  select case p_action
    when 'anonymous_post' then 1   -- 匿名投稿
    when 'search'         then 2   -- 情報検索（未実装）
    when 'analyze_post'   then 3   -- 投稿分析（未実装）
    when 'steal'          then 2   -- 時間強奪（未実装）
    else null
  end;
$$;


-- ---------------------------------------------------------------------
-- 2. 内部用：試合中で生存しているプレイヤーの行を「ロック」して取り出す
--    ロック = 処理が終わるまで、同じ行を他の処理が書き換えられない
--    （同時に2つの操作が来ても、時間が二重に減ったり増えたりしない）
-- ---------------------------------------------------------------------
create function public._lock_alive_clock(p_room_id uuid, p_user_id uuid)
returns public.player_clocks
language plpgsql security definer set search_path = ''
as $$
declare
  v_room  public.rooms%rowtype;
  v_clock public.player_clocks%rowtype;
begin
  select * into v_room from public.rooms where id = p_room_id;
  if not found or v_room.status <> 'playing' then
    raise exception '試合中ではありません';
  end if;
  if now() >= v_room.ends_at then
    raise exception '試合は終了しています';
  end if;

  select * into v_clock from public.player_clocks
  where room_id = p_room_id and user_id = p_user_id
  for update;

  if not found then
    raise exception 'このプレイヤーは試合に参加していません';
  end if;
  if now() >= v_clock.dies_at then
    raise exception '脱落しているプレイヤーです';
  end if;

  return v_clock;
end;
$$;

-- 内部用：残り時間（ゲーム内の分）を計算する
create function public._remaining_minutes(p_room_id uuid, p_dies_at timestamptz)
returns numeric
language sql stable security definer set search_path = ''
as $$
  select extract(epoch from (p_dies_at - now()))::numeric / r.seconds_per_game_minute
  from public.rooms r where r.id = p_room_id;
$$;

-- 内部用：時間を増減して履歴に記録する（呼び出し元で行をロック済みであること）
create function public._adjust_time(
  p_room_id uuid, p_user_id uuid, p_delta_minutes numeric, p_reason text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_spm int;
begin
  select seconds_per_game_minute into v_spm from public.rooms where id = p_room_id;

  update public.player_clocks
     set dies_at = dies_at + make_interval(secs => (p_delta_minutes * v_spm)::double precision)
   where room_id = p_room_id and user_id = p_user_id;

  insert into public.time_ledger (room_id, user_id, delta_game_minutes, reason)
  values (p_room_id, p_user_id, p_delta_minutes, p_reason);
end;
$$;

-- 内部用の関数は、アプリから直接呼べないようにする
revoke execute on function
  public._lock_alive_clock(uuid, uuid),
  public._remaining_minutes(uuid, timestamptz),
  public._adjust_time(uuid, uuid, numeric, text)
  from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 3. 投稿（匿名投稿に対応した新しい版に置き換える）
-- ---------------------------------------------------------------------
drop function public.create_post(uuid, text);

create function public.create_post(
  p_room_id uuid, p_body text, p_is_anonymous boolean default false
)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_room    public.rooms%rowtype;
  v_name    text;
  v_body    text := btrim(coalesce(p_body, ''));
  v_clock   public.player_clocks%rowtype;
  v_cost    numeric;
  v_post_id bigint;
begin
  select nickname into v_name from public.room_members
  where room_id = p_room_id and user_id = auth.uid();
  if v_name is null then
    raise exception 'このルームに参加していません';
  end if;

  if char_length(v_body) not between 1 and 140 then
    raise exception '投稿は1〜140文字にしてください';
  end if;

  select * into v_room from public.rooms where id = p_room_id;

  if v_room.status = 'finished' or (v_room.ends_at is not null and now() >= v_room.ends_at) then
    raise exception '試合は終了しています';
  end if;

  -- 連投防止：同じルームで1秒以内の連続投稿は拒否
  if exists (
    select 1 from public.post_authors pa
    join public.posts p on p.id = pa.post_id
    where pa.user_id = auth.uid() and p.room_id = p_room_id
      and p.created_at > now() - interval '1 second'
  ) then
    raise exception '連続投稿はできません';
  end if;

  if v_room.status = 'playing' then
    -- 生存チェック＋自分の時計をロック
    v_clock := public._lock_alive_clock(p_room_id, auth.uid());

    if p_is_anonymous then
      v_cost := public.action_cost('anonymous_post');
      -- 支払うと0以下になる場合は拒否（コストで自滅はできない：仮仕様）
      if public._remaining_minutes(p_room_id, v_clock.dies_at) <= v_cost then
        raise exception '時間が足りません（匿名投稿には%分必要です）', v_cost;
      end if;
      perform public._adjust_time(p_room_id, auth.uid(), -v_cost, 'anonymous_post');
    end if;
  elsif p_is_anonymous then
    raise exception '匿名投稿は試合中だけ使えます';
  end if;

  -- 匿名なら、投稿者の情報を posts には入れない（全員に配信されるため）
  insert into public.posts (room_id, author_id, display_name, is_anonymous, body)
  values (
    p_room_id,
    case when p_is_anonymous then null else auth.uid() end,
    case when p_is_anonymous then null else v_name end,
    p_is_anonymous,
    v_body
  )
  returning id into v_post_id;

  -- 投稿者の対応は、誰も読めない post_authors にだけ記録する
  insert into public.post_authors (post_id, user_id) values (v_post_id, auth.uid());

  return v_post_id;
end;
$$;


-- ---------------------------------------------------------------------
-- 4. 時間譲渡（企画書：時間譲渡 / 任意の時間を他人に渡す）
-- ---------------------------------------------------------------------
create function public.transfer_time(p_room_id uuid, p_to_user uuid, p_minutes int)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me    uuid := auth.uid();
  v_mine  public.player_clocks%rowtype;
begin
  if p_to_user = v_me then
    raise exception '自分には渡せません';
  end if;
  if p_minutes is null or p_minutes < 1 then
    raise exception '1分以上を指定してください';
  end if;

  -- 2人分の行を「ユーザーIDの小さい順」にロックする
  -- （AがBに、BがAに同時に渡したとき、お互いを待って止まる“デッドロック”を防ぐ）
  if v_me < p_to_user then
    v_mine := public._lock_alive_clock(p_room_id, v_me);
    perform public._lock_alive_clock(p_room_id, p_to_user);
  else
    perform public._lock_alive_clock(p_room_id, p_to_user);
    v_mine := public._lock_alive_clock(p_room_id, v_me);
  end if;

  -- 渡したあとに自分の時間が残らない場合は拒否（仮仕様）
  if public._remaining_minutes(p_room_id, v_mine.dies_at) <= p_minutes then
    raise exception '時間が足りません';
  end if;

  perform public._adjust_time(p_room_id, v_me, -p_minutes, 'transfer_out');
  perform public._adjust_time(p_room_id, p_to_user, p_minutes, 'transfer_in');
end;
$$;


revoke execute on function
  public.action_cost(text),
  public.create_post(uuid, text, boolean),
  public.transfer_time(uuid, uuid, int)
  from public, anon;

grant execute on function
  public.action_cost(text),
  public.create_post(uuid, text, boolean),
  public.transfer_time(uuid, uuid, int)
  to authenticated;

-- 自分の時間の履歴をリアルタイムで受け取れるようにする（RLSにより本人分だけ届く）
alter publication supabase_realtime add table public.time_ledger;
