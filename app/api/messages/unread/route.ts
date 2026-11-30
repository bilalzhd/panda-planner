import { prisma } from '@/lib/prisma'
import { requireUser } from '@/lib/tenant'

export const dynamic = 'force-dynamic'

// Unread direct messages for the badge in the mobile footer nav (polled every 20 s).
export async function GET() {
  const { user } = await requireUser()
  const count = await prisma.userMessage.count({ where: { receiverId: user.id, readAt: null } })
  return Response.json({ count }, { headers: { 'Cache-Control': 'no-store' } })
}
