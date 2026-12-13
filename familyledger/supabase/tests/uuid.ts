import { createHash } from 'node:crypto';
/** Must match supabase/scripts/generate.ts. */
export const uuidFor = (s: string) => {
  const h = createHash('sha256').update(`familyledger-demo:${s}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
