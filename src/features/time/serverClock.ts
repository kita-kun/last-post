import { supabase } from '@/lib/supabase';

// 端末の時計とサーバーの時計の差（ミリ秒）。サーバー時刻 ≒ Date.now() + offset
let offsetMs = 0;
let synced: Promise<void> | null = null;

// サーバーの現在時刻を1回取得し、通信にかかった時間の半分を足して差を求める
async function measure(): Promise<void> {
  const sentAt = Date.now();
  const { data, error } = await supabase.rpc('server_now');
  const receivedAt = Date.now();
  if (error || !data) return; // 取得できなければ差 0 のまま（表示が少しずれるだけで、判定はサーバーが行う）
  const serverMs = new Date(data as string).getTime();
  offsetMs = serverMs + (receivedAt - sentAt) / 2 - receivedAt;
}

// 何度呼ばれても、実際の計測はアプリ起動中に1回だけ
export function syncServerClock(): Promise<void> {
  if (!synced) synced = measure();
  return synced;
}

// サーバー基準の「今」
export function serverNow(): number {
  return Date.now() + offsetMs;
}
