# earsonme-proxy

EarsOnMe 抓取代理 Worker。生产服务器（腾讯云出口 IP）访问 `earsonme.com`
时会被 Cloudflare 人机校验拦截（403 `cf-mitigated: challenge`），而
Cloudflare 自身网络的请求不会被拦。这个 Worker 代抓取白名单路径并原样返回
HTML，现有 `src/lib/earsonme.ts` 的解析逻辑无需改动。

## 部署

```bash
cd cloudflare/earsonme-proxy
npx wrangler secret put PROXY_KEY   # 设置共享密钥
npx wrangler deploy
```

- Worker 名：`earsonme-proxy`
- 自定义域名：`earsonme.xiaoyuzhoufm.dev`（`*.workers.dev` 在国内被 DNS 污染，不能用）
- 仅允许 `GET/HEAD`，且路径限定为 `/podcasts`、`/discover`、`/api/episodes`；
  请求需带 `x-proxy-key: <PROXY_KEY>`，否则返回 403。

## 应用侧配置

在部署目录的 `.env`（不进仓库）中设置：

```bash
EARSONME_PROXY_URL=https://earsonme.xiaoyuzhoufm.dev
EARSONME_PROXY_KEY=<与 Worker 中一致的 PROXY_KEY>
```

未设置 `EARSONME_PROXY_URL` 时，`src/lib/earsonme.ts` 会直连
`https://earsonme.com`（本地开发用，家用网络可以正常访问）。
