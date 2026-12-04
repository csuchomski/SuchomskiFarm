import { describe, expect, it } from "vitest";
import { readAuthLanding, validateNewPassword } from "./auth-landing";

/**
 * What an emailed link brought with it. Read before the Supabase client
 * clears the address, so a reset link still opens on choosing a password
 * even when the client announces it before anything is listening.
 */

describe("reading the address an emailed link opened", () => {
  it("knows a password-reset link", () => {
    expect(readAuthLanding("#access_token=abc&expires_in=3600&refresh_token=def&token_type=bearer&type=recovery")).toEqual({
      kind: "recovery",
    });
  });

  it("knows an expired or used link, and says so", () => {
    expect(
      readAuthLanding("#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired"),
    ).toEqual({ kind: "link-error", expired: true, message: "Email link is invalid or has expired" });
  });

  it("passes on any other failure in Supabase's words", () => {
    expect(readAuthLanding("#error=server_error&error_description=Something+broke")).toEqual({
      kind: "link-error",
      expired: false,
      message: "Something broke",
    });
  });

  it("leaves an ordinary page alone", () => {
    expect(readAuthLanding("")).toBeNull();
    expect(readAuthLanding("#")).toBeNull();
    expect(readAuthLanding("#/shop")).toBeNull();
    expect(readAuthLanding("#/books/transactions")).toBeNull();
  });

  it("isn't fooled by a sign-up link, or by 'recovery' without a session", () => {
    expect(readAuthLanding("#access_token=abc&refresh_token=def&type=signup")).toBeNull();
    expect(readAuthLanding("#type=recovery")).toBeNull();
  });
});

describe("a new password", () => {
  it("needs Supabase's minimum, and the same thing twice", () => {
    expect(validateNewPassword("abc", "abc")).toBe("At least 6 characters.");
    expect(validateNewPassword("abcdef", "abcdeg")).toBe("The two passwords don't match.");
    expect(validateNewPassword("abcdef", "abcdef")).toBeNull();
  });
});
