import { supabase } from '@/lib/supabase';

export type MatchResult = {
  room_id: string;
  outcome: 'win' | 'draw';
  reason: 'time_up' | 'last_survivor' | 'all_dead';
  winner_ids: string[];
  decided_at: string;
};

export type ResultPlayer = {
  user_id: string;
  nickname: string;
  survived: boolean;
  final_remaining: number;
  rank: number;
  is_winner: boolean;
};

// 「決着していたら試合を終わらせて」とサーバーに頼む。
// 本当に決着しているかはサーバーが判定するので、早く呼んでも・何度呼んでも問題ない
export async function finalizeMatch(roomId: string): Promise<void> {
  await supabase.rpc('finalize_match', { p_room_id: roomId });
}

export async function fetchResult(roomId: string): Promise<{ result: MatchResult | null; players: ResultPlayer[] }> {
  const [r, p] = await Promise.all([
    supabase.from('match_results').select('*').eq('room_id', roomId).maybeSingle(),
    supabase.from('match_result_players').select('*').eq('room_id', roomId).order('rank'),
  ]);
  if (r.error) throw new Error(r.error.message);
  if (p.error) throw new Error(p.error.message);
  return { result: r.data as MatchResult | null, players: (p.data ?? []) as ResultPlayer[] };
}

export const REASON_LABEL: Record<MatchResult['reason'], string> = {
  time_up: '時間切れ',
  last_survivor: '最後の生存者',
  all_dead: '全員脱落',
};
