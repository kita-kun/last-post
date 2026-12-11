import { router, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { Feed } from '@/features/feed/Feed';
import { useRoom } from '@/features/room/useRoom';

// ルーム画面：上にルームコードと参加者、下に LAST FEED
export default function RoomScreen() {
  const { roomId } = useLocalSearchParams<{ roomId: string }>();
  const { session } = useAuth();
  const { room, members, loading, error } = useRoom(roomId);
  const myId = session?.user.id;

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color="#fff" />
      </View>
    );
  }
  if (error || !room || !roomId) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{error ?? 'ルームが見つかりません'}</Text>
        <Pressable onPress={() => router.back()}>
          <Text style={styles.link}>ロビーに戻る</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.top}>
        <Pressable onPress={() => router.back()}>
          <Text style={styles.link}>← ロビー</Text>
        </Pressable>
        <Text style={styles.code}>ROOM {room.code}</Text>
      </View>

      <Text style={styles.label}>
        参加者 {members.length} / {room.max_players}
        {room.status === 'waiting' ? '・開始待ち' : `・${room.status}`}
      </Text>
      <View style={styles.chips}>
        {members.map((m) => (
          <View key={m.user_id} style={[styles.chip, m.user_id === myId && styles.chipMe]}>
            <Text style={styles.chipText}>
              {m.user_id === room.host_id ? '★ ' : ''}
              {m.nickname}
            </Text>
          </View>
        ))}
      </View>

      <Feed roomId={roomId} myId={myId} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0b0b0f', padding: 16, paddingTop: 60 },
  center: { flex: 1, backgroundColor: '#0b0b0f', alignItems: 'center', justifyContent: 'center', gap: 16 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  code: { color: '#fff', fontSize: 18, fontWeight: '800', letterSpacing: 3 },
  label: { color: '#999', fontSize: 12, marginTop: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 8 },
  chip: { backgroundColor: '#1d1d26', borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10 },
  chipMe: { borderWidth: 1, borderColor: '#e5484d' },
  chipText: { color: '#ddd', fontSize: 13 },
  link: { color: '#e5484d', padding: 4 },
  error: { color: '#ff8a8a', textAlign: 'center' },
});
