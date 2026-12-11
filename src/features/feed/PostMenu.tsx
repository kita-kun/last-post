import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Post } from './api';

type Props = {
  post: Post | null; // null なら閉じている
  myId: string | undefined;
  blocked: boolean; // 投稿者をブロック中か
  onReport: (post: Post, reason: 'inappropriate' | 'other') => void;
  onToggleBlock: (post: Post) => void;
  onClose: () => void;
};

// 投稿の「⋯」メニュー：通報とブロック
export function PostMenu({ post, myId, blocked, onReport, onToggleBlock, onClose }: Props) {
  const canBlock = post?.author_id != null && post.author_id !== myId; // 匿名投稿は投稿者が分からないのでブロック不可

  return (
    <Modal visible={post !== null} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <View style={styles.menu}>
          <Text style={styles.title}>この投稿を…</Text>
          <Pressable style={styles.item} onPress={() => post && onReport(post, 'inappropriate')}>
            <Text style={styles.itemText}>通報する（不適切な内容）</Text>
          </Pressable>
          <Pressable style={styles.item} onPress={() => post && onReport(post, 'other')}>
            <Text style={styles.itemText}>通報する（その他）</Text>
          </Pressable>
          {canBlock && (
            <Pressable style={styles.item} onPress={() => post && onToggleBlock(post)}>
              <Text style={styles.itemText}>
                {blocked ? `${post?.display_name} のブロックを解除` : `${post?.display_name} をブロック`}
              </Text>
            </Pressable>
          )}
          <Text style={styles.note}>
            通報は不適切な内容への対策です。生存者の過半数が通報すると、全員の画面で非表示になります。
          </Text>
          <Pressable style={styles.item} onPress={onClose}>
            <Text style={styles.cancel}>キャンセル</Text>
          </Pressable>
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#0009', justifyContent: 'center', padding: 24 },
  menu: { backgroundColor: '#15151c', borderRadius: 14, padding: 8, width: '100%', maxWidth: 420, alignSelf: 'center' },
  title: { color: '#888', fontSize: 12, padding: 10 },
  item: { padding: 14, borderTopWidth: 1, borderTopColor: '#222' },
  itemText: { color: '#fff', fontSize: 15 },
  cancel: { color: '#aaa', textAlign: 'center' },
  note: { color: '#666', fontSize: 11, padding: 10 },
});
