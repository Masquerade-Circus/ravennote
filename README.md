# RavenNote

RavenNote is a `fetch` client for Node.js and browsers. Send a request directly with `request`, or give each API its own client with a base URL, default headers, and plugins.

## Quick start

```sh
npm install ravennote
```

```js
import { request } from "ravennote";

const task = await request.get("https://jsonplaceholder.typicode.com/todos/1");
console.log(task.id); // 1
```

RavenNote sends a GET to the public JSONPlaceholder example API and returns the parsed JSON. For a browser app with an API on the same origin, use a relative path such as `request.get("/api/tasks")`. To reuse the same base URL across calls, [create a client](#create-and-configure-clients).

## Send requests

Use the HTTP helpers for ordinary calls. If you choose the method at runtime, call the client directly with a lowercase method name from the default list. Each call returns a promise.

| Signature | HTTP method |
| --- | --- |
| `client(method, url, data?, options?)` | Method selected by name |
| `client.get(url, data?, options?)` | GET |
| `client.post(url, data?, options?)` | POST |
| `client.put(url, data?, options?)` | PUT |
| `client.patch(url, data?, options?)` | PATCH |
| `client.delete(url, data?, options?)` | DELETE |
| `client.head(url, data?, options?)` | HEAD |
| `client.options(url, data?, options?)` | OPTIONS |

The examples below use `api`, a client for your own task service. In a browser app that serves `/api/tasks` on the same origin, use `const api = request.new("/api")`. In Node.js, give the client your service's absolute base URL or [configure URL resolution](#resolve-urls-in-the-browser-and-nodejs).

Pass options in the last argument to override request defaults for that call. RavenNote merges header objects by key, with the call's values taking precedence for matching keys. Use a plain object for `headers`, with spellings such as `Accept` and `Content-Type`. Pass `null` for `data` to supply only options, for example `api.get("/tasks", null, { signal: controller.signal })` with an `AbortController`. Configure `urls` on the client because RavenNote reads the initial destination from the client's URL settings.

### Send query parameters, JSON, or multipart data

For GET, RavenNote appends object data to any existing query string. It uses bracket notation for nested keys and array indices, such as `filter[completed]` and `tags[0]`.

```js
const tasks = await api.get("/tasks?sort=title", { page: 1, filter: { completed: false } });
```

The request keeps `sort=title` and adds `page=1` and `filter[completed]=false` as query parameters.

For methods that accept a body, set `Content-Type: application/json` to send an object as JSON. Without a content type containing `json`, RavenNote converts ordinary object data to `FormData`, skips `null` and `undefined` fields, and sends array values as repeated fields.

```js
const task = await api.post(
  "/tasks",
  { title: "Write the changelog" },
  { headers: { "Content-Type": "application/json" } },
);

const form = new FormData();
form.append("file", new Blob(["Release notes"], { type: "text/plain" }), "notes.txt");
await api.post("/attachments", form);
```

The first call sends JSON to `/tasks` and reads the created task if the endpoint returns JSON. The second sends the file as multipart data to `/attachments`. Leave `Content-Type` unset for multipart so `fetch` can supply the boundary. RavenNote passes strings, `FormData`, `URLSearchParams`, `Blob`, `ArrayBuffer`, `DataView`, and `ReadableStream` through as bodies when the method and runtime support them.

### Read the body, status, or headers

RavenNote chooses a response reader from the outgoing `Accept` header. The default is `application/json`. RavenNote uses the first matching row, ignoring case.

| `Accept` contains | Successful response body |
| --- | --- |
| `text` | Text |
| `json` | Parsed JSON, or `null` if parsing fails |
| `blob` | A `Blob` |
| `arraybuffer` | An `ArrayBuffer` |
| None of the above | The native `Response` |

Set `resolveWithFullResponse: true` to inspect status or headers and read the body yourself. RavenNote returns the native `Response` on success without decoding the body or running response hooks.

```js
const response = await api.get("/tasks", null, { resolveWithFullResponse: true });
console.log(response.status, response.headers.get("content-type"));
const tasks = await response.json();
```

Non-OK HTTP responses reject even in full-response mode. The default error includes `error.response` and, for text or JSON, `error.body`. Unreadable JSON produces a `null` error body. Network failures also reject and may have no HTTP response.

## Create and configure clients

Use `request.new(baseUrl, options?)` to set defaults for a service. Use `client.new(baseUrl, options?)` to derive a child client for a group of routes. The child inherits the parent's options, and any options you supply replace the inherited values at the top level. Both calls return a separate client. The exported `request` continues to use its own configuration.

```js
import { request } from "ravennote";

const api = request.new("/api", { headers: { "X-Client": "app" } });
const reports = api.new("/reports");

console.log(reports.getOption("urls.base")); // /api/reports
console.log(reports.getOption("headers.X-Client")); // app

reports.setOption("headers", { "X-Client": "reports" });
console.log(reports.getOption("headers.X-Client")); // reports
console.log(api.getOption("headers.X-Client")); // app
```

The reports client inherits `/api` and the `X-Client` header, then appends `/reports` to the base. Replacing the `headers` object on `reports` leaves `api` unchanged. Inheritance is shallow, so an in-place edit to an inherited object such as `headers` can affect both clients. Replace that object when it needs to vary by client.

### Client API

Import `request` from `ravennote`. These methods are available on the root and on clients created with `.new()`.

| Signature | Behavior |
| --- | --- |
| `client.new(baseUrl, options?)` | Returns a new client. Supplied options replace inherited options at the top level. RavenNote appends `baseUrl` to the effective `urls.base`, if present. Use `""` to keep that base without appending a suffix. |
| `client.setOption(key, value)` | Writes a dot-separated path and returns the client's options object. |
| `client.setOptions(values)` | Writes each key in an object as an option path and returns the client's options object. |
| `client.getOption(key)` | Reads one option by its dot-separated path. |
| `client.getOptions(key?)` | Reads the option at `key`, or returns the live options object when called without a key. |

Both setters reject reserved path segments with `TypeError`. A `setOptions()` call applies entries in order, so an error leaves any earlier writes in place.

### Choose allowed methods

`allowedMethods` defaults to `get`, `post`, `put`, `patch`, `delete`, `head`, and `options`. Set it at creation time to choose which helpers the client exposes:

```js
const reader = api.new("", { allowedMethods: ["get"] });
const tasks = await reader.get("/tasks");
console.log(typeof reader.post); // undefined
```

The call `reader("post", "/tasks")` rejects before sending. Changing the list after creation changes method validation, but does not rebuild the helpers.

### Resolve URLs in the browser and Node.js

RavenNote first joins relative request paths to `urls.base` by concatenation. For example, `.get("/tasks")` on a client with base `/api` starts with `/api/tasks`. Absolute HTTP(S) request URLs bypass this step.

| Environment and settings | How RavenNote resolves the destination |
| --- | --- |
| Browser | Resolves paths that are still relative against `window.location.origin`. Absolute destinations keep their origin. |
| Node.js without `urls.node` | Expects an absolute destination, supplied directly or built from an absolute base. `urls.api` alone has no effect. |
| Node.js with `urls.node` only | Resolves relative destinations against `urls.node`. Absolute destinations keep their origin. |
| Node.js with both `urls.api` and `urls.node` | Replaces the first occurrence of `urls.api` with `urls.node`. If there is no match, the destination stays unchanged. The result must be absolute. |

For example, `request.new("/api", { urls: { node: nodeOrigin } })` lets `.get("/tasks")` reach `/api/tasks` on the page's origin in the browser and on the configured `nodeOrigin` in Node.js. These options control the destination passed to `fetch`. In server code, use destinations that your application trusts, especially if the client sends credentials.

## Add plugins

Register a `RequestPlugin` to add headers, transform a body, or normalize errors. RavenNote awaits hooks in registration order within each phase. A hook can update the current context in place or return a replacement context. Returning nothing keeps the current context.

```js
const pluginId = api.use({
  request(ctx) {
    ctx.options.headers["X-Client"] = "taskboard";
  },
  response(ctx) {
    return { ...ctx, body: { tasks: ctx.body } };
  },
  error(ctx) {
    if (ctx.response) {
      return { ...ctx, error: new Error(`Task API returned ${ctx.response.status}`, { cause: ctx.error }) };
    }
  },
});

try {
  const { tasks } = await api.get("/tasks");
  console.log(tasks);
} finally {
  api.eject(pluginId);
}
```

This call sends `X-Client: taskboard`. On success the plugin wraps the parsed response in `{ tasks }`. On HTTP failure it replaces the error and keeps the original as `cause`. The `finally` block removes the plugin from `api` for subsequent calls.

| Signature | Behavior |
| --- | --- |
| `client.use(plugin)` | Registers a plugin and returns its numeric ID on this client. |
| `client.eject(pluginId)` | Removes the registration with that ID from this client. Returns `undefined`. |

| Hook | Context and effect |
| --- | --- |
| `request(ctx)` | Receives a `RequestContext` with `method`, `url`, `data`, and `options` after the initial URL resolves. Update `url`, `data`, or `options` before RavenNote serializes the data and sends it. |
| `response(ctx)` | Receives a `ResponseContext` with the request fields, `response`, and `body`. RavenNote resolves to the final `body`. |
| `error(ctx)` | Receives an `ErrorContext` with the request fields and `error`, plus `response` and `body` when available. RavenNote rejects with the final `ctx.error`. Non-OK responses and fetch failures enter this phase. Method and URL validation happen earlier. |

`.new()` adds the parent's current plugins to the child's own registry. Adding or ejecting a plugin on the parent does not update existing children. Plugin IDs belong to the client that registered them. The registries are separate even though inherited plugin objects can share mutable state.

`RequestInterface`, `RequestPlugin`, `RequestContext`, `ResponseContext`, and `ErrorContext` are exported TypeScript types.

## Choose your entry point

### Compiled JavaScript

RavenNote declares Node.js `>=22.0.0` as its installation minimum. The support policy covers branches in Active LTS or Maintenance LTS, starting with the oldest branch still in LTS that meets that minimum. Check the [official Node.js release schedule](https://nodejs.org/en/about/previous-releases#release-schedule).

Use the named ESM import shown in the quick start in Node.js or with a browser bundler. In a CommonJS application, use `require` instead:

```js
const { request } = require("ravennote");

console.log(request.new("/api").getOption("urls.base")); // /api
```

The package includes TypeScript declarations for both compiled entries. `toolroom@1.0.4` is its only runtime dependency.

### Classic browser script

RavenNote's minified UMD build is `dist/index.min.js` and supports CommonJS and AMD loaders. On a page without either loader, load the `Toolroom` global first, then load RavenNote to expose `RavenNote.request`.

With a JSON endpoint at `/api/tasks` on the same origin, the console displays the parsed task list.

```html
<script src="https://unpkg.com/toolroom@1.0.4/dist/index.min.js"></script>
<script src="https://unpkg.com/ravennote@1.0.0/dist/index.min.js"></script>
<script>
  RavenNote.request.get("/api/tasks").then(console.log).catch(console.error);
</script>
```

### TypeScript source

Use `ravennote/source` with Bun or tooling that transpiles TypeScript dependencies. For ordinary Node.js use, import from `ravennote` to load compiled JavaScript.

```ts
import { request, type RequestInterface } from "ravennote/source";

const api: RequestInterface = request.new("/api");
console.log(api.getOption("urls.base")); // /api
```

## Develop

1. Clone the `Masquerade-Circus/ravennote` repository on GitHub or clone your fork.
2. From the repository root, install dependencies, build, and run the tests with Bun available:

   ```sh
   npm ci
   bun run build
   bun run test
   ```

3. Add or edit code, tests, or documentation. Rerun the relevant checks and open a pull request that explains what changed and how you verified it.

## License and origin

RavenNote is licensed under Apache-2.0. See [LICENSE](LICENSE).

This code was extracted from the Request module (`valyrian.js/request`) of [Valyrian.js](https://github.com/Masquerade-Circus/valyrian.js) by Masquerade Circus so other frameworks and tools can use its HTTP client without the framework. See [NOTICE](NOTICE) for attribution and the modification notice.
