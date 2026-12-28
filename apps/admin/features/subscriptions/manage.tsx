"use client";
import { ChevronDown } from "lucide-react";
import { Menu } from "../../components/overlays";
import { Button, LinkButton } from "../../components/ui";
import { useSession } from "../shell/public";
import { useSubscriptionActions } from "./actions";
import { useSubscription } from "./data";

/** What staff can do with the subscription of one business, for a page that is about more than that. */
export function ManageSubscription({ businessId }: { businessId: string }) {
  const { can } = useSession();
  const { entries, dialog } = useSubscriptionActions();
  const query = useSubscription(businessId, can("subscriptions.view"));
  if (!can("subscriptions.view")) return null;
  const items = query.data ? entries(query.data) : [];
  return (
    <>
      <LinkButton small href={`/subscriptions/${businessId}`}>
        View details
      </LinkButton>
      {items.length > 0 && (
        <Menu
          label="Manage subscription"
          items={items}
          trigger={
            <Button small icon={ChevronDown}>
              Manage
            </Button>
          }
        />
      )}
      {dialog}
    </>
  );
}
