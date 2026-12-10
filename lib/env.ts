/** 对外域名（含 https://，不带末尾斜杠），如 https://hot.example.com。
 *  前端请求地址由此决定：页面运行时注入，改域名改 .env 重启即可。 */
export function publicApiBaseUrl(): string {
  return (process.env.PUBLIC_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
}
