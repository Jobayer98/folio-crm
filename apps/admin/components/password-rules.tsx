import { Circle, CircleCheck } from "lucide-react";
import { Icon } from "./ui";

const rules = [
  { text: "At least 12 characters", met: (value: string) => [...value].length >= 12 },
  { text: "Upper and lower case letters", met: (value: string) => /\p{Lu}/u.test(value) && /\p{Ll}/u.test(value) },
  { text: "At least one number", met: (value: string) => /\p{Nd}/u.test(value) },
];
export const meetsRules = (value: string) => rules.every((rule) => rule.met(value));

/** Checked while typing; the server checks again. */
export const PasswordRules = ({ value }: { value: string }) => (
  <ul className="rules" aria-label="Password requirements">
    {rules.map(({ text, met }) => (
      <li key={text} data-met={met(value)}>
        <Icon of={met(value) ? CircleCheck : Circle} />
        {text} <span className="sr-only">{met(value) ? "met" : "not met"}</span>
      </li>
    ))}
  </ul>
);

export function newPasswordErrors({ password = "", confirm = "" }: Record<string, string>): Record<string, string> {
  return {
    ...(!meetsRules(password) && { password: "Meet every requirement below." }),
    ...(confirm !== password && { confirm: "The passwords do not match." }),
  };
}
