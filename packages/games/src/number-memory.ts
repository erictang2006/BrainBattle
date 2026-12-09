import { createHmac } from 'node:crypto';

/** Version 1: strings throughout, including lengths beyond JavaScript integer precision. */
export function numberMemoryRules(level: number) {
  if (!Number.isInteger(level) || level < 1 || level > 1_000_000)
    throw new Error('Invalid Number Memory level');
  return { digits: level, displayMs: (level + 1) * 1000 };
}
export function numberMemoryNumber(seed: string, level: number): string {
  numberMemoryRules(level);
  let result = '';
  let block = 0;
  while (result.length < level) {
    const bytes = createHmac('sha256', seed)
      .update(`number-memory:v1:${level}:${block++}`)
      .digest();
    for (const byte of bytes) {
      // Rejection sampling avoids modulo bias. The first digit is never zero.
      const range = result.length === 0 ? 9 : 10;
      if (byte >= Math.floor(256 / range) * range) continue;
      result += String((byte % range) + (result.length === 0 ? 1 : 0));
      if (result.length === level) break;
    }
  }
  return result;
}
