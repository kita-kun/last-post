import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { joinRatedQueue, leaveRatedQueue, pollRatedQueue, type QueueStatus } from '@/features/rated/api';

// レート対戦の待機画面：待ち行列に入り、マッチングが決まったらルームへ移動する
export default function RatedQueueScreen() {
  const [status, setStatus] = useState<QueueStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const moved = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | undefined;

    async function poll() {
      try {
        const s = await pollRatedQueue();
        if (cancelled) return;
        setStatus(s);
        if (s.status === 'matched' && !moved.current) {
          moved.current = true;
          router.replace({ pathname: '/room/[roomId]', params: { roomId: s.room_id } });
        }
      } catch {
        // 一時的な通信エラーは次の確認で回復する
      }
    }

    joinRatedQueue()
      .then(() => {
        poll();
        timer = setInterval(poll, 3000);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : '参加できませんでした'));

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, []);

  async function onCancel() {
    await leaveRatedQueue().catch(() => {});
    if (router.canGoBack()) router.back();
    else router.replace('/lobby');
  }

  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{error}</Text>
        <Pressable style={styles.button} onPress={() => router.replace('/account')}>
          <Text style={styles.buttonText}>アカウント画面へ</Text>
        </Pressable>
        <Pressable onPress={() => router.replace('/lobby')}>
          <Text style={styles.link}>ロビーに戻る</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.center}>
      <Text style={styles.title}>RATED MATCH</Text>
      <ActivityIndicator color="#e5484d" />
      {status?.status === 'waiting' ? (
        <>
          <Text style={styles.big}>{status.waiting}人 待機中</Text>
          <Text style={styles.sub}>待ち時間 {status.waited_seconds}秒</Text>
          <Text style={styles.note}>8人そろうとすぐに開始します。60秒待って4人以上いれば開始します。</Text>
        </>
      ) : (
        <Text style={styles.sub}>マッチングを探しています…</Text>
      )}
      <Pressable style={styles.cancel} onPress={onCancel}>
        <Text style={styles.cancelText}>キャンセル</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, backgroundColor: '#0b0b0f', alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 },
  title: { color: '#fff', fontSize: 28, fontWeight: '900', letterSpacing: 4 },
  big: { color: '#fff', fontSize: 32, fontWeight: '800' },
  sub: { color: '#aaa' },
  note: { color: '#666', fontSize: 12, textAlign: 'center' },
  cancel: { marginTop: 24, borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingVertical: 10, paddingHorizontal: 24 },
  cancelText: { color: '#ccc' },
  error: { color: '#ff8a8a', textAlign: 'center' },
  button: { backgroundColor: '#e5484d', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 20 },
  buttonText: { color: '#fff', fontWeight: '700' },
  link: { color: '#e5484d' },
});
