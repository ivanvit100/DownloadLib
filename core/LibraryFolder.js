/**
 * DownloadLib core module
 * Manages FileSystemDirectoryHandle persistence in IndexedDB, permission checks,
 * atomic file writes, and safe subfolder path building for downloads fallback
 * @module core/LibraryFolder
 * @license MIT
 * @author arabikCC
 * @version 1.1.2
 */

import { createLogger } from './ConsoleLogger.js';
import { sanitizeFilename } from './TextUtils.js';

const log = createLogger('LibraryFolder');

const HANDLE_DB_NAME = 'downloadlib_cbz_handles';
const HANDLE_STORE_NAME = 'folders';

/** Ключ корневой папки библиотеки в IndexedDB. */
export const LIBRARY_ROOT_KEY = '__library_root__';

const MAX_SEGMENT_LENGTH = 120;

/**
 * Открывает (при необходимости создаёт) IndexedDB для хранения дескрипторов папок.
 * @returns {Promise<IDBDatabase>}
 */
function openHandleDb() {
    return new Promise((resolve, reject) => {
        const req = globalThis.indexedDB.open(HANDLE_DB_NAME, 1);
        req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(HANDLE_STORE_NAME))
                req.result.createObjectStore(HANDLE_STORE_NAME);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

/**
 * Сохраняет FileSystemDirectoryHandle в IndexedDB под указанным ключом.
 * @param {string} key - Ключ записи.
 * @param {FileSystemDirectoryHandle} handle - Дескриптор папки.
 * @returns {Promise<void>}
 */
export async function saveFolderHandle(key, handle) {
    if (!globalThis.indexedDB || !key || !handle) return;
    try {
        const db = await openHandleDb();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite');
            tx.objectStore(HANDLE_STORE_NAME).put(handle, key);
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
        db.close();
    } catch (e) {
        log.debug('Failed to save folder handle:', e);
    }
}

/**
 * Загружает ранее сохранённый FileSystemDirectoryHandle по ключу.
 * @param {string} key - Ключ записи.
 * @returns {Promise<?FileSystemDirectoryHandle>}
 */
export async function loadFolderHandle(key) {
    if (!globalThis.indexedDB || !key) return null;
    try {
        const db = await openHandleDb();
        const result = await new Promise((resolve, reject) => {
            const tx = db.transaction(HANDLE_STORE_NAME, 'readonly');
            const req = tx.objectStore(HANDLE_STORE_NAME).get(key);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error);
        });
        db.close();
        return result;
    } catch (e) {
        log.debug('Failed to load folder handle:', e);
        return null;
    }
}

/**
 * Удаляет сохранённый FileSystemDirectoryHandle по ключу.
 * @param {string} key - Ключ записи.
 * @returns {Promise<void>}
 */
export async function clearFolderHandle(key) {
    if (!globalThis.indexedDB || !key) return;
    try {
        const db = await openHandleDb();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite');
            tx.objectStore(HANDLE_STORE_NAME).delete(key);
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
        db.close();
    } catch (e) {
        log.debug('Failed to clear folder handle:', e);
    }
}

/**
 * Сохраняет корневую папку библиотеки для всех загрузок.
 * @param {FileSystemDirectoryHandle} handle - Дескриптор корневой папки.
 * @returns {Promise<void>}
 */
export function saveLibraryRoot(handle) {
    return saveFolderHandle(LIBRARY_ROOT_KEY, handle);
}

/**
 * Загружает сохранённую корневую папку библиотеки.
 * @returns {Promise<?FileSystemDirectoryHandle>}
 */
export function loadLibraryRoot() {
    return loadFolderHandle(LIBRARY_ROOT_KEY);
}

/**
 * Сбрасывает сохранённую корневую папку библиотеки.
 * @returns {Promise<void>}
 */
export function clearLibraryRoot() {
    return clearFolderHandle(LIBRARY_ROOT_KEY);
}

/**
 * Проверяет наличие прав на папку без показа диалога (безопасно вне клика).
 * @param {?FileSystemDirectoryHandle} handle - Дескриптор папки.
 * @param {'read'|'readwrite'} [mode='readwrite'] - Требуемый режим доступа.
 * @returns {Promise<boolean>}
 */
export async function hasFolderPermission(handle, mode = 'readwrite') {
    if (!handle) return false;
    if (typeof handle.queryPermission !== 'function') return true;
    try {
        return (await handle.queryPermission({ mode })) === 'granted';
    } catch (e) {
        log.debug('queryPermission failed:', e);
        return false;
    }
}

/**
 * Проверяет права на папку и при необходимости запрашивает их (требует user gesture).
 * @param {?FileSystemDirectoryHandle} handle - Дескриптор папки.
 * @param {'read'|'readwrite'} [mode='readwrite'] - Требуемый режим доступа.
 * @returns {Promise<boolean>}
 */
export async function ensureFolderPermission(handle, mode = 'readwrite') {
    if (!handle) return false;
    if (await hasFolderPermission(handle, mode)) return true;
    if (typeof handle.requestPermission !== 'function') return false;
    try {
        return (await handle.requestPermission({ mode })) === 'granted';
    } catch (e) {
        log.debug('requestPermission failed:', e);
        return false;
    }
}

/**
 * Очищает один сегмент имени папки для Windows/macOS/Linux (убирает запрещённые
 * символы, а также пробелы и точки на краях, которые не допускает Windows).
 * @param {*} name - Исходное имя папки.
 * @returns {string} Безопасное имя, либо пустая строка.
 */
export function safeFolderName(name) {
    const cleaned = sanitizeFilename(String(name ?? '').trim(), MAX_SEGMENT_LENGTH)
        .replace(/^[\s.]+|[\s.]+$/g, '');
    if (!cleaned || cleaned === '.' || cleaned === '..') return '';
    return cleaned;
}

/**
 * Возвращает подпапку для тайтла внутри корневой папки библиотеки (при create=true
 * создаёт её). Если название пусто или создание отключено — возвращает сам корень.
 * @param {FileSystemDirectoryHandle} rootHandle - Корневая папка библиотеки.
 * @param {string} seriesName - Название манги.
 * @param {{create?: boolean, createSeriesFolder?: boolean}} [options] - Параметры.
 * @returns {Promise<?FileSystemDirectoryHandle>}
 */
export function resolveSeriesFolder(rootHandle, seriesName, { create = false, createSeriesFolder = true } = {}) {
    if (!rootHandle) return Promise.resolve(null);
    if (!createSeriesFolder) return Promise.resolve(rootHandle);
    const folderName = safeFolderName(seriesName);
    if (!folderName) return Promise.resolve(rootHandle);
    return rootHandle.getDirectoryHandle(folderName, { create });
}

/**
 * Атомарно записывает Blob в выбранный файл (FileSystemFileHandle).
 * @param {FileSystemFileHandle} handle - Дескриптор файла.
 * @param {Blob} blob - Данные файла.
 * @returns {Promise<void>}
 */
export async function writeBlobToHandle(handle, blob) {
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
}

/**
 * Строит безопасный относительный путь для `downloads.download({ filename })`
 * вида `Manga/Название манги/файл.cbz`, очищая каждый сегмент отдельно.
 * @param {string} filename - Уже очищенное имя файла.
 * @param {{subfolder?: string, seriesName?: string, createSeriesFolder?: boolean}} [options] - Опции папок.
 * @returns {string}
 */
export function buildRelativeDownloadPath(filename, {
    subfolder = '', seriesName = '', createSeriesFolder = false
} = {}) {
    const parts = [];
    for (const segment of String(subfolder || '').split(/[\\/]+/)) {
        const safe = safeFolderName(segment);
        if (safe) parts.push(safe);
    }

    if (createSeriesFolder) {
        const safeSeries = safeFolderName(seriesName);
        if (safeSeries) parts.push(safeSeries);
    }

    parts.push(filename);
    return parts.join('/');
}
