-- =====================================================================
-- LAST POST  試合後の暴露システム
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
-- 試合が終わったあと、参加者だけが get_match_reveal を呼べる。
-- 試合中は誰も読めなかった情報（能力・秘密の真偽・匿名の投稿者など）をまとめて返す。
--   ・誰が誰を騙していたのか   全員の能力、秘密カードの真偽、トリックスターの偽情報の送り先
--   ・誰の投稿が嘘だったのか   匿名投稿・匿名コメントの投稿者、添付カードの真偽
--   ・誰が最も時間を奪ったのか 時間強奪の成功・失敗と奪った合計
--   ・誰が最も情報を拡散させたのか 拡散した回数＋インフルエンサーの拡散回数
--   ・どの情報が勝敗に影響したのか 勝者の時間が大きく動いた出来事トップ3
-- =====================================================================

-- トリックスターが作った偽情報に、作った人を記録する列
alter table public.player_secrets add column planted_by uuid references public.profiles (id) on delete set null;


-- 能力：トリックスターの偽情報に作った人を記録する版に更新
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
    -- 作った人を記録（試合後の暴露で「誰が誰に偽情報を送ったか」を出すため）
    update public.player_secrets set planted_by = v_me
    where id = currval(pg_get_serial_sequence('public.player_secrets', 'id'));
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



create function public.get_match_reveal(p_room_id uuid)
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
        'owner', o.nickname, 'content', s.content, 'truth', t.truth, 'planted_by', pl.nickname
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
        'truth', t.truth, 'analyzed', p.verdict is not null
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

revoke execute on function public.get_match_reveal(uuid) from public, anon;
grant execute on function public.get_match_reveal(uuid) to authenticated;
