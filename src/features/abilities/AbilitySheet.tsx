import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { fetchPosts, type Post } from '@/features/feed/api';
import { ABILITIES, fetchMyAbility, type Ability } from '@/features/secrets/api';
import { ABILITY_RULES, activateAbility, fetchMyAbilityUses, type AbilityUse } from './api';

type Member = { user_id: string; nickname: string };
type Props = { roomId: string; myId: string | undefined; members: Member[]; alive: boolean };

const ABILITY_KEYS = Object.keys(ABILITIES) as Ability[];

// 能力を使うシート。自分の能力によって、選ぶもの（投稿・相手・嘘の能力）が変わる
export function AbilitySheet({ roomId, myId, members, alive }: Props) {
  const [open, setOpen] = useState(false);
  const [ability, setAbility] = useState<Ability | null>(null);
  const [uses, setUses] = useState<AbilityUse[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [targetUser, setTargetUser] = useState<string | null>(null);
  const [targetPost, setTargetPost] = useState<number | null>(null);
  const [claim, setClaim] = useState<Ability | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!alive || !myId) return null;

  async function openSheet() {
    setTargetUser(null);
    setTargetPost(null);
    setClaim(null);
    setError(null);
    setOpen(true);
    try {
      const [a, u, p] = await Promise.all([fetchMyAbility(roomId, myId!), fetchMyAbilityUses(roomId, myId!), fetchPosts(roomId)]);
      setAbility(a);
      setUses(u);
      setPosts(p);
    } catch (e) {
      setError(e instanceof Error ? e.message : '読み込みに失敗しました');
    }
  }

  const rules = ability ? ABILITY_RULES[ability] : null;
  const remaining = rules ? rules.limit - uses.length : 0;
  const others = members.filter((m) => m.user_id !== myId);
  const nameOf = (id: string) => members.find((m) => m.user_id === id)?.nickname ?? '???';

  // 能力ごとに選べる投稿
  const selectablePosts =
    ability === 'hacker'
      ? posts.filter((p) => p.is_anonymous)
      : ability === 'influencer'
        ? posts.filter((p) => p.author_id === myId)
        : [];

  // 能力ごとに、何を選べば使えるようになるか
  let ready = false;
  if (ability === 'hacker' || ability === 'influencer') ready = targetPost !== null;
  if (ability === 'detective') ready = targetUser !== null;
  if (ability === 'trickster') ready = targetUser !== null && claim !== null;

  async function onUse() {
    setBusy(true);
    setError(null);
    try {
      const result = await activateAbility(roomId, {
        targetUser: targetUser ?? undefined,
        targetPost: targetPost ?? undefined,
        claimAbility: claim ?? undefined,
      });
      setUses((prev) => [{ id: Date.now(), ability: ability!, result, created_at: new Date().toISOString() }, ...prev]);
      setTargetUser(null);
      setTargetPost(null);
      setClaim(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '能力を使えませんでした');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Pressable style={styles.openButton} onPress={openSheet} hitSlop={8}>
        <Text style={styles.openText}>能力を使う</Text>
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} />
        <View style={styles.sheet}>
          <Text style={styles.title}>{ability ? `能力：${ABILITIES[ability].label}` : '能力'}</Text>
          {rules && (
            <Text style={styles.rule}>
              {rules.howTo}。コスト{rules.cost}分・残り{Math.max(0, remaining)}回
            </Text>
          )}

          <ScrollView style={styles.body} contentContainerStyle={{ gap: 10 }}>
            {remaining > 0 && (ability === 'hacker' || ability === 'influencer') && (
              <>
                <Text style={styles.label}>{ability === 'hacker' ? '匿名投稿を選ぶ' : '拡散する自分の投稿を選ぶ'}</Text>
                {selectablePosts.length === 0 && <Text style={styles.label}>選べる投稿がありません</Text>}
                {selectablePosts.slice(-10).reverse().map((p) => (
                  <Pressable
                    key={p.id}
                    style={[styles.postItem, targetPost === p.id && styles.postItemOn]}
                    onPress={() => setTargetPost(p.id)}
                  >
                    <Text style={styles.postText} numberOfLines={2}>
                      {p.body}
                    </Text>
                  </Pressable>
                ))}
              </>
            )}

            {remaining > 0 && (ability === 'detective' || ability === 'trickster') && (
              <>
                <Text style={styles.label}>{ability === 'detective' ? '調べる相手' : '偽情報の対象（誰についての嘘か）'}</Text>
                <View style={styles.row}>
                  {(ability === 'detective' ? others : members).map((m) => (
                    <Pressable
                      key={m.user_id}
                      style={[styles.chip, targetUser === m.user_id && styles.chipOn]}
                      onPress={() => setTargetUser(m.user_id)}
                    >
                      <Text style={styles.chipText}>
                        {m.nickname}
                        {m.user_id === myId ? '（自分）' : ''}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}

            {remaining > 0 && ability === 'trickster' && targetUser && (
              <>
                <Text style={styles.label}>嘘の能力（{nameOf(targetUser)} の能力は…）</Text>
                <View style={styles.row}>
                  {ABILITY_KEYS.map((a) => (
                    <Pressable key={a} style={[styles.chip, claim === a && styles.chipOn]} onPress={() => setClaim(a)}>
                      <Text style={styles.chipText}>{ABILITIES[a].label}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}

            {uses.length > 0 && (
              <>
                <Text style={styles.label}>これまでの結果</Text>
                {uses.map((u) => (
                  <Text key={u.id} style={styles.result}>
                    {u.result}
                  </Text>
                ))}
              </>
            )}
            {error && <Text style={styles.error}>{error}</Text>}
          </ScrollView>

          {remaining > 0 && (
            <Pressable style={[styles.button, (!ready || busy) && styles.disabled]} disabled={!ready || busy} onPress={onUse}>
              <Text style={styles.buttonText}>{rules ? `${rules.cost}分払って能力を使う` : '能力を使う'}</Text>
            </Pressable>
          )}
          <Pressable style={styles.cancel} onPress={() => setOpen(false)}>
            <Text style={styles.cancelText}>閉じる</Text>
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  openButton: { borderWidth: 1, borderColor: '#5b8def', backgroundColor: '#5b8def22', borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 },
  openText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  backdrop: { flex: 1, backgroundColor: '#0009' },
  sheet: {
    backgroundColor: '#15151c',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 20,
    paddingBottom: 36,
    gap: 10,
    maxHeight: '85%',
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  title: { color: '#fff', fontSize: 18, fontWeight: '800' },
  rule: { color: '#999', fontSize: 12, lineHeight: 18 },
  body: { maxHeight: 380 },
  label: { color: '#888', fontSize: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: '#24242f', borderRadius: 999, paddingVertical: 10, paddingHorizontal: 16 },
  chipOn: { backgroundColor: '#5b8def' },
  chipText: { color: '#fff', fontSize: 15 },
  postItem: { backgroundColor: '#24242f', borderRadius: 8, padding: 12 },
  postItemOn: { borderWidth: 1, borderColor: '#5b8def', backgroundColor: '#1c2740' },
  postText: { color: '#ddd' },
  result: { color: '#fff', backgroundColor: '#24242f', borderRadius: 8, padding: 10, lineHeight: 20 },
  error: { color: '#ff8a8a' },
  button: { backgroundColor: '#5b8def', borderRadius: 10, padding: 16, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  disabled: { opacity: 0.4 },
  cancel: { alignItems: 'center', padding: 8 },
  cancelText: { color: '#aaa' },
});
