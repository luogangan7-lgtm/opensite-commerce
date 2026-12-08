# R09 八语 SEO/GEO 契约

EN 无前缀；zh 路径对应 zh-Hans；八语每页 canonical 自指，互链完整且 x-default 指向 EN 同一路径。query/hash 不属于 canonical 或 sitemap 输入。发布门禁校验实际 HTML 和 sitemap XML。

目录身份来源为 R04 `sku-source-delta.json` 与发布目录的交集。商品页仅走询价。当前没有可见且经核实的公开报价、具名评价或汇总评分，因此发布 HTML 不输出 Product JSON-LD。Google 产品摘要要求 `name` 加上 `offers`、`review` 或 `aggregateRating` 中至少一项。商品名称、OpenGraph 商品类型及图片仍按页面元数据契约输出。[Google Search Central 产品摘要](https://developers.google.com/search/docs/appearance/structured-data/product-snippet)

GEO 验收限事实一致性和可审计来源。当前 fixture 与站点目录均为 115 个身份。身份和权限快照见 `../catalog-approval.json`。正式上线仍需单独授权。

运行 `bun test web/apparel/seo`。集成门禁：当前发布白名单、真实八语正文、HTML canonical/alternate、真实站点图互相对应；预览继续 noindex 且不进入正式站点图；正式域名与 index 开关另卡授权；独立复核后才能晋升。

构建默认 `SEO_BUILD_MODE=preview`，使用占位域、HTML noindex 与全局 X-Robots-Tag noindex。robots.txt 允许抓取，让爬虫读取 noindex 信号。
正式构建使用 `SEO_BUILD_MODE=production PRODUCTION_ORIGIN=<owner提供的https源> bun run --cwd web/apparel build`，随后同环境运行 dist gates；不提供域或含 invalid/localhost/pages.dev 即失败。生产产物不得含占位域、noindex 或 Disallow。此入口不构成上线授权。
CI 默认预览。`seo-probes` 在构建后验证旧 Product 标记、虚构报价和索引保护违规会触发门禁。合成生产产物只用于本地探针。
