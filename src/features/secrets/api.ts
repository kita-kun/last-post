import { supabase } from '@/lib/supabase';

export type Ability = 'hacker' | 'detective' | 'influencer' | 'trickster';

// 能力の名前と説明（企画書より）。効果はまだ実装していない
export const ABILITIES: Record<Ability, { label: string; description: string }> = {
  hacker: { label: 'ハッカー', description: '匿名投稿の発信者を特定する能力' },
  detective: { label: '探偵', description: '他プレイヤーの秘密情報を調査する能力' },
  influencer: { label: 'インフルエンサー', description: '投稿の拡散力を高める能力' },
  trickster: { label: 'トリックスター', description: '偽情報を作成し、他人の調査を妨害する能力' },
};

export type Secret = {
  id: number;
  kind: string;
  subject_user_id: string | null;
  content: string;
  display_order: number;
};

// 自分の能力（RLSにより、自分の分しか読めない）
export async function fetchMyAbility(roomId: string, userId: string): Promise<Ability | null> {
  const { data, error } = await supabase
    .from('player_roles')
    .select('ability')
    .eq('room_id', roomId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.ability as Ability | undefined) ?? null;
}

// 自分の秘密情報（真偽は含まれない。サーバーの別テーブルにあり、誰も読めない）
export async function fetchMySecrets(roomId: string, userId: string): Promise<Secret[]> {
  const { data, error } = await supabase
    .from('player_secrets')
    .select('id, kind, subject_user_id, content, display_order')
    .eq('room_id', roomId)
    .eq('owner_id', userId)
    .order('display_order');
  if (error) throw new Error(error.message);
  return (data ?? []) as Secret[];
}
