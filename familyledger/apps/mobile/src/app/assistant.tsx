import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, TextInput, View, type ScrollViewInstance } from 'react-native';
import { useLedger, type Ledger } from '@/data/selectors';
import type { AssistantReply } from '@/data/types';
import { errorText } from '@/lib/confirm';
import { useRepo } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { radius, space } from '@/theme/tokens';
import { TxnRow } from '@/ui/finance';
import { Badge, Button, Chip, ErrorState, IconButton, LoadingState, Row, Text, useLayout } from '@/ui/primitives';

type Msg = { role: 'user'; content: string } | { role: 'assistant'; content: string; reply?: AssistantReply; error?: boolean };

const SUGGESTIONS = [
  'How much did we spend on groceries this month?',
  'What did we spend on Jaden last month?',
  'How much has baseball cost this year?',
  'What are our biggest subscriptions?',
  'Which categories went up compared to last month?',
  'What were our largest purchases this month?',
];

export default function Assistant() {
  const { ledger, isLoading, error } = useLedger();
  if (error) return <ErrorState error={error} />;
  if (isLoading || !ledger) return <LoadingState />;
  return <Chat ledger={ledger} />;
}

function Chat({ ledger }: { ledger: Ledger }) {
  const t = useTheme();
  const repo = useRepo();
  const { contentWidth } = useLayout();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    setInput('');
    const history = msgs.slice(-8).map((m) => ({ role: m.role, content: m.content }));
    setMsgs((m) => [...m, { role: 'user', content: question }]);
    setBusy(true);
    try {
      const reply = await repo.ask(question, history);
      setMsgs((m) => [...m, { role: 'assistant', content: reply.answer, reply }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: 'assistant', content: errorText(e), error: true }]);
    } finally {
      setBusy(false);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: 'Ledger AI' }} />
      <ScrollView ref={scroll} contentContainerStyle={{ padding: space.lg, gap: space.md, width: '100%', maxWidth: contentWidth, alignSelf: 'center', paddingBottom: space.xl }}>
        {msgs.length === 0 ? (
          <View style={{ gap: space.md }}>
            <Text variant="heading">Ask about your money</Text>
            <Text muted>Answers come from your household’s actual transactions — every number links to the transactions behind it. Ledger AI can’t change anything, and it can’t see other members’ private items.</Text>
            <Row wrap gap={space.sm}>{SUGGESTIONS.map((s) => <Chip key={s} label={s} onPress={() => ask(s)} />)}</Row>
          </View>
        ) : null}
        {msgs.map((m, i) => (m.role === 'user' ? (
          <View key={i} style={{ alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: t.primary, padding: space.md, borderRadius: radius.lg, borderBottomRightRadius: 4 }}>
            <Text color={t.onPrimary}>{m.content}</Text>
          </View>
        ) : (
          <Answer key={i} msg={m} ledger={ledger} />
        )))}
        {busy ? <LoadingState label="Looking through your transactions…" /> : null}
      </ScrollView>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderTopWidth: 1, borderColor: t.border, backgroundColor: t.surface, width: '100%', maxWidth: contentWidth, alignSelf: 'center' }}>
        <TextInput
          value={input}
          onChangeText={setInput}
          onSubmitEditing={() => ask(input)}
          placeholder="Ask a question…"
          placeholderTextColor={t.textFaint}
          returnKeyType="send"
          maxLength={500}
          accessibilityLabel="Question for Ledger AI"
          style={{ flex: 1, color: t.text, backgroundColor: t.surfaceAlt, borderRadius: radius.pill, paddingHorizontal: space.lg, paddingVertical: space.sm + 2, fontSize: 16 }}
        />
        <IconButton icon="arrow-up-circle" size={34} color={input.trim() ? t.accent : t.textFaint} label="Send" onPress={() => ask(input)} />
      </View>
    </KeyboardAvoidingView>
  );
}

function Answer({ msg, ledger }: { msg: Extract<Msg, { role: 'assistant' }>; ledger: Ledger }) {
  const t = useTheme();
  const [open, setOpen] = useState<number | null>(null);
  const r = msg.reply;
  return (
    <View style={{ alignSelf: 'flex-start', maxWidth: '95%', backgroundColor: msg.error ? t.dangerSoft : t.surface, padding: space.md, borderRadius: radius.lg, borderBottomLeftRadius: 4, gap: space.sm, borderWidth: 1, borderColor: t.border }}>
      <Text>{msg.content}</Text>
      {r?.results.map((res, ri) => (
        <View key={ri} style={{ gap: 6 }}>
          {res.range ? <Text variant="caption" faint>{res.title} · {res.range.start} – {res.range.end}</Text> : <Text variant="caption" faint>{res.title}</Text>}
          {res.facts.map((f, fi) => {
            const k = ri * 1000 + fi;
            const txns = f.transactionIds.map((id) => ledger.txn(id)).filter((x): x is NonNullable<typeof x> => !!x);
            return (
              <View key={fi} style={{ gap: 4 }}>
                <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text variant="label" style={{ flex: 1 }}>{f.label}</Text>
                  <Text variant="label">{f.kind === 'estimate' ? '≈ ' : ''}{f.value}</Text>
                </Row>
                <Row gap={6}>
                  {f.kind === 'estimate' ? <Badge label="Estimate" tone="warning" /> : <Badge label="From recorded transactions" tone="success" icon="checkmark" />}
                  {txns.length ? <Button small kind="ghost" title={open === k ? 'Hide' : `${txns.length} transaction${txns.length > 1 ? 's' : ''}`} onPress={() => setOpen(open === k ? null : k)} /> : null}
                </Row>
                {open === k ? txns.slice(0, 25).map((x) => <TxnRow key={x.id} txn={x} ledger={ledger} />) : null}
                {open === k && txns.length > 25 ? <Text variant="caption" faint>and {txns.length - 25} more</Text> : null}
              </View>
            );
          })}
        </View>
      ))}
      {r?.simulated ? <Badge label="Offline answer (no AI key) — computed on device" icon="hardware-chip-outline" /> : null}
    </View>
  );
}
