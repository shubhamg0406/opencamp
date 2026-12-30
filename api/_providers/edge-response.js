export function hasNodeResponse(response) {
  return Boolean(response && typeof response.status === "function" && typeof response.json === "function");
}

export function adaptEdgeRequest(handler, request) {
  const url = new URL(request.url);
  const headers = new Headers({ "content-type": "application/json; charset=utf-8" });
  let statusCode = 200;
  const response = {
    setHeader(name, value) {
      headers.set(name, String(value));
    },
    status(value) {
      statusCode = value;
      return response;
    },
    json(body) {
      return new Response(JSON.stringify(body), { status: statusCode, headers });
    },
  };
  return handler({ method: request.method, headers: request.headers, query: Object.fromEntries(url.searchParams.entries()), url: request.url }, response);
}
