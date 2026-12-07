import { getPendingIssues, deleteIssueFromQueue } from './indexedDB';
import { issuesAPI } from '../services/api';
import { deleteImageFromSupabase, uploadImageToSupabase } from './supabaseImageUpload';
import { getAuth, onAuthStateChanged } from 'firebase/auth';

// Firestore rejects documents over 1 MiB. Keep headroom for field names,
// the timeline, timestamps and index entries that JSON length doesn't count.
export const FIRESTORE_MAX_DOC_BYTES = 1024 * 1024;
const DOC_OVERHEAD_BYTES = 16 * 1024;

export const estimateDocumentBytes = (data) =>
  new TextEncoder().encode(JSON.stringify(data)).length + DOC_OVERHEAD_BYTES;

class SyncService {
  constructor() {
    this.isSyncing = false;
    this.isRetryingImages = false;
    this.syncListeners = [];
  }

  // Convert base64 to File object
  async base64ToFile(base64String, filename = 'image.jpg') {
    try {
      // Remove data URL prefix if present
      const base64Data = base64String.startsWith('data:image/')
        ? base64String.split(',')[1]
        : base64String;

      // Determine MIME type from data URL or use default
      let mimeType = 'image/jpeg';
      if (base64String.includes('data:image/')) {
        const match = base64String.match(/data:(image\/\w+);/);
        if (match) mimeType = match[1];
      }

      // Convert base64 to Blob
      const byteCharacters = atob(base64Data);
      const byteNumbers = new Array(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
      }
      const byteArray = new Uint8Array(byteNumbers);
      const blob = new Blob([byteArray], { type: mimeType });

      // Create File object
      return new File([blob], filename, { type: mimeType });
    } catch (error) {
      console.error('Error converting base64 to file:', error);
      throw error;
    }
  }

  // Check if string is base64 image
  isBase64Image(str) {
    if (typeof str !== 'string') return false;
    return str.startsWith('data:image/') || (/^[A-Za-z0-9+/=]+$/.test(str) && str.length > 100);
  }

  // Add listener for sync events
  addListener(callback) {
    this.syncListeners.push(callback);
  }

  // Remove listener
  removeListener(callback) {
    this.syncListeners = this.syncListeners.filter(cb => cb !== callback);
  }

  // Notify all listeners
  notifyListeners(event, data) {
    this.syncListeners.forEach(callback => callback(event, data));
  }

  // Check if online
  isOnline() {
    return navigator.onLine;
  }

  // Sync pending issues
  async syncPendingIssues() {
    if (this.isSyncing) {
      console.log('Sync already in progress');
      return;
    }

    if (!this.isOnline()) {
      console.log('Cannot sync - offline');
      return;
    }

    this.isSyncing = true;
    this.notifyListeners('sync_started', null);

    try {
      const pendingIssues = await getPendingIssues();
      const unsynced = pendingIssues.filter(issue => !issue.synced);

      if (unsynced.length === 0) {
        console.log('No pending issues to sync');
        this.notifyListeners('sync_completed', { synced: 0, failed: 0 });
        return;
      }

      console.log(`Syncing ${unsynced.length} pending issues`);

      const results = {
        synced: 0,
        failed: 0,
        errors: [],
      };

      // Sync issues one by one
      for (const issue of unsynced) {
        try {
          // Remove IndexedDB-specific fields
          const { id, timestamp, synced, ...issueData } = issue;

          // Handle offline image upload
          if (issueData.imageUrl && this.isBase64Image(issueData.imageUrl)) {
            try {
              console.log('Converting and uploading base64 image from offline issue...');
              const auth = getAuth();
              const firebaseUser = auth.currentUser;

              if (!firebaseUser) {
                throw new Error('User not authenticated');
              }

              // Convert base64 to File
              const imageFile = await this.base64ToFile(issueData.imageUrl, 'offline-image.jpg');

              // Upload to Supabase
              const uploadResult = await uploadImageToSupabase(imageFile, firebaseUser.uid);
              
              // Update imageUrl to Supabase URL
              issueData.imageUrl = uploadResult.url;
              console.log('Image uploaded to Supabase successfully');
            } catch (uploadError) {
              console.error('Error uploading image during sync:', uploadError);
              this.notifyListeners('image_upload_failed', { issue, error: uploadError.message });

              // Fall back to storing the data URL inline, flagged so that
              // retryInlineImages() uploads it later. If that would push the
              // document past Firestore's 1 MiB limit, leave the report in the
              // queue instead; the next sync tries the upload again.
              if (estimateDocumentBytes(issueData) > FIRESTORE_MAX_DOC_BYTES) {
                throw new Error(
                  'Image upload failed and the photo is too large to store inline; it stays queued for the next sync'
                );
              }
              issueData.imagePendingUpload = true;
            }
          }

          // Submit to API
          await issuesAPI.createIssue(issueData);

          // Mark as synced or delete from queue
          await deleteIssueFromQueue(issue.id);
          results.synced++;

          this.notifyListeners('issue_synced', { issue, success: true });
        } catch (error) {
          console.error('Error syncing issue:', error);
          results.failed++;
          results.errors.push({ issue, error: error.message });

          this.notifyListeners('issue_synced', { issue, success: false, error });
        }
      }

      console.log('Sync completed:', results);
      this.notifyListeners('sync_completed', results);

      if (results.synced > 0) {
        this.retryInlineImages();
      }

      return results;
    } catch (error) {
      console.error('Sync error:', error);
      this.notifyListeners('sync_error', error);
      throw error;
    } finally {
      this.isSyncing = false;
    }
  }

  // Upload photos that were stored inline (imagePendingUpload) because the
  // upload failed at sync time, then point the issue at the uploaded URL.
  // Runs for the signed-in reporter only; failures are left for the next run.
  async retryInlineImages() {
    if (this.isRetryingImages || !this.isOnline()) return { uploaded: 0, failed: 0 };

    const firebaseUser = getAuth().currentUser;
    if (!firebaseUser) return { uploaded: 0, failed: 0 };

    this.isRetryingImages = true;
    const results = { uploaded: 0, failed: 0 };

    try {
      const issues = await issuesAPI.listIssuesWithInlineImages(firebaseUser.uid);

      for (const { id, imageUrl } of issues) {
        if (!this.isBase64Image(imageUrl)) continue;

        let upload = null;
        try {
          const file = await this.base64ToFile(imageUrl, `retry-${id}.jpg`);
          upload = await uploadImageToSupabase(file, firebaseUser.uid);
          const replaced = await issuesAPI.replaceInlineImage(id, imageUrl, upload.url);

          if (replaced) {
            results.uploaded++;
            this.notifyListeners('inline_image_uploaded', { issueId: id, imageUrl: upload.url });
          } else {
            // The photo changed in the meantime; don't leave an orphaned file.
            await deleteImageFromSupabase(upload.path);
          }
        } catch (error) {
          console.error(`Error re-uploading inline image for issue ${id}:`, error);
          if (upload) await deleteImageFromSupabase(upload.path);
          results.failed++;
        }
      }
    } catch (error) {
      console.error('Error looking up inline images:', error);
      results.failed++;
    } finally {
      this.isRetryingImages = false;
    }

    return results;
  }

  // Start automatic sync on online event
  startAutoSync() {
    window.addEventListener('online', () => {
      console.log('Connection restored - starting sync');
      this.syncPendingIssues();
      this.retryInlineImages();
    });

    // Also retry once a user is signed in (covers app start while online).
    onAuthStateChanged(getAuth(), (firebaseUser) => {
      if (firebaseUser) this.retryInlineImages();
    });
  }
}

// Export singleton instance
export const syncService = new SyncService();
