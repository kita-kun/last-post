import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ABILITIES, fetchMySecrets, type Ability, type Secret } from '@/features/secrets/api';
import { fetchAttemptedTargets, STEAL, stealTime } from './api';

type Member = { user_id: string; nickname: string };
// suspiciousIds：疑惑度50以上の人（手がかりなしでも挑戦できる）
type Props = { roomId: string; myId: string | undefined; members: Member[]; alive: boolean; suspiciousIds: string[] };

const ABILITY_KEYS = Object.keys(ABILITIES) as Ability[];

// 時間強奪（推理方式）：手がかりのある相手を選び、その能力を当てる
export function StealSheet({ roomId, myId, members, alive, suspiciousIds }: Props) {
  const [open, setOpen] = useState(false);
  const [clues, setClues] = useState<Secret[]>([]);
  const [attempted, setAttempted] = useState<string[]>([]);
  const [target, setTarget] = useState<string | null>(null);
  const [guess, setGuess] = useState<Ability | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  if (!alive || !myId) return null;

  // 開くたびに、手がかり（誰かの能力についての秘密情報）と挑戦済みの相手を読み直す
  async function openSheet() {
    setTarget(null);
    setGuess(null);
    setError(null);
    setResult(null);
    setOpen(true);
    try {
      const [secrets, tried] = await Promise.all([fetchMySecrets(roomId, myId!), fetchAttemptedTargets(roomId, myId!)]);
      setClues(secrets.filter((s) => s.kind === 'ability' && s.subject_user_id));
      setAttempted(tried);
    } catch (e) {
      setError(e instanceof Error ? e.message : '読み込みに失敗しました');
    }
  }

  // 挑戦できる相手：手がかりを持っている人＋疑惑度50以上の人（重複はまとめる）
  const targetIds = [...new Set([...clues.map((c) => c.subject_user_id!), ...suspiciousIds])].filter((id) => id !== myId);
  const nameOf = (id: string) => members.find((m) => m.user_id === id)?.nickname ?? '???';
  const targetClues = clues.filter((c) => c.subject_user_id === target);

  async function onSteal() {
    if (!target || !guess) return;
    setBusy(true);
    setError(null);
    try {
      const ok = await stealTime(roomId, target, guess);
      setAttempted((prev) => [...prev, target]);
      setResult(
        ok
          ? `成功！ ${nameOf(target)} から${STEAL.damage}分を奪い、${STEAL.reward}分を手に入れた（相手にあなたの名前は知られていません）`
          : `失敗… ${nameOf(target)} の能力は「${ABILITIES[guess].label}」ではなかった。相手にあなたの名前が知られました`,
      );
      setTarget(null);
      setGuess(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '強奪できませんでした');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Pressable style={styles.openButton} onPress={openSheet} hitSlop={8}>
        <Text style={styles.openText}>時間強奪</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} />
        <View style={styles.sheet}>
          <Text style={styles.title}>時間強奪</Text>
          <Text style={styles.rule}>
            相手の能力を当てると成功。コスト{STEAL.cost}分／成功で相手−{STEAL.damage}分・自分＋{STEAL.reward}分。
            同じ相手には1試合1回だけ。失敗すると相手にあなたの名前が知られます。
          </Text>
          <ScrollView style={styles.body} contentContainerStyle={{ gap: 10 }}>
            <Text style={styles.label}>相手（能力の手がかりを持っている人・疑惑度50以上の人）</Text>
            <View style={styles.row}>
              {targetIds.length === 0 && <Text style={styles.label}>手がかりのある相手がいません</Text>}
              {targetIds.map((id) => {
                const done = attempted.includes(id);
                return (
                  <Pressable
                    key={id}
                    disabled={done}
                    style={[styles.chip, target === id && styles.chipOn, done && styles.disabled]}
                    onPress={() => setTarget(id)}
                  >
                    <Text style={styles.chipText}>
                      {nameOf(id)}
                      {suspiciousIds.includes(id) ? ' ⚠' : ''}
                      {done ? '（挑戦済み）' : ''}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {target && (
              <>
                <Text style={styles.label}>手がかり（偽物の可能性あり）</Text>
                {targetClues.length === 0 && <Text style={styles.label}>手がかりなし（疑惑度50以上のため挑戦できます）</Text>}
                {targetClues.map((c) => (
                  <Text key={c.id} style={styles.clue}>
                    「{c.content}」
                  </Text>
                ))}
                <Text style={styles.label}>{nameOf(target)} の能力は？</Text>
                <View style={styles.row}>
                  {ABILITY_KEYS.map((a) => (
                    <Pressable key={a} style={[styles.chip, guess === a && styles.chipOn]} onPress={() => setGuess(a)}>
                      <Text style={styles.chipText}>{ABILITIES[a].label}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}
            {result && <Text style={styles.result}>{result}</Text>}
            {error && <Text style={styles.error}>{error}</Text>}
          </ScrollView>

          <Pressable
            style={[styles.button, (!target || !guess || busy) && styles.disabled]}
            disabled={!target || !guess || busy}
            onPress={onSteal}
          >
            <Text style={styles.buttonText}>
              {target && guess ? `${STEAL.cost}分払って「${ABILITIES[guess].label}」で強奪する` : '相手と能力を選んでください'}
            </Text>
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
  openButton: { borderWidth: 1, borderColor: '#e5484d', backgroundColor: '#e5484d22', borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 },
  openText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  backdrop: { flex: 1, backgroundColor: '#0009' },
  sheet: {
    backgroundColor: '#15151c',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 20,
    paddingBottom: 36,
    gap: 10,
    maxHeight: '85%',
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  title: { color: '#fff', fontSize: 18, fontWeight: '800' },
  rule: { color: '#999', fontSize: 12, lineHeight: 18 },
  body: { maxHeight: 360 },
  label: { color: '#888', fontSize: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: '#24242f', borderRadius: 999, paddingVertical: 10, paddingHorizontal: 16 },
  chipOn: { backgroundColor: '#e5484d' },
  chipText: { color: '#fff', fontSize: 15 },
  clue: { color: '#e5a54d', fontSize: 14 },
  result: { color: '#fff', backgroundColor: '#24242f', borderRadius: 8, padding: 12, lineHeight: 20 },
  error: { color: '#ff8a8a' },
  button: { backgroundColor: '#e5484d', borderRadius: 10, padding: 16, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  disabled: { opacity: 0.4 },
  cancel: { alignItems: 'center', padding: 8 },
  cancelText: { color: '#aaa' },
});
