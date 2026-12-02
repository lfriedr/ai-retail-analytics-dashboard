// Limits how many AI requests (insights + questions) each visitor can make per day,
// so a single person or bot can't run up the Anthropic bill.
// Counts are stored in Supabase — see supabase/ai_rate_limit.sql for the table setup.
import { createHash } from 'crypto'
import { supabase } from './supabase'

// Change these to adjust the limits
export const SESSION_LIMIT_PER_DAY = 10 // per browser session
export const IP_LIMIT_PER_DAY = 20 // per network (a bit higher, since people can share an IP)

// Gets the visitor's IP address. On Vercel the real client IP is the first
// entry in the x-forwarded-for header.
export function getClientIp(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0].trim()
    if (first) return first
  }
  return headers.get('x-real-ip')?.trim() || 'unknown'
}

// We store a hash of the IP rather than the IP itself
function hashIp(ip: string): string {
  return createHash('sha256').update(ip).digest('hex')
}

// Returns an error Response if the visitor is over the limit (or the check fails),
// or null if the request is allowed.
export async function checkAiRateLimit(
  request: Request,
  sessionId: string
): Promise<Response | null> {
  const { data: allowed, error } = await supabase.rpc('check_ai_limit', {
    p_session_id: sessionId,
    p_ip_hash: hashIp(getClientIp(request.headers)),
    p_session_limit: SESSION_LIMIT_PER_DAY,
    p_ip_limit: IP_LIMIT_PER_DAY,
  })

  if (error) {
    // Fail closed: if we can't check the limit, don't call the AI
    console.error('Rate limit check failed:', JSON.stringify(error, null, 2))
    return Response.json(
      { error: 'AI is temporarily unavailable. Please try again later.' },
      { status: 503 }
    )
  }

  if (!allowed) {
    return Response.json(
      {
        error: `You've reached the limit of ${SESSION_LIMIT_PER_DAY} AI requests per day. Please try again tomorrow.`,
      },
      { status: 429 }
    )
  }

  return null
}
