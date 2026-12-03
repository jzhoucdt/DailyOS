import { t } from '../../i18n';
import { isDemoMode } from '../../demo/demoMode';
import type { ApiClient } from '../../lib/apiClient';
import type { DailyOSDB } from '../../storage/db';
import type { SyncEngine } from '../../storage/syncEngine';
import type { Attachment } from '../../types/domain';
import { apiClient } from '../../runtime';

interface UploadResponse {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
}

export interface AttachmentUploader {
  file: Blob;
  taskId: string;
  filename: string;
  createdAt: string;
  uploaded?: Pick<Attachment, 'id' | 'filename' | 'mimeType' | 'sizeBytes' | 'sha256'>;
  error?: string;
}

export function uploadAttachment(file: File, taskId?: string): Promise<{ id: string }> {
  const body = new FormData();
  body.set('file', file, file.name);
  if (taskId) body.set('task_id', taskId);
  return apiClient.request<{ id: string }>('/files/upload', { method: 'POST', body });
}

export function startTaskAttachmentUploads(db: DailyOSDB, api: ApiClient, sync: SyncEngine, userId: string): () => void {
  const workspace = api.getWorkspaceKey();
  let active = false;
  let stopped = false;
  const pump = async () => {
    if (active || stopped || (!isDemoMode() && !navigator.onLine)) return;
    active = true;
    try {
      const entries = await db.taskAttachmentUploads.where('userId').equals(userId).sortBy('createdAt');
      for (const entry of entries) {
        if (stopped || (!isDemoMode() && !navigator.onLine)) break;
        const task = await db.tasks.get(entry.taskId);
        if (!task || task.userId !== userId || task.deletedAt) {
          await db.taskAttachmentUploads.delete(entry.id);
          continue;
        }
        if (!task.version || stopped || workspace !== api.getWorkspaceKey()) break;
        try {
          let uploaded = entry.uploaded;
          if (!uploaded) {
            const body = new FormData();
            body.set('file', entry.file, entry.filename);
            body.set('task_id', entry.taskId);
            const response = await api.request<UploadResponse>('/files/upload', { method: 'POST', body });
            uploaded = {
              id: response.id, filename: response.filename, mimeType: response.mime_type,
              sizeBytes: response.size_bytes, sha256: response.sha256,
            };
            await db.taskAttachmentUploads.update(entry.id, { uploaded });
          }
          await sync.refreshSnapshot();
          const existing = await db.attachments.get(uploaded.id);
          if (!existing) {
            throw new Error(t('tasks.attachmentSyncFailed'));
          }
          await db.taskAttachmentUploads.delete(entry.id);
        } catch (error) {
          await db.taskAttachmentUploads.update(entry.id, {
            error: error instanceof Error ? error.message : t('tasks.uploadFailed'),
          });
          break;
        }
      }
    } catch {
      // A missing account database during sign-out is cleaned up on the next launch.
    } finally {
      active = false;
    }
  };
  const retry = () => { void pump(); };
  globalThis.addEventListener('online', retry);
  const interval = globalThis.setInterval(retry, 15_000);
  retry();
  return () => {
    stopped = true;
    globalThis.removeEventListener('online', retry);
    globalThis.clearInterval(interval);
  };
}
