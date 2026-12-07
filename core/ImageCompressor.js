/**
 * DownloadLib core module
 * Compresses, fits and splits images without touching the DOM
 * @module core/ImageCompressor
 * @license MIT
 * @author ivanvit
 * @version 1.1.0
 */

import { base64ToBytes, blobToBase64 } from './Base64Codec.js';
import { createLogger } from './ConsoleLogger.js';
import { CLAMP_BLACK, CLAMP_WHITE, encodeGray4Png } from './Gray4PngEncoder.js';

const log = createLogger('ImageCompressor');

/** Виртуальный идентификатор формата для 4-битного ч/б PNG (16 градаций E-Ink). */
export const GRAY4_PNG_FORMAT = 'image/png+gray4';

/** Соотношение высоты к ширине страницы A4: по нему режутся длинные изображения. */
export const PAGE_ASPECT = 297 / 210;

/** Насколько часть может быть выше предела, прежде чем изображение режется. */
const SPLIT_TOLERANCE = 1.1;

/** Порог яркости канала, ниже которого пиксель считается содержимым (а не белым полем). */
const CROP_WHITE_THRESHOLD = 242;

/** Минимальная доля тёмных пикселей в строке/столбце, чтобы игнорировать одиночную пыль скана. */
const CROP_MIN_RATIO = 0.002;

/** Запас в пикселях вокруг найденного содержимого при автообрезке полей. */
const CROP_PADDING = 4;

/** Минимальная доля исходной ширины/высоты после обрезки (защита пустых/титульных страниц). */
const CROP_MIN_KEEP = 0.35;

/**
 * Проверяет, содержит ли строка пикселей достаточно не-белого содержимого.
 * @param {Uint8ClampedArray|Uint8Array} rgba - Буфер RGBA.
 * @param {number} width - Ширина изображения.
 * @param {number} y - Индекс строки.
 * @param {number} minPixels - Минимальное число тёмных пикселей.
 * @returns {boolean}
 */
function rowHasContent(rgba, width, y, minPixels) {
    let count = 0;
    let offset = y * width * 4;
    for (let x = 0; x < width; x++) {
        if (rgba[offset] < CROP_WHITE_THRESHOLD || rgba[offset + 1] < CROP_WHITE_THRESHOLD ||
            rgba[offset + 2] < CROP_WHITE_THRESHOLD) {
            count += 1;
            if (count >= minPixels) return true;
        }
        offset += 4;
    }
    return false;
}

/**
 * Проверяет, содержит ли столбец пикселей в диапазоне [top..bottom] достаточно содержимого.
 * @param {Uint8ClampedArray|Uint8Array} rgba - Буфер RGBA.
 * @param {number} width - Ширина изображения.
 * @param {number} x - Индекс столбца.
 * @param {number} top - Верхняя граница сканирования.
 * @param {number} bottom - Нижняя граница сканирования.
 * @param {number} minPixels - Минимальное число тёмных пикселей.
 * @returns {boolean}
 */
function colHasContent(rgba, width, x, top, bottom, minPixels) {
    let count = 0;
    let offset = (top * width + x) * 4;
    const stride = width * 4;
    for (let y = top; y <= bottom; y++) {
        if (rgba[offset] < CROP_WHITE_THRESHOLD || rgba[offset + 1] < CROP_WHITE_THRESHOLD ||
            rgba[offset + 2] < CROP_WHITE_THRESHOLD) {
            count += 1;
            if (count >= minPixels) return true;
        }
        offset += stride;
    }
    return false;
}

/**
 * Находит ограничивающий прямоугольник содержимого страницы, отрезая пустые
 * белые поля по краям с защитой от пылинок и пустых/титульных страниц.
 * @param {Uint8ClampedArray|Uint8Array} rgba - Буфер RGBA.
 * @param {number} width - Ширина изображения.
 * @param {number} height - Высота изображения.
 * @returns {{x: number, y: number, w: number, h: number}} Область обрезки.
 */
export function detectCropBounds(rgba, width, height) {
    const full = { x: 0, y: 0, w: width, h: height };
    const minRowPx = Math.max(2, Math.ceil(width * CROP_MIN_RATIO));
    const minColPx = Math.max(2, Math.ceil(height * CROP_MIN_RATIO));

    let top = 0;
    while (top < height && !rowHasContent(rgba, width, top, minRowPx)) top += 1;
    if (top >= height) return full;

    let bottom = height - 1;
    while (bottom > top && !rowHasContent(rgba, width, bottom, minRowPx)) bottom -= 1;

    let left = 0;
    while (left < width && !colHasContent(rgba, width, left, top, bottom, minColPx)) left += 1;

    let right = width - 1;
    while (right > left && !colHasContent(rgba, width, right, top, bottom, minColPx)) right -= 1;

    const x = Math.max(0, left - CROP_PADDING);
    const y = Math.max(0, top - CROP_PADDING);
    const maxX = Math.min(width - 1, right + CROP_PADDING);
    const maxY = Math.min(height - 1, bottom + CROP_PADDING);
    const w = maxX - x + 1;
    const h = maxY - y + 1;

    if (w < width * CROP_MIN_KEEP || h < height * CROP_MIN_KEEP) return full;
    return { x, y, w, h };
}

/**
 * Прижимает шум у чёрного (все каналы <= CLAMP_BLACK -> 0) и у белого
 * (все каналы >= CLAMP_WHITE -> 255), не искажая насыщенные цветные пиксели.
 * @param {Uint8ClampedArray|Uint8Array} data - Буфер RGBA (изменяется на месте).
 * @returns {void}
 */
export function clampImageLevels(data) {
    for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        if (r <= CLAMP_BLACK && g <= CLAMP_BLACK && b <= CLAMP_BLACK) {
            data[i] = 0;
            data[i + 1] = 0;
            data[i + 2] = 0;
        } else if (r >= CLAMP_WHITE && g >= CLAMP_WHITE && b >= CLAMP_WHITE) {
            data[i] = 255;
            data[i + 1] = 255;
            data[i + 2] = 255;
        }
    }
}

/**
 * Вычисляет область обрезки белых полей для фрагмента изображения.
 * @param {ImageBitmap} bitmap - Декодированное изображение.
 * @param {number} y - Вертикальное смещение фрагмента.
 * @param {number} width - Ширина изображения.
 * @param {number} h - Высота фрагмента.
 * @returns {{sx: number, sy: number, sw: number, sh: number}} Координаты в исходном bitmap.
 */
function cropSlice(bitmap, y, width, h) {
    const probe = new OffscreenCanvas(width, h);
    const pctx = probe.getContext('2d');
    pctx.fillStyle = '#ffffff';
    pctx.fillRect(0, 0, width, h);
    pctx.drawImage(bitmap, 0, y, width, h, 0, 0, width, h);
    const { data } = pctx.getImageData(0, 0, width, h);
    const box = detectCropBounds(data, width, h);
    return { sx: box.x, sy: y + box.y, sw: box.w, sh: box.h };
}

/**
 * Кодирует подготовленный OffscreenCanvas в нужный формат (4-битный ч/б PNG,
 * JPEG или WebP), при необходимости применяя чистку краёв уровней ClampBW.
 * @param {OffscreenCanvas} canvas - Холст с отрисованным изображением.
 * @param {OffscreenCanvasRenderingContext2D} ctx - 2D-контекст холста.
 * @param {number} width - Ширина холста.
 * @param {number} height - Высота холста.
 * @param {{format: string, quality: number, clampLevels: boolean}} opts - Опции кодирования.
 * @returns {Promise<{base64: string, contentType: string}>} Закодированное изображение.
 */
async function encodeCanvas(canvas, ctx, width, height, { format, quality, clampLevels }) {
    if (format === GRAY4_PNG_FORMAT) {
        const { data } = ctx.getImageData(0, 0, width, height);
        const png = await encodeGray4Png(data, width, height, { clampLevels });
        return { base64: await blobToBase64(new Blob([png], { type: 'image/png' })), contentType: 'image/png' };
    }

    if (clampLevels) {
        const imageData = ctx.getImageData(0, 0, width, height);
        clampImageLevels(imageData.data);
        ctx.putImageData(imageData, 0, 0);
    }
    const blob = await canvas.convertToBlob({ type: format, quality });
    return { base64: await blobToBase64(blob), contentType: blob.type || format };
}

/**
 * Рендерит и кодирует один фрагмент изображения (с автообрезкой, вписыванием,
 * фильтром Ч/Б, чисткой уровней и кодированием в целевой формат).
 * @param {ImageBitmap} bitmap - Декодированное изображение.
 * @param {{y: number, h: number}} part - Вертикальный фрагмент исходного изображения.
 * @param {object} opts - Параметры ресайза и кодирования.
 * @returns {Promise<{base64: string, contentType: string}>} Закодированная часть.
 */
function processPart(bitmap, { y, h }, opts) {
    const { maxWidth, maxHeight, format, quality, grayscale, clampLevels, autoCrop, adaptOrientation } = opts;
    const { sx, sy, sw, sh } = autoCrop
        ? cropSlice(bitmap, y, bitmap.width, h)
        : { sx: 0, sy: y, sw: bitmap.width, sh: h };
    const { outWidth, outHeight } = fitBox(sw, sh, maxWidth, maxHeight, adaptOrientation);
    const canvas = new OffscreenCanvas(outWidth, outHeight);
    const ctx = canvas.getContext('2d');
    if (format === 'image/jpeg' || format === GRAY4_PNG_FORMAT) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, outWidth, outHeight);
    }
    if (grayscale && format !== GRAY4_PNG_FORMAT) ctx.filter = 'grayscale(100%)';
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, outWidth, outHeight);
    return encodeCanvas(canvas, ctx, outWidth, outHeight, { format, quality, clampLevels });
}

/**
 * Делит длинное изображение по высоте на части не выше предела:
 * min(ширина × splitAspect, maxPartHeight). При заданном splitAspect
 * обычные страницы, укладывающиеся в пропорцию страницы (с допуском 10%),
 * не режутся даже при высоком разрешении (например, сканы манги 1600×2300).
 * Части одинаковой высоты, последняя забирает остаток.
 * @param {number} width - Ширина изображения.
 * @param {number} height - Высота изображения.
 * @param {?number} splitAspect - Отношение высоты части к ширине, либо null — без ограничения.
 * @param {number} maxPartHeight - Максимальная высота части в пикселях.
 * @returns {{y: number, h: number}[]} Части: смещение и высота.
 */
function splitPlan(width, height, splitAspect, maxPartHeight) {
    const aspectLimit = splitAspect ? width * splitAspect : Infinity;
    if (splitAspect && height <= aspectLimit * SPLIT_TOLERANCE) return [{ y: 0, h: height }];
    const limit = Math.min(aspectLimit, maxPartHeight);
    if (!Number.isFinite(limit) || limit <= 0 || height <= limit * SPLIT_TOLERANCE) return [{ y: 0, h: height }];
    const count = Math.ceil(height / limit);
    const partHeight = Math.floor(height / count);
    return Array.from({ length: count }, (_, i) => ({
        y: i * partHeight,
        h: i === count - 1 ? height - i * partHeight : partHeight
    }));
}

/**
 * Вычисляет итоговые размеры вписанного изображения (без увеличения).
 * При matchOrientation=true и обоих конечных габаритах поворачивает рамку
 * под ориентацию исходного изображения, чтобы альбомные развороты не сжимались
 * вдвое по высоте при портретном ограничении экрана читалки.
 * @param {number} width - Исходная ширина.
 * @param {number} height - Исходная высота.
 * @param {number} maxWidth - Максимальная ширина (Infinity — без ограничения).
 * @param {number} maxHeight - Максимальная высота (Infinity — без ограничения).
 * @param {boolean} matchOrientation - Согласовывать ориентацию рамки с изображением.
 * @returns {{outWidth: number, outHeight: number}} Итоговые габариты в пикселях.
 */
function fitBox(width, height, maxWidth, maxHeight, matchOrientation) {
    let boxWidth = maxWidth;
    let boxHeight = maxHeight;
    if (matchOrientation && Number.isFinite(boxWidth) && Number.isFinite(boxHeight) &&
        width !== height && boxWidth !== boxHeight && (width > height) !== (boxWidth > boxHeight))
        [boxWidth, boxHeight] = [boxHeight, boxWidth];
    const scale = Math.min(1, boxWidth / width, boxHeight / height);
    return {
        outWidth: Math.max(1, Math.round(width * scale)),
        outHeight: Math.max(1, Math.round(height * scale))
    };
}

/**
 * Утилита обработки изображений: декодирует один раз через createImageBitmap,
 * вписывает в габариты, режет длинные изображения на части, при необходимости
 * переводит в оттенки серого и кодирует каждую часть один раз через
 * OffscreenCanvas.convertToBlob. Не использует document и не блокирует
 * главный поток кодированием.
 */
export class ImageCompressor {
    /**
     * Обрабатывает изображение: при необходимости режет его по высоте на части,
     * вписывает каждую часть в габариты (без увеличения), при необходимости
     * обесцвечивает и перекодирует. Если изображение не удалось декодировать,
     * возвращает его без изменений.
     * @param {string} base64 - Исходное изображение в base64 (без префикса data:).
     * @param {string} contentType - MIME-тип исходного изображения.
     * @param {{maxWidth?: number, maxHeight?: number, splitAspect?: ?number,
     * maxPartHeight?: number, format?: string, quality?: number, grayscale?: boolean,
     * matchOrientation?: boolean, clampLevels?: boolean, autoCrop?: boolean}} [options] -
     * Габариты, правило нарезки (см. splitPlan), формат (включая 'image/png+gray4'),
     * качество, режим Ч/Б, согласование ориентации рамки, чистка уровней и автообрезка полей.
     * @returns {Promise<{base64: string, contentType: string}[]>} Части изображения
     * (одна, если нарезка не потребовалась).
     */
    static async process(base64, contentType, {
        maxWidth = Infinity, maxHeight = Infinity, splitAspect = null, maxPartHeight = Infinity,
        format = 'image/jpeg', quality = 0.92, grayscale = false, matchOrientation = false,
        clampLevels = false, autoCrop = false
    } = {}) {
        let bitmap;
        try {
            bitmap = await createImageBitmap(new Blob([base64ToBytes(base64)], { type: contentType }));
        } catch (e) {
            log.warn('Failed to decode image, keeping original:', e);
            return [{ base64, contentType }];
        }

        try {
            const { width, height } = bitmap;
            const parts = splitPlan(width, height, splitAspect, maxPartHeight);
            if (parts.length > 1)
                log.debug(`Split ${width}x${height} image into ${parts.length} parts`);

            const adaptOrientation = matchOrientation && parts.length === 1;
            const partOpts = {
                maxWidth, maxHeight, format, quality, grayscale, clampLevels, autoCrop, adaptOrientation
            };
            const result = [];
            for (const part of parts) result.push(await processPart(bitmap, part, partOpts));
            return result;
        } finally {
            bitmap.close?.();
        }
    }

    /**
     * Перекодирует изображение с заданным качеством/форматом, при необходимости
     * пропорционально уменьшая его (не увеличивая) до габаритов и переводя в Ч/Б.
     * Без нарезки. При ошибке декодирования возвращает исходное изображение без изменений.
     * @param {string} base64 - Исходное содержимое изображения в base64 (без префикса data:).
     * @param {string} contentType - MIME-тип исходного изображения.
     * @param {{quality?: number, format?: string, maxWidth?: number, maxHeight?: number,
     * grayscale?: boolean, matchOrientation?: boolean, clampLevels?: boolean,
     * autoCrop?: boolean}} [options] - Параметры сжатия и ресайза.
     * @returns {Promise<{base64: string, contentType: string}>} Сжатое (или исходное
     * при ошибке) содержимое изображения и его MIME-тип.
     */
    static async compress(base64, contentType, options = {}) {
        const {
            quality, format, maxWidth, maxHeight, grayscale, matchOrientation, clampLevels, autoCrop
        } = options;
        const [image] = await ImageCompressor.process(base64, contentType, {
            quality, format, maxWidth, maxHeight, grayscale, matchOrientation, clampLevels, autoCrop
        });
        return image;
    }
}
