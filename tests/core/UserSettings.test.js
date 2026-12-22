import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
    COVER_QUALITY_DEFAULT, COVER_QUALITY_KEY, COVER_QUALITY_ORIG, CREATE_SERIES_FOLDER_KEY,
    DEFAULT_IMAGE_QUALITY, DEFAULT_MAX_CHAPTERS, DEFAULT_MAX_SIZE_MB, DOWNLOAD_SUBFOLDER_KEY,
    IMAGE_AUTO_CROP_KEY, IMAGE_CLAMP_LEVELS_KEY, IMAGE_FORMAT_JPEG, IMAGE_FORMAT_KEY,
    IMAGE_FORMAT_PNG_GRAY4, IMAGE_FORMAT_WEBP, IMAGE_GRAYSCALE_KEY, IMAGE_MAX_HEIGHT_KEY,
    IMAGE_MAX_WIDTH_KEY, IMAGE_QUALITY_KEY, imageServerStorageKey, MAX_CHAPTERS_KEY, MAX_SIZE_KEY,
    normalizeImageDimension, normalizeImageQuality, OVERWRITE_EXISTING_KEY, PAD_VOLUME_NUMBERS_KEY,
    PART_LIMIT_CHAPTERS, PART_LIMIT_MODE_KEY, PART_LIMIT_SIZE, RANGE_MODE_CHAPTERS, RANGE_MODE_KEY,
    RANGE_MODE_VOLUMES, readCoverQuality, readFolderSettings, readImageSettings, readPartLimit,
    readPartLimitMode, readRangeMode, readSkipCompression, settingsStorage, SKIP_COMPRESSION_KEY
} from '../../core/UserSettings.js';

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('core/UserSettings', () => {
    it('Keeps the keys of the settings saved by earlier versions', () => {
        expect([MAX_SIZE_KEY, MAX_CHAPTERS_KEY, PART_LIMIT_MODE_KEY, RANGE_MODE_KEY]).toEqual([
            'manga_parser_max_size_mb', 'manga_parser_max_chapters',
            'manga_parser_part_limit_mode', 'manga_parser_range_mode'
        ]);
        expect([DEFAULT_MAX_SIZE_MB, DEFAULT_MAX_CHAPTERS]).toEqual([200, 50]);
    });

    it('Stores the settings in localStorage', () => {
        settingsStorage.set(MAX_SIZE_KEY, 300);
        expect(localStorage.getItem(MAX_SIZE_KEY)).toBe('300');
    });

    describe('readPartLimitMode', () => {
        it.each([
            [null, PART_LIMIT_SIZE],
            ['size', PART_LIMIT_SIZE],
            ['chapters', PART_LIMIT_CHAPTERS],
            ['bogus', PART_LIMIT_SIZE]
        ])('Reads the stored mode %s as %s', (stored, mode) => {
            if (stored !== null) localStorage.setItem(PART_LIMIT_MODE_KEY, stored);
            expect(readPartLimitMode()).toBe(mode);
        });
    });

    describe('readRangeMode', () => {
        it.each([
            [null, RANGE_MODE_CHAPTERS],
            ['chapters', RANGE_MODE_CHAPTERS],
            ['volumes', RANGE_MODE_VOLUMES],
            ['bogus', RANGE_MODE_CHAPTERS]
        ])('Reads the stored mode %s as %s', (stored, mode) => {
            if (stored !== null) localStorage.setItem(RANGE_MODE_KEY, stored);
            expect(readRangeMode()).toBe(mode);
        });
    });

    describe('readPartLimit', () => {
        it('Limits parts by the default size when nothing is stored', () => {
            expect(readPartLimit()).toEqual({ maxSizeMB: 200, maxChapters: 0 });
        });

        it('Limits parts by the stored size and ignores the stored number of chapters in the size mode', () => {
            localStorage.setItem(MAX_SIZE_KEY, '300');
            localStorage.setItem(MAX_CHAPTERS_KEY, '10');
            expect(readPartLimit()).toEqual({ maxSizeMB: 300, maxChapters: 0 });
        });

        it('Limits parts by the stored number of chapters in the chapters mode', () => {
            localStorage.setItem(PART_LIMIT_MODE_KEY, 'chapters');
            localStorage.setItem(MAX_CHAPTERS_KEY, '10');
            expect(readPartLimit()).toEqual({ maxSizeMB: 200, maxChapters: 10 });
        });

        it('Uses the defaults for values that are not numbers', () => {
            localStorage.setItem(PART_LIMIT_MODE_KEY, 'chapters');
            localStorage.setItem(MAX_SIZE_KEY, 'x');
            localStorage.setItem(MAX_CHAPTERS_KEY, 'y');
            expect(readPartLimit()).toEqual({ maxSizeMB: 200, maxChapters: 50 });
        });
    });

    describe('readSkipCompression and imageServerStorageKey', () => {
        it('Defaults skipCompression to false and reads "true" as true', () => {
            expect(SKIP_COMPRESSION_KEY).toBe('manga_parser_skip_compression');
            expect(readSkipCompression()).toBe(false);
            localStorage.setItem(SKIP_COMPRESSION_KEY, 'true');
            expect(readSkipCompression()).toBe(true);
            localStorage.setItem(SKIP_COMPRESSION_KEY, 'false');
            expect(readSkipCompression()).toBe(false);
        });

        it('Builds the per-service image server storage key', () => {
            expect(imageServerStorageKey('mangalib')).toBe('mangalib_image_server');
            expect(imageServerStorageKey('hlib')).toBe('hlib_image_server');
        });
    });

    describe('image processing settings', () => {
        it('Normalizes image quality within 50..100 with default 92', () => {
            expect(DEFAULT_IMAGE_QUALITY).toBe(92);
            expect(normalizeImageQuality(null)).toBe(92);
            expect(normalizeImageQuality('')).toBe(92);
            expect(normalizeImageQuality('abc')).toBe(92);
            expect(normalizeImageQuality('10')).toBe(50);
            expect(normalizeImageQuality(85)).toBe(85);
            expect(normalizeImageQuality('150')).toBe(100);
        });

        it('Normalizes image dimensions to 0 or 100..10000', () => {
            expect(normalizeImageDimension(null)).toBe(0);
            expect(normalizeImageDimension('')).toBe(0);
            expect(normalizeImageDimension('abc')).toBe(0);
            expect(normalizeImageDimension('0')).toBe(0);
            expect(normalizeImageDimension('-200')).toBe(0);
            expect(normalizeImageDimension('50')).toBe(100);
            expect(normalizeImageDimension('1264')).toBe(1264);
            expect(normalizeImageDimension('50000')).toBe(10000);
        });

        it('Reads default and stored image settings from localStorage', () => {
            expect(readImageSettings()).toEqual({
                format: IMAGE_FORMAT_JPEG,
                quality: 92,
                maxWidth: 0,
                maxHeight: 0,
                grayscale: false,
                clampLevels: false,
                autoCrop: false
            });

            localStorage.setItem(IMAGE_FORMAT_KEY, IMAGE_FORMAT_WEBP);
            localStorage.setItem(IMAGE_QUALITY_KEY, '80');
            localStorage.setItem(IMAGE_MAX_WIDTH_KEY, '1264');
            localStorage.setItem(IMAGE_MAX_HEIGHT_KEY, '1680');
            localStorage.setItem(IMAGE_GRAYSCALE_KEY, 'true');
            localStorage.setItem(IMAGE_CLAMP_LEVELS_KEY, 'true');
            localStorage.setItem(IMAGE_AUTO_CROP_KEY, 'true');

            expect(readImageSettings()).toEqual({
                format: IMAGE_FORMAT_WEBP,
                quality: 80,
                maxWidth: 1264,
                maxHeight: 1680,
                grayscale: true,
                clampLevels: true,
                autoCrop: true
            });

            localStorage.setItem(IMAGE_FORMAT_KEY, IMAGE_FORMAT_PNG_GRAY4);
            expect(readImageSettings().format).toBe(IMAGE_FORMAT_PNG_GRAY4);

            localStorage.setItem(IMAGE_FORMAT_KEY, 'image/bmp');
            expect(readImageSettings().format).toBe(IMAGE_FORMAT_JPEG);
        });
    });

    describe('readCoverQuality', () => {
        it.each([
            [null, COVER_QUALITY_DEFAULT],
            ['default', COVER_QUALITY_DEFAULT],
            ['orig', COVER_QUALITY_ORIG],
            ['bogus', COVER_QUALITY_DEFAULT]
        ])('Reads the stored cover quality %s as %s', (stored, expected) => {
            expect(COVER_QUALITY_KEY).toBe('manga_parser_cover_quality');
            if (stored !== null) localStorage.setItem(COVER_QUALITY_KEY, stored);
            expect(readCoverQuality()).toBe(expected);
        });
    });

    describe('readFolderSettings', () => {
        it('Reads defaults and stored folder preferences', () => {
            expect(readFolderSettings()).toEqual({
                subfolder: '',
                createSeriesFolder: true,
                padVolumeNumbers: false,
                overwriteExisting: false
            });
            localStorage.setItem(DOWNLOAD_SUBFOLDER_KEY, '  Manga  ');
            localStorage.setItem(CREATE_SERIES_FOLDER_KEY, 'false');
            localStorage.setItem(PAD_VOLUME_NUMBERS_KEY, 'true');
            localStorage.setItem(OVERWRITE_EXISTING_KEY, 'true');
            expect(readFolderSettings()).toEqual({
                subfolder: 'Manga',
                createSeriesFolder: false,
                padVolumeNumbers: true,
                overwriteExisting: true
            });
        });
    });
});
