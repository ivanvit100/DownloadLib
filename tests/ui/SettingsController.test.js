import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({}));

vi.mock('../../core/PluginManager.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'PluginManager'));
vi.mock('../../core/RateLimitClient.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'RateLimitClient'));
vi.mock('../../core/Diagnostics.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'collectDiagnostics', 'formatDiagnostics'));
vi.mock('../../services/ServiceRegistry.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'serviceRegistry'));

let SettingsController;

function setupDOM() {
    document.body.innerHTML = `
        <button id="settingsBackBtn"></button>
        <input id="settingsRateLimit" type="number" />
        <button id="saveRateLimitBtn">Сохранить</button>
        <button id="partLimitSize" class="settings-toggle-btn" data-mode="size"></button>
        <button id="partLimitChapters" class="settings-toggle-btn" data-mode="chapters"></button>
        <div id="maxSizeRow"><input id="settingsMaxSize" type="number" /></div>
        <div id="maxChaptersRow"><input id="settingsMaxChapters" type="number" /></div>
        <button id="saveMaxSizeBtn">Сохранить</button>
        <select id="settingsCoverQuality">
            <option value="default">Стандартные (~375px)</option>
            <option value="orig">Оригинал (HD)</option>
        </select>
        <input id="settingsSkipCompression" type="checkbox" />
        <div id="imageProcessingFields">
            <select id="settingsImageFormat">
                <option value="image/jpeg">JPEG</option>
                <option value="image/webp">WebP</option>
                <option value="image/png+gray4">PNG 4-bit (E-Ink Ч/Б)</option>
            </select>
            <div id="imageQualityRow"><input id="settingsImageQuality" type="number" /></div>
            <input id="settingsImageMaxWidth" type="number" />
            <input id="settingsImageMaxHeight" type="number" />
            <div id="imageGrayscaleRow"><input id="settingsImageGrayscale" type="checkbox" /></div>
            <input id="settingsImageClampLevels" type="checkbox" />
            <input id="settingsImageAutoCrop" type="checkbox" />
            <button id="saveImageSettingsBtn">Применить</button>
        </div>
        <input id="settingsFitFb2Images" type="checkbox" />
        <div id="imageServersSection" style="display:none"><div id="imageServersList"></div></div>
        <button id="rangeModeChapters" class="settings-toggle-btn" data-mode="chapters"></button>
        <button id="rangeModeVolumes" class="settings-toggle-btn" data-mode="volumes"></button>
        <div id="pluginList"></div>
        <div id="pluginEmpty" style="display:none"></div>
        <div id="logoInfo"></div>
        <input id="pluginFileInput" type="file" />
    `;
}

async function loadModule() {
    vi.resetModules();
    mocks.PluginManager = {
        list: vi.fn().mockResolvedValue([]),
        toggle: vi.fn().mockResolvedValue(),
        remove: vi.fn().mockResolvedValue(),
        save: vi.fn().mockResolvedValue(),
        generateId: vi.fn(() => 'plugin_id')
    };
    mocks.RateLimitClient = {
        getLimit: vi.fn(async () => 85),
        setLimit: vi.fn(async value => Number(value))
    };
    mocks.serviceRegistry = {
        getAllServices: vi.fn(() => [])
    };
    ({ SettingsController } = await import('../../ui/SettingsController.js'));
}

beforeEach(async () => {
    setupDOM();
    await loadModule();
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
});

describe('init()', () => {
    it('calls all five sub-methods', () => {
        const spies = ['_renderRateLimit', '_renderMaxSize', '_renderRangeMode', '_renderPlugins', '_bindEvents']
            .map(m => vi.spyOn(SettingsController, m).mockImplementation(() => {}));
        SettingsController.init();
        spies.forEach(s => expect(s).toHaveBeenCalledOnce());
    });
});

describe('_renderRateLimit()', () => {
    it('returns early when element absent', async () => {
        document.getElementById('settingsRateLimit').remove();
        await expect(SettingsController._renderRateLimit()).resolves.toBeUndefined();
        expect(mocks.RateLimitClient.getLimit).not.toHaveBeenCalled();
    });

    it('shows the limit from the settings', async () => {
        mocks.RateLimitClient.getLimit = vi.fn(async () => 50);
        await SettingsController._renderRateLimit();
        expect(document.getElementById('settingsRateLimit').value).toBe('50');
    });

    it('does not read the limit from localStorage directly', async () => {
        localStorage.setItem('downloadlib_default_rate_limit', '50');
        await SettingsController._renderRateLimit();
        expect(document.getElementById('settingsRateLimit').value).toBe('85');
    });
});

describe('_renderMaxSize()', () => {
    it('returns early when element absent', () => {
        document.getElementById('settingsMaxSize').remove();
        expect(() => SettingsController._renderMaxSize()).not.toThrow();
    });

    it('uses default 200 when localStorage empty', () => {
        SettingsController._renderMaxSize();
        expect(document.getElementById('settingsMaxSize').value).toBe('200');
    });

    it('uses stored value from localStorage', () => {
        localStorage.setItem('manga_parser_max_size_mb', '512');
        SettingsController._renderMaxSize();
        expect(document.getElementById('settingsMaxSize').value).toBe('512');
    });
});

describe('_renderMaxChapters()', () => {
    it('returns early when element absent', () => {
        document.getElementById('settingsMaxChapters').remove();
        expect(() => SettingsController._renderMaxChapters()).not.toThrow();
    });

    it('uses default 50 when localStorage empty', () => {
        SettingsController._renderMaxChapters();
        expect(document.getElementById('settingsMaxChapters').value).toBe('50');
    });

    it('uses stored value from localStorage', () => {
        localStorage.setItem('manga_parser_max_chapters', '12');
        SettingsController._renderMaxChapters();
        expect(document.getElementById('settingsMaxChapters').value).toBe('12');
    });
});

describe('_renderPartLimitMode()', () => {
    /**
     * Состояние переключателя ограничения части файла на экране.
     * @returns {{size: boolean, chapters: boolean, sizeRow: string, chaptersRow: string}}
     */
    const partLimitView = () => ({
        size: document.getElementById('partLimitSize').classList.contains('active'),
        chapters: document.getElementById('partLimitChapters').classList.contains('active'),
        sizeRow: document.getElementById('maxSizeRow').style.display,
        chaptersRow: document.getElementById('maxChaptersRow').style.display
    });

    it('defaults to the size mode and shows only the size field', () => {
        SettingsController._renderPartLimitMode();
        expect(partLimitView()).toEqual({ size: true, chapters: false, sizeRow: '', chaptersRow: 'none' });
    });

    it('shows only the chapters field when the chapters mode is stored', () => {
        localStorage.setItem('manga_parser_part_limit_mode', 'chapters');
        SettingsController._renderPartLimitMode();
        expect(partLimitView()).toEqual({ size: false, chapters: true, sizeRow: 'none', chaptersRow: '' });
    });

    it('treats an unknown stored mode as the size mode', () => {
        localStorage.setItem('manga_parser_part_limit_mode', 'bogus');
        SettingsController._renderPartLimitMode();
        expect(partLimitView()).toEqual({ size: true, chapters: false, sizeRow: '', chaptersRow: 'none' });
    });

    it('clicking the mode buttons stores the mode and switches the visible field', () => {
        SettingsController._bindEvents();
        document.getElementById('partLimitChapters').click();
        expect(localStorage.getItem('manga_parser_part_limit_mode')).toBe('chapters');
        expect(partLimitView()).toEqual({ size: false, chapters: true, sizeRow: 'none', chaptersRow: '' });
        document.getElementById('partLimitSize').click();
        expect(localStorage.getItem('manga_parser_part_limit_mode')).toBe('size');
        expect(partLimitView()).toEqual({ size: true, chapters: false, sizeRow: '', chaptersRow: 'none' });
    });

    it('no error when the mode buttons and fields are absent', () => {
        ['partLimitSize', 'partLimitChapters', 'maxSizeRow', 'maxChaptersRow']
            .forEach(id => document.getElementById(id).remove());
        expect(() => SettingsController._renderPartLimitMode()).not.toThrow();
        expect(() => SettingsController._bindEvents()).not.toThrow();
    });
});

describe('_renderCoverQuality()', () => {
    it('returns early when element absent', () => {
        document.getElementById('settingsCoverQuality').remove();
        expect(() => SettingsController._renderCoverQuality()).not.toThrow();
        expect(() => SettingsController._bindImageSettings()).not.toThrow();
    });

    it('defaults to "default", reflects stored "orig", persists change and stays enabled with skipCompression', () => {
        SettingsController.init();
        const select = document.getElementById('settingsCoverQuality');
        expect(select.value).toBe('default');

        localStorage.setItem('manga_parser_cover_quality', 'orig');
        SettingsController._renderCoverQuality();
        expect(select.value).toBe('orig');

        select.value = 'default';
        select.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('manga_parser_cover_quality')).toBe('default');

        const skip = document.getElementById('settingsSkipCompression');
        skip.checked = true;
        skip.dispatchEvent(new Event('change'));
        expect(select.disabled).toBe(false);
    });
});

describe('_renderSkipCompression()', () => {
    it('returns early when element absent', () => {
        document.getElementById('settingsSkipCompression').remove();
        expect(() => SettingsController._renderSkipCompression()).not.toThrow();
    });

    it('unchecks by default when localStorage empty', () => {
        SettingsController._renderSkipCompression();
        expect(document.getElementById('settingsSkipCompression').checked).toBe(false);
    });

    it('checks when stored value is "true"', () => {
        localStorage.setItem('manga_parser_skip_compression', 'true');
        SettingsController._renderSkipCompression();
        expect(document.getElementById('settingsSkipCompression').checked).toBe(true);
        expect(document.getElementById('imageProcessingFields').classList.contains('is-disabled')).toBe(true);
        expect(document.getElementById('settingsImageFormat').disabled).toBe(true);
        expect(document.getElementById('saveImageSettingsBtn').disabled).toBe(true);
    });
});

describe('image processing settings', () => {
    it('renders defaults and stored values and handles missing elements', () => {
        SettingsController._renderImageSettings();
        expect(document.getElementById('settingsImageFormat').value).toBe('image/jpeg');
        expect(document.getElementById('settingsImageQuality').value).toBe('92');
        expect(document.getElementById('settingsImageMaxWidth').value).toBe('');
        expect(document.getElementById('settingsImageMaxHeight').value).toBe('');
        expect(document.getElementById('settingsImageGrayscale').checked).toBe(false);
        expect(document.getElementById('settingsImageClampLevels').checked).toBe(false);
        expect(document.getElementById('settingsImageAutoCrop').checked).toBe(false);

        localStorage.setItem('manga_parser_image_format', 'image/webp');
        localStorage.setItem('manga_parser_image_quality', '85');
        localStorage.setItem('manga_parser_image_max_width', '1264');
        localStorage.setItem('manga_parser_image_max_height', '1680');
        localStorage.setItem('manga_parser_image_grayscale', 'true');
        localStorage.setItem('manga_parser_image_clamp_levels', 'true');
        localStorage.setItem('manga_parser_image_auto_crop', 'true');

        SettingsController._renderImageSettings();
        expect(document.getElementById('settingsImageFormat').value).toBe('image/webp');
        expect(document.getElementById('settingsImageQuality').value).toBe('85');
        expect(document.getElementById('settingsImageMaxWidth').value).toBe('1264');
        expect(document.getElementById('settingsImageMaxHeight').value).toBe('1680');
        expect(document.getElementById('settingsImageGrayscale').checked).toBe(true);
        expect(document.getElementById('settingsImageClampLevels').checked).toBe(true);
        expect(document.getElementById('settingsImageAutoCrop').checked).toBe(true);

        document.getElementById('imageProcessingFields').remove();
        expect(() => SettingsController._renderImageSettings()).not.toThrow();
        expect(() => SettingsController._saveImageNumericSettings()).not.toThrow();
        expect(() => SettingsController._bindImageSettings()).not.toThrow();
    });

    it('persists format, grayscale, quality and dimensions, and toggles disabled state with skipCompression', () => {
        vi.useFakeTimers();
        SettingsController.init();

        const format = document.getElementById('settingsImageFormat');
        format.value = 'image/webp';
        format.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('manga_parser_image_format')).toBe('image/webp');

        const grayscale = document.getElementById('settingsImageGrayscale');
        grayscale.checked = true;
        grayscale.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('manga_parser_image_grayscale')).toBe('true');

        const clamp = document.getElementById('settingsImageClampLevels');
        clamp.checked = true;
        clamp.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('manga_parser_image_clamp_levels')).toBe('true');

        const crop = document.getElementById('settingsImageAutoCrop');
        crop.checked = true;
        crop.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('manga_parser_image_auto_crop')).toBe('true');

        const quality = document.getElementById('settingsImageQuality');
        const qualityRow = document.getElementById('imageQualityRow');
        const grayscaleRow = document.getElementById('imageGrayscaleRow');
        format.value = 'image/png+gray4';
        format.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('manga_parser_image_format')).toBe('image/png+gray4');
        expect(qualityRow.style.display).toBe('none');
        expect(grayscaleRow.style.display).toBe('none');
        expect(clamp.disabled).toBe(false);
        expect(crop.disabled).toBe(false);

        format.value = 'image/jpeg';
        format.dispatchEvent(new Event('change'));
        expect(qualityRow.style.display).toBe('');
        expect(grayscaleRow.style.display).toBe('');
        const maxW = document.getElementById('settingsImageMaxWidth');
        const maxH = document.getElementById('settingsImageMaxHeight');
        quality.value = '40';
        maxW.value = '1264';
        maxH.value = '0';
        quality.dispatchEvent(new Event('change'));
        expect(quality.value).toBe('50');
        expect(localStorage.getItem('manga_parser_image_quality')).toBe('50');
        expect(localStorage.getItem('manga_parser_image_max_width')).toBe('1264');
        expect(localStorage.getItem('manga_parser_image_max_height')).toBe('');

        const saveBtn = document.getElementById('saveImageSettingsBtn');
        maxH.value = '1680';
        saveBtn.click();
        expect(localStorage.getItem('manga_parser_image_max_height')).toBe('1680');
        expect(saveBtn.textContent).toBe('✓ Сохранено');
        expect(saveBtn.disabled).toBe(true);
        vi.advanceTimersByTime(1500);
        expect(saveBtn.textContent).toBe('Применить');
        expect(saveBtn.disabled).toBe(false);

        const skip = document.getElementById('settingsSkipCompression');
        skip.checked = true;
        skip.dispatchEvent(new Event('change'));
        expect(document.getElementById('imageProcessingFields').classList.contains('is-disabled')).toBe(true);
        expect(format.disabled).toBe(true);
        expect(saveBtn.disabled).toBe(true);

        skip.checked = false;
        skip.dispatchEvent(new Event('change'));
        expect(document.getElementById('imageProcessingFields').classList.contains('is-disabled')).toBe(false);
        expect(format.disabled).toBe(false);
    });
});

describe('_renderImageServers()', () => {
    it('returns early when list element absent', () => {
        document.getElementById('imageServersList').remove();
        expect(() => SettingsController._renderImageServers()).not.toThrow();
    });

    it('hides section when no service has more than one image server', () => {
        mocks.serviceRegistry.getAllServices = vi.fn(() => [
            { name: 'plain', config: {} },
            { name: 'single', config: { imageServers: { only: { domain: 'https://a.test' } } } }
        ]);
        SettingsController._renderImageServers();
        expect(document.getElementById('imageServersSection').style.display).toBe('none');
        expect(document.getElementById('imageServersList').children.length).toBe(0);
    });

    it('renders a selector per multi-server service, applies defaults/saved values and persists changes', () => {
        mocks.serviceRegistry.getAllServices = vi.fn(() => [
            {
                name: 'mangalib',
                config: {
                    label: 'MangaLib',
                    defaultImageServer: 'compression',
                    imageServers: {
                        compression: { domain: 'https://img3.cdnlibs.org', label: 'JPEG' },
                        avif: { domain: 'https://img2.imglib.info', label: 'AVIF' }
                    }
                }
            },
            {
                name: 'custom',
                config: {
                    imageServers: {
                        first: { domain: 'https://first.test' },
                        second: { domain: 'https://second.test', label: 'Second' }
                    }
                }
            }
        ]);

        localStorage.setItem('mangalib_image_server', 'avif');
        SettingsController._renderImageServers();

        expect(document.getElementById('imageServersSection').style.display).toBe('');
        const mlSelect = document.getElementById('settingsImageServer_mangalib');
        expect(mlSelect.value).toBe('avif');
        expect([...mlSelect.options].map(o => [o.value, o.text])).toEqual([['compression', 'JPEG'], ['avif', 'AVIF']]);

        mlSelect.value = 'compression';
        mlSelect.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('mangalib_image_server')).toBe('compression');

        const customSelect = document.getElementById('settingsImageServer_custom');
        expect(customSelect.value).toBe('first');
        expect([...customSelect.options].map(o => [o.value, o.text])).toEqual([['first', 'first'], ['second', 'Second']]);
    });

    it('falls back to defaultImageServer when stored value is invalid', () => {
        mocks.serviceRegistry.getAllServices = vi.fn(() => [
            {
                name: 'mangalib',
                config: {
                    defaultImageServer: 'avif',
                    imageServers: {
                        compression: { domain: 'https://img3.cdnlibs.org', label: 'JPEG' },
                        avif: { domain: 'https://img2.imglib.info', label: 'AVIF' }
                    }
                }
            }
        ]);
        localStorage.setItem('mangalib_image_server', 'unknown');
        SettingsController._renderImageServers();
        expect(document.getElementById('settingsImageServer_mangalib').value).toBe('avif');
    });
});

describe('_renderFitFb2Images()', () => {
    it('returns early when element absent', () => {
        document.getElementById('settingsFitFb2Images').remove();
        expect(() => SettingsController._renderFitFb2Images()).not.toThrow();
    });

    it('unchecks by default when localStorage empty', () => {
        SettingsController._renderFitFb2Images();
        expect(document.getElementById('settingsFitFb2Images').checked).toBe(false);
    });

    it('checks when stored value is "true"', () => {
        localStorage.setItem('manga_parser_fit_fb2_images', 'true');
        SettingsController._renderFitFb2Images();
        expect(document.getElementById('settingsFitFb2Images').checked).toBe(true);
    });
});

describe('_renderRangeMode()', () => {
    it('returns early when toggle buttons absent', () => {
        document.getElementById('rangeModeChapters').remove();
        expect(() => SettingsController._renderRangeMode()).not.toThrow();
    });

    it('defaults to chapters mode when localStorage empty', () => {
        SettingsController._renderRangeMode();
        expect(document.getElementById('rangeModeChapters').classList.contains('active')).toBe(true);
        expect(document.getElementById('rangeModeVolumes').classList.contains('active')).toBe(false);
    });

    it('activates volumes mode when stored', () => {
        localStorage.setItem('manga_parser_range_mode', 'volumes');
        SettingsController._renderRangeMode();
        expect(document.getElementById('rangeModeChapters').classList.contains('active')).toBe(false);
        expect(document.getElementById('rangeModeVolumes').classList.contains('active')).toBe(true);
    });
});

describe('_renderPlugins()', () => {
    it('returns early when pluginList absent', async () => {
        document.getElementById('pluginList').remove();
        await expect(SettingsController._renderPlugins()).resolves.toBeUndefined();
    });

    it('shows empty block when plugins list is empty (with empty el)', async () => {
        mocks.PluginManager = { list: vi.fn().mockResolvedValue([]) };
        await SettingsController._renderPlugins();
        expect(document.getElementById('pluginEmpty').style.display).toBe('block');
    });

    it('no error when plugins empty and empty el absent', async () => {
        mocks.PluginManager = { list: vi.fn().mockResolvedValue([]) };
        document.getElementById('pluginEmpty').remove();
        await expect(SettingsController._renderPlugins()).resolves.toBeUndefined();
    });

    it('hides empty and renders plugin cards', async () => {
        mocks.PluginManager = {
            list: vi.fn().mockResolvedValue([
                { id: '1', name: 'PlugA', enabled: true },
                { id: '2', name: 'PlugB', enabled: false }
            ])
        };
        await SettingsController._renderPlugins();
        const list = document.getElementById('pluginList');
        expect(document.getElementById('pluginEmpty').style.display).toBe('none');
        expect(list.querySelectorAll('.plugin-card').length).toBe(2);
    });

    it('no error when plugins exist but empty el absent', async () => {
        document.getElementById('pluginEmpty').remove();
        mocks.PluginManager = {
            list: vi.fn().mockResolvedValue([{ id: '1', name: 'P', enabled: true }])
        };
        await expect(SettingsController._renderPlugins()).resolves.toBeUndefined();
        expect(document.getElementById('pluginList').querySelectorAll('.plugin-card').length).toBe(1);
    });
});

describe('_createPluginCard()', () => {
    it('creates card with name, toggle and remove button', () => {
        const card = SettingsController._createPluginCard({ id: 'x', name: 'MyPlugin', enabled: true });
        expect(card.className).toBe('plugin-card');
        expect(card.querySelector('.plugin-name').textContent).toBe('MyPlugin');
        const toggle = card.querySelector('.plugin-toggle');
        expect(toggle.checked).toBe(true);
        expect(card.querySelector('.plugin-remove-btn')).toBeTruthy();
    });

    it('toggle checked=false when plugin.enabled===false', () => {
        const card = SettingsController._createPluginCard({ id: 'x', name: 'P', enabled: false });
        expect(card.querySelector('.plugin-toggle').checked).toBe(false);
    });

    it('toggle change calls PluginManager.toggle', async () => {
        mocks.PluginManager = { toggle: vi.fn().mockResolvedValue() };
        const card = SettingsController._createPluginCard({ id: 'x', name: 'P', enabled: true });
        const toggle = card.querySelector('.plugin-toggle');
        toggle.checked = false;
        toggle.dispatchEvent(new Event('change'));
        await Promise.resolve();
        expect(mocks.PluginManager.toggle).toHaveBeenCalledWith('x', false);
    });

    it('remove button calls remove and re-renders', async () => {
        mocks.PluginManager = {
            remove: vi.fn().mockResolvedValue(),
            list: vi.fn().mockResolvedValue([])
        };
        vi.spyOn(SettingsController, '_renderPlugins').mockResolvedValue();
        const card = SettingsController._createPluginCard({ id: 'x', name: 'P', enabled: true });
        card.querySelector('.plugin-remove-btn').click();
        await Promise.resolve(); await Promise.resolve();
        expect(mocks.PluginManager.remove).toHaveBeenCalledWith('x');
        expect(SettingsController._renderPlugins).toHaveBeenCalled();
    });
});

describe('_bindEvents() backBtn', () => {
    it('no error when backBtn absent', () => {
        document.getElementById('settingsBackBtn').remove();
        expect(() => SettingsController._bindEvents()).not.toThrow();
    });

    it('calls window.close() when URL has ?settings param', () => {
        Object.defineProperty(window, 'location', {
            value: { search: '?settings=1' },
            writable: true,
            configurable: true
        });
        const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => {});
        SettingsController._bindEvents();
        document.getElementById('settingsBackBtn').click();
        expect(closeSpy).toHaveBeenCalled();
    });

    it('clears logoInfo and calls onBack', () => {
        Object.defineProperty(window, 'location', {
            value: { search: '' },
            writable: true,
            configurable: true
        });
        const onBack = vi.fn();
        document.getElementById('logoInfo').textContent = 'info';
        SettingsController._bindEvents(onBack);
        document.getElementById('settingsBackBtn').click();
        expect(onBack).toHaveBeenCalled();
        expect(document.getElementById('logoInfo').textContent).toBe('');
    });

    it('init passes onBack to the back button', () => {
        Object.defineProperty(window, 'location', { value: { search: '' }, writable: true, configurable: true });
        const onBack = vi.fn();
        SettingsController.init(onBack);
        document.getElementById('settingsBackBtn').click();
        expect(onBack).toHaveBeenCalled();
    });

    it('logs error when onBack is not provided', () => {
        Object.defineProperty(window, 'location', {
            value: { search: '' },
            writable: true,
            configurable: true
        });
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        SettingsController._bindEvents();
        document.getElementById('settingsBackBtn').click();
        expect(errorSpy).toHaveBeenCalledWith('[SettingsController] onBack callback not provided');
    });

    it('no error when backBtn present but logoInfo absent', () => {
        Object.defineProperty(window, 'location', { value: { search: '' }, writable: true, configurable: true });
        document.getElementById('logoInfo').remove();
        const onBack = vi.fn();
        SettingsController._bindEvents(onBack);
        expect(() => document.getElementById('settingsBackBtn').click()).not.toThrow();
        expect(onBack).toHaveBeenCalled();
    });
});

describe('_bindEvents() saveRateLimitBtn', () => {
    it('no error when saveBtn or rateLimitInput absent', () => {
        document.getElementById('saveRateLimitBtn').remove();
        expect(() => SettingsController._bindEvents()).not.toThrow();
    });

    it('shows the limit normalized by RateLimitClient.setLimit', async () => {
        vi.useFakeTimers();
        mocks.RateLimitClient.setLimit = vi.fn(async () => 2);
        SettingsController._bindEvents();
        const input = document.getElementById('settingsRateLimit');
        input.value = '1';
        document.getElementById('saveRateLimitBtn').click();
        await vi.advanceTimersByTimeAsync(0);
        expect(mocks.RateLimitClient.setLimit).toHaveBeenCalledWith('1');
        expect(input.value).toBe('2');
    });

    it('saves the entered value through RateLimitClient, not to localStorage', async () => {
        vi.useFakeTimers();
        SettingsController._bindEvents();
        document.getElementById('settingsRateLimit').value = '50';
        document.getElementById('saveRateLimitBtn').click();
        await vi.advanceTimersByTimeAsync(0);
        expect(mocks.RateLimitClient.setLimit).toHaveBeenCalledWith('50');
        expect(document.getElementById('settingsRateLimit').value).toBe('50');
        expect(localStorage.getItem('downloadlib_default_rate_limit')).toBeNull();
    });

    it('saveBtn shows confirmation then restores after timeout', async () => {
        vi.useFakeTimers();
        SettingsController._bindEvents();
        const btn = document.getElementById('saveRateLimitBtn');
        const original = btn.textContent;
        document.getElementById('settingsRateLimit').value = '50';
        btn.click();
        await vi.advanceTimersByTimeAsync(0);
        expect(btn.textContent).toBe('✓ Сохранено');
        expect(btn.disabled).toBe(true);
        vi.advanceTimersByTime(1500);
        expect(btn.textContent).toBe(original);
        expect(btn.disabled).toBe(false);
    });
});

describe('_bindEvents() saveMaxSizeBtn', () => {
    it('no error when saveMaxSizeBtn absent', () => {
        document.getElementById('saveMaxSizeBtn').remove();
        expect(() => SettingsController._bindEvents()).not.toThrow();
    });

    it('clamps to 1 when NaN', () => {
        SettingsController._bindEvents();
        document.getElementById('settingsMaxSize').value = 'x';
        document.getElementById('saveMaxSizeBtn').click();
        expect(document.getElementById('settingsMaxSize').value).toBe('1');
        expect(localStorage.getItem('manga_parser_max_size_mb')).toBe('1');
    });

    it('clamps to 1 when below 1', () => {
        SettingsController._bindEvents();
        document.getElementById('settingsMaxSize').value = '0';
        document.getElementById('saveMaxSizeBtn').click();
        expect(document.getElementById('settingsMaxSize').value).toBe('1');
    });

    it('saves valid val', () => {
        SettingsController._bindEvents();
        document.getElementById('settingsMaxSize').value = '300';
        document.getElementById('saveMaxSizeBtn').click();
        expect(localStorage.getItem('manga_parser_max_size_mb')).toBe('300');
    });

    it('saves the max number of chapters together with the size', () => {
        SettingsController._bindEvents();
        document.getElementById('settingsMaxSize').value = '300';
        document.getElementById('settingsMaxChapters').value = '10';
        document.getElementById('saveMaxSizeBtn').click();
        expect(localStorage.getItem('manga_parser_max_size_mb')).toBe('300');
        expect(localStorage.getItem('manga_parser_max_chapters')).toBe('10');
    });

    it.each(['x', '0'])('clamps the max number of chapters "%s" to 1', value => {
        SettingsController._bindEvents();
        document.getElementById('settingsMaxChapters').value = value;
        document.getElementById('saveMaxSizeBtn').click();
        expect(document.getElementById('settingsMaxChapters').value).toBe('1');
        expect(localStorage.getItem('manga_parser_max_chapters')).toBe('1');
    });

    it('saves only the size when the chapters field is absent', () => {
        document.getElementById('settingsMaxChapters').remove();
        SettingsController._bindEvents();
        document.getElementById('settingsMaxSize').value = '300';
        document.getElementById('saveMaxSizeBtn').click();
        expect(localStorage.getItem('manga_parser_max_size_mb')).toBe('300');
        expect(localStorage.getItem('manga_parser_max_chapters')).toBeNull();
    });

    it('saveMaxSizeBtn shows confirmation then restores after timeout', () => {
        vi.useFakeTimers();
        SettingsController._bindEvents();
        const btn = document.getElementById('saveMaxSizeBtn');
        const original = btn.textContent;
        document.getElementById('settingsMaxSize').value = '300';
        btn.click();
        expect(btn.textContent).toBe('✓ Сохранено');
        expect(btn.disabled).toBe(true);
        vi.advanceTimersByTime(1500);
        expect(btn.textContent).toBe(original);
        expect(btn.disabled).toBe(false);
    });
});

describe('_bindEvents() skipCompression checkbox', () => {
    it('no error when checkbox absent', () => {
        document.getElementById('settingsSkipCompression').remove();
        expect(() => SettingsController._bindEvents()).not.toThrow();
    });

    it('saves checked state to localStorage on change', () => {
        SettingsController._bindEvents();
        const checkbox = document.getElementById('settingsSkipCompression');
        checkbox.checked = true;
        checkbox.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('manga_parser_skip_compression')).toBe('true');
    });
});

describe('_bindEvents() fitFb2Images checkbox', () => {
    it('no error when checkbox absent', () => {
        document.getElementById('settingsFitFb2Images').remove();
        expect(() => SettingsController._bindEvents()).not.toThrow();
    });

    it('saves checked state to localStorage on change', () => {
        SettingsController._bindEvents();
        const checkbox = document.getElementById('settingsFitFb2Images');
        checkbox.checked = true;
        checkbox.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('manga_parser_fit_fb2_images')).toBe('true');
    });
});

describe('_bindEvents() rangeMode toggle', () => {
    it('no error when toggle buttons absent', () => {
        document.getElementById('rangeModeChapters').remove();
        document.getElementById('rangeModeVolumes').remove();
        expect(() => SettingsController._bindEvents()).not.toThrow();
    });

    it('clicking volumes button stores mode and updates active classes', () => {
        SettingsController._bindEvents();
        document.getElementById('rangeModeVolumes').click();
        expect(localStorage.getItem('manga_parser_range_mode')).toBe('volumes');
        expect(document.getElementById('rangeModeVolumes').classList.contains('active')).toBe(true);
        expect(document.getElementById('rangeModeChapters').classList.contains('active')).toBe(false);
    });

    it('clicking chapters button stores mode and updates active classes', () => {
        localStorage.setItem('manga_parser_range_mode', 'volumes');
        SettingsController._bindEvents();
        document.getElementById('rangeModeChapters').click();
        expect(localStorage.getItem('manga_parser_range_mode')).toBe('chapters');
        expect(document.getElementById('rangeModeChapters').classList.contains('active')).toBe(true);
        expect(document.getElementById('rangeModeVolumes').classList.contains('active')).toBe(false);
    });
});

describe('_bindEvents() fileInput', () => {
    it('no error when fileInput absent', () => {
        document.getElementById('pluginFileInput').remove();
        expect(() => SettingsController._bindEvents()).not.toThrow();
    });

    it('returns early when no file selected', async () => {
        mocks.PluginManager = { save: vi.fn(), generateId: vi.fn(), list: vi.fn().mockResolvedValue([]) };
        SettingsController._bindEvents();
        const fileInput = document.getElementById('pluginFileInput');
        fileInput.dispatchEvent(new Event('change'));
        await Promise.resolve();
        expect(mocks.PluginManager.save).not.toHaveBeenCalled();
    });

    it('saves plugin from file and re-renders', async () => {
        mocks.PluginManager = {
            save: vi.fn().mockResolvedValue(),
            generateId: vi.fn().mockReturnValue('gen-id'),
            list: vi.fn().mockResolvedValue([])
        };
        vi.spyOn(SettingsController, '_renderPlugins').mockResolvedValue();
        SettingsController._bindEvents();
        const fileInput = document.getElementById('pluginFileInput');
        const file = { name: 'myplugin.js', text: vi.fn().mockResolvedValue('const x=1;') };
        Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
        fileInput.dispatchEvent(new Event('change'));
        await new Promise(r => setTimeout(r, 0));
        expect(mocks.PluginManager.save).toHaveBeenCalledWith({
            id: 'gen-id',
            name: 'myplugin',
            code: 'const x=1;',
            enabled: true
        });
        expect(SettingsController._renderPlugins).toHaveBeenCalled();
    });
});

describe('debug info', () => {
    const items = [
        { label: 'Версия расширения', value: '1.1.0' },
        { label: 'Браузер', value: 'Firefox 146.0' }
    ];

    beforeEach(() => {
        mocks.collectDiagnostics = vi.fn(async () => items);
        mocks.formatDiagnostics = vi.fn(() => 'Версия расширения: 1.1.0\nБраузер: Firefox 146.0');
        document.body.insertAdjacentHTML('beforeend', `
            <div id="debugInfoList"><span>stale</span></div>
            <button id="copyDebugInfoBtn">Скопировать</button>
        `);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('init renders the debug info', () => {
        const spy = vi.spyOn(SettingsController, '_renderDebugInfo').mockResolvedValue();
        SettingsController.init();
        expect(spy).toHaveBeenCalledOnce();
    });

    it('_renderDebugInfo returns early when the list is absent', async () => {
        document.getElementById('debugInfoList').remove();
        await expect(SettingsController._renderDebugInfo()).resolves.toBeUndefined();
        expect(mocks.collectDiagnostics).not.toHaveBeenCalled();
    });

    it('_renderDebugInfo replaces the list with a row per item', async () => {
        await SettingsController._renderDebugInfo();
        const rows = [...document.querySelectorAll('#debugInfoList > .debug-info-row')].map(row => [
            row.querySelector('.debug-info-label').textContent,
            row.querySelector('.debug-info-value').textContent
        ]);
        expect(rows).toEqual([['Версия расширения', '1.1.0'], ['Браузер', 'Firefox 146.0']]);
        expect(document.getElementById('debugInfoList').textContent).not.toContain('stale');
    });

    it('clicking the copy button copies the debug info', () => {
        const spy = vi.spyOn(SettingsController, '_copyDebugInfo').mockResolvedValue();
        SettingsController._bindEvents();
        const button = document.getElementById('copyDebugInfoBtn');
        button.click();
        expect(spy).toHaveBeenCalledWith(button);
    });

    it('no error when the copy button is absent', () => {
        document.getElementById('copyDebugInfoBtn').remove();
        expect(() => SettingsController._bindEvents()).not.toThrow();
    });

    it('_copyDebugInfo writes the formatted info to the clipboard and confirms it', async () => {
        vi.useFakeTimers();
        const writeText = vi.fn(async () => {});
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        const button = document.getElementById('copyDebugInfoBtn');
        await SettingsController._copyDebugInfo(button);
        expect(mocks.formatDiagnostics).toHaveBeenCalledWith(items);
        expect(writeText).toHaveBeenCalledWith('Версия расширения: 1.1.0\nБраузер: Firefox 146.0');
        expect(button.textContent).toBe('Скопировано');
        expect(button.disabled).toBe(true);
        vi.advanceTimersByTime(1500);
        expect(button.textContent).toBe('Скопировать');
        expect(button.disabled).toBe(false);
    });

    it('_copyDebugInfo reports a failure when the clipboard rejects the text', async () => {
        vi.useFakeTimers();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => { throw new Error('denied'); }) } });
        const button = document.getElementById('copyDebugInfoBtn');
        await SettingsController._copyDebugInfo(button);
        expect(button.textContent).toBe('Не удалось скопировать');
        expect(warnSpy).toHaveBeenCalledWith('[SettingsController] Failed to copy debug info:', expect.any(Error));
        vi.advanceTimersByTime(1500);
        expect(button.textContent).toBe('Скопировать');
        expect(button.disabled).toBe(false);
    });

    it('_copyDebugInfo reports a failure when the clipboard is unavailable', async () => {
        vi.useFakeTimers();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.stubGlobal('navigator', {});
        const button = document.getElementById('copyDebugInfoBtn');
        await SettingsController._copyDebugInfo(button);
        expect(button.textContent).toBe('Не удалось скопировать');
    });

    it('renders and persists library folder settings (picker, clear, subfolder, checkboxes)', async () => {
        document.body.insertAdjacentHTML('beforeend', `
            <span id="libraryFolderName">Не выбрана</span>
            <button id="pickLibraryFolderBtn"></button>
            <button id="clearLibraryFolderBtn" style="display:none"></button>
            <div id="libraryFolderHint"></div>
            <input id="settingsDownloadSubfolder" type="text" />
            <input id="settingsCreateSeriesFolder" type="checkbox" />
            <input id="settingsPadVolumeNumbers" type="checkbox" />
            <input id="settingsOverwriteExisting" type="checkbox" />
        `);
        const dirHandle = { name: 'E-Ink Manga' };
        globalThis.showDirectoryPicker = vi.fn()
            .mockResolvedValueOnce(dirHandle)
            .mockRejectedValueOnce(Object.assign(new Error('cancel'), { name: 'AbortError' }))
            .mockRejectedValueOnce(new Error('boom'));
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

        await SettingsController._renderLibraryFolder();
        SettingsController._bindLibraryFolder();
        expect(document.getElementById('libraryFolderName').textContent).toBe('Не выбрана');
        expect(document.getElementById('settingsCreateSeriesFolder').checked).toBe(true);
        expect(document.getElementById('settingsPadVolumeNumbers').checked).toBe(false);
        expect(document.getElementById('settingsOverwriteExisting').checked).toBe(false);

        document.getElementById('pickLibraryFolderBtn').click();
        await vi.waitFor(() => expect(document.getElementById('libraryFolderName').textContent).toBe('E-Ink Manga'));
        expect(document.getElementById('clearLibraryFolderBtn').style.display).toBe('');

        document.getElementById('pickLibraryFolderBtn').click();
        await Promise.resolve();
        document.getElementById('pickLibraryFolderBtn').click();
        await vi.waitFor(() => expect(warnSpy).toHaveBeenCalled());

        document.getElementById('clearLibraryFolderBtn').click();
        await vi.waitFor(() => expect(document.getElementById('libraryFolderName').textContent).toBe('Не выбрана'));

        const sub = document.getElementById('settingsDownloadSubfolder');
        sub.value = 'Manga';
        sub.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('manga_parser_download_subfolder')).toBe('Manga');
        sub.value = '   ';
        sub.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('manga_parser_download_subfolder')).toBeNull();

        const createBox = document.getElementById('settingsCreateSeriesFolder');
        createBox.checked = false;
        createBox.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('manga_parser_create_series_folder')).toBe('false');

        const padBox = document.getElementById('settingsPadVolumeNumbers');
        padBox.checked = true;
        padBox.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('manga_parser_pad_volume_numbers')).toBe('true');

        const overwriteBox = document.getElementById('settingsOverwriteExisting');
        overwriteBox.checked = true;
        overwriteBox.dispatchEvent(new Event('change'));
        expect(localStorage.getItem('manga_parser_overwrite_existing')).toBe('true');

        delete globalThis.showDirectoryPicker;
        await SettingsController._renderLibraryFolder();
        expect(document.getElementById('pickLibraryFolderBtn').style.display).toBe('none');
    });
});
