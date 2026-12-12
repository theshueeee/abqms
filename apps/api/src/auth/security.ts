import { createHash, randomBytes } from "node:crypto";
// Imports Node.js cryptographic primitives for token hashing and secure random generation.
import argon2 from "argon2";
// Imports Argon2 for one-way password hashing and password verification.

export const MIN_PASSWORD_LENGTH = 12;
// Establishes the minimum accepted password length across signup and reset schemas.

export function hashToken(token: string): string {
  // Converts an opaque session or reset token into a deterministic SHA-256 value for database lookup.
  return createHash("sha256").update(token).digest("hex");
  // Hashes the raw token and returns hexadecimal text that is safe to store and query.
}
// Completes the token-hashing helper.

export function createToken(): string {
  // Generates a new cryptographically secure random value for sessions and password resets.
  return randomBytes(32).toString("base64url");
  // Encodes 32 random bytes as URL-safe Base64 text without padding.
}
// Completes the secure-token generator.

export async function hashPassword(password: string): Promise<string> {
  // Hashes a plaintext password asynchronously using memory-hard Argon2 protection.
  return argon2.hash(password, { type: argon2.argon2id });
  // Requests Argon2id, the hybrid recommended variant, and returns the encoded password hash.
}
// Completes the password-hashing helper.

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  // Checks a plaintext password against an existing Argon2 hash without exposing the plaintext.
  return argon2.verify(hash, password);
  // Resolves to true for a matching password and false for an incorrect password.
}
// Completes the password-verification helper.
