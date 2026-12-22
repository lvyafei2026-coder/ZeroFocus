// 统一本地服务 API 客户端
// 所有渲染组件通过它访问 Python 本地服务，集中处理网络错误、重试与端口。

export type ApiClient = {
  base: string;
  get: <T = any>(path: string, options?: RequestInit) => Promise<T>;
  post: <T = any>(path: string, body: unknown) => Promise<T>;
  request: <T = any>(path: string, options?: RequestInit) => Promise<T>;
};

const NETWORK_ERROR = /Failed to fetch|NetworkError|Load failed|fetch/i;

function networkMessage(raw: string): string {
  return NETWORK_ERROR.test(raw)
    ? "无法连接本地服务，请确认应用已启动；若刚启动请稍候重试。"
    : raw;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createApi(servicePort: number): ApiClient {
  const base = `http://127.0.0.1:${servicePort}`;

  // 底层：发请求 + 解析响应 + 拆网络错误与 HTTP 业务错误
  const request = async <T = any>(path: string, options?: RequestInit): Promise<T> => {
    let response: Response;
    try {
      response = await fetch(base + path, options);
    } catch (error) {
      // 网络层失败（服务未就绪、连接被拒等）→ 统一中文提示
      const raw = error instanceof Error ? error.message : String(error);
      throw new Error(networkMessage(raw));
    }
    const type = response.headers.get("content-type") || "";
    const data: any = type.includes("application/json") ? await response.json() : await response.text();
    if (!response.ok) {
      const detail = typeof data === "string" ? data : data?.err || response.statusText;
      throw new Error(networkMessage(String(detail)));
    }
    return data as T;
  };

  // GET：幂等，网络错误自动重试两次，缓解服务刚启动时的竞态
  const get = async <T = any>(path: string, options?: RequestInit): Promise<T> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await request<T>(path, options);
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (NETWORK_ERROR.test(msg) && attempt < 2) {
          await sleep(600 * (attempt + 1));
          continue;
        }
        throw error;
      }
    }
    throw new Error("无法连接本地服务");
  };

  // POST：非幂等（会启动任务/改数据），不重试，避免重复提交
  const post = <T = any>(path: string, body: unknown): Promise<T> =>
    request<T>(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  return { base, get, post, request };
}
