import { publicGo } from './go/api.ts';
import { GoError } from './go/errors.ts';
import { HTML_HEADERS, UNAVAILABLE_HTML } from './html.ts';
import { PAGES } from './pages.ts';
import { consentCookie } from './session/cookies.ts';
import { getRequestId } from './session/session.ts';

/** Страница 400: параметры OAuth не приняты. На `redirect_uri` не ведём — он не проверен. */
const INVALID_HTML =
    '<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Cellestial</title></head>' +
    '<body><p>Запрос на подключение неверный. Начните подключение в приложении заново</p></body></html>';

/**
 * `GET /oauth/authorize`: создаёт запрос согласия в Workspace, привязывает его к браузеру cookie и
 * ведёт на страницу согласия. Сессия не нужна: гостя на вход отправит страница.
 * @param req запрос браузера с параметрами OAuth
 * @returns `302` на согласие, 400 на неверные параметры или 503
 */
export async function authorize(req: Request): Promise<Response> {
    const requestId = getRequestId(req);
    const headers = new Headers({ ...HTML_HEADERS, 'X-Request-ID': requestId });
    const { searchParams } = new URL(req.url);
    const query = Object.fromEntries(
        [...new Set(searchParams.keys())].map((key) => [key, searchParams.getAll(key)]),
    );
    try {
        const { id } = await publicGo.beginMcpConsent(query, requestId);
        headers.set('Set-Cookie', consentCookie(id));
        headers.set('Location', `/${PAGES.consent}`);
        return new Response(null, { status: 302, headers });
    } catch (err) {
        if (!(err instanceof GoError)) throw err;
        return err.status === 400
            ? new Response(INVALID_HTML, { status: 400, headers })
            : new Response(UNAVAILABLE_HTML, { status: 503, headers });
    }
}
