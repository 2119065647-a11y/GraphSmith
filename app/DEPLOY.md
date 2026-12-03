# 部署说明

产物是纯静态文件（`dist/`），没有服务端、没有环境变量。

## 环境要求

- 构建：Node 20.19+，已装好依赖的仓库（见 README）。
- 运行：任意静态文件服务器。
- 浏览器：Chrome/Edge 111+、Firefox 113+、Safari 16.4+（原因：CSS `color-mix()`；`crypto.randomUUID` 要求 92+/95+/15.4+，且仅在 HTTPS 或 localhost 下存在，代码有回退）。已知用到的 API 见 RELEASE-REVIEW.md。

## 步骤

在项目根目录：

```bash
pnpm install
pnpm build               # 产物在 app/dist/
```

把 `dist/` 整个目录复制到服务器。已实测：`python -m http.server --directory dist` 与 `vite preview` 都返回 200，`.mjs` 的类型是 `text/javascript`。

### 托管示例

```bash
# Python（在项目根目录执行）
python -m http.server 8080 --bind 127.0.0.1 --directory app/dist
```

```nginx
# nginx
server {
  listen 80;
  root /srv/studio/dist;
  location / { try_files $uri /index.html; }
  location /assets/ { add_header Cache-Control "public, max-age=31536000, immutable"; }
  # 确保 .mjs 的 MIME 是 text/javascript（nginx 默认 mime.types 新版已包含）
}
```

```
# Caddy
:80 {
  root * /srv/studio/dist
  file_server
  encode gzip
}
```

资源文件名带内容哈希，可长期缓存；`index.html` 不要缓存。该应用没有路由，不需要 SPA 回退，`try_files` 只是保险。

### 部署在子路径

默认 `base` 是 `/`，资源引用 `/assets/...`。部署到 `https://host/studio/` 需要带 base 构建：

```bash
pnpm --filter studio exec vite build --base /studio/
```

已实测 `--base ./`（相对路径）能构建，`index.html` 引用变为 `./assets/…`，PDF worker 也被打成 JS 块（`pdf.worker-*.js`）；但没有在浏览器里实测相对路径部署后的 PDF 导入。推荐使用明确的 `--base /studio/`。

## 模型服务与跨域（CORS）

浏览器直接请求你配置的模型地址，所以对方必须允许你的页面来源跨域，否则请求会被浏览器拦截（页面里表现为请求失败）。

- 云服务：确认该接口允许浏览器跨域（很多官方接口不允许，需要自己的反向代理）。
- 本地 Ollama：设置 `OLLAMA_ORIGINS` 后重启 Ollama。例如 Windows：`setx OLLAMA_ORIGINS "http://127.0.0.1:5180,https://你的域名"`，然后重启 Ollama。
- 从 HTTPS 页面访问 `http://127.0.0.1:11434` 在 Chrome/Edge 中通常被允许（localhost 视为可信），Firefox/Safari 的混合内容策略可能拦截；跨主机的 HTTP 模型地址会被拦截。
- 自建反向代理：在代理上加 `Access-Control-Allow-Origin` 为你的页面来源，并处理 `OPTIONS` 预检（允许 `authorization, content-type` 头）。不要写成 `*` 同时放行带密钥的内部接口。

## 安全注意

- API 密钥明文存在浏览器 localStorage（`studio.llm`），请求时由浏览器直接发往模型地址。同一来源（协议+域名+端口）下的任何脚本都能读到，因此不要把本应用部署在与其他不可信页面同源的域名下，也不要在公共电脑上保存密钥。
- 建议用低额度、可随时作废的密钥；或使用本地模型（无密钥）。
- 本应用不会执行导入的代码，只当文本解析。
- `index.html` 里已经设置了内容安全策略：图片只允许本站、`data:`、`blob:`，别人给的流程图里夹带的外部图片不会被加载（防追踪）。`connect-src` 是放开的，因为模型地址由用户自己填。如果你部署到公网，可以按自己的模型地址把 `connect-src` 收紧。
- 数据不上传，但也没有云备份。让用户定期导出 `.json` 备份。
