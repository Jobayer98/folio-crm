"use client";

/** Chooses the currency of the figures: amounts in different ones are never added. */
export const CurrencySwitch = ({ currencies, chosen, onChange }: { currencies: readonly string[]; chosen: string; onChange: (currency: string) => void }) => (
  <fieldset className="segmented">
    <legend className="sr-only">Currency</legend>
    {currencies.map((currency) => (
      <button key={currency} type="button" aria-pressed={currency === chosen} onClick={() => onChange(currency)}>
        {currency}
      </button>
    ))}
  </fieldset>
);
