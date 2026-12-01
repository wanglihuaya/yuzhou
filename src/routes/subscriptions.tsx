import { createFileRoute } from '@tanstack/react-router'

import { SubscriptionsPage } from '@/components/subscriptions/SubscriptionsPage'
import { SITE_NAME } from '@/lib/site'

export const Route = createFileRoute('/subscriptions')({
  head: () => ({
    meta: [
      { title: `我的订阅 · ${SITE_NAME}` },
      {
        name: 'description',
        content:
          '从小宇宙 App 导出 OPML 并导入宇宙备份，集中浏览已订阅播客、同步更新并在线试听或下载。',
      },
    ],
  }),
  component: SubscriptionsPage,
})
