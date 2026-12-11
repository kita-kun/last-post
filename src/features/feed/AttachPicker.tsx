import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { fetchMySecrets, type Secret } from '@/features/secrets/api';

type Props = { roomId: string; myId: string; selected: Secret | null; onSelect: (s: Secret | null) => void };

// 投稿に添付する秘密カードを選ぶ（試合中のみ）
export function AttachPicker({ roomId, myId, selected, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const [secrets, setSecrets] = useState<Secret[]>([]);

  async function openPicker() {
    setOpen(true);
    try {
      setSecrets(await fetchMySecrets(roomId, myId));
    } catch {
      setSecrets([]);
    }
  }

  return (
    <>
      {selected ? (
        <Pressable style={styles.selected} onPress={() => onSelect(null)}>
          <Text style={styles.selectedText} numberOfLines={1}>
            📎 {selected.content}　✕
          </Text>
        </Pressable>
      ) : (
        <Pressable onPress={openPicker} hitSlop={8}>
          <Text style={styles.link}>📎 秘密を添付</Text>
        </Pressable>
      )}

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} />
        <View style={styles.sheet}>
          <Text style={styles.title}>添付する秘密情報</Text>
          <Text style={styles.note}>
            添付した情報は全員に公開されます。誰かに「投稿分析」されて偽物と分かると、あなたの信用度が下がります（匿名投稿を除く）。
          </Text>
          <ScrollView contentContainerStyle={{ gap: 8 }}>
            {secrets.map((s) => (
              <Pressable
                key={s.id}
                style={styles.card}
                onPress={() => {
                  onSelect(s);
                  setOpen(false);
                }}
              >
                <Text style={styles.cardText}>{s.content}</Text>
              </Pressable>
            ))}
            {secrets.length === 0 && <Text style={styles.note}>秘密情報がありません</Text>}
          </ScrollView>
          <Pressable style={styles.close} onPress={() => setOpen(false)}>
            <Text style={styles.closeText}>閉じる</Text>
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  link: { color: '#e5a54d', fontSize: 13 },
  selected: { backgroundColor: '#2a2216', borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10, maxWidth: 260 },
  selectedText: { color: '#e5a54d', fontSize: 12 },
  backdrop: { flex: 1, backgroundColor: '#0009' },
  sheet: {
    backgroundColor: '#15151c',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 20,
    paddingBottom: 36,
    gap: 10,
    maxHeight: '70%',
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  title: { color: '#fff', fontSize: 18, fontWeight: '800' },
  note: { color: '#999', fontSize: 12, lineHeight: 18 },
  card: { backgroundColor: '#24242f', borderRadius: 10, padding: 14 },
  cardText: { color: '#fff' },
  close: { alignItems: 'center', padding: 8 },
  closeText: { color: '#aaa' },
});
