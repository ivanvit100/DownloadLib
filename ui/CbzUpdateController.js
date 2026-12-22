/**
 * DownloadLib ui module
 * Manages single-file CBZ updates and full series folder synchronization
 * @module ui/CbzUpdateController
 * @license MIT
 * @author arabikCC
 * @version 1.1.2
 */

import {
    findMissingChapters, inspectCbzArchive, isSameSeries, mergeCbzArchive, planFolderSync
} from '../core/CbzUpdater.js';
import { filterByBranch } from '../core/ChapterList.js';
import { createLogger } from '../core/ConsoleLogger.js';
import { createController } from '../core/DownloadContext.js';
import { DownloadHistory } from '../core/DownloadHistory.js';
import {
    IMAGE_FORMAT_PNG_GRAY4, readCoverQuality, readImageSettings, readSkipCompression
} from '../core/UserSettings.js';
import { CBZExporter } from '../exporters/CBZExporter.js';
import { $el, createEl, setDisplay } from './DomUtils.js';

const log = createLogger('CbzUpdateController');

const HANDLE_DB_NAME = 'downloadlib_cbz_handles';
const HANDLE_STORE_NAME = 'folders';

/**
 * Открывает (при необходимости создаёт) IndexedDB для хранения выбранной папки серии.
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
 * Сохраняет FileSystemDirectoryHandle папки серии в IndexedDB.
 * @param {string} key - Ключ `service:slug`.
 * @param {FileSystemDirectoryHandle} handle - Дескриптор папки.
 * @returns {Promise<void>}
 */
async function saveFolderHandle(key, handle) {
    if (!globalThis.indexedDB) return;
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
 * Загружает ранее сохранённый FileSystemDirectoryHandle папки серии.
 * @param {string} key - Ключ `service:slug`.
 * @returns {Promise<?FileSystemDirectoryHandle>}
 */
async function loadFolderHandle(key) {
    if (!globalThis.indexedDB) return null;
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
 * Атомарно записывает Blob в выбранный файл (FileSystemFileHandle).
 * @param {FileSystemFileHandle} handle - Дескриптор файла.
 * @param {Blob} blob - Данные архива.
 * @returns {Promise<void>}
 */
async function writeBlobToHandle(handle, blob) {
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
}

/**
 * Форматирует короткий список номеров глав (например, `189, 190` или `191–194`).
 * @param {object[]} chapters - Список глав.
 * @returns {string}
 */
function formatChapterList(chapters) {
    if (chapters.length === 0) return '';
    if (chapters.length <= 3) return chapters.map(ch => ch.number).join(', ');
    return `${chapters[0].number}–${chapters[chapters.length - 1].number}`;
}

/**
 * Проверяет, отличаются ли расширения в существующем архиве от текущего формата сжатия.
 * @param {Set<string>} extensions - Расширения внутри существующего CBZ.
 * @param {object} imageSettings - Текущие настройки изображений.
 * @returns {string} Текст подсказки, либо пустая строка.
 */
function extensionMismatchNote(extensions, imageSettings) {
    if (!extensions || extensions.size === 0) return '';
    const format = imageSettings?.format || '';
    let expected = 'jpg';
    if (format === IMAGE_FORMAT_PNG_GRAY4) expected = 'png';
    else if (format === 'image/webp') expected = 'webp';
    const hasMatch = [...extensions].some(ext => ext === expected || (expected === 'jpg' && ext === 'jpeg'));
    if (hasMatch) return '';
    return `В архиве сейчас ${[...extensions].join('/').toUpperCase()}, а новые главы скачаются как ${expected.toUpperCase()} — CBZ и KOReader поддерживают смешанный формат.`;
}

/**
 * Находит читаемое название команды переводчика по branchId из списка глав.
 * @param {object[]} chapters - Список глав с полем branches.
 * @param {?number} branchId - id выбранной ветки перевода.
 * @returns {string}
 */
function resolveTranslatorLabel(chapters, branchId) {
    if (branchId == null) return 'Перевод: основной (по умолчанию)';
    for (const ch of chapters || []) {
        const match = ch.branches?.find(b => b.branch_id === branchId);
        const name = match?.teams?.[0]?.name;
        if (name) return `Перевод: ${name}`;
    }
    return `Перевод: #${branchId}`;
}

/**
 * Синглтон-контроллер экрана обновления одного CBZ-файла и синхронизации папки серии.
 * @namespace CbzUpdateController
 */
export const CbzUpdateController = {
    _ctx: null,
    _plan: null,
    _controller: null,
    _savedFolder: null,

    /**
     * Инициализирует экран обновления CBZ для выбранного тайтла.
     * @param {{serviceKey: string, slug: string, manga: object, chapters: object[],
     * branchId: ?number, splitPages: boolean, authToken: ?string,
     * downloadManager: object, onBack: function(): void}} context - Контекст тайтла.
     * @returns {Promise<void>}
     */
    async init(context) {
        this._ctx = context;
        this._plan = null;
        this._controller = null;
        this._savedFolder = null;

        const nameEl = $el('cbzSeriesName');
        if (nameEl) nameEl.textContent = context.manga?.name || context.slug;

        const translatorEl = $el('cbzTranslatorInfo');
        if (translatorEl) translatorEl.textContent = resolveTranslatorLabel(context.chapters, context.branchId);

        const hasFolderPicker = typeof globalThis.showDirectoryPicker === 'function';
        setDisplay('cbzPickFolderBtn', hasFolderPicker ? 'flex' : 'none');

        const hintEl = $el('cbzFolderHint');
        if (hintEl) {
            hintEl.textContent = hasFolderPicker
                ? 'Сначала покажем список изменений — без подтверждения файлы не трогаем.'
                : 'Выбор папки доступен только в Chrome/Edge. '
                    + 'Здесь можно дополнить один .cbz файл — сначала покажем план.';
        }

        if (hasFolderPicker) {
            const saved = await loadFolderHandle(`${context.serviceKey}:${context.slug}`);
            if (saved) this._showSavedFolder(saved);
        }

        this._bindEvents();
    },

    /**
     * Показывает кнопку быстрого повтора для запомненной папки серии.
     * @param {FileSystemDirectoryHandle} handle - Дескриптор папки.
     * @returns {void}
     */
    _showSavedFolder(handle) {
        this._savedFolder = handle;
        const savedBtn = $el('cbzSavedFolderBtn');
        const savedName = $el('cbzSavedFolderName');
        if (savedName) savedName.textContent = `Повторить для папки: ${handle.name}`;
        if (savedBtn) savedBtn.style.display = 'flex';
    },

    /**
     * Навешивает обработчики кнопок экрана обновления CBZ.
     * @returns {void}
     */
    _bindEvents() {
        const backBtn = $el('cbzBackBtn');
        if (backBtn) backBtn.onclick = () => this._ctx.onBack();

        const pickFileBtn = $el('cbzPickFileBtn');
        const fileInput = $el('cbzFileInput');
        if (pickFileBtn) pickFileBtn.onclick = () => this._handlePickFile(fileInput);

        if (fileInput) {
            fileInput.onchange = async () => {
                const file = fileInput.files?.[0];
                fileInput.value = '';
                if (file) await this._scanSingleFile(file, null);
            };
        }

        const pickFolderBtn = $el('cbzPickFolderBtn');
        if (pickFolderBtn) pickFolderBtn.onclick = () => this._handlePickFolder();

        const savedBtn = $el('cbzSavedFolderBtn');
        if (savedBtn) savedBtn.onclick = () => this._handleSavedFolder();

        const applyBtn = $el('cbzApplyBtn');
        if (applyBtn) applyBtn.onclick = () => this._applyPlan();

        const stopBtn = $el('cbzStopBtn');
        if (stopBtn) stopBtn.onclick = () => this._controller?.stop();
    },

    /**
     * Открывает выбор одного .cbz файла (через showOpenFilePicker в Chromium,
     * либо через обычный input[type=file] в Firefox).
     * @param {?HTMLInputElement} fileInput - Скрытый input для fallback.
     * @returns {Promise<void>}
     */
    async _handlePickFile(fileInput) {
        if (typeof globalThis.showOpenFilePicker === 'function') {
            try {
                const [handle] = await globalThis.showOpenFilePicker({
                    types: [{ description: 'CBZ archives', accept: { 'application/vnd.comicbook+zip': ['.cbz'] } }],
                    multiple: false
                });
                const file = await handle.getFile();
                await this._scanSingleFile(file, handle);
            } catch (e) {
                if (e?.name !== 'AbortError') this._setStatus(`Ошибка выбора файла: ${e.message}`);
            }
            return;
        }
        fileInput?.click();
    },

    /**
     * Открывает выбор папки с серией CBZ-файлов и сохраняет handle в IndexedDB.
     * @returns {Promise<void>}
     */
    async _handlePickFolder() {
        try {
            const dirHandle = await globalThis.showDirectoryPicker({ mode: 'readwrite' });
            await saveFolderHandle(`${this._ctx.serviceKey}:${this._ctx.slug}`, dirHandle);
            this._showSavedFolder(dirHandle);
            await this._scanFolder(dirHandle);
        } catch (e) {
            if (e?.name !== 'AbortError') this._setStatus(`Ошибка выбора папки: ${e.message}`);
        }
    },

    /**
     * Запрашивает доступ к ранее сохранённой папке серии и сканирует её.
     * @returns {Promise<void>}
     */
    async _handleSavedFolder() {
        if (!this._savedFolder) return;
        try {
            if (typeof this._savedFolder.requestPermission === 'function') {
                const perm = await this._savedFolder.requestPermission({ mode: 'readwrite' });
                if (perm !== 'granted') {
                    this._setStatus('Доступ к папке не предоставлен');
                    return;
                }
            }
            await this._scanFolder(this._savedFolder);
        } catch (e) {
            this._setStatus(`Не удалось открыть папку: ${e.message}`);
        }
    },

    /**
     * Сканирует один выбранный .cbz файл и строит план дополнения.
     * @param {File|Blob} file - Файл архива.
     * @param {?FileSystemFileHandle} handle - Дескриптор для перезаписи на месте.
     * @returns {Promise<void>}
     */
    async _scanSingleFile(file, handle) {
        this._setStatus(`Анализ ${file.name}...`);
        try {
            const info = await inspectCbzArchive(file, file.name, { keepZip: true });
            const siteChapters = filterByBranch(this._ctx.chapters, this._ctx.branchId);
            const missing = findMissingChapters(info, siteChapters, { volumeOnly: true });
            const warnings = [];

            if (!isSameSeries(info, this._ctx.manga)) {
                warnings.push(
                    `Внимание: в ComicInfo.xml указана серия «${info.series || info.title || info.filename}», `
                    + `а открыт «${this._ctx.manga?.name}». Проверьте файл перед обновлением.`
                );
            }
            const extNote = extensionMismatchNote(info.extensions, readImageSettings());
            if (extNote) warnings.push(extNote);

            if (missing.length === 0) {
                const elsewhere = findMissingChapters(info, siteChapters, { volumeOnly: false });
                this._plan = null;
                setDisplay('cbzPlanPanel', 'none');
                this._setStatus(elsewhere.length > 0
                    ? `Том ${info.volume ?? '?'} уже полный. Новых глав в других томах: ${elsewhere.length} — используйте синхронизацию папки.`
                    : `Архив «${file.name}» уже содержит все главы.`);
                return;
            }

            this._plan = {
                dirHandle: null,
                writable: Boolean(handle?.createWritable),
                updates: [{ type: 'update', volume: info.volume, archive: info, handle, missing }],
                newVolumes: [],
                skippedVolumes: [],
                warnings
            };
            this._renderPlan();
            this._setStatus('');
        } catch (e) {
            this._setStatus(`Не удалось прочитать CBZ: ${e.message}`);
        }
    },

    /**
     * Последовательно сканирует все .cbz файлы в папке серии (не удерживая
     * открытые архивы в памяти) и строит общий план обновлений и новых томов.
     * @param {FileSystemDirectoryHandle} dirHandle - Папка серии.
     * @returns {Promise<void>}
     */
    async _scanFolder(dirHandle) {
        this._setStatus('Сканирование папки...');
        try {
            const archives = [];
            for await (const entry of dirHandle.values()) {
                if (entry.kind !== 'file' || !entry.name.toLowerCase().endsWith('.cbz')) continue;
                const file = await entry.getFile();
                const info = await inspectCbzArchive(file, entry.name, { keepZip: false });
                info.handle = entry;
                archives.push(info);
            }

            const siteChapters = filterByBranch(this._ctx.chapters, this._ctx.branchId);
            const plan = planFolderSync(archives, siteChapters, this._ctx.manga);
            const warnings = [];
            const allExts = new Set();
            for (const u of plan.updates)
                for (const ext of u.archive.extensions) allExts.add(ext);
            const extNote = extensionMismatchNote(allExts, readImageSettings());
            if (extNote) warnings.push(extNote);

            if (plan.updates.length === 0 && plan.newVolumes.length === 0) {
                this._plan = null;
                setDisplay('cbzPlanPanel', 'none');
                this._setStatus(plan.matchedCount > 0
                    ? `Все ${plan.matchedCount} том(ов) в папке актуальны.`
                    : 'В папке нет новых глав для загрузки.');
                return;
            }

            this._plan = {
                dirHandle,
                writable: true,
                updates: plan.updates.map(u => ({ ...u, handle: u.archive.handle })),
                newVolumes: plan.newVolumes,
                skippedVolumes: plan.skippedVolumes,
                warnings
            };
            this._renderPlan();
            this._setStatus('');
        } catch (e) {
            this._setStatus(`Ошибка сканирования папки: ${e.message}`);
        }
    },

    /**
     * Отрисовывает список запланированных обновлений и новых томов.
     * @returns {void}
     */
    _renderPlan() {
        const list = $el('cbzPlanList');
        const warningEl = $el('cbzWarning');
        const overwriteRow = $el('cbzOverwriteRow');
        const overwriteBox = $el('cbzOverwriteCheckbox');

        if (warningEl) {
            if (this._plan.warnings.length > 0) {
                warningEl.textContent = this._plan.warnings.join(' ');
                warningEl.style.display = 'block';
            } else
                warningEl.style.display = 'none';
        }

        if (overwriteRow && overwriteBox) {
            overwriteRow.style.display = this._plan.writable ? 'flex' : 'none';
            overwriteBox.checked = this._plan.writable;
        }

        if (list) {
            list.replaceChildren();
            for (const item of this._plan.updates) {
                list.appendChild(createEl('div', {
                    className: 'cbz-plan-item',
                    text: `Том ${item.volume ?? '?'} (${item.archive.filename}): +${item.missing.length} гл. (${formatChapterList(item.missing)})`
                }));
            }

            for (const item of this._plan.newVolumes) {
                list.appendChild(createEl('div', {
                    className: 'cbz-plan-item cbz-plan-item--new',
                    text: `Том ${item.volume} (новый файл): ${item.chapters.length} гл. (${formatChapterList(item.chapters)})`
                }));
            }

            if (this._plan.skippedVolumes.length > 0) {
                const nums = this._plan.skippedVolumes.map(s => s.volume).join(', ');
                list.appendChild(createEl('div', {
                    className: 'cbz-hint',
                    text: `Пропущены отсутствующие старые тома: ${nums}`
                }));
            }
        }

        setDisplay('cbzPlanPanel', 'block');
    },

    /**
     * Обновляет один неполный CBZ-том: скачивает недостающие главы, перепаковывает
     * архив и перезаписывает файл (либо сохраняет копию).
     * @param {object} item - Пункт плана обновления.
     * @param {object} opts - Общие параметры загрузки.
     * @param {boolean} overwrite - Перезаписывать ли исходный файл.
     * @returns {Promise<?number>} Число добавленных глав, либо null при остановке.
     */
    async _applyUpdateItem(item, opts, overwrite) {
        const dm = this._ctx.downloadManager;
        this._setStatus(`Скачивание глав для тома ${item.volume ?? '?'}...`);
        const data = await dm.downloadChaptersData({ ...opts, chapters: item.missing });
        if (data.stopped) return null;

        this._setStatus(`Перепаковка ${item.archive.filename}...`);
        const archiveInfo = item.archive.zip
            ? item.archive
            : await inspectCbzArchive(await item.handle.getFile(), item.archive.filename, { keepZip: true });
        const fallbackCover = archiveInfo.coverEntry ? '' : data.getCover(item.volume);
        const merged = await mergeCbzArchive(archiveInfo, data.manga, data.chapters, fallbackCover);

        if (overwrite && item.handle) await writeBlobToHandle(item.handle, merged.blob);
        else await dm.saveFile(merged.blob, merged.filename);

        DownloadHistory.recordProgress({
            service: this._ctx.serviceKey,
            slug: this._ctx.slug,
            branchId: this._ctx.branchId,
            format: 'cbz',
            chapters: item.missing
        });
        return merged.addedCount;
    },

    /**
     * Создаёт один новый CBZ-том и записывает его в папку серии (либо сохраняет).
     * @param {object} item - Пункт плана создания тома.
     * @param {object} opts - Общие параметры загрузки.
     * @param {object} exporter - Экземпляр CBZExporter.
     * @param {?FileSystemDirectoryHandle} dirHandle - Папка серии.
     * @param {boolean} overwrite - Писать ли напрямую в папку.
     * @returns {Promise<?number>} Число глав в новом томе, либо null при остановке.
     */
    async _applyCreateItem(item, opts, exporter, dirHandle, overwrite) {
        const dm = this._ctx.downloadManager;
        this._setStatus(`Скачивание нового тома ${item.volume}...`);
        const data = await dm.downloadChaptersData({ ...opts, chapters: item.chapters });
        if (data.stopped) return null;

        const cover = data.getCover(item.volume);
        const file = await exporter.export(
            { ...data.manga, name: `${data.manga.name} Том ${item.volume}` },
            data.chapters,
            cover
        );
        if (overwrite && dirHandle) {
            const targetHandle = await dirHandle.getFileHandle(file.filename, { create: true });
            await writeBlobToHandle(targetHandle, file.blob);
        } else await dm.saveFile(file.blob, file.filename);

        DownloadHistory.recordProgress({
            service: this._ctx.serviceKey,
            slug: this._ctx.slug,
            branchId: this._ctx.branchId,
            format: 'cbz',
            chapters: item.chapters
        });
        return item.chapters.length;
    },

    /**
     * Скачивает недостающие главы, перепаковывает неполные CBZ-тома (без
     * перекодирования старых картинок) и создаёт новые тома.
     * @returns {Promise<void>}
     */
    async _applyPlan() {
        if (!this._plan) return;
        const plan = this._plan;
        const overwrite = Boolean($el('cbzOverwriteCheckbox')?.checked && plan.writable);
        const controller = createController();
        this._controller = controller;

        const applyBtn = $el('cbzApplyBtn');
        if (applyBtn) applyBtn.disabled = true;

        setDisplay('cbzStopBtn', 'block');
        setDisplay('cbzProgress', 'block');
        this._setProgress(0);

        const dm = this._ctx.downloadManager;
        const offProgress = dm.eventBus.on('download:progress', state => {
            this._setStatus(state.status);
            if (state.progress >= 0) this._setProgress(state.progress);
        });
        const offPages = dm.eventBus.on('download:pages', ({ done, total }) => {
            this._setStatus(`Загружено страниц: ${done}/${total}`);
        });

        const commonOpts = {
            slug: this._ctx.slug,
            serviceKey: this._ctx.serviceKey,
            format: 'cbz',
            splitPages: this._ctx.splitPages,
            skipCompression: readSkipCompression(),
            imageSettings: readImageSettings(),
            coverQuality: readCoverQuality(),
            authToken: this._ctx.authToken,
            controller
        };

        let updatedCount = 0;
        let createdCount = 0;
        let addedChaptersTotal = 0;
        const exporter = new CBZExporter();

        try {
            for (const item of plan.updates) {
                const added = await this._applyUpdateItem(item, commonOpts, overwrite);
                if (added === null) break;
                updatedCount += 1;
                addedChaptersTotal += added;
            }

            if (!controller.shouldStop()) {
                for (const item of plan.newVolumes) {
                    const added = await this._applyCreateItem(item, commonOpts, exporter, plan.dirHandle, overwrite);
                    if (added === null) break;
                    createdCount += 1;
                    addedChaptersTotal += added;
                }
            }

            this._setProgress(100);
            if (controller.shouldStop())
                this._setStatus(`Остановлено. Обновлено томов: ${updatedCount}, создано: ${createdCount}.`);
            else {
                this._plan = null;
                setDisplay('cbzPlanPanel', 'none');
                this._setStatus(
                    `Готово! Обновлено томов: ${updatedCount}, создано: ${createdCount}, добавлено глав: ${addedChaptersTotal}.`
                );
            }
        } catch (e) {
            log.error('CBZ update failed:', e);
            this._setStatus(`Ошибка: ${e.message}`);
        } finally {
            offProgress?.();
            offPages?.();
            setDisplay('cbzStopBtn', 'none');
            if (applyBtn) applyBtn.disabled = false;
            this._controller = null;
        }
    },

    /**
     * Обновляет строку статуса на экране обновления CBZ.
     * @param {string} text - Текст статуса.
     * @returns {void}
     */
    _setStatus(text) {
        const el = $el('cbzStatus');
        if (el) el.textContent = text;
    },

    /**
     * Обновляет значение прогресс-бара.
     * @param {number} value - Процент (0..100).
     * @returns {void}
     */
    _setProgress(value) {
        const el = $el('cbzProgress');
        if (el) el.value = value;
    }
};
