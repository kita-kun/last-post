import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { fetchPosts, type Post } from './api';

// 投稿一覧を読み込み、新しい投稿をリアルタイムで受け取るフック
export function useFeed(roomId: string | undefined) {
  const [posts, setPosts] = useState<Post[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!roomId) return;
    let cancelled = false;

    async function reload() {
      try {
        const latest = await fetchPosts(roomId!);
        if (!cancelled) setPosts(latest);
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
          // 同じ投稿が二重に入らないようにし、id順に並べる
          setPosts((prev) =>
            prev.some((p) => p.id === added.id) ? prev : [...prev, added].sort((a, b) => a.id - b.id),
          );
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'posts', filter: `room_id=eq.${roomId}` },
        (payload) => {
          // 拡散などで投稿が更新されたら差し替える
          const updated = payload.new as Post;
          setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        },
      )
      .subscribe((status) => {
        // つながった・再接続したときに読み直す（切断中の投稿を取りこぼさない）
        if (status === 'SUBSCRIBED') reload();
      });

    reload();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [roomId]);

  return { posts, error };
}
