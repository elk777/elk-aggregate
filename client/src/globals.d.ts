declare module "*.css";

// 图片导入：Muse 构建为路径字符串，Next.js 为 { src } 对象。
declare module "*.webp" {
  const src: string | { src: string };
  export default src;
}

// 旧构建注入的后端域名全局量（Next.js 版改走运行时注入
// window.__HOTLIST_API_BASE__，见 client/src/api.ts）。Muse 内
// 不注入，运行时为 undefined，前端走同源 ./actions。
declare const __API_BASE_URL__: string | undefined;
