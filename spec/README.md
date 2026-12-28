# DLUT Online 功能规范

DLUT Online 支持三个校区的第一人称漫游，按部署方式自动进入[单人模式或多人模式](multiplayer.md#单人模式与多人模式)。浏览器负责显示和输入，Go 服务管理游客、移动、传送与校区聊天。

| 功能 | 负责的行为 |
| --- | --- |
| [界面架构](ui.md) | DOM、Canvas 2D 与 Three.js 的绘制分工、输入和状态同步 |
| [第一人称与地图](navigation.md) | 入口地址、初始视角、键鼠与触屏操作、碰撞与传送 |
| [游客与多人通信](multiplayer.md) | 访客身份、权威位置、快照传输、聊天和重连 |
| [校园数据](campus.md) | 坐标、建筑与地面来源、校区差异、地图索引 |
| [流式加载](streaming.md) | 远景体块、请求顺序、细节替换、资源释放与失败处理 |
| [场景渲染](rendering.md) | 天空、光照、水面、阴影、后处理与分辨率 |

## 运行流程

[地图构建工具](../scripts/campus.ts)从各校区的 Blender 场景生成建筑模型、地图索引和植被分块。[页面入口](../src/main.ts)按地址选择校区，读取索引后创建场景。静态站点由浏览器处理移动与传送。[游戏服务](../server/)托管站点时，服务端读取同一份索引，校验客户端输入并同步玩家位置。

## 目录

| 路径 | 用途 |
| --- | --- |
| [index.html](../index.html) | 站点入口 |
| [src/](../src/) | 漫游逻辑、输入与渲染 |
| [server/](../server/) | 独立 Go 模块，使用 PocketBase 和 Gorilla WebSocket |
| [campuses/](../campuses/) | 每个校区一个本地 Blender 文件 |
| [scripts/](../scripts/) | [编辑与导出校区](campus.md#编辑校区)、构建地图索引和植被分块 |
| `references/` | 本地原始参考资料，来源见[署名说明](campus.md#资料来源) |
| [assets.json](../assets.json) | 校园资源包的发布标签与 SHA-256 |
| `public/` | 静态文件，Git 忽略其中自动生成的 `campuses/` |
| `.cache/` | 校区构建记录和下载缓存 |
| `dist/` | 单机与联机共用的完整站点 |

## 本地运行

使用 Node.js 24–26 和 pnpm 11.6.0，在根目录执行 `pnpm install --frozen-lockfile`。按[校园资源规则](campus.md#构建与加载)准备输入。首次发布资源前可直接使用 Blender 5.1 和三个校区源文件，或将已有资源包放到 `.local/campuses.zip`。

| 根目录命令 | 作用 |
| --- | --- |
| `pnpm dev` | 准备校园资源并启动 Vite 单机开发 |
| `pnpm build` | 增量更新校园资源并构建站点到 `dist/` |
| `pnpm build:assets` | 按需生成分发包 `.local/campuses.zip` |
| `pnpm preview` | 本地预览构建后的单机站点 |
| `pnpm dev:server` | 使用 Go 1.27 启动[联机站点](http://127.0.0.1:8415/)，需要先构建 `dist/` |
| `pnpm build:server` | 编译服务端到 `.local/bin/` |
| `pnpm test` | 前端类型检查、Go 测试和 vet |
| `pnpm build:web` | CI 只编译客户端到 `.local/client-check/`，无需校园资源 |

修改 Blender 场景或通行规则后重启 Vite 即可更新单机开发站点。联机环境还需重新执行 `pnpm build` 并重启 Go 服务，确保双方使用相同的通行网格。

## 部署

**单人模式** 将 `dist/` 的内容发布到静态站点根路径，确保 `index.html` 和 `campuses/` 同级。EdgeOne 或 Vercel 从 Git 构建时使用 `pnpm build` 和输出目录 `dist`，构建环境需要能获取资源包。首次发布资源前可直接上传本地构建的站点。

**多人模式** 将 `server`（Windows 下为 `server.exe`）与 `dist/` 放在同一工作目录，在该目录执行 `./server serve --http=127.0.0.1:8415`。可用 `--dist` 和 `--dir` 指定站点与数据目录。持久化保存默认的 `.local/pb_data_3d/`，其中含数据库和游客密钥。反向代理需转发天气接口的普通 HTTP 请求，保留地图索引的 `X-DLUT-Multiplayer` 响应头，并支持 HTTPS 和 `/api/game/{campus}` 的 WebSocket 升级。

单人模式的浏览器或多人模式的 Go 服务需要能访问 `https://api.open-meteo.com` 和 `https://air-quality-api.open-meteo.com`。免费接口适用于[非商业用途](https://open-meteo.com/en/terms)。
