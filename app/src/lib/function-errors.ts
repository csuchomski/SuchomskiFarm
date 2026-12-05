/**
 * What an Edge Function said when it refused. The functions answer with
 * `{ error }` and a 4xx; supabase-js hands that back as a generic "non-2xx
 * status" unless the body is read.
 */
export async function functionErrorText(error: unknown): Promise<string> {
  const context = (error as { context?: unknown }).context;
  if (context instanceof Response) {
    try {
      const body = (await context.clone().json()) as { error?: unknown; message?: unknown };
      if (typeof body.error === "string") return body.error;
      if (typeof body.message === "string") return body.message;
    } catch {
      /* not JSON — fall through */
    }
  }
  return error instanceof Error ? error.message : String(error);
}
