import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/**
 * Server-side transcript cache, shared by every visitor: once anyone finishes
 * an episode, the next person reads it straight from here and nothing is
 * downloaded or uploaded again.
 *
 * SQLite through `node:sqlite` (Node 22.5+, no native addon to build). The
 * database file lives in `data/` by default; set `TRANSCRIPT_DB` to put it
 * elsewhere (an absolute path, or `:memory:` for tests).
 *
 * The module is only imported from server routes, so it never reaches the
 * client bundle.
 */

export const TRANSCRIPT_EPISODE_ID = /^[A-Za-z0-9_-]{1,64}$/

/** JSON payloads are capped so one request cannot fill the disk. */
const MAX_BODY_BYTES = 8 * 1024 * 1024
const MAX_TEXT_CHARS = 400

export interface StoredTranscript {
  eid: string
  taskId: string
  segments: { start: number; end: number; speaker: string; text: string }[]
  durationSec: number
  title: string
  podcast: string
  cover: string
  /** Direct audio URL (https only), used to retry a failed run server-side. */
  src: string
  /** Episode length from the page, in seconds. */
  duration: number
  /** Whoever fetched the episode last; the worker reads this to retry. */
  audioUrl: string
  /** Same as `audioUrl` when we resolved it ourselves. */
  resolvedAudioUrl: string | null
  createdAt: number
  updatedAt: number
}

export interface TranscriptMetaInput {
  title: string
  podcast: string
  cover: string
  src: string
  duration: number
}

type StatementSync = ReturnType<DatabaseSync['prepare']>

interface PreparedStatements {
  getByEid: StatementSync
  saveTranscript: StatementSync
  saveMeta: StatementSync
  listPending: StatementSync
  setResolvedAudioUrl: StatementSync
  countTranscripts: StatementSync
}

let database: DatabaseSync | null = null
let statements: PreparedStatements | null = null

function databasePath(): string {
  const configured = process.env.TRANSCRIPT_DB?.trim()
  if (configured) {
    return configured
  }
  // `cwd` is the project root both in `vite dev` and under `srvx serve`.
  return resolve(process.cwd(), 'data', 'transcripts.db')
}

function open(): { db: DatabaseSync; stmts: PreparedStatements } | null {
  if (database && statements) {
    return { db: database, stmts: statements }
  }

  try {
    const path = databasePath()
    if (path !== ':memory:') {
      mkdirSync(join(path, '..'), { recursive: true })
    }
    const db = new DatabaseSync(path)
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS transcripts (
        eid TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        segments TEXT NOT NULL,
        duration_sec REAL NOT NULL DEFAULT 0,
        title TEXT NOT NULL DEFAULT '',
        podcast TEXT NOT NULL DEFAULT '',
        cover TEXT NOT NULL DEFAULT '',
        src TEXT NOT NULL DEFAULT '',
        duration REAL NOT NULL DEFAULT 0,
        audio_url TEXT NOT NULL DEFAULT '',
        resolved_audio_url TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
    statements = {
      getByEid: db.prepare('SELECT * FROM transcripts WHERE eid = ?'),
      saveTranscript: db.prepare(
        `INSERT INTO transcripts (
           eid, task_id, segments, duration_sec, title, podcast, cover, src,
           duration, audio_url, resolved_audio_url, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(eid) DO UPDATE SET
           task_id = excluded.task_id,
           segments = excluded.segments,
           duration_sec = excluded.duration_sec,
           title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE transcripts.title END,
           podcast = CASE WHEN excluded.podcast <> '' THEN excluded.podcast ELSE transcripts.podcast END,
           cover = CASE WHEN excluded.cover <> '' THEN excluded.cover ELSE transcripts.cover END,
           src = CASE WHEN excluded.src <> '' THEN excluded.src ELSE transcripts.src END,
           duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE transcripts.duration END,
           audio_url = excluded.audio_url,
           resolved_audio_url = COALESCE(transcripts.resolved_audio_url, excluded.resolved_audio_url),
           updated_at = excluded.updated_at
         WHERE json_array_length(transcripts.segments) = 0`,
      ),
      saveMeta: db.prepare(
        `INSERT INTO transcripts (
           eid, task_id, segments, duration_sec, title, podcast, cover, src,
           duration, audio_url, resolved_audio_url, created_at, updated_at
         ) VALUES (?, '', '[]', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(eid) DO UPDATE SET
           title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE transcripts.title END,
           podcast = CASE WHEN excluded.podcast <> '' THEN excluded.podcast ELSE transcripts.podcast END,
           cover = CASE WHEN excluded.cover <> '' THEN excluded.cover ELSE transcripts.cover END,
           src = CASE WHEN excluded.src <> '' THEN excluded.src ELSE transcripts.src END,
           duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE transcripts.duration END,
           audio_url = CASE WHEN excluded.audio_url <> '' THEN excluded.audio_url ELSE transcripts.audio_url END`,
      ),
      listPending: db.prepare(
        `SELECT * FROM transcripts
          WHERE json_array_length(segments) = 0
          ORDER BY created_at ASC
          LIMIT ?`,
      ),
      setResolvedAudioUrl: db.prepare(
        'UPDATE transcripts SET resolved_audio_url = ? WHERE eid = ?',
      ),
      countTranscripts: db.prepare(
        'SELECT COUNT(*) AS n FROM transcripts WHERE json_array_length(segments) > 0',
      ),
    }
    database = db
    return { db, stmts: statements }
  } catch (error) {
    // A read-only filesystem or a missing sqlite build must not take the site
    // down; the transcription flow simply falls back to per-browser caching.
    console.warn('[transcripts] SQLite 不可用，服务端缓存已关闭：', error)
    return null
  }
}

function clean(value: unknown, max = MAX_TEXT_CHARS): string {
  return typeof value === 'string'
    ? Array.from(value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim())
        .slice(0, max)
        .join('')
    : ''
}

function httpUrl(value: unknown): string {
  const text = clean(value, 2048)
  if (!text) {
    return ''
  }
  try {
    const url = new URL(text)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : ''
  } catch {
    return ''
  }
}

function positive(value: unknown): number {
  const number = typeof value === 'number' ? value : Number.NaN
  return Number.isFinite(number) && number > 0 ? number : 0
}

/** Rows as stored, with the JSON column parsed back into segments. */
function toRecord(row: Record<string, unknown>): StoredTranscript {
  let segments: StoredTranscript['segments'] = []
  try {
    const parsed: unknown = JSON.parse(String(row.segments ?? '[]'))
    if (Array.isArray(parsed)) {
      segments = parsed
    }
  } catch {
    // A corrupt row reads as "no transcript" and can be written again.
  }

  return {
    eid: String(row.eid),
    taskId: String(row.task_id ?? ''),
    segments,
    durationSec: Number(row.duration_sec ?? 0),
    title: String(row.title ?? ''),
    podcast: String(row.podcast ?? ''),
    cover: String(row.cover ?? ''),
    src: String(row.src ?? ''),
    duration: Number(row.duration ?? 0),
    audioUrl: String(row.audio_url ?? ''),
    resolvedAudioUrl:
      typeof row.resolved_audio_url === 'string' && row.resolved_audio_url
        ? row.resolved_audio_url
        : null,
    createdAt: Number(row.created_at ?? 0),
    updatedAt: Number(row.updated_at ?? 0),
  }
}

export function isValidEpisodeId(value: string): boolean {
  return TRANSCRIPT_EPISODE_ID.test(value)
}

/** Parses and validates the meta object sent with a lookup or a save. */
export function readMeta(body: unknown): TranscriptMetaInput | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return null
  }
  const input = body as Record<string, unknown>
  return {
    title: clean(input.title),
    podcast: clean(input.podcast, 120),
    cover: httpUrl(input.cover),
    src: httpUrl(input.src),
    duration: positive(input.duration),
  }
}

/** A finished transcript from the client, or null when the body is unusable. */
export interface ParsedTranscript {
  taskId: string
  segments: StoredTranscript['segments']
  durationSec: number
}

export function readTranscript(body: unknown): ParsedTranscript | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return null
  }
  const record = body as Record<string, unknown>
  const taskId = clean(record.taskId, 128)
  if (!taskId || !Array.isArray(record.segments)) {
    return null
  }

  const segments: StoredTranscript['segments'] = []
  for (const item of record.segments) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const segment = item as Record<string, unknown>
    const start = Number(segment.start)
    const end = Number(segment.end)
    const text = clean(segment.text, 2000)
    if (!Number.isFinite(start) || start < 0 || !text) {
      continue
    }
    segments.push({
      start,
      end: Number.isFinite(end) && end > start ? end : start,
      speaker: clean(segment.speaker, 40),
      text,
    })
  }
  if (segments.length === 0) {
    return null
  }
  segments.sort((a, b) => a.start - b.start)

  return {
    taskId,
    segments,
    durationSec: positive(record.durationSec),
  }
}

export function getTranscript(eid: string): StoredTranscript | null {
  const conn = open()
  if (!conn) {
    return null
  }
  try {
    const row = conn.stmts.getByEid.get(eid)
    return row ? toRecord(row as Record<string, unknown>) : null
  } catch (error) {
    console.warn('[transcripts] 读取失败：', error)
    return null
  }
}

/**
 * Stores a finished transcript and the meta that came with it. An episode
 * that already has segments is left alone: the first finished run wins.
 */
export function saveTranscript(
  eid: string,
  transcript: ParsedTranscript,
  meta: TranscriptMetaInput | null,
): boolean {
  const conn = open()
  if (!conn) {
    return false
  }
  try {
    const now = Date.now()
    conn.stmts.saveTranscript.run(
      eid,
      transcript.taskId,
      JSON.stringify(transcript.segments),
      transcript.durationSec,
      meta?.title ?? '',
      meta?.podcast ?? '',
      meta?.cover ?? '',
      meta?.src ?? '',
      meta?.duration ?? 0,
      meta?.src ?? '',
      null,
      now,
      now,
    )
    return true
  } catch (error) {
    console.warn('[transcripts] 写入失败：', error)
    return false
  }
}

/**
 * Keeps only the episode's page info; segments are never touched here. A
 * record without segments exists precisely so the worker can retry it.
 */
export function saveMeta(eid: string, meta: TranscriptMetaInput): boolean {
  const conn = open()
  if (!conn) {
    return false
  }
  try {
    const now = Date.now()
    conn.stmts.saveMeta.run(
      eid,
      meta.title,
      meta.podcast,
      meta.cover,
      meta.src,
      meta.duration,
      meta.src,
      null,
      now,
      now,
    )
    return true
  } catch (error) {
    console.warn('[transcripts] 写入页面信息失败：', error)
    return false
  }
}

/** Episodes that were seen but never finished, oldest first. */
export function listPending(limit: number): StoredTranscript[] {
  const conn = open()
  if (!conn) {
    return []
  }
  try {
    const rows = conn.stmts.listPending.all(Math.max(1, Math.floor(limit)))
    return rows.map((row) => toRecord(row as Record<string, unknown>))
  } catch (error) {
    console.warn('[transcripts] 查询待转译列表失败：', error)
    return []
  }
}

/** Remembers the audio URL the worker resolved from the episode page. */
export function setResolvedAudioUrl(eid: string, url: string): void {
  const conn = open()
  if (!conn) {
    return
  }
  try {
    conn.stmts.setResolvedAudioUrl.run(url, eid)
  } catch {
    // A failed hint only means the next attempt resolves the page again.
  }
}

export function countTranscripts(): number {
  const conn = open()
  if (!conn) {
    return 0
  }
  try {
    const row = conn.stmts.countTranscripts.get() as { n?: number } | undefined
    return Number(row?.n ?? 0)
  } catch {
    return 0
  }
}

export const REQUEST_BODY_LIMIT = MAX_BODY_BYTES
