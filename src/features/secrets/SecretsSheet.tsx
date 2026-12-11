import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ABILITIES, fetchMyAbility, fetchMySecrets, type Ability, type Secret } from './api';

type Props = { roomId: string; myId: string | undefined; active: boolean };

// 「能力・秘密」ボタンと、自分の能力・秘密情報を見るシート
export function SecretsSheet({ roomId, myId, active }: Props) {
  const [open, setOpen] = useState(false);
  const [ability, setAbility] = useState<Ability | null>(null);
  const [secrets, setSecrets] = useState<Secret[]>([]);
  const [error, setError] = useState<string | null>(null);

  // 試合が始まったら読み込む（配布は試合開始の瞬間にサーバーで済んでいる）
  useEffect(() => {
    if (!active || !myId) return;
    let cancelled = false;
    Promise.all([fetchMyAbility(roomId, myId), fetchMySecrets(roomId, myId)])
      .then(([a, s]) => {
        if (cancelled) return;
        setAbility(a);
        setSecrets(s);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : '読み込みに失敗しました'));
    return () => {
      cancelled = true;
    };
  }, [roomId, myId, active]);

  if (!active) return null;
  const info = ability ? ABILITIES[ability] : null;

  return (
    <>
      <Pressable style={styles.openButton} onPress={() => setOpen(true)} hitSlop={8}>
        <Text style={styles.openText}>能力・秘密 {info ? `（${info.label}）` : ''}</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} />
        <View style={styles.sheet}>
          <ScrollView contentContainerStyle={{ gap: 12 }}>
            <Text style={styles.label}>あなたの能力</Text>
            {info ? (
              <View style={styles.abilityBox}>
                <Text style={styles.abilityName}>{info.label}</Text>
                <Text style={styles.abilityDesc}>{info.description}</Text>
                <Text style={styles.note}>※能力の効果は今後実装します</Text>
              </View>
            ) : (
              <Text style={styles.note}>まだ配られていません</Text>
            )}

            <Text style={styles.label}>あなたが持っている秘密情報</Text>
            {secrets.map((s, i) => (
              <View key={s.id} style={styles.card}>
                <Text style={styles.cardNo}>#{i + 1}</Text>
                <Text style={styles.cardText}>{s.content}</Text>
              </View>
            ))}
            <Text style={styles.warning}>
              この中に、偽の情報が混ざっている可能性があります。どれが本物かは、あなたにも分かりません。
            </Text>
            {error && <Text style={styles.error}>{error}</Text>}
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
  openButton: { alignSelf: 'flex-start', borderWidth: 1, borderColor: '#555', borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14, marginBottom: 8 },
  openText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  backdrop: { flex: 1, backgroundColor: '#0009' },
  sheet: {
    backgroundColor: '#15151c',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 20,
    paddingBottom: 36,
    maxHeight: '80%',
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  label: { color: '#888', fontSize: 12 },
  abilityBox: { backgroundColor: '#1d1d26', borderRadius: 10, padding: 14, gap: 4 },
  abilityName: { color: '#fff', fontSize: 22, fontWeight: '800' },
  abilityDesc: { color: '#ccc' },
  note: { color: '#666', fontSize: 11 },
  card: { flexDirection: 'row', gap: 10, backgroundColor: '#1d1d26', borderRadius: 10, padding: 14 },
  cardNo: { color: '#e5484d', fontWeight: '800' },
  cardText: { color: '#fff', flex: 1, fontSize: 15 },
  warning: { color: '#e5a54d', fontSize: 12 },
  error: { color: '#ff8a8a' },
  close: { alignItems: 'center', padding: 12, marginTop: 8 },
  closeText: { color: '#aaa' },
});
