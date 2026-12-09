import { createHmac } from 'node:crypto';

type Operation = '+' | '−' | '×' | '÷';
type Band = { min: number; max: number; factor: number; divisor: number; operations: readonly Operation[] };

export const quickMathV1 = {
  countdownMs: 3000,
  durationMs: 30_000,
  wrongCooldownMs: 1000,
  bands: [
    { min: 3, max: 10, factor: 0, divisor: 0, operations: ['+', '−'] },
    { min: 12, max: 38, factor: 9, divisor: 9, operations: ['+', '−', '×', '÷'] },
    { min: 14, max: 69, factor: 12, divisor: 10, operations: ['+', '−', '×', '÷'] },
    { min: 26, max: 123, factor: 17, divisor: 12, operations: ['+', '−', '×', '÷'] },
    { min: 34, max: 148, factor: 19, divisor: 13, operations: ['+', '−', '×', '÷'] },
  ] satisfies Band[],
} as const;

export function quickMathRules(version: number) {
  if (version === 1) return quickMathV1;
  throw new Error('Unknown Quick Math rules version');
}

const spoken = { '+': 'plus', '−': 'minus', '×': 'multiplied by', '÷': 'divided by' };
const inclusive = (byte: number, min: number, max: number) => min + byte % (max - min + 1);

function expression(seed: string, index: number, version: number, retry = 0) {
  const bandIndex = Math.min(4, Math.floor((index - 1) / 5));
  const band = quickMathRules(version).bands[bandIndex];
  const bytes = createHmac('sha256', seed).update(`quick-math:v${version}:${index}:${retry}`).digest();
  const family = bytes[0] % (band.operations.length + (bandIndex === 4 ? 4 : 0));
  const operation = band.operations[family];
  const a = inclusive(bytes[1], band.min, band.max);
  const b = inclusive(bytes[2], band.min, band.max);
  const left = inclusive(bytes[3], 2, band.factor || 8);
  const right = inclusive(bytes[4], 2, bandIndex === 3 ? 9 : bandIndex === 4 ? 12 : band.factor || 8);
  const divisor = inclusive(bytes[5], 2, band.divisor || 8);
  const small = inclusive(bytes[6], 2, 9);
  const equation = (x: number, op: Operation, y: number, answer: number, mistakes: number[]) => ({
    expression: `${x} ${op} ${y}`, spoken: `${x} ${spoken[op]} ${y}`, answer, mistakes, bytes,
  });
  switch (operation) {
    case '+': return equation(a, '+', b, a + b, [a + b - 10, a + b + 10, a + b - 1, a + b + 1, a + b - 2, a + b + 2]);
    case '−': {
      const high = bandIndex === 0 ? a + b : a + b + small;
      const answer = high - b;
      return equation(high, '−', b, answer, [answer + 10, answer - 10, answer - 1, answer + 1, answer - 2, answer + 2]);
    }
    case '×': return equation(left, '×', right, left * right,
      [left * (right - 1), left * (right + 1), (left - 1) * right, (left + 1) * right, left * right - 2, left * right + 2]);
    case '÷': return equation(left * divisor, '÷', divisor, left, [left - 1, left + 1, left - 2, left + 2, left - 3, left + 3]);
    default: {
      if (family >= 6) {
        const total = left * divisor;
        const part = inclusive(bytes[7], 1, total - 1);
        return {
          expression: `(${part} + ${total - part}) ÷ ${divisor}`,
          spoken: `the sum of ${part} and ${total - part}, divided by ${divisor}`,
          answer: left, mistakes: [left - 1, left + 1, left - 2, left + 2, divisor, left + 3], bytes,
        };
      }
      const subtract = family === 5 && left * right > small;
      const op = subtract ? '−' : '+';
      const answer = left * right + (subtract ? -small : small);
      return {
        expression: `${left} × ${right} ${op} ${small}`,
        spoken: `${left} multiplied by ${right}, then ${spoken[op]} ${small}`,
        answer, mistakes: [answer + left, answer - left, answer + right, answer - right, answer + 1, answer - 1], bytes,
      };
    }
  }
}

function shuffle<T>(items: T[], bytes: Buffer, offset: number) {
  for (let i = items.length - 1; i > 0; i--) {
    const other = bytes[offset++] % (i + 1);
    [items[i], items[other]] = [items[other], items[i]];
  }
  return items;
}

export function quickMathQuestion(seed: string, index: number, version = 1) {
  if (!Number.isSafeInteger(index) || index < 1) throw new Error('Invalid Quick Math question index');
  // Avoid back-to-back matches of the same arithmetic prompt without storing the sequence.
  const previous = index > 1 ? expression(seed, index - 1, version).expression : undefined;
  let generated = expression(seed, index, version);
  for (let retry = 1; retry <= 4 && generated.expression === previous; retry++)
    generated = expression(seed, index, version, retry);
  const { answer, bytes, mistakes } = generated;
  const plausible = [...new Set(mistakes)].filter(n => n > 0 && n !== answer);
  // Include smaller and larger distractors when both are plausible.
  const less = plausible.filter(n => n < answer);
  const more = plausible.filter(n => n > answer);
  const selected = [...shuffle(less, bytes, 8).slice(0, 1), ...shuffle(more, bytes, 12).slice(0, 1)];
  const extras = shuffle(plausible.filter(n => !selected.includes(n)), bytes, 16);
  for (const value of extras) if (selected.length < 3) selected.push(value);
  // Small quotients can exhaust positive mistakes on one side.
  for (let delta = 1; selected.length < 3; delta++)
    if (!selected.includes(answer + delta)) selected.push(answer + delta);
  const options = shuffle([answer, ...selected], bytes, 24);
  return {
    question: { index, expression: generated.expression, spoken: generated.spoken, options },
    correctOption: options.indexOf(answer),
  };
}
