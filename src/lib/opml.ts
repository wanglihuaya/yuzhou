import { decodeHtmlEntities } from './sanitize'

export interface ParsedOpmlFeed {
  title: string
  description: string
  xmlUrl: string
  htmlUrl: string
  category: string
  sourceLabel: string
  sourceHost: string
  isXiaoyuzhouFeed: boolean
}

export interface ParsedOpmlResult {
  title: string
  dateCreated: string
  feeds: ParsedOpmlFeed[]
  invalidCount: number
}

const SOURCE_LABELS: Array<[RegExp, string, boolean]> = [
  [/(^|\.)xyzfm\.space$/i, '小宇宙', true],
  [/(^|\.)xiaoyuzhoufm\.(com|dev)$/i, '小宇宙', true],
  [/(^|\.)ximalaya\.com$/i, '喜马拉雅', false],
  [/(^|\.)fireside\.fm$/i, 'Fireside', false],
  [/(^|\.)typlog\.io$/i, 'Typlog', false],
  [/(^|\.)daopub\.com$/i, '津津乐道', false],
  [/(^|\.)wavpub\.com$/i, '声浪', false],
  [/(^|\.)lizhi\.fm$/i, '荔枝', false],
  [/(^|\.)substack\.com$/i, 'Substack', false],
  [/(^|\.)latepost\.com$/i, '晚点', false],
  [/(^|\.)apple\.com$/i, 'Apple Podcasts', false],
  [/(^|\.)megaphone\.fm$/i, 'Megaphone', false],
  [/(^|\.)simplecast\.com$/i, 'Simplecast', false],
  [/(^|\.)buzzsprout\.com$/i, 'Buzzsprout', false],
  [/(^|\.)anchor\.fm$/i, 'Spotify', false],
]

export function normalizeFeedUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null
    }
    url.hostname = url.hostname.toLowerCase()
    return url.toString()
  } catch {
    return null
  }
}

export function describeFeedSource(xmlUrl: string): {
  sourceLabel: string
  sourceHost: string
  isXiaoyuzhouFeed: boolean
} {
  try {
    const host = new URL(xmlUrl).hostname.toLowerCase().replace(/^www\./, '')
    for (const [pattern, label, isXyz] of SOURCE_LABELS) {
      if (pattern.test(host)) {
        return {
          sourceLabel: label,
          sourceHost: host,
          isXiaoyuzhouFeed: isXyz,
        }
      }
    }
    return {
      sourceLabel: host || 'RSS',
      sourceHost: host,
      isXiaoyuzhouFeed: false,
    }
  } catch {
    return {
      sourceLabel: 'RSS',
      sourceHost: '',
      isXiaoyuzhouFeed: false,
    }
  }
}

function cleanText(value: string): string {
  return value.replace(/\r\n/g, '\n').trim()
}

function buildFeedItem(attrs: {
  title?: string
  text?: string
  description?: string
  xmlUrl?: string
  htmlUrl?: string
  category?: string
}): ParsedOpmlFeed | null {
  const rawXmlUrl = (attrs.xmlUrl ?? '').trim()
  if (!rawXmlUrl) {
    return null
  }
  const xmlUrl = normalizeFeedUrl(rawXmlUrl)
  if (!xmlUrl) {
    return null
  }

  const source = describeFeedSource(xmlUrl)
  const rawTitle = cleanText(attrs.title ?? '')
  const rawText = cleanText(attrs.text ?? '')
  const rawDescription = cleanText(attrs.description ?? '')

  const title = rawTitle || rawText || source.sourceHost || xmlUrl
  const description =
    rawDescription ||
    (rawTitle && rawText && rawText !== rawTitle ? rawText : '')
  const htmlUrl = attrs.htmlUrl
    ? normalizeFeedUrl(attrs.htmlUrl) ?? ''
    : ''

  return {
    title,
    description,
    xmlUrl,
    htmlUrl,
    category: cleanText(attrs.category ?? ''),
    ...source,
  }
}

function parseAttributes(raw: string): Record<string, string> {
  const result: Record<string, string> = {}
  const pattern =
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([\s\S]*?)"|'([\s\S]*?)')/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(raw)) !== null) {
    const name = match[1].toLowerCase()
    const value = decodeHtmlEntities(match[2] ?? match[3] ?? '')
    result[name] = value
  }
  return result
}

function parseHeadTag(xml: string, tag: string): string {
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(xml)
  if (!headMatch) {
    return ''
  }
  const tagMatch = new RegExp(
    `<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`,
    'i',
  ).exec(headMatch[1])
  return tagMatch ? decodeHtmlEntities(tagMatch[1]).trim() : ''
}

function parseWithFallback(xml: string): ParsedOpmlResult {
  const title = parseHeadTag(xml, 'title')
  const dateCreated = parseHeadTag(xml, 'dateCreated')
  const feeds: ParsedOpmlFeed[] = []
  const seen = new Set<string>()
  let invalidCount = 0

  const outlinePattern = /<outline\b([\s\S]*?)(?:\/>|>)/gi
  let match: RegExpExecArray | null
  while ((match = outlinePattern.exec(xml)) !== null) {
    const attrs = parseAttributes(match[1])
    const xmlUrl = attrs.xmlurl ?? ''
    if (!xmlUrl) {
      continue
    }
    const item = buildFeedItem({
      title: attrs.title,
      text: attrs.text,
      description: attrs.description,
      xmlUrl,
      htmlUrl: attrs.htmlurl ?? attrs.url,
      category: attrs.category,
    })
    if (!item) {
      invalidCount += 1
      continue
    }
    if (!seen.has(item.xmlUrl)) {
      seen.add(item.xmlUrl)
      feeds.push(item)
    }
  }

  return { title, dateCreated, feeds, invalidCount }
}

function parseWithDom(xml: string): ParsedOpmlResult | null {
  if (typeof DOMParser === 'undefined') {
    return null
  }
  try {
    const doc = new DOMParser().parseFromString(xml, 'text/xml')
    if (doc.querySelector('parsererror')) {
      return null
    }
    const opmlEl = doc.querySelector('opml')
    const bodyEl = doc.querySelector('body')
    if (!opmlEl && !bodyEl) {
      return null
    }

    const title = cleanText(doc.querySelector('head > title')?.textContent ?? '')
    const dateCreated = cleanText(
      doc.querySelector('head > dateCreated')?.textContent ?? '',
    )
    const feeds: ParsedOpmlFeed[] = []
    const seen = new Set<string>()
    let invalidCount = 0

    const walk = (parent: Element, currentCategory: string) => {
      for (const child of Array.from(parent.children)) {
        if (child.tagName.toLowerCase() !== 'outline') {
          walk(child, currentCategory)
          continue
        }

        const xmlUrl =
          child.getAttribute('xmlUrl') ?? child.getAttribute('xmlurl') ?? ''
        const attrTitle = child.getAttribute('title') ?? ''
        const attrText = child.getAttribute('text') ?? ''
        const attrDescription = child.getAttribute('description') ?? ''
        const attrHtmlUrl =
          child.getAttribute('htmlUrl') ??
          child.getAttribute('htmlurl') ??
          child.getAttribute('url') ??
          ''
        const attrCategory = child.getAttribute('category') ?? currentCategory

        if (xmlUrl) {
          const item = buildFeedItem({
            title: attrTitle,
            text: attrText,
            description: attrDescription,
            xmlUrl,
            htmlUrl: attrHtmlUrl,
            category: attrCategory,
          })
          if (!item) {
            invalidCount += 1
          } else if (!seen.has(item.xmlUrl)) {
            seen.add(item.xmlUrl)
            feeds.push(item)
          }
        }

        if (child.children.length > 0) {
          const nextCategory =
            !xmlUrl && (attrTitle || attrText)
              ? cleanText(attrTitle || attrText)
              : attrCategory
          walk(child, nextCategory)
        }
      }
    }

    walk(bodyEl ?? doc.documentElement, '')
    return { title, dateCreated, feeds, invalidCount }
  } catch {
    return null
  }
}

export function parseOpml(xml: string): ParsedOpmlResult {
  const input = xml.replace(/^\uFEFF/, '').trim()
  if (!input) {
    return { title: '', dateCreated: '', feeds: [], invalidCount: 0 }
  }

  return parseWithDom(input) ?? parseWithFallback(input)
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export function generateOpml(
  feeds: Array<{
    title: string
    description?: string
    xmlUrl: string
    htmlUrl?: string
  }>,
  docTitle = '宇宙备份 · 播客订阅列表',
): string {
  const now = new Date().toISOString()
  const outlines = feeds
    .map((feed) => {
      const attrs = [
        `title="${escapeXmlAttr(feed.title)}"`,
        `text="${escapeXmlAttr(feed.description || feed.title)}"`,
        `xmlUrl="${escapeXmlAttr(feed.xmlUrl)}"`,
      ]
      if (feed.htmlUrl) {
        attrs.push(`htmlUrl="${escapeXmlAttr(feed.htmlUrl)}"`)
      }
      attrs.push('type="rss"')
      return `    <outline ${attrs.join(' ')} />`
    })
    .join('\n')

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<opml version="2.0">',
    '  <head>',
    `    <title>${escapeXmlText(docTitle)}</title>`,
    `    <dateCreated>${now}</dateCreated>`,
    '  </head>',
    '  <body>',
    outlines,
    '  </body>',
    '</opml>',
    '',
  ].join('\n')
}
