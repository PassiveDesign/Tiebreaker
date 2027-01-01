import type { ApiError, FieldError } from "../api/client";

// Refusals that name no field but are about one.
const ABOUT: Record<string, string> = {
  username_taken: "username",
};

/** A server error as field errors, and what is left to say for the form as a whole. */
export function fieldErrors(error: ApiError) {
  const field = ABOUT[error.code];
  const errors = field ? [{ field, message: error.message }, ...error.errors] : error.errors;
  const rest = (fields: readonly string[]) =>
    errors.length === 0 ? error.message : unplaced(errors, fields);
  return { errors, rest };
}

/** Whether a problem the server reported is about this field. */
export function about(error: FieldError, field: string): boolean {
  return error.field.split(".").includes(field);
}

export function errorFor(errors: readonly FieldError[], field: string): string | undefined {
  return errors.find((error) => about(error, field))?.message;
}

/** Problems that no field on the form will show. */
export function unplaced(errors: readonly FieldError[], fields: readonly string[]): string {
  return errors
    .filter((error) => !fields.some((field) => about(error, field)))
    .map((error) => (error.field ? `${error.field}: ${error.message}` : error.message))
    .join(". ");
}
