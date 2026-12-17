// A real MCP client and relay with an isolated, disposable app-channel peer.
// The peer can delay discovery and lose a send response without launching a client.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { EngineClient } from "@agent-hud/engine-client";

const folder = mkdtempSync(join(tmpdir(), "hud-relay-recovery-"));
after(() =>
  rm(folder, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  }),
);
const source = join(folder, "peer.cjs");
const file = join(folder, process.platform === "win32" ? "peer.exe" : "peer");
const log = join(folder, "sends.jsonl");
writeFileSync(
  source,
  `
const fs = require("node:fs");
let tries=0;
const tools=["send_message","list_sessions"].map(name=>({name,readOnly:name==="list_sessions",description:name,inputSchema:{type:"object",properties:{text:{type:"string"},reply_to:{type:"string"}}}}));
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const {id,method,params:p}=JSON.parse(line);
 const reply=data=>process.stdout.write(JSON.stringify({id,...data})+"\\n");
 if(method==="host_tools"){
  if(process.env.HANG==="1")return;
  if(tries++<2)return reply({error:{message:"app is loading"}});
  return reply({result:{tools}});
 }
 if(method==="slow")return setTimeout(()=>reply({result:"still alive"}),250);
 if(method==="hang")return;
 if(p.name==="send_message"){
   fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(p)+"\\n");
   if(p.arguments.text==="lost")process.exit(7);
 }
 reply({result:{echo:p.name}});
});`,
);
const build = spawnSync(
  process.env.BUN_EXECUTABLE ?? "bun",
  ["build", "--compile", source, "--outfile", file],
  { cwd: folder, encoding: "utf8" },
);
assert.equal(build.status, 0, build.error?.message ?? build.stderr);
async function open(env = {}) {
  const sdk = new Client({ name: "isolated-stub", version: "1" });
  const { CLAUDE_CODE_SESSION_ID: _, ...rest } = process.env;
  await sdk.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [
        "--import",
        import.meta.resolve("tsx"),
        fileURLToPath(new URL("../src/index.ts", import.meta.url)),
      ],
      env: { ...rest, AGENTHUD_ENGINE: file, ...env },
    }),
  );
  return sdk;
}

test("a short app startup delay retains messaging in the initial catalogue", async () => {
  const sdk = await open();
  try {
    assert.ok(
      (await sdk.listTools()).tools.some((t) => t.name === "send_message"),
    );
    const send = (text, meta = {}, extra = {}) =>
      sdk.callTool({
        name: "send_message",
        arguments: { text, ...extra },
        _meta: meta,
      });
    const viaCodex = { "openai/threadId": "example-thread" };
    await send("来自 Codex", viaCodex);
    await send("来自 DeepSeek", {}, { reply_to: "m-demo" });
    const lost = await send("lost", viaCodex);
    assert.equal(lost.isError, true);
    await sdk.ping();
    const after = await sdk.callTool({
      name: "list_sessions",
      arguments: {},
      _meta: viaCodex,
    });
    assert.equal(after.structuredContent.echo, "list_sessions");
    const rows = readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((s) => JSON.parse(s));
    assert.equal(rows.length, 3, "no automatic resend after lost receipt");
    assert.equal(rows[0].caller.sessionId, "example-thread");
    assert.equal(
      rows[1].caller,
      null,
      "Harness identity is resolved by its host",
    );
    assert.equal(rows[1].arguments.reply_to, "m-demo");
    assert.equal(new Set(rows.map((r) => r.call)).size, 3);
  } finally {
    await sdk.close();
  }
});
test(
  "a stuck host cannot prevent the MCP handshake",
  { timeout: 12000 },
  async () => {
    const sdk = await open({ HANG: "1" });
    try {
      await sdk.ping();
      const names = (await sdk.listTools()).tools.map((x) => x.name);
      assert.ok(names.includes("get_hud"));
      assert.ok(!names.includes("send_message"));
    } finally {
      await sdk.close();
    }
  },
);
test("discovery timeout leaves a concurrent app-channel operation running", async () => {
  const engine = new EngineClient(file, "app");
  try {
    const before = engine.request("slow", {}, 5000);
    await assert.rejects(engine.request("hang", {}, 60), /timed out/);
    assert.equal(await before, "still alive");
    const stale = engine.child;
    stale.stdin.emit("error", new Error("simulated EPIPE"));
    const after = engine.request("slow", {}, 5000);
    stale.stdin.emit("error", new Error("late EPIPE"));
    assert.equal(await after, "still alive");
  } finally {
    engine.close();
  }
});
