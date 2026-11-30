import { NextResponse } from 'next/server'
import type { NextFetchEvent, NextRequest } from 'next/server'
import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server'

// The app lives on planner.merakommunikation.se (Clerk production only recognises that domain).
// Redirect the old Netlify address *before* Clerk runs: otherwise Clerk answers protected paths on
// the old host with a sign-in redirect that carries the old host as the return address, and
// netlify.toml's redirect rule never gets a chance. 308 keeps the method and the path/query.
const OLD_HOST = 'meraplanner.netlify.app'
const NEW_ORIGIN = 'https://planner.merakommunikation.se'

// Public routes that do not require authentication
const isPublicRoute = createRouteMatcher([
  '/',
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/api/cron/seo-weekly-report', // protected by CRON_SECRET inside the route
])

const clerk = clerkMiddleware(async (auth, req) => {
  if (isPublicRoute(req)) return
  await auth.protect()
})

export default function middleware(req: NextRequest, event: NextFetchEvent) {
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '').split(':')[0].toLowerCase()
  if (host === OLD_HOST) {
    return NextResponse.redirect(new URL(req.nextUrl.pathname + req.nextUrl.search, NEW_ORIGIN), 308)
  }
  return clerk(req, event)
}

export const config = {
  // Recommended matcher from Clerk docs to cover pages and API
  matcher: [
    '/((?!.+\\.[\\w]+$|_next).*)',
    '/',
    '/(api|trpc)(.*)'
  ],
}
