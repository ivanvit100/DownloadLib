/**
 * DownloadLib ui module
 * Controls the settings view
 * @module ui/SettingsController
 * @author ivanvit
 * @version 1.1.2
 */

import { createLogger } from '../core/ConsoleLogger.js';
import { collectDiagnostics, formatDiagnostics } from '../core/Diagnostics.js';
import { clearLibraryRoot, loadLibraryRoot, saveLibraryRoot } from '../core/LibraryFolder.js';
import { PluginManager } from '../core/PluginManager.js';
import { RateLimitClient } from '../core/RateLimitClient.js';
import {
    COVER_QUALITY_KEY, CREATE_SERIES_FOLDER_KEY, DEFAULT_MAX_CHAPTERS, DEFAULT_MAX_SIZE_MB,
    DOWNLOAD_SUBFOLDER_KEY, FIT_FB2_IMAGES_KEY, IMAGE_AUTO_CROP_KEY, IMAGE_CLAMP_LEVELS_KEY,
    IMAGE_FORMAT_KEY, IMAGE_FORMAT_PNG_GRAY4, IMAGE_GRAYSCALE_KEY, IMAGE_MAX_HEIGHT_KEY,
    IMAGE_MAX_WIDTH_KEY, IMAGE_QUALITY_KEY, imageServerStorageKey, MAX_CHAPTERS_KEY, MAX_SIZE_KEY,
    normalizeImageDimension, normalizeImageQuality, OVERWRITE_EXISTING_KEY, PAD_VOLUME_NUMBERS_KEY,
    PART_LIMIT_CHAPTERS, PART_LIMIT_MODE_KEY, PART_LIMIT_SIZE, RANGE_MODE_CHAPTERS, RANGE_MODE_KEY,
    RANGE_MODE_VOLUMES, readCoverQuality, readFolderSettings, readImageSettings, readPartLimitMode,
    readRangeMode, readSkipCompression, settingsStorage, SKIP_COMPRESSION_KEY
} from '../core/UserSettings.js';
import { serviceRegistry } from '../services/ServiceRegistry.js';
import { $el, createEl, setDisplay } from './DomUtils.js';

const log = createLogger('SettingsController');

/** Кнопки переключателя режима выбора диапазона: id кнопки по режиму. */
const RANGE_MODE_BUTTONS = { [RANGE_MODE_CHAPTERS]: 'rangeModeChapters', [RANGE_MODE_VOLUMES]: 'rangeModeVolumes' };

/** Кнопки переключателя ограничения части файла: id кнопки по режиму. */
const PART_LIMIT_BUTTONS = { [PART_LIMIT_SIZE]: 'partLimitSize', [PART_LIMIT_CHAPTERS]: 'partLimitChapters' };

/** Идентификаторы полей обработки изображений, отключаемых при «Без пережатия». */
const IMAGE_PROCESSING_CONTROL_IDS = [
    'settingsImageFormat', 'settingsImageQuality', 'settingsImageMaxWidth', 'settingsImageMaxHeight',
    'settingsImageGrayscale', 'settingsImageClampLevels', 'settingsImageAutoCrop', 'saveImageSettingsBtn'
];

/** Строки, скрываемые для 4-битного ч/б PNG без потерь (качество % и отдельный флаг Ч/Б). */
const GRAY4_HIDDEN_ROW_IDS = ['imageQualityRow', 'imageGrayscaleRow'];

/**
 * Синглтон-контроллер экрана настроек расширения.
 * @namespace SettingsController
 */
export const SettingsController = {
    /**
     * Инициализирует экран настроек: отрисовывает все секции и навешивает обработчики.
     * @param {function(): void} onBack - Возврат к главному экрану по кнопке "назад".
     * @returns {void}
     */
    init(onBack) {
        this._renderRateLimit();
        this._renderMaxSize();
        this._renderMaxChapters();
        this._renderPartLimitMode();
        this._renderCoverQuality();
        this._renderSkipCompression();
        this._renderImageSettings();
        this._renderFitFb2Images();
        this._renderRangeMode();
        this._renderLibraryFolder();
        this._renderImageServers();
        this._renderPlugins();
        this._renderDebugInfo();
        this._bindEvents(onBack);
    },

    /**
     * Заполняет поле лимита запросов в минуту значением из настроек (storage.local).
     * @returns {Promise<void>}
     */
    async _renderRateLimit() {
        const input = $el('settingsRateLimit');
        if (!input) return;
        input.value = await RateLimitClient.getLimit();
    },

    /**
     * Заполняет поле максимального размера части файла сохранённым значением.
     * @returns {void}
     */
    _renderMaxSize() {
        const input = $el('settingsMaxSize');
        if (!input) return;
        input.value = settingsStorage.get(MAX_SIZE_KEY) || DEFAULT_MAX_SIZE_MB;
    },

    /**
     * Заполняет поле максимального числа глав в части файла сохранённым значением.
     * @returns {void}
     */
    _renderMaxChapters() {
        const input = $el('settingsMaxChapters');
        if (!input) return;
        input.value = settingsStorage.get(MAX_CHAPTERS_KEY) || DEFAULT_MAX_CHAPTERS;
    },

    /**
     * Показывает сохранённый режим ограничения части файла (по размеру/по числу глав).
     * @returns {void}
     */
    _renderPartLimitMode() {
        this._applyPartLimitMode(readPartLimitMode());
    },

    /**
     * Подсвечивает кнопку режима ограничения части файла и показывает поле
     * лимита только для этого режима.
     * @param {'size'|'chapters'} mode - Режим ограничения части файла.
     * @returns {void}
     */
    _applyPartLimitMode(mode) {
        this._highlightMode(PART_LIMIT_BUTTONS, mode);
        setDisplay('maxSizeRow', mode === PART_LIMIT_SIZE ? '' : 'none');
        setDisplay('maxChaptersRow', mode === PART_LIMIT_CHAPTERS ? '' : 'none');
    },

    /**
     * Выбирает сохранённый размер обложек томов (стандартные / оригинал).
     * @returns {void}
     */
    _renderCoverQuality() {
        const select = $el('settingsCoverQuality');
        if (!select) return;
        select.value = readCoverQuality();
    },

    /**
     * Отмечает чекбокс «Без пережатия картинок» согласно сохранённому значению
     * и синхронизирует доступность полей перекодирования изображений.
     * @returns {void}
     */
    _renderSkipCompression() {
        const checkbox = $el('settingsSkipCompression');
        if (!checkbox) return;
        const skipped = readSkipCompression();
        checkbox.checked = skipped;
        this._applySkipCompressionState(skipped);
    },

    /**
     * Включает или блокирует поля конвертации изображений в зависимости от
     * состояния флага «Без пережатия картинок» и скрывает неприменимые для
     * 4-bit PNG строки («Качество %» и «Ч/Б»).
     * @param {boolean} disabled - true, если пережатие отключено.
     * @returns {void}
     */
    _applySkipCompressionState(disabled) {
        $el('imageProcessingFields')?.classList.toggle('is-disabled', disabled);
        const isGray4 = $el('settingsImageFormat')?.value === IMAGE_FORMAT_PNG_GRAY4;
        for (const rowId of GRAY4_HIDDEN_ROW_IDS)
            setDisplay(rowId, isGray4 ? 'none' : '');
        for (const id of IMAGE_PROCESSING_CONTROL_IDS) {
            const el = $el(id);
            if (el) el.disabled = disabled;
        }
    },

    /**
     * Заполняет поля настроек обработки изображений (формат, качество,
     * максимальные ширина/высота, Ч/Б, чистка уровней, автообрезка полей)
     * сохранёнными значениями.
     * @returns {void}
     */
    _renderImageSettings() {
        const { format, quality, maxWidth, maxHeight, grayscale, clampLevels, autoCrop } = readImageSettings();
        const formatSelect = $el('settingsImageFormat');
        if (formatSelect) formatSelect.value = format;
        const qualityInput = $el('settingsImageQuality');
        if (qualityInput) qualityInput.value = quality;
        const widthInput = $el('settingsImageMaxWidth');
        if (widthInput) widthInput.value = maxWidth ? String(maxWidth) : '';
        const heightInput = $el('settingsImageMaxHeight');
        if (heightInput) heightInput.value = maxHeight ? String(maxHeight) : '';
        const grayscaleCheckbox = $el('settingsImageGrayscale');
        if (grayscaleCheckbox) grayscaleCheckbox.checked = grayscale;
        const clampCheckbox = $el('settingsImageClampLevels');
        if (clampCheckbox) clampCheckbox.checked = clampLevels;
        const autoCropCheckbox = $el('settingsImageAutoCrop');
        if (autoCropCheckbox) autoCropCheckbox.checked = autoCrop;
        this._applySkipCompressionState(readSkipCompression());
    },

    /**
     * Нормализует и сохраняет числовые параметры обработки изображений
     * (качество, максимальные ширину и высоту).
     * @returns {void}
     */
    _saveImageNumericSettings() {
        const qualityInput = $el('settingsImageQuality');
        if (qualityInput) {
            const quality = normalizeImageQuality(qualityInput.value);
            qualityInput.value = quality;
            settingsStorage.set(IMAGE_QUALITY_KEY, quality);
        }

        for (const [id, key] of [
            ['settingsImageMaxWidth', IMAGE_MAX_WIDTH_KEY],
            ['settingsImageMaxHeight', IMAGE_MAX_HEIGHT_KEY]
        ]) {
            const input = $el(id);
            if (!input) continue;
            const dim = normalizeImageDimension(input.value);
            const text = dim ? String(dim) : '';
            input.value = text;
            settingsStorage.set(key, text);
        }
    },

    /**
     * Навешивает обработчики на поля секции обработки изображений.
     * @returns {void}
     */
    _bindImageSettings() {
        const coverQualitySelect = $el('settingsCoverQuality');
        if (coverQualitySelect) {
            coverQualitySelect.addEventListener('change', () =>
                settingsStorage.set(COVER_QUALITY_KEY, coverQualitySelect.value));
        }

        const formatSelect = $el('settingsImageFormat');
        if (formatSelect) {
            formatSelect.addEventListener('change', () => {
                settingsStorage.set(IMAGE_FORMAT_KEY, formatSelect.value);
                this._applySkipCompressionState(readSkipCompression());
            });
        }

        for (const [id, key] of [
            ['settingsImageGrayscale', IMAGE_GRAYSCALE_KEY],
            ['settingsImageClampLevels', IMAGE_CLAMP_LEVELS_KEY],
            ['settingsImageAutoCrop', IMAGE_AUTO_CROP_KEY]
        ]) {
            const checkbox = $el(id);
            if (checkbox) checkbox.addEventListener('change', () => settingsStorage.set(key, checkbox.checked));
        }

        for (const id of ['settingsImageQuality', 'settingsImageMaxWidth', 'settingsImageMaxHeight'])
            $el(id)?.addEventListener('change', () => this._saveImageNumericSettings());

        const saveBtn = $el('saveImageSettingsBtn');
        if (saveBtn) {
            saveBtn.addEventListener('click', () => {
                this._saveImageNumericSettings();
                const original = saveBtn.textContent;
                saveBtn.textContent = '✓ Сохранено';
                saveBtn.disabled = true;
                setTimeout(() => {
                    saveBtn.textContent = original;
                    saveBtn.disabled = readSkipCompression();
                }, 1500);
            });
        }
    },

    /**
     * Отмечает чекбокс вписывания изображений FB2 в страницу согласно сохранённому значению.
     * @returns {void}
     */
    _renderFitFb2Images() {
        const checkbox = $el('settingsFitFb2Images');
        if (!checkbox) return;
        checkbox.checked = settingsStorage.get(FIT_FB2_IMAGES_KEY) === 'true';
    },

    /**
     * Отрисовывает выбор сервера изображений для каждого зарегистрированного
     * сервиса, у которого в конфиге описано больше одного сервера (`imageServers`).
     * @returns {void}
     */
    _renderImageServers() {
        const list = $el('imageServersList');
        if (!list) return;

        const configurable = serviceRegistry.getAllServices().filter(service => {
            const servers = service?.config?.imageServers;
            return servers && Object.keys(servers).length > 1;
        });

        list.replaceChildren();
        if (!configurable.length) {
            setDisplay('imageServersSection', 'none');
            return;
        }

        setDisplay('imageServersSection', '');
        configurable.forEach(service => list.appendChild(this._createImageServerRow(service)));
    },

    /**
     * Создаёт строку настройки с выпадающим списком серверов изображений для сервиса.
     * @param {{name: string, config: {label?: string, imageServers: Object<string, {label?: string}>,
     * defaultImageServer?: string}}} service - Экземпляр сервиса.
     * @returns {HTMLElement} DOM-элемент строки настройки.
     */
    _createImageServerRow(service) {
        const { name, config } = service;
        const storageKey = imageServerStorageKey(name);
        const entries = Object.entries(config.imageServers);
        const selectId = `settingsImageServer_${name}`;

        const row = createEl('div', { className: 'settings-row settings-server-row' });
        row.appendChild(createEl('label', {
            className: 'settings-label',
            text: config.label || name,
            attrs: { for: selectId }
        }));

        const select = createEl('select', {
            className: 'settings-select',
            attrs: { id: selectId }
        });

        for (const [key, server] of entries)
            select.appendChild(createEl('option', { text: server?.label || key, attrs: { value: key } }));

        const saved = settingsStorage.get(storageKey);
        const fallback = config.defaultImageServer || 'compression';
        const [[firstKey]] = entries;
        let initial = firstKey;
        if (saved && Object.hasOwn(config.imageServers, saved)) initial = saved;
        else if (Object.hasOwn(config.imageServers, fallback)) initial = fallback;
        select.value = initial;

        select.addEventListener('change', () => settingsStorage.set(storageKey, select.value));
        row.appendChild(select);
        return row;
    },

    /**
     * Подсвечивает активную кнопку режима диапазона (по главам/по томам)
     * согласно сохранённому значению.
     * @returns {void}
     */
    _renderRangeMode() {
        this._highlightMode(RANGE_MODE_BUTTONS, readRangeMode());
    },

    /**
     * Подсвечивает в переключателе кнопку выбранного режима.
     * @param {Object<string, string>} buttons - id кнопки по режиму.
     * @param {string} mode - Выбранный режим.
     * @returns {void}
     */
    _highlightMode(buttons, mode) {
        for (const [value, id] of Object.entries(buttons))
            $el(id)?.classList.toggle('active', value === mode);
    },

    /**
     * Привязывает кнопки переключателя: по клику режим сохраняется в настройки
     * и применяется к экрану.
     * @param {Object<string, string>} buttons - id кнопки по режиму.
     * @param {string} key - Ключ настройки режима.
     * @param {function(string): void} apply - Применяет выбранный режим к экрану.
     * @returns {void}
     */
    _bindModeToggle(buttons, key, apply) {
        for (const [mode, id] of Object.entries(buttons)) {
            $el(id)?.addEventListener('click', () => {
                settingsStorage.set(key, mode);
                apply(mode);
            });
        }
    },

    /**
     * Загружает список установленных плагинов через PluginManager и отрисовывает
     * их карточки, либо показывает заглушку, если плагинов нет.
     * @returns {Promise<void>}
     */
    async _renderPlugins() {
        const list = $el('pluginList');
        if (!list) return;

        list.replaceChildren();

        const plugins = await PluginManager.list();

        if (!plugins.length) {
            setDisplay('pluginEmpty', 'block');
            return;
        }

        setDisplay('pluginEmpty', 'none');
        plugins.forEach(plugin => list.appendChild(this._createPluginCard(plugin)));
    },

    /**
     * Создаёт DOM-карточку плагина с переключателем включения/отключения
     * и кнопкой удаления.
     * @param {{id: string, name: string, enabled?: boolean}} plugin - Данные плагина.
     * @returns {HTMLElement} Собранный DOM-элемент карточки плагина.
     */
    _createPluginCard(plugin) {
        const card = createEl('div', { className: 'plugin-card' });

        const info = createEl('div', { className: 'plugin-info' });
        info.appendChild(createEl('span', { className: 'plugin-name', text: plugin.name }));
        card.appendChild(info);

        const actions = createEl('div', { className: 'plugin-actions' });

        const toggle = createEl('input', {
            className: 'plugin-toggle',
            attrs: { type: 'checkbox', title: 'Включить/отключить' }
        });
        toggle.checked = plugin.enabled !== false;
        toggle.addEventListener('change', async () => {
            await PluginManager.toggle(plugin.id, toggle.checked);
        });

        const removeBtn = createEl('button', {
            className: 'plugin-remove-btn',
            text: '✕',
            attrs: { title: 'Удалить плагин' }
        });
        removeBtn.addEventListener('click', async () => {
            await PluginManager.remove(plugin.id);
            await this._renderPlugins();
        });

        actions.appendChild(toggle);
        actions.appendChild(removeBtn);
        card.appendChild(actions);

        return card;
    },

    /**
     * Собирает отладочную информацию (версия расширения, браузер, ОС, User-Agent,
     * число записей журнала ошибок) и выводит её строками "название - значение".
     * Сами записи журнала попадают только в текст, копируемый для отчёта.
     * @returns {Promise<void>}
     */
    async _renderDebugInfo() {
        const list = $el('debugInfoList');
        if (!list) return;

        const items = await collectDiagnostics();
        list.replaceChildren(...items.map(({ label, value }) => {
            const row = createEl('div', { className: 'debug-info-row' });
            row.appendChild(createEl('span', { className: 'debug-info-label', text: label }));
            row.appendChild(createEl('span', { className: 'debug-info-value', text: value }));
            return row;
        }));
    },

    /**
     * Копирует отладочную информацию в буфер обмена текстом для отчёта об ошибке
     * и на время показывает на кнопке результат копирования.
     * @param {HTMLButtonElement} button - Кнопка копирования.
     * @returns {Promise<void>}
     */
    async _copyDebugInfo(button) {
        let result = 'Скопировано';
        try {
            await navigator.clipboard.writeText(formatDiagnostics(await collectDiagnostics()));
        } catch (e) {
            log.warn('Failed to copy debug info:', e);
            result = 'Не удалось скопировать';
        }

        const original = button.textContent;
        button.textContent = result;
        button.disabled = true;
        setTimeout(() => {
            button.textContent = original;
            button.disabled = false;
        }, 1500);
    },

    /**
     * Отрисовывает настройки папки библиотеки и именования файлов томов.
     * @returns {Promise<void>}
     */
    async _renderLibraryFolder() {
        const hasPicker = typeof globalThis.showDirectoryPicker === 'function';
        setDisplay('pickLibraryFolderBtn', hasPicker ? '' : 'none');

        const hintEl = $el('libraryFolderHint');
        if (hintEl && !hasPicker) {
            hintEl.textContent = 'Выбор произвольной папки доступен только в Chrome/Edge. '
                + 'В Firefox можно указать подпапку в Загрузках ниже.';
        }

        const { subfolder, createSeriesFolder, padVolumeNumbers, overwriteExisting } = readFolderSettings();
        const subInput = $el('settingsDownloadSubfolder');
        if (subInput) subInput.value = subfolder;

        const createBox = $el('settingsCreateSeriesFolder');
        if (createBox) createBox.checked = createSeriesFolder;

        const padBox = $el('settingsPadVolumeNumbers');
        if (padBox) padBox.checked = padVolumeNumbers;

        const overwriteBox = $el('settingsOverwriteExisting');
        if (overwriteBox) overwriteBox.checked = overwriteExisting;

        const saved = hasPicker ? await loadLibraryRoot() : null;
        this._updateLibraryFolderLabel(saved);
    },

    /**
     * Обновляет подпись выбранной папки библиотеки и видимость кнопки сброса.
     * @param {?FileSystemDirectoryHandle} handle - Сохранённый дескриптор папки.
     * @returns {void}
     */
    _updateLibraryFolderLabel(handle) {
        const nameEl = $el('libraryFolderName');
        if (nameEl) nameEl.textContent = handle ? handle.name : 'Не выбрана';
        setDisplay('clearLibraryFolderBtn', handle ? '' : 'none');
    },

    /**
     * Навешивает обработчики секции «Папка библиотеки».
     * @returns {void}
     */
    _bindLibraryFolder() {
        const pickBtn = $el('pickLibraryFolderBtn');
        if (pickBtn) {
            pickBtn.addEventListener('click', async () => {
                try {
                    const dirHandle = await globalThis.showDirectoryPicker({ mode: 'readwrite' });
                    await saveLibraryRoot(dirHandle);
                    this._updateLibraryFolderLabel(dirHandle);
                } catch (e) {
                    if (e?.name !== 'AbortError') log.warn('Failed to pick library folder:', e);
                }
            });
        }

        const clearBtn = $el('clearLibraryFolderBtn');
        if (clearBtn) {
            clearBtn.addEventListener('click', async () => {
                await clearLibraryRoot();
                this._updateLibraryFolderLabel(null);
            });
        }

        const subInput = $el('settingsDownloadSubfolder');
        if (subInput) {
            subInput.addEventListener('change', () => {
                const value = subInput.value.trim();
                if (value) settingsStorage.set(DOWNLOAD_SUBFOLDER_KEY, value);
                else settingsStorage.remove(DOWNLOAD_SUBFOLDER_KEY);
            });
        }

        const createBox = $el('settingsCreateSeriesFolder');
        if (createBox) {
            createBox.addEventListener('change', () =>
                settingsStorage.set(CREATE_SERIES_FOLDER_KEY, createBox.checked));
        }

        const padBox = $el('settingsPadVolumeNumbers');
        if (padBox) {
            padBox.addEventListener('change', () =>
                settingsStorage.set(PAD_VOLUME_NUMBERS_KEY, padBox.checked));
        }

        const overwriteBox = $el('settingsOverwriteExisting');
        if (overwriteBox) {
            overwriteBox.addEventListener('change', () =>
                settingsStorage.set(OVERWRITE_EXISTING_KEY, overwriteBox.checked));
        }
    },

    /**
     * Навешивает обработчики на все элементы управления экрана настроек: кнопку
     * "назад", сохранение лимита запросов и лимитов части файла (размер и число глав),
     * переключение режима ограничения части, режима диапазона глав/томов, загрузку
     * файла нового плагина и копирование отладочной информации.
     * @param {function(): void} onBack - Возврат к главному экрану.
     * @returns {void}
     */
    _bindEvents(onBack) {
        const backBtn = $el('settingsBackBtn');
        if (backBtn) {
            backBtn.addEventListener('click', () => {
                if (new URLSearchParams(window.location.search).has('settings'))
                    return window.close();
                const logoInfo = $el('logoInfo');
                if (logoInfo) logoInfo.textContent = '';
                if (onBack) onBack();
                else log.error('onBack callback not provided');
            });
        }

        const saveBtn = $el('saveRateLimitBtn');
        const rateLimitInput = $el('settingsRateLimit');
        if (saveBtn && rateLimitInput) {
            saveBtn.addEventListener('click', async () => {
                rateLimitInput.value = await RateLimitClient.setLimit(rateLimitInput.value);

                const original = saveBtn.textContent;
                saveBtn.textContent = '✓ Сохранено';
                saveBtn.disabled = true;
                setTimeout(() => {
                    saveBtn.textContent = original;
                    saveBtn.disabled = false;
                }, 1500);
            });
        }

        const saveMaxSizeBtn = $el('saveMaxSizeBtn');
        const maxSizeInput = $el('settingsMaxSize');
        if (saveMaxSizeBtn && maxSizeInput) {
            saveMaxSizeBtn.addEventListener('click', () => {
                let val = parseInt(maxSizeInput.value);
                if (isNaN(val) || val < 1) val = 1;
                maxSizeInput.value = val;
                settingsStorage.set(MAX_SIZE_KEY, val);

                const maxChaptersInput = $el('settingsMaxChapters');
                if (maxChaptersInput) {
                    let chapters = parseInt(maxChaptersInput.value);
                    if (isNaN(chapters) || chapters < 1) chapters = 1;
                    maxChaptersInput.value = chapters;
                    settingsStorage.set(MAX_CHAPTERS_KEY, chapters);
                }

                const original = saveMaxSizeBtn.textContent;
                saveMaxSizeBtn.textContent = '✓ Сохранено';
                saveMaxSizeBtn.disabled = true;
                setTimeout(() => {
                    saveMaxSizeBtn.textContent = original;
                    saveMaxSizeBtn.disabled = false;
                }, 1500);
            });
        }

        const skipCompressionCheckbox = $el('settingsSkipCompression');
        if (skipCompressionCheckbox) {
            skipCompressionCheckbox.addEventListener('change', () => {
                settingsStorage.set(SKIP_COMPRESSION_KEY, skipCompressionCheckbox.checked);
                this._applySkipCompressionState(skipCompressionCheckbox.checked);
            });
        }

        this._bindImageSettings();
        this._bindLibraryFolder();

        const fitFb2ImagesCheckbox = $el('settingsFitFb2Images');
        if (fitFb2ImagesCheckbox) {
            fitFb2ImagesCheckbox.addEventListener('change', () =>
                settingsStorage.set(FIT_FB2_IMAGES_KEY, fitFb2ImagesCheckbox.checked));
        }

        this._bindModeToggle(PART_LIMIT_BUTTONS, PART_LIMIT_MODE_KEY, mode => this._applyPartLimitMode(mode));
        this._bindModeToggle(RANGE_MODE_BUTTONS, RANGE_MODE_KEY, mode => this._highlightMode(RANGE_MODE_BUTTONS, mode));

        const fileInput = $el('pluginFileInput');
        if (fileInput) {
            fileInput.addEventListener('change', async () => {
                const file = fileInput.files && fileInput.files[0];
                if (!file) return;
                const code = await file.text();
                const name = file.name.replace(/\.js$/i, '');
                await PluginManager.save({
                    id: PluginManager.generateId(),
                    name,
                    code,
                    enabled: true
                });
                fileInput.value = '';
                await this._renderPlugins();
            });
        }

        const copyDebugInfoBtn = $el('copyDebugInfoBtn');
        if (copyDebugInfoBtn)
            copyDebugInfoBtn.addEventListener('click', () => this._copyDebugInfo(copyDebugInfoBtn));
    }
};
