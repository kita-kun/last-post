import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';

// 最初に表示されるタイトル画面とニックネーム登録
export default function TitleScreen() {
  const { session, nickname, loading, error, saveNickname } = useAuth();
  const [input, setInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color="#fff" />
      </View>
    );
  }
  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{error}</Text>
      </View>
    );
  }

  async function onSave() {
    setSaving(true);
    setMessage(null);
    try {
      await saveNickname(input);
      setInput('');
    } catch (e) {
      // サーバーが返したエラー文（例：「1〜12文字にしてください」）をそのまま表示
      setMessage(e instanceof Error ? e.message : '保存に失敗しました');
    } finally {
      setSaving(false);
    }
  }

  const disabled = saving || input.trim() === '';

  return (
    <View style={styles.center}>
      <Text style={styles.title}>LAST POST</Text>
      <Text style={styles.tagline}>その投稿が、誰かの寿命を奪う。</Text>

      <Text style={styles.welcome}>
        {nickname ? `ようこそ、${nickname}` : 'ニックネームを登録してください'}
      </Text>

      <TextInput
        style={styles.input}
        value={input}
        onChangeText={setInput}
        placeholder="ニックネーム（1〜12文字）"
        placeholderTextColor="#777"
        maxLength={12}
      />
      <Pressable style={[styles.button, disabled && styles.buttonDisabled]} onPress={onSave} disabled={disabled}>
        <Text style={styles.buttonText}>{nickname ? '変更する' : '登録する'}</Text>
      </Pressable>
      {message && <Text style={styles.error}>{message}</Text>}

      {nickname && (
        <Pressable style={[styles.button, styles.startButton]} onPress={() => router.push('/lobby')}>
          <Text style={styles.buttonText}>はじめる</Text>
        </Pressable>
      )}

      <Text style={styles.legal}>
        <Text onPress={() => router.push('/terms')}>利用規約</Text>
        {'　・　'}
        <Text onPress={() => router.push('/privacy')}>プライバシーポリシー</Text>
      </Text>

      {/* 動作確認用：再起動しても同じIDなら、ログインが保たれている */}
      <Text style={styles.debug}>プレイヤーID：{session?.user.id.slice(0, 8)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, backgroundColor: '#0b0b0f', alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 },
  title: { color: '#fff', fontSize: 40, fontWeight: '800', letterSpacing: 4 },
  tagline: { color: '#e5484d', fontSize: 14, marginBottom: 24 },
  welcome: { color: '#ddd', fontSize: 16 },
  input: { width: '100%', borderWidth: 1, borderColor: '#333', borderRadius: 8, padding: 12, color: '#fff', fontSize: 16 },
  button: { width: '100%', backgroundColor: '#e5484d', borderRadius: 8, padding: 14, alignItems: 'center' },
  buttonDisabled: { opacity: 0.4 },
  startButton: { backgroundColor: '#fff2', marginTop: 12 },
  buttonText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  error: { color: '#ff8a8a', textAlign: 'center' },
  debug: { color: '#555', fontSize: 12, marginTop: 32 },
  legal: { color: '#777', fontSize: 12, textDecorationLine: 'underline', marginTop: 16 },
});
