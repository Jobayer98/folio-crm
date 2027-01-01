import type { Metadata } from "next";
import { FormBuilder } from "../../../../../../features/acquisition/public";

export const metadata: Metadata = { title: "Web form · Integrations" };

export default function FormPage() {
  return <FormBuilder />;
}
