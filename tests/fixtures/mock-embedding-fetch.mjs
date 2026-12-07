const fetchOriginal = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (String(input) !== "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents") {
    return fetchOriginal(input, init);
  }
  if (new Headers(init?.headers).get("x-goog-api-key") !== "phase-five-test-key") {
    throw new Error("Expected non-production test credential");
  }
  const { requests } = JSON.parse(init.body);
  process.stderr.write("MOCK_EMBEDDING_REQUEST\n");
  if (requests.some(({ content }) => content.parts[0].text.includes("Mock invalid key"))) {
    return Response.json({ error: { details: [{ reason: "API_KEY_INVALID" }] } }, { status: 400 });
  }
  return Response.json({
    embeddings: requests.map(() => ({ values: [1, ...Array(767).fill(0)] })),
  });
};
