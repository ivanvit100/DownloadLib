/**
 * DownloadLib core module
 * Inspects existing CBZ archives, finds missing chapters, merges new chapters
 * without re-encoding existing images (STORE), and plans folder synchronization
 * @module core/CbzUpdater
 * @license MIT
 * @author arabikCC
 * @version 1.1.2
 */

import { CBZExporter } from '../exporters/CBZExporter.js';
import { compareChapters, sortChapters } from './ChapterList.js';
import { createLogger } from './ConsoleLogger.js';
import { decodeEntities } from './TextUtils.js';

const log = createLogger('CbzUpdater');

const CBZ_MIME = 'application/vnd.comicbook+zip';
const CHAPTER_ENTRY_RE = /^[^/]*_v(\d+)_c(\d+(?:\.\d+)?)\/([^/]+)$/i;
const COVER_ENTRY_RE = /^\d+_cover\.([^/.]+)$/i;
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif)$/i;
const VOLUME_IN_NAME_RE = /(?:^|[\s_-])(?:том|vol(?:ume)?)[_\s-]*(\d+)(?:[\s_.-]|$)/i;
const TRAILING_VOLUME_RE = /[\s_]+(?:том|vol(?:ume)?)[_\s]*\d+(?:[\s_]+\(?(?:часть|part)[\s_]*\d+\)?)?$/i;

/**
 * Возвращает числовой ключ «том:глава» для надёжного сопоставления
 * («009» и «9», «184.50» и «184.5» совпадают).
 * @param {*} volume - Номер тома.
 * @param {*} number - Номер главы.
 * @returns {string}
 */
export function volumeChapterKey(volume, number) {
    return `${parseInt(volume) || 0}:${parseFloat(number) || 0}`;
}

/**
 * Нормализует название серии для безопасного сравнения имени файла/ComicInfo
 * с метаданными тайтла (убирает расширение, суффикс тома/части и пунктуацию).
 * @param {*} value - Название серии, заголовок тома или имя файла.
 * @returns {string}
 */
export function normalizeSeriesKey(value) {
    if (!value) return '';
    return String(value)
        .replace(/\.cbz$/i, '')
        .replace(TRAILING_VOLUME_RE, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

/**
 * Разбирает путь страницы внутри CBZ, созданного CBZExporter (`001_v14_c188/0001.png`).
 * @param {string} entryPath - Полный путь файла внутри ZIP.
 * @returns {?{dir: string, volume: number, number: number, fileName: string, ext: string}}
 */
export function parseChapterEntry(entryPath) {
    const match = CHAPTER_ENTRY_RE.exec(entryPath);
    if (!match) return null;
    const [, vol, num, fileName] = match;
    if (!IMAGE_EXT_RE.test(fileName)) return null;
    const dir = entryPath.slice(0, entryPath.lastIndexOf('/'));
    const ext = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
    return {
        dir,
        volume: parseInt(vol, 10),
        number: parseFloat(num),
        fileName,
        ext
    };
}

/**
 * Извлекает значение простого XML-тега из строки ComicInfo.xml.
 * @param {string} xml - Содержимое ComicInfo.xml.
 * @param {string} tag - Имя тега.
 * @returns {string}
 */
function extractXmlTag(xml, tag) {
    const match = new RegExp(`<${tag}>([^<]*)</${tag}>`, 'i').exec(xml);
    return match ? decodeEntities(match[1].trim()) : '';
}

/**
 * Читает основные поля и закладки глав из ComicInfo.xml.
 * @param {string} xml - Содержимое ComicInfo.xml.
 * @returns {{title: string, series: string, volume: ?number, bookmarksByIndex: Map<number, string>}}
 */
export function parseComicInfo(xml) {
    const bookmarksByIndex = new Map();
    if (!xml || typeof xml !== 'string')
        return { title: '', series: '', volume: null, bookmarksByIndex };

    const rawVol = extractXmlTag(xml, 'Volume');
    const volume = /^\d+$/.test(rawVol) ? parseInt(rawVol, 10) : null;

    const pageRe = /<Page\s[^>]*Image="(\d+)"[^>]*Bookmark="([^"]*)"[^>]*>/gi;
    let match;
    while ((match = pageRe.exec(xml)) !== null) {
        const bookmark = decodeEntities(match[2]).trim();
        if (bookmark) bookmarksByIndex.set(parseInt(match[1], 10), bookmark);
    }

    return {
        title: extractXmlTag(xml, 'Title'),
        series: extractXmlTag(xml, 'Series'),
        volume,
        bookmarksByIndex
    };
}

/**
 * Извлекает номер тома из имени файла вида `Name_Том_14.cbz` / `Name_Vol_14.cbz`.
 * @param {string} filename - Имя файла.
 * @returns {?number}
 */
function extractVolumeFromFilename(filename) {
    const match = VOLUME_IN_NAME_RE.exec(String(filename || ''));
    return match ? parseInt(match[1], 10) : null;
}

/**
 * Проверяет, принадлежит ли найденный CBZ-архив тому же тайтлу, что и метаданные.
 * Если в архиве не удалось определить имя, возвращает true (не блокирует ручной выбор).
 * @param {{series?: string, title?: string, filename?: string}} archiveInfo - Метаданные архива.
 * @param {object} manga - Метаданные тайтла.
 * @returns {boolean}
 */
export function isSameSeries(archiveInfo, manga) {
    const archiveKey = normalizeSeriesKey(
        archiveInfo?.series || archiveInfo?.title || archiveInfo?.filename
    );
    if (!archiveKey) return true;

    const candidates = [manga?.name, manga?.rus_name, manga?.eng_name, manga?.slug]
        .map(normalizeSeriesKey)
        .filter(Boolean);
    if (candidates.length === 0) return true;
    return candidates.includes(archiveKey);
}

/**
 * Читает структуру существующего CBZ-файла: обложку, папки глав, номера тома/глав,
 * метаданные ComicInfo.xml и закладки глав (без декодирования изображений).
 * @param {Blob|ArrayBuffer|Uint8Array} input - Содержимое CBZ-файла.
 * @param {string} [filename=''] - Имя файла (для fallback номера тома и сохранения).
 * @param {object} [options] - Параметры чтения.
 * @param {boolean} [options.keepZip=true] - Сохранять ли объект JSZip в результате.
 * @returns {Promise<object>} Описание архива.
 */
export async function inspectCbzArchive(input, filename = '', { keepZip = true } = {}) {
    if (typeof globalThis.JSZip === 'undefined')
        throw new Error('[CbzUpdater] JSZip not loaded (include lib/jszip.min.js)');

    const zip = await globalThis.JSZip.loadAsync(input);
    const chapterMap = new Map();
    const extensions = new Set();
    let coverEntry = null;
    let comicInfoXml = '';

    zip.forEach((relativePath, entry) => {
        if (entry.dir) return;
        if (relativePath === 'ComicInfo.xml') {
            comicInfoXml = relativePath;
            return;
        }
        const coverMatch = COVER_ENTRY_RE.exec(relativePath);
        if (coverMatch) {
            coverEntry = { name: relativePath, ext: coverMatch[1].toLowerCase() };
            return;
        }
        const parsed = parseChapterEntry(relativePath);
        if (!parsed) return;
        extensions.add(parsed.ext);
        if (!chapterMap.has(parsed.dir)) {
            chapterMap.set(parsed.dir, {
                dir: parsed.dir,
                volume: parsed.volume,
                number: parsed.number,
                files: []
            });
        }
        chapterMap.get(parsed.dir).files.push(relativePath);
    });

    const xml = comicInfoXml ? await zip.file(comicInfoXml).async('string') : '';
    const comicInfo = parseComicInfo(xml);

    const chapters = [...chapterMap.values()]
        .map(ch => ({ ...ch, files: ch.files.sort() }))
        .sort((a, b) => a.dir.localeCompare(b.dir));

    let pageIndex = coverEntry ? 1 : 0;
    for (const ch of chapters) {
        ch.bookmark = comicInfo.bookmarksByIndex.get(pageIndex) || '';
        pageIndex += ch.files.length;
    }

    const volumes = new Set(chapters.map(ch => ch.volume));
    let { volume } = comicInfo;
    if (volume == null && volumes.size === 1) [volume] = volumes;
    if (volume == null) volume = extractVolumeFromFilename(filename);

    const chapterKeys = new Set(chapters.map(ch => volumeChapterKey(ch.volume, ch.number)));

    return {
        zip: keepZip ? zip : null,
        filename,
        series: comicInfo.series,
        title: comicInfo.title,
        volume,
        coverEntry,
        chapters,
        chapterKeys,
        extensions
    };
}

/**
 * Находит главы сайта (в выбранной ветке перевода), которых ещё нет в архиве.
 * @param {{volume: ?number, chapterKeys: Set<string>}} archiveInfo - Описание архива.
 * @param {object[]} siteChapters - Список глав сайта.
 * @param {{volumeOnly?: boolean}} [options] - Ограничивать ли поиск томом архива.
 * @returns {object[]} Недостающие главы в порядке чтения.
 */
export function findMissingChapters(archiveInfo, siteChapters, { volumeOnly = true } = {}) {
    if (!Array.isArray(siteChapters)) return [];
    const existing = archiveInfo?.chapterKeys || new Set();
    const targetVol = volumeOnly ? archiveInfo?.volume : null;

    const missing = siteChapters.filter(ch => {
        const vol = parseInt(ch.volume) || 0;
        if (targetVol != null && vol !== targetVol) return false;
        return !existing.has(volumeChapterKey(vol, ch.number));
    });
    return sortChapters(missing);
}

/**
 * Строит план синхронизации папки со списком CBZ-файлов:
 * - неполные тома помечаются на обновление (`update`);
 * - новые тома (выше самого старшего существующего, либо все при пустой папке) — на создание (`create`);
 * - отсутствующие старые тома (≤ maxExistingVolume) — на пропуск (`skip`), чтобы не качать удалённое.
 * @param {object[]} archives - Проинспектированные архивы (могут включать чужие тайтлы).
 * @param {object[]} siteChapters - Главы сайта (в нужной ветке перевода).
 * @param {object} manga - Метаданные тайтла.
 * @returns {{matchedCount: number, updates: object[], newVolumes: object[], skippedVolumes: object[]}}
 */
export function planFolderSync(archives, siteChapters, manga) {
    const matched = (archives || []).filter(info => isSameSeries(info, manga) && info.volume != null);
    const byVolume = new Map();
    let maxExistingVol = -1;

    for (const info of matched) {
        if (info.volume > maxExistingVol) maxExistingVol = info.volume;
        if (!byVolume.has(info.volume)) byVolume.set(info.volume, []);
        byVolume.get(info.volume).push(info);
    }

    const siteByVolume = new Map();
    for (const ch of sortChapters(siteChapters || [])) {
        const vol = parseInt(ch.volume) || 0;
        if (!siteByVolume.has(vol)) siteByVolume.set(vol, []);
        siteByVolume.get(vol).push(ch);
    }

    const updates = [];
    const newVolumes = [];
    const skippedVolumes = [];

    for (const [volume, chapters] of [...siteByVolume.entries()].sort((a, b) => a[0] - b[0])) {
        const volArchives = byVolume.get(volume);
        if (volArchives) {
            const target = volArchives.reduce((best, cur) =>
                (cur.chapters.length >= best.chapters.length ? cur : best));
            const combinedKeys = new Set();
            for (const info of volArchives)
                for (const key of info.chapterKeys) combinedKeys.add(key);

            const missing = chapters.filter(ch => !combinedKeys.has(volumeChapterKey(ch.volume, ch.number)));
            if (missing.length > 0)
                updates.push({ type: 'update', volume, archive: target, missing });
        } else if (matched.length === 0 || volume > maxExistingVol)
            newVolumes.push({ type: 'create', volume, chapters });
        else
            skippedVolumes.push({ type: 'skip', volume, chapters });
    }

    return { matchedCount: matched.length, updates, newVolumes, skippedVolumes };
}

/**
 * Собирает объединённый отсортированный список старых и новых глав, отбрасывая
 * дубликаты и пустые/ошибочные главы без изображений.
 * @param {object} archiveInfo - Описание существующего архива.
 * @param {object[]} newChapters - Новые скачанные главы.
 * @returns {{combined: object[], addedCount: number}}
 */
function buildCombinedChapters(archiveInfo, newChapters) {
    const combined = archiveInfo.chapters.map(ch => ({
        kind: 'existing',
        volume: ch.volume,
        number: ch.number,
        title: ch.bookmark || `Том ${ch.volume}, Глава ${ch.number}`,
        files: ch.files
    }));

    let addedCount = 0;
    const existingKeys = new Set(archiveInfo.chapterKeys);
    for (const ch of newChapters || []) {
        const images = Array.isArray(ch?.content)
            ? ch.content.filter(block => block?.type === 'image' && block.data?.base64)
            : [];
        if (images.length === 0) {
            log.warn(`Skipping chapter "${ch?.title || ch?.number}" during CBZ merge: no images`);
            continue;
        }
        const vol = parseInt(ch.volume) || 0;
        const num = parseFloat(ch.number) || 0;
        const key = volumeChapterKey(vol, num);
        if (existingKeys.has(key)) continue;
        existingKeys.add(key);
        addedCount += 1;
        combined.push({
            kind: 'new',
            volume: vol,
            number: num,
            rawVolume: ch.volume,
            rawNumber: ch.number,
            title: ch.title,
            images
        });
    }

    combined.sort(compareChapters);
    return { combined, addedCount };
}

/**
 * Копирует обложку из исходного архива (либо добавляет запасную) в выходной ZIP.
 * @param {object} archiveInfo - Описание исходного архива.
 * @param {object} outZip - Целевой JSZip.
 * @param {object} exporter - Экземпляр CBZExporter.
 * @param {number} seqWidth - Ширина префикса порядка.
 * @param {string} fallbackCoverBase64 - Запасная обложка.
 * @param {object[]} pages - Список страниц для ComicInfo.xml.
 * @returns {Promise<void>}
 */
async function appendCover(archiveInfo, outZip, exporter, seqWidth, fallbackCoverBase64, pages) {
    const prefix = '0'.repeat(seqWidth);
    if (archiveInfo.coverEntry) {
        const coverBytes = await archiveInfo.zip.file(archiveInfo.coverEntry.name).async('uint8array');
        outZip.file(`${prefix}_cover.${archiveInfo.coverEntry.ext}`, coverBytes);
        pages.push({ index: 0, type: 'FrontCover', bookmark: '' });
        return;
    }
    const parsedCover = exporter._parseCover(fallbackCoverBase64);
    if (parsedCover) {
        outZip.file(`${prefix}_cover.${parsedCover.ext}`, parsedCover.base64, { base64: true });
        pages.push({ index: 0, type: 'FrontCover', bookmark: '' });
    }
}

/**
 * Записывает страницы одной главы (старой — сырыми байтами, новой — из base64)
 * в выходной ZIP и добавляет записи в список страниц ComicInfo.xml.
 * @param {object} params - Параметры записи главы.
 * @returns {Promise<void>}
 */
async function appendChapterFiles({ item, dir, bookmark, archiveInfo, outZip, exporter, pages }) {
    if (item.kind === 'existing') {
        for (let p = 0; p < item.files.length; p++) {
            const srcPath = item.files[p];
            const bytes = await archiveInfo.zip.file(srcPath).async('uint8array');
            const ext = srcPath.slice(srcPath.lastIndexOf('.') + 1).toLowerCase();
            outZip.file(`${dir}${String(p + 1).padStart(4, '0')}.${ext}`, bytes);
            pages.push({ index: pages.length, type: 'Story', bookmark: p === 0 ? bookmark : '' });
        }
        return;
    }

    for (let p = 0; p < item.images.length; p++) {
        const { data } = item.images[p];
        const ext = exporter.mimeToExt(data.contentType);
        outZip.file(`${dir}${String(p + 1).padStart(4, '0')}.${ext}`, data.base64, { base64: true });
        pages.push({ index: pages.length, type: 'Story', bookmark: p === 0 ? bookmark : '' });
    }
}

/**
 * Перепаковывает CBZ-архив с методом STORE, сохраняя байты существующих страниц
 * без перекодирования, добавляя новые главы, сортируя по (том, глава) и
 * пересобирая ComicInfo.xml (PageCount и закладки глав).
 * @param {object} archiveInfo - Результат inspectCbzArchive (с keepZip=true).
 * @param {object} manga - Нормализованные метаданные тайтла.
 * @param {object[]} newChapters - Новые скачанные главы ({title, volume, number, content}).
 * @param {string} [fallbackCoverBase64=''] - Обложка на случай, если в исходном CBZ её не было.
 * @returns {Promise<{blob: Blob, filename: string, mimeType: string, addedCount: number,
 * totalChapters: number, totalPages: number}>}
 */
export async function mergeCbzArchive(archiveInfo, manga, newChapters, fallbackCoverBase64 = '') {
    if (!archiveInfo?.zip)
        throw new Error('[CbzUpdater] Archive zip handle is missing');

    const exporter = new CBZExporter();
    const safeManga = manga || {};
    const { combined, addedCount } = buildCombinedChapters(archiveInfo, newChapters);

    const outZip = new globalThis.JSZip();
    const seqWidth = Math.max(3, String(combined.length).length);
    const pages = [];

    await appendCover(archiveInfo, outZip, exporter, seqWidth, fallbackCoverBase64, pages);

    for (let i = 0; i < combined.length; i++) {
        const item = combined[i];
        const seq = String(i + 1).padStart(seqWidth, '0');
        const volStr = exporter.formatNumber(item.rawVolume ?? item.volume, 2, 1);
        const numStr = exporter.formatNumber(item.rawNumber ?? item.number, 3, i + 1);
        const dir = `${seq}_v${volStr}_c${numStr}/`;
        const bookmark = exporter.sanitizeText(item.title);
        await appendChapterFiles({ item, dir, bookmark, archiveInfo, outZip, exporter, pages });
    }

    const meta = exporter._extractVolumeAndNumber(combined);
    const volTitle = archiveInfo.title
        || `${safeManga.name || 'manga'}${meta.volume ? ` Том ${meta.volume}` : ''}`;
    outZip.file('ComicInfo.xml', exporter._buildComicInfo({ ...safeManga, name: volTitle }, meta, pages));

    const blob = await outZip.generateAsync({ type: 'blob', compression: 'STORE', mimeType: CBZ_MIME });

    return {
        blob,
        filename: archiveInfo.filename || `${exporter.sanitize(volTitle)}.cbz`,
        mimeType: CBZ_MIME,
        addedCount,
        totalChapters: combined.length,
        totalPages: pages.length
    };
}
