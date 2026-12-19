import type { NotebookExportFormat } from '@cdd/schemas/validate';

import { errorBody, ApiError, toApiError } from './errors.ts';
import { GoError } from './go/errors.ts';
import { filesFetch, filesJson } from './go/files.ts';
import { workspaceFetch } from './go/request.ts';
import { workspaceDoneResponse } from './go/responses.ts';
import { logApiError, type Server } from './log.ts';
import { createSession, type Session } from './session/session.ts';

/** Путь скачивания файла окружения. */
export const DOWNLOAD_PATH = '/api/runtime-sessions/:id/files/downloads/:transferId';

const route = new URLPattern({ pathname: DOWNLOAD_PATH });
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Заголовки ответа Go, которые видит браузер. */
const PASSED = [
    'Content-Type',
    'Content-Disposition',
    'Content-Digest',
    'Content-Range',
    'Content-Length',
    'Accept-Ranges',
    'ETag',
    'X-Content-Type-Options',
];

function downloadResponse(res: Response, headers: Headers): Response {
    for (const name of PASSED) {
        const value = res.headers.get(name);
        if (value) headers.set(name, value);
    }
    return new Response(res.body, { status: res.status, headers });
}

/**
 * Поток сохранённого снимка Workspace с серверным именем файла.
 * @param session сессия запроса
 * @param id блокнот
 * @param format формат снимка
 * @param signal отмена запроса при отключении клиента
 */
export async function exportNotebook(
    session: Session,
    id: number,
    format: NotebookExportFormat,
    signal: AbortSignal,
): Promise<Response> {
    const res = await session.call(({ headers: auth }) => {
        const headers = new Headers(auth);
        headers.set('Accept-Encoding', 'identity');
        return workspaceFetch(
            `/notebooks/${id}/export?format=${format}`,
            { method: 'GET', headers, signal },
            null,
        );
    });
    if (res.status !== 200) {
        await filesJson(res, workspaceDoneResponse);
        throw new GoError('unexpected', 'Экспорт блокнота: ответ Go не по контракту');
    }
    const contentType = format === 'pdf' ? 'application/pdf' : 'application/x-ipynb+json';
    if (
        !res.body ||
        !res.headers.get('Content-Disposition') ||
        res.headers.get('Content-Type') !== contentType
    ) {
        await res.body?.cancel();
        throw new GoError('unexpected', 'Экспорт блокнота: Go не вернул файл');
    }
    return downloadResponse(res, new Headers({ 'Cache-Control': 'private, no-store' }));
}

/**
 * Скачивание файла окружения штатным загрузчиком браузера. `X-CSRF` он поставить не может: чужой
 * сайт отсекает `Sec-Fetch-Site`. Тело Go отдаётся потоком как есть: `Response` с `type: 'direct'`
 * читал бы файл без учёта скорости получателя.
 * @param req запрос браузера
 * @param server сервер, принявший запрос
 * @returns поток файла или JSON с ошибкой
 */
export async function downloadFile(
    req: Request,
    server: Pick<Server, 'timeout'>,
): Promise<Response> {
    const headers = new Headers({ 'Cache-Control': 'private, no-store' });
    let session: Session | undefined;
    try {
        const params = route.exec(req.url)?.pathname.groups;
        const { id, transferId } = params ?? {};
        if (
            req.method !== 'GET' ||
            !id ||
            !transferId ||
            !UUID.test(id) ||
            !UUID.test(transferId)
        ) {
            throw new ApiError(404, 'Нет такого метода API');
        }
        const site = req.headers.get('Sec-Fetch-Site');
        if (site !== null && site !== 'same-origin' && site !== 'none') {
            throw new ApiError(403, 'CSRF', { appCode: 'csrf_invalid' });
        }
        session = await createSession(req);
        headers.set('X-Request-ID', session.requestId);
        // простой и обрыв ограничивает Go: 60 с без движения
        server.timeout(req, 0);
        const asked = new Headers({ 'Accept-Encoding': 'identity' });
        for (const name of ['Range', 'If-Range']) {
            const value = req.headers.get(name);
            if (value) asked.set(name, value);
        }
        const res = await filesFetch(
            session,
            id,
            `transfers/${transferId}/download`,
            { method: 'GET', headers: asked, signal: req.signal },
            null,
        );
        session.setCookies(headers);
        if (![200, 206, 416].includes(res.status)) {
            await filesJson(res, workspaceDoneResponse);
            throw new GoError('unexpected', 'Скачивание: ответ Go не по контракту');
        }
        return downloadResponse(res, headers);
    } catch (e) {
        const error = toApiError(e);
        logApiError(req, error);
        session?.setCookies(headers);
        headers.set('Content-Type', 'application/json');
        return new Response(JSON.stringify(errorBody(error)), { status: error.status, headers });
    }
}
