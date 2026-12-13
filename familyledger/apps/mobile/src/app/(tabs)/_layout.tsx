import { Redirect, router } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { Pressable, View } from 'react-native';
import { useApp } from '@/state/app';
import { useLedger } from '@/data/selectors';
import { useTheme } from '@/theme/ThemeContext';
import { Ionicons, type IconName } from '@/ui/primitives';

function icon(name: IconName, active: IconName) {
  function TabIcon({ color, focused }: { color: unknown; focused: boolean }) {
    return <Ionicons name={focused ? active : name} size={24} color={color as string} />;
  }
  return TabIcon;
}

export default function TabLayout() {
  const t = useTheme();
  const { repo, ready } = useApp();
  const { ledger } = useLedger();
  if (ready && !repo) return <Redirect href="/" />;
  const reviewCount = ledger?.snap.review.length ?? 0;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.accent,
        tabBarInactiveTintColor: t.textFaint,
        tabBarStyle: { backgroundColor: t.surface, borderTopColor: t.border, height: 84, paddingTop: 6 },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
      }}>
      <Tabs.Screen name="home" options={{ title: 'Home', tabBarIcon: icon('home-outline', 'home') }} />
      <Tabs.Screen name="transactions" options={{ title: 'Transactions', tabBarIcon: icon('list-outline', 'list'), tabBarBadge: reviewCount ? reviewCount : undefined }} />
      <Tabs.Screen
        name="scan"
        options={{
          title: 'Scan',
          tabBarAccessibilityLabel: 'Scan a receipt',
          tabBarButton: () => (
            <View style={{ flex: 1, alignItems: 'center' }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Scan a receipt"
                onPress={() => router.push('/(tabs)/scan')}
                style={({ pressed }) => ({ marginTop: -22, width: 64, height: 64, borderRadius: 32, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6, transform: [{ scale: pressed ? 0.95 : 1 }], borderWidth: 4, borderColor: t.surface })}>
                <Ionicons name="scan" size={28} color={t.onAccent} />
              </Pressable>
            </View>
          ),
        }}
      />
      <Tabs.Screen name="budgets" options={{ title: 'Budgets', tabBarIcon: icon('pie-chart-outline', 'pie-chart') }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: icon('grid-outline', 'grid') }} />
    </Tabs>
  );
}
