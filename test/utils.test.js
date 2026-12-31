"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
  buildVideoFilters,
  extractUrlFromText,
  isSafeRemoteUrl,
  normalizeArea,
  parseClockTime,
  safeSubpath,
  summarizeProcessError,
} = require("../src/utils");

test("URL is extracted from Douyin share text", () => {
  assert.equal(
    extractUrlFromText(
      "https\\://v.douyin.com/RtlTL7oxdQE/ WMw:/ i@C.ho 01/29 :6pm&#x20;"
    ),
    "https://v.douyin.com/RtlTL7oxdQE/"
  );
  assert.equal(
    extractUrlFromText("复制打开抖音 https://www.douyin.com/video/123456 ，看看视频"),
    "https://www.douyin.com/video/123456"
  );
});

test("URL is extracted from Xiaohongshu share text", () => {
  assert.equal(
    extractUrlFromText("复制本条信息，打开小红书 https://xhslink.com/o/56UK4WdThev 后查看"),
    "https://xhslink.com/o/56UK4WdThev"
  );
});

test("URL validation allows public HTTP addresses", () => {
  assert.equal(isSafeRemoteUrl("https://example.com/video/123"), true);
  assert.equal(isSafeRemoteUrl("http://media.example.org/clip.mp4"), true);
});

test("URL validation blocks non-HTTP and local addresses", () => {
  assert.equal(isSafeRemoteUrl("file:///C:/video.mp4"), false);
  assert.equal(isSafeRemoteUrl("http://127.0.0.1/video.mp4"), false);
  assert.equal(isSafeRemoteUrl("http://localhost:8080/video.mp4"), false);
  assert.equal(isSafeRemoteUrl("http://192.168.1.10/video.mp4"), false);
  assert.equal(isSafeRemoteUrl("http://127.0.0.1/video.mp4", true), true);
});

test("safeSubpath rejects traversal", () => {
  const root = path.resolve("storage", "downloads");
  assert.equal(safeSubpath(root, "abc/video.mp4"), path.join(root, "abc", "video.mp4"));
  assert.throws(() => safeSubpath(root, "../outside.mp4"), /Unsafe file path/);
});

test("watermark area is clamped to the video frame", () => {
  assert.deepEqual(normalizeArea({ x: -8, y: 90, width: 200, height: 30 }, 100, 100), {
    x: 1,
    y: 90,
    width: 98,
    height: 9,
  });
});

test("delogo filter chain is generated from normalized areas", () => {
  const result = buildVideoFilters(
    [
      { x: 4, y: 5, width: 30, height: 12 },
      { x: 60, y: 70, width: 20, height: 10 },
    ],
    "delogo"
  );
  assert.equal(result.videoMap, "[outv]");
  assert.equal(
    result.filter,
    "[0:v]delogo=x=4:y=5:w=30:h=12:show=0,delogo=x=60:y=70:w=20:h=10:show=0[outv]"
  );
});

test("blur filter uses a crop and overlay", () => {
  const result = buildVideoFilters([{ x: 10, y: 20, width: 40, height: 15 }], "blur");
  assert.match(result.filter, /crop=40:15:10:20,format=yuv444p,boxblur=\d+:2/);
  assert.match(result.filter, /overlay=10:20,format=yuv420p\[outv\]/);
});

test("clock parsing and error summaries are useful", () => {
  assert.equal(parseClockTime("01:02:03.50"), 3723.5);
  assert.match(
    summarizeProcessError("noise\nERROR: This video requires sign in\nmore noise"),
    /requires sign in/
  );
});
