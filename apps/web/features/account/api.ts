import { request, type Schema } from "../tenancy/public";

export type MfaStatus = Schema["MfaStatus"];
export type MfaSetup = Schema["MfaSetup"];

const base = "/api/v1/auth/mfa";
const command = <T>(path: string, body: unknown) => request<T>(`${base}/${path}`, { method: "POST", body });

/** Two-step sign-in of the signed-in account. */
export const accountApi = {
  status: (signal?: AbortSignal) => request<Schema["MfaStatusResponse"]>(base, { signal }).then((r) => r.data),
  start: () => command<Schema["MfaSetupResponse"]>("setup", {}).then((r) => r.data),
  confirm: (code: string) => command<Schema["MfaRecoveryCodesResponse"]>("confirm", { code }).then((r) => r.data.recoveryCodes),
  renewCodes: (code: string) => command<Schema["MfaRecoveryCodesResponse"]>("recovery-codes", { code }).then((r) => r.data.recoveryCodes),
  disable: (code: string) => command<void>("disable", { code }),
};
