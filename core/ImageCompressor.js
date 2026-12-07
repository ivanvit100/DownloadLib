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

const log = createLogger('ImageCompressor');

/** Соотношение высоты к ширине страницы A4: по нему режутся длинные изображения. */
export const PAGE_ASPECT = 297 / 210;

/** Насколько часть может быть выше предела, прежде чем изображение режется. */
const SPLIT_TOLERANCE = 1.1;

/**
 * Делит изображение по высоте на части не выше предела: min(ширина × splitAspect,
 * maxPartHeight). Изображение, превышающее предел не больше чем на 10%, не режется.
 * Части одинаковой высоты, последняя забирает остаток.
 * @param {number} width - Ширина изображения.
 * @param {number} height - Высота изображения.
 * @param {?number} splitAspect - Отношение высоты части к ширине, либо null — без ограничения.
 * @param {number} maxPartHeight - Максимальная высота части в пикселях.
 * @returns {{y: number, h: number}[]} Части: смещение и высота.
 */
function splitPlan(width, height, splitAspect, maxPartHeight) {
    const limit = Math.min(splitAspect ? width * splitAspect : Infinity, maxPartHeight);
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
     * matchOrientation?: boolean}} [options] - Габариты, правило нарезки (см. splitPlan),
     * формат, качество, режим Ч/Б и согласование ориентации рамки для целых страниц.
     * @returns {Promise<{base64: string, contentType: string}[]>} Части изображения
     * (одна, если нарезка не потребовалась).
     */
    static async process(base64, contentType, {
        maxWidth = Infinity, maxHeight = Infinity, splitAspect = null, maxPartHeight = Infinity,
        format = 'image/jpeg', quality = 0.92, grayscale = false, matchOrientation = false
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
            const result = [];
            for (const { y, h } of parts) {
                const { outWidth, outHeight } = fitBox(width, h, maxWidth, maxHeight, adaptOrientation);
                const canvas = new OffscreenCanvas(outWidth, outHeight);
                const ctx = canvas.getContext('2d');
                if (format === 'image/jpeg') {
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, outWidth, outHeight);
                }
                if (grayscale) ctx.filter = 'grayscale(100%)';
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(bitmap, 0, y, width, h, 0, 0, outWidth, outHeight);
                const blob = await canvas.convertToBlob({ type: format, quality });
                result.push({ base64: await blobToBase64(blob), contentType: blob.type || format });
            }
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
     * grayscale?: boolean, matchOrientation?: boolean}} [options] - Параметры сжатия и ресайза.
     * @returns {Promise<{base64: string, contentType: string}>} Сжатое (или исходное
     * при ошибке) содержимое изображения и его MIME-тип.
     */
    static async compress(base64, contentType, options = {}) {
        const { quality, format, maxWidth, maxHeight, grayscale, matchOrientation } = options;
        const [image] = await ImageCompressor.process(base64, contentType, {
            quality, format, maxWidth, maxHeight, grayscale, matchOrientation
        });
        return image;
    }
}
