'use client';

import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import { verifyAppCode } from '@/components/auth/verify-app-code';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { Checkbox, ChoiceGroup, Radio, TextField } from '@/components/ui/field';
import { useRouter } from '@/i18n/navigation';
import {
  subscriberErrorKey,
  type FlagKind,
  type SubscriberErrorKey,
} from '@/lib/admin/subscribers';
import { isReason, localInputToIso } from '@/lib/admin/trades';
import { AVATAR_BUCKET } from '@/lib/avatar';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { useReady } from '@/lib/use-ready';

import { AppCodeField, SIX_DIGITS } from './trade-actions';

type Done =
  | 'suspended'
  | 'frozen'
  | 'signedOut'
  | 'lifted'
  | 'pictureRemoved'
  | 'flagReviewed'
  | 'twoFactorReset'
  | 'googleUnlinked'
  | 'walletUnlinked'
  | 'emailChanged'
  | 'usernameChanged'
  | 'addressSet'
  | 'addressRevoked';
type Problem = SubscriberErrorKey | 'wrongAppCode' | 'tooMany';
type Outcome = { kind: 'done'; key: Done } | { kind: 'error'; key: Problem };
type CallError = { code?: string; message?: string; hint?: string } | null;

/** One action: its own request id, a fresh code checked first when the database needs one. */
function useSubscriberAction() {
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const router = useRouter();

  async function run(
    code: string | null,
    call: (requestId: string) => PromiseLike<{ error: CallError }>,
    done: Done,
  ) {
    setBusy(true);
    setOutcome(null);
    if (code !== null) {
      const verified = await verifyAppCode(supabaseBrowser(), code);
      if (verified !== 'ok') {
        setBusy(false);
        setOutcome({ kind: 'error', key: verified === 'too-many' ? 'tooMany' : 'wrongAppCode' });
        return false;
      }
    }
    const { error } = await call(requestId);
    setBusy(false);
    if (error) {
      setOutcome({ kind: 'error', key: subscriberErrorKey(error) });
      return false;
    }
    setOutcome({ kind: 'done', key: done });
    setRequestId(crypto.randomUUID());
    router.refresh();
    return true;
  }

  return { busy, outcome, run };
}

type Action = ReturnType<typeof useSubscriberAction>;

function ActionNotice({ outcome }: { outcome: Outcome | null }) {
  const t = useTranslations('admin.subscribers');
  if (!outcome) return null;
  if (outcome.kind === 'done') return <Notice title={t(`done.${outcome.key}`)} />;
  return <Notice kind="error" title={t(`errors.${outcome.key}`)} />;
}

function Reason({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error: boolean;
}) {
  const t = useTranslations('admin.subscribers.errors');
  return (
    <TextField
      label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      maxLength={500}
      {...(error && { error: t('reason') })}
    />
  );
}

/**
 * The suspension's actions. One panel holds the answer, so it stays on screen when the page
 * refreshes and one form takes the other's place.
 */
export function SuspensionActions({
  userId,
  suspended,
  frozen,
}: {
  userId: string;
  suspended: boolean;
  frozen: boolean;
}) {
  const action = useSubscriberAction();
  return (
    <div className="flex flex-col gap-3">
      <ActionNotice outcome={action.outcome} />
      {suspended && <LiftForm userId={userId} action={action} />}
      {/* The key: a form that could only freeze starts over once both choices are open. */}
      {!frozen && (
        <SuspendForm
          key={suspended ? 'freeze' : 'both'}
          userId={userId}
          action={action}
          freezeOnly={suspended}
        />
      )}
    </div>
  );
}

/**
 * Stops new trades for a while or until lifted, or freezes the account. A fresh code; the
 * reason stays internal. An account already suspended from trades can only be frozen; that
 * suspension stands again after the freeze.
 */
function SuspendForm({
  userId,
  action,
  freezeOnly,
}: {
  userId: string;
  action: Action;
  freezeOnly: boolean;
}) {
  const t = useTranslations('admin.subscribers');
  const ready = useReady();
  const [reason, setReason] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<'trading' | 'freeze'>(freezeOnly ? 'freeze' : 'trading');
  const [problems, setProblems] = useState({ reason: false, endsAt: false, code: false });

  async function suspend(event: FormEvent) {
    event.preventDefault();
    const end = localInputToIso(endsAt);
    const found = {
      reason: !isReason(reason),
      endsAt: Boolean(endsAt) && (!end || new Date(end).getTime() <= Date.now()),
      code: !SIX_DIGITS.test(code),
    };
    setProblems(found);
    if (found.reason || found.endsAt || found.code) return;
    const ok = await action.run(
      code,
      (requestId) =>
        supabaseBrowser().rpc(kind === 'freeze' ? 'freeze_account' : 'suspend_user', {
          p_user: userId,
          p_reason: reason.trim(),
          // No end: suspended until lifted. The generated type lists a time only.
          p_ends_at: end ?? (null as unknown as string),
          p_request_id: requestId,
        }),
      kind === 'freeze' ? 'frozen' : 'suspended',
    );
    setCode('');
    if (ok) {
      setReason('');
      setEndsAt('');
    }
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={suspend} noValidate data-testid="suspend-form">
      {/* A choice made before the page runs would show on screen and not reach the form. */}
      <fieldset className="flex min-w-0 flex-col gap-3" disabled={!ready}>
        {freezeOnly ? (
          <p className="text-sm text-muted-foreground">{t('suspension.freezeOver')}</p>
        ) : (
          <ChoiceGroup legend={t('suspension.kind')}>
            {(['trading', 'freeze'] as const).map((value) => (
              <div key={value}>
                <Radio
                  name="suspension-kind"
                  label={t(`suspension.kinds.${value}`)}
                  checked={kind === value}
                  onChange={() => setKind(value)}
                  data-testid={`suspension-kind-${value}`}
                />
                <p className="ps-9 text-sm text-muted-foreground">
                  {t(`suspension.kindHelp.${value}`)}
                </p>
              </div>
            ))}
          </ChoiceGroup>
        )}
        <Reason
          label={t('suspension.reason')}
          value={reason}
          onChange={setReason}
          error={problems.reason}
        />
        <TextField
          type="datetime-local"
          label={t('suspension.endsAt')}
          hint={t('suspension.endsAtHint')}
          value={endsAt}
          onChange={(event) => setEndsAt(event.target.value)}
          {...(problems.endsAt && { error: t('errors.endsAt') })}
        />
        <AppCodeField value={code} onChange={setCode} error={problems.code} />
        <div>
          <Button type="submit" busy={action.busy}>
            {kind === 'freeze' ? t('suspension.freeze') : t('suspension.suspend')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

/** Ends the suspension in force now. A fresh code and a reason, both recorded. */
function LiftForm({ userId, action }: { userId: string; action: Action }) {
  const t = useTranslations('admin.subscribers');
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState({ reason: false, code: false });

  async function lift(event: FormEvent) {
    event.preventDefault();
    const found = { reason: !isReason(reason), code: !SIX_DIGITS.test(code) };
    setProblems(found);
    if (found.reason || found.code) return;
    const ok = await action.run(
      code,
      (requestId) =>
        supabaseBrowser().rpc('lift_suspension', {
          p_user: userId,
          p_reason: reason.trim(),
          p_request_id: requestId,
        }),
      'lifted',
    );
    setCode('');
    if (ok) setReason('');
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={lift} noValidate data-testid="lift-form">
      <Reason
        label={t('suspension.liftReason')}
        value={reason}
        onChange={setReason}
        error={problems.reason}
      />
      <AppCodeField value={code} onChange={setCode} error={problems.code} />
      <div>
        <Button type="submit" variant="secondary" busy={action.busy}>
          {t('suspension.lift')}
        </Button>
      </div>
    </form>
  );
}

/** Ends every session of the account. It can sign in again. A fresh code and a reason. */
export function SessionActions({ userId }: { userId: string }) {
  const t = useTranslations('admin.subscribers');
  const action = useSubscriberAction();
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState({ reason: false, code: false });

  async function signOut(event: FormEvent) {
    event.preventDefault();
    const found = { reason: !isReason(reason), code: !SIX_DIGITS.test(code) };
    setProblems(found);
    if (found.reason || found.code) return;
    const ok = await action.run(
      code,
      (requestId) =>
        supabaseBrowser().rpc('admin_sign_out_everywhere', {
          p_user: userId,
          p_reason: reason.trim(),
          p_request_id: requestId,
        }),
      'signedOut',
    );
    setCode('');
    if (ok) setReason('');
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={signOut} noValidate data-testid="sign-out-form">
      <ActionNotice outcome={action.outcome} />
      <Reason
        label={t('sessions.reason')}
        value={reason}
        onChange={setReason}
        error={problems.reason}
      />
      <AppCodeField value={code} onChange={setCode} error={problems.code} />
      <div>
        <Button type="submit" variant="secondary" busy={action.busy}>
          {t('sessions.signOut')}
        </Button>
      </div>
    </form>
  );
}

/**
 * One security action: a reason, a fresh code, and the database's own refusals. The fields
 * of the action sit in between; `submit` returns the call, or null when a field is not
 * filled in yet.
 */
function SecurityForm({
  testId,
  explain,
  button,
  done,
  fields,
  invalid,
  gone = false,
  call,
  onDone,
  reasonLabel,
  children,
}: {
  reasonLabel?: string;
  testId: string;
  explain: string;
  button: string;
  done: Done;
  fields: boolean;
  /** What to say when a field of the action is not filled in right; null when it is. */
  invalid: SubscriberErrorKey | null;
  /** Nothing left to act on: only the outcome of the last action shows. */
  gone?: boolean;
  call: (requestId: string, reason: string) => PromiseLike<{ error: CallError }>;
  onDone: () => void;
  children?: React.ReactNode;
}) {
  const t = useTranslations('admin.subscribers');
  const action = useSubscriberAction();
  const ready = useReady();
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [problems, setProblems] = useState({ reason: false, field: false, code: false });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = {
      reason: !isReason(reason),
      field: invalid !== null,
      code: !SIX_DIGITS.test(code),
    };
    setProblems(found);
    if (found.reason || found.field || found.code) return;
    const ok = await action.run(code, (requestId) => call(requestId, reason.trim()), done);
    setCode('');
    if (ok) {
      setReason('');
      onDone();
    }
  }

  if (gone) return <ActionNotice outcome={action.outcome} />;
  return (
    <form className="flex flex-col gap-3" onSubmit={submit} noValidate data-testid={testId}>
      <p className="text-sm text-muted-foreground">{explain}</p>
      <ActionNotice outcome={action.outcome} />
      {problems.field && invalid && <Notice kind="error" title={t(`errors.${invalid}`)} />}
      {/* Typed before the page runs, a field would show text the form does not know of. */}
      <fieldset className="flex min-w-0 flex-col gap-3" disabled={!ready}>
        {fields && children}
        <Reason
          label={reasonLabel ?? t('security.reason')}
          value={reason}
          onChange={setReason}
          error={problems.reason}
        />
        <AppCodeField value={code} onChange={setCode} error={problems.code} />
        <div>
          <Button type="submit" variant="secondary" busy={action.busy}>
            {button}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

/** Removes the authenticator app (and the passkeys when asked), signs out, holds withdrawals. */
export function ResetTwoFactorForm({ userId }: { userId: string }) {
  const t = useTranslations('admin.subscribers.security');
  const [passkeys, setPasskeys] = useState(false);
  return (
    <SecurityForm
      testId="reset-two-factor-form"
      explain={t('reset.explain')}
      button={t('reset.button')}
      done="twoFactorReset"
      fields
      invalid={null}
      call={(requestId, reason) =>
        supabaseBrowser().rpc('admin_reset_two_factor', {
          p_user: userId,
          p_passkeys: passkeys,
          p_reason: reason,
          p_request_id: requestId,
        })
      }
      onDone={() => setPasskeys(false)}
    >
      <Checkbox
        label={t('reset.passkeys')}
        checked={passkeys}
        onChange={(event) => setPasskeys(event.target.checked)}
        data-testid="reset-passkeys"
      />
    </SecurityForm>
  );
}

/** Takes Google or the wallet off the account, signs out, holds withdrawals. */
export function UnlinkForm({
  userId,
  method,
  linked,
}: {
  userId: string;
  method: 'google' | 'wallet';
  linked: boolean;
}) {
  const t = useTranslations('admin.subscribers.security.unlink');
  return (
    <SecurityForm
      testId={`unlink-${method}-form`}
      explain={t(`${method}.explain`)}
      button={t(`${method}.button`)}
      done={method === 'google' ? 'googleUnlinked' : 'walletUnlinked'}
      fields={false}
      invalid={null}
      gone={!linked}
      call={(requestId, reason) =>
        supabaseBrowser().rpc('admin_unlink_sign_in', {
          p_user: userId,
          p_method: method,
          p_reason: reason,
          p_request_id: requestId,
        })
      }
      onDone={() => undefined}
    />
  );
}

/** The new address counts as confirmed; the admin checks the person's identity first. */
export function ChangeEmailForm({ userId, google }: { userId: string; google: string[] }) {
  const t = useTranslations('admin.subscribers.security');
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);
  const valid = /^\S+@\S+$/.test(email.trim());
  // Changing the email leaves Google linked: another address of theirs still opens the account.
  const stays = google.filter((address) => address.toLowerCase() !== email.trim().toLowerCase());
  return (
    <SecurityForm
      testId="change-email-form"
      explain={t('email.explain')}
      button={t('email.button')}
      done="emailChanged"
      fields
      invalid={valid ? null : 'emailInvalid'}
      call={(requestId, reason) =>
        supabaseBrowser().rpc('admin_change_email', {
          p_user: userId,
          p_email: email.trim(),
          p_reason: reason,
          p_request_id: requestId,
        })
      }
      onDone={() => {
        setEmail('');
        setTouched(false);
      }}
    >
      <TextField
        type="email"
        dir="ltr"
        label={t('email.label')}
        value={email}
        onChange={(event) => {
          setEmail(event.target.value);
          setTouched(true);
        }}
        {...(touched && !valid && { error: t('email.invalid') })}
      />
      {valid && stays.length > 0 && (
        <div data-testid="google-stays">
          <Notice title={t('email.googleStays')}>
            <p>
              <bdi dir="ltr">{stays.join(', ')}</bdi>
            </p>
            <a href="#linked-sign-ins" className="underline">
              {t('email.unlinkFirst')}
            </a>
          </Notice>
        </div>
      )}
    </SecurityForm>
  );
}

/** Same form rules as the user's own choice; the database checks them. */
export function ChangeUsernameForm({ userId }: { userId: string }) {
  const t = useTranslations('admin.subscribers.security');
  const [username, setUsername] = useState('');
  return (
    <SecurityForm
      testId="change-username-form"
      explain={t('username.explain')}
      button={t('username.button')}
      done="usernameChanged"
      fields
      invalid={username.trim() ? null : 'usernameInvalid'}
      call={(requestId, reason) =>
        supabaseBrowser().rpc('admin_change_username', {
          p_user: userId,
          p_username: username.trim(),
          p_reason: reason,
          p_request_id: requestId,
        })
      }
      onDone={() => setUsername('')}
    >
      <TextField
        dir="ltr"
        label={t('username.label')}
        value={username}
        onChange={(event) => setUsername(event.target.value)}
        maxLength={20}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
      />
    </SecurityForm>
  );
}

/** The number of the subscriber's own support ticket that asks for the change. */
function TicketField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useTranslations('admin.subscribers.address');
  return (
    <TextField
      dir="ltr"
      inputMode="numeric"
      label={t('ticket')}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      {...(value !== '' && !/^\d+$/.test(value.trim()) && { error: t('ticketInvalid') })}
    />
  );
}

/** Sets the withdrawal address on the subscriber's own ticket: approved now, frozen 48 hours. */
export function SetAddressForm({ userId }: { userId: string }) {
  const t = useTranslations('admin.subscribers.address');
  const [address, setAddress] = useState('');
  const [ticket, setTicket] = useState('');
  const addressOk = /^0x[0-9a-fA-F]{40}$/.test(address.trim());
  return (
    <SecurityForm
      testId="set-address-form"
      explain={t('set.explain')}
      button={t('set.button')}
      done="addressSet"
      fields
      invalid={!addressOk ? 'addressFormat' : /^\d+$/.test(ticket.trim()) ? null : 'ticket'}
      reasonLabel={t('reason')}
      call={(requestId, reason) =>
        supabaseBrowser().rpc('admin_set_withdrawal_address', {
          p_user: userId,
          p_address: address.trim(),
          p_ticket_id: Number(ticket.trim()),
          p_reason: reason,
          p_request_id: requestId,
        })
      }
      onDone={() => {
        setAddress('');
        setTicket('');
      }}
    >
      <TextField
        dir="ltr"
        label={t('set.address')}
        value={address}
        onChange={(event) => setAddress(event.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        {...(address !== '' && !addressOk && { error: t('addressInvalid') })}
      />
      <TicketField value={ticket} onChange={setTicket} />
    </SecurityForm>
  );
}

/** Removes the approved withdrawal address on the subscriber's own ticket. */
export function RevokeAddressForm({ userId }: { userId: string }) {
  const t = useTranslations('admin.subscribers.address');
  const [ticket, setTicket] = useState('');
  return (
    <SecurityForm
      testId="revoke-address-form"
      explain={t('revoke.explain')}
      button={t('revoke.button')}
      done="addressRevoked"
      fields
      invalid={/^\d+$/.test(ticket.trim()) ? null : 'ticket'}
      reasonLabel={t('reason')}
      call={(requestId, reason) =>
        supabaseBrowser().rpc('admin_revoke_withdrawal_address', {
          p_user: userId,
          p_ticket_id: Number(ticket.trim()),
          p_reason: reason,
          p_request_id: requestId,
        })
      }
      onDone={() => setTicket('')}
    >
      <TicketField value={ticket} onChange={setTicket} />
    </SecurityForm>
  );
}

/**
 * Takes an unsuitable picture down. The database clears it and returns the file, which is
 * then deleted from storage: a file no profile uses any more is all the admin may delete.
 */
export function PictureActions({ userId, hasPicture }: { userId: string; hasPicture: boolean }) {
  const t = useTranslations('admin.subscribers');
  const action = useSubscriberAction();
  return (
    <div className="flex flex-col gap-3">
      <ActionNotice outcome={action.outcome} />
      {hasPicture ? (
        <RemovePictureForm userId={userId} action={action} />
      ) : (
        <p className="text-muted-foreground" data-testid="subscriber-no-picture">
          {t('picture.none')}
        </p>
      )}
    </div>
  );
}

function RemovePictureForm({ userId, action }: { userId: string; action: Action }) {
  const t = useTranslations('admin.subscribers');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);

  async function remove(event: FormEvent) {
    event.preventDefault();
    setProblem(!isReason(reason));
    if (!isReason(reason)) return;
    const ok = await action.run(
      null,
      async (requestId) => {
        const supabase = supabaseBrowser();
        const removed = await supabase.rpc('admin_remove_avatar', {
          p_user: userId,
          p_reason: reason.trim(),
          p_request_id: requestId,
        });
        if (!removed.error && removed.data) {
          await supabase.storage.from(AVATAR_BUCKET).remove([removed.data]);
        }
        return removed;
      },
      'pictureRemoved',
    );
    if (ok) setReason('');
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={remove}
      noValidate
      data-testid="remove-picture-form"
    >
      <Reason label={t('picture.reason')} value={reason} onChange={setReason} error={problem} />
      <div>
        <Button type="submit" variant="secondary" busy={action.busy}>
          {t('picture.remove')}
        </Button>
      </div>
    </form>
  );
}

/** Marks one flag reviewed with what the admin found. The flag stays listed with it. */
export function ReviewFlagForm({
  userId,
  kind,
  subject,
}: {
  userId: string;
  kind: FlagKind;
  subject: string;
}) {
  const t = useTranslations('admin.subscribers');
  const action = useSubscriberAction();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);

  async function review(event: FormEvent) {
    event.preventDefault();
    setProblem(!isReason(reason));
    if (!isReason(reason)) return;
    const ok = await action.run(
      null,
      (requestId) =>
        supabaseBrowser().rpc('review_device_flag', {
          p_user: userId,
          p_kind: kind,
          p_subject: subject,
          p_reason: reason.trim(),
          p_request_id: requestId,
        }),
      'flagReviewed',
    );
    if (ok) setReason('');
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={review}
      noValidate
      data-testid="review-flag-form"
      data-kind={kind}
    >
      <ActionNotice outcome={action.outcome} />
      <Reason
        label={t('devices.reviewReason')}
        value={reason}
        onChange={setReason}
        error={problem}
      />
      <div>
        <Button type="submit" variant="secondary" busy={action.busy}>
          {t('devices.review')}
        </Button>
      </div>
    </form>
  );
}
