-- =====================================================================
-- LAST POST  能力の効果
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
--   ハッカー         匿名投稿の投稿者を特定（本人にだけ結果）   2回 / 3分
--   探偵             相手の秘密情報をランダムに1枚のぞく          2回 / 3分
--   インフルエンサー 自分の投稿を60秒間フィードの一番上に固定     3回 / 1分
--   トリックスター   偽の秘密情報を作り、ランダムな誰かに送り込む 2回 / 2分
--
-- 通知：ハッカーに特定された人には名前なしで通知。探偵・トリックスターは通知なし
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. コストと回数（調整するときはここ）
-- ---------------------------------------------------------------------
create or replace function public.action_cost(p_action text)
returns numeric
language sql immutable
as $$
  select case p_action
    when 'anonymous_post'     then 1   -- 匿名投稿
    when 'search'             then 2   -- 情報検索（未実装）
    when 'analyze_post'       then 3   -- 投稿分析（未実装）
    when 'steal'              then 2   -- 時間強奪
    when 'ability_hacker'     then 3
    when 'ability_detective'  then 3
    when 'ability_influencer' then 1
    when 'ability_trickster'  then 2
    else null
  end;
$$;

create function public.ability_limit(p_ability text)
returns int
language sql immutable
as $$
  select case p_ability
    when 'hacker'     then 2
    when 'detective'  then 2
    when 'influencer' then 3
    when 'trickster'  then 2
  end;
$$;

grant execute on function public.ability_limit(text) to authenticated;


-- ---------------------------------------------------------------------
-- 2. テーブル
-- ---------------------------------------------------------------------

-- 能力の使用記録（本人だけが読める。結果の文もここに残るので、後から見返せる）
create table public.ability_uses (
  id             bigint generated always as identity primary key,
  room_id        uuid not null references public.rooms (id) on delete cascade,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  ability        text not null,
  target_user_id uuid references public.profiles (id) on delete set null,
  target_post_id bigint references public.posts (id) on delete set null,
  result         text not null,
  created_at     timestamptz not null default now()
);

create index ability_uses_user_idx on public.ability_uses (room_id, user_id);

revoke all on public.ability_uses from anon, authenticated;
grant select on public.ability_uses to authenticated;
alter table public.ability_uses enable row level security;
create policy "ability_uses: own" on public.ability_uses
  for select to authenticated using (user_id = auth.uid());

-- インフルエンサーの拡散：この時刻まではフィードの一番上に固定
alter table public.posts add column boosted_until timestamptz;


-- ---------------------------------------------------------------------
-- 3. 能力を使う（自分の能力に応じて効果が変わる）
--   ハッカー         : p_target_post（匿名投稿のID）
--   探偵             : p_target_user（のぞく相手）
--   インフルエンサー : p_target_post（自分の投稿のID）
--   トリックスター   : p_target_user（偽情報の対象）＋ p_claim_ability（嘘の能力）
-- ---------------------------------------------------------------------
create function public.use_ability(
  p_room_id       uuid,
  p_target_user   uuid default null,
  p_target_post   bigint default null,
  p_claim_ability text default null
)
returns text   -- 結果の文（本人にだけ返す）
language plpgsql security definer set search_path = ''
as $$
declare
  v_me        uuid := auth.uid();
  v_mine      public.player_clocks%rowtype;
  v_ability   text;
  v_used      int;
  v_cost      numeric;
  v_post      public.posts%rowtype;
  v_author    uuid;
  v_name      text;
  v_secret    text;
  v_recipient uuid;
  v_result    text;
begin
  v_mine := public._lock_alive_clock(p_room_id, v_me);

  select ability into v_ability from public.player_roles
  where room_id = p_room_id and user_id = v_me;
  if v_ability is null then
    raise exception '能力が配られていません';
  end if;

  select count(*) into v_used from public.ability_uses
  where room_id = p_room_id and user_id = v_me;
  if v_used >= public.ability_limit(v_ability) then
    raise exception '能力はもう使えません（1試合%回まで）', public.ability_limit(v_ability);
  end if;

  -- 対象のチェックと効果（コストは最後に払う。途中でエラーなら全部取り消される）
  if v_ability = 'hacker' then
    select * into v_post from public.posts where id = p_target_post and room_id = p_room_id;
    if not found or not v_post.is_anonymous then
      raise exception '匿名投稿を選んでください';
    end if;
    select user_id into v_author from public.post_authors where post_id = v_post.id;
    select nickname into v_name from public.room_members where room_id = p_room_id and user_id = v_author;
    v_result := format('匿名投稿「%s」の投稿者は %s', left(v_post.body, 30), coalesce(v_name, '不明'));
    if v_author <> v_me then
      insert into public.player_notices (room_id, user_id, kind, message)
      values (p_room_id, v_author, 'hacked', 'あなたの匿名投稿が誰かに特定された');
    end if;

  elsif v_ability = 'detective' then
    if p_target_user is null or p_target_user = v_me
       or not exists (select 1 from public.room_members where room_id = p_room_id and user_id = p_target_user) then
      raise exception '調べる相手を選んでください';
    end if;
    select nickname into v_name from public.room_members where room_id = p_room_id and user_id = p_target_user;
    select content into v_secret from public.player_secrets
    where room_id = p_room_id and owner_id = p_target_user
    order by random() limit 1;
    v_result := case when v_secret is null
      then format('%s は秘密情報を持っていない', v_name)
      else format('%s が持っている秘密情報：「%s」', v_name, v_secret)
    end;

  elsif v_ability = 'influencer' then
    select * into v_post from public.posts where id = p_target_post and room_id = p_room_id;
    if not found or not exists (
      select 1 from public.post_authors where post_id = v_post.id and user_id = v_me
    ) then
      raise exception '自分の投稿を選んでください';
    end if;
    update public.posts set boosted_until = now() + interval '60 seconds' where id = v_post.id;
    v_result := format('投稿「%s」を60秒間拡散した', left(v_post.body, 30));

  elsif v_ability = 'trickster' then
    if p_target_user is null
       or not exists (select 1 from public.room_members where room_id = p_room_id and user_id = p_target_user) then
      raise exception '偽情報の対象を選んでください';
    end if;
    if p_claim_ability not in ('hacker', 'detective', 'influencer', 'trickster') then
      raise exception '能力の指定が正しくありません';
    end if;
    -- 受け取る人：自分と対象者以外からランダム
    select user_id into v_recipient from public.room_members
    where room_id = p_room_id and user_id <> v_me and user_id <> p_target_user
    order by random() limit 1;
    if v_recipient is null then
      raise exception '偽情報を送り込める相手がいません';
    end if;
    select nickname into v_name from public.room_members where room_id = p_room_id and user_id = p_target_user;
    -- 普通の秘密情報と同じ形で追加（真偽は 'false' として誰も読めない表に記録）
    perform public._add_secret(
      p_room_id, v_recipient, 'ability', p_target_user,
      format('%s の能力は「%s」', v_name, public._ability_label(p_claim_ability)),
      'false'
    );
    v_result := format('「%s の能力は%s」という偽情報を、誰かに送り込んだ', v_name, public._ability_label(p_claim_ability));
  end if;

  -- コストの支払い（払うと0以下になるなら拒否）
  v_cost := public.action_cost('ability_' || v_ability);
  if public._remaining_minutes(p_room_id, v_mine.dies_at) <= v_cost then
    raise exception '時間が足りません（能力の使用には%分必要です）', v_cost;
  end if;
  perform public._adjust_time(p_room_id, v_me, -v_cost, 'ability_' || v_ability);

  insert into public.ability_uses (room_id, user_id, ability, target_user_id, target_post_id, result)
  values (p_room_id, v_me, v_ability, p_target_user, p_target_post, v_result);

  return v_result;
end;
$$;

revoke execute on function public.use_ability(uuid, uuid, bigint, text) from public, anon;
grant execute on function public.use_ability(uuid, uuid, bigint, text) to authenticated;
