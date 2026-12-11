import { supabase } from '@/lib/supabase';

export type Listing = {
  id: number;
  room_id: string;
  seller_id: string;
  seller_name: string;
  secret_id: number;
  subject_name: string | null; // 誰についての情報か（ルーム全体のヒントなら null）
  kind: string;
  price: number;
  active: boolean;
  sold_count: number;
  created_at: string;
};

export const SEARCH_COST = 2;
export const PRICES = [1, 2, 3, 5, 7, 10];

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

// 情報検索：相手の今の残り時間が秘密カードとして手に入る（2分）
export const searchInfo = (roomId: string, targetId: string) => rpc<string>('search_info', { p_room_id: roomId, p_target: targetId });

export const listSecret = (roomId: string, secretId: number, price: number) =>
  rpc<number>('list_secret', { p_room_id: roomId, p_secret_id: secretId, p_price: price });

export const cancelListing = (listingId: number) => rpc<void>('cancel_listing', { p_listing_id: listingId });

// 購入：価格の分の時間が出品者に移り、カードの写しが手に入る。戻り値はカードの内容
export const buyListing = (listingId: number) => rpc<string>('buy_listing', { p_listing_id: listingId });

export async function fetchListings(roomId: string): Promise<Listing[]> {
  const { data, error } = await supabase.from('market_listings').select('*').eq('room_id', roomId).order('id', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Listing[];
}

export async function fetchMyPurchases(roomId: string, userId: string): Promise<number[]> {
  const { data, error } = await supabase.from('market_purchases').select('listing_id').eq('room_id', roomId).eq('buyer_id', userId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.listing_id as number);
}

export function kindLabel(kind: string): string {
  return kind === 'ability' ? '能力の情報' : kind === 'time' ? '残り時間の情報' : 'ルームのヒント';
}
