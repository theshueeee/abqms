import { SuspensionOutcome } from "@prisma/client";

// OQ-10: the authoritative mapping between
// `SuspensionRecord.outcome` and `Patient.account_status`. Both enums describe
// the same compliance state machine; this is the single-written projection.
// A `pending` flag keeps the account `flagged` until reviewed, a review that
// suspends the account writes `suspended`, and reinstatement returns it to
// `active`. A warning (`F-19`) also returns it to `active`.

type AccountStatus = "active" | "flagged" | "suspended";
// Defines the finite patient account states used by the API and moderation projection.

export const OUTCOME_TO_STATUS: Record<SuspensionOutcome, AccountStatus> = {
  // Builds the authoritative mapping from every suspension outcome to its patient account state.
  [SuspensionOutcome.pending]: "flagged",
  // A pending compliance review keeps the account flagged while awaiting an administrator.
  [SuspensionOutcome.suspended]: "suspended",
  // A completed suspension changes the account to suspended.
  [SuspensionOutcome.reinstated]: "active",
  // A reinstatement changes the account back to active.
  [SuspensionOutcome.warned]: "active",
  // F-19: a warning restores access, so the account is active again.
};
// Completes the outcome-to-status lookup table.

export const STATUS_TO_OUTCOME: Record<AccountStatus, SuspensionOutcome> = {
  // Builds the reverse mapping needed to translate account status into its corresponding review outcome.
  active: SuspensionOutcome.reinstated,
  // An active account corresponds to a reinstatement outcome.
  flagged: SuspensionOutcome.pending,
  // A flagged account corresponds to a pending review outcome.
  suspended: SuspensionOutcome.suspended,
  // A suspended account corresponds to a suspension outcome.
};
// Completes the status-to-outcome lookup table.

// Maps a review outcome to the account status it should produce on `Patient`.
export function mapStatusFromOutcome(outcome: SuspensionOutcome): AccountStatus {
  // Provides a typed helper for converting a suspension outcome into patient account status.
  return OUTCOME_TO_STATUS[outcome];
  // Reads the matching status from the authoritative lookup table.
}
// Completes the outcome-to-status helper.

// The account status that holds while a given review outcome is the latest.
export function mapOutcomeFromStatus(status: AccountStatus): SuspensionOutcome {
  // Provides a typed helper for converting patient account status into a suspension outcome.
  return STATUS_TO_OUTCOME[status];
  // Reads the matching outcome from the reverse lookup table.
}
// Completes the status-to-outcome helper.