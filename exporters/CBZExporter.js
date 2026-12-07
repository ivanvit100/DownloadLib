/**
 * DownloadLib exporter module
 * Module to export manga and comics as CBZ (Comic Book ZIP) with ComicInfo.xml metadata
 * @module exporters/CBZExporter
 * @license MIT
 * @author ivanvit
 * @version 1.1.2
 */

import { createLogger } from '../core/ConsoleLogger.js';
import { sanitizeFilename } from '../core/TextUtils.js';
import { BaseExporter } from './BaseExporter.js';

const log = createLogger('CBZExporter');

const CBZ_MIME = 'application/vnd.comicbook+zip';

/**
 * Текстовые метки ошибок и отложенной загрузки, которые сервис подставляет
 * вместо не загрузившихся страниц манги (не считаются текстом ранобэ).
 */
const PLACEHOLDER_RE = /^\[(?:Ошибка загрузки|Изображение \d+ загружается|Глава загружается)/;

/**
 * Экспортёр формата CBZ (Comic Book ZIP): упаковывает изображения страниц глав
 * и обложку в ZIP-архив без пережатия (STORE) с метаданными ComicInfo.xml v2.0
 * (PageCount, Volume, Number, Manga, Pages с FrontCover и закладками глав).
 */
export class CBZExporter extends BaseExporter {
    /**
     * Создаёт экспортёр CBZ с ключом формата 'cbz'.
     */
    constructor() {
        super();
        this.format = 'cbz';
    }

    /**
     * Экспортирует тайтл в CBZ-архив.
     * @param {object} manga - Нормализованные метаданные тайтла.
     * @param {object[]} chapters - Содержимое глав.
     * @param {?string} [coverBase64] - Обложка тайтла в base64 (data-URL или чистый base64).
     * @returns {Promise<{blob: Blob, filename: string, mimeType: string}>} Результат экспорта.
     * @throws {Error} Если библиотека JSZip не загружена или в главах нет изображений.
     */
    async export(manga, chapters, coverBase64 = '') {
        if (typeof globalThis.JSZip === 'undefined')
            throw new Error('[CBZExporter] JSZip not loaded (include lib/jszip.min.js)');

        const safeManga = manga || {};
        const imageChapters = this._collectImageChapters(chapters);
        const hasText = this._hasTextContent(chapters);

        if (imageChapters.length === 0) {
            if (hasText) {
                throw new Error(
                    'Формат CBZ не поддерживает текстовые книги (нет страниц-изображений). ' +
                    'Выберите FB2, EPUB, MOBI, PDF или TXT.'
                );
            }
            throw new Error('Нет изображений для экспорта в CBZ');
        }

        if (hasText)
            log.warn('Text blocks were skipped during CBZ export');

        const zip = new globalThis.JSZip();
        const name = this.sanitize(safeManga.name || 'manga');
        const seqWidth = Math.max(3, String(imageChapters.length).length);
        const pages = [];

        const cover = this._parseCover(coverBase64);
        if (cover) {
            zip.file(`${'0'.repeat(seqWidth)}_cover.${cover.ext}`, cover.base64, { base64: true });
            pages.push({ index: 0, type: 'FrontCover', bookmark: '' });
        }

        for (let i = 0; i < imageChapters.length; i++) {
            const { chapter, index, images } = imageChapters[i];
            const seq = String(i + 1).padStart(seqWidth, '0');
            const vol = this.formatNumber(chapter.volume, 2, 1);
            const num = this.formatNumber(chapter.number, 3, index + 1);
            const dir = `${seq}_v${vol}_c${num}/`;
            const chapterBookmark = this.sanitizeText(chapter.title);

            for (let page = 0; page < images.length; page++) {
                const { data } = images[page];
                const ext = this.mimeToExt(data.contentType);
                const filename = `${dir}${String(page + 1).padStart(4, '0')}.${ext}`;

                zip.file(filename, data.base64, { base64: true });
                pages.push({
                    index: pages.length,
                    type: 'Story',
                    bookmark: page === 0 ? chapterBookmark : ''
                });
            }
        }

        const meta = this._extractVolumeAndNumber(imageChapters.map(item => item.chapter));
        zip.file('ComicInfo.xml', this._buildComicInfo(safeManga, meta, pages));

        const blob = await zip.generateAsync({
            type: 'blob',
            compression: 'STORE',
            mimeType: CBZ_MIME
        });

        return { blob, filename: `${name}.cbz`, mimeType: CBZ_MIME };
    }

    /**
     * Отбирает главы, содержащие хотя бы один валидный блок изображения.
     * @param {?object[]} chapters - Список глав.
     * @returns {{chapter: object, index: number, images: object[]}[]} Главы с изображениями.
     */
    _collectImageChapters(chapters) {
        if (!Array.isArray(chapters)) return [];
        const result = [];

        for (let ci = 0; ci < chapters.length; ci++) {
            const chapter = chapters[ci];
            if (!Array.isArray(chapter?.content)) continue;

            const images = chapter.content.filter(block => block?.type === 'image' && block.data?.base64);
            if (images.length > 0)
                result.push({ chapter, index: ci, images });
        }

        return result;
    }

    /**
     * Проверяет, содержат ли главы непустой текст (помимо служебных меток
     * ошибок загрузки страниц манги).
     * @param {?object[]} chapters - Список глав.
     * @returns {boolean} true, если найдены реальные текстовые блоки.
     */
    _hasTextContent(chapters) {
        if (!Array.isArray(chapters)) return false;

        for (const chapter of chapters) {
            if (!Array.isArray(chapter?.content)) continue;

            for (const block of chapter.content) {
                if (block?.type !== 'text' || !block.text) continue;
                const trimmed = this.sanitizeText(block.text);
                if (trimmed && !PLACEHOLDER_RE.test(trimmed))
                    return true;
            }
        }

        return false;
    }

    /**
     * Извлекает из строки обложки (data-URL или чистого base64) данные и расширение файла.
     * @param {?string} coverBase64 - Обложка в base64.
     * @returns {?{base64: string, ext: string}} Разобранная обложка, либо null.
     */
    _parseCover(coverBase64) {
        if (!coverBase64 || typeof coverBase64 !== 'string') return null;

        const commaIndex = coverBase64.indexOf(',');
        const header = commaIndex >= 0 ? coverBase64.slice(0, commaIndex) : '';
        const base64 = (commaIndex >= 0 ? coverBase64.slice(commaIndex + 1) : coverBase64).trim();
        if (!base64) return null;

        const mimeMatch = /^data:([^;,]+)/i.exec(header);
        const mime = mimeMatch ? mimeMatch[1] : this._detectMimeFromBase64(base64);
        return { base64, ext: this.mimeToExt(mime) };
    }

    /**
     * Определяет MIME-тип изображения по сигнатуре начала base64, если data-URL префикс отсутствует.
     * @param {string} base64 - Данные изображения в base64.
     * @returns {string} MIME-тип изображения.
     */
    _detectMimeFromBase64(base64) {
        if (base64.startsWith('iVBORw0KGgo')) return 'image/png';
        if (base64.startsWith('R0lGOD')) return 'image/gif';
        if (base64.startsWith('UklGR')) return 'image/webp';
        return 'image/jpeg';
    }

    /**
     * Форматирует номер тома или главы с ведущими нулями только для целой части:
     * '1' → '001', '1.5' → '001.5', '12.5' → '012.5'. Нечисловые значения очищаются
     * от опасных символов пути.
     * @param {*} value - Номер тома или главы.
     * @param {number} width - Минимальная ширина целой части.
     * @param {number} fallback - Запасной номер при пустом значении.
     * @returns {string} Отформатированный сегмент имени папки.
     */
    formatNumber(value, width, fallback) {
        const raw = value != null ? String(value).trim() : '';
        const str = raw || String(fallback);
        const match = /^(\d+)/.exec(str);

        if (!match) {
            const cleaned = this._sanitizeSegment(str).replace(/^[_.]+/, '');
            return cleaned || String(fallback).padStart(width, '0');
        }

        const [, intPart] = match;
        const suffix = this._sanitizeSegment(str.slice(intPart.length));
        return `${intPart.padStart(width, '0')}${suffix}`;
    }

    /**
     * Очищает фрагмент имени папки внутри ZIP-архива от недопустимых символов,
     * пробелов и последовательностей точек.
     * @param {string} str - Исходный фрагмент.
     * @returns {string} Безопасный фрагмент.
     */
    _sanitizeSegment(str) {
        return sanitizeFilename(str, 60)
            .replace(/\s+/g, '_')
            .replace(/\.{2,}/g, '.')
            .replace(/_+/g, '_')
            .replace(/[_.]+$/, '');
    }

    /**
     * Определяет название серии без суффикса тома и части, который добавляет DownloadManager.
     * @param {string} title - Заголовок выгружаемого файла.
     * @returns {string} Название серии.
     */
    _extractSeriesName(title) {
        const stripped = title.replace(/\s+Том\s+\S+(?:\s+\(Часть\s+\d+\))?$/i, '').trim();
        return stripped || title;
    }

    /**
     * Извлекает четырёхзначный год из строки даты выхода для тега &lt;Year&gt; (xs:int).
     * @param {*} releaseDate - Дата выхода тайтла.
     * @returns {string} Год из 4 цифр, либо пустая строка.
     */
    _extractYear(releaseDate) {
        if (!releaseDate) return '';
        const match = /\b(\d{4})\b/.exec(String(releaseDate));
        return match ? match[1] : '';
    }

    /**
     * Вычисляет теги &lt;Volume&gt; и &lt;Number&gt; по списку экспортированных глав:
     * Volume задаётся, если все главы относятся к одному целому тому;
     * Number задаётся, если архив содержит ровно одну главу с указанным номером.
     * @param {object[]} chapters - Главы, попавшие в архив.
     * @returns {{volume: string, number: string}} Значения Volume и Number (или пустые строки).
     */
    _extractVolumeAndNumber(chapters) {
        const volumes = new Set();

        for (const chapter of chapters) {
            const vol = chapter.volume != null ? String(chapter.volume).trim() : '';
            if (vol) volumes.add(vol);
        }

        let volume = '';
        if (volumes.size === 1) {
            const [singleVolume] = volumes;
            if (/^\d+$/.test(singleVolume)) volume = singleVolume;
        }

        let number = '';
        if (chapters.length === 1 && chapters[0].number != null)
            number = String(chapters[0].number).trim();

        return { volume, number };
    }

    /**
     * Извлекает текстовую метку типа тайтла в нижнем регистре из поля type.
     * @param {object} manga - Метаданные тайтла.
     * @returns {string} Метка типа в нижнем регистре, либо пустая строка.
     */
    _resolveTypeLabel(manga) {
        if (typeof manga.type === 'string') return manga.type.toLowerCase();
        return String(manga.type?.label || manga.type?.name || '').toLowerCase();
    }

    /**
     * Проверяет, указан ли веб-формат (вебтун) в массиве manga.format.
     * @param {*} format - Поле format метаданных тайтла.
     * @returns {boolean} true, если среди форматов найден веб-формат.
     */
    _isWebFormat(format) {
        if (!Array.isArray(format)) return false;

        const labels = format.map(item => {
            if (typeof item === 'string') return item;
            return item?.name || item?.label || '';
        }).join(' ');

        return /веб|web/i.test(labels);
    }

    /**
     * Определяет значение тега &lt;Manga&gt; схемы ComicInfo v2.0 (направление чтения):
     * западные комиксы → 'No', манхва/маньхуа/OEL/руманга/вебтуны → 'Yes' (LTR),
     * японская манга (и значение по умолчанию) → 'YesAndRightToLeft' (RTL).
     * @param {object} manga - Метаданные тайтла.
     * @returns {'No'|'Yes'|'YesAndRightToLeft'} Значение тега Manga.
     */
    _resolveMangaDirection(manga) {
        const typeLabel = this._resolveTypeLabel(manga);
        const typeId = Number(manga.type?.id ?? manga.typeId ?? manga.type_id);

        if (/комикс|comic|bd|graphic\s*novel/i.test(typeLabel) || typeId === 9)
            return 'No';

        if (/манхва|manhwa|маньхуа|manhua|oel|руманга|rumanga|вебтун|webtoon/i.test(typeLabel)
            || [4, 5, 6, 8].includes(typeId))
            return 'Yes';

        if (/манга|manga|додзинси|doujinshi|ваншот|oneshot|сингл/i.test(typeLabel) || typeId === 1)
            return 'YesAndRightToLeft';

        if (this._isWebFormat(manga.format))
            return 'Yes';

        return 'YesAndRightToLeft';
    }

    /**
     * Строит XML-блок &lt;Pages&gt; со списком всех страниц архива (FrontCover и Story
     * с закладками на первых страницах глав).
     * @param {{index: number, type: string, bookmark: string}[]} pages - Список страниц.
     * @returns {string[]} Строки XML блока Pages.
     */
    _buildPagesXml(pages) {
        const lines = ['  <Pages>'];

        for (const page of pages) {
            const bookmark = page.bookmark ? ` Bookmark="${this.escapeXml(page.bookmark)}"` : '';
            lines.push(`    <Page Image="${page.index}" Type="${page.type}"${bookmark}/>`);
        }

        lines.push('  </Pages>');
        return lines;
    }

    /**
     * Строит содержимое файла ComicInfo.xml по схеме ComicInfo v2.0.
     * @param {object} manga - Нормализованные метаданные тайтла.
     * @param {{volume: string, number: string}} meta - Том и номер главы.
     * @param {{index: number, type: string, bookmark: string}[]} pages - Список страниц архива.
     * @returns {string} XML-содержимое ComicInfo.xml.
     */
    _buildComicInfo(manga, { volume, number }, pages) {
        const title = manga.name || 'Без названия';
        const series = this._extractSeriesName(title);
        const localized = manga.rus_name && manga.rus_name !== series ? manga.rus_name : '';
        const authors = (manga.authors || []).filter(Boolean).join(', ');
        const artists = (manga.artists || []).filter(Boolean).join(', ');
        const genres = (manga.genres || []).filter(Boolean).join(', ');
        const tags = (manga.tags || []).filter(Boolean).join(', ');

        const fields = [
            ['Title', title],
            ['Series', series],
            ['LocalizedSeries', localized],
            ['Number', number],
            ['Volume', volume],
            ['Summary', manga.summary],
            ['Year', this._extractYear(manga.releaseDate)],
            ['Writer', authors],
            ['Penciller', artists],
            ['Genre', genres],
            ['Tags', tags],
            ['PageCount', String(pages.length)],
            ['LanguageISO', 'ru'],
            ['Manga', this._resolveMangaDirection(manga)],
            ['AgeRating', manga.rating]
        ];

        const lines = [
            '<?xml version="1.0" encoding="utf-8"?>',
            '<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"',
            '           xmlns:xsd="http://www.w3.org/2001/XMLSchema">'
        ];

        for (const [tag, value] of fields) {
            if (value)
                lines.push(`  <${tag}>${this.escapeXml(value)}</${tag}>`);
        }

        lines.push(...this._buildPagesXml(pages));
        lines.push('</ComicInfo>');
        return lines.join('\n');
    }

    /**
     * Определяет расширение файла изображения по MIME-типу.
     * @param {?string} mime - MIME-тип изображения.
     * @returns {string} Расширение файла ('png', 'webp', 'gif', 'avif' или 'jpg' по умолчанию).
     */
    mimeToExt(mime) {
        const lower = String(mime || '').toLowerCase();
        if (lower.includes('png')) return 'png';
        if (lower.includes('webp')) return 'webp';
        if (lower.includes('gif')) return 'gif';
        if (lower.includes('avif')) return 'avif';
        return 'jpg';
    }

    /**
     * Очищает строку для использования в качестве имени файла: заменяет
     * запрещённые символы и пробелы на подчёркивания и обрезает длину.
     * @param {*} str - Исходная строка.
     * @returns {string} Строка, безопасная для имени файла (не длиннее 180 символов).
     */
    sanitize(str) {
        return sanitizeFilename(str, Infinity)
            .replace(/\s+/g, '_')
            .replace(/_+/g, '_')
            .replace(/^_|_$/g, '')
            .substring(0, 180) || 'manga';
    }
}
