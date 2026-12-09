import { env } from "src/config/env";
import { AppError } from "src/lib/errors/app-error";
import { ErrorCode } from "src/constants/error-codes";
import { decryptWithKey, encryptWithKey } from "src/lib/security/encryption";

function requireTarsSecretKey(): string {
  const key = env.TARS_SECRET_KEY.trim();
  if (key.length < 32) {
    throw new AppError({
      code: ErrorCode.VALIDATION_ERROR,
      message: "TARS_SECRET_KEY is required for portal credential encryption",
      statusCode: 503,
    });
  }
  return key;
}

export function encryptTarsPortalPayload(plaintext: string): string {
  return encryptWithKey(requireTarsSecretKey(), plaintext);
}

export function decryptTarsPortalPayload(ciphertext: string): string {
  return decryptWithKey(requireTarsSecretKey(), ciphertext);
}

export function encryptTarsPortalSecretBlob(secrets: Record<string, string>): string {
  return encryptTarsPortalPayload(JSON.stringify(secrets));
}

export function decryptTarsPortalSecretBlob(ciphertext: string | null): Record<string, string> {
  if (!ciphertext) return {};
  try {
    const parsed = JSON.parse(decryptTarsPortalPayload(ciphertext)) as unknown;
    if (parsed && typeof parsed === "object") return parsed as Record<string, string>;
  } catch {
    return {};
  }
  return {};
}