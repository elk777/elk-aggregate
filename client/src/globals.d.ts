declare module "*.css";

// 旧构建注入的后端域名全局量（Next.js 版改走运行时注入
// window.__HOTLIST_API_BASE__，见 client/src/api.ts）。Muse 内
// 不注入，运行时为 undefined，前端走同源 ./actions。
declare const __API_BASE_URL__: string | undefined;
