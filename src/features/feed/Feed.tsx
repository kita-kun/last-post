import { useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ACTION_COST } from '@/features/time/api';
import { useServerNow } from '@/features/time/useServerNow';
import type { Secret } from '@/features/secrets/api';
import { analyzePost, createPost, POST_MAX_LENGTH, reportPost, repost, setBlock, toggleLike, type Post } from './api';
import { AttachPicker } from './AttachPicker';
import { CommentsSheet } from './CommentsSheet';
import { PostCard } from './PostCard';
import { PostMenu } from './PostMenu';
import { useFeed } from './useFeed';

export type FeedPhase = 'waiting' | 'alive' | 'dead' | 'finished';
// isTrusted：その人の信用度が高いか（✓ 信頼の表示用）
type Props = { roomId: string; myId: string | undefined; phase: FeedPhase; isTrusted: (userId: string) => boolean };

// フィードに並べる1行：投稿そのもの、または「〇〇が拡散」
type FeedItem = { key: string; post: Post; repostedBy?: string; at: string };

// LAST FEED：投稿一覧と投稿欄
export function Feed({ roomId, myId, phase, isTrusted }: Props) {
  const { posts, reposts, likedIds, setLikedIds, blockedIds, setBlockedIds, error } = useFeed(roomId, myId);
  const [text, setText] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [attached, setAttached] = useState<Secret | null>(null);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [commentsFor, setCommentsFor] = useState<Post | null>(null);
  const [menuFor, setMenuFor] = useState<Post | null>(null);
  const listRef = useRef<FlatList<FeedItem>>(null);
  const now = useServerNow(1000);

  const canAct = phase === 'waiting' || phase === 'alive'; // いいね・コメントなど
  const playingAlive = phase === 'alive'; // コストのかかる操作（匿名・拡散）
  const lockedReason =
    phase === 'finished' ? '試合は終了しました。' : phase === 'dead' ? '残り時間がなくなりました。投稿できません。' : null;

  const isBoosted = (p: Post) => p.boosted_until !== null && new Date(p.boosted_until).getTime() > now;

  // 投稿と拡散を時刻順に混ぜ、ブロック中の人の分を除く
  const items = useMemo(() => {
    const byId = new Map(posts.map((p) => [p.id, p]));
    const visible = (p: Post) => !(p.author_id && blockedIds.includes(p.author_id));
    const list: FeedItem[] = [
      ...posts.filter(visible).map((p) => ({ key: `p${p.id}`, post: p, at: p.created_at })),
      ...reposts
        .filter((r) => !blockedIds.includes(r.user_id))
        .flatMap((r) => {
          const p = byId.get(r.post_id);
          return p && visible(p) && !p.hidden ? [{ key: `r${r.id}`, post: p, repostedBy: r.nickname, at: r.created_at }] : [];
        }),
    ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
    return list;
  }, [posts, reposts, blockedIds]);

  // インフルエンサーが拡散中（🔥）の投稿：フィードの上に固定して表示する（最大2件）
  const pinned = posts
    .filter((p) => isBoosted(p) && !p.hidden && !(p.author_id && blockedIds.includes(p.author_id)))
    .slice(-2);

  // 操作の共通処理：失敗したらサーバーの理由を表示
  async function run(action: () => Promise<unknown>, done?: string) {
    setMessage(null);
    try {
      await action();
      if (done) setMessage(done);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '操作できませんでした');
    }
  }

  async function onSend() {
    setSending(true);
    await run(async () => {
      await createPost(roomId, text, anonymous && playingAlive, playingAlive ? (attached?.id ?? null) : null);
      setText(''); // 投稿は、リアルタイム配信で自分の画面にも届く
      setAttached(null);
    });
    setSending(false);
  }

  function onLike(p: Post) {
    run(async () => {
      const liked = await toggleLike(p.id);
      setLikedIds((prev) => (liked ? [...prev, p.id] : prev.filter((id) => id !== p.id)));
    });
  }

  function onRepost(p: Post) {
    if (!playingAlive) {
      setMessage('拡散は試合中だけ使えます');
      return;
    }
    run(() => repost(p.id), `拡散しました（${ACTION_COST.repost}分消費）`);
  }

  function onAnalyze(p: Post) {
    run(() => analyzePost(p.id).then((r) => setMessage(`${r}（${ACTION_COST.analyze_post}分消費）`)));
  }

  // 投稿カードの表示（固定表示・通常・拡散で共通）
  function card(p: Post, key: string, opts: { repostedBy?: string; hot?: boolean } = {}) {
    return (
      <PostCard
        key={key}
        post={p}
        repostedBy={opts.repostedBy}
        mine={p.author_id !== null && p.author_id === myId}
        liked={likedIds.includes(p.id)}
        hot={opts.hot ?? false}
        canAct={canAct}
        trusted={p.author_id !== null && isTrusted(p.author_id)}
        canAnalyze={playingAlive && p.attached_content !== null && p.verdict === null}
        onLike={() => onLike(p)}
        onAnalyze={() => onAnalyze(p)}
        onComments={() => setCommentsFor(p)}
        onRepost={() => onRepost(p)}
        onMenu={() => setMenuFor(p)}
      />
    );
  }

  function onReport(p: Post, reason: 'inappropriate' | 'other') {
    setMenuFor(null);
    run(async () => {
      const hidden = await reportPost(p.id, reason);
      setMessage(hidden ? '通報しました。過半数に達したため非表示になりました' : '通報しました');
    });
  }

  function onToggleBlock(p: Post) {
    setMenuFor(null);
    if (!p.author_id) return;
    const target = p.author_id;
    const next = !blockedIds.includes(target);
    run(async () => {
      await setBlock(target, next);
      setBlockedIds((prev) => (next ? [...prev, target] : prev.filter((id) => id !== target)));
    }, next ? `${p.display_name} をブロックしました` : 'ブロックを解除しました');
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

      {pinned.map((p) => card(p, `pin${p.id}`, { hot: true }))}

      <FlatList
        ref={listRef}
        style={styles.list}
        data={items}
        keyExtractor={(i) => i.key}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        ListEmptyComponent={<Text style={styles.empty}>まだ投稿はありません</Text>}
        renderItem={({ item }) => card(item.post, item.key, { repostedBy: item.repostedBy })}
      />

      {message && <Text style={styles.message}>{message}</Text>}
      {lockedReason ? (
        <Text style={styles.locked}>{lockedReason}</Text>
      ) : (
        <>
          {playingAlive && (
            <View style={styles.optionsRow}>
              <Pressable style={styles.anonRow} onPress={() => setAnonymous((v) => !v)}>
                <View style={[styles.checkbox, anonymous && styles.checkboxOn]} />
                <Text style={styles.anonText}>匿名（{ACTION_COST.anonymous_post}分）</Text>
              </Pressable>
              {myId && <AttachPicker roomId={roomId} myId={myId} selected={attached} onSelect={setAttached} />}
            </View>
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

      <CommentsSheet
        post={commentsFor ? (posts.find((p) => p.id === commentsFor.id) ?? commentsFor) : null}
        canComment={canAct}
        anonymousCost={playingAlive ? ACTION_COST.anonymous_comment : null}
        onClose={() => setCommentsFor(null)}
      />
      <PostMenu
        post={menuFor}
        myId={myId}
        blocked={menuFor?.author_id ? blockedIds.includes(menuFor.author_id) : false}
        onReport={onReport}
        onToggleBlock={onToggleBlock}
        onClose={() => setMenuFor(null)}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { color: '#e5484d', fontWeight: '800', letterSpacing: 3, marginBottom: 8 },
  list: { flex: 1 },
  empty: { color: '#555', textAlign: 'center', marginTop: 24 },
  composer: { flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: 8 },
  input: { flex: 1, borderWidth: 1, borderColor: '#333', borderRadius: 8, padding: 10, color: '#fff', fontSize: 15, maxHeight: 100 },
  send: { backgroundColor: '#e5484d', borderRadius: 8, paddingVertical: 12, paddingHorizontal: 16 },
  sendText: { color: '#fff', fontWeight: '700' },
  disabled: { opacity: 0.4 },
  counter: { color: '#555', fontSize: 11, textAlign: 'right', marginTop: 4 },
  error: { color: '#ff8a8a', textAlign: 'center', marginVertical: 4 },
  message: { color: '#ddd', textAlign: 'center', marginVertical: 4, fontSize: 12 },
  optionsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 8 },
  anonRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  checkbox: { width: 18, height: 18, borderRadius: 4, borderWidth: 1, borderColor: '#666' },
  checkboxOn: { backgroundColor: '#e5484d', borderColor: '#e5484d' },
  anonText: { color: '#bbb', fontSize: 13 },
  locked: { color: '#888', textAlign: 'center', padding: 16, borderTopWidth: 1, borderTopColor: '#222', marginTop: 8 },
});
