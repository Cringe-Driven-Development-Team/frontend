import { clsx } from '@cdd-team/clsx';
import styles from './BillingPage.module.css';

/** Загрузка страницы тарифа: скелетоны карточки, графика и истории. */
export function BillingSkeleton() {
    return (
        <div className={styles.sections} aria-hidden="true">
            <section key="plan" className={styles.section}>
                <span key="name" className={clsx(styles.skeleton, styles.skeletonName)} />
                <span key="line" className={clsx(styles.skeleton, styles.skeletonLine)} />
                <span key="hours" className={clsx(styles.skeleton, styles.skeletonRow)} />
                <span key="files" className={clsx(styles.skeleton, styles.skeletonRow)} />
            </section>
            <section key="chart" className={styles.section}>
                <h2 key="title" className={styles.sectionTitle}>
                    Часы по дням
                </h2>
                <span key="bars" className={clsx(styles.skeleton, styles.skeletonChart)} />
            </section>
            <section key="sessions" className={styles.section}>
                <h2 key="title" className={styles.sectionTitle}>
                    История запусков окружения
                </h2>
                {[1, 2, 3, 4, 5].map((i) => (
                    <span key={i} className={clsx(styles.skeleton, styles.skeletonText)} />
                ))}
            </section>
        </div>
    );
}
