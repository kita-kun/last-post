import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { createRoom, joinRoom } from '@/features/room/api';

// ロビー：ルームを作る or 6桁コードで参加する
export default function LobbyScreen() {
  const { nickname } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setMessage(null);
    try {
      const roomId = await action();
      router.push({ pathname: '/room/[roomId]', params: { roomId } });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'エラーが発生しました');
    } finally {
      setBusy(false);
    }
  }

  const codeValid = /^[0-9]{6}$/.test(code);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>LOBBY</Text>
      <Text style={styles.sub}>{nickname} としてプレイ</Text>

      <Pressable style={[styles.button, busy && styles.disabled]} disabled={busy} onPress={() => run(createRoom)}>
        <Text style={styles.buttonText}>ルームを作る</Text>
      </Pressable>

      <Text style={styles.or}>または</Text>

      <TextInput
        style={styles.input}
        value={code}
        onChangeText={(t) => setCode(t.replace(/[^0-9]/g, ''))}
        placeholder="6桁のルームコード"
        placeholderTextColor="#777"
        keyboardType="number-pad"
        maxLength={6}
      />
      <Pressable
        style={[styles.buttonOutline, (busy || !codeValid) && styles.disabled]}
        disabled={busy || !codeValid}
        onPress={() => run(() => joinRoom(code))}
      >
        <Text style={styles.buttonText}>コードで参加</Text>
      </Pressable>

      {message && <Text style={styles.error}>{message}</Text>}
      <Text style={styles.tip}>ひとりで遊ぶときは、ルームを作ってから「NPCを追加」を押してください</Text>

      <Pressable style={styles.rated} onPress={() => router.push('/rated')}>
        <Text style={styles.buttonText}>⚔ レート対戦（自動マッチング）</Text>
      </Pressable>
      <Pressable onPress={() => router.push('/account')} hitSlop={8}>
        <Text style={styles.accountLink}>アカウント・レート・ランキング</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0b0b0f', justifyContent: 'center', padding: 24, gap: 14 },
  title: { color: '#fff', fontSize: 32, fontWeight: '800', letterSpacing: 4, textAlign: 'center' },
  sub: { color: '#999', textAlign: 'center', marginBottom: 24 },
  button: { backgroundColor: '#e5484d', borderRadius: 8, padding: 14, alignItems: 'center' },
  buttonOutline: { borderWidth: 1, borderColor: '#e5484d', borderRadius: 8, padding: 14, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  or: { color: '#666', textAlign: 'center', marginVertical: 8 },
  input: { borderWidth: 1, borderColor: '#333', borderRadius: 8, padding: 12, color: '#fff', fontSize: 22, textAlign: 'center', letterSpacing: 8 },
  disabled: { opacity: 0.4 },
  error: { color: '#ff8a8a', textAlign: 'center' },
  tip: { color: '#666', fontSize: 12, textAlign: 'center', marginTop: 16 },
  rated: { backgroundColor: '#24242f', borderWidth: 1, borderColor: '#f5c542', borderRadius: 8, padding: 14, alignItems: 'center', marginTop: 16 },
  accountLink: { color: '#999', textAlign: 'center', textDecorationLine: 'underline' },
});
