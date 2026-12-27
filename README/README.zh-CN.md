[English](../README.md) | [日本語](README.ja.md) | **简体中文**

<!-- The release badge shows RELEASE_VERSION from VERSION, the last published release. Do not edit it by hand: the release job of .github/workflows/ci.yml writes it (scripts/set-release-version.py) after the images and the GitHub Release are published. GitHub rounds an image's corners only when it has both width and height, so every badge carries its exact size (in px, from shields.io). -->
<p>
  <a href="../../../releases/latest"><img width="145" height="28" alt="发布版本 v3.9.1" src="https://img.shields.io/badge/release-v3.9.1-green?style=for-the-badge"></a>
</p>

<p align="center">
  <img width="120" height="120" alt="Xexam 标志" src="../frontend/public/icon.svg">
</p>

<p align="center">
  <a href="https://hub.docker.com/r/yuminspace/xexam-frontend"><img width="360" height="28" alt="Docker image yuminspace/xexam-frontend" src="https://img.shields.io/badge/Docker%20Image-yuminspace%2Fxexam--frontend-blue?style=for-the-badge"></a>
  <a href="https://hub.docker.com/r/yuminspace/xexam-frontend"><img width="150" height="28" alt="Docker stars" src="https://img.shields.io/docker/stars/yuminspace/xexam-frontend?style=for-the-badge"></a>
  <a href="https://hub.docker.com/r/yuminspace/xexam-frontend"><img width="148" height="28" alt="Docker pulls" src="https://img.shields.io/docker/pulls/yuminspace/xexam-frontend?style=for-the-badge"></a>
</p>
<p align="center">
  <a href="https://hub.docker.com/r/yuminspace/xexam-backend"><img width="352" height="28" alt="Docker image yuminspace/xexam-backend" src="https://img.shields.io/badge/Docker%20Image-yuminspace%2Fxexam--backend-blue?style=for-the-badge"></a>
  <a href="https://hub.docker.com/r/yuminspace/xexam-backend"><img width="150" height="28" alt="Docker stars" src="https://img.shields.io/docker/stars/yuminspace/xexam-backend?style=for-the-badge"></a>
  <a href="https://hub.docker.com/r/yuminspace/xexam-backend"><img width="148" height="28" alt="Docker pulls" src="https://img.shields.io/docker/pulls/yuminspace/xexam-backend?style=for-the-badge"></a>
</p>
<p align="center">
  <a href="https://hub.docker.com/r/yuminspace/xexam-ai-service"><img width="369" height="28" alt="Docker image yuminspace/xexam-ai-service" src="https://img.shields.io/badge/Docker%20Image-yuminspace%2Fxexam--ai--service-blue?style=for-the-badge"></a>
  <a href="https://hub.docker.com/r/yuminspace/xexam-ai-service"><img width="150" height="28" alt="Docker stars" src="https://img.shields.io/docker/stars/yuminspace/xexam-ai-service?style=for-the-badge"></a>
  <a href="https://hub.docker.com/r/yuminspace/xexam-ai-service"><img width="148" height="28" alt="Docker pulls" src="https://img.shields.io/docker/pulls/yuminspace/xexam-ai-service?style=for-the-badge"></a>
</p>

# Xexam

Xexam 是一个自己部署、在浏览器里用的刷题程序。你导入自己的 Excel 题库，用它们考试或练习，再复习答错的题。如果管理员接入了 AI 服务商并为用户开通了 **AI+ 功能**，用户还可以在 **AI 对话** 里向 AI 模型提问，并在学习时得到 AI 帮助：练习中的 AI 提示、练习中和成绩页上对每道题的 AI 解析，对答错题目的 AI 总结，以及主页上简短的 AI 学习状态评估。没做完的考试或练习跟着你的账号走：在手机上开始，到电脑上接着做。主页有学习日历、学习排行和你最常错的题。程序有两种风格，配有墨线小画的手写风格和朴素的普通风格，一个按钮就能切换。电脑和手机（iPhone）都能用。

> **作者的话（v3.0）** 从 3.0 开始，Xexam 不再那么严肃，它将迎来一个“娱乐至死”的时代。我们不应该把知识变成痛苦的记录，而应该享受吸收知识的快感与乐趣。

<p align="center">
  <img src="../docs/zh-CN/screenshots/readme/desktop-home.png" alt="主页：学习日历、考试&练习、各页面按钮、学习排行和最常错的题" width="100%">
</p>
<p align="center">
  <img src="../docs/zh-CN/screenshots/readme/desktop-result.png" alt="用红笔画圈打叉的成绩页" width="49%">
  <img src="../docs/zh-CN/screenshots/readme/desktop-ai-chat.png" alt="AI 对话" width="49%">
</p>
<p align="center">
  <img src="../docs/zh-CN/screenshots/readme/phone-home.png" alt="手机上的主页" width="24%">
  <img src="../docs/zh-CN/screenshots/readme/phone-quiz.png" alt="手机上的答题页" width="24%">
  <img src="../docs/zh-CN/screenshots/readme/phone-result.png" alt="手机上的成绩页" width="24%">
  <img src="../docs/zh-CN/screenshots/readme/phone-ai-chat.png" alt="手机上的 AI 对话" width="24%">
</p>
<p align="center">
  <img src="../docs/zh-CN/screenshots/readme/phone-fx-right.png" alt="手机上练习答对：彩纸向上喷出" width="24%">
  <img src="../docs/zh-CN/screenshots/readme/phone-fx-wrong.png" alt="手机上练习答错：屏幕上两道爪痕" width="24%">
</p>

## AI 功能亮点

**接入你自己的 AI 服务商，Xexam 就成了你的学习搭档：替你出新题，陪你攻克难题，还告诉你薄弱在哪里。**

- **AI 生成题**：勾选单选、多选题合计至少 30 道的题库，就得到一个全新的 20 道题的题库，中文、英文、日文三种语言齐全，每道题都带答案和解析（单选 14 道、多选 6 道）。有题库管理权限的用户和管理员在 **考试&练习**（**AI 生成题**）或 **题库管理**（**AI 生成题**）里一键开始。
- **AI 生成错题习题**：把错题变成练习。同样这些用户，在 **考试&练习** 的错题本模式里，一个按钮就能根据你答错的题（至少 10 道）写出 20 道新题。
- **AI 导入**：拖进一个 PDF、Word、Excel、PowerPoint、Markdown、TXT 或 CSV 文件（默认最大 20 MB）。文件里本来就有题目，就直接做成题库（默认最多 100 道）；是笔记、讲义这样的学习资料，就据此写出 20 道题。保存之前由你确认；文件发给你的 AI 服务商，只在内存中读取，从不写入磁盘。
- 练习时的 **AI 提示** 和 **AI 解析**：一点就在题目下面打开 AI+ 面板。**AI 提示** 告诉你怎样着手、背后有哪些知识点，但绝不透露答案；**AI 解析** 给出正确答案、它为什么对，以及其他每个选项为什么错。考试进行中不出现任何 AI 内容。
- 做完之后的 **AI 解析** 和 **AI 总结**：成绩页和学习记录里的每道题都有自己的 **AI 解析**（正确答案，以及其他每个选项为什么错）；**AI 总结** 读一条记录里你答错的题，点出你薄弱的知识点、需要注意什么，以及以后怎样做这类题。
- 主页上的 **AI 学习状态评估**：一段简短而鼓励人的话，说说你学得怎么样，并给出一个具体的下一步。它只根据你最近 30 天学习记录里的数字写成，从不读你的题目。
- **AI 对话**：一个完整的对话页面，什么学习问题都可以问。回答边生成边显示，关掉页面也会继续写完；对话都会保存；任何回答都能 **重新生成**，也能 **编辑** 之前的提问，用 `‹ 2/3 ›` 在各个版本之间切换；推理模型的思考显示在一个可以折叠的块里；**记忆** 保存简短的笔记，AI 会在以后的对话里参考。每个 AI 提示、解析和总结也都保存在 AI 对话里，可以接着聊下去。AI 总是用你 **设置** 里的语言回答。
- **你的服务商，你说了算**（管理员，在 **AI 设置** 里）：接入 OpenAI 兼容 API、Anthropic 或 Cloudflare AI Gateway；每个连接都先测试通过才保存，模型自动列出供你挑选，密钥加密保存。为每个功能选模型和思考强度，逐个开关每个功能；暂停、恢复每个用户的 **AI+ 功能**（在 **用户管理** 里开通），并勾选每个人能用哪些功能；设置每个用户的 AI 请求上限（默认每分钟 5 次、每小时 20 次、每天 100 次）；在 **AI 用量** 里按用户、模型、功能和时间查看调用次数和 Token。
- **隐私放在心上**：AI 在自己的容器 `xexam-ai-service` 里运行，有自己的数据库；学习功能只在你按下按钮时才发送题目，**AI 提示** 的请求里从不包含答案；用量统计只保存数字，从不保存问了什么、答了什么。AI 对话会告诉每个用户：管理员可以查看和删除他们的对话和记忆。

每个 AI 功能都是可选的，在管理员接入服务商、开启 AI+ 并为用户开通 **AI+ 功能** 之前一直是关闭的。完整介绍：[docs/zh-CN/usage.md](../docs/zh-CN/usage.md)（第 2.1、5.1、6.1、7.1、13.8、13.9、16 和 17 节）。

---

仓库里**没有题目**。Xexam 只提供导入、整理和练习题目的工具；题库是你自己的 Excel 文件，不会被提交（`.gitignore` 已排除）。截图里用的是虚构的演示题库，不是任何真实考试的内容。

| | |
|---|---|
| 当前版本 | **v3.9.1**（见 [更新日志](../docs/zh-CN/changelog.md)，也可以在仓库的 [Releases](../../../releases) 页看；在程序里：菜单 → **Xexam v3.9.1**） |
| 镜像 | 共三个，在 Docker Hub 上（公开，不用登录）：`docker.io/yuminspace/xexam-frontend`、`docker.io/yuminspace/xexam-backend` 和 `docker.io/yuminspace/xexam-ai-service`，标签 `latest` / `v3.9.1` / `sha-<提交>`（`sha-` 标签用来排查问题）。镜像副本：`ghcr.io/yumin-space/xexam-frontend`、`ghcr.io/yumin-space/xexam-backend` 和 `ghcr.io/yumin-space/xexam-ai-service`（公开，标签相同） |
| CPU 架构 | `linux/amd64`、`linux/arm64`（同一个标签里自动选对的） |
| 端口 | `8765`（默认只绑定本机） |
| 许可证 | [MIT](../LICENSE) |

---

## 目录

- [AI 功能亮点](#ai-功能亮点)
- [能做什么](#能做什么)
- [快速开始](#快速开始)
- [配置](#配置)
- [升级](#升级)
- [文档](#文档)
- [许可证](#许可证)
- [更新日志](#更新日志)

---

## 能做什么

- **一个账号，所有设备**（v3.8）：没做完的考试或练习，在你登录的每台设备上都一样，用哪台都能接着做；做完或放弃之后，它从所有设备上消失。学习记录、错题本和设置也会自己更新。没有网络时做完的成绩，连上网络后马上自动发送。
- **两种风格**（v3.9）：配有黑白墨线小画的手写风格，或者朴素的普通风格，界面颜色相同（v3.9.1）。用 **Aa** 切换，你的账号会记住这个选择，每台设备上都一样。
- **主页**：你在哪些日子学习过，两个马上开始练习的按钮（和上次一样再练一组，或者练错题，v3.9），学习排行，以及你最常错的题。
- **考试**：交卷后才计分。然后显示分数，每道错题（也可以看全部题目）都列出你的答案、正确答案、解析和记忆口诀。可以随时跳题、标记想回头再看的题，也可以暂存退出，以后在任何一台设备上接着考。
- **练习**：每道题作答后马上核对，显示正确答案和解析；答对会喷出彩纸，答错会划过两道爪痕，一会儿就消失（设置里的 **对错特效**，默认开启）。
- **你自己的题库**：导入的每一份 Excel 工作簿都是一个独立的题库，里面的每个工作表是一组可以挑着做的题。工作簿用六列格式：题目和答案用英语写，愿意的话再加上中文和日语。保存之前会先显示预览，告诉你导入会带来哪些变化；答案有两种读法时会列出来，不会去猜。
- **图片**（v3.7）：题目和解析都可以带图片。在 Excel 工作簿里，把图片放在对应的单元格上面就行；哪些图不能用、为什么，预览里会说明。点一下图片可以全屏查看；解析的图只和答案一起出现；下载的 Excel 和 Word 也带图片。
- **题库分类**（v3.1）：管理员可以把题库放进一层分类，新题库在创建时就能选好分类。选择区、筛选和用户的题库权限都会按分类分组显示；没有分类时一切照旧。
- **三种语言**：界面有英语、中文、日语三种，每道题、每个答案和每段解析都可以在 **English**、**中文** 和 **日本語** 之间切换。
- **学习记录和错题本**：每场考试和每次练习都连同作答保存下来；答错的题留在错题本（一个可以展开的列表，v3.9）里，直到连续答对两次。考试&练习里的 **和上次一样** 会重新勾选你上一次的工作表。
- **多人共用一个 Xexam**：每个人都登录使用，有自己的学习记录和设置。管理员决定谁能看到哪些题库、谁可以导入题库（可管理题库的用户），还可以查看 **系统日志**。
- **登录设备**（v3.1）：设置里列出你登录过的每个浏览器，可以让其中任何一个退出登录；管理员也可以让用户的设备退出登录。
- **AI 对话**（可选，管理员设置好之前是关闭的）：管理员在 **AI 设置** 里接入 OpenAI 兼容 API、Anthropic 或 Cloudflare AI Gateway，测试后开启 **AI+ 功能**，再在 **用户管理** 里为每个可以使用的用户开通 **AI+ 功能**。在 **AI 设置** 里，他们可以 **暂停** 和 **恢复** 某个用户的 **AI+ 功能**，而不用收回它。回答边生成边显示（推理模型工作时显示 **正在思考…**），关掉页面也会继续生成；AI 用 **设置** 里选的语言回答；对话会保存下来（默认在 90 天后自动删除）；**记忆** 保存一些简短的笔记，AI 会在以后的对话里参考；**自由模式**（由管理员在 **AI 设置** → **AI+ 用户** 里按用户开启）不带学习助手的指示、直接和模型对话，而且不限次数。管理员能看到用量统计，也能查看和删除拥有 AI+ 功能的用户的对话和记忆，AI 对话页面会把这一点告诉每个用户。AI 在自己的容器 `xexam-ai-service` 里运行，有自己的数据库；服务商的密钥加密保存。
- **学习时的 AI 帮助**（给有 **AI+ 功能** 的用户；考试进行中没有）：练习时，**AI 提示** 和 **AI 解析** 都在题目下面的一个面板里；成绩页和学习记录的详情页上，每道题都有 **AI 解析**，在 **学习记录** 和 **考试&练习** 上，可以对一条记录里答错的题生成 **AI 总结**。每个回答都保存在 **AI 对话** 里，面板里的任何东西都不会离开页面。每个用户对 AI 的请求都有每分钟、每小时和每天的上限，由管理员设置。
- **AI 题库**（给有 **AI+ 功能** 和相应功能的用户）：**AI 生成题** 从你勾选的题库写出一个 20 道题的新题库，中英日三种语言，带答案和解析；**AI 生成错题习题** 根据你答错的题写出 20 道新题；**AI 导入** 读取 PDF、Word、Excel、PowerPoint、Markdown、TXT 或 CSV 文件：文件里有题目就直接做成题库（默认最多 100 道），是学习资料就据此写出 20 道题。文件只在内存中读取，不会保存。每个 AI 题库都带 **AI+** 徽章，写明它的来源。
- **通知和安装**（v3.1）：可以把 Xexam 安装到手机上（主页上的引导会带你完成；iPhone 需要 iOS 16.4 或更高版本），并收到练习或考试没做完的提醒、你在用的题库有新题库或更新的动态，以及 Xexam 更新的通知。每类通知只在自己的发送时间段内、按你的时区发送（v3.2；提醒默认 08:00–24:00）。它们需要 Xexam 的 `https` 地址和 xexam-ai-service 容器。管理员在用户管理的 **用户推送** 标签页里有两个开关：**通知功能**（整个功能）和 **强制开启通知**（已安装的手机应用会先要求允许通知）；管理员自己不受限制。
- **是应用，不是浏览器标签页**（v3.3）：安装到手机、平板或电脑上的 Xexam 只保留一条历史记录，每次返回一级：iPhone 和 iPad 上在下级页面从左边缘滑动，Android 上用返回键（先关掉打开着的东西；考试或练习中等于暂存退出），桌面窗口里用 Alt+←、Cmd+[ 或鼠标的后退键。没有浏览器的“前进”，也不会回弹。
- **划掉选项**（v3.4）：考试和练习里，单选题和多选题每个选项末尾有一个蓝色的小 **ab**，点它就划掉这个选项，再点一次恢复（键盘上用 `Shift`+`A`–`H`）。这只是你自己的记号：不是答案，不计分，**暂存退出** 后也保留。
- **手机优先**：每个页面在手机宽度下都不会横向滚动；只有图标的按钮按住就能看到名字，触控区域至少 44 px；每个页面末尾有一行居中的、带项目链接的小字，问题和回答获得大部分空间。宽屏上页面居中显示。

每个页面怎么用、练习和成绩里的 AI 帮助、AI 对话和 AI 设置、Excel 格式和导入规则：见 [docs/zh-CN/usage.md](../docs/zh-CN/usage.md)。

---

## 快速开始

你需要一台装了 **Docker**（含 Compose v2）的机器，Windows、macOS 或 Linux 都行，**x86 或 ARM 都行**，再加一个浏览器。

**1. 下载 [`docker-compose.yml`](../docker/docker-compose.yml)**（在本仓库的 `docker/` 文件夹里），放进一个新文件夹（例如 `xexam`）。只需要这一个文件。最简单的办法：在 GitHub 上打开这个文件，点 **Download raw file**。也可以用命令行：

```bash
curl -fLO https://raw.githubusercontent.com/Yumin-Space/xexam/main/docker/docker-compose.yml
```

在 Windows PowerShell 里要写 `curl.exe`，而不是 `curl`。镜像是公开的：拉取它们不需要账号，也不需要 `docker login`。

**2. 启动。** 在 `docker-compose.yml` 所在的文件夹里运行：

```bash
docker compose up -d
```

这会拉取三个镜像，并启动**三个容器**：`xexam-frontend`（Nginx，唯一能从外面连到的）、`xexam-backend`（Rust，在不能上网的私有网络里）和 `xexam-ai-service`（Rust，AI 服务；唯一能连到互联网的容器，而且只用来调用管理员设置的 AI 服务商）。它每 25 秒向后端报告一次，所以 Xexam 知道 AI 能不能用。没有 `ai-service`，Xexam 也照样能用，只是没有 AI 对话，**AI 设置** 里会写明 ai-service 没有运行。

**3. 登录。** 在同一台机器上用浏览器打开 <http://localhost:8765>，用用户名 `admin`、密码 `admin` 登录。Xexam 会接着要求你设置自己的密码：请马上设置，因为在那之前，能打开这个页面的人都能用默认密码登录。

**4. 导入题库，开始考试。** 打开菜单（右上角三条横线的按钮），选 **Question banks**（中文界面里叫 **题库管理**），导入你的 Excel 工作簿，然后在导入成功的提示里点 **Start an exam**（**去考试**），或者在菜单里选 **Exam & practice**（**考试&练习**）：见 [第一场考试](../docs/zh-CN/usage.md#1-第一场考试)。界面一开始是英语；在 **Settings** → **Language**（中文界面里是 **设置** → **语言**）里换成中文或日语。

**5. AI 对话（可选）。** 在你设置之前 AI 是关闭的：菜单 → **AI 设置**（它会显示 ai-service 有没有连接），选择服务商，填好它的地址和密钥，从列表里选一个模型，点 **测试**，再开启 **AI+ 功能**。管理员马上就能使用 AI 对话；其他用户要等你在 **用户管理** 里为他们开启 **AI+ 功能**（只有 ai-service 已连接、而且 AI+ 功能已开启时，那里才会出现这个开关）。具体步骤见 [docs/zh-CN/usage.md 第 17 节](../docs/zh-CN/usage.md#17-ai-设置)。

| 操作 | 命令 |
|---|---|
| 更新到最新版本 | 先 `docker compose pull`，再 `docker compose up -d`（请先看 [升级](#升级)） |
| 固定在某个版本 | 把 `docker-compose.yml` 里三个镜像的 `:latest` 都改成 `:v3.9.1`，再 `docker compose up -d` |
| 查看状态 | `docker compose ps`（三个容器都应该是 `healthy`） |
| 停止 / 再启动 | `docker compose stop` / `docker compose start` |
| 看日志 | `docker compose logs -f backend` 和 `docker compose logs -f ai-service`（管理员也可以在菜单里打开 **系统日志**；那里也显示 AI 服务的日志） |
| 看现在是哪个版本、什么架构 | 浏览器打开 <http://localhost:8765/api/info> |

> ⚠️ **不要运行 `docker compose down -v`**：`-v` 会把两个数据卷一起删掉：`xexam_backend_data`（题库、用户、学习记录和设置）和 `xexam_ai_data`（AI 设置、加密的密钥和解密用的密钥文件、对话和记忆）。

- **从手机或另一台电脑访问**，或者**通过 Cloudflare Tunnel 从互联网访问**：见 [docs/zh-CN/deployment.md](../docs/zh-CN/deployment.md) 第 4 节。
- **从源码构建镜像**（改代码时用）：在克隆的仓库里运行 `docker compose -f docker/docker-compose.build.yml up -d --build`，见 [docs/zh-CN/deployment.md](../docs/zh-CN/deployment.md) 第 2 节。
- **备份**：`docker compose exec backend xexam-backend backup` 可以在 Xexam 运行时写出主数据库的完整副本（v3.8）。要备份全部内容（包括 AI 数据），请停止 Xexam，把两个数据卷打包。命令见 [docs/zh-CN/database.md](../docs/zh-CN/database.md) 第 5 节。AI 卷里还有用来解密已保存的 AI 密钥的密钥文件，所以它的备份要像密钥本身一样妥善保管。

---

## 配置

默认设置在一台电脑上直接能用，不需要配置。要改的时候，在 `docker-compose.yml` 旁边建一个 `.env` 文件（克隆的仓库里是 `docker/.env`；模板见 [`.env.example`](../docker/.env.example)），然后再运行一次 `docker compose up -d`。不需要改 compose 文件本身。

| `.env` 里的名字 | 默认 | 作用 |
|---|---|---|
| `XEXAM_BIND` | `127.0.0.1:8765` | 监听的地址和端口，写成 `IP:端口`。默认只有本机能连；`0.0.0.0:8765` = 网络里别的机器也能连。⚠️ 只写端口号（如 `8766`）= 所有网卡都能连 |
| `XEXAM_ALLOWED_HOSTS` | 空 | 允许用哪些域名 / IP 打开 Xexam，用逗号、空格或分号分隔，例如 `xexam.example.com,192.168.1.20` |
| `XEXAM_ALLOWED_ORIGINS` | 空 | 反向代理把 Host 改写成源站地址时才需要：填你的公网域名（带 `https://`） |
| `XEXAM_ALLOW_ANY_HOST` | `0` | `1` = 不再检查 Host（只在前面已经有身份验证时用） |
| `XEXAM_PARSE_TIMEOUT_SECS` | `30` | 解析一份 Excel 的最长时间（秒，1 到 80） |
| `XEXAM_SQLITE_JOURNAL` | 不设（WAL） | `delete` 让 SQLite 继续用以前的 DELETE 日志，只在数据卷放在特殊的存储上时用（网络文件系统，或者绑定挂载进 Docker 的 Windows 文件夹） |
| `XEXAM_COOKIE_SECURE` | 不设 | `1` = 会话 Cookie 总是带 `Secure`；只在总是通过 HTTPS 访问 Xexam 时用 |
| `XEXAM_LOG` | 不设（`info`） | 后端的日志过滤，例如 `debug`；为空 = `info` |
| `TZ` | 不设（宿主机的时区） | Xexam 显示的时间、主页的“今天”和 AI 用量统计里的日期所用的时区，例如 `TZ=UTC` |
| `XEXAM_AI_SECRET_KEY` | 不设（AI 卷里的一个密钥文件） | 加密已保存的 AI 服务商密钥所用的密钥：32 字节，写成 64 个十六进制数字或 base64，例如用 `openssl rand -base64 32` 生成。设置它可以让这个密钥和 AI 卷分开存放，这样只拿到那个卷的副本也解不开密钥。它改了或丢了，就要在 **AI 设置** 里重新输入 AI 密钥 |
| `XEXAM_INTERNAL_TOKEN` | 不设（ai_auth 卷里的一个随机令牌） | 后端和 AI 服务共用的令牌；compose 文件把同一个值传给两者。至少 32 个可打印的 ASCII 字符，不能有空格，例如用 `openssl rand -hex 32` 生成。AI 服务自己对后端的调用（例如它的状态报告）也用它来认证。不符合这个规则的值会让 AI 对话无法使用：**AI 设置** 里会写明 ai-service 无法连接，原因写在一行日志里 |
| `XEXAM_AI_LOG` | 不设（`info`） | AI 服务的日志过滤，和 `XEXAM_LOG` 一样 |
| `XEXAM_AI_SQLITE_JOURNAL` | 不设（WAL） | `delete` 用于 AI 数据库，和 `XEXAM_SQLITE_JOURNAL` 一样 |
| `XEXAM_TRUSTED_PROXIES` | `10.0.0.0/8,172.16.0.0/12,192.168.0.0/16`（内网地址段） | Nginx 信任其 `CF-Connecting-IP` 和位置头的代理，这样限速、IP 列和所在地指的就是访客本人。默认值适合封闭的内网（宿主机或内网另一台机器上的 `cloudflared` 不用设置）。可以缩小范围（例如 `172.31.254.2`，只信任自带的 `cloudflared`），写 `none` = 谁都不信任；留空或空值就是默认值（见 [deployment](../docs/zh-CN/deployment.md) 的 3.5 节） |
| `XEXAM_REAL_IP_HEADER` | `CF-Connecting-IP` | 带访客地址的头：`CF-Connecting-IP`、`X-Forwarded-For` 或 `X-Real-IP` |
| `TUNNEL_TOKEN` | 不设 | 可选的自带 `cloudflared` 服务的令牌（`docker compose --profile tunnel up -d`） |

时间跟随宿主机的时区，因为 compose 文件把宿主机的 `/etc/localtime` 挂载进了后端和 AI 服务。宿主机上没有这个文件时，以及在 Docker Desktop（Windows、macOS）上（它的虚拟机通常用的是 UTC），请看 [docs/zh-CN/deployment.md](../docs/zh-CN/deployment.md) 第 3.1 节。每个选项的说明都在那份文档的第 3 节。AI 服务商、它的地址、密钥和模型不在这里设置，而是在程序的 **AI 设置** 里设置。

---

## 升级

每次升级端口都保持不变：先 `docker compose pull`，再 `docker compose up -d`。**从 v1.3 或更早升级到 v1.4 时卷会改名**（`xexam_data` → `xexam_backend_data`，`xexam_link` → `xexam_ai_auth`），在把旧数据复制过去之前，Xexam 会以空数据库启动：1. `docker compose down`；2. `docker run --rm -v xexam_data:/from:ro -v xexam_backend_data:/to alpine sh -c 'find /to -mindepth 1 -delete && cp -a /from/. /to/'`；3. `docker compose up -d`（Portainer 里用同样的方法，把 `xexam_data` 的内容复制到 `xexam_backend_data`）。旧卷会一直保留，直到你手动删除。**从 v3.7 或更早的版本升级** 时，两个数据库都在第一次启动时转换，转换前各自先写一份副本；数据库很大时可能要几分钟。从 v3.8 升级时只转换主数据库，同样先写副本：多一张保存学习日的新表。三个镜像请一起升级，还开着 Xexam 的设备请刷新一次。请先备份；各版本的步骤、备份副本和所有回滚方法见 [docs/zh-CN/migration.md](../docs/zh-CN/migration.md)。

---

## 文档

| 文档 | 内容 |
|---|---|
| [使用说明](../docs/zh-CN/usage.md) | 每个页面、考试和练习、学习记录、设置、Excel 格式、导入、用户和登录、系统日志、AI 对话和 AI 设置、iPhone |
| [部署](../docs/zh-CN/deployment.md) | 启动、配置、时区、从手机和局域网访问、Cloudflare Tunnel、AI 服务商、备份、健康检查、日志、恢复 |
| [迁移与回滚](../docs/zh-CN/migration.md) | 每一条升级路径，以及它的检查和回退 |
| [数据库](../docs/zh-CN/database.md) | 主数据库和 AI 数据库的表、题目 id、备份和恢复、schema 迁移 |
| [安全](../docs/zh-CN/security.md) | 威胁模型、Host / Origin 守卫、登录和锁定、权限、上传检查、Nginx 的限制；AI 服务：身份、加密的密钥、管理员能看到什么 |
| [架构](../docs/zh-CN/architecture.md) | 前端、Nginx、后端和 AI 服务怎样配合、数据边界、目录结构、请求的流程 |
| [API](../docs/zh-CN/api.md)（[OpenAPI](../docs/en/openapi.yaml)，英文） | 每个接口、AI 路由和它们的事件流、谁可以调用、错误 |
| [开发](../docs/zh-CN/development.md) | 构建和测试（后端、AI 服务、前端）、截图和图标工具、CI 和发布 |

---

## 许可证

Xexam 以 [MIT 许可证](../LICENSE) 发布。Copyright (c) 2026 Yumin-Space.

许可证适用于本仓库里的软件。仓库里没有任何考试题目：你导入的题库是你自己的文件，你要自己确认有权使用它们。

---

## 更新日志

每个版本的变化（最新的在前）见 [docs/zh-CN/changelog.md](../docs/zh-CN/changelog.md)。
