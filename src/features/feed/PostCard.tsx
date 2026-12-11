import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Post } from './api';

type Props = {
  post: Post;
  repostedBy?: string; // 拡散として流れてきた場合、拡散した人の名前
  mine: boolean;
  liked: boolean;
  hot: boolean; // インフルエンサーの拡散中
  canAct: boolean; // いいね・拡散などができる状態か
  onLike: () => void;
  onComments: () => void;
  onRepost: () => void;
  onMenu: () => void;
};

// 投稿1件の表示と、いいね・コメント・拡散・メニューのボタン
export function PostCard({ post, repostedBy, mine, liked, hot, canAct, onLike, onComments, onRepost, onMenu }: Props) {
  return (
    <View style={[styles.post, mine && styles.postMine, hot && styles.postHot]}>
      {hot && <Text style={styles.hotBadge}>🔥 拡散中</Text>}
      {repostedBy && <Text style={styles.reposted}>↻ {repostedBy} が拡散</Text>}
      <View style={styles.head}>
        <Text style={styles.author}>{post.is_anonymous ? '匿名' : post.display_name}</Text>
        <Text style={styles.time}>{new Date(post.created_at).toLocaleTimeString('ja-JP')}</Text>
      </View>
      <Text style={[styles.body, post.hidden && styles.hiddenBody]}>{post.body}</Text>

      {!post.hidden && (
        <View style={styles.actions}>
          <Pressable onPress={onLike} disabled={!canAct || mine} hitSlop={8} style={styles.action}>
            <Text style={[styles.actionText, liked && styles.liked]}>
              {liked ? '♥' : '♡'} {post.like_count}
            </Text>
          </Pressable>
          <Pressable onPress={onComments} hitSlop={8} style={styles.action}>
            <Text style={styles.actionText}>
              💬 {post.comment_count}
              {post.rebuttal_count > 0 ? `（反論${post.rebuttal_count}）` : ''}
            </Text>
          </Pressable>
          <Pressable onPress={onRepost} disabled={!canAct || mine} hitSlop={8} style={styles.action}>
            <Text style={styles.actionText}>↻ {post.repost_count}</Text>
          </Pressable>
          <Pressable onPress={onMenu} hitSlop={8} style={[styles.action, styles.menu]}>
            <Text style={styles.actionText}>⋯</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  post: { backgroundColor: '#15151c', borderRadius: 10, padding: 12, marginBottom: 8 },
  postMine: { borderLeftWidth: 3, borderLeftColor: '#e5484d' },
  postHot: { borderWidth: 1, borderColor: '#f5a542', backgroundColor: '#2a1d10' },
  hotBadge: { color: '#f5a542', fontSize: 11, fontWeight: '800', marginBottom: 4 },
  reposted: { color: '#46a758', fontSize: 11, fontWeight: '700', marginBottom: 4 },
  head: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  author: { color: '#fff', fontWeight: '700' },
  time: { color: '#666', fontSize: 12 },
  body: { color: '#ddd', fontSize: 15, lineHeight: 21 },
  hiddenBody: { color: '#666', fontStyle: 'italic' },
  actions: { flexDirection: 'row', gap: 18, marginTop: 8 },
  action: { paddingVertical: 2 },
  actionText: { color: '#999', fontSize: 13 },
  liked: { color: '#e5484d' },
  menu: { marginLeft: 'auto' },
});
