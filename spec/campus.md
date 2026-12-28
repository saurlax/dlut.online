# 校园数据

每个校区维护一个本地 Blender 文件。场景包含建筑、贴图、地面、植被点位、碰撞轮廓、出生点和传送地标。Git 只跟踪 [campuses/.gitignore](../campuses/.gitignore)。换机器时需单独复制并备份这三个文件。

| 源文件 | 建筑 | 模型来源 |
| --- | ---: | --- |
| `campuses/eda.blend` | 16 | 开发区高精度建筑 |
| `campuses/lingshui.blend` | 178 | 凌水已有 GLB 导入的网格和像素立面 |
| `campuses/panjin.blend` | 47 | 盘锦已有 GLB 导入的网格和像素立面 |

## 编辑校区

使用 Blender 5.1。场景以米为单位，X 向东，Y 向北，Z 向上。场景属性 `campus` 对应文件名，`grid` 是地图宽高，`offset` 是地图西北角的东、南坐标。构建时将 Blender 坐标转换为游戏坐标，水平位置为 `(X - offset[0], -Y - offset[1])`。保存前将链接数据转为本地数据，并打包外部贴图。

- `Ground` 的材质属性 `surface` 决定每个面的地表类型。构建按一米格中心采样，空白处为 `outside`。
- `Buildings` 下每栋建筑使用独立子集合。移动父级空物体可同时移动网格和碰撞。其 `building` 为唯一 ID，`height` 为远景高度，`lod` 控制是否生成两档模型。`rings` 保存局部 XY 平面的 JSON 多边形数组，首项是外轮廓，随后 `holes` 个是中庭，其余是附加碰撞区。改变建筑占地时同步调整轮廓。
- `Vegetation` 用网格顶点标记植物或岸石的位置，物体名称中第一个连字符前的部分指定原型，`width`、`height` 指定尺寸。三校区按种植记录、照片和道路边界近似布点。开发区双湖、凌水湖以柳树、岸草和石块为主，盘锦河道沿岸使用树列和灌木。
- `Scenery` 下每个子集合独立加载。父级空物体的 `building` 指定唯一模型名，`radius` 指定包围球半径，`lod` 设为关闭。通行范围由 `Ground` 控制。凌水湖栈道使用 `bridge` 地表连接西北岸和六角亭。栈道、亭、双拱和北岸窗带依据本地凌水湖视频与地图估算。
- `Horizon` 存放以校区原点为基准的校外地形和建筑。三个校区使用各自的 Copernicus GLO-30 地表高程裁片和 OpenStreetMap 周边轮廓。开发区覆盖西北侧大黑山，盘锦保留平原地势。网格在校界外逐渐衔接校内平面，缺少层高的周边建筑按约 10 米估计。远景不参与碰撞和传送。
- `Landmarks` 下的 `Spawn` 提供默认出生点，其余空物体的名称、位置与 `order` 决定导览图的传送列表。[资源准备脚本](../scripts/assets.ts)在导出或解包后将凌水出生点设在主楼地标正南 64 米处，开发区使用翔雕像广场地标。缺少对应地标的旧资源包沿用原出生点。

本地照片及来源索引保存在各校区的 `references/<校区>/imagery/campus-views/`。近景铺装、树位、盘锦 A01 南立面和河岸石材根据照片估算。参考照片不随前端发布。高程与地图来源信息随校区索引的 `attribution` 导出。

## 道路与铺装

三个校区在 `Scenery/roads-<x>-<z>` 中维护车行道、路缘和石板路，分块边长 384 米，名称记录块中心。开发区双湖步道、湖道和翔广场各自保留独立模型。沿线的道路依据归档的 OpenStreetMap 中心线和校区修订记录布置，缺少实测宽度时按道路类型估算。

- 在 Blender 中编辑分块下的闭合曲线。修改交叉口时同时检查相邻块、路缘开口和步道端点。隐藏集合 `Road centerlines · OSM` 保存参考中心线、道路编号和估计宽度，移动参考线不会改变成品轮廓。
- `Pavement` 几何节点组填充轮廓、挤出厚度并生成 UV 和材质。路面与步道顶面齐平，路缘高出 1.8 厘米。贴图打包在各校区的 Blender 文件中。
- [导出脚本](../scripts/blender.py)对带 `road_surface` 的物体读取修改器求值后的朝上面片，将道路类别写入草地或林地上的一米格，供导览图和植被避让使用。水域与校外边界仍由 `Ground` 决定。三维轮廓随分块 GLB 导出。

## 开发区双湖与翔雕像广场

双湖车道、南侧三岔口和步道沿归档的 OpenStreetMap 路线与航拍布置。广场保留沿湖连续跑道、T 形铺装、双线分格、两侧各十级台阶与中央校徽绿篱。广场北侧的铺砖和分格线止于水平平台边缘，临湖斜坡保留草地与跑道。校名石字及校徽使用本地校方矢量轮廓。雕像按正面照片和航拍估算，广场约 1.6 米的高差、树位与灯位均为近似值。

- `Scenery` 锚点的 `obstacles` 用局部 XY 多边形数组记录阻挡区。雕像底座、中央花坛与校名石字通过统一通行格参与客户端和服务端碰撞。`castShadow` 可关闭地面模型自身投影。
- `Terraces` 每个网格的 X 和平面纵轴各有四个坐标，依次为坡脚、平台起点、平台终点、坡脚。最高顶点确定高度。镜头和其他玩家沿两轴坡度平滑升降。植被点的 Z 高度随分块导出。
- `Lamps` 中的空物体标记路灯与广场补光的投影中心，灯杆和灯头放在独立景物模型中。

## 构建与加载

在仓库根目录执行 `pnpm dev` 或 `pnpm build` 时，[资源准备脚本](../scripts/assets.ts)逐校区检查输入和输出。生成的地图与模型位于 `public/campuses/<校区标识>/`。该目录由构建脚本管理，手工维护的图标等文件放在 `public/` 的其他位置。Vite 使用默认静态目录，生产构建时将其内容复制到 `dist/`。

1. 优先读取对应的 `campuses/<校区标识>.blend`。[导出脚本](../scripts/campus.ts)调用 [Blender](../scripts/blender.py)，在内存中调整导出原点。可通过 `DO_BLENDER` 指定可执行文件，默认查找 Windows 标准安装位置或 PATH 中的 `blender`。
2. 缺少源文件的校区从 `.local/campuses.zip` 提取。没有本地包时，[下载器](../scripts/download.ts)使用 [assets.json](../assets.json) 的 `version` 作为 GitHub Release 标签，下载 `campuses.zip`。下载包按 `sha256` 缓存在 `.cache/releases/`，解压前验证摘要。版本和摘要均为空时需提供源文件或本地包。
3. `.cache/<校区标识>.json` 记录输入摘要和输出文件清单。源文件或资源包发生变化、输出缺失时，重新生成对应校区。修改共用导出脚本、通行网格算法或 gltfpack 版本后，重新导出所有使用 Blender 源文件的校区。

需要分发时执行 `pnpm build:assets`。[打包脚本](../scripts/pack.ts)先更新资源，再将 `public/campuses/` 打包为 `.local/campuses.zip` 并打印 SHA-256。该命令会覆盖同名本地包。

## 运行时文件

- `models/` 存放各栋建筑的 GLB。开发区使用 gltfpack 的 Meshopt 压缩和 16 位位置量化，中景额外使用 `-si 0.2 -se 0.00035 -sp` 简化。两档相同的图像按内容哈希复用。凌水与盘锦各栋使用一档模型。三个校区的远景体块均由浏览器按轮廓生成。
- `stream/index.json` 包含地图尺寸、地表游程、通行区间、出生点、地标、建筑轮廓和资源地址。[通行网格生成器](../scripts/walkable.ts)将校区外部、水面和建筑内部标为不可通行，按奇偶规则保留中庭。浏览器和 Go 服务共用按行排列的左闭右开区间。
- `stream/trees-*.json` 按 128 米见方的网格划分植被，文件名中的坐标表示块中心。[流式加载模块](streaming.md)按距离和视野请求建筑与植被。

## 校园动物

[动物活动区](../src/world/wildlife.ts)按地图上的可通行地面、林地和水域布置。三校区都有猫和狗，开发区双湖、凌水湖和盘锦河道可见野鸭。凌水湖另有三对黑天鹅，开发区北湖西侧林缘有一头野猪。翔雕像广场的猫狗沿两侧平台活动，脚底高度计入花岗岩铺装高出平台的 8.1 厘米。

## 资料来源

- [大连理工大学校友会 2024 年回顾](https://alumni.dlut.edu.cn/info/1004/14902.htm)记载凌水湖引入六只黑天鹅及野鸭来访。天鹅数量取自引入记录。
- 猫狗参考[校园流浪猫救助报道](https://finance.sina.com.cn/tech/roll/2026-07-31/doc-inikshrr1336913.shtml)、[盘锦校区“喵呜屋”项目](https://pjxqtw.dlut.edu.cn/info/1067/10141.htm)和[保卫处流浪犬记录](https://gach.dlut.edu.cn/info/1079/9204.htm)。
- [开发区校区](https://drise.dlut.edu.cn/info/1027/6803.htm)位于大黑山南麓，[盘锦校区](https://yx.dlut.edu.cn/pjxq/dlwz.htm)位于辽河入海口西侧。开发区野猪采用玩家提供的待核实目击线索。两校区的野鸭、各校区猫狗的分布及所有动物路线均为场景设计。

道路、水面和建筑轮廓使用 © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) 的数据，适用 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)。开发区建筑来自 DLUT Online 历史版本，保留矿物涂层、陶瓷贴面和校徽。旧版建筑原件存放于本地 `references/eda/buildings/blender/`。
