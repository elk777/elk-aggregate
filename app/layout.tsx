import type { Metadata, Viewport } from "next";
import Script from "next/script";
import type { ReactNode } from "react";
import { publicApiBaseUrl } from "../lib/env";
import "../client/src/theme.css";

// 运行时读 PUBLIC_API_BASE_URL 注入前端：换域名只改 .env 重启，
// 不用重新构建，所以页面按请求动态渲染（SSR 外壳 + 骨架屏）。
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "知热 ZhiRe",
  description: "知热 ZhiRe · 聚合各平台热榜：全网事件、AI 大事、趋势与订阅预警",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/icon-192.png",
    apple: "/icon-192.png",
  },
  appleWebApp: {
    capable: true,
    title: "知热 ZhiRe",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  userScalable: false,
  themeColor: "#e63b2e",
  colorScheme: "light dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  // client/src/api.ts 在模块加载时读这两个全局变量决定后端地址与
  // 是否显示「服务器设置」（站主令牌），必须在应用代码前执行。
  const runtimeConfig = `window.__HOTLIST_STANDALONE__=true;window.__HOTLIST_API_BASE__=${JSON.stringify(publicApiBaseUrl())};`;
  return (
    <html lang="zh-CN">
      <body>
        <Script id="hotlist-runtime-config" strategy="beforeInteractive">
          {runtimeConfig}
        </Script>
        {children}
      </body>
    </html>
  );
}
