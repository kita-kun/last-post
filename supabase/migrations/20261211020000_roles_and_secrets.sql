-- =====================================================================
-- LAST POST  能力の割り当て ＋ 秘密情報の配布（案2：輪番＋ランダム）
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
-- 試合開始（start_match）のときに、サーバーが次を行う
--   1. 全員に能力を1つ割り当てる（4種類をなるべく均等に。効果はまだ実装しない）
--   2. 秘密情報を1人3枚ずつ配る
--      1枚目：輪の「隣の人」の本当の能力（全員がちょうど1人に握られる）
--      2枚目：ランダムな本当の情報
--      3枚目：50%の確率で偽情報（どれが偽物かは本人にも分からない）
--      3枚の並び順はランダム
--
-- 守るべきこと
--   ・他人の能力は読めない（player_roles は本人のみ）
--   ・秘密情報は持ち主しか読めない（player_secrets は本人のみ）
--   ・情報が本当か嘘かは、持ち主でも読めない（secret_truths は誰も読めない）
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. テーブル
-- ---------------------------------------------------------------------

-- 能力（本人だけが読める）
create table public.player_roles (
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  ability text not null check (ability in ('hacker', 'detective', 'influencer', 'trickster')),
  primary key (room_id, user_id)
);

-- 秘密情報（持ち主だけが読める）
create table public.player_secrets (
  id              bigint generated always as identity primary key,
  room_id         uuid not null references public.rooms (id) on delete cascade,
  owner_id        uuid not null references public.profiles (id) on delete cascade,
  kind            text not null,            -- 'ability'（誰かの能力）/ 'hint'（ルーム全体のヒント）
  subject_user_id uuid references public.profiles (id) on delete cascade,  -- 誰についての情報か
  content         text not null,            -- 画面に出す文
  display_order   int not null,             -- 並び順（ランダム）
  created_at      timestamptz not null default now()
);

-- 情報の真偽（誰も読めない。試合後の暴露システムで使う）
create table public.secret_truths (
  secret_id bigint primary key references public.player_secrets (id) on delete cascade,
  truth     text not null check (truth in ('true', 'old', 'false'))
);

create index player_secrets_owner_idx on public.player_secrets (room_id, owner_id);

revoke all on public.player_roles, public.player_secrets, public.secret_truths from anon, authenticated;
grant select on public.player_roles, public.player_secrets to authenticated;

alter table public.player_roles   enable row level security;
alter table public.player_secrets enable row level security;
alter table public.secret_truths  enable row level security;

create policy "player_roles: own" on public.player_roles
  for select to authenticated using (user_id = auth.uid());

create policy "player_secrets: own" on public.player_secrets
  for select to authenticated using (owner_id = auth.uid());

-- secret_truths はポリシーなし ＝ アプリからは誰も読めない


-- ---------------------------------------------------------------------
-- 2. 内部用の関数
-- ---------------------------------------------------------------------

-- 能力の表示名
create function public._ability_label(p_ability text)
returns text
language sql immutable
as $$
  select case p_ability
    when 'hacker'     then 'ハッカー'
    when 'detective'  then '探偵'
    when 'influencer' then 'インフルエンサー'
    when 'trickster'  then 'トリックスター'
  end;
$$;

-- 秘密情報を1枚追加し、真偽を別テーブルに記録する
create function public._add_secret(
  p_room_id uuid, p_owner uuid, p_kind text, p_subject uuid, p_content text, p_truth text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into public.player_secrets (room_id, owner_id, kind, subject_user_id, content, display_order)
  values (p_room_id, p_owner, p_kind, p_subject, p_content, floor(random() * 1000000)::int)
  returning id into v_id;

  insert into public.secret_truths (secret_id, truth) values (v_id, p_truth);
end;
$$;

-- ルーム全体についてのヒントを1枚作る（p_false = true なら偽のヒント）
create function public._add_hint(p_room_id uuid, p_owner uuid, p_false boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ability text;
  v_exists  boolean;
  v_claim   boolean;
begin
  v_ability := (array['hacker', 'detective', 'influencer', 'trickster'])[1 + floor(random() * 4)::int];
  select exists (select 1 from public.player_roles where room_id = p_room_id and ability = v_ability)
    into v_exists;

  -- 偽のヒントなら、事実と反対のことを書く
  v_claim := case when p_false then not v_exists else v_exists end;

  perform public._add_secret(
    p_room_id, p_owner, 'hint', null,
    case when v_claim
      then format('このルームには「%s」が少なくとも1人いる', public._ability_label(v_ability))
      else format('このルームに「%s」は1人もいない', public._ability_label(v_ability))
    end,
    case when p_false then 'false' else 'true' end
  );
end;
$$;

-- 誰かの能力についての情報を1枚作る（p_false = true なら違う能力を書く）
create function public._add_ability_info(
  p_room_id uuid, p_owner uuid, p_subject uuid, p_subject_name text, p_ability text, p_false boolean
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_claim text := p_ability;
begin
  if p_false then
    -- 本当の能力以外から1つ選ぶ
    select a into v_claim
    from unnest(array['hacker', 'detective', 'influencer', 'trickster']) as a
    where a <> p_ability
    order by random()
    limit 1;
  end if;

  perform public._add_secret(
    p_room_id, p_owner, 'ability', p_subject,
    format('%s の能力は「%s」', p_subject_name, public._ability_label(v_claim)),
    case when p_false then 'false' else 'true' end
  );
end;
$$;

-- 能力の割り当てと秘密情報の配布（start_match から呼ぶ）
create function public._deal_roles_and_secrets(p_room_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids     uuid[];
  v_names   text[];
  v_abils   text[];
  v_pool    text[];
  v_n       int;
  i         int;
  j         int;
  k         int;
  k2        int;
  v_cands   int[];
begin
  -- 参加者をランダムな順に並べる（＝輪の並び）
  select array_agg(user_id order by r), array_agg(nickname order by r)
    into v_ids, v_names
  from (select user_id, nickname, random() as r from public.room_members where room_id = p_room_id) s;
  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n < 2 then
    return;
  end if;

  -- 1. 能力：4種類をシャッフルして順番に割り当てる（8人なら各2人ずつ＝均等）
  select array_agg(a order by random()) into v_pool
  from unnest(array['hacker', 'detective', 'influencer', 'trickster']) as a;

  v_abils := array[]::text[];
  for i in 1..v_n loop
    v_abils := v_abils || v_pool[((i - 1) % 4) + 1];
    insert into public.player_roles (room_id, user_id, ability)
    values (p_room_id, v_ids[i], v_abils[i]);
  end loop;

  -- 2. 秘密情報を1人3枚
  for i in 1..v_n loop
    j := (i % v_n) + 1;  -- 輪の隣の人

    -- 1枚目：隣の人の本当の能力
    perform public._add_ability_info(p_room_id, v_ids[i], v_ids[j], v_names[j], v_abils[j], false);

    -- 2枚目・3枚目の対象候補：自分と隣の人以外
    select coalesce(array_agg(x order by random()), array[]::int[]) into v_cands
    from generate_series(1, v_n) as x
    where x <> i and x <> j;

    -- 2枚目：本当の情報（候補がいなければルームのヒント）
    if array_length(v_cands, 1) >= 1 then
      k := v_cands[1];
      perform public._add_ability_info(p_room_id, v_ids[i], v_ids[k], v_names[k], v_abils[k], false);
    else
      perform public._add_hint(p_room_id, v_ids[i], false);
    end if;

    -- 3枚目：50%で偽情報（候補が2人以上いれば2枚目と別の人について）
    if array_length(v_cands, 1) >= 2 then
      k2 := v_cands[2];
      perform public._add_ability_info(p_room_id, v_ids[i], v_ids[k2], v_names[k2], v_abils[k2], random() < 0.5);
    else
      perform public._add_hint(p_room_id, v_ids[i], random() < 0.5);
    end if;
  end loop;
end;
$$;

revoke execute on function
  public._add_secret(uuid, uuid, text, uuid, text, text),
  public._add_hint(uuid, uuid, boolean),
  public._add_ability_info(uuid, uuid, uuid, text, text, boolean),
  public._deal_roles_and_secrets(uuid)
  from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 3. 試合開始を、配布つきの版に置き換える（中身は以前＋最後の1行）
-- ---------------------------------------------------------------------
create or replace function public.start_match(p_room_id uuid)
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

  insert into public.player_clocks (room_id, user_id, dies_at)
  select p_room_id, m.user_id,
         v_now + make_interval(secs => v_room.initial_game_minutes
                                       * v_room.seconds_per_game_minute)
  from public.room_members m
  where m.room_id = p_room_id;

  -- 追加：能力の割り当てと秘密情報の配布
  perform public._deal_roles_and_secrets(p_room_id);
end;
$$;
