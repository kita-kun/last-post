import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AbilitySheet } from '@/features/abilities/AbilitySheet';
import { useAuth } from '@/features/auth/AuthProvider';
import { Feed } from '@/features/feed/Feed';
import { LastPostSheet } from '@/features/lastpost/LastPostSheet';
import { LAST_POST } from '@/features/lastpost/api';
import { ResultPanel } from '@/features/match/ResultPanel';
import { useFinalizer } from '@/features/match/useFinalizer';
import { useHeartbeat } from '@/features/match/useHeartbeat';
import { NoticeList } from '@/features/notices/NoticeList';
import { MarketView } from '@/features/market/MarketView';
import { SearchSheet } from '@/features/market/SearchSheet';
import { useNotices } from '@/features/notices/useNotices';
import { addNpc, removeNpc, useNpcDriver, useNpcIds } from '@/features/npc/api';
import { SUSPICIOUS_LINE, TRUSTED_LINE, useReputation } from '@/features/reputation/useReputation';
import { leaveRoom, startMatch, type Room, type RoomMember } from '@/features/room/api';
import { TabBar, type TabKey } from '@/features/room/tabs/TabBar';
import { useRoom } from '@/features/room/useRoom';
import { SecretsView } from '@/features/secrets/SecretsView';
import { StealSheet } from '@/features/steal/StealSheet';
import { MatchTimer, useMatchState } from '@/features/time/MatchTimer';
import { TimePanel } from '@/features/time/TimePanel';

// ロビーへ戻る。履歴があれば戻り、なければ（再読み込み後・アプリ再起動後など）ロビーを開く
function goToLobby() {
  if (router.canGoBack()) router.back();
  else router.replace('/lobby');
}

// ルーム画面
//   試合前：参加者・開始ボタン・フィード
//   試合中・試合後：上部に残り時間（または結果）、下部に5つのタブ
export default function RoomScreen() {
  const { roomId } = useLocalSearchParams<{ roomId: string }>();
  const { session, nickname } = useAuth();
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

  return <RoomContent room={room} roomId={roomId} myId={myId} myName={nickname} members={members} />;
}

type ContentProps = {
  room: Room;
  roomId: string;
  myId: string | undefined;
  myName: string | null;
  members: RoomMember[];
};

function RoomContent({ room, roomId, myId, myName, members }: ContentProps) {
  const matchState = useMatchState(room, myId);
  const { phase } = matchState;
  useFinalizer(roomId, room.status, phase);
  useHeartbeat(roomId, room.status === 'playing');
  // NPCが入っていれば、ホストのアプリがNPCを動かす合図を送る
  useNpcDriver(roomId, room.has_npc && room.host_id === myId && room.status === 'playing');
  const started = phase !== 'waiting';
  const finished = room.status === 'finished';

  // 画面全体で1回だけ読み込むもの（タブをまたいで共有）
  const rep = useReputation(roomId, room.seconds_per_game_minute, started);
  const notices = useNotices(roomId, started);
  const suspiciousIds = members.filter((m) => rep(m.user_id).suspicion >= SUSPICIOUS_LINE).map((m) => m.user_id);

  const [tab, setTab] = useState<TabKey>('feed');
  const [secretsKey, setSecretsKey] = useState(0); // 秘密情報の一覧を読み直す合図
  const refreshSecrets = () => setSecretsKey((k) => k + 1);

  // 新しい通知が来たら、INVESTIGATE タブに印を付ける
  const [badge, setBadge] = useState<TabKey | null>(null);
  const lastNoticeId = useRef<number | null>(null);
  useEffect(() => {
    const latest = notices[0]?.id ?? null;
    if (lastNoticeId.current !== null && latest !== null && latest !== lastNoticeId.current && tab !== 'investigate') {
      setBadge('investigate');
    }
    lastNoticeId.current = latest;
  }, [notices, tab]);

  function changeTab(k: TabKey) {
    setTab(k);
    if (k === badge) setBadge(null);
  }

  // LAST POST：試合終了の60秒前から、試合中（脱落者も含む）に表示
  const secondsLeft = matchState.endsAt !== null ? Math.ceil((matchState.endsAt - matchState.now) / 1000) : null;
  const lastPostOpen = room.status === 'playing' && secondsLeft !== null && secondsLeft > 0 && secondsLeft <= LAST_POST.windowSec;

  const statusText =
    phase === 'waiting' ? '開始待ち' : phase === 'finished' ? '試合終了' : phase === 'dead' ? '試合中（脱落）' : '試合中';

  return (
    <View style={styles.container}>
      {/* ---- 上部：いつも見える部分 ---- */}
      <View style={styles.header}>
        <View style={styles.top}>
          <Pressable onPress={goToLobby} hitSlop={12}>
            <Text style={styles.link}>← ロビー</Text>
          </Pressable>
          <Text style={styles.code}>{room.is_rated ? '⚔ RATED' : `ROOM ${room.code}`}</Text>
          <Text style={styles.statusText}>{statusText}</Text>
        </View>

        {!started && <WaitingPanel room={room} roomId={roomId} myId={myId} members={members} />}
        {started && !finished && <MatchTimer room={room} state={matchState} />}
        {lastPostOpen && (
          <LastPostSheet roomId={roomId} myId={myId} members={members} alive={phase === 'alive'} secondsLeft={secondsLeft ?? 0} />
        )}
        {started && !finished && <NoticeList notices={notices} limit={1} />}
        {finished && tab === 'feed' && <ResultPanel roomId={roomId} myId={myId} finished rated={room.is_rated} />}
      </View>

      {/* ---- 本体 ---- */}
      {!started ? (
        <View style={styles.body}>
          <Feed roomId={roomId} myId={myId} phase={phase} isTrusted={() => false} />
        </View>
      ) : (
        <>
          {/* 5つのタブは読み込んだまま、見えるものだけ切り替える（購読や入力中の文を保つため） */}
          <View style={[styles.body, tab !== 'feed' && styles.hidden]}>
            <Feed roomId={roomId} myId={myId} phase={phase} isTrusted={(id) => rep(id).trust >= TRUSTED_LINE} />
          </View>

          <ScrollView style={[styles.body, tab !== 'status' && styles.hidden]} contentContainerStyle={styles.pad}>
            {finished && <ResultPanel roomId={roomId} myId={myId} finished rated={room.is_rated} />}
            <Text style={styles.section}>あなた</Text>
            <View style={styles.statRow}>
              <Stat label="信用度" value={myId ? rep(myId).trust : 50} good />
              <Stat label="疑惑度" value={myId ? rep(myId).suspicion : 0} />
            </View>
            <Text style={styles.section}>プレイヤー</Text>
            {members.map((m) => {
              const r = rep(m.user_id);
              return (
                <View key={m.user_id} style={styles.playerRow}>
                  <Text style={styles.playerName}>
                    {m.user_id === room.host_id ? '★ ' : ''}
                    {m.nickname}
                    {m.user_id === myId ? '（あなた）' : ''}
                  </Text>
                  <Text style={styles.playerStat}>信 {r.trust}</Text>
                  <Text style={[styles.playerStat, r.suspicion >= SUSPICIOUS_LINE && styles.red]}>
                    疑 {r.suspicion}
                    {r.suspicion >= SUSPICIOUS_LINE ? ' ⚠' : ''}
                  </Text>
                </View>
              );
            })}
            <Text style={styles.hint}>
              信用度{TRUSTED_LINE}以上の人の投稿には「✓ 信頼」が付きます。疑惑度{SUSPICIOUS_LINE}以上（⚠）の人は、手がかりなしで時間強奪の対象にできます。他の人の残り時間は非公開です。
            </Text>
            <View style={styles.actions}>
              <StealSheet roomId={roomId} myId={myId} members={members} alive={phase === 'alive'} suspiciousIds={suspiciousIds} />
            </View>
          </ScrollView>

          <ScrollView style={[styles.body, tab !== 'investigate' && styles.hidden]} contentContainerStyle={styles.pad}>
            <View style={styles.actions}>
              <AbilitySheet roomId={roomId} myId={myId} members={members} alive={phase === 'alive'} />
              <SearchSheet roomId={roomId} myId={myId} members={members} alive={phase === 'alive'} onFound={refreshSecrets} />
            </View>
            <SecretsView roomId={roomId} myId={myId} show="secrets" refreshKey={secretsKey} />
            <Text style={styles.section}>通知</Text>
            {notices.length === 0 ? <Text style={styles.hint}>通知はありません</Text> : <NoticeList notices={notices} limit={10} />}
          </ScrollView>

          <ScrollView style={[styles.body, tab !== 'market' && styles.hidden]} contentContainerStyle={styles.pad}>
            <Text style={styles.section}>時間取引</Text>
            <TimePanel roomId={roomId} myId={myId} members={members} alive={phase === 'alive'} active={started} historyLimit={20} />
            <Text style={styles.section}>情報売買</Text>
            <MarketView
              roomId={roomId}
              myId={myId}
              alive={phase === 'alive'}
              trustOf={(id) => rep(id).trust}
              onBought={refreshSecrets}
            />
          </ScrollView>

          <ScrollView style={[styles.body, tab !== 'profile' && styles.hidden]} contentContainerStyle={styles.pad}>
            <Text style={styles.profileName}>{myName}</Text>
            <SecretsView roomId={roomId} myId={myId} show="ability" />
            <Text style={styles.section}>戦績・ランキング</Text>
            <Pressable onPress={() => router.push('/account')} hitSlop={8}>
              <Text style={styles.link}>アカウント・レート・ランキングを見る →</Text>
            </Pressable>
          </ScrollView>

          <TabBar active={tab} onChange={changeTab} badge={badge} />
        </>
      )}
    </View>
  );
}

// 試合前：参加者と開始ボタン
function WaitingPanel({ room, roomId, myId, members }: { room: Room; roomId: string; myId: string | undefined; members: RoomMember[] }) {
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const isHost = room.host_id === myId;
  const enough = members.length >= room.min_players;
  const npcIds = useNpcIds();
  const [npcError, setNpcError] = useState<string | null>(null);

  async function npcAction(action: () => Promise<unknown>) {
    setNpcError(null);
    try {
      await action(); // 参加者の変化はリアルタイムで一覧に届く
    } catch (e) {
      setNpcError(e instanceof Error ? e.message : '操作できませんでした');
    }
  }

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

  return (
    <View>
      <Text style={styles.label}>
        参加者 {members.length} / {room.max_players}
      </Text>
      <View style={styles.chips}>
        {members.map((m) => (
          <View key={m.user_id} style={[styles.chip, m.user_id === myId && styles.chipMe, npcIds.includes(m.user_id) && styles.chipNpc]}>
            <Text style={styles.chipText}>
              {m.user_id === room.host_id ? '★ ' : ''}
              {m.nickname}
            </Text>
            {isHost && npcIds.includes(m.user_id) && (
              <Pressable onPress={() => npcAction(() => removeNpc(roomId, m.user_id))} hitSlop={8}>
                <Text style={styles.chipRemove}>✕</Text>
              </Pressable>
            )}
          </View>
        ))}
        {isHost && members.length < room.max_players && (
          <Pressable style={styles.addNpc} onPress={() => npcAction(() => addNpc(roomId))}>
            <Text style={styles.addNpcText}>＋ NPCを追加</Text>
          </Pressable>
        )}
      </View>
      {npcError && <Text style={styles.error}>{npcError}</Text>}
      {room.has_npc && <Text style={styles.hint}>NPCが入った試合はレートの対象外です。NPCはホストのアプリが開いている間だけ動きます。</Text>}
      {isHost ? (
        <View style={styles.startBox}>
          <Pressable style={[styles.startButton, (!enough || starting) && styles.disabled]} disabled={!enough || starting} onPress={onStart}>
            <Text style={styles.startText}>試合開始</Text>
          </Pressable>
          {!enough && <Text style={styles.hint}>開始には{room.min_players}人以上が必要です</Text>}
          {startError && <Text style={styles.error}>{startError}</Text>}
        </View>
      ) : (
        <Text style={styles.hint}>ホストの開始を待っています…</Text>
      )}
      <Pressable
        onPress={() =>
          leaveRoom(roomId)
            .then(() => router.replace('/lobby'))
            .catch((e) => setNpcError(e instanceof Error ? e.message : '抜けられませんでした'))
        }
        hitSlop={8}
      >
        <Text style={styles.leave}>このルームから抜ける</Text>
      </Pressable>
    </View>
  );
}

function Stat({ label, value, good }: { label: string; value: number; good?: boolean }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={[styles.statValue, good ? value >= TRUSTED_LINE && styles.green : value >= SUSPICIOUS_LINE && styles.red]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0b0b0f', paddingTop: 52 },
  center: { flex: 1, backgroundColor: '#0b0b0f', alignItems: 'center', justifyContent: 'center', gap: 16 },
  header: { paddingHorizontal: 16 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  code: { color: '#fff', fontSize: 16, fontWeight: '800', letterSpacing: 3 },
  statusText: { color: '#888', fontSize: 12 },
  body: { flex: 1, paddingHorizontal: 16 },
  hidden: { display: 'none' },
  pad: { paddingBottom: 24, gap: 10 },
  section: { color: '#e5484d', fontWeight: '800', letterSpacing: 2, fontSize: 12, marginTop: 8 },
  statRow: { flexDirection: 'row', gap: 10 },
  stat: { flex: 1, backgroundColor: '#15151c', borderRadius: 12, padding: 14 },
  statLabel: { color: '#888', fontSize: 12 },
  statValue: { color: '#fff', fontSize: 32, fontWeight: '800' },
  playerRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#1d1d26' },
  playerName: { color: '#fff', flex: 1 },
  playerStat: { color: '#aaa', width: 64, textAlign: 'right', fontVariant: ['tabular-nums'] },
  profileName: { color: '#fff', fontSize: 22, fontWeight: '800' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  label: { color: '#999', fontSize: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#1d1d26', borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10 },
  chipMe: { borderWidth: 1, borderColor: '#e5484d' },
  chipText: { color: '#ddd', fontSize: 13 },
  chipNpc: { backgroundColor: '#1c2433' },
  chipRemove: { color: '#999', marginLeft: 6 },
  addNpc: { borderWidth: 1, borderStyle: 'dashed', borderColor: '#5b8def', borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10 },
  addNpcText: { color: '#5b8def', fontSize: 13 },
  startBox: { gap: 6, marginBottom: 8 },
  startButton: { backgroundColor: '#e5484d', borderRadius: 8, padding: 14, alignItems: 'center' },
  startText: { color: '#fff', fontWeight: '800', fontSize: 16, letterSpacing: 2 },
  disabled: { opacity: 0.4 },
  hint: { color: '#777', fontSize: 12, lineHeight: 18 },
  link: { color: '#e5484d', padding: 4 },
  leave: { color: '#888', textAlign: 'center', textDecorationLine: 'underline', marginTop: 4, marginBottom: 8, fontSize: 12 },
  error: { color: '#ff8a8a', textAlign: 'center' },
  red: { color: '#e5484d' },
  green: { color: '#46a758' },
});
