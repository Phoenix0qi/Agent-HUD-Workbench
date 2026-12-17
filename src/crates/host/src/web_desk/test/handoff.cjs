// Playwright handles every URL in-process, including fake writes. This test
// does not connect to a desktop application, MCP, or an HTTP listener.
const { chromium, expect } = require("@playwright/test");
const path = require("node:path"),
  fs = require("node:fs");
const assert = require("node:assert/strict");

const root = path.join(__dirname, "..");
const fixture = [
  { id: "f-1381", client: "codex", title: "统计本月费用与变化趋势" },
  { id: "c-7202", client: "deepseek", title: "复核异常波动" },
  { id: "f-1381", client: "claude", title: "撰写周报" },
  { id: "m-5571", client: "codex", title: "检查新旧接口的兼容性" },
];
const data = (extra) => [
  { id: "q", isPrompt: true, text: "检查本月费用。" },
  { id: "a", isPrompt: false, text: "这是上一轮的数据。" },
  ...extra,
];
const pair = (i) => JSON.stringify([fixture[i].client, fixture[i].id]);
const endpoint = ({ client, id, title }) => ({ client, sessionId: id, title });
const trace = [
  {
    id: "1",
    repliedBy: "2",
    state: "delivered",
    from: endpoint(fixture[2]),
    to: endpoint(fixture[1]),
  },
  {
    id: "2",
    replyTo: "1",
    state: "queued",
    from: endpoint(fixture[1]),
    to: endpoint(fixture[2]),
  },
  {
    id: "3",
    repliedBy: "4",
    state: "queued",
    from: endpoint(fixture[3]),
    to: endpoint(fixture[2]),
  },
];

(async () => {
  const browser = await chromium.launch({
    channel: "msedge",
    headless: true,
    args: ["--disable-gpu", "--disable-background-networking"],
  });
  const out = process.env.HUD_TEST_SHOTS;
  const errors = [],
    writes = [],
    passed = [];
  const pass = (s) => {
    passed.push(s);
    console.log("OK", s);
  };
  try {
    for (const mode of ["local", "remote", "readonly"]) {
      const p = await browser.newPage({
        viewport: { width: 1200, height: 780 },
        locale: "zh-CN",
        colorScheme: "dark",
      });
      const at = (css) => p.locator(css);
      const shot = async (name, element = p) => {
        if (!out) return;
        fs.mkdirSync(out, { recursive: true });
        await element.screenshot({
          path: path.join(out, "handoff-" + name + ".png"),
        });
      };
      p.setDefaultTimeout(4500);
      p.on("pageerror", (e) => errors.push(e.message));
      const base = "http://127.0.0.1:58304";
      let imported = 0,
        sparse = mode === "readonly",
        marker = [],
        pending = false,
        dest = true,
        receipt = "queued",
        enabled = true,
        replace = false;
      await p.route("**/*", async (route) => {
        const req = route.request(),
          url = new URL(req.url());
        if (url.origin !== base) return route.abort();
        const name = url.pathname.slice(1) || "index.html";
        if (req.method() === "GET") {
          if (name === "handoff.js") imported++;
          if (
            !/^(mark\.svg|index\.html|desk\.css|(?:desk|view|handoff)\.js|(?:codex|deepseek|claude)\.png)$/.test(
              name,
            )
          )
            return route.abort();
          const file = name.endsWith(".png")
            ? path.resolve(
                root,
                "../../../../packages/hud/src/assets",
                name === "codex.png" ? "chatgpt.png" : name,
              )
            : path.join(root, name);
          return route.fulfill({ path: file });
        }
        const args = req.postDataJSON();
        const ok = (json) => route.fulfill({ json });
        switch (name) {
          case "pair":
            return ok({ key: "test" });
          case "status":
            return ok({
              remote: mode === "remote",
              writable: mode !== "readonly",
              seconds: 3600,
            });
          case "sessions":
            return ok({
              items: fixture.map((m) => ({
                source: m.client,
                id: m.id,
                title: m.title,
                state: "idle",
              })),
            });
          case "targets":
            return ok({
              sessions: fixture.map((m, i) => ({
                ...m,
                reachable: i !== 1 || dest,
              })),
            });
          case "traffic":
            return ok({
              enabled,
              messages: trace.map((m, i) => ({
                ...m,
                sentAtMs: Date.now() - (i + 1) * 60000,
              })),
            });
          case "history":
            if (sparse && args.id === fixture[0].id && args.source === "codex") {
              const at = args.before ?? 1600;
              if (sparse === "fail")
                return ok({ messages: [], messageNotice: "测试日志暂不可读" });
              if (at > 400) return ok({
                messages: [], nextMessageCursor: at, previousMessageCursor: at - 100,
                messagesTruncatedBefore: true,
              });
              return ok({
                messages: [{ id: "recovered", text: "第十三页的历史回复", isPrompt: false }],
                nextMessageCursor: at,
              });
            }
            return ok({
              messagesPending: pending,
              messages:
                args.source === "codex" && args.id === "f-1381"
                  ? replace
                    ? marker
                    : data(marker)
                  : data([]),
            });
          case "stats":
            return ok({});
          case "relay":
            writes.push(args);
            return ok({ state: receipt });
          default:
            errors.push("Unexpected " + name);
            return route.abort();
        }
      });
      await p.goto(base + "/#synthetic");
      await expect(at("#list .item")).toHaveCount(4);
      if (mode === "readonly") {
        await expect(at("#history")).toContainText("第十三页的历史回复");
        pass("只读控制台自动跨过十二页工具记录");
        await at("#list .item").nth(1).click();
        await expect(at("#history")).toContainText("这是上一轮的数据。");
        sparse = "fail";
        await at("#list .item").nth(0).click();
        await expect(at("#error")).toContainText("测试日志暂不可读");
        await expect(at("#history")).not.toContainText("这是上一轮的数据。");
        sparse = false;
        await at("#history button.more").click();
        await expect(at("#history")).toContainText("这是上一轮的数据。");
        await expect(at("#error")).toBeHidden();
        pass("日志不可用时能重试，且不串到其他会话");
      }
      await at('nav [data-tab="log"]').click();
      if (mode !== "local") {
        await expect(at("#planRelay")).toBeHidden();
        await expect(at("#startRelay")).toBeVisible({
          visible: mode !== "readonly",
        });
        await expect(at("#log .replyState")).toHaveCount(0);
        assert.equal(imported, 0);
        pass(mode + " 不载入接力模块，保留原访问权限");
        await p.close();
        continue;
      }
      const jobs = at("#jobs .handoff");
      const plan = async (from = 0, to = 1, note = "") => {
        await at("#planRelay").click();
        await at("#from").selectOption(pair(from));
        await at("#to").selectOption(pair(to));
        await at("#words").fill(note);
        await at("#confirm").click();
      };
      const refresh = () => at("#refresh").click();
      await expect(at("#log .replyState")).toHaveText([
        "回信 · 已排队",
        "有回信 · 投递待核对",
      ]);
      pass("回信按消息编号对应投递状态，缺记录时提示待核对");
      const note = "请核对费用增长的原因，列出需要复查的项目。";
      const result =
        "本月总费用较上月上升 12%，增量主要来自数据存储与计算服务。";
      await plan(0, 1, note);
      await expect(jobs).toHaveCount(1);
      await expect(jobs).toContainText("等待新回复");
      await plan(0, 1);
      await expect(at("#dialogResult")).toContainText("相同的接力");
      await at("#cancel").click();
      pass("按来源与接收会话拒绝重复接力");
      await plan(3, 2, "根据兼容性报告补充迁移说明。");
      await expect(jobs).toHaveCount(2);
      marker = [{ id: "p2", isPrompt: true, text: "问题不会触发接力" }];
      await refresh();
      await expect(at("#handoffCount")).toBeHidden();
      pending = true;
      marker.push({ id: "n", isPrompt: false, text: result });
      await refresh();
      await expect(jobs.first()).toContainText("同步");
      assert.equal(writes.length, 0);
      pass("忽略旧答复、用户问题和同步中的内容");
      pending = false;
      await refresh();
      await expect(at("#handoffCount")).toHaveText("1");
      await expect(jobs.first()).toContainText("待确认");
      await expect(jobs.last()).toContainText("等待新回复");
      await shot("tasks");
      await at("#jobs .tint").click();
      await expect(at("#to")).toBeDisabled();
      await expect(at("#from")).toBeDisabled();
      await expect(at("#words")).toHaveValue(note + "\n\n" + result);
      await shot("review", at("#dialog"));
      const edited = "重点核对存储费用。";
      await at("#words").fill(edited);
      await at("#ask").uncheck();
      await at("#cancel").click();
      await refresh();
      await at("#jobs .tint").click();
      await expect(at("#words")).toHaveValue(edited);
      await expect(at("#ask")).not.toBeChecked();
      assert.equal(writes.length, 0);
      pass("人工确认前无投递，编辑后可关闭并恢复，路由锁定");
      await at("#cancel").click();
      await at("#theme").click();
      for (const width of [860, 720, 390, 320]) {
        await p.setViewportSize({ width, height: 880 });
        assert.equal(
          await p.evaluate(() =>
            ["log", "jobs", "app"].every((id) => {
              const n = document.getElementById(id);
              return n.scrollWidth <= n.clientWidth;
            }),
          ),
          true,
        );
        if (width === 390) {
          await p.waitForTimeout(200);
          await shot("narrow");
        }
      }
      await p.setViewportSize({ width: 1152, height: 780 });
      await at("#jobs .discard").last().click();
      await expect(jobs).toHaveCount(1);
      assert.equal(writes.length, 0);
      pass("4 档响应式宽度、明暗主题，撤销仅移除指定项");
      dest = false;
      const sync = async () => {
        const done = p.waitForResponse((r) => r.url() === base + "/targets");
        await refresh();
        await done;
        await p.waitForTimeout(80);
      };
      await sync();
      await at("#jobs .tint").click();
      await expect(at("#confirm")).toBeDisabled();
      await at("#cancel").click();
      dest = true;
      await sync();
      await at("#jobs .tint").click();
      await at("#confirm").click();
      await expect(at("#handoffs")).toBeHidden();
      assert.equal(writes.length, 1);
      assert.equal(writes[0].text, edited);
      assert.equal(writes[0].reply, false);
      assert.equal(writes[0].from.client, "codex");
      assert.equal(writes[0].target.client, "deepseek");
      pass("目标掉线阻止发送，恢复后只转交一次审核过的文字与回信选择");
      await plan();
      await expect(jobs).toHaveCount(1);
      marker.push({
        id: "next",
        isPrompt: false,
        text: "<script>invalid</script>",
      });
      await refresh();
      await expect(at("#jobs .tint")).toBeVisible();
      await expect(at("#jobs script")).toHaveCount(0);
      receipt = "uncertain";
      await at("#jobs .tint").click();
      await at("#confirm").click();
      await expect(jobs).toContainText("投递结果不明");
      await expect(at("#jobs .tint")).toHaveCount(0);
      await refresh();
      assert.equal(writes.length, 2);
      pass("不执行回复中的 HTML，回执不明停发，刷新列表不重发");
      await at("#jobs .discard").click();
      await plan();
      await expect(jobs).toHaveCount(1);
      replace = true;
      marker = [
        {
          id: "older",
          isPrompt: false,
          text: "错位的旧消息",
          timestamp: "2020-01-01T00:00:00Z",
        },
      ];
      await refresh();
      await expect(jobs).toContainText("记录已翻页");
      await expect(at("#jobs .tint")).toHaveCount(0);
      marker.push({
        id: "newer",
        isPrompt: false,
        text: "这是新消息",
        timestamp: new Date(Date.now() + 1000).toISOString(),
      });
      await refresh();
      await expect(jobs).toContainText("这是新消息");
      await expect(jobs).toContainText("来源历史已翻页");
      pass("历史错位时拒收过期消息，新回复需带时间证据并标记人工核对");
      assert.equal(
        await p.evaluate(() =>
          /核对|script|费用/.test(
            JSON.stringify([localStorage, sessionStorage]),
          ),
        ),
        false,
      );
      await p.reload();
      await expect(at("#list .item")).toHaveCount(4);
      await at('nav [data-tab="log"]').click();
      await expect(at("#handoffs")).toBeHidden();
      pass("未写入接力正文或草稿，页面重载后清空");
      await p.close();
    }
    assert.deepEqual(errors, []);
    assert.equal(writes.length, 2);
    if (out)
      fs.writeFileSync(
        path.join(out, "handoff-tests.json"),
        JSON.stringify(
          {
            description:
              "隔离 Edge 实际界面资源，所有请求均使用合成数据，未连接本机服务。",
            passed,
            errors,
            simulatedWrites: writes.length,
          },
          null,
          2,
        ),
      );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
