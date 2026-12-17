const assert = require("node:assert/strict");
module.exports = async function ({ p, at, expect, shot, size }) {
  const external = [];
  p.on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith("http://127.0.0.1:"))
      external.push(r.url());
  });
  await at("#draft").fill("父会话草稿保留");
  await at(".levelBtn").first().click();
  await expect(at(".worker")).toHaveCount(2);
  await expect(at(".worker").last()).toContainText("已完成");
  await at(".branch .levelBtn").first().click();
  await expect(at(".worker")).toHaveCount(3);
  await at(".worker").filter({ hasText: "核对窄屏导航" }).click();
  await expect(at("#draft")).toBeDisabled();
  await expect(at("#send")).toBeDisabled();
  await expect(at("#title h2")).toHaveText("核对窄屏导航");
  await shot("tree");
  await at(".upTree").click();
  await expect(at("#title h2")).toHaveText("整理交互问题");
  await at(".upTree").click();
  await expect(at("#draft")).toHaveValue("父会话草稿保留");
  await expect(at("#history .fileLink")).toHaveCount(3);
  await at("#history").evaluate((room) => {
    room.scrollTop = room.scrollHeight;
  });
  await at("#history .fileLink").first().click();
  await expect(at(".paperMd h1")).toHaveText("交付小结");
  await expect(at(".paperMd td").last()).toHaveText("通过");
  const remaining = await at("#history").evaluate(
    (room) => room.scrollHeight - room.scrollTop - room.clientHeight,
  );
  assert.ok(remaining < 3, "preview reflow keeps the bottom in view");
  await shot("preview-md");
  await at("#history .fileLink").nth(1).click();
  const frame = p.frameLocator("#paperBody iframe");
  await expect(frame.locator("h1")).toHaveText("效率周报");
  await expect(frame.locator("h1")).toHaveCSS("color", "rgb(0, 128, 128)");
  await expect(
    frame.locator("script,form,img,meta[http-equiv],a,iframe,input"),
  ).toHaveCount(0);
  assert.notEqual(await p.title(), "bad");
  await shot("preview-html");
  await p.getByRole("button", { name: "源码", exact: true }).click();
  await expect(at(".paperSource")).toContainText("<script>");
  await at("#resizePaper").click();
  await expect(at("#sidebar")).toBeHidden();
  await p.keyboard.press("Escape");
  await expect(at("#sidebar")).toBeVisible();
  await at("#history .fileLink").last().click();
  await expect(at(".paperImage")).toBeVisible();
  await p.getByRole("button", { name: "原始大小", exact: true }).click();
  await expect(at(".paperImage")).toHaveClass(/full/);
  await at("#closePaper").click();
  await at("#previewToggle").click();
  await at("#fileInput").setInputFiles({
    name: "local.md",
    mimeType: "text/plain",
    buffer: Buffer.from("# 仅在浏览器内"),
  });
  await expect(at(".paperMd h1")).toHaveText("仅在浏览器内");
  await expect(at("#paperInfo")).toContainText("未上传");
  await at("#fileInput").setInputFiles({
    name: "bad.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from("<svg onload='alert(1)'/>"),
  });
  await expect(at("#paperBody")).toContainText("支持 HTML");
  await at("#fileInput").setInputFiles({
    name: "too-big.md",
    mimeType: "text/plain",
    buffer: Buffer.alloc(1048577),
  });
  await expect(at("#paperBody")).toContainText("1 MiB");
  await at("#closePaper").click();
  await at("#history .fileLink").first().click();
  await expect(at(".paperMd h1")).toHaveText("交付小结");
  for (const w of [1280, 1024, 820, 721, 720, 390, 320]) {
    await size(w, 800);
    await expect(at("#preview")).toBeVisible();
    await expect(at("#closePaper")).toBeInViewport();
    if (w === 390) await shot("preview-phone");
  }
  await at("#closePaper").click();
  await expect(at("#draft")).toHaveValue("父会话草稿保留");
  await size(1440, 900);
  await at("#history .fileLink").first().click();
  await at(".item").nth(1).click();
  await expect(at("#preview")).toBeHidden();
  await at(".item").first().click();
  await expect(at("#draft")).toHaveValue("父会话草稿保留");
  await at("#draft").fill("");
  await at(".levelBtn").first().click();
  await expect(at(".worker")).toHaveCount(0);
  await expect(at("#history .fileLink")).toHaveCount(3);
  assert.deepEqual(external, []);
};
