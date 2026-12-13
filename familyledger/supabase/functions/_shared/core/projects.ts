// GENERATED from packages/core/src/projects.ts by supabase/scripts/sync-core.mjs — do not edit.
import type { Cents } from './money.ts';
import { allocationConsumption } from './ledger.ts';
import type { Project, Transaction } from './types.ts';

export interface ProjectReport {
  projectId: string;
  name: string;
  budget: Cents | null;
  actual: Cents;
  remaining: Cents | null;
  utilization: number | null;
  byCategory: Map<string | null, Cents>;
  transactionIds: string[];
}

/**
 * Project totals come from allocations tagged with the project. Each allocation is counted
 * at most once (keyed by allocation id) and keeps its original category, so an event's total
 * never double counts and category reports are unaffected by project tagging.
 */
export function projectReport(project: Project, transactions: readonly Transaction[]): ProjectReport {
  const seen = new Set<string>();
  const byCategory = new Map<string | null, Cents>();
  const ids = new Set<string>();
  let actual = 0;
  for (const t of transactions) {
    for (const a of t.allocations) {
      if (a.projectId !== project.id || seen.has(a.id)) continue;
      seen.add(a.id);
      const amt = allocationConsumption(t, a);
      if (amt === 0) continue;
      actual += amt;
      ids.add(t.id);
      byCategory.set(a.categoryId, (byCategory.get(a.categoryId) ?? 0) + amt);
    }
  }
  return {
    projectId: project.id,
    name: project.name,
    budget: project.budget,
    actual,
    remaining: project.budget === null ? null : project.budget - actual,
    utilization: project.budget ? actual / project.budget : null,
    byCategory,
    transactionIds: [...ids],
  };
}
