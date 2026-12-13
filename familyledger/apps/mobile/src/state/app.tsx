import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DemoRepo } from '@/data/demoRepo';
import { LiveRepo } from '@/data/liveRepo';
import type { LedgerRepo, Mode, Snapshot } from '@/data/types';
import { liveConfigured } from '@/lib/env';
import { supabase } from '@/lib/supabase';

const MODE_KEY = 'familyledger.mode';

interface AppState {
  ready: boolean;
  mode: Mode | null;
  session: Session | null;
  householdId: string | null;
  repo: LedgerRepo | null;
  enterDemo: () => Promise<void>;
  enterLive: () => Promise<void>;
  exitToWelcome: () => Promise<void>;
  setHousehold: (id: string | null) => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);
export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });
const demo = new DemoRepo();

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<Mode | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [householdId, setHouseholdId] = useState<string | null>(null);

  const resolveHousehold = useCallback(async (s: Session | null) => {
    if (!s) return setHouseholdId(null);
    const db = supabase();
    const { data: pref } = await db.from('user_preferences').select('current_household_id').eq('user_id', s.user.id).maybeSingle();
    let hid = (pref as { current_household_id: string | null } | null)?.current_household_id ?? null;
    if (!hid) {
      const { data: m } = await db.from('household_members').select('household_id').eq('user_id', s.user.id).eq('status', 'active').limit(1);
      hid = (m?.[0] as { household_id: string } | undefined)?.household_id ?? null;
    }
    setHouseholdId(hid);
  }, []);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    (async () => {
      const saved = (await AsyncStorage.getItem(MODE_KEY).catch(() => null)) as Mode | null;
      if (saved === 'live' && liveConfigured()) {
        const db = supabase();
        const { data } = await db.auth.getSession();
        setSession(data.session);
        await resolveHousehold(data.session).catch(() => {});
        const sub = db.auth.onAuthStateChange((_e, s) => {
          setSession(s);
          resolveHousehold(s).catch(() => {});
        });
        unsub = () => sub.data.subscription.unsubscribe();
        setMode('live');
      } else if (saved === 'demo') setMode('demo');
      setReady(true);
    })();
    return () => unsub?.();
  }, [resolveHousehold]);

  const value = useMemo<AppState>(() => {
    const repo = mode === 'demo' ? demo : mode === 'live' && session && householdId ? new LiveRepo(householdId) : null;
    return {
      ready,
      mode,
      session,
      householdId,
      repo,
      enterDemo: async () => {
        await AsyncStorage.setItem(MODE_KEY, 'demo');
        queryClient.clear();
        setMode('demo');
      },
      enterLive: async () => {
        if (!liveConfigured()) throw new Error('This build has no Supabase project configured. See SETUP.md.');
        await AsyncStorage.setItem(MODE_KEY, 'live');
        queryClient.clear();
        const db = supabase();
        const { data } = await db.auth.getSession();
        setSession(data.session);
        await resolveHousehold(data.session);
        db.auth.onAuthStateChange((_e, s) => {
          setSession(s);
          resolveHousehold(s).catch(() => {});
        });
        setMode('live');
      },
      exitToWelcome: async () => {
        await AsyncStorage.removeItem(MODE_KEY);
        queryClient.clear();
        setMode(null);
      },
      setHousehold: async (id) => {
        if (session && id) await supabase().from('user_preferences').upsert({ user_id: session.user.id, current_household_id: id }, { onConflict: 'user_id' });
        queryClient.clear();
        setHouseholdId(id);
      },
      signOut: async () => {
        if (mode === 'live') await supabase().auth.signOut();
        await AsyncStorage.removeItem(MODE_KEY);
        queryClient.clear();
        setSession(null);
        setHouseholdId(null);
        setMode(null);
      },
    };
  }, [ready, mode, session, householdId, resolveHousehold]);

  return (
    <QueryClientProvider client={queryClient}>
      <Ctx.Provider value={value}>{children}</Ctx.Provider>
    </QueryClientProvider>
  );
}

export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside AppProvider');
  return v;
}

export function useRepo(): LedgerRepo {
  const { repo } = useApp();
  if (!repo) throw new Error('Not signed in');
  return repo;
}

export function useSnapshot() {
  const { repo, mode, householdId } = useApp();
  return useQuery<Snapshot>({ queryKey: ['snapshot', mode, householdId], queryFn: () => repo!.load(), enabled: !!repo });
}

/** Mutation that refreshes the household snapshot afterwards. */
export function useLedgerMutation<A, R>(fn: (repo: LedgerRepo, args: A) => Promise<R>) {
  const repo = useRepo();
  const qc = useQueryClient();
  return useMutation({ mutationFn: (args: A) => fn(repo, args), onSuccess: () => qc.invalidateQueries({ queryKey: ['snapshot'] }) });
}
