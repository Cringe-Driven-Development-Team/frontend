import { useEffect, useRef, useState } from '@cdd-team/react';

import { api, isBffError, type Output } from '@api/bff';
import { Button } from '@components/Button/Button';
import { Logo } from '@components/Logo/Logo';
import { Space } from '@components/Space/Space';
import { hideSnackbar, showSnackbar } from '@stores/snackbar';
import styles from './ConsentPage.module.css';

type Consent = Output<'/api/mcp/consent/preview'>;
type State = Consent | 'loading' | 'gone' | 'foreign' | 'error';

const PROBLEMS = {
    gone: {
        title: 'Запрос больше не действует',
        text: 'Он истёк, уже завершён или заменён новым. Начните подключение в приложении заново',
    },
    foreign: {
        title: 'Запрос открыт в другом аккаунте',
        text: 'Войдите в тот аккаунт или начните подключение в приложении заново',
    },
    error: {
        title: 'Не удалось загрузить запрос',
        text: null,
    },
};

/** Отказ, после которого этот запрос уже не решить; прочие сбои можно повторить. */
function refusal(error: unknown): 'gone' | 'foreign' | undefined {
    if (!isBffError(error)) return undefined;
    if (error.code === 'NOT_FOUND') return 'gone';
    return error.code === 'FORBIDDEN' ? 'foreign' : undefined;
}

/**
 * Согласие на доступ внешнего MCP-клиента к блокнотам аккаунта. Запрос привязан к браузеру cookie
 * BFF; после решения страница уходит на проверенный callback клиента.
 */
export function ConsentPage() {
    const [state, setState] = useState<State>('loading');
    const [attempt, setAttempt] = useState(0);
    const [sending, setSending] = useState<'approve' | 'deny' | null>(null);
    const [life] = useState({ alive: true });
    const busyRef = useRef(false);
    const card = useRef<HTMLDivElement>(null);

    useEffect(
        () => () => {
            life.alive = false;
            hideSnackbar();
        },
        [life],
    );

    useEffect(() => {
        const controller = new AbortController();
        api('POST', '/api/mcp/consent/preview', { init: { signal: controller.signal } }).then(
            setState,
            (error: unknown) => {
                if (!controller.signal.aborted) setState(refusal(error) ?? 'error');
            },
        );
        return () => controller.abort();
    }, [attempt]);

    const retry = () => {
        setState('loading');
        setAttempt((current) => current + 1);
    };

    const decide = async (id: string, approve: boolean) => {
        // второй клик приходит раньше, чем кнопка станет недоступной
        if (busyRef.current) return;
        busyRef.current = true;
        setSending(approve ? 'approve' : 'deny');
        hideSnackbar();
        try {
            const { redirect_uri } = await api('POST', '/api/mcp/consent/decision', {
                contentType: 'application/json',
                body: { id, approve },
            });
            // кнопки остаются недоступными, пока браузер не ушёл со страницы
            window.location.assign(redirect_uri);
        } catch (error) {
            busyRef.current = false;
            if (!life.alive) return;
            setSending(null);
            const refused = refusal(error);
            if (refused) {
                setState(refused);
                return;
            }
            showSnackbar('Не удалось отправить ответ', {
                label: approve ? 'Разрешить доступ' : 'Отказать в доступе',
                onClick: () => void decide(id, approve),
            });
        }
    };

    const problem = typeof state === 'string' && state !== 'loading' ? PROBLEMS[state] : null;

    return (
        <div className={styles.page}>
            <Space key="space" anchor={card} edge="below" />
            <Logo key="logo" />
            <div key="card" ref={card} className={styles.card} aria-busy={state === 'loading'}>
                {state === 'loading' && (
                    <p key="loading" className={styles.text}>
                        Загружаем запрос…
                    </p>
                )}
                {problem && (
                    <>
                        <h1 key="title" className={styles.title}>
                            {problem.title}
                        </h1>
                        {problem.text && (
                            <p key="text" className={styles.text}>
                                {problem.text}
                            </p>
                        )}
                        {state === 'error' && (
                            <div key="actions" className={styles.actions}>
                                <Button variant="secondary" onClick={retry}>
                                    Повторить
                                </Button>
                            </div>
                        )}
                    </>
                )}
                {typeof state === 'object' && (
                    <>
                        <h1 key="title" className={styles.title}>
                            Разрешить {state.client_name} работать со всеми доступными вам
                            блокнотами?
                        </h1>
                        <p key="text" className={styles.text}>
                            {state.client_name} сможет читать блокноты. Там, где у вас есть право на
                            изменения, приложение сможет редактировать ячейки и запускать код
                        </p>
                        <div key="actions" className={styles.actions}>
                            <Button
                                key="deny"
                                variant="secondary"
                                loading={sending === 'deny'}
                                disabled={sending === 'approve'}
                                onClick={() => void decide(state.id, false)}
                            >
                                Отказать
                            </Button>
                            <Button
                                key="approve"
                                loading={sending === 'approve'}
                                disabled={sending === 'deny'}
                                onClick={() => void decide(state.id, true)}
                            >
                                Разрешить
                            </Button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
