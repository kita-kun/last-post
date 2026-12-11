import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { AbilitySheet } from '@/features/abilities/AbilitySheet';
import { useAuth } from '@/features/auth/AuthProvider';
import { Feed } from '@/features/feed/Feed';
import { startMatch, type Room } from '@/features/room/api';
import { useRoom } from '@/features/room/useRoom';
import { ResultPanel } from '@/features/match/ResultPanel';
import { useFinalizer } from '@/features/match/useFinalizer';
import { NoticeList } from '@/features/notices/NoticeList';
import { SecretsSheet } from '@/features/secrets/SecretsSheet';
import { StealSheet } from '@/features/steal/StealSheet';
import { ACTION_COST } from '@/features/time/api';
import { MatchTimer, useMatchState } from '@/features/time/MatchTimer';
import { TimePanel } from '@/features/time/TimePanel';

// ロビーへ戻る。履歴があれば戻り、なければ（再読み込み後・アプリ再起動後など）ロビーを開く
function goToLobby() {
  if (router.canGoBack()) router.back();
  else router.replace('/lobby');
}

// ルーム画面：上にルーム情報と残り時間、下に LAST FEED
export default function RoomScreen() {
  const { roomId } = useLocalSearchParams<{ roomId: string }>();
  const { session } = useAuth();
  const { room, members, loading, error } = useRoom(roomId);
  const myId = session?.user.id;

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color="#fff" />
      </View>
    );
  }
  if (error || !room || !roomId) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{error ?? 'ルームが見つかりません'}</Text>
        <Pressable onPress={goToLobby} hitSlop={12}>
          <Text style={styles.link}>ロビーに戻る</Text>
        </Pressable>
      </View>
    );
  }

  return <RoomContent room={room} roomId={roomId} myId={myId} members={members} />;
}

type ContentProps = {
  room: Room;
  roomId: string;
  myId: string | undefined;
  members: { user_id: string; nickname: string }[];
};

function RoomContent({ room, roomId, myId, members }: ContentProps) {
  const matchState = useMatchState(room, myId);
  const { phase } = matchState;
  useFinalizer(roomId, room.status, phase);
  const finished = room.status === 'finished';
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const isHost = room.host_id === myId;
  const enough = members.length >= room.min_players;

  async function onStart() {
    setStarting(true);
    setStartError(null);
    try {
      await startMatch(roomId); // 結果はリアルタイム配信（rooms の更新）で全員の画面に届く
    } catch (e) {
      setStartError(e instanceof Error ? e.message : '開始できませんでした');
    } finally {
      setStarting(false);
    }
  }

  const statusText =
    phase === 'waiting' ? '開始待ち' : phase === 'finished' ? '試合終了' : phase === 'dead' ? '試合中（脱落）' : '試合中';

  const lockedReason =
    phase === 'finished' ? '試合は終了しました。' : phase === 'dead' ? '残り時間がなくなりました。投稿できません。' : null;

  return (
    <View style={styles.container}>
      <View style={styles.top}>
        <Pressable onPress={goToLobby} hitSlop={12}>
          <Text style={styles.link}>← ロビー</Text>
        </Pressable>
        <Text style={styles.code}>ROOM {room.code}</Text>
      </View>

      <Text style={styles.label}>
        参加者 {members.length} / {room.max_players}・{statusText}
      </Text>
      <View style={styles.chips}>
        {members.map((m) => (
          <View key={m.user_id} style={[styles.chip, m.user_id === myId && styles.chipMe]}>
            <Text style={styles.chipText}>
              {m.user_id === room.host_id ? '★ ' : ''}
              {m.nickname}
            </Text>
          </View>
        ))}
      </View>

      {phase === 'waiting' &&
        (isHost ? (
          <View style={styles.startBox}>
            <Pressable
              style={[styles.startButton, (!enough || starting) && styles.disabled]}
              disabled={!enough || starting}
              onPress={onStart}
            >
              <Text style={styles.startText}>試合開始</Text>
            </Pressable>
            {!enough && <Text style={styles.hint}>開始には{room.min_players}人以上が必要です</Text>}
            {startError && <Text style={styles.error}>{startError}</Text>}
          </View>
        ) : (
          <Text style={styles.hint}>ホストの開始を待っています…</Text>
        ))}

      <ResultPanel roomId={roomId} myId={myId} finished={finished} />
      {!finished && <MatchTimer room={room} state={matchState} />}
      <NoticeList roomId={roomId} active={phase !== 'waiting'} />
      {phase !== 'waiting' && !finished && (
        <View style={styles.actions}>
          <SecretsSheet roomId={roomId} myId={myId} active />
          <AbilitySheet roomId={roomId} myId={myId} members={members} alive={phase === 'alive'} />
          <StealSheet roomId={roomId} myId={myId} members={members} alive={phase === 'alive'} />
        </View>
      )}
      <TimePanel
        roomId={roomId}
        myId={myId}
        members={members}
        alive={phase === 'alive'}
        active={phase !== 'waiting'}
      />

      <Feed
        roomId={roomId}
        myId={myId}
        lockedReason={lockedReason}
        anonymousCost={phase === 'alive' ? ACTION_COST.anonymous_post : null}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0b0b0f', padding: 16, paddingTop: 60 },
  center: { flex: 1, backgroundColor: '#0b0b0f', alignItems: 'center', justifyContent: 'center', gap: 16 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  code: { color: '#fff', fontSize: 18, fontWeight: '800', letterSpacing: 3 },
  label: { color: '#999', fontSize: 12, marginTop: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 8 },
  chip: { backgroundColor: '#1d1d26', borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10 },
  chipMe: { borderWidth: 1, borderColor: '#e5484d' },
  chipText: { color: '#ddd', fontSize: 13 },
  startBox: { gap: 6, marginBottom: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  startButton: { backgroundColor: '#e5484d', borderRadius: 8, padding: 14, alignItems: 'center' },
  startText: { color: '#fff', fontWeight: '800', fontSize: 16, letterSpacing: 2 },
  disabled: { opacity: 0.4 },
  hint: { color: '#888', textAlign: 'center', fontSize: 12, marginBottom: 8 },
  link: { color: '#e5484d', padding: 4 },
  error: { color: '#ff8a8a', textAlign: 'center' },
});
