const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Connection, PublicKey } = require("@solana/web3.js");

const mint = "So11111111111111111111111111111111111111112";
const owner = "11111111111111111111111111111111";
const account = {
  data: { program: "spl-token", parsed: { type: "mint", info: { decimals: 9, supply: "123" } }, space: 82 },
  executable: false,
  lamports: 1,
  owner,
  rentEpoch: 0,
};

test("Solana RPC client sends requests and parses responses with overridden jayson", async () => {
  const requests = [];
  const connection = new Connection("http://127.0.0.1:8899", {
    commitment: "confirmed",
    fetch: async (_url, options) => {
      const request = JSON.parse(options.body);
      requests.push(request);
      const results = {
        getSlot: 123,
        getAccountInfo: { context: { slot: 123 }, value: account },
        getTokenAccountsByOwner: { context: { slot: 123 }, value: [] },
      };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: results[request.method] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  assert.equal(await connection.getSlot(), 123);
  const info = await connection.getParsedAccountInfo(new PublicKey(mint));
  assert.equal(info.value.data.parsed.info.decimals, 9);
  const balances = await connection.getParsedTokenAccountsByOwner(new PublicKey(owner), { mint: new PublicKey(mint) });
  assert.deepEqual(balances.value, []);
  assert.deepEqual(requests.map((request) => request.method), ["getSlot", "getAccountInfo", "getTokenAccountsByOwner"]);
  assert.equal(requests[2].params[1].mint, mint);
});

test("Solana RPC client surfaces JSON-RPC errors", async () => {
  const connection = new Connection("http://127.0.0.1:8899", {
    fetch: async (_url, options) => {
      const request = JSON.parse(options.body);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32000, message: "RPC unavailable" } }));
    },
  });
  await assert.rejects(connection.getSlot(), /RPC unavailable/);
});
