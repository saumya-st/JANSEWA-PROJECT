import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { app } from '../firebase/config';

// Priority prediction runs in the predictPriority Cloud Function
// (functions/index.js), which holds the Gemini key server-side.

export const DEFAULT_PRIORITY = 'Medium';

const region = import.meta.env.VITE_FIREBASE_FUNCTIONS_REGION || 'us-central1';
const emulatorHost = import.meta.env.VITE_FUNCTIONS_EMULATOR_HOST; // e.g. "127.0.0.1:5001"

let callable = null;
const getCallable = () => {
  if (!callable) {
    const functions = getFunctions(app, region);
    if (emulatorHost) {
      const [host, port] = emulatorHost.split(':');
      connectFunctionsEmulator(functions, host, Number(port));
    }
    callable = httpsCallable(functions, 'predictPriority', { timeout: 20000 });
  }
  return callable;
};

const FALLBACK_MESSAGES = {
  'functions/resource-exhausted': 'Too many predictions for now.',
  'functions/unauthenticated': 'Sign in again to use priority prediction.',
};

// Resolves to { priority, fallback, message }. Never rejects: if the function
// is not deployed, unreachable or rate-limited, the report falls back to the
// default priority so the citizen can still submit it.
export const predictPriority = async ({ title, description }) => {
  try {
    const { data } = await getCallable()({ title, description });
    if (data?.priority) {
      return { priority: data.priority, fallback: false, message: null };
    }
    return {
      priority: DEFAULT_PRIORITY,
      fallback: true,
      message: 'The model returned an unexpected result.',
    };
  } catch (error) {
    console.error('Priority prediction failed:', error);
    return {
      priority: DEFAULT_PRIORITY,
      fallback: true,
      message: FALLBACK_MESSAGES[error?.code] || 'Priority prediction is unavailable right now.',
    };
  }
};
