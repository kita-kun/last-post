import { supabase } from '@/lib/supabase';

// 行動の時間コスト（表示用）。正式な値はサーバーの action_cost 関数が持っていて、支払いもサーバーが行う
export const ACTION_COST = {
  anonymous_post: 1,
  anonymous_comment: 1,
  repost: 1,
  analyze_post: 3,
  search: 2,
} as const;

// 時間譲渡：自分の時間を他のプレイヤーに渡す（生存チェック・残り時間チェックはサーバー）
export async function transferTime(roomId: string, toUserId: string, minutes: number): Promise<void> {
  const { error } = await supabase.rpc('transfer_time', {
    p_room_id: roomId,
    p_to_user: toUserId,
    p_minutes: minutes,
  });
  if (error) throw new Error(error.message);
}

export type LedgerEntry = {
  id: number;
  room_id: string;
  user_id: string;
  delta_game_minutes: number;
  reason: string;
  created_at: string;
};

// 時間の増減の理由を、画面に出す言葉に変える
export function reasonLabel(reason: string): string {
  switch (reason) {
    case 'anonymous_post':
      return '匿名投稿';
    case 'anonymous_comment':
      return '匿名コメント';
    case 'repost':
      return '拡散';
    case 'analyze_post':
      return '投稿分析';
    case 'search':
      return '情報検索';
    case 'market_buy':
      return '情報を購入';
    case 'market_sell':
      return '情報が売れた';
    case 'last_exposed':
      return 'LAST POSTで嘘を暴露された';
    case 'last_entrust_out':
      return 'LAST POSTで時間を託した';
    case 'last_entrust_in':
      return 'LAST POSTで時間を託された';
    case 'last_will':
      return '遺言で時間を受け取った';
    case 'last_attack_cost':
      return '最後の攻撃（コスト）';
    case 'last_attacked':
      return '最後の攻撃を受けた';
    case 'transfer_out':
      return '時間を渡した';
    case 'transfer_in':
      return '時間を受け取った';
    case 'steal_cost':
      return '時間強奪（コスト）';
    case 'steal_reward':
      return '時間強奪に成功';
    case 'stolen':
      return '時間を奪われた';
    case 'ability_hacker':
    case 'ability_detective':
    case 'ability_influencer':
    case 'ability_trickster':
      return '能力の使用';
    default:
      return reason;
  }
}
