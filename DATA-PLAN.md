# Data Plan

## Context provenance
- `可以，帮我制作成可刷新的，vvhan9个源重新调用，做缓存，然后定时任务开放一个接收接口` (verbatim build request; defines the three capabilities: manual refresh re-calling vvhan sources, server-side cache, and a receiving interface for scheduled tasks)
- `它只覆盖 9 个源：知乎热榜、36氪、百度热点、B站、微博热搜、抖音热点、虎扑、豆瓣、IT 新闻` (prior assistant statement the user accepted; the named 9 sources)
- `点刷新 → 你的 Nuxt 后端 → 调 vvhan / DailyHotApi → 缓存 5 分钟 → 返回给前端展示` (accepted proposal; refresh flow + 5-minute cache TTL)
- `定期的 AI 解读和巡检交给我做` + `前提是你网站那边要留一个接收接口给我` (accepted proposal; scheduled-task digests are pushed into the artifact through a receive action)
- `我们只做汇总，点击相关热搜去调转到相应产品的链接即可` (prior user statement; only title/rank/hot/link stored, click opens original site in a new tab, no iframe)
- Refresh trigger handed off with the build: cron every 15 minutes, fetch the latest hot lists.

## Tested sources
### vvhan hot list API (current endpoint used by hot.vvhan.com itself)
**Used by**: `refreshBoards`, `refreshBoard`, `getBoards` (auto-refresh when cache is stale)
**Test command**: `curl -s -m 30 'https://hot-api.vhan.eu.org/v2?type=all'` and per-board `curl -s 'https://hot-api.vhan.eu.org/v2?type=<key>'`; endpoint discovered in the JS bundle of https://hot.vvhan.com/ (`fetch("https://hot-api.vhan.eu.org/v2?type=all")`, per-card refresh `?type=${key}`)
**Sample output**: HTTP 200 in 1.46s, `{data:[{name,subtitle,update_time,data:[{type,title,hot,url,mobil_url,index}]}]}` with 17 boards. Fresh on 2026-12-08: 抖音热点 19:00, 今日头条 19:00, IT之家 19:32, 机核 19:07, 澎湃 17:55, 网易 17:55, 腾讯新闻 16:23. Per-board live call works for douyinHot/itNews/toutiao (update_time = call time).
**Processing**: Upsert every returned board into the cache table (items as JSON: rank/title/hot/url/mobil_url; strip literal `undefined` from hot strings). Default view pins 9 boards: the 6 named sources vvhan still returns （微博热搜 wbHot, 百度热点 baiduRD, 知乎热榜 zhihuHot, 抖音 douyinHot, 36氪 36Ke, IT之家 itNews) plus 今日头条/澎湃新闻/腾讯新闻 substituting B站/虎扑/豆瓣， which the current vvhan interface does not provide (type=bili/hupu/douban all return `{"success":false,"message":"获取失败"}`); a 全部榜单 toggle shows the remaining cached boards from the same response at no extra upstream cost.
**Known upstream breakage (must be labeled, not hidden)**: 微博热搜 update_time 2025-09-15, 知乎热榜 2025-04-29, 百度热点 2025-12-24, 36氪 2026-01-20 — per-board live calls for wbHot/zhihuHot/baiduRD/36Ke return HTTP 500 `error code: 1101`. UI shows each board's real update_time, a 已停更 badge when stale, and per-board refresh failure keeps the cached list with an explicit note.

### api.vvhan.com/api/hotlist/{platform} (the endpoint named in the earlier conversation)
**Used by**: nothing — rejected after probing
**Test command**: `curl -s -m 45 'https://api.vvhan.com/api/hotlist/weibo'` (also zhihu, all)
**Sample output**: connection fails, HTTP 000, 0 bytes, every time; hot.vvhan.com itself loads fine and its frontend no longer calls this host.
**Processing**: Not called at runtime. The working vvhan endpoint above replaces it; the substitution is disclosed in the UI source note and the build summary.

## Long-term data behavior
- **Refresh policy**: Server cache in DB. `getBoards` serves cache and auto-refreshes when older than 15 minutes; manual 全部刷新 forces a re-call (30s anti-spam guard returns cache with a note); per-board refresh calls `?type=<key>` live and falls back to cache on upstream failure; scheduled cron every 15 minutes calls `refreshBoards` with force. Cache TTL semantics: 5-minute freshness window shown to the user.
- **Growth**: Boards table is fixed-size (one row per vvhan board, items replaced wholesale). Digests table grows by scheduled-task pushes; list shows newest 20, each deletable in UI.
- **Ordering**: Boards by pinned sort order; items by upstream rank; digests newest first.
- **Time semantics**: Upstream `update_time` is a naive `YYYY-MM-DD HH:mm:ss` string treated as Asia/Shanghai for relative-age display; `fetched_at` stored as epoch ms and rendered viewer-local. Stale = update_time more than 3 hours old.

## Rejected approaches
- **Tried**: `https://api.vvhan.com/api/hotlist/{weibo,zhihu,all}`
  **Why rejected**: Unreachable from the server environment (HTTP 000, 0 bytes on repeated attempts); vvhan's own site has moved to hot-api.vhan.eu.org/v2.
- **Tried**: Per-board types bili/bilibili/hupu/douban on the v2 endpoint
  **Why rejected**: All return `{"success":false}`; those three named sources are not offered by vvhan's current interface, so three live vvhan boards substitute in the pinned 9 and the gap is disclosed.

Imagery not needed: a text hot-list aggregator; board identity is typographic (name + rank badges), no visual subjects.

## Amendment 2026-12-08: vvhan 停更源切自建直连 (DailyHotApi-style)
- User request: `我看微博 知乎 百度 都停止了吗？ 停更的需要换成DAilyhotapi自建吧 vvhan有的在我更新的源 使用vvhan，不行的替换自建的`
- Re-probed vvhan `?type=all` 2026-12-08 ~19:55 CST: fresh boards are 抖音 douyinHot 19:40, IT之家 itNews 19:52, 今日头条 toutiao 19:40, 机核 gcores 19:07, 澎湃 pengPai 17:55, 网易 wyNews 17:55, 腾讯 qqNews 16:23, 知乎日报 zhihuDay 10:57, 虫部落 chongBluo 12:00, woShiPm 12:00. Stale: 微博 wbHot 2025-09-15, 微博要闻 wbNews 2025-09-15, 知乎热榜 zhihuHot 2025-04-29, 百度 baiduRD 2025-12-24, 36氪 36Ke 2026-01-20, 虎嗅 huXiu 2026-06-03, 数字尾巴 dgtle 2025-04-08. B站/虎扑/豆瓣 still absent from vvhan.
- Routing implemented in `server/src/actions.ts`: a vvhan board counts as updating only when its `update_time` is within 24h; fresh vvhan boards are upserted with `source='vvhan'`. Pinned boards vvhan no longer updates or never offered are fetched directly from the platform in the server action (the DailyHotApi approach, self-hosted in this artifact rather than a separate DailyHotApi deployment) and stored with `source='self'`; if vvhan resumes updating a board it automatically switches back. Stale vvhan boards with no self replacement （数字尾巴/微博要闻/虎嗅） are deleted from cache on refresh instead of showing dead data. UI badges each card vvhan / 自建直连.
- Self-direct endpoints, all probed live 2026-12-08 with a browser UA + referer, HTTP 200 with current data:
  - 微博热搜 `https://weibo.com/ajax/side/hotSearch` → `data.realtime[]` word/num (51 items); link `https://s.weibo.com/weibo?q=#word#`.
  - 知乎热榜 `https://api.zhihu.com/topstory/hot-lists/total?limit=50` → `data[]` target.title/id + detail_text 热度 (30 items); `https://www.zhihu.com/api/v3/...` variant returns 401, not used.
  - 百度热点 `https://top.baidu.com/api/board?platform=wise&tab=realtime` → cards content word/url/index (51 incl. one 置顶， excluded); no hot score in this payload, hot left blank.
  - 36氪热榜 POST `https://gateway.36kr.com/api/mis/nav/home/nav/rank/hot` body `{"partner_id":"web","timestamp":<ms>,"param":{"siteId":1,"platformId":2}}` → `data.hotRankList[]` templateMaterial.widgetTitle/statRead via curl; but Bun/Node `fetch` to gateway.36kr.com is reset by 36kr's WAF (TLS fingerprint; curl passes, fetch clients consistently ECONNRESET, verified repeatedly), and 36kr.com HTML returns a verification page. The self fetcher is implemented anyway; while the WAF blocks it, refresh notes say 36氪直连失败 and the stale vvhan board stays labeled 上游已停更 instead of pretending to be fresh.
  - B站热门视频 `https://api.bilibili.com/x/web-interface/popular?ps=50&pn=1` → title/bvid/stat.view.
  - 虎扑步行街热帖 `https://bbs.hupu.com/all-gambia` HTML → `t-title`/`t-replies` anchors `/<id>.html` parsed by regex.
  - 豆瓣热门电影 `https://m.douban.com/rexxar/api/v2/subject_collection/movie_hot/items?os=ios&for_mobile=1&start=0&count=50` → title/url/rating.value. Note: 豆瓣小组热议 `https://www.douban.com/group/explore` returns 403 login wall, so the board is labeled 热门电影， not 热议.
- Schema: migration `0003_add_board_source.sql` adds `boards.source` ('vvhan'|'self'). Pinned 9 now: wbHot, douyinHot, baiduRD, zhihuHot, bili, hupu, douban, 36Ke, itNews.

## Amendment 2026-12-08 (later): 36氪换方案 + 抖音改官方直连
- User request: `36那个你换个方案试试，然后我看抖音榜从官方看到好像出入，这是最新事件的热榜吗` (with a Douyin search-page screenshot showing 5000万+ heat values).
- Douyin check 2026-12-08 ~20:12 CST: vvhan douyinHot (update_time 20:00) vs Douyin official billboard `https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/` (active_time 20:11:14, word_list 50) — same top items in same order （欧冠巴萨vs曼城 1210.5万 / 12102144, 第十六届中国航展， 推动中国经济航船破浪前行， 勇士120:119险胜鹈鹕...). So the board was the latest official hot list; vvhan merely relays it with lag. The screenshot's 5000–6000万 values are search-page video-card heat, a different metric. Douyin now fetches the official billboard directly (`PREFER_SELF`, updateTime = active_time, link = douyin.com/search/<word>), falling back to vvhan only if direct fails. Bun fetch to iesdouyin verified 200.
- 36氪 alternatives tested 2026-12-08: NewsNow public instance `newsnow.busiyi.world/api/s?id=36kr{,-quick,-renqi}` → "Invalid source id" (weibo id works, 36kr removed); 60s `60s.viki.moe/v2/36kr` → 404 (no such endpoint); RSSHub public → Cloudflare challenge; tophub.today node Q1Vd5Ko85R → only 8 items, stale vs official; gateway.36kr.com via Bun fetch with full browser headers → still ECONNRESET (WAF TLS fingerprint), curl passes.
- Chosen: DailyHotApi public instance `https://dailyhotapi.3yu3.top/36kr` (found via api.aa1.cn doc listing, last-checked 2026-12-08 18:20). Verified: HTTP 200 via curl and Bun fetch, 50 items, updateTime fresh (2026-12-08T12:10:46Z), top items identical to official gateway hotRankList fetched via curl at the same time. Its `hot` small integers have unclear semantics and are not displayed. Fetcher tries official gateway first each refresh, falls back to this instance with source='dailyhot' (UI badge DailyHotApi), and rejects relay data older than 24h. No DB migration needed: boards.source is plain TEXT without CHECK; only TS/zod enums gained 'dailyhot'.

## Amendment 2026-12-08 (later): 按 v3 方案补齐 59 入口
- User request: `还差多少源，之前定的方案，继续完善`. Baseline: 59 entrances in the v3 PDF, only ~10 covered （微博/百度/抖音/头条/知乎/B站/豆瓣电影/36氪/IT之家/虎扑）.
- Added `PLAN_CATALOG` (59 entrances, 8 categories) in actions.ts; getBoards returns plan+coverage; UI gets category tabs + 未接通 tab. GitHub Trending daily counts for both AI 天榜 and 科技全语言 entrances (one board).
- Newly connected, all probed live 2026-12-08 evening CST with Bun fetch + browser UA:
  - Official free: GitHub Trending daily/weekly HTML parse, GitHub Search API AI topic (last 30d, unauthenticated), HF models trendingScore, HF daily_papers, arXiv cs.AI/cs.CL Atom, Product Hunt Atom feed (+AI keyword filter), 量子位/开源中国/什么值得买 RSS, labs RSS merge (OpenAI/DeepMind/Google AI), HN Firebase topstories (+AI filter, shared 5-min cache), V2EX hot API, Steam featuredcategories topsellers.
  - Self direct: 今日头条 hot-board (vvhan fallback), IT之家 RSS (vvhan fallback), 掘金 article_rank, CSDN hot-rank, 虎嗅 homepage h3 links, 魔搭 PUT /api/v1/models, 金十 flash_newest.js, 东方财富 getFastNewsList, 同花顺 tapp news push, 华尔街见闻 lives API, 第一财经 getlatest, 直播吧 homepage news links, 汽车之家 homepage news links, 懂车帝 homepage article/video links, Google Trends RSS geo=TW (geo=CN returns 400; labeled 台湾每日热搜）.
  - Relay (labeled on card): DailyHotApi public instance tieba + douban-group （讨论精选， not 热议）; NewsNow public instance cls + xueqiu （热门股票 with 涨跌， not 热帖） + dongqiudi. NewsNow works via Bun fetch; curl gets Cloudflare challenge.
- Still external-only (14), each with reason + external link in UI: 快手 (GraphQL needs signing; timeout), 小红书 (login wall; 60s rednote 500), 微信搜一搜 (no route), 微博文娱 (visitor system), 猫眼票房 (signed API; 60s maoyan 500), Papers With Code (API returns HTML, treated as defunct; HF Papers replaces), 机器之心 (RSS returns HTML, API data frozen 2022), AIbase (no parseable list), 淘宝/京东热搜 (no public board), TapTap (no stable structure), X Trends (paid, excluded per plan), Reddit (JSON 403/RSS 404), YouTube Trending (no logged-out board; Data API needs key).
- Source enum extended with official/newsnow (boards.source is plain TEXT, no migration). Expected coverage after refresh: 45/59 live, 14 external.

## Amendment 2026-12-08 (later): 条目详情页 + AI 概述接用户中转站
- User request: `各个榜单，在点榜单的时候，先进去一个自有界面，有外链链接和AI整理的这个榜单的大概介绍，总结一下内容，不需要点进去也大概知道里面讲解的是什么，一个概述` then `AI 我有中转站，我给你baseurl和key，以及模型 你帮我写调用和分析` then `到时候你把这个做成环境变量，实际项目代码中可自行配置的文件`, gave baseurl `https://happycoding.xyz` and models `deepseek-v4.1-flash`、`glm-5.3-flash` in that order, then `接上吧`.
- Key handling: user filled the key through the secure capture card; it lives in the registered `custom.happycoding` connector, never in code/chat/.env in this workspace. Verified 2026-12-08 via connector helper: both models answer; deepseek ~3-17s, glm ~4-6s; glm needs max_tokens >= 800 (reasoning eats small budgets, content comes back empty); read only `choices[0].message.content`, ignore `reasoning_content`.
- Implementation: clicking an item opens an in-artifact detail view (title/board/rank/hot/update time, AI 概述/发生了什么/为什么火/各方说法/要点， reference search links, external original link, regenerate button) instead of jumping straight out. `getItemSummary` validates the item exists in the current board cache, serves 24h cache from new `summaries` table (migration 0004), otherwise gathers reference material via `ctx.tool.web_search(title)` and calls the relay through a privileged handler (`server/src/privileged.ts`) that reads env config: `AI_BASE_URL` (default https://happycoding.xyz), `AI_API_KEY`, `AI_MODEL` (comma-separated, tried in order, default deepseek-v4.1-flash,glm-5.3-flash), optional `AI_TIMEOUT_MS` (default 120000). `.env.example` documents the file; `.env` is gitignored. With no `AI_API_KEY` and base host happycoding.xyz, the privileged handler calls the connected Happycoding connector helper so it works in Muse without the key entering project code; in a self-hosted copy, filling `.env` switches to direct OpenAI-compatible `POST {base}/v1/chat/completions` (redirects not followed on the authenticated request, max_tokens 1600, temperature 0.2).
- Grounding: prompt restricts the model to the title + search snippets, forbids invented names/numbers/quotes/causes, and requires explicitly saying when only the title/summary is confirmable; failure returns an error note with the external link still available, no fabricated summary. Non-owner viewers only see already-cached summaries (generation spends the owner's relay quota).
- Latency budget found in testing 2026-12-08: the action request has a 30s wall-clock cap; first attempt (search + model) exceeded it. Search now races at 6s (title-only fallback), first model attempt capped at 14s, fallback at 8s, so the ordered deepseek→glm fallback fits; measured model calls ~3-7s / ~4-6s.
- Final latency/quality tuning 2026-12-08 (measured): JSON + per-field length limits made both models burn ~1400-2000 reasoning tokens and return empty content; a short labeled-lines prompt （概述/发生了什么/为什么火/各方说法/要点） with 3 search snippets (<=180 chars, search raced at 3s) brought deepseek to ~750 completion tokens. Connector helper max_tokens raised 800→2000 (and direct env path uses 2000). Model-call budget is 24s total inside the 30s request cap: deepseek first with the full budget, glm only with whatever remains after a fast failure. Verified end-to-end in sandbox: 微博榜首「腾讯音乐被曝流失6400万月活」 generated by deepseek-v4.1-flash with sources, second call served from cache.
- Model order swapped 2026-12-08 at user request (`换成 glm 先，deepseek 兜底`, because glm measured faster ~4-6s vs deepseek ~17s and loading felt long): default `AI_MODEL` is now `glm-5.3-flash,deepseek-v4.1-flash` in privileged.ts fallback, `.env.example`, and README; detail-page loading copy updated to match. Budget logic adjusted so a non-last model cannot consume the whole 24s model budget: measured the same evening with the actual summary prompt, glm took ~30s and deepseek ~18s (reverse of the simple-question timing), and a 14s/10s split made both time out twice; so glm gets a short first window (~9s, 15s reserved for the deepseek fallback; at the relay speed measured that night even a 5s/19s split timed out on both, so 9/15 is the balanced split for normal relay speed), and a fast glm failure gives deepseek the remaining time.

## Amendment 2026-12-08 (later): AI 中转站换 codegoai 公益站
- User request: `换个公益站吧 baserurl: https://codegoai.com/v1 模型：deepseek-v4.1-flash-1017、deepseek-v4.1-flash、glm-5.3-flash 这三个模型 key我在单独给你，你帮我替换了`. Key filled via secure capture card into the registered `custom.codegoai` connector; never in code/chat/.env.
- Verified 2026-12-08 via connector helper: all three models answer in a few seconds (deepseek-v4.1-flash-1017 ~3.9s on a trivial prompt), much faster than happycoding. codegoai refuses requests without a browser User-Agent (403, error code 1010), so the direct env-key path in privileged.ts now sends one too.
- Changes: default `AI_BASE_URL=https://codegoai.com/v1`, default `AI_MODEL=deepseek-v4.1-flash-1017,deepseek-v4.1-flash,glm-5.3-flash` (privileged.ts fallback, `.env.example`, README, detail-page loading copy, action description). No-key path now spawns the Codegoai connector helper when host is codegoai.com; that helper's `--base-url` includes `/v1` (it appends only `/chat/completions`), unlike the old happycoding helper. Connector helper `max_tokens` raised 800→2000 for summary-length output. Model budget reworked for three models: 24s total, each non-last model reserves 7s per remaining fallback (first attempt ≤ ~10s).

## Amendment 2026-12-09: AI 概述改三模型并行竞速（修全部超时）
- User report: screenshot of 微博榜首「国防部回应解放军2027年攻台」detail page: `AI 概述生成失败：模型都调用失败（deepseek-v4.1-flash-1017：调用超时（10 秒）；deepseek-v4.1-flash：调用超时（7 秒）；glm-5.3-flash：调用超时（7 秒））`.
- Root cause measured 2026-12-09 with the real summary prompt via the Codegoai connector helper (parallel): glm-5.3-flash ~7.1s, deepseek-v4.1-flash ~9.7s, deepseek-v4.1-flash-1017 ~18.3s. The earlier "few seconds" verification used a trivial 1+1 prompt; real summary generation (reasoning 447-548 tokens on the deepseek models) needs far more. Sequential fallback splitting the 24s model budget into 10/7/7s starved every model, guaranteeing total failure.
- Fix in `server/src/privileged.ts`: race up to the first 3 configured models in parallel, each with the full 25s budget (30s request cap minus <=3s search), first success wins and the rest are cancelled (AbortController for direct fetch, SIGKILL for the connector helper child). Trade-off disclosed to user: up to 3 relay calls per uncached summary (free公益站 quota, 24h cache). Loading copy, action description, README and .env.example updated to say 并行竞速 instead of 顺序调用.

## Amendment 2026-12-09: 试接 Papers With Code 复活版（第 46 个源）
- User request: `先试接 Papers With Code 复活版这一项`（原站 paperswithcode.com 2025-07 已被 Meta 下线、数据冻结；复活版 paperswithcode.co 为 HF 开源团队 Niels Rogge 2026-05 上线，Apache-2.0）。
- Probed live 2026-12-09 ~14:39 CST: homepage `https://paperswithcode.co/` HTTP 200, advertises API catalog via Link headers (`</api/v1/openapi.json>; rel="service-desc"`). OpenAPI (`https://paperswithcode.co/api/v1/openapi.json`): "Anonymous, read-only experimental beta", includes `GET /api/v1/papers/trending` — ranked by EMA-smoothed GitHub star velocity of official repos, recomputed hourly by cron, params limit (1-100, default 20) / max_age_days / min_velocity.
- Verified with Bun fetch + browser UA (same client as server actions): `https://paperswithcode.co/api/v1/papers/trending?limit=50` → HTTP 200 in ~1.1s, 50 items, all with title + arxiv_id/paper_id, top papers dated 2026-12-01..07 (fresh), `trending.stars_gained_24h` / `velocity_24h` present; rate limit 120/min (`ratelimit-policy "catalog";q=120;w=60`), cache-control max-age=60. Paper page `https://paperswithcode.co/paper/2612.02442` → 200. No MCP needed; plain public JSON API fits the existing fetcher pattern.
- Implementation: `pwc` removed from external-only in PLAN_CATALOG (subtitle 热门论文 · 复活版）, new SELF_SOURCES fetcher stores title/rank/link (`https://paperswithcode.co/paper/<arxiv_id>`) + hot as `24h ★+<stars_gained_24h>`, source='official'. Coverage 45/59 → 46/59, external-only 14 → 13; footer updated. Beta API caveat: breaking changes announced ≥14 days ahead per its docs; if it breaks, refresh failure keeps cache labeled, same as other sources.

## Amendment 2026-12-09: 补接剩余 13 个中的 7 个（46/59 → 53/59）
- User request: `剩下的去接通一下 没有的源从网上找找看`. Re-probed all 13 external-only entrances live 2026-12-09 ~15:00 CST with Bun fetch + browser UA (same client as server actions); paid APIs found on the web (DataXAPI/Scavio/okdata/RedFox etc., ~$0.002-0.04/call) rejected per the plan's free-only rule.
- Newly connected (all verified end-to-end via refreshBoard in sandbox):
  - 快手热榜: homepage SSR `https://www.kuaishou.com/?isHome=1` embeds rank-item list (1 置顶 + 9, hot values like 1262.8万）, parsed per chunk.
  - 微博文娱榜: `https://weibo.com/ajax/statuses/hot_band` (referer weibo.com) band_list carries `channel_type`; filtering `Entertainment` gives ~17-20 items. Labeled 文娱榜（热搜文娱类） — it is the entertainment slice of the hot-search board, not the standalone 文娱榜 page (visitor-system blocked).
  - 猫眼实时票房: `https://piaofang.maoyan.com/dashboard-ajax/movie?orderType=0&uuid=...&timeStamp=...&User-Agent=...&index=1&channelId=40009&sVersion=2&signKey=abc` → 200, 99 films, today box office desc, updateInfo.updateTimestamp fresh; top 50 stored, hot = boxSplitUnit, link `https://m.maoyan.com/movie/<id>` (verified 200).
  - 机器之心最新资讯: article-library page's own API `https://www.jiqizhixin.com/api/article_library/articles.json?sort=time&page=1&per=12` → 20 fresh articles (per/page params ignored upstream), link `/articles/<slug>`.
  - AIbase AI资讯: `https://www.aibase.com/zh/news` SSR, titles in `aria-label="阅读文章: ..."` anchors `/news/<id>`, ~20 items, link `/zh/news/<id>` (verified).
  - TapTap 安卓热门榜: `https://www.taptap.cn/top` JSON-LD ItemList = top 10.
  - X 全球趋势: official API paid; free relay trends24 `https://trends24.in/` first hourly card (data-timestamp ~22min old at probe), 25 items with tweet counts, source='trends24' badge added (schema enum + UI; boards.source is plain TEXT, no migration).
- Still external-only (6), reasons updated in UI after this round of searching:
  - 小红书： explore SSR has no notes, edith search/recommend 406 (needs signing), 60s rednote 500, rest paid.
  - 微信搜一搜： no free route; tophub 微信24h热文榜 stale since 2026-09-22 (verified on node page), rest paid.
  - 淘宝/京东热搜： suggest APIs return empty/blocked; only tophub/remai 热销榜 relay exists (affiliate product links, not hot-search) — deliberately not adopted, disclosed in reason.
  - Reddit: RSS discontinued 2026-11 (404 empty feed verified), JSON 403, old.reddit login wall, new API applications closed.
  - YouTube Trending: logged-out page returns no videos, InnerTube browse timed out, Invidious instances disabled/401/reset, Data API needs key.
- Coverage after refresh: 53/59 live, 6 external. Footer口径说明 updated accordingly.

## Amendment 2026-12-09: 全面优化（P0/P1/P2 全做）
- User request: `都做了`（批准上一轮优化清单全部三档）。
- P0 定时推送：新增 `generateDigest`（daily/weekly 基于 AI 相关榜单标题用中转站模型整理、只依据标题；health 为覆盖/失败/停更清单不调模型；同日同类去重），页面推送区加「生成今日 AI 大事 / 立即源巡检」按钮；`receiveDigest`/`deleteDigest`/`generateDigest` 加 owner 校验（与 AI 概述一致）。沙箱实测 health+daily 各生成一条，daily 内容逐条对应榜单标题。生产首条 daily 由 post_submit_action 生成；定时：每日大事每天早上、每周大事+源巡检每周一、概述预热每 15 分钟（cron space_action）。
- P0 概述预热：新增 `prewarmSummaries`，精选 9 源前 10 名缺新鲜缓存的条目按名次优先补生成（单模型 glm 省额度、4 路并行、每轮最多 12 条），页面打开/全部刷新后后台触发一轮（8 条）+ 定时任务每 15 分钟一轮（12 条）。搜索材料改进：相关性分词按中英文分开（英文按单词、中文按二字组，修短/英文标题误筛），参考结果 2→4 条、摘要 150→300 字。沙箱实测预热 2/2、8 条轮 6/8。
- P1 刷新稳定性：全量刷新加进程内锁（手动/自动/定时撞车只跑一轮）；自建源改有界并发池 10 路（原分批 8 路），单请求超时 15s→12s，HN 详情 80→50 条并池化；刷新失败写回 boards.status/last_error（中文友好报错），卡片页脚可见哪张失败及原因，不再只靠一次性提示。36氪滞后根治：特权通道 curl 直连官方 gateway（fetch 被 WAF 按 TLS 指纹重置、curl 通；gateway 发完正文直接断连接致 curl 报 18，有正文即返回并由调用方校验 JSON），DailyHotApi 中转降为兜底且提示里带直连失败原因；直连带阅读量。沙箱实测 source=self、更新时间为抓取时刻。
- P1 按源标注：BOARD_META 给每张卡 cadence（实时榜/日更/周更/快讯流等）、hotLabel（右侧数字口径：播放量/回复数/今日票房/星标增量等）、staleAfterMs（低频源放宽：Product Hunt 72h、GitHub 周榜 192h、arXiv 120h、实验室博客 240h 等），卡片页脚展示，停更判定按源节奏不再统一 24h 误报。
- P2 按需加载：getBoards 加 scope（pinned/all/category/none），每榜先回前 15 条+totalItems，展开用 getBoard 拉全量；前端轮询 60s→5min。原一次返回约 336KB。
- P2 全站搜索：新增 searchAll 同时搜榜单标题、AI 概述、定时推送，分组展示；概述命中点开走缓存（条目已掉榜也能看缓存概述）。详情页加「复制标题与原站链接」和 #item=&title= 深链恢复（getBoardItem）。
- P2 .env.example：复核时称快照未见，实查文件一直存在（913 字节，含 AI_BASE_URL/AI_API_KEY/AI_MODEL/AI_TIMEOUT_MS 说明），.gitignore 已忽略 .env，无需补。

## Amendment 2026-12-09: 源码同步到用户 GitHub 仓库
- User request: `这是我的git仓库 https://github.com/elk777/elk-aggregate.git`（此前约定：建 GitHub 仓库同步源码，用户克隆到本地文件夹，后续改动基于该源码）。
- Repo verified empty and public, push via the registered `custom.github` connector (token filled through secure capture, never in code/chat). Source prepared as 29 files for one commit via Git Data API: client/, server/ (incl. .generated contract), drizzle/, package.json/bun.lock, tsconfigs, space.json, README, DATA-PLAN, AGENTS.md, .env.example, .gitignore, icon.webp; secret-pattern scan clean.
- Push status: NOT yet pushed. First attempt and retry after user said `我更新了权限 重新试试` (2026-12-09) both got HTTP 403 `Resource not accessible by personal access token` on Git Data blobs and on Contents PUT (`x-accepted-github-permissions: contents=write`); reads work (login elk777, repo size 0, still empty). The stored fine-grained token still lacks Contents Read and write on elk-aggregate, or a regenerated token was never re-filled into the connector. Next step is the user fixing the token (Repository access includes elk-aggregate + Contents Read and write, re-fill via secure card if regenerated), then re-running the same 29-file push.
- Excluded: `.env`/`server/.env` (relay key), `app.db*` (board/summary cache), node_modules, dist/build outputs, audits/, .harness/, .space-build*/. `.gitignore` expanded to cover all of these; README gained a 源码同步 section noting the `@hatch/space-sdk` local-path dependency.

## Amendment 2026-12-09 17:34 CST: 权限更新后再次重试推送，仍 403
- Re-ran the push preparation: same 29 source files, secret-pattern scan clean (no hard-coded key/token), exclusions unchanged.
- Verified with the registered `custom.github` connector: `GET /user` 200 (login elk777), `GET /repos/elk777/elk-aggregate` 200 (public, size 0, default branch main), `GET .../contents/` 404 `This repository is empty.`
- Write probe `PUT .../contents/README.md` again returned HTTP 403 `Resource not accessible by personal access token` with `x-accepted-github-permissions: contents=write`. So the token currently stored in the connector still does not have Contents Read and write on elk-aggregate (user screenshot shows Repository access correctly set to elk777/elk-aggregate, but Permissions entries visible are Read-only; Contents must be set to Read and write, and a regenerated token must be re-filled through the secure capture page before retrying).
- No artifact code changed in this retry; repo remains empty until a token with Contents write is stored.

## Amendment 2026-12-09 17:48 CST: 新 token 推送成功
- User supplied a new token via secure capture (`我给你新的token`). Verified write access: Contents PUT initialized the empty repo (Git Data blobs on an empty repo return 409 `Git Repository is empty`, so initialization via Contents API is required first), then all 29 source files were pushed via Git Data API as a single orphan commit `2e8f373c30b400a4080849ec931f3784f74fc48e` on main (force-updated ref), https://github.com/elk777/elk-aggregate/commit/2e8f373c30b400a4080849ec931f3784f74fc48e
- Verified via recursive tree: exactly 29 files, no `.env`/`server/.env`/`app.db*`/node_modules/build outputs; secret-pattern scan clean before push (`.env.example` AI_API_KEY empty).
- Future changes sync to https://github.com/elk777/elk-aggregate.git; user clones to local folder.

## Amendment 2026-12-09: AI 大事独立板块 + 概述只显示「正在整理描述」+ 强制中文解释
- User request: `把ai大事这块单独拆出一个板块去展示，现在最底下呢，不好查看，而且进行 AI概述页的时候，直接展示 正在整理描述即可， 不需要展示什么模型啥的， 而且展示的内容必须是中文解释的，就算是国外信息也要整理成中文的`
- UI: 顶部页签新增「AI 大事」（精选 9 源之后），点开单独展示每日/每周大事与源巡检，页面底部不再放推送区；板块内可立即生成今日/本周大事和源巡检。搜索等处「推送」说法统一为 AI 大事。
- 概述页：整理中只显示「正在整理描述…」，不再展示模型名/并行调用说明；概述头部去掉模型署名，失败提示改为「概述整理失败，可重试或点原站看原文」（不露模型与调用细节）；AI 大事正文去掉模型署名，旧推送展示时也剥掉。
- 中文解释：概述与每日/每周大事提示词都要求全部简体中文，国外标题/材料先翻译理解再用中文说明，专有名词可保留原文但须中文说明；服务端校验整理结果中文字符数，不足不缓存不展示。概述缓存键换为 zh2 前缀，旧缓存（国外条目可能英文）不再展示、重新整理生成中文版，搜索也只返回 zh2 概述。

## Amendment 2026-12-09 晚: 刷新稳定性（1）+ 第二/三阶段（3）
- User request: `把 1 和 3 开始进行吧`（1=刷新稳定性：10 张超时榜复核+36氪中转；3=v3 第二/三阶段：跨平台事件聚合、趋势历史、订阅预警、个人频道、PWA）。
- 复核实测（2026-12-09 18:15 CST）：快照里 10 张超时榜中 8 张单刷正常（2-4 秒）；真正卡的是快手、魔搭、虎嗅——服务端 fetch 对快手 25 秒无响应、魔搭 12 秒以上不回响应头、虎嗅首页正文滴流 25 秒读不满 200KB；curl 同接口约 4 秒，`--compressed` 后快手 14.6s→3.1s、魔搭 12.8s→6.3s。36氪单刷官方直连正常，全量刷新时偶发降级 DailyHotApi 中转（滞后）。
- 修复：新增特权 curl 通道 `fetchSlow`（白名单快手/魔搭固定接口，--compressed，快手读够 140KB 热榜段即停，curl 超时不再叠加直连等待）；虎嗅改官方 RSS `https://rss.huxiu.com/` 只读前 512KB（约 29 篇，3-4 秒，source=official）；TapTap 页面只读前 320KB；fetchText 支持 maxBytes 截断读取、默认超时 12s→10s；vvhan 全量/单榜上限 7 秒；单刷跳过微博/百度/知乎/36氪的 vvhan 探活（长期 500、白等 1-5 秒，全量仍检测恢复）；全量刷新慢源+精选先跑、并发 10→14、失败在时间预算内自动重试一轮（最多 10 张）。沙箱实测：快手/魔搭/虎嗅单刷恢复，全量刷新 59 张全部成功零失败。
- 事件聚合 `getEvents`：各榜前 20 名按中文 3/4 字组+英文词组稀有度贪心聚类（话题词过滤、防链式漂移），事件卡显示覆盖榜单数/最高名次/各榜条目。实测榜首事件为杨有林（7 榜）、流浪地球3（7 榜）、信通院大模型评测（6 榜）。
- 趋势历史：新表 snapshots，每次刷新（间隔≥12 分钟）存每榜前 20 名快照保留 8 天；条目带 prevRank 显示 ↑↓ 升降；详情页近 7 天排名/热度曲线（getItemTrend）。历史从上线后积累，首次打开用当前榜单存第一份，不回填不存在的数据。
- 订阅预警+个人频道：新表 subscriptions/alerts/user_prefs；「我的」页签关注榜单（卡片星标或按分类点选）、关键词订阅（可限定榜单/名次），每次刷新后扫描命中生成站内预警（同条每天一次、未读角标、全部标已读）；仅站主可改。无外部推送通道，预警为站内展示。
- PWA：manifest.webmanifest + 图标（由现有 icon.webp 生成 192/256 PNG）+ sw.js（外壳缓存、离线打开、数据接口不缓存）+ 安装提示按钮。托管构建只允许一个 JS bundle，sw.js 不能进 dist；Muse iframe 内不注册 SW/不挂 manifest，独立部署时把 client/sw.js 与 dist 的 manifest/图标/index.html 同目录发布即可安装。
- 迁移 0005 新增 snapshots/subscriptions/alerts/user_prefs 四表。

## Amendment 2026-12-10: App 式界面改版（按用户原型图）
- User request: `把当前界面整理一下，更符合一个app的布局` / `界面不够美观，简约、大气` / `热榜不需要展示了，直接顶部就是搜索框即可`，并给出原型图（workspace/user/media_library/image/image-5fd9f947.png）说「这类的」。
- UI only, no data/source change: 顶部无标题、只有浅灰圆角搜索框（占位「搜索热榜、事件、关键词」）+ 右侧刷新图标；下方单行横滑文字分类（首页/AI大事/全网事件/综合社交/AI/科技/财经/…），选中黑字加粗 + 红下划线；首页先放 AI 大事大标题卡（最新每日大事，点开进 AI 大事板块），再放「精选榜单」卡（精选 9 源横滑小页签、默认前 5 条、可展开全部）；底部固定导航 首页/榜单/大事/事件/我的（我的带未读预警角标）。整体简约大气：#F7F7F7 浅灰底、白卡 20px 圆角淡阴影、黑灰文字、红色只点缀第一名/选中下划线/AI大事标签，排名改为纯数字（第一名红、其余浅灰），来源徽章改中性灰。覆盖/缓存状态行移到页脚，功能（搜索/刷新/分类/详情/事件/订阅）不变。

## Amendment 2026-12-10: AI 大事每日+每周一起展示
- User request: `AI大事这块 自动把每日和每周的都展示出来 现在只展示了每日`.
- Root causes: 首页 AI 大事卡只取最新 daily；`listDigests` 只按时间取最近 N 条，每周大事（一周一条）会被每日大事挤出 limit=5/20 的列表；且每周定时任务周一才跑，首条每周尚未生成。
- Fix: `listDigests` 并入最新一条 daily/weekly/health 再合并去重；首页卡上下两段同时展示最新每日（大标题）与最新每周；AI 大事板块最新每日、最新每周固定排最前、历史跟后，任一缺失显示占位说明。本次发布后用 post_submit_action 立即生成一条 weekly（`generateDigest {kind:"weekly"}`，同日去重），之后仍每周一自动生成。

## Amendment 2026-12-10: AI 概述改进 1+2+3 一起做
- User request: `AI概述这块 还有啥可以改进的地方吗` → 助手列 4 项并建议先做第 1 步或 1、2、3 一起做 → 用户 `一起做`。
- 1 材料加深：`searchContext` 过滤低质来源（YouTube/社交平台/搜索结果页）、按相关性排序，抓得分最高 1-2 条来源正文（公开 http(s) 校验、重定向逐跳校验、只读前 300KB、取相关段落摘录，搜索+抓正文总预算约 4.5 秒不挤模型时间）；要点末尾带来源编号 [n]；来源列表显示编号/域名/发布时间/正文或摘要；材料不足详情页直接标「参考材料较少，仅 X 条来源」。
- 2 AI 大事可点：候选条目编号给模型选，选中的解析回榜单条目存 `digests.items_json`（迁移 0006），大事卡下方「提到的榜单条目」点开跳详情页；每日/每周互相去重（近 7 天另一类讲过的话题从候选剔除并在提示词里列明）；每周标题改为一周日期范围（如 12月4日-12月10日）；`generateDigest` 加 `force`，页面按钮手动重新生成覆盖当天那条，定时任务仍同日去重。
- 3 缓存/预热：缓存按榜单节奏分级（实时榜/快讯 6 小时、日更 24 小时、慢变/周更 72 小时）；同事件跨榜复用已有新鲜概述不重复生成；预热扩围为精选前 10 → 其他榜前 3 → 精选 11-20 → 其他榜 4-10，同事件已覆盖的跳过；详情页整理中显示已等待秒数。
- 沙箱实测：36氪榜首概述抓到钛媒体正文、要点带 [1]、材料较少标注正确；每周大事生成标题带日期范围、8 条结构化条目可点、与每日话题去重（无 Nano Banana 重复）。

## Amendment 2026-12-10: 方案差距 2-8 项补齐（1 搁置）
- User request: `当前项目跟之前的方案还差些什么功能？` → 助手列 8 项 → 用户 `1先不做， 其余的都要做`。第 1 项（6 个未接通入口）按用户决定继续外链占位，未动。
- 2 分享卡片：事件卡与 AI 大事卡新增「分享卡片」，浏览器 canvas 生成 1080×1350 PNG 下载保存（不生成站外链接）。
- 3 预警升级：订阅加 entityType（关键词/行业同义词扩展/公司/人物，多别名逗号分隔）、triggerType（名次/排名跃升/多平台共振/任一）、夜间静默（上海时间，静默期只记站内）、站外推送开关；站外推送支持 webhook（Bark/Server酱/通用 JSON，公网地址校验）与 PWA Web Push（web-push 库、VAPID 密钥首次生成存 DB 不进代码、sw.js push/notificationclick 处理、设备订阅登记）；页面打开时新预警本机通知。沙箱实测：台积电公司共振订阅命中 6 榜、静默期 pushStatus 正确；王安宇人物跃升订阅命中 1 条。
- 4 趋势历史搜索：快照改前 50 名、保留 30 天（7 天内细粒度、更早每天一份降采样）；新增 item_history 历史索引（首次/最近上榜、最佳名次、记录次数，长期保留，从已有快照回填真实数据）；searchAll 返回历史记录与汇总统计，搜索页展示。详情趋势曲线扩到近 30 天。沙箱实测搜「台积电」历史 29 次记录/8 榜/首次上榜时间正确。
- 5 事件聚合质量：词组贪心改 TF-IDF 稀疏向量余弦相似度聚类（阈值 0.22）；综合热度 0-100（覆盖榜数 45 + 名次/热度归一化均值 35 + 最高名次 20）；人工修正入口（移出误聚条目/改事件标题，存 event_corrections 并生效）。沙箱实测榜首事件台积电营收 6 榜综合热度 76，误聚条目移出成功。
- 6 分级刷新+队列：refreshMinutesFor 分级（综合社交 10 分钟、科技/财经/视频/体育 30 分钟、AI 资讯 60 分钟、天榜/日更 1 天、周榜 7 天、慢变 6 小时）；refreshBoards 加 mode=due 只刷到期榜（失败源 30 分钟后重试）；进程内刷新队列串行执行、轮内 14 路并发，队列状态在源健康面板可见；定时任务改每 5 分钟 mode=due。沙箱实测 due 只更新 6 张综合榜、紧接着再跑无到期不打上游。
- 7 源健康+反馈：boards 加 disabled/failure_count/last_success_at/last_attempt_at；「我的」源健康面板（状态/失败次数/刷新间隔/下次到期/队列/反馈汇总）+ 单源下线恢复（下线不展示不刷新）；AI 概述详情页「有用/没用」反馈落库汇总。沙箱实测下线/恢复、反馈写入均通。
- 8 架构：v3 的 Nuxt+PostgreSQL+pgvector+Redis+Docker 在 Muse web artifact 运行时内无法替换（运行时固定 React+服务端动作+SQLite），未做迁移；等价实现为进程内刷新队列、TF-IDF 向量聚类、SQLite 历史索引。独立部署迁移需另立项目评估。
- 迁移 0007：boards/subscriptions/alerts 加列，新增 item_history/summary_feedback/event_corrections/push_subscriptions 四表。新增依赖 web-push（+ @types/web-push）。

## Amendment 2026-12-10: 分享卡片全量长图 + 列表骨架屏
- User report: `ai大事的分享卡片也不是全部的啊 我试了一下就只展示了三条，加载过程中的列表帮我做一下ui优化就是使用骨架屏`.
- Root cause: share canvas was fixed 1080×1350, digest body sliced to 6 paragraphs / items to 5, each paragraph capped at 3 wrapped lines, and drawing stopped at y>1150 — long paragraphs filled the card after ~3 entries.
- Fix: `ShareCardButton` now takes full sections (digest body all paragraphs + all mentioned board items under a heading; event all items), pre-measures every wrapped line, and sizes the canvas height to content (1080 wide, min 1350, long image when needed) with no slicing/truncation.
- Skeleton screens: shared `SkeletonRows/SkeletonText/BoardCardSkeleton/BoardGridSkeleton/FeaturedBoardsSkeleton/DigestCardSkeleton` + shimmer CSS (dark mode + prefers-reduced-motion) wired into home digest card, featured boards, board grids (category/all/missing/mine), board/featured expand-all fetching, AI digest list, events, search results, mine (channels/subscriptions/alerts), source health, item summary and trend. Digest/mine empty states no longer flash while loading.

## Amendment 2026-12-10: 独立部署（自有云服务器+备案域名）+ 安卓/iOS 安装包
- User request: `我有对应的云服务和域名都已经备案好了，你帮我做其他的吧，到时候告诉我如何部署即可，你把域名做成环境变量即可，我到时候直接替换后端请求地址` + earlier `如果最后打包成一个app的话，出安卓和ios版本，不上线应用商城，只出一个安装包即可`.
- Same source, two shells: Muse artifact unchanged in behavior (default same-origin ./actions, server-settings UI hidden). Standalone adds deploy/ (Bun server reusing server/src/actions.ts verbatim via deploy/shims replacing @hatch/space-sdk + @space/privileged, bun:sqlite+drizzle DB with drizzle/ migrations, in-process scheduler replacing managedCronJobs: 5min due refresh/15min prewarm/daily 08:00/weekly Mon 08:30/health Mon 09:00 Asia/Shanghai), Dockerfile + docker-compose (data volume), Caddy/Nginx reverse-proxy examples, deploy/.env.example, deploy/README.md deployment manual.
- Domain as env var: web PUBLIC_API_BASE_URL injected at runtime into index.html (window.__HOTLIST_API_BASE__), change domain = edit .env + restart, no rebuild; Capacitor app build-time API_BASE_URL define in deploy/build.ts. client/src/api.ts resolves runtime > build-time > same-origin default.
- Owner auth standalone: OWNER_TOKEN env, client sends x-owner-token from localStorage (「我的 → 服务器设置」, standalone-only UI); unset token = everyone owner with startup warning. CORS allows Capacitor origins; per-IP rate limit.
- ctx.tool.web_search standalone: SEARCH_PROVIDER duckduckgo (default free HTML) / brave / tavily with SEARCH_API_KEY; empty results degrade to title-only summary as before. AI relay requires user's own AI_API_KEY standalone (no connector).
- App: capacitor.config.ts (APP_ID env, webDir deploy/dist-client) + GitHub Actions android.yml (debug-signed installable APK artifact) and ios.yml (macos build; unsigned .app without signing secrets, Ad Hoc IPA when IOS_* secrets configured — installable IPA requires user's Apple Developer account, disclosed in docs). deploy/package.json is the standalone dependency list without @hatch/space-sdk (Docker/CI use it as root package.json).
- Verified in sandbox: bun deploy/build.ts all (server+client, API_BASE_URL baked into bundle), standalone server on temp DB: migrations 0001-0007 applied, /healthz ok, index runtime config injection, listDigests/getMine ok, guest deleteDigest rejected (只有站主), owner token accepted, CORS preflight for capacitor://localhost ok, refreshBoard wbHot fetched 50 real items. APK/IPA themselves not built here (no Android SDK/Xcode/Apple cert in sandbox); CI workflows provided.

## Amendment 2026-12-10: 独立部署换 Next.js + React 全栈（Web+H5，不打包 App）
- User requests: `算了 先不打包成app了 这版目前就是web+h5 做好适配即可` then `换成全栈的吧 使用nextjs react对应的技术栈`.
- Change: the self-hosted deployment is now a Next.js 15.5 + React 19 fullstack project at repo root — App Router page (`app/page.tsx`, dynamic SSR shell + skeletons, desktop/H5 same page), Route Handler `app/actions/route.ts` (POST {action,args}, rate limit + owner-token check), `app/healthz/route.ts`, `instrumentation.ts` in-process scheduler (5min due refresh / 15min prewarm / daily 08:00 / weekly Mon 08:30 / health Mon 09:00 Asia/Shanghai), `lib/hotlist-runtime.ts` (better-sqlite3 + Drizzle, drizzle/ migrations, privileged AI/curl channels, DuckDuckGo/brave/tavily search), `lib/shims/` replacing @hatch/space-sdk imports so the same `client/` UI + `server/` actions run unchanged. Domain stays an env var: `PUBLIC_API_BASE_URL` injected at request time in `app/layout.tsx` (change domain = edit .env + restart); empty = same-origin. Root `Dockerfile` (Next standalone, node:22, curl for 36kr/kuaishou/modelscope) + `docker-compose.yml` + `.env.example` replace the previous Bun standalone server; Capacitor config, Android/iOS GitHub workflows and `deploy/` were removed per the no-App decision. `@hatch/space-sdk` moved to optionalDependencies so clone-and-install outside Muse skips it (verified: npm/bun tolerate the missing optional file tarball; `npm ci` does not, so docs use `npm install` and direct deps are pinned exact).
- Muse preview shell unchanged in behavior: Muse's runtime cannot run a Next.js server, so inside Muse the same UI/actions still run on the artifact runtime; the Next.js build is the deployable Web+H5 version for the user's cloud server + filed domain. Disclosed to user, not presented as Muse itself running Next.
- Verified in sandbox: `tsc -p tsconfig.json` clean; `next build` succeeds (routes /, /actions, /healthz dynamic); `next start` on a fresh temp DB applied migrations 0001-0007, /healthz returned framework Next.js + injected domain, SSR homepage contained search box/精选榜单/AI大事 and runtime config, listDigests empty-ok, guest deleteDigest rejected （只有站主）, owner token accepted, unknown action 404, refreshBoard wbHot fetched 50 real items in ~2s. Docker image itself not built here (no Docker in sandbox); Dockerfile follows Next standalone layout and copies drizzle/public explicitly.

## Amendment 2026-12-10: 顶部 Logo 换用户选定的白底火焰柱状图
- User request: `用这个吧 换成白色背景图呢`，原图为用户上传的 `workspace/user/media_library/image/image-0fc258f5.png`（深底红橙火焰 + 白色柱状图）。
- 白色背景版文件：`workspace/imagine_media/media-generation-zhire-logo-white-bg-0-30d739a3-6ff9-4304-b5dc-b4a59bdda3f3.webp`（1600×1600，白底）。
- 已裁去大面积白边（以火焰主体为中心裁方图、缩至 512×512）存入 `client/src/assets/zhire-logo.webp`，替换顶部搜索框左侧 Logo，位置与尺寸不变。

## Amendment 2026-12-10: 顶部 Logo 换柱形图更明显的版本
- User feedback: `中间那三个柱形图不太明显`（上一版白色柱形图在白底上对比弱）。
- 新版文件：`workspace/imagine_media/media-generation-zhire-logo-white-bg-bars-clear-0-1c3a4cb0-0f62-43f0-af13-aaa335a70994.webp`（1600×1600，白底，三根柱形图加粗加高、深色高对比）。
- 已裁去外围浅灰边与大面积白边（以火焰主体为中心裁 1020×1020 方图、缩至 512×512）存入 `client/src/assets/zhire-logo.webp`，替换顶部搜索框左侧 Logo，位置与尺寸（44×44）不变，小尺寸下三根柱形图清晰可辨。
- 纠正（同日）：三根柱子不要黑色，改用与火焰一致的橙红色渐变版本 `workspace/imagine_media/media-generation-zhire-logo-white-bg-bars-orang-0-fee94104-6786-4e5a-a452-3dda8215609d.webp`（1600×1600，白底，柱子加粗加高），以火焰主体为中心裁 1040×1040 方图、缩至 512×512 存入 `client/src/assets/zhire-logo.webp`；黑色柱子版本不再使用。

## Amendment 2026-12-10: 顶部 Logo 换无白色背景版

- 无白底版文件：`workspace/imagine_media/media-generation-zhire-logo-no-bg-0-ed953a5f-659a-4670-a4a2-f0adb2778c8e.webp`（1600×1600，只有橙红火焰和三根橙红渐变柱子）。
- 原图底色为浅灰（非透明通道），已把中性浅灰底抠为透明、裁去四周留白并缩至 512×512 存入 `client/src/assets/zhire-logo.webp`；顶部 Logo 去掉原来的白色圆底与描边，位置与尺寸（44×44）不变，直接融进顶部浅灰底，深色模式下同样无白块。

## Amendment 2026-12-10: 顶部 ZhiRe 改艺术写法（轻体斜体衬线）
- User feedback: `艺术一点的写法呢 现在太规整了`（此前 ZhiRe 为标准无衬线轻体、粗细均匀）。
- 顶部 Logo 右侧 ZhiRe 改为轻体斜体衬线：Noto Serif Display Light Italic（OFL 授权的开源字体），带笔触粗细对比与弧度；位置与字号（20px）不变，只换字体。
- 只把 Z/h/i/R/e 五个字母子集为约 3KB woff2 以 data URI 嵌入 `client/src/theme.css` 的 `@font-face`（`.zhire-wordmark`），不依赖 Google Fonts 等外网字体，Muse 内与独立部署（Next.js）显示一致；回退为 Georgia/Times New Roman/宋体斜体衬线。

## Amendment 2026-12-10: 顶部 ZhiRe 换第 2 种斜体衬线（撤下毛笔字）
- User feedback: `换错了 换 2 斜体衬线`（此前误换第 3 种毛笔字）。
- 第 2 种文件：`workspace/imagine_media/media-generation-zhire-artistic-2-serif-0-fe908a0d-886f-4196-a0b1-7d4b88ae8d65.webp`（2736×912，白底，轻体斜体衬线、字距宽）。
- 已裁去大面积白边、白底抠为透明、缩至 880×256 存入 `client/src/assets/zhire-serif.webp`，替换顶部搜索框左侧 Logo 右边的 ZhiRe（高 32px、桌面 36px，深色模式反白）；毛笔字版 `zhire-brush.webp` 已删除不再使用。
