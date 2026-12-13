# Hello World · 液态玻璃地球

![v2.1.3](https://img.shields.io/badge/version-v2.1.3-10b981) [Live Demo · 在线演示](https://arimrs.github.io/monitor-theme-hello-world/) · [Releases · 主题下载](https://github.com/arimrs/monitor-theme-hello-world/releases)

面向 monitor-probe/monitor Hub 的探针主题。在发光地球上查看节点互联，在同一页追踪实时资源、流量、节点价值和三网回程。演示与截图均使用虚构节点和模拟遥测。

![深色首页，发光节点地球与实时遥测总览](preview.png)

## 2.0.0 核心体验

- **液态玻璃与动态氛围背景**。磨砂面板透出多层极光，边缘保留细亮高光。五款预设各有深浅两套色彩，主题工坊可调节模糊、透明度与饱和度，也支持自定义图像或视频。
- **发光节点与双向遥测**。点击节点展开互联链路，再点另一节点或链路，在总览下方的通栏查看双向 RTT、丢包与中转信息。尚未采集的方向显示「待测」。再次点第二个节点返回对等节点列表。点击起点、空白、关闭按钮或按 `Esc` 即可收起。
- **扎实易读的排版**。中英文标签、角标与注释保持清晰字号。总览数字和 RTT 使用加粗的等宽数字，方便逐项比较。

![深色液态地球，点击 Amsterdam 节点后展开互联与对等节点卡片](docs/preview-connected.png)

![浅色液态地球，柔和天光透过毛玻璃面板与链路控件](docs/preview-light.png)

## 多视图与移动端适配

可在光栅、液态、大气三种 3D 地球与 2D 地图之间切换。拖动改变视角，使用滚轮或双指缩放，切到互联矩阵可直接比较各节点间的探测结果。手机上遥测总览与地图纵向排列，节点列表支持卡片与表格。

![2D 地图中选中节点后的互联弧线](docs/preview-2d.png)

<img src="docs/mobile.png" alt="手机深色首页，纵向排列的遥测总览、地球和节点卡片" width="390">

## VPS 互联探测与主题工坊能力

- **自动部署 VPS 互测**。管理员登录后，主题读取 Hub 上报的地址，增量创建或复用互测任务。共享 IPv4 的 NAT 节点可通过唯一 IPv6 或各自的监听端口区分。工坊可配置默认端口和单节点端口，并原位校准目标以保留任务 ID 与历史曲线。
- **主题切换托管**。通过主题工坊切换主题时，Hub 会记录并暂停本主题的任务分配。重新启用 Hello World 后，管理员打开页面即可自动恢复。工坊也提供手动暂停和恢复。
- **ASN 与位置识别**。管理员可自动补齐 ASN、运营商和地理位置，也可手动校准城市与坐标。自动识别使用 ipwho.is，必要时回退至 ipapi.co。
- **节点价值与三网回程**。按节点的计费周期、到期日与汇率计算剩余价值及月均费用，通过 Hub 探针查看电信、联通、移动的时延和丢包。价格和到期信息默认仅管理员可见，可分别开放给访客。
- **流量校准与历史归档**。可校准节点配额与历史入站、出站基准。离线节点的历史计数保留，移除节点后已观测的流量继续计入归档。管理员会话可将账本同步到 Hub 主题配置。

## 安装与接入

在 Hub 后台的「主题」安装页输入以下仓库地址，安装后启用 **Hello World · 液态玻璃地球**。

```text
https://github.com/arimrs/monitor-theme-hello-world
```

手动安装时，从 Releases 下载 `v2.1.3` 的 `theme.tar.gz`，在 Hub 后台上传，或解压到实际的主题目录。默认路径示例如下。

```bash
mkdir -p /opt/monitor/data/themes/hello-world
tar -xzf theme.tar.gz -C /opt/monitor/data/themes/hello-world
```

反向代理应将下列请求交给 Hub。为 WebSocket 保留 HTTP 升级请求头。

| 路径 | 用途 |
| --- | --- |
| `/` | 遥测总览、地球、互联矩阵和节点列表 |
| `/node/:id`、`/node/:id?view=ping` | 节点详情与历史 Ping 图表 |
| `/api/*`、`/api/ws` | Hub 配置、探针数据与实时 WebSocket |
| `/assets/*`、`/backgrounds/*`、`/licenses/*` | 应用资源、内置背景与第三方许可 |
| `/favicon.svg`、`/apple-touch-icon.png` | 站点图标 |
| `/admin/` | Hub 管理后台 |

## 本地开发、构建与许可

使用 Node.js 22 或更高版本。开发服务器默认连接本机 Hub 的 `9911` 端口，可通过 `MONITOR_HUB` 指定其他地址。

```bash
npm ci
npm run dev
npx tsc --noEmit
npm test
npm run build
npm run build:demo
node scripts/mock_capture.mjs qa
npm run package
```

`dist/` 用于 Hub 打包，`dist-demo/` 可部署到静态站点。截图脚本使用本机 Chromium，可通过 `CHROMIUM_BIN` 指定浏览器路径。打包产物为 `theme.tar.gz`，附有 SHA-256 校验文件。

## 设计借鉴与致谢

- **开放式悬浮点阵地球与首屏视觉布局**：首页开放式悬浮点阵地球与通透浅色玻璃卡片的视觉风格借鉴自 [Gongsc/Theme-Glassmorphism](https://github.com/Gongsc/Theme-Glassmorphism)（移植自 [sanrokamlan-prog/komari-theme-Glassmorphism](https://github.com/sanrokamlan-prog/komari-theme-Glassmorphism)）及 [shuding/cobe](https://github.com/shuding/cobe) 点阵地球美学；本项目的 Canvas 2D 斐波那契球面点阵、4K 视口原生投影与节点互测拓扑引擎均为独立实现。
- **许可与数据源**：主题代码采用 MIT 许可证。`1:50m` 海岸线与国界线来自 Natural Earth，4K 大气地球地形与测深来自 NASA Blue Marble Next Generation 与 Natural Earth Shaded Relief，旗帜来自 Noto Emoji。Inter、JetBrains Mono 与第三方资源许可随包提供。 [MIT](LICENSE) · [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) · [NASA Blue Marble](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/) · [Noto Emoji](https://github.com/googlefonts/noto-emoji)
