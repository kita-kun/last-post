import { supabase } from '@/lib/supabase';
import type { Ability } from '@/features/secrets/api';

// 時間強奪の調整値（表示用）。正式な値と判定はサーバーの steal_time 関数が持つ
export const STEAL = { cost: 2, damage: 5, reward: 3 } as const;

// 時間強奪：相手の能力を当てる。true なら成功
// 条件（手がかりの秘密情報・1試合1回・残り時間）と正解の判定は、すべてサーバーが行う
export async function stealTime(roomId: string, targetId: string, guess: Ability): Promise<boolean> {
  const { data, error } = await supabase.rpc('steal_time', {
    p_room_id: roomId,
    p_target: targetId,
    p_guess: guess,
  });
  if (error) throw new Error(error.message);
  return data as boolean;
}

// 自分がすでに挑戦した相手（RLSにより自分の攻撃記録だけ読める）
export async function fetchAttemptedTargets(roomId: string, userId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('steal_attempts')
    .select('target_id')
    .eq('room_id', roomId)
    .eq('attacker_id', userId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.target_id as string);
}
