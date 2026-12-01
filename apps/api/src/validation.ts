import type { FastifyRequest } from 'fastify';
import type { FieldError } from '@fitbro/shared';
import type { ZodError, ZodTypeAny } from 'zod';
import { AppError } from './errors.js';

export function zodToFieldErrors(error: ZodError, prefix?: string): FieldError[] {
  return error.issues.map((i) => ({
    path: [prefix, ...i.path].filter((p) => p !== undefined && p !== '').join('.'),
    message: i.message,
  }));
}

export interface RequestSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

/**
 * preHandler that validates body/query/params against shared Zod schemas.
 * Replaces the request parts with parsed values; on failure responds 400 with
 * per-field errors before any handler logic runs (Requirement 10.10, 10.11).
 */
export function validate(schemas: RequestSchemas) {
  return async (req: FastifyRequest): Promise<void> => {
    const fields: FieldError[] = [];
    for (const part of ['body', 'query', 'params'] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part]);
      if (result.success) {
        (req as unknown as Record<string, unknown>)[part] = result.data;
      } else {
        fields.push(...zodToFieldErrors(result.error, part === 'body' ? undefined : part));
      }
    }
    if (fields.length > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', fields);
    }
  };
}
