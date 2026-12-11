import { supabase } from '@/lib/supabase';

// DBの行の形（ステップ1で作ったテーブルに対応）
export type Room = {
  id: string;
  code: string;
  host_id: string;
  status: 'waiting' | 'playing' | 'finished';
  max_players: number;
  min_players: number;
  seconds_per_game_minute: number;
  initial_game_minutes: number;
  match_duration_seconds: number;
  has_npc: boolean; // NPCが入っている（レート対象外）
  is_rated: boolean; // レート対戦
  started_at: string | null;
  ends_at: string | null;
};

export type RoomMember = {
  room_id: string;
  user_id: string;
  nickname: string;
  joined_at: string;
};

// ルーム作成：サーバー関数 create_room を呼ぶ（6桁コードもサーバーが作る）
export async function createRoom(): Promise<string> {
  const { data, error } = await supabase.rpc('create_room');
  if (error) throw new Error(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  return row.room_id as string;
}

// コードで参加：人数上限や開始済みかどうかはサーバーが判定する
export async function joinRoom(code: string): Promise<string> {
  const { data, error } = await supabase.rpc('join_room', { p_code: code.trim() });
  if (error) throw new Error(error.message);
  return data as string;
}

// 参加しているルームの情報（RLSにより、参加していないルームは読めない）
export async function fetchRoom(roomId: string): Promise<Room | null> {
  const { data, error } = await supabase.from('rooms').select('*').eq('id', roomId).maybeSingle();
  if (error) throw new Error(error.message);
  return data as Room | null;
}

export async function fetchMembers(roomId: string): Promise<RoomMember[]> {
  const { data, error } = await supabase
    .from('room_members')
    .select('*')
    .eq('room_id', roomId)
    .order('joined_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as RoomMember[];
}

// 試合開始：ホストだけが実行できる（人数・ホストかどうかはサーバーが判定）
// 開始すると全員の dies_at（脱落予定時刻）がサーバーで決まる
export async function startMatch(roomId: string): Promise<void> {
  const { error } = await supabase.rpc('start_match', { p_room_id: roomId });
  if (error) throw new Error(error.message);
}

// 試合前のルームから抜ける（ホストが抜けたら次の人がホストになる）
export async function leaveRoom(roomId: string): Promise<void> {
  const { error } = await supabase.rpc('leave_room', { p_room_id: roomId });
  if (error) throw new Error(error.message);
}
