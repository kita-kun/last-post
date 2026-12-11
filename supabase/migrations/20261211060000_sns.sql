-- =====================================================================
-- LAST POST  SNS機能（いいね・コメント・反論・拡散・通報・ブロック）
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
--   いいね   1投稿に1人1回（もう一度で取り消し）。自分の投稿は不可。無料
--   コメント 140文字。匿名にもできる（匿名は1分・試合中のみ）
--   反論     「反論」の印つきコメント。反論の数は投稿ごとに数える
--   拡散     他人の投稿をフィードの最新位置にもう一度流す。1投稿1人1回。1分・試合中のみ
--   通報     1投稿1人1回。生存者の過半数が通報すると全員の画面で非表示
--   ブロック 特定プレイヤーの投稿を自分の画面でだけ非表示（アプリ側で隠す）
--
-- いいね数・拡散数と「投稿の真偽」は別々に扱う（嘘でも拡散されうる）
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. 投稿に集計の列を追加（関数の中でだけ更新する。更新はリアルタイムで全員に届く）
-- ---------------------------------------------------------------------
alter table public.posts
  add column like_count     int not null default 0,
  add column comment_count  int not null default 0,
  add column rebuttal_count int not null default 0,
  add column repost_count   int not null default 0,
  add column hidden         boolean not null default false;


-- ---------------------------------------------------------------------
-- 2. テーブル
-- ---------------------------------------------------------------------

-- いいね（同じルームの参加者なら読める＝自分がいいね済みかどうかも分かる）
create table public.post_likes (
  post_id    bigint not null references public.posts (id) on delete cascade,
  room_id    uuid not null references public.rooms (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

-- コメント・反論（匿名なら author_id / display_name は空）
create table public.comments (
  id           bigint generated always as identity primary key,
  post_id      bigint not null references public.posts (id) on delete cascade,
  room_id      uuid not null references public.rooms (id) on delete cascade,
  author_id    uuid references public.profiles (id) on delete set null,
  display_name text,
  is_anonymous boolean not null default false,
  is_rebuttal  boolean not null default false,
  body         text not null check (char_length(body) between 1 and 140),
  created_at   timestamptz not null default now()
);

-- コメントの投稿者（誰も読めない。匿名コメントの投稿者を守る）
create table public.comment_authors (
  comment_id bigint primary key references public.comments (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade
);

-- 拡散（フィードに「〇〇が拡散」として流れる）
create table public.reposts (
  id         bigint generated always as identity primary key,
  post_id    bigint not null references public.posts (id) on delete cascade,
  room_id    uuid not null references public.rooms (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  nickname   text not null,
  created_at timestamptz not null default now(),
  unique (post_id, user_id)
);

-- 通報（本人の分だけ読める。運営の確認用に記録を残す）
create table public.post_reports (
  post_id    bigint not null references public.posts (id) on delete cascade,
  room_id    uuid not null references public.rooms (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  reason     text not null check (reason in ('inappropriate', 'other')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

-- 非表示にした投稿の元の文（誰も読めない。運営の確認用）
create table public.hidden_post_archive (
  post_id       bigint primary key references public.posts (id) on delete cascade,
  original_body text not null,
  hidden_at     timestamptz not null default now()
);

-- ブロック（本人の分だけ読める。ルームをまたいで有効）
create table public.blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id)
);

create index comments_post_idx on public.comments (post_id, id);
create index reposts_room_idx on public.reposts (room_id, id);
create index post_likes_room_user_idx on public.post_likes (room_id, user_id);

revoke all on public.post_likes, public.comments, public.comment_authors, public.reposts,
              public.post_reports, public.hidden_post_archive, public.blocks
  from anon, authenticated;
grant select on public.post_likes, public.comments, public.reposts, public.post_reports, public.blocks
  to authenticated;

alter table public.post_likes          enable row level security;
alter table public.comments            enable row level security;
alter table public.comment_authors     enable row level security;
alter table public.reposts             enable row level security;
alter table public.post_reports        enable row level security;
alter table public.hidden_post_archive enable row level security;
alter table public.blocks              enable row level security;

create policy "post_likes: members read" on public.post_likes
  for select to authenticated using (public.is_room_member(room_id));
create policy "comments: members read" on public.comments
  for select to authenticated using (public.is_room_member(room_id));
create policy "reposts: members read" on public.reposts
  for select to authenticated using (public.is_room_member(room_id));
create policy "post_reports: own" on public.post_reports
  for select to authenticated using (user_id = auth.uid());
create policy "blocks: own" on public.blocks
  for select to authenticated using (blocker_id = auth.uid());

alter publication supabase_realtime add table public.comments, public.reposts;


-- ---------------------------------------------------------------------
-- 3. 内部用：SNSの操作をしてよいか（参加者・試合終了前・試合中なら生存）
--    投稿を返す（投稿が存在しなければエラー）
-- ---------------------------------------------------------------------
create function public._sns_check(p_post_id bigint)
returns public.posts
language plpgsql security definer set search_path = ''
as $$
declare
  v_post public.posts%rowtype;
  v_room public.rooms%rowtype;
begin
  select * into v_post from public.posts where id = p_post_id;
  if not found or not public.is_room_member(v_post.room_id) then
    raise exception '投稿が見つかりません';
  end if;

  select * into v_room from public.rooms where id = v_post.room_id;
  if v_room.status = 'finished' or (v_room.ends_at is not null and now() >= v_room.ends_at) then
    raise exception '試合は終了しています';
  end if;
  if v_room.status = 'playing' and not exists (
    select 1 from public.player_clocks
    where room_id = v_room.id and user_id = auth.uid() and dies_at > now()
  ) then
    raise exception '残り時間がありません（脱落しています）';
  end if;

  return v_post;
end;
$$;

-- 内部用：投稿者かどうか
create function public._is_post_author(p_post_id bigint, p_user uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.post_authors where post_id = p_post_id and user_id = p_user);
$$;

-- 内部用：コストを支払う（試合中のみ。払うと0以下なら拒否）
create function public._pay_cost(p_room_id uuid, p_action text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_clock public.player_clocks%rowtype;
  v_cost  numeric := public.action_cost(p_action);
begin
  v_clock := public._lock_alive_clock(p_room_id, auth.uid());
  if public._remaining_minutes(p_room_id, v_clock.dies_at) <= v_cost then
    raise exception '時間が足りません（%分必要です）', v_cost;
  end if;
  perform public._adjust_time(p_room_id, auth.uid(), -v_cost, p_action);
end;
$$;

revoke execute on function
  public._sns_check(bigint), public._is_post_author(bigint, uuid), public._pay_cost(uuid, text)
  from public, anon, authenticated;

-- 拡散・匿名コメントのコスト
create or replace function public.action_cost(p_action text)
returns numeric
language sql immutable
as $$
  select case p_action
    when 'anonymous_post'     then 1
    when 'anonymous_comment'  then 1
    when 'repost'             then 1
    when 'search'             then 2   -- 情報検索（未実装）
    when 'analyze_post'       then 3   -- 投稿分析（未実装）
    when 'steal'              then 2
    when 'ability_hacker'     then 3
    when 'ability_detective'  then 3
    when 'ability_influencer' then 1
    when 'ability_trickster'  then 2
    else null
  end;
$$;


-- ---------------------------------------------------------------------
-- 4. いいね（押すたびに付ける／外す）
-- ---------------------------------------------------------------------
create function public.toggle_like(p_post_id bigint)
returns boolean   -- true = いいねした / false = 取り消した
language plpgsql security definer set search_path = ''
as $$
declare
  v_post public.posts%rowtype;
begin
  v_post := public._sns_check(p_post_id);
  if public._is_post_author(p_post_id, auth.uid()) then
    raise exception '自分の投稿にはいいねできません';
  end if;

  -- 投稿の行をロックして、数の更新が同時に起きても正しく数える
  perform 1 from public.posts where id = p_post_id for update;

  if exists (select 1 from public.post_likes where post_id = p_post_id and user_id = auth.uid()) then
    delete from public.post_likes where post_id = p_post_id and user_id = auth.uid();
    update public.posts set like_count = like_count - 1 where id = p_post_id;
    return false;
  end if;

  insert into public.post_likes (post_id, room_id, user_id) values (p_post_id, v_post.room_id, auth.uid());
  update public.posts set like_count = like_count + 1 where id = p_post_id;
  return true;
end;
$$;


-- ---------------------------------------------------------------------
-- 5. コメント・反論
-- ---------------------------------------------------------------------
create function public.create_comment(
  p_post_id bigint, p_body text, p_is_anonymous boolean default false, p_is_rebuttal boolean default false
)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_post public.posts%rowtype;
  v_room public.rooms%rowtype;
  v_body text := btrim(coalesce(p_body, ''));
  v_name text;
  v_id   bigint;
begin
  v_post := public._sns_check(p_post_id);

  if char_length(v_body) not between 1 and 140 then
    raise exception 'コメントは1〜140文字にしてください';
  end if;

  -- 連投防止：1秒以内の連続コメントは拒否
  if exists (
    select 1 from public.comment_authors ca join public.comments c on c.id = ca.comment_id
    where ca.user_id = auth.uid() and c.room_id = v_post.room_id
      and c.created_at > now() - interval '1 second'
  ) then
    raise exception '連続でコメントはできません';
  end if;

  if p_is_anonymous then
    select * into v_room from public.rooms where id = v_post.room_id;
    if v_room.status <> 'playing' then
      raise exception '匿名コメントは試合中だけ使えます';
    end if;
    perform public._pay_cost(v_post.room_id, 'anonymous_comment');
  end if;

  select nickname into v_name from public.room_members
  where room_id = v_post.room_id and user_id = auth.uid();

  insert into public.comments (post_id, room_id, author_id, display_name, is_anonymous, is_rebuttal, body)
  values (
    p_post_id, v_post.room_id,
    case when p_is_anonymous then null else auth.uid() end,
    case when p_is_anonymous then null else v_name end,
    p_is_anonymous, p_is_rebuttal, v_body
  )
  returning id into v_id;

  insert into public.comment_authors (comment_id, user_id) values (v_id, auth.uid());

  update public.posts
     set comment_count = comment_count + 1,
         rebuttal_count = rebuttal_count + case when p_is_rebuttal then 1 else 0 end
   where id = p_post_id;

  return v_id;
end;
$$;


-- ---------------------------------------------------------------------
-- 6. 拡散
-- ---------------------------------------------------------------------
create function public.repost(p_post_id bigint)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_post public.posts%rowtype;
  v_room public.rooms%rowtype;
  v_name text;
begin
  v_post := public._sns_check(p_post_id);

  select * into v_room from public.rooms where id = v_post.room_id;
  if v_room.status <> 'playing' then
    raise exception '拡散は試合中だけ使えます';
  end if;
  if public._is_post_author(p_post_id, auth.uid()) then
    raise exception '自分の投稿は拡散できません';
  end if;
  if v_post.hidden then
    raise exception '非表示の投稿は拡散できません';
  end if;
  if exists (select 1 from public.reposts where post_id = p_post_id and user_id = auth.uid()) then
    raise exception 'この投稿はすでに拡散しています';
  end if;

  perform public._pay_cost(v_post.room_id, 'repost');

  select nickname into v_name from public.room_members
  where room_id = v_post.room_id and user_id = auth.uid();

  insert into public.reposts (post_id, room_id, user_id, nickname)
  values (p_post_id, v_post.room_id, auth.uid(), v_name);

  update public.posts set repost_count = repost_count + 1 where id = p_post_id;
end;
$$;


-- ---------------------------------------------------------------------
-- 7. 通報（生存者の過半数で非表示）
-- ---------------------------------------------------------------------
create function public.report_post(p_post_id bigint, p_reason text)
returns boolean   -- true = この通報で非表示になった
language plpgsql security definer set search_path = ''
as $$
declare
  v_post    public.posts%rowtype;
  v_room    public.rooms%rowtype;
  v_reports int;
  v_alive   int;
begin
  -- 通報は脱落後・試合後でもできる（不適切な内容への対策のため）
  select * into v_post from public.posts where id = p_post_id for update;
  if not found or not public.is_room_member(v_post.room_id) then
    raise exception '投稿が見つかりません';
  end if;
  if p_reason not in ('inappropriate', 'other') then
    raise exception '通報の理由を選んでください';
  end if;
  if public._is_post_author(p_post_id, auth.uid()) then
    raise exception '自分の投稿は通報できません';
  end if;
  if exists (select 1 from public.post_reports where post_id = p_post_id and user_id = auth.uid()) then
    raise exception 'この投稿はすでに通報しています';
  end if;

  insert into public.post_reports (post_id, room_id, user_id, reason)
  values (p_post_id, v_post.room_id, auth.uid(), p_reason);

  if v_post.hidden then
    return false;
  end if;

  select count(*) into v_reports from public.post_reports where post_id = p_post_id;

  -- 生存者の数（試合前は参加者の数）
  select * into v_room from public.rooms where id = v_post.room_id;
  if v_room.status = 'waiting' then
    select count(*) into v_alive from public.room_members where room_id = v_room.id;
  else
    select count(*) into v_alive from public.player_clocks where room_id = v_room.id and dies_at > now();
  end if;

  -- 過半数 = 半分より多い
  if v_reports > v_alive / 2.0 then
    insert into public.hidden_post_archive (post_id, original_body) values (p_post_id, v_post.body);
    update public.posts set hidden = true, body = '（通報により非表示）' where id = p_post_id;
    return true;
  end if;
  return false;
end;
$$;


-- ---------------------------------------------------------------------
-- 8. ブロック（付ける／外す）
-- ---------------------------------------------------------------------
create function public.set_block(p_target uuid, p_blocked boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'ログインが必要です';
  end if;
  if p_target = auth.uid() then
    raise exception '自分はブロックできません';
  end if;
  if p_blocked then
    insert into public.blocks (blocker_id, blocked_id) values (auth.uid(), p_target)
    on conflict do nothing;
  else
    delete from public.blocks where blocker_id = auth.uid() and blocked_id = p_target;
  end if;
end;
$$;


revoke execute on function
  public.toggle_like(bigint),
  public.create_comment(bigint, text, boolean, boolean),
  public.repost(bigint),
  public.report_post(bigint, text),
  public.set_block(uuid, boolean)
  from public, anon;

grant execute on function
  public.toggle_like(bigint),
  public.create_comment(bigint, text, boolean, boolean),
  public.repost(bigint),
  public.report_post(bigint, text),
  public.set_block(uuid, boolean)
  to authenticated;
