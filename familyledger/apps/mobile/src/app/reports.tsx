import { formatMoney, monthsIn, type Transaction } from '@familyledger/core';
import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { KIND_LABEL, useLedger, type Ledger } from '@/data/selectors';
import { errorText, notify } from '@/lib/confirm';
import { sharePdf, shareFile } from '@/lib/exporter';
import { prefOn } from '@/lib/labels';
import { buildXlsx, toCsv, type Cell } from '@/lib/xlsx';
import { useLedgerMutation } from '@/state/app';
import { usePeriod } from '@/state/period';
import { useTheme } from '@/theme/ThemeContext';
import { PeriodBar, pctText } from '@/ui/finance';
import { Badge, Button, Card, Chip, ErrorState, Grid, LoadingState, Row, Screen, SectionHeader, Stat, Text } from '@/ui/primitives';

const usd = (c: number) => Math.round(c) / 100;

function txnRows(ledger: Ledger, txns: Transaction[]): Cell[][] {
  const out: Cell[][] = [['Date', 'Merchant', 'Type', 'Status', 'Category', 'For', 'Project', 'Paid by', 'Payment', 'Visibility', 'Split amount', 'Transaction total', 'Source', 'Transaction ID']];
  for (const t of txns) {
    for (const a of t.allocations) {
      out.push([
        t.date,
        t.merchantName ?? t.description ?? '',
        KIND_LABEL[t.kind],
        t.status,
        ledger.categoryName(a.categoryId),
        a.forMemberId ? ledger.member(a.forMemberId)?.displayName ?? '' : 'Household',
        a.projectId ? ledger.snap.projects.find((p) => p.id === a.projectId)?.name ?? '' : '',
        ledger.member(t.paidByMemberId)?.displayName ?? '',
        `${t.paymentAccountType}${t.paymentLast4 ? ` ${t.paymentLast4}` : ''}`,
        t.visibility,
        usd(a.amount),
        usd(t.amount),
        t.source,
        t.id,
      ]);
    }
  }
  return out;
}

const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export default function Reports() {
  const t = useTheme();
  const { ledger, isLoading, error, refetch } = useLedger();
  const today = ledger?.snap.today ?? '2000-01-01';
  const period = usePeriod(today);
  const [view, setView] = useState<'consumption' | 'cash'>('consumption');
  const [busy, setBusy] = useState<string | null>(null);
  const settings = useLedgerMutation((repo, s: Record<string, boolean>) => repo.setNotificationSettings(s));

  const data = useMemo(() => {
    if (!ledger) return null;
    const s = ledger.reporter.summary(period.range, {}, today);
    const cmp = ledger.reporter.monthOverMonth(period.range, today);
    const ups = ledger.reporter.biggestIncreases(period.comparison.current, period.comparison.previous, 5);
    const months = monthsIn(period.range).length > 1 ? ledger.reporter.monthlySeries(period.range) : [];
    const txns = ledger.snap.transactions.filter((x) => x.date >= period.range.start && x.date <= period.range.end).sort((a, b) => a.date.localeCompare(b.date));
    return { s, cmp, ups, months, txns };
  }, [ledger, period.range, period.comparison, today]);

  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger || !data) return <Screen edges={[]}><LoadingState /></Screen>;
  const { s, cmp, ups, months, txns } = data;
  const file = `FamilyLedger-${period.range.start}_to_${period.range.end}`;

  const run = async (kind: string, fn: () => Promise<void>) => {
    setBusy(kind);
    try {
      await fn();
    } catch (e) {
      notify('Export failed', errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const summaryRows: Cell[][] = [
    ['Measure', 'Amount'],
    ['Income', usd(s.income)],
    ['Spending (consumption)', usd(s.expenses)],
    ['Cash outflow (incl. savings, card payments, transfers out)', usd(s.cashOutflow)],
    ['Savings & investments', usd(s.savingsContributions)],
    ['Net cash flow', usd(s.netCashFlow)],
    ['Average daily spend', usd(s.averageDailySpend)],
    ['Private spending included as totals', usd(s.privateContributed)],
  ];
  const catRows: Cell[][] = [['Category', 'Amount'], ...s.byCategory.map((c) => [c.label, usd(c.amount)] as Cell[])];
  const memberRows: Cell[][] = [['Member', 'Amount'], ...s.byMember.map((c) => [c.label, usd(c.amount)] as Cell[])];

  const csv = () => run('csv', () => shareFile(toCsv(txnRows(ledger, txns)), `${file}.csv`, 'text/csv', 'public.comma-separated-values-text'));
  const xlsx = () =>
    run('xlsx', () =>
      shareFile(
        buildXlsx([
          { name: 'Summary', rows: summaryRows, money: [1] },
          { name: 'Categories', rows: catRows, money: [1] },
          { name: 'Members', rows: memberRows, money: [1] },
          ...(months.length ? [{ name: 'Monthly', rows: [['Month', 'Income', 'Spending'], ...months.map((m) => [m.month, usd(m.income), usd(m.expenses)] as Cell[])], money: [1, 2] }] : []),
          { name: 'Transactions', rows: txnRows(ledger, txns), money: [10, 11] },
        ]),
        `${file}.xlsx`,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'org.openxmlformats.spreadsheetml.sheet',
      ),
    );
  const pdf = () =>
    run('pdf', () => {
      const row = (a: string, b: string) => `<tr><td>${escHtml(a)}</td><td class="r">${escHtml(b)}</td></tr>`;
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>
        body{font-family:-apple-system,Helvetica,Arial,sans-serif;color:#0B1530;margin:32px}h1{margin:0;font-size:24px}h2{font-size:15px;margin:22px 0 6px;color:#26408A}
        .muted{color:#64748B;font-size:12px}table{width:100%;border-collapse:collapse;font-size:12px}td,th{padding:5px 6px;border-bottom:1px solid #E2E8F0;text-align:left}.r{text-align:right}
        .kpis{display:flex;gap:12px;margin-top:14px}.kpi{flex:1;border:1px solid #E2E8F0;border-radius:10px;padding:10px}.kpi b{display:block;font-size:18px;margin-top:2px}
      </style></head><body>
        <h1>${escHtml(ledger.snap.household.name)}</h1>
        <div class="muted">${escHtml(period.label)} · ${period.range.start} to ${period.range.end}${period.partial ? ' (to date)' : ''}${ledger.snap.mode === 'demo' ? ' · DEMO DATA' : ''}</div>
        <div class="kpis"><div class="kpi">Income<b>${formatMoney(s.income)}</b></div><div class="kpi">Spending<b>${formatMoney(s.expenses)}</b></div><div class="kpi">Net<b>${formatMoney(s.netCashFlow)}</b></div><div class="kpi">Saved<b>${formatMoney(s.savingsContributions)}</b></div></div>
        <p class="muted">Spending vs ${cmp.partial ? 'the same days of the previous period' : 'the previous period'}: ${pctText(cmp.pct)} (${formatMoney(cmp.previous)}). Transfers, credit-card payments and savings are not counted as spending.</p>
        <h2>Spending by category</h2><table>${s.byCategory.map((c) => row(c.label, formatMoney(c.amount))).join('')}</table>
        <h2>By family member</h2><table>${s.byMember.map((c) => row(c.label, formatMoney(c.amount))).join('')}</table>
        ${months.length ? `<h2>By month</h2><table><tr><th>Month</th><th class="r">Income</th><th class="r">Spending</th></tr>${months.map((m) => `<tr><td>${m.month}</td><td class="r">${formatMoney(m.income)}</td><td class="r">${formatMoney(m.expenses)}</td></tr>`).join('')}</table>` : ''}
        <h2>Largest purchases</h2><table>${s.largest.slice(0, 10).map((x) => row(`${x.date} · ${x.merchantName ?? ''}`, formatMoney(x.amount))).join('')}</table>
        <p class="muted">Generated by FamilyLedger on ${new Date().toLocaleString()}.</p>
      </body></html>`;
      return sharePdf(html, `${file}.pdf`);
    });

  const settingsOn = (k: string) => prefOn(ledger.snap.notificationSettings, k);
  const toggle = (k: string) => settings.mutateAsync({ ...ledger.snap.notificationSettings, [k]: !settingsOn(k) }).catch((e) => notify('Couldn’t save', errorText(e)));

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: 'Reports' }} />
      <PeriodBar today={today} />
      <Row>
        <Chip label="Spending view" selected={view === 'consumption'} onPress={() => setView('consumption')} />
        <Chip label="Cash-flow view" selected={view === 'cash'} onPress={() => setView('cash')} />
      </Row>
      <Text variant="caption" muted>{view === 'consumption' ? 'What you consumed: purchases minus refunds, split by category. Transfers, card payments and savings are excluded.' : 'Money that left your accounts: includes savings contributions, investments and debt principal.'}</Text>
      <Grid min={150}>
        <Card><Stat label="Income" cents={s.income} tone="positive" /></Card>
        <Card><Stat label={view === 'consumption' ? 'Spending' : 'Cash outflow'} cents={view === 'consumption' ? s.expenses : s.cashOutflow} sub={view === 'consumption' ? `${pctText(cmp.pct)} vs ${cmp.partial ? 'same point last period' : 'last period'}` : undefined} /></Card>
        <Card><Stat label="Net cash flow" cents={s.netCashFlow} tone={s.netCashFlow >= 0 ? 'positive' : 'negative'} /></Card>
        <Card><Stat label="Saved & invested" cents={s.savingsContributions} /></Card>
      </Grid>
      <Card>
        <SectionHeader title="Categories" />
        {s.byCategory.map((c) => {
          const pct = s.expenses ? c.amount / s.expenses : 0;
          return (
            <View key={c.key} style={{ gap: 2 }}>
              <Row style={{ justifyContent: 'space-between' }}><Text>{c.label}</Text><Text>{formatMoney(c.amount)}</Text></Row>
              <View style={{ height: 4, borderRadius: 2, backgroundColor: t.surfaceAlt }}><View style={{ height: 4, borderRadius: 2, width: `${Math.max(0, Math.min(100, pct * 100))}%`, backgroundColor: ledger.category(c.key)?.color ?? t.accent }} /></View>
            </View>
          );
        })}
        {s.byCategory.length === 0 ? <Text muted>No spending in this period.</Text> : null}
      </Card>
      {ups.length ? (
        <Card>
          <SectionHeader title="Biggest increases" />
          {ups.map((u) => <Row key={u.key} style={{ justifyContent: 'space-between' }}><Text>{u.label}</Text><Text color={t.danger}>+{formatMoney(u.change)}</Text></Row>)}
        </Card>
      ) : null}
      <Card>
        <SectionHeader title="Export" />
        <Text variant="caption" muted>{txns.length} transactions in this period. Exports include only what you’re allowed to see; card numbers are never included beyond the last 4 digits.</Text>
        <Row wrap>
          <Button icon="document-outline" title="PDF summary" loading={busy === 'pdf'} onPress={pdf} />
          <Button kind="secondary" icon="grid-outline" title="Excel" loading={busy === 'xlsx'} onPress={xlsx} />
          <Button kind="secondary" icon="list-outline" title="CSV" loading={busy === 'csv'} onPress={csv} />
        </Row>
      </Card>
      <Card>
        <SectionHeader title="Scheduled summaries" />
        <Row wrap gap={6}>
          <Chip label={`Weekly (Mondays) ${settingsOn('weekly_summary') ? '✓' : ''}`} selected={settingsOn('weekly_summary')} onPress={() => toggle('weekly_summary')} />
          <Chip label={`Monthly (1st) ${settingsOn('monthly_summary') ? '✓' : ''}`} selected={settingsOn('monthly_summary')} onPress={() => toggle('monthly_summary')} />
        </Row>
        <Badge label="Delivered as in-app and push notifications" icon="notifications-outline" />
      </Card>
    </Screen>
  );
}
