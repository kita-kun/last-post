import { supabase } from '@/lib/supabase';

// 試合後の暴露データ（サーバーの get_match_reveal が返す形）
export type Reveal = {
  players: { user_id: string; nickname: string; ability: string | null }[];
  secrets: { owner: string; content: string; truth: 'true' | 'false' | 'old'; planted_by: string | null }[];
  anonymous: { type: string; body: string; author: string }[];
  attachments: { author: string; anonymous: boolean; content: string; truth: string | null; analyzed: boolean }[];
  steals: { attacker: string; target: string; guess: string; success: boolean }[];
  stealers: { nickname: string; minutes: number }[];
  spreaders: { nickname: string; count: number }[];
  abilities: { nickname: string; ability: string; result: string }[];
  winner_moments: { nickname: string; delta: number; reason: string }[];
};

// 試合が終わったあと、参加者だけが見られる
export async function fetchReveal(roomId: string): Promise<Reveal> {
  const { data, error } = await supabase.rpc('get_match_reveal', { p_room_id: roomId });
  if (error) throw new Error(error.message);
  return data as Reveal;
}
