"use strict";

const http = require("node:http");
const https = require("node:https");
const zlib = require("node:zlib");
const { isSafeRemoteUrl } = require("./utils");

const XHS_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const MAX_REDIRECTS = 8;
const REQUEST_TIMEOUT_MS = 30000;
const noteCache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;

function isXiaohongshuUrl(rawUrl) {
  try {
    const hostname = new URL(rawUrl).hostname.toLowerCase();
    return (
      hostname === "xhslink.com" ||
      hostname.endsWith(".xhslink.com") ||
      hostname === "xiaohongshu.com" ||
      hostname.endsWith(".xiaohongshu.com")
    );
  } catch {
    return false;
  }
}

function normalizeRemoteUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw.startsWith("//") ? `https:${raw}` : raw);
    if (parsed.protocol === "http:") parsed.protocol = "https:";
    if (!["http:", "https:"].includes(parsed.protocol)) return "";
    return parsed.href;
  } catch {
    return "";
  }
}

function decompressBody(buffer, encoding) {
  const normalized = String(encoding || "").toLowerCase();
  if (normalized === "gzip") return zlib.gunzipSync(buffer);
  if (normalized === "br") return zlib.brotliDecompressSync(buffer);
  if (normalized === "deflate") {
    try {
      return zlib.inflateSync(buffer);
    } catch {
      return zlib.inflateRawSync(buffer);
    }
  }
  return buffer;
}

function requestPage(url, redirectsRemaining = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    if (!isSafeRemoteUrl(url)) {
      reject(new Error("小红书链接无效"));
      return;
    }

    const parsed = new URL(url);
    const client = parsed.protocol === "https:" ? https : http;
    const request = client.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: `${parsed.pathname}${parsed.search}`,
        method: "GET",
        headers: {
          "User-Agent": XHS_UA,
          "Accept-Encoding": "gzip, deflate, br",
        },
      },
      (response) => {
        const status = Number(response.statusCode) || 0;
        const location = response.headers.location;
        if (status >= 300 && status < 400 && location) {
          response.resume();
          if (redirectsRemaining <= 0) {
            reject(new Error("小红书链接跳转次数过多"));
            return;
          }
          let nextUrl;
          try {
            nextUrl = new URL(location, url).href;
          } catch {
            reject(new Error("小红书跳转地址无效"));
            return;
          }
          resolve(requestPage(nextUrl, redirectsRemaining - 1));
          return;
        }

        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          try {
            const body = decompressBody(
              Buffer.concat(chunks),
              response.headers["content-encoding"]
            ).toString("utf8");
            resolve({ status, url, headers: response.headers, body });
          } catch (error) {
            reject(new Error(`小红书页面解压失败：${error.message}`));
          }
        });
      }
    );

    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error("小红书页面请求超时"));
    });
    request.on("error", reject);
    request.end();
  });
}

function stateTextToJson(source) {
  return String(source || "")
    .trim()
    .replace(/;+$/u, "")
    .replace(/new\s+Set\(\s*\[([\s\S]*?)\]\s*\)/g, "[$1]")
    .replace(/new\s+Set\(\s*\)/g, "[]")
    .replace(/\bundefined\b/g, "null");
}

function parseInitialState(html) {
  const text = String(html || "");
  const marker = "window.__INITIAL_STATE__";
  const markerIndex = text.indexOf(marker);
  if (markerIndex < 0) throw new Error("没有找到小红书页面数据");

  const equalsIndex = text.indexOf("=", markerIndex + marker.length);
  const start = text.indexOf("{", equalsIndex + 1);
  const end = text.indexOf("</script>", start);
  if (equalsIndex < 0 || start < 0 || end < 0) {
    throw new Error("小红书页面数据不完整");
  }

  const json = stateTextToJson(text.slice(start, end));
  try {
    return JSON.parse(json);
  } catch (error) {
    throw new Error(`小红书页面数据解析失败：${error.message}`);
  }
}

function noteIdFromUrl(rawUrl) {
  try {
    const pathname = new URL(rawUrl).pathname;
    const match = pathname.match(/\/(?:explore|discovery\/item|note)\/([a-f0-9]{16,32})/i);
    return match?.[1] || "";
  } catch {
    return "";
  }
}

function findNote(state, preferredId = "") {
  const detailMap = state?.note?.noteDetailMap;
  if (detailMap && preferredId && detailMap[preferredId]?.note) {
    return detailMap[preferredId].note;
  }

  if (detailMap) {
    for (const entry of Object.values(detailMap)) {
      if (entry?.note && (!preferredId || !entry.note.noteId || entry.note.noteId === preferredId)) {
        return entry.note;
      }
    }
  }

  const seen = new Set();
  const queue = [{ value: state, depth: 0 }];
  while (queue.length) {
    const { value, depth } = queue.shift();
    if (!value || typeof value !== "object" || depth > 8 || seen.has(value)) continue;
    seen.add(value);

    if (
      (value.noteId === preferredId || (!preferredId && value.noteId)) &&
      (Array.isArray(value.imageList) || value.video)
    ) {
      return value;
    }

    for (const child of Object.values(value)) {
      if (child && typeof child === "object") queue.push({ value: child, depth: depth + 1 });
    }
  }

  return null;
}

function durationSeconds(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return number > 1000 ? number / 1000 : number;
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

function chooseXiaohongshuStream(stream) {
  const codecOrder = ["h264", "h265", "av1", "h266"];
  const codecRank = new Map(codecOrder.map((codec, index) => [codec, index]));
  const candidates = [];

  for (const codec of codecOrder) {
    const rawEntries = stream?.[codec];
    const entries = Array.isArray(rawEntries)
      ? rawEntries
      : rawEntries && typeof rawEntries === "object"
        ? [rawEntries]
        : [];

    for (const entry of entries) {
      const url = normalizeRemoteUrl(
        entry?.masterUrl || entry?.backupUrls?.find((item) => normalizeRemoteUrl(item))
      );
      if (!url) continue;
      candidates.push({
        url,
        codec,
        codecRank: codecRank.get(codec) ?? 99,
        width: Number(entry.width) || 0,
        height: Number(entry.height) || 0,
        duration: durationSeconds(entry.duration),
        size: Number(entry.size) || 0,
        quality: String(entry.qualityType || "").toUpperCase(),
      });
    }
  }

  candidates.sort((a, b) => {
    const qualityDelta = Number(b.quality === "HD") - Number(a.quality === "HD");
    if (qualityDelta) return qualityDelta;
    const codecDelta = a.codecRank - b.codecRank;
    if (codecDelta) return codecDelta;
    const areaDelta = b.width * b.height - a.width * a.height;
    if (areaDelta) return areaDelta;
    return b.size - a.size;
  });

  return candidates[0] || null;
}

function stillImageUrl(image) {
  return normalizeRemoteUrl(
    image?.urlDefault ||
      image?.infoList?.find((item) => item?.imageScene === "WB_DFT")?.url ||
      image?.urlPre ||
      image?.url
  );
}

function buildXiaohongshuResult(note, sourceUrl, resolvedUrl = sourceUrl) {
  const noteId = note?.noteId || noteIdFromUrl(resolvedUrl) || noteIdFromUrl(sourceUrl);
  const headers = {
    "User-Agent": XHS_UA,
    Referer: "https://www.xiaohongshu.com/",
  };
  const imageList = Array.isArray(note?.imageList) ? note.imageList : [];
  const noteVideoStream = chooseXiaohongshuStream(note?.video?.media?.stream);
  const originVideoKey = String(note?.video?.consumer?.originVideoKey || "").trim();
  const originVideoUrl = originVideoKey
    ? normalizeRemoteUrl(
        /^https?:\/\//i.test(originVideoKey)
          ? originVideoKey
          : `https://sns-video-bd.xhscdn.com/${originVideoKey.replace(/^\/+/u, "")}`
      )
    : "";
  const noteVideo =
    noteVideoStream ||
    (originVideoUrl
      ? {
          url: originVideoUrl,
          width: Number(imageList[0]?.width) || 0,
          height: Number(imageList[0]?.height) || 0,
          duration: 0,
        }
      : null);
  const isVideoNote =
    Boolean(noteVideo) &&
    (note?.type === "video" || imageList.length <= 1);

  if (isVideoNote) {
    const thumbnail = normalizeRemoteUrl(
      stillImageUrl(imageList[0]) ||
        note?.video?.image?.thumbnailUrl ||
        note?.video?.media?.video?.thumbnail
    );
    return {
      inspection: {
        title: String(note?.title || note?.desc?.split(/\r?\n/)[0] || `小红书视频 ${noteId}`).trim(),
        duration: noteVideo.duration,
        thumbnail,
        uploader: String(note?.user?.nickname || note?.user?.nickName || "").slice(0, 120),
        extractor: "Xiaohongshu",
        webpageUrl: sourceUrl,
        width: noteVideo.width,
        height: noteVideo.height,
        watermarkFree: true,
        kind: "video",
        mediaCount: 1,
        animatedCount: 0,
      },
      media: {
        url: noteVideo.url,
        extension: "mp4",
        type: "video",
        animated: false,
        width: noteVideo.width,
        height: noteVideo.height,
        duration: noteVideo.duration,
        headers,
      },
      watermarkedMedia: null,
    };
  }

  const gallery = [];
  for (const image of imageList) {
    const still = stillImageUrl(image);
    const liveStream = image?.livePhoto ? chooseXiaohongshuStream(image.stream) : null;
    if (liveStream) {
      gallery.push({
        type: "video",
        animated: true,
        url: liveStream.url,
        extension: "mp4",
        width: liveStream.width || Number(image.width) || 0,
        height: liveStream.height || Number(image.height) || 0,
        duration: liveStream.duration,
        thumbnail: still,
        headers,
      });
      continue;
    }

    if (!still) continue;
    gallery.push({
      type: "image",
      animated: false,
      url: still,
      extension: imageExtension(still),
      width: Number(image.width) || 0,
      height: Number(image.height) || 0,
      duration: 0,
      thumbnail: still,
      headers,
    });
  }

  if (!gallery.length && noteVideo) {
    return buildXiaohongshuResult(
      { ...note, type: "video", imageList: [] },
      sourceUrl,
      resolvedUrl
    );
  }
  if (!gallery.length) {
    throw new Error("这篇小红书笔记没有找到可下载的图片或视频");
  }

  const animatedCount = gallery.filter((item) => item.animated).length;
  const first = gallery[0];
  return {
    inspection: {
      title: String(note?.title || note?.desc?.split(/\r?\n/)[0] || `小红书笔记 ${noteId}`).trim(),
      duration: gallery.reduce((sum, item) => sum + (Number(item.duration) || 0), 0),
      thumbnail: first.thumbnail || first.url,
      uploader: String(note?.user?.nickname || note?.user?.nickName || "").slice(0, 120),
      extractor: "Xiaohongshu",
      webpageUrl: sourceUrl,
      width: first.width,
      height: first.height,
      watermarkFree: true,
      kind: "gallery",
      mediaCount: gallery.length,
      animatedCount,
    },
    media: null,
    watermarkedMedia: null,
    gallery,
  };
}

async function resolveXiaohongshuNote(rawUrl) {
  const sourceUrl = String(rawUrl || "").trim();
  if (!isXiaohongshuUrl(sourceUrl)) {
    throw new Error("不是有效的小红书链接");
  }

  const cached = noteCache.get(sourceUrl);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const response = await requestPage(sourceUrl);
  if (response.status >= 400) {
    throw new Error(`小红书页面请求失败（HTTP ${response.status}）`);
  }
  if (/\/login|\/website-login\/captcha/i.test(response.url)) {
    throw new Error("小红书返回了登录或安全验证，请从小红书 App 重新复制分享链接后再试");
  }

  const state = parseInitialState(response.body);
  const noteId = noteIdFromUrl(response.url) || noteIdFromUrl(sourceUrl);
  const note = findNote(state, noteId);
  if (!note) {
    throw new Error("没有找到这篇小红书笔记，链接可能已失效或内容不可见");
  }

  const value = buildXiaohongshuResult(note, sourceUrl, response.url);
  noteCache.set(sourceUrl, {
    value,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
  return value;
}

module.exports = {
  buildXiaohongshuResult,
  chooseXiaohongshuStream,
  isXiaohongshuUrl,
  parseInitialState,
  resolveXiaohongshuNote,
};
