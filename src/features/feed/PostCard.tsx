import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Post } from './api';

type Props = {
  post: Post;
  repostedBy?: string; // 拡散として流れてきた場合、拡散した人の名前
  mine: boolean;
  liked: boolean;
  hot: boolean; // インフルエンサーの拡散中
  canAct: boolean; // いいね・拡散などができる状態か
  trusted: boolean; // 投稿者の信用度が高い（✓ 信頼）
  canAnalyze: boolean; // 投稿分析できる（添付あり・未分析・試合中で生存）
  onLike: () => void;
  onAnalyze: () => void;
  onComments: () => void;
  onRepost: () => void;
  onMenu: () => void;
};

// 投稿1件の表示と、いいね・コメント・拡散・メニューのボタン
export function PostCard(props: Props) {
  const { post, repostedBy, mine, liked, hot, canAct, trusted, canAnalyze, onLike, onAnalyze, onComments, onRepost, onMenu } = props;
  return (
    <View style={[styles.post, mine && styles.postMine, hot && styles.postHot, post.is_last_post && styles.postLast]}>
      {post.is_last_post && <Text style={styles.lastBadge}>⚡ LAST POST</Text>}
      {hot && <Text style={styles.hotBadge}>🔥 拡散中</Text>}
      {repostedBy && <Text style={styles.reposted}>↻ {repostedBy} が拡散</Text>}
      <View style={styles.head}>
        <Text style={styles.author}>
          {post.is_anonymous ? '匿名' : post.display_name}
          {trusted && !post.is_anonymous ? <Text style={styles.trusted}> ✓ 信頼</Text> : null}
        </Text>
        <Text style={styles.time}>{new Date(post.created_at).toLocaleTimeString('ja-JP')}</Text>
      </View>
      <Text style={[styles.body, post.hidden && styles.hiddenBody]}>{post.body}</Text>
      {post.is_last_post && post.last_post_note && <Text style={styles.lastNote}>→ {post.last_post_note}</Text>}

      {post.attached_content && !post.hidden && (
        <View style={styles.attached}>
          <Text style={styles.attachedLabel}>📎 公開された秘密情報</Text>
          <Text style={styles.attachedText}>{post.attached_content}</Text>
          {post.verdict && (
            <Text style={[styles.verdict, post.verdict === 'true' ? styles.verdictTrue : styles.verdictFalse]}>
              {post.verdict === 'true' ? '✓ 分析の結果：本物' : post.verdict === 'old' ? '⏳ 分析の結果：古い情報' : '✕ 分析の結果：偽物（嘘が発覚）'}
            </Text>
          )}
        </View>
      )}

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
          {canAnalyze && (
            <Pressable onPress={onAnalyze} hitSlop={8} style={styles.action}>
              <Text style={styles.actionText}>🔍 分析</Text>
            </Pressable>
          )}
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
  postLast: { borderWidth: 1, borderColor: '#f5c542', backgroundColor: '#211d0d' },
  lastBadge: { color: '#f5c542', fontSize: 12, fontWeight: '900', letterSpacing: 2, marginBottom: 4 },
  lastNote: { color: '#f5c542', fontSize: 13, fontWeight: '700', marginTop: 6 },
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
  trusted: { color: '#46a758', fontSize: 11, fontWeight: '700' },
  attached: { backgroundColor: '#1d1d26', borderRadius: 8, padding: 10, marginTop: 8, gap: 4 },
  attachedLabel: { color: '#e5a54d', fontSize: 11, fontWeight: '700' },
  attachedText: { color: '#fff' },
  verdict: { fontSize: 12, fontWeight: '800' },
  verdictTrue: { color: '#46a758' },
  verdictFalse: { color: '#e5484d' },
});
