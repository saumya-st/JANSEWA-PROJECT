import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// syncService pulls in the Firestore and Supabase clients, which need a
// configured app at import time, so both are mocked.
vi.mock('../services/api', () => ({
  issuesAPI: {
    createIssue: vi.fn(),
    listIssuesWithInlineImages: vi.fn(),
    replaceInlineImage: vi.fn(),
  },
}));
vi.mock('./supabaseImageUpload', () => ({
  uploadImageToSupabase: vi.fn(),
  deleteImageFromSupabase: vi.fn(),
}));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({ currentUser: { uid: 'citizen-1' } })),
  onAuthStateChanged: vi.fn(),
}));

const { syncService, estimateDocumentBytes, FIRESTORE_MAX_DOC_BYTES } = await import('./syncService');
const { issuesAPI } = await import('../services/api');
const { uploadImageToSupabase, deleteImageFromSupabase } = await import('./supabaseImageUpload');
const { addIssueToQueue, getPendingIssues } = await import('./indexedDB');

// 1x1 transparent PNG.
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const PNG_DATA_URL = `data:image/png;base64,${PNG_BASE64}`;
const PNG_BYTES = Buffer.from(PNG_BASE64, 'base64').length;

describe('syncService.isBase64Image', () => {
  it('recognises data URLs', () => {
    expect(syncService.isBase64Image(PNG_DATA_URL)).toBe(true);
    expect(syncService.isBase64Image('data:image/jpeg;base64,/9j/4AAQ')).toBe(true);
  });

  it('recognises long raw base64 strings', () => {
    expect(syncService.isBase64Image('A'.repeat(101))).toBe(true);
  });

  it('rejects short strings, URLs and non-strings', () => {
    expect(syncService.isBase64Image(PNG_BASE64)).toBe(false); // under 100 chars
    expect(
      syncService.isBase64Image(
        'https://example.supabase.co/storage/v1/object/public/issue-images/uid/1.jpg'
      )
    ).toBe(false);
    expect(syncService.isBase64Image(null)).toBe(false);
    expect(syncService.isBase64Image(42)).toBe(false);
    expect(syncService.isBase64Image({})).toBe(false);
  });
});

describe('syncService.base64ToFile', () => {
  it('builds a File with the MIME type taken from the data URL', async () => {
    const file = await syncService.base64ToFile(PNG_DATA_URL, 'offline.png');

    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe('offline.png');
    expect(file.type).toBe('image/png');
    expect(file.size).toBe(PNG_BYTES);

    const bytes = new Uint8Array(await file.arrayBuffer());
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]); // PNG signature
  });

  it('defaults to image/jpeg for raw base64 input', async () => {
    const file = await syncService.base64ToFile(PNG_BASE64);
    expect(file.type).toBe('image/jpeg');
    expect(file.name).toBe('image.jpg');
    expect(file.size).toBe(PNG_BYTES);
  });

  it('rejects invalid base64', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      syncService.base64ToFile('data:image/png;base64,%%%not-base64%%%')
    ).rejects.toThrow();
    spy.mockRestore();
  });
});

describe('estimateDocumentBytes', () => {
  it('counts UTF-8 bytes plus a fixed overhead', () => {
    const small = estimateDocumentBytes({ title: 'a' });
    expect(small).toBeGreaterThan(16 * 1024);
    expect(small).toBeLessThan(17 * 1024);
    expect(estimateDocumentBytes({ title: 'é' }) - estimateDocumentBytes({ title: 'e' })).toBe(1);
  });
});

describe('syncService.syncPendingIssues image fallback', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    vi.spyOn(syncService, 'isOnline').mockReturnValue(true);
    vi.spyOn(syncService, 'retryInlineImages').mockResolvedValue({ uploaded: 0, failed: 0 });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    issuesAPI.createIssue.mockResolvedValue({ id: 'new' });
    uploadImageToSupabase.mockRejectedValue(new Error('storage down'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('stores a small photo inline and flags it for a later upload', async () => {
    await addIssueToQueue({ title: 'Pothole', imageUrl: PNG_DATA_URL });

    const results = await syncService.syncPendingIssues();

    expect(results).toMatchObject({ synced: 1, failed: 0 });
    expect(issuesAPI.createIssue).toHaveBeenCalledWith(
      expect.objectContaining({ imageUrl: PNG_DATA_URL, imagePendingUpload: true })
    );
    expect(await getPendingIssues()).toEqual([]);
    expect(syncService.retryInlineImages).toHaveBeenCalled();
  });

  it('keeps a report queued when its photo would break the 1 MiB document limit', async () => {
    const huge = `data:image/jpeg;base64,${'A'.repeat(FIRESTORE_MAX_DOC_BYTES)}`;
    await addIssueToQueue({ title: 'Flooded road', imageUrl: huge });

    const results = await syncService.syncPendingIssues();

    expect(results).toMatchObject({ synced: 0, failed: 1 });
    expect(issuesAPI.createIssue).not.toHaveBeenCalled();
    const queued = await getPendingIssues();
    expect(queued).toHaveLength(1);
    expect(queued[0].imageUrl).toBe(huge);
  });

  it('does not flag issues whose photo uploaded', async () => {
    uploadImageToSupabase.mockResolvedValue({ url: 'https://cdn/x.png', path: 'citizen-1/x.png' });
    await addIssueToQueue({ title: 'Streetlight', imageUrl: PNG_DATA_URL });

    await syncService.syncPendingIssues();

    const payload = issuesAPI.createIssue.mock.calls[0][0];
    expect(payload.imageUrl).toBe('https://cdn/x.png');
    expect(payload).not.toHaveProperty('imagePendingUpload');
  });
});

describe('syncService.retryInlineImages', () => {
  beforeEach(() => {
    vi.spyOn(syncService, 'isOnline').mockReturnValue(true);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    uploadImageToSupabase.mockResolvedValue({ url: 'https://cdn/a.png', path: 'citizen-1/a.png' });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('uploads inline photos and swaps in the uploaded URL', async () => {
    issuesAPI.listIssuesWithInlineImages.mockResolvedValue([{ id: 'i1', imageUrl: PNG_DATA_URL }]);
    issuesAPI.replaceInlineImage.mockResolvedValue(true);

    const results = await syncService.retryInlineImages();

    expect(results).toEqual({ uploaded: 1, failed: 0 });
    expect(issuesAPI.listIssuesWithInlineImages).toHaveBeenCalledWith('citizen-1');
    const [file, uid] = uploadImageToSupabase.mock.calls[0];
    expect(file.type).toBe('image/png');
    expect(uid).toBe('citizen-1');
    expect(issuesAPI.replaceInlineImage).toHaveBeenCalledWith('i1', PNG_DATA_URL, 'https://cdn/a.png');
    expect(deleteImageFromSupabase).not.toHaveBeenCalled();
  });

  it('deletes the upload when the issue photo changed in the meantime', async () => {
    issuesAPI.listIssuesWithInlineImages.mockResolvedValue([{ id: 'i1', imageUrl: PNG_DATA_URL }]);
    issuesAPI.replaceInlineImage.mockResolvedValue(false);

    const results = await syncService.retryInlineImages();

    expect(results).toEqual({ uploaded: 0, failed: 0 });
    expect(deleteImageFromSupabase).toHaveBeenCalledWith('citizen-1/a.png');
  });

  it('counts failures, cleans up and carries on with the next issue', async () => {
    issuesAPI.listIssuesWithInlineImages.mockResolvedValue([
      { id: 'bad', imageUrl: PNG_DATA_URL },
      { id: 'good', imageUrl: PNG_DATA_URL },
      { id: 'already-url', imageUrl: 'https://cdn/old.png' },
    ]);
    issuesAPI.replaceInlineImage
      .mockRejectedValueOnce(new Error('permission-denied'))
      .mockResolvedValueOnce(true);

    const results = await syncService.retryInlineImages();

    expect(results).toEqual({ uploaded: 1, failed: 1 });
    expect(uploadImageToSupabase).toHaveBeenCalledTimes(2);
    expect(deleteImageFromSupabase).toHaveBeenCalledTimes(1);
  });

  it('does nothing while offline', async () => {
    syncService.isOnline.mockReturnValue(false);
    expect(await syncService.retryInlineImages()).toEqual({ uploaded: 0, failed: 0 });
    expect(issuesAPI.listIssuesWithInlineImages).not.toHaveBeenCalled();
  });
});
