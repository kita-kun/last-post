import { StyleSheet, Text, View } from 'react-native';
import { useNotices } from './useNotices';

// 自分あての通知（直近2件）。時間を奪われた・強奪されかけた、など
export function NoticeList({ roomId, active }: { roomId: string; active: boolean }) {
  const notices = useNotices(roomId, active);
  if (!active || notices.length === 0) return null;

  return (
    <View style={styles.box}>
      {notices.slice(0, 2).map((n) => (
        <Text key={n.id} style={styles.notice}>
          ⚠ {n.message}（{new Date(n.created_at).toLocaleTimeString('ja-JP')}）
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: '#e5484d22', borderRadius: 8, padding: 10, marginBottom: 8, gap: 4 },
  notice: { color: '#ffb4b4', fontSize: 13 },
});
