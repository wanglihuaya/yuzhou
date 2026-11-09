/**
 * Transcription service endpoint, shared by the browser proxy and the
 * server-side pipeline. Only strings and accessors here so the module can be
 * bundled for the client without touching `process`.
 */

export const TRANSCRIBE_UPSTREAM_URL =
  (typeof process !== 'undefined'
    ? process.env.TRANSCRIBE_API_URL?.trim()
    : undefined) || 'http://ht.wwszxc.tax:41338'

export function transcribeApiKey(): string {
  const configured =
    typeof process !== 'undefined' ? process.env.TRANSCRIBE_API_KEY : undefined
  return (
    configured || 'rX98qZCOe5rvncXvvUPTRF1uKA23XlDvd9qfad-UB1I'
  ).trim()
}
