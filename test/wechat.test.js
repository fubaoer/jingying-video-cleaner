"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildWechatCaptureArgs,
  friendlyWechatError,
  normalizeWechatTitle,
  wechatTitle,
} = require("../src/wechat");

test("WeChat capture errors explain how to recover", () => {
  assert.match(
    friendlyWechatError("capture", "未找到视频号播放窗口，请打开目标视频后重试"),
    /先在电脑微信中打开目标视频/
  );
  assert.match(friendlyWechatError("capture", ""), /标题/);
  assert.match(friendlyWechatError("download", "FFmpeg 不可用"), /FFmpeg/);
});

test("WeChat title hint is passed to the upstream capture command", () => {
  assert.equal(normalizeWechatTitle("  如果一个人  还在穿旧衣服  "), "如果一个人 还在穿旧衣服");
  assert.deepEqual(buildWechatCaptureArgs("capture.json", "result.json"), [
    "--capture",
    "capture.json",
    "--result",
    "result.json",
  ]);
  assert.deepEqual(
    buildWechatCaptureArgs("capture.json", "result.json", " 如果一个人还在穿旧衣服 "),
    [
      "--capture",
      "capture.json",
      "--result",
      "result.json",
      "--title",
      "如果一个人还在穿旧衣服",
    ]
  );
});

test("WeChat title uses the readable description without hashtags", () => {
  assert.equal(
    wechatTitle({ description: "每周户外实景口语练习 #英语启蒙 #英语口语" }),
    "每周户外实景口语练习"
  );
  assert.equal(wechatTitle({ description: "#英语启蒙" }, "当前视频号视频"), "#英语启蒙");
});
