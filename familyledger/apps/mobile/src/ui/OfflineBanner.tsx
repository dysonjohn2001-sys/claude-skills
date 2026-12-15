import NetInfo from '@react-native-community/netinfo';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { Ionicons, Text } from './primitives';

// On web the browser's online/offline flag is enough; skip NetInfo's reachability probe (it requests the page origin).
if (Platform.OS === 'web') NetInfo.configure({ reachabilityShouldRun: () => false });

/** Live mode needs the network for fresh data; cached data stays readable and the banner says so. Demo mode works offline. */
export function OfflineBanner() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { mode } = useApp();
  const [offline, setOffline] = useState(false);
  useEffect(() => NetInfo.addEventListener((s) => setOffline(s.isConnected === false)), []);
  if (!offline || mode !== 'live') return null;
  return (
    <View accessibilityRole="alert" style={{ position: 'absolute', zIndex: 50, top: insets.top + 4, alignSelf: 'center', flexDirection: 'row', gap: 6, alignItems: 'center', backgroundColor: t.warningSoft, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 }}>
      <Ionicons name="cloud-offline" size={14} color={t.warning} />
      <Text variant="caption" color={t.warning}>
        Offline — showing saved data. Changes need a connection.
      </Text>
    </View>
  );
}
