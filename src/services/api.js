import { getAuth } from "firebase/auth";
import {
  addDoc,
  collection,
  doc,
  endAt,
  getDoc,
  getDocs,
  getFirestore,
  limit as fsLimit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  startAfter,
  updateDoc,
  where,
} from "firebase/firestore";

const db = getFirestore();

const toIsoString = (value) => {
  if (!value) return value;
  if (typeof value === "string") return value;
  if (typeof value === "number") return new Date(value).toISOString();
  if (typeof value?.toDate === "function") return value.toDate().toISOString();
  if (typeof value?.seconds === "number") return new Date(value.seconds * 1000).toISOString();
  return value;
};

const normalizeIssue = (id, data) => {
  const timeline = Array.isArray(data.timeline)
    ? data.timeline
        .map((event) => ({ ...event, date: toIsoString(event?.date) }))
        .filter((event, index, self) =>
          index ===
          self.findIndex(
            (item) =>
              item.event === event.event &&
              item.description === event.description &&
              item.date === event.date
          )
        )
    : [];

  return {
    id,
    ...data,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
    assignedAt: toIsoString(data.assignedAt),
    completedAt: toIsoString(data.completedAt),
    timeline,
  };
};

export const USER_ISSUE_FIELDS = ["createdByUid", "assignedToUid"];

export const userIssuesQuery = (field, uid, { after = null, until = null, limit = null } = {}) => {
  if (!USER_ISSUE_FIELDS.includes(field)) throw new Error(`Unsupported issue field: ${field}`);
  const constraints = [where(field, "==", uid), orderBy("createdAt", "desc")];
  if (after) constraints.push(startAfter(after));
  if (until) constraints.push(endAt(until));
  if (limit) constraints.push(fsLimit(limit));
  return query(collection(db, "issues"), ...constraints);
};

export const issuesAPI = {
  listAllIssues: async ({ limit = 250 } = {}) => {
    const q = query(collection(db, "issues"), orderBy("createdAt", "desc"), fsLimit(limit));
    const snap = await getDocs(q);
    return snap.docs.map((d) => normalizeIssue(d.id, d.data()));
  },

  // Filtered server-side. Needs the composite indexes in firestore.indexes.json.
  listMyIssues: async (uid, { limit = 250 } = {}) => {
    const snap = await getDocs(userIssuesQuery("createdByUid", uid, { limit }));
    return snap.docs.map((d) => normalizeIssue(d.id, d.data()));
  },

  listAssignedIssues: async (uid, { limit = 250 } = {}) => {
    const snap = await getDocs(userIssuesQuery("assignedToUid", uid, { limit }));
    return snap.docs.map((d) => normalizeIssue(d.id, d.data()));
  },

  // One live page of a user's issues, newest first, for IssuePager.
  // field is "createdByUid" or "assignedToUid"; after/until are
  // DocumentSnapshots from a previous page; limit is null for a pinned page.
  subscribeToUserIssuesPage: ({ field, uid, after, until, limit }, onEntries, onError) => {
    const q = userIssuesQuery(field, uid, { after, until, limit });
    return onSnapshot(
      q,
      (snap) =>
        onEntries(snap.docs.map((d) => ({ issue: normalizeIssue(d.id, d.data()), cursor: d }))),
      (error) => onError?.(error)
    );
  },

  // Real-time listeners. Each returns the Firestore unsubscribe function.
  subscribeToIssue: (issueId, onData, onError) => {
    const ref = doc(db, "issues", issueId);
    return onSnapshot(
      ref,
      (snap) => onData(snap.exists() ? normalizeIssue(snap.id, snap.data()) : null),
      (error) => onError?.(error)
    );
  },

  listEngineers: async () => {
    const q = query(collection(db, "users"), where("role", "==", "engineer"));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  getIssue: async (issueId) => {
    const ref = doc(db, "issues", issueId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    return normalizeIssue(snap.id, snap.data());
  },

  createIssue: async (payload) => {
    const auth = getAuth();
    const firebaseUser = auth.currentUser;
    if (!firebaseUser) throw new Error("Not authenticated");

    const nowIso = new Date().toISOString();

    const issueDoc = {
      title: payload.title || "",
      description: payload.description || "",
      imageUrl: payload.imageUrl || null,
      location: payload.location || null,
      priority: payload.priority || "Medium",
      status: payload.status || "pending",
      remarks: payload.remarks || "",
      completionImage: payload.completionImage || null,
      // Set when the photo could not be uploaded at sync time and imageUrl
      // holds an inline data URL; syncService.retryInlineImages() clears it.
      ...(payload.imagePendingUpload ? { imagePendingUpload: true } : {}),

      createdByUid: firebaseUser.uid,
      reportedBy: {
        name: firebaseUser.displayName || payload.reportedBy?.name || "",
        email: firebaseUser.email || payload.reportedBy?.email || "",
      },

      assignedToUid: payload.assignedToUid || null,
      assignedTo: payload.assignedTo || null,

      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),

      timeline: [
        {
          date: nowIso,
          event: "Issue Reported",
          description: `Issue was reported by ${firebaseUser.displayName || "a user"}`,
        },
      ],
    };

    const ref = await addDoc(collection(db, "issues"), issueDoc);
    const saved = await getDoc(ref);
    return normalizeIssue(saved.id, saved.data());
  },

  // The signed-in reporter's issues whose photo is still an inline data URL.
  // Two equality filters, so Firestore's single-field indexes are enough.
  listIssuesWithInlineImages: async (uid) => {
    const q = query(
      collection(db, "issues"),
      where("createdByUid", "==", uid),
      where("imagePendingUpload", "==", true)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, imageUrl: d.data().imageUrl }));
  },

  // Swap the inline data URL for the uploaded URL, but only if the issue still
  // holds that exact data URL (an engineer may have replaced the photo since).
  // Resolves to true when the document was updated.
  replaceInlineImage: async (issueId, expectedDataUrl, imageUrl) => {
    const ref = doc(db, "issues", issueId);
    return runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists() ? snap.data() : null;
      if (!data || data.imagePendingUpload !== true || data.imageUrl !== expectedDataUrl) {
        return false;
      }
      tx.update(ref, { imageUrl, imagePendingUpload: false, updatedAt: serverTimestamp() });
      return true;
    });
  },

  updateIssue: async (issueId, payload) => {
    const ref = doc(db, "issues", issueId);
    const nowIso = new Date().toISOString();

    const current = await getDoc(ref);
    const existingTimeline = Array.isArray(current.data()?.timeline) ? current.data().timeline : [];

    const patch = { ...payload, updatedAt: serverTimestamp() };

    if (payload.status) {
      patch.timeline = [
        ...existingTimeline,
        {
          date: nowIso,
          event: "Status Updated",
          description: `Status changed to ${String(payload.status).replace("_", " ")}`,
        },
      ];

      if (payload.status === "completed") {
        patch.completedAt = serverTimestamp();
      }
    }

    await updateDoc(ref, patch);
    const snap = await getDoc(ref);
    return normalizeIssue(snap.id, snap.data());
  },

  assignIssue: async (issueId, engineerId) => {
    const issueRef = doc(db, "issues", issueId);
    const engineerRef = doc(db, "users", engineerId);
    const engineerSnap = await getDoc(engineerRef);
    const issueSnap = await getDoc(issueRef);
    const existingTimeline = Array.isArray(issueSnap.data()?.timeline) ? issueSnap.data().timeline : [];

    const engineer = engineerSnap.exists() ? engineerSnap.data() : {};
    const nowIso = new Date().toISOString();

    await updateDoc(issueRef, {
      assignedToUid: engineerId,
      assignedTo: {
        uid: engineerId,
        name: engineer?.name || "",
        email: engineer?.email || "",
      },
      assignedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      timeline: [
        ...existingTimeline,
        {
          date: nowIso,
          event: "Engineer Assigned",
          description: `Engineer ${engineer?.name || engineerId} was assigned to this issue`,
        },
      ],
    });

    const snap = await getDoc(issueRef);
    return normalizeIssue(snap.id, snap.data());
  },
};
