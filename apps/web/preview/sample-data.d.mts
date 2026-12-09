/** The sample API's answer to a GET on `pathname` (which starts with /v1): a status and a JSON body. */
export function respond(pathname: string, query: URLSearchParams): { status: number; body: unknown };
