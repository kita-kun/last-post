import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useState, type PropsWithChildren } from 'react';
import { supabase } from '@/lib/supabase';

type AuthState = {
  session: Session | null;
  nickname: string | null;
  loading: boolean;
  error: string | null;
  saveNickname: (name: string) => Promise<void>;
  isAnonymous: boolean; // メールアドレスを紐付けていない（匿名アカウント）
};

const AuthContext = createContext<AuthState | null>(null);

// ログイン状態をアプリ全体に配る仕組み。どの画面からでも useAuth() で取り出せる
export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [nickname, setNickname] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      // 1. 端末に保存されているログイン状態を読む
      const { data } = await supabase.auth.getSession();
      let current = data.session;

      // 2. まだログインしていなければ匿名ログイン（＝プレイヤー登録）
      if (!current) {
        const { data: signIn, error: signInError } = await supabase.auth.signInAnonymously();
        if (signInError) {
          if (!cancelled) {
            setError('ログインに失敗しました：' + signInError.message);
            setLoading(false);
          }
          return;
        }
        current = signIn.session;
      }
      if (cancelled) return;
      setSession(current);

      // 3. 登録済みのニックネームを読む（未登録なら null）
      if (current) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('nickname')
          .eq('id', current.user.id)
          .maybeSingle();
        if (!cancelled) setNickname(profile?.nickname ?? null);
      }
      if (!cancelled) setLoading(false);
    }

    init();

    // ログイン状態が変わったら（期限の延長・メールの紐付け・別アカウントでのログインなど）最新の状態を受け取る
    const { data: listener } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      // ログアウト（アカウント削除など）したら、新しい匿名アカウントで始め直す
      if (event === 'SIGNED_OUT') {
        setNickname(null);
        supabase.auth.signInAnonymously().then(() => {});
        return;
      }
      if (s && (event === 'SIGNED_IN' || event === 'USER_UPDATED')) {
        // 別のアカウントでログインしたときは、そのアカウントのニックネームを読み直す
        supabase
          .from('profiles')
          .select('nickname')
          .eq('id', s.user.id)
          .maybeSingle()
          .then(({ data }) => setNickname(data?.nickname ?? null));
      }
    });
    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, []);

  // ニックネームの保存は、サーバー側の関数 set_nickname に依頼する（文字数チェックもサーバー側）
  async function saveNickname(name: string) {
    const { error: rpcError } = await supabase.rpc('set_nickname', { p_nickname: name });
    if (rpcError) throw new Error(rpcError.message);
    setNickname(name.trim());
  }

  return (
    <AuthContext.Provider
      value={{ session, nickname, loading, error, saveNickname, isAnonymous: session?.user.is_anonymous ?? true }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth は AuthProvider の内側で使ってください');
  return ctx;
}
