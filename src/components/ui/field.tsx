import { ChevronDown, CircleAlert, type LucideIcon } from 'lucide-react';
import { useId, type ComponentProps, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

// The focus ring is drawn over the border, inside the box: outside it would touch the label
// above and the hint below, and lower their contrast.
const controlClass =
  'min-h-12 w-full rounded-md border border-input bg-card px-3 py-2 text-base text-foreground placeholder:text-muted-foreground focus-visible:-outline-offset-2 disabled:opacity-50 aria-invalid:border-2 aria-invalid:border-destructive';

type Described = {
  label: string;
  hint?: string;
  error?: string;
  /** The section heading already says what the field is: the label is spoken only. */
  labelHidden?: boolean;
};
type ControlProps = { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true };

/** A label that stays, an optional hint, and an error next to the field that says how to fix it. */
function Field({
  label,
  hint,
  error,
  labelHidden = false,
  children,
}: Described & { children: (control: ControlProps) => ReactNode }) {
  const id = useId();
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={cn('font-semibold', labelHidden && 'sr-only')}>
        {label}
      </label>
      {children({
        id,
        ...(described && { 'aria-describedby': described }),
        ...(error && { 'aria-invalid': true as const }),
      })}
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="flex items-start gap-1 text-sm text-destructive">
          <CircleAlert aria-hidden="true" className="mt-1 size-4 shrink-0" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

type InputProps = Omit<ComponentProps<'input'>, 'id'> & Described & { icon?: LucideIcon };

export function TextField({
  label,
  hint,
  error,
  labelHidden,
  className,
  icon: Icon,
  ...props
}: InputProps) {
  return (
    <Field
      label={label}
      labelHidden={labelHidden ?? false}
      {...(hint && { hint })}
      {...(error && { error })}
    >
      {(control) =>
        Icon ? (
          <div className="relative">
            <Icon
              aria-hidden="true"
              className="pointer-events-none absolute inset-s-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground"
            />
            {/* A left-to-right field in a right-to-left page keeps its own start, so it clears both sides. */}
            <input
              {...props}
              {...control}
              className={cn(controlClass, props.dir === 'ltr' ? 'px-11' : 'ps-11', className)}
            />
          </div>
        ) : (
          <input {...props} {...control} className={cn(controlClass, className)} />
        )
      }
    </Field>
  );
}

/** Amounts, codes and addresses: always left to right, aligned with the interface. */
export function CodeField({ className, ...props }: InputProps) {
  return (
    <TextField
      autoComplete="off"
      autoCapitalize="none"
      spellCheck={false}
      {...props}
      dir="ltr"
      className={cn('tabular-nums rtl:text-right', className)}
    />
  );
}

type TextAreaProps = Omit<ComponentProps<'textarea'>, 'id'> & Described;

export function TextAreaField({ label, hint, error, className, ...props }: TextAreaProps) {
  return (
    <Field label={label} {...(hint && { hint })} {...(error && { error })}>
      {(control) => (
        <textarea rows={4} {...props} {...control} className={cn(controlClass, className)} />
      )}
    </Field>
  );
}

type SelectProps = Omit<ComponentProps<'select'>, 'id'> & Described;

export function SelectField({ label, hint, error, className, children, ...props }: SelectProps) {
  return (
    <Field label={label} {...(hint && { hint })} {...(error && { error })}>
      {(control) => (
        <div className="relative">
          <select
            {...props}
            {...control}
            className={cn(controlClass, 'appearance-none pe-10', className)}
          >
            {children}
          </select>
          <ChevronDown
            aria-hidden="true"
            className="pointer-events-none absolute inset-e-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground"
          />
        </div>
      )}
    </Field>
  );
}

type ChoiceProps = Omit<ComponentProps<'input'>, 'type'> & { label: string };

/** A checkbox or radio button whose label is part of the same target. */
function Choice({ kind, label, ...props }: ChoiceProps & { kind: 'checkbox' | 'radio' }) {
  return (
    <label className="flex min-h-11 items-center gap-3 has-disabled:text-muted-foreground">
      <input {...props} type={kind} className="size-6 shrink-0 accent-tint disabled:opacity-50" />
      <span className="min-w-0 wrap-anywhere">{label}</span>
    </label>
  );
}

export const Checkbox = (props: ChoiceProps) => <Choice kind="checkbox" {...props} />;
export const Radio = (props: ChoiceProps) => <Choice kind="radio" {...props} />;

export function ChoiceGroup({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="font-semibold">{legend}</legend>
      <div className="flex flex-col">{children}</div>
    </fieldset>
  );
}

/** Takes effect at once, so it needs no save button. Its place is a list row. */
export function Switch({ label, ...props }: ChoiceProps) {
  return (
    <label className="flex min-h-13 items-center justify-between gap-4 py-1 has-disabled:text-muted-foreground">
      <span className="min-w-0 wrap-anywhere">{label}</span>
      <input
        {...props}
        type="checkbox"
        role="switch"
        className="checked:before:bg-tint-foreground relative h-8 w-13 shrink-0 appearance-none rounded-full border-2 border-input bg-muted before:absolute before:inset-s-0.5 before:top-0.5 before:size-6 before:rounded-full before:bg-input before:transition-transform before:duration-150 before:ease-out checked:border-tint checked:bg-tint checked:before:translate-x-5 disabled:opacity-50 motion-reduce:before:transition-none rtl:checked:before:-translate-x-5"
      />
    </label>
  );
}
