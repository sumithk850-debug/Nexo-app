import "server-only";

import nacl from "tweetnacl";
import { blake2b } from "blakejs";
import { githubApiHeaders } from "@/lib/githubApp.server";

/**
 * GitHub Actions secrets must be encrypted with the repository's public key
 * using libsodium's sealed box (crypto_box_seal). Sealed boxes are plain
 * X25519 + XSalsa20-Poly1305 with a BLAKE2b-derived nonce, so tweetnacl and
 * blakejs (pure JavaScript, no WebAssembly) produce an identical, compatible
 * result without a native dependency. scripts/verify-github-secrets.ts proves
 * this by decrypting the output with libsodium itself.
 */
export function sealSecret(publicKeyBase64: string, value: string): string {
  const recipient = Buffer.from(publicKeyBase64, "base64");
  if (recipient.length !== nacl.box.publicKeyLength) throw new Error("GitHub returned an invalid repository public key.");
  const ephemeral = nacl.box.keyPair();
  const nonceInput = new Uint8Array(ephemeral.publicKey.length + recipient.length);
  nonceInput.set(ephemeral.publicKey, 0);
  nonceInput.set(recipient, ephemeral.publicKey.length);
  const nonce = blake2b(nonceInput, undefined, nacl.box.nonceLength);
  const boxed = nacl.box(new Uint8Array(Buffer.from(value, "utf8")), nonce, new Uint8Array(recipient), ephemeral.secretKey);
  const sealed = new Uint8Array(ephemeral.publicKey.length + boxed.length);
  sealed.set(ephemeral.publicKey, 0);
  sealed.set(boxed, ephemeral.publicKey.length);
  return Buffer.from(sealed).toString("base64");
}

export type PutSecretResult = { ok: true } | { ok: false; status: number };

/** Creates or replaces one Actions secret in a repository the credential can administer. */
export async function putRepositorySecret(input: {
  repo: string;
  name: string;
  value: string;
  token: string;
}): Promise<PutSecretResult> {
  if (!/^[A-Z][A-Z0-9_]{0,99}$/.test(input.name)) throw new Error("Invalid secret name.");
  const base = `https://api.github.com/repos/${input.repo}/actions/secrets`;
  const keyResponse = await fetch(`${base}/public-key`, {
    headers: githubApiHeaders(input.token),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!keyResponse.ok) return { ok: false, status: keyResponse.status };
  const key = await keyResponse.json().catch(() => null) as { key_id?: unknown; key?: unknown } | null;
  if (!key || typeof key.key_id !== "string" || typeof key.key !== "string") return { ok: false, status: 502 };

  const putResponse = await fetch(`${base}/${input.name}`, {
    method: "PUT",
    headers: githubApiHeaders(input.token, true),
    body: JSON.stringify({ encrypted_value: sealSecret(key.key, input.value), key_id: key.key_id }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  // 201 = created, 204 = updated.
  return putResponse.status === 201 || putResponse.status === 204 ? { ok: true } : { ok: false, status: putResponse.status };
}
