-- =====================================================================
-- LAST POST  信用度・疑惑度 ＋ 秘密カードの添付 ＋ 投稿分析
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
-- 信用度（0〜100、最初は50）
--   自分の投稿（匿名以外）にいいね +2（1投稿につき最大+10）/ 拡散される +3
--   反論される -3 / 嘘が発覚（添付した秘密カードが偽物と判明）-15
-- 疑惑度（0〜100、最初は0）
--   反論される +5 / 時間強奪に失敗 +15 / 投稿が通報される +5
--   何も起きないと、ゲーム内10分ごとに -5（最後に上がった時刻から計算）
-- 影響
--   信用度70以上 → 投稿に「✓ 信頼」（アプリ側で表示）
--   疑惑度50以上 → 手がかりなしで時間強奪の対象にできる／探偵のコスト -1分
--
-- 匿名投稿への反応（いいね・反論・通報など）は、誰の数値も変えない
-- （変えると、数値の動きから匿名投稿の投稿者がばれてしまうため）
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. テーブルと列
-- ---------------------------------------------------------------------

-- 信用度・疑惑度（同じルームの参加者なら誰でも読める＝公開情報）
create table public.player_reputation (
  room_id      uuid not null references public.rooms (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  trust        int not null default 50 check (trust between 0 and 100),
  suspicion    int not null default 0 check (suspicion between 0 and 100),
  suspicion_at timestamptz not null default now(),  -- 疑惑度が最後に上がった時刻（減り方の計算に使う）
  primary key (room_id, user_id)
);

revoke all on public.player_reputation from anon, authenticated;
grant select on public.player_reputation to authenticated;
alter table public.player_reputation enable row level security;
create policy "player_reputation: members read" on public.player_reputation
  for select to authenticated using (public.is_room_member(room_id));
alter publication supabase_realtime add table public.player_reputation;

-- 投稿への添付と分析結果（公開情報）
alter table public.posts
  add column attached_secret_id bigint references public.player_secrets (id) on delete set null,
  add column attached_content   text,          -- 添付された秘密カードの文
  add column verdict            text check (verdict in ('true', 'false', 'old'));  -- 投稿分析の結果


-- ---------------------------------------------------------------------
-- 2. 疑惑度の「今の値」（時間で減る分を差し引く）
-- ---------------------------------------------------------------------
create function public.effective_suspicion(p_room_id uuid, p_user_id uuid)
returns int
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select greatest(0, r.suspicion - 5 * floor(
      extract(epoch from (now() - r.suspicion_at)) / (10 * o.seconds_per_game_minute)
    )::int)
    from public.player_reputation r
    join public.rooms o on o.id = r.room_id
    where r.room_id = p_room_id and r.user_id = p_user_id
  ), 0);
$$;

grant execute on function public.effective_suspicion(uuid, uuid) to authenticated;

-- 内部用：信用度・疑惑度を増減する（行がなければ作る。0〜100に収める）
create function public._rep_change(p_room_id uuid, p_user_id uuid, p_trust int, p_suspicion int)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_now_susp int;
begin
  if p_user_id is null then
    return;
  end if;
  insert into public.player_reputation (room_id, user_id) values (p_room_id, p_user_id)
  on conflict do nothing;
  perform 1 from public.player_reputation where room_id = p_room_id and user_id = p_user_id for update;

  v_now_susp := public.effective_suspicion(p_room_id, p_user_id);

  update public.player_reputation
     set trust = least(100, greatest(0, trust + p_trust)),
         -- 疑惑度が上がるときは、減った後の値から足して、時刻を今にする
         suspicion = case when p_suspicion <> 0 then least(100, greatest(0, v_now_susp + p_suspicion)) else suspicion end,
         suspicion_at = case when p_suspicion <> 0 then now() else suspicion_at end
   where room_id = p_room_id and user_id = p_user_id;
end;
$$;

revoke execute on function public._rep_change(uuid, uuid, int, int) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 3. 自動で数値を動かす仕組み（トリガー）
--    いいね・拡散・反論の「数」が変わったとき、通報・強奪失敗が起きたときに動く
--    既存の関数を書き換えずに済み、どこから数が変わっても同じルールが適用される
-- ---------------------------------------------------------------------

-- 投稿の数（いいね・拡散・反論）が変わったとき
create function public._rep_on_post_counts()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_trust int := 0;
  v_susp  int := 0;
begin
  -- 匿名投稿は誰の数値も変えない
  if new.is_anonymous or new.author_id is null then
    return new;
  end if;

  -- いいね：1件 +2、1投稿につき最大 +10（取り消されたら戻る）
  v_trust := v_trust + least(10, 2 * new.like_count) - least(10, 2 * old.like_count);
  -- 拡散される：+3
  v_trust := v_trust + 3 * (new.repost_count - old.repost_count);
  -- 反論される：信用度 -3、疑惑度 +5
  v_trust := v_trust - 3 * (new.rebuttal_count - old.rebuttal_count);
  v_susp  := v_susp  + 5 * greatest(0, new.rebuttal_count - old.rebuttal_count);

  if v_trust <> 0 or v_susp <> 0 then
    perform public._rep_change(new.room_id, new.author_id, v_trust, v_susp);
  end if;
  return new;
end;
$$;

create trigger rep_on_post_counts
  after update of like_count, repost_count, rebuttal_count on public.posts
  for each row execute function public._rep_on_post_counts();

-- 通報されたとき：疑惑度 +5（匿名投稿は除く）
create function public._rep_on_report()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_post public.posts%rowtype;
begin
  select * into v_post from public.posts where id = new.post_id;
  if not v_post.is_anonymous and v_post.author_id is not null then
    perform public._rep_change(v_post.room_id, v_post.author_id, 0, 5);
  end if;
  return new;
end;
$$;

create trigger rep_on_report
  after insert on public.post_reports
  for each row execute function public._rep_on_report();

-- 時間強奪に失敗したとき：攻撃者の疑惑度 +15
create function public._rep_on_steal()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not new.success then
    perform public._rep_change(new.room_id, new.attacker_id, 0, 15);
  end if;
  return new;
end;
$$;

create trigger rep_on_steal
  after insert on public.steal_attempts
  for each row execute function public._rep_on_steal();

revoke execute on function
  public._rep_on_post_counts(), public._rep_on_report(), public._rep_on_steal()
  from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 4. 投稿分析（3分）：添付された秘密カードの真偽を調べ、結果を全員に公開する
-- ---------------------------------------------------------------------
create function public.analyze_post(p_post_id bigint)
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

  select truth into v_truth from public.secret_truths where secret_id = v_post.attached_secret_id;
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

revoke execute on function public.analyze_post(bigint) from public, anon;
grant execute on function public.analyze_post(bigint) to authenticated;


-- ---------------------------------------------------------------------
-- 5. 時間強奪：疑惑度50以上の相手には手がかりなしで挑戦できるように更新
-- ---------------------------------------------------------------------
create or replace function public.steal_time(p_room_id uuid, p_target uuid, p_guess text)
returns boolean   -- true = 成功
language plpgsql security definer set search_path = ''
as $$
declare
  -- 調整値（プレイテストで変えるときはここ）
  c_damage constant numeric := 5;   -- 成功時に相手から減らす分
  c_reward constant numeric := 3;   -- 成功時に自分に入る分
  v_me      uuid := auth.uid();
  v_cost    numeric := public.action_cost('steal');
  v_mine    public.player_clocks%rowtype;
  v_actual  text;
  v_success boolean;
  v_myname  text;
begin
  if p_target = v_me then
    raise exception '自分は攻撃できません';
  end if;
  if p_guess not in ('hacker', 'detective', 'influencer', 'trickster') then
    raise exception '能力の指定が正しくありません';
  end if;

  -- 2人分の時計をユーザーIDの小さい順にロック（デッドロック防止）。生存チェックも兼ねる
  if v_me < p_target then
    v_mine := public._lock_alive_clock(p_room_id, v_me);
    perform public._lock_alive_clock(p_room_id, p_target);
  else
    perform public._lock_alive_clock(p_room_id, p_target);
    v_mine := public._lock_alive_clock(p_room_id, v_me);
  end if;

  -- 挑戦の条件：相手の能力について書かれた秘密情報を持っていること
  --            または、相手の疑惑度が50以上（怪しまれている人は狙われやすい）
  if not exists (
    select 1 from public.player_secrets
    where room_id = p_room_id and owner_id = v_me
      and kind = 'ability' and subject_user_id = p_target
  ) and public.effective_suspicion(p_room_id, p_target) < 50 then
    raise exception 'この相手の能力についての秘密情報を持っていません（疑惑度50以上の相手なら手がかりなしで挑戦できます）';
  end if;

  -- 同じ相手には1試合1回
  if exists (
    select 1 from public.steal_attempts
    where room_id = p_room_id and attacker_id = v_me and target_id = p_target
  ) then
    raise exception 'この相手にはすでに挑戦しています';
  end if;

  -- コストの支払い（払うと0以下になるなら拒否）
  if public._remaining_minutes(p_room_id, v_mine.dies_at) <= v_cost then
    raise exception '時間が足りません（時間強奪には%分必要です）', v_cost;
  end if;
  perform public._adjust_time(p_room_id, v_me, -v_cost, 'steal_cost');

  -- 判定：正解はサーバーだけが知っている
  select ability into v_actual from public.player_roles
  where room_id = p_room_id and user_id = p_target;
  v_success := (v_actual = p_guess);

  insert into public.steal_attempts (room_id, attacker_id, target_id, guessed_ability, success)
  values (p_room_id, v_me, p_target, p_guess, v_success);

  if v_success then
    perform public._adjust_time(p_room_id, p_target, -c_damage, 'stolen');
    perform public._adjust_time(p_room_id, v_me, c_reward, 'steal_reward');
    insert into public.player_notices (room_id, user_id, kind, message)
    values (p_room_id, p_target, 'stolen',
            format('誰かに時間を%s分奪われた', c_damage));
  else
    select nickname into v_myname from public.room_members
    where room_id = p_room_id and user_id = v_me;
    insert into public.player_notices (room_id, user_id, kind, message)
    values (p_room_id, p_target, 'steal_failed',
            format('%s があなたの時間を奪おうとして失敗した', v_myname));
  end if;

  return v_success;
end;
$$;


-- ---------------------------------------------------------------------
-- 6. 能力：疑惑度50以上の相手を探偵で調べるときはコスト -1分 に更新
-- ---------------------------------------------------------------------
create or replace function public.use_ability(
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
  -- 疑惑度50以上の相手を探偵で調べるときは1分安い（怪しまれている人は調べられやすい）
  if v_ability = 'detective' and public.effective_suspicion(p_room_id, p_target_user) >= 50 then
    v_cost := v_cost - 1;
  end if;
  if public._remaining_minutes(p_room_id, v_mine.dies_at) <= v_cost then
    raise exception '時間が足りません（能力の使用には%分必要です）', v_cost;
  end if;
  perform public._adjust_time(p_room_id, v_me, -v_cost, 'ability_' || v_ability);

  insert into public.ability_uses (room_id, user_id, ability, target_user_id, target_post_id, result)
  values (p_room_id, v_me, v_ability, p_target_user, p_target_post, v_result);

  return v_result;
end;
$$;


-- ---------------------------------------------------------------------
-- 7. 投稿：秘密カードを添付できる版に置き換える
-- ---------------------------------------------------------------------
drop function public.create_post(uuid, text, boolean);

create function public.create_post(
  p_room_id uuid, p_body text, p_is_anonymous boolean default false, p_secret_id bigint default null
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
  v_attached text;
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

  -- 秘密カードの添付：自分が持っているカードだけ（内容を投稿に写す。真偽は写さない）
  if p_secret_id is not null then
    if v_room.status <> 'playing' then
      raise exception '秘密情報の公開は試合中だけできます';
    end if;
    select content into v_attached from public.player_secrets
    where id = p_secret_id and room_id = p_room_id and owner_id = auth.uid();
    if v_attached is null then
      raise exception 'その秘密情報は持っていません';
    end if;
  end if;

  -- 匿名なら、投稿者の情報を posts には入れない（全員に配信されるため）
  insert into public.posts (room_id, author_id, display_name, is_anonymous, body, attached_secret_id, attached_content)
  values (
    p_room_id,
    case when p_is_anonymous then null else auth.uid() end,
    case when p_is_anonymous then null else v_name end,
    p_is_anonymous,
    v_body,
    p_secret_id,
    v_attached
  )
  returning id into v_post_id;

  -- 投稿者の対応は、誰も読めない post_authors にだけ記録する
  insert into public.post_authors (post_id, user_id) values (v_post_id, auth.uid());

  return v_post_id;
end;
$$;


revoke execute on function public.create_post(uuid, text, boolean, bigint) from public, anon;
grant execute on function public.create_post(uuid, text, boolean, bigint) to authenticated;
