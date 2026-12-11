import { StyleSheet, Text, View } from 'react-native';
import type { Room } from '@/features/room/api';
import { formatGameTime, formatRealTime } from './format';
import { useMyClock } from './useMyClock';
import { useServerNow } from './useServerNow';

export type MatchPhase = 'waiting' | 'alive' | 'dead' | 'finished';

// 残り時間の表示。計算に使うのはサーバーが決めた時刻（dies_at・ends_at）と、補正済みの現在時刻だけ
export function useMatchState(room: Room, myId: string | undefined) {
  const playing = room.status !== 'waiting';
  const now = useServerNow();
  const diesAt = useMyClock(room.id, myId, playing);
  const endsAt = room.ends_at ? new Date(room.ends_at).getTime() : null;

  let phase: MatchPhase = 'waiting';
  if (playing) {
    if (room.status === 'finished' || (endsAt !== null && now >= endsAt)) phase = 'finished';
    else if (diesAt !== null && now >= diesAt) phase = 'dead';
    else phase = 'alive';
  }
  return { phase, now, diesAt, endsAt };
}

export type MatchState = ReturnType<typeof useMatchState>;

// 表示だけを担当。状態の計算は画面側で useMatchState を1回だけ呼んで渡す（購読の重複を防ぐ）
export function MatchTimer({ room, state }: { room: Room; state: MatchState }) {
  const { phase, now, diesAt, endsAt } = state;
  if (phase === 'waiting') return null;

  const myRemaining = diesAt !== null ? diesAt - now : null;
  const danger = myRemaining !== null && myRemaining < 10 * room.seconds_per_game_minute * 1000; // 残り10ゲーム分未満

  return (
    <View style={styles.box}>
      <View style={styles.col}>
        <Text style={styles.label}>あなたの残り時間</Text>
        {phase === 'dead' ? (
          <Text style={[styles.big, styles.red]}>脱落</Text>
        ) : (
          <Text style={[styles.big, danger && styles.red]}>
            {myRemaining === null ? '--:--' : formatGameTime(myRemaining, room.seconds_per_game_minute)}
          </Text>
        )}
      </View>
      <View style={styles.col}>
        <Text style={styles.label}>試合終了まで</Text>
        <Text style={styles.small}>
          {phase === 'finished' ? '試合終了' : endsAt !== null ? formatRealTime(endsAt - now) : '--:--'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: '#15151c', borderRadius: 10, padding: 12, marginBottom: 8 },
  col: { gap: 2 },
  label: { color: '#888', fontSize: 11 },
  big: { color: '#fff', fontSize: 32, fontWeight: '800', fontVariant: ['tabular-nums'] },
  small: { color: '#ddd', fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'], textAlign: 'right' },
  red: { color: '#e5484d' },
});
