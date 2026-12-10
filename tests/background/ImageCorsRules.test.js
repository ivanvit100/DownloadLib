import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({}));

vi.mock('../../core/BrowserApi.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'extensionApi'));
vi.mock('../../background/PluginHosts.js', async () => (await import('../helpers/ModuleMock.js')).mockExports(mocks, 'syncPluginHosts'));

let buildImageCorsRules, installImageCorsRules;

beforeEach(async () => {
    vi.resetModules();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    mocks.syncPluginHosts = vi.fn().mockResolvedValue([]);
    ({ buildImageCorsRules, installImageCorsRules } = await import('../../background/ImageCorsRules.js'));
});

afterEach(() => {
    vi.restoreAllMocks();
    delete mocks.extensionApi;
    delete mocks.syncPluginHosts;
});

describe('buildImageCorsRules', () => {
    it('Builds scoped modifyHeaders rules for built-in services and enabled service plugins', () => {
        const configs = [
            {
                name: 'svcA',
                hosts: ['a.example', 'a.test'],
                imageHosts: ['img1.a.example'],
                imagesDomain: 'https://img2.a.example',
                imageServers: {
                    primary: { domain: 'https://img2.a.example' },
                    backup: { domain: 'https://img3.a.example' }
                }
            },
            { name: 'noHosts', imageHosts: ['img.example'] },
            { name: 'noImages', hosts: ['plain.example'] }
        ];
        const plugins = [
            {
                service: 'hlib',
                enabled: true,
                hosts: ['hentailib.me'],
                serviceConfig: {
                    imagesDomain: 'https://img3h.hentaicdn.org',
                    imageServers: {
                        compression: { domain: 'https://img3h.hentaicdn.org' },
                        avif: { domain: 'https://img2h.hentaicdn.org' }
                    }
                }
            },
            { service: 'disabled', enabled: false, hosts: ['off.example'], serviceConfig: { imagesDomain: 'https://cdn.off.example' } },
            { format: 'cbz', enabled: true, hosts: ['fmt.example'] },
            { service: 'noHostPlugin', enabled: true, serviceConfig: { imagesDomain: 'https://cdn.x.example' } },
            { service: 'noCdnPlugin', enabled: true, hosts: ['nocdn.example'], serviceConfig: {} },
            null
        ];

        const rules = buildImageCorsRules(configs, plugins);
        expect(rules).toEqual([
            {
                id: 2000,
                priority: 1,
                action: {
                    type: 'modifyHeaders',
                    responseHeaders: [{ header: 'Access-Control-Allow-Origin', operation: 'set', value: '*' }]
                },
                condition: {
                    requestDomains: ['img1.a.example', 'img2.a.example', 'img3.a.example'],
                    initiatorDomains: ['a.example', 'a.test'],
                    resourceTypes: ['xmlhttprequest', 'other']
                }
            },
            {
                id: 2001,
                priority: 1,
                action: {
                    type: 'modifyHeaders',
                    responseHeaders: [{ header: 'Access-Control-Allow-Origin', operation: 'set', value: '*' }]
                },
                condition: {
                    requestDomains: ['img3h.hentaicdn.org', 'img2h.hentaicdn.org'],
                    initiatorDomains: ['hentailib.me'],
                    resourceTypes: ['xmlhttprequest', 'other']
                }
            }
        ]);
    });

    it('Builds rules from the built-in service configs by default', () => {
        const rules = buildImageCorsRules();
        expect(rules.length).toBe(2);
        expect(rules[0].condition.initiatorDomains).toEqual(['mangalib.me', 'mangalib.org']);
        expect(rules[0].condition.requestDomains).toEqual(expect.arrayContaining(['img3.cdnlibs.org', 'img2.imglib.info']));
        expect(rules[1].condition.initiatorDomains).toEqual(['ranobelib.me']);
        expect(rules[1].condition.requestDomains).toEqual(expect.arrayContaining(['imglib.info', 'cover.imglib.info']));
    });

    it('Does not share host arrays with input configs', () => {
        const config = { name: 'a', hosts: ['a.example'], imageHosts: ['img.a.example'] };
        const [rule] = buildImageCorsRules([config]);
        rule.condition.initiatorDomains.push('other.example');
        expect(config.hosts).toEqual(['a.example']);
    });
});

describe('installImageCorsRules', () => {
    it('Replaces previously installed CORS rules in one update without touching ad block rules', async () => {
        const updateSessionRules = vi.fn().mockResolvedValue();
        mocks.extensionApi = {
            declarativeNetRequest: {
                getSessionRules: vi.fn().mockResolvedValue([{ id: 1000 }, { id: 2000 }, { id: 2005 }, { id: 3000 }]),
                updateSessionRules
            }
        };
        const plugins = [{
            service: 'hlib',
            enabled: true,
            hosts: ['hentailib.me'],
            serviceConfig: { imagesDomain: 'https://img2h.hentaicdn.org' }
        }];

        await installImageCorsRules(plugins);
        expect(updateSessionRules).toHaveBeenCalledTimes(1);
        const [{ removeRuleIds, addRules }] = updateSessionRules.mock.calls[0];
        expect(removeRuleIds).toEqual([2000, 2005]);
        expect(addRules).toEqual(buildImageCorsRules(undefined, plugins));
    });

    it('Reads enabled plugins via syncPluginHosts when plugins are not passed and tolerates storage errors', async () => {
        const updateSessionRules = vi.fn().mockResolvedValue();
        mocks.extensionApi = {
            declarativeNetRequest: {
                getSessionRules: vi.fn().mockResolvedValue([]),
                updateSessionRules
            }
        };
        const plugin = {
            service: 'hlib',
            enabled: true,
            hosts: ['hentailib.me'],
            serviceConfig: { imagesDomain: 'https://img2h.hentaicdn.org' }
        };
        mocks.syncPluginHosts = vi.fn().mockResolvedValueOnce([plugin]).mockRejectedValueOnce(new Error('storage fail'));

        await installImageCorsRules();
        expect(updateSessionRules.mock.calls[0][0].addRules).toEqual(buildImageCorsRules(undefined, [plugin]));

        await installImageCorsRules();
        expect(updateSessionRules.mock.calls[1][0].addRules).toEqual(buildImageCorsRules(undefined, []));
    });

    it('Warns and does nothing when session rules are not supported', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        mocks.extensionApi = { declarativeNetRequest: {} };
        await expect(installImageCorsRules()).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith('[ImageCorsRules] declarativeNetRequest session rules are not available');
    });

    it('Warns and does nothing without the extension api', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        mocks.extensionApi = null;
        await expect(installImageCorsRules()).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalled();
    });

    it('Warns instead of throwing when the update fails', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        mocks.extensionApi = {
            declarativeNetRequest: {
                getSessionRules: vi.fn().mockResolvedValue([]),
                updateSessionRules: vi.fn().mockRejectedValue(new Error('invalid rule'))
            }
        };
        await expect(installImageCorsRules()).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith('[ImageCorsRules] Failed to install image CORS rules:', 'invalid rule');
    });
});
