import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/https';
import { logger } from 'firebase-functions';
import { defineSecret } from 'firebase-functions/params';
import { GoogleGenAI } from '@google/genai';
import { applyRateLimit, buildPrompt, normalizePriority, validateInput } from './priority.js';

initializeApp();

// Set with: firebase functions:secrets:set GEMINI_API_KEY
const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');

const MODEL = 'gemini-2.5-flash';
const RATE_LIMIT = { limit: 20, windowMs: 60 * 60 * 1000 }; // 20 predictions per user per hour

// Counts calls per uid in rateLimits/{uid}. The collection has no client
// rules, so only the Admin SDK can read or write it.
const consumeRateLimit = async (uid) => {
  const db = getFirestore();
  const ref = db.collection('rateLimits').doc(uid);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const { allowed, next } = applyRateLimit(snap.data()?.predictPriority, Date.now(), RATE_LIMIT);
    if (allowed) tx.set(ref, { predictPriority: next }, { merge: true });
    return allowed;
  });
};

// Callable: predictPriority({ title, description }) -> { priority }
export const predictPriority = onCall(
  { secrets: [GEMINI_API_KEY], maxInstances: 10, timeoutSeconds: 30 },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in to predict priority.');
    }

    let input;
    try {
      input = validateInput(request.data);
    } catch (error) {
      throw new HttpsError('invalid-argument', error.message);
    }

    if (!(await consumeRateLimit(request.auth.uid))) {
      throw new HttpsError('resource-exhausted', 'Too many priority predictions. Try again later.');
    }

    let text;
    try {
      const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY.value() });
      const response = await ai.models.generateContent({ model: MODEL, contents: buildPrompt(input) });
      text = response.text;
    } catch (error) {
      logger.error('Gemini request failed', { uid: request.auth.uid, error: error.message });
      throw new HttpsError('unavailable', 'Priority prediction is temporarily unavailable.');
    }

    const priority = normalizePriority(text);
    if (!priority) {
      logger.warn('Unexpected Gemini reply', { reply: String(text).slice(0, 100) });
    }
    // null tells the client the model gave no usable answer.
    return { priority };
  }
);
