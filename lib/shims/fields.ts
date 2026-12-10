// Next.js 全栈版替代 @hatch/space-sdk/fields 的垫片。
// Muse 内 actionFields 在构建期从服务端 schema 算出输入框属性
// （maxLength 等）；Next 版不把服务端代码打进前端，这里返回空属性，
// 输入限制仍由后端 schema 校验（超限会返回明确报错）。
export function actionFields<T = Record<string, unknown>>(): {
  [K in keyof T]: Record<string, object>;
} {
  void (null as T | null);
  const empty: Record<string, object> = {};
  return new Proxy(
    {},
    {
      get: () =>
        new Proxy(empty, {
          get: () => ({}),
        }),
    },
  ) as { [K in keyof T]: Record<string, object> };
}
