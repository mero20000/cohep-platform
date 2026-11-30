import { SetMetadata } from '@nestjs/common';

export const AUDITED_KEY = 'audited';

export interface AuditedOptions {
  /** Stable action key, e.g. `church.create`. The viewer shows unknown keys as-is. */
  action: string;
  entityType: string;
  /** Where the entity id comes from: a route param (`param:id`) or the handler result (`result:id`). */
  entityId?: string;
  /** Body fields copied into the log. Allow-list only: never list passwords or free-form content. */
  captureBody?: string[];
  /** Log the names of the body fields that were sent (not their values). */
  bodyKeys?: boolean;
  /** Log all route params (ids and role names are not sensitive). */
  captureParams?: boolean;
}

/**
 * Marks a handler as an auditable platform action. A successful call writes one AuditLog row
 * with the acting user; failed calls write nothing. See AuditInterceptor.
 */
export const Audited = (options: AuditedOptions) => SetMetadata(AUDITED_KEY, options);
