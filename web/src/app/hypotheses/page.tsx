import { redirect } from "next/navigation";

export default function LegacyHypothesesRedirectPage() {
  redirect("/notes");
}
