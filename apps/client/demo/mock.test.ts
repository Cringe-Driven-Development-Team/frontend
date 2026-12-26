import { describe, expect, test } from 'bun:test';
import { createMock, NOT_EXECUTED } from './mock';

const client = () => {
    const mock = createMock();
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

    test('запуск: готовый вывод у исходной ячейки, пояснение у изменённой', async () => {
        const send = client();
        const { notebook } = (await send('/api/notebooks/get?id=3')).data;
        const [, original, , changed] = notebook.cells;
        await send('/api/cells/update', {
            notebookId: 3,
            hash: notebook.hash,
            cellId: changed.id,
            source: 'print(1)',
        });
        const session = (await send('/api/runtime/start', { notebookId: 3, requestId: 'r' })).data;
        expect((await send('/api/runtime/start', { notebookId: 1, requestId: 'q' })).status).toBe(
            409,
        );
        await Bun.sleep(2600);
        await send('/api/runtime/execute-all', {
            sessionId: session.id,
            request_id: 'b',
            cells: [original, changed].map(({ id }) => ({ cell_id: id, source_hash: 'h' })),
        });
        await Bun.sleep(2600);
        const { executions, runtime_queue: queue } = (
            await send('/api/runtime/updates', { sessionId: session.id, after: 0 })
        ).data;
        expect(queue.items).toEqual([]);
        expect(executions[0].outputs).toEqual(original.outputs);
        expect(executions[1].outputs[0].text).toBe(NOT_EXECUTED);
        await send('/api/runtime/stop', { sessionId: session.id });
        await Bun.sleep(1600);
        expect((await send('/api/runtime/active')).data).toBeNull();
    }, 10_000);
});
