import type { FastifyInstance, FastifyReply, FastifyRequest, HTTPMethods } from 'fastify';
import type { ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { validate } from './validation.js';
import type { RequestSchemas } from './validation.js';

export interface RouteDoc extends RequestSchemas {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  /** Fastify-style path, e.g. /admin/users/:id */
  path: string;
  summary: string;
  /** Status code to response schema. */
  responses?: Record<number, ZodTypeAny>;
}

export class RouteRegistry {
  readonly routes: RouteDoc[] = [];
  add(doc: RouteDoc): void {
    this.routes.push(doc);
  }
}

const json = (schema: ZodTypeAny) => {
  const rest = {
    ...(zodToJsonSchema(schema, { target: 'openApi3' }) as Record<string, unknown>),
  };
  delete rest.$schema;
  return rest;
};

export function generateOpenApi(registry: RouteRegistry, info = { title: 'FitBro API', version: '0.0.0' }) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of registry.routes) {
    const oaPath = r.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
    const parameters: unknown[] = [];
    for (const where of ['query', 'params'] as const) {
      const schema = r[where];
      if (!schema) continue;
      const js = json(schema) as { properties?: Record<string, unknown>; required?: string[] };
      for (const [name, s] of Object.entries(js.properties ?? {})) {
        parameters.push({
          name,
          in: where === 'params' ? 'path' : 'query',
          required: where === 'params' || (js.required ?? []).includes(name),
          schema: s,
        });
      }
    }
    const responses: Record<string, unknown> = {};
    for (const [status, schema] of Object.entries(r.responses ?? {})) {
      responses[status] = {
        description: `Response ${status}`,
        content: { 'application/json': { schema: json(schema) } },
      };
    }
    if (Object.keys(responses).length === 0) responses['200'] = { description: 'OK' };
    (paths[oaPath] ??= {})[r.method] = {
      summary: r.summary,
      ...(parameters.length ? { parameters } : {}),
      ...(r.body
        ? { requestBody: { required: true, content: { 'application/json': { schema: json(r.body) } } } }
        : {}),
      responses,
    };
  }
  return { openapi: '3.0.3', info, paths };
}

export interface DocumentedRoute extends RouteDoc {
  preHandler?: Array<(req: FastifyRequest, reply: FastifyReply) => Promise<void>>;
  handler: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown> | unknown;
}

/** Registers a route with shared-schema validation and records it for OpenAPI. */
export function defineRoute(app: FastifyInstance, registry: RouteRegistry, route: DocumentedRoute): void {
  const { handler, preHandler = [], ...doc } = route;
  registry.add(doc);
  app.route({
    method: doc.method.toUpperCase() as HTTPMethods,
    url: doc.path,
    preHandler: [...preHandler, validate({ body: doc.body, query: doc.query, params: doc.params })],
    handler,
  });
}
