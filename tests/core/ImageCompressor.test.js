import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let ImageCompressor, PAGE_ASPECT, GRAY4_PNG_FORMAT, clampImageLevels, detectCropBounds;
let canvases;
let bitmap;

/**
 * Подменяет createImageBitmap и OffscreenCanvas: каждый холст запоминает размер
 * и вызовы рисования, а convertToBlob возвращает Blob с описанием части.
 * @param {{width?: number, height?: number, decodeFails?: boolean, blobType?: string,
 * pixels?: function(number, number): Uint8ClampedArray}} [options] -
 * Размер декодированного изображения, ошибка декодирования, тип результата и генератор пикселей.
 * @returns {void}
 */
function stubCanvas({ width = 800, height = 1000, decodeFails = false, blobType, pixels } = {}) {
    canvases = [];
    bitmap = { width, height, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => {
        if (decodeFails) throw new Error('bad image');
        return bitmap;
    }));
    vi.stubGlobal('OffscreenCanvas', class {
        constructor(w, h) {
            this.width = w;
            this.height = h;
            this.ctx = {
                fillRect: vi.fn(),
                drawImage: vi.fn(),
                getImageData: vi.fn((_x, _y, gw, gh) => ({
                    width: gw,
                    height: gh,
                    data: pixels ? pixels(gw, gh) : new Uint8ClampedArray(gw * gh * 4).fill(255)
                })),
                putImageData: vi.fn(),
                fillStyle: '',
                imageSmoothingQuality: ''
            };
            canvases.push(this);
        }
        getContext() { return this.ctx; }
        async convertToBlob({ type, quality }) {
            return new Blob([`${this.width}x${this.height}@${quality}`], { type: blobType ?? type });
        }
    });
}

const decode = base64 => atob(base64);

beforeEach(async () => {
    vi.resetModules();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    ({ ImageCompressor, PAGE_ASPECT, GRAY4_PNG_FORMAT, clampImageLevels, detectCropBounds } =
        await import('../../core/ImageCompressor.js'));
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('ImageCompressor.process', () => {
    it('Decodes the image once and encodes it once with the format and quality', async () => {
        stubCanvas();
        const parts = await ImageCompressor.process(btoa('raw'), 'image/png', { format: 'image/webp', quality: 0.8 });
        expect(parts).toHaveLength(1);
        expect(parts[0].contentType).toBe('image/webp');
        expect(decode(parts[0].base64)).toBe('800x1000@0.8');
        expect(createImageBitmap).toHaveBeenCalledTimes(1);
        const [blob] = createImageBitmap.mock.calls[0];
        expect(blob.type).toBe('image/png');
        expect(bitmap.close).toHaveBeenCalled();
    });

    it('Uses the requested format when the encoded Blob has no type', async () => {
        stubCanvas({ blobType: '' });
        const [part] = await ImageCompressor.process(btoa('raw'), 'image/png', { format: 'image/webp' });
        expect(part.contentType).toBe('image/webp');
    });

    it('Fills the background white for JPEG only', async () => {
        stubCanvas();
        await ImageCompressor.process(btoa('raw'), 'image/png');
        expect(canvases[0].ctx.fillStyle).toBe('#ffffff');
        expect(canvases[0].ctx.fillRect).toHaveBeenCalledWith(0, 0, 800, 1000);

        await ImageCompressor.process(btoa('raw'), 'image/png', { format: 'image/png' });
        expect(canvases[1].ctx.fillRect).not.toHaveBeenCalled();
    });

    it('Fits the image into the box without upscaling', async () => {
        stubCanvas({ width: 1000, height: 2000 });
        await ImageCompressor.process(btoa('raw'), 'image/jpeg', { maxWidth: 560, maxHeight: 740 });
        expect([canvases[0].width, canvases[0].height]).toEqual([370, 740]);

        await ImageCompressor.process(btoa('raw'), 'image/jpeg', { maxWidth: 5000, maxHeight: 5000 });
        expect([canvases[1].width, canvases[1].height]).toEqual([1000, 2000]);
    });

    it('Does not split an image that fits the page aspect (with 10% tolerance)', async () => {
        stubCanvas({ width: 1000, height: Math.floor(1000 * PAGE_ASPECT * 1.1) });
        const parts = await ImageCompressor.process(btoa('raw'), 'image/jpeg', { splitAspect: PAGE_ASPECT });
        expect(parts).toHaveLength(1);
    });

    it('Splits a long image into equal parts no taller than an A4 page', async () => {
        stubCanvas({ width: 1000, height: 5000 });
        const parts = await ImageCompressor.process(btoa('raw'), 'image/jpeg', { splitAspect: PAGE_ASPECT });
        expect(parts).toHaveLength(4);
        expect(canvases.map(c => c.height)).toEqual([1250, 1250, 1250, 1250]);
        expect(canvases[1].ctx.drawImage).toHaveBeenCalledWith(bitmap, 0, 1250, 1000, 1250, 0, 0, 1000, 1250);
        expect(createImageBitmap).toHaveBeenCalledTimes(1);
    });

    it('Gives the remainder to the last part', async () => {
        stubCanvas({ width: 100, height: 1001 });
        await ImageCompressor.process(btoa('raw'), 'image/jpeg', { splitAspect: 2 });
        expect(canvases.map(c => c.height)).toEqual([166, 166, 166, 166, 166, 171]);
    });

    it('Limits the part height by maxPartHeight for wide images', async () => {
        stubCanvas({ width: 2000, height: 7200 });
        const parts = await ImageCompressor.process(btoa('raw'), 'image/jpeg', { splitAspect: PAGE_ASPECT, maxPartHeight: 1800 });
        expect(parts).toHaveLength(4);
        expect(canvases.every(c => c.height === 1800)).toBe(true);
    });

    it('Does not split high-res standard manga pages whose aspect ratio fits a page even when taller than maxPartHeight', async () => {
        stubCanvas({ width: 1600, height: 2300 });
        const parts = await ImageCompressor.process(btoa('raw'), 'image/jpeg', { splitAspect: PAGE_ASPECT, maxPartHeight: 1800 });
        expect(parts).toHaveLength(1);
        expect([canvases[0].width, canvases[0].height]).toEqual([1600, 2300]);
    });

    it('Splits by maxPartHeight alone when splitAspect is omitted', async () => {
        stubCanvas({ width: 1600, height: 3600 });
        const parts = await ImageCompressor.process(btoa('raw'), 'image/jpeg', { maxPartHeight: 1800 });
        expect(parts).toHaveLength(2);
        expect(canvases.map(c => c.height)).toEqual([1800, 1800]);
    });

    it('Fits every part into the box', async () => {
        stubCanvas({ width: 1000, height: 5000 });
        await ImageCompressor.process(btoa('raw'), 'image/jpeg', { splitAspect: PAGE_ASPECT, maxWidth: 500 });
        expect(canvases.map(c => [c.width, c.height])).toEqual([[500, 625], [500, 625], [500, 625], [500, 625]]);
    });

    it('Uses the type of the encoded blob (the browser may fall back to PNG)', async () => {
        stubCanvas({ blobType: 'image/png' });
        const [part] = await ImageCompressor.process(btoa('raw'), 'image/jpeg', { format: 'image/webp' });
        expect(part.contentType).toBe('image/png');
    });

    it('Keeps the original image when it cannot be decoded', async () => {
        stubCanvas({ decodeFails: true });
        const parts = await ImageCompressor.process('b3JpZw==', 'image/gif', { splitAspect: PAGE_ASPECT });
        expect(parts).toEqual([{ base64: 'b3JpZw==', contentType: 'image/gif' }]);
        expect(console.warn).toHaveBeenCalledWith('[ImageCompressor] Failed to decode image, keeping original:',
            expect.objectContaining({ message: 'bad image' }));
    });

    it('Does not need document', async () => {
        stubCanvas();
        vi.stubGlobal('document', undefined);
        await expect(ImageCompressor.process(btoa('raw'), 'image/png')).resolves.toHaveLength(1);
    });

    it('Applies a grayscale filter only when grayscale is enabled', async () => {
        stubCanvas();
        await ImageCompressor.process(btoa('raw'), 'image/jpeg');
        expect(canvases[0].ctx.filter).toBeUndefined();

        await ImageCompressor.process(btoa('raw'), 'image/jpeg', { grayscale: true });
        expect(canvases[1].ctx.filter).toBe('grayscale(100%)');
    });

    it('Rotates the bounding box for landscape spreads when matchOrientation is enabled', async () => {
        stubCanvas({ width: 4000, height: 2800 });
        await ImageCompressor.process(btoa('raw'), 'image/jpeg', {
            maxWidth: 1264, maxHeight: 1680, matchOrientation: true
        });
        expect([canvases[0].width, canvases[0].height]).toEqual([1680, 1176]);

        await ImageCompressor.process(btoa('raw'), 'image/jpeg', {
            maxWidth: 1264, maxHeight: 1680, matchOrientation: false
        });
        expect([canvases[1].width, canvases[1].height]).toEqual([1264, 885]);
    });

    it('Keeps portrait pages, square bounds and single-axis limits unrotated with matchOrientation', async () => {
        stubCanvas({ width: 2000, height: 2800 });
        await ImageCompressor.process(btoa('raw'), 'image/jpeg', {
            maxWidth: 1264, maxHeight: 1680, matchOrientation: true
        });
        expect([canvases[0].width, canvases[0].height]).toEqual([1200, 1680]);

        await ImageCompressor.process(btoa('raw'), 'image/jpeg', {
            maxWidth: 1264, matchOrientation: true
        });
        expect([canvases[1].width, canvases[1].height]).toEqual([1264, 1770]);

        stubCanvas({ width: 2000, height: 2000 });
        await ImageCompressor.process(btoa('raw'), 'image/jpeg', {
            maxWidth: 1264, maxHeight: 1680, matchOrientation: true
        });
        expect([canvases[0].width, canvases[0].height]).toEqual([1264, 1264]);
    });

    it('Does not rotate the bounding box for slices of a split long webtoon', async () => {
        stubCanvas({ width: 2000, height: 8000 });
        await ImageCompressor.process(btoa('raw'), 'image/jpeg', {
            splitAspect: PAGE_ASPECT, maxPartHeight: 1800,
            maxWidth: 1264, maxHeight: 1680, matchOrientation: true
        });
        expect(canvases).toHaveLength(5);
        expect(canvases.every(c => c.width === 1264 && c.height === 1011)).toBe(true);
    });

    it('Encodes true 4-bit grayscale PNG when format is image/png+gray4', async () => {
        stubCanvas({
            width: 4,
            height: 2,
            pixels: (w, h) => new Uint8ClampedArray(w * h * 4).fill(128)
        });
        const [part] = await ImageCompressor.process(btoa('raw'), 'image/jpeg', {
            format: GRAY4_PNG_FORMAT, grayscale: true, clampLevels: true
        });
        expect(part.contentType).toBe('image/png');
        const bytes = Uint8Array.from(atob(part.base64), c => c.charCodeAt(0));
        expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
        expect(bytes[24]).toBe(4); // bit_depth = 4
        expect(bytes[25]).toBe(0); // color_type = 0 (Grayscale)
        expect(canvases[0].ctx.fillRect).toHaveBeenCalledWith(0, 0, 4, 2);
        expect(canvases[0].ctx.filter).toBeUndefined();
    });

    it('Applies ClampBW via putImageData for JPEG/WebP when clampLevels is enabled', async () => {
        const sample = new Uint8ClampedArray([
            8, 9, 10, 255,      // near-black -> 0
            245, 250, 248, 255, // near-white -> 255
            100, 120, 140, 255, // midtone -> unchanged
            5, 5, 200, 255      // saturated dark blue -> unchanged
        ]);
        stubCanvas({ width: 2, height: 2, pixels: () => new Uint8ClampedArray(sample) });
        await ImageCompressor.process(btoa('raw'), 'image/jpeg', { format: 'image/webp', clampLevels: true });
        expect(canvases[0].ctx.putImageData).toHaveBeenCalledTimes(1);
        const [written] = canvases[0].ctx.putImageData.mock.calls[0];
        expect([...written.data]).toEqual([
            0, 0, 0, 255,
            255, 255, 255, 255,
            100, 120, 140, 255,
            5, 5, 200, 255
        ]);
    });

    it('Auto-crops white margins before resizing when autoCrop is enabled', async () => {
        const w = 100;
        const h = 100;
        const makePage = () => {
            const buf = new Uint8ClampedArray(w * h * 4).fill(255);
            for (let y = 20; y < 80; y++) {
                for (let x = 20; x < 80; x++) {
                    const p = (y * w + x) * 4;
                    buf[p] = 20;
                    buf[p + 1] = 20;
                    buf[p + 2] = 20;
                }
            }
            return buf;
        };
        stubCanvas({ width: w, height: h, pixels: makePage });
        await ImageCompressor.process(btoa('raw'), 'image/jpeg', { autoCrop: true });
        expect(canvases).toHaveLength(2);
        // Probe canvas is 100x100; output canvas is cropped to [16..83] = 68x68 (content 20..79 + 4px padding)
        expect([canvases[1].width, canvases[1].height]).toEqual([68, 68]);
        expect(canvases[1].ctx.drawImage).toHaveBeenCalledWith(bitmap, 16, 16, 68, 68, 0, 0, 68, 68);
    });
});

describe('clampImageLevels and detectCropBounds', () => {
    it('clampImageLevels handles edge values without altering colored pixels', () => {
        const data = new Uint8ClampedArray([
            10, 10, 10, 255,
            245, 245, 245, 255,
            250, 250, 100, 255
        ]);
        clampImageLevels(data);
        expect([...data]).toEqual([0, 0, 0, 255, 255, 255, 255, 255, 250, 250, 100, 255]);
    });

    it('detectCropBounds returns full bounds for blank or sparse pages and ignores isolated dust specks', () => {
        const blank = new Uint8ClampedArray(50 * 50 * 4).fill(255);
        expect(detectCropBounds(blank, 50, 50)).toEqual({ x: 0, y: 0, w: 50, h: 50 });

        const sparse = new Uint8ClampedArray(100 * 100 * 4).fill(255);
        for (let y = 45; y < 55; y++) {
            for (let x = 45; x < 55; x++) {
                const p = (y * 100 + x) * 4;
                sparse[p] = 0;
                sparse[p + 1] = 0;
                sparse[p + 2] = 0;
            }
        }
        expect(detectCropBounds(sparse, 100, 100)).toEqual({ x: 0, y: 0, w: 100, h: 100 });

        const withDust = new Uint8ClampedArray(100 * 100 * 4).fill(255);
        // Single dust pixel at (2, 2) should be ignored because minRowPx >= 2
        withDust[(2 * 100 + 2) * 4] = 0;
        // Real content block with blue-channel-only darkness at [20..79]
        for (let y = 20; y < 80; y++) {
            for (let x = 20; x < 80; x++) {
                const p = (y * 100 + x) * 4;
                withDust[p] = 250;
                withDust[p + 1] = 250;
                withDust[p + 2] = 100;
            }
        }
        expect(detectCropBounds(withDust, 100, 100)).toEqual({ x: 16, y: 16, w: 68, h: 68 });
    });
});

describe('ImageCompressor.compress', () => {
    it('Keeps its signature and returns one image', async () => {
        stubCanvas({ width: 1000, height: 5000 });
        const result = await ImageCompressor.compress(btoa('raw'), 'image/png', { quality: 0.5, maxWidth: 100 });
        expect(result.contentType).toBe('image/jpeg');
        expect(decode(result.base64)).toBe('100x500@0.5');
        expect(canvases).toHaveLength(1);
    });

    it('Defaults to JPEG with quality 0.92', async () => {
        stubCanvas();
        const result = await ImageCompressor.compress(btoa('raw'), 'image/png');
        expect(decode(result.base64)).toBe('800x1000@0.92');
        expect(result.contentType).toBe('image/jpeg');
    });

    it('Returns the original image when it cannot be decoded', async () => {
        stubCanvas({ decodeFails: true });
        await expect(ImageCompressor.compress('b3JpZw==', 'image/png')).resolves.toEqual({ base64: 'b3JpZw==', contentType: 'image/png' });
    });

    it('Forwards grayscale, matchOrientation, clampLevels and autoCrop options', async () => {
        stubCanvas({ width: 4000, height: 2800 });
        const result = await ImageCompressor.compress(btoa('raw'), 'image/jpeg', {
            format: 'image/webp', quality: 0.85, maxWidth: 1264, maxHeight: 1680,
            grayscale: true, matchOrientation: true, clampLevels: true, autoCrop: false
        });
        expect(result.contentType).toBe('image/webp');
        expect(decode(result.base64)).toBe('1680x1176@0.85');
        expect(canvases[0].ctx.filter).toBe('grayscale(100%)');
        expect(canvases[0].ctx.putImageData).toHaveBeenCalledTimes(1);
    });
});
