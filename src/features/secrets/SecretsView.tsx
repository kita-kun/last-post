import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ABILITIES, fetchMyAbility, fetchMySecrets, type Ability, type Secret } from './api';

// refreshKey が変わると読み直す（検索・購入でカードが増えたとき）
type Props = { roomId: string; myId: string | undefined; show: 'ability' | 'secrets'; refreshKey?: number };

// 自分の能力、または秘密情報の一覧（タブの中にそのまま表示する版）
export function SecretsView({ roomId, myId, show, refreshKey = 0 }: Props) {
  const [ability, setAbility] = useState<Ability | null>(null);
  const [secrets, setSecrets] = useState<Secret[]>([]);

  // 試合開始の瞬間に配られている。トリックスターの偽情報が届くこともあるので20秒ごとに読み直す
  useEffect(() => {
    if (!myId) return;
    let cancelled = false;
    const load = () =>
      Promise.all([fetchMyAbility(roomId, myId), fetchMySecrets(roomId, myId)])
        .then(([a, s]) => {
          if (cancelled) return;
          setAbility(a);
          setSecrets(s);
        })
        .catch(() => {});
    load();
    const id = setInterval(load, 20000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [roomId, myId, refreshKey]);

  if (show === 'ability') {
    const info = ability ? ABILITIES[ability] : null;
    return info ? (
      <View style={styles.abilityBox}>
        <Text style={styles.label}>あなたの能力</Text>
        <Text style={styles.abilityName}>{info.label}</Text>
        <Text style={styles.abilityDesc}>{info.description}</Text>
        <Text style={styles.note}>INVESTIGATE タブの「能力を使う」から使えます</Text>
      </View>
    ) : (
      <Text style={styles.note}>能力は試合開始時に配られます</Text>
    );
  }

  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.label}>あなたが持っている秘密情報</Text>
      {secrets.length === 0 && <Text style={styles.note}>秘密情報は試合開始時に配られます</Text>}
      {secrets.map((s, i) => (
        <View key={s.id} style={styles.card}>
          <Text style={styles.cardNo}>#{i + 1}</Text>
          <Text style={styles.cardText}>{s.content}</Text>
        </View>
      ))}
      {secrets.length > 0 && (
        <Text style={styles.warning}>この中に、偽の情報が混ざっている可能性があります。どれが本物かは、あなたにも分かりません。</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { color: '#888', fontSize: 12 },
  abilityBox: { backgroundColor: '#15151c', borderRadius: 12, padding: 16, gap: 6 },
  abilityName: { color: '#fff', fontSize: 26, fontWeight: '800' },
  abilityDesc: { color: '#ccc' },
  note: { color: '#666', fontSize: 12 },
  card: { flexDirection: 'row', gap: 10, backgroundColor: '#15151c', borderRadius: 10, padding: 14 },
  cardNo: { color: '#e5484d', fontWeight: '800' },
  cardText: { color: '#fff', flex: 1, fontSize: 15 },
  warning: { color: '#e5a54d', fontSize: 12 },
});
