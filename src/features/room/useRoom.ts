import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { fetchMembers, fetchRoom, type Room, type RoomMember } from './api';

// ルームの情報と参加者一覧を読み込み、変化をリアルタイムで受け取るフック
export function useRoom(roomId: string | undefined) {
  const [room, setRoom] = useState<Room | null>(null);
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!roomId) return;
    let cancelled = false;

    // DBから最新の状態をまとめて読み直す
    async function reload() {
      try {
        const [r, m] = await Promise.all([fetchRoom(roomId!), fetchMembers(roomId!)]);
        if (cancelled) return;
        if (!r) {
          setError('このルームに参加していません');
        } else {
          setRoom(r);
          setMembers(m);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : '読み込みに失敗しました');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    // 「このルームに誰かが参加した」「ルームの状態が変わった」を購読する
    const channel = supabase
      .channel(`room:${roomId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'room_members', filter: `room_id=eq.${roomId}` },
        (payload) => {
          const added = payload.new as RoomMember;
          setMembers((prev) => (prev.some((m) => m.user_id === added.user_id) ? prev : [...prev, added]));
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` },
        (payload) => setRoom(payload.new as Room),
      )
      .subscribe((status) => {
        // 購読がつながった（または再接続した）ら読み直す：切断中の変化を取りこぼさないため
        if (status === 'SUBSCRIBED') reload();
      });

    reload();

    // 画面を離れたら購読を解除する（解除し忘れると接続数の上限を無駄に使う）
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [roomId]);

  return { room, members, loading, error };
}
