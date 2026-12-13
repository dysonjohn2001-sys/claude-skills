import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { ErrorState, LoadingState, Screen } from '@/ui/primitives';

/** Deep link target for email confirmation and OAuth (PKCE code exchange). */
export default function AuthCallback() {
  const { code, error_description } = useLocalSearchParams<{ code?: string; error_description?: string }>();
  const [error, setError] = useState<string | null>(error_description ?? null);
  useEffect(() => {
    if (!code) return;
    supabase()
      .auth.exchangeCodeForSession(code)
      .then(({ error: e }) => (e ? setError(e.message) : router.replace('/')));
  }, [code]);
  return <Screen>{error ? <ErrorState error={new Error(error)} onRetry={() => router.replace('/')} /> : <LoadingState label="Signing you in…" />}</Screen>;
}
