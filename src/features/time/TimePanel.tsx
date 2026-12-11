import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { reasonLabel, transferTime } from './api';
import { useTimeLedger } from './useTimeLedger';

type Member = { user_id: string; nickname: string };
type Props = {
  roomId: string;
  myId: string | undefined;
  members: Member[];
  alive: boolean;
  active: boolean;
  historyLimit?: number; // 履歴を何件まで表示するか
};

const AMOUNTS = [1, 3, 5];

// 時間の履歴（直近3件）と、時間譲渡のボタン
// 譲渡の操作は、下からせり出すシート（Modal）で行う。狭いスマホ画面でも他の表示と場所を取り合わない
export function TimePanel({ roomId, myId, members, alive, active, historyLimit = 3 }: Props) {
  const entries = useTimeLedger(roomId, active);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<string | null>(null);
  const [amount, setAmount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (!active) return null;
  const others = members.filter((m) => m.user_id !== myId);
  const targetName = others.find((m) => m.user_id === target)?.nickname;

  function openSheet() {
    setTarget(null);
    setAmount(1);
    setError(null);
    setOpen(true);
  }

  async function onTransfer() {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await transferTime(roomId, target, amount);
      setDone(`${targetName} に ${amount}分 渡しました`);
      setOpen(false);
    } catch (e) {
      // 失敗の理由（時間が足りない・相手が脱落しているなど）はサーバーの文をそのまま表示
      setError(e instanceof Error ? e.message : '譲渡できませんでした');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.box}>
      <View style={styles.headRow}>
        <View style={styles.entries}>
          {entries.length === 0 && <Text style={styles.done}>まだ時間の増減はありません</Text>}
          {entries.slice(0, historyLimit).map((e) => (
            <Text key={e.id} style={[styles.entry, e.delta_game_minutes > 0 ? styles.plus : styles.minus]}>
              {e.delta_game_minutes > 0 ? '+' : ''}
              {Number(e.delta_game_minutes)}分 {reasonLabel(e.reason)}
            </Text>
          ))}
          {done && <Text style={styles.done}>{done}</Text>}
        </View>
        {alive && (
          <Pressable style={styles.openButton} onPress={openSheet} hitSlop={8}>
            <Text style={styles.openText}>時間を渡す</Text>
          </Pressable>
        )}
      </View>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} />
        <View style={styles.sheet}>
          <Text style={styles.title}>時間を渡す</Text>
          <ScrollView style={styles.sheetBody} contentContainerStyle={{ gap: 10 }}>
            <Text style={styles.label}>渡す相手</Text>
            <View style={styles.row}>
              {others.length === 0 && <Text style={styles.label}>他のプレイヤーがいません</Text>}
              {others.map((m) => (
                <Pressable
                  key={m.user_id}
                  style={[styles.chip, target === m.user_id && styles.chipOn]}
                  onPress={() => setTarget(m.user_id)}
                >
                  <Text style={styles.chipText}>{m.nickname}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.label}>渡す時間（ゲーム内の分）</Text>
            <View style={styles.row}>
              {AMOUNTS.map((a) => (
                <Pressable key={a} style={[styles.chip, amount === a && styles.chipOn]} onPress={() => setAmount(a)}>
                  <Text style={styles.chipText}>{a}分</Text>
                </Pressable>
              ))}
            </View>
            {error && <Text style={styles.error}>{error}</Text>}
          </ScrollView>
          <Pressable
            style={[styles.button, (!target || busy) && styles.disabled]}
            disabled={!target || busy}
            onPress={onTransfer}
          >
            <Text style={styles.buttonText}>{target ? `${targetName} に ${amount}分 渡す` : '相手を選んでください'}</Text>
          </Pressable>
          <Pressable style={styles.cancel} onPress={() => setOpen(false)}>
            <Text style={styles.cancelText}>キャンセル</Text>
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginBottom: 8 },
  headRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  entries: { flex: 1, gap: 2 },
  entry: { fontSize: 13, paddingVertical: 2 },
  plus: { color: '#46a758' },
  minus: { color: '#e5484d' },
  done: { color: '#ddd', fontSize: 12 },
  openButton: { borderWidth: 1, borderColor: '#e5484d', borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 },
  openText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  backdrop: { flex: 1, backgroundColor: '#0009' },
  sheet: {
    backgroundColor: '#15151c',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 20,
    paddingBottom: 36,
    gap: 12,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  sheetBody: { maxHeight: 320 },
  title: { color: '#fff', fontSize: 18, fontWeight: '800' },
  label: { color: '#888', fontSize: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: '#24242f', borderRadius: 999, paddingVertical: 10, paddingHorizontal: 16 },
  chipOn: { backgroundColor: '#e5484d' },
  chipText: { color: '#fff', fontSize: 15 },
  button: { backgroundColor: '#e5484d', borderRadius: 10, padding: 16, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  disabled: { opacity: 0.4 },
  cancel: { alignItems: 'center', padding: 8 },
  cancelText: { color: '#aaa' },
  error: { color: '#ff8a8a' },
});
