import { useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { createPost, POST_MAX_LENGTH, type Post } from './api';
import { useServerNow } from '@/features/time/useServerNow';
import { useFeed } from './useFeed';

// lockedReason があるときは投稿欄を閉じる（表示のため。本当の判定はサーバーが行う）
// anonymousCost があるときは匿名投稿を選べる（試合中のみ）
type Props = {
  roomId: string;
  myId: string | undefined;
  lockedReason?: string | null;
  anonymousCost?: number | null;
};

// LAST FEED：投稿一覧と投稿欄
export function Feed({ roomId, myId, lockedReason, anonymousCost }: Props) {
  const { posts, error } = useFeed(roomId);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [anonymous, setAnonymous] = useState(false);
  const listRef = useRef<FlatList<Post>>(null);
  const now = useServerNow(1000);

  // 拡散中の投稿を一番上に、それ以外は時系列
  const isBoosted = (p: Post) => p.boosted_until !== null && new Date(p.boosted_until).getTime() > now;
  const boosted = posts.filter(isBoosted);
  const ordered = [...boosted, ...posts.filter((p) => !isBoosted(p))];

  async function onSend() {
    setSending(true);
    setMessage(null);
    try {
      await createPost(roomId, text, anonymous && anonymousCost != null);
      setText(''); // 投稿は、リアルタイム配信で自分の画面にも届く
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '投稿に失敗しました');
    } finally {
      setSending(false);
    }
  }

  const disabled = sending || text.trim() === '';

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 12 : 0}
    >
      <Text style={styles.header}>LAST FEED</Text>
      {error && <Text style={styles.error}>{error}</Text>}

      <FlatList
        ref={listRef}
        style={styles.list}
        data={ordered}
        keyExtractor={(p) => String(p.id)}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        ListEmptyComponent={<Text style={styles.empty}>まだ投稿はありません</Text>}
        renderItem={({ item }) => {
          const mine = item.author_id !== null && item.author_id === myId;
          const hot = isBoosted(item);
          return (
            <View style={[styles.post, mine && styles.postMine, hot && styles.postHot]}>
              {hot && <Text style={styles.hotBadge}>🔥 拡散中</Text>}
              <View style={styles.postHead}>
                <Text style={styles.author}>{item.is_anonymous ? '匿名' : item.display_name}</Text>
                <Text style={styles.time}>{new Date(item.created_at).toLocaleTimeString('ja-JP')}</Text>
              </View>
              <Text style={styles.body}>{item.body}</Text>
            </View>
          );
        }}
      />

      {message && <Text style={styles.error}>{message}</Text>}
      {lockedReason ? (
        <Text style={styles.locked}>{lockedReason}</Text>
      ) : (
        <>
          {anonymousCost != null && (
            <Pressable style={styles.anonRow} onPress={() => setAnonymous((v) => !v)}>
              <View style={[styles.checkbox, anonymous && styles.checkboxOn]} />
              <Text style={styles.anonText}>匿名で投稿する（{anonymousCost}分消費）</Text>
            </Pressable>
          )}
          <View style={styles.composer}>
            <TextInput
              style={styles.input}
              value={text}
              onChangeText={setText}
              placeholder="いま何を広める？"
              placeholderTextColor="#666"
              maxLength={POST_MAX_LENGTH}
              multiline
            />
            <Pressable style={[styles.send, disabled && styles.disabled]} onPress={onSend} disabled={disabled}>
              <Text style={styles.sendText}>投稿</Text>
            </Pressable>
          </View>
          <Text style={styles.counter}>
            {text.length} / {POST_MAX_LENGTH}
          </Text>
        </>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { color: '#e5484d', fontWeight: '800', letterSpacing: 3, marginBottom: 8 },
  list: { flex: 1 },
  empty: { color: '#555', textAlign: 'center', marginTop: 24 },
  post: { backgroundColor: '#15151c', borderRadius: 10, padding: 12, marginBottom: 8 },
  postMine: { borderLeftWidth: 3, borderLeftColor: '#e5484d' },
  postHot: { borderWidth: 1, borderColor: '#f5a542', backgroundColor: '#2a1d10' },
  hotBadge: { color: '#f5a542', fontSize: 11, fontWeight: '800', marginBottom: 4 },
  postHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  author: { color: '#fff', fontWeight: '700' },
  time: { color: '#666', fontSize: 12 },
  body: { color: '#ddd', fontSize: 15, lineHeight: 21 },
  composer: { flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: 8 },
  input: { flex: 1, borderWidth: 1, borderColor: '#333', borderRadius: 8, padding: 10, color: '#fff', fontSize: 15, maxHeight: 100 },
  send: { backgroundColor: '#e5484d', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 16 },
  sendText: { color: '#fff', fontWeight: '700' },
  disabled: { opacity: 0.4 },
  counter: { color: '#555', fontSize: 11, textAlign: 'right', marginTop: 4 },
  error: { color: '#ff8a8a', textAlign: 'center', marginVertical: 4 },
  anonRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  checkbox: { width: 18, height: 18, borderRadius: 4, borderWidth: 1, borderColor: '#666' },
  checkboxOn: { backgroundColor: '#e5484d', borderColor: '#e5484d' },
  anonText: { color: '#bbb', fontSize: 13 },
  locked: { color: '#888', textAlign: 'center', padding: 16, borderTopWidth: 1, borderTopColor: '#222', marginTop: 8 },
});
