/*! Modified for independent distribution as RavenNote. See NOTICE. */
import { get, isNodeJs, isObject, isString, set } from "toolroom";

interface UrlOptions {
  base?: string;
  node?: string | null;
  api?: string | null;
}

interface RequestOptions {
  allowedMethods?: string[];
  urls?: UrlOptions;
  [key: string | number | symbol]: any;
}

interface RequestOptionsWithUrls extends RequestOptions {
  urls: UrlOptions;
  allowedMethods: string[];
}

interface SendOptions extends RequestOptionsWithUrls, RequestInit {
  method: string;
  headers: Record<string, string>;
  resolveWithFullResponse?: boolean;
}

export interface RequestPlugin {
  name?: string;
  request?: (ctx: RequestContext) => RequestContext | Promise<RequestContext | void> | void;
  response?: (ctx: ResponseContext) => ResponseContext | Promise<ResponseContext | void> | void;
  error?: (ctx: ErrorContext) => ErrorContext | Promise<ErrorContext | void> | void;
}

export interface RequestContext {
  method: string;
  url: URL;
  data?: Record<string, any> | null;
  options: SendOptions;
}

export interface ResponseContext extends RequestContext {
  response: Response;
  body: any;
}

export interface ErrorContext extends RequestContext {
  response?: Response;
  error: any;
  body?: any;
}

export interface RequestInterface {
  (method: string, url: string, data?: Record<string, any> | null, options?: Partial<SendOptions>): any | Response;
  new: (baseUrl: string, options?: RequestOptions) => RequestInterface;
  use: (plugin: RequestPlugin) => number;
  eject: (pluginId: number) => void;
  setOption: (key: string, value: any) => RequestOptions;
  setOptions: (values: Record<string, any>) => RequestOptions;
  getOption: (key: string) => any;
  getOptions: (key?: string) => RequestOptions | void;
  get: (url: string, data?: Record<string, any> | null, options?: Record<string, any>) => any | Response;
  post: (url: string, data?: Record<string, any> | null, options?: Record<string, any>) => any | Response;
  put: (url: string, data?: Record<string, any> | null, options?: Record<string, any>) => any | Response;
  patch: (url: string, data?: Record<string, any> | null, options?: Record<string, any>) => any | Response;
  delete: (url: string, data?: Record<string, any> | null, options?: Record<string, any>) => any | Response;
  head: (url: string, data?: Record<string, any> | null, options?: Record<string, any>) => any | Response;
  options: (url: string, data?: Record<string, any> | null, options?: Record<string, any>) => any | Response;
  [key: string | number | symbol]: any;
}

function serialize(obj: Record<string, any>, prefix?: string): URLSearchParams {
  const params = new URLSearchParams();
  for (const [prop, value] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${prop}]` : prop;
    if (typeof value === "object" && value !== null) {
      serialize(value, key).forEach((nestedValue, nestedKey) => params.append(nestedKey, nestedValue));
    } else {
      params.append(key, value);
    }
  }
  return params;
}

function serializeFormData(data: Record<string, any>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(data)) {
    if (value == null) {
      continue;
    }
    if (Array.isArray(value)) {
      value.forEach((item) => fd.append(key, item));
    } else {
      fd.append(key, value);
    }
  }
  return fd;
}

function parseUrl({ url, urls }: { url: string; urls: UrlOptions }): URL {
  const path = url.replace(/\/+$/g, "").trim();
  const destination = /^https?/i.test(path) ? path : `${urls.base || ""}${path}`;

  if (isNodeJs && isString(urls.node)) {
    if (isString(urls.api)) {
      return new URL(destination.replace(urls.api, urls.node));
    }
    if (!/^https?/i.test(destination)) {
      return new URL(destination, urls.node);
    }
  }

  if (isNodeJs || /^https?/i.test(destination)) {
    return new URL(destination);
  }
  return new URL(destination, window.location.origin);
}

const defaultMethods = ["get", "post", "put", "patch", "delete", "head", "options"];

const isNativeBody = (data: unknown) =>
  data instanceof FormData ||
  data instanceof URLSearchParams ||
  data instanceof Blob ||
  data instanceof ArrayBuffer ||
  (typeof DataView !== "undefined" && data instanceof DataView) ||
  (typeof ReadableStream !== "undefined" && data instanceof ReadableStream);

function createRequest({ baseUrl = "", options = {} }: { baseUrl?: string; options?: RequestOptions } = {}): RequestInterface {
  const base = baseUrl.replace(/\/$/i, "").trim();
  const opts: RequestOptionsWithUrls = {
    ...options,
    allowedMethods: options.allowedMethods || defaultMethods,
    urls: {
      node: options.urls?.node || null,
      api: options.urls?.api || null,
      base: options.urls?.base ? options.urls.base + base : base,
    },
  };

  const plugins = new Map<number, RequestPlugin>();
  let pluginId = 0;

  const applyRequestPlugins = async (ctx: RequestContext) => {
    let current = ctx;
    for (const plugin of plugins.values()) {
      if (plugin.request) {
        current = (await plugin.request(current)) || current;
      }
    }
    return current;
  };

  const applyResponsePlugins = async (ctx: ResponseContext) => {
    let current = ctx;
    for (const plugin of plugins.values()) {
      if (plugin.response) {
        current = (await plugin.response(current)) || current;
      }
    }
    return current;
  };

  const applyErrorPlugins = async (ctx: ErrorContext) => {
    let current = ctx;
    for (const plugin of plugins.values()) {
      if (plugin.error) {
        current = (await plugin.error(current)) || current;
      }
    }
    return current.error;
  };

  const request = (async function request(
    method: string,
    url: string,
    data?: Record<string, any> | null,
    options: Partial<SendOptions> = {},
  ) {
    const innerOptions = {
      method: method.toUpperCase(),
      resolveWithFullResponse: false,
      ...opts,
      ...options,
      headers: { ...opts.headers, ...options.headers },
    } as SendOptions;

    if (!innerOptions.headers.Accept) {
      innerOptions.headers.Accept = "application/json";
    }

    if (!innerOptions.allowedMethods.includes(method)) {
      throw new Error(`Method ${method} not allowed. Allowed methods: ${innerOptions.allowedMethods.join(", ")}`);
    }

    let initialUrl: URL;
    try {
      initialUrl = parseUrl({ url, urls: opts.urls });
    } catch (cause) {
      throw new Error(`Failed to parse URL: ${url}`, { cause });
    }

    const ctx = await applyRequestPlugins({ method, url: initialUrl, data, options: innerOptions });
    const { url: finalUrl, options: sendOptions } = ctx;
    const { headers } = sendOptions;
    const acceptType = headers.Accept;
    const contentType = headers["Content-Type"] || headers["content-type"] || "";

    if (ctx.data) {
      if (sendOptions.method === "GET" && typeof ctx.data === "object") {
        const params = new URLSearchParams(finalUrl.search);
        serialize(ctx.data).forEach((value, key) => params.append(key, value));
        finalUrl.search = params.toString();
      } else if (isNativeBody(ctx.data) || isString(ctx.data)) {
        sendOptions.body = ctx.data as BodyInit;
      } else {
        sendOptions.body = /json/i.test(contentType) ? JSON.stringify(ctx.data) : serializeFormData(ctx.data);
      }
    }

    try {
      const response = await fetch(finalUrl.toString(), sendOptions);

      if (!response.ok) {
        const error: Error & { response?: Response; body?: any } = new Error(`${response.status}: ${response.statusText}`);
        error.response = response;
        if (/text/i.test(acceptType)) {
          error.body = await response.text();
        } else if (/json/i.test(acceptType)) {
          try {
            error.body = await response.json();
          } catch {
            error.body = null;
          }
        }

        const normalized = await applyErrorPlugins({ ...ctx, response, body: error.body, error });
        if (isObject(normalized)) {
          (normalized as any).__requestPluginHandled = true;
        }
        throw normalized;
      }

      if (sendOptions.resolveWithFullResponse) {
        return response;
      }

      let body: any = response;
      if (/text/i.test(acceptType)) {
        body = await response.text();
      } else if (/json/i.test(acceptType)) {
        try {
          body = await response.json();
        } catch {
          body = null;
        }
      } else if (/blob/i.test(acceptType)) {
        body = await response.blob();
      } else if (/arraybuffer/i.test(acceptType)) {
        body = await response.arrayBuffer();
      }

      return (await applyResponsePlugins({ ...ctx, response, body })).body;
    } catch (error: any) {
      if (error && (error.response || error.__requestPluginHandled)) {
        throw error;
      }
      const normalized = await applyErrorPlugins({ ...ctx, error });
      if (isObject(normalized)) {
        (normalized as any).__requestPluginHandled = true;
      }
      throw normalized;
    }
  }) as RequestInterface;

  request.new = (baseUrl, options) => {
    const child = createRequest({ baseUrl, options: { ...opts, ...options } });
    plugins.forEach((plugin) => child.use(plugin));
    return child;
  };

  request.use = (plugin) => {
    pluginId += 1;
    plugins.set(pluginId, plugin);
    return pluginId;
  };

  request.eject = (id) => {
    plugins.delete(id);
  };

  request.setOption = (key, value) => {
    set(opts, key, value);
    return opts;
  };

  request.setOptions = (values) => {
    for (const key of Object.keys(values)) {
      set(opts, key, values[key]);
    }
    return opts;
  };

  request.getOption = (key) => get(opts, key);
  request.getOptions = (key) => (key ? get(opts, key) : opts);

  Object.assign(
    request,
    Object.fromEntries(
      opts.allowedMethods.map((method) => [
        method,
        (url: string, data?: Record<string, any> | null, options?: Partial<SendOptions>) => request(method, url, data, options),
      ]),
    ),
  );

  return request;
}

export const request = createRequest();
