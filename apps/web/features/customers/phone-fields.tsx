"use client";
import { callingCode, normalizePhone } from "@folio/contracts/customers";
import { useMemo } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";
import { ComboboxField } from "../../components/shared/combobox-field";
import { FormField } from "../../components/shared/form-field";
import { regions } from "../tenancy/public";

/**
 * BR-CUS-013 on the client: a number without + needs a country; the stored number of the record being edited passes
 * as it is. The server applies the same rule.
 */
export function checkPhone(value: string, region: string, stored: string | null | undefined): true | string {
  if (!value.trim() || (stored && value === stored)) return true;
  const result = normalizePhone(value, region || null);
  return result.ok || result.message;
}

/**
 * The shared phone input (Customers §J `PhoneInput`, D53): a searchable country picker with calling codes, which
 * defaults to the workspace's default phone region, and the number. Numbers starting with + need no country.
 */
export function PhoneFields({
  idPrefix,
  region,
  onRegionChange,
  regionError,
  phone,
  phoneError,
}: {
  idPrefix: string;
  region: string;
  onRegionChange: (region: string) => void;
  regionError?: string | undefined;
  /** The phone input's registration, with its own blur and change validation. */
  phone: UseFormRegisterReturn;
  phoneError?: string | undefined;
}) {
  const regionOptions = useMemo(() => regions().map((option) => ({ ...option, detail: callingCode(option.value) })), []);
  return (
    <div className="grid gap-5 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
      <ComboboxField
        id={`${idPrefix}-phone-region`}
        label="Phone country"
        value={region}
        onChange={onRegionChange}
        options={regionOptions}
        placeholder="Choose a country"
        searchPlaceholder="Search countries or codes"
        emptyText="No country matches."
        error={regionError}
      />
      <FormField
        id={`${idPrefix}-phone`}
        label="Phone"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        hint="Numbers starting with + need no country."
        {...phone}
        error={phoneError}
      />
    </div>
  );
}
