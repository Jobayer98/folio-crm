import type { Metadata } from "next";
import { CustomizationSettings } from "../../../../../features/customization/public";

export const metadata: Metadata = { title: "Customization · Folio CRM" };

export default function CustomizationPage() {
  return <CustomizationSettings />;
}
