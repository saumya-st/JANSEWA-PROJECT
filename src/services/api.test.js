import { describe, expect, it, vi } from 'vitest';

// Record the query constraints instead of talking to Firestore.
vi.mock('firebase/firestore', () => {
  const tag = (type) => (...args) => ({ type, args });
  return {
    getFirestore: () => ({}),
    collection: (_db, name) => ({ type: 'collection', name }),
    query: (ref, ...constraints) => ({ ref, constraints }),
    where: tag('where'),
    orderBy: tag('orderBy'),
    startAfter: tag('startAfter'),
    endAt: tag('endAt'),
    limit: tag('limit'),
    onSnapshot: vi.fn(),
    getDocs: vi.fn(),
    addDoc: vi.fn(),
    doc: vi.fn(),
    getDoc: vi.fn(),
    serverTimestamp: vi.fn(),
    updateDoc: vi.fn(),
  };
});
vi.mock('firebase/auth', () => ({ getAuth: vi.fn() }));

const { userIssuesQuery, issuesAPI } = await import('./api');
const firestore = await import('firebase/firestore');

const describeConstraints = (q) => q.constraints.map(({ type, args }) => [type, ...args]);

describe('userIssuesQuery', () => {
  it('filters by uid in the query, newest first', () => {
    const q = userIssuesQuery('createdByUid', 'u1', { limit: 21 });
    expect(q.ref).toEqual({ type: 'collection', name: 'issues' });
    expect(describeConstraints(q)).toEqual([
      ['where', 'createdByUid', '==', 'u1'],
      ['orderBy', 'createdAt', 'desc'],
      ['limit', 21],
    ]);
  });

  it('adds startAfter and endAt cursors and drops the limit for a pinned page', () => {
    const after = { id: 'a' };
    const until = { id: 'b' };
    const q = userIssuesQuery('assignedToUid', 'e1', { after, until, limit: null });
    expect(describeConstraints(q)).toEqual([
      ['where', 'assignedToUid', '==', 'e1'],
      ['orderBy', 'createdAt', 'desc'],
      ['startAfter', after],
      ['endAt', until],
    ]);
  });

  it('rejects fields that have no composite index', () => {
    expect(() => userIssuesQuery('status', 'x')).toThrow(/Unsupported/);
  });
});

describe('issuesAPI.subscribeToUserIssuesPage', () => {
  it('passes normalized issues together with their snapshot cursors', () => {
    const docSnap = {
      id: 'i1',
      data: () => ({ title: 'Pothole', createdAt: { seconds: 0 }, timeline: [] }),
    };
    firestore.onSnapshot.mockImplementation((_q, next) => {
      next({ docs: [docSnap] });
      return 'unsubscribe';
    });

    const onEntries = vi.fn();
    const unsubscribe = issuesAPI.subscribeToUserIssuesPage(
      { field: 'createdByUid', uid: 'u1', after: null, until: null, limit: 21 },
      onEntries
    );

    expect(unsubscribe).toBe('unsubscribe');
    expect(onEntries).toHaveBeenCalledWith([
      {
        issue: expect.objectContaining({
          id: 'i1',
          title: 'Pothole',
          createdAt: '1970-01-01T00:00:00.000Z',
        }),
        cursor: docSnap,
      },
    ]);
  });
});
