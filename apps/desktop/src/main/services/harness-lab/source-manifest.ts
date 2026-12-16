import { createHash } from 'node:crypto';
import type { CompactionCase } from './local-runner';

const publicCases = [
  { limit: 1_000, remaining: 0 }, { limit: 1_000, remaining: 32 }, { limit: 1_000, remaining: 75 },
  { limit: 8_000, remaining: 239 }, { limit: 8_000, remaining: 320 }, { limit: 8_000, remaining: 639 },
  { limit: 100_000, remaining: 3999 }, { limit: 100_000, remaining: 7999 }, { limit: 1_000_000, remaining: 10000 },
];

export const visibleSourceCaseCount = publicCases.length;

/** Draw evaluation inputs after freezing the submitted source. Only the host grades them. */
export function sourceManifest(seed: string): CompactionCase[] {
  const usedLimits = new Set(publicCases.map(c => c.limit));
  const hidden = Array.from({ length: 12 }, (_, i) => {
    const sample = createHash('sha256').update(seed + '/' + i).digest().readUInt32LE();
    const start = i < 6 ? 1300 : 126_000;
    const size = i < 6 ? 95_000 : 850_000;
    let limit = start + sample % size;
    while (usedLimits.has(limit)) limit = start + (limit - start + 1) % size;
    usedLimits.add(limit);
    const boundary = i % 2 ? Math.min(10_000, Math.floor(limit * 0.08)) : Math.min(4000, Math.floor(limit * 0.04));
    return { limit, remaining: boundary + (Math.floor(i / 2) % 3) - 1 };
  });
  return [...publicCases, ...hidden];
}
