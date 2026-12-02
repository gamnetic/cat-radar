# 猫猫热点雷达 cat-radar

全免费、无服务器：

- **GitHub Actions**（`job/`）每 30 分钟醒一次，按贝尔格莱德时间决定做什么：
  05:00 / 11:00 / 17:00 / 21:00 抓取 + 出选题（猫 3 个、热梗 3 个，可能晚几分钟），其余时间每小时更新免费源，每天清理 3 天前的内容
- **Cloudflare R2** 存数据和视频（3 天内约 1GB，免费额度 10GB，流量免费）
- **Cloudflare Pages**（`site/`）网站 + 登录，地址 `https://cats.henmeme.com`

---

## 部署（一次性，约 20 分钟）

### 1. 推到 GitHub

1. 打开 https://github.com/new ，仓库名 `cat-radar`，选 **Public**，不要勾选任何初始化文件，创建
2. PowerShell：

```powershell
Expand-Archive "$HOME\Downloads\cat-radar.zip" -DestinationPath "E:\cat-radar\v2" -Force
cd "E:\cat-radar\v2\cat-radar"
git init
git add .
git commit -m "init"
git branch -M main
git remote add origin https://github.com/gamnetic/cat-radar.git
git push -u origin main
```

> 如果仓库名或账号不同，改 `site/wrangler.toml` 里的 `GH_REPO`。

### 2. Cloudflare R2

1. Cloudflare 后台 → **R2** → **Create bucket**，名字 `cat-radar`
2. R2 页面右侧 **Account ID** 复制下来
3. R2 → **Manage API tokens** → **Create API token**
   - 权限：**Object Read & Write**，范围：只选 `cat-radar` 这个桶
   - 创建后复制 **Access Key ID** 和 **Secret Access Key**（只显示一次）

### 3. GitHub 仓库里填密钥

仓库 → **Settings → Secrets and variables → Actions → New repository secret**，逐个添加：

| Name | 值 |
|---|---|
| `APIFY_TOKEN` | Apify 的 token |
| `GEMINI_API_KEY` | Gemini 的 key |
| `R2_ACCOUNT_ID` | 第 2 步的 Account ID |
| `R2_ACCESS_KEY_ID` | 第 2 步的 Access Key ID |
| `R2_SECRET_ACCESS_KEY` | 第 2 步的 Secret Access Key |

### 4. GitHub 令牌（让网站能“叫醒”后台）

GitHub 头像 → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**

- Expiration：选最长（或 No expiration）
- Repository access：**Only select repositories** → `cat-radar`
- Permissions → Repository permissions → **Actions: Read and write**
- 生成后复制

### 5. Cloudflare Pages（网站）

1. Cloudflare 后台 → **Workers & Pages → Create → Pages → Connect to Git** → 选 `gamnetic/cat-radar`
2. 构建设置：
   - Framework preset：**None**
   - Build command：**留空**
   - Build output directory：`public`
   - Root directory（Advanced）：`site`
3. **Save and Deploy**
4. 部署完成后：项目 → **Settings → Variables and Secrets → Add**，类型选 **Secret**：
   - `APP_PASSWORD` = 登录密码
   - `GH_TOKEN` = 第 4 步的令牌
5. **Deployments** → 最新一次右边 **⋯ → Retry deployment**（让密钥生效）
6. 项目 → **Custom domains → Set up a custom domain** → `cats.henmeme.com`（DNS 自动添加）

R2 绑定已经写在 `site/wrangler.toml`，不用在后台手动加。

### 6. 第一次运行

GitHub 仓库 → **Actions**（如果提示启用就点启用）→ 左边 **tick** → **Run workflow** → task 填 `round` → Run。
3–6 分钟后打开 https://cats.henmeme.com ，登录，在「设置」里看运行日志。

之后完全自动。

---

## 日常

- 网站「设置 → 立即跑一轮」：触发一次抓取 + 出选题
- 安卓：Chrome 打开网站 → 菜单 → **添加到主屏幕**，之后在 TikTok / X 点分享 → 猫雷达
- iPhone：在「收藏」页粘贴链接
- 收藏和“存到本站”由后台处理，1–3 分钟出结果

## 可调参数

GitHub 仓库 → Settings → Secrets and variables → Actions → **Variables**（不是 Secrets）：

| Variable | 作用 |
|---|---|
| `GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` | 模型名，以 AI Studio 显示为准（默认 gemini-flash-latest / gemini-flash-lite-latest） |
| `APIFY_TIKTOK_ACTOR` / `APIFY_INSTAGRAM_ACTOR` / `APIFY_X_ACTOR` | 换爬虫 |
| `APIFY_INPUT_CAT_TIKTOK` 等 | 爬虫输入参数（完整 JSON） |

## 常见问题

- **日志里“丢弃旧内容”很多**：爬虫抓回来的是老帖。去 Apify Store 换一个支持按最新排序/按日期筛选的爬虫，否则白花额度。
- **某个来源报错**：Apify 爬虫会改版，换一个即可；Reddit 偶尔封 GitHub 机房 IP，不影响其它来源。
- **Reddit 视频没声音**：Reddit 音视频分开存放，下载的是无声版。
- **IG / TikTok 个别视频下不来**：显示封面，点开跳原帖。
- **出选题晚了**：GitHub 定时任务高峰期会延迟，属正常；超过 2 小时没跑成的时段会被跳过，避免重复花额度。
- **点按钮提示“已记录，下一次定时运行会执行”**：`GH_TOKEN` 没配好或过期，检查第 4、5 步。
