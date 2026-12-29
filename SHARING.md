# 分享给别人使用

净影在本机运行，不是需要上传视频的在线网站。别人要使用时，应该在他们自己的 Windows 电脑上安装一份。你的下载记录、Cookie 和视频不会跟着代码发出去。

## 分享方式

当前仓库已经公开。直接把下面的仓库地址和 AI 提示词发给对方即可：

1. 打开 https://github.com/fubaoer/jingying-video-cleaner
2. 把仓库地址和 [AI_DEPLOY_PROMPT.md](AI_DEPLOY_PROMPT.md) 一起发给对方
3. 对方可以直接使用 `git clone` 或 GitHub 页面上的 `Download ZIP` 获取代码

公开仓库不包含任何人的 Cookie、下载视频或本地存储。不要把 GitHub 密码、访问令牌或本机 Cookie 文件发给别人。

## 对方电脑需要什么

- Windows 10 或 Windows 11
- Node.js 20 或更高版本
- FFmpeg 与 FFprobe，并且已加入系统 `PATH`
- Microsoft Edge、Google Chrome 或 Chromium
- 电脑版微信，仅在使用视频号功能时需要
- 可以正常访问目标视频网站的网络

推荐先安装 Node.js 和 FFmpeg：

```powershell
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Gyan.FFmpeg -e
```

安装完成后重新打开一个 PowerShell 窗口，让新的环境变量生效。

## 安装与启动

```powershell
git clone https://github.com/fubaoer/jingying-video-cleaner.git
cd jingying-video-cleaner
npm install
npm test
npm start
```

看到类似下面的地址后，在浏览器打开它：

```text
http://127.0.0.1:4317
```

也可以直接双击项目里的 `start.cmd`。首次启动会自动准备 `yt-dlp`，需要保持网络连接。

## 视频号使用方法

1. 在电脑版微信里打开目标视频，播放几秒并保持微信窗口可见。
2. 回到净影，在“标题片段”里填写视频标题中连续的几个字。
3. 点击“下载当前视频号视频”。
4. 下载完成后会自动交给浏览器保存到默认下载目录。

视频号功能使用 `xuncv/WeChatDownloader` 的读取方式，不需要 Cookie、证书或手动抓包。视频号组件目前面向 Windows 电脑版微信使用。

## 常见问题

### 页面显示 FFmpeg 不可用

重新安装 FFmpeg，并确认新的 PowerShell 窗口里可以运行：

```powershell
ffmpeg -version
ffprobe -version
```

### 页面显示 yt-dlp 不可用

保持网络连接，在项目目录重新执行：

```powershell
npm start
```

启动脚本会重新检查并准备本地 `yt-dlp`。

### 视频号自动识别到了别的视频

在电脑微信中重新播放目标视频，然后在“标题片段”里填写一个只属于该视频的标题片段，例如标题中的连续六到十个字。

### 4317 端口被占用

`npm start` 的控制台会显示实际监听地址。使用控制台显示的新端口即可。直接双击 `start.cmd` 时请保留控制台窗口，避免看不到启动错误。

## 安全边界

- 默认只监听 `127.0.0.1`，仅当前电脑可以访问。
- 这个本地服务没有登录系统，不要设置成公网可访问。
- 不要把 `storage/`、`storage/.cookies/` 或下载的视频提交到仓库。
- 只下载和处理自己拥有版权、已经获得授权或法律允许使用的内容。
