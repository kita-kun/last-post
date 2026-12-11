import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SEARCH_COST, searchInfo } from './api';

type Member = { user_id: string; nickname: string };
type Props = { roomId: string; myId: string | undefined; members: Member[]; alive: boolean; onFound: () => void };

// 情報検索（企画書の「情報検索」）：相手の今の残り時間を調べる
export function SearchSheet({ roomId, myId, members, alive, onFound }: Props) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!alive) return null;
  const others = members.filter((m) => m.user_id !== myId);

  async function onSearch() {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await searchInfo(roomId, target));
      setTarget(null);
      onFound();
    } catch (e) {
      setError(e instanceof Error ? e.message : '検索できませんでした');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Pressable
        style={styles.openButton}
        onPress={() => {
          setOpen(true);
          setResult(null);
          setError(null);
        }}
        hitSlop={8}
      >
        <Text style={styles.openText}>情報検索（{SEARCH_COST}分）</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} />
        <View style={styles.sheet}>
          <Text style={styles.title}>情報検索</Text>
          <Text style={styles.note}>
            相手の今の残り時間が、秘密カードとして手に入ります。時間が経つと「古い情報」になります。
          </Text>
          <View style={styles.row}>
            {others.map((m) => (
              <Pressable key={m.user_id} style={[styles.chip, target === m.user_id && styles.chipOn]} onPress={() => setTarget(m.user_id)}>
                <Text style={styles.chipText}>{m.nickname}</Text>
              </Pressable>
            ))}
          </View>
          {result && <Text style={styles.result}>🔍 {result}</Text>}
          {error && <Text style={styles.error}>{error}</Text>}
          <Pressable style={[styles.button, (!target || busy) && styles.disabled]} disabled={!target || busy} onPress={onSearch}>
            <Text style={styles.buttonText}>{SEARCH_COST}分払って調べる</Text>
          </Pressable>
          <Pressable style={styles.cancel} onPress={() => setOpen(false)}>
            <Text style={styles.cancelText}>閉じる</Text>
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  openButton: { borderWidth: 1, borderColor: '#46a758', backgroundColor: '#46a75822', borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 },
  openText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  backdrop: { flex: 1, backgroundColor: '#0009' },
  sheet: { backgroundColor: '#15151c', borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 20, paddingBottom: 36, gap: 12, width: '100%', maxWidth: 480, alignSelf: 'center' },
  title: { color: '#fff', fontSize: 18, fontWeight: '800' },
  note: { color: '#999', fontSize: 12, lineHeight: 18 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: '#24242f', borderRadius: 999, paddingVertical: 10, paddingHorizontal: 16 },
  chipOn: { backgroundColor: '#46a758' },
  chipText: { color: '#fff', fontSize: 15 },
  result: { color: '#fff', backgroundColor: '#24242f', borderRadius: 8, padding: 12 },
  error: { color: '#ff8a8a' },
  button: { backgroundColor: '#46a758', borderRadius: 10, padding: 16, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '800' },
  disabled: { opacity: 0.4 },
  cancel: { alignItems: 'center', padding: 8 },
  cancelText: { color: '#aaa' },
});
