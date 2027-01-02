import { redirect } from "next/navigation";

// There is no landing page: the site address opens the login page.
export default function HomePage() {
  redirect("/login");
}
