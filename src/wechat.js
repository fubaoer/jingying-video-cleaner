"use strict";

const fsp = require("node:fs/promises");

function friendlyWechatError(stage, detail) {
  const message = String(detail || "").trim();
  const captureHint =
    "没有找到当前播放的视频号视频。请先在电脑微信中打开目标视频并播放几秒；如仍失败，请填写视频标题中的一段文字后再试。";

  if (stage === "capture") {
    if (
      !message ||
      /PC 微信|播放窗口|渲染进程|标题匹配|播放几秒|播放进程|未找到媒体参数/i.test(message)
    ) {
      return captureHint;
    }
    return `未能读取当前视频号视频。请重新播放后重试。${message}`;
  }

  if (/ffmpeg|全片解码|解码验证/i.test(message)) {
    return `视频号视频下载失败，当前电脑的 FFmpeg 不可用或无法验证视频。请重新启动一键效后重试。`;
  }
  if (/取消|cancel/i.test(message)) return "任务已取消";
  return "视频号视频下载失败。请确认微信中的视频仍能正常播放，然后再试一次。";
}

function normalizeWechatTitle(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 80);
}

function buildWechatCaptureArgs(capturePath, resultPath, titleHint = "") {
  const args = ["--capture", capturePath, "--result", resultPath];
  const title = normalizeWechatTitle(titleHint);
  if (title) args.push("--title", title);
  return args;
}

function wechatTitle(media, fallback = "视频号视频") {
  const description = String(media?.description || media?.objectDesc?.description || "")
    .replace(/\s+/g, " ")
    .trim();
  const beforeHashtag = description.split("#")[0].trim();
  return (beforeHashtag || description || fallback).slice(0, 200);
}

async function readWechatJson(filePath) {
  try {
    return JSON.parse(await fsp.readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

module.exports = {
  buildWechatCaptureArgs,
  friendlyWechatError,
  normalizeWechatTitle,
  readWechatJson,
  wechatTitle,
};
