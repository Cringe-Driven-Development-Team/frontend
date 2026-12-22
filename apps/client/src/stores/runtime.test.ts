import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import type { NotebookPageData } from '@api/bff';
import {
    closeRuntime,
    openRuntime,
    sessionReleasing,
    startRuntime,
    stopOtherRuntime,
    useRuntimeStore,
    type RuntimeSession,
} from './runtime';

const OTHER: RuntimeSession = {
    id: '3fe04fa8-51eb-4b60-8051-a172aa1d53e7',
    notebook_id: 1,
    language: 'python',
    state: 'READY',
    stage: 'ready',
    reason: null,
    generation: null,
    created_at: '2026-12-22T10:00:00Z',
    last_activity_at: '2026-12-22T10:00:00Z',
    public_seq: 1,
    journal_incomplete: false,
    cleanup_error: null,
};
const CLEANING: RuntimeSession = {
    ...OTHER,
    state: 'STOPPED',
    stage: 'cleanup_pending',
    cleanup_error: 'cleanup_pending',
};
const OWN: RuntimeSession = {
    ...OTHER,
    id: '4fe04fa8-51eb-4b60-8051-a172aa1d53e7',
    notebook_id: 2,
};

const session = () => useRuntimeStore.getState().session;
const open = (active: RuntimeSession | null) =>
    openRuntime({
        notebook: { id: 2 },
        active_session: active,
        runtime_queue: null,
    } as unknown as NotebookPageData);

const realTimeout = globalThis.setTimeout;
const settle = () => new Promise<void>((resolve) => realTimeout(resolve, 30));

/** Ответы по пути; ответ без записи не приходит никогда. */
let replies: Record<string, (() => Response | Promise<Response>)[]>;
let calls: string[];
let fetch: ReturnType<typeof spyOn>;
let timeout: ReturnType<typeof spyOn>;

beforeEach(() => {
    replies = {};
    calls = [];
    fetch = spyOn(globalThis, 'fetch').mockImplementation(((path: string) => {
        calls.push(path);
        const reply = replies[path]?.shift();
        return reply ? Promise.resolve().then(reply) : new Promise<Response>(() => {});
    }) as unknown as typeof globalThis.fetch);
    // паузы опроса не ждём
    timeout = spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void) =>
        realTimeout(run, 0)) as unknown as typeof globalThis.setTimeout);
});

afterEach(() => {
    closeRuntime();
    fetch.mockRestore();
    timeout.mockRestore();
});

const ACTIVE = '/api/runtime/active';
const START = '/api/runtime/start';
const json =
    (body: unknown, status = 200) =>
    () =>
        Response.json(body, { status });

test('stop чужого блокнота ждёт конца очистки', async () => {
    const last = Promise.withResolvers<Response>();
    replies = {
        '/api/runtime/stop': [json({ ...OTHER, state: 'STOPPING', stage: 'stopping' })],
        [ACTIVE]: [json(CLEANING), () => last.promise],
    };
    open(OTHER);
    await stopOtherRuntime();
    await settle();
    expect(session()?.state).toBe('STOPPED');
    expect(sessionReleasing(session())).toBe(true);
    last.resolve(Response.json(null));
    await settle();
    expect(session()).toBeNull();
    expect(useRuntimeStore.getState().busy).toBeNull();
});

test('409 с завершённой чужой сессией ждёт очистку, затем запуск снова доступен', async () => {
    replies = {
        [START]: [
            json(
                {
                    error: {
                        code: 'CONFLICT',
                        message: 'Окружение занято',
                        appCode: 'active_session_exists',
                        activeRuntimeSession: CLEANING,
                    },
                },
                409,
            ),
        ],
        [ACTIVE]: [json(CLEANING), json(null)],
    };
    open(null);
    await startRuntime();
    expect(sessionReleasing(session())).toBe(true);
    await settle();
    expect(session()).toBeNull();
    void startRuntime();
    await settle();
    expect(calls.filter((path) => path === START)).toHaveLength(2);
});

test('открытие блокнота во время чужой очистки начинает опрос, запуск не отправляется', async () => {
    open(CLEANING);
    void startRuntime();
    await settle();
    expect(calls).toEqual([ACTIVE]);
});

test('сбой опроса очистки повторяется', async () => {
    replies = { [ACTIVE]: [() => Promise.reject(new TypeError('offline')), json(null)] };
    open(CLEANING);
    await settle();
    expect(session()).toBeNull();
    expect(calls).toHaveLength(2);
});

test('после ухода со страницы ответ опроса не применяется', async () => {
    const reply = Promise.withResolvers<Response>();
    replies = { [ACTIVE]: [() => reply.promise] };
    open(CLEANING);
    await settle();
    closeRuntime();
    reply.resolve(Response.json(CLEANING));
    await settle();
    expect(session()).toBeNull();
    expect(calls).toEqual([ACTIVE]);
});

test('слот заняла сессия этого блокнота: она наблюдается', async () => {
    replies = { [ACTIVE]: [json(OWN)] };
    open(CLEANING);
    await settle();
    expect(session()?.id).toBe(OWN.id);
    expect(calls).toEqual([ACTIVE, '/api/runtime/updates']);
});
