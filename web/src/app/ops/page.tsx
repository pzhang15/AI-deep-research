import { redirect } from "next/navigation";

export default function LegacyOpsRedirect() {
  redirect("/pipeline");
}
