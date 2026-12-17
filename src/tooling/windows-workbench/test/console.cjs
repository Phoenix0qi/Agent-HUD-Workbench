// Invoked by the host's ignored browser_console_interactions test with
// synthetic data. Never connect these scenarios to a production instance.
const { chromium, expect } = require("@playwright/test"),
  path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const url = process.env.HUD_TEST_URL,
  out = process.env.HUD_TEST_SHOTS;
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/#[a-f0-9]{32}$/);
(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const p = await b.newPage({
      viewport: { width: 1440, height: 900 },
      locale: "zh-CN",
      colorScheme: "dark",
    });
    const issues = [];
    p.on("pageerror", (e) => issues.push(e.message));
    p.on("console", (e) => {
      if (e.type() === "error") { console.error(e.location(),e.text()); issues.push(e.text()); }
    });
    p.setDefaultTimeout(6500);
    p.on("response", (r) => {
      if (r.status() >= 400)
        console.error("HTTP", r.status(), new URL(r.url()).pathname);
    });
    const at = (s) => p.locator(s);
    const shot = async (name) => {
      if (!out) return;
      fs.mkdirSync(out, { recursive: true });
      await p.screenshot({ path: path.join(out, name + ".png") });
    };
    const size = async (w, h) => {
      await p.setViewportSize({ width: w, height: h });
      await p.waitForTimeout(150);
      assert.deepEqual(
        await p.evaluate(() => [
          document.documentElement.scrollWidth,
          document.body.scrollWidth,
        ]),
        [w, w],
      );
    };
    await p.goto(url);
    await expect(at("#list .item")).toHaveCount(90);
    await expect(at("article")).toHaveCount(6);
    await expect(at("#mini meter")).toHaveCount(24);
    assert(!p.url().includes("#"));
    await expect(at("#title h2")).toHaveCSS("white-space", "nowrap");
    assert(
      await at("#history").evaluate(
        (n) => Math.abs(n.scrollHeight - n.clientHeight - n.scrollTop) < 3,
      ),
    );
    await shot("desktop");
    await require("./console-preview.cjs")({p,at,expect,shot,size});
    await at("#history .more").click();
    await expect(at("article")).toHaveCount(7);
    await at("#draft").fill("保留甲的草稿");
    await at(".item").nth(1).click();
    await expect(at("#draft")).toHaveValue("");
    await expect(at("#history")).toContainText("<img src=x");
    await expect(at("article img")).toHaveCount(0);
    await at(".item").first().click();
    await expect(at("#draft")).toHaveValue("保留甲的草稿");
    await at("#draft").fill("拒绝");
    await at("#send").click();
    await expect(at("#result")).toContainText("模拟未送达");
    await expect(at("#draft")).toHaveValue("拒绝");
    await at("#draft").fill("中文本机模拟");
    await at("#draft").press("Control+Enter");
    await expect(at("#result")).toHaveText("已排队");
    await expect(at("#draft")).toHaveValue("");
    await at("#relay").click();
    await expect(at("#confirm")).toBeDisabled();
    await at("#to").selectOption({ index: 1 });
    await at("#words").fill("检查试验结果");
    await shot("relay");
    await at("#confirm").click();
    await expect(at("#log")).toBeVisible();
    await expect(at(".routeRow").first()).toContainText("已排队");
    await at("#transfers .routeLink").last().click();
    await expect(at("#title")).toContainText("DeepSeek");
    await at("#list .more").click();
    await expect(at("#list .item")).toHaveCount(124);
    await at("#query").fill("分析 Agent HUD 桌面与 Android 方案");
    await expect(at("#list .item")).toHaveCount(1);
    await at("#query").press("Enter");
    await expect(at("#title")).toContainText("Android 方案");
    await expect(at("#send")).toBeDisabled();
    await at("#clear").click();
    await expect(at("#list .item")).toHaveCount(90);
    await at("#agent").selectOption("deepseek");
    await expect(at("#list .item")).toHaveCount(31);
    await at("#project").selectOption("p1");
    await expect(at("#list .item")).toHaveCount(10);
    await at("[data-state=waiting]").click();
    await expect(at("#list .item")).toHaveCount(0);
    await at("#clear").click();
    await expect(at("#list .item")).toHaveCount(90);
    await at(".item").first().click();
    await at("nav [data-tab=stats]").click();
    await expect(at(".usageRow")).toHaveCount(2);
    await at("#theme").click();
    await at("[data-days='30']").click();
    await shot("stats");
    for (const w of [1280, 1080, 860, 720, 480, 390, 360, 320]) {
      await size(w, 800);
      await at("nav [data-tab=stats]").click();
      await size(w, 800);
      await at("nav [data-tab=log]").click();
      await size(w, 800);
      await at("nav [data-tab=chat]").click();
      await size(w, 800);
      if (w <= 720) {
        if (await at("#back").isVisible()) await at("#back").click();
        await expect(at("#sidebar")).toBeVisible();
        if (w === 390) await shot("phone-list");
        await at(".item").first().click();
        await expect(at("#draft")).toBeVisible();
        if (w === 390) await shot("phone");
      }
    }
    await at("#back").click();
    await at("#new").click();
    await at("#words").fill("新建模拟任务");
    await at("#confirm").click();
    await expect(at("#title")).toContainText("新建模拟任务");
    await p.reload();
    await expect(at("#app")).toBeVisible();
    await at("#leave").click();
    await expect(at("#login")).toBeVisible();
    await p.waitForTimeout(300);
    assert.deepEqual(issues, []);
    console.log(
      "PASS · production loopback · login + session restore + logout · history · drafts · send/refuse · relay · new · global search · paging · filters · 8 sizes x 3 views · 2 themes",
    );
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
