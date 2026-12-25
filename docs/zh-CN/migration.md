[English](../en/migration.md) | [日本語](../ja/migration.md) | **简体中文**

# 迁移与回滚

> 本文覆盖每一条升级路径，最新的在前。从 v0.8 → v0.9 起，每一节的名字就是下面这一条的名字（例如 **v3.0 → v3.1**）；更早的各节用编号：
>
> - **v3.8 → v3.9**：三个镜像一起 `docker compose pull` 和 `docker compose up -d`。主库启动时升到 schema 16，先写副本 `backups/xexam-schema15-<日期时间>.db`（多一张保存学习日的新表）；AI 库仍是 schema 12。没有新变量，也不用改 `docker-compose.yml` 或 Nginx。每个浏览器里手写文字或普通文字的选择变成账户的设置。回退到 v3.8 不需要恢复数据。
> - **v3.7 → v3.8**：三个镜像一起 `docker compose pull` 和 `docker compose up -d`。启动时主数据库升到 schema 15，AI 数据库升到 schema 12，各自先写自己的副本（`backups/xexam-schema14-<日期时间>.db`、`backups/xexam-ai-schema11-<日期时间>.db`）。没有新变量，也不用改 `docker-compose.yml`。数据库很大时，第一次启动可能要几分钟。回退到 v3.7：主数据库不用恢复，AI 数据库需要恢复副本或执行两行 SQL。
> - **v3.6 → v3.7**：三个镜像 `docker compose pull` 和 `docker compose up -d`。主库启动时先写副本 `backups/xexam-schema13-<日期-时间>.db`，再升到 schema 14（多一张存图片的表）；AI 库仍是 schema 11。没有新变量，也不用改 `docker-compose.yml`。如果你自己在 Xexam 前面放了反向代理，请让它允许 80 MB 的上传。回退到 v3.6 不需要恢复数据。
> - **v3.5 → v3.6**：三个镜像 `docker compose pull` 和 `docker compose up -d`，不用做别的。schema 没有变化（主库 schema 13，AI 库 schema 11），没有新变量，也不用改 `docker-compose.yml` 或 Nginx。回退到 v3.5 不需要恢复数据。
> - **v3.1 → v3.5**（从 v3.1.1、v3.2、v3.3、v3.4 升级也一样）：只需要 `docker compose pull` 和 `docker compose up -d`，不必做别的。schema 没有变化（主库 schema 13，AI 库 schema 11），没有新变量。只有在 `.env` 里设置了 `XEXAM_PUSH_SUBJECT` 或 `XEXAM_PUSH_VAPID_KEY`，或者使用自带的 `cloudflared` 时，才需要新的 `docker-compose.yml`。回退不需要恢复数据。
> - **v3.0 → v3.1**：只需要 `docker compose pull` 和 `docker compose up -d`，不必做别的。主库在启动时先写备份 `backups/xexam-schema12-<日期-时间>.db`，然后升到 schema 13（5 张新表、3 个新列：题库分类、登录设备、通知、未完成练习的标记）；AI 库仍是 schema 11。有两个可选的新变量（`XEXAM_PUSH_SUBJECT`、`XEXAM_PUSH_VAPID_KEY`），标准安装不必改 `docker-compose.yml` 或 Nginx。回退到 v3.0 不需要恢复数据；回退之后如果要删除用户，需要 “回退到 v3.0”里的那段 SQL。
> - **v2.9 → v3.0**：除了 `docker compose pull` 和 `docker compose up -d` 不用做别的。数据库没有变化（主库 schema 12，AI 库 schema 11），没有新变量，也不用改 `docker-compose.yml` 或 Nginx。回退到 v2.9 不需要恢复数据。
> - **v2.8 → v2.9**：除了 `docker compose pull` 和 `docker compose up -d` 不用做别的。数据库没有变化（主库 schema 12，AI 库 schema 11），没有新变量，也不用改 `docker-compose.yml` 或 Nginx。回退到 v2.8 不需要恢复数据。
> - **v2.7 → v2.8**：除了 `docker compose pull` 和 `docker compose up -d` 不用做别的。数据库没有变化（主库 schema 12，AI 库 schema 11），没有新变量，也不用改 `docker-compose.yml` 或 Nginx。回退到 v2.7 不需要恢复数据。
> - **v2.6 → v2.7**：除了 `docker compose pull` 和 `docker compose up -d` 不用做别的。数据库没有变化（主库 schema 12，AI 库 schema 11），没有新变量，也不用改 `docker-compose.yml` 或 Nginx。回退到 v2.6 不需要恢复数据。
> - **v2.5 → v2.6**：除了 `docker compose pull` 和 `docker compose up -d` 不用做别的。启动时主库先写副本 `backups/xexam-schema11-<日期时间>.db`，再升到 schema 12（一个新列 `users.display_name`）；AI 库仍是 schema 11，只增加一张表、几列和一个模型槽位。每个已有用户在下次登录时设置用户名，从没选过题目语言的用户现在从英语开始。没有新变量，也不用改 `docker-compose.yml`。回退到 v2.5 不需要恢复数据。
> - **v2.4 → v2.5**：除了 `docker compose pull` 和 `docker compose up -d` 不用做别的。数据库没有变化（主库 schema 11，AI 库 schema 11），没有新变量，也不用改 `docker-compose.yml`；主页变成仪表盘，原来的主页是「考试&练习」页面。回退到 v2.4 不需要恢复数据。
> - **v2.3 → v2.3.1**：除了 `docker compose pull` 和 `docker compose up -d`，什么都不用做。AI 服务的容器从 `ai-service` 改名为 `xexam-ai-service`（Compose 服务名不变）；没有新变量，不用改 `docker-compose.yml`，数据库也没有变化。回退到 v2.3 不需要还原。
> - **v2.2 → v2.3**：什么都不用做。只改了界面（AI 对话的布局和顶栏）：不改 `docker-compose.yml`，没有新变量，两个数据库都不变。回退到 v2.2 不需要还原。
> - **v2.1 → v2.2**：不要求改 `docker-compose.yml`，也没有新变量（compose 文件只是写明内部端口）。AI 数据库仍是 schema 11；先做备份副本 `backups/xexam-ai-schema11-<日期时间>.db`，再一次性把匀速发送的默认值改成 13 / 230 000。回退到 v2.1 不需要还原。
> - **v2.0 → v2.1**：不用改 `docker-compose.yml`，没有新变量。启动时 AI 数据库先写备份副本 `backups/xexam-ai-schema10-<日期时间>.db`，再升到 schema 11；主数据库不变。回滚到 v2.0 需要恢复该副本（见“回退到 v2.0”）。
> - **v1.9 → v2.0**：不用改 `docker-compose.yml`，没有新变量；这是一次数据库整理，程序里看不出变化。启动时主数据库升到 schema 11、AI 数据库升到 schema 10，各自先写自己的备份副本（`backups/xexam-schema10-<日期时间>.db`、`backups/xexam-ai-schema9-<日期时间>.db`）；请留出约两倍主数据库大小的空闲空间。回滚到 v1.9 需要恢复 AI 的副本，主数据库不用（见“回滚到 v1.9”）。
> - **v1.8 → v1.9**（从 v1.6 或 v1.7 升级也一样，它们的 AI schema 都是 8）：单机的 `docker-compose.yml` 不需要任何必须的改动；AI 数据库在启动时先做副本 `backups/xexam-ai-schema8-<日期时间>.db`，再升级到 schema 9；主数据库不变。新增可选变量和三个按机器拆分的 compose 文件（见 [deployment.md](deployment.md) 第 12 节）。回滚需要恢复这个副本（见“回滚到 v1.8”）。
> - **v1.5 → v1.6**：主数据库升到 schema 10（只增不改：`users.can_download_banks`，默认关），在写好备份副本后自动完成；AI 数据库仍是 schema 8，自动加上列 `model_slots.effort`。不需要新的 `docker-compose.yml`，卷不变。
> - **v1.3 → v1.4**：主数据库升到 schema 9，AI 数据库升到 schema 8，各自在写好备份副本后自动完成（只增不改：最后活动的几列，以及外部所在地查询的表）。**Docker 卷改名了**（`xexam_data` → `xexam_backend_data`，`xexam_link` → `xexam_ai_auth`）：第一次启动 v1.4 之前，先把 `xexam_data` 复制到 `xexam_backend_data`，否则 Xexam 会以空数据库启动。回退到 v1.3 时重新使用 `xexam_data`；AI 数据库需要把它的备份副本放回去（见“回退到 v1.3”）。
> - **v1.2 → v1.3**：建议使用新的 `docker-compose.yml`（为真实访客地址增加 `tunnel` 网络和可选的 `cloudflared` 服务）；主数据库升到 schema 8，AI 数据库升到 schema 7，各自在写好自己的备份副本之后自动进行。主数据库回退不需要恢复；AI 数据库需要把它的副本放回去（见“回退到 v1.2”）。
> - **v1.0 → v1.1**：不用改 `docker-compose.yml`，没有新变量；主数据库升到 schema 7，AI 数据库升到 schema 6，各自在写好备份副本后自动完成。回退到 v1.0 需要恢复这两份副本（见“回退到 v1.0”）。
> - **v0.9.1 → v1.0**：不需要新的 `docker-compose.yml`；AI 数据库在写好备份副本 `backups/xexam-ai-schema3-<date-time>.db` 之后升级到 schema 4；主数据库不变。回退到 v0.9.1 需要恢复那份副本（见“回退到 v0.9.1”）。
> - **v0.9 → v0.9.1**（没有单独的一节）：除了 `docker compose pull` 和 `docker compose up -d` 之外不用做什么；数据库没有变化，没有新设置，也不需要新的 `docker-compose.yml`。回退到 v0.9 只要把三个镜像的 `:latest` 改成 `:v0.9`，再 `docker compose up -d`；数据库保持原样。
> - **v0.8 → v0.9**：不需要新的 `docker-compose.yml`；主数据库升级到 schema v6，AI 数据库升级到 schema 3，各自都在自己的备份副本写好之后自动进行。主数据库回退不需要恢复；AI 数据库需要把它的副本放回去。
> - **v0.7.5 或 v0.7 → v0.8**（第 1 节）：带 AI 服务 `ai-service` 的新 `docker-compose.yml`（第三个镜像 `xexam-ai-service` 和两个卷）；先写一份备份副本，然后数据库自动升级到 schema v5；管理员设置之前 AI 保持关闭。
> - **v0.6 → v0.8**（第 2 节）：先写一份备份副本，然后数据库自动升级到 schema v5，并改用 WAL 模式；然后旧的三列和四列 Excel 格式的题被下架，你再用六列格式的工作簿更新题库。
> - **v0.5 或 v0.5.1 → v0.8**（第 3 节）：登录和之后的各个 schema 一步到位。
> - **v0.4 → v0.5 及以后**（第 4 节）：题库、考试详情和设置（schema v2），现在和之后的所有变化一起完成。
> - **Python v0.2.x → Rust + TypeScript + Nginx（v0.3）**（第 5–11 节）：当时数据库文件和 schema 都没变；那次切换是「换程序」，不是「搬数据」。决定的依据：[migration-plan.md](history/migration-plan.md)。风险：[risk-assessment.md](history/risk-assessment.md)。
> - **v0.1 → 以后的版本**（第 12 节）：数据库的文件名。
>
> 每次改变 schema 的升级都会先写**一份**数据库副本，以它原来的 schema 命名：`xexam.db` 旁边的 `backups/xexam-schema<N>-<YYYYmmdd-HHMMSS>.db`（Docker 里：卷 `xexam_backend_data` 里的 `/data/backups/`；v1.4 之前是 `xexam_data`）。回退就是**恢复那份副本**，然后运行较早的镜像，只有一个例外：v0.8 能原样打开 v0.9 的 schema 6 主数据库（见“回退到 v0.8”）。AI 数据库有它自己的副本，在卷 `xexam_ai_data` 的 `/data/backups/` 里，名字是 `xexam-ai-schema<N>-<YYYYMMDD-HHMMSS>.db`；v0.8 的 AI 服务打不开 v0.9 的 schema 3 数据库，所以回退到 v0.8 就要在那里恢复 schema 2 的副本。背景见 [database.md](database.md) 第 6 节。回退主数据库从不会碰到 AI 数据库，反过来也一样。
>
> **从更早的版本直接升级到 v1.0**，用当前的镜像会一次做完下面各节的每一步：写一份以数据库原来的 schema 命名的备份，然后迁移到当前的 schema（主数据库是 6，AI 数据库是 4）。下面各节是为它们升级到的那个版本写的，所以某一节写 schema 5 的地方，v1.0 最后停在 schema 6，日志里会写 `Upgraded the database to schema 6`，`/api/info` 显示 `1.0`，ai-service 创建的数据库是 schema 4。
>
> **从 v0.6 或更早的版本升级，都会下架你所有的题。** 从 v0.7 起只能导入六列 Excel 格式，每次启动都会下架从以前版本的三列和四列格式导入的题；v0.6 及更早版本的每道题都是这两种格式之一。题库、学习记录和统计保留。升级之前请为每份工作簿准备好六列格式的版本（见 [usage.md](usage.md) 第 12 节），升级之后用它更新每个题库（第 2.4 节）。

## v3.8 → v3.9

### 有什么变化

- **主数据库** 启动时从 schema 15 升到 **schema 16**，先写它自己的副本（`/data/backups/xexam-schema15-<日期时间>.db`）：多一张新表 `study_days`；已有的行都不变。**AI 数据库** 仍是 schema 12。详情见 [database.md](database.md) 第 6.27 节。
- **风格属于账户**：手写文字或普通文字（**Aa**）现在和主题一样是一项设置，每台设备上都相同。浏览器里原来的选择，会在升级后这个人第一次用它打开 Xexam 时转存到账户，只转一次；几个人共用一个浏览器时，每个人都是这样。两个浏览器里选得不一样时，以先打开的那个为准。从没按过 **Aa** 的人仍是手写风格。
- **主页、学习记录和错题本看起来不一样了**，错题本在菜单里有了自己的一项。什么都不用设置。过去的学习日根据还保留着的记录（每人最新的 500 条）填好；更早的日子找不回来。
- **主页的“今天”是服务器的日期。** 学习记录写的是服务器的时间，所以服务器和使用它的人不在同一个时区时，请检查 `TZ`（[deployment.md](deployment.md) 第 3.1 节）。
- **调用 API 的脚本** 照常工作。`GET` 和 `POST /api/settings` 多了键 `handMode`，末尾还有 `stored`；`GET /api/auth/state` 多了 `now`；`GET /api/records` 多了 `days`（[api.md](api.md)）。

### 升级

请留出大约和主数据库一样大的可用磁盘空间，用来写备份副本。`docker compose pull`，再 `docker compose up -d`；三个镜像一起升级。`docker-compose.yml`、`.env` 和数据卷都保持原样。后端日志会写 `Upgraded the database to schema 16. A copy of the previous version was saved first: /data/backups/xexam-schema15-….db …`。还开着的 v3.8 页面会提示 **Xexam 有新版本了。**，带刷新按钮。

### 检查

程序菜单里显示 **Xexam v3.9**，并且有 **错题本** 这一项。在一台设备上按一下 **Aa**，再用同一个账户在另一台设备上打开 Xexam：两边的风格一样。

### 回退到 v3.8

把三个镜像的 `:latest` 改成 `:v3.8`，再运行 `docker compose up -d`。**不需要恢复数据。** v3.8 会原样打开主数据库，忽略学习日；它保存的记录所在的日子，在下次启动 v3.9 时补上（[database.md](database.md) 第 6.28 节）。它也会忽略账户里保存的风格：每个浏览器又从手写开始，并像以前一样各记各的选择。下次升级之后，账户里保存的风格重新生效。要回退到更早的版本，接着看下一节。

## v3.7 → v3.8

### 有什么变化

对使用 Xexam 的人：

- **没做完的考试或练习属于账户。** 登录同一个账户的每台设备上都能接着做；做完或放弃之后，它在所有地方都消失。升级之前开始的考试或练习还在当时用的那个浏览器里；下次在那里打开 Xexam 时，浏览器会把它发给服务器。**如果两个浏览器各有一份旧的没做完的，两份都会出现**在主页和 **考试&练习** 上：接着做一份，另一份不需要就放弃。没做完的会话在最后一次改动之后，服务器保留 90 天。
- **练习里从没核对过的题不再进错题本**，也不再计入它的统计。它在那次练习的成绩里仍然算未作答。考试和以前一样，错题本里已有的条目保留。
- **删除题库里的单个工作表**时，不勾选学习记录那一项，就会保留所有用户的错题本；以前总是一起删掉。
- **导入 Excel**：能认出更多种答案写法；可以有两种读法的单元格会列为读不懂，而不是去猜。更新题库时，以前读错的题（例如题干里有列表）会作为新题导入，没有历史记录，读错的那道下架。其他题的统计都保留。

对服务器：

- **主数据库**从 schema 14 升到 **schema 15**：`saved_sessions` 多四个列，另有六个索引；没有任何一行改变。**AI 数据库**从 schema 11 升到 **schema 12**：多一个列 `messages.answer_key` 和一个索引。详情见 [database.md](database.md) 第 6.25 和 8.2l 节。
- **备份命令**：`docker compose exec backend xexam-backend backup` 在 Xexam 运行时写出主数据库的完整副本。**如果你自己的脚本会复制运行中的服务器的 `xexam.db`、`xexam.db-wal` 和 `xexam.db-shm`，请改掉**：这样的副本可能是坏的（[deployment.md](deployment.md) 第 5 节）。
- **Nginx 的请求上限变小了**：普通 API 请求 64 KB，考试、AI 请求和上传更大（[security.md](security.md) 第 9 节）。程序自己的请求远低于这些上限。
- **`XEXAM_PARSE_TIMEOUT_SECS`** 最多到 80；更大的值启动时给一条警告，按 80 算。
- **调用 API 的脚本**一般照常工作。要留意的有：`POST /api/attempt` 最多接受 10,000 个结果（更多就是 400；以前超过 2,000 的部分被截掉），`GET /api/records` 按完成时间排序，除了上面说的那些路由，超过 64 KB 的请求体得到 413（[api.md](api.md)）。

### 升级之前

- **三个镜像一起升级。** 它们是配套的；新旧混用只能是升级那几分钟里的事。
- **自动写的副本**：后端第一次启动时，在 `xexam_backend_data` 里写 `/data/backups/xexam-schema14-<日期时间>.db`；ai-service 第一次启动时，在 `xexam_ai_data` 里写 `/data/backups/xexam-ai-schema11-<日期时间>.db`。请为每个数据库留出大约和它一样大的可用磁盘空间。副本写不出来时，那个服务不启动，它的数据库保持不变。`push-vapid.key` 和 `secret.key` 不在这些副本里。
- **你自己的备份**：v3.7 还没有备份命令，所以请停止 Xexam，打包两个卷（[database.md](database.md) 第 5 节和第 8.4 节）。
- **要多久**：慢的是写副本，所以取决于数据库的大小和磁盘的速度。小的数据库只要几秒；带很多图片的数据库在慢的磁盘上要几分钟。这段时间里程序没有响应。
- 如果你把 frontend 镜像里的 Nginx 配置换成了自己的，请看 [deployment.md](deployment.md) 第 6 节的 v3.8 注意事项。

### 升级

`docker compose pull`，再 `docker compose up -d`。`docker-compose.yml`、`.env` 和数据卷都保持原样。`docker compose logs -f backend` 会显示什么时候完成：`Upgraded the database to schema 15. A copy of the previous version was saved first: /data/backups/xexam-schema14-….db …`；`docker compose logs ai-service` 里写 `Upgraded the AI database to schema 12. A copy of the previous version was saved first: …`。

- `docker compose up -d` 结束时 frontend 还没有启动（后端用的时间超过了健康检查允许的 10 分钟）：等上面那一行出现，再运行一次 `docker compose up -d`。中途不要停止后端；万一停了，也不会丢东西：数据库没有变，下次启动会重新开始。
- `xexam.db` 里没用到的空间很多时，同一次启动还会把它还给磁盘（`Gave unused room in the database file back to the disk: …`）。
- 还开着 Xexam 的**每台设备都要重新加载一次**，安装的应用也一样。v3.7 的页面能继续用，但它的没做完的考试只留在自己那里。

### 检查

程序菜单里显示 **Xexam v3.8**。在一台设备上开始一次练习，答一道题，再用同一个账户在另一台设备上打开 **主页**：那里有 **没做完的练习** 卡片，并写着上次是在哪台设备上做的。`docker compose exec backend xexam-backend backup` 输出 `Saved /data/backups/xexam-manual-….db (… MB).`

### 回退到 v3.7

1. `docker compose stop`。
2. **主数据库不用恢复**：v3.7 会原样打开它（[database.md](database.md) 第 6.26 节）。没做完的考试又只在保存着它的浏览器里；重要的请在回退之前做完。
3. **AI 数据库要做一步**，因为 v3.7 的 ai-service 不接受 schema 12。不做的话 AI 不可用，其他照常。两种做法选一种：

   ```bash
   # A. 全部保留：把新加的那一列去掉，再把 schema 编号改回去（需要能上网，以便安装 sqlite 工具）
   docker run --rm -v xexam_ai_data:/data alpine sh -c "apk add --no-cache sqlite && sqlite3 /data/xexam-ai.db 'ALTER TABLE messages DROP COLUMN answer_key; UPDATE meta SET value = 11 WHERE value = 12;' && chown 10001:10001 /data/xexam-ai.db*"

   # B. 或者恢复升级之前的副本（之后写入的 AI 设置、对话、记忆和用量都会丢失）
   docker run --rm -v xexam_ai_data:/data alpine ls -l /data/backups
   docker run --rm -v xexam_ai_data:/data alpine sh -c 'rm -f /data/xexam-ai.db-wal /data/xexam-ai.db-shm && cp /data/backups/xexam-ai-schema11-20261111-140501.db /data/xexam-ai.db'
   ```

4. 把三个镜像的 `:latest` 改成 `:v3.7`，再运行 `docker compose up -d`。

想让主数据库完全回到升级前的状态，就恢复 `backups/xexam-schema14-<日期时间>.db`（[database.md](database.md) 第 5 节）；之后写入的一切都会丢失。以后再升级到 v3.8 就是一次普通的升级。要回退到更早的版本，接着看下一节。

## v3.6 → v3.7

### 有什么变化

- **图片**：题目和解析可以带图片，图片来自 Excel 工作簿。在你导入带图片的工作簿之前，题库看起来和以前一样（见 [usage.md](usage.md) 第 12.6 节）。
- **主库**从 schema 13 升到 schema 14：只多一张表 `bank_figures`，现有的行都不变。升级前会先写一份备份副本 `/data/backups/xexam-schema13-<日期-时间>.db`。**AI 库**仍是 schema 11。
- **上传的 Excel 最大 80 MB**（以前是 20 MB）。AI 导入的上限不变。
- **内存**：只有大的工作簿才需要更多内存。上传并读取一份约 80 MB 的文件时，三个容器一共约需要 250 MB，两份同时进行约 560 MB（估计值）。建议服务器有 2 GB 内存，最少 1 GB。
- **磁盘**：数据库会增大，增大的量就是图片的大小（一张简单的示意图约 35 KB），每份备份副本也一样。
- **调用 API 的脚本**照常工作。带图片的题多一个键 `figures`（[api.md](api.md)）。

### 升级之前

- 留出大约和数据库一样大的可用磁盘空间，给备份副本用。
- **如果你自己在 Xexam 前面放了反向代理**，请把它的请求体上限提高到 80 MB，至少对 `/api/upload` 提高；否则大的工作簿会被它以 413 拒绝。Nginx 里是 `client_max_body_size 80m;`。Xexam 自带的 Nginx 不用你改；Cloudflare Tunnel 的上限（Free 和 Pro 套餐是 100 MB）也够用。

### 升级

先 `docker compose pull`，再 `docker compose up -d`；三个镜像要一起升级。`docker-compose.yml`、`.env` 和数据卷都原样不动。后端日志会写 `Upgraded the database to schema 14. A copy of the previous version was saved first: /data/backups/xexam-schema13-….db …`。

### 检查

应用菜单里显示 **Xexam v3.7**。题库管理页面的 Excel 写法说明里有 **图片** 这一部分。导入带图片的工作簿时，预览里会有 **图片** 小标签和张数。

### 回退到 v3.6

把三个镜像的 `:latest` 改成 `:v3.6`，再 `docker compose up -d`。**不需要恢复数据**：v3.6 可以原样打开数据库，题目照常显示，只是没有图片。v3.6 只接受 20 MB 以内的工作簿，用 v3.6 导入过的题库会失去图片；再次升级后把工作簿重新导入一次就行。详见 [database.md](database.md) 第 6.24 节。想回退得更早，请接着看下一节。

## v3.5 → v3.6

### 有什么变化

- **数据库**保持 schema 13（主库）和 schema 11（AI 库）。没有迁移，所以不写备份副本。
- **普通用户的自由模式**：管理员可以在 **AI 设置** → **AI+ 用户** 里给每个用户单独开启。升级后所有普通用户都是关闭的；原来开着的管理员保持开启。
- **自由模式的 AI 对话不再限次数**：不受每用户请求上限和全站每日 token 预算的限制，管理员也一样。它使用你的 API 额度；如果你为了限制管理员而取消勾选了 **管理员不受 AI 请求次数限制**，他们在自由模式下的对话现在也不受上限限制。
- **调用 API 的脚本**照常工作。`POST /api/ai/admin/free` 接受任何账户（409 `ai.freeAdminOnly` 没有了），每个用户行都有 `freeMode`，状态里的 `calls` 可能带有 `chatExempt`（[api.md](api.md)）。

### 升级

先 `docker compose pull`，再 `docker compose up -d`；三个镜像要一起升级。`docker-compose.yml`、`.env` 和数据卷都原样不动。

### 检查

应用菜单里显示 **Xexam v3.6**，**AI 设置** → **AI+ 用户** 里每一行都有 **自由模式** 开关。

### 回退到 v3.5

把三个镜像的 `:latest` 改成 `:v3.5`，再 `docker compose up -d`。**不需要恢复数据。** 普通用户就不再处于自由模式（v3.5 会忽略这个值），用 v3.6 进行的自由模式对话会在按功能的用量里显示在 **AI 导入题库** 下；再次升级后两者都会恢复正常。想回退得更早，请接着看下一节。

## v3.1 → v3.5

从 v3.1.1、v3.2、v3.3 和 v3.4 升级的步骤相同（它们都没有改 schema，所以没有单独的一节）。

### 有什么变化

- **数据库**保持 schema 13（主库）和 schema 11（AI 库）。没有迁移，所以不写备份副本。缺少 v3.1 之后新增索引的数据库，会在第一次启动时补上（schema 不变）。
- **`docker-compose.yml`**：v3.4 及以前的 compose 文件没有把 `XEXAM_PUSH_SUBJECT` 和 `XEXAM_PUSH_VAPID_KEY` 传给后端，所以写在 `.env` 里的值不起作用。新的文件会传。如果这两个变量你都没用，旧文件照样能用，什么都不变。
- 前端镜像里的 **Nginx** 现在是 1.30（以前是 1.27）。配置不变；只有把镜像里的 Nginx 配置换成了自己的，才需要用 `nginx -t` 检查一下。
- **`cloudflared`**（只有用 `tunnel` 这个 profile 时）：新的 compose 文件写的是 2026.12.2 版。它只用 TLS 1.3 连接 Cloudflare，所以会检查或限制 TLS 的防火墙必须放行。
- **带 Windows 换行的 Excel 文件**：有些程序保存的文件，在 v3.4 及以前会让题目里出现 `_x000D_` 这样的文字。现在导入时会把它读成换行。已经在数据库里的题目保持原样；想清理，就用 **更新已有题库** 重新导入那份工作簿。英文题目（A 列）里带有它的题，旧的会下架，干净的作为新题加入，所以它们的统计会重新开始；其他的题会直接改正。
- **调用 API 的脚本**照常工作；`POST /api/users/update`、`POST /api/banks/delete` 和 `POST /api/banks/sheets/delete` 多了可选的新字段（[api.md](api.md)）。有一个返回值的含义变了：`GET /api/dashboard` 的 `wrongTop.items` 现在只有最近练习的那个题库里还在错题本中的题；练习过的所有题库的列表在新的 `wrongTop.banks` 里。

### 升级

先 `docker compose pull`，再 `docker compose up -d`；三个镜像要一起升级。数据卷原样不动。

只有设置了这两个推送变量之一时：先下载新的 [`docker-compose.yml`](../../docker/docker-compose.yml)（自己改过的地方要重新改上），或者在你的文件里加上这两行，不写值：

```yaml
      # backend → environment:
      XEXAM_PUSH_SUBJECT:
      XEXAM_PUSH_VAPID_KEY:
```

改了 `XEXAM_PUSH_VAPID_KEY` 就是换了密钥：每台设备会在下一次打开应用时重新订阅。使用 `cloudflared` 时，请换上新的文件（或者改它的 `image:` 那一行），并在两条命令里都加上 `--profile tunnel`。

### 检查

应用菜单里显示 **Xexam v3.5**。如果设置了 `XEXAM_PUSH_VAPID_KEY`，`docker compose logs backend` 里会有 `push: VAPID key … (from the environment)`；用 `docker compose exec backend printenv XEXAM_PUSH_SUBJECT` 可以查看联系地址（密钥本身是机密，不要显示在屏幕上）。开启通知后，在 **设置** → **通知** 里点 **发送测试**，一分钟内会收到通知。

### 回退到 v3.4 或更早

把三个镜像的 `:latest` 改成升级前的版本（例如 `:v3.4`），再 `docker compose up -d`。**不需要恢复数据**：从 v3.1 起的每个版本都能打开同样的文件。新的 `docker-compose.yml` 可以留着，那些版本也会读取这两个变量。想回退得更早，请接着看下面的“回退到 v3.0”。

## v3.0 → v3.1

### 有什么变化

- **主数据库**在 v3.1 后端第一次启动时，一次性地从 schema 12 升到 **schema 13**，先写备份 `backups/xexam-schema12-<日期-时间>.db`（只有文件里有数据时才写；从更旧的 schema 升级会直接升到 13，只留那个更旧 schema 的一份备份）。这一步只做添加：表 `bank_categories`、`devices`、`push_subscriptions`、`saved_sessions`、`push_outbox`，列 `banks.category_id`、`banks.sort`、`sessions.device_id`，五个索引；并删除一个没有人用的索引（`idx_questions_sheet`）。不改动任何一行。请留出和数据库差不多大的磁盘空间给备份。详情见 [database.md](database.md) 第 6.21 节。
- **AI 数据库**保持 **schema 11**，什么都不变。两个服务之间的心跳没有变，所以 v3.0 的后端配 v3.1 的 ai-service，或者反过来，都还能工作（只是没有通知；见 [architecture.md](architecture.md) 第 5 节）。
- **通知**需要三样东西：新的 xexam-ai-service（由它投递）、Xexam 的 `https` 地址（Cloudflare Tunnel 或 `localhost`；在普通局域网地址上按钮是灰的并说明原因），以及每个用户在每台设备上开启一次。服务器在第一次启动时在 `xexam.db` 旁边的 `push-vapid.key` 里创建 VAPID 密钥；它不在数据库里，也不在备份里，所以**复制整个数据卷会带上它**，只恢复 `xexam.db` 则不会（设备之后会重新订阅）。两个可选变量：`XEXAM_PUSH_SUBJECT` 和 `XEXAM_PUSH_VAPID_KEY`（见 [deployment.md](deployment.md) 第 3 节）。第一次启动的版本推送不会送到任何人（还没有设备订阅）；第一条有用的是 v3.1 → 下一个版本。
- **设备**：每个已有的会话在它的浏览器下一次请求时关联到一台设备（应用在启动时自己完成这件事），在那之前设备列表里看不到它。不会有人被退出登录。
- **网络**：ai-service 现在还会连接推送服务（`fcm.googleapis.com`、`updates.push.services.mozilla.com`、`web.push.apple.com`、`*.push.apple.com`、`*.notify.windows.com`）。如果你限制了它的出站流量，请放行这些地址；不放行时，通知只会在队列里等到有效期结束后过期，别的不受影响。
- **Nginx**：前端镜像会为 `/sw.js` 和 `/manifest.webmanifest` 单独设置响应头。如果你把镜像里的 Nginx 配置换成了自己的，请加上这两个 `location` 块（见 [deployment.md](deployment.md) 第 4 节）。在 Cloudflare Access 后面，请测试安装图标；如果没有出现，给静态路径加一个 Access 绕过规则（绝不要对 `/api/` 加）。
- **调用 API 的脚本**：`GET /api/banks` 多了 `categories`，每个题库多了 `categoryId` 和 `sort`；`GET /api/auth/state` 多了 `categories`；`GET /api/users` 的每一行多了 `devices`；`GET` / `POST /api/settings` 多了键 `push` 和 `tz`；新增 13 条路由。见 [api.md](api.md) 第 7 节的“v3.1 的变化”。

### 升级

`docker compose pull`，再 `docker compose up -d`。数据卷保持不变。后端日志会写 `Upgraded the database to schema 13. A copy of the previous version was saved first: /data/backups/xexam-schema12-….db …`，同一次启动里还有关于密钥的 `push: …` 几行。

### 检查

应用菜单显示 **Xexam v3.1**。**设置** 里有 **通知**、**安装为应用**（只在手机和平板上）和 **登录设备**（本设备排第一）；**个人资料** 里有 **时区**；管理员的 **题库** 页有 **分类管理**；**用户管理** 的每一行都有设备图标。在手机上，主页会出现一次设置引导。开启通知后点 **发送测试**，一分钟内会收到一条通知（如果没有收到，说明 xexam-ai-service 容器没有运行，或者连不上推送服务：请看 `docker compose logs ai-service`）。

### 回退到 v3.0

把三个镜像的 `:latest` 改成 `:v3.0`，再 `docker compose up -d`。**不需要恢复数据**：v3.0 的后端可以原样打开 schema 13 的文件（它把更新的 schema 当作当前版本，忽略新表和新列，它创建的会话没有设备）。它新建的题库是未分类的；设置键 `push` 和 `tz` 会被忽略。之后唯一会失败的是**删除在 `devices`、`push_subscriptions` 或 `saved_sessions` 里有行的用户**（FOREIGN KEY constraint failed；事务会回滚，什么都不会丢）。先执行一次下面这段，再删除一次（停掉后端，或者在后端运行时用 `sqlite3` 执行）：

```sql
DELETE FROM push_outbox; DELETE FROM push_subscriptions; DELETE FROM saved_sessions;
UPDATE sessions SET device_id = NULL; DELETE FROM devices;
```

如果想回到升级之前的确切状态，停掉后端并恢复 `backups/xexam-schema12-<日期-时间>.db`（之后写入的一切都会丢失）。再次升到 v3.1 只是一次普通的打开：文件已经是 schema 13，设备在下一次请求时重新登记，手机在下一次打开应用时重新订阅。`push-vapid.key` 留在数据卷里，v3.0 会忽略它。

## v2.9 → v3.0

### 有什么变化

- **数据和服务器都没有变化。** 两个数据库都不变（主库仍是 schema 12，AI 库仍是 schema 11），没有新变量，`docker-compose.yml` 和 Nginx 配置也不用改。
- **练习对错特效**：答对撒彩纸，答错划两道爪痕；设置里多了一个每个用户各自的开关 **对错特效**（默认开启），存在原有的设置表里。

### 升级

`docker compose pull`，再 `docker compose up -d`。数据卷保持不变。

### 检查

应用菜单显示 **Xexam v3.0**。设置里在自动跳题开关旁边有 **对错特效**；练习里答对后点 **核对答案** 会撒出彩纸。

### 回退到 v2.9

把三个镜像的 `:latest` 改成 `:v2.9`，再 `docker compose up -d`。不需要恢复数据：多出来的那一行设置留在表里，不会被使用。

## v2.8 → v2.9

### 有什么变化

- **数据和服务器都不变。** 两个数据库都没有变化（主库仍是 schema 12，AI 库仍是 schema 11），没有新变量，`docker-compose.yml` 和 Nginx 配置都不用改。
- **深色主题**：批改后的选项改用主题本身的绿色和橙色（和 AI 设置里的状态图标一样），不再是 v2.8 的橄榄色和红褐色；浅色主题不变。
- **自己构建 Xexam 的人**：每次推送到 `dev` 时，GitHub Actions 会跑全量手机走查；推送或手动运行 `main` 时，只有同一个提交在 `dev` 上的运行已经通过才会发布（见开发指南的 CI 一节）。只拉取镜像的服务器不受影响。

### 升级

`docker compose pull`，然后 `docker compose up -d`。数据卷保持不变。

### 检查

程序菜单显示 **Xexam v2.9**。深色主题里，正确答案是带绿色线条的绿色卡片，和 AI 设置里的状态图标一样。

### 回退到 v2.8

把三个镜像的 `:latest` 改成 `:v2.8`，再运行 `docker compose up -d`。不需要恢复数据：数据没有任何变化。

## v2.7 → v2.8

### 变了什么

- **数据和服务器都没有变化。** 两个数据库都不变（主库仍是 schema 12，AI 库仍是 schema 11），没有新变量，`docker-compose.yml` 和 Nginx 配置也都不用改。
- **深色主题**：批改后的选项是带色调的卡片（正确：橄榄色配绿线；错误：红褐色配橙红线），不再是实心色块；浅色主题不变。
- **用户管理**：用户的题库权限从学习记录书本图标右边的数据库图标打开，不再是用户详情下面的那一行。
- **考试中途题库被删除**：同一份结果再次提交时，会返回同样的“未计入”题目列表，说明不会丢失。
- **登录锁定**：已复查，行为没有变化。
- **测试和文档**：两个时而失败的测试现在是确定的，API 参考、数据库图和架构页面已更新。

### 升级

`docker compose pull`，然后 `docker compose up -d`。数据卷保持原样。

### 检查

应用菜单显示 **Xexam v2.8**。用户管理里每一行在学习记录书本图标的右边有一个数据库图标（管理员的是灰色）。

### 回退到 v2.7

把三个镜像的 `:latest` 改成 `:v2.7`，然后运行 `docker compose up -d`。不需要恢复数据：数据没有任何变化。

## v2.6 → v2.7

### 变了什么

- **数据和服务器都没有变化。** 两个数据库都不变（主库仍是 schema 12，AI 库仍是 schema 11），没有新变量，`docker-compose.yml` 和 Nginx 配置也都不用改。
- **管理员多了两个只读路由**：`GET /api/users/records?user=` 和 `GET /api/users/record?user=&id=`（在用户管理里查看任何用户的学习记录）。每次查看都会记入活动记录，名称是 `users.viewRecords`。调用 API 的脚本不受影响。
- **AI 学习评估会被检查并重试**：ai-service 一次要整段回答，清理后检查，不合格就重新要，一共最多 3 次调用；重试不计入每用户的 AI 上限，但会显示在 AI 用量里。新的错误码 `ai.assess.unusable` 用于 3 次调用都没有得到可用文字的请求。
- **旧的乱码胶囊被隐藏**：已保存的评估文字如果通不过今天的检查，就不会显示在主页上，也不占用当天的次数，用户可以重新写一份。
- **思考空间**：带思考强度的调用，向服务商要的是 **每条回答最多 Token 数** 加上思考的空间（最多 32 768）；不用设置什么。
- **界面**：手机上的答题卡是左边的抽屉，学习记录和用户管理有了带页码的分页，深色主题变成全黑。

### 升级

`docker compose pull`，然后 `docker compose up -d`。数据卷保持原样。

### 检查

应用菜单显示 **Xexam v2.7**。用户管理里每一行在铅笔左边有一个书本图标；在手机上，考试或练习页面的左上角有答题卡按钮。

### 回退到 v2.6

把三个镜像的 `:latest` 改成 `:v2.6`，然后运行 `docker compose up -d`。不需要恢复数据：数据没有任何变化。

## v2.5 → v2.6

### 变了什么

- **主数据库** 在 v2.6 后端第一次启动时，先写副本 `backups/xexam-schema11-<日期时间>.db`，再从 schema 11 升到 **schema 12**，只做一次。这一步增加一个可为空的列 `users.display_name`（别人看到的用户名）和唯一索引 `idx_users_display_name`；不改任何一行，也不改任何登录名。请留出大约和数据库一样大的磁盘空间给副本。详见 [database.md](database.md) 第 6.19 节。
- **AI 数据库** 仍是 **schema 11**。每次启动时，ai-service 不写副本，直接加上表 `assess_latest`（每个用户最新的学习评估）、列 `usage.assess`、限额 `assess_per_day`（3）和 `assess_admins_exempt`（开），以及模型槽位 `assess`，它一开始沿用总结槽位的模型和思考强度（[database.md](database.md) 第 8.2k 节）。AI 学习评估现在是独立的功能，升级后对所有人都是开的；每个用户每天最多 3 次成功的评估，管理员不受限制。
- **每个已有用户在下次登录时都要设置用户名**（一个输入框；要换新密码时和新密码一起设置）。设好之前，这个账户什么别的都做不了。升级前请告诉你的用户。安装 Xexam 的管理员也要设置。
- **用邮箱登录。** 登录页只接受邮箱地址，外加默认的管理员 `admin`。如果你的账户用普通名字作登录名（不是邮箱地址），请在用户登录之前，在 **用户管理** → **编辑** 里给每个账户一个邮箱登录名；在那之前，这样的用户只能通过 API（服务器仍接受任何登录名）或通过 `admin` 处理。在 **编辑** 里，没改过的旧登录名可以保留；新的或改过的登录名必须像一个邮箱地址。登录名不能再和别的账户的用户名相同。
- **题目默认语言是英语。** 从没选过题目语言的用户（没有保存这项设置）现在从英语开始，不再是日语；已保存的选择保持不变。每个用户都可以在 **设置** → **题目默认语言** 里设置。
- **手写模式默认开启**，所以每个浏览器在第一次访问时会加载一次字体（约 1.1 MB）。用户可以用 **Aa** 按钮或在 **设置** → **文字** 里关掉它。
- **Nginx**：前端镜像的配置在 `map $ai_deny $ai_forbidden_body` 里多了一个响应体（`name`、`请先设置用户名。`、代码 `auth.name`）。如果你用自己的配置替换了镜像里的 Nginx 配置，请加上这一行；否则没有用户名的用户在 AI 路由上会得到通用的响应体。路由 `GET /api/ai/assess/saved` 没有了（由 `GET /api/ai/assess/latest` 取代）；这一点不需要改 Nginx。
- **调用 API 的脚本**：`GET /api/dashboard` 返回 `wrongTop`，不再返回 `popular`；登录的错误提示改成了 邮箱（`邮箱或密码不对。`、`这个邮箱已经有人用了。`）；没有用户名的会话在调用 `POST /api/auth/name` 之前都得到 403 `请先设置用户名。`。见 [api.md](api.md) 第 7 节的「v2.6 的变化」。

### 升级

先 `docker compose pull`，再 `docker compose up -d`。数据卷保持不变。后端日志里写着 `Upgraded the database to schema 12. A copy of the previous version was saved first: /data/backups/xexam-schema11-….db …`。

### 检查

程序菜单显示 **Xexam v2.6**。登录：会请你设置用户名，然后主页显示学习排行和 **最常错的题**，菜单底部的用户那一行打开 **个人资料**。

### 回退到 v2.5

把三个镜像的 `:latest` 改成 `:v2.5`，再运行 `docker compose up -d`。**不需要恢复数据**：v2.5 能直接打开 schema 12 的主库（它把更新的 schema 当作当前版本，从不读 `users.display_name`），AI 库仍是 schema 11（v2.5 忽略新的表、列和槽位）。用户名会保存着，留给以后的 v2.6；这期间在 v2.5 下新建的账户到时候会被要求设置。回退之前，如果你在 AI 设置里关掉了 **AI 学习评估** 功能，请先把它重新打开（[database.md](database.md) 第 8.2k 节）。想回到升级前的确切状态，请停掉后端，按 [database.md](database.md) 第 5 节恢复 `backups/xexam-schema11-<日期时间>.db`；之后写入的所有内容都会丢失。

## v2.4 → v2.5

### 变了什么

- **数据和服务器都没有变化。** 两个数据库都不变（主库仍是 schema 11，AI 库仍是 schema 11），没有新变量，`docker-compose.yml` 也不用改。新增的路由要么只读，要么沿用现有的 AI 表：`GET /api/dashboard`、`POST /internal/ai/assess`、`POST /api/ai/assess/ask` 和 `GET /api/ai/assess/saved`。AI 学习评估保存为引用 `assess@<日期>` 的 `summary` 对话，v2.4 会把它当成普通的总结对话显示。
- **你会注意到的变化**（[usage.md](usage.md) 的 2.1 节和第 3 节）：主页变成仪表盘，有问候、页面入口、学习排行、最常练的题，以及给 AI+ 用户的 AI 学习状态评估；原来的主页（题库、工作表、**开始考试**、**开始练习**）是 **考试&练习** 页面，在菜单里排第二，地址 `#/study`。`#/` 的书签现在打开仪表盘。
- **Nginx**：前端镜像里的配置也会不缓冲地转发 `/api/ai/assess/ask`。如果你用自己的 Nginx 配置替换了镜像里的那份，请把 `assess/ask` 加进流式转发的 AI 路由（那条列出 `send`、`retry`、`regenerate`、`edit`、`study/ask` 和 `summary/ask` 的正则）。

### 升级

`docker compose pull`，然后 `docker compose up -d`。数据卷保持原样。

### 检查

应用菜单显示 **Xexam v2.5**，前两项是 **主页** 和 **考试&练习**，主页上有学习排行。

### 回退到 v2.4

把三个镜像的 `:latest` 改成 `:v2.4`，然后运行 `docker compose up -d`。不需要恢复数据：数据没有任何变化，保存下来的评估对话会显示成普通的总结对话。

## v2.3 → v2.3.1

### 有什么变化

- **只是名字。** AI 服务的容器现在叫 `xexam-ai-service`（原来是 `ai-service`），与 `xexam-backend`、`xexam-frontend` 一致。Compose 服务名仍是 `ai-service`，所以 `docker compose logs ai-service`、`docker compose exec ai-service …`、`http://ai-service:8766` 和 `XEXAM_AI_UPSTREAM` 都不变。两个数据库都不变，没有新变量，除了新文件里的 `container_name`，`docker-compose.yml` 也不用改。
- **脚本**：凡是按容器名调用 `docker logs ai-service`、`docker restart ai-service` 或 `docker exec ai-service …` 的，现在都要改成 `xexam-ai-service`。

### 升级

`docker compose pull`，然后 `docker compose up -d`。Compose 会把旧的 `ai-service` 容器换成新名字的容器；数据卷保持不变。

### 检查

应用菜单显示 **Xexam v2.3.1**，`docker compose ps` 列出 `xexam-frontend`、`xexam-backend` 和 `xexam-ai-service`，都是 `healthy`。

### 回退到 v2.3

把三个镜像的 `:latest` 改成 `:v2.3`（如果改过 compose 文件里的容器名，也改回 `ai-service`），再 `docker compose up -d`。不需要还原：数据没有任何变化。

## v2.2 → v2.3

### 有什么变化

- **数据和服务器都没有变化。** 两个数据库都不变（主数据库仍是 schema 11，AI 数据库也仍是 schema 11），没有新变量，`docker-compose.yml` 也不变。
- **你会注意到的行为**（[usage.md](usage.md) 第 16 节）：AI 对话每次进入都是新对话，用侧边栏（手机上是抽屉）代替了对话和记忆两个标签页；平板和电脑的顶栏又显示标志图标。

### 升级

`docker compose pull`，然后 `docker compose up -d`。不需要做别的事。

### 检查

应用菜单显示 **Xexam v2.3**。打开 AI 对话：它从一个空的新对话开始。

### 回退到 v2.2

把三个镜像的 `:latest` 改成 `:v2.2`，再 `docker compose up -d`。不需要还原：数据没有任何变化。

## v2.1 → v2.2

### 有什么变化

- **AI 数据库**仍是 schema 11。新 ai-service 第一次启动时，仍是 v2.1 默认值（每分钟 13 次请求 / 240 000 tokens）的匀速发送设置，会先做备份副本 `backups/xexam-ai-schema11-<日期时间>.db`，再一次性改成 13 / 230 000；`meta` 标记 `pace_default_230k` 记录这一步。你自己填的数值保留。详见 [database.md](database.md) 的 8.2i 节。
- **主数据库**不变。
- **你会注意到的行为**（[usage.md](usage.md) 第 17.9 节）：每个思考强度下拉框的第一项是 **默认**（不发送强度参数），从没动过的行也是默认，所以不再发送模型的默认强度；AI 对话有单独的强度按钮；手机顶栏用人形图标和提示代替账户名；答题页有主题按钮。

### 升级

`docker compose pull`，然后 `docker compose up -d`。如果你以前复制过 compose 文件，新文件里会在 `.env` 写明 `XEXAM_BACKEND_PORT` 和 `XEXAM_AI_PORT`；保持默认就什么都不用改。

### 检查

ai-service 的日志会说明它改了匀速发送的默认值（只在数值仍是旧默认值时）。**AI 安全 → 服务器** 显示每分钟 13 次请求和 230 000 tokens，除非你设置了自己的数值。

### 回退到 v2.1

把三个镜像的 `:latest` 改成 `:v2.1`，再 `docker compose up -d`。不需要还原：schema 相同，匀速发送的数值保持不变。

## v2.0 → v2.1

### 有什么变化

- **AI 数据库**在新 ai-service 第一次启动时，先写备份副本 `backups/xexam-ai-schema10-<日期时间>.db`，再从 schema 10 升到 **schema 11**，只升一次。新增 `connections.effort_family`（对每个已有连接推断填写；请在连接表单里核对）和 `chats.pick_effort`，并清除与所属连接家族不符的已存槽位强度。详情：[database.md](database.md) 的 8.2h 节。
- **主数据库**不变。
- **你会注意到的行为**（[usage.md](usage.md) 的 17.9 节）：思考强度按连接设置，每次调用都发送强度（不选就是模型默认）；**默认** 按钮没有了；AI+ 关闭时模型行变灰；AI Chat 多了 **强度** 一步；顶栏多了明暗按钮。

### 升级

`docker compose pull`，然后 `docker compose up -d`。compose 不用改。之后打开 **AI 设置 → 连接与模型**，核对每个连接的 **思考强度参数**。

### 检查

ai-service 的日志会写明数据库已升到 schema 11，并为每个连接打印一行（id 和家族）。**AI 设置** 里每个连接卡片都显示家族。

### 回退到 v2.0

停止服务，把 `backups/xexam-ai-schema10-<日期时间>.db` 恢复到 AI 卷（见 [database.md](database.md) 的 8.4 节），把三个镜像的 `:latest` 改成 `:v2.0`，再运行 `docker compose up -d`。升级之后写入的设置、对话和用量会丢失。主数据库不用恢复。

## v1.9 → v2.0

v2.0 是一次数据库整理：Xexam 的外观和行为都不变。

### 有什么变化

- **主数据库**在新后端第一次启动时，先写一份副本 `backups/xexam-schema10-<日期时间>.db`，再从 schema 10 升到 **schema 11**，只升一次。九张表带外键重建，指向不存在对象的行按固定规则删除或脱开（计数并写进日志，副本里有这些行），没用的旧表 `stats` 和 `settings` 被删除，新增三个索引（其中一个是 `users.uid` 上的唯一索引，两个用户标记相同时会跳过并给出警告）。整个步骤是一个事务，遇到任何意外都回滚。详情见 [database.md](database.md) 的 6.17 节。
- **AI 数据库**在新 ai-service 第一次启动时，先写一份副本 `backups/xexam-ai-schema9-<日期时间>.db`，再从 schema 9 升到 **schema 10**，只升一次。旧表 `secrets` 和 `settings`、`limits`、`chats` 里十六个没用的列被删除（日志只写数量，绝不写值）。详情见 [database.md](database.md) 的 8.2g 节。
- **没有别的变化**：没有新设置，API 不变，compose 不变；界面和回答都一样。
- **磁盘和时间**：`xexam_backend_data` 所在的卷请留出约两倍主数据库大小的空闲空间（备份加重建的表），`xexam_ai_data` 所在的卷留出和 AI 数据库差不多的空间。学习记录很多时第一次启动会更久；服务器要等两个升级都完成后才开始监听。

### 升级

1. **备份两个数据卷**（先停止，做法同 [README](../../README/README.zh-CN.md) 的升级一节），并检查剩余磁盘空间。
2. `docker compose pull`，再 `docker compose up -d`。

### 升级后的检查

- `/api/info` 和**关于**页面显示 `2.0`。
- 后端日志里有 `Upgraded the database to schema 11` 和它写的副本；只有清理过东西时才有：`Removed <n> orphaned rows of <relation> (copy in the backup).`、`Detached <n> questions from a missing bank; they are kept in the legacy bank.` 和 `Removed the unused legacy table <stats|settings> (<n> rows, …)`。以 `Warning: <n> user identity stamps are shared by more than one user` 开头的一行表示有重复：见 6.17。
- ai-service 日志里有 `Upgraded the AI database to schema 10` 和 `Removed the unused legacy table secrets (<n> rows) and <k> unused columns (copy in the backup).`
- 如果升级失败，日志写 `cannot open database: the database upgrade stopped (<原因>). Nothing was changed; a copy is kept at <路径>.`（AI 一侧是 `cannot upgrade the AI database`）。文件原封不动，副本保留，下次启动再试（再次失败时写的副本会被删掉，所以只留一份）。

### 回滚到 v1.9

- **主数据库**：不用恢复。v1.9 的后端能原样打开 schema 11 的文件；它重新建出来的空 `stats` 表，之后 v2.0 会再删掉（见 [database.md](database.md) 的 6.18 节）。
- **AI 数据库**：v1.9 的 ai-service 拒绝 schema 10（`written by a newer ai-service`）。停掉整个栈，按 [database.md](database.md) 的 8.4 节把 `backups/xexam-ai-schema9-<日期时间>.db` 恢复到 AI 卷（删掉 `xexam-ai.db-wal` 和 `xexam-ai.db-shm`），把三个镜像改成 `:v1.9`，再 `docker compose up -d`。升级之后写入的设置、对话和用量不在副本里，会丢。
- **比 v1.9 更早**：还要恢复主数据库的副本 `xexam-schema10-<日期时间>.db`，并按你要回到的那个版本的回滚步骤（下面各节）操作。
- 升级前的备份里仍有旧的服务商密钥（AI 副本里的表 `secrets`）：请妥善保管，不需要时删除（见 [security.md](security.md) 第 11 节）。

## v1.8 → v1.9

从 v1.6 和 v1.7 升级的步骤相同：它们的 AI schema 都是 8。

### 有什么变化

- **AI 数据库**在新 ai-service 第一次启动时，从 schema 8 升级到 **schema 9**，只做一次，并先做副本 `backups/xexam-ai-schema8-<日期时间>.db`。这一步添加 `connections.enabled`（所有连接保持**启用**）和 `limits` 里三个匀速发送的列（`pace_on` 1、`pace_rpm` 15、`pace_tpm` 250 000），重建 `model_slots`（`study` 行被复制成 `hint` 和 `explain` 两行：两者都沿用原来的学习模型和思考强度），并把已保存的 Gemma 思考强度改写成请求相同的 Google 系列。详情见 [database.md](database.md) 的 8.2f 节。
- **主数据库**不变。
- **你会注意到的行为**（[usage.md](usage.md) 第 17.10 节）：功能开关改成每行模型一个，对管理员同样生效；AI 出题和 AI 导入的匀速发送默认开启（每分钟 13 次请求、230 000 tokens，按填写原样使用；v2.1 起不再暗留 10% 余量，升到 schema 11 的 AI 数据库会转换已存的值以保持实际速度不变：仍是旧默认值 15 / 250 000 的改成 13 / 230 000，其他值原样保留）；**AI 安全**分成七个子页；**Gemma** 思考按钮没有了；发往 AI 服务商的请求重新带上 `xexam-ai-service/<版本>` 作为 `User-Agent`，除非设成 `XEXAM_AI_USER_AGENT_NAME=none`（v1.8 的行为）。
- **Compose**：单机不需要任何改动。新的变量（`XEXAM_FRONTEND_PEERS`、`XEXAM_INTERNAL_TOKEN_REQUIRED`、`XEXAM_BACKEND_UPSTREAM`、`XEXAM_AI_UPSTREAM`、`XEXAM_NGINX_RESOLVER`）和 `docker-compose.frontend.yml`、`docker-compose.backend.yml`、`docker-compose.ai-service.yml` 只在把服务分到不同机器上运行时才有用。

### 升级

1. **备份两个数据卷**（先停止，做法同 [README](../../README/README.zh-CN.md) 的升级一节）。
2. `docker compose pull`，然后 `docker compose up -d`。

### 升级后的检查

- `/api/info` 和 **关于 Xexam** 页面显示 `1.9`；ai-service 日志里有 `Upgraded the AI database to schema 9` 和它写下的副本。
- **AI 设置** 里每个连接都有开关（已启用），除 **默认** 外每一行模型都有开关；**提示** 和 **解析** 是两行，模型和原来的 **学习** 行相同。

### 回滚到 v1.8

- **主数据库**：不需要恢复。
- **AI 数据库**：v1.8 的 ai-service 不接受 schema 9（`written by a newer ai-service`）。停止整套服务，按 [database.md](database.md) 的 8.4 节把 `backups/xexam-ai-schema8-<日期时间>.db` 恢复到 AI 卷里（删掉 `xexam-ai.db-wal` 和 `xexam-ai.db-shm`），把三个镜像改成 `:v1.8`，运行 `docker compose up -d`。升级之后写入的设置、对话和用量不在副本里，会丢失。

## v1.5 → v1.6

（v1.5 本身只改了 CI，没有单独的一节：升级到它什么都不用做。）

### 有什么变化

- **主数据库**在新后端第一次启动时，先写一份备份副本 `backups/xexam-schema9-<date-time>.db`，然后从 schema 9 升到 **schema 10**，只做一次。这一步只增不改：`users` 增加 `can_download_banks`（默认 0，即关）。所以升级之后只有管理员能下载题库，直到你在**用户管理**的题库对话框里给别的用户勾选 **下载题库**。日志行是 `system.migrate`，`from` 为 9，`to` 为 10。
- **AI 数据库**的 schema 仍是 8：`model_slots` 增加可为 NULL 的列 `effort`（思考强度；空 = 默认，什么都不发送），在 ai-service 启动时自动添加，不需要备份副本。
- 新功能：题库下载（Excel 和 Word）、每个功能的思考强度、结构化的 AI 出题回答、登录所在地的补查，见[更新日志](changelog.md)。
- **Nginx** 现在也把 `X-Geo-*` 传给 ai-service（只来自受信任的代理），所以 ai-service 写进**系统日志**的行也带有 Cloudflare 的所在地（不用设置）。如果你用外部查询 API，升级后第一次切换到它（或再次保存它的设置）时，会给以前没有所在地的记录补查（[usage.md](usage.md) 第 14.2 节）。

### 升级

`docker compose pull`，再 `docker compose up -d`。不需要新的 `docker-compose.yml`，不要用 `down -v`。升级前照常备份两个数据卷（先停止，做法同 [README](../../README.md#upgrading) 的升级一节）。

### 升级后的检查

- `/api/info` 和**关于**页显示 `1.6`；后端日志里有 `Upgraded the database to schema 10`，并附上写出的备份副本。
- **题库管理**里每个题库有 **下载** 按钮；**用户管理**的题库对话框里有 **下载题库** 复选框。
- **AI 设置**里每个模型行都有 **思考强度**，选中的是 **默认**。

### 回退到 v1.5

- **主数据库**：不用恢复。v1.5 的后端能原样打开 schema 10 的文件（新列被忽略）。恢复 `xexam-schema9-<date-time>.db` 是可选的，会丢掉此后写入的内容。
- **AI 数据库**：不用恢复。v1.5 的 ai-service 忽略 `model_slots.effort`；思考强度的选择不再生效。
- v1.6 不会删除迁移前的备份副本；不再需要旧的时请手动删除。

### 测试了什么

- 只使用本地模拟的服务，测试了：带数据的文件和空文件从 schema 9 到 10（一份备份，一行 `system.migrate`，表和新文件相同）、权限（默认关，改角色时保留，管理员总是有，没有时 403，每次请求都从数据库读）、Excel 往返（下载后再导入，题目相同）、Word 文件（结构、语言顺序、正确选项的标记）、每一族的思考强度参数以及 400 / 422 之后去掉参数的重发、结构化输出的退回、`answer` 字段、登录所在地的补查（每个地址查一次、限流后暂停、不覆盖）。
- 发布检查没有覆盖：所有 Word 版本打开文件的效果（文件只用内置样式）、真实互联网上的服务商（只有几次手动调用），以及真机上的手机布局。

## v1.3 → v1.4

**先做升级步骤：卷改名了**（`xexam_data` → `xexam_backend_data`，`xexam_link` → `xexam_ai_auth`）。更新后，在把旧数据复制过去之前，Xexam 会以空数据库启动：

1. `docker compose down`
2. `docker run --rm -v xexam_data:/from:ro -v xexam_backend_data:/to alpine sh -c 'find /to -mindepth 1 -delete && cp -a /from/. /to/'`
3. `docker compose up -d`

Portainer 里用同样的方法，把 `xexam_data` 的内容复制到 `xexam_backend_data`。旧卷 `xexam_data` 和 `xexam_link` 原样保留，直到你手动删除（`docker volume rm`）；`xexam_link` 用不着，会新建一个令牌。

### 有什么变化

- **主数据库**在新后端第一次启动时，先写一份备份副本 `backups/xexam-schema8-<date-time>.db`，然后从 schema 8 升到 **schema 9**，只做一次。这一步只增不改：users 增加 `last_active_ip`、`last_active_country`、`last_active_region`、`last_active_city` 和 `last_active_ua`；不回填任何数据，所以**最后活动 IP / 活动所在地 / 最后活动设备**会在用户再次活动时逐步出现。日志行是 `system.migrate`，`from` 为 8，`to` 为 9。
- **AI 数据库**在新 AI 服务第一次启动时，先在 AI 卷里写一份备份副本 `backups/xexam-ai-schema7-<date-time>.db`，然后从 schema 7 升到 **schema 8**，只做一次。新增空表 `geo_settings`（外部所在地查询）。
- 升级后**所在地来源**是 **Cloudflare 请求头**：在管理员设置并启用外部查询 API 之前，不会查询任何东西，也不会向任何地方发送数据（见 [usage.md](usage.md) 的 14.2 节）。
- **用户管理**多了一组行和**所在地来源**设置；**系统日志**每一行显示 **IP · 所在地 · 设备**。v1.4 的其余内容（AI 对话的模型名规则和默认信任内网代理）见[更新日志](changelog.md)。

### 升级

1. **备份两个数据卷**（先停止，做法同 [README](../../README.md#upgrading) 的升级一节）。
2. 取用新的 `docker-compose.yml`（里面有 `XEXAM_TRUSTED_PROXIES` 的默认值），保留你的 `.env`，然后依次执行 `docker compose pull`、`docker compose down`、复制命令 `docker run --rm -v xexam_data:/from:ro -v xexam_backend_data:/to alpine sh -c 'find /to -mindepth 1 -delete && cp -a /from/. /to/'`（本节开头的步骤；在第一次启动 v1.4 **之前**），最后 `docker compose up -d`。不要用 `down -v`。
3. 可选：没有 Cloudflare 时要显示所在地，见 [deployment.md](deployment.md) 的 3.5 节。

### 升级后的检查

- `/api/info` 和**关于**页显示 `1.4`；日志里有 `Upgraded the database to schema 9`（后端）和 `Upgraded the AI database to schema 8`（ai-service），各自附上写出的备份副本。
- 在**用户管理**里打开登录信息的眼睛：再次活动过的用户显示**最后活动 IP**、**活动所在地**和**最后活动设备**；**所在地来源**是 **Cloudflare 请求头**。

### 回退到 v1.3

- **主数据库**：v1.3 重新使用卷 `xexam_data`，里面还是升级之前的状态（v1.4 期间没有往里写过）；v1.4 期间写入的内容在 `xexam_backend_data` 里（想保留就复制回 `xexam_data`：v1.3 的后端可以原样打开 schema 9 的文件，新列会被忽略）。恢复 `xexam-schema8-<date-time>.db` 是可选的。
- **AI 数据库**：停止整个栈，把 `xexam-ai-schema7-<date-time>.db` 放回作为 AI 数据库（卷 `xexam_ai_data` 里的 `/data/xexam-ai.db`），把三个镜像改成 `:v1.3` 再启动。在 v1.4 期间写入 AI 数据库的内容（对话、用量、外部查询的设置和密钥）会丢失。v1.3 会拒绝 schema 8 的文件，所以不会悄悄损坏。
- v1.4 不会删除迁移前的备份副本；不再需要旧的时请手动删除。

### 测试了什么

- 后端 583 个测试、前端 819 个、AI 服务 1113 个，全部通过，包括：带数据的文件从 schema 8 到 9 和 7 到 9（新旧文件表相同，一份备份，一行 `system.migrate`）、AI 的 schema 1 到 7 到 8（每条路径表相同）、来源规则（Cloudflare 模式忽略查询；外部模式忽略 Cloudflare 的所在地请求头）、眼睛关闭时不查询、**清除记录**清空最后活动各列和记忆、保留地址过滤，以及密钥不出现在应答、日志行和数据库文件里，只使用本地模拟的服务商（成功、超时、HTTP 500、不是 JSON、缺字段、拒绝重定向、过大）。
- 发布检查没有覆盖：真实互联网上的服务商（只有几次用公开示例地址 `8.8.8.8` 的手动**测试**），以及真机上的手机布局。

## v1.2 → v1.3

### 有什么变化

- **主数据库**从 schema 7 升到 **schema 8**，只在新后端第一次启动时进行一次，之前先写副本 `backups/xexam-schema7-<日期-时间>.db`。这一步只增不改：会话多了开始时间、记住标志、地址和设备；用户多了 `last_active_at` 和四个登录信息列；新增表 `activity_log` 和 `system_settings`。每个已有会话都以升级时刻作为开始时间，所以管理员最迟在升级后 7 天退出。
- **AI 数据库**从 schema 6 升到 **schema 7**，只在新 AI 服务第一次启动时进行一次，之前先在 AI 卷里写副本 `backups/xexam-ai-schema6-<日期-时间>.db`。它还给消息加三个可为 NULL 的列，用来保存 AI 对话回答的思考（`reasoning`、`reasoning_ms`、`reasoning_truncated`；旧回答没有值，也不显示思考块）。原来的服务商设置和密钥变成**连接 1**（以你地址的主机名命名；密钥是复制，不是移走），设置里的模型成为**默认**模型，AI+ 的开关状态保持不变，所以每个功能仍然用和以前一样的模型。**AI 提示** 和 **AI 解析** 合并成一项权限（**AI 提示+解析**）：原来只开了其中一项的用户，两项都保留。对话变成树（每条消息指向它前面那条，最后一条消息就是当前显示的分支）。旧的设置列和 `secrets` 表留在文件里不再使用。
- **上限**：**每个文件的导入题数**保持原样，除非原来是旧上限 50，那就变成 100；**记忆长度**（1000 Token）和**每用户记忆数**（50）只有在仍是旧默认值时才变成 200 和 30。你自己改过的值绝不会被调低。新的上限从默认值开始（管理员不受请求次数限制：开；共享：开、180 天；出题最多 8 份；总结 40 条；每日 Token 预算：关）。
- **登录**：会话遵循新规则（见 [security.md](security.md) 的 5.1 节）。空闲超过 24 小时的管理员需要重新登录；用户在持续使用时保持 30 天。升级本身不会让任何人退出。
- **真实访客地址和所在地**：新的 `docker-compose.yml` 让 Nginx 信任自带的 `cloudflared` 容器（默认 `XEXAM_TRUSTED_PROXIES=172.31.254.2`）。用旧的 compose 文件时谁都不信任：一切照常，只是 IP 列显示 Nginx 看到的地址。`cloudflared` 如果跑在宿主机或另一台机器上，见 [deployment.md](deployment.md) 的 3.5 节。**登录 IP 和所在地的眼睛按钮**升级后是隐藏状态。
- **删除的内容**：AI 设置的路由 `POST /api/ai/admin/verify` 和 `POST /api/ai/admin/models`（由连接和模型路由取代）以及旧的设置界面。v1.2 时开着的浏览器标签页在刷新之前会报错。

### 升级

1. **备份两个数据卷**（先停止，做法同 [README](../../README.md#upgrading) 的升级一节）。
2. **拿新的 `docker-compose.yml`**（建议；它增加了 `tunnel` 网络、固定的 `public` 子网、Nginx 变量和 `cloudflared` profile），保留你的 `.env`，然后 `docker compose pull` 和 `docker compose up -d`。不要用 `down -v`。
3. 要使用自带的隧道：在 `.env` 里写 `TUNNEL_TOKEN`，在 Cloudflare 控制台把隧道的公共主机名设成 `http://frontend:8080`，用 `docker compose --profile tunnel up -d` 启动。把别处运行的 `cloudflared` 停掉。
4. 可选，要显示地区和城市：在 Cloudflare 打开 **Add visitor location headers**（Rules > Managed Transforms）；只要国家的话什么都不用做。

### 升级后的检查

- `/api/info` 和**关于**页显示 `1.3`；日志里有 `Upgraded the database to schema 8`（后端）和 `Upgraded the AI database to schema 7`（ai-service），各自附带它写下的副本。
- **AI 设置**显示一个带模型的连接、默认模型和与以前相同的功能；AI 对话里旧对话连同消息都在。
- 用管理员登录：**用户**页有**最后活动**；系统日志的**活动记录**标签里有一条 `system.migrate`。
- 在隧道后面，在**用户**页打开登录信息的眼睛按钮并重新登录：记录里显示你的公网地址，有所在地请求头时还有你的国家；没有隧道时显示连接地址。

### 回退到 v1.2

- **主数据库**：不用恢复。v1.2 后端会照原样打开 schema 8 的文件（新列有默认值，新表被忽略）。恢复 `xexam-schema7-<日期-时间>.db` 是可选的，会丢掉此后写入的内容。
- **AI 数据库**：停止整个服务，把 `xexam-ai-schema6-<日期-时间>.db` 放回去当 AI 数据库（卷 `xexam_ai_data` 里的 `/data/xexam-ai.db`），把三个镜像改成 `:v1.2.1` 再启动。v1.3 期间写进 AI 数据库的内容（对话及其分支、第 2 个及以后的连接、共享回答）会丢失。v1.2 会拒绝 schema 7 的文件，所以不会悄悄损坏；从 schema 7 没有降级办法，因为有分支的对话无法拍平。
- v1.3 不会删除迁移前的副本；不再需要的旧副本请手动删除。

### 测过什么

- 后端 548、前端 784、AI 服务 1044 个测试全部通过，其中包括：带数据的文件从 schema 7 到 8 和 6 到 7（旧文件和新文件的表相同）、schema 8 文件上的 v1.2 式会话、登录信息眼睛按钮（隐藏：不再记录新的内容，已保存的值不返回；开：显示，只来自可信的头；明确清除：用户、会话和活动记录里的全部清空）、Nginx 的真实地址各种组合，以及两个服务之间「密钥不外传」的规则。
- 发布检查没有覆盖：真实的服务商、真实的 Cloudflare 隧道和所在地请求头；新页面的手机布局没有在真机上走查。

## v1.0 → v1.1

### 有什么变化

- **主数据库**在新后端第一次启动时，从 schema 6 升级到 **schema 7**，只升级一次。新增四列：考试的**时间限制**（`attempts.time_limit`，不限时的考试和练习为 NULL）、考试的结束方式（`attempts.ended`：手动交卷还是倒计时结束），以及 AI 生成题库的两个 JSON 字段（`banks.ai_job`、`banks.ai_meta`）。v1.1 之前保存的记录保持原样，仍按 v1.0 的方式计分。
- **AI 数据库**在新 AI 服务第一次启动时，从 schema 4 升级到 **schema 6**（先做 schema 5 的步骤，再做 schema 6 的步骤），只升级一次。新增生成与导入任务的记录、生成或导入计入配额的日期、每个用户的**功能权限**（`users.features_off`，默认六项全部允许），以及新的上限：**每次生成任务最多调用 AI 15 次**、**每次导入任务最多调用 AI 25 次**、**导入文件最大 20 MB**、**导入最多 50 道题**。AI 对话、记忆、密钥、设置和用量记录都保留。
- **功能**：升级后，有 AI+ 功能的用户可以使用全部六项功能（对话、提示、解析、总结、AI 生成题库、AI 导入文件），但仍受其他规则约束（暂停、请求次数限制、每日生成配额）。如需为某个用户关闭某项功能，请在 **AI 设置 › AI+ 用户** 中设置。
- **回答长度**：AI 生成和导入每次调用的默认长度改为 **20000 个 Token**。回答长度（默认 3000 个 Token）和记忆长度（默认 1000 个 Token）也改为 Token 数。仍为旧默认值的改为新默认值，其他已设置的值乘以 1.5。
- **考试**：每次考试都会记录是手动交卷还是倒计时结束。没有作答的题记为 **没有完成的题**，而不是错题。此规则适用于所有考试，不论是否限时。练习不变。
- **题库**：题库管理页新增复选框、**删除所选** 和 **AI 生成题目** 工具栏，以及独立的 **AI 导入** 卡片。现有题库不受影响。AI 生成的题库和其他新题库一样共享（`AI_BANKS_AUTO_SHARE`，默认开启）。
- **容量增长**：一个 20 题的 AI 生成题库约 90 KB，每个能看到它的人在题库下载中也会得到同样大小的一份。每天生成 5 次，每年约 170 MB；20 个用户每人每天生成 3 次，每年约 2 GB。v1.1 不限制保留的 AI 题库数量。

### 升级步骤

1. **备份两个数据卷**（先停止，参见 [README](../../README/README.zh-CN.md#升级) 的升级部分）。后端和 AI 服务在修改数据库前，各自会写一份副本，但两个数据卷各留一份副本是最简单的回退方法。
2. **拉取三个镜像并启动**（不要使用 `down -v`）：`docker compose pull`，然后 `docker compose up -d`。compose 文件、数据卷和 `.env` 保持不变。
3. **查看日志**：`docker compose logs backend` 应显示已写入 `backups/xexam-schema6-<YYYYMMDD-HHMMSS>.db` 并升级到 schema 7；`docker compose logs ai-service` 应显示已写入 `backups/xexam-ai-schema4-<YYYYMMDD-HHMMSS>.db` 并把 AI 数据库升级到 schema 6。升级前请确保剩余空间与两个数据库的总大小相当。

### 升级后检查

- `http://localhost:8765/api/info` 显示 `"version": "1.1"`。
- `docker compose ps` 列出三个健康的容器。
- 打开 **AI 设置**（管理员）：标签页为 **AI+ 功能**、**AI+ 用户**、**AI 用量**、**AI 题库**（新增）和 **AI 安全**；生成与导入的调用上限分别显示 15 和 25。
- 打开 **题库管理** 和考试：可以从首页开始限时考试，练习不限时，与以前一样。

### 回退到 v1.0

v1.0 无法打开 schema 7 和 schema 6，因此两个数据库都要回退。停止容器，把 `backups/xexam-schema6-<日期时间>.db` 恢复为主数据库，把 `backups/xexam-ai-schema4-<日期时间>.db` 恢复为 AI 数据库（AI 数据卷中的密钥文件 `secret.key` 不变），然后启动 v1.0 镜像。升级后写入的内容会随副本一起丢失：新的考试、AI 生成和导入的题库、AI 任务及其用量记录。

### 测试内容

v1.1 的升级使用模拟数据测试：`backend/tests/v11_time_limit.rs`（从 schema 6 开始的主数据库）和 `ai-service/tests/v11_store.rs`（从 schema 4 开始的 AI 数据库）。检查是否先写入一份备份副本、旧记录是否保持不变，以及新列和索引是否存在。

---

## v0.9.1 → v1.0

### 会有什么变化

- **AI 数据库** 在新的 ai-service 第一次启动时一次性地从 schema 3 升级到 **schema 4**。它新增三列，保存每个用户的请求上限（每分钟 **5 次**、每小时 **20 次**、每天 **100 次**），再加一列保存 **回答字数**（**1000 个字符**）。你的 AI 对话、记忆、密钥、设置和用量记录都保留。
- **记忆字数**：仍是旧默认值 300 的 **每条记忆最多字数** 上限，在这次升级中变成 200。你自己选的其他值保持不变。如果想要回 300，请在 AI 设置 › AI 安全 里重新设置。
- **每条消息的字数**：**每条消息的字符数** 设置已经取消。用户的一条消息总是限制在 16000 个字符（固定上限）。之前保存的消息不会被截断。
- **回答字数**：回答现在受 **每条回答最多字数** 限制，默认 1000（以前不是设置）。长回答，尤其是基于很多道答错题的 AI 总结，现在可能会在这个上限处停止；需要更长的回答，请在 AI 设置 › AI 安全 里调高。
- **请求上限**：从升级起，用户的每个 AI 请求都计入三个每用户上限，管理员也一样。每天的计数在 AI 服务的时区 0:00 重新开始（它的 `TZ` 设置；例如 `TZ=UTC`）。
- **主数据库不变**（仍是 schema 6）。学习记录、题库和用户都不受影响。
- **外观和行为**：手机布局、替代练习和成绩里 AI 窗口的 AI+ 面板、分开的 **核对答案** 和 **下一题** 按钮、居中的页脚行，以及 AI 设置的四个标签页。它们都不需要设置。

### 升级

1. **备份两个数据卷**（先停止，和 [README](../../README.md#upgrading) 的升级一节一样）。AI 服务在改动数据库之前会写它自己的副本，但两个卷都备份一份，仍然是最简单的退路。
2. **拉取三个镜像并启动**（不要用 `down -v`）：`docker compose pull`，然后 `docker compose up -d`。compose 文件、卷和 `.env` 都保持原样。
3. **查看 AI 服务的日志**：`docker compose logs ai-service` 应该写明它在 AI 卷里写了副本 `backups/xexam-ai-schema3-<YYYYmmdd-HHMMSS>.db`，并把 AI 数据库升级到了 schema 4。备份和 AI 数据库差不多大；升级前请先留出同样大小的可用空间。

### 升级后的检查

- `http://localhost:8765/api/info` 显示正在运行的版本（发布版中为 `"version": "1.0"`）。
- `docker compose ps` 列出三个 `healthy` 的容器。
- 打开 **AI 设置**（管理员）：页面有四个标签页 **AI+ 功能**、**AI+ 用户**、**AI 用量** 和 **AI 安全**；在 **AI 安全** 下，请求上限显示 5、20 和 100，回答字数显示 1000。
- 为你的用户确定上限：默认值是用来防止费用和滥用的保护，不是用量配额。请确认 AI 服务的时区（`TZ`）得到的每天重置时间是你想要的。

### 回退到 v0.9.1

主数据库不需要恢复（v0.9.1 原样打开它的 schema 6 数据库）。AI 数据库需要：v0.9.1 拒绝 schema 4。要回退，请停止容器，把 AI 卷里的副本 `backups/xexam-ai-schema3-<日期-时间>.db` 恢复为 AI 数据库，然后启动 v0.9.1 镜像。升级之后写入的所有 AI 内容都会随之丢失：对话、记忆、保存的回答、用量记录，以及对 AI 设置和上限的修改。同一时间段的学习记录保留。

### 测试过什么

锁定这次升级的测试：AI 服务把 schema 1、2 和 3 都升级到 4，每条路径上的 `sqlite_master` 都相同，先写一份备份副本，保留虚构的数据行和旧的上限值，并且把旧默认值 300 的记忆上限改为 200，只改一次。测试列在 v1.0 的更新日志条目里（`docs/zh-CN/changelog.md`）。

---

## v0.8 → v0.9

### 会有什么变化

v0.9 新增了学习时的 AI 帮助（练习里的 AI 提示和 AI 解析、成绩页上的 AI 解析、一条记录的 AI 总结；见 [usage.md](usage.md) 第 5.1、6.1 和 7.1 节）。它**不需要新的 `docker-compose.yml`**：还是同样的三个镜像，只是标签换成新的，卷和网络都一样，也没有新的设置。

| | v0.8 | v0.9 |
|---|---|---|
| 镜像、容器、卷、网络 | `xexam-frontend`、`xexam-backend`、`xexam-ai-service`；`xexam_data`、`xexam_ai_data`、`xexam_link` | 相同 |
| 主数据库（`xexam.db`） | schema 5 | **schema 6** |
| AI 数据库（`xexam-ai.db`） | schema 2 | **schema 3** |
| Nginx（在前端镜像里） | 流式转发 `send` 和 `retry` | 也流式转发新的 `study/ask` 和 `summary/ask`，并且记录请求的路径时不带查询字符串 |

有两个数据库要迁移，各由自己的服务在自己的第一次启动时迁移，各在自己的备份副本之后：

1. **后端** 把数据库复制到 `/data/backups/xexam-schema5-<YYYYmmdd-HHMMSS>.db`，这是一个普通的 schema 5 数据库，v0.8 能打开它，然后在一个事务里把数据库迁移到 schema v6：`attempts` 表新增两列，`session_key`（练习或考试那一次的 32 位 key）和 `started_at`（它开始的时间，Unix 秒），你已有的每条记录里这两列都是空的（`NULL`）。没有索引，也没有约束，其他都不变：题库、记录、账户、设置和会话都保留，没有人会被退出登录。日志里会写 `Upgraded the database to schema 6. A copy of the previous version was saved first: /data/backups/xexam-schema5-….db (…)`。副本写不出来时，什么都不改变，后端也不启动。从现在起，保存下来的练习或考试会带着它的 key 和开始时间（不发这两样、或发了无效值的浏览器，保存下来的就是空的）。
2. **ai-service** 把它的数据库复制到卷 `xexam_ai_data` 里的 `/data/backups/xexam-ai-schema2-<YYYYMMDD-HHMMSS>.db`，然后在一个事务里通过添加列和索引把它迁移到 schema 3，从不删除任何东西：`chats` 上新增 `kind`（`chat`、`practice`、`exam` 或 `summary`；已有的每个对话都成为 `chat`）、`ref`（这个对话所属的会话 key 或记录）和 `record_id`（记录，只用于显示）；`messages` 上新增 `kind`（`chat`、`hint`、`explain` 或 `summary`；已有的每条消息都成为 `chat`）、`question_id`、`question_no`、`source`、`lang`，以及总结的三个计数 `sample_used`、`sample_usable` 和 `sample_wrong`；`usage` 上新增 `purpose`（`hint`、`explain` 或 `summary`；你已有的每一行里它是空的，统计时把它们当作 AI 对话）；还有三个索引，用来找一个会话的对话、一道题已保存的回答，以及被重启截断的回答。设置、加密的密钥、上限、用户、对话、消息和记忆都保持原样。日志里会写 `Upgraded the AI database to schema 3. A copy of the previous version was saved first: …`。副本写不出来时，ai-service 不启动，也什么都不改变；主程序照常工作，**AI 设置** 会写明 ai-service 没有运行。

关于这些副本要知道的：

- **空闲磁盘空间**：每份副本都是它的数据库的完整副本（SQLite `VACUUM INTO`），所以每个服务在它的卷里需要的空闲空间，约等于它的数据库现在的大小。磁盘满了会让那个服务无法启动，数据库保持不变。
- **它们不会自动删除**（从 v3.5 起有一个例外：再次失败的升级重复写出的那一份），而且它们保存着写下它们时存在的一切，包括你或管理员之后删除的对话和学习记录。不再需要时请自己删除旧副本（`docker run --rm -v xexam_data:/data alpine rm /data/backups/<文件名>`），并且要像数据库一样妥善保管它们（[database.md](database.md)）。
- 已经迁移过的数据库再次打开时，不会写新的副本，也不会写入任何东西。

你还会注意到：

- 有 **AI+ 功能** 的账号：练习里的 AI 按钮和图标、成绩页和记录详情页上的 **AI 解析**、学习记录和主页上的 **AI 总结**，以及 AI 对话里新增的练习、考试和总结的对话。没有这个功能的用户什么新东西都看不到。AI 被暂停或暂时不能用的用户会看到这些控件变灰。什么都不用设置：AI+ 功能、服务商的设置和用户的开关都和以前一样。
- **v0.9 之前生成的记录** 没有会话 key。它们在详情页上第一次做 AI 解析时，会为这条记录开一个自己的对话（usage.md，第 16.1 节）；AI 总结对它们和对任何记录一样可用，除非记录太旧、没有保存逐题详情。
- AI 用量统计新增了 **按功能** 表（AI 对话、AI 提示、AI 解析、AI 总结）。
- **对话上限会把新的对话计算在内**：每次练习、每场考试和每条总结过的记录都是一个对话，一次请求是两条消息，所以一次很长的练习在大约 200 次请求之后就会用完默认的每个对话 400 条消息（usage.md，第 17 节）。

### 升级

```bash
# 1. 备份两个卷（先停止；备份文件里是你的整个数据库，不要提交它们）
docker compose stop
docker run --rm -v xexam_data:/data -v "$PWD:/backup" alpine tar czf /backup/xexam-data-v08.tgz -C /data .
docker run --rm -v xexam_ai_data:/data -v "$PWD:/backup" alpine tar czf /backup/xexam-ai-data-v08.tgz -C /data .

# 2. 拉取三个镜像并启动（不要用 down -v）
docker compose pull
docker compose up -d

# 3. 查看两条升级信息
docker compose ps
docker compose logs backend
docker compose logs ai-service
```

你的 `docker-compose.yml` 和 `.env` 保持不变。**源码构建**：在仓库根目录运行 `git pull && docker compose -f docker/docker-compose.build.yml up -d --build`。想有意留在 v0.8，就让三个镜像都保持 `:v0.8` 标签。

### 升级后的检查

- [ ] `docker compose ps` 列出 `xexam-frontend`、`xexam-backend` 和 `ai-service`，都是 `healthy`。
- [ ] `/api/info` 里的 `version` 是 `0.9`。
- [ ] 后端日志里有 `Upgraded the database to schema 6. A copy of the previous version was saved first: /data/backups/xexam-schema5-…`，并且 `docker run --rm -v xexam_data:/data alpine ls -l /data/backups` 列出了那份副本。
- [ ] ai-service 日志里有 `Upgraded the AI database to schema 3. A copy of the previous version was saved first: …`，并且 `docker run --rm -v xexam_ai_data:/data alpine ls -l /data/backups` 列出了 `xexam-ai-schema2-…`。
- [ ] 你可以像以前一样登录，学习记录能打开，**AI 对话** 仍然列着你的对话。**AI 设置** 写着 **ai-service 已连接（版本 0.9；…）**，AI+ 功能和你离开时一样。
- [ ] 想试试新功能：用有 **AI+ 功能** 的账号登录，开始一次练习，按 **AI 提示**（usage.md，第 5.1 节）。
- [ ] 把容器再重启一次，不会写新的副本，也没有升级的日志行。

### 回退到 v0.8

两个数据库的回退方式不同。

- **主数据库不需要恢复。** v0.8 原样打开 schema 6 的数据库：它忽略那两个新列，v0.8 保存的记录只是 key 和开始时间为空。这一点测试过：v0.8 的后端打开了迁移过的数据库，保存了一条记录，并让 `meta.schema` 仍是 6；v0.9 之后在它上面再次启动，没有写新的副本。
- **AI 数据库确实需要它的副本。** v0.8 的 ai-service 不接受 schema 3 的数据库，并以 `The AI database … has schema 3, written by a newer ai-service; this version (schema 2) cannot open it. Run the newer version, or restore a backup.` 退出，文件保持不变。在恢复它之前，v0.8 没有 AI 运行。恢复副本会**丢失升级之后对 AI 数据库做的每一项改变**：那段时间所有的对话（包括所有练习、考试和总结的对话）、记忆、设置的修改、用量数字和用户的暂停。密钥文件 `secret.key` 不在数据库里，会保留下来，所以恢复后的数据库里的密钥仍然能解开。

```bash
# 1. 停止新版本（不要用 down -v）
docker compose stop

# 2. 找到 AI 的副本（名字里有它原来的 schema：xexam-ai-schema2-…）
docker run --rm -v xexam_ai_data:/data alpine ls -l /data /data/backups

# 3. 把它放回去，作为 xexam-ai.db（用第 2 步看到的文件名）；先删掉残留的 -wal / -shm 文件
docker run --rm -v xexam_ai_data:/data alpine sh -c 'rm -f /data/xexam-ai.db-wal /data/xexam-ai.db-shm && cp /data/backups/xexam-ai-schema2-20261112-140501.db /data/xexam-ai.db'

# 4. 在 docker-compose.yml 里把三个镜像固定在 v0.8（在 Docker Hub 上，不用登录），然后启动：
#      image: docker.io/yuminspace/xexam-frontend:v0.8
#      image: docker.io/yuminspace/xexam-backend:v0.8
#      image: docker.io/yuminspace/xexam-ai-service:v0.8
docker compose up -d
```

源码构建时，请检出那个版本：`git fetch --tags && git checkout v0.8 && docker compose -f docker/docker-compose.build.yml up -d --build`。

如果你宁愿暂时不用 AI，就跳过第 2 和第 3 步：v0.8 的主程序可以单独运行，你把 ai-service 停掉（`docker compose stop ai-service`），免得它不断重启；不要动它的卷。想让主数据库回到升级之前的样子（不是必需的），就像第 1.4 节那样恢复 `/data/backups/xexam-schema5-….db`，这会丢失在主程序里做过的一切。要回退到比 v0.8 更早，就用更早那一节的回退（1.4、2.6……），用当时写的副本；那些副本仍然在 `backups/` 里。

以后要再升级，就把 v0.9 的镜像换回来。仍然是 schema 6 的主数据库不会再次迁移，也不会写新的副本；你恢复成 schema 2 的 AI 数据库会再次迁移，先写一份新的副本。

### 测试过什么

只用合成数据（`backend/tests/v09_ai_study.rs`、`db_golden.rs`、`ai-service/tests/` 和 `tests/integration/`）：

- v0.8 写的 schema 5 数据库迁移到 schema 6，正好写一份 `xexam-schema5-…` 备份（`migrate_check.py`，情形 J）；旧记录的 key 和开始时间是空的；结果的 `sqlite_master` 和新建的数据库一样；再次打开时什么都不写。更早的数据库（schema 3 和 4）一步迁移到 schema 6，写一份以它们原来的 schema 命名的备份。
- schema 1 或 2 的 AI 数据库迁移到 schema 3，写一份 `xexam-ai-schema<N>-…` 副本，最后的 `sqlite_master` 和新建的一样；查找已保存的回答用到了它们的索引（没有临时排序）；旧的用量行按 AI 对话读取；保留期的清理分小批删除，让其他写入者能在批与批之间插进来。
- v0.8 的后端能打开并写入 schema 6 的数据库，v0.8 的 ai-service 拒绝 schema 3 并保持文件不变（上面的回退）。
- 用三个镜像和一个虚构的服务商跑整个栈（`stack_check.py`）：提示和解析及它们保存的回答和 `Regenerate`，泄露答案的提示被隐藏，最多 70 道答错的题的总结，一次一个回答的拒绝和它正在进行的回答，没有 AI+ 功能的用户和被暂停的用户的访问规则，会话和记录的对话，以及任何容器的日志里（包括 Nginx 的访问日志）都没有题目、答案、会话 key 或记录时间。无头浏览器的走查检查了控件、窗口和手机布局。

没有测试过：迁移**你自己的**数据库，以及真正的 AI 服务商（CI 用的是虚构的）。想要确定的话，先在一份副本上试一下升级。

## 1. 从 v0.7.5（或 v0.7）升级到 v0.8

### 1.1 会有什么变化

v0.8 新增了 AI 对话，它在**第三个容器** `ai-service`（镜像 `xexam-ai-service`）里运行，有自己的数据库。这需要**新的 `docker-compose.yml`**：

| | v0.7.5 | v0.8 |
|---|---|---|
| 镜像 | `xexam-frontend`、`xexam-backend` | 同样的两个，再加上 **`xexam-ai-service`** |
| 容器（Compose 服务） | `xexam-frontend`、`xexam-backend`（`frontend`、`backend`） | 同样的两个，再加上 **`ai-service`**（`ai-service`） |
| 卷 | `xexam_data` | `xexam_data`（不变）、**`xexam_ai_data`**（AI 数据库和它的密钥文件）、**`xexam_link`**（只有 `internal.token`，后端和 AI 服务共用的令牌） |
| 网络 | `internal`（不能上网）、`public` | 同样的两个，再加上 **`egress`**，只给 `ai-service` 向外访问互联网；后端仍然不能上网 |

用旧的 compose 文件，v0.8 也能启动，除了 AI 以外一切照常：菜单里没有 AI 对话，**AI 设置** 提示 ai-service 没有运行（还带一条下载新 compose 文件的提示），后端记录 `AI link off: cannot create /link/internal.token (…)`。

后端**第一次启动**时，在接受任何请求之前做这些事：

1. **备份**：把数据库复制到 `/data/backups/xexam-schema4-<YYYYmmdd-HHMMSS>.db`，这是一个普通的 schema 4 数据库，v0.7.5 能打开它。副本写不出来时，什么都不改变，后端也不启动。
2. **迁移到 schema v5**，在一个事务里完成：`users` 表新增两列，`ai_enabled`（**AI+**，所有人都是关闭的）和 `uid`（每个用户一个随机的身份标记）。其他都不变：题库、记录、设置、账户和会话都保留，没有人会被退出登录。日志里会写 `Upgraded the database to schema 5. A copy of the previous version was saved first: /data/backups/xexam-schema4-….db (…)`。
3. **内部令牌**：后端把一个随机令牌写到 `/link/internal.token`（在 `xexam_link` 里），并记录 `AI link: /link/internal.token`。设置了 `XEXAM_INTERNAL_TOKEN` 时，它不写文件，并记录 `AI link: using XEXAM_INTERNAL_TOKEN`。

ai-service 第一次启动时，用默认设置创建它的数据库 `xexam-ai.db`（v0.8 里是 schema 2，v0.9 里是 schema 3），没有设置 `XEXAM_AI_SECRET_KEY` 时还会创建密钥文件 `secret.key`（`Created a new AI key file /data/secret.key`）。然后它马上向后端报告，之后每 25 秒报告一次，所以主服务知道它已连接（超过 60 秒的报告算作没有连接）；后端从不调用它。**AI 是关闭的**，直到管理员在 **AI 设置** 里把它设置好（见 [usage.md](usage.md) 第 17 节）；AI 没有需要迁移的东西。（由 v0.8 的预发布版写入的 AI 数据库，即 schema 1，会在 ai-service 第一次启动时升级，先在 AI 卷里它旁边写一份副本 `backups/xexam-ai-schema1-<YYYYMMDD-HHMMSS>.db`；副本写不出来时，ai-service 不启动，也什么都不改变。来自更晚的预发布版、但缺少 schema 2 的某些列（`users.function_enabled`、`users.free_mode`、`messages.free`、`usage.tokens_cached`）的 schema 2 数据库，每次启动时都会把它们补上，不写副本：这一步只添加缺少的列，从不删除任何一列，所以那种版本留下的旧的 `chats.free` 列只是闲置在那里。）

你还会注意到：

- 菜单里有 **AI 对话** 和 **AI 设置**（AI 对话只在 AI 开启后出现，对管理员和有 **AI+ 功能** 的用户）。**AI 设置** 总是能打开，并显示 ai-service 有没有连接。AI 开启后，管理员能在 **设置** 里找到 **AI 对话模式**（**普通模式** / **自由模式**）。
- **用户管理**：每个用户一个 **AI+ 功能** 开关（只在 ai-service 已连接、而且 AI 设置里的 **AI+ 功能** 已开启时显示；某个用户的 **暂停** 和 **恢复** 在 AI 设置的 **AI+ 用户** 下面）；**更改** 和 **添加用户** 里选择题库的部分更紧凑了（**管理题库**、**全选** 和 **全部不选** 排成一行放在列表上方，**包括以后导入的题库** 是列表的第一项，说明都改成了提示框），**管理题库** 从 **编辑** 移到了这里。
- 页头、浏览器标签页和手机主屏幕上的新图标（以前添加到主屏幕的图标可能还是旧的样子，重新添加一次就好）。

从 v0.7（而不是 v0.7.5）升级时，v0.7.5 的变化也会一起带来（见 [更新日志](changelog.md)）；数据库的步骤相同。

由 **v0.7 的预发布版** 写入的数据库（仍然有 `users.all_banks` 这一列），会在同一次启动时、在同一个事务里、在写完同一份副本（`xexam-schema4-…`）之后被转换：能看到所有题库的用户得到每个已有题库和 **包括以后导入的题库**，其他用户保留他们的题库，在这期间由更早的版本（v0.6 或之前）加进来的用户也会得到所有题库和 **包括以后导入的题库**。这时日志里会写 `Converted the question bank access of a database written by a v0.7 pre-release to the released format and upgraded the database to schema 5. A copy of the previous version was saved first: <path>.`（见 [database.md](database.md) 第 6.5 节）。

### 1.2 升级

```bash
# 1. 备份卷（先停止；备份文件里是你的整个数据库，不要提交它）
docker compose stop
docker run --rm -v xexam_data:/data -v "$PWD:/backup" alpine tar czf /backup/xexam-data-v075.tgz -C /data .

# 2. 换上新的 docker-compose.yml（你的 .env 保持不变；如果你自己改过 docker-compose.yml，请把那些改动搬过去）
curl -fLO https://raw.githubusercontent.com/Yumin-Space/xexam/main/docker/docker-compose.yml

# 3. 拉取三个镜像并启动（不要用 down -v）
docker compose pull
docker compose up -d

# 4. 查看升级信息和 AI 服务的启动
docker compose ps
docker compose logs backend
docker compose logs ai-service
```

- **可选，在第 3 步之前**：要让 AI 加密密钥和 AI 卷分开存放，现在就把 `XEXAM_AI_SECRET_KEY=<openssl rand -base64 32 的输出>` 写进 `docker/.env`。以后再设置也可以，但那样的话，在那之前保存的 AI 密钥就无法再解密，必须重新输入。`XEXAM_INTERNAL_TOKEN` 也是可选的；不设置时，后端会创建令牌（见 [deployment.md](deployment.md) 第 3 节）。
- **没有 `/etc/localtime` 的宿主机**：新的 compose 文件也把它挂载进 AI 服务；请在两个服务里都删掉那六行，并在 `docker/.env` 里设置 `TZ`。
- **AI 服务不能上网**（宿主机在严格的防火墙后面）：Xexam 照常可用；只是 AI 设置里的测试会以「连不上 AI 服务商」失败，直到 AI 服务能连到服务商为止（或者把它指向你网络里的服务商）。
- **源码构建**：在仓库根目录运行 `git pull && docker compose -f docker/docker-compose.build.yml up -d --build`；它把 `ai-service/Dockerfile` 构建成第三个镜像 `xexam-ai-service:local`。
- **从 v0.8 的预发布版升级**（compose 文件里 AI 服务还叫 `ai`）：用新文件运行 `docker compose up -d --remove-orphans`，会删掉旧的容器；卷 `xexam_ai_data` 和 `xexam_link` 会继续使用。没有哪个正式发布的版本用过那个名字，所以从 v0.7.5 正常升级时没有什么要删的。

### 1.3 升级后的检查

- [ ] `docker compose ps` 列出 `xexam-frontend`、`xexam-backend` 和 `ai-service`，都是 `healthy`。
- [ ] `/api/info` 里的 `version` 是 `0.8`。
- [ ] 你可以像以前一样登录；没有人需要重新登录。**用户管理** 显示同样的用户，每个普通用户的 **AI+ 功能** 都是关闭的（等 ai-service 已连接、AI 设置里的 **AI+ 功能** 已开启之后，才会出现这些开关）。
- [ ] **系统日志** 里有一条 `AI: AI link: connected to the main service`（AI 服务的日志行以 `AI: ` 开头；每次重新连接后会再出现一条，连接断开时会有 `AI: AI link: lost the main service`）。
- [ ] **AI 设置** 能打开，显示 **ai-service 已连接（版本 0.8；…）** 和 **AI+ 功能已关闭**；在你保存连接之前，第一个标记是 **连接未设置**。想试试 AI：设置一个服务商，**测试**，开启 **AI+ 功能**，然后在 **AI 对话** 里问点什么。如果它显示的是 **ai-service 连接状态**，请看它写明的原因（见 [usage.md](usage.md) 第 17 节）。
- [ ] 从现在起备份两个数据卷（见 [database.md](database.md) 第 5 节和第 8.4 节）。

### 1.4 回退到 v0.7.5

回退就是**恢复迁移前写的那份副本**，换回旧的 `docker-compose.yml`，然后运行 v0.7.5 的镜像。迁移之后在主程序里做的一切都会丢失（记录、账户、设置、导入）；AI 数据留在它自己的卷里，v0.7.5 不使用这个卷。

```bash
# 1. 停止新版本（不要用 down -v）
docker compose stop

# 2. 找到那份副本。正常停止之后，/data 里即使留着 xexam.db-wal，也是空的。
docker run --rm -v xexam_data:/data alpine ls -l /data /data/backups

# 3. 把副本放回去，作为 xexam.db（用第 2 步看到的文件名）；先删掉残留的 -wal / -shm 文件
docker run --rm -v xexam_data:/data alpine sh -c 'rm -f /data/xexam.db-wal /data/xexam.db-shm && cp /data/backups/xexam-schema4-20261111-140501.db /data/xexam.db'

# 4. 换回 v0.7.5 的 docker-compose.yml，并固定它的两个镜像（在 Docker Hub 上，不用登录），然后启动：
#      image: docker.io/yuminspace/xexam-backend:v0.7.5
#      image: docker.io/yuminspace/xexam-frontend:v0.7.5
#    并删掉旧文件已经不认识的、已停止的 `ai-service` 容器（它的卷保留）：
docker compose up -d --remove-orphans
```

源码构建时，请检出那个版本：`git fetch --tags && git checkout v0.7.5 && docker compose -f docker/docker-compose.build.yml up -d --build --remove-orphans`。

v0.7.5 也能直接打开迁移过的数据库（它忽略那两个新列），但这只留作应急用：它创建的用户没有身份标记，AI+ 是关闭的，v0.8 下次启动时会给他们一个标记（[database.md](database.md) 第 6.6 节）。卷 `xexam_ai_data` 和 `xexam_link` 可以留着以后升级时用；`docker volume rm xexam_ai_data xexam_link` 会删掉它们（这会永久删除 AI 对话、记忆和设置）。

以后要再升级，就换回新的 `docker-compose.yml`，运行 `docker compose pull && docker compose up -d`。迁移会再执行一次，并写一份新的副本；`xexam_ai_data` 里的 AI 设置和对话都还在，已经不存在的用户的 AI 数据会被 AI 服务删除。

### 1.5 测试过什么

只用合成数据（`backend/tests/v08_ai_link.rs`、`db_golden.rs`、`ai-service/tests/` 和 `tests/integration/`）：

- v0.7.5 写的 schema 4 数据库迁移到 schema v5，正好写一份 `xexam-schema4-…` 备份；每个用户的 AI+ 都是关闭的，并得到一个唯一的 32 位十六进制标记；结果的 `sqlite_master` 和新建的数据库一样，再次打开时什么都不写。
- schema 3 的数据库一步迁移到 schema v5，写一份 `xexam-schema3-…` 备份；预发布版 v4 数据库在一个事务里被转换并迁移。
- 回退后由 v0.7.5 创建的用户在下次启动时得到一个标记，不写备份。
- 后端在第一次 `serve` 时创建 `internal.token`（权限 0600），重启时继续使用它，设置了 `XEXAM_INTERNAL_TOKEN` 时不写文件，对不符合规则的值用一行日志关闭连接。
- 用三个镜像和一个虚构的服务商跑整个栈（`stack_check.py`）：登录、AI 设置、测试、开启、带 keep-alive 注释的流式回答、回答过程中关闭 **AI+ 功能**（它在几秒内结束）和暂停某个用户（它立即结束）、ai-service 没有连接或功能关闭时用户管理里的 AI+ 开关被拒绝、对 ai-service 执行 `docker stop` 和 `docker start` 之后的连接状态、回复语言、管理员的自由模式（在设置里选择、按用户保存、发送时带 `free` 会被忽略、旧的按对话设置的路由返回 404）、重新创建容器后 AI 设置和数据仍在、`ai-service` 停止时主程序照常回答、每个卷里有哪些文件，以及任何日志或回应里都没有密钥、题目或回答。停止、重试、上限、向后端的报告、AI 数据库升级到 schema 2 和管理员的访问在 `ai-service/tests/` 里测试。

没有测试过：迁移**你自己的**数据库，以及真正的 AI 服务商（CI 用的是虚构的）。想要确定的话，先在一份副本上试一下升级。

## 2. 从 v0.6 升级到 v0.8

### 2.1 会有什么变化

新版本在你的数据卷上**第一次启动**时，在接受任何请求之前做这些事：

1. **备份。** 把当前的数据库复制到 `/data/backups/xexam-schema3-<YYYYmmdd-HHMMSS>.db`。这份副本是一个普通的 schema 3 数据库，v0.6 能打开它。**副本写不出来时**（磁盘满、没有权限），后端拒绝启动，数据库保持原样；日志里写明原因。
2. **迁移到 schema v5**（经过 v4），在一个事务里完成：
   - **已有的每个用户仍然能看到所有题库**：每个人都得到每个已有题库和 **包括以后导入的题库**，在用户管理里显示为 **题库：全部，包括以后导入的**。之后添加的用户，在你选好之前一个题库都没有。
   - **已有的每个题库都归第一个管理员**（id 最小的已启用管理员）。还没有人 **可管理题库**。
   - **已有的每条学习记录都是考试。** 练习记录从现在起才会出现。
   - **AI+** 对所有人都是关闭的，每个用户都得到一个身份标记（v5 这一步，第 1.1 节）。
   - 题目 id、统计、记录、设置、账户和会话都不变：没有人会被退出登录。
3. **WAL 模式。** 只有迁移成功之后，后端才把数据库切换到 WAL。后端运行时，`xexam.db` 旁边有 `xexam.db-wal` 和 `xexam.db-shm`；正常停止时它们会被并回 `xexam.db`，`xexam.db-wal` 被清空（这两个文件可能空着留下，没有害处）。
4. **下架旧格式的题**，在另一个事务里完成：从三列或四列格式导入的每一道上架的题（v0.6 的话就是每一道题）都被下架，和导入时下架一道从工作簿里消失的题完全一样。题库、它们的导入记录、学习记录、统计和错题本都保留；这些题不再出题，题库列表里会写明这个题库的题来自旧的 Excel 格式。日志里每个题库有一条警告，例如 `retired 12 questions of bank "Kitchen basics": they use the old 3- / 4-column layout; import the six-column version of the workbook`。这项检查在每次启动时运行（命令行命令也是），没有要下架的题时什么都不写。

你还会注意到：

- **只能导入六列格式的工作簿。** 三列或四列格式的文件会被拒绝，并有一句提示说明原因（见 [usage.md](usage.md) 第 12 节）。
- **用户管理** 里每一行都显示这个用户的题库，带 **更改** 用来选择（里面有 **管理题库**，即可管理题库的权限），还有 **AI+** 开关。收回某个题库后，这个用户在其中的记录仍作为历史保留。
- 主页上 **开始考试** 旁边有 **开始练习**；**学习记录** 里练习记录带 **练习** 标签。
- 管理员的菜单里多了 **系统日志** 和 **AI 设置**，AI 设置好之后还有 **AI 对话**（第 1.1 节）。
- 答案与解析的每张卡片都有自己的 **English** / **中文** / **日本語** 切换按钮。

新的 `docker-compose.yml` 和 v0.6 的不同：它有 AI 服务和它的两个卷以及网络 `egress`（第 1.1 节）；它跟随宿主机的时区，而不是固定的默认时区（它挂载 `/etc/localtime`；`docker/.env` 里的 `TZ` 优先于它）；它把每个容器的日志限制在 3 个 10 MB 的文件；`docker/.env` 里设置了 `XEXAM_SQLITE_JOURNAL`、`XEXAM_COOKIE_SECURE`、`XEXAM_LOG` 和 AI 的变量时，它会把它们传进去。v0.6 的文件仍然能启动新版本，只是没有这些改动，也没有 AI。`.env` 里不需要新增任何变量。

### 2.2 升级之前

- [ ] 为你用的每份工作簿准备好**六列格式的版本**：A–C 列是英语、中文和日语的题目，D–F 列是同样三种语言的答案和解析，以英语为准（见 [usage.md](usage.md) 第 12 节）。没有中文或日语的地方可以空着。
- [ ] 记下每个题库的题数（**题库管理** 页面），以便升级后对照。
- [ ] 把没交卷的考试交卷或放弃：它的题会在升级时被下架，所以之后不能再接着考。

### 2.3 升级

```bash
# 1. 备份卷（先停止；备份文件里是你的整个数据库，不要提交它）
docker compose stop
docker run --rm -v xexam_data:/data -v "$PWD:/backup" alpine tar czf /backup/xexam-data-v06.tgz -C /data .

# 2. 换上新的 docker-compose.yml（你的 .env 保持不变；如果你自己改过 docker-compose.yml，请把那些改动搬过去）
curl -fLO https://raw.githubusercontent.com/Yumin-Space/xexam/main/docker/docker-compose.yml

# 3. 拉取新版本并启动（不要用 down -v）
docker compose pull
docker compose up -d

# 4. 查看升级信息、副本的文件名、日志模式和被下架的题
docker compose logs backend
```

日志里应该有 `Upgraded the database to schema 5. A copy of the previous version was saved first: /data/backups/xexam-schema3-20261111-140501.db (…)`、`SQLite journal mode: wal`，以及每个题库一条 `retired … of bank "…"` 警告。

- **时区。** v0.6 的 compose 文件在 `.env` 没有写别的时区时，会设置一个固定的时区。如果宿主机的时区和你以前的时间写入时用的时区不同，请在 `docker/.env` 里把那个时区设成 `TZ`（例如 `TZ=UTC`），这样新的记录会接着用它。已经保存的时间永远不会被改写。
- **没有 `/etc/localtime` 的宿主机**：Compose 会报「bind source path does not exist」并停下。从 `docker-compose.yml` 里删掉这个挂载的六行（后端和 AI 服务里各有一处），并在 `docker/.env` 里设置 `TZ`（[deployment.md](deployment.md) 第 3.1 节）。
- **特殊的存储**：如果卷放在网络文件系统上，或者是绑定挂载进 Docker Desktop 的 Windows 文件夹，请在第 3 步之前把 `XEXAM_SQLITE_JOURNAL=delete` 写进 `docker/.env`。
- **源码构建**：在仓库根目录运行 `git pull && docker compose -f docker/docker-compose.build.yml up -d --build`，然后 `docker compose -f docker/docker-compose.build.yml logs backend`。不用 Docker 时，副本写到数据目录（`--data` 或 `XEXAM_DATA`）里的 `backups/`。

### 2.4 让题库重新可用

每个题库都这样做：**题库管理** → **导入 Excel** → **更新已有题库**，在 **要更新的题库** 里选好题库，选择它的六列格式文件，然后确认。

- 题库的名字、所有者和能看到它的用户都不变。
- 六列格式按英语文字识别题目，以前的格式按日语文字识别，所以文件里的每道题都作为新题**新增**，没有答题记录，旧题仍保持下架。以前的学习记录仍然显示旧题，带 **已下架** 标签；错题本从新题重新开始。
- 也可以把六列格式的文件作为 **新建题库** 导入，以后再删掉旧题库（删不删它的学习记录都可以）。

在这之前打开主页的用户，会看到一句说明：题库里没有可用的题。

### 2.5 升级后的检查

- [ ] `/api/info` 里的 `version` 是 `0.8`，并且 `docker compose ps` 列出三个 healthy 的容器。
- [ ] 你可以像以前一样登录；没有人需要重新登录。
- [ ] **用户管理**：以前的每个用户都显示 **题库：全部，包括以后导入的**。
- [ ] **题库管理** 列出同样的题库，每个都是第一个管理员**上传**的。在第 2.4 节的更新之前，每个题库都显示它的题已下架（例如 **0 题（另有 25 题已下架）**，就是你记下的那个数）；更新之后，显示六列格式文件里的题数。
- [ ] **学习记录** 列出以前的记录，每条都带 **考试** 标签。
- [ ] **系统日志** 显示启动时的几行，其中有 `SQLite journal mode: wal` 和被下架的题。
- [ ] 做一次简短的练习，把它在 **学习记录** 里的时间和时钟对一下。如果差了整数个小时，请设置 `TZ`（第 2.3 节）。
- [ ] 然后为每个用户决定他能看到哪些题库，以及谁可以管理题库；在你设置之前 AI 是关闭的（第 1.1 节）。

### 2.6 回退到 v0.6

回退就是**恢复迁移前写的那份副本**，然后运行 v0.6 的镜像。迁移之后做的一切都会丢失：六列格式的导入、新题库、记录（包括练习记录）、账户、题库权限和设置。AI 数据留在它自己的卷里，v0.6 不使用这个卷。

```bash
# 1. 停止新版本（不要用 down -v）
docker compose stop

# 2. 找到那份副本。正常停止之后，/data 里即使留着 xexam.db-wal，也是空的。
docker run --rm -v xexam_data:/data alpine ls -l /data /data/backups

# 3. 把副本放回去，作为 xexam.db（用第 2 步看到的文件名）。残留的 -wal / -shm 文件属于被替换掉的那个
#    数据库，不能套用到副本上，所以先删掉它们。
docker run --rm -v xexam_data:/data alpine sh -c 'rm -f /data/xexam.db-wal /data/xexam.db-shm && cp /data/backups/xexam-schema3-20261111-140501.db /data/xexam.db'

# 4. 在 docker-compose.yml 里固定 v0.6 的镜像（在 Docker Hub 上，不用登录），从文件里删掉 ai 服务（和它的卷），
#    或者换回 v0.6 的 docker-compose.yml，然后启动：
#      image: docker.io/yuminspace/xexam-backend:v0.6
#      image: docker.io/yuminspace/xexam-frontend:v0.6
docker compose up -d --remove-orphans
```

源码构建时，请检出那个版本：`git fetch --tags && git checkout v0.6 && docker compose -f docker/docker-compose.build.yml up -d --build --remove-orphans`。

第 3 步也可以换成恢复你在第 2.3 节自己做的 `.tgz`（恢复命令见 [database.md](database.md) 第 5 节）；里面是同样的数据。不管哪种方式，第 4 步都需要。

v0.6 能直接打开迁移过的数据库，也会自己把文件从 WAL 切回去，但这只留作应急用：v0.6 不懂 v0.7 及以后版本的规则，所以每个用户又能看到所有题库，只有管理员能管理题库，练习记录看起来和考试一样，它也完全不知道六列格式的题。之后再启动新版本时，它会修好 v0.6 留下的东西（[database.md](database.md) 第 6.6 节）：v0.6 导入的题库会得到所有者，并给到设置了 **包括以后导入的题库** 的用户；v0.6 创建的用户会得到所有题库和 **包括以后导入的题库**；v0.6 导入的题会再次被下架。

以后要再升级，就把新版本的镜像放回去（标签 `:latest`），运行 `docker compose pull && docker compose up -d`。迁移会再执行一次，并写一份新的副本。

### 2.7 测试过什么

只用合成数据（`backend/tests/v065_bank_access_and_practice.rs`、`v07_bank_access_and_layouts.rs`、`v07_wal_and_logs.rs`、`v08_ai_link.rs`、`db_golden.rs` 和 `tests/integration/`）：

- schema 3 的数据库带着一份备份迁移到 schema v5；每个用户都保留所有题库，包括以后导入的，题库都归第一个管理员。
- 备份写不出来时，数据库不迁移，也不改变。
- 旧格式的题只下架一次，题库、记录和错题本都保留；第二次启动什么都不写。命令行程序也一样，每个题库记一行英语日志。题已被下架的题库用六列格式的文件更新：新题被加入，旧题仍保持下架。
- 上传、导入确认和命令行的 `import` 会在暂存或写入任何东西之前拒绝三列和四列格式的工作簿。
- v0.7 预发布版的数据库在备份之后被转换，在这期间由更早的版本添加的用户也一样。
- 新的数据库是 WAL 模式；`XEXAM_SQLITE_JOURNAL=delete` 保留 DELETE，之后不带它启动时又回到 WAL，所有记录都还在。
- 迁移一个 WAL 模式的数据库时，还在 `-wal` 文件里的修改也会备份进去；备份是一个独立的文件。
- 打开一个已经是最新的数据库什么都不写（数据库文件和它的 `-wal` 文件逐字节不变）。
- `docker stop` 之后，卷里是 `xexam.db`，没有 `-wal` 的内容。
- 服务器打开着数据库时，`reset-password` 也能用。
- 没有所有者的题库、回退后由旧版本创建的题库和用户，以及过时的题库分配，下次启动时都会修好。

没有测试过：迁移**你自己的**数据库。想放心的话，请先在副本上做（像第 6 节的「在副本上试新版本」那样）。

## 3. 从 v0.5 或 v0.5.1 升级到 v0.8

### 3.1 会有什么变化

v0.6 引入了账户和登录（schema v3）；v0.7 又加上了按用户设置题库（schema v4），v0.8 加上了 AI+ 开关和身份标记（schema v5）。从 v0.5 升级时，这些步骤都在**第一次启动**时、在写完一份副本之后，在一个事务里完成：

1. **备份**到 `/data/backups/xexam-schema2-<YYYYmmdd-HHMMSS>.db`，一个普通的 schema 2 数据库，v0.5 能打开它。写不出来时什么都不变，后端也不启动。
2. **账户。** 创建默认管理员 `admin`，密码 `admin`，它**得到你原有的一切**：每条学习记录、错题本和设置。
3. **schema v4 和 v5**，和第 2.1 节一样：`admin` 能看到并拥有所有题库；AI 是关闭的（第 1.1 节）。
4. **WAL 模式**，然后**下架旧格式的题**，和第 2.1 节一样：请先准备好六列格式的工作簿（第 2.2 节），之后用它们更新题库（第 2.4 节）。

从现在起，每个页面都需要登录的账户。每个人都有自己的记录、错题本和设置，所以请在 **用户管理** 里添加其他人，而不是大家共用 `admin`。

### 3.2 升级

用第 2.3 节的命令，备份的名字写成 `xexam-data-v05.tgz`。v0.5 的 `docker-compose.yml` 仍然从 `ghcr.io` 拉取；新的那份从 Docker Hub（`docker.io/yuminspace/…`，公开，不用登录）拉取。项目名和卷 `xexam_data` 都一样，所以数据原样保留。

日志里会写出副本的名字（`…/backups/xexam-schema2-….db`），写着 `Created the default administrator 'admin' (password 'admin'); sign in and choose a new password.`（意思是：已创建默认管理员 admin，密码 admin；请登录并设置新密码），并按题库列出被下架的题。

### 3.3 升级后的检查

- [ ] 打开 Xexam：出现登录页，上面写着账户 `admin`。用 `admin` / `admin` 登录，并马上设置自己的密码；在那之前，能打开这个页面的人都能用默认密码。
- [ ] `/api/info` 里的 `version` 是 `0.8`。
- [ ] **题库管理** 列出同样的题库，在你更新它们之前（第 2.4 节）它们的题都是已下架的；**学习记录** 列出你以前的考试；**设置** 里是你的主题和语言。
- [ ] 添加其他用户，并选择他们的题库。

### 3.4 回退到 v0.5

和第 2.6 节一样，用副本 `xexam-schema2-….db` 和镜像 `docker.io/yuminspace/xexam-backend:v0.5.1`、`docker.io/yuminspace/xexam-frontend:v0.5.1`（v0.5 本身只在公开的镜像副本 `ghcr.io/yumin-space/` 上）。升级之后做的一切都会丢失，包括账户。

不要在迁移过的数据库上运行 v0.5：它不认识账户，所以它的记录不属于任何人（新版本下次启动时会把它们给第一个管理员），而且所有人又会共用一个错题本。

## 4. 从 v0.4 升级到 v0.5 及以后

现在这种升级会直接到 v0.8：下面的步骤，再加上第 3.1 节和第 2.1 节的步骤，在写完**一份**副本 `xexam-schema1-<YYYYmmdd-HHMMSS>.db` 之后，在**一个**事务里完成，然后旧格式的题被下架（第 2.1 节第 4 步）。然后你用 `admin` / `admin` 登录（第 3.3 节），你的所有数据都归 `admin`。请先准备好六列格式的工作簿（第 2.2 节）。

### 4.1 你的数据会怎样

v0.5 给数据库加上了题库、每道题的考试详情和设置（schema v2）。这个变化纯粹是新增的：不重建任何东西，也不改变任何题目 id。完整的细节：[database.md](database.md) 第 6 节。

新版本在你的数据卷上**第一次启动**时，后端在接受任何请求之前做这些事：

1. **备份。** 把当前的数据库复制到 `xexam.db` 旁边的 `backups/xexam-schema1-<YYYYmmdd-HHMMSS>.db`（Docker 里：卷 `xexam_data` 里的 `/data/backups/`）。这份副本是一个普通的 schema 1 数据库，v0.4 能打开它。已有的文件永远不会被覆盖。**副本写不出来时**（磁盘满、没有权限），后端拒绝启动，数据库保持原样；日志里写明原因。
2. **迁移**，在一个事务里完成：
   - 你现有的所有内容变成**一个题库**（「旧题库」）。它以你最近一次导入的文件名命名，去掉 `.xlsx`（如果从来没导入过，就叫 `Question bank`）。
   - **题目 id 不变。** 所以每道题的统计、错题本和考试历史都还对应着原来的题（这些题随后会被下架，见上文）。
   - **考试记录都保留**，归到这个题库下。它们没有每道题的详情，因为 v0.4 从来没有保存你给出的答案：它们的详情页显示分数，但没有答案，也没有「重考」之类的按钮。
   - 导入记录保留，归到这个题库下。

以后再启动时，只会（只读地）检查有没有需要修正的东西，什么都不写。

你还会注意到：

- **界面一开始是英语。** v0.4 是中文。在 **Settings → Language**（中文界面里是 **设置 → 语言**）里，或者在登录页上修改。这个设置保存在数据库里，所以设一次，所有浏览器和设备都生效。
- 在 **设置** 里选定主题之前，主题跟随系统（浅色或深色）。
- 题目语言（答题页上的日语 / 中文 / 英语）以前由浏览器记住。某个浏览器第一次打开新版本时，会把这个选择转存到服务器上，前提是服务器上还是默认值（日语）。
- 浏览器里暂存的没交卷的考试在升级后不能再接着考，因为它的题和其他题一起被下架了：请在升级之前交卷。
- 数据库现在为每个用户保留最新的 500 条记录，而不是 60 条。

### 4.2 升级

`.env`、端口和卷都不用改（见 [deployment.md](deployment.md) 第 6 节）。从 v0.5.1 起，只有 `docker-compose.yml` 里镜像的来源是新的：它从 Docker Hub（`docker.io/yuminspace/…`，公开，不用登录）拉取，不再从 `ghcr.io` 拉取。把你的 `docker-compose.yml` 换成新的那份，或者把里面的两行 `image:` 改成 `docker.io/yuminspace/xexam-backend:latest` 和 `docker.io/yuminspace/xexam-frontend:latest`。项目名和卷 `xexam_data` 都不变，所以数据原样保留。

```bash
# 1. 备份卷（先停止；备份文件里是你的整个数据库，不要提交它）
docker compose stop
docker run --rm -v xexam_data:/data -v "$PWD:/backup" alpine tar czf /backup/xexam-data-v04.tgz -C /data .

# 2. 换上新的 docker-compose.yml（Docker Hub 上的镜像）后，拉取当前版本并启动（不要用 down -v）
docker compose pull
docker compose up -d

# 3. 查看升级信息和副本的文件名
docker compose logs backend
```

日志里应该有这样一行：`Upgraded the database to schema 5. A copy of the previous version was saved first: /data/backups/xexam-schema1-20261110-140501.db (…)`，然后是这个题库被下架的题。那份副本是程序自己写的；第 1 步的 `.tgz` 是你自己在卷以外的第二份副本。

源码构建：在仓库根目录运行 `git pull && docker compose -f docker/docker-compose.build.yml up -d --build`。compose 文件现在在 `docker/` 里：运行那个命令之前，先把仓库根目录的 `.env` 移到 `docker/.env`（Compose 不会再读根目录的 `.env`），之后的命令（例如 `logs backend`）也都要加上 `-f docker/docker-compose.build.yml`。不用 Docker 时，副本写到数据目录（`--data` 或 `XEXAM_DATA`）里的 `backups/`。

### 4.3 升级后的检查

- [ ] 用 `admin` / `admin` 登录，并设置自己的密码（第 3.3 节）。
- [ ] `/api/info` 里的 `version` 是你安装的版本（现在是 `0.8`）。
- [ ] **题库管理** 列出一个题库，包含你所有的工作表；它的题都算作已下架，数量和旧版的一样。
- [ ] **学习记录** 列出你以前的考试。
- [ ] 用你的工作簿的六列格式版本更新这个题库（第 2.4 节），答几道题并交卷。新的记录里每道题都显示你的答案。

### 4.4 回退到 v0.4

回退就是**恢复迁移前写的那份副本**，然后运行 v0.4 的镜像。迁移之后在新版本里做的一切都会丢失：账户、新题库、导入、记录和设置。

```bash
# 1. 停止新版本（不要用 down -v）
docker compose stop

# 2. 找到那份副本。正常停止之后，/data 里没有 xexam.db-journal，即使留着 xexam.db-wal，也是空的。
docker run --rm -v xexam_data:/data alpine ls -l /data /data/backups

# 3. 把副本放回去，作为 xexam.db（用第 2 步看到的文件名；先删掉残留的 -wal / -shm 文件）
docker run --rm -v xexam_data:/data alpine sh -c 'rm -f /data/xexam.db-wal /data/xexam.db-shm && cp /data/backups/xexam-schema1-20261110-140501.db /data/xexam.db'

# 4. v0.4 只在公开的 GHCR 镜像副本上（Docker Hub 从 v0.5.1 开始才有；不需要登录）：把 docker-compose.yml 里的两个镜像改成
#      image: ghcr.io/yumin-space/xexam-backend:v0.4
#      image: ghcr.io/yumin-space/xexam-frontend:v0.4
docker compose up -d
```

源码构建时，请检出那个标签：`git checkout v0.4 && docker compose -f docker-compose.build.yml up -d --build`（在那个标签里，compose 文件还在仓库根目录，Compose 也从那里读取 `.env`：如果你有 `docker/.env`，先把它复制到仓库根目录）。

第 3 步也可以换成恢复你在第 4.2 节自己做的 `.tgz`（恢复命令见 [database.md](database.md) 第 5 节）；里面是同样的数据。不管哪种方式，第 4 步都需要。

**不要跳过恢复副本、直接在迁移过的数据库上运行 v0.4。** v0.4 能打开这个文件，但它把所有题库当成一个：它的下一次导入会把其他所有题库的题都下架，它会把考试记录删减到 60 条，而且它对账户一无所知。如果还是这样做了，新版本下次启动时会把 v0.4 新增的题挂到旧题库下面（[database.md](database.md) 第 6.6 节），并把它们下架，因为它们是旧格式的。

以后要再升级，就把新的 `docker-compose.yml` 放回去（Docker Hub 上的镜像，标签 `:latest`），运行 `docker compose pull && docker compose up -d`。迁移会再执行一次，并写一份新的副本。

### 4.5 测试过什么

只用合成数据（`backend/tests/v05_banks_records_settings.rs`、`v06_users_and_sign_in.rs` 和 `db_golden.rs`）：

- `sample.db`（旧 Python 实现写的数据库）迁移到当前的 schema，保留每一个题目 id、统计、考试记录和导入记录。它的备份仍然报告 schema 1，行和原来完全一样。
- schema 1 的数据库一步升级到当前的 schema，只有一份 schema 1 的备份。
- 备份写不出来时，数据库不迁移，也不改变。
- 再次打开迁移过的数据库，文件一个字节都不变。
- 旧程序写进迁移过的文件里的行，下次启动时挂到旧题库下面。
- 新的数据库和迁移过来的数据库结构相同。

没有测试过：迁移**你自己的**数据库。想放心的话，请先在副本上做（像第 6 节的「在副本上试新版本」那样）。

## 5. Python 到 Rust（v0.3）：原则

1. **永远不碰原件。** 先备份，先在副本上试，确认一切正常之后再切换。
2. **随时可以回去。** 直到 v0.4，两个实现都用同一个 schema 读写同一个文件（迁移期间用合成数据演练过双向往返，见第 9 节）。从 v0.5 起，schema 有了新的表和列；从较新的版本回去，就是恢复迁移前写的那份副本（第 4.4 节）。
3. **旧的实现没有丢。** 旧代码在 Git 标签 `python-v0.2`；旧镜像 `ghcr.io/yumin-space/xexam:v0.2.2`（以及 `:v0.2` 和 `:v0.2.1`）仍然在 GHCR 上（私有：拉取前先 `docker login ghcr.io`；Docker Hub 上没有它），新的流水线不会覆盖它。仓库的主分支里已经没有任何 Python 代码了。

## 6. Python 到 Rust：升级前的检查清单

按顺序做。没有一步会改动你真正的数据库。

- [ ] **备份数据卷**（先停止旧容器）：

  ```bash
  docker compose stop
  docker run --rm -v xexam_data:/data -v "$PWD:/backup" alpine tar czf /backup/xexam-data.tgz -C /data .
  docker compose start
  ```

  备份文件里是你的整个数据库，所以**不要提交到 Git**（`.gitignore` 已忽略 `*.tgz`）。
- [ ] **验证备份**：解压到一个临时目录；`sqlite3 work/xexam.db "PRAGMA integrity_check"` 必须输出 `ok`（命令见 [database.md](database.md) 第 5 节）。
- [ ] **在副本上试新版本**：把解压出来的 `xexam.db` 放进一个**空的临时目录**，用它启动后端，不用命名卷：

  ```bash
  cd backend && cargo build --release
  XEXAM_DATA=/tmp/xexam-trial ./target/release/xexam-backend serve --no-browser
  ```

  用浏览器打开 <http://localhost:8765>，用 `admin` / `admin` 登录，检查 **题库管理** 显示一个题库，它已下架的题和旧版的题一样多，并检查 **学习记录** 里有以前的成绩历史。（这也会把副本迁移到当前的 schema，下架它的题（都是旧格式的），并在临时目录里写一个 `backups/`。）**用完删掉这个临时目录。**
- [ ] **记下旧版的数字**：旧版 `/api/info` 里的 `bankCount`（它的题数；当前版本不再报告它）、主页上的总题数，以及成绩历史里的考试场数。升级后逐一核对。
- [ ] **准备好你的工作簿的六列格式版本**（见 [usage.md](usage.md) 第 12 节）：当前版本第一次启动时会下架所有旧格式的题（第 2.1 节）。
- [ ] **检查 `.env`**：`XEXAM_ALLOWED_HOSTS`、`XEXAM_BIND` 等可以保留旧的值；变量名没有变。

## 7. Python 到 Rust：升级

```bash
# 1. 停止旧版（不要用 down -v）
docker compose stop

# 2. 删掉旧容器（只删容器，不删卷）。旧版的服务和容器都叫 xexam，新版是 frontend / backend。
#    不删的话，旧容器会作为「孤儿」留在项目里，它的端口映射还占着 8765，新的 xexam-frontend 会因为端口冲突起不来。
docker rm xexam

# 3. 换上新的 docker-compose.yml（现在有三个服务，从 Docker Hub 拉取，不用登录），然后拉取并启动（同一个卷 xexam_data，同一个端口）
docker compose pull
docker compose up -d

# 4. 检查容器都是 healthy（从 v0.8 起有三个）
docker compose ps
```

`docker rm xexam` 只删**容器**。它不会删数据卷 `xexam_data`（那要 `docker volume rm` 或 `down -v`；两者都不要做）。

从 Python 直接升级到当前版本，也会执行第 4 节的 schema 迁移（带备份副本），创建账户 `admin` / `admin`，你的数据都归它，并下架每一道题，因为它们都是旧格式的；然后用你的六列格式工作簿更新这个题库（第 2.4 节）。

升级后的检查：

- [ ] `/api/info` 里的 `version` 是你安装的版本（现在是 `0.8`）。
- [ ] 登录之后，**题库管理** 显示那一个题库，它已下架的题和旧版的题一样多（旧的 `bankCount`），**学习记录** 里的成绩历史和升级前一样。
- [ ] 用你的六列格式工作簿更新这个题库（第 2.4 节），答几道题并交卷；分数出现在历史里。

> ⚠️ 新旧版本用的是同一个项目名（`xexam`）、同一个卷（`xexam_data`）和同一个端口，所以**不能同时运行**。旧版的容器叫 `xexam`，新版的叫 `xexam-frontend` 和 `xexam-backend`，所以升级时必须像上面第 2 步那样删掉旧容器。

## 8. Python 到 Rust：回退

可以回到 Python 版。旧版的 compose 文件已经不在主分支上了；从标签里取出来：

```bash
# 1. 停止新版本（不要用 down -v）
docker compose stop

# 2. 取出旧版的 compose 文件，启动旧版（它从私有的 GHCR 拉取 ghcr.io/yumin-space/xexam:latest，所以先 docker login ghcr.io；想固定版本就把 :latest 改成 :v0.2.2）
git show python-v0.2:docker-compose.yml > docker-compose.legacy.yml
docker compose -f docker-compose.legacy.yml up -d
```

注意旧 compose 文件里的镜像标签是 `:latest`，**而 `ghcr.io/yumin-space/xexam:latest` 在这次发布之后就不再更新了**（新的镜像用 `xexam-frontend` / `xexam-backend` 两个新名字），所以它仍然指向最后一个 Python 版本。保险起见，请明确写成 `:v0.2.2`。

**从 v0.3 或 v0.4 回退**时，旧版继续用同一个 `xexam_data` 卷，数据不会丢。它能读取这些版本写入的一切（新导入的题、新的分数），因为它们不改 schema、不改 `journal_mode`、不加表或列、不设置 `user_version`，也不留下 `-wal` / `-shm` 文件。

**从 v0.5 或更新的版本回退**时，schema 里有新的表和列（从 v0.7 起文件还是 WAL 模式）。先像第 4.4 节第 1–3 步那样恢复迁移前写的 schema 1 副本，再像上面那样启动旧版。

如果你还想让数据回到升级前的状态（例如你怀疑新版本把它弄坏了）：

```bash
docker compose stop
docker run --rm -v xexam_data:/data -v "$PWD:/backup" alpine sh -c 'rm -f /data/xexam.db-wal /data/xexam.db-shm && tar xzf /backup/xexam-data.tgz -C /data'
docker compose -f docker-compose.legacy.yml up -d
```

> 恢复会用备份覆盖 `/data`，所以备份之后在新版本里做的所有修改都会丢失。只在确定需要时才这样做。

不用 Docker 回退：`git checkout python-v0.2`，运行 `python server.py`（需要 Python 3.8+），数据目录指向同一个 `xexam.db`。

## 9. Python 到 Rust：演练过什么

下面这些是在迁移期间（Python 代码还在仓库里时）做的，**只用虚构的数据**；没有读取、打印或修改任何真实的数据库。依赖于实际运行旧 Python 代码的脚本，已经随那些代码一起删掉了；结论继续由已提交的快照测试守护。

| 演练 | 怎么做的 | 结果 | 现在由什么守护 |
|---|---|---|---|
| 新旧之间的往返 | 旧 Python 建库 → 备份 + `integrity_check` → Rust 在**副本**上读取（和旧版逐字节相同）→ Rust 导入第二份工作簿并记录分数 → 旧 Python 读回来（和 Rust 相同）→ 旧 Python 再写 → Rust 再读 | 19 项检查通过，包括「原件的 sha256 前后不变」 | `db_golden.rs`：`sample.db`（旧实现写的数据库）迁移到当前的 schema 时保留每一行，迁移后的文件之后再打开、读取、关闭都逐字节不变；新建数据库的 `sqlite_master` 是旧实现的文本加上后来新增的部分 |
| 黄金响应对照 | 旧版的 172 份响应和新后端逐项比较 | 0 处无法解释的差异，登记了 23 处 | `api_golden.rs` 在每次 CI 运行时重放它们 |
| 安全探测 | 向新旧两个版本各发 340 个恶意请求，3 种配置 | 0 处无法解释的差异，登记了 51 处（大多是新版本更严格的情况） | 探测脚本已经删掉；守卫和上传检查由 `api_*.rs`、`parser_hardening.rs` 和 `nginx_check.py` 测试 |
| 解析器对照 | 49 份合成工作簿，逐项比较旧解析器和 Rust 解析器的输出；85 条题目 id 向量 | 全部相同 | `parser_golden.rs` 和 `id_vectors.rs` 在每次 CI 运行时运行 |
| 整栈 | `tests/integration/stack_check.py`：启动整栈，上传 / 导入 / 交卷，删除容器并在同一个卷上重建整栈后数据仍在，`docker stop` 的时间，非 root | 当时 34 项检查通过（这个脚本后来又加了检查） | 每次 CI 运行时运行 |

## 10. Python 到 Rust：和旧版有意不同的地方

带理由的完整表格见 [api.md](api.md) 第 7 节。每一条都登记在 `tests/baseline/golden/allowed_differences_rust.json` 和 `allowed_probe_differences_rust.json` 里，没有登记的差异会让测试失败。用户能看到的只有这些：

| 项目 | 变化 |
|---|---|
| 架构 | 一个容器变成两个（nginx + 后端）；镜像叫 `xexam-frontend` / `xexam-backend`；`XEXAM_BIND` 现在指向 Nginx |
| 更严格的上传检查 | 任何编码 / 扩展名里的 DOCTYPE 都拒绝；重复的 ZIP 条目名拒绝；条目数、XML 深度和节点数都有上限 |
| 错误提示 | 其他所有中文提示都原样保留；以前有两处会带出库异常的文字，现在改用一句固定的中文提示 |
| 判分 | 仍然在浏览器里进行，没有搬到服务端（规格建议搬过去；这里有意不搬，理由见 [migration-plan.md](history/migration-plan.md) 的 Q3） |
| iPhone | 需要 iOS 15.4 或更新（构建目标 `safari15`） |
| 不再提供 | 后端不再提供静态文件（由 Nginx 提供）；`Server` 响应头 |

之后各版本的 API 变化列在 [api.md](api.md) 里。

## 11. Python 到 Rust：没有验证过的

- 真正的 Cloudflare Tunnel / Access、真正的 iPhone，以及在 CI 之外的 ARM 服务器上运行完整部署（arm64 只在 CI 里、GitHub 的 ARM runner 上构建并启动过）。
- 用**你自己的真实数据库**的副本演练：我没有它，也不应该读取它；请在你自己的机器上按第 6 节做。

## 12. 从 v0.1 升级

从 v0.2 起，数据库文件叫 `xexam.db`。如果数据目录里有别的 `.db` 文件、却没有 `xexam.db`，后端的启动日志会提醒你；把那个文件改名为 `xexam.db` 再启动（旧文件既不会被删除，也不会被读取）。旧的 `progress.json` 每次启动时都会检查一次，只有数据库里还没有学习记录、以前也没有迁移过时才会迁移；它只迁移一次，永远不会覆盖已有的记录。
