import { hasDemo } from "../../lib/demo";
import { Login } from "./login";

export default function LoginPage() {
  return <Login demo={hasDemo()} />;
}
