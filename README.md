# Hello World · 液态光栅地球

面向 monitor-probe/monitor 的静态 React 主题。四种可交互 Canvas 地球、磨砂玻璃、光栅叠层和自定义背景均可在主题工坊即时预览。首页显示在线节点、实时网速、月流量、剩余价值、月均费用和临期节点。分组切换时同步更新汇总。支持节点卡片与表格、详情抽屉、ECharts 历史曲线、三网回程和 VPS 互联矩阵。

## 安装

## 从 GitHub 安装
```
https://github.com/arimrs/monitor-theme-hello-world
```

在 Hub 的「主题」页上传 正式 Release 中的 `theme.tar.gz`，然后启用 **Hello World**。也可以直接解压到 Hub 的主题目录。使用默认安装路径时，可执行以下命令。

```bash
mkdir -p /opt/monitor/data/themes/hello-world
tar -xzf theme.tar.gz -C /opt/monitor/data/themes/hello-world
```

主题目录下应有 `theme.json`、`preview.png` 和 `dist/`。如使用反向代理，请转发 WebSocket，并放行 `/`、`/node/*`、`/api/*`、`/assets/*`、`/backgrounds/*`、`/favicon.svg` 和 `/apple-touch-icon.png`。Hub 继续提供 `/admin`。主题路由如下。

| 路径 | 内容 |
| --- | --- |
| `/` | 地球内拓扑与互联矩阵、舰队总览、节点列表、三网回程 |
| `/node/:id` | 节点配置摘要、续费、实时资源及历史、回程与链路 |
| `/node/:id?view=ping` | 直接定位至节点的历史 Ping 图表 |

## 拓扑与节点工具

- 三种 3D 地球沿大圆弧绘制直连链路；2D 视图显示城市绕路。实心圆为可点击的节点，空心菱形为中转端点，小圆点为参考城市。端点与参考城市仅用于地图定位。详情页提供逐跳城市时间线及双向测量数据。
- 地球支持全网、扇出、骨干和 N×N 矩阵。选中链路可查看双向遥测，视角保持不变。可用滚轮或双指缩放，或开启每秒 10° 的自动旋转。
- 节点列表支持筛选、排序、对比和 JSON 快照导出。详情与工坊支持流量和配额校准。Inter 与 JetBrains Mono 字体随包提供。

## 主题工坊

- **主题切换与互测托管**。管理员可在「地球与互联」暂停本主题的互测，保留任务 ID 及历史。通过工坊切换后，管理员再次打开已启用的 Hello World 主题时会自动恢复。若通过 Hub 后台切换，可先在工坊手动暂停，返回后点「立即恢复本主题互测」。托管快照只保存任务 ID 和分配的节点 ID，由 Hub 主题配置持久化。
- **部署 VPS 互测**。管理员登录后自动识别 `addresses[]` / `ipv4*` / `ipv6*` / `ip` 并补齐节点间互测任务（共享 IPv4 / NAT 节点会自动回退至唯一 IPv6 或按单机端口区分）；新节点上线后上报 IP 时会自动增量同步。也可在「地球与互联」或单个节点元数据中配置默认/单机「互测端口」（默认 443，无 Web 服务可改为 22/80 等已监听端口）并点击「校准互测目标端口/IP」原位更新 `[MESH] dst:<id>` 目标（保留历史曲线）。已有按 IP 匹配的自建探针会自动写入 `meshProbeMappingJson`，访客无需重新命名即可看到完整互测链路。Hub 每 60 秒探测，自动兼容新旧版本分配接口，跳过无可用地址及已达 64 项的节点。
- **自动识别 ASN 与地理位置**。管理员登录后自动识别缺失 ASN，保留节点账单与其他元数据。若要先预览，可在主题工坊点击「识别 ASN 与位置」。识别时，浏览器会将管理视图中的节点 IP 发给 ipwho.is，必要时改用 ipapi.co。核对草稿中的 ASN、运营商、城市和经纬度，然后保存到 Hub。可在「流量与续费校准」里手动修正，厂商提示 ASN 以 `≈` 标识。
- **节点价值与回程**。剩余价值、价格和到期时间在主题中默认仅对管理员显示。管理员可分别启用「对访客显示剩余价值与价格」和「对访客显示到期与剩余时间」。此设置控制主题界面和 JSON 导出，Hub API 自行决定公开字段。自定义到期日可覆盖 Hub 的到期天数，管理员也可将账单字段单独同步至 Hub。汇率以每单位外币对应的人民币数设置。三网评级使用 Hub 探针的时延和丢包，线路名称来自节点标签或公开备注（如 `[CT:CN2 GIA]`）。
- **卡片时延与丢包**。在「保存设置」填写最多 6 条规则，每行一条或用逗号分隔。例如 `电信=上海电信`、`香港=HKG`、`德国=19`。只写关键词或任务 ID 时使用任务名。留空优先匹配三网，否则展示前 3 项非互联任务。
- **地理位置校准**。双向实测 RTT 与至少两个不同城市的对端存在明显矛盾时，主题会检查区域机房候选点，并在距离下限满足且误差明显下降时更新显示位置。手动保存的城市或坐标优先。已有手动定位可在节点元数据 JSON 中用 `"geoSource": "manual"` 固定。
- **保存**。管理员用「保存到站点配置 (Hub)」提交变更。访客可保存本机预览偏好，优先于站点默认设置。允许编辑的站点主题字段均可公开读取。

## 本地开发与打包

```bash
npm ci
MONITOR_HUB=http://127.0.0.1:9911 npm run dev
npx tsc --noEmit
npm test
npm run build
npm run build:demo
node scripts/mock_capture.mjs qa
npm run package
gzip -t theme.tar.gz
sha256sum -c theme.tar.gz.sha256
```

默认开发 Hub 是 `http://127.0.0.1:9911`。截图命令使用本机 Chromium，可通过 `CHROMIUM_BIN` 指定路径或通过 `HELLO_WORLD_PREVIEW_URL` 指向已启动的主题页面。图标与内置背景可用 `npm run icons` 重新生成，需要 ImageMagick。地球坐标来自 [Natural Earth 公有领域数据](https://www.naturalearthdata.com/about/terms-of-use/)。大气地球使用 2048×1024 的 [NASA Blue Marble Next Generation](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/) 地表与海底地形纹理。地区旗帜使用本地托管的 [Noto Emoji](https://github.com/googlefonts/noto-emoji) 字体子集。字体许可随主题包提供。

`dist-demo/` 是独立演示站点，包含九个虚构节点、每两秒更新的实时指标及模拟历史探针。站点可部署在根目录或项目子目录。启用 GitHub Pages 的 GitHub Actions 发布源后，向 `main` 提交会构建并发布演示站点。Hub 主题包使用 `dist/`。

发布预览与验收截图由 `scripts/mock_capture.mjs` 使用虚构数据生成。可通过 `CHROMIUM_BIN` 指定 Chromium 路径。

## 从 GitHub 安装

在 Hub 的主题安装页输入仓库地址 `https://github.com/arimrs/monitor-theme-hello-world`。发布标签的版本号应与 `theme.json` 一致。

首页 `/` 将实时指标、月流量与累计流量放在地球左侧，手机上自动上下排列。节点详情地址为 `/node/:id`。浏览器保存已观测节点的流量；管理员会话定期同步到账本站点配置。删除节点后保留累计流量和所属月份的流量，主题工坊支持调整历史入站、出站基准及清理归档。

![桌面总览](preview.png)

![手机总览](docs/mobile.png)

主题代码采用 [MIT 许可证](LICENSE)。
