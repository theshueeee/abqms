export type PasswordResetDelivery = (input: {
  // Declares the contract for a password-reset delivery implementation.
  email: string;
  // Requires the recipient account email.
  token: string;
  // Requires the raw, one-time password-reset token to deliver.
}) => Promise<void>;
//Defines a function type
//Any function matching it must receive an object containing email(string) and token(string)

export const deliverPasswordResetToken: PasswordResetDelivery = async ({ email }) => {
  // Implements the current delivery adapter; it destructures only the email and intentionally omits token delivery.
  console.info("Password reset delivery requested", { account: email });
  // Logs that a reset was requested for the account email rather than exposing or storing the reset token in this implementation.
};

//Creates function deliver password reset token based on the function type
//Supposed to accept email and token but token is ignored for now
//It will return the account object tnat has the email
