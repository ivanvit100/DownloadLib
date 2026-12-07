import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({}));

vi.mock('../../../core/BrowserApi.js', async () =>
    (await import('../../helpers/ModuleMock.js')).mockExports(mocks, 'extensionApi'));
vi.mock('../../../core/TabNetwork.js', async () =>
    (await import('../../helpers/ModuleMock.js')).mockExports(mocks, 'requestViaTab', 'fetchViaTab', 'NoServiceTabError'));
vi.mock('../../../core/ImageCompressor.js', async () =>
    (await import('../../helpers/ModuleMock.js')).mockExports(mocks, 'ImageCompressor'));
vi.mock('../../../services/ranobelib/config.js', async () =>
    (await import('../../helpers/ModuleMock.js')).mockExports(mocks, 'ranobelibConfig'));

let RanobeLibService;

beforeEach(async () => {
    vi.resetModules();
    mocks.extensionApi = {
        get runtime() {
            if (global.browser && global.browser.runtime) return global.browser.runtime;
            if (global.chrome && global.chrome.runtime) return global.chrome.runtime;
            return undefined;
        }
    };
    mocks.NoServiceTabError = class NoServiceTabError extends Error {};
    mocks.ImageCompressor = { compress: vi.fn(async (base64, contentType) => ({ base64, contentType })) };

    mocks.ranobelibConfig = {
        name: 'RanobeLib',
        baseUrl: 'https://ranobelib.me',
        siteUrl: 'https://ranobelib.me',
        hosts: ['ranobelib.me'],
        headers: { 'X-Test': '1' },
        fields: ['id', 'title']
    };
    ({ RanobeLibService } = await import('../../../services/ranobelib/RanobeLibService.js'));
});

afterEach(() => {
    delete mocks.extensionApi;
    delete global.browser;
    delete global.chrome;
    delete global.fetch;
    delete mocks.requestViaTab;
});

describe('RanobeLibService', () => {
    it('Constructs and logs', () => {
        const logSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
        const svc = new RanobeLibService();
        expect(svc.name).toBe('RanobeLib');
        expect(svc.baseUrl).toBe('https://ranobelib.me');
        expect(logSpy).toHaveBeenCalledWith('[RanobeLibService] Instance created');
        logSpy.mockRestore();
    });

    it('Matches returns true for ranobelib.me url', () => {
        expect(RanobeLibService.matches('https://ranobelib.me/book')).toBe(true);
        expect(RanobeLibService.matches('https://www.ranobelib.me/')).toBe(true);
    });

    it('Matches returns false for other urls or invalid', () => {
        expect(RanobeLibService.matches('https://example.com')).toBe(false);
        expect(RanobeLibService.matches('not a url')).toBe(false);
    });

    it('Fetch manga metadata returns parsed result', async () => {
        const svc = new RanobeLibService();
        const fakeJson = { data: { id: 123, title: 'Test' } };
        mocks.requestViaTab = vi.fn().mockResolvedValue({ ok: true, text: JSON.stringify(fakeJson) });
        const result = await svc.fetchMangaMetadata('slug');
        expect(result).toEqual(fakeJson);
        delete mocks.requestViaTab;
    });

    it('Fetch manga metadata throws on error response', async () => {
        const svc = new RanobeLibService();
        mocks.requestViaTab = vi.fn().mockResolvedValue({ ok: false, status: 400, text: 'fail' });
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        await expect(svc.fetchMangaMetadata('slug')).rejects.toThrow('Ошибка API (метаданные тайтла): HTTP 400');
        expect(errorSpy).toHaveBeenCalledWith('[RanobeLib] Error response:', 'fail');
        errorSpy.mockRestore();
        delete mocks.requestViaTab;
    });

    it('Fetch manga metadata retries fallback url on 403', async () => {
        const svc = new RanobeLibService();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

        mocks.requestViaTab = vi.fn()
            .mockResolvedValueOnce({ ok: false, status: 403, text: 'forbidden' })
            .mockResolvedValueOnce({ ok: true, text: JSON.stringify({ data: { id: 77 } }) });

        const result = await svc.fetchMangaMetadata('slug');

        expect(result).toEqual({ data: { id: 77 } });
        expect(mocks.requestViaTab).toHaveBeenCalledTimes(2);
        expect(mocks.requestViaTab.mock.calls[0][0]).toContain('fields[]=id');
        expect(mocks.requestViaTab.mock.calls[1][0]).toBe('https://ranobelib.me/api/manga/slug');
        expect(warnSpy).toHaveBeenCalledWith('[RanobeLib] Metadata endpoint rejected (403), retrying with fallback URL');

        warnSpy.mockRestore();
        delete mocks.requestViaTab;
    });

    it('Fetch manga metadata uses base url without fields when fields are empty', async () => {
        mocks.ranobelibConfig.fields = [];
        const svc = new RanobeLibService();
        mocks.requestViaTab = vi.fn().mockResolvedValue({ ok: true, text: JSON.stringify({ id: 123 }) });
        const result = await svc.fetchMangaMetadata('slug');

        expect(result).toEqual({ id: 123 });
        expect(mocks.requestViaTab).toHaveBeenCalledTimes(1);
        expect(mocks.requestViaTab.mock.calls[0][0]).toBe('https://ranobelib.me/api/manga/slug');

        delete mocks.requestViaTab;
    });

    it('Fetch chapters list returns parsed result', async () => {
        const svc = new RanobeLibService();
        const fakeJson = [{ id: 1 }];
        mocks.requestViaTab = vi.fn().mockResolvedValue({ ok: true, text: JSON.stringify(fakeJson) });
        const result = await svc.fetchChaptersList('slug');
        expect(result).toEqual(fakeJson);
        delete mocks.requestViaTab;
    });

    it('Fetch chapters list throws on error response', async () => {
        const svc = new RanobeLibService();
        mocks.requestViaTab = vi.fn().mockResolvedValue({ ok: false, status: 400, text: 'fail' });
        await expect(svc.fetchChaptersList('slug')).rejects.toThrow('Ошибка API (список глав): HTTP 400');
        delete mocks.requestViaTab;
    });

    it('Fetch chapter returns parsed result', async () => {
        const svc = new RanobeLibService();
        const fakeJson = { id: 1, pages: [] };
        mocks.requestViaTab = vi.fn().mockResolvedValue({ ok: true, text: JSON.stringify(fakeJson) });
        const result = await svc.fetchChapter('slug', 2, 3);
        expect(result).toEqual(fakeJson);
        delete mocks.requestViaTab;
    });

    it('Fetch chapter throws on error response', async () => {
        const svc = new RanobeLibService();
        mocks.requestViaTab = vi.fn().mockResolvedValue({ ok: false, status: 400, text: 'fail' });
        await expect(svc.fetchChapter('slug', 1, 1)).rejects.toThrow('Ошибка API (глава): HTTP 400');
        delete mocks.requestViaTab;
    });

    it('Extract text parses text and image blocks', () => {
        const svc = new RanobeLibService();
        const content = [
            { type: 'paragraph', content: [{ type: 'text', text: 'abc' }] },
            { type: 'image', attrs: { images: [{ image: 'img1.png' }] } },
            { type: 'horizontalRule' }
        ];
        const result = svc.extractText(content);
        expect(result).toEqual([
            { type: 'text', text: 'abc' },
            { type: 'image', src: 'img1.png' },
            { type: 'text', text: '\n---\n' }
        ]);
    });

    it('Extract text handles stringified JSON', () => {
        const svc = new RanobeLibService();
        const content = JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text: 'abc' }] }]);
        const result = svc.extractText(content);
        expect(result).toEqual([{ type: 'text', text: 'abc' }]);
    });

    it('Extract text returns text node for plain string', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText('plain text');
        expect(result).toEqual([{ type: 'text', text: 'plain text' }]);
    });

    it('Extract text parses img src from non-JSON HTML string', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText('before <img src="http://example.com/img.png"> after');
        expect(result).toContainEqual({ type: 'image', src: 'http://example.com/img.png' });
        expect(result).toContainEqual({ type: 'text', text: 'before' });
    });

    it('Extract text returns empty array for invalid', () => {
        const svc = new RanobeLibService();
        expect(svc.extractText(null)).toEqual([]);
        expect(svc.extractText({})).toEqual([]);
    });

    it('Process chapter content returns text blocks as is', async () => {
        const svc = new RanobeLibService();
        const extracted = [{ type: 'text', text: 'abc' }];
        const result = await svc.processChapterContent(extracted, {});
        expect(result).toEqual([{ type: 'text', text: 'abc' }]);
    });

    it('Process chapter content tries all extensions and pushes image', async () => {
        const svc = new RanobeLibService();
        const extracted = [{ type: 'image', src: 'img123.jpg' }];

        const chapterMeta = { id: 2, manga_id: 1 };
        global.browser = { runtime: { sendMessage: vi.fn() } };
        mocks.fetchViaTab = vi.fn().mockResolvedValue({ ok: true, base64: 'data', contentType: 'image/png' });
        const result = await svc.processChapterContent(extracted, {}, { chapterMeta });
        expect(result).toEqual([
            { type: 'image', data: { base64: 'data', contentType: 'image/png' } }
        ]);
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('Process chapter content loads images in parallel and keeps their order', async () => {
        const svc = new RanobeLibService();
        const extracted = [
            { type: 'image', src: 'a.jpg' }, { type: 'text', text: 'mid' },
            { type: 'image', src: 'b.jpg' }, { type: 'image', src: 'c.jpg' }
        ];
        global.browser = { runtime: { sendMessage: vi.fn() } };
        const pending = {};
        mocks.fetchViaTab = vi.fn(url => new Promise(resolve => { pending[url.split('/').pop()] = resolve; }));

        const processing = svc.processChapterContent(extracted, {}, { chapterMeta: { id: 2, manga_id: 1 } });
        await vi.waitFor(() => expect(mocks.fetchViaTab).toHaveBeenCalledTimes(3));
        pending['c.jpg']({ ok: true, base64: 'C', contentType: 'image/png' });
        pending['b.jpg']({ ok: true, base64: 'B', contentType: 'image/png' });
        pending['a.jpg']({ ok: true, base64: 'A', contentType: 'image/png' });

        const result = await processing;
        expect(result.map(b => b.text || b.data.base64)).toEqual(['A', 'mid', 'B', 'C']);
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('Process chapter content loads images through loadImageOrDefer', async () => {
        const svc = new RanobeLibService();
        const extracted = [{ type: 'text', text: 'abc' }, { type: 'image', src: 'a.jpg' }, { type: 'image', src: 'b.jpg' }];
        global.browser = { runtime: { sendMessage: vi.fn() } };
        mocks.fetchViaTab = vi.fn().mockResolvedValue({ ok: true, base64: 'data', contentType: 'image/png' });
        const placeholder = { type: 'text', text: 'pending 2' };
        let deferredLoad;
        svc.attach({
            checkpoint: async () => {},
            loadImageOrDefer: vi.fn(async (label, load) => {
                if (label !== 2) return load();
                deferredLoad = load;
                return [placeholder];
            })
        });

        const result = await svc.processChapterContent(extracted, {}, { chapterMeta: { id: 2, manga_id: 1 } });
        expect(result).toEqual([
            { type: 'text', text: 'abc' },
            { type: 'image', data: { base64: 'data', contentType: 'image/png' } },
            placeholder
        ]);
        expect(await deferredLoad()).toEqual([{ type: 'image', data: { base64: 'data', contentType: 'image/png' } }]);

        mocks.fetchViaTab.mockResolvedValue({ ok: false });
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(await deferredLoad()).toBeNull();
        errorSpy.mockRestore();
        warnSpy.mockRestore();
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('Process chapter content rethrows NoServiceTabError from image loading', async () => {
        const svc = new RanobeLibService();
        class NoServiceTabError extends Error {}
        mocks.NoServiceTabError = NoServiceTabError;
        global.browser = { runtime: { sendMessage: vi.fn() } };
        mocks.fetchViaTab = vi.fn().mockRejectedValue(new NoServiceTabError('no tab'));
        await expect(svc.processChapterContent([{ type: 'image', src: 'img.jpg' }], {}, { chapterMeta: { id: 2, manga_id: 1 } }))
            .rejects.toBeInstanceOf(NoServiceTabError);
        delete mocks.NoServiceTabError;
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('Process chapter content stops when the download is stopped', async () => {
        const svc = new RanobeLibService();
        const aborted = Object.assign(new Error('Download aborted'), { aborted: true });
        svc.attach({ checkpoint: vi.fn().mockRejectedValue(aborted), loadImageOrDefer: (label, load) => load() });
        mocks.fetchViaTab = vi.fn();
        await expect(svc.processChapterContent([{ type: 'image', src: 'img.jpg' }], {}, { chapterMeta: { id: 2, manga_id: 1 } }))
            .rejects.toBe(aborted);
        expect(mocks.fetchViaTab).not.toHaveBeenCalled();
        delete mocks.fetchViaTab;
    });

    it('Process chapter content logs error if all image loads fail', async () => {
        const svc = new RanobeLibService();
        const extracted = [{ type: 'image', src: 'img123.jpg' }];

        global.browser = { runtime: { sendMessage: vi.fn() } };
        mocks.fetchViaTab = vi.fn().mockRejectedValue(new Error('fail'));
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const result = await svc.processChapterContent(extracted, {}, { chapterMeta: { id: 2, manga_id: 1 } });
        expect(errorSpy).toHaveBeenCalledWith('[RanobeLibService] Failed to load image:', 'img123.jpg');
        expect(result).toEqual([]);
        errorSpy.mockRestore();
        warnSpy.mockRestore();
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it("Sets volume = '1' when volume is undefined", async () => {
        const svc = new RanobeLibService();
        mocks.requestViaTab = vi.fn().mockResolvedValue({ ok: true, text: JSON.stringify({ id: 1, pages: [] }) });

        await svc.fetchChapter('slug', 2);
        const calledUrl = mocks.requestViaTab.mock.calls[0][0];
        expect(calledUrl).toMatch(/volume=1/);

        delete mocks.requestViaTab;
    });

    it("Sets number = '1' and volume = '1' when both are undefined", async () => {
        const svc = new RanobeLibService();
        mocks.requestViaTab = vi.fn().mockResolvedValue({ ok: true, text: JSON.stringify({ id: 1, pages: [] }) });

        await svc.fetchChapter('slug');
        const calledUrl = mocks.requestViaTab.mock.calls[0][0];
        expect(calledUrl).toMatch(/number=1/);
        expect(calledUrl).toMatch(/volume=1/);

        delete mocks.requestViaTab;
    });

    it('Extract text returns [] for non-array', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText({ type: 'doc', content: {} });

        expect(Array.isArray({})).toBe(false);
        expect(result).toEqual([]);
    });

    it('Extract text triggers content = content.content', () => {
        const svc = new RanobeLibService();
        const innerArray = [
            { type: 'paragraph', content: [{ type: 'text', text: 'abc' }] }
        ];
        const result = svc.extractText({ type: 'doc', content: innerArray });

        expect(result).toEqual([{ type: 'text', text: 'abc' }]);
    });

    it("Extract text for cycle trigger", () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([null]);
        expect(result).toEqual([]);
    });

    it("Extract text returns empty string for null child", () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'paragraph', content: [null] }
        ]);
        expect(result).toEqual([]);
    });

    it("Extract text returns node for string node", () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'paragraph', content: ['hello world'] }
        ]);
        expect(result).toEqual([{ type: 'text', text: 'hello world' }]);
    });

    it("Extract text returns empty string image", () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'paragraph', content: [{ type: 'image' }] }
        ]);
        expect(result).toEqual([]);
    });

    it("Extract text returns empty string for object without content", () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'paragraph', content: [{ foo: 'bar' }] }
        ]);
        expect(result).toEqual([]);
    });

    it("Extract text checks for image in paragraph", () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            {
                type: 'paragraph',
                content: [
                    {
                        type: 'image',
                        attrs: {
                            images: [
                                { image: 'img1.png' },
                                { image: 'img2.png' }
                            ]
                        }
                    }
                ]
            }
        ]);
        expect(result).toEqual([
            { type: 'image', src: 'img1.png' },
            { type: 'image', src: 'img2.png' }
        ]);
    });

    it("Extract text missing image attribute", () => {
        const svc = new RanobeLibService();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        svc.extractText([
            {
                type: 'paragraph',
                content: [
                    {
                        type: 'image',
                        attrs: {
                            images: [
                                { notImage: 'nope' }
                            ]
                        }
                    }
                ]
            }
        ]);
        expect(warnSpy).toHaveBeenCalledWith(
            '[RanobeLibService] Image node missing image attribute:',
            { notImage: 'nope' }
        );
        warnSpy.mockRestore();
    });

    it("Extract textwarn for unexpected paragraph content", () => {
        const svc = new RanobeLibService();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        svc.extractText([
            {
                type: 'paragraph',
                content: 123
            }
        ]);
        expect(warnSpy).toHaveBeenCalledWith(
            '[RanobeLibService] Unexpected paragraph content:',
            { type: 'paragraph', content: 123 }
        );
        warnSpy.mockRestore();
    });

    it("Extract text warn for image node missing image attribute", () => {
        const svc = new RanobeLibService();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        svc.extractText([
            {
                type: 'image',
                attrs: {
                    images: [
                        { notImage: 'nope' }
                    ]
                }
            }
        ]);
        expect(warnSpy).toHaveBeenCalledWith(
            '[RanobeLibService] Image node missing image attribute:',
            { notImage: 'nope' }
        );
        warnSpy.mockRestore();
    });

    it("Extract text warn for unknown content node type", () => {
        const svc = new RanobeLibService();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        svc.extractText([
            { type: 'foobar', foo: 123 }
        ]);
        expect(warnSpy).toHaveBeenCalledWith(
            '[RanobeLibService] Unknown content node type:',
            { type: 'foobar', foo: 123 }
        );
        warnSpy.mockRestore();
    });

    it("Process chapter content warn for empty text block", async () => {
        const svc = new RanobeLibService();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await svc.processChapterContent([{ type: 'text', text: '   ' }], {});
        expect(warnSpy).toHaveBeenCalledWith('[RanobeLibService] Skipping empty text block');
        warnSpy.mockRestore();
    });

    it("Process chapter content warn for unknown block type", async () => {
        const svc = new RanobeLibService();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await svc.processChapterContent([{ type: 'foobar', foo: 123 }], {});
        expect(warnSpy).toHaveBeenCalledWith(
            '[RanobeLibService] Unknown block type:',
            { type: 'foobar', foo: 123 }
        );
        warnSpy.mockRestore();
    });

    it("Process chapter content warn for no response", async () => {
        const svc = new RanobeLibService();
        global.browser = { runtime: { sendMessage: vi.fn() } };
        mocks.fetchViaTab = vi.fn().mockResolvedValue({ ok: false, error: 'fail' });
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await svc.processChapterContent([{ type: 'image', src: 'img123' }], {}, { chapterMeta: { id: 1, manga_id: 2 } });
        expect(warnSpy).toHaveBeenCalledWith(
            expect.stringContaining('[RanobeLibService] Failed to fetch'),
            'fail'
        );
        warnSpy.mockRestore();
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it("Process chapter content uses default content type if not provided", async () => {
        const svc = new RanobeLibService();
        global.browser = { runtime: { sendMessage: vi.fn() } };
        mocks.fetchViaTab = vi.fn().mockResolvedValue({ ok: true, base64: 'somebase64' });
        const result = await svc.processChapterContent(
            [{ type: 'image', src: 'img123.jpg' }],
            {},
            { chapterMeta: { id: 1, manga_id: 2 } }
        );
        expect(result).toEqual([
            {
                type: 'image',
                data: { base64: 'somebase64', contentType: 'image/png' }
            }
        ]);
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('Fetch manga metadata reports an empty response as a parse error', async () => {
        const svc = new RanobeLibService();
        mocks.requestViaTab = vi.fn().mockResolvedValue({ ok: true, status: 200, text: '' });
        await expect(svc.fetchMangaMetadata('slug')).rejects.toThrow('Ошибка разбора ответа API (метаданные тайтла)');
        delete mocks.requestViaTab;
    });

    it('Fetch chapters list reports an empty response as a parse error', async () => {
        const svc = new RanobeLibService();
        mocks.requestViaTab = vi.fn().mockResolvedValue({ ok: true, status: 200, text: '' });
        await expect(svc.fetchChaptersList('slug')).rejects.toThrow('Ошибка разбора ответа API (список глав)');
        delete mocks.requestViaTab;
    });

    it('Fetch chapter reports an empty response as a parse error', async () => {
        const svc = new RanobeLibService();
        mocks.requestViaTab = vi.fn().mockResolvedValue({ ok: true, status: 200, text: '' });
        await expect(svc.fetchChapter('slug', 1, 1)).rejects.toThrow('Ошибка разбора ответа API (глава)');
        delete mocks.requestViaTab;
    });

    it('Fetch chapter sets number to 1 when number is null', async () => {
        const svc = new RanobeLibService();
        mocks.requestViaTab = vi.fn().mockResolvedValue({ ok: true, text: JSON.stringify({ id: 1 }) });
        await svc.fetchChapter('slug', null, '2');
        const calledUrl = mocks.requestViaTab.mock.calls[0][0];
        expect(calledUrl).toMatch(/number=1/);
        delete mocks.requestViaTab;
    });

    it('Strip html returns empty string for falsy input', () => {
        const svc = new RanobeLibService();
        expect(svc.stripHtml('')).toBe('');
        expect(svc.stripHtml(null)).toBe('');
        expect(svc.stripHtml(undefined)).toBe('');
    });

    it('Strip html replaces html entities and tags', () => {
        const svc = new RanobeLibService();
        expect(svc.stripHtml('<b>hello</b>&amp;&lt;&gt;&quot;&#039;&nbsp;<br/><p>x</p>')).toBe('hello&<>"\' \nx');
    });

    it('Strip html collapses triple newlines', () => {
        const svc = new RanobeLibService();
        expect(svc.stripHtml('a\n\n\n\nb')).toBe('a\n\nb');
    });

    it('Strip html decodes &amp; last, so escaped entities stay text', () => {
        const svc = new RanobeLibService();
        expect(svc.stripHtml('a &amp;lt;b&amp;gt; &AMP;quot;')).toBe('a &lt;b&gt; &quot;');
    });

    it('_nodeToHtml escapes quotes too', () => {
        const svc = new RanobeLibService();
        expect(svc._nodeToHtml({ type: 'text', text: `"q" 'a'` })).toBe('&quot;q&quot; &#39;a&#39;');
    });

    it('Extract text returns empty array when parsed string is non-array non-doc object', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText(JSON.stringify({ foo: 'bar' }));
        expect(result).toEqual([]);
    });

    it('Extract text returns empty array when string strips to empty', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText('   ');
        expect(result).toEqual([]);
    });

    it('Extract text handles hardBreak node in extractTextFromNode', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'paragraph', content: [{ type: 'hardBreak' }, { type: 'text', text: 'after' }] }
        ]);
        expect(result).toEqual([{ type: 'text', text: '\nafter' }]);
    });

    it('Extract text handles node with nested content array in extractTextFromNode', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'paragraph', content: [{ type: 'strong', content: [{ type: 'text', text: 'bold' }] }] }
        ]);
        expect(result).toEqual([{ type: 'text', text: 'bold', html: '<strong>bold</strong>' }]);
    });

    it('Extract text returns empty string for node with no content array in extractTextFromNode', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'paragraph', content: [{ type: 'unknown_leaf' }] }
        ]);
        expect(result).toEqual([]);
    });

    it('Extract text skips paragraph when image has no attrs', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'paragraph', content: [{ type: 'image' }] }
        ]);
        expect(result).toEqual([]);
    });

    it('Extract text skips paragraph when image attrs.images is not an array', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'paragraph', content: [{ type: 'image', attrs: { images: null } }] }
        ]);
        expect(result).toEqual([]);
    });

    it('Extract text does not push paragraph text when it is empty', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'paragraph', content: [{ type: 'text', text: '   ' }] }
        ]);
        expect(result).toEqual([]);
    });

    it('Extract text does not push paragraph string content when stripped is empty', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'paragraph', content: '<br/>' }
        ]);
        expect(result).toEqual([]);
    });

    it('Extract text unexpected paragraph: does not push text when extractTextFromNode returns empty', () => {
        const svc = new RanobeLibService();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const result = svc.extractText([
            { type: 'paragraph', content: 123 }
        ]);
        expect(result).toEqual([]);
        warnSpy.mockRestore();
    });

    it('Extract text skips top-level image item when attrs is missing', () => {
        const svc = new RanobeLibService();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        svc.extractText([{ type: 'image' }]);
        expect(warnSpy).toHaveBeenCalledWith(
            '[RanobeLibService] Unknown content node type:',
            { type: 'image' }
        );
        warnSpy.mockRestore();
    });

    it('Extract text skips top-level image item when attrs.images is not an array', () => {
        const svc = new RanobeLibService();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        svc.extractText([{ type: 'image', attrs: { images: 'nope' } }]);
        expect(warnSpy).toHaveBeenCalledWith(
            '[RanobeLibService] Unknown content node type:',
            { type: 'image', attrs: { images: 'nope' } }
        );
        warnSpy.mockRestore();
    });

    it('Extract text handles heading node', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'heading', content: [{ type: 'text', text: 'Title' }] }
        ]);
        expect(result).toEqual([{ type: 'text', text: 'Title' }]);
    });

    it('Extract text skips heading when text is empty', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'heading', content: [] }
        ]);
        expect(result).toEqual([]);
    });

    it('Extract text handles blockquote node', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'blockquote', content: [{ type: 'text', text: 'quote' }] }
        ]);
        expect(result).toEqual([{ type: 'text', text: 'quote' }]);
    });

    it('Extract text handles bulletList node', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'bulletList', content: [{ type: 'text', text: 'item' }] }
        ]);
        expect(result).toEqual([{ type: 'text', text: 'item' }]);
    });

    it('Extract text handles orderedList node', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'orderedList', content: [{ type: 'text', text: 'item' }] }
        ]);
        expect(result).toEqual([{ type: 'text', text: 'item' }]);
    });

    it('Extract text handles listItem node', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'listItem', content: [{ type: 'text', text: 'li' }] }
        ]);
        expect(result).toEqual([{ type: 'text', text: 'li' }]);
    });

    it('Process chapter content uses opts.mangaId over chapterMeta.manga_id', async () => {
        const svc = new RanobeLibService();
        global.browser = { runtime: { sendMessage: vi.fn() } };
        mocks.fetchViaTab = vi.fn().mockResolvedValue({ ok: true, base64: 'b64', contentType: 'image/jpeg' });
        await svc.processChapterContent(
            [{ type: 'image', src: 'img.jpg' }],
            {},
            { chapterMeta: { id: 5, manga_id: 1 }, mangaId: 99 }
        );
        const calledUrl = mocks.fetchViaTab.mock.calls[0][0];
        expect(calledUrl).toContain('/ranobe/99/');
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('Process chapter content warns for image block with falsy src', async () => {
        const svc = new RanobeLibService();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await svc.processChapterContent([{ type: 'image', src: '' }], {});
        expect(warnSpy).toHaveBeenCalledWith(
            '[RanobeLibService] Unknown block type:',
            { type: 'image', src: '' }
        );
        warnSpy.mockRestore();
    });

    it('Process chapter content succeeds on fallback extension after first fails', async () => {
        const svc = new RanobeLibService();

        let callCount = 0;
        global.browser = { runtime: { sendMessage: vi.fn() } };
        mocks.fetchViaTab = vi.fn().mockImplementation(async () => {
            callCount++;
            if (callCount === 1) return { ok: false, error: 'not found' };
            return { ok: true, base64: 'fb64', contentType: 'image/jpeg' };
        });
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const result = await svc.processChapterContent(
            [{ type: 'image', src: 'img.jpg' }],
            {},
            { chapterMeta: { id: 2, manga_id: 1 } }
        );
        expect(result).toEqual([{ type: 'image', data: { base64: 'fb64', contentType: 'image/jpeg' } }]);
        warnSpy.mockRestore();
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('Process chapter content uses jpg as default extension when src has no recognized ext', async () => {
        const svc = new RanobeLibService();

        global.browser = { runtime: { sendMessage: vi.fn() } };
        mocks.fetchViaTab = vi.fn().mockResolvedValue({ ok: true, base64: 'b', contentType: 'image/png' });
        await svc.processChapterContent(
            [{ type: 'image', src: 'someimage' }],
            {},
            { chapterMeta: { id: 3, manga_id: 1 } }
        );
        const calledUrl = mocks.fetchViaTab.mock.calls[0][0];
        expect(calledUrl).toMatch(/\.jpg$/);
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('Extract text pushes text when paragraph content is a non-empty string', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([
            { type: 'paragraph', content: 'hello world' }
        ]);
        expect(result).toEqual([{ type: 'text', text: 'hello world' }]);
    });

    it('Process chapter content skips attachments without name or extension', async () => {
        const svc = new RanobeLibService();
        global.browser = { runtime: { sendMessage: vi.fn() } };
        mocks.fetchViaTab = vi.fn().mockResolvedValue({ ok: true, base64: 'data' });
        const result = await svc.processChapterContent(
            [{ type: 'text', text: 'hello' }],
            {},
            {
                chapterMeta: {
                    id: 1, manga_id: 2,
                    attachments: [
                        { name: 'valid-uuid', extension: 'png' },
                        { name: null, extension: 'jpg' },
                        { name: 'key', extension: null }
                    ]
                }
            }
        );
        expect(result).toEqual([{ type: 'text', text: 'hello' }]);
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('Process chapter content uses attachmentMap extension for plain UUID image src', async () => {
        const svc = new RanobeLibService();
        global.browser = { runtime: { sendMessage: vi.fn() } };
        const fetchViaTabMock = vi.fn().mockResolvedValue({ ok: true, base64: 'imgdata' });
        mocks.fetchViaTab = fetchViaTabMock;
        const uuid = 'some-plain-uuid';
        await svc.processChapterContent(
            [{ type: 'image', src: uuid }],
            {},
            {
                chapterMeta: {
                    id: 99, manga_id: 42,
                    attachments: [{ name: uuid, extension: 'webp' }]
                }
            }
        );
        const calledUrl = fetchViaTabMock.mock.calls[0][0];
        expect(calledUrl).toMatch(/\.webp$/);
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('Process chapter content builds absolute URL for absolute path image src', async () => {
        const svc = new RanobeLibService();
        global.browser = { runtime: { sendMessage: vi.fn() } };
        const fetchViaTabMock = vi.fn().mockResolvedValue({ ok: true, base64: 'imgdata' });
        mocks.fetchViaTab = fetchViaTabMock;
        await svc.processChapterContent(
            [{ type: 'image', src: '/uploads/image.jpg' }],
            {},
            { chapterMeta: { id: 1, manga_id: 2 } }
        );
        const calledUrl = fetchViaTabMock.mock.calls[0][0];
        expect(calledUrl).toMatch(/^https:\/\/ranobelib\.me\//);
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('Process chapter content builds URL directly for full URL image src', async () => {
        const svc = new RanobeLibService();
        global.browser = { runtime: { sendMessage: vi.fn() } };
        const fetchViaTabMock = vi.fn().mockResolvedValue({ ok: true, base64: 'imgdata' });
        mocks.fetchViaTab = fetchViaTabMock;
        await svc.processChapterContent(
            [{ type: 'image', src: 'https://cdn.example.com/uploads/image.jpg' }],
            {},
            { chapterMeta: { id: 1, manga_id: 2 } }
        );
        const calledUrl = fetchViaTabMock.mock.calls[0][0];
        expect(calledUrl).toMatch(/^https:\/\/cdn\.example\.com\//);
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('Process chapter content requests the original .gif URL for a gif image src', async () => {
        const svc = new RanobeLibService();
        global.browser = { runtime: { sendMessage: vi.fn() } };
        const fetchViaTabMock = vi.fn().mockResolvedValue({ ok: true, base64: 'imgdata' });
        mocks.fetchViaTab = fetchViaTabMock;
        await svc.processChapterContent(
            [{ type: 'image', src: 'giphy_GyWH.gif' }],
            {},
            { chapterMeta: { id: 1987037, manga_id: 2 } }
        );
        const calledUrl = fetchViaTabMock.mock.calls[0][0];
        expect(calledUrl).toBe('https://ranobelib.me/uploads/ranobe/2/chapters/1987037/giphy_GyWH.gif');
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('_processImageBlock uses default compressOpts when called without 5th argument', async () => {
        const svc = new RanobeLibService();
        global.browser = { runtime: { sendMessage: vi.fn() } };
        mocks.fetchViaTab = vi.fn().mockResolvedValue({ ok: true, base64: 'imgdata', contentType: 'image/jpeg' });
        const result = await svc._processImageBlock({ src: 'img.jpg' }, {}, 1, 2);
        expect(result).toEqual({ type: 'image', data: { base64: 'imgdata', contentType: 'image/jpeg' } });
        delete global.browser;
        delete mocks.fetchViaTab;
    });

    it('_processImageBlock re-throws NoServiceTabError instead of trying other extensions', async () => {
        const svc = new RanobeLibService();
        global.browser = { runtime: { sendMessage: vi.fn() } };
        class NoServiceTabError extends Error {}
        mocks.NoServiceTabError = NoServiceTabError;
        mocks.fetchViaTab = vi.fn().mockRejectedValue(new NoServiceTabError('no tab'));
        await expect(svc._processImageBlock({ src: 'img.jpg' }, {}, 1, 2)).rejects.toBeInstanceOf(NoServiceTabError);
        expect(mocks.fetchViaTab).toHaveBeenCalledTimes(1);
        delete global.browser;
        delete mocks.fetchViaTab;
        delete mocks.NoServiceTabError;
    });

    it('_processImageBlock compresses image through ImageCompressor', async () => {
        const svc = new RanobeLibService();
        global.browser = { runtime: { sendMessage: vi.fn() } };
        mocks.fetchViaTab = vi.fn().mockResolvedValue({ ok: true, base64: 'raw', contentType: 'image/jpeg' });
        const compress = vi.fn().mockResolvedValue({ base64: 'compressed', contentType: 'image/jpeg' });
        mocks.ImageCompressor = { compress };
        const result = await svc.processChapterContent(
            [{ type: 'image', src: 'img.jpg' }],
            {},
            { chapterMeta: { id: 1, manga_id: 2 } }
        );
        expect(compress).toHaveBeenCalled();
        expect(result).toEqual([{ type: 'image', data: { base64: 'compressed', contentType: 'image/jpeg' } }]);
        delete global.browser;
        delete mocks.fetchViaTab;
        delete mocks.ImageCompressor;
    });

    it('_processImageBlock skips ImageCompressor when skipCompression is true and imageFit is absent', async () => {
        const svc = new RanobeLibService();
        global.browser = { runtime: { sendMessage: vi.fn() } };
        mocks.fetchViaTab = vi.fn().mockResolvedValue({ ok: true, base64: 'raw', contentType: 'image/png' });
        const compress = vi.fn().mockResolvedValue({ base64: 'compressed', contentType: 'image/jpeg' });
        mocks.ImageCompressor = { compress };

        const rawResult = await svc.processChapterContent(
            [{ type: 'image', src: 'img.png' }],
            {},
            { chapterMeta: { id: 1, manga_id: 2 }, skipCompression: true }
        );
        expect(compress).not.toHaveBeenCalled();
        expect(rawResult).toEqual([{ type: 'image', data: { base64: 'raw', contentType: 'image/png' } }]);

        const fitResult = await svc.processChapterContent(
            [{ type: 'image', src: 'img.png' }],
            {},
            {
                chapterMeta: { id: 1, manga_id: 2 },
                skipCompression: true,
                imageFit: { maxWidth: 560, maxHeight: 740 },
                grayscale: true,
                clampLevels: true,
                autoCrop: true
            }
        );
        expect(compress).toHaveBeenCalledTimes(1);
        expect(compress).toHaveBeenCalledWith('raw', 'image/png', expect.objectContaining({
            maxWidth: 560, maxHeight: 740, grayscale: true, clampLevels: true, autoCrop: true
        }));
        expect(fitResult).toEqual([{ type: 'image', data: { base64: 'compressed', contentType: 'image/jpeg' } }]);

        delete global.browser;
        delete mocks.fetchViaTab;
        delete mocks.ImageCompressor;
    });

    describe('_nodeToHtml', () => {
        let svc;
        beforeEach(() => { svc = new RanobeLibService(); });

        it('returns empty string for null node', () => {
            expect(svc._nodeToHtml(null)).toBe('');
        });

        it('escapes a plain string node', () => {
            expect(svc._nodeToHtml('a <b> & string')).toBe('a &lt;b&gt; &amp; string');
        });

        it('returns empty string for text node with no text property', () => {
            expect(svc._nodeToHtml({ type: 'text' })).toBe('');
        });

        it('wraps text in mark tag and ignores unknown mark type', () => {
            const node = { type: 'text', text: 'X', marks: [{ type: 'strong' }, { type: 'link' }] };
            expect(svc._nodeToHtml(node)).toBe('<strong>X</strong>');
        });

        it('returns <br/> for hardBreak node', () => {
            expect(svc._nodeToHtml({ type: 'hardBreak' })).toBe('<br/>');
        });

        it('wraps content in tag when node type is a formatting type', () => {
            const result = svc._nodeToHtml({ type: 'strong', content: [{ type: 'text', text: 'Bold' }] });
            expect(result).toBe('<strong>Bold</strong>');
        });

        it('returns inner content without wrapping tag when node type is not a formatting type', () => {
            const result = svc._nodeToHtml({ type: 'paragraph', content: [{ type: 'text', text: 'X' }] });
            expect(result).toBe('X');
        });

        it('returns empty string for unknown node type without content array', () => {
            expect(svc._nodeToHtml({ type: 'unknown_type' })).toBe('');
        });
    });

    describe('_sanitizeInlineHtml', () => {
        let svc;
        beforeEach(() => { svc = new RanobeLibService(); });

        it('returns empty string for falsy input', () => {
            expect(svc._sanitizeInlineHtml('')).toBe('');
            expect(svc._sanitizeInlineHtml(null)).toBe('');
        });

        it('removes scripts/styles, converts and strips all inline tags, preserves paragraph breaks as br', () => {
            const input = '<script>x</script><style>y</style><p>A <b>b</b> <i>i</i> <s>s</s> <del>d</del> <strike>t</strike> <u>u</u> <code>c</code></p><p>Para2</p>';
            const result = svc._sanitizeInlineHtml(input);
            expect(result).toBe('A b i s d t u c<br/>Para2');
            expect(result).not.toContain('<script>');
            expect(result).not.toContain('<style>');
        });

        it('collapses triple+ br tags to double br', () => {
            const result = svc._sanitizeInlineHtml('Line1<br/><br/><br/>Line2');
            expect(result).toBe('Line1<br/><br/>Line2');
        });
    });

    it('extractText sets block.html for HTML string with inline formatting tags (covers line 125)', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText('<b>Bold</b> and <em>italic</em> text');
        expect(result).toHaveLength(1);
        expect(result[0].type).toBe('text');
        expect(result[0]).toHaveProperty('html');
        expect(result[0].html).toBe('Bold and italic text');
    });

    it('extractText with formatted paragraph sets block.html via _nodeToHtml', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([{
            type: 'paragraph',
            content: [{ type: 'text', text: 'Bold', marks: [{ type: 'strong' }] }]
        }]);
        expect(result).toHaveLength(1);
        expect(result[0]).toHaveProperty('html');
        expect(result[0].html).toContain('<strong>Bold</strong>');
    });

    describe('_hasFormatting', () => {
        let svc;
        beforeEach(() => { svc = new RanobeLibService(); });

        it('returns false for null node', () => {
            expect(svc._hasFormatting(null)).toBe(false);
        });

        it('recurses into content array when node has no marks and is not an inline type', () => {
            const node = { type: 'paragraph', content: [{ type: 'text', text: 'X', marks: [{ type: 'strong' }] }] };
            expect(svc._hasFormatting(node)).toBe(true);
        });
    });

    it('extractText sets block.align for paragraph with non-left textAlign and array content', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([{
            type: 'paragraph',
            attrs: { textAlign: 'center' },
            content: [{ type: 'text', text: 'Centered' }]
        }]);
        expect(result).toHaveLength(1);
        expect(result[0].align).toBe('center');
    });

    it('extractText sets block.align for paragraph with non-left textAlign and string content', () => {
        const svc = new RanobeLibService();
        const result = svc.extractText([{
            type: 'paragraph',
            attrs: { textAlign: 'right' },
            content: '<b>Right</b> text'
        }]);
        expect(result).toHaveLength(1);
        expect(result[0].align).toBe('right');
    });
});