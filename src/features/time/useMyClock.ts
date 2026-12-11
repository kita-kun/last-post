import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

type ClockRow = { room_id: string; user_id: string; dies_at: string };

// 自分の「脱落予定時刻（dies_at）」を読み込む。試合中に時間が増減したら（将来の強奪・譲渡）自動で更新される
// RLS により、自分の行しか読めない・届かない
export function useMyClock(roomId: string | undefined, userId: string | undefined, active: boolean) {
  const [diesAt, setDiesAt] = useState<number | null>(null);

  useEffect(() => {
    if (!roomId || !userId || !active) return;
    let cancelled = false;

    async function reload() {
      const { data } = await supabase
        .from('player_clocks')
        .select('dies_at')
        .eq('room_id', roomId!)
        .eq('user_id', userId!)
        .maybeSingle();
      if (!cancelled && data) setDiesAt(new Date(data.dies_at).getTime());
    }

    const channel = supabase
      .channel(`clock:${roomId}:${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'player_clocks', filter: `room_id=eq.${roomId}` },
        (payload) => {
          const row = payload.new as Partial<ClockRow>;
          if (row.user_id === userId && row.dies_at) setDiesAt(new Date(row.dies_at).getTime());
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
  }, [roomId, userId, active]);

  return diesAt;
}
