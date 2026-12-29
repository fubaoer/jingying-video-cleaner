"use strict";

const net = require("node:net");
const path = require("node:path");

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function isPrivateIpv4(hostname) {
  if (!net.isIPv4(hostname)) return false;
  const parts = hostname.split(".").map(Number);
  const [a, b] = parts;
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function extractUrlFromText(value) {
  const text = String(value || "")
    .trim()
    .replace(/\\\//g, "/")
    .replace(/\\:/g, ":");
  const match = text.match(/https?:\/\/[^\s<>"'`]+/i);
  if (!match) return "";

  const candidate = match[0].replace(/[，。！？；、)\]}>】》]+$/u, "");
  try {
    return new URL(candidate).href;
  } catch {
    return candidate;
  }
}

function isSafeRemoteUrl(rawUrl, allowLocal = false) {
  try {
    const parsed = new URL(rawUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) return false;
    if (allowLocal) return Boolean(parsed.hostname);

    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "::1" ||
      host === "0.0.0.0" ||
      isPrivateIpv4(host)
    ) {
      return false;
    }
    return Boolean(host);
  } catch {
    return false;
  }
}

function safeSubpath(root, relativePath) {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, relativePath);
  const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  if (resolved !== resolvedRoot && !resolved.startsWith(prefix)) {
    throw new Error("Unsafe file path");
  }
  return resolved;
}

function normalizeArea(area, width, height) {
  if (!area || !Number.isFinite(Number(area.x)) || !Number.isFinite(Number(area.y))) {
    throw new Error("框选区域无效");
  }

  const margin = 1;
  const x = clamp(Math.round(Number(area.x)), margin, Math.max(margin, width - margin - 2));
  const y = clamp(Math.round(Number(area.y)), margin, Math.max(margin, height - margin - 2));
  const maxWidth = width - x - margin;
  const maxHeight = height - y - margin;
  const areaWidth = clamp(Math.round(Number(area.width)), 2, Math.max(2, maxWidth));
  const areaHeight = clamp(Math.round(Number(area.height)), 2, Math.max(2, maxHeight));

  if (areaWidth < 2 || areaHeight < 2) {
    throw new Error("框选区域过小");
  }

  return { x, y, width: areaWidth, height: areaHeight };
}

function buildVideoFilters(areas, method) {
  if (!Array.isArray(areas) || areas.length === 0) {
    throw new Error("请先框选水印区域");
  }

  if (method === "delogo") {
    const chain = areas
      .map(
        ({ x, y, width, height }) =>
          `delogo=x=${x}:y=${y}:w=${width}:h=${height}:show=0`
      )
      .join(",");
    return {
      filter: `[0:v]${chain}[outv]`,
      videoMap: "[outv]",
    };
  }

  if (method === "blur") {
    const filters = [];
    let base = "0:v";

    areas.forEach(({ x, y, width, height }, index) => {
      const splitBase = `base${index}`;
      const crop = `crop${index}`;
      const blurred = `blurred${index}`;
      const output = index === areas.length - 1 ? "outv" : `stage${index}`;
      const radius = Math.max(1, Math.min(20, Math.floor(Math.min(width, height) / 4)));
      filters.push(`[${base}]split=2[${splitBase}][${crop}]`);
      filters.push(
        `[${crop}]crop=${width}:${height}:${x}:${y},format=yuv444p,boxblur=${radius}:2[${blurred}]`
      );
      filters.push(
        `[${splitBase}][${blurred}]overlay=${x}:${y},format=yuv420p[${output}]`
      );
      base = output;
    });

    return {
      filter: filters.join(";"),
      videoMap: "[outv]",
    };
  }

  throw new Error("不支持的处理方式");
}

function parseClockTime(value) {
  if (!value || value === "N/A") return 0;
  const parts = value.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return Number(value) || 0;
}

function summarizeProcessError(stderr, fallback = "处理失败") {
  const lines = String(stderr || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const useful = lines
    .filter(
      (line) =>
        /ERROR|Error|error|失败|Unsupported|Invalid|not found|HTTP Error|Sign in/i.test(line)
    )
    .slice(-5);
  return (useful.length ? useful : lines.slice(-5)).join("\n") || fallback;
}

module.exports = {
  buildVideoFilters,
  clamp,
  extractUrlFromText,
  isSafeRemoteUrl,
  normalizeArea,
  parseClockTime,
  safeSubpath,
  summarizeProcessError,
};
