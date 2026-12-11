import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { reasonLabel } from '@/features/time/api';
import { fetchReveal, type Reveal } from './reveal';

const TRUTH_LABEL: Record<string, string> = { true: '本物', false: '偽物', old: '古い情報' };

// 試合後の暴露：試合中は誰にも見えなかった情報をまとめて公開する
export function RevealSheet({ roomId }: { roomId: string }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Reveal | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function openSheet() {
    setOpen(true);
    if (data) return;
    try {
      setData(await fetchReveal(roomId));
    } catch (e) {
      setError(e instanceof Error ? e.message : '読み込めませんでした');
    }
  }

  return (
    <>
      <Pressable style={styles.openButton} onPress={openSheet}>
        <Text style={styles.openText}>🕵 暴露を見る</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} />
        <View style={styles.sheet}>
          <Text style={styles.title}>🕵 暴露</Text>
          <ScrollView contentContainerStyle={{ gap: 6, paddingBottom: 12 }}>
            {error && <Text style={styles.error}>{error}</Text>}
            {!data && !error && <Text style={styles.muted}>読み込み中…</Text>}
            {data && (
              <>
                <Section title="全員の能力">
                  {data.players.map((p) => (
                    <Line key={p.user_id} left={p.nickname} right={p.ability ?? '—'} />
                  ))}
                </Section>

                <Section title="誰が誰を騙していたのか（秘密カードの真偽）">
                  {data.secrets.map((s, i) => (
                    <Text key={i} style={styles.item}>
                      <Text style={styles.name}>{s.owner}</Text> が持っていた「{s.content}」→{' '}
                      <Text style={s.truth === 'true' ? styles.good : styles.bad}>{TRUTH_LABEL[s.truth]}</Text>
                      {s.planted_by ? <Text style={styles.bad}>（{s.planted_by} が送り込んだ偽情報）</Text> : null}
                    </Text>
                  ))}
                </Section>

                <Section title="誰の投稿が嘘だったのか">
                  {data.anonymous.length === 0 && data.attachments.length === 0 && <Text style={styles.muted}>該当なし</Text>}
                  {data.anonymous.map((a, i) => (
                    <Text key={`a${i}`} style={styles.item}>
                      匿名{a.type}「{a.body}」の投稿者は <Text style={styles.name}>{a.author}</Text>
                    </Text>
                  ))}
                  {data.attachments.map((a, i) => (
                    <Text key={`t${i}`} style={styles.item}>
                      <Text style={styles.name}>{a.author}</Text>
                      {a.anonymous ? '（匿名）' : ''} が公開した「{a.content}」→{' '}
                      <Text style={a.truth === 'true' ? styles.good : styles.bad}>{TRUTH_LABEL[a.truth ?? ''] ?? '不明'}</Text>
                      {a.analyzed ? '' : '（誰にも分析されなかった）'}
                    </Text>
                  ))}
                </Section>

                <Section title="誰が最も時間を奪ったのか">
                  {data.stealers.length === 0 && <Text style={styles.muted}>誰も時間を奪わなかった</Text>}
                  {data.stealers.map((s, i) => (
                    <Line key={i} left={`${i === 0 ? '👑 ' : ''}${s.nickname}`} right={`${s.minutes}分`} />
                  ))}
                  {data.steals.map((s, i) => (
                    <Text key={i} style={styles.small}>
                      {s.attacker} → {s.target}（「{s.guess}」と推理）：{s.success ? '成功' : '失敗'}
                    </Text>
                  ))}
                </Section>

                <Section title="誰が最も情報を拡散させたのか">
                  {data.spreaders.length === 0 && <Text style={styles.muted}>誰も拡散しなかった</Text>}
                  {data.spreaders.map((s, i) => (
                    <Line key={i} left={`${i === 0 ? '👑 ' : ''}${s.nickname}`} right={`${s.count}回`} />
                  ))}
                </Section>

                <Section title="どの出来事が勝敗に影響したのか（勝者の時間の大きな動き）">
                  {data.winner_moments.length === 0 && <Text style={styles.muted}>該当なし</Text>}
                  {data.winner_moments.map((m, i) => (
                    <Line
                      key={i}
                      left={`${m.nickname}：${reasonLabel(m.reason)}`}
                      right={`${m.delta > 0 ? '+' : ''}${Number(m.delta)}分`}
                    />
                  ))}
                </Section>

                <Section title="能力の使用">
                  {data.abilities.length === 0 && <Text style={styles.muted}>誰も能力を使わなかった</Text>}
                  {data.abilities.map((a, i) => (
                    <Text key={i} style={styles.item}>
                      <Text style={styles.name}>{a.nickname}</Text>（{a.ability}）：{a.result}
                    </Text>
                  ))}
                </Section>
              </>
            )}
          </ScrollView>
          <Pressable style={styles.close} onPress={() => setOpen(false)}>
            <Text style={styles.closeText}>閉じる</Text>
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function Line({ left, right }: { left: string; right: string }) {
  return (
    <View style={styles.line}>
      <Text style={styles.item}>{left}</Text>
      <Text style={styles.right}>{right}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  openButton: { borderWidth: 1, borderColor: '#f5c542', borderRadius: 10, padding: 12, alignItems: 'center', marginTop: 8 },
  openText: { color: '#f5c542', fontWeight: '800' },
  backdrop: { flex: 1, backgroundColor: '#0009' },
  sheet: {
    backgroundColor: '#15151c',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 20,
    paddingBottom: 32,
    height: '88%',
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  title: { color: '#fff', fontSize: 20, fontWeight: '900', marginBottom: 8 },
  section: { backgroundColor: '#1d1d26', borderRadius: 10, padding: 12, gap: 6, marginBottom: 8 },
  sectionTitle: { color: '#e5484d', fontWeight: '800', fontSize: 13, marginBottom: 2 },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  item: { color: '#ddd', fontSize: 14, lineHeight: 20, flexShrink: 1 },
  right: { color: '#fff', fontWeight: '700' },
  small: { color: '#999', fontSize: 12 },
  name: { color: '#fff', fontWeight: '700' },
  good: { color: '#46a758', fontWeight: '700' },
  bad: { color: '#e5484d', fontWeight: '700' },
  muted: { color: '#666', fontSize: 12 },
  error: { color: '#ff8a8a' },
  close: { alignItems: 'center', padding: 8 },
  closeText: { color: '#aaa' },
});
