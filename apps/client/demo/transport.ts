import type { Transport } from '@cdd-team/http-client';
import { showToast } from '@stores/toast';
import { createMock } from './mock';
import { startPython } from './python';

// обращение к запрещённому в браузере localStorage бросает ошибку: её ждёт мок, а не загрузка страницы
const storage = {
    getItem: (key: string) => localStorage.getItem(key),
    setItem: (key: string, value: string) => localStorage.setItem(key, value),
};
const mock = createMock(startPython, storage, () =>
    showToast('В браузере закончилось место: часть данных пропадёт после обновления', 'info'),
);
window.addEventListener('storage', ({ key }) => mock.reload(key));
/** Задержка ответа: без неё не видны состояния загрузки. */
const LATENCY_MS = 150;

/**
 * Замена `src/api/transport.ts` в демо-сборке: отвечает мок, запросов в сеть нет.
 * @param path путь BFF с query
 * @param init запрос от общего клиента
 */
export const browserTransport: Transport = async (path, init) => {
    init.signal?.throwIfAborted();
    await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
    const response = await mock.handle(path, init);
    init.signal?.throwIfAborted();
    return response;
};

// файл окружения клиент скачивает ссылкой на BFF, а не запросом: отдаём его из памяти
document.addEventListener('click', (event) => {
    const link = event.target;
    if (!(link instanceof HTMLAnchorElement)) return;
    const id = /\/files\/downloads\/([^/]+)$/.exec(link.pathname)?.[1];
    if (!id) return;
    const blob = mock.download(id);
    if (!blob) return event.preventDefault();
    const url = URL.createObjectURL(blob);
    link.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
});
