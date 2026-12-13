import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const jszipCode = readFileSync(resolve(root, 'lib/jszip.min.js'), 'utf8');
const loadRealJSZip = () => (0, eval)(jszipCode); // eslint-disable-line no-eval

const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const GIF_B64 = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const WEBP_B64 = 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
const JPEG_B64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=';

const imgBlock = (base64 = PNG_1x1, contentType = 'image/jpeg') => ({
    type: 'image',
    data: { base64, contentType }
});

let CBZExporter;

beforeEach(async () => {
    vi.resetModules();
    loadRealJSZip();
    ({ CBZExporter } = await import('../../exporters/CBZExporter.js'));
});

afterEach(() => {
    delete globalThis.JSZip;
    vi.restoreAllMocks();
});

describe('CBZExporter', () => {
    let exporter;

    beforeEach(() => {
        exporter = new CBZExporter();
    });

    it('Sets format property to "cbz"', () => {
        expect(exporter.format).toBe('cbz');
    });

    describe('sanitize', () => {
        it('Replaces forbidden chars and whitespace, trims underscores and truncates', () => {
            expect(exporter.sanitize('file<>name: 1')).toBe('file_name_1');
            expect(exporter.sanitize('__hello   world__')).toBe('hello_world');
            expect(exporter.sanitize('___')).toBe('manga');
            expect(exporter.sanitize('a'.repeat(300)).length).toBe(180);
        });
    });

    describe('mimeToExt', () => {
        it('Maps known MIME types and falls back to jpg', () => {
            expect(exporter.mimeToExt('image/png')).toBe('png');
            expect(exporter.mimeToExt('IMAGE/PNG')).toBe('png');
            expect(exporter.mimeToExt('image/webp')).toBe('webp');
            expect(exporter.mimeToExt('image/gif')).toBe('gif');
            expect(exporter.mimeToExt('image/avif')).toBe('avif');
            expect(exporter.mimeToExt('image/jpeg')).toBe('jpg');
            expect(exporter.mimeToExt('')).toBe('jpg');
            expect(exporter.mimeToExt(null)).toBe('jpg');
        });
    });

    describe('formatNumber', () => {
        it('Pads only the integer part for whole and fractional chapter numbers', () => {
            expect(exporter.formatNumber(1, 3, 1)).toBe('001');
            expect(exporter.formatNumber('0', 3, 1)).toBe('000');
            expect(exporter.formatNumber('1.5', 3, 1)).toBe('001.5');
            expect(exporter.formatNumber(12.5, 3, 1)).toBe('012.5');
            expect(exporter.formatNumber('0.5', 3, 1)).toBe('000.5');
            expect(exporter.formatNumber('100.25', 3, 1)).toBe('100.25');
            expect(exporter.formatNumber('1000', 3, 1)).toBe('1000');
            expect(exporter.formatNumber('2', 2, 1)).toBe('02');
            expect(exporter.formatNumber('1.5', 2, 1)).toBe('01.5');
        });

        it('Sanitizes suffixes and non-numeric values safely', () => {
            expect(exporter.formatNumber('1/2', 3, 1)).toBe('001_2');
            expect(exporter.formatNumber('1 2', 3, 1)).toBe('001_2');
            expect(exporter.formatNumber('1..5', 3, 1)).toBe('001.5');
            expect(exporter.formatNumber('1.', 3, 1)).toBe('001');
            expect(exporter.formatNumber('Спешл 1', 3, 4)).toBe('Спешл_1');
            expect(exporter.formatNumber('..', 3, 4)).toBe('004');
            expect(exporter.formatNumber('///', 3, 7)).toBe('007');
        });

        it('Uses fallback when value is null, undefined, or blank', () => {
            expect(exporter.formatNumber(null, 3, 5)).toBe('005');
            expect(exporter.formatNumber(undefined, 2, 1)).toBe('01');
            expect(exporter.formatNumber('   ', 3, 2)).toBe('002');
        });
    });

    describe('_parseCover and _detectMimeFromBase64', () => {
        it('Detects extension from data-URL MIME type', () => {
            expect(exporter._parseCover(`data:image/png;base64,${PNG_1x1}`)).toEqual({ base64: PNG_1x1, ext: 'png' });
            expect(exporter._parseCover(`data:image/webp;base64,${WEBP_B64}`)).toEqual({ base64: WEBP_B64, ext: 'webp' });
            expect(exporter._parseCover(`data:image/gif;base64,${GIF_B64}`)).toEqual({ base64: GIF_B64, ext: 'gif' });
            expect(exporter._parseCover(`data:image/jpeg;base64,${JPEG_B64}`)).toEqual({ base64: JPEG_B64, ext: 'jpg' });
            expect(exporter._parseCover(`data:image/avif;charset=utf-8;base64,AAAA`)).toEqual({ base64: 'AAAA', ext: 'avif' });
        });

        it('Detects extension from raw base64 magic bytes without data-URL prefix', () => {
            expect(exporter._parseCover(PNG_1x1)).toEqual({ base64: PNG_1x1, ext: 'png' });
            expect(exporter._parseCover(GIF_B64)).toEqual({ base64: GIF_B64, ext: 'gif' });
            expect(exporter._parseCover(WEBP_B64)).toEqual({ base64: WEBP_B64, ext: 'webp' });
            expect(exporter._parseCover(JPEG_B64)).toEqual({ base64: JPEG_B64, ext: 'jpg' });
            expect(exporter._parseCover(`not-a-data-url,${PNG_1x1}`)).toEqual({ base64: PNG_1x1, ext: 'png' });
        });

        it('Returns null for empty, non-string, or payload-less cover values', () => {
            expect(exporter._parseCover('')).toBeNull();
            expect(exporter._parseCover(null)).toBeNull();
            expect(exporter._parseCover(123)).toBeNull();
            expect(exporter._parseCover('   ')).toBeNull();
            expect(exporter._parseCover('data:image/png;base64,   ')).toBeNull();
        });
    });

    describe('_resolveMangaDirection', () => {
        it('Returns "No" for Western comics by label or type_id', () => {
            expect(exporter._resolveMangaDirection({ type: { id: 9, label: 'Комикс' } })).toBe('No');
            expect(exporter._resolveMangaDirection({ type: 'Comic' })).toBe('No');
            expect(exporter._resolveMangaDirection({ type: { name: 'Graphic Novel' } })).toBe('No');
            expect(exporter._resolveMangaDirection({ type_id: 9 })).toBe('No');
        });

        it('Returns "Yes" for Manhwa, Manhua, OEL, Rumanga, Webtoon, or web format', () => {
            expect(exporter._resolveMangaDirection({ type: { id: 5, label: 'Манхва' } })).toBe('Yes');
            expect(exporter._resolveMangaDirection({ type: { id: 6, label: 'Маньхуа' } })).toBe('Yes');
            expect(exporter._resolveMangaDirection({ type: { id: 4, label: 'OEL-манга' } })).toBe('Yes');
            expect(exporter._resolveMangaDirection({ type: { id: 8, label: 'Руманга' } })).toBe('Yes');
            expect(exporter._resolveMangaDirection({ type: 'Manhwa' })).toBe('Yes');
            expect(exporter._resolveMangaDirection({ typeId: 5 })).toBe('Yes');
            expect(exporter._resolveMangaDirection({ format: [{ name: 'Веб' }] })).toBe('Yes');
            expect(exporter._resolveMangaDirection({ format: [{ label: 'Webtoon' }] })).toBe('Yes');
            expect(exporter._resolveMangaDirection({ format: ['web'] })).toBe('Yes');
            expect(exporter._resolveMangaDirection({ format: [{}] })).toBe('YesAndRightToLeft');
        });

        it('Returns "YesAndRightToLeft" for Japanese manga and by default', () => {
            expect(exporter._resolveMangaDirection({ typeLabel: 'Комикс' })).toBe('No');
            expect(exporter._resolveMangaDirection({ typeLabel: 'Манхва' })).toBe('Yes');
            expect(exporter._resolveMangaDirection({ type: { id: 1, label: 'Манга' } })).toBe('YesAndRightToLeft');
            expect(exporter._resolveMangaDirection({ type: { id: 1, label: 'Манга' }, format: [{ name: 'Веб' }] }))
                .toBe('YesAndRightToLeft');
            expect(exporter._resolveMangaDirection({ type_id: 1 })).toBe('YesAndRightToLeft');
            expect(exporter._resolveMangaDirection({})).toBe('YesAndRightToLeft');
        });
    });

    describe('_extractSeriesName and _extractYear', () => {
        it('Strips DownloadManager volume and part suffix from Series', () => {
            expect(exporter._extractSeriesName('Берсерк Том 1')).toBe('Берсерк');
            expect(exporter._extractSeriesName('Берсерк Том 12 (Часть 2)')).toBe('Берсерк');
            expect(exporter._extractSeriesName('Берсерк')).toBe('Берсерк');
            expect(exporter._extractSeriesName('Том 1')).toBe('Том 1');
            expect(exporter._extractSeriesName('')).toBe('');
        });

        it('Extracts 4-digit year from releaseDate strings', () => {
            expect(exporter._extractYear('2020')).toBe('2020');
            expect(exporter._extractYear('2021-05-14')).toBe('2021');
            expect(exporter._extractYear('неизвестно')).toBe('');
            expect(exporter._extractYear('')).toBe('');
        });
    });

    describe('_collectImageChapters and _hasTextContent', () => {
        it('Returns empty/false for non-array chapters', () => {
            expect(exporter._collectImageChapters(null)).toEqual([]);
            expect(exporter._hasTextContent(null)).toBe(false);
        });

        it('Ignores error/deferred placeholders when detecting real text', () => {
            const chapters = [
                { content: null },
                {
                    content: [
                        { type: 'text', text: '[Ошибка загрузки изображения 1]' },
                        { type: 'text', text: '[Ошибка загрузки главы: network error]' },
                        { type: 'text', text: '[Изображение 2 загружается в фоне]' },
                        { type: 'text', text: 'Custom pending', pendingImage: { label: 'custom' } },
                        { type: 'text', text: '[Глава загружается в фоне]' },
                        { type: 'text', text: '   ' },
                        { type: 'text' },
                        { type: 'image', data: null }
                    ]
                }
            ];
            expect(exporter._hasTextContent(chapters)).toBe(false);
            expect(exporter._collectImageChapters(chapters)).toEqual([]);
        });

        it('Detects real text content', () => {
            expect(exporter._hasTextContent([{ content: [{ type: 'text', text: 'Обычный абзац ранобэ' }] }])).toBe(true);
        });
    });

    describe('export', () => {
        it('Throws when JSZip is not loaded', async () => {
            delete globalThis.JSZip;
            await expect(exporter.export({ name: 'Test' }, [{ content: [imgBlock()] }]))
                .rejects.toThrow('[CBZExporter] JSZip not loaded');
        });

        it('Throws a descriptive error for text-only titles (RanobeLib)', async () => {
            const manga = { name: 'Ранобэ Том 1' };
            const chapters = [
                { title: 'Глава 1', volume: '1', number: '1', content: [{ type: 'text', text: 'Текст главы ранобэ.' }] }
            ];
            await expect(exporter.export(manga, chapters, `data:image/jpeg;base64,${JPEG_B64}`))
                .rejects.toThrow('Формат CBZ не поддерживает текстовые книги');
        });

        it('Throws when there are no images and no real text (empty chapters or failed images)', async () => {
            const chapters = [
                { title: 'Глава 1', volume: '1', number: '1', content: [{ type: 'text', text: '[Ошибка загрузки изображения 1]' }] },
                { title: 'Глава 2', volume: '1', number: '2', content: [] }
            ];
            await expect(exporter.export({ name: 'Empty' }, chapters))
                .rejects.toThrow('Нет изображений для экспорта в CBZ');
            await expect(exporter.export({ name: 'Empty' }, []))
                .rejects.toThrow('Нет изображений для экспорта в CBZ');
        });

        it('Exports fractional chapters in strict sorted order with proper cover extension and ComicInfo.xml', async () => {
            const manga = {
                name: 'Тест <манга> Том 1',
                rus_name: 'Локализованное название',
                authors: ['Автор 1', '', 'Автор 2'],
                artists: ['Художник'],
                summary: 'Описание & сюжет',
                genres: ['Драма', 'Экшен'],
                tags: ['Школа'],
                releaseDate: '2020-04-01',
                rating: '16+',
                type: { id: 1, label: 'Манга' }
            };
            const chapters = [
                { title: 'Глава 1', volume: '1', number: '1', content: [imgBlock(PNG_1x1, 'image/png'), imgBlock(JPEG_B64, 'image/jpeg')] },
                { title: 'Глава 1.5 <экстра>', volume: '1', number: '1.5', content: [imgBlock(WEBP_B64, 'image/webp')] },
                { title: 'Глава 2', volume: '1', number: '2', content: [{ type: 'text', text: '[Ошибка загрузки изображения 1]' }, imgBlock(GIF_B64, 'image/gif')] },
                { title: 'Пустая глава', volume: '1', number: '3', content: [] },
                { title: 'Глава 12.5', volume: '1', number: '12.5', content: [imgBlock(PNG_1x1, 'image/png')] }
            ];

            const result = await exporter.export(manga, chapters, `data:image/png;base64,${PNG_1x1}`);

            expect(result.filename).toBe('Тест_манга_Том_1.cbz');
            expect(result.mimeType).toBe('application/vnd.comicbook+zip');
            expect(result.blob).toBeInstanceOf(Blob);
            expect(result.blob.type).toBe('application/vnd.comicbook+zip');

            const zip = await globalThis.JSZip.loadAsync(result.blob);
            const imageFiles = Object.keys(zip.files)
                .filter(name => !name.endsWith('/') && name !== 'ComicInfo.xml')
                .sort();

            expect(imageFiles).toEqual([
                '000_cover.png',
                '001_v01_c001/0001.png',
                '001_v01_c001/0002.jpg',
                '002_v01_c001.5/0001.webp',
                '003_v01_c002/0001.gif',
                '004_v01_c012.5/0001.png'
            ]);

            expect(await zip.file('000_cover.png').async('base64')).toBe(PNG_1x1);
            expect(await zip.file('002_v01_c001.5/0001.webp').async('base64')).toBe(WEBP_B64);

            const comicInfo = await zip.file('ComicInfo.xml').async('string');
            expect(comicInfo).toContain('<Title>Тест &lt;манга&gt; Том 1</Title>');
            expect(comicInfo).toContain('<Series>Тест &lt;манга&gt;</Series>');
            expect(comicInfo).toContain('<LocalizedSeries>Локализованное название</LocalizedSeries>');
            expect(comicInfo).toContain('<Volume>1</Volume>');
            expect(comicInfo).not.toContain('<Number>');
            expect(comicInfo).toContain('<Summary>Описание &amp; сюжет</Summary>');
            expect(comicInfo).toContain('<Year>2020</Year>');
            expect(comicInfo).toContain('<Writer>Автор 1, Автор 2</Writer>');
            expect(comicInfo).toContain('<Penciller>Художник</Penciller>');
            expect(comicInfo).toContain('<Genre>Драма, Экшен</Genre>');
            expect(comicInfo).toContain('<Tags>Школа</Tags>');
            expect(comicInfo).toContain('<PageCount>6</PageCount>');
            expect(comicInfo).toContain('<LanguageISO>ru</LanguageISO>');
            expect(comicInfo).toContain('<Manga>YesAndRightToLeft</Manga>');
            expect(comicInfo).toContain('<AgeRating>16+</AgeRating>');
            expect(comicInfo).toContain('<Page Image="0" Type="FrontCover"/>');
            expect(comicInfo).toContain('<Page Image="1" Type="Story" Bookmark="Глава 1"/>');
            expect(comicInfo).toContain('<Page Image="2" Type="Story"/>');
            expect(comicInfo).toContain('<Page Image="3" Type="Story" Bookmark="Глава 1.5 &lt;экстра&gt;"/>');
            expect(comicInfo).toContain('<Page Image="4" Type="Story" Bookmark="Глава 2"/>');
            expect(comicInfo).toContain('<Page Image="5" Type="Story" Bookmark="Глава 12.5"/>');
        });

        it('Includes <Number> and <Volume> for a single-chapter archive and handles WebP cover', async () => {
            const manga = {
                name: 'Соло левелинг Том 2',
                rus_name: 'Соло левелинг',
                type: { id: 5, label: 'Манхва' }
            };
            const chapters = [
                { title: 'Глава 12.5', volume: '2', number: '12.5', content: [imgBlock(JPEG_B64, 'image/jpeg')] }
            ];

            const result = await exporter.export(manga, chapters, `data:image/webp;base64,${WEBP_B64}`);
            const zip = await globalThis.JSZip.loadAsync(result.blob);

            expect(zip.file('000_cover.webp')).not.toBeNull();
            expect(zip.file('001_v02_c012.5/0001.jpg')).not.toBeNull();

            const comicInfo = await zip.file('ComicInfo.xml').async('string');
            expect(comicInfo).toContain('<Series>Соло левелинг</Series>');
            expect(comicInfo).not.toContain('<LocalizedSeries>');
            expect(comicInfo).toContain('<Volume>2</Volume>');
            expect(comicInfo).toContain('<Number>12.5</Number>');
            expect(comicInfo).toContain('<PageCount>2</PageCount>');
            expect(comicInfo).toContain('<Manga>Yes</Manga>');
        });

        it('Omits cover, <Volume>, and <Number> when absent or spanning multiple volumes, and warns when text is skipped', async () => {
            const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
            const chapters = [
                {
                    volume: '1.5',
                    content: [
                        { type: 'text', text: 'Авторское примечание' },
                        imgBlock(JPEG_B64)
                    ]
                },
                {
                    volume: '2',
                    number: '3',
                    content: [imgBlock(PNG_1x1, 'image/png')]
                }
            ];

            const result = await exporter.export(null, chapters);
            expect(result.filename).toBe('manga.cbz');
            expect(warnSpy).toHaveBeenCalledWith('[CBZExporter] Text blocks were skipped during CBZ export');

            const zip = await globalThis.JSZip.loadAsync(result.blob);
            expect(Object.keys(zip.files).filter(f => !f.endsWith('/')).sort()).toEqual([
                '001_v01.5_c001/0001.jpg',
                '002_v02_c003/0001.png',
                'ComicInfo.xml'
            ]);

            const comicInfo = await zip.file('ComicInfo.xml').async('string');
            expect(comicInfo).toContain('<Title>Без названия</Title>');
            expect(comicInfo).not.toContain('<Volume>');
            expect(comicInfo).not.toContain('<Number>');
            expect(comicInfo).not.toContain('FrontCover');
            expect(comicInfo).toContain('<PageCount>2</PageCount>');
            expect(comicInfo).toContain('<Page Image="0" Type="Story"/>');
            expect(comicInfo).toContain('<Page Image="1" Type="Story"/>');
        });

        it('Omits non-integer <Volume> for single chapter with non-integer volume', async () => {
            const chapters = [
                { volume: '1.5', number: '1', content: [imgBlock(JPEG_B64)] }
            ];
            const result = await exporter.export({ name: 'Special' }, chapters);
            const zip = await globalThis.JSZip.loadAsync(result.blob);
            const comicInfo = await zip.file('ComicInfo.xml').async('string');

            expect(comicInfo).not.toContain('<Volume>');
            expect(comicInfo).toContain('<Number>1</Number>');
        });

        it('Omits <Volume> and <Number> when single chapter has neither', async () => {
            const chapters = [
                { content: [imgBlock(JPEG_B64)] }
            ];
            const result = await exporter.export({ name: 'Oneshot' }, chapters);
            const zip = await globalThis.JSZip.loadAsync(result.blob);
            const comicInfo = await zip.file('ComicInfo.xml').async('string');

            expect(comicInfo).not.toContain('<Volume>');
            expect(comicInfo).not.toContain('<Number>');
            expect(zip.file('001_v01_c001/0001.jpg')).not.toBeNull();
        });

        it('Preserves zero volume and zero chapter number (prologues) and stores entries without recompression', async () => {
            const generateSpy = vi.spyOn(globalThis.JSZip.prototype, 'generateAsync');
            const chapters = [
                { title: 'Пролог', volume: 0, number: 0, content: [imgBlock(PNG_1x1, 'image/png')] }
            ];

            const result = await exporter.export({ name: 'Пролог Том 0' }, chapters, PNG_1x1);
            expect(generateSpy).toHaveBeenCalledWith({
                type: 'blob',
                compression: 'STORE',
                mimeType: 'application/vnd.comicbook+zip'
            });

            const zip = await globalThis.JSZip.loadAsync(result.blob);
            expect(zip.file('000_cover.png')).not.toBeNull();
            expect(zip.file('001_v00_c000/0001.png')).not.toBeNull();

            const comicInfo = await zip.file('ComicInfo.xml').async('string');
            const xml = new DOMParser().parseFromString(comicInfo, 'application/xml');
            expect(xml.querySelector('parsererror')).toBeNull();
            expect(xml.querySelector('Volume')?.textContent).toBe('0');
            expect(xml.querySelector('Number')?.textContent).toBe('0');
            expect(xml.querySelector('PageCount')?.textContent).toBe('2');

            const pageEls = [...xml.querySelectorAll('Pages > Page')];
            expect(pageEls.map(el => ({
                image: el.getAttribute('Image'),
                type: el.getAttribute('Type'),
                bookmark: el.getAttribute('Bookmark')
            }))).toEqual([
                { image: '0', type: 'FrontCover', bookmark: null },
                { image: '1', type: 'Story', bookmark: 'Пролог' }
            ]);
        });

        it('Produces valid XML and works end-to-end with BuiltinExporters and MangaPatcher', async () => {
            const { ExporterRegistry } = await import('../../exporters/BuiltinExporters.js');
            const { MangaPatcher } = await import('../../core/MangaPatcher.js');

            const patched = MangaPatcher.patch({
                rus_name: 'Стальной алхимик',
                eng_name: 'Fullmetal Alchemist',
                authors: [{ name: 'Хирому Аракава' }],
                artists: [{ name: 'Хирому Аракава' }],
                summary: 'История братьев Элриков',
                releaseDate: '2001-07-12',
                ageRestriction: { label: '16+' },
                genres: [{ name: 'Приключения' }, { name: 'Фэнтези' }],
                tags: [{ name: 'Алхимия' }],
                type: { id: 1, label: 'Манга' }
            });

            const builtIn = ExporterRegistry.create('cbz');
            const result = await builtIn.export(
                { ...patched, name: `${patched.name} Том 1 (Часть 1)` },
                [
                    { title: 'Глава 1', volume: '1', number: '1', content: [imgBlock(PNG_1x1, 'image/png')] },
                    { title: 'Глава 1.5', volume: '1', number: '1.5', content: [imgBlock(WEBP_B64, 'image/webp')] }
                ],
                `data:image/webp;base64,${WEBP_B64}`
            );

            const zip = await globalThis.JSZip.loadAsync(result.blob);
            const comicInfo = await zip.file('ComicInfo.xml').async('string');
            const xml = new DOMParser().parseFromString(comicInfo, 'application/xml');

            expect(xml.querySelector('parsererror')).toBeNull();
            expect(xml.querySelector('Title')?.textContent).toBe('Стальной алхимик Том 1 (Часть 1)');
            expect(xml.querySelector('Series')?.textContent).toBe('Стальной алхимик');
            expect(xml.querySelector('LocalizedSeries')).toBeNull();
            expect(xml.querySelector('Volume')?.textContent).toBe('1');
            expect(xml.querySelector('Number')).toBeNull();
            expect(xml.querySelector('Year')?.textContent).toBe('2001');
            expect(xml.querySelector('Writer')?.textContent).toBe('Хирому Аракава');
            expect(xml.querySelector('Penciller')?.textContent).toBe('Хирому Аракава');
            expect(xml.querySelector('Manga')?.textContent).toBe('YesAndRightToLeft');
            expect(xml.querySelector('PageCount')?.textContent).toBe('3');
            expect(zip.file('000_cover.webp')).not.toBeNull();
            expect(zip.file('001_v01_c001/0001.png')).not.toBeNull();
            expect(zip.file('002_v01_c001.5/0001.webp')).not.toBeNull();
        });
    });
});
