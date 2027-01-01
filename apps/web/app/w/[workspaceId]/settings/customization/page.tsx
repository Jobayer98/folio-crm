import type { Metadata } from "next";
import { CustomizationSettings } from "../../../../../features/customization/public";

export const metadata: Metadata = { title: "Customization" };

export default function CustomizationPage() {
  return <CustomizationSettings />;
}
