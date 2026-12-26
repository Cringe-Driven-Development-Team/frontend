import { replacePip, type FromWorker, type ToWorker } from './python';
import runtimeSource from './runtime.py?raw';

/** Пакеты (numpy, pandas и другие) Pyodide догружает с того же адреса. */
const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';
const HOME = '/home/pyodide';

/** Используемая часть API Pyodide: пакет грузится с CDN и в зависимостях не стоит. */
interface Pyodide {
    FS: {
        mkdirTree(path: string): void;
        writeFile(path: string, data: Uint8Array): void;
        readFile(path: string): Uint8Array<ArrayBuffer>;
        unlink(path: string): void;
        readdir(path: string): string[];
        stat(path: string): { mode: number; size: number; mtime: Date };
        isDir(mode: number): boolean;
    };
    globals: { get(name: 'run_cell'): (source: string, count: number) => Promise<void> };
    registerJsModule(name: string, module: object): void;
    runPython(code: string): void;
    setStdout(options: { write: (bytes: Uint8Array) => number }): void;
    setStderr(options: { write: (bytes: Uint8Array) => number }): void;
    loadPackagesFromImports(code: string, options: object): Promise<unknown>;
}

// oxlint-disable-next-line unicorn/require-post-message-target-origin -- у воркера нет targetOrigin
const send = (message: FromWorker) => self.postMessage(message);

const stream = (name: 'stdout' | 'stderr') => {
    const decoder = new TextDecoder();
    return {
        write: (bytes: Uint8Array) => {
            const text = decoder.decode(bytes, { stream: true });
            send({ type: 'output', output: { output_type: 'stream', name, text } });
            return bytes.length;
        },
    };
};

/** Части выполняемой ячейки между установками пакетов. */
let parts: string[] = [];

/** Загружает пакеты Pyodide, которые импортирует код. */
const loadImports = (pyodide: Pyodide, code: string) =>
    // display, HTML и SVG из IPython заменены в runtime.py: сам пакет не нужен
    pyodide.loadPackagesFromImports(code.replaceAll('IPython', '_'), {
        messageCallback: () => undefined,
    });

async function start(): Promise<Pyodide> {
    const { loadPyodide } = await import(/* @vite-ignore */ `${PYODIDE_URL}pyodide.mjs`);
    const pyodide: Pyodide = await loadPyodide({
        indexURL: PYODIDE_URL,
        env: { HOME, MPLBACKEND: 'AGG' },
    });
    pyodide.setStdout(stream('stdout'));
    pyodide.setStderr(stream('stderr'));
    pyodide.registerJsModule('demo_host', {
        emit: (json: string) => send({ type: 'output', output: JSON.parse(json) }),
        load_imports: (part: number) => loadImports(pyodide, parts[part] ?? ''),
    });
    pyodide.runPython(runtimeSource);
    return pyodide;
}

/** Файлы рабочего каталога без скрытых и служебных: путь и отметка изменения. */
function scan({ FS }: Pyodide, dir = ''): Map<string, string> {
    const found = new Map<string, string>();
    for (const name of FS.readdir(`${HOME}/${dir}`)) {
        if (name.startsWith('.') || name === '__pycache__') continue;
        const path = dir + name;
        const { mode, size, mtime } = FS.stat(`${HOME}/${path}`);
        if (FS.isDir(mode))
            for (const entry of scan({ FS } as Pyodide, `${path}/`)) found.set(...entry);
        else found.set(path, `${size}:${mtime.getTime()}`);
    }
    return found;
}

/** Версии файлов панели, уже записанные в каталог. */
const written = new Map<string, string>();

async function run(pyodide: Pyodide, { source, count, files }: ToWorker) {
    const { FS } = pyodide;
    const names = new Set(files.map(({ path }) => path));
    for (const path of scan(pyodide).keys()) if (!names.has(path)) FS.unlink(`${HOME}/${path}`);
    for (const { path, version, blob } of files) {
        if (written.get(path) === version) continue;
        FS.mkdirTree(`${HOME}/${path}`.replace(/\/[^/]*$/, ''));
        FS.writeFile(`${HOME}/${path}`, new Uint8Array(await blob.arrayBuffer()));
        written.set(path, version);
    }
    const before = scan(pyodide);
    const cell = replacePip(source);
    parts = cell.parts;
    const pip = cell.code.includes('await pip_install(') ? '\nimport micropip' : '';
    await loadImports(pyodide, parts[0] + pip);
    await pyodide.globals.get('run_cell')(cell.code, count);
    const after = scan(pyodide);
    return {
        changed: [...after]
            .filter(([path, stamp]) => before.get(path) !== stamp)
            .map(([path]) => ({ path, blob: new Blob([FS.readFile(`${HOME}/${path}`)]) })),
        removed: [...before.keys()].filter((path) => !after.has(path)),
    };
}

const loading = start();
loading.then(
    () => send({ type: 'ready' }),
    (error: unknown) => send({ type: 'failed', message: String(error) }),
);

self.addEventListener('message', async ({ data }: MessageEvent<ToWorker>) => {
    try {
        send({ type: 'done', ...(await run(await loading, data)) });
    } catch (error) {
        // сбой загрузки пакета или самого Pyodide: исключения кода ячейки обработал runtime.py
        send({ type: 'failed', message: String(error) });
    }
});
