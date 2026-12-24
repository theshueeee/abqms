// F-02 FR-AUTH-05, delivered by F-14 (OQ-28): the reset link goes by email, the only message that does.
import { config } from "../config";
import { dispatch, sendEmail } from "../notifications/service";
import { passwordResetEmail } from "../notifications/templates";

export type PasswordResetDelivery = (input: {
  // Declares the contract for a password-reset delivery implementation.
  email: string;
  // Requires the recipient account email.
  token: string;
  // Requires the raw, one-time password-reset token to deliver.
}) => void;

/** The link the reset page opens; it reads the token from `?token=`. */
export function passwordResetLink(token: string): string {
  const url = new URL("/reset-password", config.WEB_APP_URL);
  url.searchParams.set("token", token);
  return url.toString();
}

export const deliverPasswordResetToken: PasswordResetDelivery = ({ email, token }) => {
  // Sent without waiting: the forgot-password response must take the same time and say the same thing
  // whether or not the account exists, and an SMTP failure must not turn into an error the user sees.
  // The raw token is never logged.
  dispatch("password reset email", () =>
    sendEmail(email, passwordResetEmail(passwordResetLink(token), config.RESET_TOKEN_TTL_MINUTES)),
  );
};
