/**
 * Database security & accuracy tests. Each query runs as the `authenticated` role with a JWT
 * `sub` claim, exactly as PostgREST does in Supabase, so Row Level Security is really enforced.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { generateDemoData, monthRange, Reporter } from '../../packages/core/src/index';
import { uuidFor } from './uuid';

const url = process.env.TEST_DATABASE_URL!;
const pool = new pg.Pool({ connectionString: url, max: 4 });
const HID = uuidFor('household');
const JOHN = { id: uuidFor('user-john'), email: 'john@demo.familyledger.local' };
const KAYLA = { id: uuidFor('user-kayla'), email: 'kayla@demo.familyledger.local' };
const EVE = { id: randomUUID(), email: 'eve@other.example' };
const MALLORY = { id: randomUUID(), email: 'mallory@demo.familyledger.local' };
type User = { id: string; email: string };

async function as<T>(user: User | null, fn: (c: pg.PoolClient) => Promise<T>, commit = false): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${user ? 'authenticated' : 'anon'}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(user ? { sub: user.id, email: user.email, role: 'authenticated' } : { role: 'anon' })]);
    const out = await fn(c);
    await c.query(commit ? 'commit' : 'rollback');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
const one = async (c: pg.PoolClient, sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows[0];
const count = async (c: pg.PoolClient, sql: string, params: unknown[] = []) => Number((await one(c, sql, params)).n);

let eveHousehold = '';
before(async () => {
  await pool.query(`insert into auth.users (id, email, aud, role) values ($1, $2, 'authenticated', 'authenticated'), ($3, $4, 'authenticated', 'authenticated')`, [EVE.id, EVE.email, MALLORY.id, MALLORY.email]);
  eveHousehold = await as(EVE, async (c) => {
    const hid = (await one(c, `select public.create_household('Eve Household') as id`)).id;
    const tid = (await one(c, `insert into public.transactions (household_id, amount_cents, txn_date, merchant_name, created_by) values ($1, 4200, '2026-12-01', 'Eve Store', $2) returning id`, [hid, EVE.id])).id;
    const cat = (await one(c, `select id from public.categories where household_id = $1 and key = 'groceries'`, [hid])).id;
    await c.query(`insert into public.transaction_allocations (transaction_id, household_id, amount_cents, category_id) values ($1, $2, 4200, $3)`, [tid, hid, cat]);
    return hid;
  }, true);
});
after(() => pool.end());

describe('household data isolation', () => {
  it('members of different households cannot see each other’s data', async () => {
    await as(EVE, async (c) => {
      assert.equal(await count(c, `select count(*) n from public.transactions where household_id = $1`, [HID]), 0);
      assert.equal(await count(c, `select count(*) n from public.households where id = $1`, [HID]), 0);
      assert.equal(await count(c, `select count(*) n from public.household_members where household_id = $1`, [HID]), 0);
      assert.equal(await count(c, `select count(*) n from public.categories where household_id = $1`, [HID]), 0);
      assert.equal(await count(c, `select count(*) n from public.budgets where household_id = $1`, [HID]), 0);
      assert.equal(await count(c, `select count(*) n from public.transaction_allocations where household_id = $1`, [HID]), 0);
      assert.equal(await count(c, `select count(*) n from public.audit_logs where household_id = $1`, [HID]), 0);
      assert.equal(await count(c, `select count(*) n from public.transactions`), 1); // only her own
      const s = await one(c, `select * from public.household_summary($1, '2026-01-01', '2026-12-31')`, [HID]);
      assert.equal(Number(s.expense_cents), 0);
      assert.equal(await count(c, `select count(*) n from public.private_spending_totals($1, '2026-01-01', '2026-12-31')`, [HID]), 0);
    });
    await as(JOHN, async (c) => {
      assert.equal(await count(c, `select count(*) n from public.transactions where household_id = $1`, [eveHousehold]), 0);
    });
  });
  it('cannot write into another household', async () => {
    await assert.rejects(as(EVE, (c) => c.query(`insert into public.transactions (household_id, amount_cents, txn_date, created_by) values ($1, 100, '2026-12-01', $2)`, [HID, EVE.id])), /row-level security/);
    await assert.rejects(as(EVE, (c) => c.query(`insert into public.budgets (household_id, name, period, amount_cents) values ($1, 'x', 'monthly', 1)`, [HID])), /row-level security/);
    // Updates/deletes against invisible rows silently affect nothing.
    await as(EVE, async (c) => {
      assert.equal((await c.query(`update public.transactions set amount_cents = 1 where household_id = $1`, [HID])).rowCount, 0);
      assert.equal((await c.query(`delete from public.transactions where household_id = $1`, [HID])).rowCount, 0);
    });
  });
  it('cannot reference another household’s categories in its own allocations', async () => {
    await assert.rejects(
      as(EVE, async (c) => {
        const foreignCat = (await pool.query(`select id from public.categories where household_id = $1 and key = 'groceries'`, [HID])).rows[0].id;
        const tid = (await one(c, `insert into public.transactions (household_id, amount_cents, txn_date, created_by) values ($1, 500, '2026-12-02', $2) returning id`, [eveHousehold, EVE.id])).id;
        await c.query(`insert into public.transaction_allocations (transaction_id, household_id, amount_cents, category_id) values ($1, $2, 500, $3)`, [tid, eveHousehold, foreignCat]);
      }),
      /another household/,
    );
  });
  it('cannot read another household’s receipt files in storage', async () => {
    const rid = (await pool.query(`insert into public.receipts (household_id, uploaded_by) values ($1, $2) returning id`, [HID, JOHN.id])).rows[0].id;
    await pool.query(`insert into storage.objects (bucket_id, name) values ('receipts', $1)`, [`${HID}/${rid}/1.jpg`]);
    await as(JOHN, async (c) => assert.equal(await count(c, `select count(*) n from storage.objects where bucket_id = 'receipts'`), 1));
    await as(EVE, async (c) => assert.equal(await count(c, `select count(*) n from storage.objects where bucket_id = 'receipts'`), 0));
    await assert.rejects(as(EVE, (c) => c.query(`insert into storage.objects (bucket_id, name) values ('receipts', $1)`, [`${HID}/${rid}/evil.jpg`])), /row-level security/);
  });
  it('anonymous users see nothing', async () => {
    await assert.rejects(as(null, (c) => c.query(`select count(*) from public.transactions`)), /permission denied/);
  });
  it('OAuth token storage is unreachable from the API roles', async () => {
    await assert.rejects(as(JOHN, (c) => c.query(`select * from private.email_connection_secrets`)), /permission denied/);
  });
});

describe('private transactions', () => {
  it('are hidden from other members but their totals can be contributed', async () => {
    await as(JOHN, async (c) => {
      assert.equal(await count(c, `select count(*) n from public.transactions where visibility = 'private'`), 0);
      const p = await c.query(`select * from public.private_spending_totals($1, '2026-12-01', '2026-12-31')`, [HID]);
      assert.equal(p.rows.length, 1);
      assert.equal(Number(p.rows[0].amount_cents), 7500);
      assert.deepEqual(Object.keys(p.rows[0]).sort(), ['amount_cents', 'covered_end', 'covered_start', 'member_id', 'month']);
    });
    await as(KAYLA, async (c) => {
      assert.equal(await count(c, `select count(*) n from public.transactions where visibility = 'private'`), 1);
      // Her own private spend is not double counted through the contribution function.
      assert.equal(await count(c, `select count(*) n from public.private_spending_totals($1, '2026-12-01', '2026-12-31')`, [HID]), 0);
    });
  });
  it('produce identical household totals for every member', async () => {
    const john = await as(JOHN, (c) => one(c, `select * from public.household_summary($1, '2026-12-01', '2026-12-31')`, [HID]));
    const kayla = await as(KAYLA, (c) => one(c, `select * from public.household_summary($1, '2026-12-01', '2026-12-31')`, [HID]));
    assert.equal(john.expense_cents, kayla.expense_cents);
    assert.equal(Number(john.private_contributed_cents), 7500);
  });
  it('stop contributing when the member opts out', async () => {
    await as(KAYLA, async (c) => {
      await c.query(`update public.household_members set contributes_private_totals = false where user_id = $1`, [KAYLA.id]);
      return null;
    }, true);
    await as(JOHN, async (c) => assert.equal(await count(c, `select count(*) n from public.private_spending_totals($1, '2026-12-01', '2026-12-31')`, [HID]), 0));
    await as(KAYLA, (c) => c.query(`update public.household_members set contributes_private_totals = true where user_id = $1`, [KAYLA.id]), true);
  });
  it('cannot be edited by another member, even an owner', async () => {
    await as(JOHN, async (c) => {
      assert.equal((await c.query(`update public.transactions set amount_cents = 1 where visibility = 'private'`)).rowCount, 0);
    });
  });
  it('cannot be created on behalf of another member', async () => {
    await assert.rejects(
      as(JOHN, async (c) => {
        const kaylaMember = (await one(c, `select id from public.household_members where user_id = $1`, [KAYLA.id])).id;
        await c.query(`insert into public.transactions (household_id, amount_cents, txn_date, created_by, paid_by_member_id, visibility, kind) values ($1, 100, '2026-12-01', $2, $3, 'private', 'income')`, [HID, JOHN.id, kaylaMember]);
      }),
      /row-level security/,
    );
  });
});

describe('roles and household management', () => {
  it('dependents cannot have logins', async () => {
    await assert.rejects(pool.query(`insert into public.household_members (household_id, user_id, role, display_name) values ($1, $2, 'dependent', 'X')`, [HID, MALLORY.id]), /dependent_has_no_login/);
  });
  it('invitations: only the invited email can accept; tokens are single-use', async () => {
    const token = await as(JOHN, async (c) => (await one(c, `select public.create_invitation($1, $2, 'adult') as t`, [HID, MALLORY.email])).t, true);
    await assert.rejects(as(EVE, (c) => c.query(`select public.accept_invitation($1)`, [token])), /different email/);
    await as(MALLORY, (c) => c.query(`select public.accept_invitation($1)`, [token]), true);
    await assert.rejects(as(MALLORY, (c) => c.query(`select public.accept_invitation($1)`, [token])), /invalid or expired/);
    const raw = await pool.query(`select token_hash from public.household_invitations where email = $1`, [MALLORY.email]);
    assert.notEqual(raw.rows[0].token_hash, token);
  });
  it('adult members can add expenses but cannot manage budgets or members', async () => {
    await as(MALLORY, async (c) => {
      assert.ok((await count(c, `select count(*) n from public.transactions where household_id = $1`, [HID])) > 400);
      await assert.rejects(c.query(`insert into public.budgets (household_id, name, period, amount_cents) values ($1, 'x', 'monthly', 1)`, [HID]), /row-level security/);
    });
    await assert.rejects(as(MALLORY, async (c) => {
      const kayla = (await one(c, `select id from public.household_members where user_id = $1`, [KAYLA.id])).id;
      await c.query(`select public.remove_member($1)`, [kayla]);
    }), /not allowed/);
    await assert.rejects(as(MALLORY, (c) => c.query(`select public.create_invitation($1, 'x@y.z', 'adult')`, [HID])), /not allowed/);
  });
  it('admins cannot remove the owner; owners can remove adults', async () => {
    await assert.rejects(as(KAYLA, async (c) => {
      const john = (await one(c, `select id from public.household_members where user_id = $1`, [JOHN.id])).id;
      await c.query(`select public.remove_member($1)`, [john]);
    }), /owner cannot be removed/);
    await as(JOHN, async (c) => {
      const m = (await one(c, `select id from public.household_members where user_id = $1`, [MALLORY.id])).id;
      await c.query(`select public.remove_member($1)`, [m]);
    }, true);
    await as(MALLORY, async (c) => assert.equal(await count(c, `select count(*) n from public.transactions where household_id = $1`, [HID]), 0));
  });
  it('the owner cannot leave without transferring ownership', async () => {
    await assert.rejects(as(JOHN, (c) => c.query(`select public.leave_household($1)`, [HID])), /transfer ownership/);
  });
  it('audit logs are append-only for users', async () => {
    await as(JOHN, async (c) => {
      assert.ok((await count(c, `select count(*) n from public.audit_logs where household_id = $1`, [HID])) > 0);
      await assert.rejects(c.query(`delete from public.audit_logs`), /permission denied/);
    });
  });
});

describe('financial integrity constraints', () => {
  it('rejects allocations that do not sum to the transaction total', async () => {
    await assert.rejects(as(JOHN, async (c) => {
      const tid = (await one(c, `insert into public.transactions (household_id, amount_cents, txn_date, created_by) values ($1, 1000, '2026-12-05', $2) returning id`, [HID, JOHN.id])).id;
      await c.query(`insert into public.transaction_allocations (transaction_id, household_id, amount_cents) values ($1, $2, 600)`, [tid, HID]);
      await c.query('commit'); // deferred trigger fires here
    }), /do not equal/);
  });
  it('accepts a reconciled split and replaces it atomically', async () => {
    await as(JOHN, async (c) => {
      const tid = (await one(c, `insert into public.transactions (household_id, amount_cents, txn_date, created_by) values ($1, 1000, '2026-12-05', $2) returning id`, [HID, JOHN.id])).id;
      await c.query(`insert into public.transaction_allocations (transaction_id, household_id, amount_cents) values ($1, $2, 600), ($1, $2, 400)`, [tid, HID]);
      await c.query(`set constraints all immediate`); // validates the 600/400 split now
      await c.query(`set constraints all deferred`);
      await c.query(`delete from public.transaction_allocations where transaction_id = $1`, [tid]);
      await c.query(`insert into public.transaction_allocations (transaction_id, household_id, amount_cents) values ($1, $2, 1000)`, [tid, HID]);
      await c.query(`set constraints all immediate`); // the replacement reconciles
    });
  });
  it('rejects refunds larger than the original purchase', async () => {
    await assert.rejects(as(JOHN, async (c) => {
      const p = (await one(c, `select id, amount_cents from public.transactions where household_id = $1 and kind = 'purchase' and merchant_name = 'Amazon' limit 1`, [HID]));
      await c.query(`insert into public.transactions (household_id, kind, amount_cents, txn_date, created_by, refund_of_id) values ($1, 'refund', $2, '2026-12-05', $3, $4)`, [HID, Number(p.amount_cents) + 1, JOHN.id, p.id]);
    }), /exceed original/);
  });
  it('rejects non-integer or negative amounts and full card numbers', async () => {
    await assert.rejects(as(JOHN, (c) => c.query(`insert into public.transactions (household_id, amount_cents, txn_date, created_by) values ($1, -5, '2026-12-05', $2)`, [HID, JOHN.id])), /check constraint/);
    await assert.rejects(as(JOHN, (c) => c.query(`insert into public.transactions (household_id, amount_cents, txn_date, created_by, payment_last4) values ($1, 5, '2026-12-05', $2, '4111111111111111')`, [HID, JOHN.id])), /too long|check constraint/);
  });
});

describe('SQL reporting parity with the TypeScript engine', () => {
  const demo = generateDemoData('2026-12-13');
  const reporter = new Reporter(demo.transactions, demo.categories, demo.members);
  it('monthly income and expenses match for all twelve months', async () => {
    const rows = await as(KAYLA, (c) => c.query(`select * from public.monthly_trend($1, '2026-01-01', '2026-12-31')`, [HID]));
    assert.equal(rows.rows.length, 12);
    for (const r of rows.rows) {
      const range = monthRange(r.month);
      assert.equal(Number(r.expense_cents), reporter.expensesFor(range), `expenses ${r.month}`);
      assert.equal(Number(r.income_cents), reporter.summary(range).income, `income ${r.month}`);
    }
  });
  it('category roll-ups match', async () => {
    const range = { start: '2026-01-01', end: '2026-12-31' };
    const rows = (await as(KAYLA, (c) => c.query(`select c.key, s.spend_cents from public.spending_by_category($1, $2, $3) s left join public.categories c on c.id = s.category_id`, [HID, range.start, range.end]))).rows;
    const core = new Map(reporter.summary(range).byCategory.map((s) => [s.key, s.amount]));
    for (const r of rows) assert.equal(Number(r.spend_cents), core.get(r.key ?? 'uncategorized'), r.key);
    assert.equal(rows.length, core.size);
  });
  it('project totals match', async () => {
    const r = await as(JOHN, (c) => one(c, `select * from public.project_summary($1)`, [uuidFor('p-vacation')]));
    const expected = demo.transactions.flatMap((t) => t.allocations).filter((a) => a.projectId === 'p-vacation').reduce((a, b) => a + b.amount, 0);
    assert.equal(Number(r.actual_cents), expected);
  });
});

describe('atomic write RPCs', () => {
  const cat = (c: pg.PoolClient, key: string) => one(c, `select id from public.categories where household_id = $1 and key = $2`, [HID, key]).then((r) => r.id);
  it('creates a split receipt transaction in one call', async () => {
    await as(JOHN, async (c) => {
      const tid = (await one(c, `select public.create_transaction($1) as id`, [{
        household_id: HID, amount_cents: 7553, txn_date: '2026-12-10', merchant_name: 'Walmart', source: 'receipt_scan',
        allocations: [{ amount_cents: 2665, category_id: await cat(c, 'baseball.equipment') }, { amount_cents: 4888, category_id: await cat(c, 'groceries') }],
        line_items: [{ description: 'Baseballs', amount_cents: 2497 }, { description: 'Milk', amount_cents: 696 }],
        source_ids: { receipt_number: 'R-1001' },
      }])).id;
      assert.equal(await count(c, `select count(*) n from public.transaction_allocations where transaction_id = $1`, [tid]), 2);
      assert.equal(await count(c, `select count(*) n from public.transaction_sources where transaction_id = $1 and receipt_number = 'R-1001'`, [tid]), 1);
      await c.query(`set constraints all immediate`);
    });
  });
  it('rejects a split that does not add up', async () => {
    await assert.rejects(as(JOHN, async (c) => c.query(`select public.create_transaction($1)`, [{ household_id: HID, amount_cents: 1000, txn_date: '2026-12-10', allocations: [{ amount_cents: 999 }] }])), /does not match/);
  });
  it('merges and unmerges duplicates with an audit trail', async () => {
    await as(JOHN, async (c) => {
      const mk = async (src: string) => (await one(c, `select public.create_transaction($1) as id`, [{ household_id: HID, amount_cents: 4599, txn_date: '2026-12-01', merchant_name: 'Amazon', source: src }])).id;
      const a = await mk('email');
      const b = await mk('receipt_scan');
      await c.query(`select public.merge_transactions($1, $2)`, [a, b]);
      assert.equal(await count(c, `select count(*) n from public.transaction_sources where transaction_id = $1`, [a]), 2);
      const s = await one(c, `select * from public.household_summary($1, '2026-12-01', '2026-12-01')`, [HID]);
      const before = Number(s.expense_cents);
      await c.query(`select public.unmerge_transaction($1, $2)`, [a, b]);
      assert.equal(await count(c, `select count(*) n from public.transaction_sources where transaction_id = $1`, [b]), 1);
      const after = Number((await one(c, `select * from public.household_summary($1, '2026-12-01', '2026-12-01')`, [HID])).expense_cents);
      assert.equal(after - before, 4599);
      assert.ok(await count(c, `select count(*) n from public.audit_logs where entity_type = 'transaction_matches'`) >= 1);
    });
  });
  it('keeps merge history visible so the app can offer unmerge', async () => {
    await as(JOHN, async (c) => {
      const mk = async () => (await one(c, `select public.create_transaction($1) as id`, [{ household_id: HID, amount_cents: 1299, txn_date: '2026-12-02', merchant_name: 'Target', source: 'manual' }])).id;
      const a = await mk();
      const b = await mk();
      await c.query(`select public.merge_transactions($1, $2, 'Same purchase')`, [a, b]);
      assert.equal(await count(c, `select count(*) n from public.transaction_matches where transaction_id = $1 and candidate_transaction_id = $2 and status = 'merged'`, [a, b]), 1);
    });
  });
  it('attaches a reviewed receipt to an existing transaction instead of duplicating it', async () => {
    await as(JOHN, async (c) => {
      const tid = (await one(c, `select public.create_transaction($1) as id`, [{ household_id: HID, amount_cents: 5538, txn_date: '2026-12-09', merchant_name: 'Walmart', source: 'email' }])).id;
      const rid = (await one(c, `insert into public.receipts (household_id, uploaded_by, visibility) values ($1, $2, 'shared') returning id`, [HID, JOHN.id])).id;
      await c.query(`select public.update_transaction($1, $2)`, [tid, {
        amount_cents: 5538, receipt_id: rid,
        allocations: [{ amount_cents: 2665, category_id: await cat(c, 'baseball.equipment') }, { amount_cents: 2873, category_id: await cat(c, 'groceries') }],
        line_items: [{ description: 'Baseballs', amount_cents: 2497 }, { description: 'Milk', quantity: 2, unit_price_cents: 348, amount_cents: 696 }],
      }]);
      await c.query(`set constraints all immediate`);
      assert.equal(await count(c, `select count(*) n from public.transactions where household_id = $1 and merchant_name = 'Walmart' and txn_date = '2026-12-09' and deleted_at is null`, [HID]), 1);
      assert.equal(await count(c, `select count(*) n from public.transaction_sources where transaction_id = $1`, [tid]), 2);
      assert.equal(await count(c, `select count(*) n from public.transaction_line_items where transaction_id = $1 and receipt_id = $2`, [tid, rid]), 2);
      const r = await one(c, `select status, transaction_id from public.receipts where id = $1`, [rid]);
      assert.deepEqual([r.status, r.transaction_id], ['confirmed', tid]);
    });
  });
  it('will not attach another household’s receipt', async () => {
    const eveReceipt = await as(EVE, async (c) => (await one(c, `insert into public.receipts (household_id, uploaded_by, visibility) values ($1, $2, 'shared') returning id`, [eveHousehold, EVE.id])).id, true);
    await assert.rejects(as(JOHN, async (c) => {
      const tid = (await one(c, `select public.create_transaction($1) as id`, [{ household_id: HID, amount_cents: 100, txn_date: '2026-12-09', merchant_name: 'X' }])).id;
      await c.query(`select public.update_transaction($1, $2)`, [tid, { receipt_id: eveReceipt }]);
    }), /receipt not found/);
  });
  it('applies a merchant correction to past transactions', async () => {
    await as(JOHN, async (c) => {
      const n = (await one(c, `select public.recategorize_merchant($1, 'Sheetz', $2, true) as n`, [HID, await cat(c, 'household_supplies')])).n;
      assert.ok(n > 10);
      assert.equal(await count(c, `select count(*) n from public.merchant_rules where household_id = $1`, [HID]), 1);
    });
  });
});
