import { createFileRoute } from '@tanstack/react-router'

import {
  TRANSCRIBE_UPSTREAM_URL,
  transcribeApiKey,
} from '@/lib/transcribe-config'

/**
 * Thin same-origin proxy for the transcription service.
 *
 * The browser never sees the upstream base URL or API key: uploads are streamed
 * through `POST /api/transcribe`, status and results are read back by task id,
 * and finished SRT/TXT files are downloaded through the same route. Keeping the
 * key on the server also avoids the CORS and mixed-content issues that a direct
 * browser call to an internal host would run into.
 */

// Read on every request: environment variables are only guaranteed at runtime.
const upstreamBase = (): string => TRANSCRIBE_UPSTREAM_URL.replace(/\/+$/, '')
const apiKey = transcribeApiKey

/** The service rejects anything else; refusing early keeps uploads honest. */
const AUDIO_EXTENSIONS = new Set([
  'aac',
  'amr',
  'flac',
  'm4a',
  'mp3',
  'mp4',
  'ogg',
  'opus',
  'wav',
  'webm',
  'wma',
])

const TASK_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

const UPSTREAM_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'application/json',
}

function upstreamUrl(path: string): string {
  return `${upstreamBase()}${path}`
}

function authHeaders(): HeadersInit {
  return { ...UPSTREAM_HEADERS, 'x-api-key': apiKey() }
}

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

/** Turns FastAPI's `{detail: string | object[]}` into something readable. */
async function upstreamError(response: Response, fallback: string): Promise<string> {
  try {
    const payload = (await response.json()) as { detail?: unknown }
    const detail = payload?.detail
    if (typeof detail === 'string' && detail.trim()) {
      return detail.trim()
    }
    if (Array.isArray(detail) && detail.length > 0) {
      const first = detail[0] as { msg?: unknown } | undefined
      if (typeof first?.msg === 'string' && first.msg.trim()) {
        return first.msg.trim()
      }
    }
  } catch {
    // The body was not JSON; fall through to the fallback message.
  }
  return fallback
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.')
  return dot >= 0 ? filename.slice(dot + 1).toLowerCase() : ''
}

function contentDisposition(filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  )

  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`
}

/**
 * Uploads stay open for a long time: the audio is usually fetched from the
 * browser's cache (re-encoding on the server is the slow part). The client
 * aborts the upload well before this if the user switches episodes.
 */
const UPLOAD_TIMEOUT = 10 * 60 * 1000
const READ_TIMEOUT = 20_000

async function handleUpload(request: Request): Promise<Response> {
  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return fail('没有收到音频文件', 400)
  }

  const file = form.get('file')
  if (!(file instanceof File) || file.size === 0) {
    return fail('没有收到音频文件', 400)
  }

  if (!AUDIO_EXTENSIONS.has(extensionOf(file.name))) {
    return fail('暂不支持这种音频格式', 415)
  }

  const body = new FormData()
  body.append('file', file, file.name || 'audio.mp3')

  let upstream: Response
  try {
    upstream = await fetch(upstreamUrl('/transcribe'), {
      method: 'POST',
      headers: authHeaders(),
      body,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT),
    })
  } catch {
    return fail('转译服务暂时不可用，请稍后重试', 502)
  }

  if (!upstream.ok) {
    return fail(
      await upstreamError(upstream, `转译任务提交失败（HTTP ${upstream.status}）`),
      upstream.status >= 500 ? 502 : upstream.status,
    )
  }

  const payload = (await upstream.json().catch(() => null)) as {
    task_id?: unknown
    status?: unknown
    duration_sec?: unknown
  } | null
  const taskId = payload?.task_id

  if (typeof taskId !== 'string' || !taskId) {
    return fail('转译服务返回了无效的任务编号', 502)
  }

  return json({
    ok: true,
    taskId,
    status: typeof payload?.status === 'string' ? payload.status : 'queued',
    durationSec:
      typeof payload?.duration_sec === 'number' &&
      Number.isFinite(payload.duration_sec)
        ? payload.duration_sec
        : 0,
  })
}

async function handleTask(taskId: string): Promise<Response> {
  let upstream: Response
  try {
    upstream = await fetch(upstreamUrl(`/task/${taskId}`), {
      headers: authHeaders(),
      signal: AbortSignal.timeout(READ_TIMEOUT),
    })
  } catch {
    return fail('获取转译进度失败', 502)
  }

  if (upstream.status === 404) {
    return json({ ok: false, missing: true, error: '任务不存在' }, 404)
  }
  if (!upstream.ok) {
    return fail(
      await upstreamError(upstream, `获取转译进度失败（HTTP ${upstream.status}）`),
      502,
    )
  }

  const payload = (await upstream.json().catch(() => null)) as Record<
    string,
    unknown
  > | null
  if (!payload) {
    return fail('转译服务返回了无效的数据', 502)
  }

  // Pass the task state through as-is; the client decides what each stage means.
  const progress = payload.progress
  return json({
    ...payload,
    ok: true,
    status: typeof payload.status === 'string' ? payload.status : 'queued',
    progress:
      typeof progress === 'number' && Number.isFinite(progress)
        ? Math.min(100, Math.max(0, progress))
        : 0,
    stage: typeof payload.stage === 'string' ? payload.stage : '',
  })
}

async function handleResult(taskId: string): Promise<Response> {
  let upstream: Response
  try {
    upstream = await fetch(upstreamUrl(`/task/${taskId}/result`), {
      headers: authHeaders(),
      signal: AbortSignal.timeout(READ_TIMEOUT),
    })
  } catch {
    return fail('获取转译结果失败', 502)
  }

  if (!upstream.ok) {
    return fail(
      await upstreamError(upstream, `获取转译结果失败（HTTP ${upstream.status}）`),
      upstream.status === 404 ? 404 : 502,
    )
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

async function handleDownload(taskId: string, format: string): Promise<Response> {
  if (format !== 'srt' && format !== 'txt') {
    return fail('不支持的导出格式', 400)
  }

  let upstream: Response
  try {
    upstream = await fetch(upstreamUrl(`/task/${taskId}/download/${format}`), {
      headers: { ...authHeaders(), accept: '*/*' },
      signal: AbortSignal.timeout(READ_TIMEOUT),
    })
  } catch {
    return fail('下载转译文件失败', 502)
  }

  if (!upstream.ok || !upstream.body) {
    await upstream.body?.cancel()
    return fail(
      `下载转译文件失败（HTTP ${upstream.status}）`,
      upstream.status === 404 ? 404 : 502,
    )
  }

  const headers = new Headers()
  headers.set(
    'content-type',
    upstream.headers.get('content-type') ||
      (format === 'srt' ? 'application/x-subrip' : 'text/plain'),
  )
  const contentLength = upstream.headers.get('content-length')
  if (contentLength) {
    headers.set('content-length', contentLength)
  }
  headers.set(
    'content-disposition',
    contentDisposition(`转译-${taskId.slice(0, 8)}.${format}`),
  )
  headers.set('cache-control', 'private, max-age=3600')
  headers.set('x-content-type-options', 'nosniff')

  return new Response(upstream.body, { status: 200, headers })
}

/**
 * `{ type: 'server-result' | 'server-retry', id }`: the server runs this
 * episode itself (fetch audio, upload, poll) and stores the result in the
 * shared cache. The browser waits on the same request for the outcome.
 */
async function handleServerRun(request: Request): Promise<Response> {
  const body: unknown = await request.json()


  const input = body as { type?: unknown; id?: unknown } | null
  const type = typeof input?.type === 'string' ? input.type : ''
  const id = typeof input?.id === 'string' ? input.id : ''

  if (type !== 'server-result' && type !== 'server-retry') {
    return fail('未知的请求类型', 400)
  }

  const { isValidEpisodeId } = await import('@/server/transcriptStore')
  if (!isValidEpisodeId(id)) {
    return fail('单集编号无效', 400)
  }

  const { transcribeOnServer } = await import('@/server/transcriptPipeline')
  const record = await transcribeOnServer(id)
  if (!record && type === 'server-result') {
    return fail('服务器暂时无法为这一集完成转译，请稍后重试', 502)
  }
  // A retry may legitimately find nothing readable; that is not an error.
  return json({ ok: true, record })
}

export const Route = createFileRoute('/api/transcribe')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        // Long server-side work is posted as JSON; an audio upload is
        // multipart. Only the content type is inspected, so the audio body is
        // never touched twice.
        const type = request.headers.get('content-type') ?? ''
        if (!type.includes('application/json')) {
          return handleUpload(request)
        }
        try {
          return await handleServerRun(request)
        } catch (error) {
          return fail(
            error instanceof Error ? error.message : '服务器转译失败',
            502,
          )
        }
      },

      GET: async ({ request }) => {
        const requestUrl = new URL(request.url)
        const taskId = requestUrl.searchParams.get('task') ?? ''
        const kind = requestUrl.searchParams.get('kind') ?? 'status'

        if (!TASK_ID_PATTERN.test(taskId)) {
          return fail('任务编号无效', 400)
        }

        switch (kind) {
          case 'status':
            return handleTask(taskId)
          case 'result':
            return handleResult(taskId)
          case 'download':
            return handleDownload(taskId, requestUrl.searchParams.get('format') ?? '')
          default:
            return fail('未知的请求类型', 400)
        }
      },
    },
  },
})
