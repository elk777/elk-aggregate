"use client";

// Next.js 客户端边界：同一套 React 界面（client/src/App.tsx，桌面 +
// H5 自适应）在浏览器里运行，数据走同源 /actions 路由。
import { useEffect } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import { App } from "../client/src/App";

export function HotlistApp() {
  useEffect(() => {
    // PWA：可安装到主屏幕、离线打开外壳；数据接口不缓存（见 public/sw.js）。
    if (
      "serviceWorker" in navigator &&
      window.location.protocol.startsWith("http")
    ) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
  }, []);
  return (
    <QueryClientProvider client={spaceQueryClient}>
      <App />
    </QueryClientProvider>
  );
}
