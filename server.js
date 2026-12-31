"use strict";

const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn, execFile } = require("node:child_process");
const archiver = require("archiver");
const {
  buildVideoFilters,
  extractUrlFromText,
  isSafeRemoteUrl,
  normalizeArea,
  parseClockTime,
  safeSubpath,
  summarizeProcessError,
} = require("./src/utils");
const { isDouyinUrl, resolveDouyinMedia } = require("./src/douyin-cookies");
const { isXiaohongshuUrl, resolveXiaohongshuNote } = require("./src/xiaohongshu");
const {
  buildWechatCaptureArgs,
  friendlyWechatError,
  normalizeWechatTitle,
  readWechatJson,
  wechatTitle,
} = require("./src/wechat");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DOWNLOAD_DIR = path.join(ROOT, "storage", "downloads");
const OUTPUT_DIR = path.join(ROOT, "storage", "outputs");
const BIN_DIR = path.join(ROOT, "bin");
const VENDOR_DIR = path.join(ROOT, "vendor");
const PYTHON =
  process.env.PYTHON_PATH || (process.platform === "win32" ? "python" : "python3");
const YTDLP_BINARY =
  process.env.YTDLP_PATH ||
  path.join(BIN_DIR, process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
const WECHAT_DOWNLOADER = path.join(
  BIN_DIR,
  process.platform === "win32" ? "WeChatDownloader.exe" : "WeChatDownloader"
);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
const DEFAULT_PORT = Number(process.env.PORT || 4317);
const HOST = process.env.HOST || "127.0.0.1";
const ALLOW_LOCAL_URLS = process.env.ALLOW_LOCAL_URLS === "1";

const jobs = new Map();
let healthCache = null;
let healthCacheAt = 0;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function ensureStorage() {
  fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.mkdirSync(BIN_DIR, { recursive: true });
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

function readJsonBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > limit) {
        reject(new HttpError(413, "请求内容过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new HttpError(400, "请求格式无效"));
      }
    });
    req.on("error", reject);
  });
}

function execText(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        encoding: "utf8",
        timeout: options.timeout || 30000,
        maxBuffer: options.maxBuffer || 20 * 1024 * 1024,
        windowsHide: true,
        env: options.env || process.env,
      },
      (error, stdout, stderr) => {
        if (error) {
          error.stdout = stdout;
          error.stderr = stderr;
          reject(error);
          return;
        }
        resolve({ stdout, stderr });
      }
    );
  });
}

function ytdlpSpec() {
  if (fs.existsSync(YTDLP_BINARY)) {
    return { command: YTDLP_BINARY, prefixArgs: [], env: process.env };
  }
  return {
    command: PYTHON,
    prefixArgs: ["-m", "yt_dlp"],
    env: { ...process.env, PYTHONPATH: VENDOR_DIR },
  };
}

function execYtdlp(args, options = {}) {
  const spec = ytdlpSpec();
  return execText(spec.command, [...spec.prefixArgs, ...args], {
    ...options,
    env: spec.env,
  });
}

function spawnYtdlp(args, options = {}) {
  const spec = ytdlpSpec();
  return spawn(spec.command, [...spec.prefixArgs, ...args], {
    ...options,
    env: spec.env,
  });
}

function runWechatCommand(job, args, reportPath, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const finish = (error, report) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (job.child === child) job.child = null;
      if (error) reject(error);
      else resolve(report);
    };

    const child = spawn(WECHAT_DOWNLOADER, args, {
      cwd: ROOT,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    job.child = child;

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout = `${stdout}${chunk.toString("utf8")}`.slice(-20000);
    });
    child.stderr.on("data", (chunk) => {
      stderr = `${stderr}${chunk.toString("utf8")}`.slice(-20000);
    });
    child.on("error", (error) => {
      finish(error.code === "ENOENT" ? new Error("微信视频号下载组件不存在") : error);
    });
    child.on("close", async (code) => {
      const report = await readWechatJson(reportPath);
      if (job.cancelled) {
        const error = new Error("任务已取消");
        error.cancelled = true;
        finish(error);
        return;
      }
      if (timedOut) {
        finish(new Error("处理超时，请重新播放视频后再试"));
        return;
      }
      if (code !== 0 || report?.ok === false) {
        finish(
          new Error(
            report?.exception ||
              summarizeProcessError(stderr || stdout, `微信视频号组件退出码 ${code}`)
          )
        );
        return;
      }
      finish(null, report || {});
    });
  });
}

function browserCookieArgs(browser) {
  const allowed = new Set(["chrome", "edge", "firefox", "brave"]);
  return allowed.has(browser) ? ["--cookies-from-browser", browser] : [];
}

function publicJob(job) {
  if (!job) return null;
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    progress: job.progress,
    message: job.message,
    error: job.error,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    downloadId: job.downloadId,
    title: job.title,
    output: job.output || null,
  };
}

function createJob(type, fields) {
  const now = new Date().toISOString();
  const job = {
    id: crypto.randomBytes(5).toString("hex"),
    type,
    status: "running",
    progress: 1,
    message: "",
    error: null,
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
  jobs.set(job.id, job);
  return job;
}

function updateJob(job, patch) {
  Object.assign(job, patch, { updatedAt: new Date().toISOString() });
}

function randomId() {
  return crypto.randomBytes(6).toString("hex");
}

function cleanTitle(value, fallback = "未命名视频") {
  const title = String(value || "").replace(/\s+/g, " ").trim();
  return (title || fallback).slice(0, 200);
}

function normalizeInspection(info) {
  return {
    title: cleanTitle(info.title || info.fulltitle || info.id),
    duration: Number(info.duration) || 0,
    thumbnail: info.thumbnail || "",
    uploader: String(info.uploader || info.channel || info.creator || "").slice(0, 120),
    extractor: String(info.extractor_key || info.extractor || "").slice(0, 80),
    webpageUrl: String(info.webpage_url || info.original_url || "").slice(0, 2000),
    width: Number(info.width) || 0,
    height: Number(info.height) || 0,
    kind: "video",
    mediaCount: 1,
    animatedCount: 0,
  };
}

function providerLabel(meta) {
  if (meta?.extractor === "Douyin") return "抖音";
  if (meta?.extractor === "Xiaohongshu") return "小红书";
  return "平台";
}

function mediaKindLabel(media) {
  if (media?.type === "image") return "图片";
  return media?.animated ? "动图" : "视频";
}

function gallerySummary(inspection) {
  const count = Math.max(0, Number(inspection?.mediaCount) || 0);
  const animated = Math.max(0, Number(inspection?.animatedCount) || 0);
  if (!count) return "多图";
  if (animated > 0 && animated === count) return `${count} 张动图`;
  if (animated > 0) return `${count} 项 · ${animated} 张动图`;
  return `${count} 张图片`;
}

function extensionFromUrl(url, fallback = "bin") {
  try {
    const pathname = new URL(url).pathname;
    const match = pathname.match(/\.([a-z0-9]{2,5})$/i);
    return match ? match[1].toLowerCase() : fallback;
  } catch {
    return fallback;
  }
}

function safeFilePart(value, fallback = "media") {
  const cleaned = String(value || "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned || fallback;
}

async function inspectUrl(rawUrl, browser) {
  const url = extractUrlFromText(rawUrl);
  if (!isSafeRemoteUrl(url, ALLOW_LOCAL_URLS)) {
    throw new HttpError(400, "请输入有效的公网 HTTP 或 HTTPS 内容地址");
  }

  if (isDouyinUrl(url)) {
    try {
      const resolved = await resolveDouyinMedia(url);
      return resolved.inspection;
    } catch (error) {
      throw new HttpError(422, `抖音解析失败：${error.message}`);
    }
  }

  if (isXiaohongshuUrl(url)) {
    try {
      const resolved = await resolveXiaohongshuNote(url);
      return resolved.inspection;
    } catch (error) {
      throw new HttpError(422, `小红书解析失败：${error.message}`);
    }
  }

  const cookieArgs = browserCookieArgs(browser);
  const args = [
    "--dump-single-json",
    "--skip-download",
    "--no-playlist",
    "--no-warnings",
    "--socket-timeout",
    "20",
    ...cookieArgs,
    url,
  ];

  try {
    const { stdout } = await execYtdlp(args, {
      timeout: 90000,
      maxBuffer: 30 * 1024 * 1024,
    });
    const info = JSON.parse(stdout.trim());
    return normalizeInspection(info);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new HttpError(503, "yt-dlp 尚未安装，请运行 npm start 自动安装");
    }
    const detail = summarizeProcessError(error.stderr || error.stdout, error.message);
    throw new HttpError(422, `无法解析此地址\n${detail}`);
  }
}

async function listMediaFiles(directory) {
  try {
    const entries = await fsp.readdir(directory, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile() || /\.(part|ytdl)$/i.test(entry.name)) continue;
      const fullPath = path.join(directory, entry.name);
      const stat = await fsp.stat(fullPath);
      files.push({ name: entry.name, path: fullPath, size: stat.size });
    }
    return files;
  } catch {
    return [];
  }
}

async function probeVideo(filePath) {
  let stdout;
  try {
    ({ stdout } = await execText(
      FFPROBE,
      ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", filePath],
      { timeout: 30000, maxBuffer: 5 * 1024 * 1024 }
    ));
  } catch (error) {
    throw new HttpError(422, `无法读取视频信息：${summarizeProcessError(error.stderr, error.message)}`);
  }

  const info = JSON.parse(stdout);
  const stream = (info.streams || []).find((item) => item.codec_type === "video");
  if (!stream) throw new HttpError(422, "文件中没有可处理的视频轨道");

  let width = Number(stream.width) || 0;
  let height = Number(stream.height) || 0;
  const rotationValue =
    stream.tags?.rotate ||
    (stream.side_data_list || []).find((item) => item.rotation !== undefined)?.rotation ||
    0;
  const rotation = Math.abs(Number(rotationValue) || 0);
  if (rotation % 180 === 90) [width, height] = [height, width];

  return {
    width,
    height,
    duration: Number(info.format?.duration || stream.duration) || 0,
    size: Number(info.format?.size) || 0,
  };
}

async function readMeta(downloadId) {
  try {
    const metaPath = safeSubpath(DOWNLOAD_DIR, path.join(downloadId, "meta.json"));
    return JSON.parse(await fsp.readFile(metaPath, "utf8"));
  } catch {
    return null;
  }
}

async function writeMeta(downloadId, meta) {
  const metaPath = safeSubpath(DOWNLOAD_DIR, path.join(downloadId, "meta.json"));
  await fsp.writeFile(metaPath, JSON.stringify(meta, null, 2), "utf8");
}

async function libraryItems() {
  const entries = await fsp.readdir(DOWNLOAD_DIR, { withFileTypes: true }).catch(() => []);
  const records = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const meta = await readMeta(entry.name);
    if (!meta) continue;

    const rawMedia =
      Array.isArray(meta.media) && meta.media.length
        ? meta.media
        : meta.sourceFile
          ? [
              {
                file: meta.sourceFile,
                type: "video",
                animated: false,
                width: Number(meta.width) || 0,
                height: Number(meta.height) || 0,
                duration: Number(meta.duration) || 0,
              },
            ]
          : [];
    const media = [];
    for (const item of rawMedia) {
      const file = path.basename(String(item?.file || ""));
      if (!file) continue;
      try {
        const sourcePath = safeSubpath(DOWNLOAD_DIR, path.join(entry.name, file));
        const stat = await fsp.stat(sourcePath);
        if (!stat.isFile()) continue;
        media.push({
          file,
          type: item.type === "image" ? "image" : "video",
          animated: Boolean(item.animated),
          width: Number(item.width) || 0,
          height: Number(item.height) || 0,
          duration: Number(item.duration) || 0,
          size: stat.size,
          url: `/media/downloads/${encodeURIComponent(entry.name)}/${encodeURIComponent(
            file
          )}`,
        });
      } catch {
        continue;
      }
    }
    if (!media.length) continue;

    const kind = meta.kind === "gallery" || media.length > 1 ? "gallery" : "video";
    records.push({
      id: entry.name,
      kind,
      title: cleanTitle(meta.title),
      uploader: meta.uploader || "",
      extractor: meta.extractor || "",
      duration: Number(meta.duration) || 0,
      width: Number(meta.width) || 0,
      height: Number(meta.height) || 0,
      watermarkFree: Boolean(meta.watermarkFree ?? meta.extractor === "Douyin"),
      thumbnail: meta.thumbnail || (media[0].type === "image" ? media[0].url : ""),
      createdAt: meta.createdAt,
      file: media[0].file,
      url: media[0].url,
      mediaCount: media.length,
      animatedCount: media.filter((item) => item.animated).length,
      media,
      outputs: Array.isArray(meta.outputs)
        ? meta.outputs
            .filter((output) => output?.file)
            .map((output) => ({
              ...output,
              url: `/media/outputs/${encodeURIComponent(entry.name)}/${encodeURIComponent(
                output.file
              )}`,
            }))
        : [],
    });
  }

  return records.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function parseYtDlpProgress(line) {
  const templateMatch = line.match(
    /^download:\s*([\d.]+)%\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|/
  );
  if (templateMatch) {
    return {
      progress: Math.min(99, Number(templateMatch[1]) || 0),
      speed: templateMatch[2] === "N/A" ? "" : templateMatch[2],
      eta: templateMatch[3] === "N/A" ? "" : templateMatch[3],
    };
  }

  const regularMatch = line.match(/\[download\]\s+([\d.]+)%.*?at\s+(\S+)(?:\s+ETA\s+(\S+))?/);
  if (regularMatch) {
    return {
      progress: Math.min(99, Number(regularMatch[1]) || 0),
      speed: regularMatch[2] || "",
      eta: regularMatch[3] || "",
    };
  }
  return null;
}

function formatMegabytes(bytes) {
  const megabytes = Number(bytes) / (1024 * 1024);
  return `${megabytes.toFixed(megabytes >= 100 ? 0 : 1)} MB`;
}

async function downloadRemoteMedia(job, directory, media, fileName, onProgress) {
  const partialPath = path.join(directory, `${fileName}.part`);
  const finalPath = path.join(directory, fileName);
  try {
    const response = await fetch(media.url, {
      headers: media.headers,
      redirect: "follow",
      signal: job.downloadController.signal,
    });
    if (!response.ok || !response.body) {
      throw new Error(`HTTP ${response.status}`);
    }

    const totalBytes = Number(response.headers.get("content-length")) || 0;
    const file = await fsp.open(partialPath, "w");
    const reader = response.body.getReader();
    let downloadedBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (job.cancelled) throw new Error("任务已取消");
        const chunk = Buffer.from(value);
        await file.write(chunk);
        downloadedBytes += chunk.length;
        const percent = totalBytes
          ? Math.min(100, (downloadedBytes / totalBytes) * 100)
          : Math.min(99, downloadedBytes / (1024 * 1024));
        onProgress?.({
          percent,
          downloadedBytes,
          totalBytes,
        });
      }
    } finally {
      await file.close();
    }

    const stat = await fsp.stat(partialPath);
    if (!stat.size) throw new Error("下载到的文件为空");
    await fsp.rename(partialPath, finalPath);
    return { finalPath, size: stat.size };
  } catch (error) {
    await fsp.rm(partialPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function downloadDirectMedia(job, directory, meta, resolved) {
  const controller = new AbortController();
  job.downloadController = controller;
  const provider = providerLabel(meta);
  const media = resolved.media;
  const extension = media.extension || extensionFromUrl(media.url, "mp4");
  const fileName = `source.${extension}`;

  try {
    const { finalPath, size } = await downloadRemoteMedia(
      job,
      directory,
      media,
      fileName,
      ({ percent, downloadedBytes, totalBytes }) => {
        updateJob(job, {
          progress: Math.min(99, Math.max(1, Math.round(percent))),
          message: totalBytes
            ? `${formatMegabytes(downloadedBytes)} / ${formatMegabytes(totalBytes)}`
            : `已下载 ${formatMegabytes(downloadedBytes)}`,
        });
      }
    );

    let width = Number(media.width) || meta.width;
    let height = Number(media.height) || meta.height;
    let duration = Number(media.duration) || meta.duration;
    if ((media.type || "video") === "video") {
      const video = await probeVideo(finalPath);
      width = video.width || width;
      height = video.height || height;
      duration = video.duration || duration;
    }

    meta.kind = "video";
    meta.sourceFile = path.basename(finalPath);
    meta.width = width;
    meta.height = height;
    meta.duration = duration;
    meta.media = [
      {
        file: meta.sourceFile,
        type: media.type || "video",
        animated: false,
        width,
        height,
        duration,
        size,
      },
    ];
    await writeMeta(job.downloadId, meta);

    updateJob(job, {
      status: "completed",
      progress: 100,
      message: "下载完成",
      output: {
        downloadId: job.downloadId,
        kind: "video",
        file: meta.sourceFile,
        url: `/media/downloads/${encodeURIComponent(job.downloadId)}/${encodeURIComponent(
          meta.sourceFile
        )}`,
      },
    });
  } catch (error) {
    if (job.cancelled || error.name === "AbortError") {
      updateJob(job, { status: "cancelled", message: "已取消" });
      return;
    }
    const detail = error.message && error.message.startsWith("HTTP ") ? error.message : "";
    updateJob(job, {
      status: "failed",
      progress: 0,
      error: `${provider}下载失败${detail ? `（${detail}）` : error.message ? `：${error.message}` : ""}`,
    });
  }
}

async function downloadGalleryMedia(job, directory, meta, resolved, autoRemoveWatermark) {
  const controller = new AbortController();
  job.downloadController = controller;
  const provider = providerLabel(meta);
  const total = resolved.gallery.length;
  const gallery = resolved.gallery.map((item) => {
    if (
      meta.extractor === "Douyin" &&
      !autoRemoveWatermark &&
      item.watermarkedUrl
    ) {
      return { ...item, url: item.watermarkedUrl };
    }
    return item;
  });

  meta.kind = "gallery";
  meta.media = [];
  meta.mediaCount = total;
  meta.animatedCount = gallery.filter((item) => item.animated).length;

  try {
    for (let index = 0; index < gallery.length; index += 1) {
      if (job.cancelled) throw new Error("任务已取消");
      const item = gallery[index];
      const extension =
        item.extension ||
        extensionFromUrl(item.url, item.type === "image" ? "jpg" : "mp4");
      const padLength = Math.max(2, String(total).length);
      const fileName = `source-${String(index + 1).padStart(padLength, "0")}.${extension}`;
      const label = mediaKindLabel(item);
      updateJob(job, {
        progress: Math.min(97, Math.max(1, Math.round((index / total) * 97))),
        message: `正在下载第 ${index + 1} / ${total} 项 · ${label}`,
      });

      const { finalPath, size } = await downloadRemoteMedia(
        job,
        directory,
        item,
        fileName,
        ({ percent, downloadedBytes, totalBytes }) => {
          const progress = Math.min(
            97,
            Math.max(1, Math.round(((index + percent / 100) / total) * 97))
          );
          updateJob(job, {
            progress,
            message:
              `第 ${index + 1} / ${total} 项 · ${label}` +
              (totalBytes
                ? ` · ${formatMegabytes(downloadedBytes)} / ${formatMegabytes(totalBytes)}`
                : ` · ${formatMegabytes(downloadedBytes)}`),
          });
        }
      );

      let width = Number(item.width) || 0;
      let height = Number(item.height) || 0;
      let duration = Number(item.duration) || 0;
      if (item.type === "video") {
        const video = await probeVideo(finalPath);
        width = video.width || width;
        height = video.height || height;
        duration = video.duration || duration;
      }

      meta.media.push({
        file: path.basename(finalPath),
        type: item.type === "image" ? "image" : "video",
        animated: Boolean(item.animated),
        width,
        height,
        duration,
        size,
      });
    }

    const first = meta.media[0];
    meta.sourceFile = first.file;
    meta.width = first.width || meta.width;
    meta.height = first.height || meta.height;
    meta.duration = meta.media.reduce((sum, item) => sum + (Number(item.duration) || 0), 0);
    await writeMeta(job.downloadId, meta);

    updateJob(job, {
      status: "completed",
      progress: 100,
      message: `下载完成，共 ${total} 项`,
      output: {
        downloadId: job.downloadId,
        kind: "gallery",
        file: first.file,
        url: `/media/downloads/${encodeURIComponent(job.downloadId)}/${encodeURIComponent(
          first.file
        )}`,
        count: total,
      },
    });
  } catch (error) {
    await fsp.rm(directory, { recursive: true, force: true }).catch(() => {});
    if (job.cancelled || error.name === "AbortError") {
      updateJob(job, { status: "cancelled", message: "已取消" });
      return;
    }
    updateJob(job, {
      status: "failed",
      progress: 0,
      error: error.message ? `${provider}下载失败：${error.message}` : `${provider}下载失败`,
    });
  }
}

async function startDownloadJob(rawUrl, inspection, browser, autoRemoveWatermark = true) {
  const url = extractUrlFromText(rawUrl);
  if (!isSafeRemoteUrl(url, ALLOW_LOCAL_URLS)) {
    throw new HttpError(400, "请输入有效的公网 HTTP 或 HTTPS 内容地址");
  }

  let resolvedPlatform = null;
  if (isDouyinUrl(url)) {
    try {
      resolvedPlatform = await resolveDouyinMedia(url);
    } catch (error) {
      throw new HttpError(422, `抖音解析失败：${error.message}`);
    }
  } else if (isXiaohongshuUrl(url)) {
    try {
      resolvedPlatform = await resolveXiaohongshuNote(url);
    } catch (error) {
      throw new HttpError(422, `小红书解析失败：${error.message}`);
    }
  }

  const downloadId = randomId();
  const directory = safeSubpath(DOWNLOAD_DIR, downloadId);
  fs.mkdirSync(directory, { recursive: true });

  const sourceInspection = resolvedPlatform?.inspection || inspection;
  const title = cleanTitle(sourceInspection?.title);
  const meta = {
    id: downloadId,
    title,
    sourceUrl: url,
    uploader: sourceInspection?.uploader || "",
    extractor: sourceInspection?.extractor || "",
    duration: Number(sourceInspection?.duration) || 0,
    width: Number(sourceInspection?.width) || 0,
    height: Number(sourceInspection?.height) || 0,
    watermarkFree: Boolean(
      resolvedPlatform &&
        (sourceInspection?.extractor !== "Douyin" || autoRemoveWatermark)
    ),
    thumbnail: sourceInspection?.thumbnail || "",
    createdAt: new Date().toISOString(),
    sourceFile: "",
    outputs: [],
  };

  const job = createJob("download", {
    downloadId,
    title,
    progress: 1,
    message: "准备下载",
  });

  if (resolvedPlatform?.gallery?.length) {
    downloadGalleryMedia(job, directory, meta, resolvedPlatform, autoRemoveWatermark);
    return job;
  }

  if (resolvedPlatform?.media) {
    const selectedMedia =
      sourceInspection?.extractor === "Douyin" &&
      !autoRemoveWatermark &&
      resolvedPlatform.watermarkedMedia
        ? resolvedPlatform.watermarkedMedia
        : resolvedPlatform.media;
    downloadDirectMedia(job, directory, meta, {
      ...resolvedPlatform,
      media: selectedMedia,
    });
    return job;
  }

  const cookieArgs = browserCookieArgs(browser);
  const outputTemplate = path.join(directory, "source.%(ext)s");
  const args = [
    "--no-playlist",
    "--newline",
    "--progress",
    "--progress-template",
    "download:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes_estimate)s",
    "--merge-output-format",
    "mp4",
    "--no-mtime",
    "-f",
    "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b",
    "-o",
    outputTemplate,
    "--print",
    "after_move:filepath",
    ...cookieArgs,
    url,
  ];

  const child = spawnYtdlp(args, {
    cwd: ROOT,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  job.child = child;

  let stdoutBuffer = "";
  let stderr = "";
  let printedPath = "";

  const consumeLine = (line) => {
    const cleanLine = line.trim();
    if (!cleanLine) return;
    if (path.isAbsolute(cleanLine) && fs.existsSync(cleanLine)) {
      printedPath = cleanLine;
      return;
    }
    const parsed = parseYtDlpProgress(cleanLine);
    if (parsed) {
      const details = [parsed.speed, parsed.eta ? `剩余 ${parsed.eta}` : ""]
        .filter(Boolean)
        .join(" · ");
      updateJob(job, {
        progress: parsed.progress,
        message: details || "正在下载",
      });
    }
  };

  child.stdout.on("data", (chunk) => {
    stdoutBuffer += chunk.toString("utf8");
    const lines = stdoutBuffer.split(/\r?\n/);
    stdoutBuffer = lines.pop() || "";
    lines.forEach(consumeLine);
  });

  child.stderr.on("data", (chunk) => {
    stderr = `${stderr}${chunk.toString("utf8")}`.slice(-12000);
  });

  child.on("error", async (error) => {
    updateJob(job, {
      status: "failed",
      progress: 0,
      error: error.code === "ENOENT" ? "yt-dlp 尚未安装" : error.message,
    });
  });

  child.on("close", async (code) => {
    if (stdoutBuffer.trim()) consumeLine(stdoutBuffer);
    if (job.status === "failed") return;
    if (job.cancelled) {
      updateJob(job, { status: "cancelled", message: "已取消" });
      return;
    }
    if (code !== 0) {
      updateJob(job, {
        status: "failed",
        progress: 0,
        error: summarizeProcessError(stderr, `下载失败，退出码 ${code}`),
      });
      return;
    }

    const files = await listMediaFiles(directory);
    let finalPath =
      printedPath && fs.existsSync(printedPath)
        ? printedPath
        : files
            .filter((file) => /^source\./i.test(file.name))
            .sort((a, b) => b.size - a.size)[0]?.path;

    if (!finalPath) {
      updateJob(job, {
        status: "failed",
        error: "下载已完成，但没有找到视频文件",
      });
      return;
    }

    try {
      const video = await probeVideo(finalPath);
      meta.sourceFile = path.basename(finalPath);
      meta.width = video.width || meta.width;
      meta.height = video.height || meta.height;
      meta.duration = video.duration || meta.duration;
      await writeMeta(downloadId, meta);
      updateJob(job, {
        status: "completed",
        progress: 100,
        message: "下载完成",
        output: {
          downloadId,
          file: meta.sourceFile,
          url: `/media/downloads/${encodeURIComponent(downloadId)}/${encodeURIComponent(
            meta.sourceFile
          )}`,
        },
      });
    } catch (error) {
      updateJob(job, {
        status: "failed",
        error: error.message || "下载完成，但视频校验失败",
      });
    }
  });

  return job;
}

async function startWechatDownloadJob(titleHint = "") {
  if (!fs.existsSync(WECHAT_DOWNLOADER)) {
    throw new HttpError(503, "微信视频号下载组件不存在，请重新安装一键效");
  }

  const requestedTitle = normalizeWechatTitle(titleHint);
  const downloadId = randomId();
  const directory = safeSubpath(DOWNLOAD_DIR, downloadId);
  fs.mkdirSync(directory, { recursive: true });

  const capturePath = path.join(directory, "capture.json");
  const captureResultPath = path.join(directory, "capture-result.json");
  const downloadResultPath = path.join(directory, "download-result.json");
  const outputPath = path.join(directory, "source.mp4");
  const meta = {
    id: downloadId,
    title: "当前视频号视频",
    sourceUrl: "",
    uploader: "",
    extractor: "微信视频号",
    duration: 0,
    width: 0,
    height: 0,
    watermarkFree: true,
    thumbnail: "",
    createdAt: new Date().toISOString(),
    sourceFile: "",
    outputs: [],
  };
  const job = createJob("download", {
    downloadId,
    title: requestedTitle || meta.title,
    progress: 3,
    message: requestedTitle ? "正在按标题匹配视频号视频" : "正在读取当前视频号视频",
  });

  const run = async () => {
    let stage = "capture";
    try {
      updateJob(job, {
        progress: 7,
        message: requestedTitle ? "正在按标题匹配视频" : "正在读取微信播放页",
      });
      await runWechatCommand(
        job,
        buildWechatCaptureArgs(capturePath, captureResultPath, requestedTitle),
        captureResultPath,
        90000
      );

      const media = await readWechatJson(capturePath);
      if (!media?.url || !media?.decodeKey || media.type === "live") {
        throw new Error("没有读取到当前视频号视频参数");
      }

      const title = cleanTitle(wechatTitle(media));
      Object.assign(meta, {
        title,
        uploader: cleanTitle(media.author, ""),
        duration: Number(media.duration) || 0,
      });
      updateJob(job, {
        title,
        progress: 24,
        message: "已识别，正在下载并解密",
      });
      stage = "download";

      await runWechatCommand(
        job,
        [
          "--metadata",
          capturePath,
          "--output",
          outputPath,
          "--verify",
          "true",
          "--result",
          downloadResultPath,
        ],
        downloadResultPath,
        30 * 60 * 1000
      );

      const downloadReport = await readWechatJson(downloadResultPath);
      if (downloadReport?.ok === false) throw new Error(downloadReport.exception);
      if (!fs.existsSync(outputPath)) throw new Error("下载完成但没有找到视频文件");

      updateJob(job, { progress: 92, message: "正在检查视频" });
      const video = await probeVideo(outputPath);
      Object.assign(meta, {
        sourceFile: path.basename(outputPath),
        width: video.width || 0,
        height: video.height || 0,
        duration: video.duration || meta.duration,
      });
      await writeMeta(downloadId, meta);
      await Promise.all(
        [capturePath, captureResultPath, downloadResultPath].map((file) =>
          fsp.rm(file, { force: true })
        )
      );

      updateJob(job, {
        status: "completed",
        progress: 100,
        message: "下载完成",
        output: {
          downloadId,
          file: meta.sourceFile,
          url: `/media/downloads/${encodeURIComponent(downloadId)}/${encodeURIComponent(
            meta.sourceFile
          )}`,
        },
      });
    } catch (error) {
      await fsp.rm(directory, { recursive: true, force: true }).catch(() => {});
      if (job.cancelled || error.cancelled) {
        updateJob(job, { status: "cancelled", message: "已取消" });
        return;
      }
      updateJob(job, {
        status: "failed",
        progress: 0,
        error: friendlyWechatError(stage, error.message),
      });
    }
  };

  run();
  return job;
}

function killProcessTree(child) {
  if (!child || child.killed) return;
  if (process.platform === "win32" && child.pid) {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    return;
  }
  child.kill("SIGTERM");
}

async function startCleanJob(body) {
  const downloadId = String(body.downloadId || "");
  if (!/^[a-f0-9]{8,32}$/i.test(downloadId)) {
    throw new HttpError(400, "视频记录无效");
  }

  const meta = await readMeta(downloadId);
  if (!meta?.sourceFile) throw new HttpError(404, "找不到原视频");

  const sourcePath = safeSubpath(
    DOWNLOAD_DIR,
    path.join(downloadId, path.basename(meta.sourceFile))
  );
  try {
    await fsp.access(sourcePath, fs.constants.R_OK);
  } catch {
    throw new HttpError(404, "原视频文件不存在");
  }

  const video = await probeVideo(sourcePath);
  const method = body.method === "blur" ? "blur" : "delogo";
  if (!Array.isArray(body.areas) || body.areas.length === 0 || body.areas.length > 4) {
    throw new HttpError(400, "请框选 1 到 4 个水印区域");
  }

  const areas = body.areas.map((area) => normalizeArea(area, video.width, video.height));
  const { filter, videoMap } = buildVideoFilters(areas, method);

  const jobId = randomId();
  const job = createJob("clean", {
    downloadId,
    title: cleanTitle(meta.title),
    message: "正在逐帧处理",
  });
  const outputDirectory = safeSubpath(OUTPUT_DIR, downloadId);
  fs.mkdirSync(outputDirectory, { recursive: true });
  const outputFile = `cleaned-${jobId}.mp4`;
  const outputPath = path.join(outputDirectory, outputFile);

  const args = [
    "-hide_banner",
    "-y",
    "-i",
    sourcePath,
    "-filter_complex",
    filter,
    "-map",
    videoMap,
    "-map",
    "0:a?",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-metadata:s:v:0",
    "rotate=0",
    "-movflags",
    "+faststart",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-progress",
    "pipe:1",
    "-nostats",
    outputPath,
  ];

  const child = spawn(FFMPEG, args, {
    cwd: ROOT,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  job.child = child;

  let progressBuffer = "";
  let stderr = "";
  let outTime = 0;
  let speed = "";

  child.stdout.on("data", (chunk) => {
    progressBuffer += chunk.toString("utf8");
    const lines = progressBuffer.split(/\r?\n/);
    progressBuffer = lines.pop() || "";

    for (const line of lines) {
      const [key, ...rest] = line.split("=");
      const value = rest.join("=");
      if (key === "out_time_us") outTime = Number(value) / 1_000_000;
      if (key === "out_time") outTime = parseClockTime(value);
      if (key === "speed") speed = value === "N/A" ? "" : value;
    }

    if (video.duration > 0 && outTime > 0) {
      updateJob(job, {
        progress: Math.min(99, Math.round((outTime / video.duration) * 100)),
        message: speed ? `正在逐帧处理 · ${speed}` : "正在逐帧处理",
      });
    }
  });

  child.stderr.on("data", (chunk) => {
    stderr = `${stderr}${chunk.toString("utf8")}`.slice(-12000);
  });

  child.on("error", (error) => {
    updateJob(job, {
      status: "failed",
      progress: 0,
      error: error.code === "ENOENT" ? "未找到 ffmpeg，请先安装 ffmpeg" : error.message,
    });
  });

  child.on("close", async (code) => {
    if (job.status === "failed") return;
    if (job.cancelled) {
      updateJob(job, { status: "cancelled", message: "已取消" });
      return;
    }
    if (code !== 0) {
      updateJob(job, {
        status: "failed",
        progress: 0,
        error: summarizeProcessError(stderr, `处理失败，退出码 ${code}`),
      });
      return;
    }

    try {
      const outputInfo = await probeVideo(outputPath);
      const output = {
        file: outputFile,
        method,
        areas,
        width: outputInfo.width,
        height: outputInfo.height,
        duration: outputInfo.duration,
        createdAt: new Date().toISOString(),
        url: `/media/outputs/${encodeURIComponent(downloadId)}/${encodeURIComponent(outputFile)}`,
      };
      const freshMeta = (await readMeta(downloadId)) || meta;
      freshMeta.outputs = Array.isArray(freshMeta.outputs) ? freshMeta.outputs : [];
      freshMeta.outputs.push(output);
      await writeMeta(downloadId, freshMeta);

      updateJob(job, {
        status: "completed",
        progress: 100,
        message: "水印处理完成",
        output,
      });
    } catch (error) {
      updateJob(job, {
        status: "failed",
        error: error.message || "处理完成，但输出文件校验失败",
      });
    }
  });

  return job;
}

async function getHealth() {
  const now = Date.now();
  if (healthCache && now - healthCacheAt < 30000) return healthCache;

  const [ffmpeg, ytdlp] = await Promise.all([
    execText(FFMPEG, ["-version"], { timeout: 8000, maxBuffer: 1024 * 1024 })
      .then(({ stdout }) => ({
        available: true,
        version: stdout.split(/\r?\n/)[0].replace(/^ffmpeg version\s*/i, "").slice(0, 60),
      }))
      .catch(() => ({ available: false, version: "" })),
    execYtdlp(["--version"], { timeout: 8000, maxBuffer: 1024 * 1024 })
      .then(({ stdout }) => ({ available: true, version: stdout.trim().slice(0, 60) }))
      .catch(() => ({ available: false, version: "" })),
  ]);
  const wechat = fs.existsSync(WECHAT_DOWNLOADER)
    ? { available: true, version: "内置" }
    : { available: false, version: "" };

  healthCache = { ffmpeg, ytdlp, wechat };
  healthCacheAt = now;
  return healthCache;
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
};

function getMime(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

async function serveFile(req, res, filePath, options = {}) {
  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    throw new HttpError(404, "文件不存在");
  }
  if (!stat.isFile()) throw new HttpError(404, "文件不存在");

  const mime = getMime(filePath);
  const safeName = path.basename(filePath).replace(/["\r\n]/g, "");
  const headers = {
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": options.cache ? "public, max-age=3600" : "no-store",
  };

  if (options.downloadName) {
    const encoded = encodeURIComponent(options.downloadName);
    headers["Content-Disposition"] = `attachment; filename="${safeName}"; filename*=UTF-8''${encoded}`;
  } else if (mime.startsWith("video/")) {
    headers["Content-Disposition"] = `inline; filename="${safeName}"`;
  }

  const range = req.headers.range;
  if (range && mime.startsWith("video/")) {
    const match = range.match(/^bytes=(\d*)-(\d*)$/);
    if (!match) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      res.end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    if (start > end || start >= stat.size) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      res.end();
      return;
    }
    headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
    headers["Content-Length"] = end - start + 1;
    res.writeHead(206, headers);
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  headers["Content-Length"] = stat.size;
  res.writeHead(200, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

async function resolveOpenTarget(body) {
  const downloadId = String(body.downloadId || "");
  if (!/^[a-f0-9]{8,32}$/i.test(downloadId)) throw new HttpError(400, "记录无效");
  const meta = await readMeta(downloadId);
  if (!meta) throw new HttpError(404, "记录不存在");

  if (body.kind === "output" && body.file) {
    const output = (meta.outputs || []).find((item) => item.file === path.basename(body.file));
    if (!output) throw new HttpError(404, "输出文件不存在");
    return safeSubpath(OUTPUT_DIR, path.join(downloadId, output.file));
  }

  return safeSubpath(DOWNLOAD_DIR, path.join(downloadId, meta.sourceFile));
}

function openFileLocation(target) {
  if (process.platform === "win32") {
    spawn("explorer.exe", [`/select,${target}`], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    }).unref();
  } else if (process.platform === "darwin") {
    spawn("open", ["-R", target], { detached: true, stdio: "ignore" }).unref();
  } else {
    spawn("xdg-open", [path.dirname(target)], { detached: true, stdio: "ignore" }).unref();
  }
}

async function deleteLibraryEntry(downloadId) {
  const meta = await readMeta(downloadId);
  if (!meta?.sourceFile) throw new HttpError(404, "视频记录不存在");

  const runningJob = [...jobs.values()].find(
    (job) => job.status === "running" && job.downloadId === downloadId
  );
  if (runningJob) throw new HttpError(409, "该视频正在处理中，暂时不能清理");

  const downloadDirectory = safeSubpath(DOWNLOAD_DIR, downloadId);
  const outputDirectory = safeSubpath(OUTPUT_DIR, downloadId);
  await Promise.all([
    fsp.rm(downloadDirectory, { recursive: true, force: true }),
    fsp.rm(outputDirectory, { recursive: true, force: true }),
  ]);

  for (const [jobId, job] of jobs) {
    if (job.downloadId === downloadId) jobs.delete(jobId);
  }
}

async function handleApi(req, res, requestUrl) {
  const { pathname, searchParams } = requestUrl;

  if (req.method === "GET" && pathname === "/api/health") {
    json(res, 200, await getHealth());
    return true;
  }

  if (req.method === "GET" && pathname === "/api/library") {
    json(res, 200, { items: await libraryItems() });
    return true;
  }

  if (req.method === "DELETE" && pathname === "/api/library") {
    const items = await libraryItems();
    const ids = new Set(items.map((item) => item.id));
    const runningJob = [...jobs.values()].find(
      (job) => job.status === "running" && ids.has(job.downloadId)
    );
    if (runningJob) throw new HttpError(409, "有视频正在处理中，暂时不能全部清理");

    await Promise.all(items.map((item) => deleteLibraryEntry(item.id)));
    json(res, 200, { ok: true, count: items.length });
    return true;
  }

  const libraryItemMatch = pathname.match(/^\/api\/library\/([a-f0-9]{8,32})$/i);
  if (req.method === "DELETE" && libraryItemMatch) {
    await deleteLibraryEntry(libraryItemMatch[1]);
    json(res, 200, { ok: true });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/inspect") {
    const body = await readJsonBody(req);
    const inspection = await inspectUrl(String(body.url || "").trim(), body.browser);
    json(res, 200, { inspection });
    return true;
  }

  if (req.method === "POST" && pathname === "/api/download") {
    const body = await readJsonBody(req);
    const job = await startDownloadJob(
      String(body.url || "").trim(),
      body.inspection,
      body.browser,
      body.autoRemoveWatermark !== false
    );
    json(res, 202, publicJob(job));
    return true;
  }

  if (req.method === "POST" && pathname === "/api/wechat/download") {
    const body = await readJsonBody(req);
    const job = await startWechatDownloadJob(body.title);
    json(res, 202, publicJob(job));
    return true;
  }

  if (req.method === "POST" && pathname === "/api/clean") {
    const body = await readJsonBody(req);
    const job = await startCleanJob(body);
    json(res, 202, publicJob(job));
    return true;
  }

  const jobMatch = pathname.match(/^\/api\/jobs\/([a-f0-9]{8,32})$/i);
  if (req.method === "GET" && jobMatch) {
    const job = jobs.get(jobMatch[1]);
    if (!job) throw new HttpError(404, "任务不存在");
    json(res, 200, publicJob(job));
    return true;
  }

  const cancelMatch = pathname.match(/^\/api\/jobs\/([a-f0-9]{8,32})\/cancel$/i);
  if (req.method === "POST" && cancelMatch) {
    const job = jobs.get(cancelMatch[1]);
    if (!job) throw new HttpError(404, "任务不存在");
    if (job.status === "running") {
      job.cancelled = true;
      job.downloadController?.abort();
      killProcessTree(job.child);
      updateJob(job, { message: "正在取消" });
    }
    json(res, 200, publicJob(job));
    return true;
  }

  if (req.method === "POST" && pathname === "/api/open-folder") {
    const body = await readJsonBody(req);
    const target = await resolveOpenTarget(body);
    await fsp.access(target);
    openFileLocation(target);
    json(res, 200, { ok: true });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/download-result") {
    const downloadId = String(searchParams.get("id") || "");
    const file = path.basename(String(searchParams.get("file") || ""));
    if (!/^[a-f0-9]{8,32}$/i.test(downloadId) || !file) {
      throw new HttpError(400, "下载参数无效");
    }
    const target = safeSubpath(OUTPUT_DIR, path.join(downloadId, file));
    const title = cleanTitle(searchParams.get("title"), "去水印视频");
    await serveFile(req, res, target, { downloadName: `${title}-去水印.mp4` });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/download-source") {
    const downloadId = String(searchParams.get("id") || "");
    if (!/^[a-f0-9]{8,32}$/i.test(downloadId)) {
      throw new HttpError(400, "下载参数无效");
    }
    const meta = await readMeta(downloadId);
    if (!meta?.sourceFile) throw new HttpError(404, "视频记录不存在");
    const mediaList =
      Array.isArray(meta.media) && meta.media.length
        ? meta.media
        : [{ file: meta.sourceFile, type: "video", animated: false }];
    const requestedFile = path.basename(String(searchParams.get("file") || ""));
    const selected = requestedFile
      ? mediaList.find((item) => path.basename(String(item?.file || "")) === requestedFile)
      : mediaList[0];
    if (!selected?.file) throw new HttpError(404, "媒体文件不存在");

    const target = safeSubpath(
      DOWNLOAD_DIR,
      path.join(downloadId, path.basename(selected.file))
    );
    const title = cleanTitle(meta.title, "视频");
    const extension = path.extname(target);
    let downloadName;
    if (meta.kind === "gallery" || requestedFile) {
      const index = Math.max(0, mediaList.indexOf(selected)) + 1;
      const indexText = String(index).padStart(Math.max(2, String(mediaList.length).length), "0");
      downloadName = `${title}-${indexText}-${mediaKindLabel(selected)}${extension}`;
    } else {
      const suffix = meta.watermarkFree === false ? "_原片" : "_无水印";
      downloadName = `${title}${suffix}${extension || ".mp4"}`;
    }
    await serveFile(req, res, target, { downloadName });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/download-archive") {
    const downloadId = String(searchParams.get("id") || "");
    if (!/^[a-f0-9]{8,32}$/i.test(downloadId)) {
      throw new HttpError(400, "下载参数无效");
    }
    const meta = await readMeta(downloadId);
    if (!meta?.sourceFile) throw new HttpError(404, "下载记录不存在");
    const mediaList =
      Array.isArray(meta.media) && meta.media.length
        ? meta.media
        : [{ file: meta.sourceFile, type: "video", animated: false }];
    const files = [];
    for (const item of mediaList) {
      const file = path.basename(String(item?.file || ""));
      if (!file) continue;
      const target = safeSubpath(DOWNLOAD_DIR, path.join(downloadId, file));
      try {
        const stat = await fsp.stat(target);
        if (stat.isFile()) files.push({ item, file, target, index: files.length + 1 });
      } catch {
        continue;
      }
    }
    if (!files.length) throw new HttpError(404, "没有可打包的文件");

    const title = cleanTitle(meta.title, "净影下载");
    const safeTitle = safeFilePart(title, "jingying-download");
    const fallbackName = `${downloadId}.zip`;
    const encodedName = encodeURIComponent(`${safeTitle}.zip`);
    res.writeHead(200, {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodedName}`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });

    const archive = archiver("zip", { zlib: { level: 1 } });
    archive.on("warning", (error) => {
      if (error.code !== "ENOENT") res.destroy(error);
    });
    archive.on("error", (error) => res.destroy(error));
    archive.pipe(res);
    for (const { item, file, target, index } of files) {
      const indexText = String(index).padStart(Math.max(2, String(files.length).length), "0");
      const extension = path.extname(file);
      archive.file(target, {
        name: `${indexText}-${mediaKindLabel(item)}${extension}`,
      });
    }
    await archive.finalize();
    return true;
  }

  return false;
}

async function handleMedia(req, res, pathname) {
  const parts = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts.length !== 4 || parts[0] !== "media") return false;
  const [, kind, id, file] = parts;
  if (!/^[a-f0-9]{8,32}$/i.test(id) || path.basename(file) !== file) {
    throw new HttpError(400, "媒体路径无效");
  }

  const root = kind === "downloads" ? DOWNLOAD_DIR : kind === "outputs" ? OUTPUT_DIR : null;
  if (!root) throw new HttpError(404, "媒体类型不存在");

  const target = safeSubpath(root, path.join(id, file));
  const downloadName =
    req.url.includes("download=1") && kind === "outputs" ? "去水印视频.mp4" : "";
  await serveFile(req, res, target, { downloadName });
  return true;
}

async function handleStatic(req, res, pathname) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;

  if (pathname === "/vendor/lucide.js") {
    const lucidePath = path.join(ROOT, "node_modules", "lucide", "dist", "umd", "lucide.js");
    await serveFile(req, res, lucidePath, { cache: true });
    return true;
  }

  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  let target;
  try {
    target = safeSubpath(PUBLIC_DIR, relative);
  } catch {
    throw new HttpError(404, "页面不存在");
  }
  await serveFile(req, res, target, { cache: false });
  return true;
}

function applySecurityHeaders(res) {
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "img-src 'self' data: https:",
      "media-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self'",
      "frame-ancestors 'none'",
    ].join("; ")
  );
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
}

const server = http.createServer(async (req, res) => {
  applySecurityHeaders(res);
  const requestUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  try {
    if (requestUrl.pathname.startsWith("/api/")) {
      const handled = await handleApi(req, res, requestUrl);
      if (!handled) throw new HttpError(404, "接口不存在");
      return;
    }
    if (requestUrl.pathname.startsWith("/media/")) {
      const handled = await handleMedia(req, res, requestUrl.pathname);
      if (!handled) throw new HttpError(404, "媒体不存在");
      return;
    }
    const handled = await handleStatic(req, res, requestUrl.pathname);
    if (!handled) throw new HttpError(404, "页面不存在");
  } catch (error) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const status = error instanceof HttpError ? error.status : 500;
    const message =
      error instanceof HttpError ? error.message : "服务器处理请求时发生错误";
    if (status >= 500) console.error(error);
    json(res, status, { error: message });
  }
});

function listen(port, attemptsRemaining = 20) {
  server.once("error", (error) => {
    if (error.code === "EADDRINUSE" && !process.env.PORT && attemptsRemaining > 0) {
      listen(port + 1, attemptsRemaining - 1);
      return;
    }
    console.error(error);
    process.exitCode = 1;
  });
  server.listen(port, HOST, () => {
    console.log(`Jingying is running at http://${HOST}:${port}`);
  });
}

ensureStorage();
listen(DEFAULT_PORT);
