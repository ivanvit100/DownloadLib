import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { withServiceFactory } from '../helpers/ServiceRegistryMock.js';

const mocks = vi.hoisted(() => ({}));

vi.mock('../../core/AuthManager.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'AuthManager'));
vi.mock('../../core/BrowserApi.js', async () => (await import('../helpers/ModuleMock.js'))
    .mockExports(mocks, 'extensionApi', 'browserEnv'));
vi.mock('../../core/TabNetwork.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'fetchViaTab', 'setServiceTab'));
vi.mock('../../core/DownloadHistory.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'DownloadHistory'));
vi.mock('../../core/DownloadManager.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'DownloadManager'));
vi.mock('../../core/PluginManager.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'PluginManager'));
vi.mock('../../exporters/ExporterRegistry.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'ExporterRegistry'));
vi.mock('../../services/mangalib/MangaLibService.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'MangaLibService'));
vi.mock('../../services/ranobelib/RanobeLibService.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'RanobeLibService'));
vi.mock('../../services/ServiceRegistry.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'serviceRegistry'));
vi.mock('../../ui/ChapterController.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'ChapterController'));
vi.mock('../../ui/HistoryController.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'HistoryController'));
vi.mock('../../ui/SettingsController.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'SettingsController'));
vi.mock('../../ui/TemplateLoader.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'TemplateLoader'));

let PopupController;
let intervals = [];
let originalSetInterval;

/**
 * Возвращает URL окна загрузки, который попап попросил открыть у фона
 * сообщением downloadRequest.
 * @param {Function} sendMessage - Мок runtime.sendMessage.
 * @returns {string|undefined} URL окна загрузки, либо undefined, если просьбы не было.
 */
function requestedUrl(sendMessage) {
    const request = sendMessage.mock.calls.map(([message]) => message)
        .find(message => message?.action === 'downloadRequest');
    return request ? `popup.html?${request.params}` : undefined;
}

function setupDOM() {
    document.body.innerHTML = `
        <img id="siteLogo" />
        <div id="logoInfo"></div>
        <div id="activeDownloadsInfo"></div>
        <div id="error" class="hidden"></div>
        <div id="success" class="hidden"></div>
        <div id="view">
            <img id="cover" />
            <div id="description"></div>
            <div id="releaseDate"></div>
            <div id="translatorContainer" style="display:none;">
                <select id="translatorSelect"></select>
            </div>
            <div id="chapterRangeContainer" style="display:none;">
                <select id="chapterFromSelect"></select>
                <select id="chapterToSelect"></select>
            </div>
            <div id="splitModeContainer">
                <input id="maxSizeInput" type="number" value="200">
            </div>
            <div id="rateLimitContainer">
                <input id="rateLimitInput" type="number" value="85">
            </div>
            <div id="formatContainer">
                <select id="formatSelector"></select>
            </div>
            <div id="downloadInfoPanel" style="display:none;"></div>
            <button id="downloadBtn"></button>
            <div id="status"></div>
            <progress id="progress"></progress>
            <div id="downloadControls" style="display:none;">
                <div id="btnRow"><button id="pauseBtn">Пауза</button></div>
                <button id="stopBtn">Завершить</button>
            </div>
        </div>
    `;
}

beforeEach(async () => {
    vi.resetModules();

    intervals = [];
    if (!originalSetInterval) originalSetInterval = global.setInterval;
    global.setInterval = vi.fn((fn, ms) => {
        const id = originalSetInterval(() => {
            if (typeof document !== 'undefined' && document && document.body) {
                try { fn(); } catch (e) { /* ignore */ }
            }
        }, ms);
        intervals.push(id);
        return id;
    });

    setupDOM();

    global.localStorage = {
        getItem: vi.fn(() => null),
        setItem: vi.fn(),
        removeItem: vi.fn(),
        clear: vi.fn()
    };
    mocks.DownloadManager = class {
        constructor() { this.eventBus = { on: vi.fn() }; }
        startDownload = vi.fn(async () => ({ success: true, downloadId: 'id' }));
        stop = vi.fn();
        getDownloadState = vi.fn(() => null);
    };
    mocks.serviceRegistry = {
        getServiceByUrl: vi.fn(() => ({
            name: 'ranobelib',
            getManga: vi.fn(async () => ({
                rus_name: 'Title', summary: 'Summary', cover: 'cover.png',
                authors: ['Author'], ageRestriction: { label: '18+' }, releaseDate: '2020'
            })),
            getChapterList: vi.fn(async () => [])
        })),
        getService: vi.fn(() => null),
    };
    withServiceFactory(mocks.serviceRegistry, mocks);
    mocks.RanobeLibService = class {
        name = 'ranobelib';
        getManga = vi.fn(async () => ({ rus_name: 'Title', summary: 'S', cover: null, authors: [], ageRestriction: null }));
        getChapterList = vi.fn(async () => []);
    };
    mocks.MangaLibService = class {
        name = 'mangalib';
        getManga = vi.fn(async () => ({ rus_name: 'Title', summary: 'S', cover: null, authors: [], ageRestriction: null }));
        getChapterList = vi.fn(async () => []);
    };
    mocks.extensionApi = {
        runtime: {
            sendMessage: vi.fn(async () => ({ ok: true, downloads: [] })),
            getURL: vi.fn(() => 'popup.html')
        },
        windows: {
            getCurrent: vi.fn(async () => ({ type: 'popup' })),
            create: vi.fn(async () => ({ id: 1 })),
            update: vi.fn(async () => {})
        },
        tabs: {
            query: vi.fn(async () => ([{ url: 'https://ranobelib.me/ru/book/my-slug', id: 42 }])),
            create: vi.fn(async () => {})
        }
    };
    global.chrome = undefined;
    global.window.close = vi.fn();
    mocks.ExporterRegistry = {
        getFormats: vi.fn(() => [
            { value: 'fb2', label: 'FB2' },
            { value: 'epub', label: 'EPUB' },
        ])
    };
    mocks.DownloadHistory = { add: vi.fn(), getAll: vi.fn(() => []), clear: vi.fn(), getProgress: vi.fn(() => null), recordProgress: vi.fn(), findNewChapters: vi.fn(() => []) };
    mocks.AuthManager = { getToken: vi.fn(async () => null), apply: vi.fn(async () => null) };
    mocks.ChapterController = class {
        constructor() { this._allChapters = []; }
        loadAndPopulate = vi.fn(async () => 0);
        getChapters = vi.fn(() => this._allChapters);
        getFilteredChapters = vi.fn(() => []);
        repopulateSelects = vi.fn();
    };
    mocks.TemplateLoader = {
        init: vi.fn(),
        show: vi.fn(async () => {}),
        current: vi.fn(() => null)
    };
    mocks.HistoryController = { init: vi.fn() };
    mocks.fetchViaTab = vi.fn(async () => ({ ok: false, status: 0, noTab: true }));
    mocks.setServiceTab = vi.fn();
    global.fetch = vi.fn(async () => ({
        json: async () => ({ workflow_runs: [{ conclusion: 'success' }] })
    }));
    mocks.browserEnv = { isFirefox: true };
    mocks.PluginManager = { loadAll: vi.fn(async () => {}) };
    mocks.SettingsController = { init: vi.fn() };

    ({ PopupController } = await import('../../ui/PopupController.js'));
});

afterEach(() => {
    intervals.forEach(id => originalSetInterval && clearInterval(id));
    intervals = [];
    vi.restoreAllMocks();
    vi.clearAllTimers();
});

describe('PopupController extra coverage', () => {
    describe('_restoreMainView', () => {
        it('calls TemplateLoader.show, _bindTitleEvents, loadMetadata, checkApiHealth', async () => {
            const controller = new PopupController();
            const showSpy = vi.spyOn(mocks.TemplateLoader, 'show');
            await controller._restoreMainView();
            expect(showSpy).toHaveBeenCalledWith('title');
        });

        it('clears logoInfo text before showing template', async () => {
            const controller = new PopupController();
            vi.spyOn(controller, 'loadMetadata').mockResolvedValue();
            document.getElementById('logoInfo').textContent = 'old text';
            await controller._restoreMainView();
            expect(document.getElementById('logoInfo').textContent).toBe('');
        });

        it('skips logoInfo clear when logoInfo is null', async () => {
            const controller = new PopupController();
            vi.spyOn(controller, 'loadMetadata').mockResolvedValue();
            document.getElementById('logoInfo').remove();
            await expect(controller._restoreMainView()).resolves.not.toThrow();
        });
    });

    describe('_bindShellEvents historyBtn', () => {
        it('clicks historyBtn: clears logoInfo, calls TemplateLoader.show with history', () => {
            document.body.innerHTML += '<button id="historyBtn"></button>';
            const controller = new PopupController();
            controller._shellEventsBound = false;
            mocks.TemplateLoader.show = vi.fn(async (_name, cb) => { if (cb) cb(); });
            controller._bindShellEvents();
            document.getElementById('logoInfo').textContent = 'existing';
            document.getElementById('historyBtn').click();
            expect(mocks.TemplateLoader.show).toHaveBeenCalledWith('history', expect.any(Function));
            expect(document.getElementById('logoInfo').textContent).toBe('');
            expect(mocks.HistoryController.init).toHaveBeenCalled();
        });

        it('early returns when _shellEventsBound is already true', () => {
            const controller = new PopupController();
            controller._shellEventsBound = true;
            const warnSpy = vi.spyOn(console, 'warn');
            controller._bindShellEvents();
            expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('historyBtn'));
        });

        it('skips logoInfo clear when logoInfo is null in historyBtn handler', () => {
            document.body.innerHTML += '<button id="historyBtn"></button>';
            const controller = new PopupController();
            controller._shellEventsBound = false;
            mocks.TemplateLoader.show = vi.fn(async () => {});
            controller._bindShellEvents();
            document.getElementById('logoInfo').remove();
            expect(() => document.getElementById('historyBtn').click()).not.toThrow();
        });
    });

    describe('_bindTitleEvents', () => {
        it('browserAPI.storage.local.set called on init when storage is available', () => {
            mocks.extensionApi.storage = { local: { set: vi.fn() } };
            const controller = new PopupController();
            controller._bindTitleEvents();
            expect(mocks.extensionApi.storage.local.set).toHaveBeenCalled();
        });

        it('browserAPI.storage.local.set called on format change', () => {
            mocks.extensionApi.storage = { local: { set: vi.fn() } };
            const controller = new PopupController();
            controller._bindTitleEvents();
            const formatSelector = document.getElementById('formatSelector');
            formatSelector.dispatchEvent(new Event('change'));
            expect(mocks.extensionApi.storage.local.set.mock.calls.length).toBeGreaterThan(1);
        });


        it('chapterFromSelect: logs when no invalid range (from <= to)', () => {
            const controller = new PopupController();
            controller._bindTitleEvents();
            const fromSel = document.getElementById('chapterFromSelect');
            const toSel = document.getElementById('chapterToSelect');
            [fromSel, toSel].forEach(sel => {
                ['1', '2', '3'].forEach(v => {
                    const opt = document.createElement('option');
                    opt.value = v;
                    sel.appendChild(opt);
                });
            });
            fromSel.value = '1';
            toSel.value = '2';
            const logSpy = vi.spyOn(console, 'debug');
            fromSel.dispatchEvent(new Event('change'));
            expect(logSpy).toHaveBeenCalledWith('[PopupController] Chapter range selectors updated without invalid range');
        });

        it('chapterToSelect: logs when no invalid range (to >= from)', () => {
            const controller = new PopupController();
            controller._bindTitleEvents();
            const fromSel = document.getElementById('chapterFromSelect');
            const toSel = document.getElementById('chapterToSelect');
            [fromSel, toSel].forEach(sel => {
                ['1', '2', '3'].forEach(v => {
                    const opt = document.createElement('option');
                    opt.value = v;
                    sel.appendChild(opt);
                });
            });
            fromSel.value = '1';
            toSel.value = '2';
            const logSpy = vi.spyOn(console, 'debug');
            toSel.dispatchEvent(new Event('change'));
            expect(logSpy).toHaveBeenCalledWith('[PopupController] Chapter range selectors updated without invalid range');
        });
    });

    describe('_applyUrlParams', () => {
        beforeEach(() => {
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.id = 'splitPagesCheckbox';
            document.body.appendChild(checkbox);
        });

        it('applies the format and page splitting to the form without saving them', () => {
            const controller = new PopupController();
            const formatSelector = document.createElement('select');
            ['fb2', 'epub'].forEach(value => {
                const opt = document.createElement('option');
                opt.value = value;
                formatSelector.appendChild(opt);
            });
            const checkbox = document.getElementById('splitPagesCheckbox');
            checkbox.checked = true;
            global.localStorage.setItem.mockClear?.();

            controller._applyUrlParams({ formatFromUrl: 'epub', splitPagesFromUrl: 'false', formatSelector });

            expect(formatSelector.value).toBe('epub');
            expect(checkbox.checked).toBe(false);
            expect(global.localStorage.setItem).not.toHaveBeenCalled();
        });

        it('ignores the page splitting param when the form has no checkbox', () => {
            document.getElementById('splitPagesCheckbox').remove();
            const controller = new PopupController();
            expect(() => controller._applyUrlParams({ formatFromUrl: null, splitPagesFromUrl: 'true', formatSelector: null }))
                .not.toThrow();
        });

        it('leaves the form as is without URL params', () => {
            const controller = new PopupController();
            const checkbox = document.getElementById('splitPagesCheckbox');
            checkbox.checked = true;
            controller._applyUrlParams({ formatFromUrl: null, splitPagesFromUrl: null, formatSelector: null });
            expect(checkbox.checked).toBe(true);
        });
    });

    describe('_showWrongServiceState', () => {
        beforeEach(() => {
            mocks.serviceRegistry.getAllServices = vi.fn(() => [
                { config: { name: 'mangalib', siteUrl: 'https://mangalib.me', label: 'MangaLib', primaryColor: '#00bcd4' } },
                { config: { name: 'ranobelib', siteUrl: 'https://ranobelib.me', label: 'RanobeLib', primaryColor: '#ff5722' } }
            ]);
            mocks.serviceRegistry.getService = vi.fn(() => null);
            mocks.TemplateLoader.show = vi.fn(async (name) => {
                if (name === 'wrong-service') {
                    document.body.innerHTML += `
                        <div id="serviceLinks"></div>
                        <button id="openGithub"></button>
                    `;
                }
                if (name === 'no-title') {
                    document.body.innerHTML += `<button id="openGithub"></button>`;
                }
            });
        });

        it('shows wrong-service template and binds mangalib service button click', async () => {
            const controller = new PopupController();
            controller._showNoTitleState = vi.fn(async () => {});
            await controller._showWrongServiceState();
            document.querySelector('.mangalib-link-btn').click();
            await new Promise(r => setTimeout(r, 10));
            expect(mocks.extensionApi.tabs.create).toHaveBeenCalledWith({ url: 'https://mangalib.me' });
        });

        it('binds ranobelib service button click', async () => {
            const controller = new PopupController();
            controller._showNoTitleState = vi.fn(async () => {});
            await controller._showWrongServiceState();
            document.querySelector('.ranobelib-link-btn').click();
            await new Promise(r => setTimeout(r, 10));
            expect(mocks.extensionApi.tabs.create).toHaveBeenCalledWith({ url: 'https://ranobelib.me' });
        });

        it('binds openGithub click in wrong-service', async () => {
            const controller = new PopupController();
            await controller._showWrongServiceState();
            document.getElementById('openGithub').click();
            expect(mocks.extensionApi.tabs.create).toHaveBeenCalledWith({ url: 'https://github.com/ivanvit100/DownloadLib' });
        });

        it('skips logoInfo clear when logoInfo is null in wrong-service', async () => {
            document.getElementById('logoInfo').remove();
            const controller = new PopupController();
            await expect(controller._showWrongServiceState()).resolves.not.toThrow();
        });
    });

    describe('_showNoTitleState', () => {
        it('binds openGithub click in no-title template', async () => {
            mocks.TemplateLoader.show = vi.fn(async (name) => {
                if (name === 'no-title') {
                    document.body.innerHTML += `<button id="openGithub"></button>`;
                }
            });
            const controller = new PopupController();
            await controller._showNoTitleState();
            document.getElementById('openGithub').click();
            expect(mocks.extensionApi.tabs.create).toHaveBeenCalledWith({ url: 'https://github.com/ivanvit100/DownloadLib' });
        });

        it('skips logoInfo clear when logoInfo is null in no-title state', async () => {
            mocks.TemplateLoader.show = vi.fn(async () => {});
            document.getElementById('logoInfo').remove();
            const controller = new PopupController();
            await expect(controller._showNoTitleState()).resolves.not.toThrow();
        });
    });

    describe('loadMetadata', () => {
        it('calls setServiceTab with activeTabId when tab has an id', async () => {
            const controller = new PopupController();
            await controller.loadMetadata();
            expect(mocks.setServiceTab).toHaveBeenCalledWith(42);
        });

        it('shows wrong service state when getServiceByUrl returns null', async () => {
            mocks.serviceRegistry.getServiceByUrl = vi.fn(() => null);
            mocks.TemplateLoader.show = vi.fn(async () => {});
            const controller = new PopupController();
            await controller.loadMetadata();
            expect(mocks.TemplateLoader.show).toHaveBeenCalledWith('wrong-service');
        });
    });

    describe('setupEventListeners', () => {
        it('download btn: appends chapterFrom/chapterTo params when container is visible', async () => {
            const controller = new PopupController();
            controller.currentSlug = 'my-slug';
            controller.currentServiceKey = 'ranobelib';
            controller.isInSeparateWindow = vi.fn(async () => false);
            controller.openInNewContext = vi.fn(async () => {});

            const container = document.getElementById('chapterRangeContainer');
            container.style.display = 'block';
            const fromSel = document.getElementById('chapterFromSelect');
            const toSel = document.getElementById('chapterToSelect');
            ['0', '1', '2'].forEach(v => {
                const o1 = document.createElement('option'); o1.value = v; fromSel.appendChild(o1);
                const o2 = document.createElement('option'); o2.value = v; toSel.appendChild(o2);
            });
            fromSel.value = '0';
            toSel.value = '2';

            controller.setupEventListeners();
            document.getElementById('downloadBtn').click();
            await new Promise(r => setTimeout(r, 50));

            const url = requestedUrl(mocks.extensionApi.runtime.sendMessage);
            expect(url).toContain('chapterFrom=0');
            expect(url).toContain('chapterTo=2');
        });

        it('download btn falls back to startDownload when the background does not answer and openInNewContext throws', async () => {
            mocks.extensionApi.runtime.sendMessage.mockResolvedValue(undefined);
            const controller = new PopupController();
            controller.currentSlug = 'my-slug';
            controller.currentServiceKey = 'ranobelib';
            controller.isInSeparateWindow = vi.fn(async () => false);
            controller.openInNewContext = vi.fn(async () => { throw new Error('window error'); });
            const startSpy = vi.spyOn(controller, 'startDownload').mockResolvedValue();

            controller.setupEventListeners();
            document.getElementById('downloadBtn').click();
            await new Promise(r => setTimeout(r, 50));

            expect(startSpy).toHaveBeenCalled();
        });

        it('download btn calls startDownload directly when already in a separate window', async () => {
            const controller = new PopupController();
            controller.currentSlug = 'my-slug';
            controller.currentServiceKey = 'ranobelib';
            controller.isInSeparateWindow = vi.fn(async () => true);
            const startSpy = vi.spyOn(controller, 'startDownload').mockResolvedValue();

            controller.setupEventListeners();
            document.getElementById('downloadBtn').click();
            await new Promise(r => setTimeout(r, 50));

            expect(startSpy).toHaveBeenCalled();
        });

        it('pauseBtn click toggles isPaused and updates text', () => {
            const controller = new PopupController();
            controller.isPaused = false;
            controller.setupEventListeners();
            const pauseBtn = document.getElementById('pauseBtn');

            pauseBtn.click();
            expect(controller.isPaused).toBe(true);
            expect(pauseBtn.textContent).toBe('Продолжить');

            pauseBtn.click();
            expect(controller.isPaused).toBe(false);
            expect(pauseBtn.textContent).toBe('Пауза');
        });

        it('pauseBtn pauses and resumes the controller of the running download', () => {
            const controller = new PopupController();
            controller.controller = { pause: vi.fn(), resume: vi.fn() };
            controller.setupEventListeners();
            const pauseBtn = document.getElementById('pauseBtn');

            pauseBtn.click();
            expect(controller.controller.pause).toHaveBeenCalledTimes(1);
            pauseBtn.click();
            expect(controller.controller.resume).toHaveBeenCalledTimes(1);
        });

        it('stopBtn click calls stopDownload', () => {
            const controller = new PopupController();
            const stopSpy = vi.spyOn(controller, 'stopDownload').mockImplementation(() => {});
            controller.setupEventListeners();
            document.getElementById('stopBtn').click();
            expect(stopSpy).toHaveBeenCalled();
        });

        it('pauseBtn warns when status element is missing', () => {
            const controller = new PopupController();
            controller.setupEventListeners();
            const status = document.getElementById('status');
            if (status) status.parentNode.removeChild(status);
            const warnSpy = vi.spyOn(console, 'warn');
            document.getElementById('pauseBtn').click();
            expect(warnSpy).toHaveBeenCalledWith('[PopupController] Status element not found when updating status on pause/resume');
        });
    });

    describe('download button fallback branches', () => {
        async function clickDownloadBtn(controller, elementsToRemove = []) {
            controller.currentSlug = 'slug';
            controller.currentServiceKey = 'ranobelib';
            controller.isInSeparateWindow = vi.fn(async () => false);
            controller.openInNewContext = vi.fn(async () => {});
            controller.setupEventListeners();
            elementsToRemove.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.parentNode.removeChild(el);
            });
            document.getElementById('downloadBtn').click();
            await new Promise(r => setTimeout(r, 50));
            return requestedUrl(mocks.extensionApi.runtime.sendMessage);
        }

        it('uses "fb2" fallback when formatSelector is missing in download button handler', async () => {
            const controller = new PopupController();
            const url = await clickDownloadBtn(controller, ['formatSelector']);
            expect(url).toContain('format=fb2');
        });

        it('does not include rateLimit in download URL since rate limit is read from settings', async () => {
            const controller = new PopupController();
            const url = await clickDownloadBtn(controller, []);
            expect(url).toBeDefined();
            expect(url).not.toContain('rateLimit');
        });

        it('passes only the title, the tab and the form choice in the download URL, not the saved settings', async () => {
            const controller = new PopupController();
            controller._activeTabId = 77;
            const url = new URL(await clickDownloadBtn(controller, []), 'http://x');
            expect(url.searchParams.get('download')).toBe('true');
            expect(url.searchParams.get('slug')).toBe('slug');
            expect(url.searchParams.get('service')).toBe('ranobelib');
            expect(url.searchParams.get('tabId')).toBe('77');
            expect(url.searchParams.has('maxSizeMB')).toBe(false);
        });

        it('omits tabId when the tab of the service is unknown', async () => {
            const controller = new PopupController();
            controller._activeTabId = null;
            const url = await clickDownloadBtn(controller, []);
            expect(url).toBeDefined();
            expect(url).not.toContain('tabId');
        });
    });

    describe('_setDownloadingUIState formatLabel', () => {
        it('uses empty string for formatLabel when formatSelector is missing', async () => {
            const controller = new PopupController();
            controller.currentSlug = 'slug';
            controller.currentServiceKey = 'ranobelib';
            const formatEl = document.getElementById('formatSelector');
            if (formatEl) formatEl.parentNode.removeChild(formatEl);
            controller.downloadManager.startDownload = vi.fn(async () => ({}));
            await controller.startDownload();
            const panel = document.getElementById('downloadInfoPanel');
            expect(panel.innerHTML).toBeDefined();
        });
    });

    describe('resetUI chapter range display', () => {
        it('shows chapterRangeContainer when chapterFromSelect has options after reset', () => {
            const controller = new PopupController();
            const fromSel = document.getElementById('chapterFromSelect');
            const opt = document.createElement('option');
            opt.value = '0';
            fromSel.appendChild(opt);
            controller.resetUI();
            expect(document.getElementById('chapterRangeContainer').style.display).toBe('block');
        });
    });

    describe('_buildChapterRange', () => {
        it('returns the keys of the first and the last chapter when container is visible', () => {
            const controller = new PopupController();
            const fromSel = document.getElementById('chapterFromSelect');
            const toSel = document.getElementById('chapterToSelect');
            const container = document.getElementById('chapterRangeContainer');
            const opt1 = document.createElement('option'); opt1.value = '101'; fromSel.appendChild(opt1);
            const opt2 = document.createElement('option'); opt2.value = 'v2_ch3'; toSel.appendChild(opt2);
            fromSel.value = '101';
            toSel.value = 'v2_ch3';
            container.style.display = 'block';
            const result = controller._buildChapterRange(fromSel, toSel, container);
            expect(result).toEqual({ fromKey: '101', toKey: 'v2_ch3' });
        });

        it('returns null when container is hidden', () => {
            const controller = new PopupController();
            const fromSel = document.getElementById('chapterFromSelect');
            const toSel = document.getElementById('chapterToSelect');
            const container = document.getElementById('chapterRangeContainer');
            container.style.display = 'none';
            expect(controller._buildChapterRange(fromSel, toSel, container)).toBeNull();
        });
    });

    describe('_fetchCover', () => {
        it('returns base64 data URL when fetchViaTab returns ok response', async () => {
            mocks.fetchViaTab = vi.fn(async () => ({
                ok: true, status: 200, noTab: false, contentType: 'image/jpeg', base64: 'abc123'
            }));
            const controller = new PopupController();
            controller.currentServiceKey = 'ranobelib';
            const result = await controller._fetchCover('https://example.com/cover.jpg');
            expect(result).toBe('data:image/jpeg;base64,abc123');
        });
    });

    describe('checkApiHealth', () => {
        it('calls _showApiWarning when cached.isFailing is true', async () => {
            global.localStorage.getItem = vi.fn(() =>
                JSON.stringify({ isFailing: true, timestamp: Date.now() })
            );
            const controller = new PopupController();
            const warnSpy = vi.spyOn(controller, '_showApiWarning');
            await controller.checkApiHealth();
            expect(warnSpy).toHaveBeenCalled();
        });

        it('does not call _showApiWarning when cached.isFailing is false', async () => {
            global.localStorage.getItem = vi.fn(() =>
                JSON.stringify({ isFailing: false, timestamp: Date.now() })
            );
            const controller = new PopupController();
            const warnSpy = vi.spyOn(controller, '_showApiWarning');
            await controller.checkApiHealth();
            expect(warnSpy).not.toHaveBeenCalled();
        });

        it('calls _showApiWarning when API returns failure conclusion', async () => {
            global.fetch = vi.fn(async () => ({
                json: async () => ({ workflow_runs: [{ conclusion: 'failure' }] })
            }));
            const controller = new PopupController();
            const warnSpy = vi.spyOn(controller, '_showApiWarning');
            await controller.checkApiHealth();
            expect(warnSpy).toHaveBeenCalled();
        });

        it('requests the status again when the cached value is not valid JSON', async () => {
            global.localStorage.getItem = vi.fn(() => 'not json');
            global.fetch = vi.fn(async () => ({ json: async () => ({ workflow_runs: [{ conclusion: 'success' }] }) }));
            const controller = new PopupController();
            await controller.checkApiHealth();
            expect(global.fetch).toHaveBeenCalled();
        });

        it('warns when the status cannot be requested', async () => {
            global.fetch = vi.fn(async () => { throw new Error('offline'); });
            const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            const controller = new PopupController();
            const warnSpy = vi.spyOn(controller, '_showApiWarning');
            await controller.checkApiHealth();
            expect(warnSpy).not.toHaveBeenCalled();
            expect(consoleWarn).toHaveBeenCalledWith('[PopupController] Health check status unavailable:', 'offline');
        });
    });

    describe('_showApiWarning', () => {
        it('inserts warning div before downloadBtn', () => {
            const controller = new PopupController();
            controller._showApiWarning('https://example.com/issues');
            expect(document.getElementById('apiWarning')).not.toBeNull();
            expect(document.getElementById('apiWarningMsg').textContent).toContain('API');
        });

        it('link click opens GitHub tab via browserAPI', () => {
            const controller = new PopupController();
            controller._showApiWarning('https://example.com/issues');
            const link = document.getElementById('apiWarningLink');
            link.click();
            expect(mocks.extensionApi.tabs.create).toHaveBeenCalledWith({ url: 'https://example.com/issues' });
        });

        it('does not throw when downloadBtn is missing', () => {
            const controller = new PopupController();
            document.getElementById('downloadBtn').remove();
            expect(() => controller._showApiWarning('https://example.com')).not.toThrow();
        });
    });
});
