import { expect, test } from 'bun:test';
import type { RuntimeSession } from '@cdd/schemas/types';
import { useRuntimeStore } from '@stores/runtime';
import { bannerKind } from './status';

type Runtime = ReturnType<typeof useRuntimeStore.getState>;

const session = (over: Partial<RuntimeSession> = {}): RuntimeSession => ({
    id: '3fe04fa8-51eb-4b60-8051-a172aa1d53e7',
    notebook_id: 42,
    language: 'python',
    state: 'READY',
    stage: 'ready',
    reason: null,
    generation: null,
    created_at: '2026-12-21T11:00:00Z',
    last_activity_at: '2026-12-21T11:00:00Z',
    public_seq: 0,
    journal_incomplete: false,
    cleanup_error: null,
    ...over,
});

const runtime = (over: Partial<Runtime> = {}): Runtime => ({
    ...useRuntimeStore.getState(),
    notebookId: 42,
    ...over,
});

test('409 runtime_quota_exhausted — баннер исчерпания без прочитанной квоты', () => {
    expect(bannerKind(runtime({ startFailed: true, error: 'quota_exhausted' }), null)).toBe(
        'quotaExhausted',
    );
});

test('остановка по лимиту — баннер исчерпания', () => {
    const stopped = session({ state: 'STOPPED', stage: 'stopped', reason: 'quota_exhausted' });
    expect(bannerKind(runtime({ session: stopped }), null)).toBe('quotaExhausted');
});

test('остаток 10 минут у работающего окружения — предупреждение', () => {
    const ready = runtime({ session: session() });
    expect(bannerKind(ready, 600)).toBe('quotaLow');
    expect(bannerKind(ready, 601)).toBeNull();
});

test('отсчёт дошёл до нуля раньше сервера — окружение ещё работает, баннер «10 минут»', () => {
    expect(bannerKind(runtime({ session: session() }), 0)).toBe('quotaLow');
});

test('без окружения и с нулевым остатком — часы закончились', () => {
    expect(bannerKind(runtime(), 0)).toBe('quotaExhausted');
});

test('без окружения остаток не предупреждает', () => {
    expect(bannerKind(runtime(), 300)).toBe('notStarted');
});

test('квота не прочитана — у работающего окружения баннера нет', () => {
    expect(bannerKind(runtime({ session: session() }), null)).toBeNull();
});

test('потеря связи важнее предупреждения о квоте', () => {
    expect(bannerKind(runtime({ session: session(), linkLost: true }), 300)).toBe('linkLost');
});

test('свежий положительный остаток отменяет прежний отказ и остановку по квоте', () => {
    const stopped = session({ state: 'STOPPED', stage: 'stopped', reason: 'quota_exhausted' });
    expect(bannerKind(runtime({ startFailed: true, error: 'quota_exhausted' }), 3600)).toBe(
        'notStarted',
    );
    expect(bannerKind(runtime({ session: stopped }), 3600)).toBe('notStarted');
    expect(bannerKind(runtime({ session: stopped }), 0)).toBe('quotaExhausted');
});
