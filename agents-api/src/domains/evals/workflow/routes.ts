/**
 * Workflow route handlers for Hono.
 *
 * These routes expose the generated workflow handlers from `scripts/build-workflow.ts`.
 * The postgres and local worlds deliver every queue message (workflow and step)
 * to the flow endpoint.
 *
 * Generated files (ESM):
 * - .well-known/workflow/v1/flow.mjs (workflow and step handler)
 * - .well-known/workflow/v1/__step_registrations.mjs (step registrations, bundled into flow.mjs)
 * - .well-known/workflow/v1/webhook.mjs
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
// The bundles are ESM. Loading them with require() (Node 22.12+) keeps them out
// of the Vite dev server's module graph.
const require = createRequire(import.meta.url);

function findPackageRoot(startDir: string): string {
  let current = startDir;
  for (let i = 0; i < 30; i += 1) {
    const pkg = resolve(current, 'package.json');
    if (existsSync(pkg)) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return startDir;
}

const packageRoot = findPackageRoot(__dirname);
const distRoot = resolve(packageRoot, 'dist');
const isRunningFromDist = __dirname.startsWith(`${distRoot}${sep}`);

/**
 * Resolve paths to generated handlers.
 * In dev: bundles live at <packageRoot>/.well-known
 * In prod: bundles live at <packageRoot>/dist/.well-known
 */
function resolveWorkflowPath(filename: string): string {
  const devPath = resolve(packageRoot, '.well-known/workflow/v1', filename);
  const prodPath = resolve(packageRoot, 'dist/.well-known/workflow/v1', filename);

  const preferred = isRunningFromDist ? prodPath : devPath;
  if (existsSync(preferred)) {
    return preferred;
  }

  const fallback = isRunningFromDist ? devPath : prodPath;
  if (existsSync(fallback)) {
    return fallback;
  }

  return preferred;
}

const flowPath = resolveWorkflowPath('flow.mjs');
const webhookPath = resolveWorkflowPath('webhook.mjs');

type RouteHandler = (req: Request) => Response | Promise<Response>;
type HandlerModule = Partial<Record<string, RouteHandler>>;

let flowModule: HandlerModule | undefined;
let webhookModule: HandlerModule | undefined;

function loadFlowHandler(): HandlerModule {
  flowModule ??= require(flowPath) as HandlerModule;
  return flowModule;
}

function loadWebhookHandler(): HandlerModule {
  webhookModule ??= require(webhookPath) as HandlerModule;
  return webhookModule;
}

export const workflowRoutes = new Hono();

workflowRoutes.post('/workflow/v1/flow', async (c) => {
  const { POST } = loadFlowHandler();
  if (typeof POST !== 'function') {
    return c.json({ error: 'Handler not found' }, 500);
  }
  return POST(c.req.raw);
});

workflowRoutes.all('/workflow/v1/webhook/:token', async (c) => {
  try {
    const webhook = loadWebhookHandler();
    const handler = webhook[c.req.method];
    if (handler) {
      return handler(c.req.raw);
    }
    return c.json({ error: 'Method not allowed' }, 405);
  } catch (err) {
    return c.json({ error: String(err) }, 500);
  }
});
