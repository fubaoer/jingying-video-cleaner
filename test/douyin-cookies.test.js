"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildDouyinMediaResult,
  findAwemeInPayload,
  isDouyinUrl,
  toNetscapeCookieFile,
} = require("../src/douyin-cookies");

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

test("Douyin image notes keep every animated image in order", () => {
  const detail = {
    aweme_id: "7719898203944961638",
    desc: "上班一周穿什么",
    author: { nickname: "Kittyxx" },
    images: [
      {
        width: 1230,
        height: 1640,
        url_list: ["https://p3.douyinpic.com/one.webp"],
        download_url_list: ["https://p3.douyinpic.com/one-water.webp"],
        video: {
          duration: 1800,
          width: 720,
          height: 960,
          play_addr: { url_list: ["https://v.douyinvod.com/one.mp4"] },
          download_addr: { url_list: ["https://v.douyinvod.com/one-water.mp4"] },
        },
      },
      {
        width: 1326,
        height: 1768,
        url_list: ["https://p3.douyinpic.com/two.webp"],
        download_url_list: ["https://p3.douyinpic.com/two-water.webp"],
        video: {
          duration: 1900,
          width: 720,
          height: 960,
          play_addr: { url_list: ["https://v.douyinvod.com/two.mp4"] },
        },
      },
    ],
  };

  const result = buildDouyinMediaResult(detail, {
    webpageUrl: "https://v.douyin.com/demo/",
    cookieHeader: "s_v_web_id=test",
  });
  assert.equal(result.inspection.kind, "gallery");
  assert.equal(result.inspection.mediaCount, 2);
  assert.equal(result.inspection.animatedCount, 2);
  assert.equal(result.gallery[0].type, "video");
  assert.equal(result.gallery[0].animated, true);
  assert.equal(result.gallery[0].extension, "mp4");
  assert.equal(result.gallery[0].watermarkedUrl, "https://v.douyinvod.com/one-water.mp4");
  assert.match(result.gallery[1].url, /two\.mp4$/);
});

test("Douyin payload lookup accepts detail and post responses", () => {
  const detail = { aweme_id: "123456789" };
  assert.equal(findAwemeInPayload({ aweme_detail: detail }, "123456789"), detail);
  assert.equal(
    findAwemeInPayload({ aweme_list: [{ aweme_id: "other" }, detail] }, "123456789"),
    detail
  );
  assert.equal(findAwemeInPayload({ aweme_list: [{ aweme_id: "other" }] }, "123456789"), null);
});
