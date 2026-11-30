import { ATTACHMENTS_BUCKET, getSupabaseAdmin } from '@/lib/supabase'

// Netlify functions reject request bodies over ~6 MB, so stay safely below that.
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024

export const SIGNED_URL_TTL_SECONDS = 60

export function safeFileName(name: string) {
  const cleaned = name.replace(/[^a-zA-Z0-9.\-_]/g, '_').replace(/_+/g, '_').slice(-120)
  return cleaned || 'file'
}

export function attachmentKey(taskId: string, attachmentId: string, name: string) {
  return `${taskId}/${attachmentId}-${safeFileName(name)}`
}

export function attachmentDownloadUrl(attachmentId: string) {
  return `/api/attachments/${attachmentId}/download`
}

// Fields that are safe to send to the browser (storagePath stays server-side).
export const attachmentPublicSelect = {
  id: true,
  taskId: true,
  filename: true,
  url: true,
  size: true,
  mimeType: true,
  uploadedById: true,
  createdAt: true,
} as const

// Best-effort: storage clean-up must never block deleting the database rows.
export async function removeAttachmentFiles(paths: Array<string | null | undefined>) {
  const keys = paths.filter((p): p is string => !!p)
  if (keys.length === 0) return
  try {
    const supabase = getSupabaseAdmin()
    await supabase.storage.from(ATTACHMENTS_BUCKET).remove(keys)
  } catch (e) {
    console.error('Failed to remove attachment files from storage', e)
  }
}
