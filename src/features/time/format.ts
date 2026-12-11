// 残りミリ秒 → ゲーム内時間「分:秒」（例：倍率15なら、現実15秒 = ゲーム1分）
export function formatGameTime(remainingMs: number, secondsPerGameMinute: number): string {
  const gameSeconds = Math.max(0, Math.floor((remainingMs / 1000 / secondsPerGameMinute) * 60));
  const m = Math.floor(gameSeconds / 60);
  const s = gameSeconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// 残りミリ秒 → 現実の時間「分:秒」
export function formatRealTime(remainingMs: number): string {
  const total = Math.max(0, Math.ceil(remainingMs / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
