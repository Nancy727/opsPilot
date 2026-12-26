import { writeFileSync } from 'node:fs';
import { z } from 'zod';
import { routes, schemas, type RouteDef } from '../src/index';
const js = (t: z.ZodType, io: 'input' | 'output') => { const { $schema: _s, ...r } = z.toJSONSchema(t, { io, target: 'draft-2020-12' }) as Record<string, unknown>; return r; };
const paths: Record<string, Record<string, unknown>> = {};
for (const [k, d] of Object.entries(routes) as [string, RouteDef][]) {
  const [method, path] = k.split(' ') as [string, string];
  const parameters: unknown[] = [...path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
  if (d.query) { const q = js(d.query, 'input') as { properties?: Record<string, unknown>; required?: string[] }; for (const [n, schema] of Object.entries(q.properties ?? {})) parameters.push({ name: n, in: 'query', required: q.required?.includes(n) ?? false, schema }); }
  if (d.idempotent) parameters.push({ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 100 } });
  const errors = d.auth === 'redirect' ? [] : [400, ...(d.auth === 'owner' ? [401, 403] : []), 404, 409, 413, 422, 429, 503];
  (paths['/v1' + path.replace(/:(\w+)/g, '{$1}')] ??= {})[method.toLowerCase()] = {
    operationId: k.replace(/[^A-Za-z]+(.)?/g, (_, c: string | undefined) => (c ?? '').toUpperCase()).replace(/^./, (c) => c.toLowerCase()), summary: d.summary, security: d.auth === 'owner' ? [{ session: [] }] : [], parameters,
    ...(d.body ? { requestBody: { required: true, content: { 'application/json': { schema: js(d.body, 'input') } } } } : {}),
    responses: { [d.status]: d.response ? { description: 'Success', content: { 'application/json': { schema: { type: 'object', required: ['data', 'meta'], properties: { data: js(d.response, 'output'), meta: { $ref: '#/components/schemas/Meta' } } } } } } : { description: 'Success, no JSON body' }, ...Object.fromEntries(errors.map((e) => [e, { $ref: '#/components/responses/Error' }])) },
  };
}
const doc = { openapi: '3.1.0', info: { title: 'OpsPilot API', version: '3.0.0' }, servers: [{ url: 'https://api.example.workers.dev' }], paths, components: { securitySchemes: { session: { type: 'http', scheme: 'bearer' } }, schemas: { Meta: js(schemas.meta, 'output'), Error: js(schemas.errorBody, 'output') }, responses: { Error: { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } } } };
writeFileSync(new URL('../../../docs/openapi.json', import.meta.url), JSON.stringify(doc, null, 2) + '\n');
console.log(`Wrote docs/openapi.json with ${Object.keys(routes).length} operations`);
