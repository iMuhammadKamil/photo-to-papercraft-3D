import "server-only";
import bcrypt from "bcryptjs";
import { AUTH_CONSTANTS } from "@/server/config/constants";

export async function hashPassword(plaintext: string): Promise<string> {
  return bcrypt.hash(plaintext, AUTH_CONSTANTS.BCRYPT_COST);
}

export async function verifyPassword(
  plaintext: string,
  passwordHash: string
): Promise<boolean> {
  return bcrypt.compare(plaintext, passwordHash);
}
