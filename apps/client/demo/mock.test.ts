import { describe, expect, test } from 'bun:test';
import { createMock } from './mock';
import { replacePip, type Python } from './python';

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

/** Хранилище браузера с пределом размера одной записи. */
const fakeStorage = (limit = Infinity) => {
    const data = new Map<string, string>();
    return {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => {
            if (value.length > limit) throw new DOMException('', 'QuotaExceededError');
            data.set(key, value);
        },
    };
};

const client = (...storage: [ReturnType<typeof fakeStorage>?, (() => void)?]) => {
    const mock = createMock(fakePython, ...storage);
    return async (path: string, body?: object) => {
        const res = await mock.handle(path, body ? { body: JSON.stringify(body) } : {});
        return { status: res.status, data: res.status === 204 ? undefined : await res.json() };
    };
};

test('!pip и %pip заменяются вызовом и делят код на части', () => {
    const top = replacePip('import a\n!pip install b "c>=1"\nimport b\n%pip install d\nimport d');
    expect(top.code).toBe(
        'import a\nawait pip_install("b \\"c>=1\\"", 1)\nimport b\nawait pip_install("d", 2)\nimport d',
    );
    expect(top.parts.map((part) => part.trim())).toEqual(['import a', 'import b', 'import d']);

    const nested = 'if True:\n    await pip_install("-q rich")';
    expect(replacePip('if True:\n    %pip install -q rich')).toEqual({
        code: nested,
        parts: [nested],
    });

    const code = "print('!pip install x')\n!ls\na = 5 %pip";
    expect(replacePip(code)).toEqual({ code, parts: [code] });
});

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

    test('блокноты, комментарии и файлы переживают обновление страницы', async () => {
        const storage = fakeStorage();
        const send = client(storage);
        const { id } = (await send('/api/notebooks/create', { name: 'Мой' })).data;
        const { hash } = (await send(`/api/notebooks/get?id=${id}`)).data.notebook;
        const cell = { notebookId: id, hash, kind: 'code', source: 'x = 1' };
        const cellId = (await send('/api/cells/create', cell)).data.cell.id;
        await send('/api/comments/create', { notebookId: id, cellId, text: 'привет' });
        await send('/api/notebooks/delete', { id: 2 });
        await send('/api/runtime/files/delete', { path: 'readme.txt' });
        await Bun.sleep(10);

        const next = client(storage);
        const { notebook } = (await next(`/api/notebooks/get?id=${id}`)).data;
        expect(notebook).toMatchObject({ name: 'Мой', cells: [{ source: 'x = 1' }] });
        expect(notebook.comments_count).toBe(1);
        expect((await next('/api/notebooks/get?id=2')).status).toBe(404);
        expect((await next('/api/notebooks/create', { name: 'Ещё' })).data.id).not.toBe(id);
        const { items } = (await next('/api/runtime/files/list?path=')).data;
        expect(items.map((item: { name: string }) => item.name)).toEqual(['data']);
        const files = (await next('/api/runtime/files/list?path=data')).data.items;
        expect(files[0].size_bytes).toBeGreaterThan(0);
    });

    test('одновременные правки двух вкладок сохраняются обе', async () => {
        const storage = fakeStorage();
        const [first, second] = [client(storage), client(storage)];
        const prepare = async (send: typeof first, notebookId: number, source: string) => {
            const { hash, cells } = (await send(`/api/notebooks/get?id=${notebookId}`)).data
                .notebook;
            return { notebookId, hash, cellId: cells[1].id, source };
        };
        const edits = [await prepare(first, 1, 'a = 1'), await prepare(second, 2, 'b = 2')];
        const answers = await Promise.all([
            first('/api/cells/update', edits[0]),
            second('/api/cells/update', edits[1]),
        ]);
        expect(answers.map(({ status }) => status)).toEqual([200, 200]);
        const next = client(storage);
        const source = async (id: number) =>
            (await next(`/api/notebooks/get?id=${id}`)).data.notebook.cells[1].source;
        expect([await source(1), await source(2)]).toEqual(['a = 1', 'b = 2']);
    });

    test('панель файлов узнаёт об изменениях другой вкладки', async () => {
        const storage = fakeStorage();
        const mock = createMock(fakePython, storage);
        await client(storage)('/api/runtime/files/delete', { path: 'readme.txt' });
        await Bun.sleep(10);
        mock.reload('cellestial-demo:v1:files');
        const events = await (await mock.handle('/api/runtime/files/events?after=0', {})).json();
        expect(events.events).toMatchObject([{ type: 'resync_required' }]);
        const root = await (await mock.handle('/api/runtime/files/list?path=', {})).json();
        expect(root.items).toHaveLength(1);
    });

    test('при нехватке места код сохраняется без вывода', async () => {
        const full = fakeStorage();
        await client(full)('/api/notebooks/rename', { id: 1, name: 'Имя' });
        const size = full.getItem('cellestial-demo:v1:notebooks')!.length;
        const storage = fakeStorage(size - 1);
        let lost = 0;
        await client(storage, () => lost++)('/api/notebooks/rename', { id: 1, name: 'Имя' });
        expect(lost).toBe(1);
        const { notebook } = (await client(storage)('/api/notebooks/get?id=1')).data;
        expect(notebook.name).toBe('Имя');
        expect(notebook.cells[1]).toMatchObject({ outputs: [], execution_count: null });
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
