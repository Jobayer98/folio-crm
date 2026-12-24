"use client";
import { CircleUser, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { Dialog as RadixDialog } from "radix-ui";
import { type KeyboardEvent, useState } from "react";
import { Icon } from "../../components/ui";
import type { NavGroup } from "./navigation";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: readonly NavGroup[];
}

/** Search from anywhere, with the keyboard alone. It offers only what the operator may open. */
export const SearchDialog = ({ open, onOpenChange, groups }: Props) => (
  <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
    <RadixDialog.Portal>
      <RadixDialog.Overlay className="overlay">
        <RadixDialog.Content className="palette" aria-describedby={undefined}>
          <RadixDialog.Title className="sr-only">Search</RadixDialog.Title>
          <Palette groups={groups} close={() => onOpenChange(false)} />
        </RadixDialog.Content>
      </RadixDialog.Overlay>
    </RadixDialog.Portal>
  </RadixDialog.Root>
);

function Palette({ groups, close }: { groups: readonly NavGroup[]; close: () => void }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [selected, setSelected] = useState(0);
  const pages = [
    ...groups.flatMap((group) => group.items.map(({ href, label, icon }) => ({ href, label, icon, sub: group.label }))),
    { href: "/account", label: "My profile", icon: CircleUser, sub: "Account" },
    { href: "/account/preferences", label: "Account settings", icon: CircleUser, sub: "Account" },
  ];
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = pages.filter(({ label, sub }) => words.every((word) => `${label} ${sub}`.toLowerCase().includes(word)));
  const go = (href: string) => {
    close();
    router.push(href);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (found.length) setSelected((selected + (event.key === "ArrowDown" ? 1 : -1) + found.length) % found.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const choice = found[selected];
      if (choice) go(choice.href);
    }
  };
  return (
    <>
      <div className="palette-input">
        <Icon of={Search} />
        <input
          type="text"
          role="combobox"
          aria-label="Search"
          aria-expanded="true"
          aria-controls="palette-results"
          aria-autocomplete="list"
          aria-activedescendant={found.length ? `palette-${selected}` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder="Search pages…"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
        />
        <kbd className="kbd">Esc</kbd>
      </div>
      <div className="palette-results" id="palette-results" role="listbox" aria-label="Results">
        {found.length > 0 && <div className="menu-label">Pages</div>}
        {found.map(({ href, label, icon, sub }, index) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/useFocusableInteractive: the field above holds the focus and handles the keys.
          <div key={href} id={`palette-${index}`} className="palette-item" role="option" aria-selected={index === selected} onClick={() => go(href)}>
            <Icon of={icon} />
            <span className="truncate">{label}</span>
            <span className="sub">{sub}</span>
          </div>
        ))}
        {found.length === 0 && (
          <div className="state" role="status">
            <p>No results for “{text}”.</p>
          </div>
        )}
      </div>
      <div className="palette-foot" aria-hidden="true">
        <span>↑ ↓ to move</span>
        <span>Enter to open</span>
      </div>
    </>
  );
}
