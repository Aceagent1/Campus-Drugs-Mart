/**
 * Password policy for admin credentials. Shared by the terminal commands and
 * the admin "My account" page so the rules cannot drift apart.
 */
import { isValidPassword } from "@/lib/auth/credentials";

/** Returns every reason the password is too weak; empty means accepted. */
export function passwordStrengthIssues(password: string): string[] {
  if (!isValidPassword(password)) return ["Use 12 to 128 characters."];
  const issues: string[] = [];
  if (!/[a-z]/.test(password)) issues.push("add a lowercase letter");
  if (!/[A-Z]/.test(password)) issues.push("add an uppercase letter");
  if (!/\d/.test(password)) issues.push("add a number");
  if (!/[^A-Za-z0-9]/.test(password)) issues.push("add a symbol");
  if (/(password|admin|campus|drugs|mart)/i.test(password)) {
    issues.push("do not use the shop name or the word 'password'");
  }
  if (issues.length > 0) {
    return [`Use at least 12 characters with ${issues.join(", ")}.`];
  }
  return [];
}
