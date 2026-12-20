import { expect, test } from 'bun:test';
import { remainingAt } from './quota';

const quota = { remaining: 610, at: 0, renew: '2027-01-07T00:00:00Z' };

test('остаток уменьшается, пока окружение учитывается', () => {
    expect(remainingAt(quota, true, 15_000)).toBe(595);
});

test('остановленное окружение остаток не тратит', () => {
    expect(remainingAt(quota, false, 15_000)).toBe(610);
});

test('остаток не уходит ниже нуля', () => {
    expect(remainingAt(quota, true, 3_600_000)).toBe(0);
});
