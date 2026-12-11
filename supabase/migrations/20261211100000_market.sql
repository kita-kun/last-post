-- =====================================================================
-- LAST POST  情報検索 ＋ 情報売買
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
-- 情報検索（2分）
--   プレイヤーを1人選ぶと、その人の今の残り時間が秘密カード「〇〇の残り時間は約42分」として手に入る
--   時間が経つと「古い情報」になる（分析の時点で本当の残り時間と2分以上ずれていれば古い情報）
-- 情報売買
--   出品：自分の秘密カードを価格1〜10分で出品（内容は買うまで見えない。誰についての情報かは見える）
--   購入：価格の分の時間が出品者に移り、購入者はカードの写しを受け取る（真偽も同じ）
--   1つの出品は何人でも買える（1人1回）。出品者はいつでも取り下げられる
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. 残り時間のカード用の列と、真偽を「その場で計算する」関数
-- ---------------------------------------------------------------------
alter table public.player_secrets add column snapshot_minutes numeric;  -- 検索した時点の残り時間

create function public._secret_truth(p_secret_id bigint)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_secret public.player_secrets%rowtype;
  v_now    numeric;
begin
  select * into v_secret from public.player_secrets where id = p_secret_id;
  if not found then
    return null;
  end if;

  -- 残り時間のカード：今の本当の残り時間と2分以上ずれていたら「古い情報」
  if v_secret.kind = 'time' and v_secret.snapshot_minutes is not null then
    select greatest(0, public._remaining_minutes(c.room_id, c.dies_at)) into v_now
    from public.player_clocks c
    where c.room_id = v_secret.room_id and c.user_id = v_secret.subject_user_id;
    return case when abs(coalesce(v_now, 0) - v_secret.snapshot_minutes) >= 2 then 'old' else 'true' end;
  end if;

  return (select truth from public.secret_truths where secret_id = p_secret_id);
end;
$$;

revoke execute on function public._secret_truth(bigint) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 2. 真偽の判定を新しい関数に切り替える（投稿分析・LAST POSTの暴露・試合後の暴露）
-- ---------------------------------------------------------------------
create or replace function public.analyze_post(p_post_id bigint)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_post  public.posts%rowtype;
  v_truth text;
begin
  select * into v_post from public.posts where id = p_post_id for update;
  if not found or not public.is_room_member(v_post.room_id) then
    raise exception '投稿が見つかりません';
  end if;
  if v_post.attached_secret_id is null then
    raise exception '秘密情報が添付された投稿だけ分析できます';
  end if;
  if v_post.verdict is not null then
    raise exception 'この投稿はすでに分析されています';
  end if;

  -- 試合中・生存チェックとコストの支払い
  perform public._pay_cost(v_post.room_id, 'analyze_post');

  v_truth := public._secret_truth(v_post.attached_secret_id);
  update public.posts set verdict = v_truth where id = p_post_id;

  -- 嘘が発覚：投稿者の信用度 -15（匿名投稿は除く）
  if v_truth = 'false' and not v_post.is_anonymous and v_post.author_id is not null then
    perform public._rep_change(v_post.room_id, v_post.author_id, -15, 0);
  end if;

  return case v_truth
    when 'true'  then '添付された情報は本物でした'
    when 'old'   then '添付された情報は古い情報でした'
    else '添付された情報は偽物でした（嘘が発覚）'
  end;
end;
$$;


create or replace function public.create_last_post(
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
    v_truth := public._secret_truth(v_post.attached_secret_id);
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


create or replace function public.get_match_reveal(p_room_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_room public.rooms%rowtype;
begin
  if not public.is_room_member(p_room_id) then
    raise exception 'このルームに参加していません';
  end if;
  select * into v_room from public.rooms where id = p_room_id;
  if v_room.status <> 'finished' then
    raise exception '暴露は試合が終わってから見られます';
  end if;

  return jsonb_build_object(
    -- 全員の能力
    'players', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', m.user_id, 'nickname', m.nickname, 'ability', public._ability_label(r.ability)
      ) order by m.joined_at), '[]'::jsonb)
      from public.room_members m
      left join public.player_roles r on r.room_id = m.room_id and r.user_id = m.user_id
      where m.room_id = p_room_id
    ),
    -- 全員の秘密カードと真偽（トリックスターが作ったものは作った人も）
    'secrets', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'owner', o.nickname, 'content', s.content, 'truth', public._secret_truth(s.id), 'planted_by', pl.nickname
      ) order by o.nickname, s.id), '[]'::jsonb)
      from public.player_secrets s
      join public.secret_truths t on t.secret_id = s.id
      join public.room_members o on o.room_id = s.room_id and o.user_id = s.owner_id
      left join public.room_members pl on pl.room_id = s.room_id and pl.user_id = s.planted_by
      where s.room_id = p_room_id
    ),
    -- 匿名投稿・匿名コメントの本当の投稿者
    'anonymous', (
      select coalesce(jsonb_agg(x order by x->>'at'), '[]'::jsonb) from (
        select jsonb_build_object('type', '投稿', 'body', p.body, 'author', m.nickname, 'at', p.created_at) as x
        from public.posts p
        join public.post_authors a on a.post_id = p.id
        join public.room_members m on m.room_id = p.room_id and m.user_id = a.user_id
        where p.room_id = p_room_id and p.is_anonymous
        union all
        select jsonb_build_object('type', case when c.is_rebuttal then '反論' else 'コメント' end, 'body', c.body, 'author', m.nickname, 'at', c.created_at)
        from public.comments c
        join public.comment_authors a on a.comment_id = c.id
        join public.room_members m on m.room_id = c.room_id and m.user_id = a.user_id
        where c.room_id = p_room_id and c.is_anonymous
      ) q
    ),
    -- 添付された秘密カードの真偽（分析されなかったものも）
    'attachments', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'author', m.nickname, 'anonymous', p.is_anonymous, 'content', p.attached_content,
        'truth', public._secret_truth(p.attached_secret_id), 'analyzed', p.verdict is not null
      ) order by p.id), '[]'::jsonb)
      from public.posts p
      join public.post_authors a on a.post_id = p.id
      join public.room_members m on m.room_id = p.room_id and m.user_id = a.user_id
      left join public.secret_truths t on t.secret_id = p.attached_secret_id
      where p.room_id = p_room_id and p.attached_content is not null
    ),
    -- 時間強奪
    'steals', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'attacker', am.nickname, 'target', tm.nickname,
        'guess', public._ability_label(s.guessed_ability), 'success', s.success
      ) order by s.id), '[]'::jsonb)
      from public.steal_attempts s
      join public.room_members am on am.room_id = s.room_id and am.user_id = s.attacker_id
      join public.room_members tm on tm.room_id = s.room_id and tm.user_id = s.target_id
      where s.room_id = p_room_id
    ),
    -- 奪った時間の合計（強奪の成功＋LAST POSTの攻撃で相手から減らした分）ランキング
    'stealers', (
      select coalesce(jsonb_agg(jsonb_build_object('nickname', nickname, 'minutes', minutes) order by minutes desc), '[]'::jsonb)
      from (
        select m.nickname, sum(x.minutes) as minutes
        from (
          select attacker_id as uid, 5 as minutes from public.steal_attempts where room_id = p_room_id and success
          union all
          select lp.user_id, case when exists (
                   select 1 from public.time_ledger l where l.room_id = p_room_id and l.user_id = lp.user_id and l.reason = 'last_attack_cost'
                 ) then 6 else 3 end
          from public.last_posts lp where lp.room_id = p_room_id and lp.action = 'attack'
        ) x
        join public.room_members m on m.room_id = p_room_id and m.user_id = x.uid
        group by m.nickname
      ) q
    ),
    -- 拡散した回数＋インフルエンサーの拡散回数 ランキング
    'spreaders', (
      select coalesce(jsonb_agg(jsonb_build_object('nickname', nickname, 'count', cnt) order by cnt desc), '[]'::jsonb)
      from (
        select m.nickname, count(*) as cnt
        from (
          select user_id from public.reposts where room_id = p_room_id
          union all
          select user_id from public.ability_uses where room_id = p_room_id and ability = 'influencer'
        ) x
        join public.room_members m on m.room_id = p_room_id and m.user_id = x.user_id
        group by m.nickname
      ) q
    ),
    -- 能力の使用（誰が何をしたか）
    'abilities', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nickname', m.nickname, 'ability', public._ability_label(u.ability), 'result', u.result
      ) order by u.id), '[]'::jsonb)
      from public.ability_uses u
      join public.room_members m on m.room_id = u.room_id and m.user_id = u.user_id
      where u.room_id = p_room_id
    ),
    -- 勝者の時間が大きく動いた出来事トップ3
    'winner_moments', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'nickname', nickname, 'delta', delta, 'reason', reason
      ) order by nickname, abs_delta desc), '[]'::jsonb)
      from (
        select m.nickname, l.delta_game_minutes as delta, l.reason, abs(l.delta_game_minutes) as abs_delta,
               row_number() over (partition by l.user_id order by abs(l.delta_game_minutes) desc, l.id) as rn
        from public.time_ledger l
        join public.match_results r on r.room_id = l.room_id and l.user_id = any (r.winner_ids)
        join public.room_members m on m.room_id = l.room_id and m.user_id = l.user_id
        where l.room_id = p_room_id
      ) q
      where rn <= 3
    )
  );
end;
$$;



-- ---------------------------------------------------------------------
-- 3. 情報検索
-- ---------------------------------------------------------------------
create function public.search_info(p_room_id uuid, p_target uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_name    text;
  v_dies    timestamptz;
  v_minutes int;
  v_content text;
begin
  if p_target is null or p_target = auth.uid() then
    raise exception '調べる相手を選んでください';
  end if;
  select nickname into v_name from public.room_members where room_id = p_room_id and user_id = p_target;
  if v_name is null then
    raise exception '調べる相手を選んでください';
  end if;

  -- 試合中・生存チェックとコスト（2分）の支払い
  perform public._pay_cost(p_room_id, 'search');

  select dies_at into v_dies from public.player_clocks where room_id = p_room_id and user_id = p_target;
  v_minutes := greatest(0, round(public._remaining_minutes(p_room_id, v_dies)))::int;
  v_content := format('%s の残り時間は約%s分', v_name, v_minutes);

  perform public._add_secret(p_room_id, auth.uid(), 'time', p_target, v_content, 'true');
  update public.player_secrets set snapshot_minutes = public._remaining_minutes(p_room_id, v_dies)
  where id = currval(pg_get_serial_sequence('public.player_secrets', 'id'));

  return v_content;
end;
$$;


-- ---------------------------------------------------------------------
-- 4. 情報売買
-- ---------------------------------------------------------------------

-- 出品（同じルームの参加者なら読める。カードの内容は含まない）
create table public.market_listings (
  id           bigint generated always as identity primary key,
  room_id      uuid not null references public.rooms (id) on delete cascade,
  seller_id    uuid not null references public.profiles (id) on delete cascade,
  seller_name  text not null,
  secret_id    bigint not null references public.player_secrets (id) on delete cascade,
  subject_name text,              -- 誰についての情報か（ルーム全体のヒントなら null）
  kind         text not null,
  price        int not null check (price between 1 and 10),
  active       boolean not null default true,
  sold_count   int not null default 0,
  created_at   timestamptz not null default now()
);

-- 同じカードを同時に2つ出品できない
create unique index market_listings_one_active on public.market_listings (secret_id) where active;

-- 購入の記録（本人の分だけ読める）
create table public.market_purchases (
  listing_id bigint not null references public.market_listings (id) on delete cascade,
  room_id    uuid not null references public.rooms (id) on delete cascade,
  buyer_id   uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (listing_id, buyer_id)
);

revoke all on public.market_listings, public.market_purchases from anon, authenticated;
grant select on public.market_listings, public.market_purchases to authenticated;
alter table public.market_listings  enable row level security;
alter table public.market_purchases enable row level security;
create policy "market_listings: members read" on public.market_listings
  for select to authenticated using (public.is_room_member(room_id));
create policy "market_purchases: own" on public.market_purchases
  for select to authenticated using (buyer_id = auth.uid());
alter publication supabase_realtime add table public.market_listings;


create function public.list_secret(p_room_id uuid, p_secret_id bigint, p_price int)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_secret  public.player_secrets%rowtype;
  v_name    text;
  v_subject text;
  v_id      bigint;
begin
  -- 試合中・生存していること（ロックは時間を動かさないので不要。チェックのみ）
  if not exists (
    select 1 from public.player_clocks c join public.rooms r on r.id = c.room_id
    where c.room_id = p_room_id and c.user_id = auth.uid() and c.dies_at > now()
      and r.status = 'playing' and now() < r.ends_at
  ) then
    raise exception '出品は試合中・生存しているときだけできます';
  end if;
  if p_price is null or p_price not between 1 and 10 then
    raise exception '価格は1〜10分にしてください';
  end if;

  select * into v_secret from public.player_secrets where id = p_secret_id and room_id = p_room_id and owner_id = auth.uid();
  if not found then
    raise exception 'その秘密情報は持っていません';
  end if;
  if exists (select 1 from public.market_listings where secret_id = p_secret_id and active) then
    raise exception 'その秘密情報はすでに出品中です';
  end if;

  select nickname into v_name from public.room_members where room_id = p_room_id and user_id = auth.uid();
  select nickname into v_subject from public.room_members where room_id = p_room_id and user_id = v_secret.subject_user_id;

  insert into public.market_listings (room_id, seller_id, seller_name, secret_id, subject_name, kind, price)
  values (p_room_id, auth.uid(), v_name, p_secret_id, v_subject, v_secret.kind, p_price)
  returning id into v_id;
  return v_id;
end;
$$;


create function public.cancel_listing(p_listing_id bigint)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.market_listings set active = false
  where id = p_listing_id and seller_id = auth.uid() and active;
  if not found then
    raise exception '取り下げられる出品がありません';
  end if;
end;
$$;


create function public.buy_listing(p_listing_id bigint)
returns text   -- 手に入れたカードの内容
language plpgsql security definer set search_path = ''
as $$
declare
  v_me      uuid := auth.uid();
  v_listing public.market_listings%rowtype;
  v_secret  public.player_secrets%rowtype;
  v_mine    public.player_clocks%rowtype;
  v_truth   text;
  v_name    text;
begin
  select * into v_listing from public.market_listings where id = p_listing_id for update;
  if not found or not public.is_room_member(v_listing.room_id) then
    raise exception '出品が見つかりません';
  end if;
  if not v_listing.active then
    raise exception 'この出品は取り下げられました';
  end if;
  if v_listing.seller_id = v_me then
    raise exception '自分の出品は買えません';
  end if;
  if exists (select 1 from public.market_purchases where listing_id = p_listing_id and buyer_id = v_me) then
    raise exception 'この情報はすでに買っています';
  end if;

  -- 2人分をユーザーIDの小さい順にロック（試合中・両者の生存チェックも兼ねる）
  begin
    if v_me < v_listing.seller_id then
      v_mine := public._lock_alive_clock(v_listing.room_id, v_me);
      perform public._lock_alive_clock(v_listing.room_id, v_listing.seller_id);
    else
      perform public._lock_alive_clock(v_listing.room_id, v_listing.seller_id);
      v_mine := public._lock_alive_clock(v_listing.room_id, v_me);
    end if;
  exception when others then
    raise exception '今は買えません（%）', sqlerrm;
  end;

  if public._remaining_minutes(v_listing.room_id, v_mine.dies_at) <= v_listing.price then
    raise exception '時間が足りません（%分必要です）', v_listing.price;
  end if;

  perform public._adjust_time(v_listing.room_id, v_me, -v_listing.price, 'market_buy');
  perform public._adjust_time(v_listing.room_id, v_listing.seller_id, v_listing.price, 'market_sell');

  -- カードの写しを渡す（真偽は元のカードと同じ）
  select * into v_secret from public.player_secrets where id = v_listing.secret_id;
  select truth into v_truth from public.secret_truths where secret_id = v_secret.id;
  perform public._add_secret(v_listing.room_id, v_me, v_secret.kind, v_secret.subject_user_id, v_secret.content, v_truth);
  update public.player_secrets set snapshot_minutes = v_secret.snapshot_minutes
  where id = currval(pg_get_serial_sequence('public.player_secrets', 'id'));

  insert into public.market_purchases (listing_id, room_id, buyer_id) values (p_listing_id, v_listing.room_id, v_me);
  update public.market_listings set sold_count = sold_count + 1 where id = p_listing_id;

  select nickname into v_name from public.room_members where room_id = v_listing.room_id and user_id = v_me;
  insert into public.player_notices (room_id, user_id, kind, message)
  values (v_listing.room_id, v_listing.seller_id, 'market_sold',
          format('%s があなたの情報を%s分で買った', v_name, v_listing.price));

  return v_secret.content;
end;
$$;


revoke execute on function
  public.search_info(uuid, uuid), public.list_secret(uuid, bigint, int),
  public.cancel_listing(bigint), public.buy_listing(bigint)
  from public, anon;
grant execute on function
  public.search_info(uuid, uuid), public.list_secret(uuid, bigint, int),
  public.cancel_listing(bigint), public.buy_listing(bigint)
  to authenticated;
