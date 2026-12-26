/** Файл рабочего каталога; по `version` воркер понимает, что файл изменился. */
export interface PythonFile {
    path: string;
    version: string;
    blob: Blob;
}

/** Что ячейка сделала с файлами. */
export interface FileChanges {
    changed: { path: string; blob: Blob }[];
    removed: string[];
}

/** Вывод ячейки в формате nbformat. */
export type Output = Record<string, unknown>;

/** Запуск ячейки в воркере. */
export interface ToWorker {
    source: string;
    count: number;
    files: PythonFile[];
}

/** Сообщения воркера. */
export type FromWorker =
    | { type: 'ready' }
    | { type: 'output'; output: Output }
    | ({ type: 'done' } & FileChanges)
    | { type: 'failed'; message: string };

/** Интерпретатор одного окружения. */
export interface Python {
    /** Интерпретатор загружен; отказ — загрузить не удалось. */
    ready: Promise<void>;
    /** Выполняет одну ячейку; вывод приходит по мере появления. */
    run(cell: ToWorker, onOutput: (output: Output) => void): Promise<FileChanges>;
    /** Завершает интерпретатор; незаконченный `run` остаётся без ответа. */
    stop(): void;
}

/**
 * Заменяет строки `!pip install …` и `%pip install …` вызовом `pip_install` из `runtime.py`.
 * @param source код ячейки
 * @returns код для запуска и его части между установками без отступа: импорты части загружаются только
 * после установки перед ней, иначе Pyodide раньше времени поставит свою версию пакета
 */
export function replacePip(source: string): { code: string; parts: string[] } {
    // shortcut: такая же строка внутри многострочного литерала тоже заменится; мешает — разбирать токены
    let part = 0;
    const code = source.replace(
        /^([ \t]*)[!%]pip[ \t]+install\b(.*)$/gm,
        (_line, indent: string, args: string) =>
            `${indent}await pip_install(${JSON.stringify(args.trim())}${indent ? '' : `, ${++part}`})`,
    );
    return { code, parts: code.split(/^await pip_install\(.*\)$/m) };
}

/** Запускает Pyodide в отдельном потоке: долгий код не блокирует страницу. */
export function startPython(): Python {
    const worker = new Worker(new URL('./python.worker.ts', import.meta.url), { type: 'module' });
    const ready = Promise.withResolvers<void>();
    // об отказе загрузки узнаёт и тот, кто не ждёт ready
    ready.promise.catch(() => undefined);
    let onOutput: ((output: Output) => void) | undefined;
    let running: PromiseWithResolvers<FileChanges> | undefined;
    const fail = (message: string) => {
        ready.reject(new Error(message));
        running?.reject(new Error(message));
    };
    worker.addEventListener('message', ({ data }: MessageEvent<FromWorker>) => {
        if (data.type === 'ready') ready.resolve();
        else if (data.type === 'output') onOutput?.(data.output);
        else if (data.type === 'done') running?.resolve(data);
        else fail(data.message);
    });
    worker.addEventListener('error', (event) => fail(event.message || 'Python не загрузился'));
    return {
        ready: ready.promise,
        run(cell, listener) {
            onOutput = listener;
            running = Promise.withResolvers();
            // oxlint-disable-next-line unicorn/require-post-message-target-origin -- у воркера нет targetOrigin
            worker.postMessage(cell);
            return running.promise;
        },
        stop: () => worker.terminate(),
    };
}
