import { supabase } from '@/lib/supabase';

export type MyRating = { rating: number; games: number; wins: number };
export type RankingRow = { user_id: string; rating: number; games: number; wins: number; nickname: string };

// メールアドレスを紐付ける：確認メールが届き、リンクを開くと紐付けが完了する
// （匿名アカウントのデータ・ニックネームはそのまま引き継がれる）
export async function linkEmail(email: string) {
  const { error } = await supabase.auth.updateUser({ email: email.trim() });
  if (error) throw new Error(error.message);
}

// パスワードを設定する（紐付けが完了したあと。別の端末からログインするときに使う）
export async function setPassword(password: string) {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw new Error(error.message);
}

// 別の端末などで、紐付け済みのアカウントにログインする
export async function signIn(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(error.message);
}

// 確認メールのリンクを開いたあと、最新のアカウント状態を取り直す
export async function refreshAccount() {
  await supabase.auth.refreshSession();
  await supabase.auth.getUser();
}

export async function fetchMyRating(userId: string): Promise<MyRating | null> {
  const { data } = await supabase.from('player_ratings').select('rating, games, wins').eq('user_id', userId).maybeSingle();
  return (data as MyRating | null) ?? null;
}

// ランキング（上位20人）
export async function fetchRanking(): Promise<RankingRow[]> {
  const { data: ratings } = await supabase
    .from('player_ratings')
    .select('user_id, rating, games, wins')
    .gt('games', 0)
    .order('rating', { ascending: false })
    .limit(20);
  const rows = (ratings ?? []) as Omit<RankingRow, 'nickname'>[];
  if (rows.length === 0) return [];
  const { data: profiles } = await supabase.from('profiles').select('id, nickname').in('id', rows.map((r) => r.user_id));
  const names = new Map((profiles ?? []).map((p) => [p.id as string, p.nickname as string]));
  return rows.map((r) => ({ ...r, nickname: names.get(r.user_id) ?? '???' }));
}

// アカウントを削除する（プロフィール・レート・参加記録も消える。元に戻せない）
// 削除後はログアウトし、新しい匿名アカウントで始め直す
export async function deleteMyAccount() {
  const { error } = await supabase.rpc('delete_my_account');
  if (error) throw new Error(error.message);
  await supabase.auth.signOut();
}
