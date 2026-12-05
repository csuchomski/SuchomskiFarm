// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Signing up with email confirmation on. Supabase answers a new address and
 * one that already has an account the same way — no session — except that
 * the second comes back with no identities, and gets no email.
 */

let signUpAnswer: { data: unknown; error: unknown } = { data: {}, error: null };
const resent: unknown[] = [];
const signedUp: unknown[] = [];

vi.mock("./supabase", () => ({
  supabase: {
    auth: {
      signUp: async (args: unknown) => {
        signedUp.push(args);
        return signUpAnswer;
      },
      resend: async (args: unknown) => {
        resent.push(args);
        return { error: null };
      },
    },
  },
}));

afterEach(() => {
  resent.length = 0;
  signedUp.length = 0;
});

const input = { email: "cass@example.com", password: "pw-pw-pw-pw", firstName: "Cass", lastName: "Lund", phone: "" };

describe("signUpCustomer", () => {
  it("a new address waits for its confirmation email", async () => {
    signUpAnswer = { data: { session: null, user: { id: "u9", identities: [{ id: "i1" }] } }, error: null };
    const { signUpCustomer } = await import("./customer");
    expect(await signUpCustomer(input)).toEqual({ needsConfirmation: true, alreadyRegistered: false });
  });

  it("an address with an account already is told apart, since no email goes to it", async () => {
    signUpAnswer = { data: { session: null, user: { id: "u1", identities: [] } }, error: null };
    const { signUpCustomer } = await import("./customer");
    expect(await signUpCustomer(input)).toEqual({ needsConfirmation: true, alreadyRegistered: true });
  });
});

describe("what the new login carries", () => {
  it("sends name and phone with the sign-up, for the trigger that makes the profile", async () => {
    signUpAnswer = { data: { session: null, user: { id: "u9", identities: [{ id: "i1" }] } }, error: null };
    const { signUpCustomer } = await import("./customer");
    await signUpCustomer({ ...input, firstName: " Cass ", lastName: "Lund ", phone: " 555-0142 " });
    expect(signedUp[0]).toMatchObject({
      email: "cass@example.com",
      options: { data: { first_name: "Cass", last_name: "Lund", phone: "555-0142" } },
    });
  });

  it("sends no phone as none, not an empty string", async () => {
    signUpAnswer = { data: { session: null, user: { id: "u9", identities: [{ id: "i1" }] } }, error: null };
    const { signUpCustomer } = await import("./customer");
    await signUpCustomer(input);
    expect((signedUp[0] as { options: { data: { phone: unknown } } }).options.data.phone).toBeNull();
  });
});

describe("resendConfirmation", () => {
  it("asks for the sign-up email again, for the address as typed, back to this page", async () => {
    const { resendConfirmation } = await import("./customer");
    await resendConfirmation("  cass@example.com ");
    expect(resent).toEqual([
      {
        type: "signup",
        email: "cass@example.com",
        options: { emailRedirectTo: window.location.origin + window.location.pathname },
      },
    ]);
  });
});
