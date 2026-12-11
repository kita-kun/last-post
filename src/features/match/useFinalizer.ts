import { useEffect } from 'react';
import { finalizeMatch } from './api';

// 試合を終わらせる係。サーバーには時間で自動実行される仕組みがないため、各端末が頼みに行く
//   ・自分が脱落したとき／試合時間が終わったとき（少し後にもう一度）
//   ・念のため15秒ごと（誰かが他人の脱落で最後の1人になったときなど）
export function useFinalizer(roomId: string, status: string, localPhase: string) {
  useEffect(() => {
    if (status !== 'playing') return;
    const id = setInterval(() => finalizeMatch(roomId).catch(() => {}), 15000);
    return () => clearInterval(id);
  }, [roomId, status]);

  useEffect(() => {
    if (status !== 'playing') return;
    if (localPhase !== 'dead' && localPhase !== 'finished') return;
    finalizeMatch(roomId).catch(() => {});
    // 端末の時計がわずかに早いと、サーバーではまだ終了前のことがあるため、2秒後にもう一度
    const retry = setTimeout(() => finalizeMatch(roomId).catch(() => {}), 2000);
    return () => clearTimeout(retry);
  }, [roomId, status, localPhase]);
}
