import { describe, expect, test } from 'bun:test';
import { createMock } from './mock';
import type { Python } from './python';

/** Вместо Pyodide: печатает код ячейки, `wait` не заканчивается, `write` создаёт файл,
 * `flood` чередует потоки сверх предела вывода. */
const fakePython = (): Python => ({
    ready: Promise.resolve(),
    run: ({ source }, onOutput) => {
        if (source === 'wait') return new Promise(() => {});
        if (source === 'flood') {
            for (let i = 0; i < 100; i++) {
                const name = i % 2 ? 'stderr' : 'stdout';
                onOutput({ output_type: 'stream', name, text: 'x'.repeat(100_000) });
            }
            onOutput({ output_type: 'error', ename: 'E', evalue: '', traceback: [] });
            return Promise.resolve({ changed: [], removed: [] });
        }
        onOutput({ output_type: 'stream', name: 'stdout', text: 'код: ' });
        onOutput({ output_type: 'stream', name: 'stdout', text: source });
        const changed = source === 'write' ? [{ path: 'out.txt', blob: new Blob(['1']) }] : [];
        return Promise.resolve({ changed, removed: [] });
    },
    stop: () => undefined,
});

const client = () => {
    const mock = createMock(fakePython);
    return async (path: string, body?: object) => {
        const res = await mock.handle(path, body ? { body: JSON.stringify(body) } : {});
        return { status: res.status, data: res.status === 204 ? undefined : await res.json() };
    };
};

describe('мок демо', () => {
    test('правка с прежним hash — конфликт', async () => {
        const send = client();
        const { notebook } = (await send('/api/notebooks/get?id=1')).data;
        const edit = {
            notebookId: 1,
            hash: notebook.hash,
            cellId: notebook.cells[1].id,
            source: 'x = 1',
        };
        expect((await send('/api/cells/update', edit)).status).toBe(200);
        const repeated = await send('/api/cells/update', edit);
        expect(repeated.status).toBe(409);
        expect(repeated.data.error.appCode).toBe('notebook_conflict');
    });

    test('состояния независимы, удалённый блокнот не находится', async () => {
        const send = client();
        expect((await send('/api/notebooks/delete', { id: 2 })).status).toBe(204);
        expect((await send('/api/notebooks/get?id=2')).status).toBe(404);
        expect((await client()('/api/notebooks/get?id=2')).status).toBe(200);
    });

    test('запуск: вывод и файлы ячеек, прерывание не останавливает очередь', async () => {
        const send = client();
        let { hash, cells } = (await send('/api/notebooks/get?id=1')).data.notebook;
        const codes = ['wait', 'write'];
        const ids = [cells[1].id, cells[2].id];
        for (const [i, source] of codes.entries()) {
            const edit = { notebookId: 1, hash, cellId: ids[i], source };
            ({ hash } = (await send('/api/cells/update', edit)).data);
        }
        const session = (await send('/api/runtime/start', { notebookId: 1, requestId: 'r' })).data;
        const sessionId = session.id;
        expect((await send('/api/runtime/start', { notebookId: 2, requestId: 'q' })).status).toBe(
            409,
        );
        expect(session.state).toBe('PROVISIONING');
        await Bun.sleep(2600);
        await send('/api/runtime/execute-all', {
            sessionId,
            request_id: 'b',
            cells: ids.map((cell_id) => ({ cell_id, source_hash: 'h' })),
        });
        await send('/api/runtime/interrupt', { sessionId });
        await Bun.sleep(10);
        const { executions } = (await send('/api/runtime/updates', { sessionId, after: 0 })).data;
        expect(executions.map((item: { state: string }) => item.state)).toEqual([
            'INTERRUPTED',
            'SUCCEEDED',
        ]);
        expect(executions[1].outputs).toEqual([
            { output_type: 'stream', name: 'stdout', text: 'код: write' },
        ]);
        ({ cells } = (await send('/api/notebooks/get?id=1')).data.notebook);
        expect(cells[2].outputs).toEqual(executions[1].outputs);
        const root = (await send('/api/runtime/files/list', { sessionId, path: '' })).data;
        expect(root.items.map((item: { name: string }) => item.name)).toContain('out.txt');
        const flood = { notebookId: 1, hash, cellId: ids[1], source: 'flood' };
        await send('/api/cells/update', flood);
        await send('/api/runtime/execute-all', {
            sessionId,
            request_id: 'f',
            cells: [{ cell_id: ids[1], source_hash: 'h' }],
        });
        await Bun.sleep(10);
        const flooded = (
            await send('/api/runtime/updates', { sessionId, after: 0 })
        ).data.executions.at(-1);
        expect(flooded).toMatchObject({ state: 'FAILED', output_truncated: true });
        // 10 фрагментов до предела и ошибка
        expect(flooded.outputs).toHaveLength(11);
        await send('/api/runtime/stop', { sessionId });
        await Bun.sleep(1600);
        expect((await send('/api/runtime/active')).data).toBeNull();
    }, 10_000);
});
