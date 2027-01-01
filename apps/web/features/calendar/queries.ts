"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import type { SaveBookingPageInput } from "@folio/contracts/booking";
import { calendarApi, type Availability, type CalendarConnection, type Meeting } from "./api";
import type { Whose } from "./range";

// Keys start with the identity and the workspace, like Tenancy's, so a workspace or identity change drops them.
const meetingsKey = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "meetings"] as const;
const hoursKey = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "availability"] as const;
const linkedKey = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "calendar-connections"] as const;
const bookingKey = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "booking-pages"] as const;

/** The meetings of a stretch of time. Read again on every visit: others schedule and move them too. */
export function useMeetings(workspaceId: string, range: { from: string; to: string; whose: Whose } | null, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...meetingsKey(identity.id, workspaceId), "list", range],
    queryFn: ({ signal }) => calendarApi.list(workspaceId, range as NonNullable<typeof range>, signal),
    staleTime: 0,
    refetchOnWindowFocus: true,
    enabled: enabled && range !== null,
  });
}

export function useMeeting(workspaceId: string, meetingId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...meetingsKey(identity.id, workspaceId), "one", meetingId],
    queryFn: ({ signal }) => calendarApi.get(workspaceId, meetingId, signal),
    staleTime: 0,
  });
}

/** Every meeting command. The answer is shown at once; then, also after a refusal, meetings are read again. */
export function useMeetingCommand<I>(workspaceId: string, run: (input: I) => Promise<Meeting>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (saved) => client.setQueryData([...meetingsKey(identity.id, workspaceId), "one", saved.id], saved),
    onSettled: () => client.invalidateQueries({ queryKey: meetingsKey(identity.id, workspaceId) }),
  });
}

export function useWorkingHours(workspaceId: string) {
  const { identity } = useSession();
  return useQuery({ queryKey: hoursKey(identity.id, workspaceId), queryFn: ({ signal }) => calendarApi.hours(workspaceId, signal) });
}

export function useSaveWorkingHours(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (hours: Availability) => calendarApi.setHours(workspaceId, hours),
    onSuccess: (saved) => client.setQueryData(hoursKey(identity.id, workspaceId), saved),
  });
}

/** The reader's linked calendars. Read every few seconds only while a new one waits for its first sync. */
export function useCalendarConnections(workspaceId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: linkedKey(identity.id, workspaceId),
    queryFn: ({ signal }) => calendarApi.connections(workspaceId, signal),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) => (state.data?.data.some((one) => one.health === "CONNECTING") ? 5_000 : false),
  });
}

/** Also after a refusal the list is read again: the calendar may have changed in another tab. Its busy times go too. */
export function useDisconnectCalendar(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (calendar: CalendarConnection) => calendarApi.disconnectCalendar(workspaceId, calendar),
    onSuccess: (left) => client.setQueryData(linkedKey(identity.id, workspaceId), left),
    onSettled: () =>
      Promise.all([client.invalidateQueries({ queryKey: linkedKey(identity.id, workspaceId) }), client.invalidateQueries({ queryKey: meetingsKey(identity.id, workspaceId) })]),
  });
}

/** The booking pages the reader manages. Working hours, set in another tab, decide whether they have free times. */
export function useBookingPages(workspaceId: string) {
  const { identity } = useSession();
  return useQuery({ queryKey: bookingKey(identity.id, workspaceId), queryFn: ({ signal }) => calendarApi.bookingPages(workspaceId, signal), staleTime: 0 });
}

/** Also after a refusal the list is read again: a team's page may have been changed by someone else. */
export function useSaveBookingPage(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: SaveBookingPageInput) => calendarApi.saveBookingPage(workspaceId, input),
    onSettled: () => client.invalidateQueries({ queryKey: bookingKey(identity.id, workspaceId) }),
  });
}
