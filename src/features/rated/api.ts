import { supabase } from '@/lib/supabase';

export type QueueStatus =
  | { status: 'none' }
  | { status: 'waiting'; waiting: number; waited_seconds: number }
  | { status: 'matched'; room_id: string };

async function rpc<T>(fn: string): Promise<T> {
  const { data, error } = await supabase.rpc(fn);
  if (error) throw new Error(error.message);
  return data as T;
}

export const joinRatedQueue = () => rpc<void>('join_rated_queue');
export const leaveRatedQueue = () => rpc<void>('leave_rated_queue');
// マッチングをサーバーに頼み、今の状況を受け取る（3秒ごとに呼ぶ）
export const pollRatedQueue = () => rpc<QueueStatus>('poll_rated_queue');

export async function fetchMyRatingChange(roomId: string, userId: string) {
  const { data } = await supabase
    .from('rating_history')
    .select('rating_before, rating_after, disconnected')
    .eq('room_id', roomId)
    .eq('user_id', userId)
    .maybeSingle();
  return data as { rating_before: number; rating_after: number; disconnected: boolean } | null;
}
