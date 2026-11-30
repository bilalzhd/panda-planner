import { sendDirectMessageEmail } from '@/lib/email'
import { requireEmailAdmin, resolveTestRecipient } from '@/lib/email-guard'

export const dynamic = 'force-dynamic'

// Workspace admins only; sends a test message to the admin's own address (or EMAIL_TEST_TO).
export async function GET(req: Request) {
  const guard = await requireEmailAdmin()
  if (!guard.ok) return guard.response

  const { searchParams } = new URL(req.url)
  const recipient = resolveTestRecipient(searchParams.get('to'), guard.user.email)
  if (!recipient.ok) return Response.json({ error: recipient.error }, { status: 400 })

  try {
    await sendDirectMessageEmail({
      to: recipient.to,
      sender: { name: 'Test Sender', email: 'noreply@example.com' },
      content: 'This is a test message from PandaPlanner.',
    })
    return Response.json({ ok: true, to: recipient.to })
  } catch (e: any) {
    return Response.json({ ok: false, error: e?.message || String(e) }, { status: 500 })
  }
}
