"use client";
import { Upload } from "lucide-react";
import Link from "next/link";
import { Button } from "../../components/ui/button";
import type { ImportEntity } from "./api";

/** A list's "Import" action, for members who hold `data.import`; it opens the wizard for that list's records. */
export function ImportButton({ workspaceId, entity, permissions }: { workspaceId: string; entity: ImportEntity; permissions: readonly string[] | undefined }) {
  if (!permissions?.includes("data.import")) return null;
  return (
    <Button asChild>
      <Link href={`/w/${workspaceId}/imports/new?entity=${entity}`}>
        <Upload aria-hidden="true" />
        Import
      </Link>
    </Button>
  );
}
