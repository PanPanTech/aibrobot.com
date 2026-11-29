# aibrobot.com — 站点说明（给 Claude / 任何 AI 助手）

## 站点定位
- **AIB Robot（AI Bionic Robot）**：英文 DTC 品类站，卖 **AI 仿生 / 陪伴机器人**——1 款 AI 表情头仿生机器人（WM-164-F-1068，164 cm 身体，**不能行走**，$3,099）+ 约 19 款成人陪伴人偶（STPE / 硅胶 / TPE，站内称"过渡产品"）+ AI 语音盒（$100 加购）。
- **成人站（18+）**：有年龄门（`AgeGate.astro` + cookie `aib_age`），`<meta name="rating" content="adult">`。
- 目标：Google 自然搜索 + AI 搜索（ChatGPT / Perplexity / Google AI 模式）引用 → 询价单（/cart → /checkout 下单请求、/contact、/wholesale）。
- 市场：英文，美国 / 欧盟（有美国仓、欧盟仓清单页 /in-stock-us、/in-stock-eu）。

## 与姊妹站的关键词边界（不要互相抢词）
| 站点 | 做什么 | 本站不碰的词 |
|---|---|---|
| **aibrobot.com（本站）** | AI 仿生 / 表情头陪伴机器人、成人陪伴人偶（STPE/硅胶）、AI 语音盒、美/欧现货 | — |
| panpantechnology.com | 商用清洁机器人、外墙/幕墙清洁机器人、AMR、商用服务机器人 | commercial cleaning robot、facade/window cleaning robot、hotel/restaurant service robot、delivery robot |
| panpanbuddy.com | AI 情绪玩具 / 桌面陪伴玩具（非成人、家庭/儿童/礼品向） | AI pet、emotional companion toy、desk robot、kids companion robot |
- 本站"companion robot"一律指**成人仿生人形陪伴**；不要写成家庭/儿童/老人陪伴或服务机器人，也不要把 PanPanTech 集团的商用机器人内容搬过来。
- TODO：确认本站是否对外关联 PanPanTech 品牌（目前站内只用 AI Bionic Robot 名义，未提 PanPanTech）。

## 品牌事实（所有页面、JSON-LD、llms.txt 必须一致；集中在 `src/data/site.ts`）
- 名称：AIB Robot / 法定名 AI Bionic Robot；英文；仅 18+
- 价格（截至 2026-11-15）：STPE $2,199（原价 $2,599）；AI 表情头 $3,099；硅胶按 2025-10-04 建议零售；语音盒 $100（待确认）
- 库存与最终价格付款前书面再确认；不公布库存数量
- ⚠️ 站内**没有任何联系邮箱 / 电话 / WhatsApp**。TODO：用户提供对外询盘邮箱后补到 site.ts、Footer、JSON-LD、llms.txt
- 不确定的事实（认证、行走能力、AI 功能、价格）不要编造，留 TODO

## 关键词策略（依据 GSC 2026-08-31 ~ 11-28：总曝光 4、点击 0，仅 2 个词）
- 数据太少，暂按内容规划：**ai companion robot (for adults) / ai companion robot price / ai bionic robot / humanoid companion robot with expression head / realistic ai robot / ai robot with voice / STPE vs silicone / companion doll US warehouse / EU in stock**
- 已有 GSC 词：`abi robot`（品牌拼写变体，排名 74）、`ai companion robot for adults`（排名 78）
- AI 引用型问句（GEO 主战场）：price、Wi-Fi 需不需要、能不能走路/说话、TPE vs STPE vs silicone、运输是否隐蔽、欧盟是否合法 → 文章开头 40–60 字直接结论
- **不追**：sex robot 露骨词、儿童/家用陪伴、服务机器人、清洁机器人（见上表）

## 内容规范
- 博客在 `src/content/blog/*.md`（Astro content collection）；`npm run import-blog` 只从 `incoming-articles/` 拷贝，不生成内容
- 每篇：开头 40–60 字直接回答 + 对比表 + FAQ；内链 → 对应 /products/ 或 /ai-robots/ → /cart、/contact
- 标题 ≤ 60 字符，description ≤ 155 字符，含 2026
- 新文章同步 llms.txt（TODO：目前 **llms.txt 不存在**，线上 404）；sitemap 由 @astrojs/sitemap 自动生成（`/left` 已排除）
- 图片不得露骨；年龄门要保留

## 技术
- Astro 5 静态站，`npm ci && npm run build` → `dist/`；Node 20+
- 托管：Cloudflare Workers（静态资源 + `public/_worker.js`：裸域 301 → www；`_headers`、`_redirects`）。仓库里**没有 wrangler.toml / GitHub Actions**，有 `.wrangler/tmp` → 看起来是本地 `wrangler` 部署。TODO：确认部署命令、Cloudflare 项目名、是否有定时任务（本机 schtasks 未见相关任务）
- canonical 域：https://www.aibrobot.com（`astro.config.mjs` site、robots.txt 已指向 www sitemap-index.xml）
- GA4：**G-DJ4Q4NBE1K**（媒体资源 564767075「AIB Robot」，账号 414295528）
  - ⚠️ 线上所有页面都有 GA4，但 **main 分支没有**——代码在未合并的 PR #4 `cursor/add-ga4-public-pages-52d4`（Base.astro head）。说明线上是从"main + PR#4"的本地工作区构建的。**从 main 直接构建部署会把 GA4 删掉**——部署前先合并 PR #4。
- 询盘/下单表单（`public/js/aib.js` `bindForm`）：⚠️ **只写入浏览器 localStorage，不发到任何服务器**；成功页的 mailto 链接**没有收件人**（`mailto:?subject=`）。即询盘目前根本到不了商家。也**没有 `generate_lead` 事件**。TODO：接询盘后端（参考 panpantechnology 的 `/api/inquiries`）或至少 mailto 填真实邮箱，并在提交成功时 `gtag('event','generate_lead',{form_type})`
- /cart、/checkout 当前 `index, follow`，建议 noindex

## 工作流
- 新改动开分支 `seo/<主题>-<MMDD>` / `post/<slug>-<MMDD>`，`npm run build` 通过后合并 main，**从 main 构建部署**
- 每周看 GSC：先盯收录（2026-11-29：已编入 32，未编入 75 = 重定向 31、已发现未编入 33、已抓取未编入 9、备用规范 2）
- 跨站规范见 `E:\桌面\SEO`（总控）
