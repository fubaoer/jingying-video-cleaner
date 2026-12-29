"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isDouyinUrl, toNetscapeCookieFile } = require("../src/douyin-cookies");

test("Douyin URL detection covers www and short hosts", () => {
  assert.equal(isDouyinUrl("https://www.douyin.com/video/7698677785216449211"), true);
  assert.equal(isDouyinUrl("https://v.douyin.com/abc123/"), true);
  assert.equal(isDouyinUrl("https://example.com/video/123"), false);
});

test("cookies are serialized for yt-dlp", () => {
  const output = toNetscapeCookieFile([
    {
      domain: ".douyin.com",
      path: "/",
      secure: true,
      httpOnly: true,
      expires: 1798084903,
      name: "ttwid",
      value: "test-value",
    },
    {
      domain: "www.douyin.com",
      path: "/",
      secure: false,
      httpOnly: false,
      expires: -1,
      name: "s_v_web_id",
      value: "verify_test",
    },
  ]);

  assert.match(output, /^# Netscape HTTP Cookie File/);
  assert.match(
    output,
    /#HttpOnly_\.douyin\.com\tTRUE\t\/\tTRUE\t1798084903\tttwid\ttest-value/
  );
  assert.match(output, /www\.douyin\.com\tFALSE\t\/\tFALSE\t0\ts_v_web_id\tverify_test/);
});
