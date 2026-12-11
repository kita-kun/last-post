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
};

export const POST_MAX_LENGTH = 140;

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

// 投稿：サーバー関数 create_post に依頼する
// （参加者か・文字数・残り時間・連投・匿名投稿のコスト支払いは、すべてサーバーが判定する）
export async function createPost(roomId: string, body: string, anonymous = false): Promise<void> {
  const { error } = await supabase.rpc('create_post', {
    p_room_id: roomId,
    p_body: body,
    p_is_anonymous: anonymous,
  });
  if (error) throw new Error(error.message);
}
