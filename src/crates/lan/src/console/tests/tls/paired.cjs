// Test-only browser with a fresh profile and a single ephemeral TLS key.
// The listener lives in the parent test and only binds 127.0.0.1.
const { chromium, expect } = require("@playwright/test");
const { createHash, X509Certificate } = require("node:crypto");
const assert = require("node:assert/strict");
const path = require("node:path");
const url = process.env.HUD_TLS_URL;
const writable = process.env.HUD_TLS_WRITE === "true";
const code = process.env.HUD_TLS_CODE;
assert.match(url, /^https:\/\/127\.0\.0\.1:\d+$/);
assert.match(code, /^[0-9a-f]{12}$/);
const cert = new X509Certificate(
  Buffer.from(process.env.HUD_TLS_CERT, "base64"),
);
const spki = cert.publicKey.export({ type: "spki", format: "der" });
const pin = createHash("sha256").update(spki).digest("base64");
const screen = process.env.HUD_TEST_SHOTS;

(async () => {
  const b = await chromium.launch({
    channel: "msedge",
    headless: true,
    args: ["--ignore-certificate-errors-spki-list=" + pin],
  });
  try {
    const page = await b.newPage({
      viewport: { width: 1280, height: 780 },
      locale: "zh-CN",
      colorScheme: writable ? "dark" : "light",
    });
    const errors = [];
    page.setDefaultTimeout(6000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === url
        ? route.continue()
        : route.abort(),
    );
    const at = (selector) => page.locator(selector);
    const shot = async (name) => {
      if (screen)
        await page.screenshot({ path: path.join(screen, name + ".png") });
    };
    const response = await page.goto(url);
    assert.equal(response.status(), 200);
    const details = await response.securityDetails();
    assert.match(details.protocol, /TLS 1\.3/);
    assert.match(details.subjectName, /Agent HUD loopback/);
    await expect(at("#pair")).toBeVisible();
    await expect(at("#hello")).toContainText("指纹");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      390,
    );
    if (!writable) await shot("pairing-phone");
    await at("#code").fill("00000000000x");
    await at("#pair button").click();
    await expect(at("#authError")).toContainText("不正确");
    await at("#code").fill(code.toUpperCase().match(/.{4}/g).join("-"));
    await at("#pair button").click();
    await expect(at("#app")).toBeVisible();
    await expect(at("#code")).toHaveValue("");
    assert.equal(page.url(), url + "/");
    await expect(at(".item")).toHaveCount(1);
    await at(".item .mark img").evaluate((img) => img.decode());
    await at(".item").first().click();
    await expect(at("#history")).toContainText("联调记录");
    await expect(at("#status")).toContainText(writable ? "可发送" : "只读");
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      390,
    );
    if (writable) {
      await expect(at("#draft")).toBeEnabled();
      await at("#draft").fill("远程中文回复");
      await shot("paired-write-phone");
    } else await shot("paired-readonly-phone");
    await page.setViewportSize({ width: 1280, height: 780 });
    await expect(at("#status")).toBeVisible();
    await expect(at("#mini meter")).toHaveCount(24);
    if (writable) {
      await expect(at("#draft")).toHaveValue("远程中文回复");
      await shot("paired-write");
      await page.setViewportSize({ width: 390, height: 844 });
      await at("#send").click();
      await expect(at("#result")).toHaveText("已排队");
      await expect(at("#draft")).toHaveValue("");
      await page.setViewportSize({ width: 1280, height: 780 });
      await at("#relay").click();
      await at("#to").selectOption({ index: 1 });
      await at("#words").fill("转交复核");
      await at("#confirm").click();
      await expect(at("#log")).toBeVisible();
    } else {
      await expect(at("#draft")).toBeDisabled();
      await expect(at("#send")).toBeDisabled();
      await expect(at("#relay")).toBeHidden();
      await expect(at("#new")).toBeHidden();
      await expect(at(".forward")).toHaveCount(0);
      await shot("paired-readonly");
    }
    await at("nav [data-tab=stats]").click();
    await expect(at(".usageRow")).toHaveCount(1);
    await page.reload();
    await expect(at("#app")).toBeVisible();
    await expect(at("#history")).toContainText("联调记录");
    const stopped = new Promise((resolve) =>
      process.stdin.once("data", resolve),
    );
    console.log("ready-for-disconnect");
    await stopped;
    process.stdin.pause();
    await at("#refresh").click();
    await expect(at("#error")).toContainText("连接中断");
    assert.deepEqual(errors, []);
    console.error(
      "PASS Edge TLS 1.3 · pinned ephemeral cert · wrong + grouped code · history ·",
      writable ? "send + Codex to DeepSeek relay" : "read-only restrictions",
      "· stats · reload · stopped on desktop",
    );
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
