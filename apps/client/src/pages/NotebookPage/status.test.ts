import { expect, test } from 'bun:test';
import { useRuntimeStore, type RuntimeSession } from '@stores/runtime';
import { bannerKind } from './status';

const kind = (session: Partial<RuntimeSession>, linkLost = false) =>
    bannerKind(
        {
            ...useRuntimeStore.getState(),
            notebookId: 2,
            linkLost,
            session: { notebook_id: 1, cleanup_error: null, ...session } as RuntimeSession,
        },
        null,
    );
const cleaning = { state: 'STOPPED', cleanup_error: 'cleanup_pending' } as const;

test('чужое окружение завершается — ожидание, а не «занято» и не «не запущено»', () => {
    expect(kind(cleaning)).toBe('releasing');
    expect(kind({ state: 'STOPPING' })).toBe('releasing');
    expect(kind({ state: 'READY' })).toBe('busy');
    expect(kind({ state: 'STOPPED' })).toBe('notStarted');
});

test('своя очистка видна в шапке, потеря связи важнее ожидания', () => {
    expect(kind({ ...cleaning, notebook_id: 2 })).toBeNull();
    expect(kind(cleaning, true)).toBe('linkLost');
});
