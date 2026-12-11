import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export type Notice = { id: number; room_id: string; user_id: string; kind: string; message: string; created_at: string };

// 自分あての通知（RLSにより本人の分だけ読める・届く）
export function useNotices(roomId: string | undefined, active: boolean) {
  const [notices, setNotices] = useState<Notice[]>([]);

  useEffect(() => {
    if (!roomId || !active) return;
    let cancelled = false;

    async function reload() {
      const { data } = await supabase
        .from('player_notices')
        .select('*')
        .eq('room_id', roomId!)
        .order('id', { ascending: false })
        .limit(10);
      if (!cancelled && data) setNotices(data as Notice[]);
    }

    const channel = supabase
      .channel(`notices:${roomId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'player_notices', filter: `room_id=eq.${roomId}` },
        (payload) => {
          const added = payload.new as Notice;
          setNotices((prev) => (prev.some((n) => n.id === added.id) ? prev : [added, ...prev].slice(0, 10)));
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

  return notices;
}
