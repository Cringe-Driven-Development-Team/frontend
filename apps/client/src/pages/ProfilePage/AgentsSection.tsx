import { useEffect, useState } from '@cdd-team/react';

import { api, isBffError, type Output } from '@api/bff';
import { clsx } from '@cdd-team/clsx';
import { Button } from '@components/Button/Button';
import { hideSnackbar, showSnackbar } from '@stores/snackbar';
import { showToast } from '@stores/toast';
import styles from './ProfilePage.module.css';

type Grant = Output<'/api/mcp/grants'>[number];

const expiry = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' });

/**
 * Дата истечения «22 января 2027» по местному времени.
 * @param iso дата и время ISO 8601
 */
const expiryDate = (iso: string): string => {
    const date = new Date(iso);
    return `${expiry.format(date)} ${date.getFullYear()}`;
};

/** Раздел «Доступ внешних приложений»: действующие подключения внешних MCP-клиентов и их отзыв. */
export function AgentsSection() {
    const [grants, setGrants] = useState<Grant[] | 'loading' | 'error'>('loading');
    const [attempt, setAttempt] = useState(0);
    const [revoking, setRevoking] = useState<number[]>([]);
    const [snackbarId, setSnackbarId] = useState(0);
    const [life] = useState({ alive: true });

    useEffect(
        () => () => {
            life.alive = false;
        },
        [life],
    );

    useEffect(() => () => hideSnackbar(snackbarId), [snackbarId]);

    useEffect(() => {
        const controller = new AbortController();
        api('GET', '/api/mcp/grants', { init: { signal: controller.signal } }).then(
            setGrants,
            () => {
                if (!controller.signal.aborted) setGrants('error');
            },
        );
        return () => controller.abort();
    }, [attempt]);

    const retry = () => {
        setGrants('loading');
        setAttempt((current) => current + 1);
    };

    const revoke = async (id: number) => {
        setRevoking((current) => [...current, id]);
        hideSnackbar(snackbarId);
        try {
            await api('POST', '/api/mcp/grants/revoke', {
                contentType: 'application/json',
                body: { id },
            });
            showToast('Доступ отозван');
        } catch (error) {
            if (!life.alive) return;
            // подключение уже отозвано или истекло: строка тоже уходит
            if (!isBffError(error) || error.code !== 'NOT_FOUND') {
                setRevoking((current) => current.filter((item) => item !== id));
                setSnackbarId(
                    showSnackbar('Не удалось отозвать доступ', {
                        label: 'Повторить',
                        onClick: () => void revoke(id),
                    }),
                );
                return;
            }
        }
        if (!life.alive) return;
        setRevoking((current) => current.filter((item) => item !== id));
        setGrants((current) =>
            Array.isArray(current) ? current.filter((grant) => grant.id !== id) : current,
        );
    };

    return (
        <section className={styles.section} aria-labelledby="profile-agents">
            <h2 key="title" id="profile-agents" className={styles.sectionTitle}>
                Доступ внешних приложений
            </h2>
            {grants === 'loading' && (
                <span
                    key="skeleton"
                    className={clsx(styles.bar, styles.barMeter)}
                    aria-hidden="true"
                />
            )}
            {grants === 'error' && (
                <p key="error" className={styles.planError}>
                    Не удалось загрузить подключения
                </p>
            )}
            {grants === 'error' && (
                <Button key="retry" variant="secondary" onClick={retry}>
                    Повторить
                </Button>
            )}
            {Array.isArray(grants) && grants.length === 0 && (
                <p key="empty" className={styles.authenticatorStatus}>
                    Нет подключённых приложений
                </p>
            )}
            {Array.isArray(grants) && grants.length > 0 && (
                <ul key="list" className={styles.agents}>
                    {grants.map((grant) => (
                        <li key={`${grant.id}`} className={styles.authenticator}>
                            <div key="text" className={styles.authenticatorText}>
                                <p key="name" className={styles.authenticatorName}>
                                    {grant.client_name}
                                </p>
                                <p key="expiry" className={styles.authenticatorStatus}>
                                    Действует до {expiryDate(grant.expires_at)}
                                </p>
                            </div>
                            <Button
                                key="revoke"
                                variant="secondary"
                                className={styles.authenticatorAction}
                                loading={revoking.includes(grant.id)}
                                onClick={() => void revoke(grant.id)}
                            >
                                Отозвать доступ
                            </Button>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
