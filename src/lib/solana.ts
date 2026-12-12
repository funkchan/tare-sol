import "server-only";
import { Connection, PublicKey } from "@solana/web3.js";

function connection(): Connection {
  const key = process.env.ALCHEMY_API_KEY;
  if (!key) throw new Error("ALCHEMY_API_KEY is not configured");
  return new Connection(`https://solana-mainnet.g.alchemy.com/v2/${encodeURIComponent(key)}`, "confirmed");
}

export async function getSlot(): Promise<number> {
  return connection().getSlot();
}

export async function getMintInfo(mint: string): Promise<{ mint: string; decimals: number; supply: string }> {
  const address = new PublicKey(mint);
  const info = await connection().getParsedAccountInfo(address);
  const data = info.value?.data;
  if (!data || !("parsed" in data) || !["spl-token", "spl-token-2022"].includes(data.program) || data.parsed.type !== "mint") throw new Error("Account is not a parsed SPL token mint");
  const { decimals, supply } = data.parsed.info;
  if (!Number.isInteger(decimals) || typeof supply !== "string") throw new Error("Invalid mint data");
  return { mint: address.toBase58(), decimals, supply };
}

export async function getTokenBalance(owner: string, mint: string): Promise<string> {
  const accounts = await connection().getParsedTokenAccountsByOwner(new PublicKey(owner), { mint: new PublicKey(mint) });
  return accounts.value.reduce((sum, account) => {
    const info = account.account.data.parsed.info;
    if (info.state === "frozen") return sum;
    if (info.state !== "initialized" || typeof info.tokenAmount?.amount !== "string") throw new Error("Invalid token account data");
    return sum + BigInt(info.tokenAmount.amount);
  }, 0n).toString();
}
