import { Redirect } from 'expo-router';
import { useApp } from '@/state/app';
import { LoadingState, Screen } from '@/ui/primitives';

/** Splash router: decides between onboarding, sign-in, household setup and the app. */
export default function Index() {
  const { ready, mode, session, householdId } = useApp();
  if (!ready)
    return (
      <Screen scroll={false}>
        <LoadingState label="Opening FamilyLedger…" />
      </Screen>
    );
  if (!mode) return <Redirect href="/welcome" />;
  if (mode === 'live' && !session) return <Redirect href="/(auth)/sign-in" />;
  if (mode === 'live' && !householdId) return <Redirect href="/household/create" />;
  return <Redirect href="/(tabs)/home" />;
}
