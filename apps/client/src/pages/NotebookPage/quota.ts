import { useEffect, useState } from '@cdd-team/react';

import { api } from '@api/bff';
import { sessionActive, useRuntimeStore } from '@stores/runtime';
import { useSessionStore } from '@stores/session';
import type { RuntimeSession } from '@cdd/schemas/types';
import { quotaSignal } from './status';

/** Прочитанная квота: остаток на момент `at` (мс) и дата обновления периода. */
export type Quota = { remaining: number; at: number; renew: string };

/**
 * Остаток квоты сейчас: пока окружение учитывается, он уменьшается от момента чтения.
 * @param quota прочитанная квота
 * @param counting окружение запущено и расходует часы
 * @param now текущее время, мс
 * @returns секунды, не меньше нуля
 */
export function remainingAt(quota: Quota, counting: boolean, now: number): number {
    const elapsed = counting ? Math.max(0, now - quota.at) / 1000 : 0;
    return Math.max(0, Math.round(quota.remaining - elapsed));
}

/**
 * Квота исполнения открытого блокнота. Читается при открытии, когда своё окружение стало
 * учитываться, когда оно завершилось, когда сервер сообщил об исчерпании и при возврате на
 * вкладку. Прочитанная до сообщения об исчерпании квота сбрасывается: баннер верит серверу,
 * пока новое чтение не покажет остаток. Ошибка чтения — `null`:
 * предупреждения нет, запуск решает сервер. Отсчёт между чтениями — {@link useRemaining}.
 * @param notebookId открытый для правки блокнот; без него квота не читается
 */
export function useQuota(notebookId: number | undefined): Quota | null {
    const user = useSessionStore((state) => state.user);
    const own = useRuntimeStore((state) =>
        state.session?.notebook_id === notebookId ? state.session : null,
    );
    const counting = counts(own);
    const ended = !sessionActive(own);
    const exhausted = useRuntimeStore(quotaSignal);
    const [state, setState] = useState<{ id: number | undefined; quota: Quota | null } | null>(
        null,
    );
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (notebookId === undefined || !user) return;
        if (exhausted) setState(null);
        const controller = new AbortController();
        const apply = (quota: Quota | null) => {
            if (!controller.signal.aborted) setState({ id: notebookId, quota });
        };
        api('GET', '/api/billing/usage', { init: { signal: controller.signal } }).then(
            (usage) =>
                apply({
                    remaining: usage.remaining_seconds,
                    at: Date.now(),
                    renew: usage.period_end,
                }),
            () => apply(null),
        );
        return () => controller.abort();
    }, [notebookId, user, counting, ended, exhausted, attempt]);

    useEffect(() => {
        const reread = () => {
            if (document.visibilityState === 'visible') setAttempt((current) => current + 1);
        };
        document.addEventListener('visibilitychange', reread);
        return () => document.removeEventListener('visibilitychange', reread);
    }, []);

    return state && state.id === notebookId ? state.quota : null;
}

/** Окружение запущено и расходует часы. */
const counts = (session: RuntimeSession | null): boolean =>
    session?.state === 'READY' || session?.state === 'RECONNECTING';

/**
 * Остаток квоты сейчас; пока окружение расходует часы — тик раз в секунду. Вызывается в баннере,
 * а не в странице: тик перерисовывает только баннер.
 * @param quota прочитанная квота
 * @param session своя сессия окружения
 * @returns секунды или `null` — квота не прочитана
 */
export function useRemaining(quota: Quota | null, session: RuntimeSession | null): number | null {
    const counting = counts(session);
    const [now, setNow] = useState(0);

    useEffect(() => {
        if (!counting) return;
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [counting]);

    return quota && remainingAt(quota, counting, now);
}
