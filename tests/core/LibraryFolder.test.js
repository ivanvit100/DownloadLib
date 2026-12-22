import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

let LibraryFolder;

function installFakeIndexedDb(store = new Map(), { fail = false } = {}) {
    const makeReq = fn => {
        const req = { result: undefined, error: new Error('idb err'), onsuccess: null, onerror: null };
        setTimeout(() => {
            if (fail) req.onerror?.();
            else {
                req.result = fn();
                req.onsuccess?.();
            }
        }, 0);
        return req;
    };
    const db = {
        objectStoreNames: { contains: () => false },
        createObjectStore: vi.fn(),
        close: vi.fn(),
        transaction: () => {
            const tx = { oncomplete: null, onerror: null, error: new Error('tx err') };
            tx.objectStore = () => ({
                put: (val, key) => {
                    if (fail) setTimeout(() => tx.onerror?.(), 0);
                    else {
                        store.set(key, val);
                        setTimeout(() => tx.oncomplete?.(), 0);
                    }
                },
                delete: key => {
                    if (fail) setTimeout(() => tx.onerror?.(), 0);
                    else {
                        store.delete(key);
                        setTimeout(() => tx.oncomplete?.(), 0);
                    }
                },
                get: key => makeReq(() => store.get(key))
            });
            return tx;
        }
    };
    globalThis.indexedDB = {
        open: () => {
            const req = { result: db, error: new Error('open err'), onupgradeneeded: null, onsuccess: null, onerror: null };
            setTimeout(() => {
                req.onupgradeneeded?.();
                req.onsuccess?.();
            }, 0);
            return req;
        }
    };
    return store;
}

beforeEach(async () => {
    vi.resetModules();
    delete globalThis.indexedDB;
    LibraryFolder = await import('../../core/LibraryFolder.js');
});

afterEach(() => {
    delete globalThis.indexedDB;
    vi.restoreAllMocks();
});

describe('LibraryFolder', () => {
    it('handles IndexedDB absence, persistence, clear, and errors gracefully', async () => {
        await expect(LibraryFolder.loadLibraryRoot()).resolves.toBeNull();
        await expect(LibraryFolder.saveLibraryRoot({ name: 'X' })).resolves.toBeUndefined();
        await expect(LibraryFolder.clearLibraryRoot()).resolves.toBeUndefined();

        const store = installFakeIndexedDb();
        const root = { name: 'Manga' };
        await LibraryFolder.saveLibraryRoot(root);
        expect(await LibraryFolder.loadLibraryRoot()).toBe(root);
        await LibraryFolder.clearLibraryRoot();
        expect(await LibraryFolder.loadLibraryRoot()).toBeNull();

        await LibraryFolder.saveFolderHandle('k', root);
        expect(store.get('k')).toBe(root);
        await LibraryFolder.clearFolderHandle('k');
        expect(store.has('k')).toBe(false);

        installFakeIndexedDb(new Map(), { fail: true });
        await expect(LibraryFolder.saveLibraryRoot(root)).resolves.toBeUndefined();
        await expect(LibraryFolder.loadLibraryRoot()).resolves.toBeNull();
        await expect(LibraryFolder.clearLibraryRoot()).resolves.toBeUndefined();
    });

    it('checks and requests folder permissions safely', async () => {
        expect(await LibraryFolder.hasFolderPermission(null)).toBe(false);
        expect(await LibraryFolder.hasFolderPermission({})).toBe(true);
        expect(await LibraryFolder.hasFolderPermission({ queryPermission: async () => 'granted' })).toBe(true);
        expect(await LibraryFolder.hasFolderPermission({ queryPermission: async () => 'prompt' })).toBe(false);
        expect(await LibraryFolder.hasFolderPermission({ queryPermission: async () => { throw new Error('x'); } })).toBe(false);

        expect(await LibraryFolder.ensureFolderPermission(null)).toBe(false);
        expect(await LibraryFolder.ensureFolderPermission({ queryPermission: async () => 'granted' })).toBe(true);
        expect(await LibraryFolder.ensureFolderPermission({ queryPermission: async () => 'prompt' })).toBe(false);
        expect(await LibraryFolder.ensureFolderPermission({
            queryPermission: async () => 'prompt',
            requestPermission: async () => 'granted'
        })).toBe(true);
        expect(await LibraryFolder.ensureFolderPermission({
            queryPermission: async () => 'prompt',
            requestPermission: async () => { throw new Error('y'); }
        })).toBe(false);
    });

    it('sanitizes folder names, resolves series folder, writes blobs, and builds relative paths', async () => {
        expect(LibraryFolder.safeFolderName('  Даже: в студсовете?..  ')).toBe('Даже_ в студсовете_');
        expect(LibraryFolder.safeFolderName('...')).toBe('');
        expect(LibraryFolder.safeFolderName('..')).toBe('');
        expect(LibraryFolder.safeFolderName('')).toBe('');

        const child = { name: 'Series' };
        const root = { name: 'Root', getDirectoryHandle: vi.fn(async () => child) };
        expect(await LibraryFolder.resolveSeriesFolder(null, 'Series')).toBeNull();
        expect(await LibraryFolder.resolveSeriesFolder(root, 'Series', { createSeriesFolder: false })).toBe(root);
        expect(await LibraryFolder.resolveSeriesFolder(root, '...')).toBe(root);
        expect(await LibraryFolder.resolveSeriesFolder(root, 'Series', { create: true })).toBe(child);
        expect(root.getDirectoryHandle).toHaveBeenCalledWith('Series', { create: true });

        const writable = { write: vi.fn(async () => {}), close: vi.fn(async () => {}) };
        const fh = { createWritable: vi.fn(async () => writable) };
        const blob = new Blob(['data']);
        await LibraryFolder.writeBlobToHandle(fh, blob);
        expect(writable.write).toHaveBeenCalledWith(blob);
        expect(writable.close).toHaveBeenCalled();

        expect(LibraryFolder.buildRelativeDownloadPath('Vol_01.cbz', {
            subfolder: 'Manga\\E-Ink\\..',
            seriesName: 'My: Manga',
            createSeriesFolder: true
        })).toBe('Manga/E-Ink/My_ Manga/Vol_01.cbz');
        expect(LibraryFolder.buildRelativeDownloadPath('Vol_01.cbz', {
            subfolder: 'Manga',
            seriesName: '...',
            createSeriesFolder: true
        })).toBe('Manga/Vol_01.cbz');
        expect(LibraryFolder.buildRelativeDownloadPath('Vol_01.cbz')).toBe('Vol_01.cbz');
    });
});
