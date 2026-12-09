import { http, type HttpResponse } from './api';
import type { SharedPowerWriteScope } from './powerLifecycleState';

export type SteamRequestPower = { powerScope?: SharedPowerWriteScope; signal?: AbortSignal };

export type SteamRequestOptions = SteamRequestPower & {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
};

export async function requestSteamHttp(
  url: string,
  options: SteamRequestOptions = {},
): Promise<HttpResponse> {
  if (options.signal && !options.powerScope) throw new Error('media-power-transition');
  options.signal?.throwIfAborted();
  // This shared helper is also used by dynamic backgrounds. Keep it as a
  // transparent wrapper so all Steam callers use the same native route and
  // the chart-specific headers cannot change background fetching behavior.
  const response = await http.request(url, options);
  options.signal?.throwIfAborted();
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Steam HTTP ${response.status}`);
  }
  return response;
}

export async function requestSteamJson<T>(url: string, power?: SteamRequestPower): Promise<T> {
  let response: HttpResponse;
  try {
    response = await requestSteamHttp(url, { ...power, headers: { Accept: 'application/json' } });
  } catch (error) {
    throw new Error(`Steam 网络访问失败：${(error as Error).message}`);
  }
  try {
    return JSON.parse(response.body) as T;
  } catch {
    throw new Error('Steam 返回的资料格式无法读取');
  }
}
