import { addMonths, PERIOD_LABELS, previousEquivalentRange, resolvePeriod, startOfMonth, endOfMonth, formatMonthLabel, monthKey, type DateRange, type PeriodPreset } from '@familyledger/core';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

/** One reporting period shared by Home, Transactions, Reports and member dashboards. */
interface PeriodState {
  preset: PeriodPreset;
  monthOffset: number; // for this_month: 0 = current, -1 = previous... (month swiping)
  custom?: DateRange;
  setPreset: (p: PeriodPreset, custom?: DateRange) => void;
  shiftMonth: (delta: number) => void;
}
const Ctx = createContext<PeriodState | null>(null);

export function PeriodProvider({ children }: { children: ReactNode }) {
  const [preset, setPresetState] = useState<PeriodPreset>('this_month');
  const [monthOffset, setMonthOffset] = useState(0);
  const [custom, setCustom] = useState<DateRange | undefined>();
  const value = useMemo<PeriodState>(
    () => ({
      preset,
      monthOffset,
      custom,
      setPreset: (p, c) => {
        setPresetState(p);
        setCustom(c);
        setMonthOffset(0);
      },
      shiftMonth: (d) => {
        setPresetState('this_month');
        setMonthOffset((o) => Math.min(0, o + d));
      },
    }),
    [preset, monthOffset, custom],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePeriod(today: string) {
  const s = useContext(Ctx);
  if (!s) throw new Error('usePeriod outside PeriodProvider');
  let range: DateRange;
  let label: string;
  if (s.preset === 'this_month' && s.monthOffset !== 0) {
    const start = addMonths(startOfMonth(today), s.monthOffset);
    range = { start, end: endOfMonth(start) };
    label = formatMonthLabel(monthKey(start));
  } else {
    range = resolvePeriod(s.preset, today, s.custom);
    label = s.preset === 'this_month' ? formatMonthLabel(monthKey(today)) : s.preset === 'custom' && s.custom ? `${s.custom.start} – ${s.custom.end}` : PERIOD_LABELS[s.preset];
  }
  const partial = range.start <= today && range.end > today;
  const comparison = previousEquivalentRange(range, today);
  return { ...s, range, label, partial, comparison };
}
