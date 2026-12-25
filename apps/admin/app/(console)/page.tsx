import { redirect } from "next/navigation";
import { home } from "../../features/shell/navigation";

export default function Start() {
  redirect(home);
}
