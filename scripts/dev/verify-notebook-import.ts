import assert from 'node:assert/strict';

import type { NotebookPage } from '../../apps/bff/src/notebook.ts';
import type { ImportNotebookResponse, NotebookListPage } from '../../packages/schemas/src/types.ts';

const [address, workspaceRevision] = Bun.argv.slice(2);
assert(
    address &&
        URL.canParse(address) &&
        workspaceRevision &&
        /^[0-9a-f]{7,40}$/i.test(workspaceRevision),
    'Запуск: bun run verify:notebook-import <URL локального BFF> <SHA запущенного Workspace>',
);
const origin = new URL(address).origin;
assert(
    ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname),
    'Проверка создаёт тестового пользователя и блокнот. Запустите BFF на локальном стенде.',
);

let cookie: string | undefined;

async function request<T>(path: string, expected: number, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('Origin', origin);
    headers.set('X-CSRF', '1');
    if (cookie) headers.set('Cookie', cookie);
    const response = await fetch(new URL(path, origin), {
        ...init,
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(180_000),
    });
    assert.equal(response.status, expected, `${path}: ожидался HTTP ${expected}`);

    const session = response.headers
        .getSetCookie()
        .map((header) => header.split(';', 1)[0])
        .find((value) => value?.startsWith('__Host-Http-session='));
    if (session) cookie = session;
    return (await response.json()) as T;
}

const nonce = crypto.randomUUID().replaceAll('-', '');
await request('/api/auth/register', 200, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: `import_${nonce.slice(0, 16)}`, password: nonce }),
});
assert(cookie, 'BFF не выдал cookie после регистрации');

const name = `Проверка импорта ${nonce.slice(0, 8)}`;
const codeSource = 'print(42)';
const markdownSource = 'Сохранённый Markdown';
const outputs = [{ output_type: 'stream', name: 'stdout', text: '42\n' }];
const document = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {},
    cells: [
        {
            id: 'check-code',
            cell_type: 'code',
            metadata: {},
            source: codeSource,
            execution_count: 1,
            outputs,
        },
        { id: 'check-markdown', cell_type: 'markdown', metadata: {}, source: markdownSource },
        { id: 'check-raw-a', cell_type: 'raw', metadata: {}, source: 'Raw A' },
        { id: 'check-raw-b', cell_type: 'raw', metadata: {}, source: 'Raw B' },
    ],
};
const form = new FormData();
form.set('name', name);
form.set(
    'file',
    new File([JSON.stringify(document)], `${name}.ipynb`, {
        type: 'application/x-ipynb+json',
    }),
);
const imported = await request<ImportNotebookResponse>('/api/notebooks/import', 201, {
    method: 'POST',
    body: form,
});
assert.equal(imported.skipped_raw_cells, 2);
assert.equal(imported.notebook.name, name);
const { id } = imported.notebook;
assert(Number.isSafeInteger(id) && id > 0);

const getPath = `/api/notebooks/get?id=${id}`;
const first = await request<NotebookPage>(getPath, 200);
const reopened = await request<NotebookPage>(getPath, 200);
assert.equal(reopened.notebook.hash, first.notebook.hash);
assert.equal(reopened.notebook.name, name);
assert.equal(reopened.notebook.access.is_owner, true);
const [code, markdown] = reopened.notebook.cells;
assert.equal(reopened.notebook.cells.length, 2);
assert(code?.kind === 'code' && markdown?.kind === 'markdown');
assert.equal(code.source, codeSource);
assert.equal(code.execution_count, 1);
assert.deepEqual(code.outputs, outputs);
assert.equal(markdown.source, markdownSource);

const list = await request<NotebookListPage>('/api/notebooks/list', 200);
assert.equal(list.items.filter((item) => item.id === id && item.name === name).length, 1);
console.log(
    `Workspace ${workspaceRevision} через BFF ${origin}: импорт 201, блокнот ${id} один раз в списке. Две raw-ячейки пропущены. Код, stdout, счётчик исполнения и Markdown сохранены после повторного открытия.`,
);
