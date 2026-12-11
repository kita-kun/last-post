-- =====================================================================
-- LAST POST  LAST POSTイベント（試合終了60秒前の、最後の投稿権）
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
--   いつ  ：試合終了の60秒前から終了まで
--   誰が  ：全員（脱落者も）。1人1回。名前つき
--   内容  ：最後の一言（140文字）＋ 次の4つから1つ
--     reveal  秘密を公開   自分の秘密カードを1枚添付（無料）
--     expose  嘘を暴露     秘密カード付き・未分析の投稿を無料で分析。偽物なら投稿者 信用度-15・時間-5分
--     entrust 時間を託す   生存者：自分の時間を1〜10分 / 脱落者：「遺言」として5分を贈る
--     attack  最後の攻撃   生存者：3分払って相手-6分 / 脱落者：無料で相手-3分
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. テーブルと列
-- ---------------------------------------------------------------------
alter table public.posts
  add column is_last_post   boolean not null default false,
  add column last_post_note text;   -- 何をしたかの公開説明（例：「ボブに5分を託した」）

-- 1人1回の記録（公開情報）
create table public.last_posts (
  room_id    uuid not null references public.rooms (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  action     text not null check (action in ('reveal', 'expose', 'entrust', 'attack')),
  post_id    bigint references public.posts (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

revoke all on public.last_posts from anon, authenticated;
grant select on public.last_posts to authenticated;
alter table public.last_posts enable row level security;
create policy "last_posts: members read" on public.last_posts
  for select to authenticated using (public.is_room_member(room_id));


-- ---------------------------------------------------------------------
-- 2. LAST POST を投稿する
-- ---------------------------------------------------------------------
create function public.create_last_post(
  p_room_id     uuid,
  p_body        text,
  p_action      text,
  p_target_user uuid   default null,   -- entrust / attack の相手
  p_target_post bigint default null,   -- expose する投稿
  p_secret_id   bigint default null,   -- reveal する秘密カード
  p_minutes     int    default null    -- entrust（生存者）で渡す分
)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  -- 調整値
  c_window_sec    constant int := 60;  -- 試合終了の何秒前から使えるか
  c_expose_damage constant int := 5;
  c_will_minutes  constant int := 5;
  c_attack_cost   constant int := 3;
  c_attack_alive  constant int := 6;
  c_attack_dead   constant int := 3;

  v_me      uuid := auth.uid();
  v_room    public.rooms%rowtype;
  v_name    text;
  v_tname   text;
  v_body    text := btrim(coalesce(p_body, ''));
  v_alive   boolean;
  v_mine    public.player_clocks%rowtype;
  v_post    public.posts%rowtype;
  v_truth   text;
  v_content text;
  v_note    text;
  v_post_id bigint;
begin
  select nickname into v_name from public.room_members where room_id = p_room_id and user_id = v_me;
  if v_name is null then
    raise exception 'このルームに参加していません';
  end if;

  select * into v_room from public.rooms where id = p_room_id;
  if v_room.status <> 'playing' or now() >= v_room.ends_at then
    raise exception '試合は終了しています';
  end if;
  if now() < v_room.ends_at - make_interval(secs => c_window_sec) then
    raise exception 'LAST POSTは試合終了の%秒前から使えます', c_window_sec;
  end if;
  if exists (select 1 from public.last_posts where room_id = p_room_id and user_id = v_me) then
    raise exception 'LAST POSTはすでに使いました';
  end if;
  if char_length(v_body) not between 1 and 140 then
    raise exception '最後の一言は1〜140文字にしてください';
  end if;

  v_alive := exists (select 1 from public.player_clocks where room_id = p_room_id and user_id = v_me and dies_at > now());

  -- 相手が必要な行動：相手は生存している参加者で、自分以外
  if p_action in ('entrust', 'attack') then
    if p_target_user is null or p_target_user = v_me then
      raise exception '相手を選んでください';
    end if;
    select nickname into v_tname from public.room_members where room_id = p_room_id and user_id = p_target_user;
    -- 2人分（自分が生存していれば自分も）をユーザーIDの小さい順にロック。相手の生存チェックも兼ねる
    if v_alive and v_me < p_target_user then
      v_mine := public._lock_alive_clock(p_room_id, v_me);
      perform public._lock_alive_clock(p_room_id, p_target_user);
    elsif v_alive then
      perform public._lock_alive_clock(p_room_id, p_target_user);
      v_mine := public._lock_alive_clock(p_room_id, v_me);
    else
      perform public._lock_alive_clock(p_room_id, p_target_user);
    end if;
  end if;

  if p_action = 'reveal' then
    select content into v_content from public.player_secrets
    where id = p_secret_id and room_id = p_room_id and owner_id = v_me;
    if v_content is null then
      raise exception '公開する秘密情報を選んでください';
    end if;
    v_note := '秘密を公開';

  elsif p_action = 'expose' then
    select * into v_post from public.posts where id = p_target_post and room_id = p_room_id for update;
    if not found or v_post.attached_secret_id is null or v_post.verdict is not null then
      raise exception '秘密情報が添付された、まだ分析されていない投稿を選んでください';
    end if;
    select truth into v_truth from public.secret_truths where secret_id = v_post.attached_secret_id;
    update public.posts set verdict = v_truth where id = v_post.id;
    if v_truth = 'false' and not v_post.is_anonymous and v_post.author_id is not null then
      perform public._rep_change(p_room_id, v_post.author_id, -15, 0);
      -- 投稿者が生存していれば時間も減らす
      if exists (select 1 from public.player_clocks where room_id = p_room_id and user_id = v_post.author_id and dies_at > now()) then
        perform 1 from public.player_clocks where room_id = p_room_id and user_id = v_post.author_id for update;
        perform public._adjust_time(p_room_id, v_post.author_id, -c_expose_damage, 'last_exposed');
        insert into public.player_notices (room_id, user_id, kind, message)
        values (p_room_id, v_post.author_id, 'last_exposed',
                format('%s のLAST POSTで嘘が暴露され、%s分失った', v_name, c_expose_damage));
      end if;
    end if;
    v_note := format('「%s」を暴露 → %s', left(v_post.body, 20),
                     case v_truth when 'true' then '本物だった' when 'old' then '古い情報だった' else '偽物だった' end);

  elsif p_action = 'entrust' then
    if v_alive then
      if p_minutes is null or p_minutes not between 1 and 10 then
        raise exception '託す時間は1〜10分にしてください';
      end if;
      if public._remaining_minutes(p_room_id, v_mine.dies_at) <= p_minutes then
        raise exception '時間が足りません';
      end if;
      perform public._adjust_time(p_room_id, v_me, -p_minutes, 'last_entrust_out');
      perform public._adjust_time(p_room_id, p_target_user, p_minutes, 'last_entrust_in');
      v_note := format('%s に%s分を託した', v_tname, p_minutes);
    else
      perform public._adjust_time(p_room_id, p_target_user, c_will_minutes, 'last_will');
      v_note := format('遺言：%s に%s分を贈った', v_tname, c_will_minutes);
    end if;
    insert into public.player_notices (room_id, user_id, kind, message)
    values (p_room_id, p_target_user, 'last_entrust',
            case when v_alive then format('%s から%s分を託された', v_name, p_minutes)
                 else format('%s の遺言で%s分を受け取った', v_name, c_will_minutes) end);

  elsif p_action = 'attack' then
    if v_alive then
      if public._remaining_minutes(p_room_id, v_mine.dies_at) <= c_attack_cost then
        raise exception '時間が足りません（最後の攻撃には%分必要です）', c_attack_cost;
      end if;
      perform public._adjust_time(p_room_id, v_me, -c_attack_cost, 'last_attack_cost');
      perform public._adjust_time(p_room_id, p_target_user, -c_attack_alive, 'last_attacked');
      v_note := format('%s に最後の攻撃（-%s分）', v_tname, c_attack_alive);
    else
      perform public._adjust_time(p_room_id, p_target_user, -c_attack_dead, 'last_attacked');
      v_note := format('脱落者の最後の攻撃：%s に-%s分', v_tname, c_attack_dead);
    end if;
    insert into public.player_notices (room_id, user_id, kind, message)
    values (p_room_id, p_target_user, 'last_attack',
            format('%s の最後の攻撃で%s分失った', v_name, case when v_alive then c_attack_alive else c_attack_dead end));

  else
    raise exception '行動を選んでください';
  end if;

  insert into public.posts
    (room_id, author_id, display_name, is_anonymous, body, attached_secret_id, attached_content, is_last_post, last_post_note)
  values
    (p_room_id, v_me, v_name, false, v_body,
     case when p_action = 'reveal' then p_secret_id end, v_content, true, v_note)
  returning id into v_post_id;

  insert into public.post_authors (post_id, user_id) values (v_post_id, v_me);
  insert into public.last_posts (room_id, user_id, action, post_id) values (p_room_id, v_me, p_action, v_post_id);

  return v_post_id;
end;
$$;

revoke execute on function public.create_last_post(uuid, text, text, uuid, bigint, bigint, int) from public, anon;
grant execute on function public.create_last_post(uuid, text, text, uuid, bigint, bigint, int) to authenticated;
