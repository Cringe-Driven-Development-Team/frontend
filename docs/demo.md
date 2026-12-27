# Демо на GitHub Pages

Клиент Cellestial с моковыми данными открыт по двум адресам:

- https://cellestial-app.github.io/
- https://cringe-driven-development-team.github.io/frontend/

Работает без BFF, Go и `cellestial.ru`, поэтому остаётся доступным после отключения серверов.

Код страниц тот же, что в обычной сборке. `apps/client/vite.config.demo.ts` заменяет
`src/api/transport.ts` на `demo/transport.ts`: вместо сети отвечает `demo/mock.ts`. Обработчики мока
типизированы картой `BffPaths`, поэтому новый или изменённый маршрут BFF без правки мока не проходит
`bun run check`. В обычную сборку мок не попадает.

## Презентация с защиты

[Открыть презентацию](https://cellestial-app.github.io/presentation) · [Перейти к видео на шестом слайде](https://cellestial-app.github.io/presentation/#6)

Листай слайды стрелками или свайпом. На шестом слайде видео запускается без звука. Клавиша `K` ставит видео на паузу и продолжает воспроизведение, `F` переключает полноэкранный режим

[Страница, слайды и видео](../apps/client/public/presentation/) хранятся в ветке `demo-pages` и публикуются вместе с демо. Обращений к Selectel нет

## Что нужно знать

- Страница открывается от имени пользователя `demo`. После выхода подходят любые логин и пароль.
- Блокноты (с выводом, комментариями и доступом) и файлы панели хранятся в `localStorage` браузера и
  переживают обновление страницы, вкладки видят изменения друг друга. Остальное (тариф, профиль,
  окружение) сбрасывается. Вернуть исходные данные — очистить данные сайта в браузере.
- В `localStorage` около 5 МБ. Файлы сверх 1,5 МБ не сохраняются; если не помещаются блокноты,
  сохраняется код без вывода. В обоих случаях появляется сообщение.
- Код ячеек выполняет настоящий Python в браузере: [Pyodide](https://pyodide.org) в отдельном потоке
  (`demo/python.worker.ts`, `demo/runtime.py`). Он загружается с CDN jsDelivr по кнопке «Запустить
  окружение» (около 12 МБ), numpy, pandas и matplotlib — при первом импорте. Без jsDelivr окружение
  не запустится, остальное демо работает.
- Файлы панели и рабочий каталог Python общие: `data/sales.csv` читается из ячейки, созданные кодом
  файлы видны в панели.
- `!pip install` и `%pip install` ставят пакеты через micropip: только на чистом Python или собранные
  для Pyodide. После перезапуска окружения их нужно поставить снова.
- Прерывание ячейки запускает Python заново, переменные сбрасываются. Нет `input()`, других `!команд` и
  `%магии`; из IPython есть только `display`, `HTML` и `SVG`.
- Покупка тарифа только меняет тариф на экране.
- QR-код двухфакторной защиты ненастоящий, приложение его не прочитает. Подходит любой код из 6 цифр.
- Нет экспорта в PDF, админки OnlineConf и PWA.

## Локальный запуск

```bash
bun run build:demo
git clone --depth 1 https://github.com/Cringe-Driven-Development-Team/static.git /tmp/cellestial-static
cp -R /tmp/cellestial-static/static apps/client/dist-demo/static   # шрифт и картинки
bun run --cwd apps/client preview:demo                             # http://localhost:4173/frontend/
bun test apps/client/demo
```

## Публикация

Мок и сборка демо живут в ветке `demo-pages`, в `main` их нет. Оба сайта собираются из `demo-pages`; PR с правками
демо открывают в неё. Чтобы перенести в демо изменения клиента, `main` вливают в `demo-pages`. Подкаталог
задаёт `DEMO_BASEPATH`: по умолчанию `/frontend`, пустая строка — корень сайта.

| Адрес                                                | Workflow                                                                                    | Когда                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------- |
| `cringe-driven-development-team.github.io/frontend/` | [Demo](../.github/workflows/pages.yml)                                                      | push в `demo-pages`    |
| `cellestial-app.github.io`                           | [Demo в cellestial-app](https://github.com/cellestial-app/cellestial-app.github.io/actions) | раз в неделю и вручную |

Вручную: `Actions` → `Demo` → `Run workflow` в `cellestial-app.github.io`. В обоих репозиториях
`Settings` → `Pages` источник — GitHub Actions.
