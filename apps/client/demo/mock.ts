// Мок BFF для демо-сборки (docs/demo.md). Блокноты и файлы переживают обновление страницы, остальное — нет.

import type { ApiErrorBody, BffPaths, BootstrapData, ErrorCode } from '@cdd/bff';
import type {
    BillingCatalogPlan,
    BillingPayment,
    BillingSubscription,
    BillingUsage,
    Comment,
    McpGrant,
    NotebookAccess,
    NotebookContentCell,
    NotebookReader,
    NotebookSummary,
    RuntimeEvent,
    RuntimeExecution,
    RuntimeSession,
    WorkspaceDirectory,
    WorkspaceEntry,
    WorkspaceEvent,
    WorkspaceQuota,
    WorkspaceTransfer,
} from '@cdd/schemas/types';
import type { Output, Python } from './python';
import notebooksJson from './notebooks.json' with { type: 'json' };

/** Админка OnlineConf в демо не входит. */
type AdminPath =
    | '/api/onlineconf/access'
    | `/api/onlineconf/keys/${string}`
    | `/api/onlineconf/users/${string}`;
type Path = Exclude<keyof BffPaths, AdminPath>;
type Operation<P extends Path> = BffPaths[P][keyof BffPaths[P]];
type Input<O> = O extends { body: infer B }
    ? B[keyof B]
    : O extends { params: { query: infer Q } }
      ? Q
      : O extends { params?: { query?: infer Q } }
        ? NonNullable<Q>
        : undefined;
type Result<O> = O extends { responses: infer R } ? R[keyof R] : never;
/** Обработчик на каждый маршрут клиента: пропущенный или лишний путь — ошибка типов. */
type Handlers = {
    [P in Path]: (
        input: Input<Operation<P>>,
        signal?: AbortSignal | null,
    ) => Result<Operation<P>> | Promise<Result<Operation<P>>>;
};

interface DemoNotebook {
    id: number;
    name: string;
    owner: boolean;
    link_token: string | null;
    created_at: string;
    updated_at: string;
    hash: string;
    cells: NotebookContentCell[];
    readers: NotebookReader[];
}

type DemoFile = { blob: Blob; modified_at: string; version: string };
type SavedFile = Omit<DemoFile, 'blob'> & { path: string; data: string };

/** Ключи хранилища браузера; версию менять при несовместимой правке формата. */
const NOTEBOOKS_KEY = 'cellestial-demo:v1:notebooks';
const FILES_KEY = 'cellestial-demo:v1:files';
/** Предел сохраняемых файлов, байты: localStorage вмещает около 5 млн символов, место нужно и блокнотам. */
const MAX_SAVED_FILES = 1_500_000;

/** Исходные блокноты: код ячеек выполнен в Python, выводы настоящие. */
const SEED = notebooksJson as (Pick<DemoNotebook, 'id' | 'name' | 'owner' | 'link_token'> & {
    cells: NotebookContentCell[];
})[];

/** Отказ мока в формате ошибок BFF. */
class DemoError extends Error {
    constructor(
        readonly status: number,
        readonly code: ErrorCode,
        readonly appCode: string,
        readonly activeRuntimeSession?: RuntimeSession,
    ) {
        super(appCode);
    }
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const GIB = 1024 ** 3;
const CAPACITY = 10 * GIB;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const notFound = () => new DemoError(404, 'NOT_FOUND', 'not_found');
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const parent = (path: string) => path.split('/').slice(0, -1).join('/');

/** Пользователь, от имени которого открывается демо. */
export const DEMO_USER: NonNullable<BootstrapData['user']> = {
    id: 1,
    login: 'demo',
    avatar_url: null,
    has_2fa: false,
};

const OWNER: NotebookAccess = {
    is_owner: true,
    can_edit: true,
    can_manage_sharing: true,
    can_comment: true,
    can_clone: true,
};
const COMMENTER: NotebookAccess = {
    ...OWNER,
    is_owner: false,
    can_edit: false,
    can_manage_sharing: false,
};

const RESOURCES = { vcpu_count: 2, memory_bytes: 4 * GIB };
const plan = (
    id: BillingCatalogPlan['id'],
    name: string,
    rubles: number,
    hours: number,
): BillingCatalogPlan => ({
    id,
    name,
    monthly_price: { amount_minor: rubles * 100, currency: 'RUB' },
    limit_seconds: hours * 3600,
    resource_profile: RESOURCES,
});
const PLANS = [
    plan('free', 'Free', 0, 20),
    plan('lite', 'Lite', 299, 50),
    plan('pro', 'Pro', 799, 80),
];

/** Предел всего вывода ячейки в символах: бесконечный print не должен занять память вкладки. */
const MAX_OUTPUT = 1_000_000;
/** Накопленный объём вывода исполнений. */
const outputSizes = new WeakMap<RuntimeExecution, number>();

const newCell = (kind: 'code' | 'markdown', source: string): NotebookContentCell => {
    const id = crypto.randomUUID();
    return kind === 'code'
        ? { id, kind, source, outputs: [], execution_count: null, output_truncated: false }
        : { id, kind, source };
};

const dto = ({ chunks: _chunks, ...transfer }: WorkspaceTransfer & { chunks: Blob[] }) => transfer;

const catalog = (id: BillingCatalogPlan['id']) => PLANS.find((item) => item.id === id)!;

/** Добавляет вывод; соседние куски одного потока склеиваются. */
const append = (execution: RuntimeExecution, output: Output) => {
    const size = outputSizes.get(execution) ?? 0;
    // ошибка приходит одна и определяет итог исполнения
    if (size >= MAX_OUTPUT && output.output_type !== 'error') {
        execution.output_truncated = true;
        return;
    }
    const last = execution.outputs.at(-1);
    if (last && output.output_type === 'stream' && last.name === output.name) {
        last.text = String(last.text) + String(output.text);
        outputSizes.set(execution, size + String(output.text).length);
    } else {
        execution.outputs.push(output);
        outputSizes.set(execution, size + JSON.stringify(output).length);
    }
};

/** Картинка, похожая на QR-код: три угловых метки и случайные точки, приложение её не прочитает. */
const FAKE_QR = (() => {
    const SIZE = 25;
    const isDark = (x: number, y: number) => {
        // расстояние до центра ближайшей метки 7×7; у четвёртого угла метки нет
        const [cx, cy] = [x < SIZE / 2 ? 3 : SIZE - 4, y < SIZE / 2 ? 3 : SIZE - 4];
        const ring = Math.max(Math.abs(x - cx), Math.abs(y - cy));
        if (ring <= 4 && !(cx > 3 && cy > 3)) return ring !== 2 && ring !== 4;
        return Math.random() < 0.5;
    };
    let path = '';
    for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) if (isDark(x, y)) path += `M${x} ${y}h1v1h-1z`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 29 29" shape-rendering="crispEdges"><path fill="#fff" d="M-2-2h29v29h-29z"/><path d="${path}"/></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
})();

/** Расход по дням периода, часы; последний — сегодня. */
const DAILY_HOURS = [0.5, 0, 1.2, 0.8, 0, 0, 2.1, 1.4, 0.3, 0, 1.1, 0.6];

/**
 * Новое состояние демо.
 * @param startPython запуск интерпретатора для нового окружения
 * @param storage хранилище блокнотов и файлов; без него состояние живёт в памяти
 * @param onLost вызывается, когда часть данных не поместилась в хранилище
 * @returns обработчик запросов клиента и файл начатого скачивания по ID передачи
 */
export function createMock(
    startPython: () => Python,
    storage?: Pick<Storage, 'getItem' | 'setItem'>,
    onLost?: () => void,
) {
    let user = { ...DEMO_USER };
    let nextId = 100;
    let notebooks: DemoNotebook[] = SEED.map((notebook, index) => ({
        ...notebook,
        cells: structuredClone(notebook.cells),
        created_at: ago(20 * DAY),
        updated_at: ago((index + 1) * 7 * HOUR),
        // одинаков во всех вкладках: иначе первая правка в одной дала бы ложный конфликт в другой
        hash: `seed-${notebook.id}`,
        readers: notebook.id === 1 ? [{ login: 'anna', role: 'commenter' }] : [],
    }));

    const comment = (
        id: number,
        cell_id: string,
        login: string,
        text: string,
        age: number,
    ): Comment => ({
        id,
        notebook_id: Number(cell_id.split('-')[1]),
        cell_id,
        author: { id: login === user.login ? user.id : 2, login, avatar_url: null },
        text,
        created_at: ago(age),
        updated_at: ago(age),
        can_edit: login === user.login,
        can_delete: true,
    });
    let comments: Comment[] = [
        comment(1, 'demo-1-3', 'anna', 'А если взять шаг 0.1?', 5 * HOUR),
        comment(2, 'demo-1-3', 'demo', 'Тогда ошибка начнёт расти, 0.01 здесь надёжнее', 4 * HOUR),
        comment(3, 'demo-4-2', 'demo', 'Проверил, числа сходятся', 9 * HOUR),
    ];

    /** Последняя прочитанная или записанная этой вкладкой строка по ключу. */
    const seen = new Map<string, string>();
    /** Запись, которую сделала другая вкладка; `null` — нового нет, в памяти данные не старее. */
    const read = (key: string) => {
        try {
            const text = storage?.getItem(key);
            if (!text || text === seen.get(key)) return null;
            seen.set(key, text);
            return JSON.parse(text);
        } catch {
            return null; // повреждённая запись: остаются исходные данные
        }
    };
    const write = (key: string, value: unknown): boolean => {
        try {
            const text = JSON.stringify(value);
            storage?.setItem(key, text);
            seen.set(key, text);
            return true;
        } catch {
            return false; // место закончилось или хранилище запрещено
        }
    };
    /** Ключи, о потере данных которых уже сказано: не повторять на каждое сохранение. */
    const lost = new Set<string>();
    const report = (key: string, saved: boolean) => {
        if (saved) lost.delete(key);
        else if (!lost.has(key)) {
            lost.add(key);
            onLost?.();
        }
    };
    const saveNotebooks = () => {
        const saved = write(NOTEBOOKS_KEY, { nextId, notebooks, comments });
        report(NOTEBOOKS_KEY, saved);
        if (saved) return;
        // код важнее вывода: вывод можно получить заново
        const light = notebooks.map((notebook) => ({
            ...notebook,
            cells: notebook.cells.map((cell) =>
                cell.kind === 'code' ? { ...cell, outputs: [], execution_count: null } : cell,
            ),
        }));
        write(NOTEBOOKS_KEY, { nextId, notebooks: light, comments });
    };
    const loadNotebooks = () => {
        const saved = read(NOTEBOOKS_KEY);
        if (saved) ({ nextId, notebooks, comments } = saved);
    };
    loadNotebooks();
    /**
     * Меняет блокноты поверх последней записи любой вкладки. Чтение, изменение и запись идут без
     * `await`, иначе между ними вклинится другая вкладка и одно из изменений пропадёт.
     */
    const commit = <T>(action: () => T): T => {
        loadNotebooks();
        const result = action();
        saveNotebooks();
        return result;
    };

    const find = (id: number): DemoNotebook => {
        const notebook = notebooks.find((item) => item.id === id);
        if (!notebook) throw notFound();
        return notebook;
    };
    const cellIndex = (notebook: DemoNotebook, cellId: string): number => {
        const index = notebook.cells.findIndex((cell) => cell.id === cellId);
        if (index < 0) throw notFound();
        return index;
    };
    /** Правка содержимого: проверка hash, как `If-Match` в Go, и новый hash. */
    const edit = (id: number, hash: string, change: (notebook: DemoNotebook) => void) => {
        const notebook = find(id);
        if (notebook.hash !== hash) throw new DemoError(409, 'CONFLICT', 'notebook_conflict');
        change(notebook);
        notebook.hash = crypto.randomUUID();
        notebook.updated_at = ago(0);
        return { hash: notebook.hash };
    };
    const create = (name: string, cells: NotebookContentCell[]): DemoNotebook => {
        const notebook: DemoNotebook = {
            id: nextId++,
            name: name.trim(),
            owner: true,
            link_token: null,
            created_at: ago(0),
            updated_at: ago(0),
            hash: crypto.randomUUID(),
            cells,
            readers: [],
        };
        notebooks.push(notebook);
        return notebook;
    };
    const meta = (notebook: DemoNotebook) => {
        const own = comments.filter((item) => item.notebook_id === notebook.id);
        const cell_comments_count: Record<string, number> = {};
        for (const { cell_id } of own) {
            cell_comments_count[cell_id] = (cell_comments_count[cell_id] ?? 0) + 1;
        }
        return {
            id: notebook.id,
            name: notebook.name,
            cells: notebook.cells,
            created_at: notebook.created_at,
            updated_at: notebook.updated_at,
            access: notebook.owner ? OWNER : COMMENTER,
            comments_count: own.length,
            cell_comments_count,
        };
    };
    const summary = (notebook: DemoNotebook): NotebookSummary => ({
        id: notebook.id,
        name: notebook.name,
        updated_at: notebook.updated_at,
        cells_count: notebook.cells.length,
        preview_code: notebook.cells.find((cell) => cell.kind === 'code')?.source ?? '',
        has_active_session: active()?.notebook_id === notebook.id,
        comments_count: meta(notebook).comments_count,
        role: notebook.owner ? 'owner' : 'commenter',
        is_shared: !notebook.owner || notebook.readers.length > 0 || notebook.link_token !== null,
    });

    let session: RuntimeSession | null = null;
    let journal: RuntimeEvent[] = [];
    let executions: RuntimeExecution[] = [];
    let executionCount = 0;
    let python: Python | undefined;
    /** Код ячеек на момент запуска по execution_id. */
    const sources = new Map<string, string>();

    const active = () =>
        session && session.state !== 'STOPPED' && session.state !== 'FAILED' ? session : null;
    const runtime = (id: string): RuntimeSession => {
        if (session?.id !== id) throw notFound();
        return session;
    };
    const log = (kind: string, body: RuntimeEvent['body'] = {}) => {
        journal.push({ seq: journal.length + 1, kind, body });
        if (session) session.public_seq = journal.length;
    };
    const queue = (session_id: string) => ({
        session_id,
        items: executions.flatMap(({ execution_id, cell_id, state }) =>
            state === 'RUNNING' || state === 'QUEUED' ? [{ execution_id, cell_id, state }] : [],
        ),
    });
    const finish = (execution: RuntimeExecution, state: RuntimeExecution['state']) => {
        execution.state = state;
        execution.projection = 'applied';
        commit(() => {
            const cell = notebooks
                .find((item) => item.id === session?.notebook_id)
                ?.cells.find((item) => item.id === execution.cell_id);
            // ячейку могли изменить во время исполнения: к новому коду прежний вывод не относится
            if (cell?.kind === 'code' && cell.source === sources.get(execution.execution_id)) {
                const { outputs, execution_count, output_truncated } = execution;
                Object.assign(cell, { outputs, execution_count, output_truncated });
            }
        });
        log('execution_finished', { execution_id: execution.execution_id });
    };
    /** Выполняет очередь по одной ячейке. */
    const pump = async (): Promise<void> => {
        if (executions.some((item) => item.state === 'RUNNING')) return;
        const execution = executions.find((item) => item.state === 'QUEUED');
        if (!execution || !python) return;
        execution.state = 'RUNNING';
        execution.execution_count = ++executionCount;
        log('execution_started', { execution_id: execution.execution_id });
        const source = sources.get(execution.execution_id) ?? '';
        const cell = {
            source,
            count: executionCount,
            files: [...files].map(([path, { version, blob }]) => ({ path, version, blob })),
        };
        try {
            const { changed, removed } = await python.run(cell, (output) => {
                if (execution.state === 'RUNNING') append(execution, output);
            });
            for (const { path, blob } of changed) {
                const type = files.has(path) ? 'updated' : 'created';
                files.set(path, newFile(blob));
                emit({ type, path, directory: parent(path) });
            }
            for (const path of removed) {
                files.delete(path);
                emit({ type: 'removed', path, directory: parent(path) });
            }
        } catch (error) {
            const evalue = error instanceof Error ? error.message : String(error);
            append(execution, { output_type: 'error', ename: 'Python', evalue, traceback: [] });
        }
        const failed = execution.outputs.some((output) => output.output_type === 'error');
        finish(execution, failed ? 'FAILED' : 'SUCCEEDED');
        void pump();
    };
    const enqueue = (
        sessionId: string,
        execution_id: string,
        cell: { cell_id: string; source_hash: string },
    ): RuntimeExecution => {
        if (runtime(sessionId).state !== 'READY') {
            throw new DemoError(409, 'CONFLICT', 'runtime_not_ready');
        }
        const execution: RuntimeExecution = {
            execution_id,
            session_id: sessionId,
            cell_id: cell.cell_id,
            source_hash: cell.source_hash,
            timeout_seconds: 600,
            attempt: 1,
            state: 'QUEUED',
            outputs: [],
            execution_count: null,
            output_truncated: false,
            projection: 'pending',
        };
        const target = find(runtime(sessionId).notebook_id).cells.find(
            ({ id }) => id === cell.cell_id,
        );
        sources.set(execution_id, target?.source ?? '');
        executions.push(execution);
        log('execution_queued', { execution_id });
        void pump();
        return execution;
    };
    /**
     * Прерывает выполняемую ячейку, а с `all` — и всю очередь. Мягко остановить Python без
     * заголовков COOP/COEP нельзя, а Pages их не отдаёт: интерпретатор запускается заново.
     */
    const interrupt = (all: boolean) => {
        for (const execution of executions) {
            if (execution.state === 'RUNNING') {
                python?.stop();
                python = startPython();
                const text = 'Выполнение прервано. Python запущен заново, переменные сброшены\n';
                // мимо append: пояснение нужно и после достижения предела
                execution.outputs.push({ output_type: 'stream', name: 'stderr', text });
                finish(execution, 'INTERRUPTED');
            } else if (all && execution.state === 'QUEUED') finish(execution, 'CANCELLED');
        }
        void pump();
    };

    const newFile = (blob: Blob): DemoFile => ({
        blob,
        modified_at: ago(0),
        version: crypto.randomUUID(),
    });
    const files = new Map<string, DemoFile>([
        [
            'data/sales.csv',
            newFile(
                new Blob([
                    'city,jan,feb,mar\nМосква,120,135,150\nКазань,80,78,95\nТомск,40,52,61\n',
                ]),
            ),
        ],
        ['readme.txt', newFile(new Blob(['Файлы демо-окружения хранятся в браузере\n']))],
    ]);
    const loadFiles = () => {
        const saved: SavedFile[] | null = read(FILES_KEY);
        if (!saved) return false;
        files.clear();
        for (const { path, data, ...file } of saved) {
            files.set(path, { ...file, blob: new Blob([Uint8Array.fromBase64(data)]) });
        }
        return true;
    };
    loadFiles();
    let saving = Promise.resolve();
    /** Сохраняет файлы по очереди: чтение содержимого асинхронное. */
    const saveFiles = () => {
        if (!storage) return;
        saving = saving.then(async () => {
            const saved: SavedFile[] = [];
            let size = 0;
            for (const [path, { blob, ...file }] of files) {
                if (size + blob.size > MAX_SAVED_FILES) continue;
                size += blob.size;
                saved.push({ path, ...file, data: (await blob.bytes()).toBase64() });
            }
            report(FILES_KEY, write(FILES_KEY, saved) && saved.length === files.size);
        });
    };
    const transfers = new Map<string, WorkspaceTransfer & { chunks: Blob[] }>();
    let fileEvents: WorkspaceEvent[] = [];
    const quota = (): WorkspaceQuota => {
        const used_bytes = [...files.values()].reduce((sum, file) => sum + file.blob.size, 0);
        return {
            capacity_bytes: CAPACITY,
            used_bytes,
            available_bytes: CAPACITY - used_bytes,
            source: 'filesystem',
        };
    };
    const emit = (event: Omit<WorkspaceEvent, 'seq' | 'quota'>) => {
        fileEvents.push({ ...event, seq: fileEvents.length + 1, quota: quota() });
        if (event.path) saveFiles();
    };
    const directory = (path: string): WorkspaceDirectory => {
        const prefix = path && `${path}/`;
        const items = new Map<string, WorkspaceEntry>();
        for (const [name, file] of files) {
            if (!name.startsWith(prefix)) continue;
            const [head = '', ...rest] = name.slice(prefix.length).split('/');
            const common = { name: head, path: prefix + head, modified_at: file.modified_at };
            items.set(
                head,
                rest.length > 0
                    ? { ...common, type: 'directory', version: head, actions: ['list', 'delete'] }
                    : {
                          ...common,
                          type: 'file',
                          size_bytes: file.blob.size,
                          version: file.version,
                          actions: ['download', 'delete'],
                      },
            );
        }
        if (path && items.size === 0) throw notFound();
        return {
            path,
            items: [...items.values()],
            next_cursor: null,
            seq: fileEvents.length,
            quota: quota(),
        };
    };
    const transferOf = (id: string) => {
        const transfer = transfers.get(id);
        if (!transfer) throw notFound();
        return transfer;
    };
    const begin = (direction: WorkspaceTransfer['direction'], path: string, size_bytes: number) => {
        const transfer = {
            transfer_id: crypto.randomUUID(),
            direction,
            path,
            size_bytes,
            offset: 0,
            state: 'active' as const,
            chunks: [],
        };
        transfers.set(transfer.transfer_id, transfer);
        return dto(transfer);
    };

    const period = { period_start: ago(DAILY_HOURS.length * DAY), period_end: ago(-18 * DAY) };
    let subscription: BillingSubscription = {
        plan: 'free',
        ...period,
        paid_until: null,
        renewal_status: 'off',
        next_charge_at: null,
        latest_payment_id: null,
    };
    let payment: BillingPayment | undefined;
    const quotes = new Map<string, 'lite' | 'pro'>();
    const usage = (): BillingUsage => {
        const daily_usage = DAILY_HOURS.map((hours, index) => ({
            date: ago((DAILY_HOURS.length - 1 - index) * DAY).slice(0, 10),
            used_seconds: hours * 3600,
        }));
        const used_seconds = daily_usage.reduce((sum, day) => sum + day.used_seconds, 0);
        const { limit_seconds } = catalog(subscription.plan);
        return {
            plan: subscription.plan,
            period_start: subscription.period_start,
            period_end: subscription.period_end,
            as_of: ago(0),
            limit_seconds,
            used_seconds,
            remaining_seconds: limit_seconds - used_seconds,
            daily_usage,
            environment: {
                state: active()?.state ?? 'STOPPED',
                ...RESOURCES,
                workspace_used_bytes: quota().used_bytes,
                workspace_available_bytes: quota().available_bytes,
            },
            resource_profile: RESOURCES,
        };
    };

    let grants: McpGrant[] = [{ id: 1, client_name: 'Демо-агент', expires_at: ago(-25 * DAY) }];
    const signIn = ({ login }: { login: string }) => (user = { ...user, login });

    const handlers: Handlers = {
        '/api/auth/login': signIn,
        '/api/auth/register': signIn,
        '/api/auth/logout': () => ({ browserSession: 'ended', serverRevocation: 'confirmed' }),
        '/api/auth/logout-all': () => ({ ok: true }),
        '/api/users/me': () => ({ ...user, isAdmin: false }),
        '/api/users/update-login': ({ login }) => (user = { ...user, login }),
        '/api/users/change-password': () => ({ ok: true }),
        '/api/users/avatar': ({ avatar }) =>
            (user = { ...user, avatar_url: URL.createObjectURL(avatar) }),
        '/api/two-factor/setup': () => ({
            secret: 'DEMO',
            qr_code: FAKE_QR,
        }),
        '/api/two-factor/confirm': () => {
            user = { ...user, has_2fa: true };
            return { ok: true };
        },
        '/api/two-factor/disable': () => {
            user = { ...user, has_2fa: false };
            return { ok: true };
        },

        '/api/notebooks/list': ({ access }) => {
            const items = notebooks
                .filter(({ owner }) => !access || owner === (access === 'owned'))
                .toSorted((a, b) => b.updated_at.localeCompare(a.updated_at))
                .map(summary);
            return {
                items,
                next_cursor: null,
                matched_count: items.length,
                total_count: notebooks.length,
            };
        },
        '/api/notebooks/get': ({ id }) => {
            const notebook = find(Number(id));
            const current = notebook.owner ? active() : null;
            return {
                notebook: { ...meta(notebook), hash: notebook.hash },
                active_session: current,
                runtime_queue: current?.notebook_id === notebook.id ? queue(current.id) : null,
            } as Result<Operation<'/api/notebooks/get'>>;
        },
        '/api/notebooks/export': ({ id, format }) => {
            if (format === 'pdf') throw new DemoError(400, 'BAD_REQUEST', 'not_implemented');
            const { name, cells } = find(Number(id));
            const document = {
                nbformat: 4,
                nbformat_minor: 5,
                metadata: { language_info: { name: 'python' } },
                cells: cells.map((cell) => ({
                    id: cell.id,
                    cell_type: cell.kind,
                    metadata: {},
                    source: cell.source,
                    ...(cell.kind === 'code' && {
                        outputs: cell.outputs,
                        execution_count: cell.execution_count,
                    }),
                })),
            };
            return {
                blob: new Blob([JSON.stringify(document, null, 1)]),
                disposition: `attachment; filename*=UTF-8''${encodeURIComponent(name)}.ipynb`,
            };
        },
        '/api/notebooks/create': ({ name }) => meta(create(name, [])),
        '/api/notebooks/import': async ({ name, file }) => {
            type Imported = { cell_type: string; source: string | string[]; outputs?: [] };
            let source: Imported[];
            try {
                source = JSON.parse(await file.text()).cells;
                if (!Array.isArray(source)) throw new TypeError('Нет ячеек');
            } catch {
                throw new DemoError(400, 'BAD_REQUEST', 'validation_error');
            }
            const cells = source.flatMap(({ cell_type: kind, source: text, outputs }) => {
                if (kind !== 'code' && kind !== 'markdown') return [];
                const cell = newCell(kind, Array.isArray(text) ? text.join('') : text);
                return [cell.kind === 'code' ? { ...cell, outputs: outputs ?? [] } : cell];
            });
            return {
                notebook: commit(() => meta(create(name, cells))),
                skipped_raw_cells: source.length - cells.length,
            };
        },
        '/api/notebooks/rename': ({ id, name }) => {
            const notebook = find(id);
            notebook.name = name.trim();
            notebook.updated_at = ago(0);
            return meta(notebook);
        },
        '/api/notebooks/delete': ({ id }) => {
            find(id);
            if (active()?.notebook_id === id) {
                throw new DemoError(409, 'CONFLICT', 'notebook_in_use');
            }
            notebooks = notebooks.filter((item) => item.id !== id);
            comments = comments.filter((item) => item.notebook_id !== id);
        },

        '/api/cells/create': ({ notebookId, hash, kind, source, index }) => {
            const cell = newCell(kind, source);
            const change = edit(notebookId, hash, ({ cells }) => {
                cells.splice(index ?? cells.length, 0, cell);
            });
            return { ...change, cell };
        },
        '/api/cells/update': ({ notebookId, hash, cellId, source }) => {
            const { cells } = find(notebookId);
            const cell = cells[cellIndex(find(notebookId), cellId)]!;
            return { ...edit(notebookId, hash, () => (cell.source = source)), cell };
        },
        '/api/cells/move': ({ notebookId, hash, cellId, index }) =>
            edit(notebookId, hash, (notebook) => {
                const [cell] = notebook.cells.splice(cellIndex(notebook, cellId), 1);
                notebook.cells.splice(index, 0, cell!);
            }),
        '/api/cells/delete': ({ notebookId, hash, cellId }) => {
            const change = edit(notebookId, hash, (notebook) => {
                notebook.cells.splice(cellIndex(notebook, cellId), 1);
            });
            comments = comments.filter((item) => item.cell_id !== cellId);
            return change;
        },

        '/api/comments/list': ({ cellId }) => ({
            items: comments.filter((item) => item.cell_id === cellId).toReversed(),
            next_cursor: null,
        }),
        '/api/comments/create': ({ notebookId, cellId, text }) => {
            const created: Comment = {
                ...comment(nextId++, cellId, user.login, text, 0),
                notebook_id: notebookId,
            };
            comments.push(created);
            return created;
        },
        '/api/comments/update': ({ commentId, text }) => {
            const found = comments.find((item) => item.id === commentId);
            if (!found) throw notFound();
            return Object.assign(found, { text, updated_at: ago(0) });
        },
        '/api/comments/delete': ({ commentId }) => {
            comments = comments.filter((item) => item.id !== commentId);
        },

        '/api/sharing/get': ({ notebookId }) => {
            const { readers, link_token } = find(Number(notebookId));
            return { readers, link_token };
        },
        '/api/sharing/update': ({ notebookId, login, role }) => {
            const notebook = find(notebookId);
            const others = notebook.readers.filter((reader) => reader.login !== login);
            notebook.readers = role ? [...others, { login, role }] : others;
            return { readers: notebook.readers };
        },
        '/api/sharing/link/create': ({ notebookId }) => {
            const notebook = find(notebookId);
            notebook.link_token ??= crypto.randomUUID();
            return { link_token: notebook.link_token };
        },
        '/api/sharing/link/delete': ({ notebookId }) => {
            find(notebookId).link_token = null;
            return { link_token: null };
        },
        '/api/shared/get': ({ token }) => {
            const notebook = notebooks.find((item) => item.link_token === token);
            if (!notebook) throw notFound();
            return {
                notebook: { ...meta(notebook), hash: notebook.hash },
                active_session: null,
                runtime_queue: null,
            } as Result<Operation<'/api/shared/get'>>;
        },

        '/api/runtime/start': ({ notebookId }) => {
            const current = active();
            if (current) throw new DemoError(409, 'CONFLICT', 'active_session_exists', current);
            const started: RuntimeSession = {
                id: crypto.randomUUID(),
                notebook_id: notebookId,
                language: 'python',
                state: 'PROVISIONING',
                stage: 'creating_vps',
                reason: null,
                generation: null,
                created_at: ago(0),
                last_activity_at: ago(0),
                public_seq: 0,
                journal_incomplete: false,
                cleanup_error: null,
            };
            session = started;
            journal = [];
            executions = [];
            executionCount = 0;
            fileEvents = [];
            sources.clear();
            const interpreter = startPython();
            python = interpreter;
            const settle = (change: Partial<RuntimeSession>) => {
                if (started.state !== 'PROVISIONING') return;
                Object.assign(started, change);
                log('session_state');
            };
            // задержка — имитация запуска окружения, Python тем временем загружается
            void Promise.all([interpreter.ready, delay(2500)]).then(
                () => settle({ state: 'READY', stage: 'ready' }),
                () => settle({ state: 'FAILED', stage: 'failed', reason: 'environment_failed' }),
            );
            return started;
        },
        '/api/runtime/execute': ({ sessionId, execution_id, ...cell }) =>
            enqueue(sessionId, execution_id, cell),
        '/api/runtime/execute-all': ({ sessionId, request_id, cells }) => ({
            request_id,
            session_id: sessionId,
            execution_ids: cells.map(
                (cell) => enqueue(sessionId, crypto.randomUUID(), cell).execution_id,
            ),
        }),
        '/api/runtime/stop': ({ sessionId }) => {
            const stopping = runtime(sessionId);
            if (stopping.state === 'STOPPED') return { accepted: true };
            interrupt(true);
            python?.stop();
            python = undefined;
            Object.assign(stopping, { state: 'STOPPING', stage: 'stopping' });
            emit({ type: 'workspace_closed' });
            void delay(1500).then(() => {
                Object.assign(stopping, {
                    state: 'STOPPED',
                    stage: 'stopped',
                    reason: 'requested',
                });
            });
            return { accepted: true };
        },
        '/api/runtime/stop-executions': ({ sessionId }) => {
            runtime(sessionId);
            interrupt(true);
            return { stopped: true };
        },
        '/api/runtime/interrupt': ({ sessionId }) => {
            runtime(sessionId);
            interrupt(false);
            return { interrupt_requested: true };
        },
        '/api/runtime/active': active,
        '/api/runtime/activity': ({ sessionId }) => {
            runtime(sessionId).last_activity_at = ago(0);
            return { accepted: true };
        },
        '/api/runtime/updates': ({ sessionId, after, executionIds }) => {
            const current = runtime(sessionId);
            const events = journal.slice(after);
            const ids = new Set([
                ...(executionIds ?? []),
                ...events.map((event) => event.body.execution_id),
            ]);
            return {
                session: current,
                runtime_queue: queue(sessionId),
                events,
                executions: executions.filter((item) => ids.has(item.execution_id)),
                next_cursor: journal.length,
                has_more: false,
            };
        },

        '/api/runtime/files/list': ({ path }) => directory(path),
        '/api/runtime/files/subscribe': () => ({ events: [], seq: fileEvents.length }),
        '/api/runtime/files/unsubscribe': () => undefined,
        '/api/runtime/files/close': () => undefined,
        '/api/runtime/files/events': async ({ after }, signal) => {
            // вместо длинного ожидания BFF — проверка раз в 300 мс, до 15 с
            for (let i = 0; i < 50 && fileEvents.length <= after; i++) {
                if (signal?.aborted) break;
                await delay(300);
            }
            return { events: fileEvents.slice(after), seq: fileEvents.length };
        },
        '/api/runtime/files/delete': ({ path }) => {
            for (const name of files.keys()) {
                if (name === path || name.startsWith(`${path}/`)) files.delete(name);
            }
            emit({ type: 'removed', path, directory: parent(path) });
        },
        '/api/runtime/files/upload-begin': ({ path, size }) => {
            if (files.has(path)) throw new DemoError(409, 'CONFLICT', 'already_exists');
            return begin('upload', path, size);
        },
        '/api/runtime/files/chunk': ({ transferId, chunk }) => {
            const transfer = transferOf(transferId);
            transfer.chunks.push(chunk);
            transfer.offset += chunk.size;
            return dto(transfer);
        },
        '/api/runtime/files/upload-commit': ({ transferId }) => {
            const transfer = transferOf(transferId);
            files.set(transfer.path, newFile(new Blob(transfer.chunks)));
            transfer.state = 'completed';
            transfer.chunks = [];
            emit({ type: 'created', path: transfer.path, directory: parent(transfer.path) });
            return dto(transfer);
        },
        '/api/runtime/files/download-begin': ({ path }) => {
            const file = files.get(path);
            if (!file) throw notFound();
            return begin('download', path, file.blob.size);
        },
        '/api/runtime/files/transfer': ({ transferId }) => dto(transferOf(transferId)),
        '/api/runtime/files/cancel': ({ transferId }) => {
            const transfer = transferOf(transferId);
            if (transfer.state === 'active') transfer.state = 'cancelled';
            return dto(transfer);
        },

        '/api/billing/usage': usage,
        '/api/billing/usage/sessions': () => {
            const items = [1, 2, 3].map((index) => {
                const { id, name } = SEED[index - 1]!;
                const duration_seconds = index * 2400;
                return {
                    session_id: `demo-${index}`,
                    notebook_id: id,
                    notebook_title: name,
                    started_at: ago(index * 2 * DAY),
                    ended_at: ago(index * 2 * DAY - duration_seconds * 1000),
                    duration_seconds,
                    stop_reason: index === 2 ? ('idle_timeout' as const) : ('requested' as const),
                    stop_category: index === 2 ? ('idle' as const) : ('manual' as const),
                    notebook_accessible: notebooks.some((notebook) => notebook.id === id),
                    billable_seconds_in_period: duration_seconds,
                };
            });
            return {
                items,
                next_cursor: null,
                total: items.length,
                as_of: ago(0),
                period_start: subscription.period_start,
                period_end: subscription.period_end,
            };
        },
        '/api/billing/plans': () => ({ items: PLANS }),
        '/api/billing/subscription': () => subscription,
        '/api/billing/quote': ({ plan: id }) => {
            const quoteId = crypto.randomUUID();
            quotes.set(quoteId, id);
            const { limit_seconds, monthly_price } = catalog(id);
            const replaced = subscription.plan === 'free' ? null : subscription.plan;
            return {
                id: quoteId,
                plan: id,
                limit_seconds,
                amount_due: monthly_price,
                renewal_amount: monthly_price,
                estimated_next_charge_at: null,
                expires_at: ago(-HOUR),
                cancellation_terms: '',
                replaces_plan: replaced,
                replaces_period_end: replaced && subscription.period_end,
                forfeited_seconds: replaced ? usage().remaining_seconds : 0,
            };
        },
        // денег и ЮKassa в демо нет: тариф меняется сразу
        '/api/billing/payments': ({ quote_id }) => {
            const id = quotes.get(quote_id);
            if (!id) throw new DemoError(409, 'CONFLICT', 'billing_quote_stale');
            payment = {
                id: crypto.randomUUID(),
                kind: 'purchase',
                plan: id,
                amount: catalog(id).monthly_price,
                status: 'succeeded',
                confirmation_url: null,
            };
            subscription = {
                ...subscription,
                plan: id,
                paid_until: subscription.period_end,
                latest_payment_id: payment.id,
            };
            return payment;
        },
        '/api/billing/payment': ({ id }) => {
            if (payment?.id !== id) throw notFound();
            return payment;
        },
        '/api/billing/subscription/cancel': () => subscription,

        '/api/mcp/consent/preview': () => {
            throw notFound();
        },
        '/api/mcp/consent/decision': () => {
            throw notFound();
        },
        '/api/mcp/grants': () => grants,
        '/api/mcp/grants/revoke': ({ id }) => {
            grants = grants.filter((grant) => grant.id !== id);
        },
        '/api/onlineconf/me': () => ({
            flags: {},
            configs: {},
            notebook_max_cells: 200,
            notebook_run_all: true,
        }),
    };

    return {
        /**
         * Ответ на запрос клиента в формате BFF.
         * @param path путь с query
         * @param init запрос общего клиента: тело — JSON-строка или `FormData`
         */
        async handle(path: string, init: RequestInit): Promise<Response> {
            const { pathname, searchParams } = new URL(path, 'https://demo.invalid');
            try {
                if (!Object.hasOwn(handlers, pathname)) throw notFound();
                const input =
                    typeof init.body === 'string'
                        ? JSON.parse(init.body)
                        : Object.fromEntries(
                              init.body instanceof FormData ? init.body : searchParams,
                          );
                // путь известен только в рантайме; форму входа гарантирует типизированный клиент
                const handler = handlers[pathname as Path] as (
                    input: unknown,
                    signal?: AbortSignal | null,
                ) => unknown;
                // тело есть только у изменяющих запросов; импорт ждёт чтения файла и сохраняет сам
                const changes =
                    init.body &&
                    pathname !== '/api/notebooks/import' &&
                    /^\/api\/(notebooks|cells|comments|sharing)\//.test(pathname);
                const run = () => handler(input, init.signal);
                const body = await (changes ? commit(run) : run());
                if (body === undefined) return new Response(null, { status: 204 });
                if (typeof body === 'object' && body && 'blob' in body && 'disposition' in body) {
                    return new Response(body.blob as Blob, {
                        headers: { 'Content-Disposition': String(body.disposition) },
                    });
                }
                return Response.json(body);
            } catch (error) {
                if (!(error instanceof DemoError)) throw error;
                const { status, code, appCode, activeRuntimeSession } = error;
                const body: ApiErrorBody = {
                    error: { code, message: appCode, appCode, activeRuntimeSession },
                };
                return Response.json(body, { status });
            }
        },
        /**
         * Перечитывает хранилище после записи другой вкладкой: иначе эта затёрла бы её изменения.
         * @param key изменённый ключ
         */
        reload(key: string | null) {
            if (key === NOTEBOOKS_KEY) loadNotebooks();
            if (key === FILES_KEY && loadFiles()) emit({ type: 'resync_required' });
        },
        /**
         * Файл начатого скачивания; передача становится завершённой.
         * @param transferId ID передачи из ссылки
         */
        download(transferId: string): Blob | undefined {
            const transfer = transfers.get(transferId);
            if (!transfer) return undefined;
            transfer.state = 'completed';
            return files.get(transfer.path)?.blob;
        },
    };
}
