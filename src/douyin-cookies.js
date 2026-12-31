"use strict";

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright-core");

const ROOT = path.resolve(__dirname, "..");
const COOKIE_DIR = path.join(ROOT, "storage", ".cookies");
const COOKIE_FILE = path.join(COOKIE_DIR, "douyin.txt");
const CACHE_TTL_MS = 8 * 60 * 1000;
const DOUYIN_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0";

let memoryCache = {
  file: "",
  expiresAt: 0,
};
const detailCache = new Map();

function isDouyinUrl(rawUrl) {
  try {
    const hostname = new URL(rawUrl).hostname.toLowerCase();
    return hostname === "douyin.com" || hostname.endsWith(".douyin.com");
  } catch {
    return false;
  }
}

function browserCandidates() {
  const candidates = [
    process.env.BROWSER_PATH,
    process.env.CHROME_PATH,
    process.env.EDGE_PATH,
  ];

  if (process.platform === "win32") {
    candidates.push(
      path.join(process.env["PROGRAMFILES(X86)"] || "", "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(process.env.PROGRAMFILES || "", "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(process.env.PROGRAMFILES || "", "Google", "Chrome", "Application", "chrome.exe"),
      path.join(
        process.env["PROGRAMFILES(X86)"] || "",
        "Google",
        "Chrome",
        "Application",
        "chrome.exe"
      ),
      path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe")
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium"
    );
  } else {
    candidates.push(
      "/usr/bin/microsoft-edge",
      "/usr/bin/google-chrome",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser"
    );
  }

  return [...new Set(candidates.filter(Boolean))].filter((candidate) => fs.existsSync(candidate));
}

function cacheIsFresh() {
  return (
    memoryCache.file &&
    memoryCache.expiresAt > Date.now() &&
    fs.existsSync(memoryCache.file)
  );
}

async function existingFileIsFresh() {
  try {
    const stat = await fsp.stat(COOKIE_FILE);
    const text = await fsp.readFile(COOKIE_FILE, "utf8");
    return Date.now() - stat.mtimeMs < CACHE_TTL_MS && text.includes("s_v_web_id");
  } catch {
    return false;
  }
}

function toNetscapeCookieFile(cookies) {
  const lines = [
    "# Netscape HTTP Cookie File",
    "# Generated locally for anonymous Douyin access.",
    "",
  ];

  for (const cookie of cookies) {
    if (!cookie.domain || !cookie.name) continue;
    const domain = `${cookie.httpOnly ? "#HttpOnly_" : ""}${cookie.domain}`;
    const includeSubdomains = cookie.domain.startsWith(".") ? "TRUE" : "FALSE";
    const secure = cookie.secure ? "TRUE" : "FALSE";
    const expires =
      Number.isFinite(cookie.expires) && cookie.expires > 0 ? Math.floor(cookie.expires) : 0;
    const name = String(cookie.name).replace(/[\t\r\n]/g, "");
    const value = String(cookie.value).replace(/[\t\r\n]/g, "");
    lines.push(
      [domain, includeSubdomains, cookie.path || "/", secure, expires, name, value].join("\t")
    );
  }

  return `${lines.join("\n")}\n`;
}

async function waitForDouyinCookies(context, timeoutMs = 18000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const cookies = await context.cookies("https://www.douyin.com");
    if (cookies.some((cookie) => cookie.name === "s_v_web_id" && cookie.value)) {
      return cookies;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("抖音没有生成匿名 Cookie");
}

async function harvestDouyinCookies(url) {
  const executablePath = browserCandidates()[0];
  if (!executablePath) {
    throw new Error("未找到 Edge、Chrome 或 Chromium，无法自动获取抖音 Cookie");
  }

  let browser;
  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ["--disable-blink-features=AutomationControlled"],
    });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      locale: "zh-CN",
      userAgent: DOUYIN_UA,
    });
    const page = await context.newPage();
    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    const cookies = await waitForDouyinCookies(context);
    await page.waitForTimeout(1500);
    return await context.cookies("https://www.douyin.com");
  } finally {
    await browser?.close().catch(() => {});
  }
}

function chooseDouyinVideoSource(video) {
  const bitRateSources = (video?.bit_rate || [])
    .filter(
      (item) =>
        item?.play_addr?.url_list?.length &&
        item.is_h265 !== 1 &&
        (item.format === "mp4" || !item.format)
    )
    .map((item) => item.play_addr)
    .sort(
      (a, b) =>
        (Number(b.width) || 0) * (Number(b.height) || 0) -
        (Number(a.width) || 0) * (Number(a.height) || 0)
    );

  return (
    bitRateSources[0] ||
    (video?.play_addr_h264?.url_list?.length ? video.play_addr_h264 : null) ||
    (video?.play_addr?.url_list?.length ? video.play_addr : null)
  );
}

function normalizeDouyinMediaUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "http:") parsed.protocol = "https:";
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.href : "";
  } catch {
    return "";
  }
}

function imageExtension(url) {
  let pathname = String(url || "").toLowerCase();
  try {
    pathname = new URL(url).pathname.toLowerCase();
  } catch {
    pathname = pathname.split(/[?#]/)[0];
  }
  if (pathname.includes("webp")) return "webp";
  if (pathname.includes("png")) return "png";
  return "jpg";
}

function findAwemeInPayload(payload, awemeId = "") {
  if (payload?.aweme_detail && (!awemeId || payload.aweme_detail.aweme_id === awemeId)) {
    return payload.aweme_detail;
  }
  const list = Array.isArray(payload?.aweme_list) ? payload.aweme_list : [];
  if (awemeId) return list.find((item) => item?.aweme_id === awemeId) || null;
  return null;
}

function buildDouyinMediaResult(detail, options = {}) {
  const webpageUrl = options.webpageUrl || "";
  const headers = {
    "User-Agent": DOUYIN_UA,
    Referer: "https://www.douyin.com/",
  };
  if (options.cookieHeader) headers.Cookie = options.cookieHeader;

  const title = String(
    detail.desc || detail.preview_title || `抖音作品 ${detail.aweme_id || ""}`
  ).trim();
  const uploader = String(detail.author?.nickname || "").slice(0, 120);

  if (Array.isArray(detail.images) && detail.images.length) {
    const gallery = [];
    for (const image of detail.images) {
      const still = normalizeDouyinMediaUrl(
        image.url_list?.find((item) => normalizeDouyinMediaUrl(item)) ||
          image.watermark_free_download_url_list?.find((item) => normalizeDouyinMediaUrl(item)) ||
          image.download_url_list?.find((item) => normalizeDouyinMediaUrl(item)) ||
          image.mask_url_list?.find((item) => normalizeDouyinMediaUrl(item))
      );
      const videoSource = chooseDouyinVideoSource(image.video);
      const videoUrl = normalizeDouyinMediaUrl(
        videoSource?.url_list?.find((item) => normalizeDouyinMediaUrl(item))
      );
      const animated = Boolean(videoUrl && Number(image.video?.duration) > 0);
      const mediaUrl = animated ? videoUrl : still;
      if (!mediaUrl) continue;

      const watermarkedUrl = animated
        ? normalizeDouyinMediaUrl(
            image.video?.download_addr?.url_list?.find((item) => normalizeDouyinMediaUrl(item))
          ) || videoUrl
        : normalizeDouyinMediaUrl(
            image.download_url_list?.find((item) => normalizeDouyinMediaUrl(item))
          ) || still;

      gallery.push({
        type: animated ? "video" : "image",
        animated,
        url: mediaUrl,
        watermarkedUrl,
        extension: animated ? "mp4" : imageExtension(still),
        width:
          Number(videoSource?.width) ||
          Number(image.video?.width) ||
          Number(image.width) ||
          0,
        height:
          Number(videoSource?.height) ||
          Number(image.video?.height) ||
          Number(image.height) ||
          0,
        duration: animated ? Number(image.video?.duration) / 1000 : 0,
        thumbnail:
          still ||
          normalizeDouyinMediaUrl(image.video?.cover?.url_list?.[0]) ||
          normalizeDouyinMediaUrl(image.video?.origin_cover?.url_list?.[0]),
        headers,
      });
    }

    if (!gallery.length) throw new Error("没有找到抖音图文作品的下载地址");

    const first = gallery[0];
    return {
      inspection: {
        title,
        duration: gallery.reduce((sum, item) => sum + item.duration, 0),
        thumbnail: first.thumbnail || first.url,
        uploader,
        extractor: "Douyin",
        webpageUrl,
        width: first.width,
        height: first.height,
        watermarkFree: true,
        kind: "gallery",
        mediaCount: gallery.length,
        animatedCount: gallery.filter((item) => item.animated).length,
      },
      media: null,
      watermarkedMedia: null,
      gallery,
    };
  }

  const source = chooseDouyinVideoSource(detail.video);
  const videoUrl = normalizeDouyinMediaUrl(
    source?.url_list?.find((item) => normalizeDouyinMediaUrl(item))
  );
  if (!videoUrl) throw new Error("没有找到抖音视频播放地址");

  const watermarkedUrl = normalizeDouyinMediaUrl(
    detail.video?.download_addr?.url_list?.find((item) => normalizeDouyinMediaUrl(item))
  );
  const thumbnail = normalizeDouyinMediaUrl(
    detail.video?.cover?.url_list?.find((item) => normalizeDouyinMediaUrl(item)) ||
      detail.video?.origin_cover?.url_list?.find((item) => normalizeDouyinMediaUrl(item)) ||
      detail.author?.avatar_thumb?.url_list?.[0]
  );

  return {
    inspection: {
      title,
      duration: (Number(detail.duration) || Number(detail.video?.duration) || 0) / 1000,
      thumbnail,
      uploader,
      extractor: "Douyin",
      webpageUrl,
      width: Number(source?.width) || Number(detail.video?.width) || 0,
      height: Number(source?.height) || Number(detail.video?.height) || 0,
      watermarkFree: true,
      kind: "video",
      mediaCount: 1,
      animatedCount: 0,
    },
    media: {
      url: videoUrl,
      extension: "mp4",
      type: "video",
      animated: false,
      headers,
    },
    watermarkedMedia: watermarkedUrl
      ? {
          url: watermarkedUrl,
          extension: "mp4",
          type: "video",
          animated: false,
          headers,
        }
      : null,
  };
}

async function extractDouyinDomVideo(page) {
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("video")].some(
        (video) =>
          video.currentSrc &&
          !video.currentSrc.includes(".mp3") &&
          /douyinvod|video_mp4/i.test(video.currentSrc)
      ),
    null,
    { timeout: 20000 }
  );

  return page.evaluate(() => {
    const video = [...document.querySelectorAll("video")].find(
      (candidate) =>
        candidate.currentSrc &&
        !candidate.currentSrc.includes(".mp3") &&
        /douyinvod|video_mp4/i.test(candidate.currentSrc)
    );
    const meta = (selector) => document.querySelector(selector)?.content || "";
    const title = (
      document.title ||
      meta('meta[property="og:title"]') ||
      meta('meta[name="description"]')
    )
      .replace(/\s*-\s*抖音\s*$/u, "")
      .trim();
    const userLink = [...document.querySelectorAll('a[href^="/user/"]')].find(
      (link) => link.textContent.trim()
    );
    const cover = [...document.querySelectorAll("img")].find(
      (image) =>
        image.naturalWidth >= 500 &&
        image.src.includes("douyinpic.com") &&
        !image.src.includes("avatar")
    );

    return {
      videoUrl: video?.currentSrc || "",
      title,
      thumbnail: meta('meta[property="og:image"]') || cover?.src || "",
      uploader:
        meta('meta[name="author"]') ||
        meta('meta[property="article:author"]') ||
        userLink?.textContent.trim() ||
        "",
      duration: Number(video?.duration) || 0,
      width: Number(video?.videoWidth) || 0,
      height: Number(video?.videoHeight) || 0,
    };
  });
}

async function resolveDouyinMedia(url) {
  if (!isDouyinUrl(url)) {
    throw new Error("不是有效的抖音链接");
  }

  const cached = detailCache.get(url);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const executablePath = browserCandidates()[0];
  if (!executablePath) {
    throw new Error("未找到 Edge、Chrome 或 Chromium，无法自动解析抖音视频");
  }

  let browser;
  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ["--disable-blink-features=AutomationControlled"],
    });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      locale: "zh-CN",
      userAgent: DOUYIN_UA,
    });
    const page = await context.newPage();
    const pendingPayloads = [];
    const collectPayload = (response) => {
      if (
        response.status() !== 200 ||
        !/\/aweme\/v1\/web\/aweme\/(?:detail|post)\//.test(response.url())
      ) {
        return;
      }
      pendingPayloads.push(response.json().catch(() => null));
    };
    page.on("response", collectPayload);

    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    const finalUrl = page.url();
    const finalPath = new URL(finalUrl).pathname;
    const awemeId = finalPath.match(/\/(?:note|video)\/(\d{8,})/)?.[1] || "";
    let detail = null;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !detail) {
      if (pendingPayloads.length) {
        const payloads = await Promise.all(pendingPayloads.splice(0));
        for (const payload of payloads) {
          detail = findAwemeInPayload(payload, awemeId);
          if (detail) break;
        }
      }
      if (!detail) await page.waitForTimeout(250);
    }
    page.off("response", collectPayload);

    let title = "";
    let durationMs = 0;
    let width = 0;
    let height = 0;
    let thumbnail = "";
    let uploader = "";
    let videoUrl = "";
    let watermarkedUrl = "";

    if (detail) {
      const cookies = await context.cookies("https://www.douyin.com");
      const cookieHeader = cookies
        .filter((cookie) => cookie.name && cookie.value)
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join("; ");
      const value = buildDouyinMediaResult(detail, { webpageUrl: url, cookieHeader });
      detailCache.set(url, {
        value,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
      return value;
    }

    const domVideo = await extractDouyinDomVideo(page).catch(() => null);
    if (!domVideo?.videoUrl) throw new Error("没有找到抖音作品的下载地址");
    videoUrl = domVideo.videoUrl;
    width = domVideo.width;
    height = domVideo.height;
    durationMs = domVideo.duration * 1000;
    thumbnail = domVideo.thumbnail;
    uploader = domVideo.uploader;
    title = domVideo.title || "抖音作品";

    const cookies = await context.cookies("https://www.douyin.com");
    const cookieHeader = cookies
      .filter((cookie) => cookie.name && cookie.value)
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join("; ");
    const headers = {
      "User-Agent": DOUYIN_UA,
      Referer: "https://www.douyin.com/",
      Cookie: cookieHeader,
    };
    const value = {
      inspection: {
        title,
        duration: durationMs / 1000,
        thumbnail,
        uploader,
        extractor: "Douyin",
        webpageUrl: url,
        width,
        height,
        watermarkFree: true,
        kind: "video",
        mediaCount: 1,
        animatedCount: 0,
      },
      media: {
        url: videoUrl,
        extension: "mp4",
        type: "video",
        animated: false,
        headers,
      },
      watermarkedMedia: watermarkedUrl
        ? {
            url: watermarkedUrl,
            extension: "mp4",
            type: "video",
            animated: false,
            headers,
          }
        : null,
    };

    detailCache.set(url, {
      value,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });
    return value;
  } finally {
    await browser?.close().catch(() => {});
  }
}

async function getDouyinCookieFile(url) {
  if (cacheIsFresh()) return memoryCache.file;

  if (await existingFileIsFresh()) {
    memoryCache = {
      file: COOKIE_FILE,
      expiresAt: Date.now() + CACHE_TTL_MS,
    };
    return COOKIE_FILE;
  }

  const cookies = await harvestDouyinCookies(url);
  if (!cookies.some((cookie) => cookie.name === "s_v_web_id" && cookie.value)) {
    throw new Error("抖音匿名 Cookie 获取失败");
  }

  await fsp.mkdir(COOKIE_DIR, { recursive: true });
  const tempPath = `${COOKIE_FILE}.tmp`;
  await fsp.writeFile(tempPath, toNetscapeCookieFile(cookies), "utf8");
  await fsp.rm(COOKIE_FILE, { force: true });
  await fsp.rename(tempPath, COOKIE_FILE);

  memoryCache = {
    file: COOKIE_FILE,
    expiresAt: Date.now() + CACHE_TTL_MS,
  };
  return COOKIE_FILE;
}

module.exports = {
  buildDouyinMediaResult,
  chooseDouyinVideoSource,
  findAwemeInPayload,
  getDouyinCookieFile,
  isDouyinUrl,
  resolveDouyinMedia,
  resolveDouyinVideo: resolveDouyinMedia,
  toNetscapeCookieFile,
};
