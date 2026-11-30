import { prisma } from '@/lib/prisma'
import { NextRequest } from 'next/server'
import { requireUser, projectWhereForUser } from '@/lib/tenant'
import { ATTACHMENTS_BUCKET, getSupabaseAdmin } from '@/lib/supabase'
import { SIGNED_URL_TTL_SECONDS } from '@/lib/attachments'

export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string }> }

// Authenticated download: checks the caller can see the task's project, then redirects to a
// short-lived signed URL so the file bytes never pass through the function.
export async function GET(_req: NextRequest, props: Params) {
  const params = await props.params
  const { user, workspaceId } = await requireUser()
  if (!workspaceId) {
    return Response.json({ error: 'Select a workspace first' }, { status: 400 })
  }
  const projectWhere = await projectWhereForUser(user.id)
  const att = await prisma.attachment.findFirst({
    where: { id: params.id, task: { project: projectWhere } },
    select: { filename: true, storagePath: true },
  })
  if (!att) return Response.json({ error: 'Not found' }, { status: 404 })
  if (!att.storagePath) {
    return Response.json({ error: 'This file was uploaded before attachments moved to cloud storage and is no longer available. Please upload it again.' }, { status: 410 })
  }
  try {
    const supabase = getSupabaseAdmin()
    const { data, error } = await supabase.storage
      .from(ATTACHMENTS_BUCKET)
      .createSignedUrl(att.storagePath, SIGNED_URL_TTL_SECONDS, { download: att.filename })
    if (error || !data?.signedUrl) throw error || new Error('No signed URL')
    return new Response(null, {
      status: 302,
      headers: { Location: data.signedUrl, 'Cache-Control': 'private, no-store' },
    })
  } catch (e) {
    console.error('Attachment signed URL failed', e)
    return Response.json({ error: 'Could not open the file' }, { status: 502 })
  }
}
