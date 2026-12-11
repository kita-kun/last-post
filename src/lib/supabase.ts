import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!url || !key || url.includes('xxxx') || key.includes('xxxx')) {
  throw new Error('.env に EXPO_PUBLIC_SUPABASE_URL と EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY を設定してください');
}

// アプリ全体で使う「Supabaseへの窓口」。ここ1か所だけで作る
export const supabase = createClient(url, key, {
  auth: {
    // ログイン状態を端末に保存する（再起動しても続く）。Web ではブラウザの保存領域を自動で使う
    ...(Platform.OS !== 'web' ? { storage: AsyncStorage } : {}),
    autoRefreshToken: true,    // ログインの有効期限を自動で延長する
    persistSession: true,
    detectSessionInUrl: false, // ブラウザ向けの機能なのでオフ
  },
});

// アプリが前面にあるときだけ、ログイン期限の自動延長を動かす（電池と通信の節約）
AppState.addEventListener('change', (state) => {
  if (state === 'active') supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});
