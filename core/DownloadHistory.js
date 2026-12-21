/**
 * DownloadLib history module
 * Persists the 10 most recent successful downloads
 * @module core/DownloadHistory
 * @author ivanvit
 * @version 1.1.2
 */

import { chapterKey, compareChapters } from './ChapterList.js';
import { SafeStorage } from './Storage.js';

const HISTORY_KEY = 'manga_parser_download_history';
const PROGRESS_KEY = 'manga_parser_title_progress';
const MAX_ENTRIES = 10;

/**
 * Строит ключ тайтла для карты прогресса загрузок.
 * @param {string} service - Ключ сервиса.
 * @param {string} slug - Slug тайтла.
 * @returns {string}
 */
function progressKey(service, slug) {
    return `${service}:${slug}`;
}

/**
 * Возвращает самую позднюю главу из списка по сравнению тома и номера.
 * @param {object[]} chapters - Главы.
 * @returns {?object}
 */
function latestChapter(chapters) {
    if (!Array.isArray(chapters) || chapters.length === 0) return null;
    return chapters.reduce((best, ch) => (compareChapters(ch, best) > 0 ? ch : best));
}

/**
 * Синглтон-хранилище истории последних успешных загрузок (не более MAX_ENTRIES).
 * @namespace DownloadHistory
 */
export const DownloadHistory = {
    _storage: new SafeStorage(),

    /**
     * Добавляет запись в начало истории с текущей меткой времени,
     * обрезая список до MAX_ENTRIES самых свежих записей.
     * @param {object} entry - Данные о загрузке (service, slug, title, format и т.д.).
     * @returns {void}
     */
    add(entry) {
        const history = this.getAll();
        history.unshift({ ...entry, downloadedAt: Date.now() });
        this._storage.setJSON(HISTORY_KEY, history.slice(0, MAX_ENTRIES));
    },

    /**
     * Возвращает всю сохранённую историю загрузок.
     * @returns {object[]} Список записей истории (от самой новой к самой старой).
     */
    getAll() {
        return this._storage.getJSON(HISTORY_KEY) || [];
    },

    /**
     * Полностью очищает историю загрузок.
     * @returns {void}
     */
    clear() {
        this._storage.remove(HISTORY_KEY);
    },

    /**
     * Сохраняет самую позднюю скачанную главу тайтла (без лимита в 10 записей),
     * чтобы при следующем открытии предлагать докачку новых глав в 1 клик.
     * Прогресс сдвигается только вперёд, если не передан force.
     * @param {{service: string, slug: string, chapters: object[], branchId?: ?number,
     * format?: ?string, force?: boolean}} entry - Итог успешной загрузки.
     * @returns {void}
     */
    recordProgress({ service, slug, chapters, branchId = null, format = null, force = false }) {
        if (!service || !slug) return;
        const last = latestChapter(chapters);
        if (!last) return;

        const map = this._storage.getJSON(PROGRESS_KEY) || {};
        const key = progressKey(service, slug);
        const prev = map[key];
        const next = {
            lastKey: chapterKey(last),
            volume: parseInt(last.volume) || 0,
            number: parseFloat(last.number) || 0,
            branchId: branchId ?? prev?.branchId ?? null,
            format: format || prev?.format || null,
            updatedAt: Date.now()
        };
        if (!force && prev && compareChapters(next, prev) < 0) return;

        map[key] = next;
        this._storage.setJSON(PROGRESS_KEY, map);
    },

    /**
     * Возвращает сохранённый прогресс по тайтлу, либо null.
     * @param {string} service - Ключ сервиса.
     * @param {string} slug - Slug тайтла.
     * @returns {?{lastKey: string, volume: number, number: number, branchId: ?number,
     * format: ?string, updatedAt: number}}
     */
    getProgress(service, slug) {
        if (!service || !slug) return null;
        const map = this._storage.getJSON(PROGRESS_KEY);
        return map?.[progressKey(service, slug)] || null;
    },

    /**
     * Находит главы, вышедшие строго после сохранённого прогресса.
     * @param {object[]} chapters - Список глав (уже отфильтрованный по ветке перевода).
     * @param {?{volume: number, number: number}} progress - Сохранённый прогресс.
     * @returns {object[]} Новые главы в порядке чтения.
     */
    findNewChapters(chapters, progress) {
        if (!progress || !Array.isArray(chapters)) return [];
        return chapters.filter(ch => compareChapters(ch, progress) > 0);
    }
};
