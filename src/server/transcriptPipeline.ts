import {
  TRANSCRIBE_UPSTREAM_URL,
  transcribeApiKey,
} from '@/lib/transcribe-config'
import {
  normalizeSegments,
  transcriptDuration,
  type TranscriptMeta,
  type TranscriptRecord,
  type TranscriptSegment,
} from '@/lib/transcript'

import {
  getTranscript,
  listPending,
  saveMeta,
  saveTranscript,
  setResolvedAudioUrl,
  type StoredTranscript,
  type TranscriptMetaInput,
} from './transcriptStore'
import { resolveEpisodeAudio } from './xiaoyuzhouAudio'

/**
 * The part of transcription that can run without a browser: fetch the
 * episode's audio, upload it, wait for the service, store the result. Shared
 * by the manual client-driven flow (the browser uploads the file it already
 * has) and the server-side run used when the browser cannot or will not wait.
 */

const DOWNLOAD_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  referer: 'https://www.xiaoyuzhoufm.com/',
  accept: '*/*',
}

const UPLOAD_TIMEOUT = 10 * 60 * 1000
const READ_TIMEOUT = 20_000
const POLL_INTERVAL = 2000
/** A single server-side run gives up after this long; the next visit retries. */
const RUN_TIMEOUT = 30 * 60 * 1000

// Read at call time: the pipeline is imported by Vite's SSR worker, where the
// environment of the dev server process is not always in scope.
function upstreamBase(): string {
  return TRANSCRIBE_UPSTREAM_URL.replace(/\/+$/, '')
}

/**
 * Outbound calls run on their own signal rather than the incoming request's:
 * when a browser closes the page mid-run, the server keeps going and the
 * finished transcript still lands in the shared cache. The request's own
 * controller is only read, never propagated downstream.
 */
function detachedSignal(timeoutMs: number): AbortSignal {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()
  return controller.signal
}

function upstreamErrorMessage(payload: unknown, fallback: string): string {
  const detail = (payload as { detail?: unknown } | null)?.detail
  if (typeof detail === 'string' && detail.trim()) {
    return detail.trim()
  }
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { msg?: unknown } | undefined
    if (typeof first?.msg === 'string') {
      return first.msg
    }
  }
  return fallback
}

async function readJsonSafe(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

/** GET JSON from the service. */
async function getUpstream(
  path: string,
): Promise<{ status: number; payload: unknown }> {
  const response = await fetch(`${upstreamBase()}${path}`, {
    headers: { 'x-api-key': transcribeApiKey() },
    signal: detachedSignal(READ_TIMEOUT),
  })
  return { status: response.status, payload: await readJsonSafe(response) }
}

function extensionOf(url: string): string {
  try {
    const path = new URL(url).pathname
    const dot = path.lastIndexOf('.')
    return dot >= 0 ? path.slice(dot + 1).toLowerCase() : ''
  } catch {
    return ''
  }
}

/** Downloads the audio into memory; the worker has no browser to stream. */
export async function fetchAudio(url: string): Promise<Blob | null> {
  try {
    const response = await fetch(url, {
      headers: DOWNLOAD_HEADERS,
      signal: detachedSignal(15 * 60 * 1000),
    })
    if (!response.ok) {
      return null
    }
    return await response.blob()
  } catch {
    return null
  }
}

export interface SubmitResult {
  taskId: string
  status: string
}

export async function submitAudio(
  blob: Blob,
  filename: string,
): Promise<SubmitResult> {
  const body = new FormData()
  body.append('file', blob, filename)
  const response = await fetch(`${upstreamBase()}/transcribe`, {
    method: 'POST',
    headers: { 'x-api-key': transcribeApiKey() },
    body,
    signal: detachedSignal(UPLOAD_TIMEOUT),
  })
  const payload = await readJsonSafe(response)
  if (response.status < 200 || response.status >= 300) {
    throw new Error(
      upstreamErrorMessage(payload, `提交转译失败（HTTP ${response.status}）`),
    )
  }
  const record = payload as { task_id?: unknown; status?: unknown } | null
  if (typeof record?.task_id !== 'string' || !record.task_id) {
    throw new Error('转译服务返回了无效的任务编号')
  }
  return {
    taskId: record.task_id,
    status: typeof record.status === 'string' ? record.status : 'queued',
  }
}

function isFinished(status: string): boolean {
  return status === 'completed' || status === 'done' || status === 'success'
}

/** Waits for a task, then reads its segments; throws when it fails. */
export async function awaitResult(taskId: string): Promise<{
  segments: TranscriptSegment[]
  durationSec: number
  filename: string
}> {
  const deadline = Date.now() + RUN_TIMEOUT

  for (;;) {
    const { status, payload } = await getUpstream(`/task/${taskId}`)
    if (status === 404) {
      throw new Error('任务不存在')
    }
    if (status < 200 || status >= 300) {
      throw new Error(
        upstreamErrorMessage(payload, `获取转译进度失败（HTTP ${status}）`),
      )
    }
    const value =
      typeof (payload as { status?: unknown } | null)?.status === 'string'
        ? String((payload as { status: string }).status)
        : 'queued'

    if (value === 'failed' || value === 'error') {
      throw new Error('转译失败')
    }
    if (isFinished(value)) {
      break
    }
    if (Date.now() > deadline) {
      throw new Error('转译超时')
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL))
  }

  const result = await getUpstream(`/task/${taskId}/result`)
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`获取转译结果失败（HTTP ${result.status}）`)
  }
  const segments = normalizeSegments(result.payload)
  return {
    segments,
    durationSec: transcriptDuration(result.payload, segments),
    filename:
      typeof (result.payload as { filename?: unknown } | null)?.filename === 'string'
        ? String((result.payload as { filename: string }).filename)
        : '',
  }
}

/** Converts a stored row into the shape the client reads. */
export function toClientRecord(stored: StoredTranscript): TranscriptRecord {
  return {
    taskId: stored.taskId,
    segments: stored.segments,
    durationSec: stored.durationSec,
    updatedAt: stored.updatedAt,
    title: stored.title || undefined,
    podcast: stored.podcast || undefined,
    cover: stored.cover || undefined,
    src: stored.src || undefined,
    origin: 'remote',
  }
}

export function metaFromStored(stored: StoredTranscript | null): TranscriptMeta {
  return stored
    ? {
        title: stored.title || undefined,
        podcast: stored.podcast || undefined,
        cover: stored.cover || undefined,
        src: stored.src || undefined,
        duration: stored.duration || undefined,
      }
    : {}
}

/** Best audio URL we know for an episode, resolving the page if needed. */
async function audioUrlFor(eid: string, stored: StoredTranscript | null): Promise<string | null> {
  for (const candidate of [stored?.resolvedAudioUrl, stored?.audioUrl, stored?.src]) {
    if (candidate) {
      return candidate
    }
  }
  const resolved = await resolveEpisodeAudio(eid)
  if (resolved) {
    setResolvedAudioUrl(eid, resolved)
  }
  return resolved
}

/**
 * Runs the whole thing for one episode on the server. Used when the browser
 * cannot download the audio itself, when it gives up waiting, and by the
 * background worker for episodes that were seen but never finished.
 */
export async function transcribeOnServer(
  eid: string,
  meta: TranscriptMetaInput | null = null,
): Promise<TranscriptRecord | null> {
  const stored = getTranscript(eid)
  if (stored && stored.segments.length > 0) {
    return toClientRecord(stored)
  }

  const audioUrl = await audioUrlFor(eid, stored)
  if (!audioUrl) {
    return null
  }
  const blob = await fetchAudio(audioUrl)
  if (!blob) {
    return null
  }

  const base = stored?.title || meta?.title || eid
  const uploadName = `${base.replace(
    /\.(aac|amr|flac|m4a|mp3|mp4|ogg|opus|wav|webm|wma)$/i,
    '',
  )}.${extensionOf(audioUrl) || 'mp3'}`

  const task = await submitAudio(blob, uploadName)
  const result = await awaitResult(task.taskId)

  const episodeMeta: TranscriptMetaInput = {
    title: meta?.title ?? stored?.title ?? '',
    podcast: meta?.podcast ?? stored?.podcast ?? '',
    cover: meta?.cover ?? stored?.cover ?? '',
    src: meta?.src ?? stored?.src ?? '',
    duration: meta?.duration || stored?.duration || 0,
  }

  if (result.segments.length === 0) {
    // Nothing recognisable (silence, music only): keep the page info and stop
    // the worker from picking this episode up again.
    saveMeta(eid, episodeMeta)
    return null
  }

  saveTranscript(
    eid,
    {
      taskId: task.taskId,
      segments: result.segments,
      durationSec: result.durationSec || episodeMeta.duration || 0,
    },
    episodeMeta,
  )

  const fresh = getTranscript(eid)
  return fresh ? toClientRecord(fresh) : null
}

/** Episode ids that were seen but never finished; the worker walks these. */
export function pendingEpisodeIds(limit: number): string[] {
  return listPending(limit).map((row) => row.eid)
}
