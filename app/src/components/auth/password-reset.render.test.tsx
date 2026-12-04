// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthLanding } from "../../lib/auth-landing";

/**
 * Forgetting a password, in the farm store: asking for a link from the
 * sign-in screen, and choosing a new password when the link is followed.
 */

let recovering = false;
let linkProblem: Extract<AuthLanding, { kind: "link-error" }> | null = null;
const finishRecovery = vi.fn(() => {
  recovering = false;
});
const sendPasswordReset = vi.fn(async (_email: string) => undefined);
const setNewPassword = vi.fn(async (_password: string) => undefined);
const signInWithPassword = vi.fn(async () => undefined);

vi.mock("../../lib/auth", () => ({
  useAuth: () => ({ session: null, loading: false, recovering, finishRecovery, linkProblem }),
  sendPasswordReset: (email: string) => sendPasswordReset(email),
  setNewPassword: (password: string) => setNewPassword(password),
  signInWithPassword: () => signInWithPassword(),
  signOut: vi.fn(),
}));

afterEach(() => {
  cleanup();
  recovering = false;
  linkProblem = null;
  finishRecovery.mockClear();
  sendPasswordReset.mockReset();
  sendPasswordReset.mockResolvedValue(undefined);
  setNewPassword.mockReset();
  setNewPassword.mockResolvedValue(undefined);
  window.location.hash = "";
});

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("Asking for a reset link", () => {
  const openSignIn = async () => {
    const { CustomerAuth } = await import("./CustomerAuth");
    render(<CustomerAuth />);
  };

  it("is offered under the password on the sign-in screen", async () => {
    await openSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Forgot your password?" }));
    expect(screen.getByText("Reset your password")).toBeTruthy();
    // Only the email is asked for.
    expect(screen.queryByLabelText("Password")).toBeNull();
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send reset link" })).toBeTruthy();
  });

  it("sends the link, and says the same thing whether or not there's an account", async () => {
    await openSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Forgot your password?" }));
    type("Email", "meghan@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));

    await waitFor(() => expect(sendPasswordReset).toHaveBeenCalledWith("meghan@example.com"));
    expect(
      await screen.findByText(/If there's an account for meghan@example\.com, a link to choose a new password is on its way/),
    ).toBeTruthy();
    // Back on sign-in, ready for the new password.
    expect(screen.getByText("Welcome back")).toBeTruthy();
    expect(signInWithPassword).not.toHaveBeenCalled();
  });

  it("says what went wrong when the link can't be sent", async () => {
    sendPasswordReset.mockRejectedValueOnce(new Error("For security purposes, you can only request this after 42 seconds."));
    await openSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Forgot your password?" }));
    type("Email", "meghan@example.com");
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/after 42 seconds/);
    expect(screen.getByText("Reset your password")).toBeTruthy();
  });

  it("goes back to sign-in without sending anything", async () => {
    await openSignIn();
    fireEvent.click(screen.getByRole("button", { name: "Forgot your password?" }));
    fireEvent.click(screen.getByRole("button", { name: "← Back to sign in" }));
    expect(screen.getByText("Welcome back")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(sendPasswordReset).not.toHaveBeenCalled();
  });

  it("opens on asking again when the link that brought them here had expired", async () => {
    linkProblem = { kind: "link-error", expired: true, message: "Email link is invalid or has expired" };
    await openSignIn();
    expect(screen.getByText("Reset your password")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("That link has expired or was already used. Send yourself a new one.");
  });
});

describe("Following the link", () => {
  const openGate = async () => {
    const { RecoveryGate } = await import("./NewPassword");
    render(
      <RecoveryGate>
        <p>the store</p>
      </RecoveryGate>,
    );
  };

  it("opens on choosing a new password instead of the page underneath", async () => {
    recovering = true;
    await openGate();
    expect(screen.getByText("Choose a new password")).toBeTruthy();
    expect(screen.queryByText("the store")).toBeNull();
  });

  it("is the ordinary page when no link was followed", async () => {
    await openGate();
    expect(screen.getByText("the store")).toBeTruthy();
    expect(screen.queryByText("Choose a new password")).toBeNull();
  });

  it("won't save a short password, or two that don't match", async () => {
    recovering = true;
    await openGate();
    const save = () => screen.getByRole("button", { name: "Save new password" }) as HTMLButtonElement;
    type("New password", "abc");
    type("New password again", "abc");
    expect(save().disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe("At least 6 characters.");
    type("New password", "pasture1");
    type("New password again", "pasture2");
    expect(save().disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe("The two passwords don't match.");
    expect(setNewPassword).not.toHaveBeenCalled();
  });

  it("saves it, says so, and takes them on to the store", async () => {
    recovering = true;
    await openGate();
    type("New password", "pasture1");
    type("New password again", "pasture1");
    fireEvent.click(screen.getByRole("button", { name: "Save new password" }));
    await waitFor(() => expect(setNewPassword).toHaveBeenCalledWith("pasture1"));
    expect(await screen.findByText("Password changed")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Go to the store" }));
    expect(finishRecovery).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe("#/shop");
  });

  it("says what went wrong when the password can't be saved", async () => {
    setNewPassword.mockRejectedValueOnce(new Error("New password should be different from the old password."));
    recovering = true;
    await openGate();
    type("New password", "pasture1");
    type("New password again", "pasture1");
    fireEvent.click(screen.getByRole("button", { name: "Save new password" }));
    expect(await screen.findByText("New password should be different from the old password.")).toBeTruthy();
    expect(screen.queryByText("Password changed")).toBeNull();
  });
});

describe("Hearing that a reset link was followed", () => {
  it("turns on when Supabase announces it, even after the page has opened", async () => {
    vi.resetModules();
    let announce: (event: string, session: unknown) => void = () => {};
    vi.doMock("../../lib/supabase", () => ({
      authLanding: null,
      supabase: {
        auth: {
          getSession: async () => ({ data: { session: null } }),
          onAuthStateChange: (cb: typeof announce) => {
            announce = cb;
            return { data: { subscription: { unsubscribe: () => {} } } };
          },
        },
      },
    }));
    const auth = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
    const Probe = () => <p>{auth.useAuth().recovering ? "recovering" : "not recovering"}</p>;
    render(
      <auth.AuthProvider>
        <Probe />
      </auth.AuthProvider>,
    );
    expect(screen.getByText("not recovering")).toBeTruthy();
    act(() => announce("PASSWORD_RECOVERY", { user: { id: "u1" } }));
    expect(screen.getByText("recovering")).toBeTruthy();
    act(() => announce("SIGNED_OUT", null));
    expect(screen.getByText("not recovering")).toBeTruthy();
    vi.doUnmock("../../lib/supabase");
  });

  it("starts on when the page was opened from a reset link", async () => {
    vi.resetModules();
    vi.doMock("../../lib/supabase", () => ({
      authLanding: { kind: "recovery" },
      supabase: {
        auth: {
          getSession: async () => ({ data: { session: null } }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
        },
      },
    }));
    const auth = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
    const Probe = () => <p>{auth.useAuth().recovering ? "recovering" : "not recovering"}</p>;
    render(
      <auth.AuthProvider>
        <Probe />
      </auth.AuthProvider>,
    );
    expect(screen.getByText("recovering")).toBeTruthy();
    vi.doUnmock("../../lib/supabase");
  });
});

describe("The emailed link", () => {
  it("comes back to the page it was asked for from, without the route", async () => {
    vi.resetModules();
    const resetPasswordForEmail = vi.fn(async (_email: string, _opts: { redirectTo: string }) => ({ error: null }));
    vi.doMock("../../lib/supabase", () => ({
      authLanding: null,
      supabase: { auth: { resetPasswordForEmail } },
    }));
    window.history.replaceState(null, "", "/store/#/shop");
    const auth = await vi.importActual<typeof import("../../lib/auth")>("../../lib/auth");
    await auth.sendPasswordReset(" meghan@example.com ");
    expect(resetPasswordForEmail).toHaveBeenCalledWith("meghan@example.com", {
      redirectTo: `${window.location.origin}/store/`,
    });
    window.history.replaceState(null, "", "/");
    vi.doUnmock("../../lib/supabase");
  });
});
