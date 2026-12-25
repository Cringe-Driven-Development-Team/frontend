import type { BillingUsageSession, BillingUsageSessionsPage } from '@cdd/schemas/types';
import { plural } from '@utils/plural';

/** Загруженные страницы истории и открытая; курсор вперёд — только у последней. */
export type Pager = { pages: BillingUsageSessionsPage[]; index: number };

/**
 * Добавить загруженную страницу и открыть её.
 * @param pager прежнее состояние; `null` — первая страница
 * @param page ответ сервера
 */
export function pushPage(pager: Pager | null, page: BillingUsageSessionsPage): Pager {
    const pages = [...(pager?.pages ?? []), page];
    return { pages, index: pages.length - 1 };
}

/**
 * Предыдущая страница — из памяти, без запроса.
 * @param pager состояние истории
 */
export function back(pager: Pager): Pager {
    return pager.index > 0 ? { ...pager, index: pager.index - 1 } : pager;
}

/**
 * Следующая страница: из памяти, `'load'` — нужен запрос по `next_cursor`, иначе без изменений.
 * @param pager состояние истории
 */
export function forward(pager: Pager): Pager | 'load' {
    if (pager.index < pager.pages.length - 1) return { ...pager, index: pager.index + 1 };
    return pager.pages[pager.index]!.next_cursor ? 'load' : pager;
}

/**
 * Подпись «7–12 из 35 запусков» открытой страницы.
 * @param pager состояние истории
 */
export function range(pager: Pager): string {
    const page = pager.pages[pager.index]!;
    const from = pager.pages.slice(0, pager.index).reduce((sum, p) => sum + p.items.length, 0);
    return `${from + 1}–${from + page.items.length} из ${plural(page.total, 'запуска', 'запусков', 'запусков')}`;
}

/**
 * ID блокнота для ссылки; `null` — владелец блокнот открыть уже не может.
 * @param session строка истории
 */
export const sessionLink = (session: BillingUsageSession): number | null =>
    session.notebook_accessible ? session.notebook_id : null;
