import { describe, expect, it, vi } from 'vitest';
import { IssuePager } from './issuePager';

// In-memory stand-in for a Firestore collection ordered by createdAt desc.
// A "cursor" is the stored doc object, like a DocumentSnapshot.
const createFakeCollection = (count) => {
  let docs = Array.from({ length: count }, (_, i) => ({ id: `issue-${i}`, createdAt: i }));
  const listeners = new Set();

  const run = ({ after, until, limit }) => {
    const ordered = [...docs].sort((a, b) => b.createdAt - a.createdAt);
    let start = 0;
    if (after) start = ordered.findIndex((d) => d.id === after.id) + 1;
    let end = ordered.length;
    if (until) end = ordered.findIndex((d) => d.id === until.id) + 1;
    let slice = ordered.slice(start, end);
    if (limit) slice = slice.slice(0, limit);
    return slice.map((d) => ({ issue: { id: d.id, status: d.status ?? 'pending' }, cursor: d }));
  };

  const subscribePage = vi.fn((range, onEntries) => {
    const listener = { range, onEntries, active: true };
    listeners.add(listener);
    onEntries(run(range));
    return () => {
      listener.active = false;
      listeners.delete(listener);
    };
  });

  const notify = () => listeners.forEach((l) => l.active && l.onEntries(run(l.range)));

  return {
    subscribePage,
    listenerCount: () => listeners.size,
    add(doc) {
      docs = [...docs, doc];
      notify();
    },
    update(id, patch) {
      docs = docs.map((d) => (d.id === id ? { ...d, ...patch } : d));
      notify();
    },
  };
};

const ids = (state) => state.issues.map((i) => i.id);

const setup = (count, pageSize = 3) => {
  const collection = createFakeCollection(count);
  let state;
  const pager = new IssuePager({
    pageSize,
    subscribePage: collection.subscribePage,
    onChange: (next) => {
      state = next;
    },
  });
  pager.start();
  return { collection, pager, state: () => state };
};

describe('IssuePager', () => {
  it('loads the first page newest first and asks for one extra document', () => {
    const { collection, state } = setup(7);

    expect(ids(state())).toEqual(['issue-6', 'issue-5', 'issue-4']);
    expect(state()).toMatchObject({ loading: false, loadingMore: false, hasMore: true });
    expect(collection.subscribePage).toHaveBeenCalledWith(
      { after: null, until: null, limit: 4 },
      expect.any(Function),
      expect.any(Function)
    );
  });

  it('reports no more pages when the first page is not full', () => {
    const { state } = setup(2);
    expect(ids(state())).toEqual(['issue-1', 'issue-0']);
    expect(state().hasMore).toBe(false);
  });

  it('pages through every document exactly once', () => {
    const { pager, state } = setup(7);

    expect(pager.loadMore()).toBe(true);
    expect(ids(state())).toEqual(['issue-6', 'issue-5', 'issue-4', 'issue-3', 'issue-2', 'issue-1']);
    expect(state().hasMore).toBe(true);

    expect(pager.loadMore()).toBe(true);
    expect(ids(state())).toEqual([
      'issue-6', 'issue-5', 'issue-4', 'issue-3', 'issue-2', 'issue-1', 'issue-0',
    ]);
    expect(state().hasMore).toBe(false);
    expect(pager.loadMore()).toBe(false);
  });

  it('pins the previous page with endAt and opens the next one with startAfter', () => {
    const { collection, pager } = setup(7);
    pager.loadMore();

    const calls = collection.subscribePage.mock.calls.map(([range]) => ({
      after: range.after?.id ?? null,
      until: range.until?.id ?? null,
      limit: range.limit,
    }));
    expect(calls).toEqual([
      { after: null, until: null, limit: 4 },
      { after: null, until: 'issue-4', limit: null },
      { after: 'issue-4', until: null, limit: 4 },
    ]);
    // The first page's open-ended listener was replaced, not leaked.
    expect(collection.listenerCount()).toBe(2);
  });

  it('keeps new issues at the top without dropping or repeating older ones', () => {
    const { collection, pager, state } = setup(7);
    pager.loadMore();

    collection.add({ id: 'issue-new', createdAt: 100 });

    expect(ids(state())).toEqual([
      'issue-new', 'issue-6', 'issue-5', 'issue-4', 'issue-3', 'issue-2', 'issue-1',
    ]);
    pager.loadMore();
    expect(ids(state())).toContain('issue-0');
    expect(new Set(ids(state())).size).toBe(state().issues.length);
  });

  it('delivers live updates to issues on later pages', () => {
    const { collection, pager, state } = setup(7);
    pager.loadMore();

    collection.update('issue-2', { status: 'completed' });
    expect(state().issues.find((i) => i.id === 'issue-2').status).toBe('completed');
  });

  it('ignores loadMore before the last page has loaded', () => {
    let state;
    const subscribePage = vi.fn(() => () => {});
    const pager = new IssuePager({ pageSize: 3, subscribePage, onChange: (s) => (state = s) });
    pager.start();

    expect(pager.loadMore()).toBe(false);
    expect(subscribePage).toHaveBeenCalledTimes(1);
    expect(state).toBeUndefined();
  });

  it('surfaces errors and stops loading', () => {
    const error = new Error('failed-precondition');
    const onError = vi.fn();
    let state;
    const pager = new IssuePager({
      pageSize: 3,
      subscribePage: (_range, _onEntries, onPageError) => {
        onPageError(error);
        return () => {};
      },
      onChange: (s) => (state = s),
      onError,
    });
    pager.start();

    expect(onError).toHaveBeenCalledWith(error);
    expect(state).toMatchObject({ issues: [], loading: false, hasMore: false });
  });

  it('unsubscribes every page on stop and ignores late snapshots', () => {
    const { collection, pager, state } = setup(7);
    pager.loadMore();
    const before = state();

    pager.stop();
    expect(collection.listenerCount()).toBe(0);
    collection.add({ id: 'late', createdAt: 200 });
    expect(state()).toBe(before);
  });
});
