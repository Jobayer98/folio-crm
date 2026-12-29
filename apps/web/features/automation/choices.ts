"use client";
import type { RuleEntity } from "@folio/contracts/automation";
import { useMemo } from "react";
import type { ComboboxOption } from "../../components/shared/combobox-field";
import { useCaptureSources } from "../acquisition/public";
import { useInboxes } from "../communication/public";
import { useCustomFields, useTags, type CustomField } from "../customization/public";
import { usePipelines } from "../sales/public";
import { failureScope, roleLabel, useMembers, useMembership } from "../tenancy/public";
import type { Rule } from "./api";
import { builtInDates, type NameOf } from "./labels";

export interface Choice extends ComboboxOption {
  /** Kept to name a stored choice; it can't be chosen any more. */
  gone: boolean;
}

/**
 * Names for what rules refer to by ID or key. Each list is asked for only when a rule needs it and this member may read
 * it; whatever stays unknown is described in general words.
 */
export function useNames(workspaceId: string, triggers: ReadonlyArray<Rule["trigger"]>): NameOf {
  const membership = useMembership(workspaceId);
  const may = (permission: string) => Boolean(membership.data?.permissions.includes(permission));
  const captures = Boolean(membership.data?.modules.includes("lead_capture"));
  const uses = (key: string) => triggers.some((trigger) => typeof trigger[key] === "string");
  const pipelines = usePipelines(workspaceId, true, uses("pipelineId") || uses("fromStageId") || uses("toStageId"));
  const sources = useCaptureSources(workspaceId, uses("sourceId") && may("integrations.read") && captures);
  const inboxes = useInboxes(workspaceId, uses("inboxId") && may("inboxes.manage"));
  const leads = useCustomFields(workspaceId, "LEAD");
  const contacts = useCustomFields(workspaceId, "CONTACT");
  const deals = useCustomFields(workspaceId, "DEAL");
  return (kind, value, entity) => {
    switch (kind) {
      case "pipeline":
        return pipelines.data?.find((one) => one.id === value)?.name;
      case "stage":
        return pipelines.data?.flatMap((one) => one.stages).find((one) => one.id === value)?.name;
      case "captureSource":
        return sources.data?.find((one) => one.id === value)?.displayName;
      case "inbox":
        return inboxes.data?.find((one) => one.id === value)?.name;
      case "dateField": {
        const fields = { LEAD: leads.data, CONTACT: contacts.data, COMPANY: undefined, DEAL: deals.data }[entity];
        const label = builtInDates[entity]?.find((one) => one.value === value)?.label ?? fields?.find((one) => `custom.${one.key}` === value)?.label;
        return label && `“${label}”`;
      }
    }
  };
}

/** Every member by name, deactivated ones marked, so that a stored choice can still be named. */
export function useMemberChoices(workspaceId: string) {
  const members = useMembers(workspaceId);
  const membership = useMembership(workspaceId);
  const me = membership.data?.membershipId;
  const choices = useMemo(
    () =>
      (members.data?.pages ?? [])
        .flatMap((page) => page.data)
        .map((member): Choice => ({
          value: member.membershipId,
          label: `${member.name}${member.membershipId === me ? " (you)" : ""}`,
          detail: member.status === "ACTIVE" ? roleLabel[member.role] : "Deactivated",
          gone: member.status !== "ACTIVE",
        }))
        .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" })),
    [members.data, me],
  );
  return { choices, loading: members.isPending, query: members };
}

export interface Choices {
  members: Choice[];
  membersLoading: boolean;
  tags: Choice[];
  pipelines: Choice[];
  /** `parent` is the stage's pipeline. */
  stages: Array<Choice & { parent: string }>;
  captureSources: Choice[];
  inboxes: Choice[];
  /** The record's custom fields, archived ones too. */
  fields: CustomField[];
}

/**
 * Everything the rule builder offers to choose from. `ready` is false until every list was answered once; `failed` is a
 * list that could not be loaded, whose choices are missing.
 */
export function useChoices(workspaceId: string, entity: RuleEntity | null) {
  const membership = useMembership(workspaceId);
  const may = (permission: string) => Boolean(membership.data?.permissions.includes(permission));
  const captures = Boolean(membership.data?.modules.includes("lead_capture"));
  const { choices, loading, query: members } = useMemberChoices(workspaceId);
  const tags = useTags(workspaceId);
  const pipelines = usePipelines(workspaceId, true, entity === "DEAL");
  const sources = useCaptureSources(workspaceId, entity === "LEAD" && may("integrations.read") && captures);
  const inboxes = useInboxes(workspaceId, (entity === "LEAD" || entity === "CONTACT") && may("inboxes.manage"));
  const fields = useCustomFields(workspaceId, entity ?? "LEAD");
  const queries = [members, tags, pipelines, sources, inboxes, fields];
  const failed = queries.find((query) => failureScope(query) === "load");
  // A list that is not needed is never asked for, and so stays pending without fetching.
  const ready = membership.isFetched && queries.every((query) => !query.isLoading);
  const offered = useMemo(
    (): Choices => ({
      members: choices,
      membersLoading: loading,
      tags: (tags.data ?? []).map((tag) => ({ value: tag.id, label: tag.name, gone: tag.archived })),
      pipelines: (pipelines.data ?? []).map((one) => ({ value: one.id, label: one.name, gone: Boolean(one.archivedAt) })),
      stages: (pipelines.data ?? []).flatMap((one) =>
        one.stages.map((stage) => ({ value: stage.id, label: stage.name, detail: one.name, parent: one.id, gone: Boolean(one.archivedAt ?? stage.archivedAt) })),
      ),
      captureSources: (sources.data ?? []).map((one) => ({ value: one.id, label: one.displayName, gone: one.status === "ARCHIVED" })),
      inboxes: (inboxes.data ?? []).map((one) => ({ value: one.id, label: one.name, gone: false })),
      fields: fields.data ?? [],
    }),
    [choices, loading, tags.data, pipelines.data, sources.data, inboxes.data, fields.data],
  );
  return { choices: offered, ready, failed };
}

/** The choices that can be made now, and the stored one whatever became of it. */
export const offered = (choices: readonly Choice[], chosen: string): ComboboxOption[] =>
  choices.filter((one) => !one.gone || one.value === chosen).map(({ gone, ...one }) => (gone ? { ...one, detail: "No longer available" } : one));
