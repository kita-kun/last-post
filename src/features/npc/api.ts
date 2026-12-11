import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

// ホストだけ・試合前だけ（判定はサーバー）
export const addNpc = (roomId: string) => rpc<string>('add_npc', { p_room_id: roomId });
export const removeNpc = (roomId: string, botId: string) => rpc<void>('remove_npc', { p_room_id: roomId, p_bot: botId });

// NPCのユーザーID一覧（NPCかどうかの表示に使う）
export function useNpcIds() {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    supabase
      .from('npc_bots')
      .select('user_id')
      .then(({ data }) => setIds((data ?? []).map((r) => r.user_id as string)));
  }, []);
  return ids;
}

// NPCを動かす係：ホストのアプリが試合中、4秒ごとにサーバーへ合図を送る
// 何をするかはサーバーが決める。ホストがアプリを閉じるとNPCは止まる（仕様）
export function useNpcDriver(roomId: string, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      supabase.rpc('npc_tick', { p_room_id: roomId }).then(() => {});
    };
    tick();
    const id = setInterval(tick, 4000);
    return () => clearInterval(id);
  }, [roomId, enabled]);
}
