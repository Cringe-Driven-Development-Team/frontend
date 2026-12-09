import { create } from '@cdd-team/zustand';
import { showToast } from '@stores/toast';

interface ConnectionState {
    /** Запрос к BFF не получил ответа или браузер сообщил об отсутствии сети */
    lost: boolean;
}

/** Стор соединения. `navigator.onLine` — подсказка: снимает предупреждение только ответ BFF. */
export const useConnectionStore = create<ConnectionState>()(() => ({
    lost: navigator.onLine === false,
}));

const setLost = (lost: boolean): void => useConnectionStore.setState({ lost });

/** Снимает потерю соединения; тост — только на переходе от потери к полученному ответу BFF */
const confirmConnection = (): void => {
    if (useConnectionStore.getState().lost) showToast('Соединение восстановлено');
    setLost(false);
};

/**
 * Запрос отменён через `AbortSignal`: это не потеря соединения.
 * @param error пойманная ошибка
 */
export function isAbort(error: unknown): boolean {
    return error instanceof DOMException && error.name === 'AbortError';
}

/**
 * Учитывает результат получения и чтения HTTP-ответа при определении доступности BFF.
 * @param request запрос вместе с чтением тела
 */
export async function trackConnection<T>(request: () => Promise<T>): Promise<T> {
    try {
        const result = await request();
        confirmConnection();
        return result;
    } catch (error) {
        // отмена запроса — не потеря соединения
        if (!isAbort(error)) setLost(true);
        throw error;
    }
}

/** Подписывается на сигналы браузера: `online` лишь запускает проверку доступности BFF. */
export function watchConnection(): void {
    window.addEventListener('offline', () => setLost(true));
    window.addEventListener('online', () => {
        trackConnection(async () => {
            const response = await fetch('/robots.txt', { cache: 'no-store' });
            await response.arrayBuffer();
        }).catch(() => undefined);
    });
}
