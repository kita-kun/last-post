import { Pressable, StyleSheet, Text, View } from 'react-native';

export type TabKey = 'feed' | 'status' | 'investigate' | 'market' | 'profile';

const TABS: { key: TabKey; icon: string; label: string }[] = [
  { key: 'feed', icon: '💬', label: 'FEED' },
  { key: 'status', icon: '⏱', label: 'STATUS' },
  { key: 'investigate', icon: '🔍', label: 'INVESTIGATE' },
  { key: 'market', icon: '⇄', label: 'MARKET' },
  { key: 'profile', icon: '👤', label: 'PROFILE' },
];

// 画面下部に固定する5つのタブ
export function TabBar({ active, onChange, badge }: { active: TabKey; onChange: (k: TabKey) => void; badge?: TabKey | null }) {
  return (
    <View style={styles.bar}>
      {TABS.map((t) => (
        <Pressable key={t.key} style={styles.tab} onPress={() => onChange(t.key)} hitSlop={4}>
          <Text style={styles.icon}>{t.icon}</Text>
          <Text style={[styles.label, active === t.key && styles.active]} numberOfLines={1}>
            {t.label}
          </Text>
          {badge === t.key && <View style={styles.dot} />}
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: '#222', backgroundColor: '#0b0b0f', paddingTop: 6, paddingBottom: 18 },
  tab: { flex: 1, alignItems: 'center', gap: 2 },
  icon: { fontSize: 18 },
  label: { color: '#666', fontSize: 9, fontWeight: '700', letterSpacing: 0.5 },
  active: { color: '#e5484d' },
  dot: { position: 'absolute', top: 0, right: '30%', width: 8, height: 8, borderRadius: 4, backgroundColor: '#e5484d' },
});
