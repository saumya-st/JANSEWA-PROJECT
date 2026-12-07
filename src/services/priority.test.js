import { beforeEach, describe, expect, it, vi } from 'vitest';

const call = vi.fn();
vi.mock('firebase/functions', () => ({
  getFunctions: vi.fn(() => ({})),
  httpsCallable: vi.fn(() => call),
  connectFunctionsEmulator: vi.fn(),
}));
vi.mock('../firebase/config', () => ({ app: {} }));

const { predictPriority, DEFAULT_PRIORITY } = await import('./priority');
const { getFunctions, httpsCallable } = await import('firebase/functions');

const input = { title: 'Open manhole', description: 'Uncovered manhole next to the school gate' };

describe('predictPriority (client)', () => {
  beforeEach(() => {
    call.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('calls the predictPriority callable and returns its answer', async () => {
    call.mockResolvedValue({ data: { priority: 'Critical' } });

    await expect(predictPriority(input)).resolves.toEqual({
      priority: 'Critical',
      fallback: false,
      message: null,
    });
    expect(call).toHaveBeenCalledWith(input);
    expect(getFunctions).toHaveBeenCalledWith({}, 'us-central1');
    expect(httpsCallable).toHaveBeenCalledWith({}, 'predictPriority', { timeout: 20000 });
  });

  it('falls back to the default when the model gives no usable answer', async () => {
    call.mockResolvedValue({ data: { priority: null } });
    const result = await predictPriority(input);
    expect(result).toMatchObject({ priority: DEFAULT_PRIORITY, fallback: true });
  });

  it.each([
    ['functions/not-found', /unavailable/],
    ['functions/unavailable', /unavailable/],
    ['functions/internal', /unavailable/],
    ['functions/resource-exhausted', /Too many/],
    ['functions/unauthenticated', /Sign in/],
  ])('falls back instead of throwing on %s', async (code, message) => {
    call.mockRejectedValue(Object.assign(new Error(code), { code }));
    const result = await predictPriority(input);
    expect(result.priority).toBe(DEFAULT_PRIORITY);
    expect(result.fallback).toBe(true);
    expect(result.message).toMatch(message);
  });

  it('falls back on network errors without a code', async () => {
    call.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(predictPriority(input)).resolves.toMatchObject({
      priority: DEFAULT_PRIORITY,
      fallback: true,
    });
  });
});
