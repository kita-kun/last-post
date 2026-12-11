import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { fetchPosts, POST_MAX_LENGTH, type Post } from '@/features/feed/api';
import { fetchMySecrets, type Secret } from '@/features/secrets/api';
import { ACTION_INFO, createLastPost, hasUsedLastPost, LAST_POST, type LastPostAction } from './api';

type Member = { user_id: string; nickname: string };
type Props = {
  roomId: string;
  myId: string | undefined;
  members: Member[];
  alive: boolean; // 自分が生存しているか（脱落者も使える。内容が少し変わる）
  secondsLeft: number; // 試合終了までの秒数
};

const ACTIONS = Object.keys(ACTION_INFO) as LastPostAction[];
const MINUTES = [1, 3, 5, 10];

// LAST POST：試合終了60秒前に出る、最後の投稿権のバナーと入力シート
export function LastPostSheet({ roomId, myId, members, alive, secondsLeft }: Props) {
  const [used, setUsed] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [action, setAction] = useState<LastPostAction | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [minutes, setMinutes] = useState(3);
  const [secretId, setSecretId] = useState<number | null>(null);
  const [postId, setPostId] = useState<number | null>(null);
  const [secrets, setSecrets] = useState<Secret[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!myId) return;
    hasUsedLastPost(roomId, myId).then(setUsed).catch(() => setUsed(false));
  }, [roomId, myId]);

  if (!myId || used !== false) return null;

  async function openSheet() {
    setOpen(true);
    setError(null);
    try {
      const [s, p] = await Promise.all([fetchMySecrets(roomId, myId!), fetchPosts(roomId)]);
      setSecrets(s);
      setPosts(p.filter((x) => x.attached_content !== null && x.verdict === null));
    } catch {
      // 読み込めなくても、選べる項目が減るだけ
    }
  }

  const others = members.filter((m) => m.user_id !== myId);
  let ready = body.trim() !== '' && action !== null;
  if (action === 'reveal') ready = ready && secretId !== null;
  if (action === 'expose') ready = ready && postId !== null;
  if (action === 'entrust' || action === 'attack') ready = ready && target !== null;

  async function onSubmit() {
    if (!action) return;
    setBusy(true);
    setError(null);
    try {
      await createLastPost(roomId, body, action, {
        targetUser: target ?? undefined,
        targetPost: postId ?? undefined,
        secretId: secretId ?? undefined,
        minutes: action === 'entrust' && alive ? minutes : undefined,
      });
      setUsed(true);
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : '投稿できませんでした');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Pressable style={styles.banner} onPress={openSheet}>
        <Text style={styles.bannerTitle}>⚡ LAST POST</Text>
        <Text style={styles.bannerText}>
          {alive ? '最後の投稿権があります' : '脱落したあなたにも、最後の投稿権があります'}（あと{Math.max(0, secondsLeft)}秒）
        </Text>
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} />
        <View style={styles.sheet}>
          <Text style={styles.title}>⚡ LAST POST（あと{Math.max(0, secondsLeft)}秒）</Text>
          <ScrollView style={styles.body} contentContainerStyle={{ gap: 10 }}>
            <TextInput
              style={styles.input}
              value={body}
              onChangeText={setBody}
              placeholder="最後の一言"
              placeholderTextColor="#777"
              maxLength={POST_MAX_LENGTH}
            />
            <Text style={styles.label}>行動（1つだけ）</Text>
            {ACTIONS.map((a) => (
              <Pressable key={a} style={[styles.option, action === a && styles.optionOn]} onPress={() => setAction(a)}>
                <Text style={styles.optionTitle}>{ACTION_INFO[a].label}</Text>
                <Text style={styles.optionDesc}>{alive ? ACTION_INFO[a].alive : ACTION_INFO[a].dead}</Text>
              </Pressable>
            ))}

            {action === 'reveal' &&
              secrets.map((s) => (
                <Pressable key={s.id} style={[styles.pick, secretId === s.id && styles.pickOn]} onPress={() => setSecretId(s.id)}>
                  <Text style={styles.pickText}>{s.content}</Text>
                </Pressable>
              ))}

            {action === 'expose' && (
              <>
                {posts.length === 0 && <Text style={styles.label}>暴露できる投稿（秘密カード付き・未分析）がありません</Text>}
                {posts.map((p) => (
                  <Pressable key={p.id} style={[styles.pick, postId === p.id && styles.pickOn]} onPress={() => setPostId(p.id)}>
                    <Text style={styles.pickText} numberOfLines={2}>
                      {p.is_anonymous ? '匿名' : p.display_name}：📎 {p.attached_content}
                    </Text>
                  </Pressable>
                ))}
              </>
            )}

            {(action === 'entrust' || action === 'attack') && (
              <>
                <Text style={styles.label}>相手（生存している人）</Text>
                <View style={styles.row}>
                  {others.map((m) => (
                    <Pressable key={m.user_id} style={[styles.chip, target === m.user_id && styles.chipOn]} onPress={() => setTarget(m.user_id)}>
                      <Text style={styles.chipText}>{m.nickname}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}

            {action === 'entrust' && alive && (
              <>
                <Text style={styles.label}>託す時間</Text>
                <View style={styles.row}>
                  {MINUTES.map((m) => (
                    <Pressable key={m} style={[styles.chip, minutes === m && styles.chipOn]} onPress={() => setMinutes(m)}>
                      <Text style={styles.chipText}>{m}分</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}
            {error && <Text style={styles.error}>{error}</Text>}
          </ScrollView>

          <Pressable style={[styles.button, (!ready || busy) && styles.disabled]} disabled={!ready || busy} onPress={onSubmit}>
            <Text style={styles.buttonText}>LAST POST を投稿する（1回だけ）</Text>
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
  banner: { backgroundColor: '#2a2410', borderWidth: 1, borderColor: '#f5c542', borderRadius: 10, padding: 12, marginBottom: 8 },
  bannerTitle: { color: '#f5c542', fontWeight: '900', letterSpacing: 2 },
  bannerText: { color: '#f0e2b0', fontSize: 13, marginTop: 2 },
  backdrop: { flex: 1, backgroundColor: '#0009' },
  sheet: {
    backgroundColor: '#15151c',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 20,
    paddingBottom: 36,
    gap: 10,
    maxHeight: '90%',
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  title: { color: '#f5c542', fontSize: 18, fontWeight: '900' },
  body: { maxHeight: 440 },
  input: { borderWidth: 1, borderColor: '#f5c54288', borderRadius: 8, padding: 12, color: '#fff', fontSize: 15 },
  label: { color: '#888', fontSize: 12 },
  option: { backgroundColor: '#1d1d26', borderRadius: 10, padding: 12, gap: 2 },
  optionOn: { borderWidth: 1, borderColor: '#f5c542', backgroundColor: '#2a2410' },
  optionTitle: { color: '#fff', fontWeight: '800' },
  optionDesc: { color: '#aaa', fontSize: 12 },
  pick: { backgroundColor: '#24242f', borderRadius: 8, padding: 10 },
  pickOn: { borderWidth: 1, borderColor: '#f5c542' },
  pickText: { color: '#ddd' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: '#24242f', borderRadius: 999, paddingVertical: 10, paddingHorizontal: 16 },
  chipOn: { backgroundColor: '#f5c542' },
  chipText: { color: '#fff', fontSize: 15 },
  error: { color: '#ff8a8a' },
  button: { backgroundColor: '#f5c542', borderRadius: 10, padding: 16, alignItems: 'center' },
  buttonText: { color: '#1a1400', fontWeight: '900', fontSize: 15 },
  disabled: { opacity: 0.4 },
  cancel: { alignItems: 'center', padding: 8 },
  cancelText: { color: '#aaa' },
});
