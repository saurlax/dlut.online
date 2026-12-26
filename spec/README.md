# DLUT Online 功能规范

DLUT Online 支持三个校区的第一人称多人漫游。浏览器负责显示和输入，Go 服务管理游客、移动、传送与校区聊天。

| 功能 | 负责的行为 |
| --- | --- |
| [第一人称与地图](navigation.md) | 入口地址、初始视角、键鼠与触屏操作、碰撞与传送 |
| [游客与多人通信](multiplayer.md) | 访客身份、权威位置、快照传输、聊天和重连 |
| [校园数据](campus.md) | 坐标、建筑与地面来源、校区差异、地图索引 |
| [流式加载](streaming.md) | 远景体块、请求顺序、细节替换、资源释放与失败处理 |
| [场景渲染](rendering.md) | 天空、光照、水面、阴影、后处理与分辨率 |

## 运行流程

[地图构建工具](../scripts/campus.ts)从各校区的 Blender 场景生成建筑模型、地图索引和植被分块。[页面入口](../src/main.ts)按地址选择校区，读取索引后创建场景并连接[游戏服务](../server/)。服务端读取同一份索引，校验客户端输入并同步玩家位置。

## 目录

| 路径 | 用途 |
| --- | --- |
| [index.html](../index.html) | 站点入口 |
| [src/](../src/) | 漫游逻辑、输入与渲染 |
| [server/](../server/) | Go、PocketBase 和 Pion 实时通信 |
| [campuses/](../campuses/) | 每个校区一个本地 Blender 文件 |
| [scripts/](../scripts/) | [编辑与导出校区](campus.md#编辑校区)、构建地图索引和植被分块 |
| `references/` | 本地原始参考资料，来源见[署名说明](campus.md#资料来源) |
| `dist/` | 服务端使用的站点和地图索引 |

## 本地运行

准备 Node.js 24–26、pnpm 11.6.0、Go 1.27 和 Blender 5.1，按[校园数据](campus.md)放好三个本地源文件。在仓库根目录运行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm build
go run ./server serve --http=127.0.0.1:8415
```

打开 [本地站点](http://127.0.0.1:8415/)。同一浏览器打开两个标签页即可测试联机。PocketBase 数据与游客密钥默认保存在 `.local/pb_data_3d/`。

前端开发时保持 Go 服务运行，在另一个终端执行 `pnpm dev`。Vite 将校区资源请求和游戏 WebSocket 转发到本机 8415 端口。修改 Blender 场景或通行规则后重新构建并重启 Go 服务，再刷新页面，确保客户端和服务端使用相同的地图。

## 验证

缺少本地场景时可运行 `pnpm build:web`，与 CI 一样只编译前端到 `.local/client-check/`。完整验证使用以下命令。

```sh
pnpm typecheck
pnpm build
go test ./...
go vet ./...
go build -o .local/server ./server
```

生产运行时将 Go 可执行文件和 `dist/` 放在同一工作目录。向公网提供服务时，反向代理需要支持 HTTPS 和 `/api/game/` 的 WebSocket 升级。连接方式见[多人通信](multiplayer.md)。
