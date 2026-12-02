// API route — POST /api/insights
// Fetches all sales data from Supabase, sends it to Claude,
// and streams back structured business insights.
import Anthropic from '@anthropic-ai/sdk'
import { supabase } from '../../lib/supabase'
import { checkAiRateLimit } from '../../lib/rateLimit'

// Initialize the Anthropic client — reads ANTHROPIC_API_KEY from .env.local
const anthropic = new Anthropic()

export async function POST(request: Request) {
  const { session_id } = await request.json()

  if (typeof session_id !== 'string' || !session_id || session_id.length > 100) {
    return Response.json({ error: 'Invalid session_id' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('sales')
    .select('*')
    .eq('session_id', session_id)

  if (error || !data || data.length === 0) {
    return Response.json({ error: 'No sales data found. Upload a CSV first.' }, { status: 400 })
  }

  // Format the data as a compact CSV string to send to Claude.
  // We don't send the full JSON — CSV is more token-efficient.
  const csvRows = [
    'date,product,brand,category,units,revenue',
    ...data.map((r) =>
      `${r.date},${r.product},${r.brand},${r.category},${r.units},${r.revenue}`
    ),
  ].join('\n')

  // Stop here if this visitor has used up their AI requests for the day
  const limited = await checkAiRateLimit(request, session_id)
  if (limited) return limited

  // Use the Vercel streaming response pattern.
  // ReadableStream lets us push Claude's output to the browser token by token
  // instead of waiting for the full response.
  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder()

      // Stream the Claude response
      // claude-opus-4-8 is the default — most capable model
      // thinking: adaptive lets Claude decide when to reason deeply
      const claudeStream = anthropic.messages.stream({
        model: 'claude-opus-4-8',
        max_tokens: 1024,
        thinking: { type: 'adaptive' },
        system: `You are a retail business analyst. Analyze sales data and return exactly 4 insights.
Format your response as exactly 4 items, each on its own line, starting with a relevant emoji.
Be specific — use actual numbers and brand names from the data.
Example format:
🏆 Channel Islands leads revenue at $2,050 (37% of total).
📉 FCS accessories show declining units — 2 sold in Feb vs 4 in Jan.
📈 Wetsuit sales grew 54% from January to February.
🔁 Boardshorts are the highest-volume category at 15 units sold.`,
        messages: [
          {
            role: 'user',
            content: `Here is the sales data:\n\n${csvRows}\n\nGenerate 4 business insights.`,
          },
        ],
      })

      // As each text chunk arrives from Claude, push it to the browser
      for await (const event of claudeStream) {
        if (
          event.type === 'content_block_delta' &&
          event.delta.type === 'text_delta'
        ) {
          controller.enqueue(encoder.encode(event.delta.text))
        }
      }

      controller.close()
    },
  })

  // Return the stream as a plain text response
  return new Response(stream, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
