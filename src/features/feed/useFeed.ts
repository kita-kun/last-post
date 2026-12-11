import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { fetchMyBlocks, fetchMyLikes, fetchPosts, fetchReposts, type Post, type Repost } from './api';

// 投稿・拡散を読み込み、変化をリアルタイムで受け取るフック
// あわせて「自分がいいねした投稿」「自分がブロックしている人」も持つ
export function useFeed(roomId: string | undefined, myId: string | undefined) {
  const [posts, setPosts] = useState<Post[]>([]);
  const [reposts, setReposts] = useState<Repost[]>([]);
  const [likedIds, setLikedIds] = useState<number[]>([]);
  const [blockedIds, setBlockedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!roomId) return;
    let cancelled = false;

    async function reload() {
      try {
        const [p, r, l, b] = await Promise.all([
          fetchPosts(roomId!),
          fetchReposts(roomId!),
          myId ? fetchMyLikes(roomId!, myId) : Promise.resolve([]),
          myId ? fetchMyBlocks(myId) : Promise.resolve([]),
        ]);
        if (cancelled) return;
        setPosts(p);
        setReposts(r);
        setLikedIds(l);
        setBlockedIds(b);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : '投稿の読み込みに失敗しました');
      }
    }

    const channel = supabase
      .channel(`feed:${roomId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'posts', filter: `room_id=eq.${roomId}` },
        (payload) => {
          const added = payload.new as Post;
          setPosts((prev) =>
            prev.some((p) => p.id === added.id) ? prev : [...prev, added].sort((a, b) => a.id - b.id),
          );
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'posts', filter: `room_id=eq.${roomId}` },
        (payload) => {
          // いいね数・コメント数・拡散・非表示などの更新を差し替える
          const updated = payload.new as Post;
          setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        },
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'reposts', filter: `room_id=eq.${roomId}` },
        (payload) => {
          const added = payload.new as Repost;
          setReposts((prev) => (prev.some((r) => r.id === added.id) ? prev : [...prev, added]));
        },
      )
      .subscribe((status) => {
        // つながった・再接続したときに読み直す（切断中の変化を取りこぼさない）
        if (status === 'SUBSCRIBED') reload();
      });

    reload();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [roomId, myId]);

  return { posts, reposts, likedIds, setLikedIds, blockedIds, setBlockedIds, error };
}
