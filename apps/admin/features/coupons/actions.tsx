"use client";
import { ArrowRight, Ban, CirclePlay, Pencil } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog, type MenuEntry, useToast } from "../../components/overlays";
import { ApiFailure, api } from "../../lib/api";
import { plural } from "../../lib/format";
import { useSession } from "../shell/public";
import { type Coupon, useRefresh } from "./data";

/** What may be done to a coupon now, as menu entries, and the dialog that switches it on or off. */
export function useCouponActions() {
  const { can } = useSession();
  const [chosen, setChosen] = useState<Coupon>();
  const manage = can("coupons.manage");
  const menu = (coupon: Coupon): MenuEntry[] => [
    { label: "View usage", icon: ArrowRight, href: `/coupons/${coupon.id}` },
    ...(manage
      ? ([
          { label: "Edit", icon: Pencil, href: `/coupons/${coupon.id}/edit` },
          "separator",
          coupon.status === "DISABLED" ? { label: "Enable", icon: CirclePlay, onSelect: () => setChosen(coupon) } : { label: "Disable", icon: Ban, danger: true, onSelect: () => setChosen(coupon) },
        ] as const)
      : []),
  ];
  return { manage, menu, toggle: setChosen, dialog: chosen && <ToggleDialog coupon={chosen} close={() => setChosen(undefined)} /> };
}

function ToggleDialog({ coupon: { id, code, version, status, used }, close }: { coupon: Coupon; close: () => void }) {
  const refresh = useRefresh();
  const toast = useToast();
  const enable = status === "DISABLED";
  const kept = used === 0 ? "No business has used it yet." : `${plural(used, "business", "businesses")} used it. Discounts that still run go on.`;
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={`${enable ? "Enable" : "Disable"} ${code}?`}
      confirmLabel={enable ? "Enable coupon" : "Disable coupon"}
      danger={!enable}
      impact={enable ? ["Businesses can use the code again, within its dates and its limit."] : ["Nobody can start to use the code any more.", kept, "You can enable it again."]}
      onConfirm={async () => {
        try {
          await api("POST", `coupons/${id}/enabled`, { body: { version, enabled: enable } });
        } catch (error) {
          if (error instanceof ApiFailure && error.status === 409) await refresh();
          throw error;
        }
        void refresh();
        toast(`${code} ${enable ? "enabled" : "disabled"}`);
      }}
    />
  );
}
