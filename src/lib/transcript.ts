/**
 * Client-side helpers for episode transcripts.
 *
 * Everything goes through the same-origin `/api/transcribe` proxy, which talks
 * to the transcription service with the API key kept on the server. Results are
 * cached in localStorage per episode so a transcript is only paid for once.
 */

export interface TranscriptSegment {
  /** Seconds from the start of the audio. */
  start: number
  /** Seconds from the start of the audio; never before `start`. */
  end: number
  /** Speaker label from the service, e.g. 说话人1; may be empty. */
  speaker: string
  text: string
}

/**
 * Task states as the service reports them. Its `status` field is inconsistent
 * by context: the `/transcribe` response says `queued`, polling switches to
 * `processing`, and a finished task reads `done` (not the `completed` in the
 * docs), so both spellings are accepted.
 */
export type TranscriptStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'done'
  | 'failed'

export interface TranscriptTaskState {
  taskId: string
  status: TranscriptStatus
  /** 0–100. */
  progress: number
  /** Human-readable stage from the service, e.g. 识别中. */
  stage: string
}

export interface TranscriptMeta {
  title?: string
  podcast?: string
  cover?: string
  /** Direct audio URL, kept so a failed run can be retried from the server. */
  src?: string
  duration?: number
}

export interface TranscriptRecord extends TranscriptMeta {
  taskId: string
  /** All completed segments, in playback order. */
  segments: TranscriptSegment[]
  durationSec: number
  updatedAt: number
  /** Where the record came from in this session; not stored. */
  origin?: 'remote' | 'local'
}

/** What the client sends along with a lookup or a save. */
export type TranscriptJobMeta = TranscriptMeta

export interface TranscriptLookup {
  ok: boolean
  /** Local copy; `null` when this browser has not cached the episode. */
  record: TranscriptRecord | null
  /** Server copy — shared by every visitor. */
  remote: TranscriptRecord | null
  error?: string
}

export class TranscriptError extends Error {
  /** The cached task id no longer exists upstream; the caller should resubmit. */
  missing: boolean

  constructor(message: string, missing = false) {
    super(message)
    this.name = 'TranscriptError'
    this.missing = missing
  }
}

/** Service statuses that mean the run is over, in either spelling. */
export function isFinishedStatus(status: string): boolean {
  return status === 'completed' || status === 'done' || status === 'success'
}

function toNumber(value: unknown): number {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return NaN
  }
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number : NaN
}

const MILLISECOND_FIELDS = new Set(['start_ms', 'end_ms'])

/** Converts one raw timestamp to seconds, honouring the millisecond convention. */
function toSeconds(value: unknown, field: string): number {
  const number = toNumber(value)
  if (!Number.isFinite(number)) {
    return NaN
  }
  if (MILLISECOND_FIELDS.has(field)) {
    return number / 1000
  }
  return Number.isInteger(number) ? number / 1000 : number
}

/**
 * Accepts the documented `{segments: [{start, end, speaker, text}]}` shape and
 * tolerates a few common variants (plain arrays, `result`/`data` wrappers).
 *
 * The live service reports `start`/`end` in milliseconds despite the seconds
 * shown in its docs (`{"start": 900, "end": 5040}` means 0.9s–5.04s for a
 * 16-second clip), so integer timestamps are read as milliseconds and any
 * explicitly fractional value as seconds.
 */
export function normalizeSegments(payload: unknown): TranscriptSegment[] {
  const root = payload as
    | { segments?: unknown; result?: unknown; data?: unknown; duration_sec?: unknown }
    | unknown[]
    | null

  let list: unknown = root
  if (root && !Array.isArray(root) && typeof root === 'object') {
    list = root.segments ?? root.result ?? root.data ?? []
  }

  if (!Array.isArray(list)) {
    return []
  }

  const segments: TranscriptSegment[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const record = item as Record<string, unknown>
    const startRaw =
      record.start ?? record.start_sec ?? record.start_time ?? record.start_ms
    const endRaw = record.end ?? record.end_sec ?? record.end_time ?? record.end_ms
    const startField =
      record.start !== undefined
        ? 'start'
        : record.start_sec !== undefined
          ? 'start_sec'
          : record.start_time !== undefined
            ? 'start_time'
            : 'start_ms'
    const endField =
      record.end !== undefined
        ? 'end'
        : record.end_sec !== undefined
          ? 'end_sec'
          : record.end_time !== undefined
            ? 'end_time'
            : 'end_ms'

    const startSec = toSeconds(startRaw, startField)
    if (!Number.isFinite(startSec) || startSec < 0) {
      continue
    }
    let end = toSeconds(endRaw, endField)
    if (!Number.isFinite(end)) {
      end = startSec
    }
    end = Math.max(end, startSec)

    const text =
      typeof record.text === 'string'
        ? record.text
        : typeof record.content === 'string'
          ? record.content
          : ''
    const speaker =
      typeof record.speaker === 'string'
        ? record.speaker
        : typeof record.speaker_label === 'string'
          ? record.speaker_label
          : ''

    const trimmed = text.replace(/\s+/g, ' ').trim()
    if (!trimmed) {
      continue
    }

    segments.push({ start: startSec, end, speaker: speaker.trim(), text: trimmed })
  }

  segments.sort((a, b) => a.start - b.start)
  return segments
}

/**
 * Reported audio length, falling back to the last segment's end. The field is
 * a plain float in seconds (`6.0`), so it is not passed through the timestamp
 * heuristic.
 */
export function transcriptDuration(payload: unknown, segments: TranscriptSegment[]): number {
  const record = payload as { duration_sec?: unknown } | null
  const reported = record ? toNumber(record.duration_sec) : NaN
  if (Number.isFinite(reported) && reported > 0) {
    return reported
  }
  return segments.length > 0 ? segments[segments.length - 1].end : 0
}

function readError(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object') {
    const detail = (payload as { error?: unknown; detail?: unknown }).error
    if (typeof detail === 'string' && detail) {
      return detail
    }
    const nested = (payload as { detail?: unknown }).detail
    if (typeof nested === 'string' && nested) {
      return nested
    }
  }
  return fallback
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

export async function submitTranscript(
  file: Blob,
  filename: string,
  signal?: AbortSignal,
): Promise<{ taskId: string; status: TranscriptStatus; durationSec: number }> {
  const body = new FormData()
  body.append('file', file, filename)

  const response = await fetch('/api/transcribe', {
    method: 'POST',
    body,
    signal,
  })
  const payload = await readJson(response)

  if (!response.ok) {
    throw new TranscriptError(
      readError(payload, `转译任务提交失败（HTTP ${response.status}）`),
    )
  }

  const record = payload as { taskId?: unknown; status?: unknown; durationSec?: unknown } | null
  if (!record || typeof record.taskId !== 'string' || !record.taskId) {
    throw new TranscriptError('转译服务返回了无效的任务编号')
  }

  return {
    taskId: record.taskId,
    status: (record.status as TranscriptStatus) ?? 'queued',
    durationSec: toNumber(record.durationSec) || 0,
  }
}

export async function fetchTranscriptStatus(
  taskId: string,
  signal?: AbortSignal,
): Promise<TranscriptTaskState> {
  const response = await fetch(
    `/api/transcribe?kind=status&task=${encodeURIComponent(taskId)}`,
    { signal },
  )
  const payload = await readJson(response)

  if (response.status === 404) {
    throw new TranscriptError('任务不存在', true)
  }
  if (!response.ok) {
    throw new TranscriptError(
      readError(payload, `获取转译进度失败（HTTP ${response.status}）`),
    )
  }

  const record = payload as {
    status?: unknown
    progress?: unknown
    stage?: unknown
  } | null
  const status = (typeof record?.status === 'string' ? record.status : 'queued') as TranscriptStatus
  const progress = typeof record?.progress === 'number' ? record.progress : 0

  return {
    taskId,
    status,
    progress,
    stage: typeof record?.stage === 'string' ? record.stage : '',
  }
}

export async function fetchTranscriptResult(
  taskId: string,
  signal?: AbortSignal,
): Promise<TranscriptRecord> {
  const response = await fetch(
    `/api/transcribe?kind=result&task=${encodeURIComponent(taskId)}`,
    { signal },
  )
  const payload = await readJson(response)

  if (response.status === 404) {
    throw new TranscriptError('任务不存在', true)
  }
  if (!response.ok) {
    throw new TranscriptError(
      readError(payload, `获取转译结果失败（HTTP ${response.status}）`),
    )
  }

  const segments = normalizeSegments(payload)
  return {
    taskId,
    segments,
    durationSec: transcriptDuration(payload, segments),
    updatedAt: Date.now(),
  }
}

/* -------------------------------------------------------------------------- */
/* Local cache                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Bump when the shape of `TranscriptRecord` changes so old entries are dropped
 * instead of being read with the wrong fields.
 */
const CACHE_VERSION = 2
const CACHE_KEY = 'cosmos-archive:transcripts'
const CACHE_LIMIT = 20

interface CacheShape {
  version: number
  entries: Record<string, TranscriptRecord>
}

function readCache(): Record<string, TranscriptRecord> {
  if (typeof window === 'undefined') {
    return {}
  }
  try {
    const raw = window.localStorage.getItem(CACHE_KEY)
    if (!raw) {
      return {}
    }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    // The version-less shape from the first release is discarded on purpose:
    // its timestamps were not normalised.
    const cache = parsed as Partial<CacheShape>
    if (cache.version !== CACHE_VERSION || !cache.entries) {
      return {}
    }
    return cache.entries
  } catch {
    return {}
  }
}

function writeCache(entries: Record<string, TranscriptRecord>): void {
  const payload: CacheShape = { version: CACHE_VERSION, entries }
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(payload))
    return
  } catch {
    // Most likely over quota; retry without the oldest half.
  }

  const remaining = Object.keys(entries)
  if (remaining.length <= 1) {
    return
  }
  remaining
    .sort((a, b) => (entries[a]?.updatedAt ?? 0) - (entries[b]?.updatedAt ?? 0))
    .slice(0, Math.ceil(remaining.length / 2))
    .forEach((id) => delete entries[id])

  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(payload))
  } catch {
    // Storage is full or disabled; the transcript still renders for this session.
  }
}

/** Every cached transcript, keyed by episode id; `{}` outside the browser. */
export function loadAllCachedTranscripts(): Record<string, TranscriptRecord> {
  return readCache()
}

/** Shape check shared by the local cache and the server response. */
export function isTranscriptRecord(value: unknown): value is TranscriptRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const record = value as Partial<TranscriptRecord>
  return (
    typeof record.taskId === 'string' &&
    typeof record.updatedAt === 'number' &&
    typeof record.durationSec === 'number' &&
    Array.isArray(record.segments) &&
    record.segments.every(
      (segment) =>
        segment &&
        typeof segment.start === 'number' &&
        Number.isFinite(segment.start) &&
        typeof segment.text === 'string',
    )
  )
}

export function loadCachedTranscript(episodeId: string): TranscriptRecord | null {
  const record = readCache()[episodeId]
  if (!isTranscriptRecord(record)) {
    return null
  }
  return { ...record, origin: 'local' }
}

/* -------------------------------------------------------------------------- */
/* Server cache                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Transcripts are shared between visitors: the server keeps every finished
 * one in SQLite, so an episode is transcribed once for the whole site.
 */
export async function lookupTranscript(
  episodeId: string,
  meta: TranscriptMeta = {},
  signal?: AbortSignal,
): Promise<TranscriptLookup> {
  try {
    const response = await fetch(
      `/api/transcripts?id=${encodeURIComponent(episodeId)}`,
      { signal, cache: 'no-store' },
    )
    const payload = await readJson(response)
    if (!response.ok) {
      return {
        ok: false,
        record: null,
        remote: null,
        error: readError(payload, `查询转译缓存失败（HTTP ${response.status}）`),
      }
    }
    const remote = (payload as { record?: unknown } | null)?.record
    if (isTranscriptRecord(remote)) {
      return { ok: true, record: null, remote: { ...remote, origin: 'remote' } }
    }
    if (remote) {
      // A stored record with a broken shape is as good as no record.
      return { ok: true, record: null, remote: null }
    }

    // Nothing stored yet: remember the meta so another visitor failing over
    // to server-side downloading does not need the page to resolve it.
    void saveTranscriptMeta(episodeId, meta)
    return { ok: true, record: null, remote: null }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error
    }
    return {
      ok: false,
      record: null,
      remote: null,
      error: '无法连接服务器查询转译缓存',
    }
  }
}

async function saveTranscriptMeta(
  episodeId: string,
  meta: TranscriptMeta,
): Promise<boolean> {
  try {
    const response = await fetch(
      `/api/transcripts?id=${encodeURIComponent(episodeId)}`,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(meta),
      },
    )
    return response.ok
  } catch {
    return false
  }
}

/** Stores a finished transcript on the server; resolves to false on failure. */
export async function pushTranscript(
  episodeId: string,
  record: TranscriptRecord,
  meta: TranscriptMeta = {},
): Promise<boolean> {
  try {
    const response = await fetch(
      `/api/transcripts?id=${encodeURIComponent(episodeId)}`,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          taskId: record.taskId,
          segments: record.segments,
          durationSec: record.durationSec,
          updatedAt: record.updatedAt,
          ...meta,
        }),
      },
    )
    return response.ok
  } catch {
    return false
  }
}

/** Saves a record under the episode id, evicting the oldest entries. */
export function saveCachedTranscript(
  episodeId: string,
  record: TranscriptRecord,
): void {
  if (typeof window === 'undefined') {
    return
  }

  const cache = readCache()
  cache[episodeId] = record

  const ids = Object.keys(cache)
  if (ids.length > CACHE_LIMIT) {
    ids
      .sort((a, b) => (cache[a]?.updatedAt ?? 0) - (cache[b]?.updatedAt ?? 0))
      .slice(0, ids.length - CACHE_LIMIT)
      .forEach((id) => delete cache[id])
  }

  writeCache(cache)
}

/**
 * Keeps SRT/TXT exports on a stable filename. The service's `-J` header is not
 * reachable through a same-origin proxy, so the browser names the file here.
 */
export async function downloadTranscript(
  record: TranscriptRecord,
  format: 'srt' | 'txt',
  filenameBase: string,
): Promise<void> {
  const response = await fetch(
    `/api/transcribe?kind=download&format=${format}&task=${encodeURIComponent(record.taskId)}`,
  )
  if (!response.ok) {
    const payload = await readJson(response)
    throw new TranscriptError(
      readError(payload, `下载失败（HTTP ${response.status}）`),
    )
  }

  const text = await response.text()
  if (!text.trim()) {
    // Some deployments have not implemented the download endpoint yet; the
    // segments we already hold are enough to produce the same file.
    const generated = format === 'srt' ? toSrt(record.segments) : toTxt(record.segments)
    saveBlob(generated, format, filenameBase)
    return
  }

  saveBlob(text, format, filenameBase)
}

/** Strips the audio extension so `标题 - 播客.mp3` exports as `标题 - 播客.srt`. */
function exportBaseName(filenameBase: string): string {
  return filenameBase.replace(
    /\.(aac|amr|flac|m4a|mp3|mp4|ogg|opus|wav|webm|wma)$/i,
    '',
  ) || '转译'
}

function saveBlob(text: string, format: 'srt' | 'txt', filenameBase: string): void {
  const blob = new Blob([text], {
    type: format === 'srt' ? 'application/x-subrip;charset=utf-8' : 'text/plain;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${exportBaseName(filenameBase) || '转译'}.${format}`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function srtTimestamp(seconds: number): string {
  const total = Math.max(0, Math.round(seconds * 1000))
  const hours = Math.floor(total / 3_600_000)
  const minutes = Math.floor((total % 3_600_000) / 60_000)
  const secs = Math.floor((total % 60_000) / 1000)
  const millis = total % 1000
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(
    secs,
  ).padStart(2, '0')},${String(millis).padStart(3, '0')}`
}

export function toSrt(segments: TranscriptSegment[]): string {
  return segments
    .map((segment, index) => {
      const speaker = segment.speaker ? `${segment.speaker}：` : ''
      const end = segment.end > segment.start ? segment.end : segment.start + 0.5
      return `${index + 1}\n${srtTimestamp(segment.start)} --> ${srtTimestamp(end)}\n${speaker}${segment.text}\n`
    })
    .join('\n')
}

export function toTxt(segments: TranscriptSegment[]): string {
  return segments
    .map((segment) => {
      const speaker = segment.speaker ? `${segment.speaker}：` : ''
      return `[${clockLabel(segment.start)}] ${speaker}${segment.text}`
    })
    .join('\n')
}

export function clockLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '00:00'
  }
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(secs).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}
