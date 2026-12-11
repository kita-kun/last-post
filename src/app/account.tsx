import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  deleteMyAccount,
  fetchMyRating,
  fetchRanking,
  linkEmail,
  refreshAccount,
  setPassword,
  signIn,
  type MyRating,
  type RankingRow,
} from '@/features/account/api';
import { useAuth } from '@/features/auth/AuthProvider';

// アカウントとレート：メールアドレスの紐付け・パスワード・ログイン・自分のレート・ランキング
export default function AccountScreen() {
  const { session, nickname, isAnonymous } = useAuth();
  const myId = session?.user.id;
  const [email, setEmail] = useState('');
  const [password, setPw] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPw, setLoginPw] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [rating, setRating] = useState<MyRating | null>(null);
  const [ranking, setRanking] = useState<RankingRow[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (myId) fetchMyRating(myId).then(setRating).catch(() => {});
    fetchRanking().then(setRanking).catch(() => {});
  }, [myId]);

  async function run(action: () => Promise<void>, done: string) {
    setMessage(null);
    try {
      await action();
      setMessage(done);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '操作できませんでした');
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/lobby'))} hitSlop={12}>
        <Text style={styles.link}>← 戻る</Text>
      </Pressable>
      <Text style={styles.title}>アカウント・レート</Text>

      <View style={styles.card}>
        <Text style={styles.label}>あなた</Text>
        <Text style={styles.name}>{nickname ?? '（未登録）'}</Text>
        <Text style={isAnonymous ? styles.warn : styles.ok}>
          {isAnonymous ? '匿名アカウント（この端末でだけ使えます。レート対戦は不可）' : `メール登録済み：${session?.user.email ?? ''}`}
        </Text>
      </View>

      {message && <Text style={styles.message}>{message}</Text>}

      {isAnonymous ? (
        <View style={styles.card}>
          <Text style={styles.section}>メールアドレスを紐付ける</Text>
          <Text style={styles.hint}>
            確認メールのリンクを開くと紐付けが完了し、レート対戦に参加できます。今のニックネームや記録はそのまま引き継がれます。
          </Text>
          <TextInput style={styles.input} value={email} onChangeText={setEmail} placeholder="メールアドレス" placeholderTextColor="#666" autoCapitalize="none" keyboardType="email-address" />
          <Pressable style={styles.button} onPress={() => run(() => linkEmail(email), '確認メールを送りました。リンクを開いたら「状態を更新」を押してください')}>
            <Text style={styles.buttonText}>確認メールを送る</Text>
          </Pressable>
          <Pressable style={styles.outline} onPress={() => run(refreshAccount, '状態を更新しました')}>
            <Text style={styles.outlineText}>状態を更新</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.section}>パスワード</Text>
          <Text style={styles.hint}>別の端末からログインするときに使います（6文字以上）</Text>
          <TextInput style={styles.input} value={password} onChangeText={setPw} placeholder="新しいパスワード" placeholderTextColor="#666" secureTextEntry />
          <Pressable style={styles.button} onPress={() => run(() => setPassword(password), 'パスワードを設定しました')}>
            <Text style={styles.buttonText}>パスワードを設定</Text>
          </Pressable>
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.section}>レート</Text>
        {rating && rating.games > 0 ? (
          <>
            <Text style={styles.rating}>{rating.rating}</Text>
            <Text style={styles.hint}>
              {rating.games}戦 {rating.wins}勝
            </Text>
          </>
        ) : (
          <Text style={styles.hint}>まだレート対戦をしていません（初期値 1000）</Text>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>ランキング</Text>
        {ranking.length === 0 && <Text style={styles.hint}>まだ記録がありません</Text>}
        {ranking.map((r, i) => (
          <View key={r.user_id} style={[styles.rankRow, r.user_id === myId && styles.rankMe]}>
            <Text style={styles.rankNo}>{i + 1}</Text>
            <Text style={styles.rankName}>{r.nickname}</Text>
            <Text style={styles.rankRating}>{r.rating}</Text>
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>別のアカウントでログイン</Text>
        <Text style={styles.hint}>
          {isAnonymous ? '注意：今の匿名アカウントには戻れなくなります（先にメールを紐付けておくと安全です）' : '紐付け済みのアカウントに切り替えます'}
        </Text>
        <TextInput style={styles.input} value={loginEmail} onChangeText={setLoginEmail} placeholder="メールアドレス" placeholderTextColor="#666" autoCapitalize="none" keyboardType="email-address" />
        <TextInput style={styles.input} value={loginPw} onChangeText={setLoginPw} placeholder="パスワード" placeholderTextColor="#666" secureTextEntry />
        <Pressable style={styles.outline} onPress={() => run(() => signIn(loginEmail, loginPw), 'ログインしました')}>
          <Text style={styles.outlineText}>ログイン</Text>
        </Pressable>
      </View>
      <View style={styles.card}>
        <Text style={styles.section}>アカウントの削除</Text>
        <Text style={styles.hint}>プロフィール・レート・参加記録が削除され、元に戻せません。削除後は新しい匿名アカウントで始まります。</Text>
        {confirmDelete ? (
          <>
            <Pressable
              style={styles.danger}
              onPress={() =>
                run(async () => {
                  await deleteMyAccount();
                  router.replace('/');
                }, 'アカウントを削除しました')
              }
            >
              <Text style={styles.buttonText}>本当に削除する</Text>
            </Pressable>
            <Pressable onPress={() => setConfirmDelete(false)}>
              <Text style={styles.cancelText}>やめる</Text>
            </Pressable>
          </>
        ) : (
          <Pressable style={styles.outline} onPress={() => setConfirmDelete(true)}>
            <Text style={styles.outlineText}>アカウントを削除する</Text>
          </Pressable>
        )}
      </View>

      <Text style={styles.legal}>
        <Text onPress={() => router.push('/terms')}>利用規約</Text>
        {'　・　'}
        <Text onPress={() => router.push('/privacy')}>プライバシーポリシー</Text>
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0b0b0f' },
  content: { padding: 20, paddingTop: 60, gap: 12 },
  title: { color: '#fff', fontSize: 24, fontWeight: '900' },
  card: { backgroundColor: '#15151c', borderRadius: 12, padding: 16, gap: 8 },
  label: { color: '#888', fontSize: 12 },
  name: { color: '#fff', fontSize: 20, fontWeight: '800' },
  warn: { color: '#e5a54d', fontSize: 12 },
  ok: { color: '#46a758', fontSize: 12 },
  section: { color: '#e5484d', fontWeight: '800', letterSpacing: 1 },
  hint: { color: '#888', fontSize: 12, lineHeight: 18 },
  input: { borderWidth: 1, borderColor: '#333', borderRadius: 8, padding: 12, color: '#fff' },
  button: { backgroundColor: '#e5484d', borderRadius: 8, padding: 12, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '700' },
  outline: { borderWidth: 1, borderColor: '#e5484d', borderRadius: 8, padding: 12, alignItems: 'center' },
  outlineText: { color: '#fff', fontWeight: '700' },
  message: { color: '#ddd', textAlign: 'center' },
  rating: { color: '#fff', fontSize: 40, fontWeight: '900' },
  rankRow: { flexDirection: 'row', paddingVertical: 6, borderTopWidth: 1, borderTopColor: '#222' },
  rankMe: { backgroundColor: '#e5484d1a' },
  rankNo: { color: '#e5484d', width: 28, fontWeight: '800' },
  rankName: { color: '#fff', flex: 1 },
  rankRating: { color: '#fff', fontWeight: '700' },
  link: { color: '#e5484d' },
  danger: { backgroundColor: '#8b1e22', borderRadius: 8, padding: 12, alignItems: 'center' },
  cancelText: { color: '#aaa', textAlign: 'center', padding: 6 },
  legal: { color: '#777', fontSize: 12, textAlign: 'center', textDecorationLine: 'underline' },
});
