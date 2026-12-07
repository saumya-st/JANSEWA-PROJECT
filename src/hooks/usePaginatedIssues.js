import { useCallback, useEffect, useRef, useState } from 'react';
import { issuesAPI } from '../services/api';
import { IssuePager } from '../utils/issuePager';

const INITIAL = { issues: [], loading: true, loadingMore: false, hasMore: false };

// Live, cursor-paginated list of the issues a user reported (field
// "createdByUid") or is assigned to (field "assignedToUid").
export const usePaginatedIssues = ({ field, uid, pageSize = 20, onError }) => {
  const [state, setState] = useState(INITIAL);
  const pagerRef = useRef(null);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!uid) return undefined;

    setState(INITIAL);
    const pager = new IssuePager({
      pageSize,
      subscribePage: (range, onEntries, onPageError) =>
        issuesAPI.subscribeToUserIssuesPage({ field, uid, ...range }, onEntries, onPageError),
      onChange: setState,
      onError: (error) => onErrorRef.current?.(error),
    });
    pagerRef.current = pager;
    pager.start();

    return () => {
      pager.stop();
      if (pagerRef.current === pager) pagerRef.current = null;
    };
  }, [field, uid, pageSize]);

  const loadMore = useCallback(() => pagerRef.current?.loadMore() ?? false, []);

  return { ...state, loadMore };
};
