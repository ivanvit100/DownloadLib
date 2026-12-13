/**
 * DownloadLib core module
 * Pure JavaScript 4-bit grayscale PNG encoder (color_type=0, bit_depth=4, filter=None)
 * optimized for 16-shade E-Ink readers. Uses built-in CompressionStream('deflate').
 * @module core/Gray4PngEncoder
 * @license MIT
 * @author arabikCC
 * @version 1.1.2
 */

/** Нижний порог чистки уровней (ClampBW): яркость <= 10 прижимается к чёрному (0). */
export const CLAMP_BLACK = 10;

/** Верхний порог чистки уровней (ClampBW): яркость >= 245 прижимается к белому (255). */
export const CLAMP_WHITE = 245;

/** Сигнатура файла PNG (ISO/IEC 15948). */
const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

/** Таблица предвычисленных значений CRC-32 (IEEE 802.3, полином 0xEDB88320). */
const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        table[i] = c >>> 0;
    }
    return table;
})();

/**
 * Вычисляет контрольную сумму CRC-32 для буфера байтов.
 * @param {Uint8Array} bytes - Входные байты.
 * @returns {number} Беззнаковое 32-битное значение CRC-32.
 */
export function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++)
        crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
}

/**
 * Записывает 32-битное беззнаковое целое в big-endian.
 * @param {Uint8Array} buf - Целевой буфер.
 * @param {number} offset - Смещение в байтах.
 * @param {number} value - Записываемое значение.
 * @returns {void}
 */
function writeU32BE(buf, offset, value) {
    buf[offset] = (value >>> 24) & 0xFF;
    buf[offset + 1] = (value >>> 16) & 0xFF;
    buf[offset + 2] = (value >>> 8) & 0xFF;
    buf[offset + 3] = value & 0xFF;
}

/**
 * Собирает один PNG-чанк: длина (4B BE) + тип (4B ASCII) + данные + CRC-32 (4B BE).
 * @param {string} type - 4-символьное имя чанка ('IHDR', 'IDAT', 'IEND').
 * @param {Uint8Array} data - Полезная нагрузка чанка.
 * @returns {Uint8Array} Готовый чанк.
 */
function makeChunk(type, data) {
    const chunk = new Uint8Array(12 + data.length);
    writeU32BE(chunk, 0, data.length);
    for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i);
    chunk.set(data, 8);
    writeU32BE(chunk, 8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
    return chunk;
}

/**
 * Упаковывает RGBA-пиксели в строки PNG (filter=0 / None) с глубиной 4 бита
 * на пиксель (16 градаций серого E-Ink, 2 пикселя на байт).
 * @param {Uint8ClampedArray|Uint8Array} rgba - Буфер пикселей RGBA (width * height * 4).
 * @param {number} width - Ширина изображения в пикселях.
 * @param {number} height - Высота изображения в пикселях.
 * @param {{clampLevels?: boolean}} [options] - clampLevels: прижимать шум у чёрного/белого.
 * @returns {Uint8Array} Несжатые scanlines PNG, готовые для zlib-сжатия в IDAT.
 */
export function packGray4Scanlines(rgba, width, height, { clampLevels = false } = {}) {
    const rowBytes = 1 + ((width + 1) >> 1);
    const out = new Uint8Array(height * rowBytes);
    for (let y = 0; y < height; y++) {
        const rowStart = y * rowBytes;
        let src = y * width * 4;
        for (let x = 0; x < width; x++) {
            let luma = (rgba[src] * 77 + rgba[src + 1] * 150 + rgba[src + 2] * 29 + 128) >> 8;
            src += 4;
            if (clampLevels) {
                if (luma <= CLAMP_BLACK) luma = 0;
                else if (luma >= CLAMP_WHITE) luma = 255;
            }
            const q = ((luma * 15 + 127) / 255) | 0;
            const dst = rowStart + 1 + (x >> 1);
            if ((x & 1) === 0) out[dst] = q << 4;
            else out[dst] |= q;
        }
    }
    return out;
}

/**
 * Сжимает буфер в поток zlib (RFC 1950) встроенным браузерным CompressionStream('deflate').
 * Читает поток параллельно с записью, чтобы избежать блокировки при больших изображениях.
 * @param {Uint8Array} data - Несжатые байты.
 * @returns {Promise<Uint8Array>} Сжатый zlib-поток.
 */
async function deflateZlib(data) {
    const stream = new CompressionStream('deflate');
    const writer = stream.writable.getWriter();
    const writing = writer.write(data).then(() => writer.close());
    const reader = stream.readable.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.byteLength;
    }
    await writing;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return out;
}

/**
 * Кодирует RGBA-изображение в настоящий 4-битный ч/б PNG
 * (color_type=0, bit_depth=4, filter=None) без внешних зависимостей.
 * @param {Uint8ClampedArray|Uint8Array} rgba - Буфер пикселей RGBA.
 * @param {number} width - Ширина изображения (> 0).
 * @param {number} height - Высота изображения (> 0).
 * @param {{clampLevels?: boolean}} [options] - Параметры предобработки пикселей.
 * @returns {Promise<Uint8Array>} Байты валидного PNG-файла.
 */
export async function encodeGray4Png(rgba, width, height, { clampLevels = false } = {}) {
    const ihdrData = new Uint8Array(13);
    writeU32BE(ihdrData, 0, width);
    writeU32BE(ihdrData, 4, height);
    ihdrData[8] = 4;
    ihdrData[9] = 0;

    const scanlines = packGray4Scanlines(rgba, width, height, { clampLevels });
    const compressed = await deflateZlib(scanlines);

    const ihdr = makeChunk('IHDR', ihdrData);
    const idat = makeChunk('IDAT', compressed);
    const iend = makeChunk('IEND', new Uint8Array(0));

    const png = new Uint8Array(PNG_SIGNATURE.length + ihdr.length + idat.length + iend.length);
    let offset = 0;
    for (const part of [PNG_SIGNATURE, ihdr, idat, iend]) {
        png.set(part, offset);
        offset += part.length;
    }
    return png;
}
