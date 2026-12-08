import { describe, it, expect } from 'vitest';
import { CLAMP_BLACK, CLAMP_WHITE, crc32, encodeGray4Png, packGray4Scanlines } from '../../core/Gray4PngEncoder.js';

/**
 * Читает 32-битное целое big-endian из массива байтов.
 * @param {Uint8Array} buf - Буфер.
 * @param {number} offset - Смещение.
 * @returns {number}
 */
function readU32BE(buf, offset) {
    return ((buf[offset] << 24) | (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3]) >>> 0;
}

/**
 * Распаковывает zlib-поток через встроенный DecompressionStream('deflate').
 * @param {Uint8Array} compressed - Сжатые байты.
 * @returns {Promise<Uint8Array>}
 */
async function inflateZlib(compressed) {
    const stream = new DecompressionStream('deflate');
    const writer = stream.writable.getWriter();
    const writing = writer.write(compressed).then(() => writer.close());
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
 * Разбирает PNG-файл на чанки и проверяет сигнатуру и контрольные суммы CRC-32.
 * @param {Uint8Array} png - Байты PNG.
 * @returns {Array<{type: string, data: Uint8Array}>}
 */
function parsePngChunks(png) {
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const chunks = [];
    let pos = 8;
    while (pos < png.length) {
        const len = readU32BE(png, pos);
        const type = String.fromCharCode(...png.subarray(pos + 4, pos + 8));
        const data = png.subarray(pos + 8, pos + 8 + len);
        const storedCrc = readU32BE(png, pos + 8 + len);
        expect(storedCrc).toBe(crc32(png.subarray(pos + 4, pos + 8 + len)));
        chunks.push({ type, data });
        pos += 12 + len;
    }
    return chunks;
}

describe('core/Gray4PngEncoder', () => {
    it('Computes the standard IEEE CRC-32 check value', () => {
        const bytes = new TextEncoder().encode('123456789');
        expect(crc32(bytes)).toBe(0xCBF43926);
    });

    it('Packs RGBA pixels into 4-bit grayscale PNG scanlines with filter=None for odd and even widths', () => {
        const rgba = new Uint8ClampedArray([
            0, 0, 0, 255,       // luma 0   -> q=0
            17, 17, 17, 255,    // luma 17  -> q=1
            255, 255, 255, 255, // luma 255 -> q=15 (odd trailing pixel -> lower nibble 0)
            128, 128, 128, 255, // luma 128 -> q=8
            255, 0, 0, 255,     // BT.601 red = 77 -> round(77/17)=5
            0, 255, 0, 255      // BT.601 green = 150 -> round(150/17)=9
        ]);
        const scanlines = packGray4Scanlines(rgba, 3, 2);
        expect([...scanlines]).toEqual([
            0x00, 0x01, 0xF0,
            0x00, 0x85, 0x90
        ]);
    });

    it('Clamps near-black and near-white scan noise when clampLevels is enabled', () => {
        expect(CLAMP_BLACK).toBe(10);
        expect(CLAMP_WHITE).toBe(245);
        const rgba = new Uint8ClampedArray([
            10, 10, 10, 255,    // luma 10 -> without clamp q=1, with clamp q=0
            120, 120, 120, 255, // middle gray unchanged -> q=7
            245, 245, 245, 255, // luma 245 -> without clamp q=14, with clamp q=15
            200, 200, 200, 255  // mid-light unchanged -> q=12
        ]);
        expect([...packGray4Scanlines(rgba, 4, 1, { clampLevels: false })]).toEqual([0x00, 0x17, 0xEC]);
        expect([...packGray4Scanlines(rgba, 4, 1, { clampLevels: true })]).toEqual([0x00, 0x07, 0xFC]);
    });

    it('Encodes a valid 4-bit grayscale PNG (color_type=0, bit_depth=4, filter=None) that round-trips cleanly', async () => {
        const width = 5;
        const height = 2;
        const rgba = new Uint8ClampedArray(width * height * 4);
        for (let i = 0; i < width * height; i++) {
            const v = Math.round((i / (width * height - 1)) * 255);
            rgba[i * 4] = v;
            rgba[i * 4 + 1] = v;
            rgba[i * 4 + 2] = v;
            rgba[i * 4 + 3] = 255;
        }

        const png = await encodeGray4Png(rgba, width, height, { clampLevels: true });
        const chunks = parsePngChunks(png);

        expect(chunks.map(c => c.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
        const ihdr = chunks[0].data;
        expect(readU32BE(ihdr, 0)).toBe(width);
        expect(readU32BE(ihdr, 4)).toBe(height);
        expect([...ihdr.subarray(8, 13)]).toEqual([4, 0, 0, 0, 0]);
        expect(chunks[2].data.length).toBe(0);

        const inflated = await inflateZlib(chunks[1].data);
        expect(inflated).toEqual(packGray4Scanlines(rgba, width, height, { clampLevels: true }));

        const defaultPng = await encodeGray4Png(rgba, width, height);
        const defaultChunks = parsePngChunks(defaultPng);
        expect(await inflateZlib(defaultChunks[1].data)).toEqual(packGray4Scanlines(rgba, width, height));
    });
});
