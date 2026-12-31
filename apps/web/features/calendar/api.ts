import { request, type Schema } from "../tenancy/public";
import type { Whose } from "./range";

export type Meeting = Schema["Meeting"];
export type BusyTime = Schema["BusyTime"];
export type MeetingList = Schema["MeetingListResponse"];
export type Availability = Schema["Availability"];
export type CreateMeetingBody = Omit<Schema["CreateMeetingInput"], "reminderMinutes" | "inviteCustomer"> & Partial<Pick<Schema["CreateMeetingInput"], "reminderMinutes" | "inviteCustomer">>;
export type MeetingChanges = Omit<Schema["UpdateMeetingInput"], "expectedVersion">;
export type Outcome = Schema["MeetingOutcomeInput"]["outcome"];

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/meetings`;
const hours = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/members/me/availability`;

/** Meetings and the member's own working hours through the shared workspace transport. */
export const calendarApi = {
  list: (workspaceId: string, { from, to, whose }: { from: string; to: string; whose: Whose }, signal?: AbortSignal) => {
    const params = new URLSearchParams({ from, to });
    if (whose.kind === "member") params.set("memberIds", whose.id);
    if (whose.kind === "team") params.set("teamId", whose.id);
    return request<MeetingList>(`${base(workspaceId)}?${params}`, { signal });
  },
  get: (workspaceId: string, meetingId: string, signal?: AbortSignal) =>
    request<Schema["MeetingResponse"]>(`${base(workspaceId)}/${meetingId}`, { signal }).then((r) => r.data),
  create: (workspaceId: string, body: CreateMeetingBody) => request<Schema["MeetingResponse"]>(base(workspaceId), { method: "POST", body }).then((r) => r.data),
  update: (workspaceId: string, { id, version }: Meeting, changes: MeetingChanges) =>
    request<Schema["MeetingResponse"]>(`${base(workspaceId)}/${id}`, { method: "PATCH", body: { expectedVersion: version, ...changes } }).then((r) => r.data),
  setOutcome: (workspaceId: string, { id, version }: Meeting, outcome: Outcome) =>
    request<Schema["MeetingResponse"]>(`${base(workspaceId)}/${id}/outcome`, { method: "POST", body: { expectedVersion: version, outcome } }).then((r) => r.data),
  hours: (workspaceId: string, signal?: AbortSignal) => request<Schema["AvailabilityResponse"]>(hours(workspaceId), { signal }).then((r) => r.data),
  setHours: (workspaceId: string, body: Schema["SetAvailabilityInput"]) =>
    request<Schema["AvailabilityResponse"]>(hours(workspaceId), { method: "PUT", body }).then((r) => r.data),
};
