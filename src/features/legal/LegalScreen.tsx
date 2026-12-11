import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { LAST_UPDATED } from './texts';

type Props = { title: string; sections: { title: string; body: string }[] };

// 利用規約・プライバシーポリシーの表示
export function LegalScreen({ title, sections }: Props) {
  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} hitSlop={12}>
        <Text style={styles.link}>← 戻る</Text>
      </Pressable>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.date}>最終更新：{LAST_UPDATED}</Text>
      {sections.map((s, i) => (
        <Text key={i} style={styles.body}>
          <Text style={styles.heading}>
            {i + 1}. {s.title}
            {'\n'}
          </Text>
          {s.body}
        </Text>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0b0b0f' },
  content: { padding: 20, paddingTop: 60, gap: 16 },
  title: { color: '#fff', fontSize: 22, fontWeight: '900' },
  date: { color: '#666', fontSize: 12 },
  heading: { color: '#fff', fontWeight: '800', fontSize: 15 },
  body: { color: '#ccc', fontSize: 14, lineHeight: 22 },
  link: { color: '#e5484d' },
});
