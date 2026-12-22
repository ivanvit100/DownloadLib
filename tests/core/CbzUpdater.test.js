import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const jszipCode = readFileSync(resolve(root, 'lib/jszip.min.js'), 'utf8');
const loadRealJSZip = () => (0, eval)(jszipCode); // eslint-disable-line no-eval

const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const JPEG_B64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=';

const imgBlock = (base64 = PNG_1x1, contentType = 'image/png') => ({
    type: 'image',
    data: { base64, contentType }
});

let CBZExporter, CbzUpdater;

beforeEach(async () => {
    vi.resetModules();
    loadRealJSZip();
    ({ CBZExporter } = await import('../../exporters/CBZExporter.js'));
    CbzUpdater = await import('../../core/CbzUpdater.js');
});

afterEach(() => {
    delete globalThis.JSZip;
    vi.restoreAllMocks();
});

async function makeCbz(manga, chapters, cover = `data:image/png;base64,${PNG_1x1}`) {
    const exporter = new CBZExporter();
    return exporter.export(manga, chapters, cover);
}

describe('CbzUpdater helpers', () => {
    it('normalizes volume:chapter keys and series names', () => {
        expect(CbzUpdater.volumeChapterKey('14', '188')).toBe('14:188');
        expect(CbzUpdater.volumeChapterKey('014', '184.50')).toBe('14:184.5');
        expect(CbzUpdater.volumeChapterKey(null, undefined)).toBe('0:0');

        expect(CbzUpdater.normalizeSeriesKey('Даже_в_студсовете_есть_дыры!_Том_14.cbz'))
            .toBe('даже в студсовете есть дыры');
        expect(CbzUpdater.normalizeSeriesKey('Даже в студсовете есть дыры! Том 14 (Часть 2)'))
            .toBe('даже в студсовете есть дыры');
        expect(CbzUpdater.normalizeSeriesKey('')).toBe('');
    });

    it('parses chapter image paths and skips non-image entries', () => {
        expect(CbzUpdater.parseChapterEntry('011_v14_c188/0001.png')).toEqual({
            dir: '011_v14_c188', volume: 14, number: 188, fileName: '0001.png', ext: 'png'
        });
        expect(CbzUpdater.parseChapterEntry('003_v01_c001.5/0002.JPG')).toEqual({
            dir: '003_v01_c001.5', volume: 1, number: 1.5, fileName: '0002.JPG', ext: 'jpg'
        });
        expect(CbzUpdater.parseChapterEntry('011_v14_c188/notes.txt')).toBeNull();
        expect(CbzUpdater.parseChapterEntry('ComicInfo.xml')).toBeNull();
    });

    it('parses ComicInfo metadata and page bookmarks', () => {
        expect(CbzUpdater.parseComicInfo('')).toEqual({
            title: '', series: '', volume: null, bookmarksByIndex: new Map()
        });
        const xml = `
            <ComicInfo>
              <Title>Тест &amp; манга Том 14</Title>
              <Series>Тест &amp; манга</Series>
              <Volume>14</Volume>
              <Pages>
                <Page Image="0" Type="FrontCover"/>
                <Page Image="1" Type="Story" Bookmark="Глава 178 &lt;экстра&gt;"/>
                <Page Image="2" Type="Story" Bookmark=""/>
              </Pages>
            </ComicInfo>
        `;
        const parsed = CbzUpdater.parseComicInfo(xml);
        expect(parsed.title).toBe('Тест & манга Том 14');
        expect(parsed.series).toBe('Тест & манга');
        expect(parsed.volume).toBe(14);
        expect(parsed.bookmarksByIndex.get(1)).toBe('Глава 178 <экстра>');
        expect(parsed.bookmarksByIndex.has(2)).toBe(false);
        expect(CbzUpdater.parseComicInfo('<ComicInfo><Volume>abc</Volume></ComicInfo>').volume).toBeNull();
    });

    it('checks whether an archive belongs to the same series', () => {
        const manga = { name: 'Даже в студсовете есть дыры!', eng_name: 'Seitokai ni mo Ana wa Aru!' };
        expect(CbzUpdater.isSameSeries({ series: 'Даже в студсовете есть дыры!' }, manga)).toBe(true);
        expect(CbzUpdater.isSameSeries({ filename: 'Seitokai_ni_mo_Ana_wa_Aru_Vol_14.cbz' }, manga)).toBe(true);
        expect(CbzUpdater.isSameSeries({ series: 'Берсерк' }, manga)).toBe(false);
        expect(CbzUpdater.isSameSeries({}, manga)).toBe(true);
        expect(CbzUpdater.isSameSeries({ series: 'Любая' }, {})).toBe(true);
    });
});

describe('inspectCbzArchive, findMissingChapters, planFolderSync, mergeCbzArchive', () => {
    it('throws when JSZip is unavailable', async () => {
        delete globalThis.JSZip;
        await expect(CbzUpdater.inspectCbzArchive(new Uint8Array(), 'a.cbz')).rejects.toThrow('JSZip not loaded');
    });

    it('inspects chapters, bookmarks, cover and volume fallbacks', async () => {
        const cbz = await makeCbz(
            { name: 'Серия Том 14' },
            [
                { title: 'Глава 187', volume: '14', number: '187', content: [imgBlock(), imgBlock()] },
                { title: 'Глава 188', volume: '14', number: '188', content: [imgBlock(JPEG_B64, 'image/jpeg')] }
            ]
        );
        const info = await CbzUpdater.inspectCbzArchive(cbz.blob, cbz.filename);
        expect(info.series).toBe('Серия');
        expect(info.volume).toBe(14);
        expect(info.coverEntry?.ext).toBe('png');
        expect(info.chapters).toHaveLength(2);
        expect(info.chapters[0].bookmark).toBe('Глава 187');
        expect(info.chapters[1].bookmark).toBe('Глава 188');
        expect(info.chapterKeys).toEqual(new Set(['14:187', '14:188']));
        expect(info.extensions).toEqual(new Set(['png', 'jpg']));

        const slim = await CbzUpdater.inspectCbzArchive(cbz.blob, cbz.filename, { keepZip: false });
        expect(slim.zip).toBeNull();

        // Archive without ComicInfo.xml and without cover -> volume derived from chapters / filename
        const bareZip = new globalThis.JSZip();
        bareZip.folder('001_v12_c150');
        bareZip.file('001_v12_c150/0001.png', PNG_1x1, { base64: true });
        bareZip.file('001_v12_c150/ignored.txt', 'hello');
        const bareBlob = await bareZip.generateAsync({ type: 'blob', compression: 'STORE' });
        const bareInfo = await CbzUpdater.inspectCbzArchive(bareBlob, 'Series_Том_12.cbz');
        expect(bareInfo.volume).toBe(12);
        expect(bareInfo.coverEntry).toBeNull();

        const emptyZip = new globalThis.JSZip();
        const emptyBlob = await emptyZip.generateAsync({ type: 'blob', compression: 'STORE' });
        const emptyInfo = await CbzUpdater.inspectCbzArchive(emptyBlob, 'Series_Vol_7.cbz');
        expect(emptyInfo.volume).toBe(7);
        expect((await CbzUpdater.inspectCbzArchive(emptyBlob, 'no-vol.cbz')).volume).toBeNull();
    });

    it('finds missing chapters within archive volume or globally', () => {
        const archive = { volume: 14, chapterKeys: new Set(['14:188']) };
        const siteChapters = [
            { volume: '14', number: '188' },
            { volume: '14', number: '189' },
            { volume: '14', number: '190' },
            { volume: '15', number: '191' }
        ];
        expect(CbzUpdater.findMissingChapters(archive, null)).toEqual([]);
        expect(CbzUpdater.findMissingChapters(archive, siteChapters).map(c => c.number)).toEqual(['189', '190']);
        expect(CbzUpdater.findMissingChapters(archive, siteChapters, { volumeOnly: false }).map(c => c.number))
            .toEqual(['189', '190', '191']);
        expect(CbzUpdater.findMissingChapters({ volume: null }, siteChapters)).toHaveLength(4);
    });

    it('plans folder sync: updates incomplete volumes, creates newer volumes, skips deleted older volumes', () => {
        const manga = { name: 'Серия' };
        const archives = [
            { series: 'Серия', volume: 13, chapters: [{}], chapterKeys: new Set(['13:177']) },
            { series: 'Серия', volume: 14, chapters: [{}, {}], chapterKeys: new Set(['14:188']) },
            { series: 'Серия', volume: 14, chapters: [{}], chapterKeys: new Set(['14:189']) },
            { series: 'Другая манга', volume: 99, chapters: [{}], chapterKeys: new Set(['99:1']) }
        ];
        const siteChapters = [
            { volume: '1', number: '1' },
            { volume: '13', number: '177' },
            { volume: '14', number: '188' },
            { volume: '14', number: '189' },
            { volume: '14', number: '190' },
            { volume: '15', number: '191' },
            { volume: '15', number: '192' }
        ];
        const plan = CbzUpdater.planFolderSync(archives, siteChapters, manga);
        expect(plan.matchedCount).toBe(3);
        expect(plan.updates).toHaveLength(1);
        expect(plan.updates[0].volume).toBe(14);
        expect(plan.updates[0].archive).toBe(archives[1]);
        expect(plan.updates[0].missing.map(c => c.number)).toEqual(['190']);
        expect(plan.newVolumes).toHaveLength(1);
        expect(plan.newVolumes[0].volume).toBe(15);
        expect(plan.newVolumes[0].chapters.map(c => c.number)).toEqual(['191', '192']);
        expect(plan.skippedVolumes).toHaveLength(1);
        expect(plan.skippedVolumes[0].volume).toBe(1);

        // Empty folder creates all volumes
        const emptyPlan = CbzUpdater.planFolderSync(null, null, manga);
        expect(emptyPlan).toEqual({ matchedCount: 0, updates: [], newVolumes: [], skippedVolumes: [] });
        expect(CbzUpdater.planFolderSync([], [{ volume: '1', number: '1' }], manga).newVolumes).toHaveLength(1);
    });

    it('merges new chapters into an existing CBZ preserving old bytes, sorting order, and rebuilding ComicInfo.xml', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await expect(CbzUpdater.mergeCbzArchive({ zip: null }, {}, [])).rejects.toThrow('zip handle is missing');

        const cbz = await makeCbz(
            { name: 'Серия Том 14' },
            [
                { title: 'Глава 188', volume: '14', number: '188', content: [imgBlock(JPEG_B64, 'image/jpeg')] },
                { title: 'Глава 190', volume: '14', number: '190', content: [imgBlock(PNG_1x1, 'image/png')] }
            ]
        );
        const info = await CbzUpdater.inspectCbzArchive(cbz.blob, 'Series_Vol_14.cbz');
        const merged = await CbzUpdater.mergeCbzArchive(info, { name: 'Серия' }, [
            { title: 'Глава 189', volume: '14', number: '189', content: [imgBlock(PNG_1x1, 'image/png')] },
            { title: 'Дубль 188', volume: '14', number: '188', content: [imgBlock()] },
            { title: 'Пустая', volume: '14', number: '190.5', content: [{ type: 'text', text: '[Ошибка]' }] },
            { title: 'Без контента', volume: '14', number: '190.6', content: null }
        ]);

        expect(merged.addedCount).toBe(1);
        expect(merged.totalChapters).toBe(3);
        expect(merged.totalPages).toBe(4);
        expect(merged.filename).toBe('Series_Vol_14.cbz');
        expect(warnSpy).toHaveBeenCalled();

        const rechecked = await CbzUpdater.inspectCbzArchive(merged.blob, merged.filename);
        expect(rechecked.chapters.map(c => c.dir)).toEqual(['001_v14_c188', '002_v14_c189', '003_v14_c190']);
        expect(rechecked.chapters.map(c => c.bookmark)).toEqual(['Глава 188', 'Глава 189', 'Глава 190']);
        expect(rechecked.coverEntry?.ext).toBe('png');

        // Merge without existing cover uses fallbackCoverBase64
        const noCoverZip = new globalThis.JSZip();
        noCoverZip.file('001_v01_c001/0001.png', PNG_1x1, { base64: true });
        const noCoverBlob = await noCoverZip.generateAsync({ type: 'blob', compression: 'STORE' });
        const noCoverInfo = await CbzUpdater.inspectCbzArchive(noCoverBlob, '');
        const mergedNoCover = await CbzUpdater.mergeCbzArchive(noCoverInfo, null, [], `data:image/jpeg;base64,${JPEG_B64}`);
        expect(mergedNoCover.filename).toBe('manga_Том_1.cbz');
        const reNoCover = await CbzUpdater.inspectCbzArchive(mergedNoCover.blob, mergedNoCover.filename);
        expect(reNoCover.coverEntry?.ext).toBe('jpg');

        const mergedStillNoCover = await CbzUpdater.mergeCbzArchive(noCoverInfo, { name: 'X' }, [
            { volume: '1', number: '2', title: 'Ch 2', content: [imgBlock()] }
        ], '');
        expect((await CbzUpdater.inspectCbzArchive(mergedStillNoCover.blob, '')).coverEntry).toBeNull();
    });
});
