import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EventBus } from '../../core/EventBus.js';

const root = resolve(import.meta.dirname, '../..');
const jszipCode = readFileSync(resolve(root, 'lib/jszip.min.js'), 'utf8');
const templateHtml = readFileSync(resolve(root, 'templates/cbz-update.html'), 'utf8');
const loadRealJSZip = () => (0, eval)(jszipCode); // eslint-disable-line no-eval

const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const imgBlock = (base64 = PNG_1x1, contentType = 'image/png') => ({
    type: 'image',
    data: { base64, contentType }
});

let CBZExporter, CbzUpdateController, DownloadHistory;

function makeWritableHandle(name, initialBlob) {
    let written = initialBlob;
    const handle = {
        kind: 'file',
        name,
        getFile: vi.fn(async () => new File([written], name, { type: 'application/vnd.comicbook+zip' })),
        createWritable: vi.fn(async () => ({
            write: vi.fn(async blob => { written = blob; }),
            close: vi.fn(async () => {})
        })),
        getWritten: () => written
    };
    return handle;
}

async function makeCbzBlob(name, chapters, cover = `data:image/png;base64,${PNG_1x1}`) {
    return (await new CBZExporter().export({ name }, chapters, cover)).blob;
}

function makeDownloadManager(overrides = {}) {
    const eventBus = new EventBus();
    return {
        eventBus,
        saveFile: vi.fn(async () => {}),
        downloadChaptersData: vi.fn(async ({ chapters }) => {
            eventBus.emit('download:progress', { status: 'Качаем...', progress: 50 });
            eventBus.emit('download:pages', { done: 1, total: 2 });
            return {
                manga: { name: 'Серия' },
                chapters: chapters.map(ch => ({
                    title: `Глава ${ch.number}`,
                    volume: ch.volume,
                    number: ch.number,
                    content: [imgBlock()]
                })),
                stopped: false,
                getCover: vi.fn(async () => `data:image/png;base64,${PNG_1x1}`)
            };
        }),
        ...overrides
    };
}

beforeEach(async () => {
    vi.resetModules();
    loadRealJSZip();
    localStorage.clear();
    document.body.innerHTML = templateHtml;
    delete globalThis.showOpenFilePicker;
    delete globalThis.showDirectoryPicker;
    delete globalThis.indexedDB;
    ({ CBZExporter } = await import('../../exporters/CBZExporter.js'));
    ({ DownloadHistory } = await import('../../core/DownloadHistory.js'));
    ({ CbzUpdateController } = await import('../../ui/CbzUpdateController.js'));
});

afterEach(() => {
    delete globalThis.JSZip;
    delete globalThis.showOpenFilePicker;
    delete globalThis.showDirectoryPicker;
    delete globalThis.indexedDB;
    vi.restoreAllMocks();
});

describe('CbzUpdateController', () => {
    it('updates a single CBZ file in place via showOpenFilePicker and handles fallback input', async () => {
        const blob = await makeCbzBlob('Серия Том 14', [
            { title: 'Глава 188', volume: '14', number: '188', content: [imgBlock()] }
        ]);
        const handle = makeWritableHandle('Серия_Том_14.cbz', blob);
        globalThis.showOpenFilePicker = vi.fn(async () => [handle]);

        const onBack = vi.fn();
        const dm = makeDownloadManager();
        await CbzUpdateController.init({
            serviceKey: 'mangalib',
            slug: 'series',
            manga: { name: 'Серия' },
            chapters: [
                { id: 1, volume: '14', number: '188', branches: [{ branch_id: 2 }] },
                { id: 2, volume: '14', number: '189', branches: [{ branch_id: 2 }] },
                { id: 3, volume: '15', number: '191', branches: [{ branch_id: 2 }] }
            ],
            branchId: 2,
            splitPages: true,
            authToken: null,
            downloadManager: dm,
            onBack
        });

        expect(document.getElementById('cbzPickFolderBtn').style.display).toBe('none');
        expect(document.getElementById('cbzTranslatorInfo').textContent).toBe('Перевод: #2');
        document.getElementById('cbzBackBtn').click();
        expect(onBack).toHaveBeenCalledTimes(1);

        document.getElementById('cbzPickFileBtn').click();
        await vi.waitFor(() => expect(document.getElementById('cbzPlanPanel').style.display).toBe('block'));
        expect(document.getElementById('cbzPlanList').textContent).toContain('+1 гл. (189)');

        document.getElementById('cbzApplyBtn').click();
        await vi.waitFor(() => expect(document.getElementById('cbzStatus').textContent).toContain('Готово!'));
        expect(handle.createWritable).toHaveBeenCalledTimes(1);
        expect(DownloadHistory.getProgress('mangalib', 'series')).toMatchObject({ volume: 14, number: 189 });

        // Fallback file input path (Firefox) saves via downloadManager.saveFile
        delete globalThis.showOpenFilePicker;
        const input = document.getElementById('cbzFileInput');
        const clickSpy = vi.spyOn(input, 'click').mockImplementation(() => {});
        document.getElementById('cbzPickFileBtn').click();
        expect(clickSpy).toHaveBeenCalled();

        const file = new File([blob], 'Серия_Том_14.cbz', { type: 'application/vnd.comicbook+zip' });
        Object.defineProperty(input, 'files', { value: [file], configurable: true });
        input.dispatchEvent(new Event('change'));
        await vi.waitFor(() => expect(document.getElementById('cbzPlanPanel').style.display).toBe('block'));
        expect(document.getElementById('cbzOverwriteRow').style.display).toBe('none');
        document.getElementById('cbzApplyBtn').click();
        await vi.waitFor(() => expect(dm.saveFile).toHaveBeenCalledTimes(1));
    });

    it('warns on series mismatch and extension mismatch, and reports already-complete volumes', async () => {
        localStorage.setItem('manga_parser_image_format', 'image/png+gray4');
        const blob = await makeCbzBlob('Чужая Том 14', [
            { title: 'Глава 188', volume: '14', number: '188', content: [imgBlock('AAAA', 'image/jpeg')] }
        ]);
        const dm = makeDownloadManager();
        await CbzUpdateController.init({
            serviceKey: 'mangalib',
            slug: 'series',
            manga: { name: 'Серия' },
            chapters: [
                { id: 1, volume: '14', number: '188' },
                { id: 2, volume: '14', number: '189' }
            ],
            branchId: null,
            splitPages: false,
            authToken: null,
            downloadManager: dm,
            onBack: vi.fn()
        });

        await CbzUpdateController._scanSingleFile(new File([blob], 'other.cbz'), null);
        expect(document.getElementById('cbzWarning').style.display).toBe('block');
        expect(document.getElementById('cbzWarning').textContent).toContain('Чужая');
        expect(document.getElementById('cbzWarning').textContent).toContain('JPG');

        // Volume 14 complete, newer chapters in volume 15
        CbzUpdateController._ctx.chapters = [
            { id: 1, volume: '14', number: '188' },
            { id: 2, volume: '15', number: '191' }
        ];
        await CbzUpdateController._scanSingleFile(new File([blob], 'v14.cbz'), null);
        expect(document.getElementById('cbzStatus').textContent).toContain('используйте синхронизацию папки');

        // Completely up-to-date
        CbzUpdateController._ctx.chapters = [{ id: 1, volume: '14', number: '188' }];
        await CbzUpdateController._scanSingleFile(new File([blob], 'v14.cbz'), null);
        expect(document.getElementById('cbzStatus').textContent).toContain('уже содержит все главы');

        // Corrupt CBZ
        await CbzUpdateController._scanSingleFile(new File([new Uint8Array([1, 2, 3])], 'bad.cbz'), null);
        expect(document.getElementById('cbzStatus').textContent).toContain('Не удалось прочитать CBZ');
    });

    it('synchronizes a series folder: updates incomplete volume 14 and creates new volume 15', async () => {
        const v14Blob = await makeCbzBlob('Серия Том 14', [
            { title: 'Глава 188', volume: '14', number: '188', content: [imgBlock()] }
        ]);
        const v14Handle = makeWritableHandle('Серия_Том_14.cbz', v14Blob);
        const createdFiles = new Map();
        const dirHandle = {
            name: 'Загрузки',
            queryPermission: vi.fn(async () => 'prompt'),
            requestPermission: vi.fn(async () => 'granted'),
            values: async function * () {
                yield { kind: 'file', name: 'readme.txt' };
                yield v14Handle;
            },
            getFileHandle: vi.fn(async name => {
                const h = makeWritableHandle(name, new Blob());
                createdFiles.set(name, h);
                return h;
            })
        };
        globalThis.showDirectoryPicker = vi.fn(async () => dirHandle);

        const dm = makeDownloadManager();
        await CbzUpdateController.init({
            serviceKey: 'mangalib',
            slug: 'series',
            manga: { name: 'Серия' },
            chapters: [
                { id: 1, volume: '1', number: '1' },
                { id: 2, volume: '14', number: '188' },
                { id: 3, volume: '14', number: '189' },
                { id: 4, volume: '15', number: '191' }
            ],
            branchId: null,
            splitPages: true,
            authToken: null,
            downloadManager: dm,
            onBack: vi.fn()
        });

        document.getElementById('cbzPickFolderBtn').click();
        await vi.waitFor(() => expect(document.getElementById('cbzPlanPanel').style.display).toBe('block'));
        expect(document.getElementById('cbzPlanList').textContent).toContain('+1 гл. (189)');
        expect(document.getElementById('cbzPlanList').textContent).toContain('Том 15 (новый файл)');
        expect(document.getElementById('cbzPlanList').textContent).toContain('Пропущены отсутствующие старые тома: 1');
        expect(document.getElementById('cbzSavedFolderBtn').style.display).toBe('flex');

        document.getElementById('cbzApplyBtn').click();
        await vi.waitFor(() => expect(document.getElementById('cbzStatus').textContent).toContain('Обновлено томов: 1, создано: 1'));
        expect(v14Handle.createWritable).toHaveBeenCalledTimes(1);
        expect(createdFiles.has('Серия_Том_15.cbz')).toBe(true);

        // Saved folder permission denied path
        dirHandle.requestPermission.mockResolvedValueOnce('denied');
        document.getElementById('cbzSavedFolderBtn').click();
        await vi.waitFor(() => expect(document.getElementById('cbzStatus').textContent).toContain('не предоставлен'));

        // Saved folder already up-to-date
        CbzUpdateController._ctx.chapters = [{ id: 2, volume: '14', number: '188' }];
        document.getElementById('cbzSavedFolderBtn').click();
        await vi.waitFor(() => expect(document.getElementById('cbzStatus').textContent).toContain('актуальны'));
    });

    it('handles picker abort/error, stop mid-apply, and apply error gracefully', async () => {
        globalThis.showOpenFilePicker = vi.fn().mockRejectedValueOnce(Object.assign(new Error('cancel'), { name: 'AbortError' }))
            .mockRejectedValueOnce(new Error('picker boom'));
        globalThis.showDirectoryPicker = vi.fn().mockRejectedValueOnce(Object.assign(new Error('cancel'), { name: 'AbortError' }))
            .mockRejectedValueOnce(new Error('dir boom'));

        const dm = makeDownloadManager();
        await CbzUpdateController.init({
            serviceKey: 'mangalib',
            slug: 'series',
            manga: { name: 'Серия' },
            chapters: [],
            branchId: null,
            splitPages: false,
            authToken: null,
            downloadManager: dm,
            onBack: vi.fn()
        });

        await CbzUpdateController._handlePickFile(null);
        await CbzUpdateController._handlePickFile(null);
        expect(document.getElementById('cbzStatus').textContent).toContain('picker boom');

        await CbzUpdateController._handlePickFolder();
        await CbzUpdateController._handlePickFolder();
        expect(document.getElementById('cbzStatus').textContent).toContain('dir boom');

        // Apply error path
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const blob = await makeCbzBlob('Серия Том 14', [
            { title: 'Глава 188', volume: '14', number: '188', content: [imgBlock()] }
        ]);
        CbzUpdateController._ctx.chapters = [
            { id: 1, volume: '14', number: '188' },
            { id: 2, volume: '14', number: '189' }
        ];
        await CbzUpdateController._scanSingleFile(new File([blob], 'v14.cbz'), null);
        dm.downloadChaptersData.mockRejectedValueOnce(new Error('network fail'));
        await CbzUpdateController._applyPlan();
        expect(document.getElementById('cbzStatus').textContent).toContain('network fail');

        // Stop mid-apply
        dm.downloadChaptersData.mockImplementationOnce(async () => {
            document.getElementById('cbzStopBtn').click();
            return { manga: { name: 'Серия' }, chapters: [], stopped: true, getCover: vi.fn() };
        });
        await CbzUpdateController._applyPlan();
        expect(document.getElementById('cbzStatus').textContent).toContain('Остановлено');
    });

    it('persists and restores saved folder handle via IndexedDB and supports WebP extension hint', async () => {
        localStorage.setItem('manga_parser_image_format', 'image/webp');
        const store = new Map();
        const makeReq = resultFn => {
            const req = { onsuccess: null, onerror: null, result: undefined };
            setTimeout(() => { req.result = resultFn(); req.onsuccess?.(); }, 0);
            return req;
        };
        const fakeDb = {
            objectStoreNames: { contains: () => false },
            createObjectStore: vi.fn(),
            close: vi.fn(),
            transaction: vi.fn(() => {
                const tx = { oncomplete: null, onerror: null };
                tx.objectStore = () => ({
                    put: (val, key) => { store.set(key, val); setTimeout(() => tx.oncomplete?.(), 0); },
                    get: key => makeReq(() => store.get(key))
                });
                return tx;
            })
        };
        globalThis.indexedDB = {
            open: () => {
                const req = { result: fakeDb, onupgradeneeded: null, onsuccess: null, onerror: null };
                setTimeout(() => { req.onupgradeneeded?.(); req.onsuccess?.(); }, 0);
                return req;
            }
        };
        const dirHandle = {
            name: 'Manga',
            requestPermission: vi.fn(async () => 'granted'),
            values: async function * () {}
        };
        globalThis.showDirectoryPicker = vi.fn(async () => dirHandle);

        const dm = makeDownloadManager();
        await CbzUpdateController.init({
            serviceKey: 'mangalib',
            slug: 'series',
            manga: { name: 'Серия' },
            chapters: [],
            branchId: null,
            splitPages: false,
            authToken: null,
            downloadManager: dm,
            onBack: vi.fn()
        });
        await CbzUpdateController._handlePickFolder();
        expect(store.get('mangalib:series')).toBe(dirHandle);

        await CbzUpdateController.init({
            serviceKey: 'mangalib',
            slug: 'series',
            manga: { name: 'Серия' },
            chapters: [],
            branchId: null,
            splitPages: false,
            authToken: null,
            downloadManager: dm,
            onBack: vi.fn()
        });
        expect(document.getElementById('cbzSavedFolderName').textContent).toBe('Повторить для папки: Manga');

        const blob = await makeCbzBlob('Серия Том 14', [
            { title: 'Глава 188', volume: '14', number: '188', content: [imgBlock('AAAA', 'image/png')] }
        ]);
        CbzUpdateController._ctx.chapters = [
            { id: 1, volume: '14', number: '188' },
            { id: 2, volume: '14', number: '189' }
        ];
        await CbzUpdateController._scanSingleFile(new File([blob], 'v14.cbz'), null);
        expect(document.getElementById('cbzWarning').textContent).toContain('WEBP');
    });

    it('shows the translator team name when branch metadata is present', async () => {
        await CbzUpdateController.init({
            serviceKey: 'mangalib',
            slug: 'series',
            manga: { name: 'Серия' },
            chapters: [{ id: 1, volume: '14', number: '188', branches: [{ branch_id: 7, teams: [{ name: 'Mafu Team' }] }] }],
            branchId: 7,
            splitPages: false,
            authToken: null,
            downloadManager: makeDownloadManager(),
            onBack: vi.fn()
        });
        expect(document.getElementById('cbzTranslatorInfo').textContent).toBe('Перевод: Mafu Team');
    });

    it('falls back to global library root and handles missing series subfolder cleanly', async () => {
        const seriesDir = {
            name: 'Серия',
            values: async function * () {}
        };
        const rootHandle = {
            name: 'Manga',
            queryPermission: vi.fn(async () => 'granted'),
            getDirectoryHandle: vi.fn()
                .mockResolvedValueOnce(seriesDir)
                .mockRejectedValueOnce(Object.assign(new Error('missing'), { name: 'NotFoundError' }))
        };
        globalThis.showDirectoryPicker = vi.fn(async () => rootHandle);

        const store = new Map([['__library_root__', rootHandle]]);
        const fakeDb = {
            objectStoreNames: { contains: () => true },
            close: vi.fn(),
            transaction: () => {
                const tx = { oncomplete: null, onerror: null };
                tx.objectStore = () => ({
                    get: key => {
                        const req = { result: undefined, onsuccess: null, onerror: null };
                        setTimeout(() => { req.result = store.get(key); req.onsuccess?.(); }, 0);
                        return req;
                    }
                });
                return tx;
            }
        };
        globalThis.indexedDB = {
            open: () => {
                const req = { result: fakeDb, onupgradeneeded: null, onsuccess: null, onerror: null };
                setTimeout(() => req.onsuccess?.(), 0);
                return req;
            }
        };

        await CbzUpdateController.init({
            serviceKey: 'mangalib',
            slug: 'other-series',
            manga: { name: 'Серия' },
            chapters: [],
            branchId: null,
            splitPages: false,
            authToken: null,
            downloadManager: makeDownloadManager(),
            onBack: vi.fn()
        });
        expect(document.getElementById('cbzSavedFolderName').textContent).toBe('Из библиотеки: Manga / Серия');

        await CbzUpdateController._handleSavedFolder();
        expect(rootHandle.getDirectoryHandle).toHaveBeenCalledWith('Серия', { create: false });

        await CbzUpdateController._handleSavedFolder();
        expect(document.getElementById('cbzStatus').textContent).toContain('ещё не создана');
    });
});
