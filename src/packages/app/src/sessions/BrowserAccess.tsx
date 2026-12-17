import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Globe2, X } from "lucide-react";
import "./browser-access.css";

type Access = {
  seconds: number;
  count: number;
  url: string;
  fingerprint: string;
  qr: string;
  writable: boolean;
  code?: string;
  codeSeconds?: number;
};
type Connection = {
  remote: Access | null;
  local: Access | null;
  addresses: string[];
};
export function BrowserAccess() {
  const ref = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<Connection>();
  const [ip, setIp] = useState("");
  const [allow, setAllow] = useState(false);
  const [error, setError] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [opened, setOpened] = useState(false);
  const stamp = useRef(0);
  const inFlight = useRef(false);
  const current = status?.addresses.includes(ip) ? ip : status?.addresses[0];
  const remote = status?.remote;
  async function request(action: string) {
    if (inFlight.current) return;
    const seq = ++stamp.current;
    if (action !== "status") {
      inFlight.current = true;
      setWaiting(true);
    }
    try {
      const value = await invoke<Connection>("browser_console", {
        action,
        address: current,
        writable: allow,
      });
      if (seq === stamp.current) {
        setStatus(value);
        if (action !== "status") setError("");
        if (action === "stop") setAllow(false);
      }
    } catch (e) {
      if (seq === stamp.current) setError(String(e));
    } finally {
      if (seq === stamp.current) {
        inFlight.current = false;
        setWaiting(false);
      }
    }
  }
  useEffect(() => {
    if (!opened) return;
    const id = setInterval(() => {
      if (!document.hidden) void request("status");
    }, 4000);
    return () => clearInterval(id);
  }, [opened]);
  const close = () => {
    ref.current?.close();
    setOpened(false);
  };
  return (
    <>
      <button
        type="button"
        className="desk-link"
        onClick={() => {
          setOpened(true);
          setError("");
          ref.current?.showModal();
          void request("status");
        }}
        title="浏览器访问与远程连接"
      >
        <Globe2 size={15} />
        浏览器
      </button>
      <dialog
        className="desk-access"
        ref={ref}
        onClose={() => setOpened(false)}
        aria-label="浏览器访问"
      >
        <div>
          <strong>浏览器访问</strong>
          <button aria-label="关闭" onClick={close}>
            <X size={16} />
          </button>
        </div>
        <section>
          <div>
            <h3>本机总控制台</h3>
            <button
              className="accent"
              disabled={waiting}
              onClick={() => void request("open")}
            >
              打开浏览器 ↗
            </button>
          </div>
          <p>
            在默认浏览器管理会话、转交任务和查看用量。本机连接最多保留 8 小时。
          </p>
          {status?.local && (
            <div>
              <span>已授权 {status.local.count} 个页面</span>
              <button
                disabled={waiting}
                onClick={() => void request("stopLocal")}
              >
                关闭本机访问
              </button>
            </div>
          )}
        </section>
        <section>
          <div>
            <h3>局域网访问</h3>
            {remote ? (
              <button
                className="stop"
                disabled={waiting}
                onClick={() => void request("stop")}
              >
                断开并关闭
              </button>
            ) : (
              <span>默认关闭</span>
            )}
          </div>
          {remote ? (
            <>
              <p>
                {remote.writable ? "可查看、新建、发送与转交" : "只读"} · 已授权{" "}
                {remote.count} 次 · 约 {Math.ceil(remote.seconds / 60)}{" "}
                分钟后关闭
              </p>
              <div className="pair-desk">
                <img
                  width="136"
                  height="136"
                  alt="仅包含局域网地址的二维码"
                  src={"data:image/svg+xml;base64," + remote.qr}
                />
                <div>
                  <span>手机扫码或在同一网络打开</span>
                  <code>{remote.url}</code>
                  {remote.code ? (
                    <>
                      <b>{remote.code.match(/.{1,4}/g)?.join(" ")}</b>
                      <span>一次有效 · 约 {remote.codeSeconds} 秒</span>
                    </>
                  ) : (
                    <button
                      disabled={waiting}
                      onClick={() => void request("renew")}
                    >
                      生成新配对码
                    </button>
                  )}
                </div>
              </div>
              <p>
                使用自签名证书。请在浏览器里核对证书
                SHA-256，无法确认时请勿输入配对码。关闭此面板后连接会继续运行。
              </p>
              <code>{remote.fingerprint}</code>
            </>
          ) : (
            <>
              <p>
                只在信任的局域网开启。配对设备可以读取会话内容及用量，2
                小时后自动断开。不会自动更改防火墙或开放公网。
              </p>
              <label>
                本机地址
                <select
                  aria-label="本机地址"
                  value={current || ""}
                  onChange={(e) => setIp(e.target.value)}
                >
                  {status?.addresses.map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={allow}
                  onChange={(e) => setAllow(e.target.checked)}
                />{" "}
                允许配对设备发送消息、新建会话和转交任务
              </label>
              {current ? (
                <button
                  className="accent"
                  disabled={waiting}
                  onClick={() => void request("remote")}
                >
                  {allow ? "开启可发送访问" : "开启只读访问"}
                </button>
              ) : (
                <p>
                  {status
                    ? "没有可用的局域网地址。请连接 Wi-Fi 或以太网。"
                    : "正在读取连接状态…"}
                </p>
              )}
            </>
          )}
        </section>
        {error && (
          <p className="warning" role="alert">
            {error}
          </p>
        )}
      </dialog>
    </>
  );
}
