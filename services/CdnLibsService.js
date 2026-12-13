/**
 * DownloadLib service module
 * Common base of manga services on the cdnlibs.org API whose chapters are page images
 * @module services/CdnLibsService
 * @license MIT
 * @author ivanvit
 * @version 1.1.2
 */

import { ImageCompressor, PAGE_ASPECT } from '../core/ImageCompressor.js';
import { createLogger } from '../core/ConsoleLogger.js';
import { imageErrorText } from '../core/DeferredQueue.js';
import { NoServiceTabError } from '../core/TabNetwork.js';
import { imageServerStorageKey, settingsStorage } from '../core/UserSettings.js';
import { BaseService } from './BaseService.js';

/** Сколько страниц главы загружается одновременно. */
const PAGE_CONCURRENCY = 5;

/**
 * Возвращает путь или URL страницы из ссылки любой формы: строки либо объекта
 * страницы из API с полем filename, url, image или src.
 * @param {*} ref - Ссылка на страницу.
 * @returns {?string} Путь или URL страницы, либо null, если ссылки нет.
 */
function pageRef(ref) {
    if (ref == null || ref === '') return null;
    if (typeof ref !== 'object') return String(ref);
    const value = ref.filename || ref.url || ref.image || ref.src;
    return value ? String(value) : null;
}

/**
 * Проверяет, что ошибку нельзя превращать в «страница не загрузилась»: без вкладки
 * сервиса не загрузится ни одна страница, а остановленную загрузку не продолжают.
 * @param {*} error - Ошибка.
 * @returns {boolean}
 */
function isFatal(error) {
    return error instanceof NoServiceTabError || !!error?.aborted;
}

/**
 * Общая база сервисов манги на API cdnlibs.org (MangaLib и сервисные плагины
 * с @dl-service-config): страницы глав — изображения на CDN сервиса.
 * Смысл полей конфига: imagesDomain, imageServers {domain, label, compress},
 * defaultImageServer, splitLongImages, maxImageHeight.
 */
export class CdnLibsService extends BaseService {
    /**
     * Извлекает страницы главы в унифицированном виде.
     * @param {object} content - Сырое содержимое главы от API.
     * @returns {{type: 'image', src: string}[]} Страницы как изображения.
     */
    extractText(content) {
        return this.extractPages(content)
            .map(page => ({ type: 'image', src: pageRef(page) ?? String(page) }));
    }

    /**
     * Возвращает сервер изображений: выбранный пользователем
     * (localStorage['<name>_image_server']), иначе defaultImageServer, иначе
     * 'compression' из imageServers конфига; без imageServers — imagesDomain
     * со сжатием.
     * @returns {{domain: string, compress?: boolean, label?: string}} Сервер изображений.
     */
    _activeServer() {
        const { imageServers, imagesDomain, defaultImageServer } = this.config;
        const fallback = { domain: imagesDomain || '', compress: true };
        if (!imageServers) return fallback;
        const selected = settingsStorage.get(imageServerStorageKey(this.name));
        return imageServers[selected || defaultImageServer || 'compression'] || imageServers.compression || fallback;
    }

    /**
     * Возвращает список серверов изображений в порядке приоритета: сначала
     * активный сервер, затем остальные серверы конфига с отличающимся доменом
     * (используются как запасные при ошибке HTTP/сети).
     * @returns {{domain: string, compress?: boolean, label?: string}[]} Кандидаты серверов.
     */
    _serverCandidates() {
        const active = this._activeServer();
        const result = [active];
        const seen = new Set([active.domain]);

        if (this.config.imageServers && typeof this.config.imageServers === 'object') {
            for (const server of Object.values(this.config.imageServers)) {
                if (server?.domain && !seen.has(server.domain)) {
                    seen.add(server.domain);
                    result.push(server);
                }
            }
        }

        return result;
    }

    /**
     * Строит абсолютный URL страницы на указанном домене CDN: готовый URL
     * возвращается как есть, путь (включая «//путь») дополняется доменом.
     * @param {string} path - Нормализованный путь или URL страницы.
     * @param {string} domain - Базовый домен CDN.
     * @returns {string} Абсолютный URL страницы.
     */
    _buildPageUrl(path, domain) {
        if (/^https?:\/\//i.test(path)) return path;
        const normalized = path.startsWith('//') ? path.slice(1) : path;
        return normalized.startsWith('/') ? `${domain}${normalized}` : `${domain}/${normalized}`;
    }

    /**
     * Строит абсолютный URL страницы: готовый URL возвращается как есть, путь
     * (в том числе «//путь» из ответа API) дополняется доменом сервера изображений.
     * @param {*} ref - Ссылка на страницу (строка или объект страницы).
     * @returns {?string} Абсолютный URL, либо null, если ссылки нет.
     */
    resolvePageUrl(ref) {
        const path = pageRef(ref);
        if (!path) return null;
        return this._buildPageUrl(path, this._activeServer().domain);
    }

    /**
     * Загружает страницу и обрабатывает её: вписывает в габариты, перекодирует и,
     * если включено и в конфиге, и в настройке загрузки, режет длинное изображение
     * на части (не выше страницы A4 и maxImageHeight). При ошибке активного сервера
     * пробует запасные серверы из imageServers. Активный сервер с compress:false
     * или опция skipCompression (без imageFit) отдают страницу без пережатия;
     * при фолбэке на запасной сервер с compress:false пережатие сохраняется,
     * если пользователь не включил skipCompression.
     * @param {*} ref - Ссылка на страницу.
     * @param {{compressionFormat?: string, compressionQuality?: number, imageFit?: ?object,
     * splitLongImages?: boolean, skipCompression?: boolean}} [options] - Параметры обработки.
     * @param {?Map<string, object[]>} [cache] - Кэш уже загруженных страниц главы.
     * @returns {Promise<?{base64: string, contentType: string}[]>} Части страницы,
     * либо null, если её не удалось загрузить.
     * @throws {NoServiceTabError} Если открытой вкладки сервиса нет.
     */
    async loadPage(ref, options = {}, cache = null) {
        const path = pageRef(ref);
        if (!path) {
            createLogger(this.name).warn('Could not resolve page url for', ref);
            return null;
        }

        const primaryUrl = this._buildPageUrl(path, this._activeServer().domain);
        if (cache?.has(primaryUrl)) return cache.get(primaryUrl);

        const candidates = /^https?:\/\//i.test(path) ? [this._activeServer()] : this._serverCandidates();
        const fetched = await this._fetchFromCandidates(path, candidates);
        if (!fetched) return null;

        const parts = await this._processFetchedPage(fetched, options);
        cache?.set(primaryUrl, parts);
        return parts;
    }

    /**
     * Обрабатывает загруженную страницу: пропускает ImageCompressor без imageFit,
     * если включён skipCompression или сам выбранный (не запасной) сервер помечен
     * compress:false; иначе сжимает, вписывает и при необходимости режет длинное
     * изображение.
     * @param {{response: object, server: object, isFallback?: boolean}} fetched -
     * Ответ, сервер и признак фолбэка.
     * @param {object} [options] - Параметры обработки (см. loadPage).
     * @returns {Promise<{base64: string, contentType: string}[]>} Части страницы.
     */
    _processFetchedPage({ response, server, isFallback }, {
        compressionFormat = 'image/jpeg', compressionQuality = 0.92, imageFit = null,
        splitLongImages = false, skipCompression = false, grayscale = false,
        clampLevels = false, autoCrop = false
    }) {
        const contentType = response.contentType || 'image/jpeg';
        const bypassCompression = !imageFit && (skipCompression || (!isFallback && server.compress === false));
        if (bypassCompression)
            return Promise.resolve([{ base64: response.base64, contentType }]);

        const split = splitLongImages && this.config.splitLongImages;
        return ImageCompressor.process(response.base64, contentType, {
            format: compressionFormat,
            quality: compressionQuality,
            ...imageFit,
            ...(grayscale ? { grayscale: true } : {}),
            ...(clampLevels ? { clampLevels: true } : {}),
            ...(autoCrop ? { autoCrop: true } : {}),
            ...(split ? { splitAspect: PAGE_ASPECT, maxPartHeight: this.config.maxImageHeight || Infinity } : {})
        });
    }

    /**
     * Последовательно пытается загрузить страницу с серверов-кандидатов до первого
     * успешного ответа.
     * @param {string} path - Путь или абсолютный URL страницы.
     * @param {{domain: string, compress?: boolean}[]} candidates - Серверы в порядке приоритета.
     * @returns {Promise<?{response: object, server: object, isFallback: boolean}>}
     * Успешный ответ, его сервер и признак фолбэка, либо null.
     */
    async _fetchFromCandidates(path, candidates) {
        for (let i = 0; i < candidates.length; i++) {
            const server = candidates[i];
            const url = this._buildPageUrl(path, server.domain);
            const response = await this.fetchImage(url);
            if (response.ok) return { response, server, isFallback: i > 0 };
            createLogger(this.name).warn(`Failed to fetch ${url}:`, response.error);
            if (i + 1 < candidates.length)
                createLogger(this.name).info(`Trying fallback image server: ${candidates[i + 1].domain}`);
        }
        return null;
    }

    /**
     * Загружает одну страницу (прежний интерфейс): изображение, массив частей,
     * если страницу пришлось разрезать, либо null при ошибке. Нарезка включена,
     * если opts.splitLongImages не равно false и конфиг её разрешает.
     * @param {*} ref - Ссылка на страницу.
     * @param {object} [opts] - Параметры обработки (см. loadPage).
     * @returns {Promise<?({base64: string, contentType: string}|{base64: string, contentType: string}[])>}
     * Изображение, части изображения, либо null.
     * @throws {NoServiceTabError} Если открытой вкладки сервиса нет.
     */
    async loadPageAsBase64(ref, opts = {}) {
        try {
            const parts = await this.loadPage(ref, { ...opts, splitLongImages: opts.splitLongImages !== false });
            if (!parts) return null;
            return parts.length === 1 ? parts[0] : parts;
        } catch (e) {
            if (isFatal(e)) throw e;
            createLogger(this.name).error('loadPageAsBase64 error', e);
            return null;
        }
    }

    /**
     * Превращает загруженную страницу (одну или несколько частей) в блоки главы.
     * @param {{base64: string, contentType: string}[]} parts - Части страницы.
     * @param {number} index - Индекс страницы в главе.
     * @returns {object[]} Блоки изображения.
     */
    _toImageBlocks(parts, index) {
        const stamp = Date.now();
        if (parts.length === 1)
            return [{ type: 'image', id: `manga_img_${stamp}_${index}`, data: parts[0], originalIndex: index }];
        return parts.map((part, partIndex) => ({
            type: 'image',
            id: `manga_img_${stamp}_${index}_part${partIndex}`,
            data: part,
            originalIndex: index,
            partIndex,
            totalParts: parts.length
        }));
    }

    /**
     * Загружает все страницы главы (по PAGE_CONCURRENCY одновременно) и приводит
     * их к блокам главы. Страница, не успевшая загрузиться за срок отложенной
     * загрузки, заменяется меткой и догружается в фоне; страница с ошибкой —
     * текстом ошибки. Кэш страниц живёт только в пределах главы. Прогресс
     * сообщается в контекст загрузки (onPageProgress).
     * @param {Array} extracted - Страницы из extractText (используются, если в данных
     * главы нет списка страниц).
     * @param {?{textContent: string}} status - Элемент статуса (устаревший параметр).
     * @param {{chapterMeta?: object, splitLongImages?: boolean, compressionFormat?: string,
     * compressionQuality?: number, imageFit?: ?object}} [opts] - Данные главы и параметры обработки.
     * @returns {Promise<object[]>} Блоки содержимого главы.
     * @throws {NoServiceTabError} Если открытой вкладки сервиса нет.
     */
    async processChapterContent(extracted, status, opts = {}) {
        const fromExtracted = Array.isArray(extracted)
            ? extracted.filter(block => block?.src).map(block => block.src)
            : [];
        const fromMeta = this.extractPages(opts.chapterMeta);
        const pages = fromMeta.length > 0 ? fromMeta : fromExtracted;
        const loadOpts = {
            compressionFormat: opts.compressionFormat || 'image/jpeg',
            compressionQuality: opts.compressionQuality || 0.92,
            imageFit: opts.imageFit || null,
            splitLongImages: opts.splitLongImages !== false,
            skipCompression: !!opts.skipCompression,
            grayscale: !!opts.grayscale,
            clampLevels: !!opts.clampLevels,
            autoCrop: !!opts.autoCrop
        };

        const cache = new Map();
        const slots = new Array(pages.length);
        let next = 0;
        let done = 0;
        const worker = async () => {
            while (next < pages.length) {
                const index = next;
                next += 1;
                const load = async () => {
                    const parts = await this.loadPage(pages[index], loadOpts, cache);
                    return parts ? this._toImageBlocks(parts, index) : null;
                };
                let blocks = null;
                try {
                    blocks = await this.loadImageOrDefer(index + 1, load);
                } catch (e) {
                    if (isFatal(e)) throw e;
                    createLogger(this.name).warn(`Failed to load page ${index + 1}:`, e);
                }
                slots[index] = blocks || [{ type: 'text', text: imageErrorText(index + 1) }];
                done += 1;
                this._reportPages(done, pages.length, status);
            }
        };
        await Promise.all(Array.from({ length: Math.min(PAGE_CONCURRENCY, pages.length) }, worker));
        return slots.flat();
    }
}
