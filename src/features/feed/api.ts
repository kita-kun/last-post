import { supabase } from '@/lib/supabase';

// posts テーブルの行の形。匿名投稿では author_id / display_name が空になる
export type Post = {
  id: number;
  room_id: string;
  author_id: string | null;
  display_name: string | null;
  is_anonymous: boolean;
  body: string;
  created_at: string;
  boosted_until: string | null; // インフルエンサーの拡散：この時刻まで一番上に固定
  like_count: number;
  comment_count: number;
  rebuttal_count: number;
  repost_count: number;
  hidden: boolean; // 通報で非表示になった
  attached_secret_id: number | null; // 添付された秘密カード
  attached_content: string | null;
  verdict: 'true' | 'false' | 'old' | null; // 投稿分析の結果（公開）
  is_last_post: boolean; // LAST POSTイベントの投稿
  last_post_note: string | null; // 何をしたかの説明（例：「ボブに5分を託した」）
};

export type Repost = { id: number; post_id: number; room_id: string; user_id: string; nickname: string; created_at: string };

export type Comment = {
  id: number;
  post_id: number;
  author_id: string | null;
  display_name: string | null;
  is_anonymous: boolean;
  is_rebuttal: boolean;
  body: string;
  created_at: string;
};

export const POST_MAX_LENGTH = 140;

// 投稿・コメント・拡散などの操作は、すべてサーバー関数に依頼する
// （参加者か・生存しているか・回数・コストの支払いは、サーバーが判定する）
async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

// ルームの投稿を古い順に読み込む（直近100件）
export async function fetchPosts(roomId: string): Promise<Post[]> {
  const { data, error } = await supabase
    .from('posts')
    .select('*')
    .eq('room_id', roomId)
    .order('id', { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Post[]).reverse();
}

export async function fetchReposts(roomId: string): Promise<Repost[]> {
  const { data, error } = await supabase.from('reposts').select('*').eq('room_id', roomId).order('id');
  if (error) throw new Error(error.message);
  return (data ?? []) as Repost[];
}

// 自分がいいねした投稿のID
export async function fetchMyLikes(roomId: string, userId: string): Promise<number[]> {
  const { data, error } = await supabase.from('post_likes').select('post_id').eq('room_id', roomId).eq('user_id', userId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.post_id as number);
}

// 自分がブロックしているプレイヤーのID
export async function fetchMyBlocks(userId: string): Promise<string[]> {
  const { data, error } = await supabase.from('blocks').select('blocked_id').eq('blocker_id', userId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.blocked_id as string);
}

export async function fetchComments(postId: number): Promise<Comment[]> {
  const { data, error } = await supabase.from('comments').select('*').eq('post_id', postId).order('id');
  if (error) throw new Error(error.message);
  return (data ?? []) as Comment[];
}

export function createPost(roomId: string, body: string, anonymous = false, secretId: number | null = null) {
  return rpc<number>('create_post', {
    p_room_id: roomId,
    p_body: body,
    p_is_anonymous: anonymous,
    p_secret_id: secretId,
  });
}

// 投稿分析：添付された秘密カードの真偽を調べ、結果を全員に公開する（3分）
export function analyzePost(postId: number) {
  return rpc<string>('analyze_post', { p_post_id: postId });
}

export function toggleLike(postId: number) {
  return rpc<boolean>('toggle_like', { p_post_id: postId });
}

export function createComment(postId: number, body: string, anonymous: boolean, rebuttal: boolean) {
  return rpc<number>('create_comment', {
    p_post_id: postId,
    p_body: body,
    p_is_anonymous: anonymous,
    p_is_rebuttal: rebuttal,
  });
}

export function repost(postId: number) {
  return rpc<void>('repost', { p_post_id: postId });
}

export function reportPost(postId: number, reason: 'inappropriate' | 'other') {
  return rpc<boolean>('report_post', { p_post_id: postId, p_reason: reason });
}

export function setBlock(targetId: string, blocked: boolean) {
  return rpc<void>('set_block', { p_target: targetId, p_blocked: blocked });
}
