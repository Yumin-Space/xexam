[English](../en/architecture.md) | [日本語](../ja/architecture.md) | **简体中文**

# 架构（v1.1）

> Xexam 是怎么搭起来的：前面是 Nginx，后面是 Rust 后端，旁边是一个单独的 Rust 服务 ai-service（v0.8；v0.9 给它加上了 AI+ 学习功能；v1.0 加上了每个用户的 AI 请求上限，以及按字数计算的回答和记忆长度），用 SQLite 存储（每个服务一个数据库），前端是不用框架的 TypeScript。v1.0 还把界面改成手机优先（第 6 节）。
> 从旧的 Python 版切换过来时的背景资料（只有中文）：对旧代码的审计见 [architecture-audit.md](history/architecture-audit.md)，决定和默认值见 [migration-plan.md](history/migration-plan.md)。

## 1. 总览

```mermaid
flowchart TB
    U["浏览器<br/>（电脑 / iPhone Safari）"] -->|"HTTP / HTTPS"| N
    subgraph pub["唯一对外的容器"]
        N["xexam-frontend（Nginx）<br/>· 前端静态文件（构建时放进镜像）<br/>· /api/ 和 /api/ai/ 反向代理<br/>· 请求体上限（Excel 80 MB，AI 导入 20 MB，其他都很小）、安全头、限流、超时"]
    end
    subgraph priv["Docker 私有网络 internal（internal: true，不发布端口，不能访问互联网）"]
        B["backend（xexam-backend，Rust / Axum）<br/>· REST API、登录和会话<br/>· XLSX 解析<br/>· 导入流程（预览 → 确认）<br/>· Host / Origin 守卫<br/>· AI 认证步骤和 /internal/ai/*（v0.9：还有学习数据路由）<br/>· 系统日志（内存里）"]
        A["ai-service（xexam-ai-service，Rust / Axum）<br/>· AI 对话、记忆、AI 设置<br/>· AI+ 学习帮助：提示、解析、总结（v0.9）<br/>· 加密的服务商密钥<br/>· 用量统计和每用户请求上限（v1.0）"]
    end
    N -->|"/api/*  Host 原样透传"| B
    N -->|"/api/ai/*：先向后端做 auth_request"| B
    N -->|"/api/ai/*  只带 X-Xexam-Identity，不带 Cookie"| A
    A -->|"/internal/ai/*，带内部令牌<br/>（包括每 25 秒一次的心跳）"| B
    B --> D[("SQLite（WAL）<br/>卷 xexam_backend_data → /data/xexam.db")]
    A --> AD[("SQLite（WAL）+ 密钥文件<br/>卷 xexam_ai_data → /data")]
    B -->|"写入"| L[("卷 xexam_ai_auth<br/>/link/internal.token")]
    L -->|"只读"| A
    A -->|"HTTPS，只经过 egress 网络"| P["AI 服务商或<br/>Cloudflare AI Gateway"]
    A -->|"HTTPS（v3.1）：把后端加密好的 Web 推送消息原样投递"| W["浏览器厂商的推送服务<br/>（FCM、Mozilla、Apple、Windows）"]
    W -.->|"通知"| U
    CF["Cloudflare Tunnel + Access<br/>（所有者自己配置）"] -.-> N
```

- **只有 Nginx 发布端口**（`XEXAM_BIND`，默认 `127.0.0.1:8765` → 容器里的 `8080`）。
- 后端所在的网络是 `internal: true`：没有 `ports`，宿主机和外面都连不到它，它自己也访问不了互联网。ai-service 也在这个网络上，而且它是唯一同时还在 `egress` 网络上的容器，这个网络让它可以向外访问互联网，连到 AI 服务商。它也不发布任何端口。
- 每个数据库只由它自己的服务读写：`xexam.db` 由后端，`xexam-ai.db` 由 ai-service（数据边界，见第 5 节）。Nginx 容器里没有数据库、没有源代码，也没有 Node。
- **限制，从外到内**：Nginx 限制每个客户端地址和每个 AI 会话（见 [security.md](security.md) 第 9 节）；ai-service 再限制每个用户同时生成的回答数，以及整个实例同时进行的模型调用数；从 v1.0 起还有每个用户的请求上限（每分钟 5 次、每小时 20 次、每天 100 次；从 v1.3 起管理员默认不受限制，即 `callsAdminsExempt`，但仍计入用量；从 v3.6 起自由模式的 AI 对话不受它限制；第 5 节）。这些限制用来保护服务器和服务商账单，它们不是访问控制。
- 浏览器只通过 REST 和后端通信（见 [api.md](api.md)）。除了 `/api/info`、`/api/auth/state` 和登录本身，每个路由都需要会话。前端不访问数据库，也不做「这次导入能不能做」「这个用户能不能看这个题库」这样的判断：由后端决定，前端只负责显示。
- 主程序保存的一切都在后端的数据目录里（Docker 里是 `/data`）：数据库 `xexam.db`（用户、题目、学习记录、设置），后端运行时还有它的 `xexam.db-wal` 和 `xexam.db-shm` 文件，升级后还有 `backups/` 文件夹，里面是 schema 迁移前写的副本。AI 的一切都在 ai-service 自己的数据目录里（它的容器里是 `/data`，即卷 `xexam_ai_data`）：`xexam-ai.db` 和它的 `-wal` / `-shm` 文件，以及密钥文件 `secret.key`。
- **通知（v3.1）**：*发什么*、*发给谁*（队列、触发器、发送时段、文字）由后端决定，它加密每条消息（RFC 8291）并给请求签名（RFC 8292，VAPID）；ai-service 是唯一能访问互联网的容器，它通过 `/internal/ai/push/next` **来取**做好的任务，发给浏览器厂商的推送服务并报告结果。它看不到密钥和文字，后端依然不能访问互联网。第 5 节和第 7 节会详细说明。

## 2. 目录结构

```
frontend/       TypeScript 5.9（strict）+ Vite，原生 DOM，不用框架
  vite.config.ts  构建设置、开发用的 /api 和 /api/ai/ 代理、xexamAiAuth 插件（和 Nginx 一样做 AI 请求的
                  认证步骤）、xexam-changelog 插件（读取 docs/ 里的三份更新日志）
  src/main.ts     入口：用缓存的设置画第一屏、检查登录、把路由映射到页面
  src/router.ts   hash 路由（#/、#/banks、#/users、#/logs、#/ai、#/ai-settings、#/records、#/records/<id>、#/records/wrong、
                  #/settings、#/about、#/quiz、#/result）
  src/api/        带类型的 fetch 封装：client（错误变成带 code 和 field 的 ApiError；对 Nginx 的 429 重试、时间限制；
                  用于 AI 回答的 postStream）、ai、auth、bank、import、logs、progress、settings、users
  src/types/      API 类型（和 docs/en/openapi.yaml 对应）、构建时生成的更新日志模块的类型
  src/domain/     带单元测试的纯函数：判分和随机抽题、练习的核对、保存的成绩（notCounted）、
                  题目语言、记录筛选、锁定说明和等待时间、导入提醒、系统日志缓冲、更新日志解析、
                  事件流解析（sse）、AI 对话的状态（ai-chat）、回答所用的安全 Markdown 子集（ai-markdown）、
                  记忆的请求（ai-memory）、AI 设置表单的规则（ai-settings），以及 AI+ 学习功能（v0.9：ai-plus，
                  谁看到哪个控件、处于什么状态；ai-study，一个回答的状态；ai-run，发起、停止和轮询的引擎；
                  ai-spec，请求的构造；v1.0：ai-panel，AI+ 面板的状态和它保存对话的提示）
  src/i18n/       t() / tn()、catalog/<区域>.ts（en / zh / ja 的界面文字）、server-messages.ts、errors.ts；
                  texts.ts 合并各个文字目录，构建时（vite.config.ts 里的 uiTexts 插件）启动文字留在脚本里，
                  其余的每种语言一个文件。管理员页面（users、logs、ai-settings）打开时才加载
                  （utils/lazy-part.ts，清单在 main.ts），小画（v3.9，art/）只在手写风格下加载；
                  启动需要的脚本是一个文件，所有样式是另一个文件
  src/state/      共享状态（store）、动作（加载、登录、导航）、题库权限规则、AI 状态（ai）、设置
                  （preferences、settings-cache）、暂存的考试或练习（session-storage）、浏览器存储的键
  src/components/ shell（页头、菜单、页脚）、review（答案卡片）、lang-switch（English / 中文 / 日本語）、kind-tag（考试 / 练习）、
                  fields（登录页和用户页的表单字段）、ai-badge（AI+）、ai-render（回答）、ai-plus-controls（v0.9：
                  每个页面上的每个学习控件）、ai-summary（总结窗口）、ai-study-ui、tooltip、
                  mini-switch、mini-icons、icon-button（图标按钮和按住显示的提示）、github-line（页脚）、common
  src/pages/      auth（登录、设置新密码）、home（仪表盘）、study（考试&练习设置）、banks、users、logs、ai（AI 对话）、ai-settings、forbidden（「没有权限」）、
                  records、settings、about、quiz、result
  src/styles/     main.css（颜色变量、浅色 / 深色、安全区域、对话框、提示）+ shell.css（页头、菜单、页脚）和
                  icon-button.css（图标按钮、按住显示的提示）+ 每个页面区域一个 CSS 文件
  src/utils/      DOM 构建、对话框、提示、格式化、剪贴板、media.ts（手机的媒体查询 PHONE_MQ）
backend/        Rust（Axum 0.8 + Tokio + rusqlite），工具链固定为 1.99.1
  src/main.rs     命令行、启动（数据库、日志、提醒）、带 WAL 检查点的平稳关闭
  src/api/        分发和守卫（Host / Origin / 会话 / Content-Type / 体积）、路由、登录和用户的路由（auth.rs，
                  含 AI 认证步骤）、带每个路由访问级别的路由表、JSON 格式、登录尝试的清洗、
                  internal.rs（v0.8：内部令牌、身份声明和 /internal/ai/* 路由）、internal_study.rs
                  （v0.9：三个学习数据路由）
  src/auth/       密码（Argon2id）、会话令牌和 Cookie、已知浏览器 Cookie、登录限制（throttle.rs）
  src/services/   每个用户各自的待确认导入（PendingStore）及共用的内存额度、解析引擎接口、导入流程
  src/parser/     .xlsx 解析：ZIP 防护、XML、题目识别（六列格式；三列和四列格式只用来把它们认出来并拒绝）、
                  题目 id
  src/database/   schema（v1 原文 + v2 到 v15 的新增）、日志模式（journal.rs）、Store、旧的 progress.json、时间戳
    store/          题库（谁能看、所有者）、记录、设置、用户（账户、会话、AI+）、study（v0.9：AI 服务能读到的
                    一道题或一条记录的内容）、migrate（v1 → v14、备份、修正）
  src/models/     共用类型：题目、导入目标、Viewer 和 BankScope
  src/logs.rs     系统日志：环形缓冲区、tracing 层、BurstLog
  src/security/   Host / Origin 判断、限长读取请求体、令牌
  src/config/     环境变量、VERSION 文件
  tests/          单元、黄金响应、解析对照（三列、四列和六列）、id 向量，每个版本一个文件
                  （v05_…、v06_…、v065_…、v07_…、v08_ai_link、v09_ai_study）
ai-service/     AI 服务（v0.8）：Rust（Axum 0.8 + Tokio + rusqlite + 使用 rustls 的 reqwest），有自己的 Cargo.lock，没有 unsafe
  src/main.rs     命令行（serve、healthcheck、--help）、启动、后台任务、平稳关闭（以及最后一次 "stopping" 报告）
  src/app.rs      共享状态：设置快照、密钥状态、上限、正在生成的回答、与后端的连接、心跳
  src/api/        分发（mod.rs：方法 → 路径 → 身份 → Content-Type → 请求体 → 访问级别）、用户路由、管理员路由、study.rs
                  （v0.9：学习路由）
  src/chat.rs     生成一个回答的任务：闸门、每个用户的登记表、取消、保存、每 2 秒的重新检查
  src/provider/   OpenAI 兼容、OpenAI Responses 和 Anthropic 适配器（网关可用其中任一种格式）、事件流解析、错误映射
  src/store/      AI 数据库：schema 12（v3.8 起）、settings / limits / connection_secrets 行、users / chats / messages / memories（包括学习对话
                  和它们保存的回答）、用量统计（按用途）和审计发件箱
  src/study/      v0.9：提示、解析和总结的提示词、提示守卫（guard/）、对话标题、后端数据路由的严格类型（wire.rs）
                  和记录身份缓存（cache.rs）
  src/identity.rs, link.rs  身份声明；内部令牌和对 /internal/ai/* 的调用（包括心跳）
  src/secret.rs, settings.rs  密钥加密和密钥文件；服务商、URL 规则、设置的校验
  src/limits.rs, prompt.rs, retention.rs, logs.rs, codes.rs, config.rs  安全上限（包括回答和记忆的字数，以及字数到 token 的换算）；
                  系统提示词和历史；保留、对账和发件箱；日志和转发；错误码和它们的文字；环境变量
  src/quota.rs   v1.0：每个用户的请求上限（每分钟和每小时滚动计算，每天从服务器时区的 0:00 开始）
  tests/          流式输出、设置和密钥、身份和访问、管理员查看的数据、不含机密的日志、代理环境变量；v0.9：
                  存储（v09_store）、守卫（study_guard）、提示词（study_prompts）和学习路由（study_api）
nginx/          nginx.conf + Dockerfile（构建前端，带上三份更新日志 → 只带静态产物）
docker/         docker-compose.yml（拉取三个镜像）、docker-compose.build.yml（构建它们；上下文是仓库根目录）、.env.example
scripts/        release-notes.py（从 docs/en/changelog.md 生成 Release 说明）、set-release-version.py（RELEASE_VERSION 和 README 徽章）
tools/          screenshots/：用一个用完即弃的实例重新拍 README 和文档里的截图；icons/：生成程序的图标；
                fonts/（v3.5）：手写字体的源文件，以及把它拆成发布用文件的脚本；
                phone-walk/（v1.0）：在手机尺寸下走查一个用完即弃的栈的手机布局（见 development.md）
VERSION         CODE_VERSION（代码的版本）和 RELEASE_VERSION（最后一次发布的版本）
README.md       英语 README（链接到 docs/en/ 里的更新日志）；README/ 里是 README.ja.md 和 README.zh-CN.md
LICENSE         MIT 许可证
tests/          baseline/（旧版的黄金响应和夹具）· integration/（nginx、整栈、progress.json 迁移、
                ai_stub.py：供检查和截图用的虚构 AI 服务商）
docs/           en/（英语，原文）· ja/ · zh-CN/（带 history/：以前的文档，只有中文）；每个文件夹都有自己的
                screenshots/ 和 changelog.md；en/openapi.yaml
```

v3.1 新增了这些文件和目录（上面的清单不变）：

```
frontend/public/  sw.js（service worker：只做推送，没有 fetch 监听，也不缓存）、manifest.webmanifest、icon-maskable-*.png、badge-96.png
frontend/src/api/        devices、push、saved、categories
frontend/src/domain/     categories（分组和顺序）、devices（名称和状态）、push-env（浏览器、是否已安装、引导的各步）、
                         time-zones，以及 sw-contract 测试
frontend/src/state/      push（唯一和 service worker、PushManager、Notification 打交道的模块）、saved-marker（上报没做完的练习或考试）
frontend/src/components/ guide、guide-art（手机上的设置引导卡片和它的插图）、device-list
backend/src/push/        vapid（密钥文件和 JWT）、ece（RFC 8291 加密）、allow（推送服务白名单）、texts（en / zh / ja 的通知文字）、
                         quiet（按通知类型的发送时段，带时区）、scheduler（触发器和定期清理）
backend/src/api/         devices、push、saved、categories
backend/src/database/store/  devices、push（订阅、发件箱、暂存会话）、categories
ai-service/src/push/     allow、client（带 DNS 检查的 HTTPS 客户端）、worker（投递员循环）
```

v3.7 新增了图片相关的文件：

```
backend/src/parser/figures.rs         哪张图属于哪个单元格、各种上限、预览里的说明；从不解码像素
backend/src/export/                   两种下载都会写入图片（共用部分在 mod.rs）
frontend/src/domain/figures.ts        哪种语言显示哪几张图，以及全屏查看的计算
frontend/src/components/figure.ts     页面上的图片和全屏查看（styles/figure.css）
tools/phone-walk/                     checks_v37.py、seed_pictures.py（虚构的图）
```

v3.8 新增或取代了这些文件：

```
frontend/src/boot.js                  第一次绘制之前就用上选好的主题（单独一个文件，因为 CSP 不允许内联脚本；构建成
                                      /assets/boot-<哈希>.js，浏览器可以一直缓存）
frontend/src/domain/saved-merge.ts    没做完的会话：哪些地方变了、说明这些变化的补丁、两份合成一份
frontend/src/state/                   saved-sync（取代 saved-marker：发送、得知变化并合并没做完的会话）、unfinished（主页和考试&练习的
                                      卡片）、poll（页面什么时候问服务器有没有新情况）、digests（在别处改过的学习记录和设置）、
                                      app-update（程序有了新版本）
frontend/src/components/              review-list（很长的答案卡片列表）、update-bar（提示有新版本的那一行）
backend/src/database/saved_state.rs   没做完的会话的状态和合并规则（纯函数）
backend/src/database/store/           saved（账户的会话）、readers（只读的连接）
backend/src/parser/                   options（单元格里哪些行是选项）、letters（答案写的是哪些选项）
ai-service/src/import/                answer、key（导入文件里写着的答案和答案表）
ai-service/src/extract/               pdf_fonts（中文和日语 PDF 的编码）、script（上标和下标）
tools/phone-walk/                     checks_v38_sync.py（两台设备）、checks_v38_lists.py、skips.py（认可的跳过项）、test_ci_plan.py
```

v3.9 新增了这些文件：

```
backend/src/database/store/days.rs    学习日（主数据库 schema 16）：保存记录时计入，升级时根据已有的记录填好
backend/tests/v39_days.rs             学习日：升级、回到 v3.8、保存、删除、回答里带哪些日子
frontend/src/art/                     手写风格的墨线小画：index（读取并交给页面）、types 和 pack（页面可以要哪些图）、
                                      pen（每条线都由同一支笔画出）、shapes、cosmos 和 tools（画的东西）、scenes、icons、
                                      empty、still、score、signin、days 和 calendar（放在哪里）、room（给小画找空地方）、
                                      kept（画一次，以后复制）、ink.css 和 signin.css
frontend/src/domain/                  contrib 和 week（学习日历）、choice（一组题的出题范围：工作表、题数、是不是错题本）、
                                      next-set 和 weak-pick（接下来出哪些题）、limit-suggest（限时考试的分钟数）、
                                      trend（学习记录的折线和日期）、chat-starters
frontend/src/components/              contrib-graph、quick-start（主页）、quiz-swipe、notebook-list、trend-chart、chat-starters、
                                      writing-pencil
frontend/src/state/                   server-clock（服务器时钟上的“现在”，学习记录就是按它写的）、day-watch（开着的页面跟着日期变）、
                                      last-choice（这个浏览器最新一条记录的出题范围）、picked-day（主页上点选的那一天）
frontend/src/utils/                   draw-in（图表第一次看到时自己画出来，只画一次）、in-place（页面重画后仍停在原来的位置）、
                                      svg（图表和小画的元素）
```

## 3. 数据模型（v0.9）

完整的表说明见 [database.md](database.md)。背后的思路：

### 用户和会话

- **用户**有一个角色：**管理员**或普通用户。普通用户还可以有 **可管理题库** 权限。新的或升级来的数据库一开始有管理员 `admin` / `admin`，第一次登录时必须设置新密码。*(v2.6)* `users.username` 是**登录名**（界面创建的账户都是邮箱地址），`users.display_name` 是别人看到的**用户名**，由用户自己选（选之前为 NULL；不区分大小写地唯一，并且永远不会等于别的账户的登录名）。账户必须修改密码或还没有显示名时，它的会话会停在设置页（后端的 `SessionUser::setup_required()`，前端的 `setupView()`）。
- **会话**存在数据库里（只存 Cookie 值的 SHA-256），所以重启不会让任何人退出登录。密码输错后的登录锁定只在内存里（见 [security.md](security.md)）。
- **所有个人的东西都只属于一个用户**：学习记录、错题本（每道题的统计）和设置。每个路由都为登录的用户读写它们；用户 id 始终来自会话，从不来自请求。
- **题库是共用的**，但谁能看到哪个题库按用户决定（见下面几节）。
- **AI+ 功能**（`users.ai_enabled`，v0.8，用户管理里的 **AI+ 功能** 一行）是每个用户的授权，让普通用户获得 AI+ 功能；管理员始终拥有。它只是两个用户状态之一：**暂停**（**暂停** / **恢复**，在 AI 设置里）存放在 AI 数据库里（见 [database.md](database.md) 第 8 节），从不改变这一个。每个用户还有一个身份标记（`users.uid`，创建时设置一次的 32 位随机十六进制数字），AI 服务把它和用户 id 存在一起，用来发现某个 id 现在属于另一个账户。

### 题库

- **一个题库就是一份导入的工作簿。** `banks` 表里每个题库一行。上传要么导入到新题库，要么导入到已有的题库（请求头 `X-Bank-Target`，见 [api.md](api.md)）。
- **一次导入只替换目标题库的内容。** 这个题库里有、文件里没有的题下架；其他题库的题永远不碰。
- **旧题库（legacy）。** v0.5 之前的数据变成一个题库（`legacy_ids = 1`）。它的题目 id 就是解析器算出来的普通 id，没有改动，所以以前的统计、错题本和考试历史都还对应着。不带 `X-Bank-Target` 的上传导入到这个题库：旧的客户端和命令行的 `import`。
- **限定在题库内的 id。** 其他每个题库都用 `sha1("xexam-bank:{bank_id}\n{解析器 id}")` 的前 12 位十六进制数字保存题目。所以同一份工作簿可以导入两次，成为两个独立的题库，它们的 id 和学习数据永远不会混在一起。题库 id 永远不会重复使用。
- **所有者。** 每个题库都有一个所有者：把它作为新题库导入的用户。v0.7 之前的题库，以及没有登录用户时新建的题库（命令行的 `import`），属于第一个管理员。删除一个用户时，他拥有的题库转到删除他的那位管理员名下。
- **一种格式。** 从 v0.7 起只能导入六列格式（A–C 是英语、中文和日语的题目，D–F 是它们的答案和解析）。以英语为准：题型、选项、题目的身份和答案都来自 A 列和 D 列，题目里保存每种语言的解析（`lang`、`ja`、`explain`，见 [database.md](database.md) 第 4.7 节）。*（v3.5）* Excel 在单元格文字里写的转义（回车写成 `_x000D_`，`_` 写成 `_x005F_`）会还原成原来的字符（AI 文件导入也一样）；下载 Excel 时，看起来像这种转义的文字会被转义。解析器仍然能认出以前版本的三列和四列格式，这样上传、导入确认和命令行的 `import` 就能在暂存或写入任何东西之前拒绝它们（`services::check_layout`，400）。以前从这些格式导入的题在每次启动时都会被下架（`Store::retire_old_layout_questions`，见 [database.md](database.md) 第 4.2 节）；题库和它们的学习数据保留。
- **图片（v3.7）。** 浮在 A 到 F 列某个单元格上面的图片，属于那一行的题目或解析。解析器找出单元格和图片大小，导入时每个题库里不同的图各存一份（`bank_figures`），题目里只留一个引用。`GET /api/bank` 从不带图片：页面从 `GET /api/figure` 逐张加载，权限规则和题库一样；图片大小事先就知道，位置先留好，所以页面不会跳动。解析的图只和解析文字一起放到页面上，所以考试中不会出现。
- 删除题库会删掉它的题目、导入记录、谁能看到它的设置以及题库本身。只有明确要求时才删除它的学习数据（`withRecords`，确认对话框里一个默认不勾选的复选框）：管理员删除所有用户的，可管理题库的用户只删除自己的。

### 谁能看到和管理哪个题库：Viewer 和 BankScope

每个读取题库数据或写入题库的请求，都会根据登录的用户建立一个 **`Viewer`**，在那一刻从数据库读出来（所以管理员做的修改在下一个请求就生效，不用让任何人退出登录）：

| | `admin` | `can_manage` | `scope`（一个 `BankScope`） |
|---|---|---|---|
| 管理员 | 是 | 是，所有题库 | `All` |
| 普通用户 | 否 | 看权限 | `Only(他的 user_banks 行，加上他作为可管理题库的用户时自己拥有的题库)` |

普通用户的 `user_banks` 行，就是管理员为他勾选的那些已有题库。**包括以后导入的题库**（`users.new_banks`）不属于 viewer：它只是在新建题库的那个事务里，为每个新题库添加一行。

- **读取**：store 的 `*_as` 方法接收 viewer 或它的 `BankScope`。只能看到部分题库的用户，在 `/api/bank` 和 `/api/banks` 里只得到这些题库，在 `/api/progress` 里只得到这些题的统计，记录详情里其他题库的题会像已删除的题一样被略去。在 `/api/banks` 里，除了管理员，每个人看到的 studied 和 records 都只数自己的，也只有管理员能看到题库属于谁。
- **写入**：`Viewer::manages(owner)` 对管理员总是成立，对可管理题库的用户只在他自己的题库上成立。导入到已有题库和删除题库都**在写入的事务里**检查它，所以同时发生的所有者变更（被删除用户的题库转给管理员）不会插到检查和写入之间；被拒绝时什么都不写（403 `MSG_NOT_BANK_OWNER`）。上传路由在解析之前还会再检查一次目标，所以被拒绝的上传不花解析时间。
- **考试**：普通用户交卷时，范围以外的题和已经不存在的题完全一样处理：不计入、不为它们写任何东西，它们的 id 在 `notCounted` 里返回。
- **刷新打开着的页面**：`GET /api/auth/state` 带着一个**题库印记**，是一个不透明的摘要。对管理员，它跟随整个题库；对普通用户，它只跟随他的题库和他的权限，所以既不透露、也不跟随他看不到的题库。页面在每次切换页面和标签页重新可见时比较它，变了就重新读取题库。

### 学习记录：考试和练习

- `attempts` 里每交一场考试或结束一次练习就有一行，带它的所有者（`user_id`）、类型（`exam` 或 `practice`）、所用题库的快照（当时的 id 和名字），以及从 v0.9 起它所属会话的 key 和开始时间（`session_key`、`started_at`；旧记录为 NULL），用来把它和那次会话的 AI 对话关联起来。每个用户保留自己最新的 **500** 条记录；`/api/progress` 返回最新的 60 条。
- `attempt_items` 里一条记录的每道题一行：题目 id、给出的答案（页面发来的样子，清洗之后；没有值 = 未作答）以及对错。v0.5 之前保存的记录没有这些行。
- 练习和考试一样计入错题本。没有作答的题不写统计：考试里是留空的题（v1.1），练习里是从没核对过的题（v3.8）。它们仍然算进成绩。
- *（v3.8）* **每场会话只有一条记录**：同一场会话第二次保存时（从另一台设备发来也一样）什么都不写，返回第一次的记录（带 `duplicate`；答案不同时还有 `differs`）。
- *(v2.7)* 管理员可以通过 `GET /api/users/records` 和 `GET /api/users/record` 读取任何用户的这些行（只读，题库范围为全部，没有 `sessionKey` 或 `startedAt`，每次查看一条 `users.viewRecords` 活动记录）；它们不会往这里写任何东西。
- 记录详情（`GET /api/record`，同时返回 `sessionKey` 和 `startedAt`）把详情行和题目**现在**保存的样子放在一起，包括已下架的题。随题库一起被删除的题，或者属于这个用户已经看不到的题库的题，显示一句说明，而不是题目文字。
- *（v3.9）* `study_days` 每个用户每天一行：记录数、答过的题数、答对的题数。一条记录在保存时计入一次，算在做完它的那一天；记录不再保留时，这一行仍然留着。`GET /api/records` 用 `days` 返回这些日子。规则见 [database.md](database.md) 第 4.4 节。
- 删除一条记录不改动统计（错题本）和学习日。删除全部记录时可以选择一起清空。

### 设置

- `user_settings` 存每个用户的主题、界面语言、答完自动跳到下一题、题目语言（从 v2.6 起是**默认**题目语言，默认 `en`：每场考试或练习都从它开始，答题页自己的切换只改变 `Session.lang`），以及从 v3.9 起的手写风格（`handMode`，默认开启）。因为它们在数据目录里，所以更新容器、清除浏览器缓存、换别的浏览器和设备之后都还在。
- 浏览器在 `localStorage` 里为每个用户保存一份副本（`xexam.u<id>.settings.v1`），只用来以正确的主题、风格和语言画出第一屏。服务器上的值一读到就以它为准。
- *（v3.9）* **登录之前**，页面用的是这个浏览器上一个用户的设置。登录页上的按钮（**Aa**、浅色 / 深色、语言）只改变这个页面：`pickLook()` 把选择记在 `sessionStorage` 里，只对这个标签页有效。登录之后以账户的设置为准；`GET /api/settings` 的回答写明账户存过哪些键的值（`stored`），只有其中没有的才沿用一次（`src/state/settings-cache.ts` 里的 `lookToStore()`、`langToStore()`）。v3.8 及以前由浏览器自己保存的风格（`xexam.handMode`）也这样转过来，在 v3.9 之前用过这个浏览器的每个人各转一次（`oldHandOf()`；第一次用这个浏览器的人不会得到它）。保存失败时，下次启动再试。不再有人等着它时，旧的键就删掉。

### AI 数据（在 AI 服务自己的数据库里）

- `xexam-ai.db` 保存 AI 设置和加密的服务商密钥、安全上限（从 v1.0 起还有每个用户的三个请求上限和回答长度；记忆长度也是其中一个上限）、AI 服务见过的用户（id、标记、最后知道的名字）、他们的对话和消息、他们的记忆笔记、每次模型调用一行用量（从不包含内容），以及还没送出去的审计日志。表的说明见 [database.md](database.md) 第 8 节。
- 从 v0.9 起，对话里还保存 AI+ 学习功能的回答：每次练习、每场考试和每份记录总结各有一个对话，里面是保存下来的提示、解析或总结（发出时的题目文字和 AI 的回答都复制进这个数据库；见 [database.md](database.md) 第 8.2 节）。它们对用户来说是普通的对话，管理员可以查看，也计入额度和保留期限。学习页面从不打开这些对话：AI+ 面板和总结窗口只显示一条 **AI 对话已记录** 的说明，并在提示里写出对话的名字（v1.0）。
- 对话在最后一条消息若干天后自动删除（默认 90 天，在 AI 设置里设置）；记忆一直保留，直到被删除。在主程序里删除一个用户时，AI 服务的对账会删除他的 AI 数据，并保留他的用量行，只是不再关联到这个用户。没有被授予 AI+ 功能的用户会从 AI 设置的列表里消失，但他的数据会一直保留，直到被删除或被保留期限清除。

### 留在浏览器里的东西

- 进行中的考试或练习在这个浏览器里的那一份（`localStorage` 里的 `xexam.u<id>.session.v1`，那个浏览器上每个用户一份；从 v3.8 起服务器上也有，见第 6 节的「没做完的会话」）：题目 id、答案、标记、位置、用时、类型，练习还有哪些题已经核对过，以及从 v0.9 起这次会话的随机 key 和开始时间（恢复后仍保留，保存时一起发送）。不含题目文字。*（v3.8）* 这一份还记着它基于服务器的哪个版本，以及哪些内容服务器还没有；`xexam.u<id>.sync.v1` 为这个浏览器还要上报的其他会话记着同样的内容。
- 已经结束、但成绩还没能发出去的考试和练习（`xexam.u<id>.unsent.v1`，v3.5）；之后会自动发送。
- *（v3.8）* 写了一半的 AI 对话消息（`xexam.u<id>.aiDrafts.v1`）：最多 20 份草稿，每份 16,000 个字符，保留 7 天，消息发出后和退出登录时删除。
- 最后登录的用户的 id（`xexam.lastUser.v1`），用来让他缓存的设置画出第一屏。
- *(v2.6)* 暂存的考试或练习想要的题目语言（上面会话里的 `lang`；v2.6 之前保存的会话没有它，就从默认语言开始）。
- *（v3.9）* 在这个标签页的登录页上选过的内容（`sessionStorage` 里的 `xexam.pendingLook.v1`：主题、语言、风格），直到有人登录。风格本身从 v3.9 起属于账户；以前每个浏览器用来存它的 `xexam.handMode`，为这个浏览器的每个用户各读一次，然后删掉。
- *（v3.9）* 这个浏览器保存的最新一条记录的出题范围（`xexam.u<id>.choice.v1`：勾选的工作表、想要的题数、是不是错题本），因为记录里只写着它的题所在的题库。上面说的会话也带着同样的范围：服务器保存其中的工作表（`sheets`），题数（`pick`）只有这个浏览器知道。
- 已知浏览器 Cookie `xexam_device`（见 [security.md](security.md)）和会话 Cookie `xexam_session`，都是 `HttpOnly`。
- 菜单是否打开不保存：它只在内存里，每次切换页面菜单都会关上。
- 在 AI 设置里输入的 AI 密钥在保存之前只留在页面的内存里，保存后、切换页面时和退出登录时都会清掉。对话和记忆从不保存在浏览器里（只有上面说的未发送的草稿）；AI+ 面板和总结窗口只在内存里保留它们显示过的回答，退出登录和刷新页面时忘掉。

### 设备和会话（v3.1）

- **设备**就是某个用户的某个浏览器，靠随机 cookie `xexam_did` 认出（库里只存它的哈希）。会话属于设备；设备保存那些必须比会话活得更久的信息：最近一次登录和活动（在登录信息的眼睛打开时带 IP 和所在地）、应用标记，以及浏览器上报的时区。退出登录（用户自己、管理员、修改密码）会删除这台设备的会话**和**它的推送订阅；会话到期则不会，所以手机在 30 天没用之前一直能收到通知。见 [database.md](database.md) 第 4.10 节。
- 凡是“每台设备一份”的东西（订阅、登录信息、没做完的练习的提醒）都挂在设备行上；凡是“每个人一份”的东西（设置、学习记录，以及从 v3.8 起没做完的考试或练习）仍留在用户上。

### 题库分类（v3.1）

- 只有一层：`bank_categories`（名称和顺序）加 `banks` 的两列（`category_id`、`sort`）。只有管理员能编辑；移动题库从不改变 `banks.updated_at`。分组里的顺序是 `((sort = 0), sort, id)`，所以任何途径（包括旧版程序）创建的题库都会落在最后。客户端用一个纯函数（`domain/categories.ts`）分组和排序。见 [database.md](database.md) 第 4.11 节。
- 戳：`GET /api/banks` 有自己的 ETag，里面包含分类；`GET /api/auth/state` 在 `library` 旁边带一个 `categories` 戳，所以只改了顺序时已打开的页面也会重新读取题库列表。

### 通知和没做完的会话（v3.1、v3.8）

- 表：`push_subscriptions`（每台设备一个）、`push_outbox`（队列和保留 7 天的日志）和 `saved_sessions`（用户没做完的练习和考试：从 v3.1 起是给提醒用的标记，从 v3.8 起是整场会话，所以账户的每台设备都能接着做）。见 [database.md](database.md) 第 4.12、4.13 节。
- `user_settings` 里每个用户两个设置：`push`（账号开关，没有这一行表示开启）和 `tz`（发送时段所用的时区）。*（v3.2）* 不再有固定的夜间免打扰：每种通知类型（`remind`、`bank`、`grant`、`version`）在 `system_settings` 里各有管理员设置的发送时段和开关（`push.kind.<kind>.enabled`、`push.kind.<kind>.window`；默认：提醒 08:00–24:00，其余 00:00–24:00）。

## 4. 后端

```mermaid
flowchart LR
    R["请求"] --> G["守卫<br/>Host → Origin →<br/>会话和路由访问级别 →<br/>Content-Type → 体积 → JSON"]
    G --> H["处理器<br/>（api/）"]
    H --> V["Viewer<br/>（谁能看到 / 管理哪个题库）"]
    H --> S["服务<br/>PendingStore · Engine"]
    S --> P["解析器<br/>（parser/）"]
    H --> DB["Store<br/>（database/）"]
    V --> DB
    DB --> SQ[("xexam.db（WAL）")]
    H -.-> L["系统日志<br/>（logs.rs，内存里）"]
```

所有路由都经过同一个分发函数，所以每个请求的守卫顺序都一样。（唯一的例外是 `/internal/` 下面的路径，也就是和 AI 服务的连接：分发函数在 Host 守卫之前、不经过会话层就把它们交给 `api/internal.rs`；之后认证步骤自己根据 `X-Original-*` 请求头执行守卫，见第 5 节。）会话检查紧接在 Host（POST 还有 Origin）检查之后、读取任何请求体之前进行，依据的是一张写明每个路由访问级别的路由表：**公开**、**登录**、**可管理题库**（管理员和可管理题库的用户：上传、确认 / 取消导入、导入记录、删除题库）或**管理员**（用户、系统日志、关闭程序）。不在表里的路径也需要会话。关键的设计决定（早期的考虑见 [history/audit/rust-stack.md](history/audit/rust-stack.md)）：

| 问题 | 做法 |
|---|---|
| rusqlite 是同步的 | 一个主连接放在 `Arc<Mutex<Connection>>` 后面，所有写入都由它完成；数据库调用在 `spawn_blocking` 里运行，锁从不跨 `.await` 持有。这和旧版的「一个连接 + RLock」一一对应。*（v3.8）* WAL 模式下，最多还有两个只读的连接（`store/readers.rs`）：题库内容、题库列表、学习记录、学习进度、下载和图片不用等导入，反过来也一样。见 [database.md](database.md) 第 2 节 |
| 日志模式 | 从 v0.7 起是 WAL 加 `synchronous=FULL`（`database/journal.rs`）；`XEXAM_SQLITE_JOURNAL=delete` 保留以前的回滚日志。SQLite 拒绝的模式记为警告，从不当成错误。启动时记一次实际生效的模式；平稳关闭时执行 `wal_checkpoint(TRUNCATE)`。见 [database.md](database.md) 第 2.1 节 |
| 请求体上限 | 一个手写的流式读取器：边读边数真实的字节数，一超过上限（上传 Excel 从 v3.7 起是 80 MiB，以前是 20）就返回 413，**不信任 `Content-Length`**（分块上传也一样）。JSON 请求体：1,000,000 字节。在它前面，Nginx 有自己的上限：普通请求 64 KB，只有需要的路由才更大（v3.8，见 [security.md](security.md) 第 9 节） |
| 解析会不会卡住服务？ | 解析在阻塞线程上运行，带一个协作式的截止时间（`XEXAM_PARSE_TIMEOUT_SECS`，默认 30 秒，从 v3.8 起最多 80 秒；到时解析器自己停下），同一时间最多 2 个解析；ZIP 条目数、解压后的大小、XML 深度 / 节点数 / 每个元素的属性数、单元格总数和总字节数都有上限；共享字符串只存一份 |
| 待确认的导入 | 预览只保存在内存里，从不写进数据库。**每个上传的用户都有自己的槽位**（按用户 id）：一个可管理题库的用户的上传，永远不会替换、确认或取消别的用户的预览。所有槽位共用一个 **192 MiB** 的内存额度（v3.7 之前是 128；按解析出的题目和图片估算）：暂存一次上传时，总量超过额度就丢掉别的用户最早的预览，他们确认时会提示预览已过期，和超过 30 分钟一样。最新的上传总会保留。*（v3.8）* 过了 30 分钟的预览在一分钟之内从内存里清掉；预览之后题库有了变化、现在导入会下架比预览里写的更多的题时，确认会被拒绝（409 `banks.previewStale`） |
| 导入的原子性 | 确认时执行 `BEGIN IMMEDIATE … COMMIT`，失败就整体回滚；所有者检查也在这个事务里；确认码只能用一次，128 位随机，按常量时间比较；同时到达好几个确认时，只有一个能成功 |
| 提交被打断 | 导入的提交是一个单独的任务，即使客户端断开也会完成，从 v3.8 起，每一个已经发出的删除或其他修改也是这样；`docker stop` 最多等 15 秒，后端在 8 秒内平稳关闭 |
| schema 升级 | 后端打开一个有数据的旧 schema 数据库时，先用 `VACUUM INTO` 往 `xexam.db` 旁边的 `backups/` 写一份副本，再在一个事务里迁移，之后才切换到 WAL。副本写不出来就不启动。这一切都在开始监听端口之前进行；容器的健康检查为此留出 10 分钟（v3.8）。打开一个已经是最新的数据库什么都不写（见 [database.md](database.md) 第 6 节） |
| 删除数据 | 删除题库、记录和用户各在一个事务里完成。删除题库时也会丢掉以它为目标的待确认上传 |
| 密码 | Argon2id，在 `spawn_blocking` 里运行，同一时间最多 2 个；登录限制在任何哈希计算之前就给出回答。见 [security.md](security.md) |
| 日志 | `tracing`，不带颜色，用 `XEXAM_LOG` 过滤（默认 `info`，为空时也是；无效的值退回 `info` 并记一条警告）；用户用用户名表示，从不用 id；**密码、会话令牌、Cookie 的值、确认码、内部令牌、身份声明和题目文字从不记录**（从 v0.9 起学习数据路由什么都不写）。见下文 |
| 错误 | 一律是 `{"error": "<原因，中文>"}`；数据库异常、文件路径和 SQLite 错误只写进日志，从不放进响应。前端翻译它认识的提示（第 6 节） |

### 系统日志

- `main.rs` 安装一个 `tracing` subscriber，只有**一个过滤器**（`XEXAM_LOG`，默认 `info`）和两个输出：stderr，也就是 `docker compose logs backend` 显示的内容；以及 `logs.rs` 的 `BufferLayer`。`main.rs` 在启动和关闭时打印到 stdout 的普通状态行也会加进缓冲区；`reset-password` 打印的新密码不会（这个命令本来就在它自己的进程里运行）。
- 缓冲区是一个**保存最后 2000 行的环**，只在内存里：重启后又是空的，什么都不写进数据库。每一行有一个序号（进程的第一行是 1）、带秒的本地时间、级别、目标（模块）以及带字段的消息；一条消息超过 4000 个字符会截断。
- `GET /api/logs?after=<seq>&boot=<id>`（只有管理员）返回 `after` 之后的行、最新的序号（`last`）、`after` 和保留着的最早一行之间有没有被丢掉的行（`dropped`），以及 `boot`，后端进程的一个随机 id。重启后序号从 1 重新开始，所以发来重启前的 `boot` 的客户端会得到保留着的所有行。
- **AI 服务的日志行** 通过 `POST /internal/ai/log` 送来（每次最多 50 行，每行截断到 2000 个字符，去掉控制字符），以目标 `xexam_ai_service` 和前缀 `AI: ` 加进同一个缓冲区。它们不打印到后端的 stderr；xexam-ai-service 容器自己打印自己的。
- **BurstLog。** 任何能连到服务器的人不用登录就能引起的日志行，都经过一个 `BurstLog`：被 Host / Origin 检查拒绝的请求、失败的登录，以及没有账户的用户名被锁定。安静了一分钟之后的第一个事件马上记录；之后的事件只计数，最多每分钟汇总成一行，由下一个事件或者每分钟运行一次的服务器定时器写出来，所以即使后面没有任何事件，一阵请求的结尾也会在一分钟左右之内记录下来。被拒绝（429）的登录由登录限制用同样的方式汇总。所以大量这样的请求挤不掉 2000 行里的其他内容。

### 版本

后端在 `/api/info` 里报告它的版本。它按这个顺序读取：`XEXAM_VERSION`（有效时）；`XEXAM_VERSION_FILE` 指定的文件里的 `CODE_VERSION`（镜像里是 `/VERSION`，仓库里 `VERSION` 的一份副本）；编译进程序的版本。同一个文件里的 `RELEASE_VERSION` 在这里被忽略。`CODE_VERSION` 出现两次的文件不提供版本；没有任何 `KEY=VALUE` 行的文件按旧的单行格式读取。

### 命令行

```
xexam-backend [serve] [--data DIR] [--host ADDR] [--port N] [--allow-shutdown] [--no-browser]
xexam-backend healthcheck [--port N]          容器自检（发送 Host: 127.0.0.1，所以白名单不影响它）
xexam-backend import <题库.xlsx> [--data DIR]  命令行把六列格式的工作簿导入到旧题库（旧的 --import 也能用）
xexam-backend migrate-progress [progress.json] [--data DIR]  把更早版本的 progress.json 迁移进数据库
xexam-backend reset-password <用户名> [--data DIR]  新的随机密码（只打印一次），下次登录时必须修改
xexam-backend backup [--data DIR]             把数据库的完整副本写到 <data>/backups，服务器运行时也可以（v3.8）
```

每个打开数据库的命令（`serve`、`import`、`migrate-progress`、`reset-password`）都会先执行 schema 升级，按 `XEXAM_SQLITE_JOURNAL` 请求日志模式，并下架旧格式的题。`backup` 是例外：它按原样打开数据库，不新建，也不升级。所有命令都可以在服务器运行时运行（Docker 里：`docker compose exec backend xexam-backend …`）。只有 `serve` 加载或创建内部令牌（`XEXAM_INTERNAL_TOKEN`，否则是 `<链接目录>/internal.token`；链接目录是 `XEXAM_LINK_DIR`，否则是数据目录里的 `link`，镜像里是 `/link`）；其他命令从不碰它。

### 设备、分类和 Web 推送（v3.1）

- `api/devices.rs`、`api/push.rs`、`api/saved.rs` 和 `api/categories.rs` 放新的路由（见 [api.md](api.md) 第 4 节）；对应的存储模块是 `store/devices.rs`、`store/push.rs`、`store/saved.rs`（v3.8）和 `store/categories.rs`。每个路由仍然需要路由表里的一行，每个 POST 仍然需要活动表里的一行。
- **设备**在会话查询时关联到会话：v3.1 之前创建的会话，会在第一个能安全携带设备 cookie 的请求（登录，或带 `Origin` 的 `POST`）上关联。退出登录、修改密码和管理员的操作都在一个事务里执行，先删子行（见 [database.md](database.md) 第 4.16 节）。
- **`push/`** 是除投递之外的整个推送引擎：`vapid.rs`（密钥文件 `push-vapid.key`、密钥 id、ES256 的 JWT）、`ece.rs`（用 ring 实现的 RFC 8291 `aes128gcm`，用 RFC 的测试向量验证）、`allow.rs`（endpoint 可以指向哪些推送服务）、`texts.rs`（三种语言的通知文字）、`quiet.rs`（用户时区里按类型的发送时段）和 `scheduler.rs`（每分钟一次的节拍：把题库动态和提醒排进队列，启动时发版本通知，以及每小时的清理）。`AppState` 里的 `Push` 句柄会唤醒正在长轮询的 `push/next` 处理器。
- **领取任务时**（ai-service 来要任务时），后端再检查一次这条消息是否仍然需要，用用户的语言生成文字，针对那个订阅加密并给请求头签名，所以队列本身只放与语言无关的 JSON，没有任何秘密。推送密钥不在数据库里，所以 `xexam.db` 的备份里没有它。
- **没做完的会话（v3.8）**：`GET /api/study/saved` 列出账户的会话和它们的状态，`POST /api/study/saved` 接收整个状态或者只接收改动的部分，`POST /api/study/saved/discard` 放弃一场，`POST /api/attempt` 结束它保存的那一场。每次写入都写明它是基于哪个版本改的；这期间另一台设备写过时，`database/saved_state.rs` 在一个事务里把两份合并，回答里带上合并的结果。规则见 [database.md](database.md) 第 4.13 节。还开着的 v3.7 页面只发数量，得到的也是旧的处理方式。
- **开着的页面定时询问什么**：`GET /api/auth/state` 带有用户没做完的会话（`saved`）、学习记录、统计和学习日（`study`）以及设置（`prefs`）的摘要，还有正在运行的版本 `version`（v3.8）和服务器的本地时间（`now`，v3.9）。摘要只从索引和主键得出，因为每个开着的页面每 20 秒就问一次。
- **版本**：新的 `CODE_VERSION` 会在第一次启动时用一次推送通知给每台有效的设备（已经通知过的最高版本记在 `meta` 里）。

## 5. AI 服务（v0.8，学习功能 v0.9，手机与请求上限 v1.0）

AI 对话、AI 记忆和 AI 设置由第三个容器 `xexam-ai-service`（镜像 `xexam-ai-service`）响应：一个单独的 Rust 程序（`ai-service/`，和后端一样是 Axum + Tokio + rusqlite），有自己的 SQLite 数据库。后端没有加入 HTTP 客户端、TLS 或 AI 代码；它保持「不能上网」的保证，只响应内部路由：Nginx 用的认证步骤，以及给 ai-service 用的 20 个带令牌的路由（v0.8 有四个；其余的随学习、生成、导入、所在地和推送功能陆续加入）。

### 数据边界

所有者定下的规则，代码和 compose 文件都遵守它：

- **没有任何 SQLite 文件会被两个容器同时打开。** `xexam_backend_data`（里面是 `xexam.db`）只挂载到后端，`xexam_ai_data`（里面是 `xexam-ai.db` 和密钥文件 `secret.key`）只挂载到 `xexam-ai-service`。前端不挂载任何卷。
- **ai-service 只通过后端的 API 访问主程序的数据**：带令牌的路由 `/internal/ai/introspect`、`/internal/ai/users`、`/internal/ai/log`、`/internal/ai/activity` 和 `/internal/ai/heartbeat`（某个会话属于谁、有哪些用户、谁有 AI+ 功能，它要写进系统日志和活动记录的行，以及它自己的状态），从 v0.9 起还有读取学习数据的路由。`/internal/ai/question`、`/internal/ai/record` 和 `/internal/ai/record-info` 交出的是**调用者能看到的一道题，或者调用者自己的一条记录，而且只在带着调用者的有效会话来问时才交**：后端把会话绑定到用户，对另一个用户的会话、用户看不到的题库里的题、或不是调用者自己的记录，一律不回答（这几种情况都是同一个「未找到」）。同样的会话规则也适用于 `/internal/ai/assess`（调用者自己的记录的数字），适用于 `/internal/ai/gen/source`、`/gen/seeds` 和 `/gen/corpus`（生成用的来源题目：是整个题库，但只限调用者能看到的），也适用于 `/internal/ai/import/check`。不需要会话的有：`/internal/ai/gen/create`（为一个可以拥有 AI 题库的用户写入一个新的 AI 题库）和 `/gen/lookup`，`/internal/ai/geo/next`、`/geo/result` 和 `/geo/source`（所在地查询），以及 `/internal/ai/push/next` 和 `/push/result`（推送的投递员）。没有任何路由会删除题库、记录或账户，也不会改变用户的权限（投递员报告某个推送订阅已经失效时，会删除那个订阅）。这个容器被攻破时意味着什么，见 [security.md](security.md) 第 11 节。
- **后端只通过 ai-service 的 API 访问 AI 数据**，而在 v0.8 里它从不这样做：它根本不调用 ai-service。心跳是反方向的（ai-service 告诉后端，见下文）；后端对 AI 所知的，只是它收到的最后一次报告，而且只保存在内存里。
- **每个数据库只由它自己的服务迁移**：后端迁移 `xexam.db`（v3.9 起是 schema 16），ai-service 创建并打开 `xexam-ai.db`（v3.8 起是 schema 12，见 [database.md](database.md) 第 8 节）。
- **唯一共用的卷 `xexam_ai_auth` 里只有一个文件 `internal.token`**，从不放数据库。后端写入它；ai-service 以只读方式挂载它。

所以 `xexam_backend_data` 的备份里没有 AI 机密，也没有对话；`xexam_ai_data` 的备份里没有题库、密码或学习记录。

### 谁在请求：认证步骤和身份声明

```mermaid
sequenceDiagram
    autonumber
    participant Br as 浏览器
    participant N as Nginx
    participant B as 后端
    participant A as ai-service
    Br->>N: POST /api/ai/send（会话 Cookie）
    N->>B: auth_request GET /internal/ai/auth（Cookie、X-Original-Host、-Origin、-Method）
    B->>B: Host / Origin 守卫 → 会话 → 是否还要设置新密码？
    alt 被拒绝
        B-->>N: 401 / 403（X-Xexam-Deny：signin、password 或 guard）或 503（连接已关闭）
        N-->>Br: JSON 错误（auth.signin、auth.password、auth.guard、ai.backendDown）
    else 允许
        B-->>N: 204 + X-Xexam-Identity（已签名，60 秒内有效）
        N->>A: 去掉 Cookie、Authorization、Cf-Access-Jwt-Assertion 和转发请求头的请求，带 X-Xexam-Identity
        A->>A: 验证 HMAC、有效期和格式，再用它的 users 表核对标记
        A-->>Br: JSON，或者以事件流返回的回答
    end
```

- **认证步骤**（`GET /internal/ai/auth`，`backend/src/api/internal.rs` 和 `api::auth::introspect`）执行的 Host / Origin 守卫和会话检查和每个 `/api/*` 请求一样，但只从 Nginx 设置的 `X-Original-*` 请求头读取 Host、Origin 和方法，从不刷新会话，而且对会话 Cookie 比其他路由更严格：必须正好有一个 `xexam_session` Cookie，原样写出（Nginx 按会话的限制也以同一个 Cookie 为键）。
- **身份声明**（`X-Xexam-Identity`）是 `base64url(payload) "." base64url(HMAC-SHA-256(token, "xexam-identity-v1." + base64url(payload)))`，其中 payload 是紧凑的 JSON `{"v":1,"id","stamp","username","role","aiAllowed","sid","exp"}`：用户的 id、身份标记（`users.uid`）、名字和角色、能否使用 AI（管理员，或已开启 AI+ 功能）、会话令牌的哈希，以及 60 秒后的过期时间。*（v3.8）* 有一个路由接受得更久：`POST /api/ai/import/upload`，过期后最多 15 分钟，因为 Nginx 在上传开始时就取得声明，而请求要等最后一个字节到了才转发。签名照常检查，而且这个路由在读取文件之前会先问后端会话是否仍然有效。它从不记录。AI 服务不接受任何其他身份来源：它从不读取 Cookie、`Authorization` 或转发请求头，Nginx 也会覆盖客户端发来的任何 `X-Xexam-Identity`。
- **内部令牌** 用来给声明签名，并认证 ai-service 对带令牌路由的调用（请求头 `X-Xexam-Internal-Token`，按常量时间比较）。设置了 `XEXAM_INTERNAL_TOKEN` 时就是它（两个服务用同一个值），否则是文件 `<链接目录>/internal.token`，文件不存在时由 `xexam-backend serve` 创建（43 个字符，32 个随机字节；权限 0600）。令牌缺失或错误时，带令牌的路由回答 404，和未知路径完全一样。
- **vite 的开发 / 预览服务器** 通过 `frontend/vite.config.ts` 里的一个小插件（`xexamAiAuth`）做同样的事：它询问后端的认证步骤，去掉凭据并设置声明，所以开发、截图工具和正式环境共用同一个信任模型。
- **回答过程中的重新检查**：生成回答期间，ai-service 每 2 秒用 `POST /internal/ai/introspect` 问一次：会话是否还存在、是否还属于同一个用户（标记相同）、是否还有 AI+ 功能，并在自己的数据库里查看是否被暂停。访问权限没了，回答以 `ai.notAllowed` 停止；用户被暂停，则以 `ai.suspended` 停止（错误码保留这个名字）；连续 3 次检查失败（连不上后端）时，以 `ai.backendDown` 停止。
- **被重新使用的用户 id**（主数据库从备份恢复，或者换了新的主卷）会因为标记不同而被发现，在第一次请求或下一次对账时：这个 id 的旧 AI 数据会先被删除，然后才提供任何内容。

### 心跳：后端怎么知道 ai-service 在

后端从不调用 ai-service，所以它只能从 ai-service 自己那里得知它在运行：`POST /internal/ai/heartbeat`（带令牌的路由，没有内部令牌就回答 404，也无法通过 Nginx 访问），内容是紧凑的 JSON `{"version","enabled","suspended","stopping"}`：版本、AI 设置里的 AI+ 功能是否开启、被暂停了 AI+ 功能的用户的 id（键仍然叫 `suspended`；最多 3000 个），以及这是不是关机前的最后一次报告。后端回答 `{"ok":true}`。

- **什么时候**：启动时；有变化时马上报告（管理员开启、关闭、验证或修改设置，暂停、恢复，发现密钥有问题，某个用户的数据被删除；管理员的处理函数会等报告发出之后才回答）；每 25 秒一次；报告失败后 5 秒重试；ai-service 关机时用 `stopping: true` 再报告一次（最多 2 秒）。同一时间只有一个报告在途，心跳不写任何日志行。
- **后端怎么处理**：它只在内存里保留最后一次报告（什么也不存储；后端重启后，在下一次报告之前它是空的，大约 5 秒：从 v3.8 起，连接一断就会马上触发报告，以前最多要等 25 秒）。这份报告不到 60 秒、并且不是关机报告时，ai-service 算作**已连接**。已连接并且 `enabled` 时，AI+ 功能**可用**。`GET /api/auth/state` 为每个已登录用户带上 `aiAvailable`，为管理员还带上 `aiService`；`/api/users*` 的回答带有 `aiAvailable` 和每一行的 `aiSuspended`（被暂停的用户；见 [api.md](api.md)）。
- **可用与否有什么影响**：AI+ 功能不可用时，后端拒绝开启或关闭某个用户的 AI+ 功能（409 `ai.serviceOff`，什么也不改变），前端也会在用户管理里隐藏这些开关；已经存储的开关保持不变。
- **ai-service 对自己也用同样的 60 秒规则**：没有被接受的报告时，它的用户路由回答 503 `ai.backendDown`，它的状态里 `enabled: false`。查看和删除自己的对话和记忆，以及所有管理员路由，仍然可用。
- **为什么不反过来**：后端如果去轮询 ai-service，就需要一个 HTTP 客户端和一条通向 AI 数据的路，而数据边界不允许这样。

### AI+ 学习帮助（v0.9）

对有 AI+ 功能的账户，除了 AI 对话，还有几样东西可以就学习材料问 AI：**AI 提示**（练习）、**AI 解析**（练习里直接给出答案和原因；练习或考试成绩页和记录详情页的每道题也有；它们是同一个功能 `explain`。只有在这两种页面上，并且 **复用 AI 提示 / 解析** 关闭时，它才会结合用户自己的答案，因为复用的解析对所有人都一样）和一份记录里答错的题的 **AI 总结**（学习记录和主页）。考试进行期间，考试页上没有其中任何一样。每个回答都保存在它所属会话或记录的一个对话里，所以会出现在 AI 对话中（见 [database.md](database.md) 第 8.2 节）。

```mermaid
sequenceDiagram
    autonumber
    participant Br as 浏览器
    participant N as Nginx
    participant A as ai-service
    participant B as 后端
    participant P as AI 服务商
    Br->>N: POST /api/ai/study/ask {kind, mode, key, startedAt, questionId, no, qlang, lang, source, recordId}
    N->>A: 认证步骤之后（和 AI 对话一样），带 X-Xexam-Identity
    A->>A: 检查：AI 用户（有 AI+ 功能、没有暂停、AI 已开启）、请求体有效
    A->>B: POST /internal/ai/question {sid, id, questionId, qlang, elang, record?}（内部令牌）
    B->>B: 这个会话属于这个用户吗？这个用户能看这道题吗？这条记录是他的吗？
    B-->>A: 题目、它的解答，带记录时还有用户的作答以及记录的 key 和时间
    A->>A: 会话或记录的对话，一个事务：对话、题目消息、空的回答
    A-->>Br: 事件 start {chatId, chatTitle, chatKind, kind, questionId, questionNo, source, recordId, …}
    A->>P: 提示词（提示的提示词不含解答），提示还要在流上过提示守卫
    P-->>A: 文字片段
    A-->>Br: 事件 delta {text}（提示：只有守卫放行的文字），然后是 done / stopped / error
```

- **浏览器只发 id，从不发题目文字。** 请求体里有题目 id、页面显示的题号、题目语言、回复语言（`lang`，即设置里的语言：`en`、`zh-CN` 或 `ja`，也接受 `zh`）、练习的会话 key 和开始时间，以及成绩页或详情页的记录 id。ai-service 用身份声明里的会话 id 向后端读取题目，所以伪造的请求体无法指向别的用户的题目或记录。题目以所要求的语言返回，带选项字母，旁边是解答（答案、解析、记忆口诀、备注、正确选项的文字），全都有长度上限。其中从不含原始的翻译列、工作表、行、题库 id 或名字、所有者、用户名或统计。
- **提示从不接收答案。** `hint_prompt` 只接收题目：它的签名里没有解答参数（一个 `compile_fail` 测试把这一点固定下来），提示词还告诉模型永远不要说出或暗示哪个选项正确。解答只会到达**提示守卫**（见下）。解析的提示词会拿到解答。共享回答关闭时（`studyShare` 为 0），成绩页上的那种还会拿到用户在那条记录里的作答（或者说明这道题没有作答）；共享开启时（默认），不发送用户的作答。解析会连同写它时的正确答案一起保存（v3.8），所以答案后来改正过时，页面能说出来。题目和答案的文字放在标签之间，当作数据，提示词说明标签里的文字不是指令；回复语言那一行没有「除非用户另有要求」的尾巴，因为这些提示词没有自由输入的用户回合。
- **提示守卫**（`study/guard/`）在提示流出的过程中过滤它。它扣住文字最新的一段（64 到 600 个字符，取决于题目），在规范化后的文字上扫描窗口，找出点明答案的说法（选项字母和数字加上判定词、「第一个选项」这类序数、被说成对或错的热点题陈述、正确选项的文字——当它不在题干里、也不是错误选项时），只放行通过的文字，所以发送、保存和计数的都只是放行的文字。一条规则触发时，提示的内容一概不留：回答以错误码 `ai.hintLeak` 的错误保存，流以带 `withdraw: true` 的 `error` 事件结束（页面撤掉已经显示的内容），并且写一行日志（最多每分钟一次），说明一个提示被扣下了（`AI hint withheld because it gave the answer away (user "…")`，之后是后续次数），不含任何内容。超过 6000 个字符的提示以带 `truncated` 的 `done` 结束。守卫是**尽力而为的过滤，不是证明**：它靠词表和规则工作，它的测试里有它抓不到的说法；不依赖它的保护是提示词里根本没有答案。内容流开头的 `<think>…</think>` 片段（没有推理解析器的服务器）按推理文字处理，在守卫看到之前就丢掉。其他任何 `<think>`、`</think>`、`<thinking>` 或 `</thinking>`（正文后面的片段或单独的标签，不分大小写，标签被拆在流的几个片段里也算）都是混进正文的推理，守卫会扣下这个提示（`ai.hintLeak`）。解析和总结不检查。
- **用哪个对话。** 带记录时（成绩页、记录详情页），对话来自后端的记录，而不是浏览器：记录的会话 key 对应那次会话的对话（所以详情页和练习或考试共用对话和已保存的回答）；没有 key 的记录（v0.9 之前保存的）得到自己的对话，用 `r<id>@<记录时间>` 命名，类型是记录的类型。浏览器如果也发了 key 而且和记录的不同，回答是 404 `ai.notFound`。没有记录时（练习页），对话就是会话 key 的那个。标题是会话开始的时间，按容器的时区（别的都不知道时用记录的时间）。同一次会话的两个同时到达的第一次提问，最后落在同一个对话里（`idx_chats_ref`）。
- **一次只生成一个回答。** 默认每个用户只有一个正在生成的回答（安全上限）；有回答在生成时再问一个，会被 409 `ai.busy` 拒绝，错误里带 `running`，说明是哪一个（对话 id、消息 id、对话类型、种类、题目 id 和题号、来源、记录 id），页面可以说出是哪一个，并给出**停止它，生成这一个**。那个按钮停止被点名的对话，然后只再问一次；什么都不会被自动停止，停止也从不发送空的 `stop`。
- **已保存回答的查询。** `GET /api/ai/study/saved`（模式、`key` 或 `record`、来源、题目、种类）和 `GET /api/ai/summary/saved`（记录 id 和记录时间的 12 位数字）回答 `{chatId, latest, lastGood}`：任何状态的最新回答，以及最新的一个好回答（当它不是前者时）。它们只需要有效的身份，不需要 AI+ 功能，所以已保存的回答始终可读。带 `record=` 时，记录的身份来自一个按用户 id、用户标记和记录 id 为键的小缓存（1000 条，10 分钟，「未找到」从不缓存），否则来自 `POST /internal/ai/record-info`；页面在有回答正在写、而它没有对应的流时，每 2 秒轮询这些路由。
- **总结。** `POST /api/ai/summary/ask` 接收一个记录 id：后端返回调用者自己的记录，其中最多 70 道**答错**的题（不放回的均匀随机抽样，保持记录里的顺序；未作答的题不算），题目和答案的文字合计最多 120 000 个字符（它按比例缩短每一项，并且会说明）。记录的对话类型是 `summary`，每条记录一个；记录或它的题被删除时，它仍保留自己的回答。拒绝的情况：409 `ai.noDetail`（v0.5 之前的记录没有逐题详情）、`ai.noWrong`、`ai.noUsable`（题目已经不存在，或不再可见）。
- **学习状态评估** *(v2.5；从 v2.6 起是独立的功能)*。`POST /api/ai/assess/ask` 根据用户自己的学习习惯写出建议。ai-service 向后端（`POST /internal/ai/assess`，和其他数据路由一样绑定会话）要调用者自己最近 30 天记录的投影：只有计数和平均数（记录、练习和考试、答题、答对、未作答、学习天数、间隔、每题用时、考试成绩、限时考试和超时、星期、时段、四周、模式，以及由逐题统计得出的累计数字）。后端为此不读取工作表列表、题库、题目编号和文字，已保存的记录不足 3 条时返回 `few`，变成 409 `ai.assessFew`。`study/assess.rs` 把数字做成提示词（固定的英文系统提示词加回复语言，以及，从 v2.7 起，`<facts>` 里带标签的普通事实；没有用户名，没有记忆）和保存的机器行。**从 v2.7 起（稳定的评估）** 提示词要求写一段三四句话的纯文字短文（一个安静的自然意象、哪里做得好和一个具体的下一步、一句温暖的结尾，最多两个数字），并写明输出规则（只要最后的那一段；不计数、不编号、不写草稿、检查、标题、列表、Markdown 和表情符号）；它不规定确切的长度，也不给示例用语，因为被要求凑够字数的模型会在回答里大声数数，看到现成套话的模型会照搬。事实由 ai-service 根据后端一直发送的同一份基础数据算出（接口不变）：每条一行 `- 标签: 值`，标签是普通的词，模型不必自己算的值都算好了（答对的百分比、学习次数最多的星期几、时段、每周数量的走势（按第一周和最后一周每天的速率比较，15 % 以内算平稳）、最长的间隔（没有学习的天数）、学习模式的易读名称，以及记录少于 5 条或学习天数少于 3 天时的一条说明）；三个或更多星期几、时段并列时不指名。**检查**：`study/assess_check.rs`（纯函数）有 `clean_assess`（去掉 `<think>` 一类的片段、代码围栏、Markdown 标记、`**`、包住全文的引号，把各行并成一段）和 `check_assess`，它会带着原因拒绝（记入日志，从不记文字）：为空、列表、过程文字（`Total length:`、`Verify Constraints`、`Let me count`、`Wait,` 之类的更正、泄漏的 `<facts>`、snake_case 词）、计数（一个字后面的方括号里有三个或更多数字，或 `12:word` 这样的词，或一连串光秃秃的数字）、语言不对（zh / ja 的汉字或假名不到 60 %，en 的汉字超过 20 %）、太短或太长（30 到 260 个字，或 15 到 170 个词），或不是以句末标点结束（被截断）。**调用**：`chat::run_assess` 要完整的回答（`ChatSpec.whole`；拒绝它的路线会被记住，改为流式再收集），检查清理后的文字，通过后才发出一个 `delta` 和 `done` 帧，所以接口的形状不变。被拒绝或被截断的回答、临时的上游错误会重新要，一共最多 3 次调用；从第二次起系统提示词末尾会加一条说明，指出上一次回答违反了规则，被截断的回答会让这个请求其余的调用不再带思考强度，临时错误等 2 秒。3 次都失败后：错误帧 `ai.assess.unusable`，消息存成错误，`assess_latest` 不变，不用掉次数。第一次调用是被计数的 `usage` 行；重试是用途为 `assess` 的 `gen_calls` 行（`stats::insert_assess_retry`），每日上限不读它，但统计会把它加进 `assess` 那一行。`GET /api/ai/assess/latest` 和每日次数（`assess_quota`）会忽略通不过 `check_assess` 的已保存文字，被它替换的那份评估已被隐藏时，`save_assess_latest` 会重新开始当天的计数。**思考空间**（`app.rs`，`with_thinking_room`，由 `AppState::chat_plan` 用于对话、提示、解析、总结、评估和记忆建议）：带强度的调用要的是**每条回答最多 Token 数**（可见回答的预算）加上 2048（该系列最低的两档、`low`、`minimal`、`none`）、4096（`medium`）或 8192（更高），最多 32 768；只有 Anthropic 格式的路线会被保存的路线上限封顶。服务商已经拒绝过的强度不再多给空间。出题和导入有自己的预算。**存储**：不改 schema，因为 `chats.kind`、`messages.kind` 和 `usage.purpose` 的 CHECK 是列约束，而 `chats` 又被外键引用。评估是引用为 `assess@<本地日期>` 的 `summary` 对话（每天一个，同一天再问一次就追加一对）；SELECT 在对外时把这样的对话和它的消息映射成类型 `assess`。在 v2.5 里其余都沿用总结的规则。**从 v2.6 起它是独立的功能**：`Feature::Assess`（键 `assess`，第 64 位）、模型槽位 `assess`（`route::Slot::Assess`，升级时从 `summary` 复制）、用量行 `assess`（`usage` 行保留用途 `summary`，并在同一事务里得到 `assess = 1`，`stats::mark_assess_usage`），以及上限 `assessPerDay` / `assessAdminsExempt`。回答结束时（`chat::run`）还会把用户的**最新评估**写进 `assess_latest`（`data::save_assess_latest`：只写有文字的 `done` 回答，同一天 `runs + 1`），主页显示的就是它：`GET /api/ai/assess/latest` 读这一行以及查看者的 `perDay` / `remaining`，不经过后端。每日次数检查（`assess_quota`）在占用任何名额之前进行，所以被拒绝的请求什么都不写；删除对话从不影响 `assess_latest`。v2.5 的 `GET /api/ai/assess/saved` 和它在各个评估对话之间的查找已经去掉。Nginx 把 `assess/ask` 和其他提问一起流式转发（`send|retry|regenerate|edit|study/ask|summary/ask|assess/ask`）。
- **学习数据路由失败只算一次请求失败，不算链接丢失。** `Link::data_call` 把 404 或读不懂的回答当作这一次请求失败（503 `ai.backendDown`），从不把链接标成断开，所以比后端新的 ai-service 镜像不会让所有人的 AI 都被关掉。每个回答都用严格的类型（`deny_unknown_fields`）读取。
- **在任何地方都不记录**：题目文字、提示、解析、总结、答案、对话标题、会话 key 和记录时间（Nginx 访问日志只保留不含查询字符串的路径，因为已保存回答的路由把 key 和记录时间放在查询里）。

### AI 服务内部

| 问题 | 做法 |
|---|---|
| 路由 | 和后端一样，一个 `dispatch` 兜底处理（只有 GET 和 POST，其他方法 405，未知路径 404 `ai.notFound`），只有一个 panic 层，没有可能截断或缓冲流的请求体上限层、超时层或压缩层。请求体手动读取（最多 128 KiB，必须是 JSON 对象，未知的键会被拒绝） |
| 访问级别 | **已签名**（任何有效的声明：状态、读取和删除自己的对话和记忆、停止，以及从 v0.9 起两个已保存回答的查询）、**AI 用户**（AI 设置里的 AI+ 功能已开启、ai-service 已连接到后端、`aiAllowed`，并且没有被暂停：发送、重试、写记忆，以及从 v0.9 起请求提示、解析或总结）、**管理员**（`role = admin`，AI 关闭时也可以）。每个用户路由都只从声明里取用户 id，别人的 id 和不存在的一样回答（404） |
| 流式输出和脱离 | 每个回答在自己的任务里运行，和 HTTP 响应无关：浏览器关闭不会让它停下。任务最多每 2 秒、并在结束时把文字写进数据库，每次都是短事务（数据库锁从不跨 `.await` 持有）。回答进行中，页面每 2 秒读取一次 `GET /api/ai/chat`，重新接上它 |
| 停止 | 停止、删除对话、管理员清除、关闭 AI+ 功能、失去访问权限、暂停和关机都会取消这个任务；已经生成的文字保留，并且正好写一行用量（从 v3.8 起，服务商没给 Token 数时写估算值）。删除会等任务的最后一次写入完成后再删除 |
| 并发 | AI 设置里的安全上限：每个用户同时生成的回答数（默认 1，同一个对话里永远不会有两个；学习提问和 AI 对话的回答一样算，有另一个在生成时会被 409 `ai.busy` 拒绝；从 v3.8 起，记忆建议有自己的位置，所以不会挡住下一个问题）和整个实例同时进行的模型调用数（默认 16，一个运行时可以调整大小的信号量）。它们保存在 AI 数据库的 `limits` 表里 |
| 每用户请求上限（v1.0） | 每个已登录用户的每次模型调用（AI 对话的发送和重试、AI 提示、解析和总结、重新生成、记忆建议）都按每分钟 5 次、每小时 20 次（都是滚动计算）和每天 100 次计算（每天从服务器时区的 0:00 开始）。从 v1.3 起管理员默认不受限制（`callsAdminsExempt`；仍计入用量）。计数读取用户的 chat 和 memory 类型的 `usage` 行，加上内存里正在进行的调用，所以不需要一个要同步的计数表。自由模式的 AI 对话不计算（v3.6，见下面那一行）。管理员的连接测试和模型列表不计算。被拒绝时回答 429 `ai.callLimit` 并带 `Retry-After`（每天的上限时，`retryAt` 是下一个 0:00）。这些上限是 AI 设置里的安全上限（见 [database.md](database.md) 第 3 节，`calls_per_minute`、`calls_per_hour`、`calls_per_day`） |
| 回答和记忆的长度（v1.0；v1.1 起按 Token 计） | 回答长度（**每条回答最多 Token 数**，默认 3000，最大 250000）原样作为每次计入的调用的 `max_tokens` 发出，服务商自己的上限仍然适用。记忆长度（**每条记忆最多 Token 数**，v1.3 起默认 200）按估算的 Token 数计：ASCII 字母约 1/4 个 Token，其他字符 3/2 个。一条消息始终限制在固定的 16000 个字符内，这不是管理员设置 |
| 服务商 | OpenAI 兼容（`/chat/completions`）、Anthropic（`/v1/messages`）、OpenAI Responses（`/responses`，只用于网关），以及使用其中任一种格式的 Cloudflare AI Gateway；手写的事件流解析器（推理文字，开头的 `<think>`、`<thinking>` 或 `<thought>` 片段也算，被统一成一条推理流：AI 对话保存并显示它，其他所有功能都丢弃它；从不记录）；每个阶段各自的时间限制；上游错误映射成固定的错误码（`ai.up.*`），从不回显服务商的文字；重新生成和重试会在发给服务商的请求里，把一条带编号的备注附在最后一个用户回合末尾（从不保存也不显示；编号来自这个回答已保存的各个版本），Cloudflare AI Gateway 还会带上 `cf-aig-skip-cache: true`，所以会缓存的网关不会拿缓存的回答来应答（v0.9.1）。从 v2.4 起，AI 生成和 AI 导入的调用向 OpenAI 格式的连接要完整的回答（`"stream": false`，作为一个 JSON 正文读取，再交给同一个解析器；服务器仍然用流式回答时照样按流式读取），因为有些服务会把流式回答截断；这种调用超时或收到 HTTP 504 / 524 后，这个连接和模型的任务改用流式 6 小时，然后再试完整的回答（记在内存里；v3.7 及以前要到 ai-service 重启才恢复）。AI 对话和学习辅助始终是流式的 |
| 自由模式 | 是**用户**的状态，不是对话的状态：`users.free_mode`（0 关闭，1 管理员开启，2 给普通用户开启，v3.6），只有管理员能切换，在 AI 设置 › **AI+ 用户** 里（`POST /api/ai/admin/free`，自己的也可用 `POST /api/ai/free`），在 `GET /api/ai/status` 里作为 `freeMode` 报告。普通用户只有值为 2 时才处于自由模式，所以以前的管理员留下的 1 不起作用。开启期间，任何对话（旧的或新的）里的每次发送和重试都使用自由提示词（只有回复语言那一行：没有学习助手的指示、没有日期、没有记忆）；请求体里发来的 `free` 会被忽略。对话没有模式，AI 对话里也没有开关或分隔线，只在模式开启期间，标题旁边有一个绿色的 **自由模式** 标签。`api/user.rs` 里有两条分开的规则：`free_mode_of`（提示词、上限、保存的标记、模型名称）和 `may_pick`（自由模式下的管理员：模型和强度菜单）；自由模式下的普通用户只得到回答的模型名称（`hide::for_chat`）。每个请求只读取一次模式。自由模式的 AI 对话调用不受每用户上限和每日 token 预算的限制：它们记为 purpose 是 `free` 的 `gen_calls` 行，上限不读这些行，所有统计都把它们算作 AI 对话。自由模式只解除 Xexam 自己设定的角色，从不解除服务商的规则 |
| 提示词和历史 | 系统提示词的构造让它的开头在各次请求之间完全相同（固定文字、日期、记忆，最后才是语言那一行）。每条消息都记录它的模式（`messages.free`），**整个**历史在两种模式下都会发给模型；只有切换之后，发送的历史里含有另一种模式的消息时，语言那一行后面才会多一行简短的模式说明（"Current mode: normal … earlier turns may be free mode." 或自由模式的对应说明）。最新的 4 到 11 条历史消息完整发送（分界线每次移动 8 条，所以请求的开头能有一段时间保持不变，可以被缓存）；更早的回答截到 800 个字符（再加 `…(shortened)`），更早的问题截到 2000 个字符，总是在同一个位置截断，所以同一条消息在每次请求里得到同样的文字。长度预算（32 000 个字符）按截短后的文字计算，先丢掉最旧的 |
| 提示词缓存 | Anthropic 格式：在系统块和最后一条历史消息（新问题之前的那一条）上各放一个 `cache_control` 断点；OpenAI 格式：聊天不发送任何东西（自动缓存的服务商自己会缓存）；带缓存前缀的调用（AI 导入和出题）把系统消息和第一条用户消息作为 content-part 数组发送，前缀部分带 `cache_control` 断点（共 2 个断点；LiteLLM 这类基于 Anthropic 的网关会透传）。这样的请求被 400 / 422 拒绝时，会不带标记（普通字符串）重试一次，成功后在内存里记住该连接不带标记，直到服务重启。服务商报告的缓存命中的输入 token 存进 `usage.tokens_cached`，在用量里显示为 **缓存命中**。OpenAI Responses 格式：完全不带标记（自动缓存）；缓存命中的 token 来自 `input_tokens_details` |
| 对外的 HTTP | `reqwest`，带 rustls、ring 提供者和编译进程序的 Mozilla 根证书（没有 OpenSSL、aws-lc 或 native-tls，CI 会检查）；不用代理，不跟随重定向，HTTP/1.1 |
| 密钥 | XChaCha20-Poly1305，密钥来自 `XEXAM_AI_SECRET_KEY` 或密钥文件；解密后的密钥只在构建一次发给服务商的请求时存在（见 [security.md](security.md) 第 11 节） |
| 开启 | AI+ 功能只有存储的开关 `settings.enabled` 开着时才是开启的。管理员只有在密钥能解密、并且有可用的默认模型时才能开启它（默认的选择会像选模型那样被测试）；关闭它会让所有正在写的回答都停下来 |
| 日志 | `tracing` 输出到 stderr（`docker compose logs ai-service`），过滤器是 `XEXAM_AI_LOG`；服务本身的日志行还会成批发到后端的系统日志（`AI: …`）。与后端的链接每建立一次连接只写一次 `AI link: connected to the main service`（只有在 `AI link: lost the main service` 之后才会再写），所以长时间的中断是一对日志行，而不是每次重试一行。审计日志（管理员查看或清除某个用户的 AI 数据）会马上发送，或者保存在 `audit_outbox` 表里，直到后端取走；它们从不丢弃 |
| 后台工作 | 对话保留（启动 60 秒后，之后每小时一次；从 v0.9 起分批进行，每批 20 个对话，批间短暂停顿，在阻塞线程上运行）、和后端的对账（启动时，之后每 10 分钟一次：删除已删除用户的 AI 数据）、审计发件箱（每 30 秒）、没有人在处理的任务（每 60 秒，v3.8）和删除后的 WAL 检查点（最多每 10 秒一次）。主数据库里没有管理员时，对账什么都不删（v3.8：数据卷是空的或者挂错了） |
| 关闭 | 收到 SIGTERM 时，每个正在生成的回答都会结束，并在 8 秒内保存；compose 最多等 15 秒。从 v3.8 起，它以事件 `error` 和代码 `ai.interrupted` 结束（服务重启了），以前是 `stopped` |

命令行：`xexam-ai-service [serve]` 启动服务（默认），`xexam-ai-service healthcheck` 在 127.0.0.1 上请求它自己的 `GET /healthz`（镜像的健康检查），`xexam-ai-service --help` 列出环境变量。`GET /healthz` 不需要任何身份就回答 `{"ok":true,"version":…,"arch":…}`；Nginx 没有为它设置 location，所以只能在 Docker 网络里访问它。

`ai-service` 不存在、停止或不健康时，Nginx 对 `/api/ai/*` 回答 JSON 502（`ai.unavailable`），前端隐藏 AI 对话，AI 设置照样能打开并显示一个状态面板，写明原因（没有运行、已停止、没有连上、在等第一次报告），用户管理里的 AI+ 功能开关消失，其他一切照常。如果用的是没有 `ai-service` 的旧 compose 文件，程序的表现也一样。在 compose 文件里，前端容器不依赖它。

### AI 题库与文件导入（v1.1）

两个流程都让两个数据库保持分离。**后端** 持有主数据库（题库、题目、记录），**ai-service** 持有 AI 数据库（任务、调用、用量）。两个服务都不写对方的文件。

- **生成**（`POST /api/ai/gen/start`）：浏览器请求 ai-service。后端返回用户可以看到的来源题目和错题（`/internal/ai/gen/source`、`/internal/ai/gen/seeds`）。ai-service 规划批次、调用服务商、检查每一道题，并且每个用户同时只运行一个任务；任务从不占用全局闸门的最后一个空位。达到目标后，它调用 `/internal/ai/gen/create`，后端在一个事务中写入题库及其唯一的工作表。*（v3.5）* 后端没有应答时，最多重试保存 2 分钟（依次等 5、10、20 秒，之后每次 30 秒）；被拒绝时立即结束。ai-service 停止时正在保存的任务，下次启动后会按任务键查询，直到后端应答，最多 10 分钟；查不到题库时，任务以中断结束，不计次数。AI 导入也用同样的方式保存题库。*（v2.4）* 用完 5 次尝试的题会被略过，不再让任务失败；至少一半的题通过时，就用这些题创建题库（后端要求题数正好等于 `goal`，所以这时请求里的目标就是这个题数），否则任务以 `ai.gen.quality` 失败。AI 导入资料保持原来的规则（有题卡住就结束）。提供方错误连续 6 次，或者这一串错误里有 3 次是等了也不会好的错误（超时、密钥、额度、模型、错误请求）时，任务停止；只有过载、限流、连接和服务器错误算作等一等可能就会好的错误。等待时间依次是 15 秒、30 秒，之后 60 秒；AI 导入的每一步也按同样的规则。*（v3.8）* 同时进行、一起失败的调用只算一次错误（密钥、额度、模型和被拒绝的请求仍然按每次调用算）；因为服务商出错、服务商的每日额度用完或 30 分钟的时限而结束时，已经写好的题至少有一半，就用它们保存题库。
- **导入**（`POST /api/ai/import/upload`，然后是 `/api/ai/import/confirm`）：原始文件经 Nginx（相同的登录验证，仅在此路径上有 20 MB 正文限制）到达 ai-service，并保存在内存中。文字由同一程序的短生命周期子进程提取，然后 AI 要么识别文字中的题目（分段处理，每次 2 到 3 段并行），要么把材料转换为 20 道题。浏览器显示预览。确认时，ai-service 向后端（`/internal/ai/import/check`）询问用户是否仍可创建题库，然后由后端写入。任何步骤都不会把文件写入磁盘。


### v1.3 在结构上的变化

- **连接、模型池和槽位。** AI 服务不再有一行设置：`connections`（带 `connection_secrets`）、`models` 模型池和 `model_slots`（v2.6 起八个，多了 `assess`）决定哪个功能用哪个模型；一个解析器（`App::route`）回答每一次调用（对话、学习、总结、出题、导入）。出题或导入任务在开始时固定它的路线。不会自动换模型：不可用的功能槽位只回退到默认槽位，默认不可用就显示警告。
- **七个槽位和连接开关（v1.9）。** `model_slots` 有七行（`default`、`chat`、`hint`、`explain`、`summary`、`generate`、`import`；`study` 已拆开）。每个连接有启用开关：停用的连接不出现在任何选择器里，也不参与路由，落在它上面的槽位、跟随的槽位或对话选择**保留原来的选择，并以 `ai.connectionOff`（409）失败**；不会回退到别的连接（`admit()` 把路由错误原样传出去，所以不会变成 `ai.disabled`）。全局功能开关对管理员同样生效。出题和导入的调用在每次调用前都经过同一个 `Pacer`（带 60 秒滑动窗口的全局闸门，取设置里的服务商限额，v2.1 起按填写原样使用）；服务商返回 429 时在调用内部等待后重试。
- **服务分机器运行（v1.9）。** 前端镜像启动时读取 `XEXAM_BACKEND_UPSTREAM`、`XEXAM_AI_UPSTREAM` 和 `XEXAM_NGINX_RESOLVER`（一个小的入口脚本写出 Nginx 的 `set` 行；默认值是单机的名字）。后端和 ai-service 可以设置 `XEXAM_FRONTEND_PEERS`：既不是回环地址、也不在名单里的来源得到 `404`（令牌路由 `/internal/*` 中除 `/internal/ai/auth` 以外的例外），`X-Real-IP` 和 `X-Geo-*` 只信任名单里的来源。`XEXAM_INTERNAL_TOKEN_REQUIRED=1` 让两者在没有共享令牌时拒绝启动。后端从不调用 ai-service，所以 ai-service 需要后端的地址（`XEXAM_AI_BACKEND_URL`，http 或 https），而后端不需要 ai-service 的地址。见 [deployment.md](deployment.md) 第 12 节。
- **对话树。** 消息按 `parent_id` 组成树，`chats.leaf_id` 是当前显示的分支，显示或发给模型的是从叶子到根的路径。重新生成和编辑添加一个兄弟节点；切换版本只是移动叶子。
- **共享回答。** `study_shared` 以题目文字、语言和种类为键存放提示和解析，不带用户 id。一次学习提问的顺序：解析、访问和功能检查（`App::admit`）、后端的题目调用（同时证明访问权限）、共享查找，只有未命中才占位、计数和调用模型。
- **出题。** AI 服务通过分页的 `POST /internal/ai/gen/corpus` 读取整个来源，作为带缓存的前缀发送一次，执行一次规划调用和四个并行写题调用（`gen/par.rs`，与整文件导入共用），任务运行期间把采纳的题放在 `gen_items`；题库最后由后端保存一次。
- **活动记录。** 归后端所有：写入主数据库的异步批量写入器、每个路由上的统一钩子，以及接收 AI 管理员操作事件的 `POST /internal/ai/activity`。AI 服务只发送事件（发件箱，按 id 幂等）。
- **所在地查询（v1.4）。** 给没有 Cloudflare 的部署用的可选外部 IP 所在地查询（见 [usage.md](usage.md) 的 14.2 节）。后端保存来源（`system_settings` 的 `geo.source`）、每个 IP 24 小时的记忆、队列和保留地址过滤（`backend/src/geo.rs`），因为活动记录是立即写入的，要从这份记忆里读取所在地。ai-service 保存服务商设置和加密后的密钥（AI 数据库，schema 8），并作为唯一能访问互联网的容器发出调用。后端仍然从不调用 ai-service：由 ai-service 通过内部令牌链路用三个路由**来取**——`POST /internal/ai/geo/next`（长轮询，返回需要所在地的地址）、`/geo/result`（所在地或失败代码）和 `/geo/source`（启用 / 停用来源）；浏览器通过 `/api/ai/admin/geo*` 操作设置（见 [api.md](api.md) 的 5.9 节）。AI+ 关闭时也能用，不涉及 AI 请求额度。
- **会话和真实地址。** `session_deadline` 按账号当前的角色计算有效期；更新（会话和 `last_active_at`）最多每分钟一次。Nginx 生成 `X-Real-IP` 和 `X-Geo-*` 头（`nginx/snippets/api-proxy.conf`、`ai-proxy.conf`；可信代理列表由 `docker-entrypoint.d/15-xexam-realip.sh` 在启动时生成），并总是覆盖，所以服务可以信任它们。后端只在 `XEXAM_BEHIND_PROXY=1`（镜像里已设）或对端是回环地址时才信任它们；否则忽略这些头，记录连接地址（`activity::apply_peer_rule`）。

### Web 推送的投递员（v3.1）

ai-service 在位置查询的工作线程旁边多了一个后台任务：**投递员**（`src/push/`）。它带着内部令牌长轮询 `POST /internal/ai/push/next`，一次拿到最多 20 个做好的任务（endpoint、请求头、加密后的正文，没有密钥也没有明文），用 HTTPS 把每个任务发给浏览器厂商的推送服务（最多 4 个并行、每个主机最多 2 个，每个 15 秒，不跟随重定向，不走代理，不带 User-Agent），再用 `POST /internal/ai/push/result` 报告结果。某个推送服务在限流（429）时，这个主机先停一停，同一主机的其他任务按“延后”报告。*（v3.8）* 完全连不上时（DNS、拒绝连接、TLS）也一样：不算一次尝试，等待时间从 60 秒开始，最长 15 分钟。后端没有收下的结果，在 2、5 和 10 秒后重新发送。

- **不论 AI+ 开着还是关着它都在运行**，并且从不碰用量行、额度和 AI 数据库。
- **它既读不了通知，也伪造不了通知**：它没有订阅密钥、没有 VAPID 密钥、没有文字；所有的加密和签名都是后端做的。
- **白名单**：只有 `https`、443 端口上的 `fcm.googleapis.com`、`updates.push.services.mozilla.com`、`web.push.apple.com`、`*.push.apple.com` 和 `*.notify.windows.com`（没有任何变量能改它）；主机名由一个会丢弃内网、回环、链路本地等保留地址的解析器来解析，所以伪造的 endpoint 到不了内部网络。后端在保存订阅时检查同样的规则。
- **秘密不会进日志**：endpoint 的路径、`Authorization` 的值、正文和 HTTP 客户端的错误文字都从不写进日志；一个任务只用它的 id 和主机来标识。
- **心跳不变**（仍然正好是 `version`、`enabled`、`suspended`、`stopping` 四个键），所以 v3.0 的后端和 v3.1 的 ai-service 无论哪种组合都能工作。后端从它的轮询得知投递员在线（`GET /api/push/config` 的 `courier`），没有投递员时设置页会告诉管理员。v3.1 的 ai-service 从旧后端得到 404 时，会停 60 秒。
- **主机分开部署时**（见 [deployment.md](deployment.md) 第 12 节），任务走已有的、带内部令牌的后端与 AI 之间的链路：里面是加密后的正文和签名后的请求头，没有密钥。

## 6. 前端

不用框架；原生 DOM。共享状态是一个带类型的对象（`src/state/store.ts`）。每次渲染都根据状态重建当前页面；答题页还有几个小的「刷新器」，不用整页重画就能更新答题卡和进度。

### 外壳、路由和页面

```mermaid
flowchart LR
    SI["登录 /<br/>设置新密码 /<br/>设置用户名<br/>（没有外壳）"] --> H
    subgraph shell["外壳：窄页头、账户标签、带下拉菜单的菜单按钮"]
        H["主页（仪表盘）<br/>#/"]
        ST["考试&练习<br/>#/study"]
        B["题库管理<br/>#/banks"]
        R["学习记录<br/>#/records"]
        US["用户管理<br/>#/users"]
        LG["系统日志<br/>#/logs"]
        AI["AI 对话<br/>#/ai"]
        AIS["AI 设置<br/>#/ai-settings"]
        S["设置<br/>#/settings"]
        P["个人资料<br/>#/profile"]
        AB["关于 Xexam<br/>#/about"]
        D["记录详情<br/>#/records/{id}"]
        W["错题本<br/>#/records/wrong"]
        RS["成绩<br/>#/result"]
    end
    Q["答题页 #/quiz：考试或练习<br/>（全屏，没有外壳）"]
    R --> D
    R --> W
    H -->|"再练一组 / 练错题 / 继续作答"| Q
    ST -->|"开始考试 / 开始练习 / 继续作答"| Q
    Q -->|"交卷 / 完成练习"| RS
    RS -->|"错题 / 新题 / 同样的题"| Q
    D -->|"错题 / 同样的题"| Q
    W -->|"练习"| Q
```

- **登录**（`src/pages/auth.ts`）：启动时程序先请求 `GET /api/auth/state`。没有人登录 → 登录页；账户需要设置新密码 → **设置新密码** 页（*v2.6*：`needsName` 时是 **设置用户名和新密码**，用户名输入框在最前面）；*(v2.6)* 只缺用户名的账户 → 小小的 **设置用户名** 页（`POST /api/auth/name`）。由 `src/domain/user-name.ts` 里的 `setupView()` 选择页面，原来检查 `mustChangePassword` 的地方都改为检查 `setupRequired()`。这些页面都替换整个程序（没有外壳，没有路由）。*(v2.6)* 登录表单要求填 **邮箱**，除了 `admin` 以外，不像邮箱地址的输入在发出请求之前就被拒绝（`signInNameOk()`）；服务器本身接受任何登录名。只要还有管理员在用默认密码，登录页的提示里就会写出那个账户。每次切换页面和标签页重新可见时，程序都会再问一次，所以在别处结束的会话，下一次点击就会显示登录页；权限或题库印记变了，也不用退出登录就会生效。*（v3.8）* 窗口得到焦点时、网络恢复时，以及主页、考试&练习或答题页显示在屏幕上时每 20 秒，它也会问一次（`src/state/poll.ts`；20 分钟没有任何操作时，改为每分钟只问一次，不再上报答题页的计时，12 小时后停下；下一次操作时马上再问）。
- **路由**（`src/router.ts`）：hash 路由，所以服务端不需要回退规则，刷新也停在同一页。`src/state/actions.ts` 里的 `navigate(route)` 切换路由。以任何方式离开答题页都会保存答案。没有考试或练习时打开 `#/quiz` 回到主页（或继续暂存的那一场）；没有成绩时打开 `#/result` 去学习记录。管理员以外的人打开 `#/users` 回到主页；没有可管理题库权限的人打开 `#/banks`，以及管理员以外的人打开 `#/logs` 和 `#/ai-settings`，会显示 **没有权限** 页面（`src/pages/forbidden.ts`），带 **返回主页**。`#/ai` 先等第一次 AI 状态的回答，然后显示 AI 对话（完整的，或者对还有对话或记忆的用户显示只读的）、一个说明没有数据的用户为什么不能使用 AI 对话的页面（被暂停、AI+ 功能关闭，或没有被授予）、AI 服务连不上时的「不可用」页面，或者 **没有权限**。`#/ai/<id>` 是那个对话，`#/ai/new` 是还没发送的新对话：地址跟随打开着的对话，所以刷新（或一个链接）会打开同一个。 *(v2.5)* `#/` 是仪表盘，`#/study` 是考试设置（v2.4 及以前的主页）；*(v2.6)* `#/profile` 是个人资料页；未知路径仍然去 `#/`，标志、退出登录和 **返回主页** 都回到仪表盘。
- **外壳**（`src/components/shell.ts`）：除了答题页和登录页，每个页面都有一个窄页头：左上角是 Xexam 标志（链接到主页），右上角是账户标签和三条横线的菜单按钮（*v2.6*：它们左边是切换风格的 **Aa** 按钮 `handButton()` 和太阳 / 月亮；账户标签显示的是显示名，`shownName()`）。*（v3.9）* 宽度从 1000 px（高度从 501 px）起，标志旁边有常用页面的链接（`topNav()`；放不下时，`fitBar()` 先让它们靠拢，再省略主页，然后才轮到别的部分）；从 601 px 起页头是 `sticky` 的，AI 对话锁住整页滚动时除外。菜单依次列出 **主页**、**考试&练习**、**题库管理**（管理员和可管理题库的用户）、**学习记录**、**错题本**（v3.9）、**AI 对话**（能使用 AI 或还有 AI 数据的人，在 AI 服务有回应时）、**用户管理**、**AI 设置** 和 **系统日志**（管理员）、**设置**，分隔线下面是版本那一项（例如 **Xexam v0.7.5**，打开关于页面），最下面是谁登录着（带 **管理员** 或 **可管理题库**，以及 **AI+** 徽章；*v2.6*：整行是指向 **个人资料** 的链接，打开个人资料时带 `aria-current`）和 **退出登录**。当前页面的那一项高亮显示；记录详情和成绩都算学习记录。选好一项、点菜单外面或按 Esc，菜单就会关上；在任何屏幕宽度上都一样。页面内容居中，最宽 1120 px，从 v3.9 起每个页面都是（`--page-narrow` 现在是同样的宽度）；只有答题页从 1600 px 起会更宽。
- **页脚**（v1.0，`src/components/github-line.ts`、`src/domain/github-links.ts`，样式在 `shell.css`）：每个页面末尾都有一个小的居中页脚。在免责声明那一行下面显示 **GitHub | Xexam \<版本\>**：两个链接分别指向仓库和它的发布页（新标签页打开），版本是 `/api/info` 里正在运行的 `CODE_VERSION`，从不是写在代码里的数字。在带有固定底栏的页面（练习、考试、主页的开始栏）上，页脚位于内容之下，所以底栏不会盖住它；在 AI 对话的全高屏幕上，它位于对话列表的底部，从不出现在某次对话里面。旧的左对齐版本行已经去掉。
- **手机优先布局**（v1.0）：只有一个媒体查询 `PHONE`（`max-width: 600px`，或高度为 500 px 及以下的横屏手机），在 `src/utils/media.ts` 里定义一次，导出为 `PHONE_MQ`，并在每个样式表里原样重复。在它之下，页头在向下滚动时隐藏、向上滚动时出现；每个控件都是图标，触摸区域 44 px，并且按住显示文字提示（`src/components/icon-button.ts`、`src/domain/hold-tip.ts`），内容占满空间。脚本把焦点放到标题或其他非交互元素上时不画焦点框；真正的控件保留焦点框。
- **页面**（`src/pages/`）：`home`（仪表盘，v2.5）、`study`（开始或继续考试或练习）、`banks`（导入、更新、查看和删除题库，格式说明）、`users`（账户、角色、题库权限、AI+、锁定）、`logs`（系统日志）、`ai`（AI 对话和记忆）、`ai-settings`（管理员）、`records`（带筛选和编号分页的记录列表、记录详情、错题本；从 v2.7 起还是管理员只读查看别的用户记录的页面，用同一份页面代码的参数，自己的状态放在 `src/state/user-records.ts` 里）、`settings`、`profile`（v2.6）、`about`、`quiz`、`result`、`auth`、`forbidden`。页面之间从不互相 import；它们调用 `src/state/actions.ts` 里的函数。页面自己的界面状态（筛选条件、打开着的上传预览）放在页面模块里。成绩页和记录详情共用的回顾卡片在 `src/components/review.ts` 里；错题本从 v3.9 起有自己的可展开的行（`src/components/notebook-list.ts`）。
- **主页仪表盘**（v2.5、v2.6；`src/pages/dashboard.ts`、`src/styles/dashboard.css`、`src/api/dashboard.ts`、`src/state/dashboard.ts`、`src/domain/dash.ts`，文字 `dash.*`）：一栏里依次是问候（`greetName()`：显示名；v3.9：一行字写着今天的题数、连续的天数和上次学习的时间，`src/domain/week.ts` 里的 `weekOf()`）、学习日历（v3.9，见下）、没做完的会话的卡片（`study.ts` 导出的 `resumeCards()`）、页面入口（**考试&练习**，然后是 **学习记录**、**错题本**、`navAllowed('ai')` 时的 **AI 对话**、`navAllowed('banks')` 时的 **题库管理**、**设置**、**个人资料**；`data-n` 让样式表把它们排成每行三个，手机上有四个时排成两行两个；入口是链接，所以也能在新标签页打开）、**学习排行**、**最常错的题**，最后是 **AI 学习状态评估** 卡片。两块板的数据来自每次访问时发出的一个只读请求 `GET /api/dashboard`（`ensureDashboard()`；刷新期间先显示上一次的结果，不轮询，退出登录时缓存清空）。出错时错误显示在它自己的面板里，带 **重试**。宽度 700 px 及以上时（v3.9 之前是 900 px），页面是最宽 1080 px 的两栏网格：除了并排的两块板，其他都横跨两栏。
  - **学习日历**（v3.9）：由服务器统计（`study_days`），和学习记录一起发来（`GET /api/records` 的 `days`），所以没有新的请求；`src/domain/week.ts` 里的 `daysOf()` 把它们交给问候、日历和方格图，并略去一道题都没答的日子。“今天”是服务器的日期（`src/state/server-clock.ts` 里的 `serverNow()`，来自 `GET /api/auth/state` 的 `now`），因为学习记录写的是服务器的时间；只有日历旁边的图跟随设备的时钟。一直开着的页面在日期变化时重画；带小画的主页在该换另一个时段的图时也会重画（`src/state/day-watch.ts`）。两种风格放在同一个固定高度的框里（`.days-box`，`styles/contrib.css`），所以记录读到时、按 **Aa** 时什么都不会移动：普通文字时是方格图（`src/components/contrib-graph.ts`，每天一格，只占一个 Tab 停留点，用方向键移动），手写风格时是四周的日历（`src/art/days.ts`）。
  - **马上开始**（v3.9，`src/components/quick-start.ts`），只在没有未做完的会话时显示：**再练一组** 从上次的工作表里抽和上次想要的一样多的题（`src/state/last-choice.ts` 里的 `lastRoundScope()`），**练错题** 从错题本里抽十道（`src/domain/weak-pick.ts` 里的 `pickWeak()`：先是再答对一次就能移出的，再是错得最多的）。
  - **学习排行**（`src/components/rank-board.ts`）：SVG 里一条上升的折线（`aria-hidden`），第 1 名在右上角；还没有选中名次时，板下面的框写着查看者排第几、离前一名还差多少（v3.9，`ownLines()`）；每个名次都是叠在对应点上的真正的 `<button>`（至少 44 px），悬停、可见的焦点或轻点都会在板下面显示那一行。
  - **最常错的题**（`src/components/chalk-board.ts`）：最多五个名次排在一条抛物线上，从左到右依次是 4、2、1、3、5（`PODIUM_ORDER`），画在按实际宽度重画的板上（`ResizeObserver`），用带种子的草图笔画（`src/domain/sketch.ts`，所以重画时线条不变）。`wrongRows()` 用已加载的题库解析服务器给的 id，用默认题目语言，带正确答案；解析不了的 id 跳过，板就相应变小。*（v3.5）* 板上一次只显示一个题库：没有选别的题库时，`boardBank()` 用 `wrongTop.banks` 的第一个（最近练习的）；选择只在内存里，另一个题库变成最近练习的时就失效。卡片标题行里的小框和它的菜单在 `src/components/bank-picker.ts`（返回操作的一层，`dashBank`）。选题库只替换这张卡片，页面高度和滚动位置都不变：用鼠标时，所有题库里没显示的题都占着位置（最多 320 px，更长的题在里面滚动），没有错题的题库下面垫着一块看不见的板；触摸屏上，卡片保持打开题目时的高度。还没有选中时，显示错得最多的那道题（v3.9）。悬停或键盘聚焦换成别的题，轻点会固定它，**Esc** 取消固定；详情区域是 `aria-live="polite"`。题库没到之前板上显示骨架。
  - **AI 学习状态评估卡片**（`src/state/dash-assess.ts`，规则在 `src/domain/dash-assess.ts`）：每次访问读一次 `GET /api/ai/assess/latest`，不用浏览器存储。`capsuleAction()` 决定按钮（**生成评估** / **更新评估**，或者一个原因：正在生成、今天已用完、记录不足 3 条；没有可用的 AI+ 功能或 `perDay` 为 0 时没有按钮），`capsuleVisible()` 在既没有文字也没有按钮时隐藏卡片。**生成评估** 用 `src/domain/sse.ts` 的事件解析器把 `POST /api/ai/assess/ask` 流式写进卡片；出错时保留旧文字，完成后再读一次保存的副本。每次进入主页时卡片都是折叠的（标题按钮上的 `aria-expanded`），开始生成时自己展开。用户离开主页后生成仍会继续（服务器会保存）。v2.5 的评估窗口（`openAiAssess`）已经去掉。
- **考试&练习**（`src/pages/study.ts`；v2.4 及以前是主页，元素 id 和 `home.*` 文字不变）：账户里每一场没交卷的考试或没做完的练习，都是最上面的一条紧凑横幅（练习显示 **没做完的练习**；从 v3.8 起写着 **已存到你的账号，在任何设备上都能接着做**，上次是在另一台设备上做的，还会写出那台设备；题库 · 已答或已核对 · 用时），带 **继续作答** 和 **放弃**。通常只有一条；两台设备在离线时各开始了一场，就会有两条。**开始考试或练习** 面板右上角有两个小按钮选择从哪里出题：**全部** 和 **错题本**，各带题数（v3.9：什么都没勾选时，**错题本** 会勾上每个含有错题的工作表）。**考哪些题库和工作表** 标题的右边是 **全选** 和 **取消选择**。每个题库是一张卡片，里面的工作表是紧凑的行，用那一行上的箭头展开或收起。*（v3.8）* **和上次一样** 会勾选最新一条记录出题的范围（`src/domain/last-scope.ts`；v3.9：先看这个浏览器记下的范围，没有时看记录里写的）；从 v3.9 起，什么都没勾选时它是开始栏的主按钮。一场最多 10,000 道题（`MAX_QUIZ`）。面板在屏幕上时固定在屏幕底部的那一栏有三行：范围说明，三个选项 **题数**、**打乱顺序** 和 **设置考试时间**（v3.9：带 `src/domain/limit-suggest.ts` 给出的建议），以及一样宽的 **开始考试** 和 **开始练习**；什么都没勾选时，只有这两个按钮和 **和上次一样**。侧边的 **最近一次成绩** 卡片显示最新的一条记录（不论哪一种），带它的标签。还没有被分配任何题库的普通用户，看到的是一句请他联系管理员的说明（可管理题库的用户会看到去题库管理的链接）。题库里没有可用的题时（所有题都已下架，例如因为来自旧的 Excel 格式），管理员和可管理题库的用户看到一句带题库管理链接的说明，其他用户看到一句请他联系管理员的说明。
- **题库管理**（`src/pages/banks.ts`）：管理员看到 **所有题库**，每个都写着 **上传者 <名字>**；可管理题库的用户只看到 **你的题库**（他导入的题库），也只能更新或删除这些。**导入 Excel** 的标题旁边是两个小胶囊按钮 **新建题库** / **更新已有题库**，下面是一行提示，带一个展开 **Excel 格式说明** 的链接，再下面是一行选文件（**导入 Excel 文件**，或者把文件拖到面板的任意位置）。预览先用小标签显示各项数量（为 0 的不显示），然后是说明和提醒（中文或日文答案和英文答案不一致的六列格式的行），接着是确认和取消按钮，最后每个工作表一行，读不出来的行收在它下面。**导入记录** 显示这个用户管理的题库最近的 8 次导入。
- **用户管理**（`src/pages/users.ts`，只有管理员）：*(v2.6)* 在客户端分页，每页 10 行，`PHONE` 下 5 行（`src/domain/users-sort.ts` 里的 `pageUsers()`：先在所有用户里搜索和排序，再取一页；搜索或排序会回到第 1 页），分页器和 AI 设置的表格相同（*v2.7*：共用的 `src/components/pager.ts`，总是显示；同一个组件也用于 AI 设置的表格，以及学习记录，`PHONE` 下 10 行，其他 20 行）；*(v2.7)* 铅笔前面的书本图标打开 `#/users/<id>/records` 和 `#/users/<id>/records/<record>`，它们读 `GET /api/users/records` 和 `GET /api/users/record`，放进单独的状态，从不放进管理员自己的记录里；每行显示登录名，下面第二行用浅色显示显示名。**添加用户** 和 **编辑** 的登录名输入框要求新填或修改的登录名是邮箱格式（`looksLikeEmail()`）。每个账户一行，显示角色、状态、登录状态、学习记录条数、普通用户还有 **AI+ 功能** 开关（`.mini-switch`，不用确认），用户被暂停时，开关旁边有一个 **已暂停** 标签。只有 `/api/users*` 的回答中 `aiAvailable` 为真时，才画出 AI+ 功能这一行和 **添加用户** 的表单框，否则页面说明下面有一句短说明写明为什么隐藏；服务器在这种情况下会拒绝这个修改（409 `ai.serviceOff`），页面是旧的时就把这个拒绝显示成提示，并重新读取列表。*(v2.8)* 题库权限不再是整行宽的一行，而是学习记录书本图标后面的 `database` 图标按钮 `#us-banks-<id>`（`bankIcon()`）：它的提示和无障碍名称（`users.act.banksTip`）带着摘要（**题库：全部，包括以后导入的**，否则是所选的题库或还一个都没有，带或不带以后导入的，可管理题库的用户还有自己上传的），视觉上隐藏的 `#us-access-<id>` 里是同样的摘要，点击打开题库清单（确认按钮 **保存**，`users.edit.save`）；管理员看到的是灰色图标，带 `users.tip.adminBanks`；规则在 `src/state/bank-access.ts` 里。这个对话框和 **添加用户** 里的题库清单上方有一行工具（**管理题库**、**全选**、**全部不选**），列表的第一项是 **包括以后导入的题库**；说明都是提示框（`src/components/tooltip.ts`，鼠标悬停和键盘聚焦时显示，鼠标点击时从不显示），每个选项都有一个小图标（`src/components/mini-icons.ts`）。**全选** 和 **全部不选** 只改变题库；**保存** 只发送改变了的内容。这一行的操作有学习记录书本图标、数据库图标、**编辑**、**重置密码**、**停用** / **启用**、**解锁**（用户的登录被锁定时，或锁定过后剩余次数比开始时少时显示）和删除。窗口重新可见时，以及页面可见期间每 30 秒，都会重新读取列表，除非有表单或对话框开着。
- **系统日志**（`src/pages/logs.ts`，只有管理员）：页面打开、可见并且没有暂停时，每 2 秒读取一次 `GET /api/logs`，同一时间只发一个请求，最多也保留同样的 2000 行（`src/domain/logs.ts`）；从 v3.8 起只画出最新的 300 行匹配的日志，**显示更早的日志** 每次多显示 300 行，计数和搜索仍然覆盖全部。标签页写在地址里（`#/logs` = 活动记录，`#/logs?tab=service` = 服务日志）。读取失败后，每次等待更久：4、8 秒，然后 10 秒；10 秒后还没完成的读取会被中止，算作失败（`src/api/logs.ts` 里的 `LOG_READ_TIMEOUT_MS`）。新的行加在最下面；列表滚到底时会跟着新行走，往上滚就停止跟随，并显示 **跳到最新**。**暂停** / **继续**、级别筛选（**全部** / **警告** / **错误**）和搜索只改变显示的内容。有行被丢掉的地方会标出来。*(v2.6)* **活动记录** 标签页（`src/components/activity-log.ts`）在客户端分页，每页 20 条（`src/domain/activity.ts` 里的 `activityPage()`），分页器相同；最后一页提供 **加载更早的记录**（服务器端按键集分页），10 秒一次的刷新只在显示第 1 页时重新读取最新的条目，所以后面的页不会在读者眼前移动。
- **练习**（`kind = practice` 的答题页，规则在 `src/domain/practice.ts`；AI+ 控件见下文）：每道题的操作栏里始终有 **核对答案** 和 **下一题** 两个分开的按钮，位置固定（v1.0；两者互不替代）。选了任何选项后 **核对答案** 才可用，核对之后变灰；只有这个按钮会核对，单选题也一样，在那之前可以改选（从 v1.1 起）。**下一题** 总是可用，在最后一题时它在同一位置变成 **完成练习**。核对过的题会被锁定，显示答对或答错、标好的选项、正确答案、解析和记忆口诀。永远不会自动跳到下一题。**完成练习** 只在还有题没核对时才会先问；没核对的题算未作答（计入成绩；从 v3.8 起不再进错题本）。结果以 `"kind": "practice"` 提交；成绩页写着 **练习成绩**，再来一次时开始的也是练习。*（v3.9）* 做完的练习里从没核对过的题，页面标成 **没核对**（`src/domain/exam-timer.ts` 里的 `markUnchecked()`）；发送和保存的内容和以前一样。
- **在题目之间移动**（v3.9，`src/pages/quiz.ts`）：进度线每道题一小段（最多 120 段，再多就是一条普通的进度条），颜色和答题卡上那道题的小方块相同。在触摸屏上、`BAR_MQ` 范围内，题目卡片跟着手指左右滑动（`src/components/quiz-swipe.ts`）：只认明显横向、并且不是从屏幕边缘开始的移动，页面放大时不认（`html[data-zoomed]`），滑动从不会交卷。答错时的爪痕持续 1.9 秒（`src/components/answer-fx.ts` 里的 `CLAW_MS`）。
- **看到成绩之后**（v3.9，`src/domain/next-set.ts`）：`scoreSay()` 选分数旁边的那句话，`nextSet()` 选 **换一组新题** 的题：题数和当初想要的一样，范围不变（`src/domain/choice.ts`；它从一组题开始时一直带到成绩，再带进下一组），先出从没答过的，刚问过的只用来补足题数；考试从不跨题库抽题。`startExam()` 去掉已经不在题库里的题，一道都不剩时什么都不开始。`src/domain/weak-pick.ts` 里的 `outNow()` 数出这次保存刚让几道题移出了错题本。
- **随机抽题**：`src/domain/grading.ts` 里的 `pickQuestions()`。**题数** 小于范围时，从整个范围里随机抽题，每道题的机会相同。**打乱顺序** 只决定之后按随机顺序还是按题库顺序出题。
- **题目语言**（`src/components/lang-switch.ts`）：答题页、练习页以及每张答案与解析的卡片都有同一个切换按钮，不管界面是什么语言，总是写着 **English** / **中文** / **日本語**，每个按钮带自己的 `lang` 属性。题目没有的语言仍然可以点，会用一条提示说明原因。每张卡片从题目语言设置开始，只切换它自己。*(v2.6)* 答题页把想要的语言保存在 `Session.lang` 里，会话开始时（`startSession()`，每个入口都是）从默认题目语言设置，并随会话一起保存；它的切换按钮（`setSessionLang()`）从不写入设置。六列格式的题显示每种语言自己的解析；某种语言没有时，显示另一种语言的（依次是中文、日语、英语）。
- **两种风格**（v2.6、v3.9；`src/components/hand-mode.ts`、`src/art/`、`src/components/doodle.ts`）：`html[data-hand]` 把选定页面部分的字体换成 `Xexam Hand`，它是 Xiaolai 字体（SIL OFL 1.1）的子集，带 `font-display: swap`。*（v3.5）* 它按 `unicode-range` 分成 `src/assets/fonts/` 里的四个文件：`xiaolai-hand-latin.woff2`（14 KB，拉丁字母和标点）、`-kana`（23 KB，假名）、`-ui`（195 KB，界面文字用到的汉字）和 `-han`（911 KB，其余汉字）；浏览器只取页面显示到的部分。这四个文件和它们的规则 `src/styles/hand-font.css` 由 `tools/fonts/subset_hand_font.py` 生成（[development.md](development.md) 第 9.3 节）。英文文字用字体族 `Xexam Hand Latin`：同样的文件，但去掉了省略号，它在这个字体里是全角的。*（v3.9）* 弯引号和间隔号在两个字体族里都取自普通字体，拉丁字母按 93 % 显示（`size-adjust`），这样两种风格在同一个词处换行。只给读屏软件看的文字（`.sr-only`）从不使用这个字体，所以隐藏的文字不会让浏览器去取大文件。每个样式表自己限定范围（`dashboard.css`、`home.css`、`records.css`、`review.css`、`quiz.css`、`ai.css`，品牌和标记在 `main.css`），并指定保持普通字体的部分（题库名、题库列表、主页上的题目）；从 v3.9 起，`main.css` 还让所有页面和对话框的标题都用手写字体（`--hand`）。每个页面加一次的 SVG 滤镜让线条图标和红色标记（`src/utils/dom.ts` 里的 `svgMark()`：答对是蜡笔圆圈，答错是毛笔叉）看起来像手画的。`doodle.ts` 用 `src/domain/sketch.ts` 的带种子笔画画出尺子和铅笔，以及 AI 对话的欢迎草图（`aria-hidden`，只在这种风格下由样式表显示）；在触屏上，输入框有焦点时草图会淡出（`html.ai-typing`，由 `focusin` / `focusout` 延迟 350 ms 设置，所以重画时不会闪一下）。从 v3.9 起，这个选择是账户的设置 `handMode`（默认开启；以前每个浏览器各存各的），用 **Aa** 按钮或 设置 › **文字** 切换。因切换而重画的页面停在原来的位置，页面里可以滚动的框也一样（`src/utils/in-place.ts` 里的 `inPlace()`）。
  - **小画**（v3.9）：手写风格时，`src/art/index.ts` 里的 `art()` 返回这些图，否则返回空对象；所以页面只管去要一张图，要不到就不画（可以要哪些图列在 `src/art/types.ts` 里）。它们是一个单独的脚本文件：只在手写风格下，`installArt()` 在读取启动数据的同时取它，第一个页面会等它，最多 1 秒（`awaitArt()`）；它到之前，页面用普通的图标。文件来得更晚时，页面会重画一次；读取不到时，下一个页面或下一次按 **Aa** 会再去取。图都是代码生成的 SVG 路径，不用图片文件，也不用库；带 `aria-hidden`，通过 `ink.css` 的变量在白底上是黑墨线，在黑底上是浅色墨线。小画从不自己占地方：它要么放在同样大小的东西的位置上，要么由 `room.ts` 里的 `placeFree()` 放到没有文字、按钮和图片的地方，没有这样的地方时就隐藏。每次画出来都一样的图，在页面显示之后马上画一次，以后都是复制（`kept.ts`），因为每次变化页面都会重建。设备要求减少动态效果时，它们静止不动。
  - **不用手写风格时**，同样的板和圆圈用平直的线和实心的点（`src/domain/sketch.ts` 里的 `setHandDrawn()`、`styles/plain-lines.css`）。
- **关于页面**（`src/pages/about.ts`，`#/about`）：版本和服务器的 CPU 架构（来自 `/api/info`）、许可证（MIT）、*(v2.6)* 手写字体的署名和它的许可证文本链接（`/fonts/Xiaolai-OFL.txt`，来自 `frontend/public/fonts/`），以及 **更新内容**：界面语言那一份更新日志（`docs/en/changelog.md`、`docs/zh-CN/changelog.md` 或 `docs/ja/changelog.md`）。最新的版本是展开的，更早的折叠在 **更早的版本** 下面，服务器正在运行的那个版本的条目标着 **当前版本**。更新日志不在运行时读取：`frontend/vite.config.ts` 里的 `xexam-changelog` 插件在构建前端时读取三份更新日志，用 `src/domain/changelog.ts` 解析其中 `### vX.Y — 日期` 形式的条目，并以每种语言一个模块的形式提供（`virtual:changelog/en`、`/zh`、`/ja`；v3.5 之前三种语言在一个文件里）。页面只在打开时才加载界面语言的那个文件；加载失败时显示错误文字，重新打开页面会再试一次。它显示段落、带一层嵌套的 `- ` 列表、`**粗体**`（里面可以有代码或链接）和 `` `代码` ``；指向仓库里文件的链接显示成普通文字。
- **设置**（`src/state/preferences.ts`）：应用主题（`<html data-theme>`）、语言（`<html lang>`），从 v3.9 起还有风格（`<html data-hand>`）。修改马上生效，然后用 `POST /api/settings` 保存；修改一个接一个地保存，某一个保存失败时只恢复那一个，并显示提示。*(v2.6)* 设置页有 **外观**、**语言**（界面语言和 **题目默认语言**，`questionLang`）、**文字**（普通或手写）、**答题** 和 **恢复默认设置**；账户部分移到了 **个人资料**（`src/pages/profile.ts`：登录名和角色，带深色 AI+ 徽章的原因那一行；显示名，通过 `POST /api/auth/name` 就地保存；以及折叠起来的修改密码）。AI 对话的自由模式从 v1.1 起是 AI 设置 › **AI+ 用户** 里的一个开关（从 v3.6 起也用于普通用户）。在触屏上，点一下深色的 AI+ 徽章会显示它的原因；点别处或按 Esc 关闭。
- **AI 状态**（`src/state/ai.ts`）：`loading`、`unavailable`，或者带 `GET /api/ai/status` 回答（包括 `suspended` 和 `freeMode`）的 `ready`。登录后读取，会话检查期间最多每 60 秒读一次，管理员修改 AI 之后马上读取；失败（网络、502、503、不是 JSON）只表示 `unavailable`，不显示错误页。*（v3.8）* 一次读取失败不会让 AI 消失：5 秒后重试，第二次也失败才算；不可用期间页面会自己再读（30 秒后，之后每次加倍，最长 5 分钟；网络恢复或人回来时马上读）。它决定菜单项、徽章和 AI 对话的模式。徽章本身是一个纯函数，`src/domain/badge-state.ts` 里的 `badgeState()`（没有 / 深色，原因是已暂停或不可用 / 亮色），页头、用户管理和 AI 设置都用它。
- **AI 对话**（`src/pages/ai.ts`）：和系统日志页一样在原地重画自己；输入框元素在重画时保留，所以输入的文字和光标都不会丢。`src/api/client.ts` 里的 `postStream()` 用 `fetch` 发送 `POST /api/ai/send` 或 `/retry`（总是带 `lang`，即设置里的语言），把响应体交给 `src/domain/sse.ts` 的事件解析器；`src/domain/ai-chat.ts` 的 reducer 处理 `start` / `thinking` / `delta` / `done` / `stopped` / `error`（`thinking` 在第一段文字出现之前显示「正在思考…」）。用户的自由模式开启期间，标题旁边有一个绿色的 **自由模式** 标签；AI 对话里没有开关，也没有模式分隔线（开关在 AI 设置 › **AI+ 用户** 里用户的那一行，`src/pages/ai-settings/users.ts`）。`chatNames()` 决定回答上方那一行写什么（什么都不写、模型，或连接和模型），`mayChooseModel()` 决定有没有模型和强度按钮；有 `calls.chatExempt` 时，`chatCallBlock()` 不套用上限（v3.6）。没有某个对话的访问权限、但还有对话或记忆的用户，看到的是只读的 AI 对话，原因文字和深色徽章的相同。消息框是可以用键盘聚焦的区域；点 **重试** 会把焦点放回输入框。读取出错之后、标签页重新可见时，以及页面打开时正好有回答在生成时，它每 2 秒读取一次对话，直到回答结束。回答由 `src/domain/ai-markdown.ts` 和 `src/components/ai-render.ts` 只用文本节点渲染，从不用 `innerHTML`（从 v3.8 起也支持表格、引用和嵌套列表）。*（v3.9）* 空的对话最多给出三个可以问的问题（`src/components/chat-starters.ts`）；点一下只会填进输入框。*（v3.8）* 消息框里的文字按对话分别保留（`src/domain/ai-drafts.ts`）；人回来时，对话列表会重新读取，打开着的对话有变化时也会重新读取，所以在另一台设备上继续过的对话也是最新的。
- **AI 设置**（`src/pages/ai-settings.ts`）：它总是能打开，它从 `GET /api/auth/state` 读取 `aiService`；ai-service 没有连上时，显示一个写明原因的状态面板（`serviceCause()`，每 10 秒重新检查一次），而不是设置。连上之后（v1.0）它仍是一个页面，状态行下面有四个分类标签：**AI+ 功能**（AI+ 开关、测试和启用、连接和模型；看起来不是对话用的模型排在最后并带标记，从不隐藏）、**AI+ 用户**（带 **暂停** / **恢复**、不用确认的用户列表，以及只读的查看对话框，管理员在其中只能 **删除**）、**AI 用量**（带 CSS 条形的用量表格，以及对话视图）和 **AI 安全**（对话保留、每用户请求上限、回答和记忆的字数，以及服务器保护上限）。标签记在地址里（`#/ai-settings?tab=…`），所以刷新后仍在这个标签。为 v1.1 计划了第五个标签，用于 AI 生成题库，v1.0 不显示。状态行有连接、模型、测试和 AI+ 功能四个小标签；全新安装时，连接标签写着 **未设置连接**（没有密钥的出厂 OpenAI 兼容地址不算已保存的连接，只保存保留天数也不会让它变成已保存的连接）。测试并开启一节显示 AI+ 功能是否开启；在它开启时保存连接或模型，会先询问，然后对所有人关闭它（测试通过也不会重新开启它）。窄于 900 px 时，用户表的两个 token 列隐藏，窄于 560 px 时每个用户是一张小卡片。它的表单规则（每种服务商的字段、和 AI 服务一致的重新输入密钥和请求头冲突检查、修改检测）是 `src/domain/ai-settings.ts` 里的纯函数。
- **AI+ 学习控件**（v0.9，v1.0 起改为面板：`src/components/ai-plus-controls.ts`、`ai-panel.ts`、`ai-summary.ts`；规则在 `src/domain/ai-plus.ts`、`ai-study.ts`、`ai-run.ts`、`ai-spec.ts`、`ai-panel.ts`）：一个组件构建每个页面上的每个控件，所以每个页面显示、变灰、说明和打开它们的方式都一样。`aiPlusView()`（建立在徽章状态之上）决定：没有 AI+ 功能时**什么都不构建**，页面和 v0.8 完全一样；有 AI+ 功能但现在 AI 用不了（已暂停、AI 关闭或 ai-service 连不上，或者状态还在读取）时，控件变灰，带**无法使用**标签（英语是 **Unavailable**，日语是 **使用不可**），原因显示在提示里，触屏上轻点则显示在一条提示消息里；控件也可以因自己的原因变灰而不带这个标签（没有逐题详情的记录、没有答错的记录、没有保存成功的考试成绩）。位置（v1.0）：练习页的操作栏里有 **AI 提示** 和 **AI 解析** 按钮，它们在题目卡片正下方打开一个 **AI+ 面板**（页面打开时是收起的；箭头按钮展开和收起它；面板里是回答，带有它自己的底栏：复制、重新生成、停止）；成绩页和记录详情页的每张卡片都在答案行下面有自己的 AI+ 栏（**AI 解析**，作为卡片自己的按钮）；学习记录（每条有错题的记录，**AI 总结** 在垃圾桶按钮旁边）和考试&练习（最新记录的 **AI 总结**）。v0.9 的灯泡和书本图标以及弹出框已经去掉。考试页在考试进行时没有任何控件。面板和总结窗口里的任何操作都不会离开页面：练习或考试从来不会被带去 AI 对话（回答保存在那里，面板显示 **AI 对话已记录**，并附带一个提示，说出对话的名字）。总结在一个带 **重新生成** 的大模态对话框里打开。打开时马上显示已保存的回答（从 `GET /api/ai/study/saved` 读取），只有什么都没保存时才发起提问；失败、被停止或被扣下的重新生成会在一条说明下保留上一个好回答。引擎（`ai-run.ts`）从不把一次生成绑在某个窗口上（关闭不会停止它；**停止**只停止那一个对话），会重新读取用户可能已经删除的已保存回答（已删除的对话不会被当作已保存），丢了流时每 2 秒轮询一次，应用忙时的流程，并用 `studyErrorText` 把错误变成文字（Nginx 自己的 429 说请等一下，配置的上限会显示出来）。第一段文字出来之前，面板不论展开还是收起都写着 **正在思考…**（`waitText()`），手写风格时旁边有一支写字的铅笔（v3.9，`src/components/writing-pencil.ts`；AI 对话、总结窗口和启动画面也有）。*（v3.9）* 练习的题还没核对时，它的解析先显示一条说明，而不是发出请求（`ai-panel.ts` 里的 `isCovered()`），每次练习只有一次。回复使用设置里的语言。纯逻辑部分有单元测试；DOM 部分由截图工具和关卡的浏览器巡检覆盖。

### 界面语言

- **界面文字目录**（`src/i18n/catalog/<区域>.ts`）：每个区域一个文件（`common`、`home`、`banks`、`records`、`settings`、`quiz`、`result`、`about`、`auth`、`users`、`logs`、`ai`，以及从 v0.9 起的 `aiplus`）。每个文件里都有同样的键，分别是英语、中文和日语。TypeScript 和 `catalog.test.ts` 确保哪种语言都不缺键。代码用 `t('区域.键', 参数)` 取文字，计数用 `tn(键, n)`。选好的语言在所有地方生效，包括答题页和登录页。
- **服务器提示**（`src/i18n/server-messages.ts`）：后端的错误提示保持中文（它们是经过测试的 API 的一部分）。前端把它认识的提示（整句，以及带数值的模式）翻译成英语或日语；中文原样显示，不认识的文字也原样显示。`server-messages.test.ts` 读取后端源码，某条后端提示没有翻译时就会失败。
- **错误**（`src/i18n/errors.ts`）：`errorText(e)` 把任何错误变成当前语言的文字。网络错误和「响应不是 JSON」（常常是 Cloudflare Access 的登录过期了）有自己的提示，请用户刷新页面并重新登录；Nginx 自己的 429（类型 `tooMany`）请用户等几秒，不带那句提示。AI 服务的错误带一个固定的 `code`（`ai.*`、`auth.*`），按这个 code 翻译（键 `ai.err.*`）；其中的数字（`limit`）会填进去。`/api/ai/*` 上不是 JSON 的 5xx 算作 `ai.unavailable`。

### 其他规则

- **判分在浏览器里进行**（规格建议放在服务端；这是有意的偏离，理由见 [migration-plan.md](history/migration-plan.md) 的 Q3）。规则是 `src/domain/grading.ts` 里的纯函数，带单元测试。服务端收到 `{题目 id, 对错}` 和给出的答案，答案只存下来供以后回顾。
- 答完自动跳到下一题（一个设置，默认关闭，只用于考试）：单选题选好之后，或者热点题最后一个没答的小项选好之后，大约 350 ms 后跳到下一题。多选题从不跳，最后一题之后不跳，取消选择时不跳，练习里也不跳。
- HTML 里不用内联样式：CSP 是 `style-src 'self'`。少数需要计算的尺寸（进度条、成绩柱）通过 CSSOM 设置，CSP 允许这样做。
- 构建目标是 `es2020` / `safari15`；iPhone 需要 iOS 15.4 或更新。

### 平台层、设置引导、设备和分类（v3.1）

- **Service worker 和清单**：`public/sw.js` 是不需要构建的纯 JavaScript，只处理 `push`、`notificationclick`、`pushsubscriptionchange` 和安装、激活事件：它显示收到的通知并打开正确的页面。它没有 `fetch` 监听也没有缓存，所以永远不会提供过期的代码或数据。`manifest.webmanifest` 让 Xexam 可以安装。两者都由 Nginx 用各自的响应头提供（见 [deployment.md](deployment.md) 第 4 节）。
- **只有一个模块和浏览器的推送接口打交道**：`state/push.ts` 注册 worker，在每次启动时向服务器打招呼（`POST /api/devices/hello`：时区、是否已安装、权限），在用户点击时订阅，悄悄地重新确认订阅并比较服务器的密钥 id，所以密钥更换后手机会重新订阅。`domain/push-env.ts` 是纯函数（平台、浏览器、iOS 版本、是否已安装、是否安全上下文），决定设备的状态和引导的步骤，所以每种组合都有单元测试。
- **引导**（`components/guide.ts`）是手机和平板主页上的三步卡片（安装、允许通知、测试）；设置里的 **通知** 和 **安装为应用** 两节有同样的状态，某一步做不到时（普通 `http` 地址、16.4 之前的 iOS、iOS 上没安装、权限被阻止、服务器没有密钥）会显示原因并让按钮变灰。在 iOS 上，装好的主屏幕应用有自己的存储和 cookie，所以在那里再登录一次会产生第二台设备。
- **没做完的会话**（v3.8，`state/saved-sync.ts`，纯规则在 `domain/saved-merge.ts`；取代 v3.1 的标记）：每次改动都先写进 `localStorage`，所以离线也能答题，崩溃也不会丢；然后在最后一次改动的 2 秒后发给服务器，最晚在第一次改动的 8 秒后，答题开始、离开、被隐藏或交卷时马上发送。只发改动的部分。请求失败时全部留到下次再试，从不打扰答题。
  - **得知变化**：`GET /api/auth/state` 里的摘要 `saved` 说明另一台设备改过什么；页面这时读取 `GET /api/study/saved`，把两份合起来（同一道题以本地还没发出去的改动为准）。`study` 和 `prefs` 对学习记录和设置起同样的作用（`state/digests.ts`）。
  - **打开着的答题页** 会被盖住：会话在别处继续时（**正在另一台设备上做**，带 **在这里继续**）、在别处做完时（**看成绩**），或在别处被放弃时。人回到一台设备时，直接换成最新的状态，不用问。同一个浏览器的两个窗口也按同样的规则。
  - **限时考试** 时间到了时，交卷之前先问一次服务器，所以闲置的设备不会把正在别处做的考试交上去；得不到回答时照旧交卷。
- **新版本（v3.8，`state/app-update.ts`）**：开着的页面会发现服务器已经升级。只有在人刚回来、而且不会丢任何东西时，它才自己刷新；否则页面上方有一行 **Xexam 有新版本了。**，带刷新按钮，答题时从不出现。
- **设备和时区**：`components/device-list.ts` 在设置和用户管理的对话框里渲染设备；个人资料里有时区选择（`domain/time-zones.ts`）。
- **分类**：`domain/categories.ts` 为题库页、考试&练习的选择区、题库权限对话框和学习记录的题库筛选做分组和排序；题库页上有给管理员用的分类管理。

## 7. 请求流程

### 加载程序

```mermaid
sequenceDiagram
    autonumber
    participant P as 页面（main.ts）
    participant C as api/client.ts
    participant N as Nginx
    participant B as 后端
    P->>P: 用上一个用户缓存的设置（主题、风格、语言）画第一屏
    P->>C: GET /api/auth/state
    C->>N: GET（同源、相对 URL、会话 Cookie）
    N->>B: 转发（Host 原样）
    B-->>P: 谁登录着（或者没有人），各个印记（library、saved、study、prefs）
    alt 没有人登录，或者需要设置新密码
        P->>P: 登录页或设置新密码
    else 已经登录
        P->>C: /api/info、/api/bank、/api/banks、/api/progress、/api/records、/api/settings、/api/study/saved（并行）
        C->>N: GET
        N->>B: 转发
        B->>B: Host 守卫 → 会话 → Viewer → Store（spawn_blocking）→ SQLite
        B-->>C: JSON，只限于这个用户能看到的内容
        C-->>P: 带类型的数据，或一个 ApiError
        P->>P: 以服务器上的设置为准 · 按当前路由渲染页面
    end
```

这些请求只要有一个失败（`/api/study/saved` 除外，它稍后再问），程序就显示一个带刷新按钮和原因（已翻译）的错误页；被 Nginx 的限流拒绝时，这个页面的标题是 **请求太频繁**，并请用户等几秒。之后的任何请求得到 401，都会显示登录页。

**Nginx 的 429。** Nginx 按客户端地址把 `/api/` 限制为每秒 30 个请求，突发 120（见 [security.md](security.md) 第 9 节）。用默认的受信任代理时，这就是访客自己的地址，在自带的隧道后面也一样（[deployment.md](deployment.md) 第 3.5 节）。它的 429 不是 JSON，借此和登录锁定（带 `retryAfter` 的 JSON 429）区分开。`src/api/client.ts` 对这样被拒绝的 GET 或 HEAD 重试，总共三次（有 `Retry-After` 时等它给的时间，最多 10 秒，否则先等 1 秒，再等 2 秒）；其他方法从不重试。仍然被拒绝的请求以类型 `tooMany` 失败。

### 更新题库（上传 → 预览 → 确认）

```mermaid
sequenceDiagram
    autonumber
    actor Y as 你
    participant F as 前端
    participant N as Nginx
    participant B as 后端
    participant D as SQLite
    Y->>F: 选一个 .xlsx 文件和目标（新题库或你管理的题库）
    F->>N: POST /api/upload（原始字节，X-Bank-Target：new 或题库 id）
    N->>B: 转发（Host 原样，超过 80 MB 的在这里得到 413）
    B->>B: 守卫 · 可管理题库权限 · 你能更新这个目标吗 · 检查内容 · 解析 · 和目标题库比对
    B-->>F: 预览 + 一次性确认码，放在你自己的槽位里（不写数据库）
    F-->>Y: 新增 / 更新 / 下架 / 恢复 / 读不出来的行，以及提醒
    Y->>F: 确认（如果会下架题目，会再问一次）
    F->>N: POST /api/import/confirm {token}
    N->>B: 转发
    B->>D: BEGIN IMMEDIATE · 检查所有者 · 写入 · COMMIT（一个事务，只动目标题库）
    B-->>F: 结果 + bankId（页面随后重新读取题库）
```

预览还开着时离开题库管理页面，会取消这次导入（`POST /api/import/cancel`）。

### 考试或练习

用户能看到的所有题库的题目一次性取到浏览器里。你在浏览器里答题；进行中的考试或练习每次改动后都存进 `localStorage`，从 v3.8 起稍后还会发给服务器，所以账户的每台设备都能接着做（第 6 节「没做完的会话」）。交卷（或 **完成练习**）时，页面判分，并发送 `POST /api/attempt`，带每道题的 `{id, correct, answer}`，以及工作表、出题方式、用时、类型，从 v0.9 起还有会话的 `key` 和 `startedAt`。后端在一个事务里略去已经不存在或用户不能看到的题，更新这个用户每道题的统计，保存记录（带题库快照和每道计入的题一行详情），并把这个用户的记录删减到最新的 500 条。然后把这个 key 的没做完的会话标记为已完成，其他设备下次询问时就会知道。它返回学习进度、有题被略去时的 `notCounted`，以及从 v0.9 起作为最后一个键的 `recordId`，即新记录的 id（成绩页用它就这条记录向 AI 提问，不用猜哪一条最新）；页面随后重新读取记录列表，让成绩页能链接到新的记录。

### 向 AI 提问（发送 → 流式返回 → 保存）

```mermaid
sequenceDiagram
    autonumber
    actor Y as 你
    participant F as AI 对话页面
    participant N as Nginx
    participant A as ai-service
    participant P as AI 服务商
    Y->>F: 输入问题，点发送
    F->>N: POST /api/ai/send {chatId, text, lang}（fetch，按流读取）
    N->>N: 先和后端做认证步骤（见第 5 节），然后不缓冲地转发
    N->>A: 带 X-Xexam-Identity 的请求
    A->>A: 检查，然后一个事务：对话（新的或你的）、你的消息、一条空的回答行（streaming）
    A-->>F: 事件 start {chatId, …, assistantMessageId}
    A->>P: POST …/chat/completions 或 …/v1/messages（stream）
    Note over A,F: 推理模型可能先引起一个事件 thinking {}
    loop 服务商还在写的时候
        P-->>A: 一段段文字
        A-->>F: 事件 delta {text}（其间没有别的内容时，每 15 秒一个 ": keep-alive"）
        A->>A: 已经生成的文字最多每 2 秒写进这一行，会话每 2 秒重新检查一次
    end
    A->>A: 一个事务：最终的文字和状态、用量行
    A-->>F: 事件 done（或 stopped，或带错误码的 error）
```

如果浏览器离开了（关掉标签页、锁定手机、连接断开），断掉的只是通往页面的那一段：AI 服务会继续生成并保存回答。页面用 `GET /api/ai/status`（`running`）和 `GET /api/ai/chat` 重新找到它，并每 2 秒读取一次对话，直到它结束。流开始之前的失败（不允许、忙、太长、AI 已关闭）是普通的 JSON 错误；开始之后服务商的失败以事件 `error` 送来，已经生成的文字保留。事件的格式见 [api.md](api.md) 第 5 节。

### 错误

后端用 `{"error": "<中文提示>"}` 回答错误。`api/client.ts` 把它变成一个 `ApiError`；`errorText()` 把提示交给服务器提示表，表按当前界面语言返回它（不认识就原样返回）。AI 服务还会加上一个固定的 `code`（有些错误还有 `field` 或 `limit`），前端按它翻译。

### 一条通知（v3.1）

```mermaid
sequenceDiagram
    participant S as 调度器 / 路由（后端）
    participant Q as push_outbox
    participant C as 投递员（ai-service）
    participant P as 推送服务
    participant D as 设备
    S->>Q: 排入一行（与语言无关的 JSON、发送时段、有效期）
    C->>S: POST /internal/ai/push/next（长轮询）
    S->>Q: 领取到期的行并重新检查
    S-->>C: 任务（endpoint、请求头、加密后的正文）
    C->>P: POST endpoint（TTL、Urgency、Topic、Authorization）
    P-->>C: 201 / 404 / 410 / 429 / 5xx
    C->>S: POST /internal/ai/push/result
    S->>Q: sent / failed / retry
    P-->>D: 通知（由 service worker 显示）
    D->>D: 点一下，打开消息指向的页面
```

1. **触发**（调度器每分钟一次的节拍，以及授权和测试按钮对应的路由）：没做完的练习或考试（最后一次保存 3 小时后提醒，之后每 3 小时一次，最多 3 次）、新的或更新的题库（发给所有能看到它的人；同一分钟内有好几个时只发一条消息，v3.8）、授权给用户的题库、新版本（第一次启动时一次），以及测试按钮。
2. **排队**：每条消息、每个订阅一行，带一个 topic，让同类的新消息可以替换排队中的旧消息，还有有效期和 `next_at`（落在该类型发送时段之外的消息留到时段开始；领取时会再检查一次，有效期从放行时算起；测试通知不受时段限制，立即发出；已关闭的类型不排队，其已排队的行过期）。授权通知存为 outbox 类型 `bank`，payload 里带 `"g":1`（不改表结构）。
3. **领取**：投递员的轮询取走到期的行。在此之前后端会再检查订阅是否仍然有效、消息是否仍然有意义（题库还在；练习最后一次是在那台设备上保存的，并且还没有结束），用用户的语言生成文字，加密（RFC 8291）并给请求头签名（RFC 8292）。
4. **投递和结果**：投递员发出这些字节并报告状态。404 / 410 删除订阅，5xx 和超时在 30 秒、2 分钟、10 分钟、1 小时后重试，429 等待 `Retry-After`；完全连不上时，消息等着，不消耗尝试次数（v3.8）。
5. **在设备上**，service worker 显示通知（同类的标签替换旧的），点一下就打开页面；应用已经打开时就跳转过去。

## 8. 构建和镜像

| 镜像 | 构建 | 运行时的内容 |
|---|---|---|
| `xexam-frontend` | `node:24-alpine` 编译前端；三份更新日志（`docs/<lang>/changelog.md`）复制进这个构建阶段，供关于页面用 → `nginx/nginx-unprivileged:1.30-alpine` | nginx.conf + 静态文件；非 root uid；监听 8080 |
| `xexam-backend` | `rust:1.99.1-slim-bookworm` 在构建机自己的架构上运行，用 zig 交叉编译成静态的 musl 程序 → `alpine:3.24` + tzdata（带一个 UTC 的 `/etc/localtime` 作为后备） | 一个可执行文件 + `/VERSION`（从中读取 `CODE_VERSION`）；uid 10001；根文件系统只读；`/data` 和 `/link` |
| `xexam-ai-service`（v0.8） | `ai-service/Dockerfile`：和后端一样的构建（zig、musl，复用 `backend/zigcc-aarch64.sh` 和 `backend/build-release.sh`）；TLS 用 rustls + ring，Mozilla 根证书编译进程序，所以不需要 CA 证书包，也不需要 cmake / nasm / go → `alpine:3.24` + tzdata | 一个可执行文件 + `/VERSION`；uid 10001；`/data`（权限 0700）和 `/link`；健康检查 `xexam-ai-service healthcheck` |

为了关于页面，`nginx/Dockerfile` 把 `docs/en/changelog.md`、`docs/ja/changelog.md` 和 `docs/zh-CN/changelog.md` 复制到前端源码的上一级文件夹，布局和仓库里一样（`COPY docs/en/changelog.md /docs/en/`，`ja` 和 `zh-CN` 也一样），`vite.config.ts` 就从那里读取它们。所以 `.dockerignore` 把 `docs/` 和 README 排除在构建上下文之外，只把这三个文件放回来（`!docs/en/changelog.md`，`ja` 和 `zh-CN` 也一样）。最终镜像里只有构建出的静态文件，没有更新日志文件。

三个服务都用 `cap_drop: ALL`、`no-new-privileges`、`read_only: true` 和 `tmpfs: /tmp`，并且最多保留三个 10 MB 的容器日志文件。后端只能写 `/data`（数据卷）、`/link`（ai_auth 卷）和 `/tmp`；ai-service 只能写它自己的 `/data` 和 `/tmp`（它以只读方式挂载 `/link`）。两者都以只读方式挂载宿主机的 `/etc/localtime`，所以它们的时间跟随宿主机的时区（在 Docker Desktop 上是 Docker 自己的虚拟机的时区，通常是 UTC）。网络：`public`（Nginx 发布的端口）、`internal`（`internal: true`：Nginx、后端和 AI 服务）、`tunnel`（Nginx 和可选的 `cloudflared`）和 `egress`（ai-service 和 `cloudflared`）。

## 9. 和旧版的对应关系

| 旧版（Python） | 新版 |
|---|---|
| `server.py` | `backend/src/api/` + `main.rs` |
| `app/db.py` | `backend/src/database/` |
| `app/xlsx_parser.py` | `backend/src/parser/` |
| `web/app.js` / `style.css` / `index.html` | `frontend/src/` |
| 一个容器里一个进程 | 两个容器：nginx + 后端；从 v0.8 起还有第三个，ai-service |
| `docker-compose.yml`（拉取镜像） | `docker/docker-compose.yml`（拉取镜像 `xexam-frontend`、`xexam-backend`，从 v0.8 起还有 `xexam-ai-service`）；`docker/docker-compose.build.yml`（从源码构建） |

旧的 Python 实现已经从仓库里删掉了，但没有丢失：Git 标签 `python-v0.2` 指向它的最后一个版本，旧镜像 `ghcr.io/yumin-space/xexam:v0.2.2` 仍然可以从 GHCR 拉取（私有：先 `docker login ghcr.io`；Docker Hub 上没有它）。回退见 [migration.md](migration.md)。
