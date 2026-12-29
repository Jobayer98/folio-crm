import { Ban, CircleCheck, CircleX, Clock } from "lucide-react";
import type { Schema } from "../lib/api";
import { Badge } from "./ui";

export const deliveryStates = {
  RECEIVED: { label: "Waiting", tone: "info", icon: Clock },
  PROCESSED: { label: "Processed", tone: "success", icon: CircleCheck },
  REJECTED: { label: "Rejected", tone: "warning", icon: Ban },
  FAILED: { label: "Failed", tone: "danger", icon: CircleX },
} as const;
export const DeliveryBadge = ({ status }: { status: Schema["OperatorDeliverySummary"]["status"] }) => (
  <Badge tone={deliveryStates[status].tone} icon={deliveryStates[status].icon}>
    {deliveryStates[status].label}
  </Badge>
);
