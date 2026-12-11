import { useEffect, useState } from 'react';
import { serverNow, syncServerClock } from './serverClock';

// サーバー基準の現在時刻を、一定間隔で更新して返す（画面のカウントダウン用）
export function useServerNow(intervalMs = 250) {
  const [now, setNow] = useState(() => serverNow());

  useEffect(() => {
    syncServerClock().then(() => setNow(serverNow()));
    const id = setInterval(() => setNow(serverNow()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);

  return now;
}
