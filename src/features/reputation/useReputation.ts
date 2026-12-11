import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useServerNow } from '@/features/time/useServerNow';

type Row = { room_id: string; user_id: string; trust: number; suspicion: number; suspicion_at: string };
export type Reputation = { trust: number; suspicion: number };

export const TRUSTED_LINE = 70; // 信用度がこれ以上なら「✓ 信頼」
export const SUSPICIOUS_LINE = 50; // 疑惑度がこれ以上なら手がかりなしで強奪の対象になる

// ルーム全員の信用度・疑惑度（公開情報）。疑惑度は時間で減る分を差し引いて計算する
// 計算式はサーバーの effective_suspicion と同じ。判定に使うのはサーバー側の値
export function useReputation(roomId: string, secondsPerGameMinute: number, active: boolean) {
  const [rows, setRows] = useState<Row[]>([]);
  const now = useServerNow(5000);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;

    async function reload() {
      const { data } = await supabase.from('player_reputation').select('*').eq('room_id', roomId);
      if (!cancelled && data) setRows(data as Row[]);
    }

    const channel = supabase
      .channel(`reputation:${roomId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'player_reputation', filter: `room_id=eq.${roomId}` },
        (payload) => {
          const row = payload.new as Row;
          if (!row?.user_id) return;
          setRows((prev) => [...prev.filter((r) => r.user_id !== row.user_id), row]);
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') reload();
      });

    reload();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [roomId, active]);

  // 行がまだない人は初期値（信用度50・疑惑度0）
  function get(userId: string): Reputation {
    const r = rows.find((x) => x.user_id === userId);
    if (!r) return { trust: 50, suspicion: 0 };
    const steps = Math.floor((now - new Date(r.suspicion_at).getTime()) / 1000 / (10 * secondsPerGameMinute));
    return { trust: r.trust, suspicion: Math.max(0, r.suspicion - 5 * steps) };
  }

  return get;
}
