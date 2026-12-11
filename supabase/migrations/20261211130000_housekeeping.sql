-- =====================================================================
-- LAST POST  退出・データの掃除・アカウント削除
-- ---------------------------------------------------------------------
-- 使い方：Supabase ダッシュボード → SQL Editor に全文を貼り付けて Run
--
--   leave_room        試合前のルームから抜ける（ホストが抜けたら次の人がホスト）
--   cleanup_old_data  古いデータを消す（毎日自動で動かす設定は別ファイル）
--     ・終わった試合：7日後に削除
--     ・始まらなかったルーム：1日後に削除
--     ・決着処理がされないまま放置された試合：1日後に削除
--     ・待ち行列に30分以上残っている人：削除
--     ・90日以上使われていない匿名アカウント：削除（メール紐付け済みは消さない）
--   delete_my_account 自分のアカウントと、それに付いたデータを削除する
--
--   ※保存期間（7日・1日・90日）は仮の値。プライバシーポリシーと合わせて決める
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. ルームから抜ける（試合前のみ）
-- ---------------------------------------------------------------------
create function public.leave_room(p_room_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_room     public.rooms%rowtype;
  v_new_host uuid;
begin
  select * into v_room from public.rooms where id = p_room_id for update;
  if not found or not public.is_room_member(p_room_id) then
    raise exception 'このルームに参加していません';
  end if;
  if v_room.status <> 'waiting' then
    raise exception '試合が始まったあとは抜けられません';
  end if;

  delete from public.room_members where room_id = p_room_id and user_id = auth.uid();

  if v_room.host_id = auth.uid() then
    -- 残っている人間のうち、一番早く入った人を次のホストにする（NPCはホストにしない）
    select m.user_id into v_new_host from public.room_members m
    where m.room_id = p_room_id and not exists (select 1 from public.npc_bots b where b.user_id = m.user_id)
    order by m.joined_at limit 1;

    if v_new_host is null then
      delete from public.rooms where id = p_room_id;   -- 人間がいなくなったらルームごと消す
    else
      update public.rooms set host_id = v_new_host where id = p_room_id;
    end if;
  end if;
end;
$$;


-- ---------------------------------------------------------------------
-- 2. 古いデータの掃除（ルームを消すと、投稿・秘密情報など試合のデータもまとめて消える）
-- ---------------------------------------------------------------------
create function public.cleanup_old_data()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_rooms int;
  v_queue int;
  v_users int;
begin
  delete from public.rooms
  where (status = 'finished' and coalesce(ends_at, created_at) < now() - interval '7 days')
     or (status = 'waiting'  and created_at < now() - interval '1 day')
     or (status = 'playing'  and ends_at < now() - interval '1 day');
  get diagnostics v_rooms = row_count;

  delete from public.rated_queue where room_id is null and joined_at < now() - interval '30 minutes';
  get diagnostics v_queue = row_count;

  -- 90日以上使われていない匿名アカウント（NPCは除く）
  delete from auth.users u
  where coalesce(u.is_anonymous, false)
    and coalesce(u.last_sign_in_at, u.created_at) < now() - interval '90 days'
    and not exists (select 1 from public.npc_bots b where b.user_id = u.id);
  get diagnostics v_users = row_count;

  return jsonb_build_object('rooms', v_rooms, 'queue', v_queue, 'anonymous_users', v_users);
end;
$$;

-- 掃除はアプリからは呼べない（自動実行とSQL Editorからだけ）
revoke execute on function public.cleanup_old_data() from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 3. アカウント削除（自分のログイン情報を消すと、プロフィール・レート・参加記録も消える）
-- ---------------------------------------------------------------------
create function public.delete_my_account()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'ログインが必要です';
  end if;
  if exists (select 1 from public.npc_bots where user_id = auth.uid()) then
    raise exception 'NPCは削除できません';
  end if;
  -- ホストをしている試合前のルームは、先に抜けておく（次の人にホストを渡す）
  perform public.leave_room(r.id) from public.rooms r
  where r.host_id = auth.uid() and r.status = 'waiting';

  delete from auth.users where id = auth.uid();
end;
$$;


revoke execute on function public.leave_room(uuid), public.delete_my_account() from public, anon;
grant execute on function public.leave_room(uuid), public.delete_my_account() to authenticated;
