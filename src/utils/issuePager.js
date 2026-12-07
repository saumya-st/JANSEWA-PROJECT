// Cursor-based, real-time pagination over a Firestore query ordered newest
// first.
//
// Each loaded page is its own onSnapshot listener over a fixed slice of the
// ordering:
//
//   page 0: [newest ........ cursor0]   endAt(cursor0)
//   page 1: (cursor0 ....... cursor1]   startAfter(cursor0), endAt(cursor1)
//   page 2: (cursor1 ... pageSize docs) startAfter(cursor1), limit
//
// Only the last page is open-ended (limit). When more is requested, that page
// is pinned with endAt(its last document) and a new page starts after it, so
// new reports land in page 0 and grow it instead of shifting documents across
// page boundaries. No document is skipped or shown twice, and every loaded
// issue keeps receiving live updates.
//
// subscribePage({ after, until, limit }, onEntries, onError) must return an
// unsubscribe function and call onEntries with [{ issue, cursor }], where
// cursor is the Firestore DocumentSnapshot used for startAfter/endAt.

export class IssuePager {
  constructor({ subscribePage, pageSize = 20, onChange, onError }) {
    this.subscribePage = subscribePage;
    this.pageSize = pageSize;
    this.onChange = onChange;
    this.onError = onError;
    this.pages = [];
    this.stopped = false;
  }

  start() {
    this.openPage(null);
  }

  stop() {
    this.stopped = true;
    this.pages.forEach((page) => page.unsubscribe?.());
    this.pages = [];
  }

  // Returns true when a new page was requested.
  loadMore() {
    const last = this.pages[this.pages.length - 1];
    if (!last || !last.loaded || !last.hasMore || last.entries.length === 0) return false;

    const cursor = last.entries[last.entries.length - 1].cursor;
    last.until = cursor;
    this.subscribe(last);
    this.openPage(cursor);
    this.emit();
    return true;
  }

  openPage(after) {
    const page = { after, until: null, entries: [], hasMore: false, loaded: false };
    this.pages.push(page);
    this.subscribe(page);
  }

  subscribe(page) {
    page.unsubscribe?.();
    const pinned = page.until !== null;

    page.unsubscribe = this.subscribePage(
      {
        after: page.after,
        until: page.until,
        // One extra document tells us whether another page exists.
        limit: pinned ? null : this.pageSize + 1,
      },
      (entries) => {
        if (this.stopped) return;
        if (pinned) {
          page.entries = entries;
        } else {
          page.hasMore = entries.length > this.pageSize;
          page.entries = entries.slice(0, this.pageSize);
        }
        page.loaded = true;
        this.emit();
      },
      (error) => {
        if (this.stopped) return;
        page.loaded = true;
        this.emit();
        this.onError?.(error);
      }
    );
  }

  snapshot() {
    const seen = new Set();
    const issues = [];
    for (const page of this.pages) {
      for (const { issue } of page.entries) {
        if (seen.has(issue.id)) continue;
        seen.add(issue.id);
        issues.push(issue);
      }
    }

    const last = this.pages[this.pages.length - 1];
    return {
      issues,
      loading: !this.pages[0]?.loaded,
      loadingMore: this.pages.length > 1 && !last.loaded,
      hasMore: Boolean(last?.loaded && last.hasMore),
    };
  }

  emit() {
    this.onChange?.(this.snapshot());
  }
}
