import { randomBytes } from 'crypto'
import { prisma } from '@/lib/prisma'
import { NextRequest } from 'next/server'
import { requireUser, projectWhereForUser, ensureProjectPermission } from '@/lib/tenant'
import { ATTACHMENTS_BUCKET, ensureAttachmentsBucket, getSupabaseAdmin } from '@/lib/supabase'
import {
  MAX_ATTACHMENT_BYTES,
  attachmentDownloadUrl,
  attachmentKey,
  attachmentPublicSelect,
  removeAttachmentFiles,
} from '@/lib/attachments'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string }> }

export async function GET(_req: NextRequest, props: Params) {
  const params = await props.params
  const { user, workspaceId } = await requireUser()
  if (!workspaceId) {
    return Response.json({ error: 'Select a workspace first' }, { status: 400 })
  }
  const projectWhere = await projectWhereForUser(user.id)
  const task = await prisma.task.findFirst({ where: { id: params.id, project: projectWhere } })
  if (!task) return Response.json({ error: 'Not found' }, { status: 404 })
  const atts = await prisma.attachment.findMany({
    where: { taskId: params.id },
    orderBy: { createdAt: 'desc' },
    select: attachmentPublicSelect,
  })
  return Response.json(atts)
}

export async function POST(req: NextRequest, props: Params) {
  const params = await props.params
  const { user, workspaceId } = await requireUser()
  if (!workspaceId) {
    return Response.json({ error: 'Select a workspace first' }, { status: 400 })
  }
  const projectWhere = await projectWhereForUser(user.id)
  const task = await prisma.task.findFirst({ where: { id: params.id, project: projectWhere } })
  if (!task) return Response.json({ error: 'Not found' }, { status: 404 })
  const canEdit = await ensureProjectPermission(user, task.projectId, 'EDIT')
  if (!canEdit) return Response.json({ error: 'Read-only access' }, { status: 403 })

  // Reject oversized bodies before buffering them (when the client declares a length).
  const declared = Number(req.headers.get('content-length') || 0)
  if (declared > MAX_ATTACHMENT_BYTES + 64 * 1024) {
    return Response.json({ error: `File is too large (max ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB)` }, { status: 413 })
  }

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return Response.json({ error: 'Invalid upload' }, { status: 400 })
  }
  const file = form.get('file')
  if (!file || typeof file === 'string') return Response.json({ error: 'file required' }, { status: 400 })
  if (file.size === 0) return Response.json({ error: 'File is empty' }, { status: 400 })
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return Response.json({ error: `File is too large (max ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB)` }, { status: 413 })
  }

  const buffer = Buffer.from(await file.arrayBuffer())
  const filename = file.name || 'file'
  const mimeType = file.type || 'application/octet-stream'
  const id = `c${randomBytes(12).toString('hex')}`
  const storagePath = attachmentKey(params.id, id, filename)

  try {
    await ensureAttachmentsBucket()
    const supabase = getSupabaseAdmin()
    const { error } = await supabase.storage
      .from(ATTACHMENTS_BUCKET)
      .upload(storagePath, buffer, { contentType: mimeType, upsert: false })
    if (error) throw error
  } catch (e) {
    console.error('Attachment upload to storage failed', e)
    return Response.json({ error: 'Could not store the file. Please try again.' }, { status: 502 })
  }

  try {
    const att = await prisma.attachment.create({
      data: {
        id,
        taskId: params.id,
        filename,
        url: attachmentDownloadUrl(id),
        storagePath,
        size: buffer.length,
        mimeType,
        uploadedById: user.id,
      },
      select: attachmentPublicSelect,
    })
    return Response.json(att, { status: 201 })
  } catch (e) {
    console.error('Attachment row insert failed', e)
    await removeAttachmentFiles([storagePath])
    return Response.json({ error: 'Could not save the attachment' }, { status: 500 })
  }
}
