import { describe, expect, it } from 'vitest';
import { CanonicalExpense, compareRecords, findMatches, type SourceRecord } from '../src/dedupe';

const base: SourceRecord = { id: 'a', source: 'email', merchantName: 'Amazon.com', amount: 4599, date: '2026-12-01' };

describe('duplicate prevention', () => {
  it('auto-links on a shared order number and amount (email + receipt)', () => {
    const r = compareRecords({ ...base, orderNumber: '112-7788123-4456' }, { ...base, id: 'b', source: 'receipt_scan', orderNumber: '1127788123 4456' });
    expect(r.decision).toBe('auto_link');
  });
  it('auto-links same email message and same attachment fingerprint', () => {
    expect(compareRecords({ ...base, emailMessageId: '<abc@mail>' }, { ...base, id: 'b', emailMessageId: '<abc@mail>' }).decision).toBe('auto_link');
    expect(compareRecords({ ...base, attachmentSha256: 'f'.repeat(64) }, { ...base, id: 'b', source: 'receipt_scan', attachmentSha256: 'f'.repeat(64) }).decision).toBe('auto_link');
  });
  it('links posted bank transactions to their pending version', () => {
    const pending: SourceRecord = { ...base, source: 'bank', bankTransactionId: 'pend_123' };
    const posted: SourceRecord = { ...base, id: 'b', source: 'bank', bankTransactionId: 'post_999', pendingTransactionId: 'pend_123', amount: 4650 };
    expect(compareRecords(posted, pending).decision).toBe('auto_link');
  });
  it('never auto-merges on merchant + amount + date alone', () => {
    const r = compareRecords(base, { ...base, id: 'b', source: 'bank' });
    expect(r.decision).toBe('review');
    expect(r.score).toBeLessThan(1);
  });
  it('keeps multiple identical legitimate purchases distinct', () => {
    const r1 = compareRecords({ ...base, source: 'receipt_scan', receiptNumber: 'R-1001' }, { ...base, id: 'b', source: 'receipt_scan', receiptNumber: 'R-1002' });
    expect(r1.decision).toBe('distinct');
    const r2 = compareRecords({ ...base, source: 'manual' }, { ...base, id: 'b', source: 'manual' });
    expect(r2.decision).toBe('distinct');
  });
  it('sends split shipments / partial payments with the same order to review', () => {
    const r = compareRecords({ ...base, orderNumber: 'ORD-5541' }, { ...base, id: 'b', amount: 2000, orderNumber: 'ORD-5541' });
    expect(r.decision).toBe('review');
  });
  it('treats different cards as different purchases', () => {
    expect(compareRecords({ ...base, paymentLast4: '1111' }, { ...base, id: 'b', source: 'bank', paymentLast4: '2222' }).decision).toBe('distinct');
  });
  it('ranks auto-links first', () => {
    const existing: SourceRecord[] = [
      { ...base, id: 'weak', source: 'bank' },
      { ...base, id: 'strong', source: 'receipt_scan', orderNumber: 'ORD-9' },
    ];
    expect(findMatches({ ...base, id: 'new', orderNumber: 'ORD-9' }, existing)[0]!.candidateId).toBe('strong');
  });
  it('supports merge and unmerge with audit history', () => {
    const c = new CanonicalExpense('exp1', 'src1');
    c.merge('src2', 'john', 'Same order number', '2026-12-01T00:00:00Z');
    c.unmerge('src2', 'kayla', 'Different purchase', '2026-12-02T00:00:00Z');
    expect([...c.sources]).toEqual(['src1']);
    expect(c.history.map((h) => h.action)).toEqual(['merge', 'unmerge']);
    expect(() => c.unmerge('src1', 'john', 'x')).toThrow();
  });
});
