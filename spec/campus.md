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
- `Vegetation` 中每个网格代表一种植被，顶点标记树干位置，物体名称和 `width`、`height` 指定原型与尺寸。开发区有 2747 个点位。
- `Landmarks` 下的 `Spawn` 是出生点，其余空物体的名称、位置与 `order` 决定导览图的传送列表。

## 构建与加载

在仓库根目录运行 `pnpm build`。[构建插件](../scripts/campus.ts)调用 [Blender 导出脚本](../scripts/blender.py)，从临时目录读取结果，按校区输出到 `dist/campuses/<校区标识>/`。构建只在内存中调整导出原点。可通过 `DO_BLENDER` 指定 Blender 可执行文件，默认查找 Windows 标准安装位置或 PATH 中的 `blender`。

- `models/` 存放各栋建筑的 GLB。开发区使用 gltfpack 的 Meshopt 压缩和 16 位位置量化，中景额外使用 `-si 0.2 -se 0.00035 -sp` 简化。两档相同的图像按内容哈希复用。凌水与盘锦各栋使用一档模型。三个校区的远景体块均由浏览器按轮廓生成。
- `stream/index.json` 包含地图尺寸、地表游程、通行区间、出生点、地标、建筑轮廓和资源地址。[通行网格生成器](../scripts/walkable.ts)将校区外部、水面和建筑内部标为不可通行，按奇偶规则保留中庭。浏览器和 Go 服务共用按行排列的左闭右开区间。
- `stream/trees-*.json` 按 128 米见方的网格划分植被，文件名中的坐标表示块中心。[流式加载模块](streaming.md)按距离和视野请求建筑与植被。

## 资料来源

道路、水面和建筑轮廓使用 © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) 的数据，适用 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)。开发区建筑来自 DLUT Online 历史版本，保留矿物涂层、陶瓷贴面和校徽。旧版建筑原件存放于本地 `references/eda/buildings/blender/`。
