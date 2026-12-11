-- =====================================================================
-- LAST POST  NPC対戦（ルールベース）
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
--   ・NPC専用のユーザーを7人分作る（このSQLで1回だけ）
--   ・試合前に、ホストが「NPCを追加」で1〜7人をルームに入れる
--   ・試合中、ホストのアプリが数秒ごとに npc_tick を呼ぶ（＝NPCを動かす合図）
--     何をするかはサーバーが決め、NPCは人間と同じサーバー関数で行動する
--   ・NPCが入った試合はレートの対象外（rooms.has_npc で区別）
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. NPC専用のユーザー（ログインはできない。データベース上の存在だけ）
-- ---------------------------------------------------------------------
insert into auth.users (id, aud, role, created_at, updated_at)
select v.id::uuid, 'authenticated', 'authenticated', now(), now()
from (values
  ('aaaaaaaa-0000-4000-8000-000000000001'), ('aaaaaaaa-0000-4000-8000-000000000002'),
  ('aaaaaaaa-0000-4000-8000-000000000003'), ('aaaaaaaa-0000-4000-8000-000000000004'),
  ('aaaaaaaa-0000-4000-8000-000000000005'), ('aaaaaaaa-0000-4000-8000-000000000006'),
  ('aaaaaaaa-0000-4000-8000-000000000007')
) as v(id)
on conflict (id) do nothing;

create table public.npc_bots (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  name    text not null
);

insert into public.profiles (id, nickname) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'NPC・ミナト'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'NPC・カグラ'),
  ('aaaaaaaa-0000-4000-8000-000000000003', 'NPC・シオン'),
  ('aaaaaaaa-0000-4000-8000-000000000004', 'NPC・ユキ'),
  ('aaaaaaaa-0000-4000-8000-000000000005', 'NPC・レン'),
  ('aaaaaaaa-0000-4000-8000-000000000006', 'NPC・ハル'),
  ('aaaaaaaa-0000-4000-8000-000000000007', 'NPC・アオイ')
on conflict (id) do nothing;

insert into public.npc_bots (user_id, name)
select id, nickname from public.profiles where id::text like 'aaaaaaaa-0000-4000-8000-%'
on conflict do nothing;

revoke all on public.npc_bots from anon, authenticated;
grant select on public.npc_bots to authenticated;
alter table public.npc_bots enable row level security;
create policy "npc_bots: read" on public.npc_bots for select to authenticated using (true);

-- NPCが入っているルームか（レート対象外の判定に使う）
alter table public.rooms add column has_npc boolean not null default false;

-- NPCごとの「次に行動してよい時刻」
create table public.npc_state (
  room_id        uuid not null references public.rooms (id) on delete cascade,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  next_action_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
revoke all on public.npc_state from anon, authenticated;
alter table public.npc_state enable row level security;


-- ---------------------------------------------------------------------
-- 2. NPCの追加・削除（ホストのみ・試合前のみ）
-- ---------------------------------------------------------------------
create function public.add_npc(p_room_id uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_room  public.rooms%rowtype;
  v_count int;
  v_bot   public.npc_bots%rowtype;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.host_id <> auth.uid() then
    raise exception 'ホストだけがNPCを追加できます';
  end if;
  if v_room.status <> 'waiting' then
    raise exception '試合開始前だけ追加できます';
  end if;
  select count(*) into v_count from public.room_members where room_id = p_room_id;
  if v_count >= v_room.max_players then
    raise exception 'ルームが満員です';
  end if;

  select * into v_bot from public.npc_bots b
  where not exists (select 1 from public.room_members m where m.room_id = p_room_id and m.user_id = b.user_id)
  order by random() limit 1;
  if not found then
    raise exception '追加できるNPCがいません';
  end if;

  insert into public.room_members (room_id, user_id, nickname) values (p_room_id, v_bot.user_id, v_bot.name);
  update public.rooms set has_npc = true where id = p_room_id;
  return v_bot.name;
end;
$$;

create function public.remove_npc(p_room_id uuid, p_bot uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_room public.rooms%rowtype;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or v_room.host_id <> auth.uid() or v_room.status <> 'waiting' then
    raise exception 'ホストが試合開始前にだけ外せます';
  end if;
  if not exists (select 1 from public.npc_bots where user_id = p_bot) then
    raise exception 'NPCではありません';
  end if;
  delete from public.room_members where room_id = p_room_id and user_id = p_bot;
  update public.rooms set has_npc = exists (
    select 1 from public.room_members m join public.npc_bots b on b.user_id = m.user_id where m.room_id = p_room_id
  ) where id = p_room_id;
end;
$$;


-- ---------------------------------------------------------------------
-- 3. NPCの頭脳（ルールベース）
--    1人のNPCに1つ行動させる。行動は人間と同じ公開関数を「NPCとして」呼ぶ
-- ---------------------------------------------------------------------

-- 能力の表示名 → 内部名（秘密カードの文から推理するため）
create function public._ability_key(p_label text)
returns text
language sql immutable
as $$
  select case
    when p_label like '%「ハッカー」%' then 'hacker'
    when p_label like '%「探偵」%' then 'detective'
    when p_label like '%「インフルエンサー」%' then 'influencer'
    when p_label like '%「トリックスター」%' then 'trickster'
  end;
$$;

create function public._npc_act(p_room_id uuid, p_bot uuid, p_last_window boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_alive   boolean;
  v_roll    float := random();
  v_other   uuid;
  v_oname   text;
  v_post    bigint;
  v_card    public.player_secrets%rowtype;
  v_ability text;
  v_lines   text[];
begin
  v_alive := exists (select 1 from public.player_clocks where room_id = p_room_id and user_id = p_bot and dies_at > now());

  -- 自分以外のランダムな生存者
  select c.user_id, m.nickname into v_other, v_oname
  from public.player_clocks c join public.room_members m on m.room_id = c.room_id and m.user_id = c.user_id
  where c.room_id = p_room_id and c.user_id <> p_bot and c.dies_at > now()
  order by random() limit 1;

  -- LAST POSTの時間帯：まだ使っていなければ必ず使う
  if p_last_window and not exists (select 1 from public.last_posts where room_id = p_room_id and user_id = p_bot) then
    if v_other is not null then
      if v_alive and random() < 0.5 then
        perform public.create_last_post(p_room_id, '最後に一言だけ。' || v_oname || '、覚えておけ。', 'attack', v_other);
      elsif random() < 0.5 then
        perform public.create_last_post(p_room_id, v_oname || '、あとは任せた。', 'entrust', v_other, null, null, 2);
      else
        perform public.create_last_post(p_room_id, '道連れだ、' || v_oname || '。', 'attack', v_other);
      end if;
    end if;
    return;
  end if;

  if not v_alive then
    return;
  end if;

  if v_roll < 0.35 then
    -- 投稿（2割は匿名）
    v_lines := array[
      '誰か怪しい人いる？',
      coalesce(v_oname, '誰か') || 'の動きが気になる',
      coalesce(v_oname, '誰か') || 'は信用できない気がする',
      'みんな時間に余裕ある？',
      '秘密情報の交換しない？',
      '今のところ平和だね',
      coalesce(v_oname, '誰か') || 'に時間を奪われたかも'
    ];
    perform public.create_post(p_room_id, v_lines[1 + floor(random() * array_length(v_lines, 1))::int], random() < 0.2);

  elsif v_roll < 0.55 then
    -- いいね（自分以外の最近の投稿）
    select p.id into v_post from public.posts p
    where p.room_id = p_room_id and not p.hidden
      and not exists (select 1 from public.post_authors a where a.post_id = p.id and a.user_id = p_bot)
      and not exists (select 1 from public.post_likes l where l.post_id = p.id and l.user_id = p_bot)
    order by p.id desc limit 5;
    if v_post is not null then
      perform public.toggle_like(v_post);
    end if;

  elsif v_roll < 0.65 then
    -- 反論
    select p.id into v_post from public.posts p
    where p.room_id = p_room_id and not p.hidden
      and not exists (select 1 from public.post_authors a where a.post_id = p.id and a.user_id = p_bot)
    order by random() limit 1;
    if v_post is not null then
      perform public.create_comment(v_post, 'それは本当？', false, true);
    end if;

  elsif v_roll < 0.78 then
    -- 時間強奪：手がかりのカードに書かれた能力を信じて推理する
    select s.* into v_card from public.player_secrets s
    where s.room_id = p_room_id and s.owner_id = p_bot and s.kind = 'ability'
      and not exists (select 1 from public.steal_attempts t where t.room_id = p_room_id and t.attacker_id = p_bot and t.target_id = s.subject_user_id)
    order by random() limit 1;
    if v_card.id is not null then
      perform public.steal_time(p_room_id, v_card.subject_user_id, public._ability_key(v_card.content));
    end if;

  elsif v_roll < 0.90 then
    -- 能力の使用（能力ごとのルール）
    select ability into v_ability from public.player_roles where room_id = p_room_id and user_id = p_bot;
    if v_ability = 'hacker' then
      select id into v_post from public.posts where room_id = p_room_id and is_anonymous order by random() limit 1;
      if v_post is not null then perform public.use_ability(p_room_id, null, v_post); end if;
    elsif v_ability = 'detective' and v_other is not null then
      perform public.use_ability(p_room_id, v_other);
    elsif v_ability = 'influencer' then
      select p.id into v_post from public.posts p join public.post_authors a on a.post_id = p.id
      where p.room_id = p_room_id and a.user_id = p_bot order by p.id desc limit 1;
      if v_post is not null then perform public.use_ability(p_room_id, null, v_post); end if;
    elsif v_ability = 'trickster' and v_other is not null then
      perform public.use_ability(p_room_id, v_other, null,
        (array['hacker', 'detective', 'influencer', 'trickster'])[1 + floor(random() * 4)::int]);
    end if;

  elsif v_other is not null then
    -- 情報検索
    perform public.search_info(p_room_id, v_other);
  end if;
end;
$$;

revoke execute on function public._npc_act(uuid, uuid, boolean), public._ability_key(text)
  from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 4. NPCを動かす合図（ホストのアプリが数秒ごとに呼ぶ）
-- ---------------------------------------------------------------------
create function public.npc_tick(p_room_id uuid)
returns int   -- 行動したNPCの数
language plpgsql security definer set search_path = ''
as $$
declare
  v_room   public.rooms%rowtype;
  v_caller text := current_setting('request.jwt.claim.sub', true);
  v_bot    uuid;
  v_window boolean;
  v_done   int := 0;
begin
  select * into v_room from public.rooms where id = p_room_id;
  if not found or v_room.host_id <> auth.uid() then
    raise exception 'ホストだけがNPCを動かせます';
  end if;
  if v_room.status <> 'playing' or now() >= v_room.ends_at then
    return 0;
  end if;
  v_window := now() >= v_room.ends_at - interval '60 seconds';

  for v_bot in
    select m.user_id from public.room_members m join public.npc_bots b on b.user_id = m.user_id
    where m.room_id = p_room_id
  loop
    insert into public.npc_state (room_id, user_id) values (p_room_id, v_bot) on conflict do nothing;

    -- 次に行動してよい時刻になったNPCだけ動く（LAST POSTの時間帯は待たない）
    if v_window or exists (
      select 1 from public.npc_state where room_id = p_room_id and user_id = v_bot and next_action_at <= now()
    ) then
      begin
        -- このNPCになりかわって行動する（auth.uid() がNPCのIDを返すようになる）
        perform set_config('request.jwt.claim.sub', v_bot::text, true);
        perform public._npc_act(p_room_id, v_bot, v_window);
        v_done := v_done + 1;
      exception when others then
        null;   -- 時間不足・連投などで失敗しても、他のNPCは続ける
      end;
      perform set_config('request.jwt.claim.sub', coalesce(v_caller, ''), true);

      update public.npc_state
         set next_action_at = now() + make_interval(secs => 5 + floor(random() * 10)::int)
       where room_id = p_room_id and user_id = v_bot;
    end if;
  end loop;

  return v_done;
end;
$$;


revoke execute on function public.add_npc(uuid), public.remove_npc(uuid, uuid), public.npc_tick(uuid) from public, anon;
grant execute on function public.add_npc(uuid), public.remove_npc(uuid, uuid), public.npc_tick(uuid) to authenticated;
