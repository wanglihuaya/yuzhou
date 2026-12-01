import { ArchiveApp } from '@/components/ArchiveApp'

/**
 * Renders the standalone episode/podcast detail page for `/episode/<id>` and `/podcast/<id>`.
 */
export function PathArchive({
  kind,
  id,
}: {
  kind: 'episode' | 'podcast'
  id: string
}) {
  const canonical = `https://www.xiaoyuzhoufm.com/${kind}/${id}`

  return <ArchiveApp mode="detail" detailKind={kind} urlParam={canonical} />
}
