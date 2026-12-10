import { HotlistApp } from "./hotlist-app";

// 首页（Web + H5 同一页面）：服务端渲染外壳，榜单数据由客户端
// 向同工程的 /actions 路由拉取，加载中显示骨架屏。
export default function HomePage() {
  return <HotlistApp />;
}
