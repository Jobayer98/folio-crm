// Auth feature's public interface for other web features (architecture gate: web features import only public.ts).
export {
  announceSessionChange,
  knownIdentity,
  loadSession,
  subscribeSession,
  type SessionAction,
} from "./session";
export { submitAuth, checkResponse, authMessage, authReference } from "./transport";
export { AuthLayout } from "./auth-layout";
