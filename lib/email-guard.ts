import { requireUser } from '@/lib/tenant'

type Guard =
  | { ok: true; user: Awaited<ReturnType<typeof requireUser>>['user'] }
  | { ok: false; response: Response }

/**
 * Diagnostic email endpoints can make the server send mail from our account, so they must be
 * limited to signed-in workspace admins (they used to be reachable by anyone for /test).
 */
export async function requireEmailAdmin(): Promise<Guard> {
  try {
    const { user, isWorkspaceAdmin } = await requireUser()
    if (!isWorkspaceAdmin) {
      return { ok: false, response: Response.json({ error: 'Forbidden' }, { status: 403 }) }
    }
    return { ok: true, user }
  } catch (e: any) {
    if (e?.message === 'Unauthorized') {
      return { ok: false, response: Response.json({ error: 'Unauthorized' }, { status: 401 }) }
    }
    throw e
  }
}

/**
 * A test mail may only go to the admin's own address or the configured EMAIL_TEST_TO, never to an
 * arbitrary `?to=` value (that would turn the endpoint into a mail relay).
 */
export function resolveTestRecipient(
  requested: string | null | undefined,
  adminEmail: string | null | undefined,
): { ok: true; to: string } | { ok: false; error: string } {
  const allowed = [adminEmail, process.env.EMAIL_TEST_TO]
    .map((v) => (v || '').trim().toLowerCase())
    .filter(Boolean)
  const wanted = (requested || '').trim().toLowerCase()
  if (!wanted) {
    return allowed[0] ? { ok: true, to: allowed[0] } : { ok: false, error: 'No recipient available for this account' }
  }
  if (!allowed.includes(wanted)) {
    return { ok: false, error: 'Test emails can only be sent to your own address or EMAIL_TEST_TO' }
  }
  return { ok: true, to: wanted }
}
