import { createFileRoute, useNavigate } from '@tanstack/react-router'

import { EarsOnMeCategories } from '@/components/EarsOnMeCategories'
import {
  EARSONME_GENRES,
  type EarsOnMeGenre,
  type EarsOnMeSort,
} from '@/lib/earsonme'
import { SITE_NAME } from '@/lib/site'
import { xiaoyuzhouRouteTarget } from '@/lib/xiaoyuzhou'

function parseSort(raw: unknown): EarsOnMeSort {
  if (raw === 'subscription_count' || raw === 'episode_count') {
    return raw
  }
  return 'latest_episode_published_at'
}

function parseGenre(raw: unknown): string {
  if (
    typeof raw === 'string' &&
    EARSONME_GENRES.includes(raw as EarsOnMeGenre)
  ) {
    return raw
  }
  return '全部'
}

function parsePage(raw: unknown): number {
  const num = Number(raw)
  return Number.isFinite(num) && num >= 1 ? Math.floor(num) : 1
}

export const Route = createFileRoute('/categories')({
  validateSearch: (search: Record<string, unknown>) => ({
    genre:
      typeof search.genre === 'string' && search.genre !== '全部'
        ? parseGenre(search.genre)
        : undefined,
    sort:
      search.sort === 'subscription_count' || search.sort === 'episode_count'
        ? search.sort
        : undefined,
    page: parsePage(search.page) > 1 ? parsePage(search.page) : undefined,
  }),
  head: () => ({
    meta: [
      { title: `播客分类 · ${SITE_NAME}` },
      {
        name: 'description',
        content:
          '按科技、商业、文化、知识等领域浏览中文播客分类，点击即匹配小宇宙地址在线试听或备份。',
      },
    ],
  }),
  component: CategoriesPage,
})

function CategoriesPage() {
  const search = Route.useSearch()
  const navigate = useNavigate()

  return (
    <main className="relative w-full pb-[max(3rem,env(safe-area-inset-bottom))]">
      <div className="paper-band" aria-hidden="true" />
      <div className="relative mx-auto w-full max-w-[980px] px-5 pt-6 sm:px-6 sm:pt-8">
        <EarsOnMeCategories
          className="mt-0"
          initialGenre={parseGenre(search.genre)}
          initialSort={parseSort(search.sort)}
          initialPage={parsePage(search.page)}
          onStateChange={(next) => {
            void navigate({
              to: '/categories',
              search: {
                genre: next.genre === '全部' ? undefined : next.genre,
                sort:
                  next.sort === 'latest_episode_published_at'
                    ? undefined
                    : next.sort,
                page: next.page > 1 ? next.page : undefined,
              },
            })
          }}
          onOpen={(url) => {
            const target = xiaoyuzhouRouteTarget(url)
            if (target) {
              void navigate(target)
              return
            }
            void navigate({ to: '/', search: { url } })
          }}
        />
      </div>
    </main>
  )
}
