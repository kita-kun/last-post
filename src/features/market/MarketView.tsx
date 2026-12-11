import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { supabase } from '@/lib/supabase';
import { fetchMySecrets, type Secret } from '@/features/secrets/api';
import { buyListing, cancelListing, fetchListings, fetchMyPurchases, kindLabel, listSecret, PRICES, type Listing } from './api';

type Props = {
  roomId: string;
  myId: string | undefined;
  alive: boolean;
  trustOf: (userId: string) => number; // 出品者の信用度を表示するため
  onBought: () => void; // 買ったカードを秘密情報の一覧に反映するため
};

// 情報売買：出品一覧・購入・出品・取り下げ
export function MarketView({ roomId, myId, alive, trustOf, onBought }: Props) {
  const [listings, setListings] = useState<Listing[]>([]);
  const [bought, setBought] = useState<number[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [sellOpen, setSellOpen] = useState(false);
  const [secrets, setSecrets] = useState<Secret[]>([]);
  const [pick, setPick] = useState<number | null>(null);
  const [price, setPrice] = useState(3);

  // 出品一覧はリアルタイムで更新（新しい出品・売れた数・取り下げ）
  useEffect(() => {
    let cancelled = false;
    const reload = () => {
      fetchListings(roomId).then((l) => !cancelled && setListings(l)).catch(() => {});
      if (myId) fetchMyPurchases(roomId, myId).then((b) => !cancelled && setBought(b)).catch(() => {});
    };
    const channel = supabase
      .channel(`market:${roomId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'market_listings', filter: `room_id=eq.${roomId}` }, (payload) => {
        const row = payload.new as Listing;
        if (!row?.id) return;
        setListings((prev) => [row, ...prev.filter((l) => l.id !== row.id)].sort((a, b) => b.id - a.id));
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') reload();
      });
    reload();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [roomId, myId]);

  async function run(action: () => Promise<string | void>) {
    setMessage(null);
    try {
      const r = await action();
      if (typeof r === 'string') setMessage(r);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '操作できませんでした');
    }
  }

  function onBuy(l: Listing) {
    run(async () => {
      const content = await buyListing(l.id);
      setBought((prev) => [...prev, l.id]);
      onBought();
      return `購入しました：「${content}」（${l.price}分）`;
    });
  }

  async function openSell() {
    setSellOpen(true);
    setPick(null);
    if (myId) setSecrets(await fetchMySecrets(roomId, myId).catch(() => []));
  }

  function onSell() {
    if (pick === null) return;
    setSellOpen(false);
    run(async () => {
      await listSecret(roomId, pick, price);
      return `出品しました（${price}分）`;
    });
  }

  const active = listings.filter((l) => l.active);

  return (
    <View style={{ gap: 8 }}>
      {alive && (
        <Pressable style={styles.sellButton} onPress={openSell}>
          <Text style={styles.sellText}>自分の秘密情報を出品する</Text>
        </Pressable>
      )}
      {message && <Text style={styles.message}>{message}</Text>}
      {active.length === 0 && <Text style={styles.muted}>出品はまだありません</Text>}
      {active.map((l) => {
        const mine = l.seller_id === myId;
        const done = bought.includes(l.id);
        return (
          <View key={l.id} style={styles.item}>
            <View style={{ flex: 1 }}>
              <Text style={styles.itemTitle}>
                {l.subject_name ? `${l.subject_name} についての${kindLabel(l.kind)}` : kindLabel(l.kind)}
              </Text>
              <Text style={styles.itemSub}>
                出品：{l.seller_name}（信用度 {trustOf(l.seller_id)}）・{l.sold_count}人が購入
              </Text>
            </View>
            {mine ? (
              <Pressable style={styles.smallButton} onPress={() => run(() => cancelListing(l.id).then(() => '取り下げました'))}>
                <Text style={styles.smallText}>取り下げ</Text>
              </Pressable>
            ) : (
              <Pressable style={[styles.buyButton, (done || !alive) && styles.disabled]} disabled={done || !alive} onPress={() => onBuy(l)}>
                <Text style={styles.buyText}>{done ? '購入済み' : `${l.price}分で買う`}</Text>
              </Pressable>
            )}
          </View>
        );
      })}

      <Modal visible={sellOpen} transparent animationType="slide" onRequestClose={() => setSellOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setSellOpen(false)} />
        <View style={styles.sheet}>
          <Text style={styles.title}>出品する</Text>
          <Text style={styles.muted}>内容は買った人にだけ見えます。誰についての情報かは、出品一覧に表示されます。</Text>
          {secrets.map((s) => (
            <Pressable key={s.id} style={[styles.card, pick === s.id && styles.cardOn]} onPress={() => setPick(s.id)}>
              <Text style={styles.cardText}>{s.content}</Text>
            </Pressable>
          ))}
          <Text style={styles.muted}>価格（ゲーム内の分）</Text>
          <View style={styles.row}>
            {PRICES.map((p) => (
              <Pressable key={p} style={[styles.chip, price === p && styles.chipOn]} onPress={() => setPrice(p)}>
                <Text style={styles.chipText}>{p}分</Text>
              </Pressable>
            ))}
          </View>
          <Pressable style={[styles.button, pick === null && styles.disabled]} disabled={pick === null} onPress={onSell}>
            <Text style={styles.buttonText}>{price}分で出品する</Text>
          </Pressable>
          <Pressable style={styles.cancel} onPress={() => setSellOpen(false)}>
            <Text style={styles.cancelText}>閉じる</Text>
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  sellButton: { borderWidth: 1, borderColor: '#e5a54d', borderRadius: 10, padding: 12, alignItems: 'center' },
  sellText: { color: '#e5a54d', fontWeight: '700' },
  message: { color: '#ddd', fontSize: 12, textAlign: 'center' },
  muted: { color: '#777', fontSize: 12 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#15151c', borderRadius: 10, padding: 12 },
  itemTitle: { color: '#fff', fontWeight: '700' },
  itemSub: { color: '#888', fontSize: 11, marginTop: 2 },
  buyButton: { backgroundColor: '#e5a54d', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 12 },
  buyText: { color: '#1a1200', fontWeight: '800', fontSize: 13 },
  smallButton: { borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 12 },
  smallText: { color: '#ccc', fontSize: 13 },
  disabled: { opacity: 0.4 },
  backdrop: { flex: 1, backgroundColor: '#0009' },
  sheet: { backgroundColor: '#15151c', borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 20, paddingBottom: 36, gap: 10, maxHeight: '85%', width: '100%', maxWidth: 480, alignSelf: 'center' },
  title: { color: '#fff', fontSize: 18, fontWeight: '800' },
  card: { backgroundColor: '#24242f', borderRadius: 10, padding: 12 },
  cardOn: { borderWidth: 1, borderColor: '#e5a54d' },
  cardText: { color: '#fff' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: '#24242f', borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 },
  chipOn: { backgroundColor: '#e5a54d' },
  chipText: { color: '#fff' },
  button: { backgroundColor: '#e5a54d', borderRadius: 10, padding: 16, alignItems: 'center' },
  buttonText: { color: '#1a1200', fontWeight: '800' },
  cancel: { alignItems: 'center', padding: 8 },
  cancelText: { color: '#aaa' },
});
