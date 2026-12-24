# 高德 Web 服务接入

网页端的高德嵌入地图可以在没有 Web 服务 Key 时展示在线路线。后端的 `/api/walk` 和 `/api/search` 调用高德 Web 服务 REST API，为页面提供道路耗时和地点列表。正式上线前请在自己的高德开放平台账户确认权限、可用配额、收费和数据使用范围。

## 本机运行

1. 进入 [高德开放平台控制台](https://console.amap.com/)，为应用选择 Web 服务类型的 Key，按账户要求配置服务权限与安全策略。JS API 的 Key 不能替代此项。只将 Key 存到本机服务端或部署平台的密钥设置。
2. 使用 Node.js 22 或更高版本。复制 `server/.env.example` 为仓库根目录 `.env`，编辑其中的 `AMAP_WEB_KEY`，或直接设置同名进程变量。进程变量优先。请勿提交、上传或截图包含 Key 的文件。
3. 在仓库根目录运行 `node server/index.mjs`，浏览器打开 <http://127.0.0.1:18387/>。调整配置后需要重启服务。
4. `/api/status` 返回 `{"enabled":true}` 仅表示已填写 Key。先在页面搜索一个上海地点，再校准一段步行路线，核对返回值。只有这些请求成功后才算通过相应的联调。每次实际查询可能消耗账户额度。
5. 出现 503 时核对 Key 类型、权限和出口 IP，429 时核对平台配额和本站限额，422 时换用行人可到达的出入口。服务中断时保留本地规划，逐段核实地图。

## 部署

| 变量 | 默认 | 作用 |
|---|---|---|
| HOST | 127.0.0.1 | 本机监听。容器内可设为 0.0.0.0 |
| PORT | 18387 | 服务端口 |
| PUBLIC_ORIGIN | 空 | 公网部署填写浏览器访问的完整来源，例如 https://walk.example.com |
| AMAP_WEB_KEY | 空 | 仅由后端读取 |
| AMAP_QPS | 2 | 每进程限制发起请求的频率，范围 0.2 至 10 |
| AMAP_DAILY_LIMIT | 1000 | 每个进程的每日请求上限，按北京时间换日 |

生产环境使用 HTTPS，反向代理需保留原始 Host。使用容器时在启动时注入 Key，不要在构建参数或镜像中写入。设置 `NODE_ENV=production`、非默认 HOST 或 PUBLIC_ORIGIN 时，服务禁止提供本机私有数据文件 local.js。只把允许公开的数据放在 public/。代理和监控系统不要记录查询词、坐标或高德请求完整 URL。

默认额度为项目的演示设置，与高德官方额度无关。进程重启会清零，多个实例也不会共享计数。公网开放前请根据实际预算降低限额，并在网关增加身份验证、按访客限流及共享额度控制。同源校验和请求标记只用于浏览器请求约束，不提供身份认证。

## 接口

- `GET /api/status` 返回 `{ enabled }`，不需要 Key。
- `GET /api/walk?from=121.48,31.26&to=121.49,31.25` 返回 `{ min, d }`，分别为向上取整的分钟数和米数。使用高德 [步行路径规划](https://lbs.amap.com/api/webservice/guide/api/direction)，按起终点方向取第一条结果，经纬度按 GCJ-02 保留至多六位小数。有完整道路折线时另附 `path`，由各步的 `polyline` 按行进顺序组成 `[[经度,纬度], ...]`，相邻重复点只保留一次。
- `GET /api/base?center=121.48,31.2&zoom=15&w=900&h=600` 返回未裁切的高德 [静态地图](https://lbs.amap.com/api/webservice/guide/api/staticmaps) PNG 或 JPEG 原图。缩放级别为 1 至 17，宽高分别为 1 至 1024 像素，固定使用普通比例 1，不附加标注或覆盖物。展示时请保留地图原有标识，使用前核对静态地图服务协议。
- `GET /api/search?city=上海&q=鲁迅` 返回最多八组 `[name, lng, lat, 20, note]`。使用高德 [地点搜索](https://lbs.amap.com/api/webservice/guide/api/search/)。二十分钟是本项目建议的初始停留时间。

后三项需要同源请求并带 `X-Walk-App: 1`，共用节流与每日限额。高德未返回可用数据时，响应仅含中文错误说明，不回显密钥或原始响应。可用 `node --test test/server.test.mjs test/amap.test.mjs` 执行无密钥测试，测试使用模拟服务并且不访问真实高德接口。
