import { supabase } from '@/lib/supabase';
import type { Ability } from '@/features/secrets/api';

// 能力ごとの回数とコスト（表示用）。正式な値と判定はサーバーの use_ability 関数が持つ
export const ABILITY_RULES: Record<Ability, { limit: number; cost: number; howTo: string }> = {
  hacker: { limit: 2, cost: 3, howTo: '匿名投稿を1つ選ぶと、投稿者が分かる' },
  detective: { limit: 2, cost: 3, howTo: 'プレイヤーを1人選ぶと、その人の秘密情報を1枚のぞける（疑惑度50以上の相手なら1分安い）' },
  influencer: { limit: 3, cost: 1, howTo: '自分の投稿を1つ選ぶと、60秒間フィードの一番上に固定される' },
  trickster: { limit: 2, cost: 2, howTo: '「〇〇の能力は△△」という偽情報を作り、ランダムな誰かに送り込む' },
};

export type AbilityUse = { id: number; ability: string; result: string; created_at: string };

// 能力を使う（名前が use で始まると React のフックと間違われるため activate にしている）
export async function activateAbility(
  roomId: string,
  params: { targetUser?: string; targetPost?: number; claimAbility?: Ability },
): Promise<string> {
  const { data, error } = await supabase.rpc('use_ability', {
    p_room_id: roomId,
    p_target_user: params.targetUser ?? null,
    p_target_post: params.targetPost ?? null,
    p_claim_ability: params.claimAbility ?? null,
  });
  if (error) throw new Error(error.message);
  return data as string;
}

// 自分の能力の使用履歴（RLSにより本人の分だけ）
export async function fetchMyAbilityUses(roomId: string, userId: string): Promise<AbilityUse[]> {
  const { data, error } = await supabase
    .from('ability_uses')
    .select('id, ability, result, created_at')
    .eq('room_id', roomId)
    .eq('user_id', userId)
    .order('id', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as AbilityUse[];
}
