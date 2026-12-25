[English](../en/api.md) | [日本語](../ja/api.md) | **简体中文**

# API 说明

> 机器可读的版本是 [openapi.yaml](../en/openapi.yaml)（英文）。本文是给人读的：每个接口做什么、谁能调用、守卫怎么拦请求、哪里和旧的 Python 版不一样。从 v0.8 起，本文也包括由单独的 xexam-ai-service 容器响应的 AI 路由 `/api/ai/*`（第 5 节），以及后端和 ai-service 之间的内部路由（第 6 节）。从 v0.9 起，本文还包括 AI+ 功能的学习路由（`/api/ai/study/*` 和 `/api/ai/summary/*`：练习中、结果页上和学习记录里的提示、解析和总结，第 5.5 节）、把一条记录和它的场次联系起来的两个成绩字段，以及另外三个让 ai-service 读取一道题或一条记录的内部路由。
> 本文描述的是**真实行为**：旧版的每一种情况都抓成了黄金响应（`tests/baseline/golden/`，172 份），新的 Rust 后端对它们逐项比较。

## 1. 总览

浏览器只通过这组 REST 接口和后端通信。前端不访问数据库，也没有判断导入能不能做、用户能看到什么的逻辑：这两件事都由后端根据登录的用户来决定。

每个路由都有一个访问级别（`backend/src/api/auth.rs` 里的路由表 `ROUTES`）：

| 访问级别 | 谁能调用 |
|---|---|
| **公开** | 任何人，不用登录 |
| **登录** | 任何登录的用户 |
| **可管理题库** | 管理员，以及有 **可管理题库** 权限的普通用户 *(v0.7)* |
| **可下载题库** | 管理员，以及有 **下载题库** 权限的普通用户 *(v1.6)* |
| **管理员** | 只有管理员 |

| 方法 | 路径 | 访问级别 | 作用 | 写库？ |
|---|---|---|---|---|
| GET | `/api/info` | 公开 | 版本、CPU 架构、能否关闭程序 | 否 |
| GET | `/api/auth/state` | 公开 | 谁登录着，以及几个印记，让开着的页面知道什么变了 *(v0.6；v3.8；v3.9)* | 否 |
| POST | `/api/auth/login` | 公开 | 登录 *(v0.6)* | 是（新会话） |
| POST | `/api/auth/logout` | 登录 | 退出登录 *(v0.6)* | 是（删除会话） |
| POST | `/api/auth/password` | 登录 | 修改自己的密码 *(v0.6)*；*(v2.6)* 还没有用户名时一起设置用户名 | 是 |
| POST | `/api/auth/name` | 登录 | 设置或修改自己的用户名（显示名）*(v2.6)* | 是 |
| GET | `/api/bank` | 登录 | 用户能看到的所有题库的题目（只含上架的题） | 否 |
| GET | `/api/banks` | 登录 | 用户能看到的题库，带工作表和数量 *(v0.5)* | 否 |
| GET | `/api/banks/download?id=<int>&format=xlsx\|docx` | 可下载题库 | 把一个题库下载为 Excel 或 Word 文件 *(v1.6)* | 否（一条活动记录） |
| GET | `/api/figure?bank=<int>&hash=<32 位十六进制>` | 登录 | 题目或解析的一张图片 *(v3.7)* | 否 |
| GET | `/api/progress` | 登录 | 用户的学习记录 | 否 |
| GET | `/api/dashboard` | 登录 | 主页仪表盘：排行 *(v2.5)* 和调用者自己最常错的题 *(v2.6)* | 否 |
| GET | `/api/records` | 登录 | 用户保留的全部学习记录，最新的在前 *(v0.5)* | 否 |
| GET | `/api/record?id=<int>` | 登录 | 一条学习记录和每道题的详情 *(v0.5)* | 否 |
| GET | `/api/settings` | 登录 | 用户的界面设置 *(v0.5)* | 否 |
| POST | `/api/attempt` | 登录 | 记录一场考试或一次练习的结果 | 是 |
| POST | `/api/records/delete` | 登录 | 删除自己的一条学习记录，或全部 *(v0.5)* | 是 |
| POST | `/api/reset` | 登录 | 清空自己的学习记录 | 是 |
| POST | `/api/settings` | 登录 | 修改自己的界面设置 *(v0.5)* | 是 |
| POST | `/api/settings/reset` | 登录 | 把自己的界面设置恢复默认 *(v0.5)* | 是 |
| GET | `/api/devices` | 登录 | 调用者登录过的设备 *(v3.1)* | 否 |
| POST | `/api/devices/hello` | 登录 | 应用启动时的上报（时区、是否已安装、通知权限）；把旧会话关联到它的设备 *(v3.1)* | 是（设备行） |
| POST | `/api/devices/signout` | 登录 | 让自己的另一台设备退出登录 *(v3.1)* | 是 |
| POST | `/api/devices/signout-others` | 登录 | 让自己的其他所有设备退出登录 *(v3.1)* | 是 |
| GET | `/api/push/config` | 登录 | 服务器的推送公钥，以及投递员是否已连接 *(v3.1)* | 否 |
| POST | `/api/push/subscribe` | 登录 | 保存这台设备的推送订阅 *(v3.1)* | 是 |
| POST | `/api/push/test` | 登录 | 为这台设备排一条测试通知 *(v3.1)* | 是（发件箱一行） |
| GET | `/api/study/saved` | 登录 | 账户没做完的练习和考试 *(v3.8)* | 否 |
| POST | `/api/study/saved` | 登录 | 保存没做完的练习或考试，账户的每台设备都能接着做 *(v3.1；v3.8)* | 是 |
| POST | `/api/study/saved/discard` | 登录 | 放弃一场没做完的练习或考试，对所有设备都生效 *(v3.1；v3.8)* | 是 |
| POST | `/api/activity/visit` | 登录 | 为活动记录上报一次页面访问 *(v1.3)* | 是（记录访问时写一条活动记录） |
| GET | `/api/imports` | 可管理题库 | 最近 12 条导入记录（可管理题库的用户：只有自己题库的） | 否 |
| POST | `/api/upload` | 可管理题库 | 上传 .xlsx，得到**预览**和一次性确认码；可选请求头 `X-Bank-Target` *(v0.5)* | **否**（只暂存在内存里） |
| POST | `/api/import/confirm` | 可管理题库 | 确认导入 | **是**（一个事务） |
| POST | `/api/import/cancel` | 可管理题库 | 取消自己待确认的导入 | 否 |
| POST | `/api/banks/delete` | 可管理题库 | 删除题库（可以连同学习数据） *(v0.5)* | 是 |
| POST | `/api/banks/sheets/delete` | 可管理题库 | 删除一个题库里的部分工作表 *(v1.1)* | 是 |
| POST | `/api/banks/categories` | 管理员 | 新建、改名、删除题库分类，并调整分类和分类里题库的顺序 *(v3.1)* | 是 |
| POST | `/api/banks/category` | 管理员 | 把题库移到某个分类，或移出分类 *(v3.1)* | 是 |
| GET | `/api/users` | 管理员 | 所有账户，带权限和登录锁定 *(v0.6)* | 否 |
| GET | `/api/users/records?user=<int>` | 管理员 | 另一个用户的学习记录，只读 *(v2.7)* | 否（一条活动记录） |
| GET | `/api/users/record?user=<int>&id=<int>` | 管理员 | 另一个用户的一条学习记录及详情，只读 *(v2.7)* | 否（一条活动记录） |
| POST | `/api/users/create` | 管理员 | 添加用户 *(v0.6)* | 是 |
| POST | `/api/users/update` | 管理员 | 改名、改角色、停用或启用用户、设置他的题库和权限 *(v0.6)* | 是 |
| POST | `/api/users/password` | 管理员 | 给别的用户一个新的初始密码 *(v0.6)* | 是 |
| POST | `/api/users/delete` | 管理员 | 删除用户和他的学习数据 *(v0.6)* | 是 |
| POST | `/api/users/unlock` | 管理员 | 解除用户的登录锁定 *(v0.6)* | 否（只在内存里） |
| GET | `/api/users/devices?user=<int>` | 管理员 | 某个用户的设备，只读 *(v3.1)* | 否 |
| POST | `/api/users/devices/signout` | 管理员 | 让某个用户的一台或全部设备退出登录 *(v3.1)* | 是 |
| POST | `/api/users/signin-info` | 管理员 | 显示并记录登录 IP 和所在地，或停止这样做 *(v1.3)* | 是 |
| POST | `/api/users/signin-info/clear` | 管理员 | 清除所有已保存的 IP 和所在地 *(v1.3)* | 是 |
| POST | `/api/users/geo-source` | 管理员 | 把所在地来源改回 Cloudflare 请求头 *(v1.4)* | 是 |
| GET | `/api/users/push` | 管理员 | 通知设置，以及每个用户的推送状态 *(v3.1)* | 否 |
| POST | `/api/users/push-settings` | 管理员 | 修改通知设置 *(v3.1)* | 是 |
| GET | `/api/activity` | 管理员 | 活动记录 *(v1.3)* | 否 |
| GET | `/api/activity/settings` | 管理员 | 活动记录的设置 *(v1.3)* | 否 |
| POST | `/api/activity/settings` | 管理员 | 修改这些设置 *(v1.3)* | 是 |
| GET | `/api/logs` | 管理员 | 系统日志最近的几行 *(v0.7)* | 否 |
| POST | `/api/shutdown` | 管理员 | 关闭程序（只在本机运行时可用；Docker 里一律 403） | 否 |

`HEAD` 的行为和对应的 `GET` 一样，只是没有正文。所有接口都经过完全相同的守卫（第 3 节）。

*(v0.8)* `/api/ai/` 下面的一切（AI 对话、记忆、AI 设置）都由 ai-service 响应，在那之前 Nginx 先让后端检查这个请求：见第 5 节。它的回答是带固定 `code` 的 JSON；会写出回答的路由（`send`、`retry`、`regenerate`、`edit` 和三个 `ask` 路由）回的是 server-sent events 流。`/internal/*` 经过 Nginx 访问不到（第 6 节）。

*(v0.9)* `/api/ai/` 下面还有四个路由，为练习中、结果页上和学习记录里的 AI+ 功能服务（第 5.5 节）。`POST /api/attempt` 接受两个可选的键，说明一条记录属于哪一场练习或考试，并在回答里给出新记录的 id；`GET /api/record` 会再把它们返回。主数据库是 **schema 16** *(v3.9)*，AI 数据库是 **schema 12** *(v3.8)*；两者升级前都会先写一份备份（见 [database.md](database.md)）。

## 2. 所有响应的共同点

- `Cache-Control: no-store` 和 `X-Content-Type-Options: nosniff`，没有 `Server` 头。唯一的例外是图片 *(v3.7)*：`GET /api/figure` 的 200 回答可以由浏览器保存。
- JSON 是 UTF-8，日文和中文不转义成 `\uXXXX`。分隔符是 `", "` 和 `": "`（冒号后面有一个空格），键的顺序固定（就是本文和 [openapi.yaml](../en/openapi.yaml) 里的顺序）。**这是约定的一部分**：黄金测试（`backend/tests/api_golden.rs`）把 JSON 和旧版的响应逐字节比较。
- 错误的形式是 `{"error": "<原因>"}`。原因是一句可以直接给用户看的中文（前端会把它翻译成界面语言）；第 4 节列出了每一条及其英文意思。只有请求层的底层回答保留旧版简短的英文：`bad content type`（415）、`too large`（413；Nginx 也会给出，见第 3 节的「请求体大小」）、`bad json`（400）、`not found`（404）和 `method not allowed`（405）。登录锁定时的 429 回答多一个键 `retryAfter`。
- *(v3.1)* 新的错误响应多一个键：`{"error": "<中文提示>", "code": "<代码>"}`（例如 `banks.categoryTaken`、`devices.current`、`push.staleKey`、*(v3.8)* `banks.previewStale`）。`code` 是稳定的，给程序用；提示是给人看的句子。这些代码连同提示一起列在第 4 节里。
- 后端从不在响应里放异常名、文件路径或 SQLite 的错误信息；细节只写进日志。

## 3. 守卫（每个请求都先经过这里）

顺序是固定的，所以同一个坏请求总是得到同样的回答：

```mermaid
flowchart LR
    A["Host 在白名单里吗？"] -->|否| X1["GET：403 text/plain<br/>POST：403 JSON，写明怎么放行"]
    A -->|是| B["是 POST 吗？"]
    B -->|否| S["会话和访问级别"]
    B -->|是| C["Origin 的主机名<br/>和 Host 一样，或在白名单里吗？<br/>（没有 Origin 的请求放行）"]
    C -->|否| X2["403 JSON"]
    C -->|是| S
    S -->|没有会话| X6["401"]
    S -->|不允许| X7["403"]
    S -->|"通过（GET）"| R["路由"]
    S -->|"通过（POST）"| D["Content-Type 对吗？<br/>JSON 接口：application/json<br/>上传：application/octet-stream"]
    D -->|否| X3["415"]
    D -->|是| E["请求体在上限以内吗？<br/>JSON 1,000,000 字节<br/>上传 Excel 80 MiB"]
    E -->|否| X4["413"]
    E -->|是| F["JSON 能解析，而且是对象吗？"]
    F -->|否| X5["400"]
    F -->|是| R
```

- **Host**：默认只接受 `localhost`、`127.0.0.1` 和 `::1`。要用别的地址或域名访问，把它写进环境变量 `XEXAM_ALLOWED_HOSTS`（用逗号、空格或分号分隔）。`XEXAM_ALLOW_ANY_HOST=1` 关掉 Host 检查（只在程序前面已经有身份验证时用，例如 Cloudflare Access）。
- **Origin**（只检查写请求）：只比较**主机名**（不比较协议和端口），所以通过 HTTPS 域名访问不会被误拦。没有 `Origin` 头的请求放行（命令行工具不是浏览器发出的跨站请求）。代理把 Host 改写成源站地址时，把公网域名写进 `XEXAM_ALLOWED_ORIGINS`。
- 后端**只读真实的 `Host` 头**，从不读 `X-Forwarded-*`。Nginx 也不转发它们。
- 其他方法（PUT、DELETE、OPTIONS 等）也先经过 Host 检查（403 JSON），然后得到 **405** 和 `Allow: GET, HEAD, POST`。
- **请求体大小** *(v3.8)*：Nginx 会先收下整个请求体，后端才能检查会话，所以每个路由各有一个较小的上限。超过上限的请求体得到 **413**，不会到达服务：

  | 路由 | 请求体上限 |
  |---|---|
  | `POST /api/attempt`、`/api/study/saved` | 1 MiB（后端自己拒绝超过 1,000,000 字节的 JSON） |
  | `POST /api/upload` | 80 MiB |
  | `POST /api/ai/import/upload` | 20 MiB（AI 设置里可以调得更小） |
  | `/api/ai/` 下的其他路由 | 256 KiB（ai-service 自己：128 KiB） |
  | `/api/` 下的其他路由 | 64 KiB（v3.8 之前是 20 MiB） |

  普通路由回答 `{"error": "too large"}`，`/api/upload` 回答上传的那条提示，AI 路由回答一个 `ai.*` 代码。
- *(v3.8)* 客户端中途断开时，后端也会把 POST 执行完，所以写入的内容一定会进活动记录。只有上传（`POST /api/upload`）会在这时放弃：反正没有人能确认它了。
- 被拒绝的请求，回答里会写明你发来的 Host 或 Origin 是什么，应该把哪个值加进哪个选项。**日志** *(v0.7)*：安静了一分钟之后的第一次拒绝单独记一行（`rejected GET /api/bank: Host "…" is not in the allowed list`）；之后的拒绝最多每分钟汇总一次（`rejected N request(s) by the Host / Origin check since the last report; the last one: …`），即使后面再没有请求也会写出来。日志文字始终是英语；403 的回答正文仍是中文。任何能连到服务器的人不用登录就能引起这种拒绝，如果每次都记一行，就可能把系统日志（`GET /api/logs`）里的其他内容全部挤掉。

### 会话和访问级别 *(v0.6)*

会话检查紧接在 Host（POST 还有 Origin）检查之后进行，**在读取请求体的任何部分之前**：

| 情况 | 回答 |
|---|---|
| **公开**路由 | 放行。`GET /api/auth/state` 有会话时会读取它；其他公开路由根本不看会话 |
| 没有有效的会话（没有 `xexam_session` Cookie、未知的会话，或者账户已被停用） | **401** `请先登录。` |
| 会话已经过期 *(v1.3)* | **401** `登录已过期，请重新登录。`，带 `"code": "auth.expired"`；`GET /api/auth/state` 也一样。每个浏览器只告诉一次，之后它就没有有效的会话了。*(v3.8)* 会话已经被每小时的清理或服务器启动时的清理删掉的，也会告诉（在内存里记 7 天，最多 1000 个会话，重启后就没有了） |
| 账户需要设置新密码 | 除了公开路由（`GET /api/info`、`GET /api/auth/state`、`POST /api/auth/login`）以及 `POST /api/auth/password`、`POST /api/auth/name`（这时它自己也回这个 403）和 `POST /api/auth/logout`，其他路由都回 **403** `请先设置新密码。` |
| *(v2.6)* 账户还没有用户名（`needsName`），并且不需要修改密码 | 同样这些路由回 **403** `请先设置用户名。`；`POST /api/auth/name`、`POST /api/auth/password` 和 `POST /api/auth/logout` 仍然可以用 |
| 普通用户调用**管理员**路由 | **403** `只有管理员可以进行这个操作。` |
| 没有这个权限的普通用户调用**可管理题库**路由 *(v0.7)* | **403** `你没有管理题库的权限，请联系管理员。` |

- 不在路由表里的路径也需要会话：没有会话得到 401，有会话得到 404（GET：`text/plain` 的 `not found`；POST：经过 Content-Type、大小和 JSON 检查之后得到 `{"error": "not found"}`）。
- 会话只从 `xexam_session` Cookie 读取。角色和 **可管理题库** 权限在每个请求里都随会话从数据库读出，所以管理员做的修改在这个用户的下一个请求就生效。
- 会话能保持多久，看它的规则 *(v1.3)*：管理员 24 小时没有操作就结束，总共最长 7 天；勾了 **保持登录** 的用户，30 天没有操作才结束；其他用户，12 小时没有操作或关掉浏览器就结束。活动时间最多每分钟写一次；定时询问和读取状态的请求（`GET /api/auth/state`、`/api/info`、`/api/study/saved`、`/api/push/config`、`/api/logs`、`/api/activity`、`/api/activity/settings`、`/api/figure`）不算操作。30 天会话的 Cookie 最多每小时重发一次，而且只在知道协议的请求上重发：设了 `XEXAM_COOKIE_SECURE=1`，或者请求带有 `Origin` 头（浏览器的每个 POST 都带）。这样，通过 HTTPS 发出的 Cookie 就不会丢掉 `Secure`。
- 记录、错题本、进度和设置始终属于登录的用户：用户 id 来自会话，从不来自请求。别的用户的记录，回答和不存在的记录完全一样。

### 每个用户能看到和管理什么 *(v0.7)*

- **管理员**能看到并管理所有题库。
- **普通用户**正好能看到管理员为他选的那些题库（`GET /api/users` 里的 `banks`，一个 id 列表，可以是空的）。有了 `newBanks`（**包括以后导入的题库**），以后新建的每个题库在新建时都会加进这个列表；它从不添加已有的题库。有 **可管理题库** 权限的普通用户还能看到自己导入的题库（只在拥有这个权限时：没有权限时，只有自己的题库也在所选之列才能看到）。
- **可管理题库的用户**可以导入新题库（他就是所有者），只能更新或删除自己的题库。更新或删除管理员或其他用户的题库，回答 **403** `这个题库不是你上传的，只能更新或删除你自己上传的题库。`；这个检查在写入的事务里进行，所以什么都不会写入。

对于不能看到所有题库的用户，每个路由都遵循同样的规则：

| 路由 | 他得到的是 |
|---|---|
| `GET /api/bank` | 只有他的题库的题目和工作表；`file` / `mtime` 是他的题库里最近一次导入的 |
| `GET /api/banks` | 只有他的题库；`studied` 和 `records` 只数他自己的学习数据 |
| `GET /api/progress` | `questions` 只包含他的题库里的题的统计（错题本和错题复习都跟着它）；`history` 不变 |
| `POST /api/attempt` | 他看不到的题库里的题，和已删除的题完全一样处理：不计入，并出现在 `notCounted` 里 |
| `GET /api/records` | 他的每条记录都作为历史保留，带着保存时的题库名 |
| `GET /api/record` | 他看不到的题库里的题是 `"question": null`，和已删除的题一样（不发送题目文字） |
| `GET /api/auth/state` | `library` 只跟随他的题库和他的权限 |
| `GET /api/info` | 对所有人都一样：只有版本、架构和 `canShutdown`（这个路由是公开的，供容器的健康检查用） |

## 4. 接口细节

### `GET /api/info`
```json
{"version": "2.0", "arch": "x86_64", "canShutdown": false}
```
公开。版本号是 `VERSION` 文件里的 `CODE_VERSION`（或 `XEXAM_VERSION`）；`arch` 是服务器的 CPU 架构；只有程序带着 `--allow-shutdown` 启动时，`canShutdown` 才是 `true`。*(v0.7.5)* 键 `bankCount`（整个题库里上架的题数）去掉了：这个路由是公开的，登录后的页面根据 `GET /api/bank` 和 `GET /api/banks` 自己数它们能看到的题。这个路由仍然会读取数据库，所以数据库读不出来时它回答 500，容器的健康检查（问的就是这个路由）会报告后端不健康。

### `GET /api/auth/state` *(v0.6)*
公开。没有登录时（没有 Cookie，或会话已经无效）：

```json
{"user": null, "defaultAdmin": "admin"}
```

`defaultAdmin` 是一个还在用默认密码 `admin` 的已启用管理员的用户名（id 最小的那个），没有就是 `null`。登录页用它告诉所有者第一次怎么登录，写的是这个账户真正的名字（它可能被改过名）。修改或重置那个密码，或者停用、降级、删除这个账户，它就消失了。

已经登录时（账户需要设置新密码时也一样）：

```json
{"user": {"id": 1, "username": "admin", "displayName": "Ann", "needsName": false, "role": "admin", "mustChangePassword": false, "canManageBanks": true, "canDownloadBanks": true, "aiAllowed": true}, "library": "3f0c9a7d5e21b4c88a9d0e6f17b2c453", "categories": "9b1e7c3a4d5f60821c7e0a4b3d9f5e12", "saved": "", "study": "5a0f3b1c9d7e42688b6c1d0e9f3a7b24", "prefs": "c17d2e8f40b95a3661d8e2f7a90b4c35", "aiAvailable": true, "session": {"rule": "admin", "idleSecs": 86400, "hardEndsAt": "2026-11-21 07:20:00", "hardEndsIn": 604800}, "logVisits": true, "push": {"enabled": true, "required": false}, "version": "3.9", "now": "2026-11-14 07:20", "aiService": {"connected": true, "stopped": false, "lastSeen": 1789900000, "version": "3.9", "enabled": true, "link": true}}
```

- *(v2.6)* `username` 是**登录名**（从 v2.6 起，界面创建的每个账户都是邮箱地址；`admin` 这样的旧登录名仍然有效）。`displayName` 是用户自己的**用户名**，也就是界面上给所有人看的名字（学习排行、问候、顶栏、菜单），还没设置时是 `null`；正好在这时 `needsName` 是 `true`。带 `needsName`（或 `mustChangePassword`）的会话会被留在设置页面：见第 3 节的「会话和访问级别」。
- `role` 是 `admin` 或 `user`。`canManageBanks` *(v0.7)* 对所有管理员都是 `true`，对有 **可管理题库** 权限的普通用户也是 `true`。`canDownloadBanks` *(v1.6)* 同理：对所有管理员都是 `true`，对有 **下载题库** 权限的普通用户也是 `true`。`aiAllowed` *(v0.8)* 对所有管理员都是 `true`，对开通了 **AI+** 的普通用户也是 `true`；AI 到底开没开，看 `GET /api/ai/status`。登录和修改密码的回答里也是同样的 `user` 对象。
- `library` 是用户能看到的题库的一个不透明印记：32 位十六进制数字，是一个摘要，不公开构成它的任何数字。只要其中某个题库被导入、替换或删除（也包括别的进程里的 `import` 命令），它就会变；*(v0.7)* 用户能看到或管理的题库变了（管理员分配了题库或改了权限，某个题库换了所有者），它也会变。打开着的页面会比较它，变了就重新读取题库。对于只能看到部分题库的用户，印记只由这些题库构成：它既不透露、也不跟随他看不到的题库的大小、题数或更新时间。
- `categories` *(v3.1)*，紧跟在 `library` 之后，只在登录时有：一个不透明的戳（32 位十六进制），由分类和用户能看到的题库在其中的位置算出。管理员新建、改名、删除、调整分类顺序或移动题库时它会变，用户能看到的题库集合变化时也会变。已打开的页面比较它，变化时重新读取 `GET /api/banks`；`library` 不受分类编辑影响。
- `saved`、`study` 和 `prefs` *(v3.8)*，只在登录时有：另外三个不透明的印记，让开着的页面发现同一账户的另一台设备改了什么。`saved` 代表没做完的练习和考试（`GET /api/study/saved`，在那里叫 `stamp`），一场都没有时是 `""`；`study` 代表学习记录和错题统计（`GET /api/records`、`GET /api/progress`；它跟着记录的条数、最新的 id、有统计的题数和这些题的作答次数而变，从 v3.9 起还跟着学习日）；`prefs` 代表保存的设置（`GET /api/settings`）。页面先读印记，再读它代表的数据，数据到了才把印记记下来。三个印记算起来都很省，因为开着的页面会定时来问。
- `session` 和 `logVisits` *(v1.3)* 以及 `push` *(v3.1)*，见下面的「公开路由在 v1.3 的新增」。
- `version` *(v3.8)*：正在运行的版本，和 `GET /api/info` 里的一样，这样开着的页面能发现程序升级了。
- `now` *(v3.9)*，只在登录时有：服务器的本地时间，格式 `YYYY-MM-DD HH:MM`，学习记录的 `at` 用的就是这个时钟。页面从它得出“今天”，所以浏览器在别的时区时，主页也按对的日期统计。
- `aiAvailable` *(v0.8，第二轮)* 在 AI+ 可用时是 `true`：ai-service 不到 60 秒前向后端报告过（并且没有说它正在停止），**并且** AI 设置里它的 **AI+ 功能** 开关是开着的。对所有登录的用户都一样。用户管理页面用它决定要不要显示 AI+ 开关，后端用它拒绝这些开关（下面的 `POST /api/users/update` 和 `create`）。
- `aiService` *(v0.8，第二轮)* 只出现在**管理员**的回答里（普通用户的回答里没有这个键）。它是后端从 ai-service 最近一次报告里知道的情况（后端从不调用 ai-service；ai-service 每 25 秒报告一次，变化后立刻报告，停止时再报告一次：第 6 节，`POST /internal/ai/heartbeat`）。报告只保存在内存里，所以后端重启后，在下一次报告到达之前 `lastSeen` 是 `null`（v3.8 起通常 5 秒之内，最多 25 秒）。

| 键 | 含义 |
|---|---|
| `connected` | `true`：有一份不到 60 秒的报告，并且它不是停止报告 |
| `stopped` | `true`：最近一次报告说 ai-service 正在关闭（不管它有多旧） |
| `lastSeen` | 后端启动以来最近一次被接受的报告的 Unix 秒数；没有就是 `null` |
| `version` | 最近一次报告里的版本，或者 `null` |
| `enabled` | 最近一次报告里的 AI+ 功能开关，仅在 `connected` 时；没有连接时是 `false` |
| `link` | `true`：后端加载了内部令牌（AI 链接是开着的） |

### `POST /api/auth/login` *(v0.6)*
公开。请求体：`{"username": "…", "password": "…"}`（都必须是字符串，否则 **400** `请求的格式不对。`）。用户名去掉首尾空格，比较时不区分大小写。`username` 是登录名（*v2.6*：邮箱地址）；这里从不接受显示名，因为任何登录名都不能和别的账户的显示名相同。登录页自己会拒绝不像邮箱地址的输入（`admin` 除外）；服务器和以前一样接受任何登录名。

- **200** `{"user": {…}, "session": {…}}`（和 `GET /api/auth/state` 里的对象一样），带下面这些 Cookie（v3.1 起还有第三个 `xexam_did`，见下文）：
  - `xexam_session=<43 个字符>; HttpOnly; SameSite=Strict; Path=/`，`Max-Age` 由会话的规则决定（见「公开路由在 v1.3 的新增」）。每次登录都得到一个新的随机令牌；数据库里只存它的 SHA-256。一个用户最多有 20 个会话；超过时，新的登录会结束其他会话里最先到期的那些；新的会话总是保留 *(v3.5)*。
  - `xexam_device=<43 个字符>; HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=34560000`（400 天）：标记这个账户以前登录过的浏览器。它是账户当前密码哈希的带密钥哈希，所以换了密码它就作废；服务器上不为它存任何东西。
  - 只有请求的 `Origin` 是 `https://…` 或设了 `XEXAM_COOKIE_SECURE=1` 时，两者才加 `Secure`，所以在局域网里用纯 HTTP 也能登录。
- **401** `邮箱或密码不对。`（v2.6 之前是 `用户名或密码不对。`）：密码错误、用户名不存在、账户已停用，都是这个回答，而且花的工夫一样，所以回答从不透露某个用户名是否存在。
- **429** `{"error": "登录失败次数太多，请稍后再试。", "retryAfter": <秒>}`，带 `Retry-After` 头，在登录被锁定期间返回。锁定期间每次尝试都得到 429，即使密码是对的；429 的回答不算失败次数。

锁定按轮次逐级加长：15 分钟内失败 5 次，登录锁 1 分钟；之后每一轮允许失败 3 次，锁定时间依次是 5 分钟、15 分钟、30 分钟、1 小时，然后是 1 天。这个状态属于账户（按用户 id，所以改名后还在）；没有账户的名字也按同样的轮次处理。带着这个账户的 `xexam_device` Cookie 的浏览器上的尝试，和其他所有浏览器分开计数，所以猜用户名的人锁不住主人以前用过的浏览器。登录成功、管理员重置密码或点 **解锁**、*(v3.8)* 自己修改密码、重启后端，或者安静 24 小时，都会让这个账户从头开始。细节和原因见 [security.md](security.md)。

### `POST /api/auth/logout` *(v0.6)*
登录（需要设置新密码时也可以）。请求体 `{}` 或空。删除这个会话，回答 `{"ok": true}`，并带一个过期的 Cookie（`xexam_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`）。

### `POST /api/auth/password` *(v0.6)*
登录（需要设置新密码时也可以）。请求体：`{"current": "…", "password": "…", "displayName"?: "…"}`。除非账户需要设置新密码（这时会话本身就证明了身份），否则必须有 `current`。*(v2.6)* `displayName` 是用户名，和 `POST /api/auth/name` 一样清理和检查；**账户还没有用户名时必须带**（`needsName`；缺少或为空：**400** `请输入用户名。`），否则可以不带（`null` = 没有）。密码和名字在一个事务里写入：名字不合规则或已被占用时，整个请求被拒绝，什么都不写入。

- **200** `{"user": {…}}`，其中 `mustChangePassword: false`（带了名字时还有 `needsName: false`）。这个账户的所有会话都结束，包括这一个：这个浏览器得到一个**新的** `xexam_session` Cookie（以及新密码对应的 `xexam_device` Cookie），所以这个账户的其他浏览器都会退出登录，复制走的 Cookie 也失效。*(v3.8)* 这个账户的登录锁定也对所有浏览器解除，所以你的其他设备马上就能用新密码登录。
- **400** `请求的格式不对。`：缺少 `password`（或必需的 `current`），或者不是字符串；`密码需要 8–128 个字符。`；`新密码不能和原来的一样。`。
- **403** `当前密码不对。`。当前密码输错，和登录失败计在同样的登录计数里，所以锁定（**429**，同上）在这里也适用。
- **401** `请先登录。`：账户在请求进行期间被停用或删除，或者它的密码在别处被修改或重置（什么都不写入）。
- *(v2.6)* `displayName` 的 **400** `请输入用户名。` / `用户名最多 20 个字，不能包含 @ 或控制字符。` 和 **409** `这个用户名已经有人用了。`，同下；`displayName` 既不是字符串也不是 `null` 时是 **400** `请求的格式不对。`。和密码一起发来的名字会给 `auth.password` 那一行活动记录加上备注 `{"oldName", "newName"}`。

### `POST /api/auth/name` *(v2.6)*
登录；只差用户名时也可以用。账户还必须设置新密码时，它回 **403** `请先设置新密码。`（先设密码，`POST /api/auth/password` 会把名字一起带上）。请求体：`{"displayName": "…"}`。设置或修改调用者自己的用户名（显示名）；会话保持不变。管理员从不设置别人的名字：用户路由里没有这个字段。

- **规则**（`auth::clean_display_name`，前端 `frontend/src/domain/user-name.ts` 里有同样的规则）：去掉首尾空白，每一串空白（包括制表符和换行）变成一个空格；然后必须是 1 到 20 个字符（Unicode 标量值，任何文字），不能有 `@`（这样名字永远不像邮箱登录名），不能有控制字符，也不能有看不见的格式字符（零宽字符、双向控制符、软连字符、字节顺序标记等，它们可能让两个名字看起来一样，或者把文字倒过来）。保存和返回的都是清理后的文字。
- **互不重复**：名字不能是别的账户的显示名**或登录名**，比较时 ASCII 字母不区分大小写（SQLite `NOCASE`；其他文字逐字比较）。自己的名字换一种大小写是可以的（会改大小写）。在写入事务里检查，并有唯一索引 `idx_users_display_name` 兜底。
- **200** `{"user": {…}}`（`GET /api/auth/state` 里的对象，现在带名字和 `needsName: false`）。
- **400** `请输入用户名。`：`displayName` 缺少、为 `null` 或为空；`用户名最多 20 个字，不能包含 @ 或控制字符。`：不合规则；`请求的格式不对。`：不是字符串。
- **409** `这个用户名已经有人用了。`：别的账户把它用作名字或登录名。
- **401** `请先登录。`：账户在请求进行期间被停用或删除。
- 活动记录：`auth.name`，备注 `{"oldName": <以前的名字或 null>, "newName": "…"}`；运行日志里写一行，带登录名和以前的名字。

### `GET /api/users` *(v0.6)*
管理员。所有账户，按 id 排序：

```json
{"users": [{"id": 2, "username": "cook@example.com", "displayName": "Cook", "role": "user", "disabled": false, "createdAt": "2026-11-10 14:00", "lastLoginAt": "2026-11-10 15:02", "mustChangePassword": false, "records": 12, "banks": [1, 3], "newBanks": true, "canManageBanks": true, "canDownloadBanks": false, "ai": true, "ownedBanks": [3], "lastActiveAt": "2026-11-10 15:20:41", "online": true, "lastLoginIp": null, "lastLoginLocation": null, "lastActiveIp": null, "lastActiveLocation": null, "lastActiveUa": "Mozilla/5.0 …", "lock": null, "aiSuspended": false, "devices": 2}], "signinInfo": false, "aiAvailable": true, "geoSource": "cloudflare", "aiServiceUp": true}
```

- `displayName` *(v2.6)*，在 `username`（登录名）之后：用户自己选的用户名，还没设置时是 `null`。这里只能读；只有用户自己能设置（`POST /api/auth/name`）。
- `createdAt` / `lastLoginAt` 是本地时间 `YYYY-MM-DD HH:MM`；第一次登录之前 `lastLoginAt` 是 `null`。
- `records` 是这个用户的学习记录条数（考试和练习）。
- `online` *(v3.8)*，在 `lastActiveAt` 之后：这个用户有会话在最近 300 秒内活动过时是 `true`。它在服务器上算出来，因为 `lastActiveAt` 是服务器时区的一段文字；用户在所有地方都退出登录后，它马上变成 `false`。`lastActiveAt`、四个 IP 和所在地的键、`lastActiveUa`、`signinInfo`、`geoSource` 和 `aiServiceUp` *(v1.3、v1.4)* 见下面的「公开路由在 v1.3 的新增」。
- `banks` *(v0.7)*：这个用户能看到的题库的 id，升序（只含还存在的题库；`[]` = 一个都没有）。它总是一个列表：`"all"` 只是写入时的简写（见下文）。
- `newBanks` *(v0.7)*：**包括以后导入的题库**。`true`：从现在起新建的每个题库（任何人作为新题库导入，或者命令行 `import`）都会在同一个事务里加进 `banks`。它从不添加已有的题库。
- `canManageBanks` *(v0.7)* 是保存着的 **可管理题库** 权限。`banks`、`newBanks` 和 `canManageBanks` 在改角色时都会保留，但只在账户是普通用户时才起作用：管理员能看到并管理所有题库。
- `canDownloadBanks` *(v1.6)*，在 `canManageBanks` 之后：保存着的 **下载题库** 权限（默认 `false`）。和 `canManageBanks` 一样，改角色时保留，只在账户是普通用户时起作用；管理员始终可以下载。
- `ai` *(v0.8)*：保存着的用户的 **AI+ 功能** 开关。它只对普通用户有意义（AI+ 功能开启时管理员始终可以使用），而且只在 AI 设置里开着 AI+ 功能时才有意义。AI+ 不可用时它也保留。
- `aiSuspended` *(v0.8，第二轮)*，在 `lock` 之后：`true` 表示管理员在 AI 设置里暂停了这个用户的 **AI+ 功能**（第 5 节，`suspend`；界面上写作 暂停 / 已暂停，JSON 里仍沿用 `suspended` 这个名字）。它来自 ai-service 最近一次报告，所以后端没有报告时（例如刚重启之后）对所有人都是 `false`，对管理员也始终是 `false`，因为管理员不能被暂停。它和 `ai` 是分开的：暂停不会改变保存着的开关。
- `devices` *(v3.1)*，最后一个键（在 `aiSuspended` 之后）：该用户的设备行数（见 [database.md](database.md) 第 4.10 节）。设备本身在 `GET /api/users/devices` 里。
- `aiAvailable` *(v0.8，第二轮)*，和 `users` 并列的顶层键：值和 `GET /api/auth/state` 里的一样。**每个返回用户列表的回答**都有它（`create`、`update`、`password`、`delete`、`unlock` 也一样）。
- `ownedBanks` *(v0.7)*：这个用户作为新题库导入的题库（他是所有者）的 id，升序。
- `lock`：账户在内存里的登录状态。还在第一轮、没有被锁定时是 `null`；否则：

```json
{"until": "2026-11-10 15:20:07", "retryAfter": 298, "round": 2, "triesLeft": 0, "knownBrowser": false, "otherUntil": null, "otherRetryAfter": 0}
```

| 键 | 含义 |
|---|---|
| `until` | 当前锁定结束的本地时间 `YYYY-MM-DD HH:MM:SS`；没有锁定时是 `null` |
| `retryAfter` | 到那时还有几秒；没有锁定时是 `0` |
| `round` | 锁定期间：以这次锁定结束的那一轮（1 = 第一次，锁 1 分钟）。否则：正在进行的那一轮（2 或更大） |
| `triesLeft` | 正在进行的那一轮里，下次锁定之前还能失败几次（锁定期间是 `0`） |
| `knownBrowser` | `true`：显示的状态统计的是这个用户以前登录过的浏览器上的登录；`false`：其他所有浏览器上的。两者都在计数时，显示限制得更厉害的那一个 |
| `otherUntil` / `otherRetryAfter` | 只有另一类浏览器同时也被锁定、账户在所有浏览器上都被锁定时才有值：那第二个锁定的结束时间和秒数（否则是 `null` / `0`） |

### `GET /api/users/records?user=<int>` *(v2.7)*
管理员，只读。用户 `user` 的学习记录，给用户管理打开的 **学习记录** 页面用。返回内容和该用户的 `GET /api/records` 一样（`{"records": [RecordSummary, …], "retention": 500, "days": [...]}`，最后做完的在前，保留的每一条记录；`days` 从 v3.9 起），多一个键 `user`：`{"id": <int>, "username": "<登录名>", "displayName": "<用户名>" | null}`。对每个账户都有效，包括其他管理员和调用者自己。`user` 必须是恰好一个查询参数，1–18 位 ASCII 数字（百分号编码会被解码）→ 否则 **400** `请求的格式不对。`；用户不存在 → **404** `这个用户不存在（可能已被删除），请刷新页面后再试。`。普通用户得到 **403** `只有管理员可以进行这个操作。`。

读取列表会写一条活动记录 `users.viewRecords`（对象：该用户的登录名，没有详情）；`HEAD` 不写，用 `offset` 大于 0 或 `page` 大于 1 要的后面几页也不写（页面本身两者都不发）。没有任何路由能删除、重考或复习另一个用户的记录，`GET /api/records`、`GET /api/record` 和 `POST /api/records/delete` 仍然只针对调用者自己。

### `GET /api/users/record?user=<int>&id=<int>` *(v2.7)*
管理员，只读。用户 `user` 的一条记录，和 `GET /api/record?id=` 的返回一样（`{"record": RecordSummary, "items": [...]}`），按能看到所有题库的查看者来返回，所以只有题目已经不存在时它才是 `null`，另外还有上面那个 `user` 键。`record` **没有** `sessionKey`，也**没有** `startedAt`（用户 AI 对话的键不会发出去）。`user` 和 `id` 都必须是恰好一个查询参数，1–18 位 ASCII 数字 → 否则 **400** `请求的格式不对。`；用户不存在 → **404** `这个用户不存在（可能已被删除），请刷新页面后再试。`；`id` 不存在，或者那条记录属于别的用户 → **404** `这条考试记录不存在（可能已被删除），请刷新页面后再试。`。成功的读取（不是 `HEAD`）会写 `users.viewRecords`，详情是 `{"record": <id>}`。

### `POST /api/users/create` *(v0.6)*
管理员。请求体：`{"username": "…", "password": "…", "role": "admin" | "user", "banks": "all" | [<题库 id>, …], "newBanks": <bool>, "canManageBanks": <bool>, "canDownloadBanks": <bool>, "ai": <bool>}`。*(v0.7)* `banks` 默认是 `[]`（管理员选好之前，新用户看不到任何题库），`newBanks` 默认是 `false`，`canManageBanks` 默认是 `false`；*(v1.6)* `canDownloadBanks` 默认是 `false`；*(v0.8)* `ai`（**AI+**）默认是 `false`。用 `ai: true` 创建用户时，也会记录 `user "<admin>" turned AI+ on for user "<name>"`；*(v0.8，第二轮)* AI+ 不可用时（见上面的 `aiAvailable`）它会被拒绝，回答 **409** `ai.serviceOff`，并且不创建用户。`ai: false` 或者不带 `ai` 照常工作。`"banks": "all"` 是一种简写：现在存在的所有题库，并且在没有给出 `newBanks` 时同时设置 `newBanks: true`。重复的 id 会被忽略。新账户是启用的，第一次登录时必须设置新密码。回答：和 `GET /api/users` 一样的 `{"users": [...]}`。

用户名（登录名）1–40 个字符（ASCII 字母、数字和 `. _ - @`，去掉首尾空格），不区分大小写地唯一；密码 8–128 个字符。*(v2.6)* 服务器的规则不变；**用户管理** 页面对新的登录名和改过的登录名要求填邮箱地址（`x@y.z`，没有空格）。登录名也不能是别的账户的显示名（不区分大小写）。新账户没有显示名：它在第一次登录时自己选。

| 回答 | 什么时候 |
|---|---|
| **400** `邮箱不对：1–40 个字符，只能用字母、数字和 . _ - @。`（v2.6 之前是 `用户名不对：…`） | 缺少 `username`、不是字符串，或不符合规则 |
| **400** `密码需要 8–128 个字符。` | `password` 太短或太长 |
| **400** `请求的格式不对。` | 缺少 `password` 或不是字符串；缺少 `role` 或不是 `admin` / `user`；`banks` 既不是 `"all"` 也不是整数列表；`newBanks`、`canManageBanks`、`canDownloadBanks` 或 `ai` 不是布尔值 |
| **400** `选择的题库中有不存在的（可能已被删除），请刷新页面后再试。` *(v0.7)* | `banks` 里有一个 id 不是现存的题库（或者不是正整数）；什么都不创建 |
| **409** `这个邮箱已经有人用了。`（v2.6 之前是 `这个用户名已经有人用了。`，它现在指显示名被占用） | 另一个账户用了这个登录名，或者 *(v2.6)* 把它用作显示名（不区分大小写） |
| **409** `{"error": "请先在 AI 设置里开启 AI+ 功能。", "code": "ai.serviceOff"}` *(v0.8，第二轮)* | AI+ 不可用时给了 `ai: true`。它在请求体通过验证之后（格式不对的 `ai` 仍然是 400）、写入任何东西或给密码做哈希之前检查 |

### `POST /api/users/update` *(v0.6)*
管理员。请求体：`{"id": <int>, "username"?, "role"?, "disabled"?, "banks"?, "addBanks"?, "removeBanks"?, "newBanks"?, "canManageBanks"?, "canDownloadBanks"?, "ai"?}`；没写的键保持不变。回答：`{"users": [...]}`。

- 停用账户或改角色会结束它的会话。改名、改 `banks`、`newBanks`、`canManageBanks`、`canDownloadBanks` 或 `ai` 不会结束会话；修改从这个用户的下一个请求开始生效。
- `ai` *(v0.8)* 开通或关闭用户的 **AI+ 功能**。它马上对下一个 AI 请求生效（后端检查每个 AI 请求），关闭时，正在为这个用户生成的回答会在大约 2 秒内停止；这个用户的 AI 对话和记忆保留。修改会记录为 `user "<admin>" turned AI+ on for user "<name>"`（或 `off`）。
- *(v0.8，第二轮)* AI+ 不可用时（ai-service 没有连接，或者 AI 设置里 AI+ 功能是关的），**任何带 `ai` 键的请求整个被拒绝**，回答 **409** `{"error": "请先在 AI 设置里开启 AI+ 功能。", "code": "ai.serviceOff"}`：不管是 `true` 还是 `false`，不管和保存的值相不相同，也不管是单独的还是和其他字段一起的。什么都不写入，也不记录日志。不带 `ai` 的请求不受影响。所有用户保存着的开关在 AI+ 不可用期间都保留，AI+ 恢复后重新生效。
- `banks` 替换所选的题库（一个 id 列表，`[]` = 一个都没有；或者 `"all"`，现在存在的所有题库，在没有给出 `newBanks` 时还会设置 `newBanks: true`）。只给 `newBanks` 时只改这个标记：取消它不会拿走这个用户已有的题库。
- *(v3.5)* `addBanks` 和 `removeBanks`（题库 id 的列表；不写或 `[]` = 不改）只改个别题库，不替换整个列表：结果是保存那一刻用户已有的题库，加上 `addBanks`，去掉 `removeBanks`。所以这期间新授予的题库会保留。它们不改变 `newBanks`，可以和除 `banks` 以外的任何字段一起发送。重复的 id、用户已经有的 `addBanks` id、已不存在或没有授予的 `removeBanks` id 都不算错误。和 `banks` 一起发送（哪怕是空列表）、两个列表里有同一个 id、或者不是整数列表 → **400** `请求的格式不对。`；`addBanks` 里的 id 不是现有题库，或者任一列表里有小于 1 的 id → **400** `选择的题库中有不存在的（可能已被删除），请刷新页面后再试。`。被拒绝时什么都不写入，其他字段也一样。`POST /api/users/create` 没有这两个字段。用户管理页用的就是它们。
- **400**：和创建时一样（`username`、`role`、`banks`、`newBanks`、`canManageBanks`、`canDownloadBanks`、`ai`；`disabled` 不是布尔值 → `请求的格式不对。`；缺少 `id` 或不是整数（布尔值不算） → `请求的格式不对。`）。
- **404** `这个用户不存在（可能已被删除），请刷新页面后再试。`。
- **409** `不能对自己的账户做这个操作。`：停用自己或改自己的角色时；`至少要保留一个启用的管理员。`：修改后就没有启用的管理员时；`这个邮箱已经有人用了。` *(v2.6；以前是 `这个用户名已经有人用了。`)*：别的账户把新的登录名用作登录名或显示名时。

所有检查都和写入在同一个事务里，所以两个请求不可能同时通过检查。

### `POST /api/users/password` *(v0.6)*
管理员。请求体：`{"id": <int>, "password": "…"}`。给另一个用户一个新的初始密码：他下次登录时必须设置新密码，他的会话都结束，他的 `xexam_device` Cookie 不再匹配，他的登录锁定也被清除。自己的密码要用 `POST /api/auth/password` 修改（在这里会得到 **409** `不能对自己的账户做这个操作。`）。其他错误：400（密码规则、请求体格式不对）、404（用户不存在）。

### `POST /api/users/delete` *(v0.6)*
管理员。请求体：`{"id": <int>}`。删除账户及其会话、学习记录（含详情）、答错统计、设置和所选的题库。*(v0.7)* 这个用户拥有的题库不会被删除：它们转到删除这个用户的管理员名下。*(v0.8)* 这个用户马上就不能再访问 AI 路由；ai-service 会在下一次对账时（10 分钟之内，或者管理员打开 AI 用户列表时）删除他的 AI 对话和记忆。删除自己或最后一个启用的管理员得到 **409**；id 不存在得到 **404**。

### `POST /api/users/unlock` *(v0.6)*
管理员。请求体：`{"id": <int>}`。把账户在所有浏览器上的登录状态全部清除（回到第 1 轮，5 次机会），不管是正在锁定，还是只是已经过了第 1 轮。它按用户 id 处理，所以改名后也有效，对自己的账户也有效。id 不存在得到 **404**。回答：`{"users": [...]}`。

### `GET /api/bank`
登录。`file` / `mtime` 是最近一次导入（用户能看到的题库）的文件名和时间；`questions` 只包含上架的题，来自用户能看到的所有题库，按题库 id（升序）分组，每个题库内按它自己的顺序；`sheets` 里每个工作表名带可用题数和已下架题数（不同题库里同名的工作表合在一起计数；每个题库各自的数字见 `GET /api/banks`）。*(v3.8)* 一个题库的工作表按各自第一道上架题的顺序排，和工作簿里一样；题全都下架了的工作表排在最后。题目的各个字段见 [openapi.yaml](../en/openapi.yaml) 里的 `Question`。
从 v0.5 起，每道题最后多一个键 `"bank": <题库 id>`（在 `row` 之后）。

一道题的键的顺序是 `kind, tag, stem, options, items, answer, translation, zh, [english, en,] [lang, ja,] explanation, mnemonic, note, [explain,] [figures,] id, sheet, row, bank`。方括号里的键只在有它们的题里出现，所以旧文件的输出和以前逐字节相同。从 v0.7 起只能导入六列格式，旧格式的题在每次启动时都会被下架，所以 `GET /api/bank` 里通常只有六列格式的题；旧的形式仍会出现在 `GET /api/record` 里，用于以前记录中已下架的题：

- **三列格式**（A 题目，B 中文，C 答案）：一个都没有。
- **四列格式**（A 英语，B 中文，C 日语，D 答案）：`english`（A 列的原文）和 `en`（按日语的结构拆开的英语）。`stem`、`options`、`items` 和 `answer` 来自 C 列的日语。
- **六列格式** *(v0.7)*（A 英语、B 中文、C 日语题目；D 英语、E 中文、F 日语答案和解析）：以英语为准，所以 `stem`、`options`、`items` 和 `answer` 是英语的，`"lang": "en"` 表明这一点；`zh`（B 列）和 `ja`（C 列）是按英语的结构拆开的另外两种语言（对不上时是 `null` 或没有）；`explain` 存每种语言的解析、记忆口诀和答案备注：`{"en": {"explanation", "mnemonic", "note"}, "zh": {…}, "ja": {…}}`，三样都没有的语言不出现。`explanation` / `mnemonic` / `note` 为旧客户端保留（有中文就用中文，否则用日语，再否则用英语）。热点题的 `tag` 是 `HOTSPOT`（旧格式里是 `ホットスポット`）。

`zh` / `en` / `ja` 里的热点题多一个键 `choices`：每个小项的选项，用这种语言写。

**图片** *(v3.7)*：题目或解析带图片的题有 `figures`，它是 `{"at", "lang", "hash", "w", "h"[, "alt"]}` 的列表：`at` 是 `stem`（题目）或 `explain`（解析），`lang` 是 `en`、`zh` 或 `ja`，`w` 和 `h` 是像素大小，`alt` 是 Excel 里写的替代文字（没有就不写）。图片本身不在这个回答里，要用题目的 `bank` 和这个 `hash` 向 `GET /api/figure` 取。没有图片的题没有这个键。`GET /api/record` 和 `GET /api/users/record` 里的题也带同样的列表。

### `GET /api/banks` *(v0.5)*
登录。一个题库就是一份导入的工作簿。用户能看到的题库，按 `id` 排序：

```json
{"banks": [{"id": 1, "name": "Kitchen basics", "filename": "Kitchen basics.xlsx", "legacy": true, "createdAt": "2026-11-10 14:00", "updatedAt": "2026-11-10 15:00", "total": 5, "inactive": 0, "sheets": [{"name": "Cooking", "usable": 3, "inactive": 0}, {"name": "Safety", "usable": 2, "inactive": 0}], "studied": 4, "records": 3, "ownerId": 1, "owner": "admin", "manageable": true, "categoryId": 1, "sort": 1}], "categories": [{"id": 1, "name": "Everyday life", "sort": 0}]}
```

- `name` 是新建题库时去掉 `.xlsx` 的文件名（已经有题库叫这个名字时，加上 ` (2)`、` (3)` ……）；更新题库会改 `filename` 和 `updatedAt`，从不改 `name`。
- `legacy`：存放 v0.5 之前数据的那个题库，也是不带 `X-Bank-Target` 的上传的目标。它的题目 id 是 [database.md](database.md) 第 4.1 节里的普通题目 id；其他题库都用限定在本题库内的 id，所以同一份工作簿可以导入成两个独立的题库。
- `total` = 上架的题，`inactive` = 已下架的题；`sheets` 按每个工作表第一道上架题的顺序排列，也列出题全都下架了的工作表（`usable` 为 0；*(v3.8)* 总在最后）。
- `studied` = 这个题库有统计的题有几道（上架或下架都算）；`records` = 有几条学习记录用到了这个题库。对管理员来说它们数的是所有用户的数据（也就是连同学习数据删除时会删掉的内容）；对其他人 *(v0.7)* 只数他自己的。
- `ownerId` / `owner` *(v0.7)*：把这个题库作为新题库导入的用户的 id 和用户名（v0.7 之前的题库属于第一个管理员）。只有管理员能得到这两项；其他用户只有在自己的题库上才得到 `ownerId`（否则是 `null`），`owner` 总是 `null`，所以题库列表从不透露别的账户。
- `manageable` *(v0.7)*：这个用户能不能更新和删除这个题库（管理员：总是能；可管理题库的用户：自己的题库；其他人：从不）。
- `categoryId` 和 `sort` *(v3.1)*，在 `manageable` 之后：题库所属的分类（`null` = 未分类）和它在所在分组里的位置（排好位置后是 1 到 n，`0` = 尚未排位）。一个分组里的题库按 `((sort = 0), sort, id)` 排序，所以从没排过位的题库排在已排位的后面。移动题库从不改变 `updatedAt`。
- `ai` *(v1.1)*，永远在最后，而且只有 AI 生成的题库才有：`{"source": "bank" | "scope" | "wrong" | "file", "from": [<这个用户能看到的来源题库的名称>], "author": "<登录名>", "made": <int>, "goal": <int>, "at": "…"}`；从文件生成的题库，在 `from` 之后还有 `file`（文件名）和 `mode`（`questions` 或 `material`），`questions` 时还有列表 `skipped`（没有导入的题的题号）。
- `categories` *(v3.1)*，顶层的键，在 `banks` 之后：`[{"id": 1, "name": "Everyday life", "sort": 0}]`，按 `(sort, id)` 排序。管理员得到每个分类；其他人只得到至少包含一个自己能看到的题库的分类（一个分类都没有时为空，这时每个页面都和以前一样）。见 [database.md](database.md) 第 4.11 节。
- 这个回答的 `ETag`（第 4 节的 `GET /api/bank`）也随分类和每个题库的位置变化，所以只改了顺序时已打开的页面也会刷新；`library` 戳不变（它只跟着题目）。

### `GET /api/figure?bank=<int>&hash=<32 位十六进制>` *(v3.7)*
登录。题目或解析的一张图片，和工作簿里的完全一样；`HEAD` 返回同样的头，不带正文。`bank` 和 `hash` 用题目里的（`GET /api/bank` 的 `figures`），各写一次；`hash` 是 32 位小写十六进制。

- **200**：图片的内容，带 `Content-Type: image/png`、`image/jpeg` 或 `image/gif`，以及 `Cache-Control: private, max-age=2592000, immutable`（30 天）和 `Cross-Origin-Resource-Policy: same-origin`。地址里有内容的哈希，所以图片换了，地址也会变。
- **400** `请求的格式不对。`：参数缺失、格式不对或写了两次。
- **404** `这张图不存在。`：题库不存在、用户不能看这个题库、题库里没有这张图，回答都一样。用户能不能看，每次请求都从数据库读取。
- 这个路由不算活动（不会延长会话），也不设置 Cookie。同时最多从数据库读取 8 张图片。

### `GET /api/dashboard`
*(v2.5；v2.6)* 已登录；只读（不写任何东西，也没有请求体）。主页仪表盘的两个块，来自两条查询：

```json
{"ranking": {"users": 12, "top": [{"rank": 1, "name": "Ann", "answered": 320, "correct": 290, "self": false}], "me": {"rank": 2, "answered": 300, "correct": 251}}, "wrongTop": {"items": [{"questionId": "1a2b3c4d5e6f", "bankId": 3, "wrong": 4, "attempts": 6}], "banks": [{"bankId": 3, "items": [{"questionId": "1a2b3c4d5e6f", "bankId": 3, "wrong": 4, "attempts": 6}]}, {"bankId": 1, "items": []}]}}
```

- **`ranking`**：来自逐题统计的累计数字（旧学习记录被清理后它仍然保留），范围是至少答过一题的未停用用户，包括管理员，所有题库。顺序：`correct` 降序，再 `answered` 升序，再用户 id。`users` 是上榜的用户数，`top` 有 0 到 5 项（v3.2；之前是 0 到 3 项）。`me` 一定存在：没有答题的用户 `rank` 为 `null`，两个数都是 0。
- **名字** 对每个查看者（管理员也一样）都由服务器决定。*(v2.6)* 设置了显示名的用户，以这个名字原样发给所有人。没有显示名的用户（`users.display_name` 为 NULL）：在查看者自己那一行（`self: true`）发完整的登录名，对别人按 v2.5 的规则：普通登录名完整显示，邮箱登录名只发出隐去中间的本地部分（第一个字符、`***`、最后一个字符；一两个字符是第一个字符加 `***`，空的是 `***`）。域名、用户 id 和邮箱地址从不发出。
- **`wrongTop`** *(v2.6，取代 `popular`)*：**调用者自己**最常错的题，*(v3.5)* 每个题库一份列表，只来自调用者自己的逐题统计（别的用户的统计从不计入，没有作答的考试项目在那里也不计），限于调用者能看到的题库里的**有效**题目。`banks` *(v3.5)*：这些题库里，调用者至少答过一道有效题目的，每个各有一项 `{"bankId", "items"}`，最近答过的题库在最前（时间精确到分钟；相同时，未掌握的错题多的在前，再按 id 从小到大）。一道题在错题本里的时候，才在它那个题库的 `items` 里：至少答错过一次，而且之后连续答对不到两次（`GET /api/progress` 的 `masterStreak`）；连续答对两次就移出，再答错又会回来。每个题库最多 5 项，按 `wrong` 降序，再按答对次数少的在前，再 `attempts` 降序，再按位置；`wrong` 和 `attempts` 是累计次数。练习过但没有未掌握错题的题库，`items` 是空的。`wrongTop.items` 和第一个题库的列表相同（没有题库时是 `[]`）；v3.4 及以前，它是所有题库合在一起、从所有答错过的题里选出的一份列表。只发 `questionId`、`bankId`、`wrong` 和 `attempts`：题干和答案由页面从 `GET /api/bank` 取。已停用和失去归属的题目不计入。
- 需要先改密码或先设置用户名的用户和其他路由一样得到 403；这个调用是一条普通的活动记录。

### `GET /api/progress`
登录。`questions` 是用户每道题的累计统计（答过几次、答对几次、答错几次、当前连续答对几次），只限于他能看到的题库；`history` 是他最近 60 条学习记录（数据库保留 500 条，见 `GET /api/records`），每条最后是 `kind` *(v0.7)*；`masterStreak` 是连续答对几次后移出错题本（2）。

```json
{"version": 1, "questions": {"1a2b3c4d5e6f": {"attempts": 3, "correct": 2, "wrong": 1, "streak": 2, "last": true, "at": "2026-11-10 15:10"}}, "history": [{"at": "2026-11-10 15:10", "sheets": ["Cooking"], "mode": "all", "total": 5, "correct": 4, "percent": 80, "seconds": 130, "kind": "exam"}], "masterStreak": 2}
```

### `GET /api/imports`
可管理题库。`{"imports": [{"id", "at", "filename", "added", "updated", "removed", "restored", "skipped", "total"}, …]}`，最新的 12 条在前。管理员得到所有导入；可管理题库的用户 *(v0.7)* 只得到导入到自己题库的那些。

### `POST /api/upload`
可管理题库。请求体是 .xlsx 文件的原始字节；可选请求头 `X-Filename` 带百分号编码的文件名。服务端：

1. 只凭**内容**判断是不是 .xlsx（魔数 + ZIP 结构 + 有工作簿 + 没有 DOCTYPE / 实体声明 + 解压后大小有上限）。空文件、旧的 `.xls`、损坏的文件、改了扩展名的文件，各有自己的中文说明。
2. 解析它。*(v0.7)* 解析器读出任何一道旧的三列或四列格式的题时，这次上传以 **400** `只能导入六列格式（A–C 列：英文、中文、日文题目；D–F 列：英文、中文、日文答案）。这个文件是旧的三列或四列格式，请改成六列格式后再导入。` 被拒绝，新建题库和更新题库都一样；什么都不暂存，待确认槽位也不受影响。日志里会记一行带文件名的英语日志。
3. 生成预览，把解析结果放进内存里**上传者自己的待确认槽位**（再上传一次就替换它；别人的槽位永远不碰），30 分钟内有效。
4. **不写数据库。**

返回预览（`added / updated / unchanged / restored / removed / skipped / usable`、每个工作表的详情，以及读不出来的行和原因）和一次性确认码 `token`：

```json
{"sheets": [{"name": "Cooking", "total": 3, "usable": 3, "skipped": [], "added": 3, "updated": 0, "removed": 0, "restored": 0, "skippedMore": 0, "skippedCount": 0}], "added": 3, "updated": 0, "unchanged": 0, "restored": 0, "removed": 0, "skipped": 0, "usable": 3, "removed_samples": [], "removed_stats": 0, "filename": "Kitchen basics.xlsx", "token": "…"}
```

每个工作表最多列出 30 个读不出来的行（`skipped`，每个是 `{"row", "reason"}`）；`skippedMore` 是还有几个，`skippedCount` 是一共几个。*(v3.8)* 能读成两种意思的行（有两组都可能是选项，或者答案说不清是哪些选项）算读不出来，从不去猜；这种单元格该怎么写，见 [usage.md](usage.md) 第 12 节。

**提醒** *(v0.7)*：中文（E 列）或日文（F 列）答案和英文答案（D 列）不一致的行仍然会导入，用的是英文答案，并作为提醒列出来。只有这时才会出现这些键，所以没有提醒的预览和以前版本的键完全一样：有提醒的工作表多一个 `warnings`（最多 30 个 `{"row", "reason"}`，紧接在 `restored` 之后），并在最后多 `warningsMore` 和 `warningsCount`；整个预览在 `removed_stats` 之后多一个提醒总数 `warnings`。原因是 `E 列的中文答案和 D 列的英文答案不一致（已按英文答案导入）`，F 列的日文答案也是同样的写法。*(v3.8)* 又有三种原因用同样的键，这样的行也会导入：`B 列的中文题目和 A 列对不上（选项或小项不同），这道题不会显示中文`，C 列的日文题目也是同样的写法，以及 `A 列有一个选项里夹着以「A.」开头的一行，请检查选项有没有读错`。

**图片** *(v3.7)*：预览还会说明工作簿里哪些图片会用上。和提醒一样，有内容时才出现这些键。

- 带图片的工作表多一个 `figures`，是 A 到 F 列各有几张图的六个数，例如 `[2, 0, 0, 15, 15, 15]`。有说明的工作表多一个 `figureNotes`（最多 30 个 `{"cell", "code"[, "w"]}`），还有更多时再加 `figureNotesMore`，以及 `figureNotesRefused`：这个工作表一共有多少张图不会导入。`cell` 例如 `E12`；说的不是某一个单元格时为空。
- **不会导入的**（排在前面）：`format`、`tooLarge`、`pixels`、`tooMany`、`total`、`outside`、`noCell`、`inCell`、`hidden`、`linked`、`broken`、`drawn`。**会导入、但最好看一眼的**：`cropped`、`small`（带宽度 `w`）、`several`。各自的意思见 [usage.md](usage.md) 第 12.6 节。题目本身总会导入。
- 整个预览在 `removed_stats` 和 `warnings` 之后多 `figures`（会用上的图片数）和 `figuresLost`（至少在一种语言里，题目或解析的图会全部失去的题数）。确认导入的回答也有同样的键。

**目标题库** *(v0.5)*：可选请求头 `X-Bank-Target` 说明文件导入到哪个题库。不管哪种情况，预览的键都一样；它只和目标题库比较。

| `X-Bank-Target` | 意思 |
|---|---|
| 没有 | 和 v0.4 完全一样，对旧题库（legacy）导入（确认时如果还不存在就新建） |
| `new`（忽略首尾空格和大小写） | 确认时新建一个题库，所有者是上传者；预览里每道可用的题都算 `added` |
| 题库 id，`^[0-9]{1,18}$`（忽略首尾空格） | 更新（替换）那个题库；id 不存在 → **404** `这个题库不存在（可能已被删除），请刷新页面后再试。` |
| 其他任何值 | **400** `上传目标不对，请刷新页面后再试。` |

这个请求头在守卫和大小限制之后、解析文件之前读取。可管理题库的用户只能更新自己的题库 *(v0.7)*：别人的现存题库（对不带这个请求头的上传来说，也包括旧题库） → 在解析文件之前就回答 **403** `这个题库不是你上传的，只能更新或删除你自己上传的题库。`。被拒绝的上传不碰待确认槽位。

**内存额度** *(v0.7)*：每个管理员和可管理题库的用户都有一个槽位，而一份接近解析器上限的工作簿解析后会占用超过 100 MB，所以所有暂存的预览共用一个 192 MiB 的额度（按内容估算，包括图片；v3.7 之前是 128 MiB）。暂存新的上传时，先丢掉过期的预览，总量仍超过额度时，再丢掉别的用户最早的预览。最新的上传总会保留。预览被丢掉的用户在确认时得到 **409**，和过了 30 分钟一样。*(v3.8)* 过期的预览一分钟内就会从内存里清掉，不用等到有新的上传。

其他回答：**413** `文件太大了（最大 80 MB）。…`（v3.7 之前是 20 MB）；**400** 加上文件被拒绝的原因（不是 .xlsx、已损坏、解压后太大、解析时间太长、旧格式等）。

### `POST /api/import/confirm`
可管理题库。请求体是 `{"token": "…"}`，另有两个可选的键：*(v3.4)* `"categoryId": <int>|null` 和 *(v3.8)* `"slim": <bool，默认 false>`。

- *(v3.4)* `categoryId`（管理员）把**新建**的题库放进这个分类；不带或为 `null` 时和以前一样进未分类。只有暂存的上传要新建题库时才用它（更新时题库的分类不变，但仍会检查这个值）。不是整数 → **400** `请求的格式不对。`；不是管理员却带了分类 → **403** `只有管理员可以进行这个操作。`；分类不存在（包括 0、负数和超出范围的数）→ **404** `{"error": "这个分类不存在（可能已被删除），请刷新页面后再试。", "code": "banks.categoryNotFound"}`。这三项检查都在查看确认码**之前**进行，所以不会用掉确认码：预览保留，管理员重新选择即可。因此，确认码已过期且分类也被删时，第一次得到的是 404，再确认一次才得到下面的 409。检查之后、写入之前分类被删的，新题库留在未分类，导入照常成功。带不带 `categoryId`，响应都一样。
- *(v3.8)* `"slim": true` 时回答不含 `bank`，也就是整个题库；应用会带上它，然后自己读 `GET /api/bank`。不是布尔值 → **400** `请求的格式不对。`，在查确认码之前就判断。

- 确认码是一个 128 位的随机数（22 个字符），**只能用一次**。它只能确认调用者自己待确认的上传：错误的确认码、别的用户的确认码或含非 ASCII 字符的确认码都当作「无效」，不会消耗待确认的内容；过期（或被丢掉）的预览无法找回。这些情况一律 → **409** `这次上传的预览已经过期或已被处理，请重新上传。`。
- 导入在**一个事务**里完成：要么全部成功，要么题库保持不变（**500** `写入数据库失败，题库没有任何改动。`）。
- 这份文件里一道可用的题都没有 → **400** `这份文件里没有读到任何可用的题，没有导入。`。
- *(v0.7)* 暂存的工作簿里有旧的三列或四列格式的题时，这里也会在写入任何东西之前拒绝它（**400**，提示和上传时一样）。
- *(v3.8)* 目标题库在预览之后被改过，照这样导入会下架比预览里说的**更多**的题时，什么都不写入 → **409** `{"error": "这个题库在预览之后被改过，请重新上传并再看一次预览。", "code": "banks.previewStale"}`。确认码也用掉了。

导入规则（文件被当成**目标题库的完整内容**）：第一次出现的题新增；改过的题更新；这个题库里有、文件里找不到的题**下架**（学习记录保留）；下架的题再次出现时自动恢复。其他题库永远不碰。

响应：`{"result": <和预览一样的结构，但没有 filename / token>, "bank": <GET /api/bank，按用户看到的>}`（`slim` 为 `true` 时没有 `bank`）。只有上传时带了 `X-Bank-Target`，后面才再多一个键：`"bankId": <新建 / 更新的题库 id>`（这样 v0.4 的响应保持逐字节相同）。目标题库在预览之后被删除 → **404** `这个题库不存在（可能已被删除），请刷新页面后再试。`；它现在属于别人了（被删除用户的题库转给了管理员） → **403** `这个题库不是你上传的，只能更新或删除你自己上传的题库。`。这两种情况都什么都不写入，确认码也用掉了。

### `POST /api/import/cancel`
可管理题库。丢掉调用者自己待确认的上传（别的用户的上传保留）。不需要确认码。*(v3.8)* 可以带 `{"token": "…"}`：只有待确认的正是这个确认码的上传时才丢掉，所以在一台设备上离开页面，不会丢掉另一台设备上更新的上传。不带它（或它不是字符串）时，不管待确认的是哪一个都丢掉。回答始终是 `{"ok": true}`。

### `GET /api/banks/download?id=<int>&format=xlsx|docx` *(v1.6)*
可下载题库（管理员，以及有 **下载题库** 权限的普通用户）。把一个题库作为文件下载；`HEAD` 回答同样的响应头，没有正文。查询参数：`id` 是题库 id，`format` 是 `xlsx` 或 `docx`；`id` 或 `format` 缺少或写错、格式不认识，或者一个键给了两次，都是 **400** `请求的格式不对。`。

- **`xlsx`**（`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`）：六列的导入格式，题库的每个工作表对应一个工作表，按题目的顺序，每行一道题。把文件再导入（作为新题库或更新）得到相同的题目；导出再导入有测试。
- **`docx`**（`application/vnd.openxmlformats-officedocument.wordprocessingml.document`）：标题是题库名，然后是每个工作表的英文，再是中文，再是日文，每种语言另起一页，使用 Word 内置的标题样式，标出正确选项，并写出答案、解析、助记和备注。
- **图片** *(v3.7)*：两种文件都带题目和解析的图片，内容不变。在 Excel 里，每张图缩小（最大 80 × 40 像素）放在原来的单元格上，里面还是原图，所以再导入时全部显示「没变化」。在 Word 里，图片放在题目文字之后、解析之前，最大 12 × 14 厘米。用 `langs` 选语言时，其他语言的图片不放进去；选的语言都没有图时，放入程序会显示的那一张。没有图片的题库，下载的文件和以前一样。
- 只导出上架的题（已下架的不导出）；一道上架的题都没有的工作表也不导出。文件名是题库名加 `.xlsx` 或 `.docx`，用 `Content-Disposition: attachment` 发送，同时带 `filename` 和 `filename*`（题库名不是可打印的 ASCII 时，普通的 `filename` 是 `xexam-bank-<id>.<ext>`）。
- 不存在的题库和用户看不到的题库，都回答 **404** `这个题库不存在（可能已被删除），请刷新页面后再试。`。没有权限的普通用户在读取任何东西之前就得到 **403** `你没有下载题库的权限，请联系管理员。`；每个请求都从数据库读取这个权限。
- 文件在数据库锁之外、在一个阻塞任务里生成，和导入解析器共用并发名额；生成失败是 **500** `服务器内部出错，请稍后再试。`。
- 成功的下载（`HEAD` 不算）写一条活动记录 `bank.download`（对象：题库名；详情 `{"format", "sheets", "questions"}`）和一行运行日志。

### `POST /api/banks/delete` *(v0.5)*
可管理题库。请求体：`{"id": <int>, "withRecords": <bool，默认 false>, "slim": <bool，默认 false>}`。在一个事务里删除这个题库的题目（上架的和已下架的）、导入记录、用户对它的访问权以及题库本身。`withRecords: true` 时还删除这个题库的学习数据：这些题的统计（错题本）、它们每道题的详情，以及所有用到这个题库、又没有用到任何现存题库的学习记录（通常就是只用了这个题库的记录；还用了一个早先已删除的题库的记录也会删掉，而不是留下一条空记录）。*(v3.8)* 还留有其他题库的题的记录，`total`、`correct` 和 `percent` 按留下的题重新计算；它仍然写着被删除的题库的名字。不带 `withRecords` 时，学习记录和统计都保留；它们的详情里这些题显示为已删除。

- 管理员可以删除任何题库，`withRecords` 删除的是**所有**用户的学习数据。
- 可管理题库的用户 *(v0.7)* 只能删除自己的题库（否则 **403** `这个题库不是你上传的，只能更新或删除你自己上传的题库。`，什么都不写入），`withRecords` 只删除**他自己**的学习数据；其他用户的记录保留，里面的题显示为已删除。

所有用户中以这个题库为目标的待确认上传（针对这个 id 的上传，或者这个题库是旧题库时不带 `X-Bank-Target` 的上传）都会被丢掉。

响应：`{"banks": [...], "bank": <GET /api/bank>, "progress": <GET /api/progress>}`，三者都是调用者看到的样子。*(v3.5)* 带 `"slim": true` 时，回答里不含 `bank`（整个题目数据）：`{"banks": [...], "progress": {...}}`；要删除多个题库时，像程序那样在最后读一次 `GET /api/bank` 就行。缺少 `id` 或不是整数（布尔值不算整数），或有 `withRecords` 或 `slim` 但不是布尔值（什么都不会删除）→ **400** `请求的格式不对。`；id 不存在 → **404** `这个题库不存在（可能已被删除），请刷新页面后再试。`。

### `POST /api/attempt`
登录。请求体是 `{"results": [{"id": "…", "correct": true, "answer": ["B"]}], "sheets": ["…"], "mode": "all", "seconds": 123, "kind": "exam"}`。

清洗规则：`results` 必须是列表（否则 **400** `成绩的格式不对`），最多 10,000 项（*v3.8*；超过 → **400** `一次最多保存 10000 道题的成绩`；v3.7 及以前只读前 2000 项）；每一项要有字符串 `id`（截到 64 个字符）和布尔值 `correct`，其他项丢掉；一项都不剩时 → **400** `没有成绩可保存`。`sheets` 最多保留 1000 个字符串（*v3.8*；以前是 50 个；每个截到 80 个字符）；`mode` 不是 `all / weak / retry` 时按 `all` 处理；`seconds` 限制在 0 到 604800 之间，异常值按 0 处理。**服务端信任 `correct`**；判分在浏览器里进行（见 [security.md](security.md)）。

*(v0.7)* `kind` 是 `"exam"`（默认值，没有或为 `null` 时也是它）或 `"practice"`；其他值 → **400** `成绩的格式不对`。两种都计入同样的 500 条保留记录，也都用每一道答过的题更新统计（错题本）。**没有作答**的题（不正确，也没有答案）仍然计入 `total` 和 `percent`，但不计入统计：不算答错，不进错题本，连对也不中断。考试从 v1.1 起就是这样，*(v3.8)* 练习里从没核对过的题也一样。

*(v1.1)* 考试可以带 `"limit"`（限时，60 到 36000 的整数秒）和 `"end"`（`"submit"`；有有效 `limit` 的考试时间用完时是 `"timeUp"`）。其他值按不限时和 `submit` 处理；练习两者都没有。

*(v0.5)* 每个结果可以带一个可选的 `answer`，只为以后能回顾这条记录而保存：一个最多 64 个元素的 JSON 数组，每个元素是最多 8 个字符的字符串、0–999 的整数或 `null`（`["C"]`、`["A", "D"]`、`[0, 1, null]`）。其他形式都按「没有答案」保存；结果本身仍然接受。服务端为每个计入的结果保存一行详情，外加题目所在题库的快照，并只保留这个用户最新的 **500** 条记录（更早的连同详情一起删除）。

*(v0.9)* 请求体还可以带 `"key"` 和 `"startedAt"`，说明这条记录是从哪一场练习或考试保存的，这样 AI+ 功能就能把这一场的回答放在同一个对话里（第 5.5 节）。`key` 是正好 32 个小写十六进制数字的字符串（浏览器为每一场新生成一个）；`startedAt` 是 1 到 4102444800 的整数（Unix 秒，这一场开始的时间）。**两者各自单独判断**：缺少或无效的那一个（长度不对、有大写或非十六进制字符、用字符串发来的数字、小数、`null`、超出范围的值）按 `NULL` 保存，请求从不因此被拒绝，所以旧的客户端照常工作。v0.9 之前保存的记录，或没有有效 `key` 的记录，没有它。

**同一场保存两次。** *(v1.3)* 重复的保存（`key`、开始时间和种类都相同）什么都不写，回答和第一次一样，再加 `"duplicate": true`。*(v3.8)* 重复的那次答案和已保存的记录不同时（这一场在两台设备上都做完了），后面再加 `"differs": true`：以第一次的成绩为准。*(v3.8)* 服务器上有这个 `key` 的没做完的一场时（`POST /api/study/saved`），用那里的开始时间，不用发来的，所以两台设备时钟不同也只会存成一条记录。保存成功后，这一场在每台设备上都结束。

*(v3.8)* 可选的 `"ago"` 是这一场在多少秒以前做完的（0 到 2592000 的整数，即 30 天），用于离线时留下、后来才发出的成绩。记录和统计都用那个时间。这期间又答过一次的题，只增加它的计数；时间、最近一次的答案和连对都以较新的那次为准。不是这样的整数就按 0 处理，请求从不因此被拒绝。

**只计入还存在的题** *(v0.7)*。题目已经不在了（考试期间它的题库被删除，或 id 是编造的），或者属于用户不能看到的题库，这样的结果不计入统计、详情、`total` / `correct` / `percent` 和题库快照。已下架的题（后来的导入里没有它）仍然存在，照常计入。然后：

- 有一部分结果没计入：用其余的结果保存记录，`sheets` 只列出计入的题所在的工作表（按发来的顺序），回答最后多一个 `"notCounted": [<没计入的 id>]`。
- 一个都不剩：什么都不保存，**409** `这场考试的题目已经被删除，成绩没有保存。`。

回答是这个用户的 `GET /api/progress`，再按这个顺序加上需要时才有的 `notCounted`（有结果没计入）、`duplicate` 和 `differs`；`GET /api/progress` 本身从来没有它们。重复保存的回答里，`notCounted` 还可能列出第一次保存之后连同记录一起删除的题。*(v0.9)* 回答以 `"recordId"` 结尾，永远在最后：刚保存的那条记录的 id（就是 `GET /api/records` 列出的 `id`），所以浏览器不用再去猜。

`percent` 用**四舍六入五成双**（Python 的 `round`）：8 题对 1 题是 12，不是 13。

### `GET /api/records` *(v0.5)*
登录。`{"records": [RecordSummary, …], "retention": 500, "days": [["2025-12-31", 2, 3, 2], ["2026-01-01", 1, 0, 0]]}`，这个用户的记录，最后做完的在前（*v3.8*：先按 `at`，再按 `id`；以前只按 `id`，所以晚发来的成绩看起来像是最新的）。RecordSummary 是：

```json
{"id": 7, "at": "2026-11-10 15:10", "banks": [{"id": 1, "name": "Kitchen basics", "deleted": false}], "sheets": ["Cooking"], "mode": "all", "total": 5, "correct": 4, "percent": 80, "seconds": 130, "answered": 5, "detail": true, "kind": "exam"}
```

`banks` 是保存记录时的快照，题库还在时显示它现在的名字（题库没了就是 `deleted: true`）。`detail` 表示有没有每道题的详情（v0.5 之前保存的考试没有）；`answered` 是有答案的详情行数，没有详情时是 `null`。`kind` *(v0.7)* 是 `exam` 或 `practice`（v0.7 之前的记录都是考试）。*(v1.1)* 考试在 `kind` 之后还有 `ended`（`submit` 或 `timeUp`）和 `unanswered`（没有作答的题数），限时的考试在它们之前还有 `limit`（秒）；v1.1 之前保存的考试和练习没有这三个键。500 条的上限按保存的先后（`id`）计算。

`days` *(v3.9)*：学习日 `[[日期, 记录数, 答过的题数, 答对的题数], ...]`，最早的在前，一天都没有时是 `[]`：最近 53 周（371 天，服务器时间）；目前连续学习的日子开始得更早时，一直到它开始的那一天，每天都有。不再保留的记录也算在内。

### `GET /api/record?id=<int>` *(v0.5)*
登录。`{"record": RecordSummary, "items": [{"seq": 0, "questionId": "…", "answer": ["C"], "correct": true, "question": {…}}]}`。`answer` 是保存的数组或 `null`；`question` 和 `GET /api/bank` 里的题完全一样，最后再加一个 `"active": <bool>`（包括已下架的题）；题目已经不存在，或者 *(v0.7)* 属于用户不能看到的题库时是 `null`（不发送它的文字）。*(v1.1)* 考试里没有作答的题，在 `question` 之前有 `"unanswered": true`。
*(v0.9)* 这个路由的 `record`，而且只有这个路由的（`GET /api/records` 和其他列出记录的回答不变），以 `"sessionKey"`（保存的场次键，或 `null`）和 `"startedAt"`（Unix 秒，或 `null`）结尾：学习记录页面用它们找到这条记录的 AI 对话。
`id` 必须正好是一个查询参数，1–18 位 ASCII 数字（会解码百分号编码），否则 → **400** `请求的格式不对。`；id 不存在，或是别的用户的记录 → **404** `这条考试记录不存在（可能已被删除），请刷新页面后再试。`。

### `POST /api/records/delete` *(v0.5)*
登录。请求体二选一：`{"id": <int>}`（删除这条记录和它的详情；每道题的统计，也就是错题本，以及学习日都**不**变）或 `{"all": true, "withStats": <bool，默认 false>, "upTo"?: <记录 id>}`（删除这个用户的所有记录和详情；`withStats: true` 时还清空他的统计和学习日，等于 `POST /api/reset`）。*(v3.8)* 带了 `upTo`（整数，至少 1）时，只删除 `id` 不大于它的记录，所以另一台设备在这期间保存的记录会留下；`withStats` 仍然清空全部统计，学习日则根据留下的记录重新算起。只会删除调用者自己的记录。
响应：`{"records": [...], "retention": 500, "days": [...], "progress": <GET /api/progress>}`（`days` 从 v3.9 起，和 `GET /api/records` 里的一样）。其他任何请求体（既没有 `id` 也没有 `all`、两者都有、`all` 不是 `true`、`withStats` 或 `upTo` 和 `id` 一起出现、类型不对） → **400** `请求的格式不对。`；id 不存在 → **404** `这条考试记录不存在（可能已被删除），请刷新页面后再试。`。

### `POST /api/reset`
登录。清空调用者的学习记录（含每道题的详情）、每道题的统计和学习日 *(v3.9)*；题库和其他用户都不受影响。回答：他（现在已经空了的）`GET /api/progress`。

### `GET /api/settings` / `POST /api/settings` / `POST /api/settings/reset` *(v0.5)*
登录。设置按用户保存在数据库里（重启和更新容器、清除浏览器缓存、换浏览器之后都还在）：

```json
{"theme": "system", "uiLang": "en", "autoAdvance": false, "questionLang": "en", "answerFx": true, "push": true, "tz": "auto", "handMode": true, "uiLangSet": false, "stored": []}
```

| 键 | 取值 | 默认 |
|---|---|---|
| `theme` | `system` · `light` · `dark` | `system` |
| `uiLang` | `en` · `zh` · `ja` | `en` |
| `autoAdvance` | `true` · `false` | `false` |
| `questionLang` | `ja` · `zh` · `en` | `en`（*v2.6*；以前是 `ja`） |
| `answerFx` | `true` · `false` | `true`（*v3.0*） |
| `push` | `true` · `false` | `true`（*v3.1*）：这个账号的通知，所有设备同步 |
| `tz` | `auto` 或 IANA 时区名（1–64 个字符，由 `A–Z a–z 0–9 _ + - /` 组成，并且服务器认识） | `auto`（*v3.1*）：通知发送时间段所用的时区；`auto` = 设备上报的时区 |
| `handMode` | `true` · `false` | `true`（*v3.9*）：手写风格，`false` = 普通文字（**Aa** 按钮；设置 → **文字**） |

*(v2.6)* `questionLang` 是**题目默认语言**：每次考试或练习都从它开始，答题页上的语言切换只改变那一次（和保存在浏览器里的这次答题一起保存，从不发到这里）。从没保存过 `questionLang` 的用户得到新的默认值 `en`；已保存的值保持不变。

*(v3.1)* `push` 是账号的通知开关（没有这一行表示开启；设置 → **通知**），`tz` 是计算各类通知发送时间段所用的时区（个人资料 → **时区**）。`POST /api/settings/reset` 对两者都不改动。回答按表里的顺序列出这些键。

*(v3.9)* `handMode` 属于账户；v3.8 及以前，每个浏览器各记各的。

三个回答的末尾有两个键，它们不是设置，也不能写入：

- *(v3.8)* `uiLangSet` 说明这个用户有没有保存过界面语言。它是 `false` 时，页面可以继续用访客登录前选的语言。
- *(v3.9)* `stored` 列出这个用户保存过值的键，按表里的顺序；从没改过任何设置的账户是 `[]`。选过的值就算等于默认值，也会列出。访客在登录页上选的主题和风格，页面只对不在这份列表里的键沿用，而且只有一次。

`GET` 返回默认值合并上保存的值（保存的值无效时忽略它）。`POST /api/settings` 接受这些键的任意子集，返回完整的设置；未知的键忽略；已知的键取值无效 → **400** `设置的值不对。`，什么都不写入。`POST /api/settings/reset`（请求体 `{}` 或空）把 `theme`、`uiLang`、`autoAdvance`、`answerFx` 和 `handMode` *(v3.9)* 恢复成默认值，保留 `questionLang`、`push` 和 `tz`，返回完整的设置。它把 `uiLang` *(v3.8)*、`theme` 和 `handMode` *(v3.9)* 的默认值存成用户的选择，所以之后 `uiLangSet` 是 `true`，`stored` 里有这三个键；`autoAdvance` 和 `answerFx` 不再保存。

### `GET /api/logs` *(v0.7)*
管理员。**系统日志** 页面显示的日志：后端启动以来记录的最近 2000 行，只保存在内存里（重启后又是空的；什么都不写进数据库）。它们就是 `docker compose logs backend` 显示的那些行（经过同样的 `XEXAM_LOG` 过滤），再加上启动和关闭时的状态行，*(v0.8)* 再加上 ai-service 发来的行（`target` 是 `xexam_ai_service`，消息以 `AI: ` 开头；它们不在 `docker compose logs backend` 里）。日志行用用户名指代用户（`user "admin" updated user "alex"`），从不用 id，也从不写没有账户的、输入的名字；日志行从不包含密码、令牌、Cookie 的值或题目文字。

查询参数，两个都可选：

- `after=<seq>`：只返回这个序号之后的行（1–19 位 ASCII 数字）。
- `boot=<id>`：客户端上次读到的回答里的 `boot`（1–64 个 `A-Z a-z 0-9 _ -` 字符）。

```json
{"lines": [{"seq": 41, "time": "2026-11-10 15:10:02", "level": "info", "target": "xexam_backend::api::auth", "message": "user \"admin\" signed in"}], "last": 41, "dropped": false, "boot": "Xq3v9T0bLm2k"}
```

- `lines`：最早的在前。`seq` 每行加一，每个后端进程都从 1 开始；`time` 是带秒的本地时间；`level` 是 `error`、`warn`、`info`、`debug` 或 `trace`；`target` 是记录它的模块；`message` 是文字加上它的字段（超过 4000 个字符会截断）。
- `last`：最新一行的序号（还没记录任何东西时是 0），也就是下一次轮询的 `after`。
- `dropped`：比 `after` 新的行（没有 `after` 时：从第 1 行起）在能返回之前就已经被挤出缓冲区时是 `true`。
- `boot`：这个后端进程的随机 id，也就是下一次轮询的 `boot`。
- 没有 `after` 时返回保留着的所有行。重启后序号从 1 重新开始，所以比 `last` 大的 `after`，或者不是这个进程的 id 的 `boot`，都按没有 `after` 处理：返回保留着的所有行。
- `after` 或 `boot` 格式不对、为空或出现两次 → **400** `请求的格式不对。`。其他参数忽略。

任何人不用登录就能引起的日志行（被拒绝的请求、失败的登录、没有账户的用户名被锁定）最多每分钟汇总一次（第 3 节），所以它们挤不掉其他日志。

### `POST /api/shutdown`
管理员。只有用 `--allow-shutdown` 启动时才可用（Windows 上双击 `start.bat`）；否则 **403** `在 Docker 里请用 docker compose stop 停止容器。`。在 Docker 里一律 403；在那里请用 `docker compose stop`。

### 设备 *(v3.1)*

设备就是某个用户的某个浏览器，靠随机 cookie `xexam_did` 认出（见 [database.md](database.md) 第 4.10 节）。每个列出设备的回答都用这个对象（`DeviceJson`，键按这个顺序）：

```json
{"id": 12, "current": true, "state": "active", "ua": "Mozilla/5.0 (iPhone; …)", "app": true, "createdAt": "2026-11-28 09:00:00", "signinAt": "2026-11-28 09:00:00", "signinIp": "203.0.113.7", "signinLocation": {"country": "XX", "region": null, "city": null}, "activeAt": "2026-11-28 10:15:42", "activeIp": "203.0.113.7", "activeLocation": null, "push": true}
```

- `state`：`active`（设备有一个没到期的会话）、`signedOut`（没有这样的会话，并且设备被显式退出过）、`expired`（其余情况：登录到期了；设备留在列表里，继续接收通知，直到 30 天没有使用）。`current` 只对发出请求的会话所在的设备为 `true`（从会话行读取，从不从 cookie 读取）。
- 在“显示登录信息”的眼睛关着时，`signinIp` / `activeIp` 和两个地点都是 `null`（用户自己的列表和管理员看到的一样）。`ua` 是清理后的 User-Agent，页面把它变成名称。`push`：设备有订阅，**并且** 账号开关是开的，**并且** 订阅有效（用户启用、设备没有退出登录且 30 天内用过、服务器密钥是当前的）。
- 列表顺序：当前设备排第一，然后按最近活动，新的在前。

**`GET /api/devices`**（登录）→ `{"devices": [DeviceJson], "signinInfo": true|false}`：调用者自己的各种状态的设备。

**`POST /api/devices/hello`**（登录）`{"tz": 字符串|null, "app": 布尔, "permission": "granted"|"denied"|"default"|"unsupported"}` → `{"device": DeviceJson}`。应用在每次登录后启动时，以及回到前台且离开已超过一小时时发送。`tz` 是有效的 IANA 时区名时才保存（否则存 `null`），`app` 表示是否以安装的应用 运行。`permission` 不是 `granted` 时，删除这台设备的推送订阅（活动 `settings.pushOff`）。v3.1 之前（或旧程序）创建的会话在这里关联到它的设备，浏览器没有 cookie 时回答里会带上新的 `xexam_did` cookie。如果这个浏览器上次是别的用户登录的，那个用户在这个浏览器上的推送订阅和排队中的推送会在这里被删除（登录时也一样）：浏览器属于最后登录的账号。缺键或类型错误 → **400** `请求的格式不对。`。

**`POST /api/devices/signout`**（登录）`{"id": <整数>}` → `{"devices": [...], "signinInfo": 布尔}`。让调用者的另一台设备退出登录：删除它的会话、推送订阅和排队的推送，这一行保留为 `signedOut`。不是调用者自己的设备 → **404** `这台设备不存在（可能已退出登录），请刷新页面后再试。`（`devices.notFound`）；当前这台设备 → **409** `不能在这里退出当前这台设备，请用菜单里的「退出登录」。`（`devices.current`）。活动 `auth.signoutDevice`。

**`POST /api/devices/signout-others`**（登录；请求体 `{}`）→ `{"devices": [...], "signinInfo": 布尔, "count": <整数>}`：让其他所有设备退出登录（`count` 是原来有会话或订阅的设备数）。活动 `auth.signoutOthers`。

**`GET /api/users/devices?user=<整数>`**（管理员；`user` 是 1 到 18 位数字）→ `{"user": {"id", "username", "displayName"}, "devices": [...], "signinInfo": 布尔}`；用户不存在 → **404** `这个用户不存在…`。不记录任何东西。管理员能看到设备的推送状态，但没有任何路由可以替用户开关通知。

**`POST /api/users/devices/signout`**（管理员）`{"user": <整数>, "id": <整数>|null}` → 和上面的 `GET` 同样的回答。有 `id` 时让该用户的那台设备退出（不是他的设备 → **404** `devices.notFound`；是调用者自己正在用的设备 → **409** `devices.current`）；`id` 为 `null` 时让该用户的所有设备退出（用户是调用者本人时，除当前设备外）。活动 `users.signoutDevice`（`{"all": 布尔, "count": <整数>}`，对象：该用户的登录名）。

### 推送 *(v3.1)*

工作方式见 [database.md](database.md) 第 4.12 节和 [architecture.md](architecture.md) 第 5 节。浏览器的密钥从不离开后端，请求里也不能带下面这些键以外的东西。

**`GET /api/push/config`**（登录；不算活动）→ `{"publicKey": "<87 个字符，65 字节未压缩 P-256 点的 base64url>"|null, "keyId": "<16 位十六进制>"|null, "courier": true|false}`。推送关闭时（密钥文件读不出来）`publicKey` 是 `null`：设置里会写“服务器目前无法发送通知”，引导里的通知这一步也会换成这句话。`courier` 在最近 60 秒内 ai-service 来取过推送任务时为 `true`。

**`POST /api/push/subscribe`**（登录）`{"endpoint": "https://…", "keys": {"p256dh": "…", "auth": "…"}, "expirationTime": <数字>|null, "keyId": "<16 位十六进制>"}` → `{"device": DeviceJson}`。按这个顺序检查：形状（**400** `请求的格式不对。`）；`keyId` 等于服务器当前的密钥 id（**409** `推送密钥已更换，请重新开启通知。`，`push.staleKey`）；endpoint 是允许的推送服务之一（**400** `这个浏览器的推送地址不受支持。`，`push.badEndpoint`：`https`、只能是 443 端口、没有用户信息、不是 IP 地址，主机是 `fcm.googleapis.com`、`updates.push.services.mozilla.com`、`web.push.apple.com`、`*.push.apple.com` 或 `*.notify.windows.com`）；密钥能解码（**400** `推送订阅的密钥不对。`，`push.badKeys`：`p256dh` 是有效的 65 字节点，`auth` 是 16 字节；base64url 带不带填充都行）；账号开关是开的（**409** `你的账号已关闭通知，请先在设置里打开。`，`push.off`）。一台设备只有一个订阅：新的替换旧的；原来在另一台设备（或另一个用户）上的 endpoint 移到这台设备；一个用户最多保留 10 个。同一个 endpoint 在一天内重新确认不会写入。新订阅会记录 `settings.pushOn`。会话必须有设备（先调用 `hello`），否则 **400**。

**`POST /api/push/test`**（登录；请求体 `{}`）→ `{"ok": true, "courier": true|false}`：立即为这台设备排一条测试通知（发送时间段不适用：测试始终开启、全天发送）。**409** `你的账号已关闭通知，请先在设置里打开。`（`push.off`）；**409** `这台设备还没有开启通知。`（`push.noDevice`）；**429** `测试通知发得太频繁了，请稍后再试。`（`push.testBusy`：每台设备每 10 秒一条）。活动 `settings.pushTest`。 功能关闭时：**409** `通知功能目前未开启。`（`push.disabled`）。

**`POST /api/users/push-settings`**（管理员，检查 Origin）`{"enabled"?: bool, "required"?: bool, "kinds"?: {…}}`（至少一个键；`enabled` 和 `required` 是布尔值，`kinds` 见下，否则 **400** `请求的格式不对。`）→ `{"enabled": bool, "required": bool, "kinds": {…}}`（*v3.2*：改动后的完整设置）。系统设置 `push.enabled`（默认开启）和 `push.required`（默认关闭）。`required` 只有在功能开启时才能打开（**409** `需要先开启通知功能。`，`push.requiresFeature`）；关闭 `enabled` 会把 `required` 存为 false，再打开 `enabled` 时 `required` 仍是 false。活动记录 `users.pushSettings` `{"enabled", "required"}`。`enabled` 为 false 时，任何种类的通知（提醒、题库动态、授权、版本、测试）都不再入队，已入队的会被跳过；已保存的订阅和用户自己的开关保持不变。`required` 为 true 时，对普通用户，`GET /api/settings` 和 `POST /api/settings` 把 `push` 读作 `true`（存储的值不改写），写入 `"push": false` 会被 **409** `通知需要保持开启，不能关闭。`（`push.required`）拒绝；管理员不受影响。 *(v3.2)* `kinds` 是 `{"<kind>": {"enabled"?: bool, "from"?: int, "to"?: int}, …}`，类型为 `remind`、`bank`、`grant`、`version`，存为系统设置 `push.kind.<kind>.enabled` 和 `push.kind.<kind>.window`。时间段是用户时区的整点：`from` 0–23、`to` 1–24，两者不能相同；`from` > `to` 表示跨过午夜；`0`–`24` 是全天。只发一个端点时另一个保持不变，两者一起校验。未知的类型（包括 `test`：它始终开启、全天发送，不能修改）、非布尔的 `enabled`、不是整数的小时、两个小时相同、`from` 为 24 或 `to` 为 0 都返回 **400** `请求的格式不对。`，此时什么都不写入。默认：全部开启；`remind` 为 `8-24`，另外三类为 `0-24`。关闭的类型不再排队，已排队的会过期；落在时间段之外的消息留到时间段开始再发（发出前再检查一次，有效期从放行起算）。活动记录 `users.pushSettings` `{"enabled", "required", "kinds"}`。

**`GET /api/users/push`**（管理员）→ `{"enabled": bool, "required": bool, "kinds": {"remind": {"enabled": bool, "from": n, "to": n}, "bank": {…}, "grant": {…}, "version": {…}}, "users": [{"id", "username", "displayName", "role", "accountPush": bool, "devices": <整数>, "pushDevices": <整数>}]}`，按 id 排序：`accountPush` 是实际生效的账号开关（没有记录就是开启），`devices` 是已登录设备的数量，`pushDevices` 是有有效推送订阅的设备数量。用户页签里的纸飞机图标就由它绘制。它不记录任何内容。 *(v3.2)* `kinds` 按这个顺序列出四类可开关的通知（不含 `test`），每类有 `enabled` 和发送时间段 `from`（0–23）、`to`（1–24）。

### 没做完的练习和考试 *(v3.1；v3.8)*

*(v3.8)* 没做完的练习或考试属于**账户**：服务器保存它的完整状态，用户登录的每台设备都能接着做；在任何一处做完或放弃，它就在所有地方消失。（v3.1 到 v3.7 只为每个浏览器保存一个标记，用于提醒。）每一场用它的 `key` 来认（32 位小写十六进制数字，由浏览器生成；和 `POST /api/attempt` 里的是同一个）。`rev` 是这一场在服务器上的版本号，每接受一次写入就加大。状态的内容从不写进日志。

**`GET /api/study/saved`**（登录；不算操作）`?have=<key>`（可选，最多一次；不是 key → **400** `请求的格式不对。`）→

```json
{"stamp": "8d2b61f0c35e4a7790bd1f6e2c84a305", "sessions": [{"key": "0123456789abcdef0123456789abcdef", "kind": "practice", "rev": 7, "savedAt": 1789900000, "answered": 1, "total": 5, "timeLeft": null, "here": false, "ua": "Mozilla/5.0 …", "app": false, "state": {"v": 1, "ids": ["a1b2c3d4e5f6", "…"], "answers": {"a1b2c3d4e5f6": ["B"]}, "flags": [], "idx": 1, "elapsed": 95, "mode": "all", "sheets": ["Cooking"], "kind": "practice", "checked": ["a1b2c3d4e5f6"], "key": "0123456789abcdef0123456789abcdef", "startedAt": 1789899900}}], "ended": {"key": "fedcba9876543210fedcba9876543210", "how": "finished", "recordId": 123}}
```

- `stamp`：`GET /api/auth/state` 里 `saved` 的值；一场没做完的都没有时是 `""`。
- `sessions`：没做完的练习和考试，最后保存的在前，最多 5 场。`here`：最后写入的是这台设备；`ua` 和 `app` 是最后写入的那台设备的 User-Agent，以及它用的是不是已安装的应用（那台设备已经查不到时是 `null` / `false`）。`savedAt` 是 Unix 秒，`timeLeft` 是限时考试还剩的秒数。
- `ended`：只在带了 `have`，而且那一场已经结束时才有：`how` 是 `finished`（做完）或 `discarded`（放弃），`recordId` 是做完的那一场的记录（记录还在时）。
- `state`：`ids`（按顺序的题目）、`answers`（题目 id → 选项字母的列表，或者选项序号和 `null` 的列表）、`flags`、`idx`（正在看的题）、`elapsed`（秒）、`mode`、`sheets`（工作表名；从 v3.9 起，页面把每个勾选的工作表写成题库 id、字符 U+0001 和名字；服务器原样保存这些字符串）、`kind`、`checked`（练习：已经核对过的题）、`key`、`startedAt`；需要时还有 `lang`、`strikes`（题目 id → 划掉的选项字母），限时考试还有 `limit`、`warned`、`timeUp`。

**`POST /api/study/saved`**（登录）：

```json
{"key": "0123456789abcdef0123456789abcdef", "kind": "practice", "answered": 2, "total": 5, "startedAt": 1789899900, "timeLeft": null, "base": 7, "patch": {"idx": 2, "elapsed": 120, "q": {"b2c3d4e5f6a1": {"a": ["C"], "c": true}}}, "replaces": []}
```

- 概况：`kind` 是 `exam` 或 `practice`，`total` 是 1 到 100000，`answered` 是 0 到 `total`，`startedAt` 是浏览器记下的开始时间（Unix 秒），`timeLeft` 在限时考试里是 0 到 36000 秒（只有考试开着时才计时），其他情况是 `null`。
- `base`：这一份是基于哪个 `rev` 改的（0 = 服务器还没见过这一场）。
- `state`（完整状态，同上）和 `patch`（上次确认写入之后的改动）必须正好有一个。patch 的每一项都可以省略：`idx`、`elapsed`、`lang`、`warned`、`timeUp`，以及 `q`，每道改过的题在 `q` 里有一项：`a` 是答案（`null` 表示去掉），`f` 是标记，`c: true` 表示已核对（`false` 会被忽略：核对过就不能撤回），`s` 是划掉的选项（`null` 或 `[]` = 没有）。
- `replaces`：可选，最多 20 个 key，是用户为了这一场而放弃的那几场。它们以 `discarded` 结束。

| 回答（200） | 含义 |
|---|---|
| `{"ok": true, "rev": 8, "stamp": "…"}` | 已保存。`base` 之后有另一台设备写过时，`rev` 后面还有 `state`（合并后的状态） |
| `{"ok": false, "ended": "finished" \| "discarded", "recordId"?: <int>, "stamp": "…"}` | 这一场已经结束，什么都没有保存 |
| `{"ok": false, "need": "state", "stamp": "…"}` | 发来的是 patch，但服务器没有这一场的状态，或者它的状态比 `base` 旧（数据库恢复过）：请发送完整的 `state` |

两台设备怎样合并：

- `base` 等于当前 `rev` 的写入，发来什么就用什么。`base` 不同时，只加上它提到的内容；它没提到的都不会被去掉。
- 练习里已经核对过的题保留原来的答案，除非这次写入基于当前的 `rev`，并且由它自己来核对这道题。
- `base` 不同时，`elapsed` 取较长的；没有任何题目改动的写入什么都不改，只回答当前的 `rev` 和 `state`，所以窗口只是被切到后台时，不会把这一场抢过去。进度落后的设备，从不会用自己的计时来结束限时考试。
- `ids`、`kind`、`mode`、`sheets`、`key`、`startedAt` 和 `limit` 在第一次写入之后不再改变。

上限：1 到 20,000 道题，题目 id 1 到 64 个字符，保存的状态最多 900,000 字节；不认识的键，以及不在 `ids` 里的题的答案，都会去掉。每个账户最多有 5 场没做完的练习和考试：出现第六场时，最早的那场以 `discarded` 结束。其他格式，以及没有设备的会话（先调用 `POST /api/devices/hello`） → **400** `请求的格式不对。`。每次接受的写入都把这台设备记为最后写入的设备，并重新安排它的提醒。账户已停用时什么都不写。

**不带 `base`** 的请求体来自 v3.7 或更早的页面：服务器只保存一个用于提醒的标记（已经有状态的那一场则更新它的计数），回答 `{"ok": true}`。

**`POST /api/study/saved/discard`**（登录）`{"key": "<32 位小写十六进制>"}` → `{"ok": true, "stamp": "…"}`：这一场在每台设备上都以 `discarded` 结束。服务器从没见过的 key 不算错误；已经做完的仍然算做完。

已经结束的一场会记住 60 天（每个账户最多 1000 场），好让当时离线的设备知道；没做完的在最后一次保存的 90 天后忘掉。让某台设备退出登录，账户里没做完的练习和考试还在，只是那台设备不再收到提醒；删除用户时它们一起删除。

### 题库分类 *(v3.1)*

分类用一层把题库分组，只有管理员能改。`GET /api/banks` 返回它们（见下）。两个 POST 路由的回答都和调用者的 `GET /api/banks` 是同一个正文，是最新的，没有 `ETag`。

**`POST /api/banks/categories`**（管理员）——每次调用做一个操作：

| 请求体 | 效果 | 错误 |
|---|---|---|
| `{"op": "create", "name": "…"}` | 在末尾新建一个分类。名称会被清理（连续空白变成一个空格，去掉首尾），必须有 1 到 60 个字符 | **400** `分类名称需要 1–60 个字，不能包含控制字符。`（`banks.categoryName`）；**409** `已经有同名的分类了。`（`banks.categoryTaken`，忽略大小写比较） |
| `{"op": "rename", "id": <整数>, "name": "…"}` | 改名 | 同上，以及 **404** `这个分类不存在（可能已被删除），请刷新页面后再试。`（`banks.categoryNotFound`） |
| `{"op": "delete", "id": <整数>}` | 删除分类；它的题库变成未分类，追加到那个分组的末尾，该分组重新编号；其他分类也重新编号 | **404** `banks.categoryNotFound` |
| `{"op": "order", "ids": [<整数>]}` | 设置顺序：`ids` 必须正好是所有分类的 id | **409** `分类或题库的顺序已经变了，请刷新页面后再试。`（`banks.categoryOrder`） |
| `{"op": "bankOrder", "categoryId": <整数>\|null, "ids": [<整数>]}` | 设置这个分类（`null` = 未分类）里题库的顺序：`ids` 必须正好是现在在里面的题库 | **404** `banks.categoryNotFound`；**409** `banks.categoryOrder` |

活动 `bank.categories`（`{"op", "name"}`）。

**`POST /api/banks/category`**（管理员）`{"ids": [<整数>, …最多 1000 个], "categoryId": <整数>|null}`：把这些题库（id 不重复）按给定顺序追加到分类的末尾（`null` = 未分类）；它们原来所在的分组会重新编号。题库不存在 → **404** `这个题库不存在…`（`MSG_BANK_NOT_FOUND`），分类不存在 → **404** `banks.categoryNotFound`。移动题库从不改变它的 `updatedAt`。活动 `bank.categoryMove`（`{"count", "categoryId"}`）。

### 错误提示
和后端的其他提示一样，它们是中文，而且是固定的（前端会翻译）。每个路由都可能给出的那些见第 3 节；上传和解析器的提示（文件为什么被拒绝、某一行为什么读不出来）连同翻译都在 `frontend/src/i18n/server-messages.ts` 里。

| 状态码 | 提示 | 英文意思 | 什么时候 |
|---|---|---|---|
| 400 | `请求的格式不对。` | The request is not in the expected format. | v0.5 及以后的接口，请求体或查询参数格式不对 |
| 400 | `上传目标不对，请刷新页面后再试。` | The upload target is not valid. Reload the page and try again. | `X-Bank-Target` 格式不对 |
| 400 | `设置的值不对。` | A setting has an invalid value. | `POST /api/settings` |
| 400 | `成绩的格式不对` | The exam result is not in the expected format. | `POST /api/attempt`：`results` 不是列表，或 `kind` 不对 |
| 400 | `没有成绩可保存` | There is no result to save. | `POST /api/attempt`：没有有效的结果 |
| 400 | `一次最多保存 10000 道题的成绩` | At most 10,000 questions can be saved at a time. | `POST /api/attempt` *(v3.8)* |
| 400 | `邮箱不对：1–40 个字符，只能用字母、数字和 . _ - @。` | The e-mail is not valid: it needs 1–40 characters, using only letters, digits and . _ - @. | 用户：创建、修改（v2.6 之前这句以 `用户名不对` 开头） |
| 400 | `请输入用户名。` | Enter a username. | `POST /api/auth/name`；账户还没有名字时的 `POST /api/auth/password` *(v2.6)* |
| 400 | `用户名最多 20 个字，不能包含 @ 或控制字符。` | The username can have up to 20 characters and no @ or control characters. | 同样这两个路由 *(v2.6)* |
| 400 | `密码需要 8–128 个字符。` | The password needs 8 to 128 characters. | 密码相关的路由、创建用户 |
| 400 | `新密码不能和原来的一样。` | The new password must be different from the old one. | `POST /api/auth/password` |
| 400 | `选择的题库中有不存在的（可能已被删除），请刷新页面后再试。` | One of the chosen question banks does not exist (it may have been deleted). Refresh the page and try again. | 用户：创建、修改 *(v0.7)* |
| 400 | `这份文件里没有读到任何可用的题，没有导入。` | No usable questions were found in this file, so nothing was imported. | 确认导入 |
| 400 | `只能导入六列格式（A–C 列：英文、中文、日文题目；D–F 列：英文、中文、日文答案）。这个文件是旧的三列或四列格式，请改成六列格式后再导入。` | Only the six-column layout can be imported (columns A–C: the question in English, Chinese and Japanese; columns D–F: the answer in English, Chinese and Japanese). This file uses the old three- or four-column layout. Rewrite it in the six-column layout and import it again. | 上传、确认导入 *(v0.7)* |
| 400 | `AI 生成的题库不能用 Excel 更新。` | An AI-generated question bank cannot be updated from Excel. | 上传、确认导入 *(v1.1)* |
| 400 | `要删除全部工作表，请删除整个题库。` | To delete every sheet, delete the whole question bank. | `POST /api/banks/sheets/delete` *(v1.1)* |
| 400 | `AI 题集只有一个工作表，请删除整个题库。` | An AI bank has only one sheet. Delete the whole question bank. | `POST /api/banks/sheets/delete` *(v1.1)* |
| 400 | `文件是空的，或者没有上传完整。` | The file is empty or was not uploaded completely. | 上传 |
| 400 | `这个文件不是有效的 .xlsx（可能是 .xls、.csv，或者文件已损坏）。请在 Excel 里另存为「Excel 工作簿(.xlsx)」再上传。` | This is not a valid .xlsx file (it may be .xls or .csv, or damaged). Save it in Excel as an "Excel Workbook (.xlsx)" and upload it again. | 上传 |
| 400 | `这个文件的内容太多或层级太深，已拒绝。` | The file has too much content or is nested too deeply; it was refused. | 上传 |
| 400 | `解析这个文件用的时间太长，已经停止。请确认选对了文件，或者换一份小一点的再试。` | Reading the file took too long and was stopped. Check that it is the right file, or try a smaller one. | 上传 |
| 401 | `请先登录。` | Please sign in first. | 没有有效的会话 |
| 401 | `登录已过期，请重新登录。`（`auth.expired`） | Your sign-in has expired. Please sign in again. | 会话已经过期 *(v1.3)* |
| 401 | `邮箱或密码不对。` | The e-mail or password is not correct. | 登录（v2.6 之前是 `用户名或密码不对。`） |
| 403 | `请先设置新密码。` | Please choose a new password first. | 账户需要设置新密码 |
| 403 | `请先设置用户名。` | Please set a username first. | 账户还没有用户名 *(v2.6)* |
| 403 | `只有管理员可以进行这个操作。` | Only an administrator can do this. | 管理员路由 |
| 403 | `你没有管理题库的权限，请联系管理员。` | You do not have permission to manage question banks. Ask an administrator. | 可管理题库的路由 *(v0.7)* |
| 403 | `你没有下载题库的权限，请联系管理员。` | You do not have permission to download question banks. Please contact an administrator. | `GET /api/banks/download` *(v1.6)* |
| 403 | `这个题库不是你上传的，只能更新或删除你自己上传的题库。` | You did not upload this question bank. You can only update or delete question banks you uploaded yourself. | 上传、确认导入、删除题库 *(v0.7)* |
| 403 | `当前密码不对。` | The current password is not correct. | `POST /api/auth/password` |
| 404 | `这个题库不存在（可能已被删除），请刷新页面后再试。` | This question bank does not exist (it may have been deleted). Reload the page and try again. | `X-Bank-Target`、确认导入、删除题库 |
| 404 | `这条考试记录不存在（可能已被删除），请刷新页面后再试。` | This exam record does not exist (it may have been deleted). Reload the page and try again. | `/api/record`、`/api/records/delete` |
| 404 | `这个用户不存在（可能已被删除），请刷新页面后再试。` | This user does not exist (it may have been deleted). Reload the page and try again. | 用户相关的路由 |
| 404 | `这张图不存在。` | This picture does not exist. | `GET /api/figure` *(v3.7)* |
| 409 | `这次上传的预览已经过期或已被处理，请重新上传。` | The preview of this upload has expired or has already been handled. Please upload the file again. | 确认导入 |
| 409 | `这个题库在预览之后被改过，请重新上传并再看一次预览。`（`banks.previewStale`） | This question bank was changed after the preview. Please upload the file again and look at the preview once more. | 确认导入 *(v3.8)* |
| 409 | `这场考试的题目已经被删除，成绩没有保存。` | The questions of this exam have been deleted, so the result was not saved. | `POST /api/attempt` *(v0.7)* |
| 409 | `这个邮箱已经有人用了。` | This e-mail is already in use. | 用户：创建、修改（登录名是别的账户的登录名或显示名）*(v2.6)* |
| 409 | `这个用户名已经有人用了。` | This username is already taken. | *(v2.6)* `POST /api/auth/name`、`POST /api/auth/password`（显示名是别的账户的显示名或登录名）。v2.6 之前这是用户路由在登录名被占用时的回答 |
| 409 | `不能对自己的账户做这个操作。` | You cannot do this to your own account. | 用户：修改、密码、删除 |
| 409 | `至少要保留一个启用的管理员。` | At least one enabled administrator must remain. | 用户：修改、删除 |
| 409 | `请先在 AI 设置里开启 AI+ 功能。`（带 `"code": "ai.serviceOff"`） | Turn on the AI+ feature in AI settings first. | 用户：带 `ai` 的修改、`ai: true` 的创建，在 AI+ 不可用时 *(v0.8)* |
| 400 | `分类名称需要 1–60 个字，不能包含控制字符。`（带 `"code": "banks.categoryName"`） | A category name needs 1–60 characters and no control characters. | 分类：新建、改名 *(v3.1)* |
| 400 | `这个浏览器的推送地址不受支持。`（`push.badEndpoint`） | This browser's push address is not supported. | `POST /api/push/subscribe` *(v3.1)* |
| 400 | `推送订阅的密钥不对。`（`push.badKeys`） | The keys of the push subscription are not valid. | `POST /api/push/subscribe` *(v3.1)* |
| 404 | `这个分类不存在（可能已被删除），请刷新页面后再试。`（`banks.categoryNotFound`） | This category does not exist (it may have been deleted). Reload the page and try again. | 分类 *(v3.1)* |
| 404 | `这台设备不存在（可能已退出登录），请刷新页面后再试。`（`devices.notFound`） | This device does not exist (it may have been signed out). Reload the page and try again. | 设备：退出登录 *(v3.1)* |
| 409 | `已经有同名的分类了。`（`banks.categoryTaken`） | A category with this name already exists. | 分类：新建、改名 *(v3.1)* |
| 409 | `分类或题库的顺序已经变了，请刷新页面后再试。`（`banks.categoryOrder`） | The order of the categories or banks has changed. Reload the page and try again. | 分类：order、bankOrder *(v3.1)* |
| 409 | `不能在这里退出当前这台设备，请用菜单里的「退出登录」。`（`devices.current`） | You cannot sign out the device you are using here. Use Sign out in the menu. | 设备：退出登录 *(v3.1)* |
| 409 | `推送密钥已更换，请重新开启通知。`（`push.staleKey`） | The server's push key has changed. Enable notifications again. | `POST /api/push/subscribe` *(v3.1)* |
| 409 | `你的账号已关闭通知，请先在设置里打开。`（`push.off`） | Notifications are off for your account. Turn them on in Settings first. | `POST /api/push/subscribe`、`POST /api/push/test` *(v3.1)* |
| 409 | `通知需要保持开启，不能关闭。`（`push.required`） | Notifications stay on and cannot be turned off. | `POST /api/settings` *(v3.1)* |
| 409 | `需要先开启通知功能。`（`push.requiresFeature`） | Turn on the notification feature first. | `POST /api/users/push-settings` *(v3.1)* |
| 409 | `通知功能目前未开启。`（`push.disabled`） | Notifications are not turned on right now. | `POST /api/push/test` *(v3.1)* |
| 409 | `这台设备还没有开启通知。`（`push.noDevice`） | Notifications are not enabled on this device yet. | `POST /api/push/test` *(v3.1)* |
| 413 | `文件太大了（最大 80 MB）。请把图片存小一点，或者分成两个题库文件。` | The file is too large (80 MB at most). Save the pictures smaller, or split it into two workbooks. | 上传 |
| 429 | `登录失败次数太多，请稍后再试。` | Too many failed attempts. Please try again later. | 登录、修改密码（带 `retryAfter`） |
| 429 | `测试通知发得太频繁了，请稍后再试。`（`push.testBusy`） | Test notifications were sent too often. Try again in a moment. | `POST /api/push/test` *(v3.1)* |
| 500 | `写入数据库失败，题库没有任何改动。` | Writing to the database failed. The question bank was not changed. | 确认导入 |
| 500 | `服务器内部出错，请稍后再试。` | An internal server error occurred. Please try again later. | 任何路由 |

### 公开路由在 v1.3 的新增 *(v1.3)*

- **`POST /api/auth/login`** 接受可选的 `remember`（布尔，默认 `true`），并多返回 `"session": {"rule": "admin" | "remember" | "browser", "idleSecs": 86400, "hardEndsAt": "2026-11-21 07:20:00" | null, "hardEndsIn": 604800 | null}`：`idleSecs` 是多少秒没有操作就结束；`hardEndsAt` 是有操作也不会推迟的结束时间（只有管理员有；服务器时区的文字）；*(v3.8)* `hardEndsIn` 是到那时还有多少整秒，不会小于 0，所以页面不知道服务器时区也能倒计时。Cookie：管理员 `Max-Age=604800`（只发一次）；勾了 `remember` 的用户 `Max-Age=2592000`（最多每小时重发一次）；否则是浏览器会话 cookie。
- **`GET /api/auth/state`**（已登录）也返回上面的 `session` 和 `"logVisits": true | false`（浏览器是否上报页面访问）。*(v3.1)* 在 `logVisits` 之后还返回 `"push": {"enabled": bool, "required": bool}`；对管理员，`required` 永远是 `false`。
- **已结束的会话**：每个需要登录的路由和 `GET /api/auth/state` 都回答 `401` `{"error": "登录已过期，请重新登录。", "code": "auth.expired"}`，每个浏览器一次（第 3 节）。
- **`GET /api/users`** 和 `POST /api/users/*` 的响应：每个用户有 `lastActiveAt`（`null` 或 `YYYY-MM-DD HH:MM:SS`）、`lastLoginIp` 和 `lastLoginLocation`（`{"country", "region", "city"}`，`region` 和 `city` 可能为 `null`）；`"signinInfo"`（新的顶层键）为 `false` 时这两个都是 `null`（只是不显示，没有删除：眼睛关闭期间不再记录新的内容，打开后会再次显示已保存的值）。
- **`POST /api/users/signin-info`**（管理员）`{"enabled": true | false}` 返回用户响应。关闭（默认）时不再记录任何新的内容（登录、会话和活动记录里都没有 IP 和所在地，运行日志行也没有；`last_login_ip` 等四列不更新），所有响应都隐藏已存的内容；打开后已存的历史重新显示，并恢复记录。切换不会改动或删除任何已存的内容。
- **`POST /api/users/signin-info/clear`**（管理员；请求体 `{}`）清除所有已存的登录 IP 和所在地（`users.last_login_ip` / `_country` / `_region` / `_city`、`sessions.ip`，以及活动记录的 `ip` / `country` / `region` / `city`，活动记录每批 5000 行），眼睛睁开或关闭都可以用，返回用户响应。无法撤销；眼睛打开后记录的内容照常保留。活动记录条目 `users.signinInfoClear`，带 `{"rows": <改动的行数>}`。
- *(v1.4)* **最后活动和所在地来源。** 用户应答多两个顶层键：`geoSource`（`"cloudflare"` 或 `"api"`）和 `aiServiceUp`（ai-service 已连接时为 `true`，与 AI+ 是否开启无关）；每个用户有 `lastActiveIp`（字符串或 `null`）和 `lastActiveLocation`（`{"country", "region", "city"}`，不知道的为 `null`；三者都不知道时整个值才是 `null`），两者在眼睛关闭时都是 `null`；还有 `lastActiveUa`（最后一次活动清理后的 User-Agent，最多 256 个字符；眼睛关闭时也有）。它们与 `lastActiveAt` 一起写入，最多每分钟一次，IP 和所在地只在眼睛打开时写（User-Agent 总是写），匿名请求从不写。`lastLoginLocation` 和 `lastActiveLocation` 的 `country` 是两位国家代码或国家名称，`country` 本身也可能是 `null`。所在地由来源决定：Cloudflare 模式存请求里的 `X-Geo-*`，`api` 模式存该 IP 已记住的查询结果（5.9 节）。**`POST /api/users/signin-info/clear`** 还会清除 `users.last_active_ip` / `_country` / `_region` / `_city`（不含 `last_active_ua`），以及查询的记忆和队列；关闭眼睛（`POST /api/users/signin-info`）会丢弃等待中的查询。
- **`POST /api/users/geo-source`** *(v1.4，管理员)* 只接受 `{"source": "cloudflare"}`（`"api"` 或其他键是 400：切换到外部来源要经过 ai-service 的 `/api/ai/admin/geo/enable`，保证只有测试通过的配置才能启用）。写入 `system_settings` 的 `geo.source`，清空队列，返回用户应答。活动记录 `users.geoSource`，带 `{"source": "cloudflare"}`。
- *(v1.6)* **给旧记录补上所在地。** 来源改为 `api` 时（`POST /internal/ai/geo/source`；来源已经是 `api` 时，ai-service 在 `admin/geo/save` 之后也会再发一次），后端找出所有还有记录缺少所在地的已存公网地址（活动记录的行、`users.last_login_*` 和 `users.last_active_*`），最近见过的在前，每个地址查一次（查询队列里的补查通道：排在实时查询之后，共用每分钟 30 次的上限；得到 `rateLimited` 时暂停 15 分钟；每个地址最多发出 3 次）。查到的结果填进这个地址所有还没有所在地的记录，从不覆盖已有的；*(v3.8)* 其他查到的所在地也这样填，所以某次登录自己没查到时，会用后来查到的那个。补查通道只在内存里，眼睛关闭、来源改回 `cloudflare` 或调用 `signin-info/clear` 时清空。
- **`GET /api/activity`**（管理员）`?before=<id>&after=<id>&limit=<1..200>&user=<id|system|anon>&group=<auth|users|banks|study|settings|visit|ai|system>&action=<code>&result=<ok|fail>&facets=<0|1>` 返回 `{"entries": [...], "next", "newest", "facets"?, "settings"}`（带 `facets=1` 时才有 `facets`）；最新的在前，按键集分页。`GET /api/activity/settings` 和 `POST /api/activity/settings`（`{"retentionDays": 7..3650, "userVisits": bool}`，两个键都可省略）。登录信息关闭时，`ip` 和 `location` 为 `null`；所在地的 `country` 是两位国家代码，所在地查询没有给出代码时是国家名称 *(v3.5：完整保存，最多 64 个字符)*。这些读取不会让会话续命，也不记录。
- **`POST /api/activity/visit`** `{"page": "home"}`（已登录；`page` 是 `home`、`study`、`banks`、`users`、`logs`、`records`、`record`、`wrong`、`settings`、`profile`、`about`、`quiz`、`result`、`ai`、`aiSettings` 之一，否则 400）：管理员会被记录，用户只在设置打开时记录；每个用户每分钟最多写 30 次。
  - *(v2.5)* `study` 是 **考试&练习** 页面；`home` 现在指仪表盘。以前用 `home` 写下的记录仍显示为 **主页**。
  - *(v2.6)* `profile` 是 **个人资料** 页面。活动记录还多了操作 `auth.name`（**设置用户名**，`POST /api/auth/name`；详情 `{"oldName", "newName"}`）。
  - *（v2.7）* 活动记录还多了操作 `users.viewRecords`（**查看用户学习记录**）：管理员读了另一个用户的记录列表或某一条记录（对象：那个用户的登录名；读一条记录时详情是 `{"record": <id>}`）。
- **`POST /api/attempt`**：同一次保存的重复什么都不写，回答里有 `"duplicate": true`（见上面这个路由）。
- **`GET /api/bank`**、**`GET /api/banks`**：响应带 `ETag` 和 `Cache-Control: private, no-cache`；`If-None-Match` 匹配时回答不带正文的 `304`。

### v1.9 对公开路由的补充 *(v1.9)*

**`GET` / `HEAD /api/banks/download?id=<int>&format=xlsx|docx[&langs=en,zh,ja]`** 多了可选的 `langs`：

- **格式**：逗号分隔，每个词必须恰好是小写的 `en`、`zh` 或 `ja`，一到三个词，没有空词、没有重复，参数只能给一次。其他写法（`langs=`、`fr`、`zh,zh`、`ZH`、`zh,,en`，或者 `langs` 给了两次）都是 **400** `请求的格式不对。`，在查题库之前就判断，也不写活动日志。
- **不带 = 三种语言都要**：文件名和内容与 v1.8 完全相同。
- **`xlsx`** 保持六列的位置不变，未选的语言的单元格留空（表头行始终是完整的；不含 `en` 时文件不能再导入）。**`docx`** 只含所选的语言，顺序始终是英文、中文、日文。
- **文件名**：三种都选时是 `<stem>.<ext>`；子集是 `<stem>_<codes>.<ext>`，代码按 en、zh、ja 的顺序用 `-` 连接（例如 `Garden_en-zh.docx`）；ASCII 备用名是 `xexam-bank-<id>_<codes>.<ext>`。
- **活动日志**：`bank.download` 的详情是 `{"format", "langs": ["en", "zh", "ja"]（所选子集，按这个顺序）, "sheets", "questions"}`。

### v3.1 对公开路由的补充 *(v3.1)*

- **`POST /api/auth/login`**：除了 `xexam_session`（仍然是第一个 `Set-Cookie`）和 `xexam_device`，回答还会设置第三个 cookie：`xexam_did=<43 个字符>; HttpOnly; SameSite=Strict; Path=/; Max-Age=34560000`（400 天），`Secure` 的规则相同。它是这个浏览器的随机标识：登录时用它找到或新建该用户的设备行，把这次登录记在这一行上，并把新会话关联到它。数据库里只存它的 SHA-256，它不是凭据。浏览器在退出登录后仍会保留它，所以会复用同一条设备行。`xexam_did` cookie 只在 `Secure` 的判断可靠的地方创建：登录时，以及带有 `Origin` 的 `POST`（应用每次启动发的 `POST /api/devices/hello`）。
- **`POST /api/auth/logout`**：删除会话，同时让这台设备退出登录（它的其他会话、推送订阅和排队的推送都会清掉；设备行保留，状态是 `signedOut`）。`xexam_did` cookie 保留。
- **`POST /api/auth/password`**：账号的其他设备退出登录（会话、推送订阅、排队的推送）；当前设备保留订阅并得到新会话。管理员重置密码（`POST /api/users/password`）、禁用用户或改角色（`POST /api/users/update`）、命令行的 `reset-password` 以及删除用户（`POST /api/users/delete`），会让该用户的所有设备退出登录或被删除。
- **旧版本的会话**：v3.1 之前创建的会话没有设备；第一个 `POST /api/devices/hello`（应用每次启动都发），或任何带 `Origin` 的 `POST`，会把它关联上。`GET` 从不创建 cookie。
- **`POST /api/attempt`**：保存成功后，这个 `key` 的没做完的练习或考试在每台设备上都结束（这一步失败不会让保存失败；已经有记录的一场本来就算做完）。
- **`POST /api/users/update`**：更新给普通用户授予了已有的题库时（*(v3.5)* 用 `addBanks` 时也一样），该用户的设备会收到通知（每个题库一条；一次授予多个时合成一条“又多了 N 个题库”）；管理员没有。*(v3.8)* 同一分钟内有几个题库新建或更新时，每个用户只收到一条汇总，不再每个题库一条。见 [database.md](database.md) 第 4.12 节。
- **`GET /api/banks`、`GET /api/auth/state`、`GET /api/users`、`GET` / `POST /api/settings`**：上面写的那些键。
- **活动日志**：新的动作 `auth.signoutDevice`、`auth.signoutOthers`、`users.signoutDevice`、`settings.pushOn`、`settings.pushOff`、`settings.pushTest`、`bank.categories`、`bank.categoryMove`，以及系统行 `system.pushVersion`（`{"from", "to", "devices"}`）和 `system.pushAuth`（`{"host"}`）。被拒绝的登录行在最后一次尝试 90 天后删除，*(v3.8)* 而且只保留最新的 100,000 行（成功的登录照旧保留）。*(v3.8)* 清理（`system.logPurge`）每天最多写一行，带删除行数的合计；推送服务连续两次拒绝同一台设备时，也会写 `system.pushAuth`。
- **Nginx**：`/sw.js` 和 `/manifest.webmanifest` 是带自己响应头的静态文件（见 [deployment.md](deployment.md) 第 4 节）；`/api/` 仍然只允许 `GET`、`HEAD` 和 `POST`。

## 5. AI 路由（`/api/ai/*`，v0.8）

`/api/ai/` 下面的路由由 ai-service（`xexam-ai-service` 容器，镜像 `xexam-ai-service`）响应，而不是后端。Nginx 先把每个这样的请求交给后端的认证步骤（第 6 节），只有后端允许时才转发，而且去掉浏览器的 Cookie，换上后端签名的身份声明（`X-Xexam-Identity`）。所以客户端调用它们的方式和其他路由完全一样：同源，带会话 Cookie；客户端不能自己设置身份（Nginx 总会覆盖这个请求头）。

### 5.1 共同规则

- **方法**：只有 GET 和 POST。其他方法 Nginx 回答 403；ai-service自己回答 405 和 `Allow: GET, POST`。`/api/ai/` 下未知的路径是 404 `ai.notFound`。不支持 `HEAD`。
- **被认证步骤拒绝**（由 Nginx 回答，ai-service根本看不到这个请求）：

  | 状态 | `code` | 什么时候 |
  |---|---|---|
  | 401 | `auth.signin` | 没有有效的会话。`error` 文字是后端的 `请先登录。`。认证步骤只接受正好一个、原样写出的 `xexam_session` Cookie：第二个（不论大小写）、空的、带引号的或带空白的，都和没有会话一样被拒绝 |
  | 403 | `auth.password` | 账户必须先设置新密码（`请先设置新密码。`） |
  | 403 | `auth.name` | *(v2.6)* 账户必须先设置用户名（`请先设置用户名。`） |
  | 403 | `auth.guard` | Host 不被允许，或者（GET 以外的方法）Origin 不被允许（和第 3 节同样的守卫） |
  | 503 | `ai.backendDown` | 后端无法回答，或者 AI 连接已关闭（没有内部令牌） |
  | 502 | `ai.unavailable` | ai-service不存在、已停止或没有回应 |
  | 413 | `ai.badRequest` | 请求体超过 256 KiB（`import/upload` 的文件超过 20 MiB 时是 `ai.import.tooLarge`） |
  | 429 | （不是 JSON） | Nginx 的限流：每个地址每秒 30 个请求（突发 120）；`send`、`retry`、`regenerate`、`edit`、`study/ask`、`summary/ask` 和 `assess/ask` 还按会话每分钟 20 个（突发 10）；`import/upload` 每个地址每秒 1 个（突发 5） |

  前端把 `/api/ai/*` 上任何不带 JSON 的 5xx 都当作 `ai.unavailable`。
- **POST** 需要 `Content-Type: application/json`（可以带 `; charset=utf-8`；否则是 415 `ai.badRequest`；唯一的例外是 `import/upload`，见 5.7 节）；请求体必须是 JSON 对象（空的请求体算作 `{}`），最多 128 KiB（413 `ai.badRequest`）。**路由没有列出的键会被拒绝**（400 `ai.badRequest`），类型不对的值也一样。请求体和查询字符串里的 id 都是正整数。
- **回答**：JSON（`Content-Type: application/json; charset=utf-8`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`），**紧凑格式**（`:` 和 `,` 后面没有空格，和后端的回答不同），键的顺序就是这里写的顺序。请解析它，不要逐字节比较。
- **错误**：`{"error": "<中文文字>", "code": "<错误码>"}`；密钥相关的错误还有 `"field": "apiKey" | "gatewayKey"`，说出某个数字的错误（`ai.tooLong`、`ai.messageLimit`、`ai.chatLimit`、`ai.memoryLimit`、`ai.memoryTooLong`）还有 `"limit": <n>`，`ai.limitRange` 和 `ai.limitOrder` 还有 `"field": "<键>"`，`ai.callLimit` 还有 `cap`、`limit`、`retryAt`、`retryAfter`（5.6，*v1.0*）。有些错误码带更多的键，5.4 节的表里写明了。*(v0.9)* 学习路由（5.5）的 409 `ai.busy` 以 `"running"` 结尾。错误码是固定的；前端按错误码翻译，从不按文字。服务商自己的错误文字从不转发。
- **访问级别**，来自身份声明：

  | 级别 | 谁 | 否则 |
  |---|---|---|
  | **已签名** | 任何已登录的用户 | （被认证步骤拒绝） |
  | **AI 用户** | **AI+ 功能**已开启（开关已打开、当前设置的测试已通过、密钥可读）**并且** ai-service 已连上后端 **并且**这个用户可以使用 AI（管理员，或开通了 AI+）**并且**这个用户没有被暂停（管理员永远不会） | 按这个顺序检查：AI+ 功能关闭时 403 `ai.disabled`；后端已经 60 秒没有接受 ai-service 的报告时 503 `ai.backendDown`（见下）；没有 AI+ 时 403 `ai.notAllowed`；管理员暂停了这个用户时 403 `ai.suspended` |
  | **管理员** | `role = admin`，AI 关闭时也可以 | 403 `ai.adminOnly` |

  读取和删除自己的对话和记忆只需要 **已签名**，所以 AI+ 关闭、被暂停或不可用时仍然可以。写入需要 **AI 用户**。
- **两个状态** *(v0.8，第二轮)*：用户的 **AI+ 功能** 是用户管理里保存着的开关（`ai`）；AI 设置里的 **暂停 / 恢复**（`suspend`、`resume`，见下；JSON 和错误码仍沿用 *suspended* 这个词）是第二个、独立的状态。用户只有在开关开着、没有被暂停、并且 AI+ 可用时才能使用 AI。暂停保存在 ai-service 自己的数据库里；关闭再重新开启这个用户的 AI+ 功能，它仍然在，只有 **恢复** 才会清除它。
- **ai-service 对自己应用 60 秒规则**：它必须向后端报告（第 6 节，`heartbeat`），在它最近一次报告已经 60 秒没有被接受时，`GET /api/ai/status` 回答 `enabled: false`，**AI 用户** 路由回答 503 `ai.backendDown`。**已签名** 和 **管理员** 路由继续工作。
- **范围**：每个用户路由都从身份声明里取用户 id，从不从请求里取，对对话、消息和记忆的每次查询都按它筛选。别的用户的对话或记忆，和不存在的完全一样回答（404 `ai.notFound`）。只有 `/api/ai/admin/*` 读取或删除别的用户的数据，每次这样的查看和清除都会写进系统日志。

### 5.2 路由

| 方法 | 路径 | 访问级别 | 请求体 / 查询 | 200 回答 |
|---|---|---|---|---|
| GET | `/api/ai/status` | 已签名 | | `Status` |
| GET | `/api/ai/chats` | 已签名 | | `{"chats": [ChatSummary]}`，`updatedAt` 最新的在前 |
| GET | `/api/ai/chat` | 已签名 | `?id=<对话 id>` | `{"chat": ChatSummary, "messages": [Message]}` |
| POST | `/api/ai/send` | AI 用户 | `{"chatId"?: <id> \| null, "text": "…", "lang"?: "en" \| "zh" \| "ja", "model"?: ModelRef, "effort"?: "…" \| null, "free"?: <忽略>}` | **事件流**（5.3） |
| POST | `/api/ai/retry` | AI 用户 | `{"chatId": <id>, "lang"?: "en" \| "zh" \| "ja"}` | **事件流**（5.3） |
| POST | `/api/ai/regenerate` · `/edit` | AI 用户 | 5.8 节 | **事件流**（5.3）*(v1.3)* |
| POST | `/api/ai/branch` · `/chat/model` | 已签名 · 管理员 | 5.8 节 | 和 `GET /api/ai/chat` 一样的对话；`{"chat": ChatSummary}` *(v1.3)* |
| POST、GET | `/api/ai/gen/*`、`/api/ai/import/*` | AI 用户（`gen/job`、`gen/cancel`、`gen/dismiss`：已签名） | 5.7 节 | 5.7 节 *(v1.1)* |
| POST | `/api/ai/free` | 管理员 | `{"free": <bool>}` | `{"free": <bool>}`（管理员自己的自由模式，见下） |
| POST | `/api/ai/stop` | 已签名 | `{}` 或 `{"chatId": <id>}` | `{"ok": true, "stopped": <bool>}` |
| POST | `/api/ai/chats/delete` | 已签名 | `{"id": <id>}` 或 `{"all": true}` | `{"deleted": <n>}` |
| POST | `/api/ai/study/ask` | AI 用户 | `StudyAsk`（5.5）：`kind` 为 `hint` 或 `explain`，加上场次和题目 | **事件流**（5.3、5.5）*(v0.9)* |
| GET | `/api/ai/study/saved` | 已签名 | `?mode=&key=`，或 `&record=&source=&question=&kind=`（5.5） | `StudyAnswer` 的 `Saved` *(v0.9)* |
| POST | `/api/ai/summary/ask` | AI 用户 | `{"recordId": <id>, "lang"?: "en" \| "zh" \| "ja"}` | **事件流**（5.3、5.5）*(v0.9)* |
| GET | `/api/ai/summary/saved` | 已签名 | `?record=<id>&at=<12 位数字>`（5.5） | `SummaryAnswer` 的 `Saved` *(v0.9)* |
| POST | `/api/ai/assess/ask` | AI 用户 | `{"lang"?: "en" \| "zh" \| "ja"}` | **事件流**（5.3、5.5）*(v2.5)* |
| GET | `/api/ai/assess/latest` | 已签名 | | `{"assess", "today", "running", "perDay", "remaining"}`（5.5）*(v2.6；取代 v2.5 的 `/api/ai/assess/saved`)* |
| GET | `/api/ai/memories` | 已签名 | | `{"memories": [Memory], "limit": 30, "maxTokens": 200}`（当前的上限；`maxTokens` 是 `memoryTokens`，v1.3 起默认 200（估算的 Token 数）） |
| POST | `/api/ai/memories/add` | AI 用户 | `{"content": "…", "source"?: "manual" \| "chat"}` | `{"memory": Memory}` |
| POST | `/api/ai/memories/update` | AI 用户 | `{"id": <id>, "content": "…"}` | `{"memory": Memory}` |
| POST | `/api/ai/memories/delete` | 已签名 | `{"id": <id>}` 或 `{"all": true}` | `{"deleted": <n>}` |
| POST | `/api/ai/memories/suggest` | AI 用户 | `{"messageId": <你的某条用户消息的 id>, "lang"?: "en" \| "zh" \| "ja"}` | `{"suggestion": "…"}`（什么都不保存） |
| GET | `/api/ai/admin/settings` | 管理员 | | `Settings` |
| POST | `/api/ai/admin/settings` | 管理员 | `{"retentionDays"?: <1–3650>}`（只有这一项） | `Settings` |
| GET | `/api/ai/admin/models` | 管理员 | `?refresh=0\|1` | `{"connections": [{"id", "name", "provider", "status", "listed", "error", "models": [{"id", "context", "poolId", "status"}]}]}`（v1.3；缓存 10 分钟） |
| POST | `/api/ai/admin/connections/save` | 管理员 | `{"id"?, "rev"?, "name", "provider", "baseUrl", "format"?, "gatewayAuth"?, "effortFamily"?, "apiKey"?, "gatewayKey"?, "reuseKeysFrom"?, "confirmHost"?}` | `{"ok": true, "saved": true, "connectionId", "latencyMs", "listed", "modelCount", "tests", "settings": Settings}`；测试失败时为 `{"ok": false, "saved": false, "connectionId"?, "code", "httpStatus", "failedModel", "tests", "settings"}` |
| POST | `/api/ai/admin/connections/test` | 管理员 | `{"id": <id>}` | 同样的两种形式，`saved` 始终是 `false` |
| POST | `/api/ai/admin/connections/delete` | 管理员 | `{"id": <id>, "force"?, "newDefault"?}` | `{"settings": Settings}` |
| POST | `/api/ai/admin/connections/order` | 管理员 | `{"ids": [<id>, …]}` | `{"settings": Settings}` |
| POST | `/api/ai/admin/connections/enabled` | 管理员 | `{"id": <id>, "enabled": <bool>}` | `{"settings": Settings}` *(v1.9，5.11 节)* |
| POST | `/api/ai/admin/models/effort` | 管理员 | `{"slot", "level": "…" \| null}` | `{"settings": Settings}` *(v1.6，请求体从 v2.1 起是这样，5.10 节)* |
| POST | `/api/ai/admin/models/pick` | 管理员 | `{"slot", "connectionId", "model", "manual"?}` 或 `{"slot", "clear": true}` | `{"ok", "code", "httpStatus", "latencyMs", "settings": Settings}`（测试失败时 `ok` 是 `false`） |
| POST | `/api/ai/admin/models/test` | 管理员 | `{"connectionId": <id>, "model": "…"}` | `{"ok", "saved": false, "connectionId", "latencyMs", "tests", "code", "httpStatus", "failedModel", "settings": Settings}` |
| POST | `/api/ai/admin/models/remove` | 管理员 | `{"poolId": <id>}` | `{"settings": Settings}` |
| POST | `/api/ai/admin/feature-switches` | 管理员 | `chat`、`hint`、`explain`、`summary`、`assess`、`generate`、`import` 中的任意几个（布尔值） | `Settings` |
| POST | `/api/ai/admin/enable` | 管理员 | `{"enabled": <bool>, "default"?: ModelRef}` | `{"ok", "code", "httpStatus", "latencyMs", "enabled", "settings": Settings}` |
| POST | `/api/ai/admin/suspend` | 管理员 | `{"userId": <id>}` | `{"user": AdminUserRow}`，**记入审计** |
| POST | `/api/ai/admin/resume` | 管理员 | `{"userId": <id>}` | `{"user": AdminUserRow}`，**记入审计** |
| POST | `/api/ai/admin/features` · `/free` | 管理员 | 5.7 节 | `{"user": AdminUserRow}`，**记入审计** *(v1.1)* |
| GET | `/api/ai/admin/gen` | 管理员 | `?limit=<1–200>` | `{"jobs": [Job + userId, username, tokensIn, tokensOut]}`（5.7）*(v1.1)* |
| GET | `/api/ai/admin/usage` | 管理员 | `?days=7`（默认）、`30`、`90` 或 `365`；或 `?period=12h`（近 12 小时）、`?period=today`（从服务器时区的 0:00 起）；`days` 和 `period` 同时给出或其他值：400 | `Usage` |
| GET | `/api/ai/admin/users` | 管理员 | | `{"users": [AdminUserRow]}` |
| GET | `/api/ai/admin/user` | 管理员 | `?id=<用户 id>` | `{"user": AdminUserRow, "chats": [ChatSummary], "memories": [Memory]}`，**记入审计** |
| GET | `/api/ai/admin/chat` | 管理员 | `?user=<用户 id>&id=<对话 id>[&at=<消息 id>]` | `{"chat": ChatSummary, "messages": [Message]}`，**记入审计**；对话必须属于那个用户（否则 404，不写审计日志） |
| POST | `/api/ai/admin/clear` | 管理员 | `{"userId": <id>, "what": "chat", "chatId": <id>}`，或 `{"userId": <id>, "what": "chats" \| "memories"}`，或只有 `{"what": "shared"}`（v1.3：共享的提示 / 解析） | `{"deleted": <n>}`，**记入审计** |
| GET | `/api/ai/admin/limits` | 管理员 | | `{"limits": {…}, "defaults": {…}, "ranges": {"<键>": [min, max], …}}` |
| POST | `/api/ai/admin/limits` | 管理员 | 38 个上限键（v2.6 之前是 36 个）（见下面的 `admin/limits` 和 **功能键与上限**）中的任意几个，整数 | 和 GET 一样 |
| GET | `/api/ai/admin/geo` | Admin | | 外部所在地查询的设置（*v1.4*，5.9 节） |
| POST | `/api/ai/admin/geo/test` · `/save` · `/enable` · `/delete` | Admin | 草稿，或 `{}` | 5.9 节 |

ai-service的 `GET /healthz`（`{"ok":true,"version":"3.9","arch":"x86_64"}`，不需要身份）用于它的容器健康检查；Nginx 没有为它设置 location，所以从外面访问不到。

**结构**（键按这个顺序）：

```text
Status        {"enabled": bool,          // AI+ 可用：AI+ 功能已开启（开关已打开、当前设置的测试已通过、
                                         // 密钥可读），并且后端 60 秒内接受过 ai-service 的报告
               "allowed": bool,          // 你现在可以对话：enabled，并且（是管理员或开通了 AI+），并且没有被暂停
               "suspended": bool,        // 管理员暂停了你（对管理员始终是 false）
               "hasData": bool,          // 你至少有一个对话或一条记忆
               "running": {"chatId": n, "messageId": n} | null,   // 你正在生成的回答（最新的那个）
               "retentionDays": n, "memoryLimit": n, "memoryMaxTokens": n, "maxMessageChars": n,
               "messageChars": 16000, "memoryTokens": n,               // 安全上限（v1.0）：messageChars 是一条消息的固定上限，始终是 16000；memoryTokens 是每条记忆的上限（估算的 Token 数），v1.3 起默认 200
               "keyProblem": bool,       // 只对管理员：已保存的密钥无法使用（对其他人是 false）
               "configured": bool,       // 只对管理员：已保存模型和需要的密钥（对其他人是 false）
               "freeMode": bool,         // 你的自由模式开着（v3.6：管理员给普通用户开启时也是 true），见下面的自由模式
               "calls"?: {"used": {"minute": n, "hour": n, "day": n}, "caps": {"minute": n, "hour": n, "day": n}, "blocked": null | {"cap", "limit", "retryAt"},
                         "exempt"?: true, "chatExempt"?: true},   // v1.0：只在 AI+ 对你可用时才有（暂停与否都有）；见 5.6。v1.3："exempt" 只在管理员不受上限限制时有。v3.6："chatExempt" 只在你的自由模式开着时才有（这时数字说的是其他功能）
               "why": null|"off"|"link",  // v1.1："enabled" 为 false 的原因：AI+ 关着或没有可用的模型 / 连不上主服务
               "features"?: {"chat": bool, "hint": bool, "explain": bool, "summary": bool, "assess": bool, "generate": bool, "import": bool},   // v1.1：你现在能用哪些功能；只有开通了 AI+ 的用户才有（5.8）
               "chatDefault"?: {"connectionId": n, "connectionName": str, "model": str} | null,   // v1.3：只给管理员
               "gen"?: GenStatus}        // v1.1：只有开通了 AI+ 的用户才有（5.7）
ChatSummary   {"id": n, "title": str, "createdAt": n, "updatedAt": n, "messageCount": n, "running": bool,   // 对话没有模式
               "kind": "chat"|"practice"|"exam"|"summary"|"assess",   // v0.9：AI 对话，或者一场练习、一场考试、一份记录总结的学习对话；v2.6：一次学习评估
               "recordId": n|null,                          // v0.9：学习对话在主程序里对应的记录（只用于显示），否则为 null
               "leafId": n|null,                            // 当前显示的分支的最后一条消息，空对话为 null；v3.8：GET /api/ai/chats 里也有，这样页面能发现另一台设备在这个对话里继续了（admin/user 里没有）
               "pick"?: ModelRef, "pickEffort"?: str|null}  // v1.3、v2.1：只给管理员，在 GET /api/ai/chat、branch 和 chat/model 里
Message       {"id": n, "role": "user"|"assistant", "content": str, "status": "streaming"|"done"|"stopped"|"error",
               "error": code|null, "truncated": bool, "model": str|null, "createdAt": n,   // "model"（和 "connection"）仅管理员可见（v1.3）：其他人收到的消息里没有这个键；v3.6：自由模式下的普通用户有 "model"
               "reasoning": str|null, "reasoningMs": n|null, "reasoningTruncated": bool,   // v1.3：AI 对话的回答；其他情况（用户消息、旧回答、学习回答）是 null / null / false
               "free": bool,            // 这条消息是在哪种模式下写的（或回答的）：true = 自由模式
               // v0.9（AI 对话的消息 kind 是 "chat"，其余六个是 null）
               "kind": "chat"|"hint"|"explain"|"summary"|"assess", "questionId": str|null, "questionNo": n|null,
               "source": "practice"|"result"|null, "lang": "en"|"zh-CN"|"ja"|null,
               "recordId": n|null,     // 对话所属的记录，只在 source 为 "result" 和 kind 为 "summary" 时有
               "sample": StudySample|null,   // 只有总结有
               "parentId": n|null,     // v1.3：这条消息接在哪条后面；null = 第一条
               "versions"?: [n],       // v1.3：所有版本的 id，有 2 个及以上时才有
               "connection"?: str|null}   // v1.3：只给管理员，写出这个回答的连接
Memory        {"id": n, "content": str, "source": "manual"|"chat", "createdAt": n, "updatedAt": n}
Settings      {"enabled": bool,          // AI+ 功能开关
               "effective": bool,        // 开关开着，密钥可读，并且有槽位有可用的模型
               "state": "setup"|"off"|"on"|"paused", "pauseReason": null|"keyProblem"|"noRoute",
               "keyProblem": null|"mismatch"|"invalidEnv"|"invalidFile", "retentionDays": n, "updatedAt": n, "updatedBy": str,   // updatedBy：第一次保存之前是 ""
               "defaults": {"openai": "https://api.openai.com/v1", "anthropic": "https://api.anthropic.com"}, "maxConnections": 8,
               "connections": [{"id": n, "rev": n, "name": str, "provider": "openai"|"anthropic"|"gateway", "baseUrl": str, "host": str, "format": "openai"|"anthropic"|"responses",
                                "gatewayAuth": "bearer"|"x-api-key"|"cf-aig-authorization", "keys": {"apiKey": KeyInfo, "gatewayKey": KeyInfo}, "enabled": bool,
                                "effortFamily": "anthropic"|"openai"|"google"|"responses", "status": str, "errorCode": str|null, "testedAt": n|null, "listsModels": bool,
                                "insecureHttp": bool, "usedBy": [slot]}],
               "pool": [{"id": n, "connectionId": n, "connectionName": str, "model": str, "manual": bool, "status": str, "errorCode": str|null, "testedAt": n|null,
                         "latencyMs": n|null, "context": n|null, "usedBy": [slot]}],
               "slots": {"<slot>": {"modelId": n|null, "using": {"modelId": n, "fallback": str}|null, "effort": {"family", "level"}|null,
                                    "effortEffective": {"family", "level"}|null, "effortFamily": str|null}},   // slot：default、chat、hint、explain、summary、assess、generate、import
               "effortLevels": {"anthropic": [str], "openai": [str], "google": [str], "responses": [str]},
               "featureSwitches": {"chat": bool, "hint": bool, "explain": bool, "summary": bool, "assess": bool, "generate": bool, "import": bool}}   // v1.3 起
KeyInfo       {"set": bool, "hint": str, "unreadable": bool}        // hint = "…" + 最后 4 个字符，短于 12 个字符的密钥为 ""
ModelRef      {"connectionId": n, "model": str} | null
Usage         {"days": n|null, "period": "7d"|"30d"|"90d"|"365d"|"12h"|"today", "from": "YYYY-MM-DD", "to": "YYYY-MM-DD", "unit": "day"|"month"|"hour",
               // 每一行和 "totals" 最后还有 "tokensCacheWrite"（v1.1）：写入服务商提示词缓存的 Token 数
               "totals": {"calls", "tokensIn", "tokensOut", "errors", "tokensCached"},
               "byUser": [{"userId": n|null, "username": str|null, "calls", "tokensIn", "tokensOut", "errors", "lastAt", "today"?: n, "tokensCached"}],   // v1.0："today" 只在有用户 id 的行里（今天 0 点以来计入的调用，服务器时区）
               "byModel": [{"model": str, "connectionId": n|null, "connection": str|null, "other": bool, "calls", "tokensIn", "tokensOut", "errors", "tokensCached"}],
               "byPeriod": [{"period": "YYYY-MM-DD"|"YYYY-MM"|"HH:00", "calls", "tokensIn", "tokensOut", "errors", "tokensCached"}],
               "byPurpose": [{"purpose": "chat"|"hint"|"explain"|"summary"|"assess"|"generate"|"import"|"other", "calls", "tokensIn", "tokensOut", "errors", "tokensCached"}],   // v0.9
               "byConnection": [{"connectionId": n|null, "connection": str|null, "calls", "tokensIn", "tokensOut", "errors", "tokensCached"}],   // v1.3
               "shared": {"rows": n, "hits": n, "hitsToday": n},   // v1.3：保存着的共享回答，以及它们被用了多少次
               "budget": {"limit": n, "usedToday": n}}   // v1.3：dailyTokenBudget（0 = 关）和今天用掉的 Token 数
AdminUserRow  {"id": n, "username": str, "role": "admin"|"user", "ai": bool, "aiAllowed": bool, "disabled": bool,
               "exists": bool, "suspended": bool,   // suspended：用户被暂停了（对管理员永远不是 true）
               "chats": n, "messages": n, "memories": n, "lastUsedAt": n|null, "tokensIn": n, "tokensOut": n,   // 所有时间；从 v3.5 起 lastUsedAt 和 Token 数包括这个用户的每次 AI 调用，AI 出题和文件导入也算在内（它们仍然不计入请求次数上限）
               "features": {Status 里的七个功能},   // v1.1：每个用户的功能权限（管理员全是 true）
               "freeMode": bool,          // v3.6：每一行都有（以前只有管理员的行有）
               "calls"?: {"used": {"minute": n, "hour": n, "day": n}, "blocked": null | {"cap", "limit", "retryAt"}}}   // v1.0：现在计入的调用（5.6），和 Status 里的形状一样，只是没有 caps；只在 admin/users 和 admin/user 里有
StudySample   {"used": n, "usable": n, "wrong": n}   // v0.9，总结：发送的答错的题 / 题目仍然存在的答错的题 / 记录里答错的题
StudyAnswer   {"messageId": n, "kind": "hint"|"explain", "questionId": str, "questionNo": n, "source": "practice"|"result",
               "status": "streaming"|"done"|"stopped"|"error", "error": code|null, "truncated": bool, "content": str,
               "lang": "en"|"zh-CN"|"ja", "model": str|null, "createdAt": n, "finishedAt": n|null,   // v0.9；"model" 仅管理员可见（v1.3）
               "answerKey"?: [str]|[n]}   // v3.8：只有解析有：写解析时的正确答案，选项字母，或者每个小项一个选项序号；v3.8 之前写的没有
SummaryAnswer {"messageId": n, "recordId": n|null, "status", "error", "truncated", "content", "lang", "model", "createdAt", "finishedAt",
               "sample": StudySample|null}   // v0.9；recordId 之后的键和 StudyAnswer 一样，但没有 kind、question 和 source；"model" 仅管理员可见（v1.3）
Saved         {"chatId": n|null, "chatTitle": str|null, "latest": StudyAnswer|SummaryAnswer|null, "lastGood": StudyAnswer|SummaryAnswer|null}   // v0.9
GenStatus     {"perDay": n|null, "used": n, "left": n|null, "unlimited": bool, "resetAt": n, "minSource": n, "minWrong": n, "bank": {"single": n, "multi": n}, "wrong": {"single": n, "multi": n},
               "job": Job|null, "unseen": [Job], "import": {"maxMb": n, "maxQuestions": n, "types": [str]}}   // v1.1；Job：5.7
RunningInfo   {"chatId": n, "messageId": n, "chatKind": str, "kind": str, "questionId": str|null, "questionNo": n|null,
               "source": str|null, "recordId": n|null}   // v0.9：正在生成的那个回答，在学习路由的 409 ai.busy 里
```

时间都是 Unix 秒。各路由的说明：

- **`lang`** *(v0.8，第二轮)* 在 `send`、`retry` 和 `memories/suggest` 里是设置页面的语言：`"en"`、`"zh"` 或 `"ja"`（`"zh-CN"` 按 `zh` 接受）。学习助手被告知始终用这种语言回答，除非用户在那条消息里要求用另一种；记忆建议也用这种语言写。没有 `lang` 表示英语（ai-service 不知道用户的设置，所以前端总是发送它）。给了这个键但值是别的任何东西（别的字符串、数字、`null`、`""`）是 400 `ai.badRequest`，什么都不保存，也不发给服务商。每个请求使用它自己的 `lang`，所以同一个对话可以在两条消息之间换语言；重试使用重试请求的 `lang`。
- **`send`**：`text` 去掉首尾空白后需要 1 到 16 000 个字符（一条消息的固定上限，v1.0 起不再是设置；为空时 400 `ai.badRequest`，太长时 400 `ai.tooLong`，带 `limit` 16000）。`chatId: null`（或不写这个键）开始一个新对话，标题取文字的开头（最多 60 个字符）；超过 `chatsPerUser` 的新对话是 409 `ai.chatLimit`，会超过 `messagesPerChat` 的对话是 409 `ai.messageLimit`。回答的**模式**不是请求的一部分：它是用户当时的自由模式（见下一条）。请求体里的 `free` 键仍然接受，但不论值是什么都会被**忽略**（不报错，也没有效果）；对话没有模式，`ChatSummary` 也没有 `free`。发给服务商的历史是当前显示的分支里，以前带有可见文字的消息（*v3.8*：出错的回答已经写出的部分也算，所以说“继续”有效；只有空白的消息不发），最多 32 000 个字符，按时间顺序排列，不论每条消息是在哪种模式下写的（见 **提示词和历史**）。
- **自由模式**是**用户**的状态，不是对话的状态。只有管理员能切换：自己的用 `POST /api/ai/free`，任何账户的用 `POST /api/ai/admin/free`（5.7；*(v3.6)* 也包括普通用户）。`POST /api/ai/free` 带 `{"free": true}` 或 `{"free": false}` 把它打开或关闭，回答 `{"free": <bool>}`。请求体必须正好只有布尔值的键 `free`（别的任何情况都是 400 `ai.badRequest`）；这个路由只有管理员可用（其他人 403 `ai.adminOnly`），AI 关闭时也可用；重复调用没有害处。这个状态按用户保存在 ai-service 自己的数据库里（`users.free_mode`），所以重新加载页面、换浏览器和重启之后都还在，`GET /api/ai/status` 用 `freeMode` 报告实际生效的值。*(v3.6)* `users.free_mode` 是 0 = 关闭，1 = 管理员账户开启，2 = 管理员给普通用户开启。管理员只要不是 0 就处于自由模式，普通用户只有 2 才算，所以以前的管理员留下的值不起作用（再次成为管理员时又会生效）。它**开着**时，这位用户在任何对话（旧的或新的）里的每个 `send` 和 `retry` 都用自由模式回答：系统提示词只有回复语言那一行（没有学习助手的指示、没有日期、没有记忆；记忆甚至不会被读取）。它**关着**时，每条消息都按普通模式回答。改动从**下一条**消息起生效；已经在生成的回答保持它开始时的模式。**每条消息都记录自己的模式**（`Message.free`，以及事件流里的 `start.free`）：一个问题和它的回答用发送这个问题时有效的模式，重试用重试时的模式（并且也记在那个问题上）。自由模式只解除 Xexam 自己的学习助手角色，从不解除服务商自己的安全规则。AI 对话里没有它的开关和分隔线：开关是 **AI 设置** → **AI+ 用户** 里用户那一行的 **自由模式**，模式开着时，AI 对话在标题旁边显示一个绿色的「自由模式」标签。
- **自由模式下的普通用户** *(v3.6)* 什么都不能选：不是 `null` 的 `model` 或 `effort`，以及 `POST /api/ai/chat/model`，都和任何普通用户一样被拒绝，对话里保存的选择会被忽略，回答用 AI 设置里 AI 对话的模型和强度。他能得到的是**模型名称**：模式开着时，`start` 帧以及 `GET /api/ai/chat` 和 `POST /api/ai/branch` 的消息里有 `model`，更早的回答也有（见 5.8）。自由模式下，任何人的 AI 对话都不受请求上限和每日 token 预算的限制（见 5.6）。
- **提示词和历史。** 普通回答的系统提示词是带今天日期的学习助手文字，然后是用户的记忆（最近更新的在前，只放完整的笔记，最多 4000 个字符；*(v3.8)* 放不下的那条跳过，它后面较短的仍然放进去），最后是回复语言那一行。固定的部分在前，每个请求不同的部分在后，所以每个请求的开头在请求之间是相同的。当发送的历史里有和当前模式**不同**模式下写的消息时（刚切换之后），语言那一行之后会多**一行简短的模式说明**：`Current mode: normal (Xexam study assistant); earlier turns may be free mode.` 或 `Current mode: free (general assistant, not the study-assistant role); earlier turns may be normal mode.` 没有这样的消息时就没有模式说明，自由模式的提示词只有语言那一行。**旧消息在发送前会被缩短**：历史里最新的消息完整发送（4 到 11 条：分界线每次移动 8 条消息，这样服务商的提示词缓存能一直命中），更早的回答截成前 800 个字符再加 `…(shortened)`，更早的问题截成前 2000 个字符再加 `…`。同一条消息总是截成同样的文字；历史额度按缩短后的长度计算。保存的消息从不改变。
- **提示词缓存。** 在 **Anthropic** 格式里，系统提示词作为一个文本块发送，带一个 `cache_control`（`ephemeral`）断点，历史的最后一条消息（新问题之前的那条）得到第二个，所以对话能重用它缓存的开头。在 **OpenAI** 格式里，聊天请求什么都不加（自动缓存的服务商自己会缓存）；带缓存前缀的调用（AI 导入和出题）把系统消息和第一条用户消息作为 content-part 数组发送，前缀部分带 `cache_control` 断点，LiteLLM 这类基于 Anthropic 的网关会透传。服务器以 400 或 422 拒绝时，会用普通字符串再发一次，并在内存里记住该连接不带标记，直到服务重启。服务商报告的、由它的缓存提供的部分（`cache_read_input_tokens`，或 `prompt_tokens_details.cached_tokens`）随这次调用一起保存，并在 `admin/usage` 里显示为 `tokensCached`；它是 `tokensIn` 的一部分，不是额外加上去的，什么都没报告的服务商计为 0。缓存改变的是服务商收的费用，从不改变回答。
- **`retry`** *(v1.3)* 就是对对话最后一个回答的 `regenerate`（5.8），为旧页面保留：出错而且没有文字的回答在原位置重写（同一个消息 id，`start.retry` 为 `true`），其他已结束的回答得到一个新版本。没有这样的回答时是 409 `ai.notRetryable`。*(v0.9)* 学习回答（提示、解析或总结：`kind` 不是 `chat` 的消息）永远不能这样重试，即使它失败了或被停止了：409 `ai.notRetryable`。它要通过它自己的路由（5.5）重新提问，那里保留它自己的提示词和回答检查。*(v0.9.1)* 重试或重新生成时发给服务商的请求，以附在最后一个用户回合末尾的带编号备注 `(Regenerate request #N: …)` 结尾：N 是第几次尝试，按这个回答保存着的版本数算出。备注从不保存也不显示。服务商是 Cloudflare AI Gateway 时，请求还带上请求头 `cf-aig-skip-cache: true`，所以网关不会用缓存来回答。再问一次的学习回答也带同样的备注和请求头（5.5）。
- **AI 对话里的学习对话** *(v0.9)*：5.5 的对话对 `chats`、`chat`、`chats/delete` 和管理员的查看来说是普通对话。可以使用 AI 的用户也可以向其中一个 `send`（追问）：那条消息是普通的 `chat` 消息，所以像任何 AI 对话的消息一样回答（带这个对话的历史、记忆和自由模式），它的 `start` 事件里 `chatKind` 是 `practice`、`exam` 或 `summary`。`memories/suggest` 只接受 `chat` 类的消息：学习对话的消息得到 404。
- **每个用户默认同时只有一个正在生成的回答**（`perUserRunning`，最多 4，同一个对话里永远不会有两个）：再来一个 `send`、`retry`、`regenerate`、`edit` 或学习提问，得到 409 `ai.busy`。*(v3.8)* 记忆建议单独计数，上限的数字相同：正在写建议时，不再挡住下一个问题；只有另一个建议才会挡住建议。整个服务器同时进行的模型调用超过 `globalRunning` 时：503 `ai.serverBusy`。两者都在保存任何东西之前拒绝。
- **`stop`**：用 `{}` 停止你所有正在生成的回答，用 `{"chatId": …}` 只停止那个对话的；它最多等 5 秒，直到它们保存好。没有正在生成的回答时 `stopped: false`。回答以事件 `stopped` 结束，保留它的文字。*(v0.9)* 提示、解析和总结用同样的方式停止（用它们的学习对话的 `{"chatId"}`，或 `{}`）。
- **`chats/delete`** 先停止对话里正在生成的回答，然后马上把对话连同消息一起删除。不是你的对话的 `{"id": …}`：404。
- **`memories/add`、`memories/update`**：文字里的空白合并成单个空格；1 到 `memoryTokens` 个估算的 Token（v1.3 起默认 200（v1.1、v1.2 为 1000），v1.0 为 200 个字符；400 `ai.memoryTooLong`，带 `limit`）；超过 `memoriesPerUser` 条：409 `ai.memoryLimit`，带 `limit`。`source` 默认是 `manual`。
- **`memories/suggest`** 请模型把你的某条消息（它的前 2000 个字符）整理成一条简短的笔记并返回；它什么都不保存（用 `memories/add` 加 `source: "chat"` 保存）。*(v3.8)* 只有你的另一个建议还在写时才是 409 `ai.busy`；它仍然要占一个 `globalRunning` 名额，也计入请求次数上限。回答消息，或者别人的消息：404。建议为空：502 `ai.up.protocol`。
- **`admin/settings` POST** *(v1.3)* 只接受 `retentionDays`（1–3650 的整数；不合法时 400 `ai.badRetention`，其他任何键 400 `ai.badRequest`），不改别的东西，也不会关闭 AI。服务商、地址、密钥和模型用 `connections/*` 和 `models/*` 路由管理（见第 5 节最后一块 **管理员**）；`POST /api/ai/admin/verify` 和 `POST /api/ai/admin/models` 已在 v1.3 删除。全新安装时 `updatedBy` 是 `""`，直到第一次保存，不管那次保存改了什么。
- **`admin/models`** *(GET，v1.3)* 带 `refresh=0|1` 列出每个可用连接的模型（OpenAI 和 OpenAI Responses 格式：`data[].id` 排序后返回；Anthropic 格式：按服务商给的顺序）。不提供模型列表的服务商，它的连接得到 `listed: false`：请手动输入模型（带 `manual: true` 的 `models/pick`）。结果按连接和修订各保留 10 分钟，`refresh=1` 重新列出。连接或服务商的问题带 `ai.up.*` 错误码写在它那一行上。所有测试路由（`connections/save`、`connections/test`、`models/pick`、`models/test`）都在 90 秒内回答。模型在 10 分钟之内通过过测试，而且 *(v3.8)* 不早于它的连接最近一次测试时，`models/pick` 不再测试。
- **连接状态。** 因为设置方面的原因测试失败，或者连续三次调用被服务商以 HTTP 401 回答，连接就变成 `broken`。*(v3.8)* 403（内容被拦下，或者密钥不能用这个模型）只让那一个回答失败，既不计数也不清零；两种情况用户看到的都是 `ai.up.auth`。
- **连接格式（v1.8）。** `format` 是 `openai`、`anthropic` 或 `responses`（**OpenAI Responses**，只用于网关连接，只能手动选择，从不按地址推断；服务商类型 `openai` 和 `anthropic` 保持各自的格式）。Responses 连接用 `POST {address}/responses` 对话，用 `GET {address}/models` 列出模型（读取方式与 OpenAI 格式相同）；服务商密钥放在 `Authorization: Bearer` 里，所以和 OpenAI 格式一样会发生请求头冲突（`ai.headerClash`）。请求体包含 `instructions`（系统提示词）、`input`（各个回合）、`stream: true`、`store: false` 和 `max_output_tokens`（回答上限为不限时，以及作为最后一步重试时不带；从不发送 `max_tokens` 和 `max_completion_tokens`）。结构化输出是 `text.format`（`json_schema`，`strict: true`）；思考强度的 **Responses API** 系列原生发送 `reasoning.effort`（一如既往，不在系列之间转换）。**缓存**：不发缓存标记，OpenAI 自动缓存；缓存命中的 token 来自 `usage.input_tokens_details.cached_tokens`，与其他格式一样是 `tokensIn` 的一部分。保存的连接在数据库里是 `format: "openai"` 加 `responses = 1`（见 [database.md](database.md) 的 8.2e 节），API 里始终显示 `"responses"`。
- **`admin/enable`** `{"enabled": true}` 需要密钥可读（409 `ai.keyProblem`）并且有默认模型：默认槽为空时必须给 `default`（一个 ModelRef）（422 `ai.modelMissing`），并像 `models/pick` 一样被测试（测试失败时回答 200，`ok` 和 `enabled` 都是 `false`，带 `code`，AI+ 保持关闭）；没有任何槽能解析出可用模型时为 409 `ai.notVerified`；`false` 停止每个正在生成的回答（`ai.disabled`）。这是整个安装的 **AI+ 功能** 开关（AI 设置里用「AI+ 功能已开启」/「AI+ 功能已关闭」标签显示它）。回答之前，ai-service 会把新状态报告给后端，所以 `aiAvailable` 马上跟着变。`suspend` 和 `resume` 也一样。
- **`admin/suspend`** 和 **`admin/resume`** *(v0.8，第二轮)* **暂停**和**恢复**一个普通用户的 **AI+ 功能**（AI 设置里显示为按钮 **暂停** / **恢复** 和状态 **已暂停**；路由名、`suspended` 键和错误码 `ai.suspended` 仍沿用旧的词）。请求体：`{"userId": <id>}`，不能有别的键（400 `ai.badRequest`）。回答是 `{"user": AdminUserRow}`，带新的 `suspended`。用户通过后端查找（后端无法回答时 503 `ai.backendDown`；用户不存在时 404 `ai.notFound`）；管理员不能被暂停：409 `ai.adminAlways`。AI+ 功能已关闭的用户也可以通过 API 被暂停（AI 设置页面只列出有这个功能的用户）。**暂停**会马上停止这个用户正在生成的回答或记忆建议（已有的文字保留；流以 `error` 事件 `ai.suspended` 结束），从那以后这个用户的 AI 用户路由回答 403 `ai.suspended`；查看和删除他的对话和记忆仍然可以，用户也仍然保留在列表里，带着他的数据。页面不要求确认。两个路由都可以安全地重复调用：标记和它的审计行在同一个事务里写入，没有任何改变的重复调用回答 200，不产生新的行。**记入审计**：系统日志里的行是 `AI function turned off for user "<name>" by admin "<admin>"`（暂停）和 `AI function turned on for user "<name>" by admin "<admin>"`（恢复），带前缀 `AI: `；这些英文日志行的措辞没有改。这个标记保存在 ai-service 自己的数据库里（schema 2，[database.md](database.md)）；schema 2 文件里缺少的列（来自这个版本更早的构建）会在下次启动时自动添加。
- **`admin/usage`**：*(v1.4)* `period=12h` 和 `period=today` 统计 `at` 在最近 12 小时内 / 今天 0:00（服务器时区）之后的调用；所有统计用同一个时间窗，`days` 为 `null`，`unit` 为 `hour`，`byPeriod` 按本地小时（`HH:00`，从旧到新，包含零）每小时一行；`shared` 和 `budget` 不变。7 天和 30 天按天，90 天和 365 天按月；`byPeriod` 列出范围内的每个时段，包括为零的，最早的在前；不知道的 Token 数计为 0。`tokensCached` 是 `tokensIn` 中服务商从它的提示缓存里提供的那一部分（见 **提示词缓存**）；AI 设置的用量标签页把它显示为 **缓存命中** 列。在它出现之前记录的调用计为 0。`byUser` 按调用次数排序；已删除的用户合成一行，`userId: null`。在 `byModel` 里，不为任何功能选用模型的调用（模型列表和连接测试）合成一行，`model: ""` 且 `other: true`；其余各行 `other: false`，所以各行相加等于调用总数。`byPurpose` 正好有**八行**（v1.1 到 v2.5 是七行），顺序固定为 `chat`、`hint`、`explain`、`summary`、`assess`、`generate`、`import`、`other`，为零的也保留，相加等于调用总数：`generate` = AI 出题的调用，`import` = AI 文件导入的调用（识别和写题），`other` = 模型列表和连接测试。用量标签页图表的切换（调用次数 | Token 数）只改变绘制的内容，应答不变。*(v1.0)* 有用户 id 的 `byUser` 行带有 `today`：该用户从服务器时区今天 0 点起计入的调用数，即日上限比较的数字（见第 5.6 节）。v0.9 之前记录的调用算作 `chat`。*(v3.8)* 模型开始回答之后被停止、超时或中断的调用，以及回答不完整的调用，也有 Token 数：服务商给出的数字，缺少的用估算（每个 ASCII 字符约 1/4 个 Token，其他字符每个 1.5 个）。它们计入这个页面和每日 Token 预算。还没开始回答就被拒绝的调用，以及服务商没有报告数字的完整回答，没有 Token 数。
- **`admin/users`** 先和后端对账（删除已删除用户的 AI 数据），然后列出**有 AI+ 功能的用户**：每个管理员和每个开通了 AI+ 的用户（被暂停的也在，带 `suspended: true`），按用户名排序；Token 是全部时间的合计。*(第二轮)* AI+ 功能被关闭的用户不再列出，即使他还有 AI 数据；这些数据保留（他可以查看和删除，保留期限照常适用，`admin/user` 仍然显示它，并记入审计）。所以这里的 `exists` 始终是 `true`（保留这个键是为了让结构不变）。
- **`admin/user`** 也会对账，只有在这个用户在主程序里已经不存在时才回答 404（没有 AI 数据的用户得到空列表）。**查看会记入审计**：`user "<admin>" viewed the AI chats and memories of user "<name>"` 这一行（对 `admin/chat` 是 `… viewed an AI chat of user "<name>" (<n> messages)`）在返回数据之前送到系统日志；后端取不了它时，回答是 503 `ai.backendDown`，不给数据。
- **`admin/clear`**：`what: "chat"` 需要 `chatId`；`chats` 和 `memories` 不能带它（400）。被清除的对话里正在生成的回答会先被停止。审计日志（`cleared one AI chat of user …`、`cleared all <n> AI chats of user …`、`cleared all <n> AI memories of user …`）在删除的同一个事务里写入，并一直投递，直到后端取走。
- **`admin/limits`** 有 38 个键，其余的列在 5.7 节。前十个：`perUserRunning`（1–4，默认 1）、`globalRunning`（1–64，16）、`chatsPerUser`（10–100000，1000）、`messagesPerChat`（20–5000，400）、`memoriesPerUser`（1–1000，30）、`memoryTokens`（50–250000 个 Token，200）、`callsPerMinute`（1–100，5）、`callsPerHour`（1–2000，20）、`callsPerDay`（1–20000，100）和 `replyMaxTokens`（1–250000 个 Token，3000；最长的回答，作为 `max_tokens` 发给模型，见 5.6）。*(v1.0)* `messageChars` 不再是键：POST 里带它是 400 `ai.badRequest`，16 000 个字符的固定上限显示在状态里。调用上限必须保持顺序（`callsPerMinute` ≤ `callsPerHour` ≤ `callsPerDay`）：否则是 400 `ai.limitOrder`，带 `field`（值太小的那个较长的时间窗），什么都不保存。POST 接受其中任意几个；超出范围或不是整数的值是 400 `ai.limitRange`，带 `field`，未知的键是 400 `ai.badRequest`，这时什么都不保存。修改马上生效（正在进行的调用从不取消），从不关闭 AI，也从不删除或缩短已有的数据。它会记入日志：`AI limits changed by admin "<name>": chatsPerUser 1000 -> 2000`。*(v0.9)* 学习对话和其他对话一样计算：每一个都占 `chatsPerUser` 中的一个，每次提示、解析或总结在它的对话里增加两条消息，所以默认 `messagesPerChat` 为 400 时，每一场练习或考试允许提问 200 次。

### 5.3 `send`、`retry`、`regenerate` 和 `edit` 的事件流

回答**开始之前**的失败是普通的 JSON 错误（403 `ai.disabled` / `ai.notAllowed` / `ai.suspended` / `ai.adminOnly`、400 `ai.tooLong` / `ai.badRequest`、404 `ai.notFound`、409 `ai.busy` / `ai.messageLimit` / `ai.chatLimit` / `ai.keyProblem` / `ai.notRetryable` / `ai.branchMoved` / `ai.connectionOff`、429 `ai.callLimit` / `ai.budget`、503 `ai.backendDown` / `ai.serverBusy`）。否则回答是 `200`，带 `Content-Type: text/event-stream; charset=utf-8`、`Cache-Control: no-store`、`X-Accel-Buffering: no`，没有 `Content-Length`。你的消息（重试时是重置后的回答）一保存好，流就开始，所以服务商的失败以 `error` 事件送来，而不是 HTTP 错误。

每个事件是 `event: <名字>`、`data: <一行 JSON>` 和一个空行：

| 事件 | `data` | 什么时候 |
|---|---|---|
| `start` | `{"chatId": n, "chatTitle": str, "userMessageId": n, "assistantMessageId": n, "model": str, "newChat": bool, "retry": bool, "free": bool, "chatKind": str}` | 第一个，总是有；`free` 是这条回答所用的模式（用户当时的自由模式）；*(v0.9)* `chatKind` 是对话的类型（新对话是 `chat`）。学习路由会发送更多的键（5.5），AI 对话还有 5.8 节的那些键。*(v1.3)* `model` 只发给管理员：非管理员的帧里没有 `model`、`connection` 和 `modelFallback`（5.8）；*(v3.6)* 自由模式下的普通用户，在 AI 对话的帧里有 `model` |
| `thinking` | `{}` | *(第二轮)* 最多一次，而且只在第一个 `delta` 之前：模型开始发送它的推理（OpenAI 的 `reasoning_content` / `reasoning`，Anthropic 的 thinking 块；*(v0.9)* 还有 OpenAI 格式的回答一开头的 `<think>…</think>`、`<thinking>…</thinking>` 或 `<thought>…</thought>` 块，有些服务器把它当作文字发送）。*(v1.3)* 如果有文字，它随后以 `reasoning` 帧到达（只有 AI 对话）；从不记入日志。不发送文字的服务商只会有这一个帧 |
| `reasoning` | `{"text": str}` | *(v1.3)* 模型推理的下一段，不会为空；只有 AI 对话的回答（提示、解析和总结从不有），而且只在第一个 `delta` 之前。所有片段加起来最多 32 768 字节 |
| `reasoningDone` | `{"ms": n, "truncated": bool}` | *(v1.3)* 只发一次，而且只在至少发过一个 `reasoning` 帧时；总是在第一个 `delta` 之前、也在结束帧之前。`ms` 从第一段推理算到第一段回答文字（或流结束）；`truncated`：文字在上限处被截断 |
| `delta` | `{"text": str}` | 回答的下一段，按顺序 |
| `done` | `{"status": "done", "tokensIn": n\|null, "tokensOut": n\|null, "truncated": bool}` | 回答结束了。`truncated`：回答不完整，因为模型在长度上限处停下了，或者 *(v3.8)* 它的上下文窗口满了，或者 OpenAI 格式的流结束时既没有结束原因也没有 `[DONE]`。*(v3.8)* 不完整的回答，Token 数可能是估算的（5.2，`admin/usage`） |
| `stopped` | `{"status": "stopped"}` | **停止** |
| `error` | `{"status": "error", "code": str, "error": "<中文文字>"}`；*(v0.9)* 提示被拦下时再加上 `"withdraw": true`（`ai.hintLeak`，5.5） | 服务商失败、失去访问权限（`ai.notAllowed`、`ai.backendDown`）、用户被暂停（`ai.suspended`，文字 `管理员已暂停你的 AI+ 功能。`）、AI+ 功能被关闭（`ai.disabled`，文字 `AI+ 功能暂时不可用。`）、对话被删除（`ai.notFound`）、*(v3.8)* ai-service 正在关闭（`ai.interrupted`；以前是 `stopped`）；已经生成的文字保留 |

```text
event: start
data: {"chatId":12,"chatTitle":"怎样安排一周的复习？","userMessageId":41,"assistantMessageId":42,"model":"demo-chat-small","newChat":true,"retry":false,"free":false,"chatKind":"chat"}

event: thinking
data: {}

event: reasoning
data: {"text":"用户想要一周的复习计划。"}

event: reasoningDone
data: {"ms":2300,"truncated":false}

event: delta
data: {"text":"先从"}

: keep-alive

event: done
data: {"status":"done","tokensIn":38,"tokensOut":112,"truncated":false}
```

上面的 `start` 帧是管理员的。非管理员的帧里没有 `model`（自由模式的 AI 对话除外，v3.6），也没有 `connection` 和 `modelFallback`，见 5.8。

- 其间没有发送别的内容时，每 15 秒会有一行注释 `: keep-alive`。`done`、`stopped` 或 `error` 中正好一个结束这个流；然后服务器关闭它。
- **回答不依赖于连接。** 客户端离开后，ai-service会继续生成回答，最多每 2 秒、并在结束时保存它的文字。`GET /api/ai/status`（`running`）和 `GET /api/ai/chat`（`status: "streaming"` 的消息和已经生成的文字，对话里 `running: true`）会显示它；请每 2 秒读取一次对话，直到它结束。因为崩溃而停在 `streaming` 的消息会在下次启动时被标记为 `error`，错误码 `ai.interrupted`；*(v3.8)* 被关闭打断的回答当场就这样结束，保留已经生成的文字。
- 生成期间，ai-service每 2 秒检查一次你的会话；会话结束了，或者 AI+ 被关闭了，流就以 `error` `ai.notAllowed` 结束；管理员暂停了你时，以 `error` `ai.suspended` 结束（马上，不用等到下一次检查）。
- 推理不计入下面 1 000 000 个字符的上限，但它会重置 120 秒的空闲计时器。`thinking` 只是一个信号，表示模型正在工作；从没见过它的客户端不会损失什么。重新接上的回答（通过 `GET /api/ai/chat` 读取）没有思考状态，但有到那时为止已保存的 `reasoning` 文字，推理结束后还有 `reasoningMs`。
- **推理（v1.3）。** AI 对话回答的顺序：`start`、`thinking`（0 或 1 次）、`reasoning`（0 次或多次）、`reasoningDone`（0 或 1 次）、`delta`，然后是结束帧。所有来源都被统一成一条流：OpenAI 格式 delta 里的字段 `reasoning_content` 和 `reasoning`（两者都有时以 `reasoning_content` 为准）、内容一开头用 `<think>`、`<thinking>` 或 `<thought>` 包起来的一段（没有结束标记的那一段算推理，不算回答；同样的标记出现在文字后面时仍是文字），以及 Anthropic 的 `thinking_delta` 文字（`redacted_thinking` 没有文字）；Cloudflare AI Gateway 使用同样的格式。第一段回答文字之后到达的推理会被丢弃。这段文字保存在回答消息上（`reasoning`、`reasoningMs`、`reasoningTruncated`；去掉首尾空白，保留开头 32 KiB，和回答文字一起写入），对所有者和读这个对话的管理员显示得一样，从不发回给模型，不用于标题、记忆、用量或回答上限，并随消息一起删除。提示、解析和总结的路由（以及出题和导入）从不发送、保存或检查它：学习流里没有 `reasoning` 或 `reasoningDone` 帧。不认识这两个帧的客户端会忽略它们。
- 对服务商的时间限制：连接 10 秒，第一个字节 120 秒，120 秒没有数据，总共 10 分钟（`ai.up.timeout`）；超过 1 000 000 个字符的回答会被截断（`ai.up.tooLong`）。

### 5.4 错误码

`error` 文字是 ai-service 的（中文；`ai.serviceOff` 是后端的）；下表的含义是页面上显示的意思。

| 错误码 | HTTP | 含义 |
|---|---|---|
| `ai.unavailable` | 502（Nginx） | ai-service 暂时连不上（没有运行）。界面对普通用户显示「AI 暂时无法使用，请稍后再试或联系管理员。」，只对管理员写出 `ai-service`。 |
| `ai.backendDown` | 503 | AI 暂时无法使用（主服务连不上；也包括：身份无效、AI 连接已关闭；文字 `AI 暂时无法使用，请稍后再试或联系管理员。`，和界面里的 `ai.unavailable` 一样，所以用户从不会知道有这个容器）。*(第二轮)* 后端已经 60 秒没有接受 ai-service 的报告时，ai-service 的 AI 用户路由也回答它。 |
| `ai.serverBusy` | 503 | AI 现在太忙（`globalRunning` 的名额都占满了；文字 `AI 现在太忙，请稍后再试。`）。 |
| `ai.internal` | 500 | AI 内部出错了（文字 `AI 内部出错了，请稍后再试。`）。 |
| `ai.disabled` | 403 | AI+ 功能暂时不可用（已关闭；文字 `AI+ 功能暂时不可用。`）。 |
| `ai.notAllowed` | 403 | 你的账号没有开通 AI+ 功能（文字 `你的账号没有开通 AI+ 功能。`）。 |
| `ai.suspended` | 403 | *(第二轮)* 管理员暂停了你的 AI+ 功能（文字 `管理员已暂停你的 AI+ 功能。`）。也是被暂停中断的、正在生成的回答的错误码。 |
| `ai.adminAlways` | 409 | *(第二轮)* 管理员始终可以使用 AI，不能被暂停（文字 `管理员始终可以使用 AI，不能暂停。`）。 |
| `ai.serviceOff` | 409 | *(第二轮)* 由**后端**产生，不是 ai-service：请先在 AI 设置里开启 AI+ 功能（文字 `请先在 AI 设置里开启 AI+ 功能。`）。见 `POST /api/users/update`。 |
| `ai.adminOnly` | 403 | 只有管理员可以这样做（也包括：非管理员调用 `POST /api/ai/free`）。 |
| `ai.featureOff` | 403 | *(v1.1)* 这个功能关着，对所有人或只对你（`feature`：它的键）。 |
| `ai.notFound` | 404 | 找不到了（或者不是你的）。 |
| `ai.busy` | 409 | 上一个回答还在生成。*(v0.9)* 在学习路由上，回答最后还有 `"running"`：正在生成的那个回答的 `RunningInfo`（找不到时是 `null`），好让页面说出是哪一个。 |
| `ai.tooLong` | 400 | 消息超过 16 000 个字符（`limit`：16000，v1.0 起是固定上限）。 |
| `ai.messageLimit` | 409 | 这个对话已经达到 `messagesPerChat`（`limit`）：请开始一个新对话。 |
| `ai.chatLimit` | 409 | 你已经有 `chatsPerUser` 个对话（`limit`）：请删除一些。 |
| `ai.notRetryable` | 409 | 这个回答不能重试，或者这条消息不能编辑（5.8）。*(v0.9)* 每个提示、解析和总结也一样；文字不变。 |
| `ai.branchMoved` | 409 | *(v1.3)* 这条消息已经不在当前显示的分支上：请重新读取对话。 |
| `ai.badModel` | 400 | *(v1.3)* 不能用这个模型（不认识它、它的连接有问题，或者你不能自己选）。 |
| `ai.budget` | 429 | *(v1.3)* 今天给所有普通用户的 Token 预算已经用完。 |
| `ai.hintLeak` | （流里） | *(v0.9)* 这个提示会透露答案，已被拦下（文字 `这个提示透露了答案，已被隐藏。请重新生成。`；带 `withdraw: true`）。 |
| `ai.noWrong` | 409 | *(v0.9)* 这条记录没有可总结的答错的题（文字 `这次没有答错的题（未作答的题不计入 AI 总结）。`）。 |
| `ai.assessFew` | 409 | *(v2.5)* 已保存的学习记录不足 3 条，没有可评估的内容（文字 `学习记录太少，至少需要 3 条。`）。 |
| `ai.assess.unusable` | （事件流） | *（v2.7）* AI 在 3 次调用里都没有给出可用的评估（文字 `AI 这次没有给出合适的评估，请稍后再试。`）。什么都不保存，当天的次数也不会用掉。 |
| `ai.assessDaily` | 409 | *(v2.6)* 用户今天的 AI 学习评估次数已用完（`assessPerDay`；文字 `今天的 AI 学习评估次数已用完，明天再来吧。`）。 |
| `ai.noUsable` | 409 | *(v0.9)* 这条记录里每道答错的题，要么已被删除，要么用户已经看不到它（文字 `这些答错的题已经不可用（题库已删除或没有访问权限），无法总结。`）。 |
| `ai.noDetail` | 409 | *(v0.9)* 这条记录没有逐题详情（在 v0.5 之前保存；文字 `这条记录没有逐题记录，无法总结。`）。 |
| `ai.badRequest` | 400 / 405 / 411 / 413 / 415 | 请求无效。 |
| `ai.memoryLimit` | 409 | 记忆已满（`limit`）。 |
| `ai.memoryTooLong` | 400 | 一条记忆太长（`limit`，即 `memoryTokens`，默认 200，按估算的 Token 数计）。 |
| `ai.callLimit` | 429 | *(v1.0)* 达到了每用户的请求上限（每分钟、每小时或每天）：`cap`、`limit`、`retryAt` 和 `retryAfter`，还有响应头 `Retry-After`。什么都不保存；见 5.6。 |
| `ai.limitOrder` | 400 | *(v1.0)* 调用上限的顺序不对（`field`）：较长的时间窗不能比较短的小。什么都不保存。 |
| `ai.notVerified` | 409 | 请先保存设置并测试成功，再开启 AI。 |
| `ai.keyProblem` | 409 | 已保存的密钥无法解密，请重新输入。 |
| `ai.badUrl` | 400 | 不是完整的 `http://` 或 `https://` 地址（或者带了用户名、查询参数或 `#`）。 |
| `ai.badKey` | 400 | 密钥必须是 1–400 个可见字符，不能有空格（`field`）。 |
| `ai.headerClash` | 400 | 网关密钥和服务商密钥会用到同一个请求头（`field: apiKey`）。 |
| `ai.keyMissing` | 422 | 请先填写这个密钥（`field`）。 |
| `ai.keyReuseConfirm` | 409 | *(v1.3)* 已保存的密钥会发到另一个地址：请在 `confirmHost` 里写明它（`host`、`oldHost`、`slots`）。 |
| `ai.modelMissing` | 422 | 请先选择默认模型。 |
| `ai.badName` / `ai.nameTaken` | 400 / 409 | *(v1.3)* 连接名称需要 1 到 40 个字符 / 已有别的连接用了这个名称（`field: name`）。 |
| `ai.conflict` | 409 | *(v1.3)* 这个连接在这期间被别人改过（`rev` 旧了）：请重新加载。 |
| `ai.connectionLimit` | 409 | *(v1.3)* 已经有 8 个连接了（`limit`）。 |
| `ai.connectionInUse` / `ai.modelInUse` | 409 | *(v1.3)* 还有功能在用这个连接 / 模型（`usedBy`：槽位）。 |
| `ai.defaultNeeded` | 409 | *(v1.3)* 请先选一个新的默认模型（`newDefault`）。 |
| `ai.badRetention` | 400 | 保留天数必须在 1 到 3650 之间。 |
| `ai.limitRange` | 400 | 某个上限不是它范围内的整数（`field`）。 |
| `ai.genCount` | 400 | *(v1.1)* 每次出题的题数（单选加多选）合计必须是 1 到 100（`field`）。 |
| `ai.connectionOff` | 409 | 功能、默认模型或对话所选的 AI 连接已停用（v1.9）。 |
| `ai.gen.*`、`ai.import.*`、`ai.geo.*` | | 出题和导入的错误码在 5.7 节，所在地查询的在 5.9 节。 |
| `ai.interrupted` | （流里，也保存在数据库里） | 服务重启，回答被中断了。 |
| `ai.up.auth` | 502 | AI 服务商拒绝了这个密钥（HTTP 401），或者拒绝了这次请求（403）。 |
| `ai.up.quota` | 502 | AI 服务商账号的额度或余额不足。 |
| `ai.up.notFound` | 502 | AI 服务商找不到这个模型或地址。 |
| `ai.up.rateLimit` | 502 | AI 服务商太忙（触发限流）。 |
| `ai.up.overloaded` | 502 | AI 服务商过载。 |
| `ai.up.server` | 502 | AI 服务商内部出错了。 |
| `ai.up.badRequest` | 502 | AI 服务商拒绝了这个请求。 |
| `ai.up.timeout` | 504 | AI 服务商没有及时回应。 |
| `ai.up.connect` | 502 | 连不上 AI 服务商，或者 *(v3.8)* 回答到一半连接断了。 |
| `ai.up.protocol` | 502 | 服务商的回应无法读取（也包括重定向，或者没有 `message_stop` 就结束的 Anthropic 流）。*(v3.5)* 没有任何文字就结束的提示、解析或总结也是这个代码，*(v3.8)* 既没有文字也没有推理的 AI 对话回答也是（有推理时存为 `done`）。 |
| `ai.up.refused` | 502 | AI 拒绝回答。 |
| `ai.up.tooLong` | （流里） | 回答太长，已被截断。*(v3.5)* 还没写出文字就用完了长度上限的提示、解析或总结也是这个代码，*(v3.8)* 没有推理的 AI 对话回答也一样。 |

服务商的回应怎样映射到 `ai.up.*` 错误码：先看它正文里的错误类型或错误码（也包括在 200 之后、在流里送来的错误，有些网关会这样发；那里的数字错误码按 HTTP 状态读取；*(v3.8)* 笼统的 `invalid_request_error` 不会盖过 401、402、404、429 或 5xx 这样明确的 HTTP 状态），否则看 HTTP 状态：401 / 403 是 `auth`；402 是 `quota`；404 是 `notFound`；429 是 `rateLimit`；503 / 529 是 `overloaded`；其他 5xx 是 `server`；其他 4xx 是 `badRequest`；3xx 和读不懂的回应是 `protocol`；没有任何文字的拒绝或内容过滤是 `refused`。在用量统计里，错误码保存时不带 `ai.up.`。

### 5.5 学习路由（v0.9）

这四个路由为练习中、结果页上和学习记录里的 AI+ 功能服务。`study/ask` 和 `summary/ask` 是 **AI 用户** 路由，回答的方式和 `send` 一样（5.3：同样的事件流，同样的 Nginx 开始次数限制，用 `POST /api/ai/stop` 停止）。`study/saved` 和 `summary/saved` 只需要 **已签名**，所以 AI+ 功能已关闭、被暂停或不可用的用户，仍然可以读取之前保存的内容。题目和记录从来不是浏览器给的：ai-service 用调用者自己的会话从后端读取它们（第 6 节），所以用户只能就自己能看到的题库里的题、以及自己的记录提问。无效的请求体会在访问检查之前就被拒绝（400 `ai.badRequest`）。

**学习对话。** 每个回答都保存在它自己类型的对话里。这些对话和别的对话一起列出（`ChatSummary.kind`、`ChatSummary.recordId`）：

| `kind` | 一个对话对应 | 保存的 `title` | `recordId` |
|---|---|---|---|
| `chat` | AI 对话（`send`） | 第一条消息的开头 | `null` |
| `practice` | 每一场练习（它的 `key`） | `YYYY-MM-DD HH:MM`，这一场开始的时间 | 记录；从它的结果页提过问之后才有 |
| `exam` | 每一场考试（它的 `key`） | `YYYY-MM-DD HH:MM`，这一场开始的时间 | 记录 |
| `summary` | 每条记录 | 记录的 `at` | 记录 |

保存的标题只有时间；界面按类型加上本地化的后缀（中文是 `-练习` / `-考试` / `-AI总结`，英文是 `-Practice` / `-Exam` / `-AI summary`，日文是 `-練習` / `-試験` / `-AIまとめ`）。这个时间是这一场开始的时间，按 xexam-ai-service 容器的时区计算，取自记录的 `startedAt`，否则取请求的 `startedAt`，再否则原样取记录的 `at`；比现在晚 5 分钟以上或比现在早 400 天以上的开始时间按现在算。`recordId` 只用于显示（恢复备份之后 id 可能被重用）：为一条已保存的记录提问时设置一次，从不用来查找对话。对话是按类型和场次键找到的；同时指明记录**和** `key` 的提问，必须和这条记录保存时的键一致，否则 404 `ai.notFound`。保存时没有场次键的记录（v0.9 之前的每一条）在第一次对它使用 AI 时，得到一个自己的对话，类型是这条记录的类型，标题是记录的时间。

学习对话遵守每个对话都适用的普通规则：AI+ 关闭时用户仍然可以读取和删除它们，它们计入 `chatsPerUser` 和 `messagesPerChat`（`chats/delete`、保留期限、`admin/user`、`admin/chat` 和 `admin/clear` 也把它们当作普通对话），管理员的查看以同样的方式记入审计。学习回答不用记忆、不用对话里更早的消息，也从不用自由模式：提示词就是这个功能的指令，加上正好一条用户消息，`Message.free` 是 `false`。

#### `POST /api/ai/study/ask`

请求体（这些以外的键是 400 `ai.badRequest`；除 `fresh` 外，可选的键 `null` 算作没有）：

| 键 | 值 | |
|---|---|---|
| `kind` | `"hint"` 或 `"explain"` | 必需 |
| `mode` | `"practice"` 或 `"exam"` | 必需：这一场的类型 |
| `source` | `"practice"` 或 `"result"` | 必需：在哪里提问（练习页面，或者结果页 / 记录详情） |
| `questionId` | 字符串，`^[0-9A-Za-z_-]{1,64}$` | 必需 |
| `no` | 1 到 100000 的整数 | 必需：用户看到的题号 |
| `qlang` | `"en"`、`"zh"` 或 `"ja"` | 必需：题目显示所用的语言 |
| `key` | 32 个小写十六进制数字 | 场次键（`POST /api/attempt` 的 `key`） |
| `startedAt` | 整数，至少 1 | Unix 秒，这一场开始的时间 |
| `recordId` | 正整数 | 已保存的记录，用于结果页 |
| `lang` | `"en"`、`"zh"`（`"zh-CN"` 也行）或 `"ja"` | 回复的语言；没有 = 后端所知的用户设置语言 |
| `fresh` | 布尔值 | *(v1.3)* `true` = **重新生成**：从不用共享回答，总是重新调用模型；没有 = `false` |

允许的组合：提示只能用于 `mode` 为 `practice` 并且 `source` 为 `practice`；`source` 为 `practice` 需要 `mode` 为 `practice` 并且没有 `recordId`；`mode` 为 `exam` 需要 `source` 为 `result` 和一个 `recordId`；没有 `recordId` 时 `key` 和 `startedAt` 都需要。

按这个顺序：先验证，然后是 `send` 的访问检查（403 `ai.disabled` / `ai.notAllowed` / `ai.suspended`，503 `ai.backendDown`，409 `ai.keyProblem`）；然后从后端取题目（后端连不上或它的回答读不懂时 503 `ai.backendDown`；后端说会话已经不在、或用户没有 AI+ 功能时 403 `ai.notAllowed`；题目不存在、属于用户不能看到的题库、或不在指明的记录里时 404 `ai.notFound`）；然后是对话；然后是名额：409 `ai.busy`（带 `running`）、409 `ai.chatLimit` / `ai.messageLimit`（`limit`），这些都在保存任何东西之前。之后回答开始流式输出。

模型拿到什么：**提示**拿到不带答案的题目（从不给正确答案、它的解析或它的备注）；**解析**拿到题目、答案、以及保存的解析，在结果页上（`source` 为 `result`），当 `studyShare` 为 0 时，还有用户当时的作答，或者这道题没有作答（默认使用共享回答，一段文字给所有人看，所以从不谈到用户自己的作答）。题目有 `qlang` 这种语言的翻译时，就用它显示。保存的用户消息是不带任何答案部分的题目文字，截到 4000 个字符。*(v3.7)* 图片从不发送；带图片的题，文字里会说明这一点。*(v3.8)* 题号也不发送。

*(v1.3)* **共享回答。** `studyShare` 开着时，完成的回答按题目内容、种类和回复语言各存一份，下一个来问的用户马上得到这份文字：`start` 事件里有 `"shared": true`，文字以一个 `delta` 送来，不调用模型，也不计入请求次数。*(v3.8)* 保存着的提示在给出之前，会先对照现在的正确答案检查；如果它会透露答案（答案后来更正过），就重新写一个提示，照常计数，并取代旧的。

*(v0.9.1)* **再问一次。** 对话里已经有同一道题、`kind` 和 `source` 都相同的回答时（不论状态：完成、失败、停止或被扣下），这次提问就是重新生成：发给服务商的请求以 `retry`（5.2）那样的带编号备注结尾，N 是 1 加上已有回答的数量；在 Cloudflare AI Gateway 上还带 `cf-aig-skip-cache: true`。`summary/ask` 对它的对话里已有的总结也这样做。第一次提问两样都不带，所以会缓存的网关可能用缓存来回答。备注从不保存也不显示。

流和 5.3 的一样。`start` 事件带更多的键：

```text
event: start
data: {"chatId":12,"chatTitle":"2026-11-12 09:30","userMessageId":41,"assistantMessageId":42,"model":"demo-chat-small","newChat":true,"retry":false,"free":false,"chatKind":"practice","kind":"hint","questionId":"a1b2c3d4e5f6","questionNo":3,"source":"practice","recordId":null,"sample":null,"lang":"en","shared":false}
```

*(v3.8)* **解析**的 `start` 事件还有 `answerKey`，即写这段文字时的正确答案：选项字母的数组（`["B"]`），热点题则是每个小项一个选项序号的数组（`[0,1,0]`）。它和回答一起保存，这样页面能看出答案后来更正过。提示从来没有它。

只有 `source` 为 `result` 时 `recordId` 才是那条记录（否则是 `null`）；`sample` 始终是 `null`；`lang` 是回复的语言（`en`、`zh-CN` 或 `ja`）。达到 6000 个字符的提示会在那里被截断，以 `done` 和 `truncated: true` 结束。和 5.3 一样，帧里只有管理员才有 `model`（v1.3）。

**提示从不透露答案。** ai-service 在提示生成的同时，对照答案检查它的文字，只有确定没有提到答案的文字才放出去。如果检查发现提示透露了答案，回答就以事件 `error` `ai.hintLeak` 和 `"withdraw": true` 结束：客户端必须删掉它已经显示的这段提示文字。这个提示的任何内容都不保存（消息的状态是 `error`，错误码是 `ai.hintLeak`，`content` 为空），这次调用在用量里算作一次错误，ai-service 每分钟最多向系统日志写一行（`AI hint withheld because it gave the answer away (user "<name>")`，然后是 `<n> more AI hints were withheld since the last report`），这一行从不包含任何文字。再问一次（新的请求，不是 `retry`）会得到新的提示。这个检查是由词表和规则组成的安全网，不是保证。*(v3.8)* 它读句子更仔细：“正确”这类词的普通用法、带编号的步骤或术语列表可以通过；把各个陈述重复一遍并在后面写上判断的列表会被拦下。含有 `<think>`、`</think>`、`<thinking>` 或 `</thinking>`（不分大小写；只有 OpenAI 格式的回答最开头的 `<think>…</think>` 片段按推理处理，在检查之前丢掉）的提示也会同样被扣下。解析和总结不检查：它们本来就是要说出答案的。

#### `GET /api/ai/study/saved`

查询参数，用原始值（它们都不需要百分号编码），每个名字最多出现一次，未知的名字被忽略：`mode`（`practice` 或 `exam`）、`key`（32 个小写十六进制数字）或 `record`（正的 id）中正好一个、`source`（`practice` 或 `result`）、`question`（上面那样的题目 id）和 `kind`（`hint` 或 `explain`）。适用和 `ask` 同样的组合（提示只能是 `practice` 加 `practice`；`source` 为 `practice` 需要 `mode` 为 `practice` 和一个 `key`；`mode` 为 `exam` 需要 `source` 为 `result`；`record` 需要 `source` 为 `result`）；其他一律是 400 `ai.badRequest`。

回答：`StudyAnswer` 的 `Saved`。`latest` 是这道题在那个位置上最新的回答，不论状态如何（正在生成时是 `streaming`，带着已经生成的文字；每 2 秒再读一次，直到结束）；`lastGood` 是最新的、`status` 为 `done` 并且有文字的回答，只在 `latest` **不是 `done`** 时才有值（否则是 `null`），所以失败的或被拦下的重试，仍然能显示上一个好的回答。*(v3.8)* v3.8 起写的解析，两者都有 `answerKey`（见 `ask`）。同一道题的练习回答和结果页回答是分开保存的（`source`）。什么都没找到：`{"chatId": null 或对话的 id, "chatTitle": 对话的标题或 null, "latest": null, "lastGood": null}`。

使用 `record` 时，ai-service 通过这条记录的身份找到对话，这个身份它向后端要（`record-info`，第 6 节），并在内存里最多保留 10 分钟（最多 1000 条记录）；不是这个用户的记录，或者类型不是 `mode` 的记录，得到上面那个空回答；后端不能回答时是 503 `ai.backendDown`。读取不需要 AI+ 功能，所以 AI 关闭时也能得到回答。

#### `POST /api/ai/summary/ask`

请求体 `{"recordId": <正的 id>, "lang"?: "en" | "zh" | "ja"}`，没有别的键。总结看的是用户在这条记录里答错的题：ai-service 向后端要其中**最多 `summaryMaxItems` 道**（默认 40，10 到 70，见 `admin/limits`），随机选取（不重复）并保持记录里的顺序，带着它们的题目和答案部分；题目和答案的文字合计最多 120 000 个字符（更长的文字按公平的份额截短）。*(v3.8)* 提示词里，`summaryMaxItems` 允许的每道题最多占 1000 个字符（默认合计 40 000；以前每道 750）：超过时，短的题保持完整，长的缩短，用户的答案和正确答案的文字始终保留。没有作答的题不计入。拒绝的情况：403 `ai.notAllowed`（会话已经不在，或没有 AI+），404 `ai.notFound`（不是这个用户的记录），409 `ai.noDetail`（这条记录没有逐题详情），409 `ai.noWrong`（没有作答后答错的题），409 `ai.noUsable`（每道答错的题要么已被删除要么已经看不到），再加上 `send` 的那些错误。对话是这条记录的 `summary` 对话（每条记录一个，标题是记录的 `at`）；再问一次会在里面增加一份新的总结。`start` 事件里 `chatKind` 是 `summary`，`kind` 是 `summary`，`questionId`、`questionNo` 和 `source` 是 `null`，`recordId` 是这条记录，`sample` 是一个 `StudySample`，还有 `lang`。保存的用户消息是机器用的一行 `[AI summary] <at> <kind> <used>/<usable>/<wrong>`；界面显示的是一个标签，而不是它。

`sample`：`used` 是发给模型的答错的题数（最多 `summaryMaxItems`，默认 40），`usable` 是题目仍然存在并且看得到的答错的题数，`wrong` 是记录里答错的题数。没有全部用上时，界面会告诉用户「基于 `wrong` 道答错的题中的 `used` 道」。

#### `GET /api/ai/summary/saved`

查询参数 `record=<正的 id>&at=<12 位数字>`：`at` 是记录的 `at` 去掉标点（`2026-11-10 15:10` 是 `202611101510`）；其他一律是 400 `ai.badRequest`。回答：`SummaryAnswer` 的 `Saved`，`latest` / `lastGood` 的规则相同。它不调用后端，也不需要 AI+ 功能。对话是按记录 id **和**它的时间找到的，所以一条记录被删除后，被一条 id 相同的新记录取代时，不会被误认成它。

#### `POST /api/ai/assess/ask` *(v2.5；v2.6)*

主页仪表盘上的学习状态评估。请求体只有 `{"lang"?: "en" | "zh" | "ja"}`（别的都是 400 `ai.badRequest`）。ai-service 向后端要调用者自己的数字（`/internal/ai/assess`，第 6 章），再据此写一段简短而鼓励人的纯文字（先用一两句以自然或宇宙意象写成的散文诗，再根据数字给两三句建议）（*v2.6*；以前是约 300 词、带标题和 7 天计划）；模型只拿到这些数字，拿不到题目、题库、工作表、用户名或记忆。

*(v2.6)* 它是**独立的功能** `assess`：AI+ 检查和每个用户、全局的功能开关都用键 `assess`（关闭时 403 `ai.featureOff`），模型和思考强度来自模型槽位 `assess`，它的调用在按功能的用量里显示为 `assess`。它和每个 AI 调用一样，仍计入每个用户的请求上限，Nginx 里的开始次数限制也一样。**每天的限制**：每个用户在 ai-service 的每个本地日（`TZ`）最多 `assessPerDay`（默认 3）次**成功的**评估；`assessAdminsExempt` 为 1（默认）时管理员不受限制。次数记在 `assess_latest` 里，只有回答以 `done` 结束并且有文字时才加一，所以失败或停止的不占次数。`assessPerDay` 为 0 时，对它限制的所有人关闭评估（403 `ai.featureOff`）。

检查的顺序：验证请求、`send` 的 AI 用户检查、从后端取数字（已保存的记录不足 3 条时 409 `ai.assessFew`），然后是每天的限制（409 `ai.assessDaily`，在占用任何位置或保存任何东西之前），然后像 `send` 一样处理对话和位置。对话以引用 `assess@<本地日期>`（接受请求的那一天）、以该日期为标题存成 `summary` 对话，每天一个（同一天再问一次，会在里面追加一对）；所有列表里它的类型都是 `assess`，保存的用户消息是机器行 `[AI assessment] latest=<YYYY-MM-DD HH:MM> 30d <records>r <answered>q`，界面上用标签代替它。`start` 事件里 `chatKind` 和 `kind` 是 `assess`，`questionId`、`questionNo`、`source`、`recordId`、`sample` 是 `null`，另有 `lang` 和 `basis`（`{"days", "records", "answered", "latestAt"}`）。回答以 `done` 结束并且有文字时，它也成为用户的**最新评估**（`GET /api/ai/assess/latest`），和对话分开保存：删除对话、**删除全部对话**、管理员清除和保留期都不会删掉它；删除用户会删掉它。

*（v2.7）* **回答完整而且经过检查。** 提示词重写了：模型拿到的是 ai-service 根据数字算好的带标签的普通事实（例如答对的百分比、最活跃的星期几、每周数量的走势、最长的间隔），从不是原始数组，要求写一段三四句话的短文，不规定确切的字数，不计数，不写草稿、列表、Markdown 和表情符号。ai-service 向服务商要**完整**的回答（OpenAI 兼容的路线；其他格式在上游是流式的，再收集起来），先清理（推理片段、代码围栏、Markdown 标记、包住全文的引号、换行、*(v3.8)* 结尾的表情符号），再检查：不能为空，30 到 260 个字（zh / ja）或 15 到 170 个词（en），是要求的语言（*v3.8*：中文和日文按假名的比例来区分），以句末标点结束，没有 `字(12)` 这样的计数、`Total length:` 或 `Verify Constraints` 这样的过程文字，也不是列表。通过后，事件流只送一个带完成文字的 `delta` 事件，然后是 `done`（`truncated` 为 `false`）；`start` 事件和以前一样。通不过检查的回答、在 token 上限处被截断的回答（下一次调用不带思考强度）和临时的上游错误（隔 2 秒再来一次）会重新要，**一共最多 3 次调用**。不是暂时性的上游错误会立刻以它自己的代码结束这次请求（和其他 AI 回答一样）；只有 3 次调用都用完了才用 `ai.assess.unusable`。没有哪次给出可用文字时，事件流以代码为 `ai.assess.unusable` 的 `error` 事件结束，助手消息存成错误，不会成为最新的评估，当天的次数也**不会**用掉。停止会立刻结束这次尝试，什么也不保存。重试不计入每用户的请求上限（第 5.6 节）：这个请求只算一次，也就是第一次调用。每次调用的 token 都有记录，重试的也在 `assess` 功能的用量里。

*（v2.7）* **思考空间。** 一次调用带思考强度时，发给上游的 token 上限是**每条回答最多 Token 数**加上思考的空间，因为很多模型把思考算在 `max_tokens` 里：该强度系列最低的两档（以及 `low`、`minimal`、`none`）加 2048，`medium` 加 4096，更高的档加 8192，最多 32 768。Anthropic 格式的路线受这条路线自己的 token 上限（4096 或 8192，来自 token 阶梯）限制，但不会低于回复上限本身。没有强度时上限就是回复上限，不变。这适用于所有经过对话计划的调用：AI 对话、提示、解析、总结、评估和记忆建议；AI 出题和导入有自己的预算。

#### `GET /api/ai/assess/latest` *(v2.6)*

取代 v2.5 的 `GET /api/ai/assess/saved`（已删除；现在回答 404 `ai.notFound`）。没有查询参数。只需要**已签名**：读已保存的文字不需要 AI+ 功能，也不调用后端。

```json
{"assess":{"text":"You answered 120 questions in 9 days …","lang":"en","day":"2026-11-22","createdAt":1795339200,"latestAt":"2026-11-22 09:10","records":12,"answered":120,"model":"demo-chat-small"},"today":"2026-11-22","running":false,"perDay":3,"remaining":2}
```

- `assess`：用户最新一份完成的评估，或 `null`。`text` 是回答，`lang` *(v3.8)* 是它的语言（`en`、`zh-CN` 或 `ja`），`day` 是提问那天 ai-service 的本地日期，`createdAt` 是完成时的 Unix 秒数，`latestAt`、`records` 和 `answered` 是写它时依据的数据。`model` 只发给管理员。
- `today`：ai-service 的本地日期（`YYYY-MM-DD`）。
- `running`：今天还有一份评估正在生成时是 `true`（例如在另一个标签页里）。
- `perDay` 和 `remaining`：调用者的限额和今天还剩的成功次数；调用者不受限制时（`assessAdminsExempt` 为 1 时的管理员）两者都是 `null`。
- *（v2.7）* 通不过今天检查的已保存文字（计数、草稿、被截断、*(v3.8)* 语言不对）会被隐藏：`assess` 是 `null`，就像从没保存过一样，今天产生它的那次也不计入 `perDay`（下一次好的评估重新开始当天的计数）。什么都不删除、不迁移。

#### 忙碌的回答

正在为这个用户生成一个回答（默认一次一个，`perUserRunning`；记忆建议不算），或者这个对话里已经有一个：和 `send` 一样是 409 `ai.busy`，现在最后多一个 `"running"`：一个 `RunningInfo`（哪个对话、哪条消息、哪种回答、针对哪道题或哪条记录），找不到时是 `null`。页面用它说出正在生成的是哪个回答，并提供停止它（用它的 `chatId` 调用 `POST /api/ai/stop`）后再提问。ai-service 从不自己停止它。

#### 日志和隐私

题目文字、提示、解析、总结、答案、对话标题、场次键和记录时间，从不写进后端或 ai-service 的日志；Nginx 的访问日志记录的路径不带查询字符串，所以保存类路由的 `key` 和 `at` 不会进入它。如果后端的某个回答读不懂，ai-service 每分钟最多记一行（`AI link: an answer of <path> could not be read`），只让那一个请求以 503 `ai.backendDown` 失败；数据路由的 404 不改变 AI 连接的状态。

### 5.6 每用户的请求上限和回答长度 *(v1.0)*

- **计入的情况。** 每一个通过准入后、由 ai-service 为登录用户向 AI 服务商发出的调用：AI 对话的发送和重试（从 v3.6 起不包括自由模式，见下）、学习的提问（提示、解析、总结，包括「重新生成」和「停止它，生成这一个」）以及每次记忆建议。结果如何不影响计数：以停止或出错结束的调用也计入。不计入的：管理员的连接和模型测试（`connections/save`、`connections/test`、`models/pick`、`models/test`、带 `default` 的 `enable`）和模型列表（`admin/models`）；读取已保存的回答、对话或记忆；以及在准入之前就被拒绝的请求（`ai.busy`、`ai.serverBusy`、`ai.disabled`、`ai.suspended`、`ai.tooLong`、`ai.chatLimit`、`ai.messageLimit`、`ai.memoryTooLong`）。`callsAdminsExempt` 为 0 时，管理员和其他人有同样的上限。
- **自由模式** *(v3.6)*。在自由模式下发出的 AI 对话调用（`send`、`retry`、`regenerate`、`edit`），不管是普通用户还是管理员，既不会被这些上限也不会被每日 token 预算拒绝，进行中和结束后都不计入请求上限（它的 token 仍计入每日预算，预算用完后普通用户的其他请求会被拒绝）；状态里的 `calls.chatExempt` 说明了这一点。同一个用户的提示、解析、总结、学习评估和记忆建议仍然受上限限制。调用仍会记录：在 `GET /api/ai/admin/usage` 里算作 AI 对话，并计入当天的 token。模式只在收到请求时读取一次。`ai.busy`、`ai.serverBusy`、`ai.tooLong`、`ai.chatLimit` 和 `ai.messageLimit` 照常适用。
- **上限。** 每个用户：`callsPerMinute`（默认 5）、`callsPerHour`（20）和 `callsPerDay`（100），在 `admin/limits` 里设置。分钟和小时上限是滚动窗口（最近 60 秒和最近 3 600 秒）。天上限统计服务器时区（ai-service 的 `TZ`，见 deployment.md）今天 0 点以来开始的调用，并在下一个 0 点重新开始。正在进行的调用也计入。降低上限从不停止正在进行的调用；它会阻止该用户，直到有足够的调用离开窗口，或者（天上限）直到下一个 0 点。
- **拒绝。** HTTP 429，JSON，带响应头 `Retry-After`（和 `retryAfter` 的秒数相同）：

  ```json
  {"error": "你的 AI 请求额度已用完（每小时 20 次），请联系管理员设置 AI 请求额度上限。", "code": "ai.callLimit", "cap": "hour", "limit": 20, "retryAt": 1762950300, "retryAfter": 712}
  ```

  `cap` 是 `minute`、`hour` 或 `day`：最后一个释放的上限。`limit` 是它的值。`retryAt` 是它释放的 unix 秒数（对于 `day`，是服务器时区的下一个 0 点）。`retryAfter` 是从现在起的整秒数，至少为 1。文字里会说出是哪个上限；天上限以「明天 0 点后可以再次使用。」结尾。客户端按 `code` 翻译，从不按文字。什么都不保存，发送者保留它发出的文字。流开始之前，拒绝是普通的 JSON，和 `ai.busy` 一样。Nginx 自己的 429（第 5.1 节）不是 JSON，是另一个上限。
- **计数。** 当 AI+ 对你可用时，`GET /api/ai/status` 有 `calls`（见上面的 Shapes）。`GET /api/ai/admin/users` 和 `GET /api/ai/admin/user` 的管理员行有 `calls`（`used`、`blocked`）。`GET /api/ai/admin/usage` 中带用户 id 的每个 `byUser` 行有 `today`。
- **日志。** 用户达到某个上限时，系统日志里在该上限释放之前写一行：`user "<name>" reached the AI request cap (20 per hour)`。每个被拒绝的请求不写一行。
- **回答长度。** 一次计入的调用把 `replyMaxTokens`（默认 3000，1 到 250000 个 Token）原样作为 `max_tokens` 发出，与请求的语言无关。*（v2.7）* 调用带思考强度时，发出的上限是这个值再加上思考的空间（最低两档 2048，medium 4096，更高的 8192，最多 32 768；Anthropic 格式的路线不超过它自己的上限），所以它仍是可见回答的预算。连接测试和模型列表保留它们自己的请求体。如果 OpenAI 兼容服务商拒绝这个字段（400 或 422，并点名 `max_tokens`，发生在任何流事件之前），会在同一次调用里改用 `max_completion_tokens` 再试一次，然后不设上限再试。OpenAI Responses 连接发出 `max_output_tokens`（至少 16），服务商拒绝时不设上限再试一次；设为不限时不发这个字段。如果 Anthropic 服务商拒绝 `max_tokens`，会改用已保存的测试值（当它更小时）再试一次。重试属于同一次调用：它只按上限计一次，只写一行用量。成功的那一步会按设置记住，直到下一次重启。*(v3.8)* 拒绝时说出了模型允许的最大长度（例如“最多 16384”），就用这个数字把同一个请求再发一次，之后这个连接和模型的调用都不会要得更多，直到重启或修改回答长度。拒绝时没有说出数字，或者说的是上下文窗口，就只有这一次调用按上面的办法退让。达到上限的回答以 `done` 结束，并带 `truncated: true`（AI 对话里会显示提示）；长回答，或对会先思考再回答的模型，请调高 `replyMaxTokens`（它们的思考也计入）。
- **其他上限。** 一条消息最多 16 000 个字符（固定，不是设置）。记忆按估算的 Token 数计（`memoryTokens`，默认 200：ASCII 字母约 1/4 个 Token，其他字符 3/2 个）。降低上限时，已有的消息和记忆从不会被截短。

### 5.7 AI 题库、文件导入与功能权限（v1.1）

以下所有路由都遵循 5.1 节的规则。确切的请求体和应答见 `openapi.yaml`。

| 路由 | 谁可以用 | 内容 |
|---|---|---|
| `POST /api/ai/gen/start` | 有 AI+ 且拥有出题功能与题库管理权限的用户 | 开始出题。请求体：从整个题库出题是 `{"source": "bank", "bankId": <int>}`；从勾选的工作表（1 到 200 个）或其中的错题出题是 `{"source": "scope" \| "wrong", "sheets": [{"bank": <int>, "sheet": "…"}, …], "name": "…"}`，`name` 是新题库的名称。每个用户同时只能有一个任务。*(v3.4)* `scope` 和 `wrong` 可带可选的 `categoryId`（`<int>` 或 `null`，仅管理员），作为新题库的分类；不是正整数、非管理员带了分类，或 `source` 为 `bank` 时带了 `categoryId`，都返回 400 `ai.badRequest`。回答：202 `{"job": Job, "gen": GenStatus}`。 |
| `GET /api/ai/gen/job?id=<int>` | 任务所有者 | `{"job": Job}`。带 `after=<编号>`（和 `lang`：`en`、`zh` 或 `ja`）时，还有到目前为止写好的题（5.8）。 |
| `POST /api/ai/gen/cancel` | 任务所有者 | 请求体 `{"id": <int>, "keep"?: <bool>, "decline"?: <bool>}`；回答 `{"job": Job}`。取消排队中或运行中的任务。文件导入正在写题时，`keep: true` 改为把已完成的题存成一个不完整的题库（其他时候就是普通的取消）。*(v3.8)* `decline: true` 表示“不导入”：只在任务还在等待确认时取消它。任务已经不在等待确认时（在另一台设备上确认了，或者已经结束），它照旧进行：409 `ai.import.notWaiting`，带 `job`。已经来不及取消：409 `ai.gen.tooLate`，带 `job`。 |
| `POST /api/ai/gen/dismiss` | 任务所有者 | 请求体 `{"id": <int>}`；隐藏已结束任务的卡片（`{"ok": true}`）。 |
| `GET /api/ai/admin/gen?limit=50` | 管理员 | `{"jobs": […]}`：所有用户的近期任务（`limit` 为 1 到 200），每个是一个 Job，再加上 `userId`、`username`、`tokensIn` 和 `tokensOut`。 |
| `POST /api/ai/import/upload` | 有 AI+ 且拥有导入功能与题库管理权限的用户 | 原始正文，`Content-Type: application/octet-stream`（其他类型返回 415 `ai.badRequest`），文件名以 URL 编码放在 `X-Filename` 中，必须有 `Content-Length`（否则 411），可以带 `X-Ui-Lang`（`en`、`zh`、`ja`；有助于识别旧的文字编码）。不超过 AI 设置中的文件上限。回答：202 `{"job": Job, "gen": GenStatus}`；之后在后台读取和识别文件。识别期间，任务的 `read` 为 `{"done": n, "total": m}`（已读部分数/全部部分数；部分数确定之前为 `{0, 0}`），卡片上显示为 **正在识别 n/m 段**。失败 `ai.import.tooMuchText` 带有 `errorArg`：问题文件的最大字数（300 000 与 10 000 × (`recognizeMaxCalls` − 2) 中较小者），显示在提示中。至少有 3 行像题目的文件不再单独做分类调用，由最前面 2 段判断它是否是题目。*(v3.8)* 原文超过 3000 个字符的题不导入，并在任务里列出（`tooLong`）；只有每道题都太长时，整个文件才失败（`ai.import.tooLongQuestion`）。 |
| `POST /api/ai/import/confirm` | 任务所有者 | 确认预览。请求体 `{"id", "name"}`：`name` 是确认步骤里填写的题库名称（必填，去掉首尾空白；为空返回 400 `ai.import.nameEmpty`，太长或含控制字符返回 400 `ai.gen.badName`，已有同名题库返回 409 `ai.import.nameTaken`；任务继续等待，不创建任何内容）。*(v3.4)* 可选的 `categoryId`（`<int>` 或 `null`，仅管理员）：新题库放进这个分类；不是正整数，或非管理员带了分类，返回 400 `ai.badRequest`，任务继续等待。再次检查权限；题库由后端创建；每日配额在此计入。回答：`{"job": Job, …}`。任务已经不在等待确认：409 `ai.import.notWaiting`，带 `job`；*(v3.8)* 这时它的名称和分类保持不变。 |
| `POST /api/ai/admin/free` | 管理员 | 切换一个账户的自由模式：请求体 `{"userId": n, "free": bool}`，回答 `{"user": AdminUserRow}`。*(v3.6)* 任何账户都可以，包括普通用户（以前只能是管理员，否则 409 `ai.freeAdminOnly`；这个错误码已经没有了）。用户不存在时 404 `ai.notFound`。 |
| `POST /api/ai/admin/features` | 管理员 | 设置用户的功能权限：v2.5 及以前是六个键（`chat`、`hint`、`explain`、`summary`、`generate`、`import`），v2.6 起是**七个**（`assess` 在 `summary` 之后；对象必须正好包含这七个布尔值，否则 400 `ai.badRequest`）。管理员从不因每个用户的功能权限被拒绝。 |
| `POST /api/banks/sheets/delete` | 题库管理（主应用） | 请求体 `{"id": <题库 ID>, "sheets": ["…"], "withRecords": true 或 false}`。删除可管理题库中的部分工作表（1 到 200 个不重复的名称，带其他键 → 400），回答和 `POST /api/banks/delete` 一样；*(v3.5)* 可选的 `"slim": true` 同样会让回答不含 `bank`。*(v3.8)* 不带 `withRecords` 时，学习数据都保留，统计也保留（v3.7 及以前会为所有人删掉统计）：记录里这些题显示为已删除，把这个工作表再导入同一个题库，错题本里的题就会回来。带上它时，删除这些题的统计和在记录里的详情，管理员删所有用户的，可管理题库的用户只删自己的；一道题都不剩的记录会删除，其他记录重新计算 `total`、`correct` 和 `percent`，并去掉已删除工作表的名字。404 `MSG_BANK_NOT_FOUND`；列出全部工作表时 400 `MSG_SHEETS_ALL`（应改为删除整个题库）；AI 题库为 400 `MSG_AI_BANK_SHEETS`。 |

**任务。** `Job` 有这些键，按这个顺序：`id`、`state`（`queued`、`running`、`done`、`failed`、`cancelled`）、`phase`（进行中时是 `planning`、`writing`、`saving`；文件导入先是 `reading` 和 `confirm`；其他时候是 `null`）、`source`（`bank`、`scope`、`wrong`、`file`）、`name`、`from`（最多 10 个来源题库 `{"id", "name"}`）、`fromCount`、`file`（`{"name", "type", "size"}`）、`mode`（`questions` 或 `material`）、`read`、`confirmBy`（Unix 秒，等待确认时才有）、`errorArg`、`skipped`、`total`、`taken`、`approx`、`found`（和 `total` 是同一个数）、`tooLong`、`aiAnswers`、`unreadable`、`pages`、`waiting`、`made`、`goal`、`calls`、`createdAt`、`startedAt`、`finishedAt`、`bankId`、`error` 和 `stop`。用不上的键是 `null`。*(v3.8)* 新增的：

| 键 | 含义 |
|---|---|
| `tooLong` | 文件导入：因为原文太长而不导入的题的题号（从 1 开始）；没有时是 `null` |
| `aiAnswers` | 文件导入，`questions`：有多少道题在文件里没有答案，要由 AI 判断。在确认步骤里数的是将要导入的题，之后数的是已保存的题 |
| `unreadable`、`pages` | 导入 PDF：读不出来的页，以及总页数；每一页都读出来时是 `null` |
| `stop` | 生成的题库比要求的题少（`state` 是 `done`）时：让出题提前结束的代码（`ai.gen.providerDaily`、`ai.gen.timeout` 或某个 `ai.up.*`）；否则是 `null`。至少写好一半的题就会建成题库，算一次出题；不到一半时任务失败，`error` 是那个代码，不计次数 |

**出题和导入的错误码。** 第一个表是路由的回答，第二个表是任务的 `error` 里的代码。

| 错误码 | HTTP | 含义 |
|---|---|---|
| `ai.gen.quota` | 429 | 当天的 AI 出题次数已用完（`used`、`limit`、`resetAt`、`retryAfter`；带 `Retry-After` 头） |
| `ai.gen.busy` | 409 | 这个用户的另一个任务正在运行（`job`，可能是 `null`） |
| `ai.gen.aiSource` | 422 | AI 生成的题库永远不能作为来源 |
| `ai.gen.tooFew` | 422 | 来源的题太少（`have`、`need`、`what`：`source` 或 `wrong`） |
| `ai.gen.tooBig` | 409 | 来源要分的份数超过 `genMaxChunks`（`tokens`、`chunks`、`limit`） |
| `ai.gen.callCap` | 409 | *(v3.8)* 每个任务允许的调用次数连一半的题都写不出来（`need`：写完所有题要的次数，`limit`：允许的次数）。只在 `genUnlimited` 为 0 时才有；什么都没开始，也不计次数 |
| `ai.gen.badName` | 400 | 名称为空、太长（`max`）或含控制字符 |
| `ai.gen.forbidden` | 403 | 没有（或不再有）管理题库的权限 |
| `ai.gen.notFound` | 404 | 没有这个任务、题库或工作表 |
| `ai.gen.tooLate` | 409 | 任务已经结束，或正在保存（`job`） |
| `ai.import.type` / `legacy` / `image` | 415 | 不支持这种文件 / 旧的 Office 格式或加密的文件 / 图片（`ext`） |
| `ai.import.empty` | 400 | 文件是空的 |
| `ai.import.tooLarge` | 413 | 文件超过上限（`maxMb`） |
| `ai.import.nameEmpty` / `nameTaken` | 400 / 409 | 确认时要填题库名称 / 已有同名的题库 |
| `ai.import.notWaiting` | 409 | 这个导入现在不需要确认（`job`） |

另外还有 `ai.featureOff`、`ai.suspended`、`ai.budget` 和 5.4 节的通用错误码。

| 任务的代码 | 含义 |
|---|---|
| `ai.gen.providerDaily` | 服务商当天的额度已用完 *(v1.9)* |
| `ai.gen.quality` | AI 没有写出足够的可用题目 |
| `ai.gen.timeout` | 任务用的时间太长 |
| `ai.gen.stopped` / `ai.gen.forbidden` | 运行期间 AI+ 被关闭或暂停 / 权限被移除 |
| `ai.gen.save` | 题库无法保存 |
| `ai.gen.interrupted` | 服务重启了；*(v3.8)* 失去执行者的任务也是，大约两分钟内会发现 |
| `ai.import.noText`、`encoding`、`protected`、`corrupt`、`tooComplex`、`readTimeout` | 文件读不出来：没有文字（扫描件）、认不出文字编码、有密码、已损坏、太复杂、太慢 |
| `ai.import.tooMuchText`、`tooMany`、`tooLongQuestion` | 文字太多或题太多（`errorArg`：上限）；*(v3.8)* 每道题都太长（`errorArg`：第一道的题号） |
| `ai.import.noContent`、`unclear` | 文件里没有可以出题的内容 / AI 没看懂这个文件 |
| `ai.import.callLimit` | 任务允许的 AI 调用次数用完了 |
| `ai.import.expired` | 30 分钟内没有确认（`state` 是 `cancelled`） |
| `ai.up.*` | 服务商出错（5.4） |

**功能键与上限。** `GET /api/ai/status` 与 `POST /api/ai/admin/features` 携带七个 `features` 键：`chat`、`hint`、`explain`、`summary`、`assess`（v2.6 起）、`generate`、`import`。从 v1.3 到 v1.8 期间 `hint` 和 `explain` 是同一个开关；**从 v1.9 起全局开关互相独立**（只改其中一个的请求只改那一个；“用户管理”里每个用户的权限仍然成对）。`GET` 与 `POST /api/ai/admin/limits` 携带 38 个键：v1.0 的十个（5.2），出题相关的键 `genPerDay`（0 到 100，默认 3）、`genAdminsExempt`（0 或 1，1）、`genMinSource`（5 到 2000，30）、`genMinWrong`（1 到 500，10）、`genBankSingle` 和 `genWrongSingle`（0 到 100，14）、`genBankMulti` 和 `genWrongMulti`（0 到 100，6；单选加多选合计 1 到 100，否则 400 `ai.genCount`）、`genCallTokens`（1000 到 250000 个 Token，20000）、`genMaxCalls`（15）、`importMaxCalls`（25）、`recognizeMaxCalls`（20，一个文件的识别步骤最多调用 AI 的次数）、`genUnlimited` 和 `importUnlimited`（0 或 1，1：任务的调用次数不设上限）、`genRunning`（1 到 8，2）、`importMaxMb`（1 到 20，20）和 `importMaxQuestions`（1 到 300，100）。三个调用上限都是 8 到 40，对所有人生效，包括管理员。v1.3 的六个键：`callsAdminsExempt`（0 或 1，默认 1：管理员不受每用户调用上限限制，调用仍会记录）、`studyShare`（0 或 1，默认 1）、`studyShareDays`（7 到 3650，默认 180）、`genMaxChunks`（1 到 50，默认 8）、`summaryMaxItems`（10 到 70，默认 40）和 `dailyTokenBudget`（0 到 100000000，默认 0 = 关）。*(v1.9)* `paceOn`、`paceRpm` 和 `paceTpm`（5.11）。*(v2.6)* `assessPerDay`（0 到 50，默认 3）和 `assessAdminsExempt`（0 或 1，默认 1）。

**内部路由**（`/internal/*`，后端与 ai-service 之间，需要令牌）：`/internal/ai/gen/source`、`/internal/ai/gen/seeds`、`/internal/ai/gen/corpus`、`/internal/ai/gen/create`（请求体最多 10 MiB）、`/internal/ai/gen/lookup`、`/internal/ai/import/check`。第 6 节有全部内部路由和它们的请求体上限。

*(v3.4)* `/internal/ai/gen/create` 只接受一个可选键 `categoryId`（正整数或 `null`，其他值返回 400）。AI 服务只在选了分类时才发送它，放在 `questions` 之后。只有管理员的新题库才用它（其他用户的忽略；同一任务已有的题库不移动）；分类已不存在时题库留在未分类，并写一行带题库 id 的 INFO 日志。回复不变。v3.4 之前的后端会用 400 拒绝这个键：AI 服务随后去掉它，写一行 INFO 日志并立即重发，题库存为未分类。

**日志。** 失败的生成或导入会以 ERROR 级别写入系统日志，包含原因码、拒绝计数、已用的模型调用次数以及用户名。日志从不包含题目文字、提示词、答案、密钥、网关地址或文件名。


### 5.8 分支、连接、共享回答和出题（v1.3）

所有路由都遵循 5.1 节的规则。`ModelRef` 是 `{"connectionId": 1, "model": "demo-chat-small"}` 或 `null`。确切的请求体见 `openapi.yaml`。

**对话。** `GET /api/ai/chat?id=` 返回当前显示分支的路径：对话有 `leafId`（管理员还有 `pick`；`null` = 默认模型，所选连接已不存在时也是 `null`；以及 `pickEffort`，保存着的思考强度），消息有 `parentId`、`versions`（只在 2 个及以上时有），管理员还有 `connection`。

| 路由 | 请求体 | 作用 |
|---|---|---|
| `POST /api/ai/send` | `{chatId?, text, lang?, model?, effort?}` | 在当前分支末尾加一问一答 |
| `POST /api/ai/regenerate` | `{chatId, messageId, lang?, model?, effort?}` | 当前分支上某个回答的新版本。没有文字的失败回答在原位置重写（`retry: true`），*(v3.8)* 但只在它是分支的最后一条消息时：后面还有消息时，改为生成一个新版本，要多占一条消息（`ai.messageLimit`），旧的分支保留 |
| `POST /api/ai/edit` | `{chatId, messageId, text, lang?, model?, effort?}` | 某个问题的新版本及其回答 |
| `POST /api/ai/retry` | `{chatId, lang?}` | 等同于对最后一个回答 `regenerate`（为已打开的标签页保留） |
| `POST /api/ai/branch` | `{chatId, messageId}` | 显示该版本所在的分支。不调用 AI，不计请求；写回答期间返回 `409 ai.busy` |
| `POST /api/ai/chat/model` | `{chatId, model, effort?}` | 自由模式下的管理员：保存或清除（`null`）对话的模型和 *(v2.1)* 它的思考强度（5.11）；普通用户得到 403 `ai.notAllowed`，在自由模式下也一样 |

流的 `start` 帧还有 `mode`（`send`、`regenerate`、`edit`）、`parentId`（问题）、`userParentId`（问题前面的那条消息，或 `null`）、`versions` 和 `userVersions`（有 2 个及以上时）、`connection`（管理员）和 `modelFallback`。非管理员或自由模式之外带来的、不是 `null` 的 `model` 或 `effort` 会被拒绝（`403 ai.notAllowed`、`400 ai.badModel`）。错误：`409 ai.branchMoved`（目标不在当前分支上；重新加载）、`409 ai.notRetryable`、`409 ai.messageLimit`（每个版本都算）、`409 ai.busy`。

**提示、解析和总结。** `POST /api/ai/study/ask` 接受可选的布尔 `fresh`（只有**重新生成**会发），`start` 帧有 `shared: true | false`。命中共享回答时，回答以一个 `delta` 到达。`GET /api/ai/status` 有按用户的 `features`（全局开关、用户的勾选和可用的模型；管理员看全局开关和可用的模型）、`calls.exempt`、`calls.chatExempt` *(v3.6)*，管理员还有 `chatDefault`。

**出题。** 带 `after` 的 `GET /api/ai/gen/job?id=&after=&lang=` 还返回 `items`（最多 20 个，已写好的题，用 `lang`）、`last` 和 `gone`；任务有 `phase`（`planning`、`writing`、`saving`）、`chunks` 和 `prefixTokens`。每日 Token 预算用完期间（普通用户）返回 `429 ai.budget`。*(v3.5)* 在 `saving` 阶段，保存没有得到应答时最多重试 2 分钟，仍然不行任务才以 `ai.gen.save` 失败；ai-service 停止时正在保存的任务，下次启动后最多查询 10 分钟，然后以 `done` 结束（`made` 是实际的题数），或以 `ai.gen.interrupted` 结束（不计次数）。AI 导入也用同样的方式保存题库。

**管理员**（`/api/ai/admin/*`；每个 POST 写一条活动记录）。`POST /api/ai/admin/verify` 和 `POST /api/ai/admin/models` 已删除；`POST /api/ai/admin/settings` 只接受 `retentionDays`。

| 路由 | 作用 |
|---|---|
| `GET settings` | 全貌：状态（`setup`、`off`、`on`、`paused`）、带密钥状态的连接（不含密钥）、模型池、八个槽位及各自实际使用（`using`）的模型、全局开关（形式见 5.2） |
| `POST connections/save` | 用 `id`、`rev`、`name`、`provider`、`baseUrl`、`format`、`gatewayAuth`、`effortFamily`、`apiKey`、`gatewayKey`、`reuseKeysFrom`、`confirmHost` 创建或修改连接。先测试；测试失败回答 `{"ok": false, "saved": false, "code": …}`。错误：`ai.badUrl`、`ai.badKey`、`ai.headerClash`、`ai.badName`、`ai.nameTaken`、`ai.conflict`、`ai.connectionLimit`、`ai.busy`、`ai.keyMissing`、`ai.keyReuseConfirm`（`host`、`oldHost`、`slots`） |
| `POST connections/test`、`delete`、`order` | 测试、删除（`ai.connectionInUse`、`ai.defaultNeeded`、`newDefault`）和排序 |
| `GET models?refresh=` | 每个可用连接的模型（缓存 10 分钟） |
| `POST models/pick`、`models/test`、`models/remove` | 给槽位指定模型（先测试）、测试一个、从池里移除（`ai.modelInUse`） |
| `POST models/effort` | *(v1.6)* 设置一个槽位的思考强度（5.10 节） |
| `POST enable` | `{"enabled", "default"}`；槽位为空时必须给默认模型，并会测试 |
| `POST feature-switches` | `chat`、`hint`、`explain`、`summary`、`assess`、`generate`、`import` 中的任意几个；对所有人生效，包括管理员（v1.9）。每个键单独变化 |
| `GET/POST limits` | 38 个上限（5.2、5.7） |
| `GET usage` | 另有 `byConnection`、`shared`（行数、命中数）和 `budget` |
| `POST clear` | 另有范围 `shared` |
| `GET chat?user=&id=&at=` | 某用户的对话，只读；`at` 在不改变分支的情况下查看另一个版本 |

每个测试路由都在 90 秒内回答；仍在运行的模型报告为 `ai.up.timeout`，且什么都不保存。

### 5.9 外部所在地查询 *(v1.4)*

可选，用来代替 Cloudflare 的所在地请求头（[deployment.md](deployment.md) 的 3.5 节，[usage.md](usage.md) 的 14.2 节）。服务商设置和加密后的密钥在 ai-service（AI 数据库的 `geo_settings`）；来源（默认 `cloudflare`，或 `api`）在后端（`system_settings` 的 `geo.source`，见 `POST /api/users/geo-source`）。所有路由仅管理员可用，JSON 为 camelCase；请求体里有未知键是 400 `ai.badRequest`。这些调用不计入 `admin/limits`、AI 用量和配额，AI+ 关闭、没有 AI 连接时也能用。

**草稿**（`test` 和 `save` 的请求体；`mapping` 的 8 个键都必填，是字符串，`""` 表示不使用）：

```
{
  "preset": "ipinfo",                      // ipinfo | ipapi | ipapico | ipwhois | ipsb | custom (display only)
  "urlTemplate": "https://ipinfo.io/{ip}/json?token={key}",
  "keyHeaderName": "",                     // "" = the key is not sent in a header
  "keyHeaderValue": "",                    // must contain {key} when the name is set
  "key": "…",                              // absent = keep the saved key, null = no key, string = this key
  "mapping": {"country": "", "countryCode": "country", "region": "region", "city": "city",
              "okPath": "", "okValue": "", "errorPath": "error", "messagePath": "error.message"}
}
```

**`GET /api/ai/admin/geo`**：

```
{"settings": {
   "preset": "ipinfo", "urlTemplate": "…", "keyHeaderName": "", "keyHeaderValue": "",
   "key": {"set": true, "hint": "…cdef", "unreadable": false},   // never the key itself
   "mapping": { /* the 8 strings */ },
   "host": "ipinfo.io", "insecureHttp": false, "testedAt": 1763200000, "updatedAt": 1763200000
 } | null,
 "testIp": "8.8.8.8", "perMinute": 30, "timeoutMs": 3000}
```

密钥永远不返回：`hint` 是 `…` 加末 4 位，仅当密钥不少于 12 个字符，否则为 `""`；`unreadable` 为 true 表示已保存的密钥无法解密。只有测试通过并保存后才有这一行，所以“已保存”就是“已测试”。

- **`POST /api/ai/admin/geo/test`**（草稿）用草稿查询固定的公开示例地址 `8.8.8.8`，不保存任何内容。200 `{"ok": true, "testIp", "place": {"country", "countryCode", "region", "city"}, "ms"}` 或 `{"ok": false, "testIp", "failure": {"code", "status", "message"}, "ms"}`：`status` 在 `httpStatus` 时有，*(v3.8)* 服务商自己回答的 `rateLimited` 时也有（429；到了 Xexam 自己的上限时是 `null`），`message` 只在 `providerFail` 时有（服务商的文字，去掉控制字符，最多 120 个字符，密钥文字替换为 `***`）。同一时间只能测试一个（409 `ai.geo.busy`）。*(v3.8)* `test` 和 `save` 有自己的上限，合计每分钟 5 次，不再计入那 30 次查询（`perMinute`）。事件 `ai.geo.test`。
- **`POST /api/ai/admin/geo/save`**（草稿）先做同样的测试，通过后才保存设置（`tested_at` = 现在；密钥 `absent` = 保留，`null` = 删除，字符串 = 加密保存）：`{"ok": true, "settings", "place", "ms"}`；失败时什么都不保存：`{"ok": false, "failure", "ms"}`。事件 `ai.geo.save`。
- **`POST /api/ai/admin/geo/enable`** `{}` 通过内部链路把来源设为 `api`：`{"source": "api"}`。409 `ai.geo.testFirst`（没有保存的设置）、409 `ai.geo.keyProblem`（已保存的密钥无法解密）、503 `ai.geo.linkDown`。事件 `ai.geo.enable`。
- **`POST /api/ai/admin/geo/delete`** `{}` 先把来源改回 `cloudflare`（503 `ai.geo.linkDown` 时什么都不删），再删除设置和密钥：`{"settings": null, "source": "cloudflare"}`。事件 `ai.geo.delete`。

失败 `code`（内部的结果路由也用）：`timeout`、`unreachable`、`redirect`、`httpStatus`、`notJson`、`tooLarge`、`providerFail`、`noFields`、`keyProblem`、`rateLimited`、`notConfigured`、`refused`。草稿的错误（400，带 `field`）：`ai.geo.badUrl`（`urlTemplate`）、`ai.geo.badHeader`（`keyHeaderName` / `keyHeaderValue`）、`ai.geo.badKey`（`key`）、`ai.geo.keyRequired`（`key`；`{key}` 出现在地址路径或请求头内容里却没有密钥时）、`ai.geo.badMapping`（`mapping.<name>`）。

**草稿的规则。** `urlTemplate`：1 到 500 个字符，无空白，以 `http://` 或 `https://` 开头，含 `{ip}`，除 `{ip}` 和 `{key}` 外没有别的占位符，协议和主机部分不含占位符，主机里没有 `@`，没有 `#`。`keyHeaderName`：`""` 或 1 到 64 个 `A-Z a-z 0-9 -`，不能是保留的请求头（`host`、`cookie`、`content-length` 等）；设置了名称时 `keyHeaderValue` 必须含 `{key}`。`key`：1 到 400 个可见 ASCII 字符，不含空格。`mapping.*`：`""` 或最多 8 段 `A-Z a-z 0-9 _ -` 的点号路径；`country`、`countryCode`、`region`、`city` 至少填一个；设置了 `okPath` 时必须有 `okValue`。

**请求。** `{ip}` 换成地址（IPv6 不带方括号），`{key}` 换成百分号编码后的密钥；没有密钥时，值恰好是 `{key}` 的查询参数会被去掉。有请求头名称和密钥时，加上请求头 `<名称>: <含 {key} 的内容>`（没有密钥就不加）。调用是带 `Accept: application/json` 的 GET，总超时 3 秒，不跟随重定向（3xx 是 `redirect`），响应体最多 64 KiB（超过是 `tooLarge`），且必须是 JSON 对象（否则 `notJson`）。`errorPath` 的值为真，或 `okPath` 的值与 `okValue` 不同，是 `providerFail`；没找到国家、地区、城市是 `noFields`；非 2xx 是 `httpStatus`，*(v3.8)* 但 HTTP 429 是 `rateLimited`：之后 5 分钟不再问服务商，这段时间里的查询直接回答 `rateLimited`，不发请求，也不写日志。保存设置会结束这个暂停；**测试** 和 **保存** 不受它限制，照样会问服务商。

**永远不会发送**：IPv4 的 `0.0.0.0/8`、`10/8`、`100.64/10`、`127/8`、`169.254/16`、`172.16/12`、`192.0.0/24`、`192.0.2/24`、`192.168/16`、`198.18/15`、`198.51.100/24`、`203.0.113/24`、组播和 `240/4`（以及它们的 `::ffff:` 形式）；IPv6 中 `2000::/3` 之外的全部，以及 `2001::/23`、`2001:db8::/32`、`2002::/16` 和 `3fff::/20`（代码 `refused`）。


### 5.10 思考强度、结构化的回答和日志行的所在地 *(v1.6)*

**`POST /api/ai/admin/models/effort`**（管理员）`{"slot": "default" | "chat" | "hint" | "explain" | "summary" | "assess" | "generate" | "import", "level": "…" | null}`；不接受别的键（400 `ai.badRequest`；v1.6 到 v2.0 的请求体 `effort: {"family", "level"}` 也会被拒绝）。`null` 就是 **默认**：不发送任何参数。家族是连接的属性 *(v2.1)*：`effortFamily`，是 `anthropic`、`openai`、`google`、`responses` 之一，用 `connections/save` 设置。`level` 必须是这个槽位所用连接的家族里的一个级别（区分大小写，按发送的写法）：

| `family` | 请求参数 | `level` |
|---|---|---|
| `anthropic` | `output_config.effort` | `low`、`medium`、`high`、`xhigh`、`max` |
| `openai` | `reasoning_effort` | `low`、`medium`、`high`、`xhigh`、`max` |
| `google` | `extra_body.google.thinking_config.thinking_level` | `MINIMAL`、`LOW`、`MEDIUM`、`HIGH`、`XHIGH` |
| `responses` | `reasoning.effort`（嵌套的：`"reasoning": {"effort": …}`） | `none`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max` |

家族只决定请求体里放哪个参数，不会和连接的格式核对。跟随默认模型的槽位，用默认模型和它自己的强度。槽位没有任何连接，或者级别属于别的家族：400 `ai.badRequest`。回答：`{"settings": Settings}`。活动记录 `ai.settings.effort`（对象：槽位；详情 `{"family": "<家族>" | "default", "level": "<级别>" | null}`）。

`GET /api/ai/admin/settings` 在 `modelId` 和 `using` 旁边带有 `slots.<slot>.effort`（`null` 或 `{"family", "level"}`）、`effortEffective` 和 `effortFamily`（5.11），顶层还有 `effortLevels`（`{"anthropic": [...], "openai": [...], "google": [...], "responses": [...]}`，就是上表的各个列表，供页面显示）。

**服务商拒绝它时。** 带参数的请求得到 HTTP 400 或 422 时，去掉参数再发送一次；ai-service 会记住这个连接不支持它（只在内存里，直到 ai-service 重启或修改了强度），回答照常使用，就像选了 **默认** 一样。用户看不到错误。

**结构化的回答。** 回答应该是题目时（出题和导入），会要求结构化输出：Anthropic 连接发送带 JSON schema 的 `output_config.format`，OpenAI 兼容的连接发送 `json_schema` 类型、`strict: true` 的 `response_format`，Responses 连接发送 `text.format`（`{"type":"json_schema","name":"answer","strict":true,"schema":...}`）。服务商拒绝时改用普通请求，并按连接在内存里记住。schema 要求每道题有一个 `answer` 字段，写正确选项的字母；ai-service 据此设置各个选项的对错。旧的写法（每个选项一个布尔值 `correct`）仍然能读；某个选项没有 `correct`、而另一个选项为 true 时，它算作错误选项。出题计划调用的 Token 预算是 `min(22 000, 6 200 + 90 × 题数)`（20 道题：8 000），整体计划的是 8 000。*(v2.4)* 对 OpenAI 兼容的连接，这些调用发送 `"stream": false`，一次读完整个回答。这种调用超时或收到 HTTP 504 / 524 时，这个连接和模型的后台任务改回流式，持续 6 小时（*v3.8*；以前是直到 ai-service 重启；只记在内存里），然后再试一次读完。AI 对话和学习提问始终是流式的。用字母指代选项（"Option B"、"选项B"、"C项"、"AとB"）时，改写成同一种语言里加引号的选项文字，而不是拒绝这道题；"A项目" 这样的普通词语保持不变，*(v3.8)* 以字母开头的名称（C++、B-tree）和题目自己用来称呼人或物的字母（"Technician A"）也保持不变。`A.`、`(B)` 之类的选项标签，只有每个选项都按顺序以自己的字母开头时才去掉。导入题目时，只修正由 AI 编写四个选项的题的解析；保留文件原有选项的题不做改动。

**日志行的所在地。** 在 Cloudflare 模式下，`POST /internal/ai/activity` 的事件可以带可选的 `country`、`region` 和 `city`（来自请求 `X-Geo-*` 请求头的所在地；Nginx 现在只对可信代理把这些头传给 ai-service）。后端像处理请求头一样清理它们（国家是两个字母，不是 `XX` 或 `T1`；地区和城市去掉控制字符并截到 64 个字符；非字符串的值是 400），并且只在登录信息的眼睛睁开时才和地址一起保存。API 模式下它们被忽略，使用该地址已缓存的查询结果。

### 5.11 连接开关、按功能的开关、安全上限分组和匀速发送 *(v1.9)*

- **`POST /api/ai/admin/connections/enabled`**（管理员）。请求体恰好是 `{"id": <正整数>, "enabled": <布尔值>}`；缺键、类型不对或有多余的键是 400 `ai.badRequest`，id 不存在是 404 `ai.notFound`。返回 200 `{"settings": Settings}`，没有变化时也一样。停用后，连接的所有设置、密钥和池里的模型都保留，但它不再出现在任何选择器里，也不参与路由。它不会增加连接的 `rev`，不会取消正在进行的调用，并会立即触发一次心跳。活动事件是 `ai.settings.connectionOn` 或 `ai.settings.connectionOff`（对象：连接名；详情 `{"provider", "host"}`）。停用的连接仍然可以做 `connections/test`。
- **`enabled`** 是 Settings 对象里 `connections[]` 每一项的布尔字段，也在 `GET /api/ai/admin/models` 的每个连接里。停用的连接在那里是 `{"id", "name", "provider", "status", "enabled": false, "listed": false, "error": null, "models": []}`，不调用服务商，也不读缓存。
- **`ai.connectionOff`（409）** 取代任何回退：对已停用连接的选择（`models/pick`、带默认模型选择的 `admin/enable`、`chat/model`）会被它拒绝；已保存或给出的选择落在停用连接上的发送、重新生成、编辑、重试，以及槽位（或它跟随的默认）落在停用连接上的学习、总结、出题、导入调用，都会以它失败。已保存的选择保持不变（`chats.pick_conn` 不变）。
- **槽位**：Settings 对象里的 `slots` 有七个键，顺序是 `default`、`chat`、`hint`、`explain`、`summary`、`generate`、`import`（`study` 没有了，在 `models/pick` 和 `models/effort` 里是 400）。*(v2.6)* 八个：`assess` 在 `summary` 之后（AI 学习评估；升级时复制 `summary` 的模型和强度）；`models/pick` 和 `models/effort` 接受它。`explain` 也用于成绩和记录的分析。`effortLevels` 有四个键：`anthropic`、`openai`、`google`、`responses`。
- **思考强度（v2.2）**：`POST /api/ai/admin/models/effort` 接收 `{slot, level}`；`level: null` 是 **默认**，不发送强度参数（v2.2 之前它表示模型的默认强度）。设置的回答里，什么都不发送时 `slots.<slot>.effortEffective` 为 `null`，新增的 `slots.<slot>.effortFamily` 是该槽位所用连接的家族（该连接已停用时也一样）。对话的 `effort` 字段可以是一个强度、字面量 `"default"`（任何家族都不发送）或 `null`（清除：跟随 AI 设置里的对话行）；`pickEffort` 可能是 `"default"`。
- **功能开关**：`POST feature-switches` 的请求体不变（六个键的任意子集；v2.6 起加上 `assess` 是七个），但每个键现在单独变化，关闭的功能对**所有人（包括管理员）**都不可用：正在进行的调用对所有人取消，新的请求返回 403 `ai.featureOff`。管理员的 `GET /api/ai/status` 里的 `features` 反映全局开关（每个用户的位仍然从不作用于管理员；每个用户的位仍然把 `hint` 和 `explain` 绑在一起）。
- **限额**：`admin/limits` 多了 `paceOn`（0 或 1，默认 1）、`paceRpm`（1 到 10 000，默认 13）和 `paceTpm`（1 000 到 100 000 000，默认 230 000）；超出范围是 400 `ai.limitRange`（带 `field`）。改 `genUnlimited` 或 `importUnlimited` 从不触及它们。数值按填写的原样使用（没有余量；v2.1 之前约用 90%）：调用在 60 秒滑动窗口里均匀发出（60 / rpm 秒，13 对应约 4.6 秒一次），每次调用发出前先估算 tokens，并行宽度会缩小到刚好够用。它只控制 AI 出题和 AI 导入，它们会等待、不会失败；对话、提示、解析、总结和（v2.6）学习评估不受此限速。*(v3.8)* 有回答但服务商没有报告 Token 数的调用，在时间窗里保留它的估算值。
- **按功能的用量** *(v2.6)*：`admin/usage` 的 `byPurpose` 有八行：`chat`、`hint`、`explain`、`summary`、`assess`、`generate`、`import`、`other`。评估的调用以用途 `summary` 和标记 `usage.assess = 1` 保存，报告为 `assess`；v2.5 的评估调用没有这个标记，仍计在 `summary` 下。
- **服务商返回 429**：限速的回答会按服务商给出的时间等待后重试（每次调用最多 10 次，不算错误，始终有效，`paceOn` 为 0 时也一样）。当天额度用完时任务结束：*(v3.8)* 出题已经写好至少一半时，保存题库，`stop` 是 `ai.gen.providerDaily`（5.7）；否则任务以错误 `ai.gen.providerDaily` 失败（不计费），显示为 **AI 服务商今天的额度已用完，任务已停止。请明天再试，或请管理员更换模型。**
- **任务的 `waiting`**：每个任务对象（`/api/ai/gen/job`、`/api/ai/admin/gen`、导入的返回）都有 `"waiting": bool`，只有任务排队或运行中、并且在等服务商额度时才为 true。页面在 8 秒后显示 **等待额度…**。
- **新文案**（`error`，中文；页面按语言显示自己的文案）：`ai.connectionOff` 这个功能使用的 AI 连接未启用，请联系管理员。 `ai.gen.providerDaily` AI 服务商今天的额度已用完，任务已停止。请明天再试，或请管理员更换模型。

## 6. 内部路由（`/internal/*`，v0.8）

这些路由是后端和 ai-service 之间的连接。它们**经过 Nginx 访问不到**（`/internal/` 没有 location，所以从外面来的请求得到 404），这里写出来只是为了说明设计。后端在 Host 守卫之前、不经过会话层就回答它们。

| 方法 | 路径 | 调用者 | 认证 |
|---|---|---|---|
| GET | `/internal/ai/auth` | Nginx 的 `auth_request`（以及 vite 的开发 / 预览服务器） | 浏览器的会话 Cookie |
| POST | `/internal/ai/introspect` | ai-service | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/users` | ai-service | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/log` | ai-service | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/heartbeat` | ai-service *(第二轮)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/question` | ai-service *(v0.9)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/record` | ai-service *(v0.9)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/record-info` | ai-service *(v0.9)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/assess` | ai-service *(v2.5)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/activity` | ai-service *(v1.3)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/gen/corpus` | ai-service *(v1.3)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/gen/source` | 已没有调用者 *(v1.1)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/gen/seeds` | 已没有调用者 *(v1.1)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/gen/create` | ai-service *(v1.1)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/gen/lookup` | ai-service *(v1.1)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/import/check` | ai-service *(v1.1)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/geo/next` | ai-service *(v1.4)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/geo/result` | ai-service *(v1.4)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/geo/source` | ai-service *(v1.4)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/push/next` | ai-service *(v3.1)* | `X-Xexam-Internal-Token` |
| POST | `/internal/ai/push/result` | ai-service *(v3.1)* | `X-Xexam-Internal-Token` |

`/internal/` 下的其他任何路径、错误的方法，或者令牌缺失或错误（或者还没有加载令牌）时带令牌的路由，都回答 404 `text/plain` `not found`，和未知路径完全一样，所以不会暴露这些路由；被拒绝的令牌最多大约每分钟记一次日志。带令牌的路由需要 `Content-Type: application/json` 和一个 JSON 对象；它们的回答是后端通常的 JSON。请求体上限：`gen/create` 10 MiB，`activity` 约 745 KiB，`log` 约 590 KiB，其他路由都是 64 KiB。

- **`GET /internal/ai/auth`** 只从 `X-Original-Host`、`X-Original-Origin` 和 `X-Original-Method`（由 Nginx 设置）读取 Host、Origin 和方法，只从正好一个原样的 `xexam_session` Cookie 读取会话。它从不刷新会话。回答：204，带 `X-Xexam-Identity` 和 `Cache-Control: no-store`（允许）；401 `{"error": "请先登录。", "code": "auth.signin"}`，带 `X-Xexam-Deny: signin`；403，带 `X-Xexam-Deny: password`（`auth.password`）、*(v2.6)* `name`（`auth.name`，`请先设置用户名。`，用于只差用户名的会话）或 `guard`（`auth.guard`，守卫自己的提示）；Nginx 给每一种都回答它自己的 JSON 正文（`map $ai_deny $ai_forbidden_body`）；AI 连接已关闭时 503，没有正文；数据库出错时 500。
- `X-Xexam-Identity` 里的**身份声明**：`base64url(payload) + "." + base64url(HMAC-SHA-256(内部令牌, "xexam-identity-v1." + base64url(payload)))`，不带填充。payload 是按这个顺序的紧凑 JSON：`{"v":1,"id":<users.id>,"stamp":"<users.uid>","username":"…","role":"admin"|"user","aiAllowed":<bool>,"sid":"<会话的令牌哈希，64 位十六进制>","exp":<now + 60>}`。ai-service检查签名、`now ≤ exp ≤ now + 120` 和每个字段（未知的字段会被拒绝）；它从不记录这个声明。*(v3.8)* `POST /api/ai/import/upload` 接受 `exp` 过去不超过 900 秒的声明，因为 Nginx 在上传开始时取得声明，收到最后一个字节后才转发请求；所以这个路由在读取文件之前，会先向后端核实会话还在（`import/check`）。签名正确、却因为时间被拒绝的声明，说明两台机器的时钟不一致：503 `ai.backendDown`，并且最多每分钟写一行日志 `refused an identity statement because of its time (off by <n> s): the clocks of the backend and ai-service machines must agree`。
- **`POST /internal/ai/introspect`** `{"sid": "<64 位十六进制>", "id": <用户 id>}` → `{"ok": true, "user": {"id", "stamp", "username", "role", "aiAllowed"}}`；会话已经不在、属于另一个用户、必须修改密码或者 *(v2.6)* 还没有用户名时是 `{"ok": false}`。生成回答期间每 2 秒用一次。不是 64 位小写十六进制数字的 `sid`：400。
- **`POST /internal/ai/users`** `{"ids": [<id>, …], "holders": <bool>}`（两者都可选；最多 10 000 个 id；ai-service每次最多发 3000 个）→ `{"users": [{"id", "stamp", "username", "role", "disabled", "ai", "aiAllowed"}]}`：请求的每个存在的用户，`holders: true` 时再加上每个管理员和每个开通了 AI+ 的用户；不重复，按 id 排序。缺少的 id 表示这个用户已被删除。
- **`POST /internal/ai/log`** `{"lines": [{"level": "INFO" | "WARN" | "ERROR", "message": "…"}]}` → `{"ok": true}`：最多 50 行；超过 2000 个字符的消息会被截断（以 `…` 结尾），去掉控制字符；每一行以目标 `xexam_ai_service` 和前缀 `AI: ` 进入系统日志。有一行无效（别的级别、缺少消息、多于 50 行）就以 400 拒绝整批。请求体最多大约 590 KiB（即使带转义字符，也放得下满满一批）。
- **`POST /internal/ai/heartbeat`** *(v0.8，第二轮)* `{"version": "0.9", "enabled": <bool>, "suspended": [<id>, …], "stopping": <bool>}` → `{"ok": true}`。ai-service 对自己状态的报告；后端靠它知道 AI+ 是否可用，也只有靠它才知道 ai-service 的存在（后端从不调用 ai-service）。四个键都是必需的，不允许有别的键。`version` 是版本字符串（`0-9 A-Z a-z . + -`，最多 20 个字符），`enabled` 是 ai-service 使用的 AI+ 功能开关（已开启、当前设置的测试已通过、密钥可读），`suspended` 列出被暂停的用户的 id，最多 3000 个（正整数，重复的忽略），`stopping` 只在 ai-service 关闭时发送的最后一份报告里是 `true`。别的任何情况都是 400，已保存的报告保持原样。一份有效的报告替换上一份。它遵循其他带令牌路由的规则（令牌、`Content-Type: application/json`、最多 64 KiB，令牌、方法或路径错误时 404），无论报告被接受还是无效，都不写日志行。
  - **ai-service 什么时候报告**：启动时（令牌可读之后）、管理员开启或关闭 AI+ 功能、修改会把它关闭的设置、运行会把它关闭的测试、暂停或恢复某个用户之后马上（那个请求的回答会等这份报告）、每 25 秒一次、报告失败后 5 秒、*(v3.8)* 和后端的连接断开时马上（所以后端重启后大约 5 秒内就又知道它了），以及关闭时带 `stopping: true` 的最后一次（限时 2 秒）。报告一次只发一份，所以旧状态不可能赶在新状态前面。ai-service 自己的日志会显示这条连接：`AI link: connected to the main service` 每次连接**只写一次**（第一份被接受的报告时，之后只在断开后重新连上时再写），`AI link: lost the main service` 在一个原本连着的连接失败时写一次；中间的其他失败和成功都不写。这两行都在系统日志里，带前缀 `AI: `。
  - **后端怎么处理它**：只在内存里保存最后一份报告。这份报告不到 60 秒、并且不是停止报告时，ai-service 算作**已连接**；已连接并且 `enabled` 时，**AI+ 可用**。后端在 `aiAvailable` 和 `aiService`（`GET /api/auth/state`）里显示这个状态，用 `suspended` 生成 `aiSuspended`（`GET /api/users`），并在 AI+ 不可用时拒绝用户的 AI+ 开关（`ai.serviceOff`）。后端重启后，在下一份报告到达之前没有报告（通常 5 秒之内，最多 25 秒）。从外面看，`/internal/ai/heartbeat` 是 404（已登录的用户访问 `/api/internal/ai/heartbeat` 是 404，登录之前是 401）。
- **三个数据路由** *(v0.9)* `question`、`record` 和 `record-info` 让 ai-service 为学习路由（5.5）读取一道题或一条记录。它从不打开主数据库，也从不会看到用户看不到的题。它们遵守其他带令牌路由的规则（令牌、`Content-Type: application/json`、最多 64 KiB 的 JSON 对象、令牌、方法或路径错误时 404 `not found`），而且只读：什么都不写，也不记日志。请求体逐个键检查：未知或缺少的键、类型不对或超出范围的值，都是 400 `请求的格式不对。`。其他每一种回答都是 **HTTP 200**，拒绝也一样，因为 ai-service 会把 `/internal/` 的 404 读作「令牌被拒绝了」。键用 camelCase。
  - **会话绑定**：`sid`（64 个小写十六进制数字）必须是用户 `id` 的一个有效会话，并且这个用户不在等待修改密码（*v2.6*：也不在等待设置用户名），否则是 `{"ok": false, "reason": "session"}`。会话不会被刷新。没有 AI+ 功能的用户（管理员始终有）从 `question` 和 `record` 得到 `{"ok": false, "reason": "notAllowed"}`；`record-info` 只说出调用者自己的记录，从不回答 `notAllowed`，所以 AI 关闭时已保存的回答仍然读得到。题目不存在、题目属于用户不能看到的题库、记录不是这个用户的、记录是另一种类型、或记录里没有那道题：它们都是同一个回答，`{"ok": false, "reason": "notFound"}`。
  - **`POST /internal/ai/question`** `{"sid", "id", "questionId": "<^[0-9A-Za-z_-]{1,64}$>", "qlang": "en"|"zh"|"ja", "elang": "en"|"zh"|"ja", "record"?: {"id": <n>, "kind": "practice"|"exam"} | null}` → `{"ok": true, "uiLang": "en"|"zh"|"ja", "question": StudyQuestion, "solution": Solution, "item": {"seq": n, "answer": [str|n|null] | null, "correct": bool} | null, "record": {"id", "at", "kind", "key": str|null, "startedAt": n|null} | null}`。只有发送了 `record` 时才会填 `item` 和 `record`（这道题在记录里出现两次时取最小的 `seq`；没有作答时 `answer` 是 `null`；和这道题现在的样子对不上的条目是 `null`）。`uiLang` 是用户的设置语言。已下架的题也找得到（`active: false`）。
  - **`POST /internal/ai/record`** `{"sid", "id", "recordId", "max": 1..70, "elang"}` → `{"ok": true, "uiLang", "record": {"id", "at", "kind", "mode", "total", "correct", "answered": n|null, "detail": bool, "key": str|null, "startedAt": n|null}, "wrong": n, "usable": n, "items": [{"seq": n, "answer": [str|n|null], "question": StudyQuestion, "solution": Solution}], "budgetCut": bool}`。`wrong` 是答错的条目数；`usable` 是其中题目仍然存在并且看得到的条目数；`items` 最多放 `max` 道可用的，随机选取、不重复，按 `seq` 顺序返回，每段文字的上限比单题路由更短，文字合计最多 120 000 个字符（`budgetCut` 说明这是否截掉了什么）。没有详情的记录给出 `detail: false`、`wrong: 0`、`usable: 0`，没有条目。
  - **`POST /internal/ai/record-info`** `{"sid", "id", "recordId"}` → `{"ok": true, "uiLang", "record": {"id", "at", "kind", "key": str|null, "startedAt": n|null}}`，或者 `reason` 为 `session` / `notFound`。
  - **`POST /internal/ai/assess`** *(v2.5)* 只有 `{"sid", "id"}` → {"ok": true, "uiLang", "today": "YYYY-MM-DD", "latestAt": "YYYY-MM-DD HH:MM", "basis": {"days": 30, "records", "practice", "exams", "answered", "correct", "unanswered", "activeDays", "daysSinceLast", "longestGapDays", "avgSecPerItem", "medianMinutes", "examAvgPercent": n|null, "timedExams", "timeUps", "weekdays": [7 counts, Mon..Sun], "dayparts": [4 counts: 0-5, 6-11, 12-17, 18-23 h], "weeks": [4 x {"answered", "correct"}, oldest first], "modes": {"<mode>": n}, "allTime": {"records", "seen", "answers", "correct", "notebookOpen", "mastered"}}}。这是调用者自己最近 30 天（`attempts.at` 从 29 天前零点起）学习记录的投影；`unanswered` 按未作答规则（`answer` 为 null 且答错）；`allTime` 统计已保存的记录（最多 500 条），以及从逐题统计得出的见过的题数、答题数、答对数、错题本里的题（`wrong > 0` 且连对少于 2；*(v3.8)* 只算用户能看到的题库里上架的题，和错题本本身一样）和已掌握的题（连对 2 以上）。已保存的记录不足 3 条时返回 `{"ok": false, "reason": "few"}`；会话方面的拒绝同上。**发出的**：只有计数和平均数。**从不读取也不发出的**：每条记录的工作表列表、题库、题目编号和文字、用户名。
  - `StudyQuestion` 是 `{"id": str, "kind": "single"|"multi"|"hotspot", "lang": "en"|"zh"|"ja", "stem": str, "options": [{"key": "A".."H", "text": str}], "items": [{"text": str, "choices": [str]}], "active": bool, "cut": bool}`（`options` 用于单选和多选，`items` 用于热点题；`lang` 是文字真正所用的语言，题目没有 `qlang` 的翻译时就是基础语言；`cut` 表示某段文字或某个数量被截到了上限）。它从不包含答案或解析。*(v3.7)* 带图片的题，`stem` 最后有一行，写明有几张图、这里没有附上、以及图的替代文字；解析的图从不提到。`Solution` 是 `{"answer": [str] | [n], "explanation": str, "mnemonic": str, "note": str, "explainLang": "en"|"zh"|"ja"|"", "keyTexts": [str]}`：答案（字母，或热点题每个条目选中的一个序号）、首选语言里有文字时用首选语言的解析、否则用它有的另一种语言的解析（`explainLang` 写出是哪种，没有按语言分开的解析的题是 `""`），以及 `keyTexts`，即正确选项在这道题有的每种语言里的文字。在记录路由里，`mnemonic` 和 `note` 是 `""`，`keyTexts` 是 `[]`。每段文字都截到一个包含最后那个 `…` 的上限。

### v1.3 的内部路由 *(v1.3)*

- `POST /internal/ai/activity`：AI 服务发来它的管理员操作事件，每次最多 50 个（`action` 以 `ai.` 开头、使投递幂等的 32 位十六进制 `id`、`userId`、`object`、小的 `detail`、`result`）。后端校验并清理它们，只在登录信息的眼睛睁开时保存地址（关闭期间丢弃），也从不给它们设置所在地。
- `POST /internal/ai/gen/corpus`：出题的只读来源，分页（`after`、最大 200 的 `limit`、每页约 4 MB、最多 2 万题）：勾选范围内每道有效的题（或全部错题），按来源顺序，给出题干、选项、`answer`（从 0 开始的位置）和解析，三种语言 `en`、`zh`、`ja` 都有（没有的语言就没有那个键）。*(v3.8)* 题目本身有图片时（不只是解析有），还有 `pictures`：`{"n": <int>, "alt"?: "<图片的替代文字，最多 200 个字符>"}`；只数一种语言的图片，优先英文。
- `/internal/ai/introspect` 使用与公开路由相同的会话规则。`/internal/ai/gen/source` 和 `/gen/seeds` 从 v1.3 起不再使用。

### v1.4 内部路由 *(v1.4)*

外部所在地查询再用三个带令牌的路由，这样后端从不调用 ai-service，后端容器也不需要访问互联网：由 ai-service **来取**任务。

- `POST /internal/ai/geo/next` `{"waitMs": 0..20000}` → `{"lookups": [{"id": "<16 位小写十六进制>", "ip": "<地址>"}]}`（0 到 10 项）。长轮询：有任务可发时立即应答，否则在 `waitMs` 到期或来了任务时应答。来源为 `cloudflare` 或眼睛关闭时什么都不发，每分钟最多发 30 个，从不发保留地址。发出的任务 60 秒没有结果就被忘掉，排队中的 120 秒后被丢弃。
- `POST /internal/ai/geo/result` `{"results": [R, …]}`（1 到 10 项）→ `{"ok": true}`，`R` 为 `{"id", "ok": true, "place": {"country", "countryCode", "region", "city"}}` 或 `{"id", "ok": false, "code": "<失败代码>"}`。未知或过期的 id 会被忽略；格式不对或代码未知，整批是 400。后端整理所在地（去掉控制字符，64 个字符），记住 24 小时（失败 15 分钟；`rateLimited` 和 `notConfigured` 不记），并且只在来源为 `api` 且眼睛打开时，才写入这个地址所有还没有所在地的记录：用户的最近登录和最后活动、设备，以及 *(v3.8)* 不管多旧的活动记录行。已有的所在地从不被覆盖。在**清除记录**之后或眼睛关闭之后才到的结果不会改变任何东西。
- `POST /internal/ai/geo/source` `{"source": "api" | "cloudflare"}` 设置来源，`{}` 读取 → `{"source": …}`。5.9 节的 `enable` 和 `delete` 使用它。

和所有带令牌的路由一样，没有令牌时返回 404。24 小时的记忆、队列和每分钟发出任务的上限在后端；ai-service 会再用一次保留地址过滤，不保存记忆；它自己的上限（*v3.8*：每分钟 40 次，以前 30 次）只是一道保险。

### v3.1 的内部路由 *(v3.1)*

Web 推送由 ai-service 投递。和位置查询一样，是 ai-service **来取**任务，所以后端仍然从不调用 ai-service，也没有互联网访问。后端负责把消息排队、生成文字、加密（RFC 8291，`aes128gcm`）并给授权头签名（RFC 8292，VAPID）；ai-service 只转发做好的字节，从不接触订阅密钥、VAPID 私钥和明文。两个路由都遵守其他令牌路由的规则（令牌、`Content-Type: application/json`、最多 64 KiB 的 JSON 对象、令牌不对时 404 `not found`、未知的键 → 400）。

- **`POST /internal/ai/push/next`** `{"waitMs": 0..20000}` → `{"jobs": [Job]}`（0 到 20 个任务）。长轮询：有到期的任务就立刻回答，否则等到有任务到期、等待结束或服务器停止时回答。每次调用都会记下有投递员在（`GET /api/push/config` 的 `courier`，持续 60 秒）。一个 `Job` 是 `{"id": 4711, "tries": 1, "endpoint": "https://fcm.googleapis.com/fcm/send/…", "ttl": 21600, "urgency": "normal", "topic": "remind", "authorization": "vapid t=<jwt>, k=<公钥>", "body": "<无填充的 base64url>"}`：`ttl` 单位是秒，没有 `topic` 时为 `null`，`body` 是加密后的记录（最多 4096 字节）。交出去的任务有 120 秒的租约，没有回音的会被再交一次。
- **`POST /internal/ai/push/result`** `{"results": [{"id": 4711, "tries": 1, "outcome": "sent", "status": 201, "retryAfter": null}]}`（1 到 20 个）→ `{"ok": true}`。`outcome` 是 `sent`、`gone`（推送服务说订阅已不存在：404 或 410；订阅被删除）、`auth`（401 或 403：订阅的密钥 id 不是当前的就删除，否则算一次失败）、`retry`（5xx、429，或者连上之后没有得到完整的回答，`status` 为 0：按退避或给出的 `retryAfter` 再试，最多 5 次）、`deferred`（没有发送：同一个推送服务在这一批里限流或没有回答，`status` 为 `null`；或者 *(v3.8)* 根本连不上它，`status` 为 0；稍后再试，不算一次尝试，直到消息过期）或 `rejected`（消息本身被拒绝：失败）。`status` 是推送服务的 HTTP 状态（0 = 网络错误）或 `null`，`retryAfter` 是 1 到 3600 秒或 `null`。只有仍在租约内、`tries` 相同的任务才接受结果；迟到的和重复的结果会被忽略，所以 *(v3.8)* 结果没有被收下时，ai-service 会在 2、5、10 秒后再发。
- **不变的**：`POST /internal/ai/heartbeat` 仍是四个键。v3.1 的 ai-service 不加第五个，因为 v3.0 的后端会拒绝其他任何正文，AI+ 就会停止工作；所以后端是从轮询而不是从心跳得知投递员在线的。
- **新旧混用**：v3.0 的 ai-service 从不来取，所以什么都不会投递，排队的消息会过期；v3.1 的 ai-service 连上 v3.0 的后端时，`push/next` 得到 404，会停 60 秒再试。
- **白名单**：ai-service 只向 `POST /api/push/subscribe` 里列出的推送服务发送（同样的规则，再检查一遍），拒绝解析到内网的地址，也从不把 endpoint、请求头或正文写进日志（见 [security.md](security.md) 第 11 节）。

## 7. 与旧版的差异

下面是新的 Rust 后端与旧的 Python v0.2 **有意不同**的地方。每一条都登记在 `tests/baseline/golden/allowed_differences_rust.json` 和 `allowed_probe_differences_rust.json` 里，没有登记的差异会让测试失败。

| 差异 | 旧版 | 新版 | 原因 |
|---|---|---|---|
| 不支持的方法（PUT / DELETE / OPTIONS…） | 501 + 标准库的 HTML 页 | 405 + `Allow: GET, HEAD, POST` | 标准行为 |
| 静态文件 | 后端自己提供 | 后端不提供（404），由 Nginx 提供 | 前后端分离 |
| 畸形 `Content-Length`（非数字、负数、重复） | 按 0 处理或 413 | 400，关闭连接 | HTTP 层在进处理器前就拒绝；浏览器和 Nginx 不会发出这种请求 |
| `Content-Type: Application/JSON`（大小写） | 415 | 接受 | MIME 类型不区分大小写 |
| `Content-Type: text/plain;application/json` | 接受 | 415 | 必须真的是 `application/json`（Python 版 v0.2 也已经这样改了） |
| 分块上传 | 当作空文件（400） | 流式计数，超过上限（v3.7 起 80 MiB）回 413 | 不信任 `Content-Length` |
| DOCTYPE / 实体声明 | 只扫小写 `.xml` / `.rels` 的 ASCII 字节；UTF-16、`.dat`、`.XML` 能绕过并被展开 | 任何扩展名、任何编码都拒绝，XML 解析层也拒绝任何 DOCTYPE | 安全加固 |
| 重复的 ZIP 条目名 | 用最后一份 | 拒绝（损坏） | 避免检查和读取看到不同内容 |
| ZIP 条目数 | 不限 | 最多 10,000 | 资源上限 |
| XML 节点数 / 深度 | 不限 | 100 万（100 × 10,000）/ 64 层 | 资源上限 |
| 错误提示里的库异常文本 | 带 Python / expat 的原文 | 固定中文，前缀不变 | 不泄露内部细节 |
| `Server` 响应头 | `Xexam/<版本> Python/<版本>` | 没有 | 不泄露版本 |
| `//api/info`（双斜杠） | 被标准库折叠成 200 | 404 | 前端不会发出这种路径 |
| 超大请求头（70,000 字节） | 431 | 由 Nginx 先拒绝 | Nginx 的头缓冲上限 |
| `seconds` 是字符串时 | `int()` 接受任何 Unicode 数字（全角 `７７`、阿拉伯-印度数字），超长数字串另有 4300 位限制 | 只认 ASCII 数字，其余按 0 | 页面只会发出数字；两者都不影响学习记录的含义 |
| 不带 `--data` / `XEXAM_DATA` 直接运行 | 数据目录是程序目录下的 `data` | 数据目录是**当前工作目录**下的 `data` | 只影响不用 Docker 的本机运行；请显式指定 `--data` |
| 子命令写在选项后面（`--data /d import x.xlsx`） | 不适用（旧版是 `--import`） | 子命令必须是第一个参数，否则被当成 `serve`（旧写法 `--import x.xlsx` 仍可用） | 参数解析更简单 |

从 v0.6 起，黄金测试以默认管理员的身份登录后运行（测试辅助代码会建立会话），所以它们比较的请求和响应仍然和有登录之前一样。从 v0.7 起，它们还带着一个只用于测试的设置运行，让 API 能暂存旧版的三列格式导入（`OldLayouts::AllowForTests`，API 状态的一个字段，只有测试代码会设置；没有任何环境变量、参数或设置能打开它，正式运行时总是拒绝这些格式）。从 v0.7.5 起，`GET /api/info` 的抓取在比较时不看 `bankCount`，这是新的回答唯一省掉的键。

### v0.5 的变化（相对 v0.4）

旧客户端发来的请求都照常可用，得到的答案也一样，只有下面几处例外：

| 变化 | v0.4 | v0.5 |
|---|---|---|
| `GET /api/bank` 里的题（以及确认导入 / 删除题库的响应里的 `bank`） | … `"row": 3}` | … `"row": 3, "bank": 1}` |
| 数据库里保留的考试记录 | 60 | 500（`/api/progress` 仍然返回 60） |
| 数据库结构 | v1 | v2，第一次启动时自动迁移（见 [database.md](database.md)） |

### v0.6 的变化（相对 v0.5）

| 变化 | v0.5 | v0.6 |
|---|---|---|
| 除 `GET /api/info`、`GET /api/auth/state` 和 `POST /api/auth/login` 以外的所有路由 | 通过 Host / Origin 守卫的人都能用 | 需要已登录的会话（否则 401）；见第 3 节 |
| 学习记录、统计、设置 | 大家共用一套 | 每个用户一套 |
| 题库管理、`POST /api/shutdown` | 任何人 | 只有管理员 |
| 新路由 | | `/api/auth/*` 和 `/api/users*` |
| 数据库结构 | v2 | v3（用户和会话） |

### v0.7 的变化（相对 v0.6）

| 变化 | v0.6 | v0.7 |
|---|---|---|
| 上传、确认、取消、导入记录、删除题库 | 只有管理员 | **可管理题库**路由：管理员，以及有这个权限的用户（只管理自己的题库） |
| 普通用户能看到什么 | 所有题库 | 所有题库，或管理员选的题库（可管理题库的用户再加上自己的）；每个路由都这样（第 3 节） |
| 待确认的上传 | 整个服务器只有一份 | 每个上传者一份，共用 128 MiB 的内存额度 |
| `GET /api/auth/state` | `user` 里没有 `canManageBanks`；`defaultAdmin` 是布尔值；`library` 是能看懂的计数 | `user.canManageBanks`；`defaultAdmin` 是用户名或 `null`；`library` 是不透明的 32 位十六进制摘要 |
| `GET /api/users` | | `banks`、`newBanks`、`canManageBanks`、`ownedBanks`；`lock` 多了 `knownBrowser`、`otherUntil`、`otherRetryAfter` |
| `POST /api/users/create`、`POST /api/users/update` | | `banks`（`"all"` 或 id 列表）、`newBanks`、`canManageBanks` |
| `GET /api/banks` | | `ownerId`、`owner`、`manageable` |
| `POST /api/attempt` | 每个结果都计入 | `kind`；只计入还存在、能看到的题（`notCounted`，一个都不剩时 409） |
| `GET /api/records`、`GET /api/record`、`GET /api/progress` 的 history | | 最后一个键是 `kind` |
| 上传、确认导入 | 三列和四列格式 | 只有六列格式；旧格式 → 400 |
| 上传预览 | | `warnings` |
| 新路由 | | `GET /api/logs` |
| 数据库结构 | v3 | v4（题库权限、题库所有者、记录类型），见 [database.md](database.md) |

### v0.7.5 的变化（相对 v0.7）

| 变化 | v0.7 | v0.7.5 |
|---|---|---|
| `GET /api/info` | `{"version", "arch", "canShutdown", "bankCount"}` | `{"version", "arch", "canShutdown"}`：`bankCount` 去掉了 |
| `/api/` 的 Nginx 限流 | 每秒 10 个请求，突发 30 | 每秒 30 个请求，突发 120（按客户端地址；上传不变） |

### v0.8 的变化（相对 v0.7.5）

其他一切的回答都和 v0.7.5 一样。

| 变化 | v0.7.5 | v0.8 |
|---|---|---|
| `GET /api/auth/state`、`POST /api/auth/login`、`POST /api/auth/password` | `user` 以 `canManageBanks` 结尾 | `canManageBanks` 后面是 `user.aiAllowed` |
| `GET /api/users`（以及各个用户路由的回答） | | `canManageBanks` 之后、`ownedBanks` 之前是 `ai`（AI+ 开关） |
| `POST /api/users/create`、`POST /api/users/update` | | 可选的 `ai`（布尔值） |
| 新路由 | | `/api/ai/*`（第 5 节），由 ai-service 响应；`send` 和 `retry` 以事件流回答。第二轮增加了 `suspend` 和 `resume`（界面上是 暂停 / 恢复）、`send` / `retry` / `suggest` 上的 `lang`、`POST /api/ai/free` 和 `Status` 里的 `freeMode`（管理员的自由模式；`start` 和每条 `Message` 里的 `free`；`ChatSummary` 上没有 `free`，`send` 忽略它）、`thinking` 事件、`Status` 和 `AdminUserRow` 里的 `suspended`，以及 `Usage` 里的 `tokensCached`（提示词缓存） |
| `GET /api/auth/state`（已登录） | | `library` 之后是 `aiAvailable`；管理员还有 `aiService`（`connected`、`stopped`、`lastSeen`、`version`、`enabled`、`link`） |
| `GET /api/users`（以及每个返回列表的回答） | | `users` 之后是顶层的 `aiAvailable`；每一行的 `lock` 之后是 `aiSuspended` |
| `POST /api/users/update`、`POST /api/users/create` | | AI+ 不可用时，带 `ai` 键（创建时是 `ai: true`）得到 409 `ai.serviceOff` |
| 新的内部路由 | | `POST /internal/ai/heartbeat`（第 6 节） |
| `GET /api/logs` | | 也包括 ai-service 的日志行（`target` `xexam_ai_service`，前缀 `AI: `） |
| 数据库结构 | v4 | v5（`users.ai_enabled`、`users.uid`），见 [database.md](database.md) |
| Nginx | 只有 `/api/` | 还有 `/api/ai/`（先做认证步骤；请求体 256 KiB；`send` / `retry` 不缓冲地流式输出）；从外面访问 `/internal/` 是 404 |

### v0.9 的变化（相对 v0.8）

其他一切的回答都和 v0.8 一样。旧的客户端照常工作：每个新键都加在对象的最后，或者是可选的。

| 变化 | v0.8 | v0.9 |
|---|---|---|
| `POST /api/attempt` | 没有场次字段；回答以进度的键（和 `notCounted`）结尾 | 可选的 `key` 和 `startedAt`（各自单独判断，无效 = 按 `NULL` 保存）；回答以 `recordId` 结尾 |
| `GET /api/record?id=` | `record` 有列表里的键 | `record` 还以 `sessionKey` 和 `startedAt` 结尾（`GET /api/records` 不变） |
| 新路由 | | `POST /api/ai/study/ask`、`GET /api/ai/study/saved`、`POST /api/ai/summary/ask`、`GET /api/ai/summary/saved`（5.5） |
| `ChatSummary` | `running` 是最后一个键 | `running` 之后是 `kind` 和 `recordId` |
| `Message` | `free` 是最后一个键 | `free` 之后多七个键：`kind`、`questionId`、`questionNo`、`source`、`lang`、`recordId`、`sample` |
| `send` 和 `retry` 的 `start` 事件 | 以 `free` 结尾 | `free` 之后是 `chatKind`；学习路由还加上 `kind`、`questionId`、`questionNo`、`source`、`recordId`、`sample`、`lang` |
| `error` 事件 | `status`、`code`、`error` | 被拦下的提示加上 `withdraw: true` |
| `POST /api/ai/retry` | 拒绝最后一个回答不是失败或被停止的对话 | 也拒绝每个学习回答（409 `ai.notRetryable`，文字不变） |
| 409 `ai.busy` | 没有额外的键 | 在学习路由上最后加上 `running` |
| `GET /api/ai/admin/usage` | 以 `byPeriod` 结尾 | `byPeriod` 之后是 `byPurpose`（四行：`chat`、`hint`、`explain`、`summary`；v1.1 起为七行，见用量一段） |
| 新的错误码 | | `ai.hintLeak`、`ai.noWrong`、`ai.noUsable`、`ai.noDetail` |
| 新的内部路由 | | `POST /internal/ai/question`、`POST /internal/ai/record`、`POST /internal/ai/record-info`（第 6 节） |
| Nginx | `send` 和 `retry` 不缓冲地流式输出，每个会话每分钟 20 次开始 | `study/ask` 和 `summary/ask` 一样；访问日志记录的路径不带查询字符串 |
| ai-service 的 `heartbeat` 和 `/healthz` | 版本 `0.8` | 版本 `0.9` |
| AI 对话的保留期限 | 旧的对话在一个事务里删除 | 每批 20 个对话，批与批之间短暂停顿，这样一次清理不会长时间挡住别的写入 |
| 主数据库结构 | v5 | **v6**：`attempts.session_key`（文本）和 `attempts.started_at`（整数），所有更早的记录都是 `NULL`，没有索引，没有约束。升级（从 v5，或者从更早的结构一步升上来）先在数据库文件旁边写一份备份 `backups/xexam-schema<N>-<YYYYmmdd-HHMMSS>.db`（`<N>` 是这个文件原来的结构，所以 v0.8 的数据库是 `xexam-schema5-…`），并记录 `Upgraded the database to schema 6. A copy of the previous version was saved first: …`。备份失败时什么都不改。结构 6 的文件再次打开时不会再改。见 [database.md](database.md) |
| AI 数据库结构 | v2 | **v3**：`chats.kind`、`chats.ref`、`chats.record_id`；`messages.kind`、`question_id`、`question_no`、`source`、`lang`、`sample_used`、`sample_usable`、`sample_wrong`；`usage.purpose`（12 列），以及索引 `idx_chats_ref`（按用户、类型和 ref 唯一）、`idx_messages_study` 和 `idx_messages_streaming`。已有的对话和消息变成 `chat` 类，已有的用量行没有 purpose（算作 `chat`）。升级（从结构 1 或 2）先在 AI 数据库旁边写一份备份 `backups/xexam-ai-schema<N>-<YYYYMMDD-HHMMSS>.db`，并记录 `Upgraded the AI database to schema 3. A copy of the previous version was saved first: …`；备份失败时文件保持原样，ai-service 不启动。v0.8 的 ai-service 会拒绝结构 3 的文件，并要求恢复一份备份；见 [migration.md](migration.md) |

### v1.0 的变化（相对 v0.9.1）

只有 AI 路由有变化，而且每一处变化都是增加的或者是默认值；其他路由和后端都不变。手机优先的布局、AI+ 面板、页脚和 AI 设置的标签页只是前端的改动，不需要 API 变化。

| 变化 | v0.9.1 | v1.0 |
|---|---|---|
| `GET /api/ai/status` | `messageChars` 是可调的上限；以 `freeMode` 结尾 | `messageChars` 始终是 16000（固定）；`memoryChars` 默认 200；当 AI+ 对你可用时，`calls` 在 `freeMode` 之后 |
| `Saved`（学习和总结） | `chatId`、`latest`、`lastGood` | `chatId` 之后是 `chatTitle`（对话保存的标题，没有对话时是 `null`） |
| `GET /api/ai/admin/users`、`GET /api/ai/admin/user` | 行以 `tokensOut` 结尾 | 行以 `calls` 结尾 |
| `GET /api/ai/admin/usage` | `byUser` 行没有 `today` | 带用户 id 的 `byUser` 行在 `lastAt` 之后有 `today` |
| `GET` / `POST /api/ai/admin/limits` | 七个键；`messageChars` 可调 | 十个键：增加了 `callsPerMinute`、`callsPerHour`、`callsPerDay` 和 `replyMaxChars`；去掉了 `messageChars`（POST 带它：400 `ai.badRequest`）；`memoryChars` 默认 200 |
| `POST /api/ai/admin/limits` | 没有顺序规则 | 调用上限必须保持顺序（400 `ai.limitOrder`） |
| `GET /api/ai/memories` | `maxChars` 默认 300 | `maxChars` 默认 200 |
| `ai.tooLong` | `limit` 是可调的 `messageChars` | `limit` 始终是 16000 |
| 发给 AI 对话、学习和总结调用的 `max_tokens` | Anthropic：8192（测试需要时为 4096）；OpenAI 兼容：没有 token 上限 | 来自 `replyMaxChars`（5.6，v1.0）；连接测试和模型列表不变 |
| 新的错误码 | | `ai.callLimit`（429）、`ai.limitOrder`（400） |
| AI 数据库 | 结构 3 | 结构 4：`limits` 表增加四列，`message_chars` 不再使用，`memory_chars` 的默认值仅一次改为 200（见 [database.md](database.md)） |

### v1.1 的变化（相对 v1.0）

- **考试时限**：`POST /api/attempt` 仅对限时考试接受 `limit`（秒，60 到 36000），并且对每次考试都接受 `end`（`submit` 或 `timeUp`）。v1.1 保存的考试，其记录会返回 `ended` 和 `unanswered`；`limit` 只出现在限时考试中。练习以及 v1.1 之前保存的记录不变。
- **题库**：`GET /api/banks` 对 AI 题库返回 `ai` 对象（作者、来源、题数和时间）。`POST /api/banks/sheets/delete` 是新增的。
- **AI**：生成与导入路由、六项功能权限，以及 5.7 节中的 25 个上限。状态应答新增 `gen`，`usage.byPurpose` 新增 `import` 用途。
- **Lengths in tokens（v1.1 起）**：`replyMaxTokens`（3000）、`memoryTokens`（1000）和 `genCallTokens`（20000）取代 `replyMaxChars`、`memoryChars` 和 `genCallChars`，后者已删除。`GET /api/ai/memories` 返回 `maxTokens`；`GET /api/ai/status` 返回 `memoryTokens` 和 `memoryMaxTokens`；导入任务的 `callChars` 字段改名为 `callTokens`。AI 数据库一次性升级到 schema 6（见 5.7 和 database.md）。
- **识别上限**：`recognizeMaxCalls`（默认 20）限制一个文件识别时的 AI 调用数；数字题目超过 `importMaxQuestions` 的 125% 时，在调用 AI 之前就拒绝（`ai.import.tooMany`）。
- **版本**：`GET /api/info` 返回 `"version": "1.1"`，AI 服务的 `/healthz` 也一样。


**非管理员永远收不到的内容（v1.3）。** 回答背后的 AI 在服务器端对所有非管理员隐藏：ai-service 会从发给他们的每个 JSON 响应体和每个 `start` 帧里去掉键 `model`、`modelFallback`、`connection`、`connectionId`、`connectionName`、`pick`、`chatDefault`、`provider`、`baseUrl` 和 `host`（任何深度；其他键的值，例如回答文字，从不改动）。涉及 `send`、`regenerate`、`edit`、`retry`、`study/ask`（包括共享命中）和 `summary/ask` 的 `start` 帧，以及 `GET /api/ai/chat`、`POST /api/ai/branch`、`GET /api/ai/study/saved`、`GET /api/ai/summary/saved` 和 `GET /api/ai/status`。`start` 之后的帧和错误文字从不点出服务商或模型。管理员照旧收到每个键，在自己的对话里和管理员查看对话时都一样。存储的数据不变：`messages.model`、`messages.connection`、用量行和共享回答仍然记录模型。*(v3.6)* **一个例外**：普通用户处于自由模式时，AI 对话的 `start` 帧以及 `GET /api/ai/chat` 和 `POST /api/ai/branch` 里保留 `model`；列出的其他键照样去掉，关闭这个模式后名称也随之消失。

### v1.3 的变化（相对 v1.2）

- **登录**：`remember`、`session` 对象、`auth.expired`、`lastActiveAt` 和用户的登录信息、`POST /api/users/signin-info`、`POST /api/users/signin-info/clear`。
- **活动记录**：`GET /api/activity`、`GET` 和 `POST /api/activity/settings`、`POST /api/activity/visit`、`POST /internal/ai/activity`。
- **对话**：`regenerate`、`edit`、`branch` 和 `chat/model`；`retry` 是别名；消息带 `parentId` 和 `versions`；消息带 `reasoning`、`reasoningMs` 和 `reasoningTruncated`，以及 SSE 帧 `reasoning` 和 `reasoningDone`（只有 AI 对话）。
- **隐藏的 AI**：`model`、`connection` 和 5.8 里列出的其他键只发给管理员（v3.6：在 AI 对话里，`model` 也发给自由模式下的普通用户）。
- **AI 设置**：连接、模型池、槽位、`enable`、`feature-switches`；`verify` 和旧的 `models` 已删除。
- **共享回答和出题**：`fresh` 和 `shared`、任务的题目列表、`ai.gen.tooBig`、`ai.budget`、`/internal/ai/gen/corpus`、`MAX_GOAL` 300。
- **其他**：题库路由的 `ETag` 和 `304`、幂等的 `POST /api/attempt`（`duplicate`）。
- **版本**：`GET /api/info` 返回 `"version": "1.3"`，AI 服务的 `/healthz` 也一样。

### v1.6 的变化（相对 v1.5）

- **题库下载**：`GET /api/banks/download?id=&format=xlsx|docx`，新的访问级别 **可下载题库**，403 `你没有下载题库的权限，请联系管理员。`，活动记录 `bank.download`。
- **下载权限**：`GET /api/auth/state`、`POST /api/auth/login` 和 `POST /api/auth/password` 的 `user` 里的 `canDownloadBanks`（在 `canManageBanks` 之后），每个用户行里也有，并且是 `POST /api/users/create` 和 `POST /api/users/update` 的可选布尔值。
- **思考强度**：`POST /api/ai/admin/models/effort`，设置的回答里的 `slots.<slot>.effort` 和 `effortLevels`，活动记录 `ai.settings.effort`。
- **所在地**：来源改为 `api` 之后的补查；`POST /internal/ai/activity` 的事件可带可选的 `country`、`region`、`city`。
- **版本**：`GET /api/info` 返回 `"version": "1.6"`，AI 服务的 `/healthz` 也一样。主数据库是 schema 10。

### v1.9 的变化（相对 v1.8）

- **新增**：`POST /api/ai/admin/connections/enabled`；连接上的 `enabled`；`ai.connectionOff`（409）和 `ai.gen.providerDaily`；任务对象上的 `waiting`；`GET /api/banks/download` 的 `langs`。
- **变化**：七个槽位（`study` 拆成 `hint` 和 `explain`）；四个思考强度系列（`gemma` 移除，返回 400）；全局功能开关互相独立，对管理员也生效；`admin/limits` 有 36 个键；`bank.download` 的活动详情里有 `langs`。
- **数据库**：AI 数据库启动时先做备份副本，再升级到 schema 9（见 [database.md](database.md) 的 8.2f 节）。主数据库和上面没有列出的公开路由都不变。

### v2.0 的变化（相对 v1.9）

- **没有路由变化。** 没有新路由、字段、代码或提示，所有回答都和之前一样。
- **版本**：`GET /api/info` 报告 `"version": "2.0"`，AI 服务的 `/healthz` 也一样。主数据库是 schema 11。
- **数据库**：AI 数据库是 schema 10（启动时先做备份副本再升级，见 [database.md](database.md) 的 8.2g 节；主数据库也一样，见 6.17 节）。

### v2.6 的变化（相对 v2.5）

- **新增**：`POST /api/auth/name`；`GET /api/ai/assess/latest`；`user` 对象里的 `displayName` 和 `needsName`（登录、`GET /api/auth/state`、改密码、改名字）；`GET /api/users` 每一行的 `displayName`；`POST /api/auth/password` 可选的 `displayName`；`GET /api/dashboard` 的 `wrongTop`；功能键 `assess`、模型槽位 `assess`、限额 `assessPerDay` 和 `assessAdminsExempt`、用量行 `assess`；AI 代码 `ai.assessDaily`（409）和认证步骤代码 `auth.name`（403，`X-Xexam-Deny: name`）；访问页面 `profile` 和活动记录操作 `auth.name`；提示 `请先设置用户名。`、`请输入用户名。`、`用户名最多 20 个字，不能包含 @ 或控制字符。`。
- **变化**：没有用户名的会话和必须改密码的会话一样被拦住（403 `请先设置用户名。`，AI 认证步骤和内部数据路由也拒绝它）。登录相关的提示改说 邮箱：`邮箱或密码不对。`、`邮箱不对：…`，登录名被占用是 `这个邮箱已经有人用了。`；`这个用户名已经有人用了。` 现在指显示名被占用。登录名和显示名在所有账户之间互不重复。`questionLang` 的默认值是 `en`（以前是 `ja`）。`POST /api/ai/assess/ask` 有每天的限制，用自己的功能和槽位；`POST /api/ai/admin/features` 需要七个键。
- **删除**：`GET /api/dashboard` 的 `popular`；`GET /api/ai/assess/saved`。
- **版本**：`GET /api/info` 报告 `"version": "2.6"`，AI 服务的 `/healthz` 也一样。主数据库是 schema 12（[database.md](database.md) 第 6.19 节）；AI 数据库仍是 schema 11，只做了增加（第 8.2k 节）。

### v2.7 的变化（相对 v2.6）

- **新增**：`GET /api/users/records?user=` 和 `GET /api/users/record?user=&id=`（管理员，只读；活动记录操作 `users.viewRecords`）；AI 代码 `ai.assess.unusable`。
- **变化**：学习评估（`POST /api/ai/assess/ask`）一次要完整的回答，经过清理、检查，最多重试到 3 次调用，并以一个 `delta` 事件送达；`GET /api/ai/assess/latest` 隐藏通不过今天检查的已保存文字；带思考强度的调用多给一些 token 空间（第 5.5 节）。
- **不变**：其他所有路由、字段和提示；两个数据库（主库 schema 12，AI 库 schema 11）；后端和 AI 服务之间的接口。
- **版本**：`GET /api/info` 报告 `"version": "2.7"`，AI 服务的 `/healthz` 也一样。

### v3.1 的变化（相对 v3.0）

- **新增**：13 个公开路由：`GET /api/devices`、`POST /api/devices/hello`、`POST /api/devices/signout`、`POST /api/devices/signout-others`、`GET /api/users/devices`、`POST /api/users/devices/signout`、`GET /api/push/config`、`POST /api/push/subscribe`、`POST /api/push/test`、`POST /api/study/saved`、`POST /api/study/saved/discard`、`POST /api/banks/categories`、`POST /api/banks/category`；以及两个内部路由：`POST /internal/ai/push/next` 和 `/internal/ai/push/result`。
- **改动**：`GET /api/banks`（`categories`，以及每个题库的 `categoryId` 和 `sort`）、`GET /api/auth/state`（`categories`）、`GET /api/users`（每个用户的 `devices`）、`GET` / `POST /api/settings`（键 `push` 和 `tz`；`POST /api/settings/reset` 两者都保留）、登录、退出登录和修改密码（设备 cookie `xexam_did` 和设备退出）、`POST /api/attempt`（清除暂存标记）、`POST /api/users/update`（授予题库的通知）。
- **错误**：带 `code` 的新回答（第 2 节和错误表）。
- **版本**：`GET /api/info` 报告 `"version": "3.1"`，AI 服务的 `/healthz` 也一样。主数据库是 schema 13（见 [database.md](database.md) 第 6.21 节）；AI 数据库仍是 schema 11。
- **不变**：其他所有路由、字段和提示；两个服务之间的心跳；AI 路由。

### v3.2 的变化（相对 v3.1）

- **变化**：`GET /api/users/push`（`kinds`）和 `POST /api/users/push-settings`（可选的 `kinds`；回答是 `{enabled, required, kinds}`；未知类型（包括 `test`）或无效的时间段返回 **400**）。
- **不变**：其他所有路由、字段和消息。不改表结构：新的系统设置 `push.kind.<kind>.enabled` 和 `.window` 是 `system_settings` 里的行。

### v3.4 的变化（相对 v3.3）

- **变化**：`POST /api/import/confirm`、`POST /api/ai/import/confirm` 和 `POST /api/ai/gen/start`（`scope` 和 `wrong`）可以带可选的 `categoryId`，作为新题库的分类（仅限管理员）；分类不存在时，`POST /api/import/confirm` 在使用确认码之前返回 **404** `banks.categoryNotFound`。内部接口 `POST /internal/ai/gen/create` 也接受这个可选键。
- **不变**：其他所有路由、字段和消息；这三个路由的回答。不改表结构。

### v3.5 的变化（相对 v3.4）

- **变化**：`POST /api/users/update` 可以带可选的 `addBanks` 和 `removeBanks`（不能和 `banks` 一起用）；`POST /api/banks/delete` 和 `POST /api/banks/sheets/delete` 可以带可选的 `slim`，回答里就不含 `bank`。不带新的键时，三个路由都和以前一样。
- **变化**：`GET /api/dashboard` 的 `wrongTop` 多了 `banks`，练习过的每个题库各有一份列表；连续答对两次的题会从列表里移出。`wrongTop.items` 的格式不变，但现在是最近答过的那个题库的列表，不再是所有题库合在一起的一份。
- **变化**：登录超过 20 个会话的上限时，新的会话总是保留；没有任何文字的提示、解析或总结以 `ai.up.protocol` 或 `ai.up.tooLong` 结束，不再是 `done`；`AdminUserRow` 的 `lastUsedAt`、`tokensIn` 和 `tokensOut` 包括 AI 出题和文件导入；活动记录完整保存国家名称。
- **不变**：其他所有路由、字段和提示。不改表结构。

### v3.7 的变化（相对 v3.6）

- **新增**：`GET /api/figure`；带图片的题里的 `figures`；导入预览和确认回答里的 `figures`、`figureNotes`、`figureNotesMore`、`figureNotesRefused` 和 `figuresLost`；404 `这张图不存在。`。
- **变化**：上传上限是 80 MiB（以前 20），Nginx 同时最多接收同一个地址的 4 个上传，所有地址加起来 6 个（超过回 429）。下载的 Excel 和 Word 带图片。上传的工作簿里，A 到 F 列中放着图片而不是文字的单元格（Excel 的「放置在单元格中」，或 WPS 的单元格图片）按空单元格处理。
- **不变**：其他所有路由、字段和提示；没有图片的题和工作簿的回答；AI 导入（默认 20 MB）。主数据库是 schema 14（见 [database.md](database.md) 第 6.23 节）；AI 数据库仍是 schema 11。

### v3.8 的变化（相对 v3.7）

- **新增**：`GET /api/study/saved`；`POST /api/study/saved` 接收整场练习或考试（`base`、`state` 或 `patch`、`replaces`），回答带 `rev` 和 `stamp`；没做完的练习和考试属于账户，不再属于某一个浏览器。`POST /api/study/saved/discard` 的回答带 `stamp`。仍然接受 v3.7 的请求体。
- **回答里新增**：`GET /api/auth/state` 的 `saved`、`study`、`prefs` 和 `version`；`session` 对象的 `hardEndsIn`；`GET /api/users` 里每个用户的 `online`；设置的 `uiLangSet`；`POST /api/attempt` 回答的 `differs`；`GET /api/ai/chats` 的 `leafId`；解析的 `answerKey`；`GET /api/ai/assess/latest` 的 `lang`；任务的 `stop`、`tooLong`、`aiAnswers`、`unreadable` 和 `pages`；导入预览多了三种提醒和三种原因。
- **请求里新增，都是可选的**：`POST /api/import/confirm` 的 `slim`、`/api/import/cancel` 的 `token`、`/api/records/delete` 的 `upTo`、`/api/attempt` 的 `ago`、`/api/ai/gen/cancel` 的 `decline`。
- **新的错误**：409 `banks.previewStale`、409 `ai.gen.callCap`、400 `一次最多保存 10000 道题的成绩`。
- **上限的变化**：普通路由的请求体，Nginx 最多接受 64 KiB（以前 20 MiB；第 3 节）；`POST /api/attempt` 接受 10,000 道题的结果（以前 2000，多出的被丢掉）和 1000 个工作表名（以前 50）；所在地查询的测试有自己的每分钟 5 次。
- **行为的变化**：练习里从没核对过的题不再影响统计。`GET /api/records` 按做完的时间排序。删除工作表时不带 `withRecords` 会保留统计；带上时，留下的记录会重新计算（删除题库之后也一样）。`POST /api/settings/reset` 会保存默认语言。自己修改密码会解除登录锁定。题库的工作表按工作簿里的顺序排列。
- **AI 的变化**：记忆建议有自己的名额；失败而且没有文字的回答，只有在分支末尾才在原位置重写；被重启打断的回答以 `ai.interrupted` 结束；连续三次 HTTP 401（不再包括 403）才把连接标为有问题；被停止的和不完整的调用有估算的 Token 数；提前结束的出题，写好至少一半时保留题库。
- **不变**：其他所有路由、字段和提示。主数据库是 schema 15，AI 数据库是 schema 12（[database.md](database.md)）。v3.7 可以原样打开主数据库；旧版的 ai-service 打不开 AI 数据库。
- **版本**：`GET /api/info` 返回 `"version": "3.8"`，AI 服务的 `/healthz` 也一样。

### v3.9 的变化（相对 v3.8）

- **新增**：设置 `handMode`，在 `GET` 和 `POST /api/settings` 里，也在 `POST /api/settings/reset` 的回答里（它会把这一项恢复成默认值）；这三个回答末尾的键 `stored`；`GET /api/auth/state` 的 `now`（登录时）；`GET /api/records`、`GET /api/users/records` 和 `POST /api/records/delete` 的回答里的 `days`，即学习日。
- **有变化**：`POST /api/settings/reset` 也会存入默认的主题和风格，就像 v3.8 起对语言做的那样。`POST /api/reset`，以及带 `withStats` 的 `POST /api/records/delete`，也会清空学习日。
- **不变**：其他所有路由、字段和提示；AI 路由，以及后端和 ai-service 之间的接口。主数据库是 schema 16（[database.md](database.md) 第 6.27 节）；AI 数据库仍是 schema 12。
- **版本**：`GET /api/info` 返回 `"version": "3.9"`，AI 服务的 `/healthz` 也一样。

## 8. 调用示例

```bash
# 看版本和架构（公开）
curl -s http://localhost:8765/api/info

# 登录，把会话 Cookie 存进一个文件（用你自己的登录名，也就是邮箱，和密码）
curl -s -c cookies.txt -X POST http://localhost:8765/api/auth/login \
  -H 'Content-Type: application/json' -d '{"username": "ann@example.com", "password": "…"}'

# 我是谁？（v2.6："needsName": true 表示要先设置用户名）
curl -s -b cookies.txt http://localhost:8765/api/auth/state

# 设置或修改你的用户名（v2.6）
curl -s -b cookies.txt -X POST http://localhost:8765/api/auth/name \
  -H 'Content-Type: application/json' -d '{"displayName": "Ann"}'

# 以管理员身份：用户 2 的学习记录，以及其中一条（v2.7，只读）
curl -s -b cookies.txt 'http://localhost:8765/api/users/records?user=2'
curl -s -b cookies.txt 'http://localhost:8765/api/users/record?user=2&id=7'

# 把一份六列格式的工作簿上传为新题库（只得到预览，不写库）
curl -s -b cookies.txt -X POST http://localhost:8765/api/upload \
  -H 'Content-Type: application/octet-stream' -H 'X-Filename: my-bank.xlsx' -H 'X-Bank-Target: new' \
  --data-binary @my-bank.xlsx

# 确认导入（把上一步返回的 token 填进来；响应最后有 "bankId"）
curl -s -b cookies.txt -X POST http://localhost:8765/api/import/confirm \
  -H 'Content-Type: application/json' -d '{"token": "…"}'

# 用工作簿的新版本更新 1 号题库（然后像上面那样确认）
curl -s -b cookies.txt -X POST http://localhost:8765/api/upload \
  -H 'Content-Type: application/octet-stream' -H 'X-Filename: my-bank.xlsx' -H 'X-Bank-Target: 1' \
  --data-binary @my-bank.xlsx

# 列出题库，然后删除 2 号题库，连同它的学习数据
curl -s -b cookies.txt http://localhost:8765/api/banks
curl -s -b cookies.txt -X POST http://localhost:8765/api/banks/delete \
  -H 'Content-Type: application/json' -d '{"id": 2, "withRecords": true}'

# 添加一个能看到 1 号题库和以后导入的每个题库的可管理题库的用户（他第一次登录时设置新密码和自己的用户名）
curl -s -b cookies.txt -X POST http://localhost:8765/api/users/create \
  -H 'Content-Type: application/json' \
  -d '{"username": "cook@example.com", "password": "initial-pass-1", "role": "user", "banks": [1], "newBanks": true, "canManageBanks": true}'

# 把界面切换成深色模式和日语
curl -s -b cookies.txt -X POST http://localhost:8765/api/settings \
  -H 'Content-Type: application/json' -d '{"theme": "dark", "uiLang": "ja"}'

# 账户没做完的练习和考试；带这个 key 的那一场如果已经结束，还会说明是怎么结束的（v3.8）
curl -s -b cookies.txt 'http://localhost:8765/api/study/saved?have=0123456789abcdef0123456789abcdef'

# 读系统日志，然后只读你看到的最后一行之后的内容
curl -s -b cookies.txt http://localhost:8765/api/logs
curl -s -b cookies.txt 'http://localhost:8765/api/logs?after=41&boot=Xq3v9T0bLm2k'

# AI（v0.8）：它开着吗？我能用吗？（管理员：ai-service 连上了吗？）
curl -s -b cookies.txt http://localhost:8765/api/ai/status
curl -s -b cookies.txt http://localhost:8765/api/auth/state

# 在一个新对话里提问，看着回答一段段送来（-N：每个事件一到就打印）
curl -s -N -b cookies.txt -X POST http://localhost:8765/api/ai/send -H 'Content-Type: application/json' -d '{"chatId": null, "text": "怎样安排一周的复习？", "lang": "zh"}'

# 以管理员身份：添加一个 OpenAI 兼容的连接（编造的地址和密钥），列出它的模型，为默认槽位选一个（会先测试），开启
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/admin/connections/save -H 'Content-Type: application/json' -d '{"name": "Demo gateway", "provider": "openai", "baseUrl": "https://gateway.example/v1", "apiKey": "sk-demo-0000"}'
curl -s -b cookies.txt 'http://localhost:8765/api/ai/admin/models?refresh=1'
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/admin/models/pick -H 'Content-Type: application/json' -d '{"slot": "default", "connectionId": 1, "model": "demo-chat-small", "manual": false}'
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/admin/enable -H 'Content-Type: application/json' -d '{"enabled": true}'

# 为 2 号用户开通 AI+ 功能（AI+ 不可用时得到 409 ai.serviceOff）
curl -s -b cookies.txt -X POST http://localhost:8765/api/users/update -H 'Content-Type: application/json' -d '{"id": 2, "ai": true}'

# 暂停和恢复 2 号用户（AI 设置里的 暂停 / 恢复 按钮做的是同一件事）
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/admin/suspend -H 'Content-Type: application/json' -d '{"userId": 2}'
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/admin/resume -H 'Content-Type: application/json' -d '{"userId": 2}'

# 保存一次和场次绑定的练习成绩（v0.9；key = 客户端编造的 32 个小写十六进制数字，startedAt = Unix 秒；回答以 "recordId" 结尾）
curl -s -b cookies.txt -X POST http://localhost:8765/api/attempt -H 'Content-Type: application/json' -d '{"kind": "practice", "key": "0123456789abcdef0123456789abcdef", "startedAt": 1789900000, "results": [{"id": "a1b2c3d4e5f6", "correct": false, "answer": ["B"]}]}'

# 为这场练习里的一道题要一个 AI 提示（v0.9），然后读取保存下来的内容
curl -s -N -b cookies.txt -X POST http://localhost:8765/api/ai/study/ask -H 'Content-Type: application/json' -d '{"kind": "hint", "mode": "practice", "source": "practice", "key": "0123456789abcdef0123456789abcdef", "startedAt": 1789900000, "questionId": "a1b2c3d4e5f6", "no": 3, "qlang": "en", "lang": "en"}'
curl -s -b cookies.txt 'http://localhost:8765/api/ai/study/saved?mode=practice&key=0123456789abcdef0123456789abcdef&source=practice&question=a1b2c3d4e5f6&kind=hint'

# 7 号记录结果页上一道题的 AI 解析，以及这条记录的 AI 总结（v0.9）
curl -s -N -b cookies.txt -X POST http://localhost:8765/api/ai/study/ask -H 'Content-Type: application/json' -d '{"kind": "explain", "mode": "practice", "source": "result", "recordId": 7, "questionId": "a1b2c3d4e5f6", "no": 3, "qlang": "en"}'
curl -s -N -b cookies.txt -X POST http://localhost:8765/api/ai/summary/ask -H 'Content-Type: application/json' -d '{"recordId": 7, "lang": "en"}'
curl -s -b cookies.txt 'http://localhost:8765/api/ai/summary/saved?record=7&at=202611101510'

# 打开你自己的自由模式，再关掉（只有管理员；从下一条消息起对任何对话生效）
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/free -H 'Content-Type: application/json' -d '{"free": true}'
curl -s -b cookies.txt -X POST http://localhost:8765/api/ai/free -H 'Content-Type: application/json' -d '{"free": false}'
```

> 经 Nginx 访问时，`curl` 默认带的 `Host: localhost:8765` 在白名单里。用别的域名访问前，先设置 `XEXAM_ALLOWED_HOSTS`。`curl` 不发送 `Origin`，所以 Origin 检查会放行（AI 路由的认证步骤也一样）；`cookies.txt` 里是一个有效的会话，请妥善保管，用完删掉。
