// GENERATED from packages/core/src/demo.ts by supabase/scripts/sync-core.mjs — do not edit.
import { addDays, addMonths, daysInMonth, endOfMonth, parseISODate, startOfMonth, toISODate, type ISODate } from './dates.ts';
import { allocateProportionally, type Cents } from './money.ts';
import { DEFAULT_CATEGORIES } from './categories.ts';
import type { Allocation, Budget, Category, LineItem, Member, PaymentAccountType, Project, Transaction, TransactionKind } from './types.ts';

/**
 * Deterministic, fictional 12-month dataset for the "Dyson Household" demo.
 * Every transaction is flagged isDemo and lives in its own demo household.
 */
export const DEMO_HOUSEHOLD = { id: 'demo-household', name: 'Dyson Household', timezone: 'America/New_York', currency: 'USD' };

export const DEMO_MEMBERS: Member[] = [
  { id: 'm-john', displayName: 'John', role: 'owner', color: '#1E3A8A' },
  { id: 'm-kayla', displayName: 'Kayla', role: 'admin', color: '#059669' },
  { id: 'm-jaden', displayName: 'Jaden', role: 'dependent', color: '#B91C1C' },
  { id: 'm-kamya', displayName: 'Kamya', role: 'dependent', color: '#DB2777' },
];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DemoDataset {
  household: typeof DEMO_HOUSEHOLD;
  members: Member[];
  categories: Category[];
  transactions: Transaction[];
  projects: Project[];
  budgets: Budget[];
  today: ISODate;
}

export function generateDemoData(today: ISODate): DemoDataset {
  const rand = rng(20261213);
  const between = (lo: number, hi: number) => Math.round(lo + rand() * (hi - lo));
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const txns: Transaction[] = [];
  let seq = 0;
  const firstMonth = addMonths(startOfMonth(today), -11);
  const { y: thisYear } = parseISODate(today);
  const seasonYear = parseISODate(addMonths(today, -2)).y; // most recent spring/summer
  const projects: Project[] = [
    { id: 'p-baseball', name: `Jaden Baseball ${seasonYear} Season`, startDate: toISODate(seasonYear, 3, 1), endDate: toISODate(seasonYear, 10, 31), budget: 450_000, memberIds: ['m-jaden', 'm-john'], notes: 'Travel ball season incl. tournaments' },
    { id: 'p-vacation', name: 'Family Vacation — Myrtle Beach', startDate: toISODate(seasonYear, 7, 11), endDate: toISODate(seasonYear, 7, 17), budget: 350_000, memberIds: DEMO_MEMBERS.map((m) => m.id) },
    { id: 'p-tournament', name: 'Weekend Tournament — Rock Hill', startDate: toISODate(seasonYear, 6, 13), endDate: toISODate(seasonYear, 6, 15), budget: 90_000, memberIds: ['m-jaden', 'm-john', 'm-kayla'] },
    { id: 'p-christmas', name: `Christmas ${thisYear}`, startDate: toISODate(thisYear, 11, 15), endDate: toISODate(thisYear, 12, 31), budget: 150_000, memberIds: DEMO_MEMBERS.map((m) => m.id) },
  ];

  const add = (t: {
    date: ISODate;
    kind?: TransactionKind;
    amount: Cents;
    merchant: string | null;
    category?: string | null;
    paidBy?: string;
    forMember?: string | null;
    pay?: PaymentAccountType;
    project?: string | null;
    description?: string;
    status?: Transaction['status'];
    source?: Transaction['source'];
    visibility?: Transaction['visibility'];
    refundOf?: string;
    needsReview?: boolean;
    splits?: { amount: Cents; category: string; forMember?: string | null; project?: string | null }[];
    lineItems?: LineItem[];
  }): string | null => {
    if (t.date > today || t.date < firstMonth) return null;
    const id = `demo-txn-${String(++seq).padStart(4, '0')}`;
    const allocations: Allocation[] = t.splits
      ? t.splits.map((s, i) => ({ id: `${id}-a${i}`, transactionId: id, amount: s.amount, categoryId: s.category, forMemberId: s.forMember ?? null, projectId: s.project ?? null }))
      : [{ id: `${id}-a0`, transactionId: id, amount: t.amount, categoryId: t.category ?? null, forMemberId: t.forMember ?? null, projectId: t.project ?? null }];
    txns.push({
      id,
      householdId: DEMO_HOUSEHOLD.id,
      kind: t.kind ?? 'purchase',
      status: t.status ?? 'posted',
      amount: t.amount,
      currency: 'USD',
      date: t.date,
      merchantName: t.merchant,
      description: t.description ?? null,
      paidByMemberId: t.paidBy ?? 'm-john',
      visibility: t.visibility ?? 'shared',
      paymentAccountType: t.pay ?? 'credit_card',
      paymentLast4: t.pay === 'bank_account' ? '0451' : t.pay === 'debit_card' ? '7702' : '3318',
      refundOfId: t.refundOf ?? null,
      source: t.source ?? 'manual',
      needsReview: t.needsReview ?? false,
      isDemo: true,
      allocations,
      lineItems: t.lineItems,
    });
    return id;
  };

  for (let m = 0; m < 12; m++) {
    const ms = addMonths(firstMonth, m);
    const { y, m: mon } = parseISODate(ms);
    const d = (day: number) => toISODate(y, mon, Math.min(day, daysInMonth(y, mon)));
    const summer = mon >= 6 && mon <= 8;

    // Income
    add({ date: d(15), kind: 'income', amount: 412_500, merchant: 'Carolina Health Systems', category: 'income.salary', paidBy: 'm-john', pay: 'bank_account', description: 'Payroll' });
    add({ date: d(30), kind: 'income', amount: 412_500, merchant: 'Carolina Health Systems', category: 'income.salary', paidBy: 'm-john', pay: 'bank_account', description: 'Payroll' });
    add({ date: d(1), kind: 'income', amount: 268_000, merchant: 'Lumbee Elementary', category: 'income.salary', paidBy: 'm-kayla', pay: 'bank_account', description: 'Payroll' });
    add({ date: d(16), kind: 'income', amount: 268_000, merchant: 'Lumbee Elementary', category: 'income.salary', paidBy: 'm-kayla', pay: 'bank_account', description: 'Payroll' });

    // Fixed bills
    add({ date: d(1), amount: 214_500, merchant: 'Truliant Mortgage', category: 'housing.mortgage', pay: 'bank_account', source: 'email' });
    add({ date: d(5), amount: 48_500, merchant: 'Toyota Financial', category: 'transportation.car_payments', pay: 'bank_account', source: 'email' });
    add({ date: d(12), amount: summer ? between(19_000, 24_500) : between(12_500, 17_500), merchant: 'Duke Energy', category: 'utilities.electricity', pay: 'bank_account', source: 'email' });
    add({ date: d(20), amount: between(6_200, 7_400), merchant: 'City of Lumberton Water', category: 'utilities.water', pay: 'bank_account', source: 'email' });
    add({ date: d(8), amount: m < 8 ? 7_999 : 8_499, merchant: 'Spectrum', category: 'utilities.internet', source: 'email' });
    add({ date: d(15), amount: 16_200, merchant: 'Verizon Wireless', category: 'utilities.cellular', source: 'email' });
    add({ date: d(3), amount: 1_549, merchant: 'Netflix', category: 'subscriptions', source: 'email' });
    add({ date: d(9), amount: 1_699, merchant: 'Spotify', category: 'subscriptions', paidBy: 'm-kayla', source: 'email' });
    add({ date: d(18), amount: 1_399, merchant: 'Disney+', category: 'subscriptions', source: 'email' });
    add({ date: d(22), amount: 299, merchant: 'Apple iCloud', category: 'subscriptions', paidBy: 'm-kayla', source: 'email' });
    add({ date: d(14), amount: 4_200, merchant: 'Planet Fitness', category: 'personal_care', paidBy: 'm-kayla' });
    if (mon % 3 === 1) add({ date: d(10), amount: 61_200, merchant: 'State Farm', category: 'transportation.insurance', pay: 'bank_account', source: 'email' });

    // Savings, card payment, transfer (non-consumption)
    add({ date: d(2), kind: 'savings_contribution', amount: 50_000, merchant: 'Ally Savings', category: 'savings', pay: 'bank_account' });
    add({ date: d(26), kind: 'credit_card_payment', amount: between(250_000, 320_000), merchant: 'Chase Card Payment', category: 'transfers', pay: 'bank_account' });
    add({ date: d(27), kind: 'transfer', amount: 20_000, merchant: 'Transfer to Kayla checking', category: 'transfers', pay: 'bank_account' });

    // Church giving weekly
    for (const day of [3, 10, 17, 24]) add({ date: d(day), amount: 10_000, merchant: 'Mt. Olive Baptist Church', category: 'church_giving', pay: 'bank_account' });

    // Groceries weekly + Walmart split receipts
    for (const day of [4, 11, 18, 25]) add({ date: d(day), amount: between(14_500, 23_500), merchant: pick(['Food Lion', 'Walmart Supercenter', 'Aldi', 'Harris Teeter']), category: 'groceries', paidBy: pick(['m-john', 'm-kayla']), source: pick(['manual', 'receipt_scan']) });
    {
      const items: LineItem[] = [
        { id: 'li1', description: 'Great Value Whole Milk 1 gal', quantity: 2, unitPrice: 348, amount: 696, categoryId: 'groceries' },
        { id: 'li2', description: 'Tide Pods 42ct', quantity: 1, unitPrice: 1397, amount: 1397, categoryId: 'household_supplies' },
        { id: 'li3', description: 'Rawlings Official League Baseballs 6pk', quantity: 1, unitPrice: 2497, amount: 2497, categoryId: 'baseball.equipment', forMemberId: 'm-jaden' },
        { id: 'li4', description: 'Equate Allergy Relief', quantity: 1, unitPrice: 988, amount: 988, categoryId: 'healthcare.prescriptions' },
        { id: 'li5', description: 'Girls Hoodie', quantity: 1, unitPrice: 1498, amount: 1498, categoryId: 'clothing', forMemberId: 'm-kamya' },
      ];
      const subtotal = items.reduce((a, b) => a + b.amount, 0);
      const tax = Math.round(subtotal * 0.0675);
      const total = subtotal + tax;
      const parts = allocateProportionally(total, items.map((i) => i.amount));
      add({ date: d(21), amount: total, merchant: 'Walmart Supercenter', source: 'receipt_scan', paidBy: 'm-kayla', description: 'Split receipt', lineItems: items, splits: items.map((it, i) => ({ amount: parts[i]!, category: it.categoryId!, forMember: it.forMemberId ?? null })) });
    }

    // Fuel weekly
    for (const day of [2, 9, 16, 23]) add({ date: d(day), amount: between(4_200, 6_400), merchant: pick(['Sheetz', 'Exxon', 'Shell']), category: 'transportation.fuel', paidBy: pick(['m-john', 'm-kayla']), pay: 'debit_card' });

    // Dining
    const meals = between(5, 9);
    for (let i = 0; i < meals; i++) {
      const [merchant, cat, lo, hi] = pick([
        ['Chick-fil-A', 'dining.fast_food', 1_800, 3_400],
        ['Starbucks', 'dining.coffee', 650, 1_450],
        ["Olive Garden", 'dining.restaurants', 6_200, 9_800],
        ['Texas Roadhouse', 'dining.restaurants', 7_200, 11_500],
        ["McDonald's", 'dining.fast_food', 1_400, 2_600],
      ] as const);
      add({ date: d(between(1, 28)), amount: between(lo, hi), merchant, category: cat, paidBy: pick(['m-john', 'm-kayla']) });
    }

    // Kids
    add({ date: d(6), amount: between(2_500, 6_500), merchant: 'Robeson County Schools', category: 'children.school', forMember: pick(['m-jaden', 'm-kamya']), paidBy: 'm-kayla' });
    if (rand() > 0.5) add({ date: d(19), amount: between(3_500, 9_000), merchant: 'Target', category: 'children.clothing', forMember: 'm-kamya', paidBy: 'm-kayla' });
    add({ date: d(7), amount: 8_500, merchant: 'Kamya Dance Academy', category: 'children.activities', forMember: 'm-kamya', paidBy: 'm-kayla', pay: 'bank_account' });

    // Shopping & entertainment & healthcare
    add({ date: d(between(1, 28)), amount: between(2_500, 12_000), merchant: 'Amazon', category: 'shopping', paidBy: pick(['m-john', 'm-kayla']), source: 'email' });
    if (rand() > 0.4) add({ date: d(between(1, 28)), amount: between(3_000, 7_500), merchant: 'AMC Theatres', category: 'entertainment' });
    if (rand() > 0.6) add({ date: d(between(1, 28)), amount: between(2_500, 6_000), merchant: 'CVS Pharmacy', category: 'healthcare.prescriptions', paidBy: 'm-kayla' });
    add({ date: d(24), amount: between(2_800, 4_500), merchant: 'Great Clips', category: 'personal_care', forMember: 'm-jaden' });

    // Baseball season (Mar–Oct)
    if (y === seasonYear && mon >= 3 && mon <= 10) {
      add({ date: d(2), amount: 15_000, merchant: 'Carolina Prospects Travel Ball', category: 'baseball.team_fees', forMember: 'm-jaden', project: 'p-baseball', pay: 'bank_account' });
      add({ date: d(13), amount: 6_000, merchant: 'Diamond Academy', category: 'baseball.private_lessons', forMember: 'm-jaden', project: 'p-baseball' });
      if (mon !== 6) {
        add({ date: d(20), amount: 49_500, merchant: 'Perfect Game Tournaments', category: 'baseball.tournament_fees', forMember: 'm-jaden', project: 'p-baseball', source: 'email' });
        add({ date: d(21), amount: between(14_500, 19_500), merchant: 'Hampton Inn', category: 'baseball.hotels', forMember: 'm-jaden', project: 'p-baseball', source: 'email' });
        add({ date: d(21), amount: between(4_500, 6_000), merchant: 'Sheetz', category: 'transportation.fuel', project: 'p-baseball', pay: 'debit_card' });
      }
    }
    if (y === seasonYear && mon === 3) add({ date: d(8), amount: 34_999, merchant: "Dick's Sporting Goods", category: 'baseball.equipment', forMember: 'm-jaden', project: 'p-baseball', description: 'Marucci CAT bat' });
    if (y === seasonYear && mon === 4) add({ date: d(4), amount: 12_500, merchant: 'Prospect Uniforms', category: 'baseball.uniforms', forMember: 'm-jaden', project: 'p-baseball' });

    // June: weekend tournament project (also counted in season project? No — one project per allocation;
    // tournament spend sits in its own project and the season report links it as a sub-event.)
    if (y === seasonYear && mon === 6) {
      add({ date: d(13), amount: 52_500, merchant: 'USSSA Rock Hill Classic', category: 'baseball.tournament_fees', forMember: 'm-jaden', project: 'p-tournament', source: 'email' });
      add({ date: d(13), amount: 21_840, merchant: 'Hilton Garden Inn Rock Hill', category: 'baseball.hotels', forMember: 'm-jaden', project: 'p-tournament', source: 'email' });
      add({ date: d(14), amount: 5_612, merchant: 'Exxon', category: 'transportation.fuel', project: 'p-tournament', pay: 'debit_card' });
      add({ date: d(14), amount: 8_745, merchant: 'Texas Roadhouse', category: 'dining.restaurants', project: 'p-tournament' });
      add({ date: d(15), amount: 3_280, merchant: 'Chick-fil-A', category: 'dining.fast_food', project: 'p-tournament' });
    }

    // July vacation
    if (y === seasonYear && mon === 7) {
      add({ date: d(11), amount: 168_000, merchant: 'Ocean Reef Resort', category: 'travel', project: 'p-vacation', source: 'email' });
      add({ date: d(12), amount: 21_450, merchant: 'Sea Captain\'s House', category: 'dining.restaurants', project: 'p-vacation' });
      add({ date: d(13), amount: 18_900, merchant: 'Broadway at the Beach', category: 'entertainment', project: 'p-vacation' });
      add({ date: d(14), amount: 9_870, merchant: 'Ripley\'s Aquarium', category: 'entertainment', project: 'p-vacation' });
      add({ date: d(15), amount: 6_540, merchant: 'Wawa', category: 'transportation.fuel', project: 'p-vacation', pay: 'debit_card' });
      add({ date: d(16), amount: 14_325, merchant: 'Landry\'s Seafood', category: 'dining.restaurants', project: 'p-vacation' });
    }

    // Christmas
    if (mon === 12 || mon === 11) {
      add({ date: d(28), amount: between(15_000, 30_000), merchant: 'Target', category: 'gifts', project: y === thisYear ? 'p-christmas' : null, paidBy: 'm-kayla' });
      add({ date: d(6), amount: between(8_000, 18_000), merchant: 'Amazon', category: 'gifts', project: y === thisYear ? 'p-christmas' : null, source: 'email' });
    }
  }

  // Refunds: one full, one partial, linked to Amazon purchases.
  const amazon = txns.filter((t) => t.merchantName === 'Amazon' && t.kind === 'purchase');
  if (amazon[2]) add({ date: addDays(amazon[2].date, 6), kind: 'refund', amount: amazon[2].amount, merchant: 'Amazon', category: 'shopping', refundOf: amazon[2].id, source: 'email', description: 'Return — full refund' });
  if (amazon[5]) add({ date: addDays(amazon[5].date, 4), kind: 'refund', amount: Math.round(amazon[5].amount / 3), merchant: 'Amazon', category: 'shopping', refundOf: amazon[5].id, source: 'email', description: 'Partial refund — 1 item returned' });

  // A canceled order (never counted), a pending purchase, items in the review queue, a private expense.
  const recent = startOfMonth(today);
  add({ date: recent, amount: 8_999, merchant: 'Best Buy', category: 'shopping', status: 'canceled', source: 'email', description: 'Order canceled' });
  add({ date: today, amount: 6_423, merchant: 'Food Lion', category: 'groceries', status: 'pending', paidBy: 'm-kayla', source: 'card' });
  add({ date: addDays(today, -1), amount: 4_217, merchant: 'SQ *LUMBERTON GRILL', category: null, needsReview: true, source: 'email', description: 'Low confidence — merchant unclear' });
  add({ date: addDays(today, -2), amount: 15_900, merchant: 'Walmart Supercenter', category: 'groceries', needsReview: true, source: 'receipt_scan', description: 'Receipt does not reconcile by $1.20' });
  add({ date: addDays(today, -3), amount: 7_500, merchant: 'Belk', category: 'gifts', paidBy: 'm-kayla', visibility: 'private', description: 'Gift for John' });
  add({ date: endOfMonth(addMonths(today, -1)), kind: 'interest', amount: 1_874, merchant: 'Chase Sapphire', category: 'debt_interest', pay: 'credit_card' });

  const budgets: Budget[] = [
    { id: 'b-household', name: 'Household monthly', amount: 950_000, period: 'monthly' },
    { id: 'b-groceries', name: 'Groceries', amount: 110_000, period: 'monthly', categoryId: 'groceries' },
    { id: 'b-dining', name: 'Dining', amount: 45_000, period: 'monthly', categoryId: 'dining' },
    { id: 'b-baseball', name: 'Baseball', amount: 90_000, period: 'monthly', categoryId: 'baseball' },
    { id: 'b-transport', name: 'Transportation', amount: 90_000, period: 'monthly', categoryId: 'transportation' },
    { id: 'b-shopping', name: 'Shopping', amount: 25_000, period: 'monthly', categoryId: 'shopping', rollover: true },
    { id: 'b-entertainment', name: 'Entertainment', amount: 15_000, period: 'monthly', categoryId: 'entertainment' },
    { id: 'b-kamya', name: 'Kamya', amount: 25_000, period: 'monthly', memberId: 'm-kamya' },
    { id: 'b-annual', name: 'Household annual', amount: 11_400_000, period: 'annual' },
  ];

  return { household: DEMO_HOUSEHOLD, members: DEMO_MEMBERS, categories: DEFAULT_CATEGORIES, transactions: txns.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)), projects, budgets, today };
}


