# 中国大陆 IP 访问限制

生产 Node 网关对全部网页、静态资源、登录、下载和 API 请求执行地理限制，只有归属地为 CN 的 IPv4/IPv6 公网地址可以进入网站。香港、澳门、台湾及其他地区的 IP 不放行，未知地址同样拒绝。拒绝响应为 HTTP 403 红色中英文警告页：“行为已被记录。请使用中国大陆网络环境访问！” / “This access attempt has been logged. Please access this site using a network in mainland China.”。

每次拦截都会先写入 systemd journal，JSON 事件名为 `mainland_access_denied`。字段包括 UTC 时间、真实来源 IP、HTTP 方法、去掉查询参数的路径、状态码和拒绝原因；不记录 Cookie、密码、请求正文或查询参数。日志在服务器内部，不提供网站查询或下载接口。查看命令：

```sh
journalctl -u joinccp.service --since today -o cat | grep '"event":"mainland_access_denied"'
```

## 信任边界

明确例外：仅额外放行 `103.85.24.220`，不放行其相邻 IP 或整个网段。例外在服务端 `regionAllowedIps` 中配置，仍须通过原有登录、院系和文件权限校验。

- Node 仅监听 `127.0.0.1:8787`；公网入口仍为 Caddy。
- Caddy 的 `header_up X-Real-IP {remote_host}` 必须保留，它会覆盖访客提供的同名头。
- Node 仅信任来自本机代理的 X-Real-IP。非本机连接不能用请求头改变来源地址；代理提供无效地址时拒绝访问。
- 浏览器语言、时区、Cookie、CF-IPCountry、X-Forwarded-For 均不能用于地理放行。
- 本机回环请求仅用于服务器内部维护，不存在公网健康检查路径豁免。
- SSH 和阿里云管理通道不受此网站规则影响；私人数据隔离配置不变。

以后如果增加 CDN、负载均衡或其他反向代理，应先重新设计可信代理链，不能直接信任所有代理头，否则可能误判或造成绕过。

## 数据库与更新

采用 [DB-IP Country Lite](https://db-ip.com/db/download/ip-to-country-lite)，许可证 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。`server/geo/cn-ranges.json` 是派生文件：只保留 CN 区间，IPv4/IPv6 起止地址转成十六进制。数据来源、版本和原始压缩包 SHA-256 记录在文件中；原始 CSV 不上传网站。网站页脚与拦截页保留来源链接。

在本机更新并检查后再部署：

```sh
node scripts/update-mainland-geo.mjs 2026-12
node --test tests/geofence.test.mjs tests/server-security.test.mjs
npm run check
```

版本参数需改为官方已发布的月份。数据库缺失、损坏或区间格式无效时，网关对公网访问保持拒绝，不会自动放开。更新器校验下载状态、解压上限、地址格式、区间顺序、区间数量和典型地址，再原子替换文件。

IP 地理库可能出现误判，CN 出口代理也会被识别为大陆网络；地理限制不等同于实名身份认证，也不能替代登录、院系权限和文件授权。
