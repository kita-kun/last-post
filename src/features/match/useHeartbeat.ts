import { useEffect } from 'react';
import { supabase } from '@/lib/supabase';

// 接続の合図：試合中、15秒ごとにサーバーへ送る。レート対戦の切断判定（3分）に使われる
export function useHeartbeat(roomId: string, playing: boolean) {
  useEffect(() => {
    if (!playing) return;
    const beat = () => {
      supabase.rpc('heartbeat', { p_room_id: roomId }).then(() => {});
    };
    beat();
    const id = setInterval(beat, 15000);
    return () => clearInterval(id);
  }, [roomId, playing]);
}
