// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Signing up for the farm store, and the screen straight after: the only
 * thing left is the confirmation email, so that's all the screen is about.
 * It used to drop back to the sign-in form with one small green line, which
 * read as though nothing had happened.
 */

vi.mock("../../lib/auth", () => ({
  useAuth: () => ({ session: null, loading: false, recovering: false, finishRecovery: vi.fn(), linkProblem: null }),
  sendPasswordReset: vi.fn(),
  setNewPassword: vi.fn(),
  signInWithPassword: vi.fn(async () => undefined),
  signOut: vi.fn(),
}));

let signUpAnswer: { needsConfirmation: boolean; alreadyRegistered?: boolean } = {
  needsConfirmation: true,
  alreadyRegistered: false,
};
const signUpCustomer = vi.fn(async (_input: unknown) => signUpAnswer);
const resendConfirmation = vi.fn(async (_email: string) => undefined);

vi.mock("../../lib/customer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/customer")>()),
  signUpCustomer: (input: unknown) => signUpCustomer(input),
  resendConfirmation: (email: string) => resendConfirmation(email),
}));

afterEach(() => {
  cleanup();
  signUpAnswer = { needsConfirmation: true, alreadyRegistered: false };
  signUpCustomer.mockClear();
  resendConfirmation.mockReset();
  resendConfirmation.mockResolvedValue(undefined);
});

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

const signUp = async () => {
  const { CustomerAuth } = await import("./CustomerAuth");
  render(<CustomerAuth />);
  fireEvent.click(screen.getByRole("button", { name: /Set up an account/ }));
  type("First name", "Cass");
  type("Last name", "Lund");
  type("Email", "cass@example.com");
  type("Password", "a-long-password");
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await waitFor(() => expect(signUpCustomer).toHaveBeenCalledTimes(1));
};

describe("After signing up", () => {
  it("is a screen about the email, with the address and what to do, step by step", async () => {
    await signUp();
    expect(await screen.findByText("Check your email")).toBeTruthy();
    expect(screen.getByText("One step left")).toBeTruthy();
    expect(screen.getByText("cass@example.com")).toBeTruthy();
    const steps = screen.getByRole("list", { name: "What to do now" });
    expect(steps.querySelectorAll("li")).toHaveLength(3);
    expect(steps.textContent).toMatch(/Open the email.*check your spam folder/);
    expect(steps.textContent).toMatch(/Tap the link/);
    expect(steps.textContent).toMatch(/Come back and sign in\..*looks over every new account/);
    // Not the sign-in form.
    expect(screen.queryByText("Welcome back")).toBeNull();
    expect(screen.queryByLabelText("Password")).toBeNull();
  });

  it("goes on to sign in once they've confirmed, with the address kept", async () => {
    await signUp();
    fireEvent.click(await screen.findByRole("button", { name: "I've confirmed. Sign in" }));
    expect(screen.getByText("Welcome back")).toBeTruthy();
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("cass@example.com");
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
  });

  it("sends the email again when it didn't come, and says so", async () => {
    await signUp();
    fireEvent.click(await screen.findByRole("button", { name: "Didn't get it? Send it again" }));
    await waitFor(() => expect(resendConfirmation).toHaveBeenCalledWith("cass@example.com"));
    expect(await screen.findByText("Sent again. It can take a few minutes to arrive.")).toBeTruthy();
  });

  it("says what went wrong if sending again fails", async () => {
    resendConfirmation.mockRejectedValueOnce(new Error("For security purposes, you can only request this after 52 seconds."));
    await signUp();
    fireEvent.click(await screen.findByRole("button", { name: "Didn't get it? Send it again" }));
    expect(await screen.findByText(/only request this after 52 seconds/)).toBeTruthy();
  });

  it("lets a wrong address be fixed, with what they typed still there", async () => {
    await signUp();
    fireEvent.click(await screen.findByRole("button", { name: "Wrong email? Start again" }));
    expect(screen.getByRole("button", { name: "Create account" })).toBeTruthy();
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("cass@example.com");
    expect((screen.getByLabelText("First name") as HTMLInputElement).value).toBe("Cass");
  });

  it("doesn't send someone with an account already to wait for an email that won't come", async () => {
    signUpAnswer = { needsConfirmation: true, alreadyRegistered: true };
    await signUp();
    expect(await screen.findByText(/There's already an account for cass@example\.com\. Sign in, or use/)).toBeTruthy();
    expect(screen.queryByText("Check your email")).toBeNull();
    expect(screen.getByText("Welcome back")).toBeTruthy();
  });

  it("puts that message in a box above the form, read before the fields", async () => {
    signUpAnswer = { needsConfirmation: true, alreadyRegistered: true };
    await signUp();
    const banner = await screen.findByRole("alert");
    expect(banner.className).toContain("customer-auth__banner--error");
    const emailField = screen.getByLabelText("Email");
    // Before the email field in the page, not between the fields and the button.
    expect(banner.compareDocumentPosition(emailField) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(banner.closest("form")).toBeNull();
  });
});
