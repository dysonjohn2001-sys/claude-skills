import { zodResolver } from '@hookform/resolvers/zod';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { supabase } from '@/lib/supabase';
import { Banner, Button, Card, Field, Screen, Text } from '@/ui/primitives';

const Schema = z
  .object({
    name: z.string().trim().min(1, 'Your name').max(60),
    email: z.string().trim().email('Enter a valid email'),
    password: z.string().min(10, 'At least 10 characters').regex(/[a-z]/, 'Add a lowercase letter').regex(/[A-Z]/, 'Add an uppercase letter').regex(/\d/, 'Add a number'),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: 'Passwords don’t match', path: ['confirm'] });
type Form = z.infer<typeof Schema>;

export default function SignUp() {
  const [message, setMessage] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);
  const { control, handleSubmit, formState } = useForm<Form>({ resolver: zodResolver(Schema), defaultValues: { name: '', email: '', password: '', confirm: '' } });
  const onSubmit = handleSubmit(async ({ name, email, password }) => {
    const { data, error } = await supabase().auth.signUp({ email, password, options: { data: { display_name: name }, emailRedirectTo: Linking.createURL('auth-callback') } });
    if (error) return setMessage({ tone: 'danger', text: error.message });
    if (data.session) router.replace('/');
    else setMessage({ tone: 'success', text: 'Check your inbox to confirm your email, then sign in.' });
  });
  return (
    <Screen>
      <Text variant="display" style={{ marginTop: 24 }}>
        Create your account
      </Text>
      {message ? <Banner tone={message.tone} title={message.text} /> : null}
      <Card>
        <Controller control={control} name="name" render={({ field }) => <Field label="Your name" autoComplete="name" value={field.value} onChangeText={field.onChange} error={formState.errors.name?.message} />} />
        <Controller control={control} name="email" render={({ field }) => <Field label="Email" autoCapitalize="none" keyboardType="email-address" autoComplete="email" value={field.value} onChangeText={field.onChange} error={formState.errors.email?.message} />} />
        <Controller control={control} name="password" render={({ field }) => <Field label="Password" secureTextEntry autoComplete="new-password" textContentType="newPassword" value={field.value} onChangeText={field.onChange} error={formState.errors.password?.message} hint="10+ characters with upper, lower and a number" />} />
        <Controller control={control} name="confirm" render={({ field }) => <Field label="Confirm password" secureTextEntry value={field.value} onChangeText={field.onChange} error={formState.errors.confirm?.message} />} />
        <Button title="Create account" onPress={onSubmit} loading={formState.isSubmitting} />
      </Card>
      <Button title="I already have an account" kind="ghost" onPress={() => router.back()} />
    </Screen>
  );
}
