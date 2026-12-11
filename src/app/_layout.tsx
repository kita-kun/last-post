import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, View } from 'react-native';
import { AuthProvider } from '@/features/auth/AuthProvider';

// すべての画面を包む外枠。ここでログインの仕組みを全画面に配る
// PC（ブラウザ）の広い画面でも、スマホと同じ幅で中央に表示する
export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar style="light" />
      <View style={styles.outer}>
        <View style={styles.inner}>
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#0b0b0f' } }} />
        </View>
      </View>
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  outer: { flex: 1, backgroundColor: '#050507', alignItems: 'center' },
  inner: { flex: 1, width: '100%', maxWidth: 480, backgroundColor: '#0b0b0f' },
});
