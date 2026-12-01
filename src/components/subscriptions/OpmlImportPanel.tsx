import {
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react'
import {
  Check,
  FileText,
  FileUp,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { Textarea } from '@cloudflare/kumo'
import { Checkbox } from '@cloudflare/kumo/components/checkbox'
import { InputGroup } from '@cloudflare/kumo/components/input-group'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatDate } from '@/lib/format'
import {
  parseOpml,
  type ParsedOpmlResult,
} from '@/lib/opml'
import {
  importSubscriptions,
  type SubscriptionItem,
} from '@/lib/subscriptions'
import { cn } from '@/lib/utils'

interface OpmlImportPanelProps {
  existingSubscriptions: SubscriptionItem[]
  onImported?: (summary: {
    added: number
    updated: number
    total: number
  }) => void
  onCancel?: () => void
}

const EXPORT_STEPS = [
  '打开「小宇宙」App，进入底部「个人」页',
  '点击右上角「设置」→「更多功能」',
  '选择「导入或导出订阅列表」',
  '点击底部的「下载 OPML 文件」，将 cosmos.opml 导入下方',
]

export function OpmlImportPanel({
  existingSubscriptions,
  onImported,
  onCancel,
}: OpmlImportPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [dragging, setDragging] = useState(false)
  const [showPaste, setShowPaste] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [fileName, setFileName] = useState('')
  const [parsed, setParsed] = useState<ParsedOpmlResult | null>(null)
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(new Set())
  const [filterQuery, setFilterQuery] = useState('')

  const existingSet = useMemo(
    () => new Set(existingSubscriptions.map((item) => item.xmlUrl)),
    [existingSubscriptions],
  )

  function handleXmlContent(xml: string, sourceName: string) {
    const result = parseOpml(xml)
    if (result.feeds.length === 0) {
      toast.error('没有识别到播客订阅', {
        description: '请确认导入的是从「小宇宙」导出的 OPML / XML 文件。',
      })
      return
    }

    setFileName(sourceName)
    setParsed(result)
    setFilterQuery('')

    // Select newly discovered subscriptions by default (or all if user has none).
    const newFeeds = result.feeds.filter((feed) => !existingSet.has(feed.xmlUrl))
    const initialSelection =
      newFeeds.length > 0 ? newFeeds : result.feeds
    setSelectedUrls(new Set(initialSelection.map((feed) => feed.xmlUrl)))
  }

  async function readFile(file: File) {
    if (file.size > 5 * 1024 * 1024) {
      toast.error('文件过大（超过 5 MB），请检查是否为有效的 OPML 文件')
      return
    }
    const text = await file.text()
    handleXmlContent(text, file.name)
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) {
      void readFile(file)
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files?.[0]
    if (file) {
      void readFile(file)
    }
  }

  function toggleUrl(xmlUrl: string) {
    setSelectedUrls((current) => {
      const next = new Set(current)
      if (next.has(xmlUrl)) {
        next.delete(xmlUrl)
      } else {
        next.add(xmlUrl)
      }
      return next
    })
  }

  function resetPreview() {
    setParsed(null)
    setFileName('')
    setSelectedUrls(new Set())
    setFilterQuery('')
  }

  function commitImport(mode: 'merge' | 'replace') {
    if (!parsed) {
      return
    }
    const selected = parsed.feeds.filter((feed) =>
      selectedUrls.has(feed.xmlUrl),
    )
    if (selected.length === 0) {
      toast.error('请至少选择一个要导入的播客')
      return
    }

    const summary = importSubscriptions(selected, mode)
    toast.success(
      mode === 'replace'
        ? `已覆盖导入 ${summary.total} 个订阅`
        : `已导入 ${summary.added} 个新订阅${
            summary.updated > 0 ? `，更新 ${summary.updated} 个` : ''
          }`,
    )
    resetPreview()
    onImported?.(summary)
  }

  const sourceStats = useMemo(() => {
    if (!parsed) {
      return []
    }
    const counts = new Map<string, number>()
    for (const feed of parsed.feeds) {
      counts.set(feed.sourceLabel, (counts.get(feed.sourceLabel) ?? 0) + 1)
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
  }, [parsed])

  const filteredFeeds = useMemo(() => {
    if (!parsed) {
      return []
    }
    const q = filterQuery.trim().toLowerCase()
    if (!q) {
      return parsed.feeds
    }
    return parsed.feeds.filter(
      (feed) =>
        feed.title.toLowerCase().includes(q) ||
        feed.description.toLowerCase().includes(q) ||
        feed.sourceLabel.toLowerCase().includes(q),
    )
  }, [parsed, filterQuery])

  const newCount = useMemo(() => {
    if (!parsed) {
      return 0
    }
    return parsed.feeds.filter((feed) => !existingSet.has(feed.xmlUrl)).length
  }, [parsed, existingSet])

  return (
    <div className="rounded-[8px] border border-border bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] tracking-[0.18em] text-brand uppercase">
            OPML Import
          </p>
          <h2 className="mt-1 font-heading text-[18px] font-bold tracking-[-0.01em] text-foreground">
            导入小宇宙订阅列表
          </h2>
        </div>
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            aria-label="收起导入面板"
            className="grid size-8 place-items-center rounded-[4px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        ) : null}
      </div>

      <ol className="mt-4 grid gap-2 rounded-[6px] border border-border bg-muted/40 p-3.5 sm:grid-cols-2 sm:gap-3">
        {EXPORT_STEPS.map((step, index) => (
          <li key={step} className="flex items-start gap-2.5">
            <span className="grid size-5 shrink-0 place-items-center rounded-[3px] bg-brand-muted text-[11px] font-semibold text-brand tabular-nums">
              {index + 1}
            </span>
            <span className="text-[12.5px] leading-5 text-foreground/85">
              {step}
            </span>
          </li>
        ))}
      </ol>

      {!parsed ? (
        <div className="mt-4">
          <input
            ref={fileInputRef}
            type="file"
            accept=".opml,.xml,text/xml,application/xml"
            onChange={handleFileChange}
            className="sr-only"
          />

          <div
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                fileInputRef.current?.click()
              }
            }}
            className={cn(
              'flex cursor-pointer flex-col items-center justify-center rounded-[6px] border border-dashed px-5 py-9 text-center transition-colors focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none',
              dragging
                ? 'border-brand bg-brand-muted/40'
                : 'border-input bg-background hover:border-brand/60 hover:bg-muted/30',
            )}
          >
            <span className="grid size-11 place-items-center rounded-full bg-brand-muted text-brand">
              <FileUp className="size-5" />
            </span>
            <p className="mt-3 text-[14px] font-medium text-foreground">
              点击选择或拖拽 <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[12px]">cosmos.opml</code> 到这里
            </p>
            <p className="mt-1 text-[12px] text-muted-foreground">
              支持小宇宙导出的 OPML 及标准播客 OPML / XML 文件，数据仅保存在本地浏览器
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={(event) => {
                event.stopPropagation()
                fileInputRef.current?.click()
              }}
              className="mt-4 h-9 rounded-[4px] px-4 text-[13px]"
            >
              <Upload className="size-4" />
              选择 OPML 文件
            </Button>
          </div>

          <div className="mt-3 flex items-center justify-end">
            <button
              type="button"
              onClick={() => setShowPaste((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground transition-colors hover:text-brand"
            >
              <FileText className="size-3.5" />
              {showPaste ? '收起文本粘贴' : '也可以直接粘贴 OPML 文本'}
            </button>
          </div>

          {showPaste ? (
            <div className="mt-3 space-y-2.5">
              <Textarea
                value={pasteText}
                onChange={(event) => setPasteText(event.target.value)}
                rows={5}
                placeholder={'粘贴 <?xml version="1.0" ...><opml ...> 内容'}
                aria-label="OPML XML 文本"
                className="w-full font-mono text-[12px] leading-5"
              />
              <div className="flex justify-end">
                <Button
                  type="button"
                  disabled={!pasteText.trim()}
                  onClick={() => handleXmlContent(pasteText, '粘贴的 OPML')}
                  className="h-9 rounded-[4px] px-4 text-[13px]"
                >
                  <Sparkles className="size-4" />
                  识别订阅列表
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-brand/25 bg-brand-muted/45 px-4 py-3">
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-foreground">
                识别到 {parsed.feeds.length} 个播客订阅
                {fileName ? (
                  <span className="ml-2 font-normal text-muted-foreground">
                    · {fileName}
                  </span>
                ) : null}
              </p>
              <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                {parsed.title ? `${parsed.title}` : 'OPML 订阅文件'}
                {parsed.dateCreated
                  ? ` · 导出于 ${formatDate(parsed.dateCreated) || parsed.dateCreated}`
                  : ''}
                {existingSubscriptions.length > 0
                  ? ` · 新增 ${newCount} 个，已订阅 ${parsed.feeds.length - newCount} 个`
                  : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={resetPreview}
              className="rounded-[4px] px-2.5 py-1 text-[12px] text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
            >
              重新选择
            </button>
          </div>

          {sourceStats.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] text-muted-foreground">
                来源分布
              </span>
              {sourceStats.slice(0, 8).map(([label, count]) => (
                <Badge
                  key={label}
                  variant="secondary"
                  className="h-5 px-2 text-[11px] font-normal"
                >
                  {label} {count}
                </Badge>
              ))}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <InputGroup
              size="sm"
              className="min-w-[200px] flex-1 sm:max-w-[280px]"
            >
              <InputGroup.Addon align="start">
                <Search className="size-3.5" aria-hidden="true" />
              </InputGroup.Addon>
              <InputGroup.Input
                value={filterQuery}
                onChange={(event) => setFilterQuery(event.target.value)}
                placeholder="筛选播客名称或来源…"
                aria-label="筛选播客名称或来源"
              />
              {filterQuery ? (
                <InputGroup.Addon align="end">
                  <InputGroup.Button
                    variant="ghost"
                    onClick={() => setFilterQuery('')}
                    aria-label="清空筛选"
                  >
                    <X className="size-3" />
                  </InputGroup.Button>
                </InputGroup.Addon>
              ) : null}
            </InputGroup>

            <div className="flex items-center gap-1 text-[12px]">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() =>
                  setSelectedUrls(new Set(parsed.feeds.map((f) => f.xmlUrl)))
                }
                className="text-muted-foreground hover:text-foreground"
              >
                全选
              </Button>
              {newCount > 0 && newCount < parsed.feeds.length ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    setSelectedUrls(
                      new Set(
                        parsed.feeds
                          .filter((f) => !existingSet.has(f.xmlUrl))
                          .map((f) => f.xmlUrl),
                      ),
                    )
                  }
                  className="text-muted-foreground hover:text-foreground"
                >
                  仅选新增
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setSelectedUrls(new Set())}
                className="text-muted-foreground hover:text-foreground"
              >
                全不选
              </Button>
            </div>
          </div>

          <div className="max-h-[340px] divide-y divide-border overflow-y-auto rounded-[6px] border border-border bg-background">
            {filteredFeeds.map((feed) => {
              const checked = selectedUrls.has(feed.xmlUrl)
              const exists = existingSet.has(feed.xmlUrl)
              return (
                <div
                  key={feed.xmlUrl}
                  onClick={() => toggleUrl(feed.xmlUrl)}
                  className="flex cursor-pointer items-start gap-3 px-3.5 py-2.5 transition-colors hover:bg-muted/40"
                >
                  <div
                    className="pt-0.5"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={() => toggleUrl(feed.xmlUrl)}
                      aria-label={`选择 ${feed.title}`}
                    />
                  </div>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {feed.title}
                      </span>
                      <Badge
                        variant={feed.isXiaoyuzhouFeed ? 'secondary' : 'outline'}
                        className={cn(
                          'h-[18px] px-1.5 text-[10px]',
                          feed.isXiaoyuzhouFeed && 'bg-brand-muted text-brand',
                        )}
                      >
                        {feed.sourceLabel}
                      </Badge>
                      {exists ? (
                        <Badge
                          variant="outline"
                          className="h-[18px] px-1.5 text-[10px]"
                        >
                          已订阅
                        </Badge>
                      ) : null}
                    </span>
                    {feed.description ? (
                      <span className="mt-0.5 line-clamp-1 block text-[11.5px] text-muted-foreground">
                        {feed.description}
                      </span>
                    ) : null}
                  </span>
                </div>
              )
            })}
            {filteredFeeds.length === 0 ? (
              <p className="py-8 text-center text-[12.5px] text-muted-foreground">
                没有匹配的播客
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {existingSubscriptions.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                disabled={selectedUrls.size === 0}
                onClick={() => commitImport('replace')}
                className="h-10 rounded-[4px] px-4 text-[13px]"
              >
                覆盖现有订阅（{selectedUrls.size}）
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={selectedUrls.size === 0}
              onClick={() => commitImport('merge')}
              className="h-10 rounded-[4px] px-5 text-[13px]"
            >
              <Check className="size-4" />
              导入选中订阅（{selectedUrls.size}）
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
