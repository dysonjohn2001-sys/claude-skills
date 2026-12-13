import { zodResolver } from '@hookform/resolvers/zod';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Platform } from 'react-native';
import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import { useApp } from '@/state/app';
import { Banner, Button, Card, Field, Row, Screen, Text } from '@/ui/primitives';

const Schema = z.object({ email: z.string().trim().email('Enter a valid email'), password: z.string().min(1, 'Enter your password') });
type Form = z.infer<typeof Schema>;

export default function SignIn() {
  const { exitToWelcome } = useApp();
  const [error, setError] = useState<string | null>(null);
  const [appleAvailable, setAppleAvailable] = useState(false);
  const { control, handleSubmit, formState } = useForm<Form>({ resolver: zodResolver(Schema), defaultValues: { email: '', password: '' } });
  useEffect(() => {
    if (Platform.OS === 'ios') AppleAuthentication.isAvailableAsync().then(setAppleAvailable).catch(() => {});
  }, []);

  const afterAuth = async () => {
    const { data } = await supabase().auth.mfa.getAuthenticatorAssuranceLevel();
    if (data && data.nextLevel === 'aal2' && data.currentLevel !== 'aal2') router.replace('/(auth)/mfa');
    else router.replace('/');
  };

  const onSubmit = handleSubmit(async ({ email, password }) => {
    setError(null);
    const { error: e } = await supabase().auth.signInWithPassword({ email, password });
    if (e) return setError(e.message === 'Invalid login credentials' ? 'Email or password is incorrect.' : e.message);
    await afterAuth();
  });

  const google = async () => {
    setError(null);
    const redirectTo = Linking.createURL('auth-callback');
    const { data, error: e } = await supabase().auth.signInWithOAuth({ provider: 'google', options: { redirectTo, skipBrowserRedirect: true } });
    if (e || !data.url) return setError(e?.message ?? 'Google sign-in is not configured.');
    const res = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
    if (res.type !== 'success') return;
    const code = new URL(res.url).searchParams.get('code');
    if (!code) return setError('Sign-in was not completed.');
    const { error: ex } = await supabase().auth.exchangeCodeForSession(code);
    if (ex) return setError(ex.message);
    await afterAuth();
  };

  const apple = async () => {
    setError(null);
    try {
      const cred = await AppleAuthentication.signInAsync({ requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL] });
      if (!cred.identityToken) throw new Error('Apple did not return an identity token.');
      const { error: e } = await supabase().auth.signInWithIdToken({ provider: 'apple', token: cred.identityToken });
      if (e) throw e;
      await afterAuth();
    } catch (e) {
      if ((e as { code?: string }).code !== 'ERR_REQUEST_CANCELED') setError((e as Error).message);
    }
  };

  return (
    <Screen>
      <Text variant="display" style={{ marginTop: 24 }}>
        Welcome back
      </Text>
      <Text muted>Sign in to your family’s ledger.</Text>
      {error ? <Banner tone="danger" title={error} /> : null}
      <Card>
        <Controller control={control} name="email" render={({ field }) => <Field label="Email" autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" value={field.value} onChangeText={field.onChange} error={formState.errors.email?.message} />} />
        <Controller control={control} name="password" render={({ field }) => <Field label="Password" secureTextEntry autoComplete="password" textContentType="password" value={field.value} onChangeText={field.onChange} error={formState.errors.password?.message} onSubmitEditing={() => onSubmit()} />} />
        <Button title="Sign in" onPress={onSubmit} loading={formState.isSubmitting} />
        <Row style={{ justifyContent: 'space-between' }}>
          <Button title="Forgot password?" kind="ghost" small onPress={() => router.push('/(auth)/forgot')} />
          <Button title="Create account" kind="ghost" small onPress={() => router.push('/(auth)/sign-up')} />
        </Row>
      </Card>
      {appleAvailable ? (
        <AppleAuthentication.AppleAuthenticationButton buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN} buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK} cornerRadius={12} style={{ height: 48 }} onPress={apple} />
      ) : null}
      <Button title="Continue with Google" kind="secondary" icon="logo-google" onPress={google} />
      <Button title="Back" kind="ghost" onPress={async () => (await exitToWelcome(), router.replace('/welcome'))} />
    </Screen>
  );
}
