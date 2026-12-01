import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import {
  TranscriptError,
  fetchTranscriptResult,
  fetchTranscriptStatus,
  isFinishedStatus,
  loadAllCachedTranscripts,
  loadCachedTranscript,
  lookupTranscript,
  pushTranscript,
  saveCachedTranscript,
  submitTranscript,
  type TranscriptJobMeta,
  type TranscriptRecord,
} from '@/lib/transcript'

import type { PlaybackTrack } from './AudioPlayer'

/**
 * Transcription runs here rather than inside the player drawer so closing the
 * drawer (or switching to the queue) never cancels an upload. Jobs also carry
 * their own abort controller: closing the player only stops watching, it does
 * not drop a task the service is already working on.
 *
 * Results live on the server (SQLite, keyed by episode id), so whoever plays
 * an episode next reads the stored transcript instead of transcribing again.
 * The local copy only makes that read instant.
 */

export interface TranscriptJob {
  phase: Exclude<TranscriptPhase, 'idle'>
  progress: number | null
  stage: string
  error: string | null
}

export type TranscriptPhase =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'uploading'
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'

/** An episode whose transcript may be on the server but is not here yet. */
interface Lookup {
  phase: 'checking' | 'missing' | 'cached' | 'failed'
  error: string | null
}

interface TranscriptContextValue {
  jobFor: (episodeId: string) => TranscriptJob | null
  /** The finished transcript for an episode, or null while there is none. */
  recordFor: (episodeId: string) => TranscriptRecord | null
  /** Whether the server copy has been checked for this episode yet. */
  lookupFor: (episodeId: string) => Lookup | null
  /** Asks the server for the transcript before offering to transcribe. */
  lookup: (track: PlaybackTrack) => void
  /** Runs transcription here (or asks the server to run it). */
  start: (track: PlaybackTrack) => void
}

const TranscriptContext = createContext<TranscriptContextValue | null>(null)

const IDLE = { phase: 'downloading', progress: null, stage: '', error: null } as const

const QUEUED_INTERVAL = 1500
const PROCESSING_INTERVAL = 2500
const MAX_POLL_INTERVAL = 10_000
const MAX_POLL_FAILURES = 8

/**
 * How long a task may sit in the queue before we say so. A busy service can
 * wait for minutes; a task that never leaves the queue is worth flagging.
 */
const QUEUE_PATIENCE = 90_000

/** Concurrent jobs; the queue rarely needs more than the current episode. */
const MAX_ACTIVE_JOBS = 3
const RECENT_FINISHED_LIMIT = 20

export function useTranscripts(): TranscriptContextValue {
  const value = useContext(TranscriptContext)
  if (!value) {
    throw new Error('useTranscripts must be used inside <TranscriptProvider>')
  }
  return value
}

type InternalJob = TranscriptJob & { controller: AbortController }

function extensionOf(url: string): string {
  try {
    const path = new URL(url).pathname
    const dot = path.lastIndexOf('.')
    return dot >= 0 ? path.slice(dot + 1).toLowerCase() : ''
  } catch {
    return ''
  }
}

function jobMeta(track: PlaybackTrack): TranscriptJobMeta {
  return {
    title: track.title,
    podcast: track.podcast,
    cover: track.cover,
    src: track.src,
    duration: track.duration,
  }
}

export function TranscriptProvider({ children }: { children: ReactNode }) {
  // Hydrate cached transcripts after mount so SSR and initial hydration stay
  // identical and never block first paint by parsing large localStorage blobs.
  const [records, setRecords] = useState<Record<string, TranscriptRecord>>({})
  const [jobs, setJobs] = useState<Record<string, InternalJob>>({})
  const [lookups, setLookups] = useState<Record<string, Lookup>>({})

  const hydratedRef = useRef(false)
  const recordsRef = useRef(records)
  recordsRef.current = records
  const jobsRef = useRef(jobs)
  const lookupsRef = useRef(lookups)
  lookupsRef.current = lookups
  // Recent completions, kept so the drawer can say "just fetched from the
  // server" rather than pretending the episode was transcribed here.
  const recentRef = useRef<Record<string, 'remote' | 'local'>>({})

  useEffect(() => {
    const cached = loadAllCachedTranscripts()
    hydratedRef.current = true
    if (Object.keys(cached).length > 0) {
      setRecords((current) => {
        const merged = { ...cached, ...current }
        recordsRef.current = merged
        return merged
      })
    }
  }, [])

  // Every state change of a job also refreshes this mirror, so `start` can tell
  // whether an episode is already running without being recreated each tick.
  const commitJobs = useCallback(
    (update: (current: Record<string, InternalJob>) => Record<string, InternalJob>) => {
      setJobs((current) => {
        const next = update(current)
        jobsRef.current = next
        return next
      })
    },
    [],
  )

  const setLookup = useCallback((episodeId: string, lookup: Lookup) => {
    setLookups((current) => {
      const next = { ...current, [episodeId]: lookup }
      lookupsRef.current = next
      return next
    })
  }, [])

  /** Marks a run as over; the episode moves to its result or back to idle. */
  const finishJob = useCallback(
    (episodeId: string, outcome: 'completed' | 'failed' | 'idle') => {
      commitJobs((current) => {
        const job = current[episodeId]
        if (!job) {
          return current
        }
        const next = { ...current }
        if (outcome === 'idle') {
          delete next[episodeId]
          return next
        }
        next[episodeId] = { ...job, phase: outcome, progress: null, stage: '' }
        return next
      })
    },
    [commitJobs],
  )

  const patchJob = useCallback(
    (episodeId: string, patch: Partial<TranscriptJob>) => {
      commitJobs((current) => {
        const job = current[episodeId]
        if (!job) {
          return current
        }
        return { ...current, [episodeId]: { ...job, ...patch } }
      })
    },
    [commitJobs],
  )

  /** Stores a finished record locally and in memory; returns nothing. */
  const keepRecord = useCallback(
    (episodeId: string, record: TranscriptRecord) => {
      saveCachedTranscript(episodeId, record)
      recordsRef.current = { ...recordsRef.current, [episodeId]: record }
      setRecords((current) => ({ ...current, [episodeId]: record }))
    },
    [],
  )

  const markRecent = useCallback((episodeId: string, origin: 'remote' | 'local') => {
    const recent = recentRef.current
    recent[episodeId] = origin
    const ids = Object.keys(recent)
    if (ids.length > RECENT_FINISHED_LIMIT) {
      ids.slice(0, ids.length - RECENT_FINISHED_LIMIT).forEach((id) => {
        delete recent[id]
      })
    }
  }, [])

  const activeCount = useCallback(() => {
    return Object.values(jobsRef.current).filter(
      (job) => job.phase !== 'failed' && job.phase !== 'completed',
    ).length
  }, [])

  // Checks the shared server copy for one episode; the result is cached for
  // the rest of the session (missing is only final for a short while).
  const lookup = useCallback(
    (track: PlaybackTrack) => {
      const episodeId = track.id
      if (recordsRef.current[episodeId]) {
        return
      }
      if (!hydratedRef.current) {
        const local = loadCachedTranscript(episodeId)
        if (local) {
          recordsRef.current = { ...recordsRef.current, [episodeId]: local }
          setRecords((current) => ({ ...current, [episodeId]: local }))
          return
        }
      }
      const existing = lookupsRef.current[episodeId]
      if (existing && (existing.phase === 'checking' || existing.phase === 'cached')) {
        return
      }

      setLookup(episodeId, { phase: 'checking', error: null })
      void lookupTranscript(episodeId, jobMeta(track)).then((result) => {
        if (lookupsRef.current[episodeId]?.phase !== 'checking') {
          return
        }
        if (result.remote) {
          keepRecord(episodeId, result.remote)
          markRecent(episodeId, 'remote')
          setLookup(episodeId, { phase: 'cached', error: null })
          return
        }
        setLookup(episodeId, {
          phase: result.ok ? 'missing' : 'failed',
          error: result.error ?? null,
        })
      })
    },
    [keepRecord, markRecent, setLookup],
  )

  const start = useCallback(
    (track: PlaybackTrack) => {
      const episodeId = track.id
      const existing = jobsRef.current[episodeId]
      const running =
        existing !== undefined &&
        existing.phase !== 'failed' &&
        existing.phase !== 'completed'
      if (running || recordsRef.current[episodeId]) {
        return
      }
      if (activeCount() >= MAX_ACTIVE_JOBS) {
        return
      }

      const controller = new AbortController()
      const { signal } = controller
      commitJobs((current) => ({
        ...current,
        [episodeId]: { ...IDLE, stage: '准备音频', controller },
      }))
      setLookup(episodeId, { phase: 'missing', error: null })

      const fail = (message: string) => {
        finishJob(episodeId, 'failed')
        patchJob(episodeId, {
          phase: 'failed',
          progress: null,
          stage: '',
          error: message,
        })
      }

      void (async () => {
        try {
          // The last resort is the server: it fetches the audio itself and
          // retries. Reached when the browser cannot download the file.
          const serverRun = async () => {
            patchJob(episodeId, {
              phase: 'processing',
              progress: null,
              stage: '服务器转译',
            })
            const result = await runOnServer(episodeId)
            if (!result) {
              throw new Error('服务器未能完成这一集的转译，请稍后重试')
            }
            keepRecord(episodeId, result)
            markRecent(episodeId, 'local')
            finishJob(episodeId, 'completed')
          }

          let response: Response
          try {
            response = await fetch(track.src, { signal })
          } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') {
              throw error
            }
            await serverRun()
            return
          }
          if (!response.ok) {
            await serverRun()
            return
          }

          const blob = await response.blob()
          const ext = extensionOf(track.src) || 'mp3'
          const base = (track.filename ?? track.title).replace(
            /\.(aac|amr|flac|m4a|mp3|mp4|ogg|opus|wav|webm|wma)$/i,
            '',
          )
          const uploadName = `${base || 'audio'}.${ext}`

          patchJob(episodeId, { phase: 'uploading', stage: '上传音频' })
          const task = await submitTranscript(blob, uploadName, signal)

          patchJob(episodeId, {
            phase: task.status === 'processing' ? 'processing' : 'queued',
            progress: task.status === 'processing' ? 0 : null,
            stage: '排队中',
          })

          const record = await watchTranscript(
            task.taskId,
            (patch) => patchJob(episodeId, patch),
            signal,
          )
          keepRecord(episodeId, record)
          markRecent(episodeId, 'local')
          // Share it: the next visitor reads this instead of transcribing.
          void pushTranscript(episodeId, record, jobMeta(track))
          finishJob(episodeId, 'completed')
        } catch (error) {
          if (signal.aborted) {
            finishJob(episodeId, 'idle')
            return
          }
          fail(error instanceof Error ? error.message : '转译时出现了意外错误')
        }
      })()
    },
    [commitJobs, finishJob, keepRecord, markRecent, patchJob, setLookup, activeCount],
  )

  // Jobs are kept while finished too: their phase tells the drawer whether the
  // last run failed, and a finished job does not count as an active one.
  const jobFor = useCallback(
    (episodeId: string): TranscriptJob | null => {
      const job = jobs[episodeId]
      if (!job) {
        return null
      }
      return {
        phase: job.phase,
        progress: job.progress,
        stage: job.stage,
        error: job.error,
      }
    },
    [jobs],
  )

  const recordFor = useCallback(
    (episodeId: string): TranscriptRecord | null => {
      if (records[episodeId]) {
        return records[episodeId]
      }
      if (!hydratedRef.current) {
        return loadCachedTranscript(episodeId)
      }
      return null
    },
    [records],
  )

  const lookupFor = useCallback(
    (episodeId: string): Lookup | null => lookups[episodeId] ?? null,
    [lookups],
  )

  const value = useMemo(
    () => ({ jobFor, recordFor, lookupFor, lookup, start }),
    [jobFor, recordFor, lookupFor, lookup, start],
  )

  // One cleanup pass per session: uploads from the IndexedDB era are no
  // longer used now that the server keeps transcripts.
  useEffect(() => {
    try {
      window.indexedDB?.deleteDatabase('cosmos-archive')
    } catch {
      // Nothing to clean up.
    }
  }, [])

  return <TranscriptContext.Provider value={value}>{children}</TranscriptContext.Provider>
}

/**
 * Asks the server to run the episode itself: it fetches the audio, uploads it
 * and stores the result in the shared cache. The long request is not aborted
 * with the drawer — the server keeps working and the result lands in SQLite,
 * so the next lookup finds it.
 */
async function runOnServer(episodeId: string): Promise<TranscriptRecord | null> {
  const response = await fetch('/api/transcribe', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'server-result', id: episodeId }),
  })
  const payload = (await response.json().catch(() => null)) as
    | { ok?: boolean; record?: TranscriptRecord; error?: string }
    | null
  if (!response.ok || !payload?.record) {
    throw new Error(payload?.error ?? `服务器转译失败（HTTP ${response.status}）`)
  }
  return { ...payload.record, origin: 'local' }
}

/** Polls a task until it finishes, reporting progress along the way. */
async function watchTranscript(
  taskId: string,
  patchJob: (patch: Partial<TranscriptJob>) => void,
  signal: AbortSignal,
): Promise<TranscriptRecord> {
  let failures = 0
  let delay = QUEUED_INTERVAL
  const startedAt = Date.now()
  let slowNoted = false

  for (;;) {
    await new Promise((resolve) => window.setTimeout(resolve, delay))
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    let state: Awaited<ReturnType<typeof fetchTranscriptStatus>>
    try {
      state = await fetchTranscriptStatus(taskId, signal)
      failures = 0
    } catch (error) {
      if (signal.aborted) {
        throw error
      }
      // A deleted task or a rejected request is terminal; network hiccups are not.
      if (error instanceof TranscriptError && error.missing) {
        throw error
      }
      failures += 1
      if (failures >= MAX_POLL_FAILURES) {
        throw new Error('与转译服务的连接中断，请稍后重试')
      }
      delay = Math.min(MAX_POLL_INTERVAL, QUEUED_INTERVAL * 2 ** failures)
      continue
    }

    if (state.status === 'failed') {
      throw new Error('转译失败，可能是音频质量或时长超出了限制')
    }
    if (isFinishedStatus(state.status)) {
      break
    }

    const processing = state.status === 'processing'
    if (!processing && !slowNoted && Date.now() - startedAt > QUEUE_PATIENCE) {
      slowNoted = true
      patchJob({ stage: '前面还有任务，排队中' })
      continue
    }
    patchJob({
      phase: processing ? 'processing' : 'queued',
      // A queued task reports 0; showing "0%" while it waits reads as stuck.
      progress: processing ? state.progress : null,
      stage: stageLabel(state.stage, processing),
    })
    delay = processing ? PROCESSING_INTERVAL : QUEUED_INTERVAL
  }

  patchJob({ phase: 'processing', progress: 100, stage: '获取文字稿' })
  const record = await fetchTranscriptResult(taskId, signal)
  if (record.segments.length === 0) {
    throw new Error('没有识别到可读的文字内容')
  }
  return record
}

/**
 * The service reports the same "排队中" for a task it accepted but has not
 * picked up yet and one that has already been sent for recognition, so the
 * label follows the status we polled.
 */
function stageLabel(stage: string, processing: boolean): string {
  if (stage && !/排队/.test(stage)) {
    return stage
  }
  return processing ? '识别中' : '排队中'
}
