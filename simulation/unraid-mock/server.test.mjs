import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createSimulator } from "./server.mjs";

let baseUrl;
let simulator;

async function graphql(query, variables = {}, apiKey = "simulated-api-key") {
  return fetch(`${baseUrl}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify({ query, variables }),
  });
}

before(async () => {
  simulator = createSimulator();
  await new Promise((resolve) => simulator.server.listen(0, "127.0.0.1", resolve));
  const address = simulator.server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise((resolve, reject) => simulator.server.close((error) => (error ? reject(error) : resolve())));
});

test("requires the fake API key", async () => {
  const response = await graphql("query Ping { __typename }", {}, "wrong-key");
  assert.equal(response.status, 401);
});

test("serves the Unraid queries used by the BFF", async () => {
  const response = await graphql("query Docker { docker { containers { id state } } }");
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.data.docker.containers.length, 2);
});

test("keeps mutation state in memory", async () => {
  const mutation = await graphql(
    "mutation DockerStop($id: PrefixedID!) { docker { stop(id: $id) { id } } }",
    { id: "docker:plex" },
  );
  assert.equal(mutation.status, 200);

  const response = await graphql("query Docker { docker { containers { id state } } }");
  const payload = await response.json();
  const plex = payload.data.docker.containers.find((item) => item.id === "docker:plex");
  assert.equal(plex.state, "exited");
});
