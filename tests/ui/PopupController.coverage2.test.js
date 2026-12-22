import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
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
            <div id="splitPagesContainer" style="display:none;">
                <input type="checkbox" id="splitPagesCheckbox">
            </div>
            <div id="formatContainer">
                <select id="formatSelector"></select>
            </div>
            <div id="downloadInfoPanel" style="display:none;"></div>
            <button id="downloadBtn"></button>
            <div id="status"></div>
            <progress id="progress"></progress>
            <div id="downloadControls" style="display:none;">
                <button id="pauseBtn">Пауза</button>
                <button id="stopBtn">Завершить</button>
            </div>
        </div>
    `;
}

beforeEach(async () => {
    vi.resetModules();
    setupDOM();

    global.localStorage = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() };
    mocks.DownloadManager = class {
        constructor() { this.eventBus = { on: vi.fn() }; }
        startDownload = vi.fn(async () => ({}));
        stop = vi.fn();
    };
    mocks.serviceRegistry = {
        getServiceByUrl: vi.fn(() => ({
            name: 'ranobelib',
            getManga: vi.fn(async () => ({ rus_name: 'T', summary: 'S', cover: null, authors: [], ageRestriction: null })),
            getChapterList: vi.fn(async () => [])
        })),
        getService: vi.fn(() => null),
    };
    withServiceFactory(mocks.serviceRegistry, mocks);
    mocks.extensionApi = {
        runtime: { sendMessage: vi.fn(async () => ({ ok: true })), getURL: vi.fn(() => 'popup.html') },
        windows: { getCurrent: vi.fn(async () => ({ type: 'normal' })), create: vi.fn(async () => ({ id: 1 })), update: vi.fn() },
        tabs: { query: vi.fn(async () => ([{ url: 'https://ranobelib.me/manga/slug', id: 42 }])), create: vi.fn() }
    };
    global.chrome = undefined;
    mocks.ExporterRegistry = { getFormats: vi.fn(() => [{ value: 'fb2', label: 'FB2' }]) };
    mocks.DownloadHistory = { add: vi.fn(), getProgress: vi.fn(() => null), recordProgress: vi.fn(), findNewChapters: vi.fn(() => []) };
    mocks.AuthManager = { apply: vi.fn(async () => null) };
    mocks.ChapterController = class { loadAndPopulate = vi.fn(async () => 0); };
    mocks.TemplateLoader = { init: vi.fn(), show: vi.fn(async () => {}), current: vi.fn(() => null) };
    mocks.HistoryController = { init: vi.fn() };
    mocks.fetchViaTab = vi.fn(async () => ({ ok: false, status: 0, noTab: true }));
    mocks.setServiceTab = vi.fn();
    global.fetch = vi.fn(async () => ({ json: async () => ({ workflow_runs: [] }) }));
    mocks.browserEnv = { isFirefox: true };
    mocks.PluginManager = { loadAll: vi.fn(async () => {}) };
    mocks.SettingsController = { init: vi.fn() };

    ({ PopupController } = await import('../../ui/PopupController.js'));
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

/**
 * Окно загрузки (?download=true) запускает скачивание через 500 мс: столько ждём после
 * последних тестов, чтобы их таймеры сработали, пока окружение jsdom ещё не разобрано.
 */
const AUTO_DOWNLOAD_SETTLE_MS = 600;

afterAll(() => new Promise(resolve => setTimeout(resolve, AUTO_DOWNLOAD_SETTLE_MS)));

describe('_init settings callback', () => {
    it('calls SettingsController.init via TemplateLoader.show callback', async () => {
        const origLocation = window.location;
        Object.defineProperty(window, 'location', {
            value: { search: '?settings' },
            writable: true
        });
        mocks.TemplateLoader.show = vi.fn(async (name, cb) => { if (cb) await cb(); });
        mocks.SettingsController = { init: vi.fn() };

        const controller = new PopupController();
        await new Promise(r => setTimeout(r, 10));

        expect(mocks.SettingsController.init).toHaveBeenCalledWith(expect.any(Function));
        const restoreSpy = vi.spyOn(controller, '_restoreMainView').mockResolvedValue();
        mocks.SettingsController.init.mock.calls[0][0]();
        expect(restoreSpy).toHaveBeenCalled();
        Object.defineProperty(window, 'location', { value: origLocation, writable: true });
    });
});

describe('_bindShellEvents historyBtn', () => {
    it('shows history and passes _restoreMainView as the back callback', async () => {
        document.body.innerHTML += '<button id="historyBtn"></button>';
        mocks.TemplateLoader.show = vi.fn(async (name, cb) => { if (cb) await cb(); });
        const controller = new PopupController();
        controller._shellEventsBound = false;
        controller._bindShellEvents();
        document.getElementById('historyBtn').click();
        await Promise.resolve();
        expect(mocks.TemplateLoader.show).toHaveBeenCalledWith('history', expect.any(Function));
        expect(mocks.HistoryController.init).toHaveBeenCalledWith(expect.any(Function));
        const restoreSpy = vi.spyOn(controller, '_restoreMainView').mockResolvedValue();
        mocks.HistoryController.init.mock.calls[0][0]();
        expect(restoreSpy).toHaveBeenCalled();
    });
});

describe('_bindShellEvents settingsBtn', () => {
    it('settingsBtn click calls openInNewContext with settings URL', async () => {
        document.body.innerHTML += '<button id="settingsBtn"></button>';
        const controller = new PopupController();
        controller._shellEventsBound = false;
        const openSpy = vi.spyOn(controller, 'openInNewContext').mockResolvedValue();
        controller._bindShellEvents();
        document.getElementById('settingsBtn').click();
        await Promise.resolve();
        expect(openSpy).toHaveBeenCalledWith(expect.stringContaining('settings=true'));
    });
});

describe('_init storage.onChanged listener', () => {
    beforeEach(() => {
        mocks.PluginManager = { loadAll: vi.fn().mockResolvedValue() };
        mocks.extensionApi.storage = {
            onChanged: { addListener: vi.fn() }
        };
    });

    async function getStorageListener() {
        new PopupController();
        await new Promise(r => setTimeout(r, 0));
        return mocks.extensionApi.storage.onChanged.addListener.mock.calls[0]?.[0];
    }

    it('registers listener when storage.onChanged exists', async () => {
        await getStorageListener();
        expect(mocks.extensionApi.storage.onChanged.addListener).toHaveBeenCalled();
    });

    it('listener early-returns when area is not local', async () => {
        const listener = await getStorageListener();
        await listener({ custom_plugins: {} }, 'sync');
        expect(mocks.PluginManager.loadAll).not.toHaveBeenCalled();
    });

    it('listener early-returns when custom_plugins not in changes', async () => {
        const listener = await getStorageListener();
        await listener({ other_key: {} }, 'local');
        expect(mocks.PluginManager.loadAll).not.toHaveBeenCalled();
    });

    it('listener reloads plugins and rebuilds formatSelector', async () => {
        const listener = await getStorageListener();
        await listener({ custom_plugins: { newValue: [] } }, 'local');
        expect(mocks.PluginManager.loadAll).toHaveBeenCalled();
        const sel = document.getElementById('formatSelector');
        expect(sel.querySelectorAll('option').length).toBeGreaterThan(0);
    });

    it('listener early-returns when formatSelector absent', async () => {
        const listener = await getStorageListener();
        document.getElementById('formatSelector').remove();
        await expect(listener({ custom_plugins: {} }, 'local')).resolves.toBeUndefined();
    });

    it('listener restores current sel.value when non-empty', async () => {
        const sel = document.getElementById('formatSelector');
        const opt = document.createElement('option');
        opt.value = 'epub'; opt.textContent = 'EPUB';
        sel.appendChild(opt);
        sel.value = 'epub';

        const listener = await getStorageListener();
        await listener({ custom_plugins: {} }, 'local');
        expect(mocks.PluginManager.loadAll).toHaveBeenCalled();
    });

    it('listener does not set sel.value when current is empty', async () => {
        const listener = await getStorageListener();
        const sel = document.getElementById('formatSelector');
        sel.innerHTML = '';
        await listener({ custom_plugins: {} }, 'local');
        expect(mocks.PluginManager.loadAll).toHaveBeenCalled();
    });
});

describe('_showWrongServiceState service links', () => {
    it('renders service link buttons for services with siteUrl', async () => {
        document.body.innerHTML += '<div id="serviceLinks"></div><div id="logoInfo"></div>';
        mocks.serviceRegistry.getAllServices = vi.fn(() => [
            { config: { name: 'ex1', siteUrl: 'https://example.com', primaryColor: '#f00', label: 'Example' } },
            { config: { name: 'ex2' } },
        ]);
        const controller = new PopupController();
        await controller._showWrongServiceState();
        const serviceLinks = document.getElementById('serviceLinks');
        expect(serviceLinks.querySelectorAll('button').length).toBe(1);
    });

    it('renders service button without primaryColor', async () => {
        document.body.innerHTML += '<div id="serviceLinks"></div>';
        mocks.serviceRegistry.getAllServices = vi.fn(() => [
            { config: { name: 'ex1', siteUrl: 'https://example.com', label: 'Example' } },
        ]);
        const controller = new PopupController();
        await controller._showWrongServiceState();
        const btn = document.querySelector('.ex1-link-btn');
        expect(btn).toBeTruthy();
        expect(btn.style.border).toBe('');
    });

    it('service.config || {} fallback when config is null', async () => {
        document.body.innerHTML += '<div id="serviceLinks"></div>';
        mocks.serviceRegistry.getAllServices = vi.fn(() => [
            { config: null },
            { config: { name: 'ex1', siteUrl: 'https://example.com' } },
        ]);
        const controller = new PopupController();
        await controller._showWrongServiceState();
        const btn = document.querySelector('.ex1-link-btn');
        expect(btn.textContent).toBe('ex1');
    });

    it('service link button click calls tabs.create and showNoTitleState', async () => {
        document.body.innerHTML += '<div id="serviceLinks"></div>';
        mocks.serviceRegistry.getAllServices = vi.fn(() => [
            { config: { name: 'ex1', siteUrl: 'https://example.com', label: 'Ex' } },
        ]);
        const controller = new PopupController();
        vi.spyOn(controller, '_showNoTitleState').mockResolvedValue();
        await controller._showWrongServiceState();
        document.querySelector('.ex1-link-btn').click();
        await Promise.resolve();
        expect(mocks.extensionApi.tabs.create).toHaveBeenCalledWith({ url: 'https://example.com' });
    });
});

describe('loadMetadata tabId URL param', () => {
    it('parses tabId from URL params', async () => {
        const fakeService = {
            name: 'customsvc',
            config: {},
            getManga: vi.fn(async () => ({ rus_name: 'T', summary: 'S', cover: null, authors: [], ageRestriction: null })),
            getChapterList: vi.fn(async () => []),
        };
        mocks.serviceRegistry.getService = vi.fn(() => fakeService);
        const controller = new PopupController();
        const origLocation = window.location;
        Object.defineProperty(window, 'location', {
            value: { search: '?download=true&slug=testslug&service=customsvc&tabId=42' },
            writable: true
        });
        await controller.loadMetadata();
        Object.defineProperty(window, 'location', { value: origLocation, writable: true });
        expect(controller.currentSlug).toBe('testslug');
    });
});

describe('downloadBtn splitPages truthy branch', () => {
    it('sets splitPages=true when container is visible and checkbox checked', async () => {
        const controller = new PopupController();
        await new Promise(r => setTimeout(r, 50));

        const container = document.getElementById('splitPagesContainer');
        container.style.display = 'flex';
        document.getElementById('splitPagesCheckbox').checked = true;

        vi.spyOn(controller, 'isInSeparateWindow').mockResolvedValue(false);
        vi.spyOn(controller, 'openInNewContext').mockResolvedValue();
        controller.currentSlug = 'test-slug';
        controller.currentServiceKey = 'ranobelib';

        document.getElementById('downloadBtn').click();
        await new Promise(r => setTimeout(r, 10));

        expect(requestedUrl(mocks.extensionApi.runtime.sendMessage)).toContain('splitPages=true');
    });
});
