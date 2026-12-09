import type { Transport } from '@cdd-team/http-client';
import { fetchTracked, readTracked } from '@stores/connection';

const sameOrigin = (init: RequestInit): RequestInit => {
    const headers = new Headers(init.headers);
    headers.set('X-CSRF', '1');
    return { ...init, headers, credentials: 'same-origin' };
};

/**
 * Транспорт общего клиента к BFF своего origin: `X-CSRF: 1`, cookie сессии
 * (`credentials: 'same-origin'`) и учёт соединения через `fetchTracked`; `signal` из `init`
 * отменяет fetch. Ответ не разбирает.
 * @param path путь BFF с query
 * @param init запрос от общего клиента
 * @returns ответ BFF как есть
 */
export const browserTransport: Transport = (path, init) => fetchTracked(path, sameOrigin(init));

/**
 * Как браузерный транспорт, но читатель сам потребляет тело ответа.
 * @param path путь BFF
 * @param init параметры запроса
 * @param read чтение ответа
 */
export const readFromBff = <T>(
    path: string,
    init: RequestInit,
    read: (res: Response) => Promise<T>,
) => readTracked(path, sameOrigin(init), read);
