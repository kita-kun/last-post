-- =====================================================================
-- LAST POST  MVP 初期データベース定義
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
-- 設計方針
--   1. アプリはテーブルを直接書き換えない。書き込みはすべて下の「関数」経由。
--   2. RLS（行レベルセキュリティ）で「読んでよい行」だけを見せる。
--   3. 時間は「脱落予定時刻（dies_at）」で管理し、毎秒の書き込みはしない。
--   4. 判定に使う時刻はすべてサーバーの now()。端末の時計は信用しない。
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. テーブル
-- ---------------------------------------------------------------------

-- プレイヤー情報（Supabase Auth のユーザー1人につき1行）
create table public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  nickname   text not null check (char_length(nickname) between 1 and 12
                                  and nickname = btrim(nickname)),
  created_at timestamptz not null default now()
);

-- ルーム（MVPでは 1ルーム = 1試合）
create table public.rooms (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique check (code ~ '^[0-9]{6}$'),
  host_id    uuid not null references public.profiles (id) on delete cascade,
  status     text not null default 'waiting'
             check (status in ('waiting', 'playing', 'finished')),
  -- ゲームの調整値（プレイテストで変えられるよう、ルームごとに保存）
  max_players              int not null default 8   check (max_players between 2 and 8),
  min_players              int not null default 2   check (min_players between 2 and 8),
  seconds_per_game_minute  int not null default 15  check (seconds_per_game_minute > 0),
  initial_game_minutes     int not null default 60  check (initial_game_minutes > 0),
  match_duration_seconds   int not null default 900 check (match_duration_seconds > 0),
  started_at timestamptz,
  ends_at    timestamptz,
  created_at timestamptz not null default now()
);

-- ルームの参加者（他の参加者からも見える情報だけを置く）
create table public.room_members (
  room_id   uuid not null references public.rooms (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  nickname  text not null,  -- 参加時点の名前を保存（表示用）
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

-- 各プレイヤーの残り時間（本人しか読めない）
--   残り時間(ゲーム分) = (dies_at - 現在時刻)秒 ÷ seconds_per_game_minute
create table public.player_clocks (
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  dies_at timestamptz not null,
  primary key (room_id, user_id)
);

-- 時間の増減履歴（強奪・譲渡などで使う。MVPでは構造だけ用意）
create table public.time_ledger (
  id                 bigint generated always as identity primary key,
  room_id            uuid not null references public.rooms (id) on delete cascade,
  user_id            uuid not null references public.profiles (id) on delete cascade,
  delta_game_minutes numeric not null,
  reason             text not null,
  created_at         timestamptz not null default now()
);

-- 投稿（同じルームの全員が読める）
--   匿名投稿では author_id / display_name を空にする（MVPではまだ使わない）
create table public.posts (
  id           bigint generated always as identity primary key,
  room_id      uuid not null references public.rooms (id) on delete cascade,
  author_id    uuid references public.profiles (id) on delete set null,
  display_name text,
  is_anonymous boolean not null default false,
  body         text not null check (char_length(body) between 1 and 140),
  created_at   timestamptz not null default now()
);

-- 投稿と投稿者の対応表（誰も直接は読めない。匿名投稿の投稿者を守るため）
create table public.post_authors (
  post_id bigint primary key references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade
);

create index posts_room_created_idx on public.posts (room_id, created_at);
create index room_members_user_idx  on public.room_members (user_id);
create index post_authors_user_idx  on public.post_authors (user_id);


-- ---------------------------------------------------------------------
-- 2. アクセス権限
--    まず全部取り上げてから、必要な「読み取り」だけを渡す
-- ---------------------------------------------------------------------

revoke all on public.profiles, public.rooms, public.room_members,
              public.player_clocks, public.time_ledger,
              public.posts, public.post_authors
  from anon, authenticated;

grant select on public.profiles, public.rooms, public.room_members,
                public.player_clocks, public.time_ledger, public.posts
  to authenticated;
-- post_authors には一切の権限を渡さない

alter table public.profiles      enable row level security;
alter table public.rooms         enable row level security;
alter table public.room_members  enable row level security;
alter table public.player_clocks enable row level security;
alter table public.time_ledger   enable row level security;
alter table public.posts         enable row level security;
alter table public.post_authors  enable row level security;


-- ---------------------------------------------------------------------
-- 3. 補助関数
-- ---------------------------------------------------------------------

-- 自分がそのルームの参加者か？（RLSの中で使う）
create function public.is_room_member(p_room_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.room_members
    where room_id = p_room_id and user_id = auth.uid()
  );
$$;

-- サーバーの現在時刻（端末の時計のずれを補正するために使う）
create function public.server_now()
returns timestamptz
language sql stable
as $$ select now(); $$;


-- ---------------------------------------------------------------------
-- 4. RLS ポリシー（どの行を読めるか）
-- ---------------------------------------------------------------------

-- ニックネームはログイン中のプレイヤーなら誰でも読める
create policy "profiles: read" on public.profiles
  for select to authenticated using (true);

-- ルーム・参加者・投稿は、参加しているルームのものだけ
create policy "rooms: members read" on public.rooms
  for select to authenticated using (public.is_room_member(id));

create policy "room_members: members read" on public.room_members
  for select to authenticated using (public.is_room_member(room_id));

create policy "posts: members read" on public.posts
  for select to authenticated using (public.is_room_member(room_id));

-- 残り時間と時間履歴は本人だけ
create policy "player_clocks: own" on public.player_clocks
  for select to authenticated using (user_id = auth.uid());

create policy "time_ledger: own" on public.time_ledger
  for select to authenticated using (user_id = auth.uid());

-- post_authors はポリシーなし ＝ アプリからは誰も読めない


-- ---------------------------------------------------------------------
-- 5. ゲーム処理の関数（アプリはこれだけを呼ぶ）
--    security definer = 関数の中だけ特別な権限で動く。
--    その代わり、関数の中で「誰が・何をしてよいか」を必ずチェックする。
-- ---------------------------------------------------------------------

-- ニックネーム登録・変更
create function public.set_nickname(p_nickname text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_nickname, ''));
begin
  if auth.uid() is null then
    raise exception 'ログインが必要です';
  end if;
  if char_length(v_name) not between 1 and 12 then
    raise exception 'ニックネームは1〜12文字にしてください';
  end if;

  insert into public.profiles (id, nickname) values (auth.uid(), v_name)
  on conflict (id) do update set nickname = excluded.nickname;
end;
$$;

-- ルーム作成（作成者は自動で参加）
create function public.create_room()
returns table (room_id uuid, room_code text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text;
  v_code text;
  v_id   uuid;
begin
  select nickname into v_name from public.profiles where id = auth.uid();
  if v_name is null then
    raise exception '先にニックネームを登録してください';
  end if;

  -- 重複しない6桁コードを作る
  loop
    v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from public.rooms r where r.code = v_code);
  end loop;

  insert into public.rooms (code, host_id) values (v_code, auth.uid())
  returning id into v_id;

  insert into public.room_members (room_id, user_id, nickname)
  values (v_id, auth.uid(), v_name);

  return query select v_id, v_code;
end;
$$;

-- ルーム参加（コード入力）
create function public.join_room(p_code text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_name  text;
  v_room  public.rooms%rowtype;
  v_count int;
begin
  select nickname into v_name from public.profiles where id = auth.uid();
  if v_name is null then
    raise exception '先にニックネームを登録してください';
  end if;

  -- for update：同時に何人も入ろうとしても、1人ずつ順番に処理する（9人目を防ぐ）
  select * into v_room from public.rooms
  where code = btrim(p_code) for update;

  if not found then
    raise exception 'ルームが見つかりません';
  end if;

  -- すでに参加済みなら、そのまま戻れる（アプリの再起動対策）
  if exists (select 1 from public.room_members
             where room_id = v_room.id and user_id = auth.uid()) then
    return v_room.id;
  end if;

  if v_room.status <> 'waiting' then
    raise exception 'このルームはすでに開始しています';
  end if;

  select count(*) into v_count from public.room_members where room_id = v_room.id;
  if v_count >= v_room.max_players then
    raise exception 'ルームが満員です';
  end if;

  insert into public.room_members (room_id, user_id, nickname)
  values (v_room.id, auth.uid(), v_name);

  return v_room.id;
end;
$$;

-- 試合開始（ホストのみ）
create function public.start_match(p_room_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_room  public.rooms%rowtype;
  v_count int;
  v_now   timestamptz := now();
begin
  select * into v_room from public.rooms where id = p_room_id for update;

  if not found or v_room.host_id <> auth.uid() then
    raise exception 'ホストだけが開始できます';
  end if;
  if v_room.status <> 'waiting' then
    raise exception 'すでに開始しています';
  end if;

  select count(*) into v_count from public.room_members where room_id = p_room_id;
  if v_count < v_room.min_players then
    raise exception '開始には%人以上が必要です', v_room.min_players;
  end if;

  update public.rooms
     set status = 'playing',
         started_at = v_now,
         ends_at = v_now + make_interval(secs => v_room.match_duration_seconds)
   where id = p_room_id;

  -- 全員に初期時間を配る（dies_at = 開始時刻 + 初期時間 × 倍率）
  insert into public.player_clocks (room_id, user_id, dies_at)
  select p_room_id, m.user_id,
         v_now + make_interval(secs => v_room.initial_game_minutes
                                       * v_room.seconds_per_game_minute)
  from public.room_members m
  where m.room_id = p_room_id;
end;
$$;

-- 通常投稿
create function public.create_post(p_room_id uuid, p_body text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_room    public.rooms%rowtype;
  v_name    text;
  v_body    text := btrim(coalesce(p_body, ''));
  v_dies_at timestamptz;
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

  if v_room.status = 'playing' then
    select dies_at into v_dies_at from public.player_clocks
    where room_id = p_room_id and user_id = auth.uid();
    if v_dies_at is null or now() >= v_dies_at then
      raise exception '残り時間がありません（脱落しています）';
    end if;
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

  insert into public.posts (room_id, author_id, display_name, is_anonymous, body)
  values (p_room_id, auth.uid(), v_name, false, v_body)
  returning id into v_post_id;

  insert into public.post_authors (post_id, user_id) values (v_post_id, auth.uid());

  return v_post_id;
end;
$$;

-- 関数を呼べるのはログイン中のユーザーだけ
revoke execute on function
  public.is_room_member(uuid), public.server_now(), public.set_nickname(text),
  public.create_room(), public.join_room(text), public.start_match(uuid),
  public.create_post(uuid, text)
  from public, anon;

grant execute on function
  public.is_room_member(uuid), public.server_now(), public.set_nickname(text),
  public.create_room(), public.join_room(text), public.start_match(uuid),
  public.create_post(uuid, text)
  to authenticated;


-- ---------------------------------------------------------------------
-- 6. リアルタイム配信の対象
--    配信されても、RLSで「読める人」にしか届かない
-- ---------------------------------------------------------------------
alter publication supabase_realtime
  add table public.posts, public.room_members, public.rooms, public.player_clocks;
