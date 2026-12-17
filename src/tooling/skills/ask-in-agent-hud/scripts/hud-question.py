"""Ask or read a question through this Codex chat's configured Agent HUD MCP."""
import argparse
import asyncio
import json
import os
import shutil
import subprocess
import sys
from datetime import timedelta
from uuid import UUID

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


def configured_server():
    codex = shutil.which("codex.cmd" if os.name == "nt" else "codex")
    if not codex:
        raise RuntimeError("找不到用于读取现有 MCP 配置的 Codex CLI。")
    result = subprocess.run(
        [codex, "mcp", "get", "agent-hud", "--json"],
        capture_output=True, encoding="utf-8", timeout=12, check=True,
    )
    config = json.loads(result.stdout)
    launch = config["transport"]
    if not config.get("enabled") or launch.get("type") != "stdio":
        raise RuntimeError("请先在 Codex 中启用本机 agent-hud MCP 连接。")
    env = {key: os.environ[key] for key in
           ("SystemRoot", "Path", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "TEMP", "TMP")
           if key in os.environ}
    for item in launch.get("env_vars") or []:
        key = item if isinstance(item, str) else item.get("name")
        if key in os.environ:
            env[key] = os.environ[key]
    env.update(launch.get("env") or {})
    return StdioServerParameters(command=launch["command"], args=launch.get("args", []),
                                 env=env, cwd=launch.get("cwd"))


def check_ticket(ticket):
    prefix = "hud-mcp-question:"
    if not isinstance(ticket, str) or not ticket.startswith(prefix):
        raise ValueError("需要 hud_ask_user 返回的 requestId。")
    UUID(ticket[len(prefix):])
    return ticket


async def call(client, name, arguments, chat):
    reply = await client.call_tool(name, arguments, meta={"openai/threadId": chat})
    text = next((part.text for part in reply.content if part.type == "text"), "")
    if reply.isError:
        raise RuntimeError(text or "HUD 请求失败。")
    return reply.structuredContent if reply.structuredContent is not None else json.loads(text)


async def run(args):
    identity = os.environ.get("CODEX_THREAD_ID")
    if not identity:
        raise RuntimeError("请在需要答复的 Codex 会话中运行，未找到 CODEX_THREAD_ID。")
    chat = str(UUID(identity))
    if args.operation == "ask":
        arguments = json.load(sys.stdin)
    else:
        ticket = check_ticket(args.request_id)
    server = configured_server()
    async with stdio_client(server) as streams:
        async with ClientSession(*streams, read_timeout_seconds=timedelta(seconds=35)) as client:
            await client.initialize()
            if args.operation == "ask":
                result = await call(client, "hud_ask_user", arguments, chat)
                check_ticket(result["requestId"])
            elif args.operation == "answer":
                response = json.load(sys.stdin)
                if not isinstance(response, dict) or set(response) != {"answer"}:
                    raise ValueError('请用 {"answer":"用户的回答"} 提交。')
                result = await call(client, "hud_answer_question", {
                    "requestId": ticket, "answer": response["answer"],
                }, chat)
                if result.get("requestId") != ticket:
                    raise RuntimeError("工作台返回了不同的题号。")
            else:
                while True:
                    result = await call(client, "hud_question_result", {
                        "requestId": ticket, "waitMs": 12000 if args.operation == "wait" else 0,
                    }, chat)
                    if result.get("requestId") != ticket:
                        raise RuntimeError("工作台返回了不同的题号。")
                    if args.operation != "wait" or result.get("status") != "pending":
                        break
            print(json.dumps(result, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="operation", required=True)
    commands.add_parser("ask", help="Read question/options JSON from stdin, then return the ticket")
    for operation in ("status", "wait", "answer"):
        commands.add_parser(operation).add_argument("request_id")
    try:
        asyncio.run(run(parser.parse_args()))
    except Exception as error:
        while isinstance(error, BaseExceptionGroup) and len(error.exceptions) == 1:
            error = error.exceptions[0]
        print(str(error), file=sys.stderr)
        sys.exit(1)
