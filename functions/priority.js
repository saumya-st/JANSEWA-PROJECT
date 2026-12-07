// Pure helpers for the predictPriority callable. No Firebase or Gemini
// imports here, so they can be unit-tested from the web app's Vitest run.

export const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];

export const MAX_TITLE_LENGTH = 200;
export const MAX_DESCRIPTION_LENGTH = 5000;
export const MIN_DESCRIPTION_LENGTH = 10;

// Returns { title, description } or throws an Error whose message is safe to
// show to the caller.
export const validateInput = (data) => {
  const title = typeof data?.title === 'string' ? data.title.trim() : '';
  const description = typeof data?.description === 'string' ? data.description.trim() : '';

  if (description.length < MIN_DESCRIPTION_LENGTH) {
    throw new Error(`description must be at least ${MIN_DESCRIPTION_LENGTH} characters`);
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throw new Error(`title must be at most ${MAX_TITLE_LENGTH} characters`);
  }
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw new Error(`description must be at most ${MAX_DESCRIPTION_LENGTH} characters`);
  }
  return { title, description };
};

export const buildPrompt = ({ title, description }) => `Analyze this civic issue report and determine its priority level (Low, Medium, High, or Critical).

Issue Title: ${title}
Issue Description: ${description}

Based on factors like:
- Public safety impact
- Severity of the issue
- Urgency of resolution needed
- Number of people affected

Respond with ONLY one word: Low, Medium, High, or Critical`;

// Maps the model's reply onto one of PRIORITIES, or null if it is not one.
export const normalizePriority = (text) => {
  const word = String(text ?? '')
    .trim()
    .replace(/[^a-z]/gi, '')
    .toLowerCase();
  return PRIORITIES.find((p) => p.toLowerCase() === word) ?? null;
};

// Fixed-window rate limit. Given the stored state for a user (or undefined),
// returns { allowed, next } where next is the state to store.
export const applyRateLimit = (state, now, { limit, windowMs }) => {
  const fresh = !state || typeof state.windowStart !== 'number' || now - state.windowStart >= windowMs;
  const current = fresh ? { windowStart: now, count: 0 } : state;

  if (current.count >= limit) {
    return { allowed: false, next: current };
  }
  return { allowed: true, next: { windowStart: current.windowStart, count: current.count + 1 } };
};
