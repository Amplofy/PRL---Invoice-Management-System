type DbErrorLike = { code?: string | null; message?: string | null }

/**
 * Turn PostgREST/Postgres failures into stable client-facing messages.
 * Raw messages can expose table, column and constraint names.
 */
export function publicDbError(error: DbErrorLike | null | undefined, fallback: string): string {
  switch (error?.code) {
    case '23505':
      return 'A record with these values already exists.'
    case '23503':
      return 'A related record is missing or still in use.'
    case '23502':
      return 'A required field is missing.'
    case '23514':
      return 'A value is outside the allowed range.'
    case '22P02':
      return 'One of the values has an invalid format.'
    case 'PGRST116':
      return fallback
    default:
      return fallback
  }
}

/** Log only the Postgres error code; messages can contain row values. */
export function logDbError(context: string, error: DbErrorLike | null | undefined): void {
  console.error(context, { code: error?.code ?? 'unknown' })
}
