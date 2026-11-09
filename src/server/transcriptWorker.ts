/**
 * Background warm-up for the shared transcript cache.
 *
 * The cache is filled by visitors (the page's own lookup asks the server to
 * transcribe the current episode). This worker only fills the gaps: it walks
 * episodes that were seen but never finished — a browser closed mid-run, a
 * failed upload, a silence-only file — at a slow pace so it never competes
 * with a visitor. Disable with `TRANSCRIPT_WORKER=off`.
 */

const TICK_INTERVAL = 60_000
/** One episode per tick at most; each run takes minutes on a long episode. */
const BATCH = 1
const FIRST_TICK_DELAY = 20_000

let timer: ReturnType<typeof setTimeout> | null = null
let running = false

async function tick(): Promise<void> {
  if (running) {
    return
  }
  running = true
  try {
    const { getTranscript } = await import('./transcriptStore')
    const { pendingEpisodeIds, transcribeOnServer } = await import(
      './transcriptPipeline'
    )
    for (const eid of pendingEpisodeIds(BATCH)) {
      const stored = getTranscript(eid)
      // A record without segments predates the worker's last attempt; give
      // videos time before trying again.
      if (!stored || Date.now() - stored.updatedAt < 10 * 60_000) {
        continue
      }
      try {
        const record = await transcribeOnServer(eid)
        if (!record) {
          // Nothing readable, or the episode cannot be fetched. Touching the
          // row keeps it out of the queue for a while.
          const { saveMeta } = await import('./transcriptStore')
          saveMeta(eid, {
            title: stored.title,
            podcast: stored.podcast,
            cover: stored.cover,
            src: stored.src,
            duration: stored.duration,
          })
        }
      } catch (error) {
        console.warn(`[transcripts] 后台补转 ${eid} 失败：`, error)
      }
    }
  } catch (error) {
    console.warn('[transcripts] 后台补转任务异常：', error)
  } finally {
    running = false
  }
}

function schedule(delay: number): void {
  timer = setTimeout(() => {
    void tick().finally(() => schedule(TICK_INTERVAL))
    // Do not keep the process alive just for the worker.
    timer?.unref?.()
  }, delay)
  timer?.unref?.()
}

/** Starts the worker once per server process. */
export function startTranscriptWorker(): void {
  if (timer || process.env.TRANSCRIPT_WORKER === 'off') {
    return
  }
  schedule(FIRST_TICK_DELAY)
}
