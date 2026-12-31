"use client";

import { useState } from "react";
import { ApiError, apiRequest } from "./api";

/** Ends the session and goes to the login page. If the API fails, the user stays where they are and sees `error`. */
export function useSignOut() {
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    setSigningOut(true);
    setError("");
    try {
      await apiRequest("/auth/logout", { method: "POST" });
    } catch (requestError) {
      // A 401 means the session has already ended, so there is nothing left to sign out of.
      if (!(requestError instanceof ApiError && requestError.status === 401)) {
        setError("Unable to sign out. You are still signed in, so try again.");
        setSigningOut(false);
        return;
      }
    }
    window.location.assign("/login");
  }

  return { signOut, signingOut, error };
}
