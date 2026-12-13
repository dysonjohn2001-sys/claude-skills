import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform, View } from 'react-native';
import { useTheme } from '@/theme/ThemeContext';
import { Button, Ionicons, Text } from '@/ui/primitives';

const KEY = 'familyledger.applock';
interface LockSettings {
  enabled: boolean;
  timeoutSeconds: number;
}
const Ctx = createContext<{ settings: LockSettings; setSettings: (s: LockSettings) => Promise<void>; available: boolean } | null>(null);

/** Face ID / Touch ID / device passcode lock, applied on cold start and after the app is backgrounded past the timeout. */
export function AppLockProvider({ children }: { children: ReactNode }) {
  const t = useTheme();
  const [settings, setState] = useState<LockSettings>({ enabled: false, timeoutSeconds: 60 });
  const [locked, setLocked] = useState(false);
  const [available, setAvailable] = useState(false);
  const backgroundedAt = useRef<number | null>(null);

  useEffect(() => {
    (async () => {
      if (Platform.OS !== 'web') setAvailable((await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync()));
      const raw = await AsyncStorage.getItem(KEY).catch(() => null);
      if (raw) {
        const s = JSON.parse(raw) as LockSettings;
        setState(s);
        if (s.enabled) setLocked(true);
      }
    })();
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') backgroundedAt.current = Date.now();
      if (st === 'active' && settings.enabled && backgroundedAt.current && Date.now() - backgroundedAt.current > settings.timeoutSeconds * 1000) setLocked(true);
    });
    return () => sub.remove();
  }, [settings]);

  const unlock = useCallback(async () => {
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Unlock FamilyLedger', fallbackLabel: 'Use passcode' });
    if (r.success) setLocked(false);
  }, []);

  useEffect(() => {
    if (!locked) return;
    // Prompt once when the lock engages; the overlay's Unlock button retries.
    LocalAuthentication.authenticateAsync({ promptMessage: 'Unlock FamilyLedger', fallbackLabel: 'Use passcode' })
      .then((r) => r.success && setLocked(false))
      .catch(() => {});
  }, [locked]);

  const setSettings = async (s: LockSettings) => {
    if (s.enabled && !settings.enabled) {
      const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Confirm to turn on app lock' });
      if (!r.success) throw new Error('Authentication was cancelled.');
    }
    setState(s);
    await AsyncStorage.setItem(KEY, JSON.stringify(s));
  };

  return (
    <Ctx.Provider value={{ settings, setSettings, available }}>
      {children}
      {locked ? (
        <View accessibilityViewIsModal style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32 }}>
          <Ionicons name="lock-closed" size={48} color={t.accent} />
          <Text variant="title">FamilyLedger is locked</Text>
          <Text muted style={{ textAlign: 'center' }}>
            Your financial data is hidden until you unlock.
          </Text>
          <Button title="Unlock" icon="finger-print" onPress={unlock} kind="accent" />
        </View>
      ) : null}
    </Ctx.Provider>
  );
}

export function useAppLock() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppLock outside provider');
  return v;
}
