import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { LedgerEntry } from './api';

// 自分の時間の増減履歴（RLSにより本人の分だけ読める・届く）
export function useTimeLedger(roomId: string | undefined, active: boolean) {
  const [entries, setEntries] = useState<LedgerEntry[]>([]);

  useEffect(() => {
    if (!roomId || !active) return;
    let cancelled = false;

    async function reload() {
      const { data } = await supabase
        .from('time_ledger')
        .select('*')
        .eq('room_id', roomId!)
        .order('id', { ascending: false })
        .limit(20);
      if (!cancelled && data) setEntries(data as LedgerEntry[]);
    }

    const channel = supabase
      .channel(`ledger:${roomId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'time_ledger', filter: `room_id=eq.${roomId}` },
        (payload) => {
          const added = payload.new as LedgerEntry;
          setEntries((prev) => (prev.some((e) => e.id === added.id) ? prev : [added, ...prev].slice(0, 20)));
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

  return entries;
}
