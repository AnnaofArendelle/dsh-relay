<p align="center">
  <img src="icon.svg" width="96" alt="DSH Relay">
</p>

<h1 align="center">DSH Relay</h1>

<p align="center">
  <strong>面向 DeepSeek Harness 的会话运行与配置工具集</strong><br>
  会话通知 · 报错自动继续 · 原生请求重试 · 定量上下文压缩 · 模型配置管理
</p>

<p align="center">
  <a href="https://github.com/AnnaofArendelle/dsh-relay/actions/workflows/ci.yml"><img src="https://github.com/AnnaofArendelle/dsh-relay/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/AnnaofArendelle/dsh-relay/releases"><img src="https://img.shields.io/github/package-json/v/AnnaofArendelle/dsh-relay?label=version" alt="version"></a>
  <img src="https://img.shields.io/badge/DSH-0.2.2--rc.5-blue" alt="DSH 0.2.2-rc.5">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-blue" alt="License: AGPL-3.0"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文
</p>

**DSH Relay** 是一个可安装的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 插件包，为长时间运行的 Agent 任务提供状态通知、失败处理、上下文维护和模型配置入口——包括 WebDAV 备份。它从通知插件发展而来，但功能早已不再局限于通知。

> **命名与兼容性**：仓库名为 `dsh-relay`。为保持现有安装兼容，内部包名 `@local/notify-desk`、插件 ID `notify-desk`、路由前缀 `/plugin/notify-desk/` 保持不变。

## 目录

- [功能概览](#功能概览)
- [快速开始](#快速开始)
- [安装](#安装)
- [使用指南](#使用指南)
- [配置参考](#配置参考)
- [通知与隐私边界](#通知与隐私边界)
- [常见问题](#常见问题)
- [项目结构](#项目结构)
- [开发与贡献](#开发与贡献)
- [许可证](#许可证)

## 功能概览

- 🔔 **会话通知**：主会话完成、失败、停止或需要输入时提醒，点击返回对应会话。
- 🔁 **报错自动继续**：符合条件的失败后追加一次续跑轮次（默认关闭，受次数与时间限制）。
- 🚦 **原生请求重试**：按服务商配置 DSH 的请求级重试策略，持久保存。
- 🗜️ **定量上下文压缩**：按步数或轮数阈值，在当前 Agent 运行中压缩，不取消轮次。
- 📊 **压缩统计**：输入框底栏显示上次成功压缩后的步数/轮数。
- 📦 **模型配置 YAML**：把全部服务商配置显示为一段 YAML，可查看、复制、应用。
- ☁️ **WebDAV 备份**：把 YAML 备份到自己的 WebDAV 服务器，或拉取回来审阅应用。

### 三种机制的区别

- **原生请求重试**：重试一次失败的模型请求，不创建新的聊天轮次。
- **报错自动继续**：当前轮次失败后，由插件追加续跑消息，开始新轮次。
- **上下文压缩**：在原轮次的安全边界等待压缩，随后沿原 Agent 执行循环继续；不会取消当前轮次，也不会发送插件续跑消息。

## 快速开始

1. 打开 DSH 的 **插件 → 添加插件**，粘贴：

   ```text
   https://github.com/AnnaofArendelle/dsh-relay.git
   ```

2. 审阅源码并安装，在需要时启用 **DSH Relay**。
3. 打开模型菜单 → **完成后通知**，授权系统通知并发送测试通知。

完整选项见 [安装](#安装) 与 [配置参考](#配置参考)；命令行与本地目录安装也在那里。

## 安装

### 环境与兼容性

- DSH Web GUI，且 **DSH 服务端**能访问 GitHub；公开仓库安装不需要 token。
- 开发与运行核对的版本是 **DSH `0.2.2-rc.5`**，其他版本未验证。包未声明 `engines.dsh`——**允许安装不代表兼容已验证**。
- 系统通知需要受信任的 HTTPS（或本地回环）及浏览器、系统授权。
- 安装无需构建或发布 npm 包。YAML 编辑器随插件提供，打开 YAML 模式时从 DSH 本机服务加载，不依赖 CDN。

### Web GUI

1. **插件 → 添加插件**，输入上面的仓库地址。
2. 审阅源码并安装，启用 **DSH Relay**（旧版本可能显示 *Notify desk / 通知台*）。
3. 按安装结果执行重启要求；控件未出现则刷新页面。
4. 在模型菜单 → **完成后通知** 中授权系统通知并发送测试通知。

### 命令行

在运行 DSH 的机器上，针对服务 Web GUI 的 profile：

```sh
dsh plugin --profile web add https://github.com/AnnaofArendelle/dsh-relay.git
```

### 本地链接

在 **DSH 服务端**克隆后，在“添加插件”中输入绝对服务端路径：

```sh
git clone https://github.com/AnnaofArendelle/dsh-relay.git /path/to/dsh-relay
```

链接安装期间必须保留该目录。安装与配置作用于当前 DSH profile。

## 使用指南

### 会话通知与自动继续

两项开关都在模型菜单中，默认通知开启、自动继续关闭。完成通知含最终回复预览；提问打开即提醒，只含问题与选项文字，绝不代答。点击通知返回会话；面板显示 **自动通知：已连接** 表示事件流已连接。会话开关保存在 Host 内存——新会话采用默认值，重启恢复默认。自动继续在正常完成、等待输入、用户停止、重试耗尽或超时时终止。子智能体会话不独立通知或续跑，由主会话处理。

### 定量上下文压缩

在 **设置 → 模型** 中启用，选择单位、阈值与范围。

- **步数模式**：在下一模型步骤前等待原生 `compactRegion` 完成，处于同一开放轮次；最后一步由可等待的 `agent/turn-stopping` 钩子处理。
- **轮数模式**：在正常轮次收尾时检查并在提交前压缩——不制造新轮次、不重复计数。
- **失败处理**：没有安全历史选区或摘要失败时，保留原历史并继续运行；同一边界不会重复尝试。
- **范围只限制触发**：计数覆盖整个会话自上次成功压缩以来的工作量，不是按服务商的计数器。计数只在成功压缩后清零（手动或自动）。

> **原生自动策略的取舍**：安装补丁启用 `dsh-compaction-basic` 并设置 `auto: false`，使调度阈值保持触发权。自 1.7.0 起，插件为非匹配路由补回步间压力压缩、为所有路由补回上下文溢出恢复；仅原生模型切换预检不可用——切换失败会由溢出恢复自动补救。关闭调度开关不会撤销补丁。采用前请审阅 [cordis.patch.yml](cordis.patch.yml)。

### 原生模型请求重试

在 **设置 → 模型 → 模型请求重试次数** 中选择服务商，选有限次数（正整数）或无限后保存。次数是初次请求失败后的额外尝试。有限模式修改 `retryPolicy.maxRetries`，保留符合条件的错误码与退避；无限使用 DSH 的 `always` 模式，会重试**所有**失败（包括错误凭据）直到成功或停止。配置持久保存；已发出的请求可能沿用捕获的策略。支持可识别的 pi-ai、DeepSeek API key 与 DeepSeek account 配置；表达式配置不会被改写。

**无限重试可能产生持续请求费用**，它不是故障修复机制。

### 模型配置 YAML 与 WebDAV 备份

**设置 → 模型 → YAML 模式** 把所有已配置服务商显示为一段 YAML：

- **显示明文密钥** 重新读取并填入解析后的 `apiKey`；默认遮盖且只读。
- **应用 YAML** 先把粘贴的密钥写入 DSH 凭据存储，再通过配置编辑器写配置。
- **重新加载** 读取当前 profile 并丢弃未保存文本。

YAML 模式内折叠的 **WebDAV 备份** 区块经由 owner 鉴权的 Host 路由代理你自己的 WebDAV 服务器（浏览器无法直连 WebDAV——对方不返回 CORS 头）：

- **备份始终包含明文 API 密钥**（上传前有确认框）；「明文显示密钥」开关只切换编辑器里是否显示，不影响上传内容。
- 文件名支持 `{timestamp}` 生成带时间的快照；最近一次备份的具体文件名会被记录为默认拉取目标。
- **从 WebDAV 拉取**后，原来的 YAML 高亮编辑器直接显示草稿：绿色 `+` 是新增，红色 `−` 是只供对照的旧行。打开「明文显示密钥」可以就地修改，差异随编辑更新。点一次「应用 YAML」才会写入配置和备份中的密钥，无需先采用；「撤销拉取」恢复之前的草稿。
- 隐藏密钥时，编辑器以只读方式显示去掉 `apiKey` 的内容。即使可见部分相同，密钥也可能不同。红色表示文本差异，不是强制删除指令：应用时仍合并对象并替换数组，未列出的对象字段保留。
- **上传响应中断**：自 1.9.1 起，PUT 超时／连接异常后只进行一次新的只读 GET 核验（15 秒期限、512 KiB 流式上限）。只有完整 HTTP 200 响应且字节与本次 YAML 完全一致才确认成功、更新最近备份时间。文件不存在、内容不同或无法读取时返回 `webdav-upload-unconfirmed`（结果未确认），不更新上次成功时间、不盲目重传 PUT。DNS、TLS、超时和网络错误按固定文案分类，不返回可能包含凭据的原始诊断。
- 服务器地址强制 `https://`（仅 loopback 允许 http），拒绝 URL 内嵌 `user:pass`；WebDAV 密码保存在 DSH 凭据记录中——不进配置、永不回传。

> **谨慎备份**：明文备份意味着 API 密钥离开本机并存储在 WebDAV 服务器上。请先确认该服务器的信任与访问控制；明文 YAML 不应粘贴到公开 issue 或提交进 Git。

## 配置参考

配置位于 profile 的 `notify-desk` 条目；请通过 DSH 的配置入口修改，不要把服务端凭据复制进仓库。

| 配置项 | 默认值 | 含义 |
| --- | --- | --- |
| `notifyByDefault` | `true` | 新会话的通知默认状态 |
| `autoContinueByDefault` | `false` | 新会话的报错自动继续默认状态 |
| `maxAutoRetries` | `5` | 一次自动继续事件允许追加的轮次上限 |
| `autoRetryTimeoutMinutes` | `20` | 一次自动继续事件的时间上限（分钟） |
| `autoRetryDelayMs` | `1500` | 失败后追加续跑消息前的等待（毫秒） |
| `autoCompactionEnabled` | `false` | 是否启用定量压缩 |
| `autoCompactionUnit` | `steps` | `steps` 或 `turns` |
| `autoCompactionInterval` | `20` | 正整数阈值 |
| `autoCompactionScope` | `global` | `global`、`provider` 或 `model` |
| `autoCompactionProvider` | 空字符串 | 作用范围的服务商标识 |
| `autoCompactionModel` | 空字符串 | 精确模型范围的模型标识 |
| `webdavUrl` / `webdavUsername` / `webdavDirectory` / `webdavFilename` | 见 [webdav-settings.js](webdav-settings.js) | WebDAV 目标；密码是凭据记录，不进配置 |

定量压缩与 WebDAV 设置通过 DSH 配置编辑器持久保存——与会话通知／自动继续的内存开关不同。路由下拉框存在已知配置结构限制，空列表不代表 DSH 没有可用模型。

## 通知与隐私边界

- 正文预览最多 1,200 个 Unicode 字符；不含思考过程、工具结果或已提交答案。可识别的密钥格式会被遮盖——**这不是通用秘密检测器**。锁屏可见性由系统设置决定。
- 通知需要页面或 DSH PWA 保持连接；Android 可能挂起后台页面。**不支持关闭应用后的 Web Push**。PWA 安装由 DSH 自身提供。
- 通知 Service Worker 作用域限定 `/plugin/notify-desk/`，不拦截请求、不缓存页面。
- 敏感 Host 路由在两种路由接口上都要求 owner 身份；匿名 worker 不提供会话数据。

## 常见问题

**为什么插件要关闭压缩后端的自动监听？**
为了让调度的步数/轮数阈值成为真正的触发条件——原生压力压缩通常会抢先触发并清零计数。自 1.7.0 起，插件补回了压力兜底与溢出恢复；详见[取舍说明](#定量上下文压缩)。

**压缩计数是按服务商或模型分别计的吗？**
不是。它统计整个会话自上次成功压缩以来的工作量；范围设置只决定触发位置。

**WebDAV 备份包含我的 API 密钥吗？**
包含——始终包含，且上传前有确认框，因为这样才能恢复。可见性开关只影响编辑器显示。拉取的文档需手动应用，密钥会进入 DSH 凭据库。

**支持哪些平台？**
回归测试与真实 Web 接口检查在 Linux s390x（本机安装）与 Linux x86-64（官方 npm DSH、CI、Codespaces）通过。其他 DSH 版本与平台未验证。

**有关闭应用后的 Web Push 吗？**
没有。见[通知与隐私边界](#通知与隐私边界)。

## 项目结构

| 文件 | 职责 |
| --- | --- |
| [index.js](index.js) | Host 入口：会话结果、通知事件流、报错自动继续 |
| [client.js](client.js) | Client Slots、设置控件、统计弹层与通知显示 |
| [auto-compaction.js](auto-compaction.js) | 定量压缩调度、原生运行中压缩、持久统计投影 |
| [native-retry-settings.js](native-retry-settings.js) | 服务商请求级重试配置 |
| [config-file-settings.js](config-file-settings.js) | 模型配置与凭据的导入／导出 |
| [webdav-settings.js](webdav-settings.js) | YAML 视图的 WebDAV 备份／拉取代理 |
| [notification-content.js](notification-content.js) | 通知正文提取、裁剪、已知敏感格式遮盖 |
| [sw.js](sw.js) | 系统通知显示与点击导航 |
| [web-auth.js](web-auth.js) | 新旧 Web 路由接口的 owner 鉴权适配 |
| [config.js](config.js) | 插件配置 schema |
| [runtime-schema.js](runtime-schema.js) | 从插件依赖或 DSH 安装解析运行时库 |
| [cordis.patch.yml](cordis.patch.yml) | 安装条目、默认配置与压缩后端策略 |
| [package.json](package.json) | 包清单、Client 声明与测试脚本 |

## 开发与贡献

欢迎 bug 报告、文档改进和聚焦的 Pull Request。报告问题时请提供：

1. DSH 版本、插件提交与浏览器／设备信息。
2. 复现步骤、调度范围与期望结果。
3. 脱敏的错误或会话事件片段——不要公开完整会话、API key 或明文 YAML。

测试：`npm test`；`npm run test:integration` 会把本 checkout 安装到独立临时 profile 并演练真实 Web 接口（脱敏证据、无模型凭据）。[CI 工作流](.github/workflows/ci.yml)在 Linux x86-64 上针对官方 npm DSH 运行两者。

编辑器开发：修改 [CodeMirror 编辑器源码](editor/index.js) 后运行 `npm --prefix editor ci --ignore-scripts`、`npm --prefix editor run build`、`npm --prefix editor run check`，一并提交生成的 [编辑器包](client.yaml.js) 和[第三方许可](editor/THIRD-PARTY.txt)。CI 检查客户端变量引用、编辑器状态和构建一致性。接口测试不能代替浏览器中的实际交互和主题检查。

## 许可证

本项目以 [GNU Affero General Public License v3.0](LICENSE) 发布。AGPL-3.0 是强互惠许可证：若你修改了 DSH Relay 并让用户通过网络与之交互，第 13 条要求向这些用户提供你所修改版本的对应源代码。
