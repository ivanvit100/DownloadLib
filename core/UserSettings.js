/**
 * DownloadLib core module
 * Keys, defaults and storage of the user settings of extension pages
 * @module core/UserSettings
 * @license MIT
 * @author ivanvit
 * @version 1.1.2
 */

import { SafeStorage } from './Storage.js';

/** Формат экспорта, выбранный в попапе (копия в storage.local нужна кнопке на сайте). */
export const FORMAT_STORAGE_KEY = 'manga_parser_selected_format';

/** Галочка «Разделять страницы» в попапе. */
export const SPLIT_PAGES_KEY = 'manga_parser_split_pages';

/** Режим ограничения части файла: PART_LIMIT_SIZE или PART_LIMIT_CHAPTERS. */
export const PART_LIMIT_MODE_KEY = 'manga_parser_part_limit_mode';

/** Максимальный размер части файла в мегабайтах. */
export const MAX_SIZE_KEY = 'manga_parser_max_size_mb';

/** Максимальное число глав в части файла. */
export const MAX_CHAPTERS_KEY = 'manga_parser_max_chapters';

/** Режим выбора диапазона: RANGE_MODE_CHAPTERS или RANGE_MODE_VOLUMES. */
export const RANGE_MODE_KEY = 'manga_parser_range_mode';

/** Вписывание изображений FB2 в страницу. */
export const FIT_FB2_IMAGES_KEY = 'manga_parser_fit_fb2_images';

/** Скачивать изображения без повторного сжатия на клиенте (оригинал с сервера). */
export const SKIP_COMPRESSION_KEY = 'manga_parser_skip_compression';

/** Формат перекодирования изображений: JPEG, WebP или 4-битный ч/б PNG. */
export const IMAGE_FORMAT_KEY = 'manga_parser_image_format';

/** Качество сжатия изображений в процентах (MIN_IMAGE_QUALITY..MAX_IMAGE_QUALITY). */
export const IMAGE_QUALITY_KEY = 'manga_parser_image_quality';

/** Максимальная ширина страницы в пикселях (пусто/0 — без ограничения). */
export const IMAGE_MAX_WIDTH_KEY = 'manga_parser_image_max_width';

/** Максимальная высота страницы в пикселях (пусто/0 — без ограничения). */
export const IMAGE_MAX_HEIGHT_KEY = 'manga_parser_image_max_height';

/** Преобразование страниц в оттенки серого (Ч/Б) для чёрно-белых читалок. */
export const IMAGE_GRAYSCALE_KEY = 'manga_parser_image_grayscale';

/** Чистка шума у краёв уровней (ClampBW: <=10 -> 0, >=245 -> 255) для E-Ink. */
export const IMAGE_CLAMP_LEVELS_KEY = 'manga_parser_image_clamp_levels';

/** Автообрезка пустых белых полей по краям страниц манги до ресайза. */
export const IMAGE_AUTO_CROP_KEY = 'manga_parser_image_auto_crop';

/** Размер загружаемых обложек томов: COVER_QUALITY_DEFAULT или COVER_QUALITY_ORIG. */
export const COVER_QUALITY_KEY = 'manga_parser_cover_quality';

/** Относительная подпапка внутри папки загрузок браузера (fallback, если не выбрана библиотека). */
export const DOWNLOAD_SUBFOLDER_KEY = 'manga_parser_download_subfolder';

/** Создавать отдельную подпапку с названием манги внутри папки библиотеки / подпапки. */
export const CREATE_SERIES_FOLDER_KEY = 'manga_parser_create_series_folder';

/** Добавлять ведущие нули к однозначным номерам томов (`Том_01` вместо `Том_1`). */
export const PAD_VOLUME_NUMBERS_KEY = 'manga_parser_pad_volume_numbers';

/** Перезаписывать существующие файлы при совпадении имени (conflictAction: 'overwrite'). */
export const OVERWRITE_EXISTING_KEY = 'manga_parser_overwrite_existing';

/** Стандартная обложка (~375px), минимальный трафик. */
export const COVER_QUALITY_DEFAULT = 'default';

/** Оригинальная обложка (HD), сжимается под выбранное разрешение, если не отключено пережатие. */
export const COVER_QUALITY_ORIG = 'orig';

/** Сжатие изображений в JPEG (по умолчанию, совместимо со всеми форматами книг). */
export const IMAGE_FORMAT_JPEG = 'image/jpeg';

/** Сжатие изображений в WebP (используется для CBZ и ZIP). */
export const IMAGE_FORMAT_WEBP = 'image/webp';

/** 4-битный ч/б PNG (16 градаций E-Ink без потерь, совместим с CBZ, EPUB, FB2, ZIP). */
export const IMAGE_FORMAT_PNG_GRAY4 = 'image/png+gray4';

/** Допустимые значения настройки формата изображений. */
const VALID_IMAGE_FORMATS = new Set([IMAGE_FORMAT_JPEG, IMAGE_FORMAT_WEBP, IMAGE_FORMAT_PNG_GRAY4]);

/** Качество сжатия изображений по умолчанию, %. */
export const DEFAULT_IMAGE_QUALITY = 92;

/** Минимальное допустимое качество сжатия изображений, %. */
export const MIN_IMAGE_QUALITY = 50;

/** Максимальное допустимое качество сжатия изображений, %. */
export const MAX_IMAGE_QUALITY = 100;

/** Минимальное допустимое ограничение стороны изображения, px. */
export const MIN_IMAGE_DIMENSION = 100;

/** Максимальное допустимое ограничение стороны изображения, px. */
export const MAX_IMAGE_DIMENSION = 10000;

/** Часть файла ограничивается оценочным размером. */
export const PART_LIMIT_SIZE = 'size';

/** Часть файла ограничивается числом глав. */
export const PART_LIMIT_CHAPTERS = 'chapters';

/** Диапазон выбирается по главам. */
export const RANGE_MODE_CHAPTERS = 'chapters';

/** Диапазон выбирается по томам. */
export const RANGE_MODE_VOLUMES = 'volumes';

/** Максимальный размер части файла по умолчанию, МБ. */
export const DEFAULT_MAX_SIZE_MB = 200;

/** Максимальное число глав в части файла по умолчанию. */
export const DEFAULT_MAX_CHAPTERS = 50;

/** Хранилище настроек страниц расширения: localStorage через SafeStorage. */
export const settingsStorage = new SafeStorage();

/**
 * Читает режим ограничения части файла.
 * @returns {'size'|'chapters'} PART_LIMIT_CHAPTERS, если он сохранён, иначе PART_LIMIT_SIZE.
 */
export function readPartLimitMode() {
    return settingsStorage.get(PART_LIMIT_MODE_KEY) === PART_LIMIT_CHAPTERS ? PART_LIMIT_CHAPTERS : PART_LIMIT_SIZE;
}

/**
 * Читает режим выбора диапазона глав.
 * @returns {'chapters'|'volumes'} RANGE_MODE_VOLUMES, если он сохранён, иначе RANGE_MODE_CHAPTERS.
 */
export function readRangeMode() {
    return settingsStorage.get(RANGE_MODE_KEY) === RANGE_MODE_VOLUMES ? RANGE_MODE_VOLUMES : RANGE_MODE_CHAPTERS;
}

/**
 * Читает настройку отключения повторного сжатия изображений на клиенте.
 * @returns {boolean} true, если изображения нужно сохранять без пережатия.
 */
export function readSkipCompression() {
    return settingsStorage.get(SKIP_COMPRESSION_KEY) === 'true';
}

/**
 * Возвращает ключ localStorage для выбранного сервера изображений сервиса.
 * @param {string} serviceName - Ключ сервиса (например, 'mangalib').
 * @returns {string} Ключ настройки.
 */
export function imageServerStorageKey(serviceName) {
    return `${serviceName}_image_server`;
}

/**
 * Приводит качество сжатия к целому числу в диапазоне MIN..MAX_IMAGE_QUALITY.
 * @param {*} value - Сырое значение из ввода или хранилища.
 * @returns {number} Нормализованное качество в процентах (DEFAULT_IMAGE_QUALITY для нечисел).
 */
export function normalizeImageQuality(value) {
    const parsed = parseInt(value, 10);
    if (Number.isNaN(parsed)) return DEFAULT_IMAGE_QUALITY;
    return Math.min(MAX_IMAGE_QUALITY, Math.max(MIN_IMAGE_QUALITY, parsed));
}

/**
 * Приводит ограничение ширины или высоты к целому числу в диапазоне
 * MIN..MAX_IMAGE_DIMENSION, либо к 0 (без ограничения), если поле пустое или <= 0.
 * @param {*} value - Сырое значение из ввода или хранилища.
 * @returns {number} Ограничение в пикселях, либо 0, если ограничение выключено.
 */
export function normalizeImageDimension(value) {
    const parsed = parseInt(value, 10);
    if (Number.isNaN(parsed) || parsed <= 0) return 0;
    return Math.min(MAX_IMAGE_DIMENSION, Math.max(MIN_IMAGE_DIMENSION, parsed));
}

/**
 * Читает настройку качества загружаемых обложек томов.
 * @returns {'default'|'orig'} COVER_QUALITY_ORIG, если выбран оригинал, иначе COVER_QUALITY_DEFAULT.
 */
export function readCoverQuality() {
    return settingsStorage.get(COVER_QUALITY_KEY) === COVER_QUALITY_ORIG
        ? COVER_QUALITY_ORIG
        : COVER_QUALITY_DEFAULT;
}

/**
 * Читает пользовательские настройки перекодирования изображений: формат,
 * качество, максимальные габариты страницы, Ч/Б, чистку уровней и автообрезку полей.
 * @returns {{format: 'image/jpeg'|'image/webp'|'image/png+gray4', quality: number, maxWidth: number,
 * maxHeight: number, grayscale: boolean, clampLevels: boolean, autoCrop: boolean}} Параметры обработки.
 */
export function readImageSettings() {
    const storedFormat = settingsStorage.get(IMAGE_FORMAT_KEY);
    return {
        format: VALID_IMAGE_FORMATS.has(storedFormat) ? storedFormat : IMAGE_FORMAT_JPEG,
        quality: normalizeImageQuality(settingsStorage.get(IMAGE_QUALITY_KEY)),
        maxWidth: normalizeImageDimension(settingsStorage.get(IMAGE_MAX_WIDTH_KEY)),
        maxHeight: normalizeImageDimension(settingsStorage.get(IMAGE_MAX_HEIGHT_KEY)),
        grayscale: settingsStorage.get(IMAGE_GRAYSCALE_KEY) === 'true',
        clampLevels: settingsStorage.get(IMAGE_CLAMP_LEVELS_KEY) === 'true',
        autoCrop: settingsStorage.get(IMAGE_AUTO_CROP_KEY) === 'true'
    };
}

/**
 * Читает настройки папок и именования файлов томов:
 * подпапку в Загрузках (fallback), создание подпапки по названию манги
 * (включено по умолчанию), ведущие нули в номере тома (`Том_01`) и
 * перезапись существующих файлов при совпадении имени.
 * @returns {{subfolder: string, createSeriesFolder: boolean, padVolumeNumbers: boolean,
 * overwriteExisting: boolean}}
 */
export function readFolderSettings() {
    const createRaw = settingsStorage.get(CREATE_SERIES_FOLDER_KEY);
    return {
        subfolder: (settingsStorage.get(DOWNLOAD_SUBFOLDER_KEY) || '').trim(),
        createSeriesFolder: createRaw === null ? true : createRaw === 'true',
        padVolumeNumbers: settingsStorage.get(PAD_VOLUME_NUMBERS_KEY) === 'true',
        overwriteExisting: settingsStorage.get(OVERWRITE_EXISTING_KEY) === 'true'
    };
}

/**
 * Читает лимит части файла: по размеру или по числу глав.
 * @returns {{maxSizeMB: number, maxChapters: number}} Лимит размера в мегабайтах и
 * лимит числа глав; maxChapters равен 0, если части ограничиваются по размеру.
 */
export function readPartLimit() {
    const maxSizeMB = parseInt(settingsStorage.get(MAX_SIZE_KEY)) || DEFAULT_MAX_SIZE_MB;
    const maxChapters = readPartLimitMode() === PART_LIMIT_CHAPTERS
        ? parseInt(settingsStorage.get(MAX_CHAPTERS_KEY)) || DEFAULT_MAX_CHAPTERS
        : 0;
    return { maxSizeMB, maxChapters };
}
