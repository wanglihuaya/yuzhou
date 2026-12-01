import { canonicalLibraryUrl } from './library'

export const XYZRANK_EPISODES_API = 'https://xyzrank.com/api/episodes'
export const XYZRANK_PODCASTS_API = 'https://xyzrank.com/api/podcasts'
export const XYZRANK_NEW_EPISODES_API = 'https://xyzrank.com/api/new-episodes'
export const XYZRANK_NEW_PODCASTS_API = 'https://xyzrank.com/api/new-podcasts'

export type XyzrankChartKind =
  | 'hot-episodes'
  | 'hot-podcasts'
  | 'new-episodes'
  | 'new-podcasts'

export interface XyzrankChartMeta {
  kind: XyzrankChartKind
  label: string
  subtitle: string
  itemType: 'episode' | 'podcast'
  apiUrl: string
  pageUrl: string
  unitLabel: string
}

export const XYZRANK_CHARTS: Record<XyzrankChartKind, XyzrankChartMeta> = {
  'hot-episodes': {
    kind: 'hot-episodes',
    label: '热门节目',
    subtitle: '近期高热度小宇宙单集',
    itemType: 'episode',
    apiUrl: XYZRANK_EPISODES_API,
    pageUrl: 'https://xyzrank.com/',
    unitLabel: '期',
  },
  'hot-podcasts': {
    kind: 'hot-podcasts',
    label: '热门播客',
    subtitle: '综合热度播客节目榜',
    itemType: 'podcast',
    apiUrl: XYZRANK_PODCASTS_API,
    pageUrl: 'https://xyzrank.com/hot-podcasts',
    unitLabel: '档',
  },
  'new-episodes': {
    kind: 'new-episodes',
    label: '新锐节目',
    subtitle: '近期蹿升的新锐单集',
    itemType: 'episode',
    apiUrl: XYZRANK_NEW_EPISODES_API,
    pageUrl: 'https://xyzrank.com/hot-episodes-new',
    unitLabel: '期',
  },
  'new-podcasts': {
    kind: 'new-podcasts',
    label: '新锐播客',
    subtitle: '近期涌现的新锐播客',
    itemType: 'podcast',
    apiUrl: XYZRANK_NEW_PODCASTS_API,
    pageUrl: 'https://xyzrank.com/new-podcasts',
    unitLabel: '档',
  },
}

export const XYZRANK_CHART_ORDER: XyzrankChartKind[] = [
  'hot-episodes',
  'hot-podcasts',
  'new-episodes',
  'new-podcasts',
]

export const XYZRANK_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'application/json',
}

export interface XyzrankEpisode {
  rank?: unknown
  title?: unknown
  podcastID?: unknown
  podcastName?: unknown
  logoURL?: unknown
  link?: unknown
  playCount?: unknown
  commentCount?: unknown
  subscription?: unknown
  duration?: unknown
  postTime?: unknown
  openRate?: unknown
  primaryGenreName?: unknown
}

export interface EpisodeSummary {
  url: string
  title: string
  podcast: string
  image: string
  playCount: number
  duration: number
  genre: string
  rank?: number
  commentCount?: number
  subscription?: number
  postTime?: string
  openRate?: number
}

export interface XyzrankPodcastLink {
  name?: unknown
  url?: unknown
}

export interface XyzrankPodcast {
  id?: unknown
  rank?: unknown
  name?: unknown
  logoURL?: unknown
  primaryGenreName?: unknown
  authorsText?: unknown
  trackCount?: unknown
  lastReleaseDate?: unknown
  avgDuration?: unknown
  avgPlayCount?: unknown
  avgCommentCount?: unknown
  avgOpenRate?: unknown
  links?: unknown
}

export interface PodcastSummary {
  id: string
  rank?: number
  url: string
  externalUrl: string
  title: string
  author: string
  image: string
  genre: string
  trackCount: number
  avgDuration: number
  avgPlayCount: number
  avgCommentCount: number
  avgOpenRate: number
  lastReleaseDate: string
}

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/**
 * Keep only the fields the UI needs, and normalize every episode link to the
 * canonical xiaoyuzhoufm.com URL used by routing and the library.
 */
export function normalizeXyzrankEpisode(
  raw: XyzrankEpisode,
): EpisodeSummary | null {
  const url = canonicalLibraryUrl(
    typeof raw.link === 'string' ? raw.link : null,
  )
  const title = typeof raw.title === 'string' ? raw.title.trim() : ''
  if (!url || !title) {
    return null
  }

  const rank =
    typeof raw.rank === 'number' && Number.isFinite(raw.rank) && raw.rank > 0
      ? Math.round(raw.rank)
      : undefined

  return {
    url,
    title,
    podcast:
      typeof raw.podcastName === 'string' ? raw.podcastName.trim() : '',
    image: typeof raw.logoURL === 'string' ? raw.logoURL : '',
    playCount: finiteNumber(raw.playCount),
    // The API reports duration in minutes; the rest of the app works in seconds.
    duration: Math.round(finiteNumber(raw.duration) * 60),
    genre:
      typeof raw.primaryGenreName === 'string'
        ? raw.primaryGenreName.trim()
        : '',
    rank,
    commentCount: finiteNumber(raw.commentCount),
    subscription: finiteNumber(raw.subscription),
    postTime: typeof raw.postTime === 'string' ? raw.postTime.trim() : '',
    openRate: finiteNumber(raw.openRate),
  }
}

function extractPodcastLinks(rawLinks: unknown): {
  xiaoyuzhouUrl: string
  externalUrl: string
} {
  if (!Array.isArray(rawLinks)) {
    return { xiaoyuzhouUrl: '', externalUrl: '' }
  }

  const links = rawLinks.filter(
    (entry): entry is { name?: string; url: string } =>
      Boolean(entry) &&
      typeof entry === 'object' &&
      typeof (entry as XyzrankPodcastLink).url === 'string' &&
      Boolean((entry as XyzrankPodcastLink).url?.toString().trim()),
  )

  const xyzCandidate =
    links.find(
      (entry) =>
        entry.name === 'xyz' ||
        /xiaoyuzhoufm\.(?:com|dev)\/podcast\//i.test(entry.url),
    )?.url ?? ''

  const xiaoyuzhouUrl = canonicalLibraryUrl(xyzCandidate) ?? ''
  const fallback =
    links.find((entry) => /^https?:\/\//i.test(entry.url.trim()))?.url.trim() ??
    ''

  return {
    xiaoyuzhouUrl,
    externalUrl: xiaoyuzhouUrl || fallback,
  }
}

export function normalizeXyzrankPodcast(
  raw: XyzrankPodcast,
): PodcastSummary | null {
  const title = typeof raw.name === 'string' ? raw.name.trim() : ''
  if (!title) {
    return null
  }

  const { xiaoyuzhouUrl, externalUrl } = extractPodcastLinks(raw.links)
  const rawId = typeof raw.id === 'string' ? raw.id.trim() : ''
  const id = rawId || xiaoyuzhouUrl || externalUrl || title
  if (!xiaoyuzhouUrl && !externalUrl) {
    return null
  }

  const rank =
    typeof raw.rank === 'number' && Number.isFinite(raw.rank) && raw.rank > 0
      ? Math.round(raw.rank)
      : undefined

  return {
    id,
    rank,
    url: xiaoyuzhouUrl,
    externalUrl,
    title,
    author:
      typeof raw.authorsText === 'string' ? raw.authorsText.trim() : '',
    image: typeof raw.logoURL === 'string' ? raw.logoURL : '',
    genre:
      typeof raw.primaryGenreName === 'string'
        ? raw.primaryGenreName.trim()
        : '',
    trackCount: Math.max(0, Math.round(finiteNumber(raw.trackCount))),
    avgDuration: Math.round(finiteNumber(raw.avgDuration) * 60),
    avgPlayCount: finiteNumber(raw.avgPlayCount),
    avgCommentCount: finiteNumber(raw.avgCommentCount),
    avgOpenRate: finiteNumber(raw.avgOpenRate),
    lastReleaseDate:
      typeof raw.lastReleaseDate === 'string'
        ? raw.lastReleaseDate.trim()
        : '',
  }
}
