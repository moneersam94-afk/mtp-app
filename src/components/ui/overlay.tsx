'use client';

import { Info, X } from 'lucide-react';
import { AlertDialog, Dialog, Direction, DropdownMenu, Popover, Tabs } from 'radix-ui';
import type { ReactNode } from 'react';

import { useSpaceContainer } from './space-container';

import { Button } from './button';

const scrimClass =
  'fixed inset-0 z-40 bg-scrim data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in';

export function DirectionProvider({ dir, children }: { dir: 'rtl' | 'ltr'; children: ReactNode }) {
  return <Direction.Provider dir={dir}>{children}</Direction.Provider>;
}

/**
 * A short task above the screen: a bottom sheet on phones, a centered panel elsewhere.
 * One at a time, and it always has a visible way out.
 */
export function Sheet({
  trigger,
  open,
  onOpenChange,
  title,
  description,
  closeLabel,
  children,
}: {
  /** What opens it. Without one, the caller opens it through `open`. */
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title: string;
  description?: string;
  closeLabel: string;
  children: ReactNode;
}) {
  const container = useSpaceContainer();

  return (
    <Dialog.Root {...(open !== undefined && { open })} {...(onOpenChange && { onOpenChange })}>
      {trigger && <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>}
      <Dialog.Portal container={container}>
        <Dialog.Overlay className={scrimClass} />
        <Dialog.Content
          {...(!description && { 'aria-describedby': undefined })}
          className="fixed inset-x-0 bottom-0 z-50 mx-auto flex sheet-height w-full max-w-lg flex-col gap-4 overflow-y-auto overscroll-contain rounded-t-2xl bg-popover p-5 safe-sheet-bottom text-foreground shadow-floating data-[state=closed]:animate-sheet-out data-[state=open]:animate-sheet-in sm:inset-y-0 sm:my-auto sm:h-fit sm:rounded-2xl"
        >
          <div className="flex items-start justify-between gap-4">
            <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
            <Dialog.Close
              aria-label={closeLabel}
              className="-m-2 inline-flex size-11 shrink-0 pressable items-center justify-center rounded-full hover:bg-muted"
            >
              <X aria-hidden="true" className="size-5" />
            </Dialog.Close>
          </div>
          {description && (
            <Dialog.Description className="text-muted-foreground">{description}</Dialog.Description>
          )}
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * Interrupts, so only for something important that cannot be undone. Cancel receives the
 * focus: a destructive action is never the default (buttons 17).
 */
export function ConfirmDialog({
  trigger,
  title,
  text,
  cancelLabel,
  confirmLabel,
  destructive = false,
  onConfirm,
}: {
  trigger: ReactNode;
  title: string;
  text: string;
  cancelLabel: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
}) {
  const container = useSpaceContainer();

  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>
      <AlertDialog.Portal container={container}>
        <AlertDialog.Overlay className={scrimClass} />
        <AlertDialog.Content className="fixed inset-x-4 inset-y-0 z-50 m-auto flex h-fit sheet-height max-w-md flex-col gap-4 overflow-y-auto rounded-2xl bg-popover p-6 text-foreground shadow-floating data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in">
          <AlertDialog.Title className="text-lg font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description className="text-muted-foreground">
            {text}
          </AlertDialog.Description>
          <div className="flex flex-wrap justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button variant="secondary">{cancelLabel}</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <Button variant={destructive ? 'destructive' : 'primary'} onClick={onConfirm}>
                {confirmLabel}
              </Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export function Menu({
  trigger,
  items,
}: {
  trigger: ReactNode;
  items: readonly { id: string; label: string; destructive?: boolean; onSelect: () => void }[];
}) {
  const container = useSpaceContainer();

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 min-w-48 rounded-lg bg-popover p-1 text-foreground shadow-floating data-[state=closed]:animate-fade-out data-[state=open]:animate-menu-in"
        >
          {items.map(({ id, label, destructive, onSelect }) => (
            <DropdownMenu.Item
              key={id}
              onSelect={onSelect}
              data-destructive={destructive}
              className="flex min-h-11 cursor-default items-center rounded-md px-3 outline-none data-highlighted:bg-muted data-highlighted:outline-2 data-highlighted:-outline-offset-2 data-highlighted:outline-foreground data-[destructive=true]:text-destructive"
            >
              {label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Closely related views of one screen. Separate areas belong in the tab bar instead. */
export function TabView({
  label,
  tabs,
}: {
  label: string;
  tabs: readonly { id: string; label: string; content: ReactNode }[];
}) {
  return (
    <Tabs.Root defaultValue={tabs[0]?.id ?? ''} className="flex flex-col gap-3">
      <Tabs.List aria-label={label} className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
        {tabs.map(({ id, label: name }) => (
          <Tabs.Trigger
            key={id}
            value={id}
            className="min-h-11 flex-1 pressable rounded-md px-3 text-muted-foreground data-[state=active]:bg-card data-[state=active]:font-semibold data-[state=active]:text-foreground data-[state=active]:ring-1 data-[state=active]:ring-input"
          >
            {name}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {tabs.map(({ id, content }) => (
        <Tabs.Content key={id} value={id}>
          {content}
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}

/**
 * A side note behind an (i), so a screen shows its figures first. The note stays one tap away
 * and is read out with the button's label.
 */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const container = useSpaceContainer();

  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={label}
        className="inline-flex size-11 shrink-0 pressable items-center justify-center rounded-full text-current opacity-80 hover:opacity-100"
      >
        <Info aria-hidden="true" className="size-5" />
      </Popover.Trigger>
      <Popover.Portal container={container}>
        <Popover.Content
          side="bottom"
          align="center"
          sideOffset={4}
          collisionPadding={12}
          className="z-50 max-w-72 rounded-xl bg-popover p-4 text-sm text-muted-foreground shadow-floating data-[state=closed]:animate-fade-out data-[state=open]:animate-menu-in"
        >
          {children}
          <Popover.Arrow className="fill-popover" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
