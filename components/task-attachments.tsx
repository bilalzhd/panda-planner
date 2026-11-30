"use client"
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'

type Item = { id: string; filename: string; url: string; size: number; createdAt: string }

const MAX_MB = 5

function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(bytes / 1024, 0.1).toFixed(1)} KB`
}

export function TaskAttachments({ taskId, initial, canEdit }: { taskId: string; initial: Item[]; canEdit: boolean }) {
  const router = useRouter()
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function upload(e: React.FormEvent) {
    e.preventDefault()
    const file = fileRef.current?.files?.[0]
    if (!file) return
    if (file.size > MAX_MB * 1024 * 1024) {
      setError(`File is too large (max ${MAX_MB} MB).`)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const fd = new FormData()
      fd.set('file', file)
      const res = await fetch(`/api/tasks/${taskId}/attachments`, { method: 'POST', body: fd })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        setError(typeof j?.error === 'string' ? j.error : 'Upload failed')
        return
      }
      if (fileRef.current) fileRef.current.value = ''
      router.refresh()
    } catch {
      setError('Upload failed. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string, name: string) {
    if (!confirm(`Delete "${name}"?`)) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/attachments/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        setError(typeof j?.error === 'string' ? j.error : 'Delete failed')
        return
      }
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      {initial.length === 0 ? (
        <div className="text-sm text-white/50">No attachments yet.</div>
      ) : (
        <ul className="space-y-2">
          {initial.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-3 text-sm">
              <a href={a.url} className="min-w-0 truncate hover:underline" title={a.filename}>{a.filename}</a>
              <span className="flex shrink-0 items-center gap-3">
                <span className="text-white/50">{formatSize(a.size)}</span>
                {canEdit && (
                  <button type="button" onClick={() => remove(a.id, a.filename)} disabled={busy} className="text-xs text-red-400 hover:underline disabled:opacity-50">
                    Delete
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form onSubmit={upload} className="mt-3 grid gap-2">
          <input ref={fileRef} className="text-sm" type="file" name="file" required />
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={busy}>{busy ? 'Working…' : 'Upload'}</Button>
            <span className="text-xs text-white/50">Max {MAX_MB} MB</span>
          </div>
        </form>
      )}
      {error && <div className="mt-2 text-sm text-red-400">{error}</div>}
    </div>
  )
}
