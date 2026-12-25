import { useEffect, useState } from '@cdd-team/react';

import { api } from '@api/bff';
import { clsx } from '@cdd-team/clsx';
import { Button } from '@components/Button/Button';
import { Icon } from '@components/Icon/Icon';
import { duration, sessionStart, STOP_LABEL } from '@modules/billing/format';
import { Link } from '@cdd-team/router';
import { back, forward, pushPage, range, sessionLink, type Pager } from './pager';
import styles from './BillingPage.module.css';

/**
 * Страница истории сессий.
 * @param cursor курсор из `next_cursor`; без него — первая страница
 */
const loadPage = (cursor?: string) =>
    api('GET', '/api/billing/usage/sessions', { params: { query: cursor ? { cursor } : {} } });

/** «История запусков окружения»: от новых к старым, по страницам «Назад / Далее». */
export function SessionsSection() {
    const [pager, setPager] = useState<Pager | null>(null);
    const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading');

    const load = (current: Pager | null) => {
        setStatus('loading');
        const cursor = current?.pages.at(-1)?.next_cursor ?? undefined;
        loadPage(cursor).then(
            (page) => {
                setPager(pushPage(current, page));
                setStatus('ready');
            },
            () => setStatus('error'),
        );
    };

    useEffect(() => load(null), []);

    const next = () => {
        if (!pager) return;
        const moved = forward(pager);
        if (moved === 'load') load(pager);
        else setPager(moved);
    };

    const page = pager?.pages[pager.index];
    const single = !!pager && pager.pages.length === 1 && !page?.next_cursor;

    return (
        <section className={styles.section} aria-labelledby="billing-sessions">
            <h2 key="title" id="billing-sessions" className={styles.sectionTitle}>
                История запусков окружения
            </h2>
            {!pager && status === 'loading' && (
                <div key="skeleton" className={styles.sections} aria-hidden="true">
                    {[1, 2, 3, 4, 5].map((i) => (
                        <span key={i} className={clsx(styles.skeleton, styles.skeletonText)} />
                    ))}
                </div>
            )}
            {page && page.total === 0 && (
                <p key="empty" className={styles.caption}>
                    Запусков пока нет. Запустите окружение в любом блокноте, и здесь появятся время
                    начала и длительность его работы
                </p>
            )}
            {page && page.items.length > 0 && (
                <table key="table" className={styles.table} aria-labelledby="billing-sessions">
                    <thead key="head">
                        <tr>
                            <th key="start" scope="col" className={styles.start}>
                                Начало
                            </th>
                            <th key="notebook" scope="col">
                                Блокнот
                            </th>
                            <th key="duration" scope="col" className={styles.duration}>
                                Длительность
                            </th>
                            <th key="stop" scope="col" className={styles.stop}>
                                Завершение
                            </th>
                        </tr>
                    </thead>
                    <tbody key="body">
                        {page.items.map((session) => {
                            const stop = session.stop_category && STOP_LABEL[session.stop_category];
                            const id = sessionLink(session);
                            return (
                                <tr
                                    key={session.session_id}
                                    className={clsx(stop && stop.error && styles.failed)}
                                >
                                    <td key="start" className={styles.start}>
                                        {sessionStart(session.started_at)}
                                    </td>
                                    <td key="notebook" className={styles.notebook}>
                                        {id === null ? (
                                            session.notebook_title
                                        ) : (
                                            <Link
                                                to="/notebooks/$notebookId"
                                                params={{ notebookId: String(id) }}
                                            >
                                                {session.notebook_title}
                                            </Link>
                                        )}
                                    </td>
                                    <td key="duration" className={styles.duration}>
                                        {duration(session.duration_seconds)}
                                    </td>
                                    <td key="stop" className={styles.stop}>
                                        {stop ? stop.text : 'Идёт'}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}
            {status === 'error' && (
                <div key="error" className={styles.sessionsError} role="alert">
                    <p key="text">Не удалось загрузить историю запусков</p>
                    <Button variant="secondary" onClick={() => load(pager)}>
                        Повторить
                    </Button>
                </div>
            )}
            {pager && page && page.items.length > 0 && !single && (
                <div key="pagination" className={styles.pagination}>
                    <p key="range" className={styles.caption}>
                        {range(pager)}
                    </p>
                    <div key="buttons" className={styles.pageButtons}>
                        <button
                            key="back"
                            type="button"
                            className={styles.pageButton}
                            disabled={pager.index === 0 || status === 'loading'}
                            onClick={() => setPager(back(pager))}
                        >
                            <Icon key="icon" name="back" />
                            Назад
                        </button>
                        <button
                            key="next"
                            type="button"
                            className={styles.pageButton}
                            disabled={forward(pager) === pager || status === 'loading'}
                            onClick={next}
                        >
                            Далее
                            <Icon key="icon" name="back" className={styles.forward} />
                        </button>
                    </div>
                </div>
            )}
        </section>
    );
}
