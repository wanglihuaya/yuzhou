import { createFileRoute } from '@tanstack/react-router'

/**
 * Shared transcript cache, keyed by episode id. The first visitor to finish
 * an episode stores it here (PUT); everyone after reads it (GET) and nothing
 * is transcribed again.
 *
 * PUT carries both the finished transcript (when this browser ran it) and the
 * episode's page info. Episode ids without segments are "seen but unfinished":
 * the server-side retry and the background worker work through those.
 */

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function fail(message: string, status = 400): Response {
  return json({ ok: false, error: message }, status)
}

async function readBody(request: Request): Promise<unknown> {
  const raw = await request.text()
  if (raw.length > 8 * 1024 * 1024) {
    return undefined
  }
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

export const Route = createFileRoute('/api/transcripts')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const eid = new URL(request.url).searchParams.get('id') ?? ''
        const {
          getTranscript,
          isValidEpisodeId,
        } = await import('@/server/transcriptStore')
        const { toClientRecord } = await import('@/server/transcriptPipeline')

        if (!isValidEpisodeId(eid)) {
          return fail('单集编号无效')
        }

        const stored = getTranscript(eid)
        if (!stored || stored.segments.length === 0) {
          // Reporting "no transcript" also says the store is reachable.
          return json({ ok: true, record: null })
        }
        return json({ ok: true, record: toClientRecord(stored) })
      },

      PUT: async ({ request }) => {
        const eid = new URL(request.url).searchParams.get('id') ?? ''
        const {
          getTranscript,
          isValidEpisodeId,
          readMeta,
          readTranscript,
          saveMeta,
          saveTranscript,
        } = await import('@/server/transcriptStore')
        const { toClientRecord } = await import('@/server/transcriptPipeline')

        if (!isValidEpisodeId(eid)) {
          return fail('单集编号无效')
        }

        const body = await readBody(request)
        if (body === undefined) {
          return fail('请求内容无效')
        }

        const meta = readMeta(body)
        if (meta) {
          // Always keep the page info so a later retry can run server-side.
          saveMeta(eid, meta)
        }

        const transcript = readTranscript(body)
        if (transcript) {
          if (!saveTranscript(eid, transcript, meta)) {
            return fail('服务端缓存写入失败', 500)
          }
          const stored = getTranscript(eid)
          return json({
            ok: true,
            stored: stored ? toClientRecord(stored) : null,
          })
        }

        // Meta-only save (or a body with no usable segments): still fine.
        return json({ ok: true, stored: null })
      },
    },
  },
})
