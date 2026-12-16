# 个人课堂笔记服务器

用途：让订阅仓库主动发布加密数据，Windows 从自己的 HTTPS 域名下载。服务器不访问 GitHub，不解密课次，不保存 UIS 密码、Canvas Cookie、AI 密钥或发布私钥。笔记生成、摘要、邮件仍由原订阅仓库负责。本版不提供跨设备任务同步，iOS 尚未接入服务器线路。

运行环境：Node.js 24.14 或同系列更新版，无 npm 运行依赖。发布机还需 Git。以下命令从看板仓库根目录或部署包解压目录执行。服务仅支持单来源、单实例、单写入进程，一个目录不要开两个服务。推荐使用可从 GitHub Actions 和手机网络共同访问的 HTTPS 域名。

## 1. 本机生成凭据

在自己的电脑运行一次，输出目录必须不存在。默认来源是 `btr2309887446-code/Fudan_iCourse_Subscriber` 的 `data` 分支。自定义时在目录参数之后传入仓库名和分支名。

```powershell
node server/init.ts "$HOME\.lecture-mirror-keys"
```

| 文件 | 用途 |
| --- | --- |
| server.json | 只交给服务器。含来源 ID、签名公钥及令牌的 SHA-256 摘要 |
| publisher.json | 发布令牌和 Ed25519 私钥，仅用于可信发布机或 Actions Secret |
| windows.json | Windows 设备令牌和签名公钥，粘贴到设置页 |
| phone.json | 独立设备只读凭据，预留给移动端 |

不要把这些文件提交到 Git 或放到站点公开目录。要撤销设备，从服务器配置的 readers 删除对应条目并重启服务。更换签名密钥时需重新签发清单与设备配置，不要直接覆盖旧目录。

## 2. 服务端

只复制 `server.ts`、`protocol.ts` 到服务器的 `/opt/lecture-mirror/`。将 server.json 放到 `/etc/lecture-mirror/server.json`，仅管理员可读。前台测试命令：

```sh
node /opt/lecture-mirror/server.ts /etc/lecture-mirror/server.json /var/lib/lecture-mirror
```

服务默认只监听 127.0.0.1:8787。正式部署可直接使用 [systemd 模板](deploy/lecture-mirror.service)，无需先运行前台测试。模板使用 DynamicUser、StateDirectory 和 LoadCredential；确认 Node 路径是 /usr/bin/node。不要让前台测试进程与 systemd 同时使用一个目录。

```sh
sudo install -m 0644 server/deploy/lecture-mirror.service /etc/systemd/system/lecture-mirror.service
sudo systemctl daemon-reload
sudo systemctl enable --now lecture-mirror
sudo systemctl status lecture-mirror
```

把 [Caddy 站点片段](deploy/Caddyfile) 中的域名改成自己的域名，加入现有配置，再验证、重载。外网仅暴露 HTTPS 入口，不开放 8787；代理保留 Authorization 头，禁止记录它，不缓存认证响应。未带凭据访问 `/v1/latest` 返回 401 即表示请求已到服务。设备认证后，首次发布前返回 404。

## 3. 发布订阅数据

先用可信的 `data` 分支检出目录手动试发。上传程序读取检出目录当前 HEAD 的 Git 对象，只选择 data/icourse-index.enc 和 data/shards 下的 *.db.gz.enc，不上传工作区其他文件。不能传 main 分支或看板目录。

```powershell
$env:MIRROR_URL = "https://notes.example.com"
$env:MIRROR_KEY_FILE = "$HOME\.lecture-mirror-keys\publisher.json"
node server/publish.ts "D:\path\to\subscriber-data"
```

**自动发布模板放到订阅仓库，不在看板仓库触发。** 将 publish.ts、protocol.ts 放入订阅仓库 main 分支的 `tools/lecture-mirror/`，将 [发布工作流](deploy/publish-mirror.yml) 放入 `.github/workflows/`。配置 Actions 变量 MIRROR_URL、Secret MIRROR_PUBLISHER（publisher.json 的完整内容）。可先手动运行一次。之后在定时、单次生成及删除课程这三个写入流程的 jobs 下分别加入：

```yaml
  publish_mirror:
    needs: 写入数据分支的实际任务ID
    uses: ./.github/workflows/publish-mirror.yml
    secrets:
      MIRROR_PUBLISHER: ${{ secrets.MIRROR_PUBLISHER }}
```

工作流每次重新检出 data 最新提交。若发布失败，手动重跑发布即可，无需重新转写或发邮件。不要在不可信 PR 中使用发布密钥。模板未自动改动远程仓库。

## 4. 连接电脑

在含本次改动的 Windows 客户端，进入「设置 → 课堂笔记」，保留原来的仓库名和分支，勾选「通过个人服务器下载加密笔记」，填入 HTTPS 根地址及 windows.json 内容。原有学号和密码仅用于本机解密。勾选记住后，设备令牌和派生密钥一并由 Windows 安全存储保护。取消服务器选项并保存，可切回 GitHub；不会把设备令牌用于 GitHub，也不会把 GitHub 凭据发给镜像。

## 5. 协议与恢复

- 设备凭据只可 GET/HEAD `/v1/latest` 与 `/v1/blobs/<sha256>`。支持 ETag、单段 Range 和 If-Range，Windows 目前整片下载。只可读取当前版与上一版引用的对象。
- 发布凭据可 HEAD/PUT 分片和 PUT 最新清单。上传按密文哈希去重，先写临时文件，检查大小、加密文件头和 SHA-256，再原子更名。索引上限 4 MiB，单分片 128 MiB。服务端无法解密验证索引语义，客户端在本机对照签名清单核验解密后的分片列表。
- 清单外层为 payload 字符串和 Base64 签名，签名覆盖 payload 的 UTF-8 原始字节。版本号使用 Git 提交者 Unix 秒数，内容相同可重试；旧版本或同秒不同内容返回 409，需以更晚的新提交发布。校验失败返回 422。上传中断不切换清单。完整版本写入后回收超过 24 小时且不再被两版引用的文件。
- 备份整个数据目录（包括 releases.json），另行妥善备份私钥。恢复历史内容时，将旧数据作为时间更晚的新提交签发；客户端拒绝比已接受版本更旧的清单。已有缓存可断网阅读。

本地回归：在看板仓库运行 `npm run test:lectures`，测试会创建临时 Git 仓库、临时端口和虚构加密数据，不访问学校或真实订阅仓库。Linux 服务管理、域名证书、真实上游自动发布及蜂窝网络需要在部署环境另外验证。
