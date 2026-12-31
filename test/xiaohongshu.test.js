"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildXiaohongshuResult,
  chooseXiaohongshuStream,
  isXiaohongshuUrl,
  parseInitialState,
} = require("../src/xiaohongshu");

test("Xiaohongshu URL detection covers short links and note hosts", () => {
  assert.equal(isXiaohongshuUrl("https://xhslink.com/o/56UK4WdThev"), true);
  assert.equal(
    isXiaohongshuUrl("https://www.xiaohongshu.com/explore/6b13c86b00000000130071ea"),
    true
  );
  assert.equal(isXiaohongshuUrl("https://example.com/explore/6b13c86b00000000130071ea"), false);
});

test("Xiaohongshu initial state tolerates sets and undefined", () => {
  const html = `<!doctype html><script>
    window.__INITIAL_STATE__ = {
      "note": {
        "noteDetailMap": {
          "6b13c86b00000000130071ea": {
            "note": {
              "noteId": "6b13c86b00000000130071ea",
              "title": "测试笔记",
              "imageList": []
            }
          }
        },
        "loading": undefined,
        "ids": new Set([])
      }
    };
  </script>`;
  const state = parseInitialState(html);
  assert.equal(
    state.note.noteDetailMap["6b13c86b00000000130071ea"].note.title,
    "测试笔记"
  );
  assert.deepEqual(state.note.ids, []);
  assert.equal(state.note.loading, null);
});

test("Xiaohongshu live photos are extracted as a mixed image and video gallery", () => {
  const note = {
    noteId: "6b13c86b00000000130071ea",
    type: "normal",
    title: "三张图里有两张动图",
    desc: "",
    user: { nickname: "测试用户" },
    imageList: [
      {
        width: 1200,
        height: 1600,
        livePhoto: false,
        urlDefault:
          "http://sns-webpic-qc.xhscdn.com/20261231/abc/notes_pre_post/demo!nd_dft_wlteh_jpg_3",
      },
      {
        width: 1200,
        height: 1600,
        livePhoto: true,
        urlDefault:
          "http://sns-webpic-qc.xhscdn.com/20261231/def/notes_pre_post/live-1!nd_dft_wlteh_jpg_3",
        stream: {
          h264: [
            {
              masterUrl: "http://sns-video-v4.xhscdn.com/stream/live-1.mp4",
              qualityType: "HD",
            },
          ],
        },
      },
      {
        width: 1200,
        height: 1600,
        livePhoto: true,
        urlDefault:
          "http://sns-webpic-qc.xhscdn.com/20261231/ghi/notes_pre_post/live-2!nd_dft_wlteh_jpg_3",
        stream: {
          h264: [
            {
              masterUrl: "http://sns-video-v4.xhscdn.com/stream/live-2.mp4",
              qualityType: "HD",
            },
          ],
        },
      },
    ],
  };

  const result = buildXiaohongshuResult(
    note,
    "https://xhslink.com/o/demo",
    "https://www.xiaohongshu.com/discovery/item/6b13c86b00000000130071ea"
  );
  assert.equal(result.inspection.kind, "gallery");
  assert.equal(result.inspection.mediaCount, 3);
  assert.equal(result.inspection.animatedCount, 2);
  assert.equal(result.gallery[0].type, "image");
  assert.equal(result.gallery[0].extension, "jpg");
  assert.match(result.gallery[0].url, /^https:\/\//);
  assert.equal(result.gallery[1].type, "video");
  assert.equal(result.gallery[1].animated, true);
  assert.equal(result.gallery[1].extension, "mp4");
});

test("Xiaohongshu video notes prefer H264 over other codecs", () => {
  const stream = chooseXiaohongshuStream({
    h265: [{ masterUrl: "https://example.com/hevc.mp4", qualityType: "HD" }],
    h264: [
      { masterUrl: "https://example.com/sd.mp4", qualityType: "SD" },
      { masterUrl: "https://example.com/h264.mp4", qualityType: "HD" },
    ],
  });
  assert.equal(stream.url, "https://example.com/h264.mp4");
});

test("Xiaohongshu video notes fall back to the original video key", () => {
  const result = buildXiaohongshuResult(
    {
      noteId: "6b13c86b00000000130071ea",
      type: "video",
      title: "视频笔记",
      desc: "",
      user: { nickname: "测试用户" },
      imageList: [
        {
          width: 1080,
          height: 1920,
          urlDefault:
            "http://sns-webpic-qc.xhscdn.com/20261231/cover/notes_pre_post/cover!nd_dft_wlteh_jpg_3",
        },
      ],
      video: {
        media: { stream: {} },
        consumer: { originVideoKey: "stream/original.mp4" },
      },
    },
    "https://xhslink.com/o/video-demo"
  );

  assert.equal(result.inspection.kind, "video");
  assert.equal(result.media.url, "https://sns-video-bd.xhscdn.com/stream/original.mp4");
  assert.equal(result.media.extension, "mp4");
});
