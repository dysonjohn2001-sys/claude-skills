import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider, useApp } from '@/state/app';
import { AppLockProvider } from '@/state/lock';
import { PeriodProvider } from '@/state/period';
import { AppThemeProvider, useTheme } from '@/theme/ThemeContext';
import { OfflineBanner } from '@/ui/OfflineBanner';

SplashScreen.preventAutoHideAsync().catch(() => {});

function Shell() {
  const t = useTheme();
  const { ready } = useApp();
  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);
  const nav = t.dark ? DarkTheme : DefaultTheme;
  return (
    <ThemeProvider value={{ ...nav, colors: { ...nav.colors, background: t.bg, card: t.surface, text: t.text, border: t.border, primary: t.accent } }}>
      <StatusBar style={t.dark ? 'light' : 'dark'} />
      <AppLockProvider>
        <OfflineBanner />
        <Stack screenOptions={{ headerShadowVisible: false, headerStyle: { backgroundColor: t.bg }, headerTintColor: t.text, headerBackButtonDisplayMode: 'minimal', contentStyle: { backgroundColor: t.bg } }}>
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="welcome" options={{ headerShown: false }} />
          <Stack.Screen name="(auth)" options={{ headerShown: false }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="transaction/new" options={{ presentation: 'modal', title: 'Add expense' }} />
          <Stack.Screen name="receipts/review" options={{ title: 'Review receipt' }} />
        </Stack>
      </AppLockProvider>
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AppThemeProvider>
          <AppProvider>
            <PeriodProvider>
              <Shell />
            </PeriodProvider>
          </AppProvider>
        </AppThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
