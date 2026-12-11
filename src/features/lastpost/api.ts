import { supabase } from '@/lib/supabase';

export type LastPostAction = 'reveal' | 'expose' | 'entrust' | 'attack';

// LAST POSTの調整値（表示用）。正式な値と判定はサーバーの create_last_post 関数が持つ
export const LAST_POST = {
  windowSec: 60, // 試合終了の何秒前から使えるか
  exposeDamage: 5,
  willMinutes: 5,
  attackCost: 3,
  attackAlive: 6,
  attackDead: 3,
} as const;

export const ACTION_INFO: Record<LastPostAction, { label: string; alive: string; dead: string }> = {
  reveal: { label: '秘密を公開', alive: '自分の秘密カードを1枚公開する（無料）', dead: '自分の秘密カードを1枚公開する（無料）' },
  expose: {
    label: '嘘を暴露',
    alive: `秘密カード付きの投稿を無料で分析。偽物なら投稿者の信用度-15・時間-${LAST_POST.exposeDamage}分`,
    dead: `秘密カード付きの投稿を無料で分析。偽物なら投稿者の信用度-15・時間-${LAST_POST.exposeDamage}分`,
  },
  entrust: { label: '時間を託す', alive: '自分の時間を1〜10分、誰かに渡す', dead: `遺言として${LAST_POST.willMinutes}分を誰かに贈る` },
  attack: {
    label: '最後の攻撃',
    alive: `${LAST_POST.attackCost}分払って、相手の時間を-${LAST_POST.attackAlive}分`,
    dead: `無料で、相手の時間を-${LAST_POST.attackDead}分`,
  },
};

export async function createLastPost(
  roomId: string,
  body: string,
  action: LastPostAction,
  opts: { targetUser?: string; targetPost?: number; secretId?: number; minutes?: number },
): Promise<void> {
  const { error } = await supabase.rpc('create_last_post', {
    p_room_id: roomId,
    p_body: body,
    p_action: action,
    p_target_user: opts.targetUser ?? null,
    p_target_post: opts.targetPost ?? null,
    p_secret_id: opts.secretId ?? null,
    p_minutes: opts.minutes ?? null,
  });
  if (error) throw new Error(error.message);
}

// 自分がもうLAST POSTを使ったか
export async function hasUsedLastPost(roomId: string, userId: string): Promise<boolean> {
  const { data } = await supabase.from('last_posts').select('user_id').eq('room_id', roomId).eq('user_id', userId).maybeSingle();
  return data !== null;
}
