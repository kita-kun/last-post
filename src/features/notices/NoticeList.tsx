import { StyleSheet, Text, View } from 'react-native';
import type { Notice } from './useNotices';

// 自分あての通知（時間を奪われた・強奪されかけた・匿名投稿を特定された、など）
// 通知の読み込み（useNotices）は画面側で1回だけ行い、ここには結果を渡す
export function NoticeList({ notices, limit }: { notices: Notice[]; limit: number }) {
  if (notices.length === 0) return null;

  return (
    <View style={styles.box}>
      {notices.slice(0, limit).map((n) => (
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
