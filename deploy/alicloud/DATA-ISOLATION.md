# 网站与私人数据隔离

网站程序安装于 `/opt/joinccp`，数据库和学生材料保存于 `/var/lib/joinccp`。私人归档独立放在 `/srv`，不属于网站资源、下载目录或知识库。

- `joinccp.service` 和 `joinccp-cron.service` 使用独立的 `joinccp` 账号，`InaccessiblePaths=/srv` 在服务的挂载命名空间内禁止访问整个私人数据区。
- Caddy 仅将请求转发给本机网站服务，不提供 `/srv` 的文件服务。将 `caddy-isolation.conf` 安装为 `/etc/systemd/system/caddy.service.d/data-isolation.conf`，阻止代理进程访问 `/srv`、网站数据库和网站密钥。
- 私人归档的顶层实际目录由 root 持有，权限为 `0700`。旧路径即使保留符号链接，也受同样的目录权限及服务沙箱限制。
- 私人数据不得复制到 `public/`，不得写入网站知识库、上传文件目录或网站数据库，也不得赋予 `joinccp` / `caddy` 读取权限。

修改 systemd 配置后执行 `systemctl daemon-reload` 并重启对应服务。验证服务启动、网站 HTTPS 返回正常，并在实际进程的挂载命名空间内以服务账号确认 `/srv` 不可访问。仅以 root 执行文件检查，不能代表网站进程的访问权限。

这些措施隔离网站用户及网站进程的文件访问；不构成对 root 管理员、内核漏洞、其他高权限服务失陷或人为复制数据的绝对安全保证。更高强度的隔离需要将私人归档迁移到独立服务器或虚拟机。
