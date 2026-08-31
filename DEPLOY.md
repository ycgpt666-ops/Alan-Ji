# Railway 部署步骤

## 1. 上传到 GitHub

在 GitHub 新建一个仓库，把本目录内容上传：

- `server.js`
- `public/`
- `package.json`
- `railway.json`
- 其他项目文件

也可以在本机安装 Git 后执行：

```bash
git init
git add .
git commit -m "init financial analysis tool"
git remote add origin <你的仓库地址>
git push -u origin main
```

## 2. 在 Railway 创建项目

1. 打开 [https://railway.app/new](https://railway.app/new) 并登录。
2. 选择 **Deploy from GitHub repo**。
3. 授权 Railway 访问 GitHub，并选择刚上传的仓库。
4. Railway 会自动识别 `railway.json`，使用 Nixpacks 构建 Node.js 项目。

## 3. 配置端口

进入项目 Variables 页面，确认或新增：

```text
PORT=3000
```

如果 Railway 已经自动注入 `PORT`，可以不填。

可选变量（不填则使用免费公开数据源）：

```text
LLM_BASE_URL=
LLM_API_KEY=
LLM_MODEL=
SEARCH_PROVIDER=eastmoney
SEARCH_API_KEY=
```

## 4. 生成公网域名

1. 进入项目的 **Settings**。
2. 找到 **Networking**。
3. 点击 **Generate Domain**。
4. Railway 会生成一个 `https://xxx.up.railway.app` 的固定 HTTPS 地址。

## 5. 微信分享

把生成的 `https://xxx.up.railway.app` 链接直接发到微信即可。只要 Railway 项目没有删除，链接就是长期稳定的。

## 本地重启

如果只是本地使用：

```powershell
.\start.ps1 -NoTunnel
```

本地地址：`http://localhost:5173`
