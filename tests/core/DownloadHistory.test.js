import { describe, it, expect, beforeEach, vi } from 'vitest';

let DownloadHistory;

beforeEach(async () => {
    vi.resetModules();
    localStorage.clear();
    ({ DownloadHistory } = await import('../../core/DownloadHistory.js'));
});

describe('DownloadHistory', () => {
    it('getAll returns empty array when nothing stored', () => {
        expect(DownloadHistory.getAll()).toEqual([]);
    });

    it('add stores entry with downloadedAt timestamp', () => {
        const before = Date.now();
        DownloadHistory.add({ slug: 'test', title: 'Test Manga' });
        const after = Date.now();
        const all = DownloadHistory.getAll();
        expect(all).toHaveLength(1);
        expect(all[0].slug).toBe('test');
        expect(all[0].title).toBe('Test Manga');
        expect(all[0].downloadedAt).toBeGreaterThanOrEqual(before);
        expect(all[0].downloadedAt).toBeLessThanOrEqual(after);
    });

    it('add prepends new entries (most recent first)', () => {
        DownloadHistory.add({ slug: 'first' });
        DownloadHistory.add({ slug: 'second' });
        const all = DownloadHistory.getAll();
        expect(all[0].slug).toBe('second');
        expect(all[1].slug).toBe('first');
    });

    it('add trims history to 10 entries', () => {
        for (let i = 0; i < 11; i++)
            DownloadHistory.add({ slug: `manga-${i}` });
        const all = DownloadHistory.getAll();
        expect(all).toHaveLength(10);
        expect(all[0].slug).toBe('manga-10');
        expect(all[9].slug).toBe('manga-1');
    });

    it('clear removes all history', () => {
        DownloadHistory.add({ slug: 'test' });
        DownloadHistory.clear();
        expect(DownloadHistory.getAll()).toEqual([]);
    });

    it('recordProgress tracks latest chapter per title beyond 10 entries and moves forward only unless forced', () => {
        expect(DownloadHistory.getProgress('', 'slug')).toBeNull();
        DownloadHistory.recordProgress({ service: '', slug: 's', chapters: [{ volume: 1, number: 1 }] });
        DownloadHistory.recordProgress({ service: 'mangalib', slug: 's', chapters: [] });
        expect(DownloadHistory.getProgress('mangalib', 's')).toBeNull();

        for (let i = 0; i < 12; i++) {
            DownloadHistory.recordProgress({
                service: 'mangalib',
                slug: `manga-${i}`,
                branchId: 7,
                format: 'cbz',
                chapters: [{ id: i, volume: '14', number: '188' }, { id: i + 100, volume: '14', number: '180' }]
            });
        }
        const saved = DownloadHistory.getProgress('mangalib', 'manga-0');
        expect(saved).toMatchObject({ lastKey: '0', volume: 14, number: 188, branchId: 7, format: 'cbz' });

        // Older download must not overwrite progress backward
        DownloadHistory.recordProgress({
            service: 'mangalib',
            slug: 'manga-0',
            chapters: [{ id: 1, volume: '1', number: '5' }]
        });
        expect(DownloadHistory.getProgress('mangalib', 'manga-0').volume).toBe(14);

        // Forced update rewinds cleanly and covers missing branchId/format fallbacks
        DownloadHistory.recordProgress({
            service: 'mangalib',
            slug: 'manga-0',
            chapters: [{ id: 1, volume: '1', number: '5' }],
            force: true
        });
        expect(DownloadHistory.getProgress('mangalib', 'manga-0')).toMatchObject({ volume: 1, number: 5, branchId: 7, format: 'cbz' });

        DownloadHistory.recordProgress({
            service: 'mangalib',
            slug: 'manga-fresh',
            chapters: [{ volume: 'x', number: 'y' }, { volume: '2', number: '3' }]
        });
        expect(DownloadHistory.getProgress('mangalib', 'manga-fresh')).toMatchObject({ volume: 2, number: 3, branchId: null, format: null });
    });

    it('findNewChapters returns chapters strictly newer than progress', () => {
        const chapters = [
            { id: 1, volume: '14', number: '188' },
            { id: 2, volume: '14', number: '189' },
            { id: 3, volume: '15', number: '191' }
        ];
        expect(DownloadHistory.findNewChapters(chapters, null)).toEqual([]);
        expect(DownloadHistory.findNewChapters(null, { volume: 14, number: 188 })).toEqual([]);
        expect(DownloadHistory.findNewChapters(chapters, { volume: 14, number: 188 }))
            .toEqual([chapters[1], chapters[2]]);
    });
});
