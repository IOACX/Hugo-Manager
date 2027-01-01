# Hugo Manager

[English](README.en.md) · [Markdown 使用指引](docs/Markdown-使用指引.md)

Hugo Manager 是 Windows 和 macOS 上的 Hugo 博客编辑器。你可以在本地写 Markdown、整理图片、配置主题和站点图标，预览后再把选中的改动同步到 Git 仓库。

## 安装

| 系统 | 安装包 | 使用方式 |
| --- | --- | --- |
| Windows x64 | `HugoManager-Windows-x64-Setup.exe` | 双击安装，在开始菜单打开 HugoManager |
| macOS，Apple 芯片 | `HugoManager-macOS-arm64.zip` | 解压，将 Hugo Manager.app 拖入「应用程序」 |
| macOS，Intel | `HugoManager-macOS-x64.zip` | 解压，将 Hugo Manager.app 拖入「应用程序」 |

在 Mac 的「关于本机」查看芯片或处理器。默认打包脚本只做 macOS 临时签名，未经 Apple 公证，系统可能阻止打开。Windows 安装包未做发布者签名。请使用可信来源的构建。

安装包内含 Hugo Extended 和 Dart Sass。同步功能需要另行安装 [Git](https://git-scm.com/downloads)。已有远端博客时，先把源码仓库克隆到本地，使用子模块主题时可运行 `git clone --recurse-submodules 仓库地址`。

## 第一次使用

1. 点击「选择博客目录」。打开含有 `hugo.toml` 的站点根目录，或选一个空文件夹创建站点。请先备份已有博客，编辑会直接修改本地文件。
2. 新博客默认启用内置 [Kanso](https://github.com/IOACX/hugo-theme-kanso)，自动创建归档、友链和关于页面。已有博客可在「主题 → 安装内置 Kanso」离线安装，预览后手动启用。已有主题不会被覆盖。在「设置 → 博客设置」填写标题、网址和版权信息，选择站点图标并保存。检查主题是否使用了这些设置。
3. 在「文章」点击「新建」，填写标题、日期和正文，保存草稿。导入的图片放在站点的 `static/images/`，同步时记得同时选择图片。
4. 点击「站点预览」查看排版和链接。准备上线时取消草稿并保存。预览只在本地运行。
5. 在「同步 → 基础配置」设置远端，在「Git 记录」查看提交。同步前检查文件差异，勾选要提交的内容，再提交并推送。首次同步新站时请包含 `themes/kanso/`、`content/` 和 `hugo.toml`。部署结果请在托管平台查看。

在图片库或编辑器勾选「转为 WebP」，新导入、拖放或粘贴的本地静态 PNG、JPEG 和 AVIF 将按 82% 质量保存为 WebP。默认关闭，两个入口共享并记住选择。原文件、已有图片、动图、GIF、ICO 和 WebP 均保持不变。

## 发布时间与更新时间

在文章设置的「发布与时间」里，发布时间写入 `date`。「设置更新时间」默认关闭。勾选时会填入当前时间，也可以自行选择日期和时间，或点击旁边的「此刻」。保存后写入 `lastmod`，保留时区偏移，发布时间不变。修改正文不会自动刷新这个时间。

已有更新时间的文章会自动勾选。取消勾选并保存会移除该字段，草稿自动保存也会应用这个改动。站点是否显示更新日期由主题决定。内置 Kanso 默认只在更新日期与发布日期不同时显示。

## GitHub 同步

- 博客根目录应为 Git 仓库。选择 GitHub，仓库名称填 `alice/blog`，分支填实际目标分支，例如 `main`。提交用户名和邮箱用于署名。
- 可用系统凭据或 SSH。没有凭据管理器时，选「GitHub 令牌 → 在 GitHub 创建令牌」。只选博客仓库，授予 Contents 读写权限。把令牌粘贴到「个人访问令牌」，检测连接后保存。切勿把令牌写进地址、文章或仓库。
- 推送后，在托管平台查看构建结果。同步到公开仓库会立即公开文章源码和图片。

## 从源码运行

使用 Node.js 24 和 npm，在本目录执行以下命令。开发环境需自行安装 Hugo Extended 和主题所需的 Dart Sass。

```sh
npm ci
npm start
```

- `npm run build` 执行类型检查并生成 `dist/`。
- Windows 安装 NSIS 3，将 `makensis` 加入 PATH，然后运行 `npm run make:win`。
- macOS 安装 Xcode 命令行工具后运行 `npm run make:mac`，生成两种架构的应用压缩包。
- 安装包输出到 `out/`。首次打包会下载并校验 Electron、Hugo 和 Dart Sass。可用 `HUGO_MANAGER_CACHE` 指定下载缓存目录。对外分发 macOS 应用前请完成 [Developer ID 签名与公证](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)。

## AI 继续开发指南

本目录可独立构建。先读 `package.json` 和 `src/contracts.ts`。从 `src/ui/main.tsx` 定位界面入口，通过 `src/main/preload.ts` 跟到 `src/main/main.ts` 的处理函数。文章和 YAML 读写在 `src/main/posts.ts`，时间处理在 `src/date-time.ts` 与 `src/ui/post-time.tsx`，插入链接的弹窗在 `src/ui/link-picker-modal.tsx`。新站从 `src/main/kanso/` 复制内置主题。

可将下面的说明连同具体需求交给 AI。

> 请先阅读 README，复现【问题】，实现【预期行为】并保留已有改动。只修改源文件，界面文案同时提供简体中文和英文。保持 Electron 的上下文隔离，文件操作由主进程完成。使用临时博客和本地 Git 仓库验证，不读取用户的真实令牌或推送到线上。完成后列出改动文件、验证结果和限制。

1. 使用 Node.js 24，首次运行 `npm ci`，修改后运行 `npm run build` 和 `npm start`。
2. 在空目录创建站点并保存一篇草稿，重开后检查正文、YAML 注释和日期时区。验证长标题和标签可换行、更新时间开关独立于发布时间、图片保存在站点内。
3. 按目标系统重新打包，检查 `out/` 的文件名和应用内容。源码仓库不应包含构建产物、凭据或个人博客数据。
