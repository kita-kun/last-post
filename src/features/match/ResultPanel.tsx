import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { fetchResult, REASON_LABEL, type MatchResult, type ResultPlayer } from './api';
import { fetchMyRatingChange } from '@/features/rated/api';
import { RevealSheet } from './RevealSheet';

type Props = { roomId: string; myId: string | undefined; finished: boolean; rated?: boolean };

// 試合結果（ルームの状態が「終了」になったら表示）
export function ResultPanel({ roomId, myId, finished, rated = false }: Props) {
  const [result, setResult] = useState<MatchResult | null>(null);
  const [players, setPlayers] = useState<ResultPlayer[]>([]);
  const [change, setChange] = useState<{ rating_before: number; rating_after: number; disconnected: boolean } | null>(null);

  useEffect(() => {
    if (!finished) return;
    let cancelled = false;
    fetchResult(roomId)
      .then((r) => {
        if (cancelled) return;
        setResult(r.result);
        setPlayers(r.players);
      })
      .catch(() => {});
    // レート対戦なら、自分のレートの変化も読む
    if (rated && myId) fetchMyRatingChange(roomId, myId).then((c) => !cancelled && setChange(c)).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [roomId, finished, rated, myId]);

  if (!finished) return null;
  if (!result) {
    return (
      <View style={styles.box}>
        <Text style={styles.sub}>結果を集計しています…</Text>
      </View>
    );
  }

  const me = players.find((p) => p.user_id === myId);
  const headline =
    result.outcome === 'draw' ? 'DRAW' : me?.is_winner ? 'YOU WIN' : 'YOU LOSE';
  const winners = players.filter((p) => p.is_winner).map((p) => p.nickname);

  return (
    <View style={styles.box}>
      <Text style={[styles.headline, me?.is_winner && styles.win]}>{headline}</Text>
      <Text style={styles.sub}>
        {REASON_LABEL[result.reason]}
        {winners.length > 0 ? `・勝者：${winners.join('、')}` : '・勝者なし'}
      </Text>
      {change && (
        <Text style={[styles.rating, change.rating_after >= change.rating_before ? styles.ratingUp : styles.ratingDown]}>
          レート {change.rating_before} → {change.rating_after}（{change.rating_after >= change.rating_before ? '+' : ''}
          {change.rating_after - change.rating_before}）{change.disconnected ? '・切断のため最下位として計算' : ''}
        </Text>
      )}
      {players.map((p) => (
        <View key={p.user_id} style={[styles.row, p.user_id === myId && styles.rowMe]}>
          <Text style={styles.rank}>{p.rank}位</Text>
          <Text style={styles.name}>
            {p.nickname}
            {p.is_winner ? ' 👑' : ''}
          </Text>
          <Text style={styles.remain}>{p.survived ? `残り ${Number(p.final_remaining)}分` : '脱落'}</Text>
        </View>
      ))}
      <RevealSheet roomId={roomId} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: '#15151c', borderRadius: 12, padding: 16, marginBottom: 8, gap: 6 },
  headline: { color: '#fff', fontSize: 30, fontWeight: '900', letterSpacing: 4, textAlign: 'center' },
  win: { color: '#f5c542' },
  sub: { color: '#999', textAlign: 'center', marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, borderTopWidth: 1, borderTopColor: '#222' },
  rowMe: { backgroundColor: '#e5484d1a' },
  rank: { color: '#e5484d', width: 40, fontWeight: '800' },
  name: { color: '#fff', flex: 1 },
  remain: { color: '#bbb', fontVariant: ['tabular-nums'] },
  rating: { textAlign: 'center', fontWeight: '800', marginBottom: 6 },
  ratingUp: { color: '#46a758' },
  ratingDown: { color: '#e5484d' },
});
