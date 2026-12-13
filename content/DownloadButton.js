/**
 * DownloadLib content script
 * Injects the download button next to the read button on MangaLib/RanobeLib title pages
 * @module content/DownloadButton
 * @license MIT
 * @author ivanvit
 * @version 1.1.2
 */

'use strict';

(function downloadButton() {
    const DOWNLOAD_BTN_CLASS = 'dl-ext-download-btn';
    const READ_BTN_SELECTOR = '.page > .container > * > a.btn.is-filled.variant-primary';
    const TITLE_PATH_PATTERN = /^\/[^/]+\/(?:manga|book)\/[^/]+\/?$/;
    /**
     * Контент-скрипт выполняется как классический IIFE на странице сайта и не может
     * импортировать ES-модули (ExporterRegistry, конфиги сервисов), а фон намеренно
     * остаётся без экспортёров (см. tests/ModuleGraph.test.js). Поэтому текстовые
     * страницы определяются URL-эвристикой `/book/`, а список форматов только для
     * изображений держится в синхроне с флагом `imagesOnly` из ExporterRegistry
     * (проверяется тестом в tests/content/DownloadButton.test.js).
     */
    const BOOK_PATH_PATTERN = /^\/[^/]+\/book\//;
    const FORMAT_STORAGE_KEY = 'manga_parser_selected_format';
    const IMAGES_ONLY_FORMATS = new Set(['cbz']);
    const QUEUED_LABEL_MS = 2500;
    const queuedTimers = new WeakMap();
    const _dlApi = globalThis.browser ?? globalThis.chrome ?? null;

    /**
     * Возвращает подходящий для текущей страницы формат: на страницах ранобэ
     * (`/book/`) форматы только для изображений (например, CBZ) откатываются к FB2.
     * @param {?string} rawFormat - Формат из хранилища.
     * @returns {string} Ключ формата в нижнем регистре.
     */
    function resolveFormat(rawFormat) {
        const format = (rawFormat || 'fb2').toLowerCase();
        return BOOK_PATH_PATTERN.test(location.pathname) && IMAGES_ONLY_FORMATS.has(format) ? 'fb2' : format;
    }

    /**
     * Проверяет, открыта ли страница тайтла: путь вида /{язык}/manga/{slug}
     * или /{язык}/book/{slug}.
     * @returns {boolean} true, если текущий адрес - страница тайтла.
     */
    function isTitlePage() {
        return TITLE_PATH_PATTERN.test(location.pathname);
    }

    /**
     * Возвращает название тайтла со страницы для списка очереди.
     * @returns {?string} Текст заголовка страницы, либо null, если его нет.
     */
    function pageTitle() {
        const heading = document.querySelector('h1');
        return heading ? heading.textContent.trim() || null : null;
    }

    /**
     * Ненадолго меняет подпись кнопки загрузки на "В очереди".
     * @param {HTMLButtonElement} btn - Кнопка загрузки.
     * @returns {void}
     */
    function showQueued(btn) {
        const text = btn.querySelector('.dl-btn-text');
        clearTimeout(queuedTimers.get(btn));
        text.textContent = 'В очереди';
        queuedTimers.set(btn, setTimeout(() => { text.textContent = 'Скачать'; }, QUEUED_LABEL_MS));
    }

    /**
     * На странице тайтла находит кнопки чтения в блоке кнопок под обложкой
     * (прямой потомок контейнера страницы) и добавляет рядом с каждой ещё не
     * добавленную кнопку загрузки DownloadLib, подхватывая выбранный формат
     * из storage и открывая окно загрузки по клику (или ставя тайтл в очередь,
     * если загрузка уже идёт).
     * @returns {void}
     */
    function injectDownloadButton() {
        if (!isTitlePage()) return;
        document.querySelectorAll(READ_BTN_SELECTOR).forEach(readLink => {
            const container = readLink.parentElement;
            /* istanbul ignore next */
            if (!container) return;
            if (container.querySelector(`.${DOWNLOAD_BTN_CLASS}`)) return;

            let insertBefore = null;
            for (let node = readLink.nextSibling; node; node = node.nextSibling) {
                if (node.nodeType !== 1) continue;
                /* istanbul ignore next */
                if (node.classList.contains(DOWNLOAD_BTN_CLASS)) continue;
                insertBefore = node;
                break;
            }
            if (!insertBefore) return;

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.title = 'Скачать через DownloadLib';
            btn.className = `btn is-filled variant-primary ${DOWNLOAD_BTN_CLASS}`;
            btn.style.cssText = `display:inline-flex!important;justify-content:space-between;align-items:center;gap:0.4em;`;
            btn.innerHTML = `<span style="display:inline-flex;align-items:center;gap:0.4em;"><svg class="svg-inline--fa fa-fw" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="currentColor" d="M288 32c0-17.7-14.3-32-32-32s-32 14.3-32 32l0 242.7-73.4-73.4c-12.5-12.5-32.8-12.5-45.3 0s-12.5 32.8 0 45.3l128 128c12.5 12.5 32.8 12.5 45.3 0l128-128c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0L288 274.7 288 32zM64 352c-35.3 0-64 28.7-64 64l0 32c0 35.3 28.7 64 64 64l384 0c35.3 0 64-28.7 64-64l0-32c0-35.3-28.7-64-64-64l-101.5 0-45.3 45.3c-25 25-65.5 25-90.5 0L165.5 352 64 352zm368 56a24 24 0 1 1 0 48 24 24 0 1 1 0-48z"/></svg><span class="dl-btn-text">Скачать</span></span><span class="dl-format-label" style="font-size:0.75em;opacity:0.8;"></span>`;

            if (_dlApi && _dlApi.storage && _dlApi.storage.local) {
                _dlApi.storage.local.get([FORMAT_STORAGE_KEY]).then(result => {
                    const label = btn.querySelector('.dl-format-label');
                    /* istanbul ignore else */
                    if (label) label.textContent = resolveFormat(result[FORMAT_STORAGE_KEY]).toUpperCase();
                }).catch(() => {});
            }

            btn.addEventListener('click', () => {
                if (!_dlApi || !_dlApi.runtime) return;
                const format = btn.querySelector('.dl-format-label').textContent.toLowerCase() || 'fb2';
                const message = { action: 'openDownloadWindow', format, title: pageTitle() };
                Promise.resolve(_dlApi.runtime.sendMessage(message))
                    .then(reply => { if (reply?.queued) showQueued(btn); })
                    .catch(() => {});
            });

            container.insertBefore(btn, insertBefore);
        });
    }

    const style = document.createElement('style');
    style.textContent = `
        @media screen and (max-width: 1024px) {
            ${READ_BTN_SELECTOR}:has(+ .${DOWNLOAD_BTN_CLASS}),
            ${READ_BTN_SELECTOR} + .${DOWNLOAD_BTN_CLASS} {
                order: 1;
            }
            ${READ_BTN_SELECTOR} + .${DOWNLOAD_BTN_CLASS} ~ * {
                grid-column: 1 / -1;
                order: 2;
            }
        }
    `;
    document.documentElement.appendChild(style);

    if (_dlApi && _dlApi.storage && _dlApi.storage.onChanged) {
        /**
         * Обновляет текст всех подписей формата на кнопках загрузки при изменении
         * выбранного формата в storage.local.
         * @param {object} changes - Объект изменений storage (ключ → {oldValue, newValue}).
         * @param {string} area - Область хранилища ('local', 'sync' и т.д.).
         * @returns {void}
         */
        _dlApi.storage.onChanged.addListener((changes, area) => {
            if (area !== 'local' || !changes[FORMAT_STORAGE_KEY]) return;
            const newFormat = resolveFormat(changes[FORMAT_STORAGE_KEY].newValue).toUpperCase();
            document.querySelectorAll('.dl-format-label').forEach(label => { label.textContent = newFormat; });
        });
    }

    /**
     * Обработчик MutationObserver: при появлении новой кнопки чтения (или узла,
     * содержащего её) повторно вызывает injectDownloadButton() для добавления кнопки загрузки.
     * @param {MutationRecord[]} mutations - Список изменений DOM, полученных от observer'а.
     * @returns {void}
     */
    const observer = new MutationObserver(mutations => {
        for (const mutation of mutations) {
            for (const node of mutation.addedNodes) {
                if (node.nodeType !== 1) continue;

                if ((node.matches && node.matches(READ_BTN_SELECTOR)) ||
                    (node.querySelector && node.querySelector(READ_BTN_SELECTOR))) {
                    injectDownloadButton();
                    return;
                }
            }
        }
    });

    /**
     * Запускает наблюдение observer'ом за document.body; если body ещё не существует,
     * откладывает попытку до следующего кадра анимации.
     * @returns {void}
     */
    const startObserving = () => {
        if (document.body)
            observer.observe(document.body, { childList: true, subtree: true });
        else
            requestAnimationFrame(startObserving);
    };
    startObserving();

    if (document.body) injectDownloadButton();
    if (document.readyState === 'loading')
        document.addEventListener('DOMContentLoaded', injectDownloadButton);
    window.addEventListener('load', injectDownloadButton);
})();
