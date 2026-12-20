import { useEffect, useState } from '@cdd-team/react';

import { api } from '@api/bff';
import { sessionActive, useRuntimeStore } from '@stores/runtime';
import { useSessionStore } from '@stores/session';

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
 * Остаток квоты исполнения в открытом блокноте. Читается при открытии, когда своё окружение
 * стало учитываться, когда оно завершилось и при возврате на вкладку; между чтениями считается
 * локально. Ошибка чтения — `null`: предупреждения нет, запуск решает сервер.
 * @param notebookId открытый для правки блокнот; без него квота не читается
 * @returns остаток в секундах и дата обновления или `null`
 */
export function useQuota(
    notebookId: number | undefined,
): { remaining: number; renew: string } | null {
    const user = useSessionStore((state) => state.user);
    const own = useRuntimeStore((state) =>
        state.session?.notebook_id === notebookId ? state.session : null,
    );
    const counting = own?.state === 'READY' || own?.state === 'RECONNECTING';
    const ended = !sessionActive(own);
    const [state, setState] = useState<{ id: number | undefined; quota: Quota | null } | null>(
        null,
    );
    const [attempt, setAttempt] = useState(0);
    // 0 до первого тика: остаток считается от момента чтения, не раньше
    const [now, setNow] = useState(0);

    useEffect(() => {
        if (notebookId === undefined || !user) return;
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
    }, [notebookId, user, counting, ended, attempt]);

    useEffect(() => {
        const reread = () => {
            if (document.visibilityState === 'visible') setAttempt((current) => current + 1);
        };
        document.addEventListener('visibilitychange', reread);
        return () => document.removeEventListener('visibilitychange', reread);
    }, []);

    useEffect(() => {
        if (!counting) return;
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [counting]);

    const quota = state && state.id === notebookId ? state.quota : null;
    return quota && { remaining: remainingAt(quota, counting, now), renew: quota.renew };
}
