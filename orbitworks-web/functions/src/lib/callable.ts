import {
  onCall as baseOnCall,
  HttpsError,
  type CallableFunction,
  type CallableOptions,
  type CallableRequest,
  type CallableResponse,
} from "firebase-functions/v2/https";

// Audit 12/02 (item 2): every callable goes through this onCall (same
// signature as firebase-functions' own). What it adds:
// - an error the code did not throw on purpose (a Firestore / Auth / bug
//   error) is logged with the function name, uid, companyId and the full
//   error, and the client only gets HttpsError("internal") with a generic
//   message - never internal details;
// - an HttpsError thrown on purpose keeps its code AND its message (the UI
//   shows several of them, e.g. the approved-lock message), and is logged
//   at warn level without the request data.
// Never logs request.data (PINs, photos, tokens).

export const GENERIC_ERROR_MESSAGE = "Something went wrong. Please try again.";

function functionName(): string {
  return process.env.FUNCTION_TARGET || process.env.K_SERVICE || "callable";
}

function who(request: CallableRequest<unknown>): { uid: string | null; companyId: string | null } {
  const token = (request.auth?.token ?? {}) as Record<string, unknown>;
  return {
    uid: request.auth?.uid ?? null,
    companyId: typeof token.companyId === "string" ? token.companyId : null,
  };
}

export function reportCallableError(name: string, request: CallableRequest<unknown>, err: unknown): HttpsError {
  if (err instanceof HttpsError) {
    console.warn("Callable refused", { function: name, ...who(request), code: err.code, message: err.message });
    return err;
  }
  console.error("Callable failed", {
    function: name,
    ...who(request),
    error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  return new HttpsError("internal", GENERIC_ERROR_MESSAGE);
}

type Handler<T, Return, Stream> = (request: CallableRequest<T>, response?: CallableResponse<Stream>) => Return;

function wrap<T, Return, Stream>(handler: Handler<T, Return, Stream>): Handler<T, Return, Stream> {
  return (async (request: CallableRequest<T>, response?: CallableResponse<Stream>) => {
    try {
      return await handler(request, response);
    } catch (err) {
      throw reportCallableError(functionName(), request as CallableRequest<unknown>, err);
    }
  }) as unknown as Handler<T, Return, Stream>;
}

export function onCall<T = any, Return = any | Promise<any>, Stream = unknown>(
  opts: CallableOptions<T>,
  handler: Handler<T, Return, Stream>
): CallableFunction<T, Return extends Promise<unknown> ? Return : Promise<Return>, Stream>;
export function onCall<T = any, Return = any | Promise<any>, Stream = unknown>(
  handler: Handler<T, Return, Stream>
): CallableFunction<T, Return extends Promise<unknown> ? Return : Promise<Return>>;
export function onCall<T, Return, Stream>(
  optsOrHandler: CallableOptions<T> | Handler<T, Return, Stream>,
  maybeHandler?: Handler<T, Return, Stream>
): unknown {
  if (typeof optsOrHandler === "function") return baseOnCall(wrap(optsOrHandler));
  return baseOnCall(optsOrHandler, wrap(maybeHandler as Handler<T, Return, Stream>));
}

export { HttpsError };
