import { describe, expect, it } from 'vitest';
import {
  MAX_DESCRIPTION_LENGTH,
  applyRateLimit,
  buildPrompt,
  normalizePriority,
  validateInput,
} from './priority.js';

describe('validateInput', () => {
  it('trims and returns title and description', () => {
    expect(validateInput({ title: '  Pothole ', description: '  Deep pothole on MG Road  ' })).toEqual({
      title: 'Pothole',
      description: 'Deep pothole on MG Road',
    });
  });

  it('rejects missing, short and oversized input', () => {
    expect(() => validateInput(undefined)).toThrow(/at least/);
    expect(() => validateInput({ title: 'x', description: 'short' })).toThrow(/at least/);
    expect(() => validateInput({ title: 'x', description: 42 })).toThrow(/at least/);
    expect(() => validateInput({ title: 'x'.repeat(201), description: 'long enough text' })).toThrow(/title/);
    expect(() =>
      validateInput({ title: 'x', description: 'y'.repeat(MAX_DESCRIPTION_LENGTH + 1) })
    ).toThrow(/at most/);
  });
});

describe('buildPrompt', () => {
  it('includes the report and asks for a single word', () => {
    const prompt = buildPrompt({ title: 'Broken light', description: 'Streetlight out for a week' });
    expect(prompt).toContain('Issue Title: Broken light');
    expect(prompt).toContain('Issue Description: Streetlight out for a week');
    expect(prompt).toMatch(/ONLY one word: Low, Medium, High, or Critical/);
  });
});

describe('normalizePriority', () => {
  it.each([
    ['High', 'High'],
    ['  critical\n', 'Critical'],
    ['**Low**', 'Low'],
    ['Medium.', 'Medium'],
  ])('maps %j to %s', (reply, expected) => {
    expect(normalizePriority(reply)).toBe(expected);
  });

  it.each([['Very high'], [''], [undefined], ['Urgent']])('returns null for %j', (reply) => {
    expect(normalizePriority(reply)).toBeNull();
  });
});

describe('applyRateLimit', () => {
  const opts = { limit: 2, windowMs: 1000 };

  it('starts a window and counts calls within it', () => {
    let { allowed, next } = applyRateLimit(undefined, 5000, opts);
    expect(allowed).toBe(true);
    expect(next).toEqual({ windowStart: 5000, count: 1 });

    ({ allowed, next } = applyRateLimit(next, 5500, opts));
    expect(allowed).toBe(true);
    expect(next.count).toBe(2);

    ({ allowed, next } = applyRateLimit(next, 5900, opts));
    expect(allowed).toBe(false);
    expect(next).toEqual({ windowStart: 5000, count: 2 });
  });

  it('resets once the window has passed', () => {
    const { allowed, next } = applyRateLimit({ windowStart: 5000, count: 2 }, 6000, opts);
    expect(allowed).toBe(true);
    expect(next).toEqual({ windowStart: 6000, count: 1 });
  });
});
