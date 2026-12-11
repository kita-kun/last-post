import { useEffect, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { supabase } from '@/lib/supabase';
import { createComment, fetchComments, POST_MAX_LENGTH, type Comment, type Post } from './api';

type Props = {
  post: Post | null; // null なら閉じている
  canComment: boolean;
  anonymousCost: number | null; // 試合中で生存しているときだけ匿名コメントができる
  onClose: () => void;
};

// コメント・反論の一覧と入力欄
export function CommentsSheet({ post, canComment, anonymousCost, onClose }: Props) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [text, setText] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [rebuttal, setRebuttal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const postId = post?.id;

  useEffect(() => {
    if (!postId) return;
    let cancelled = false;
    setComments([]);
    setError(null);

    const channel = supabase
      .channel(`comments:${postId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'comments', filter: `post_id=eq.${postId}` },
        (payload) => {
          const added = payload.new as Comment;
          setComments((prev) => (prev.some((c) => c.id === added.id) ? prev : [...prev, added]));
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') fetchComments(postId).then((c) => !cancelled && setComments(c)).catch(() => {});
      });

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [postId]);

  async function onSend() {
    if (!post) return;
    setBusy(true);
    setError(null);
    try {
      await createComment(post.id, text, anonymous && anonymousCost != null, rebuttal);
      setText('');
      setRebuttal(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'コメントできませんでした');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={post !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.sheet}>
        {post && (
          <View style={styles.original}>
            <Text style={styles.originalAuthor}>{post.is_anonymous ? '匿名' : post.display_name}</Text>
            <Text style={styles.originalBody}>{post.body}</Text>
          </View>
        )}
        <FlatList
          style={styles.list}
          data={comments}
          keyExtractor={(c) => String(c.id)}
          ListEmptyComponent={<Text style={styles.empty}>まだコメントはありません</Text>}
          renderItem={({ item }) => (
            <View style={[styles.comment, item.is_rebuttal && styles.rebuttal]}>
              <Text style={styles.author}>
                {item.is_rebuttal ? '⚔ 反論・' : ''}
                {item.is_anonymous ? '匿名' : item.display_name}
              </Text>
              <Text style={styles.body}>{item.body}</Text>
            </View>
          )}
        />

        {canComment ? (
          <>
            <View style={styles.toggles}>
              <Pressable style={styles.toggle} onPress={() => setRebuttal((v) => !v)}>
                <View style={[styles.box, rebuttal && styles.boxRed]} />
                <Text style={styles.toggleText}>反論として書く</Text>
              </Pressable>
              {anonymousCost != null && (
                <Pressable style={styles.toggle} onPress={() => setAnonymous((v) => !v)}>
                  <View style={[styles.box, anonymous && styles.boxRed]} />
                  <Text style={styles.toggleText}>匿名（{anonymousCost}分）</Text>
                </Pressable>
              )}
            </View>
            <View style={styles.composer}>
              <TextInput
                style={styles.input}
                value={text}
                onChangeText={setText}
                placeholder={rebuttal ? 'この投稿への反論' : 'コメントする'}
                placeholderTextColor="#666"
                maxLength={POST_MAX_LENGTH}
              />
              <Pressable
                style={[styles.send, (busy || text.trim() === '') && styles.disabled]}
                disabled={busy || text.trim() === ''}
                onPress={onSend}
              >
                <Text style={styles.sendText}>送信</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <Text style={styles.empty}>今はコメントできません</Text>
        )}
        {error && <Text style={styles.error}>{error}</Text>}
        <Pressable style={styles.close} onPress={onClose}>
          <Text style={styles.closeText}>閉じる</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#0009' },
  sheet: {
    backgroundColor: '#15151c',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 16,
    paddingBottom: 32,
    gap: 8,
    height: '75%',
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  original: { backgroundColor: '#1d1d26', borderRadius: 10, padding: 12 },
  originalAuthor: { color: '#fff', fontWeight: '700', marginBottom: 4 },
  originalBody: { color: '#ddd' },
  list: { flex: 1 },
  empty: { color: '#555', textAlign: 'center', marginTop: 12 },
  comment: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#222' },
  rebuttal: { borderLeftWidth: 3, borderLeftColor: '#e5484d', paddingLeft: 8 },
  author: { color: '#bbb', fontSize: 12, fontWeight: '700' },
  body: { color: '#eee', fontSize: 14, marginTop: 2 },
  toggles: { flexDirection: 'row', gap: 16 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  box: { width: 16, height: 16, borderRadius: 4, borderWidth: 1, borderColor: '#666' },
  boxRed: { backgroundColor: '#e5484d', borderColor: '#e5484d' },
  toggleText: { color: '#bbb', fontSize: 13 },
  composer: { flexDirection: 'row', gap: 8 },
  input: { flex: 1, borderWidth: 1, borderColor: '#333', borderRadius: 8, padding: 10, color: '#fff' },
  send: { backgroundColor: '#e5484d', borderRadius: 8, paddingHorizontal: 16, justifyContent: 'center' },
  sendText: { color: '#fff', fontWeight: '700' },
  disabled: { opacity: 0.4 },
  error: { color: '#ff8a8a', textAlign: 'center' },
  close: { alignItems: 'center', padding: 6 },
  closeText: { color: '#aaa' },
});
